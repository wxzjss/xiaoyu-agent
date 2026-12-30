#!/usr/bin/env python3
# Copyright (c) 2026, Tencent Inc.
"""会议纪要构建（起草 / 美化）：stage2/body.html + stage2/meta.json → stage2/formatted.html。

版式固化在 source/head.html，结构化区块由脚本按 meta.json 生成，模型只写议题讨论。

脚本生成的部分（模型不写）：
  · 文头：会议名称 + 「会议纪要」+ 纪要编号
  · 会议基本信息表（.meeting-meta）：名称 / 时间 / 地点 / 主持人 / 记录人
  · 出席人员表（.attendee-table）与缺席人员表
  · 章节编号「一、二、三…」与议题编号「议题一：…」（.agenda-item）
  · 决议事项表（.resolution-list）、待办事项表（.action-list）
  · 签署区（记录人 / 审核人 / 批准人 / 日期）、页脚「第 X 页 共 Y 页」

之后按会议类型核对必备块，再跑 html-review 门禁（genre meeting-minutes）。

用法：python3 build.py --dir <work_dir> [--beautify] [--margin 上,右,下,左] [--body-size 12] [--line-height 1.6]
stdout：{"ok", "out_path", "kind", "agendas", "attendees", "resolutions", "actions",
         "placeholders", "problems", "warnings"}
"""
import argparse
import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
BASE = os.path.normpath(os.path.join(HERE, "..", "..", "base", "scripts"))
sys.path.insert(0, BASE)
import plugin_root  # noqa: E402

PLUGIN = plugin_root.find()
HEAD = os.path.normpath(os.path.join(HERE, "..", "source", "head.html"))
REVIEW = os.path.join(PLUGIN, "skills", "html-review", "scripts", "review_html.py")
PAGE_WIDTH_CM = 21.0

# 会议类型 → (说明, 决议是否必需, 待办是否必需)
KINDS = {
    "decision": ("决策会 / 专题会：要形成明确决议", True, False),
    "review": ("评审会 / 验收会：要形成评审结论与整改项", True, True),
    "routine": ("例会 / 周会月会：要形成下期待办", False, True),
    "kickoff": ("启动会 / 立项会：要形成分工与时间节点", False, True),
    "coordination": ("协调会 / 对接会：要形成责任划分", True, False),
}
MODES = ("现场", "视频", "电话", "书面")
STATUSES = ("未开始", "进行中", "已完成")
PLACEHOLDER = re.compile(r"【待填[^】]*】|【待核[^】]*】")
CN = "一二三四五六七八九十"
# 正文里不该出现的结构化区块（由脚本按 meta 生成，模型重复写会重影）
GENERATED_P = (
    (re.compile(r"^(?:会议名称|会议时间|会议地点|主持人|记录人)\s*[:：]"), "会议基本信息"),
    (re.compile(r"^(?:出席人员|参会人员|出席人)\s*[:：]"), "出席人员"),
    (re.compile(r"^记\s*录\s*人\s*[:：]\s*_+"), "签署区"),
)


# ── meta ──────────────────────────────────────────────────────────────────────
def esc(text):
    return re.sub(r"[<>&]", "", str(text or "")).strip()


def rows_of(meta, key, fields, holes):
    """取 meta 里的对象数组，缺的必填字段补【待填：××】。fields：[(字段, 标签, 是否必填)]。"""
    raw = meta.get(key) or []
    if not isinstance(raw, list):
        raise ValueError("meta.%s 应为数组" % key)
    out = []
    for i, item in enumerate(raw, 1):
        if not isinstance(item, dict):
            raise ValueError("meta.%s 的第 %d 项应为对象" % (key, i))
        row = []
        for field, label, required in fields:
            value = esc(item.get(field))
            if not value and required:
                value = "【待填：%s】" % label
                holes.append("%s第%d项的%s" % (key, i, label))
            row.append(value)
        out.append(row)
    return out


