#!/usr/bin/env python3
# Copyright (c) 2026, Tencent Inc.
"""合同审查：scan 扫描合同 → 模型写 review.json → build 生成审查意见书 formatted.html。

scan：读 stage2/body.html（extract_body.py 的产物），按合同类型做必备条款核对与 CT 规则检查，
      写 stage2/scan.json 与审查阅读面 stage2/contract_view.md。
build：读 stage2/review.json + stage2/scan.json，做自洽校验，生成审查意见书。
      必备条款核对表、表述规范问题清单、审查说明由脚本生成；结论、逐条意见由模型写。

用法：
  python3 review.py scan  --dir <work_dir> --type <合同类型> [--stance 中立|甲方|乙方] [--term-months N] [--lang zh|en]
  python3 review.py build --dir <work_dir> [--margin 上,右,下,左]
"""
import argparse
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from contract_lib import (_ABOLISHED, LEVEL_NAME, TYPES, analyze, blocks_of,  # noqa: E402
                          cn_int, describe, el, parse, serialize, top_blocks, unit_text)
from build import assemble, run_gate  # noqa: E402

CONCLUSIONS = ("可以签署", "建议修改后签署", "不建议签署")
LEVELS = ("高", "中", "低")
STANCES = ("中立", "甲方", "乙方")
STATUSES = ("已约定", "约定不明", "未见约定")
FIXED_WHERE = ("全文", "缺失", "首部", "签署页")
REVIEW_KEYS = ("title", "contract_title", "parties", "reviewer", "date", "conclusion", "summary", "items",
               "dismissed", "checklist_overrides")
ITEM_KEYS = ("level", "where", "topic", "issue", "basis", "suggestion", "revised", "refs")


def _out(obj, code=0):
    print(json.dumps(obj, ensure_ascii=False))
    return code


# ── scan ──────────────────────────────────────────────────────────────────────
def guess_title(units):
    for t in units[0]["texts"][:6]:
        t = t.strip()
        if len(t) <= 80 and (re.search(r"(合同|协议|协议书|合同书)$", t) or re.search(r"\b(AGREEMENT|CONTRACT)$", t, re.I)):
            return t
    return ""