def load_meta(stage2, holes):
    with open(os.path.join(stage2, "meta.json"), encoding="utf-8") as f:
        meta = json.load(f)
    if not isinstance(meta, dict):
        raise ValueError("meta.json 应为一个对象")
    kind = (meta.get("kind") or "").strip()
    if kind not in KINDS:
        raise ValueError("meta.kind 应为：%s" % " / ".join("%s（%s）" % (k, v[0]) for k, v in KINDS.items()))
    meta["kind"] = kind
    if not esc(meta.get("meeting_name")):
        raise ValueError("meta.json 需要 meeting_name（会议名称）")
    for item in meta.get("attendees") or []:
        mode = esc(item.get("mode")) if isinstance(item, dict) else ""
        if mode and mode not in MODES:
            raise ValueError("出席人的 mode 只能是：%s" % " / ".join(MODES))
    for item in meta.get("actions") or []:
        status = esc(item.get("status")) if isinstance(item, dict) else ""
        if status and status not in STATUSES:
            raise ValueError("待办的 status 只能是：%s" % " / ".join(STATUSES))
    meta["attendee_rows"] = rows_of(meta, "attendees", (
        ("name", "姓名", True), ("dept", "部门", True), ("title", "职务", False), ("mode", "参会方式", False)), holes)
    meta["absentee_rows"] = rows_of(meta, "absentees", (
        ("name", "姓名", True), ("dept", "部门", True), ("reason", "缺席原因", False)), holes)
    meta["resolution_rows"] = rows_of(meta, "resolutions", (
        ("content", "决议内容", True), ("owner", "责任人", True), ("deadline", "完成时间", False)), holes)
    meta["action_rows"] = rows_of(meta, "actions", (
        ("item", "待办事项", True), ("owner", "责任人", True), ("deadline", "期限", True),
        ("status", "状态", False)), holes)
    return meta


# ── 结构化区块 ────────────────────────────────────────────────────────────────
def table_html(cls, headers, rows, empty_hint):
    if not rows:
        return '<p class="doc-note">%s</p>' % empty_hint
    head = "".join("<th>%s</th>" % h for h in headers)
    body = "".join("<tr>%s</tr>" % "".join("<td>%s</td>" % c for c in row) for row in rows)
    return ('<table class="%s"><thead><tr>%s</tr></thead><tbody>%s</tbody></table>'
            % (cls, head, body))


def head_html(meta, holes):
    name = esc(meta["meeting_name"])
    title = esc(meta.get("title")) or (name if name.endswith("纪要") else name + "会议纪要")
    out = ['<p class="doc-head-title">%s</p>' % title]
    if esc(meta.get("minutes_no")):
        out.append('<p class="doc-head-no">%s</p>' % esc(meta["minutes_no"]))
    fields = (("会议名称", esc(meta.get("meeting_name")), True),
              ("会议时间", " ".join(x for x in (esc(meta.get("date")), esc(meta.get("time"))) if x), True),
              ("会议地点", esc(meta.get("location")), True),
              ("主持人", esc(meta.get("host")), True),
              ("记录人", esc(meta.get("recorder")), True))
    rows = []
    for label, value, required in fields:
        if not value and required:
            value = "【待填：%s】" % label
            holes.append(label)
        if value:
            rows.append('<tr><td class="meta-label">%s</td><td class="meta-value">%s</td></tr>' % (label, value))
    out.append('<table class="meeting-meta"><tbody>%s</tbody></table>' % "".join(rows))
    return "\n".join(out)


def sign_html(meta):
    date = esc(meta.get("date"))
    return ('<table class="sign-info"><tbody><tr>'
            '<td class="sign-cell"><p class="sign-line">记录人：_____________</p>'
            '<p class="sign-line">审核人：_____________</p></td>'
            '<td class="sign-cell"><p class="sign-line">批准人：_____________</p>'
            '<p class="sign-line">日　期：%s</p></td>'
            "</tr></tbody></table>" % (date or "_____________"))


def demote_headings(body):
    """美化：extract_body.py 只产 h1–h3，而纪要章节标题由脚本生成，原文标题整体降一级到 h2–h3。"""
    def repl(m):
        tag, attrs, text = m.group(1).lower(), m.group(2) or "", m.group(3)
        down = "h%d" % min(int(tag[1]) + 1, 3)
        return "<%s%s>%s</%s>" % (down, attrs, text, down)

    for level in ("h2", "h1"):
        body = re.sub(r"<(%s)((?:\s[^>]*)?)>(.*?)</\1>" % level, repl, body, flags=re.S | re.I)
    return body


def number_agendas(body, beautify, counter):
    """议题标题：<h2>标题</h2> → <h2 class="agenda-item">议题一：标题</h2>。"""
    def repl(m):
        attrs, text = m.group(1) or "", m.group(2)
        counter.append(1)
        if beautify:
            return '<h2 class="agenda-item"%s>%s</h2>' % (attrs, text)
        inner = re.sub(r"^\s*(?:议题\s*[一二三四五六七八九十\d]+\s*[：:、.]?|[一二三四五六七八九十]+、|\d+[.、])\s*",
                       "", text.strip(), count=1) or text.strip()
        return ('<h2 class="agenda-item"%s>议题%s：%s</h2>'
                % (attrs, cn_num(len(counter)), inner))

    return re.sub(r"<h2((?:\s[^>]*)?)>(.*?)</h2>", repl, body, flags=re.S | re.I)