def scan(args):
    stage2 = os.path.join(os.path.abspath(args.dir), "stage2")
    try:
        with open(os.path.join(stage2, "body.html"), encoding="utf-8") as f:
            html = f.read()
    except OSError as e:
        return _out({"success": False, "error": str(e)}, 2)
    if args.type not in TYPES:
        return _out({"success": False, "error": "--type 应为：%s" % " / ".join(TYPES)}, 2)
    meta = {"lang": args.lang}
    if args.term_months:
        meta["term_months"] = args.term_months
    result = analyze(blocks_of(top_blocks(parse(html))), args.type, meta)
    units = result["units"]
    articles = [u for u in units if u["kind"] in ("article", "section")]
    data = {"type": args.type, "stance": args.stance, "title": guess_title(units),
            "articles": len(articles), "annexes": sum(1 for u in units if u["kind"] == "annex"),
            "labels": [u["label"] for u in units], "checklist": result["checklist"], "findings": result["findings"]}
    with open(os.path.join(stage2, "scan.json"), "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    view = os.path.join(stage2, "contract_view.md")
    with open(view, "w", encoding="utf-8") as f:
        f.write("# 合同全文（审查阅读面，按条切分）\n\n")
        for u in units:
            f.write("## %s %s\n\n%s\n\n" % (u["label"], "" if u["title"] == u["label"] else u["title"],
                                             unit_text(u)))
    return _out({
        "success": True, "type": args.type, "title": data["title"], "articles": data["articles"],
        "annexes": data["annexes"], "view_path": view,
        "checklist": ["%s %s%s" % ("✓" if r["found"] else "✗", r["name"], ("（%s）" % r["where"]) if r["found"]
                                   else "（%s，%s）" % (LEVEL_NAME[r["level"]], r["basis"]))
                      for r in result["checklist"]],
        "findings": ["%s %s" % (f["id"], describe(f)) for f in result["findings"]],
        "must_handle": [f["id"] for f in result["findings"] if f["risk"] in ("high", "medium")],
    })


# ── build ─────────────────────────────────────────────────────────────────────
def _where_ok(where, labels):
    w = (where or "").strip()
    if not w:
        return False
    if w in FIXED_WHERE or w in labels or w.startswith("附件"):
        return True
    # 英文合同：Clause 5 / Clause 5.2(a) / Schedule 1
    m = re.match(r"^(Clause\s+\d+|(Schedule|Appendix|Annex|Exhibit|Attachment)\b)", w, re.I)
    if m:
        return m.group(2) is not None or any(lb.lower() == m.group(1).lower() for lb in labels)
    first = re.split(r"[，,至\-—～~]", w)[0].strip()
    first = re.sub(r"(第[一二三四五六七八九十百零\d]+条).*", r"\1", first)
    if first in labels:
        return True
    # 原文用「一、标题」编号时，标签形如「三、租赁期限」：写「三、」或「三、租赁期限」都认
    head = re.match(r"^([一二三四五六七八九十]+、)", first)
    return bool(head) and any(lb.startswith(head.group(1)) for lb in labels)


def validate(review, scan_data, problems, warnings):
    if review.get("conclusion") not in CONCLUSIONS:
        problems.append("review.conclusion 只能是：%s" % " / ".join(CONCLUSIONS))
    if not isinstance(review.get("summary"), list) or not any(str(s).strip() for s in review["summary"]):
        problems.append("review.summary 写 2–4 段总体意见（字符串数组）")
    items = review.get("items")
    if not isinstance(items, list) or not items:
        problems.append("review.items 至少一条审查意见")
        items = []
    ids = {f["id"]: f for f in scan_data["findings"]}
    covered = set()
    for i, it in enumerate(items):
        tag = "items[%d]" % i
        if not isinstance(it, dict):
            problems.append("%s 应为对象" % tag)
            continue
        if it.get("level") not in LEVELS:
            problems.append("%s.level 只能是 高 / 中 / 低" % tag)
        if not _where_ok(it.get("where"), scan_data["labels"]):
            problems.append("%s.where「%s」不是合同里的条款：写「第X条」（scan 的条款列表里有的）或 %s"
                            % (tag, it.get("where", ""), " / ".join(FIXED_WHERE)))
        for key in ("topic", "issue", "suggestion"):
            if not str(it.get(key) or "").strip():
                problems.append("%s.%s 不能为空" % (tag, key))
        for ref in it.get("refs") or []:
            if ref not in ids:
                problems.append("%s.refs 里的 %s 不在 scan 结果中" % (tag, ref))
            covered.add(ref)
        for key in ("basis", "revised"):
            m = _ABOLISHED.search(str(it.get(key) or ""))
            if m:
                problems.append("%s.%s 引用了已废止的 %s，改引民法典对应条文" % (tag, key, m.group(0)))
    for d in review.get("dismissed") or []:
        if not isinstance(d, dict) or d.get("ref") not in ids or not str(d.get("reason") or "").strip():
            problems.append("dismissed 每项写 {\"ref\": \"F01\", \"reason\": \"不采纳的理由\"}，ref 须在 scan 结果中")
            continue
        covered.add(d["ref"])
    for f in scan_data["findings"]:
        if f["risk"] in ("high", "medium") and f["id"] not in covered:
            problems.append("scan 的 %s 未处理：写进某条 items 的 refs，或写进 dismissed 并说明理由——%s"
                            % (f["id"], describe(f)))
    levels = [it.get("level") for it in items if isinstance(it, dict)]
    if "高" in levels and review.get("conclusion") == "可以签署":
        problems.append("有高风险意见时结论不能是「可以签署」：改结论为「建议修改后签署」或「不建议签署」，不要删高风险意见")
    if review.get("conclusion") == "不建议签署" and "高" not in levels:
        warnings.append("结论是「不建议签署」但没有高风险意见：核对风险定级或结论")
    overrides = review.get("checklist_overrides") or {}
    known = {r["id"] for r in scan_data["checklist"]}
    for key, ov in overrides.items():
        if key not in known or not isinstance(ov, dict) or ov.get("status") not in STATUSES:
            problems.append("checklist_overrides.%s 无效：key 用 scan 核对表的 id，status 只能是 %s"
                            % (key, " / ".join(STATUSES)))
        elif ov["status"] != "未见约定" and not _where_ok(ov.get("where"), scan_data["labels"]):
            problems.append("checklist_overrides.%s.where 写约定所在的条款（第X条）" % key)


def _table(header, rows, widths=None):
    t = el("table", {"class": "contract-table"})
    t.append(el("thead", None, el("tr", None, *[el("th", {"class": "th-cell"}, h) for h in header])))
    body = t.append(el("tbody"))
    for r in rows:
        body.append(el("tr", None, *[el("td", {"class": "td-cell"}, str(c)) for c in r]))
    return t


def _para(label, text):
    return el("p", {"class": "review-text"}, el("strong", None, label + "："), text)


def render(review, scan_data):
    cfg = TYPES[scan_data["type"]]
    ctitle = (review.get("contract_title") or scan_data.get("title") or "合同").strip()
    title = (review.get("title") or "").strip() or "《%s》审查意见书" % re.sub(r"^《|》$", "", ctitle)
    items = sorted([it for it in review.get("items") or [] if isinstance(it, dict)],
                   key=lambda it: LEVELS.index(it.get("level")) if it.get("level") in LEVELS else 3)
    counts = {lv: sum(1 for it in items if it.get("level") == lv) for lv in LEVELS}
    nodes = [el("p", {"class": "contract-title"}, title)]
    info = [("合同名称", ctitle), ("合同类型", cfg["name"]), ("审查立场", scan_data.get("stance") or "中立")]
    if (review.get("parties") or "").strip():
        info.append(("当事人", review["parties"].strip()))
    info += [("审查范围", "提交文本，共 %d 条、附件 %d 个" % (scan_data["articles"], scan_data["annexes"])),
             ("审查日期", (review.get("date") or "").strip() or "【待填】")]
    t = el("table", {"class": "contract-table"})
    tb = t.append(el("tbody"))
    for k, v in info:
        tb.append(el("tr", None, el("td", {"class": "th-cell"}, k), el("td", {"class": "td-cell"}, v)))
    nodes.append(t)

    sections = []
    concl = [el("p", {"class": "review-text"}, el("strong", None, "结论："), review.get("conclusion", ""),
                "。风险统计：高 %d 项、中 %d 项、低 %d 项。" % (counts["高"], counts["中"], counts["低"]))]
    concl += [el("p", {"class": "review-text"}, str(s).strip()) for s in review.get("summary") or [] if str(s).strip()]
    sections.append(("审查结论", concl))

    overrides = review.get("checklist_overrides") or {}
    rows = []
    for i, r in enumerate(scan_data["checklist"], 1):
        ov = overrides.get(r["id"]) or {}
        status = ov.get("status") or ("已约定" if r["found"] else "未见约定")
        where = ov.get("where") or r["where"] or "—"
        rows.append((i, r["name"], LEVEL_NAME[r["level"]], r["basis"], status, where if status != "未见约定" else "—"))
    sections.append(("必备条款核对", [
        el("p", {"class": "review-text"}, "按%s的必备条款逐项核对。「法定强制」缺失即违法或无效；"
                                           "「一般条款 / 惯例」缺失不影响合同成立，但履行时按法律补缺规则处理，易生争议。"
           % cfg["name"]),
        _table(("序号", "条款", "层级", "依据", "结果", "位置"), rows)]))

    opinion = []
    for n, it in enumerate(items, 1):
        opinion.append(el("h2", None, "（%s）%s　%s【%s】" % (cn_int(n), it.get("where", ""), it.get("topic", ""),
                                                          it.get("level", ""))))
        opinion.append(_para("问题", str(it.get("issue", "")).strip()))
        if str(it.get("basis") or "").strip():
            opinion.append(_para("依据", str(it["basis"]).strip()))
        opinion.append(_para("建议", str(it.get("suggestion", "")).strip()))
        revised = str(it.get("revised") or "").strip()
        if revised:
            opinion.append(el("p", {"class": "review-label"}, "建议修改为："))
            cell = el("td", {"class": "revised-cell"})
            for k, line in enumerate(revised.split("\n")):
                if k:
                    cell.append(el("br"))
                cell.append(line)
            opinion.append(el("table", {"class": "revised-box"}, el("tbody", None, el("tr", None, cell))))
    sections.append(("逐条审查意见", opinion))

    referenced = {r for it in items for r in it.get("refs") or []}
    dismissed = {d.get("ref") for d in review.get("dismissed") or [] if isinstance(d, dict)}
    low = [f for f in scan_data["findings"] if f["risk"] == "low" and f["code"] != "CT-01"
           and f["id"] not in referenced | dismissed]
    if low:
        rows = [(i, f["where"] or "全文", f["excerpt"] or "—", f["name"] + ("：" + f["msg"] if f["msg"] else ""))
                for i, f in enumerate(low, 1)]
        sections.append(("表述规范问题", [
            el("p", {"class": "review-text"}, "以下为脚本按规则扫描出的表述问题，不影响合同效力，建议定稿前一并修改。"),
            _table(("序号", "位置", "原文", "问题"), rows)]))

    sections.append(("审查说明", [
        el("p", {"class": "review-note"}, "1. 本意见仅基于提交的合同文本（共 %d 条），未核实签约主体的资质、授权、"
                                          "履约能力及合同以外的交易背景。" % scan_data["articles"]),
        el("p", {"class": "review-note"}, "2. 法律依据以审查日有效的法律、行政法规和司法解释为准；涉及地方性规定、"
                                          "行业监管要求或境外法律的，需另行核实。"),
        el("p", {"class": "review-note"}, "3. 本意见由 AI 辅助生成，供合同谈判与内部审批参考，不构成律师出具的正式法律意见；"
                                          "重大交易或高风险事项，建议由执业律师复核。")]))

    for i, (name, blocks) in enumerate(sections, 1):
        nodes.append(el("h1", None, "%s、%s" % (cn_int(i), name)))
        nodes.extend(blocks)
    nodes.append(el("p", {"class": "review-sign"}, "审查人：%s" % ((review.get("reviewer") or "").strip() or "【待填】")))
    nodes.append(el("p", {"class": "review-sign"}, "日期：%s" % ((review.get("date") or "").strip() or "　　年　　月　　日")))
    return title, el("section", {"role": "body"}, *nodes), counts


def build(args):
    stage2 = os.path.join(os.path.abspath(args.dir), "stage2")
    out_path = os.path.join(stage2, "formatted.html")
    try:
        with open(os.path.join(stage2, "scan.json"), encoding="utf-8") as f:
            scan_data = json.load(f)
        with open(os.path.join(stage2, "review.json"), encoding="utf-8") as f:
            review = json.load(f)
        if not isinstance(review, dict):
            raise ValueError("review.json 应为对象")
    except (OSError, ValueError) as e:
        return _out({"ok": False, "error": "先跑 review.py scan，再写 review.json：%s" % e}, 2)
    problems, warnings = [], []
    validate(review, scan_data, problems, warnings)
    title, section, counts = render(review, scan_data)
    try:
        doc = assemble(title, serialize(section), margin=args.margin)
    except ValueError as e:
        return _out({"ok": False, "error": str(e)}, 2)
    with open(out_path, "w", encoding="utf-8") as f:
        f.write(doc)
    run_gate(out_path, "general", problems, warnings)
    return _out({"ok": not problems, "out_path": out_path, "title": title, "conclusion": review.get("conclusion"),
                 "counts": counts, "problems": problems, "warnings": warnings})


def main():
    ap = argparse.ArgumentParser(description="合同审查")
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("scan")
    s.add_argument("--dir", required=True)
    s.add_argument("--type", required=True)
    s.add_argument("--stance", default="中立", choices=STANCES)
    s.add_argument("--term-months", type=float, default=0)
    s.add_argument("--lang", default="zh", choices=("zh", "en"), help="合同语言：en 按英文合同切条与检查")
    b = sub.add_parser("build")
    b.add_argument("--dir", required=True)
    b.add_argument("--margin")
    args = ap.parse_args()
    return scan(args) if args.cmd == "scan" else build(args)


if __name__ == "__main__":
    sys.exit(main())