def cn_num(n):
    if n <= 10:
        return CN[n - 1]
    if n < 20:
        return "十" + CN[n - 11]
    if n % 10 == 0:
        return CN[n // 10 - 1] + "十"
    return CN[n // 10 - 1] + "十" + CN[n % 10 - 1]


# ── 检查 ──────────────────────────────────────────────────────────────────────
def strip_tags(html):
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", html)).strip()


def para_texts(html):
    return [strip_tags(m.group(1)) for m in re.finditer(r"<p\b[^>]*>(.*?)</p>", html, re.S | re.I)]


def check(body, meta, agendas, beautify, problems, warnings):
    kind = meta["kind"]
    _desc, need_resolution, need_action = KINDS[kind]
    flat = strip_tags(body)

    if re.search(r"<h1\b", body, re.I) and not beautify:
        problems.append("body.html 用了 <h1>：章节标题（会议基本信息 / 出席人员 / 议题讨论 / 决议 / 待办）"
                        "由脚本生成，议题标题用 <h2>，议题内小节用 <h3>")
    if not agendas:
        problems.append("[块] body.html 没有议题：每个议题一个 <h2>，脚本编成「议题一：…」"
                        "（会议纪要必须有议题讨论）")
    if not beautify:
        seen = set()
        for text in para_texts(body):
            for pattern, name in GENERATED_P:
                if name not in seen and pattern.search(text):
                    seen.add(name)
                    problems.append("body.html 里写了「%s」（段落「%s」）：该区块由脚本按 meta.json 生成，"
                                    "正文只写议题讨论" % (name, text[:20]))
        if need_resolution and not meta["resolution_rows"]:
            problems.append("[块] %s 必须形成决议：在 meta.json 的 resolutions 写决议内容与责任人"
                            % KINDS[kind][0])
        if need_action and not meta["action_rows"]:
            problems.append("[块] %s 必须形成待办：在 meta.json 的 actions 写事项、责任人与期限"
                            % KINDS[kind][0])
        if not (meta["resolution_rows"] or meta["action_rows"]):
            problems.append("[块] 纪要既无决议也无待办：会议纪要的价值在于议定事项，"
                            "至少写一个 resolutions 或 actions")

    if not meta["attendee_rows"]:
        warnings.append("没有出席人员：在 meta.json 的 attendees 写姓名与部门，"
                        "取不到时写 [{\"name\": \"【待填：姓名】\", \"dept\": \"【待填：部门】\"}]")
    for row in meta["action_rows"]:
        if row[2] and not re.search(r"\d", row[2]):
            warnings.append("待办「%s」的期限「%s」没有具体日期：写成 2026-12-31 或「12月底前」"
                            % (row[0][:12], row[2]))
            break
    if re.search(r"[！!]|[\U0001F300-\U0001FAFF\u2600-\u27BF]", flat):
        warnings.append("议题讨论出现感叹号或表情符号：纪要是客观记录，改成陈述句")
    if re.search(r"我觉得|我认为|个人认为|感觉", flat):
        warnings.append("议题讨论出现主观表述：纪要只记录「谁提出了什么」，不加记录者个人判断")


# ── head 覆盖参数 ─────────────────────────────────────────────────────────────
def apply_overrides(head, margin, body_size, line_height):
    fmt = lambda x: ("%.2f" % x).rstrip("0").rstrip(".")  # noqa: E731
    if margin:
        try:
            top, right, bottom, left = (float(x) for x in margin.split(","))
        except ValueError:
            raise ValueError("--margin 格式应为 上,右,下,左（cm），如 2.54,2.8,2.54,2.8")
        if not all(0 <= x < 8 for x in (top, right, bottom, left)):
            raise ValueError("--margin 每边应在 0–8cm 之间")
        page_margin = " ".join(fmt(x) + "cm" for x in (top, right, bottom, left))
        head = re.sub(r"(@page\s*\{\s*margin:\s*)[^;]*", lambda m: m.group(1) + page_margin, head)
        head = re.sub(r"(--page-content-width\s*:\s*)[^;]*",
                      lambda m: m.group(1) + fmt(PAGE_WIDTH_CM - left - right) + "cm", head, 1)
    if body_size:
        if not 10 <= body_size <= 16:
            raise ValueError("--body-size 应在 10–16pt 之间（五号 10.5 / 小四 12 / 四号 14）")
        head = re.sub(r"(--fs-body\s*:\s*)[^;]*", lambda m: m.group(1) + fmt(body_size) + "pt", head, 1)
    if line_height:
        if not 1.0 <= line_height <= 3.0:
            raise ValueError("--line-height 应在 1.0–3.0 倍之间")
        head = re.sub(r"(--lh-body\s*:\s*)[^;]*", lambda m: m.group(1) + fmt(line_height), head, 1)
    return head


def assemble(title, body, margin, body_size, line_height):
    with open(HEAD, encoding="utf-8") as f:
        head = f.read()
    head = head.replace("{{TITLE}}", esc(title))
    head = apply_overrides(head, margin, body_size, line_height)
    return head + body.strip() + "\n</body>\n</html>\n"


# ── 门禁 ──────────────────────────────────────────────────────────────────────
def run_gate(out_path, problems, warnings):
    if not os.path.isfile(REVIEW):
        warnings.append("门禁未执行：找不到 html-review")
        return
    proc = subprocess.run([sys.executable, "-B", REVIEW, "--html", out_path,
                           "--genre", "meeting-minutes", "--require-page-furniture"],
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, universal_newlines=True)
    out = (proc.stdout or "").strip()
    try:
        res = json.loads(out)
    except ValueError:
        warnings.append("门禁未执行：%s" % (proc.stderr or out).strip()[-300:])
        return
    if proc.returncode == 2:
        warnings.append("门禁未执行：exit 2")
        return
    for issue in res.get("actionable_feedback") or []:
        issue = str(issue)
        (warnings if "WARNING" in issue else problems).append(issue)


# ── 主流程 ────────────────────────────────────────────────────────────────────
def main():
    ap = argparse.ArgumentParser(description="会议纪要构建")
    ap.add_argument("--dir", required=True, help="work_dir（output/<request_id>）")
    ap.add_argument("--beautify", action="store_true", help="已有纪要美化：不重编议题号，缺块只报 warning")
    ap.add_argument("--margin")
    ap.add_argument("--body-size", type=float)
    ap.add_argument("--line-height", type=float)
    args = ap.parse_args()

    stage2 = os.path.join(os.path.abspath(args.dir), "stage2")
    out_path = os.path.join(stage2, "formatted.html")
    holes = []
    try:
        meta = load_meta(stage2, holes)
        with open(os.path.join(stage2, "body.html"), encoding="utf-8") as f:
            body = f.read()
    except (OSError, ValueError) as e:
        print(json.dumps({"ok": False, "error": str(e)}, ensure_ascii=False))
        return 2

    problems, warnings = [], []
    if re.search(r"<style\b", body, re.I):
        warnings.append("body.html 里的 <style> 已忽略：纪要版式固化在 source/head.html，"
                        "改页边距 / 字号 / 行距用 --margin / --body-size / --line-height")
        body = re.sub(r"<style\b[^>]*>.*?</style>", "", body, flags=re.S | re.I)
    body = re.sub(r"<!DOCTYPE[^>]*>|</?(?:html|head|body)\b[^>]*>", "", body, flags=re.I)
    if args.beautify:
        body = demote_headings(body)

    counter = []
    agenda_body = number_agendas(body, args.beautify, counter)
    check(body, meta, len(counter), args.beautify, problems, warnings)

    parts = [head_html(meta, holes)]
    section = 1
    parts.append("<h1>%s、出席人员</h1>" % cn_num(section))
    parts.append(table_html("attendee-table", ("姓名", "部门", "职务", "参会方式"),
                            meta["attendee_rows"], "出席人员：【待填：出席人员名单】"))
    if meta["absentee_rows"]:
        parts.append(table_html("attendee-table", ("姓名", "部门", "缺席原因"), meta["absentee_rows"], ""))
    section += 1
    parts.append("<h1>%s、议题讨论</h1>" % cn_num(section))
    parts.append(agenda_body.strip())
    if meta["resolution_rows"]:
        section += 1
        parts.append("<h1>%s、决议事项</h1>" % cn_num(section))
        parts.append(table_html("resolution-list", ("决议事项", "责任人", "完成时间"),
                                meta["resolution_rows"], ""))
    if meta["action_rows"]:
        section += 1
        parts.append("<h1>%s、待办事项</h1>" % cn_num(section))
        parts.append(table_html("action-list", ("待办事项", "责任人", "期限", "状态"),
                                meta["action_rows"], ""))
    parts.append(sign_html(meta))

    try:
        doc = assemble(esc(meta.get("title")) or esc(meta["meeting_name"]),
                       "\n".join(parts), args.margin, args.body_size, args.line_height)
    except ValueError as e:
        print(json.dumps({"ok": False, "error": str(e)}, ensure_ascii=False))
        return 2
    with open(out_path, "w", encoding="utf-8") as f:
        f.write(doc)

    body_holes = PLACEHOLDER.findall(body)
    if holes:
        warnings.append("会议信息 / 名单待填 %d 项（交付说明列给用户）：%s"
                        % (len(holes), "、".join(holes[:8])))
    if body_holes:
        warnings.append("议题讨论【待填】/【待核】%d 处（交付说明列给用户）：%s"
                        % (len(body_holes), "、".join(body_holes[:6])))
    run_gate(out_path, problems, warnings)

    print(json.dumps({"ok": not problems, "out_path": out_path, "kind": meta["kind"],
                      "agendas": len(counter), "attendees": len(meta["attendee_rows"]),
                      "resolutions": len(meta["resolution_rows"]), "actions": len(meta["action_rows"]),
                      "placeholders": len(holes) + len(body_holes),
                      "problems": problems, "warnings": warnings}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
