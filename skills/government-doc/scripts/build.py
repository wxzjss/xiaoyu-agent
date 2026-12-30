#!/usr/bin/env python3
# Copyright (c) 2026, Tencent Inc.
"""公文构建（起草 / 美化）：stage2/body.html + stage2/meta.json → stage2/formatted.html。

版式按 GB/T 9704—2012《党政机关公文格式》固化在 source/head.html，脚本生成版头、标题、
主送机关、层次序数、附件说明、发文机关署名与成文日期、附件分页、版记，模型只写正文。

脚本生成的部分（模型不写）：
  · 版头：份号、密级和保密期限、紧急程度、发文机关标志（红）、发文字号（上行文含签发人）、红色分隔线
  · 公文标题（小标宋二号居中）、主送机关（顶格 + 全角冒号）
  · 层次序数：h2 → 一、  h3 → （一）  h4 → 1.（第四层（1）由模型写在段首）
  · 附件说明「附件：1.×××」、发文机关署名、成文日期（阿拉伯数字，月日不编虚位）
  · 附件另面编排（附件N + 居中标题）、版记（抄送机关、印发机关和印发日期、上下分隔线）
  · 页脚页码「— N —」

之后做文种必备要素核对与语体检查，再跑 html-review 门禁（genre government-doc）。

用法：python3 build.py --dir <work_dir> [--beautify] [--margin 上,右,下,左] [--body-size 16] [--line-height 1.75]
stdout：{"ok", "out_path", "doc_kind", "direction", "levels", "annexes",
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

# 《党政机关公文处理工作条例》第八条的 15 个法定文种 → (行文方向, 是否需要主送机关)
# 行文方向：up 上行文（标注签发人）/ down 下行文 / parallel 平行文 / notice 公布性（无主送机关）
KINDS = {
    "决议": ("down", True), "决定": ("down", True), "命令": ("down", True), "公报": ("notice", False),
    "公告": ("notice", False), "通告": ("notice", False), "意见": ("down", True), "通知": ("down", True),
    "通报": ("down", True), "报告": ("up", True), "请示": ("up", True), "批复": ("down", True),
    "议案": ("up", True), "函": ("parallel", True), "纪要": ("down", False),
}
DIRECTIONS = ("up", "down", "parallel", "notice")
# 文种 → 惯用结尾语（缺了只记 warning，个别文种无固定收束语）
CLOSINGS = {
    "通知": ("特此通知", "请遵照执行", "请认真贯彻执行"),
    "通报": ("特此通报",),
    "请示": ("妥否，请批示", "请予批准", "以上请示，请批复"),
    "报告": ("特此报告", "专此报告"),
    "批复": ("此复", "特此批复"),
    "函": ("特此函达", "请予支持", "专此函达", "顺致敬意"),
    "意见": ("请结合实际认真贯彻执行", "请遵照执行"),
}

PLACEHOLDER = re.compile(r"【待填[^】]*】|【待核[^】]*】")
CN = "一二三四五六七八九十"
# 正文里不该出现的版头 / 版记 / 落款要素（由脚本按 meta 生成，模型重复写会与版头重影）。
# 只看「整段就是这个要素」的段落——正文引用政策文号（〔2026〕1号）是正常写法，不能误判
GENERATED_P = (
    (re.compile(r"^[\u4e00-\u9fff]{0,12}〔\s*\d{4}\s*〕\s*\d+\s*号$"), "发文字号"),
    (re.compile(r"^签\s*发\s*人\s*[:：]"), "签发人"),
    (re.compile(r"^抄\s*送\s*[:：]"), "抄送机关"),
    (re.compile(r"印\s*发$"), "印发机关和印发日期"),
    (re.compile(r"^(?:绝密|机密|秘密)\s*★"), "密级和保密期限"),
    (re.compile(r"^\d{6}$"), "份号"),
)
# 公文语体红线（《党政机关公文处理工作条例》第十九条：庄重、准确、简洁）
TONE = (
    (r"[！!]", "感叹号"),
    (r"[\U0001F300-\U0001FAFF\u2600-\u27BF]", "表情符号"),
    (r"咱们|搞一下|挺好|特别棒|给力|点赞|小伙伴|大家伙", "口语与网络用语"),
)
# 层次序数：模型可能已写，统一剥掉后由脚本重编（GB/T 9704 7.3.4）
LEADING_NO = re.compile(r"^\s*(?:[（(][一二三四五六七八九十百零〇\d]+[)）]|[一二三四五六七八九十百零〇]+[、.．]|"
                        r"\d+\s*[.、．]|第[一二三四五六七八九十百零〇\d]+[条章节])\s*")


# ── meta ──────────────────────────────────────────────────────────────────────
def norm_date(value, field):
    """成文日期 / 印发日期：阿拉伯数字，年份标全称，月、日不编虚位（GB/T 9704 7.3.5.2）。"""
    text = str(value or "").strip()
    if not text:
        return ""
    m = re.match(r"^(\d{4})\D{1,2}(\d{1,2})\D{1,2}(\d{1,2})\D?$", text)
    if not m:
        raise ValueError("meta.%s 写成 2026-11-13 或 2026年11月13日（公文日期用阿拉伯数字，"
                         "年份标全称、月日不编虚位）：%s" % (field, text[:40]))
    year, month, day = (int(x) for x in m.groups())
    if not (1 <= month <= 12 and 1 <= day <= 31):
        raise ValueError("meta.%s 的月或日超出范围：%s" % (field, text[:40]))
    return "%d年%d月%d日" % (year, month, day)


def load_meta(stage2):
    with open(os.path.join(stage2, "meta.json"), encoding="utf-8") as f:
        meta = json.load(f)
    if not isinstance(meta, dict):
        raise ValueError("meta.json 应为一个对象")
    kind = (meta.get("doc_kind") or "").strip()
    if kind not in KINDS:
        raise ValueError("meta.doc_kind 应为 15 个法定文种之一：%s" % " / ".join(KINDS))
    meta["doc_kind"] = kind
    if not (meta.get("title") or "").strip():
        raise ValueError("meta.json 需要 title（公文标题，如「关于××工作的通知」）")
    direction = (meta.get("direction") or "").strip() or KINDS[kind][0]
    if direction not in DIRECTIONS:
        raise ValueError("meta.direction 只能是 up（上行文）/ down（下行文）/ parallel（平行文）/ "
                         "notice（公布性文种，无主送机关）")
    meta["direction"] = direction
    serial = str(meta.get("serial_no") or "").strip()
    if serial and not re.match(r"^\d{1,6}$", serial):
        raise ValueError("meta.serial_no（份号）是 1–6 位阿拉伯数字，脚本按 6 位编虚位")
    meta["serial_no"] = serial.zfill(6) if serial else ""
    meta["sign_date"] = norm_date(meta.get("sign_date"), "sign_date")
    meta["print_date"] = norm_date(meta.get("print_date"), "print_date")
    attachments = meta.get("attachments") or []
    if not isinstance(attachments, list) or any(not str(a).strip() for a in attachments):
        raise ValueError("meta.attachments 是附件题名数组，如 [\"重点任务分工表\"]；没有附件就不写")
    meta["attachments"] = [str(a).strip() for a in attachments]
    return meta


# ── 版头 / 落款 / 版记 ─────────────────────────────────────────────────────────
def esc(text):
    return re.sub(r"[<>&]", "", str(text or "")).strip()


def head_html(meta, holes):
    """版头：份号 → 密级 → 紧急程度 → 发文机关标志 → 发文字号（+ 签发人）→ 红色分隔线。"""
    out = []
    if meta["serial_no"]:
        out.append('<p class="doc-serial">%s</p>' % meta["serial_no"])
    if esc(meta.get("secrecy")):
        out.append('<p class="doc-secrecy">%s</p>' % esc(meta["secrecy"]))
    if esc(meta.get("urgency")):
        out.append('<p class="doc-urgency">%s</p>' % esc(meta["urgency"]))

    issuer = esc(meta.get("issuer"))
    if not issuer:
        issuer = "【待填：发文机关名称】"
        holes.append("发文机关名称")
    mark = esc(meta.get("issuer_mark")) if "issuer_mark" in meta else "文件"
    out.append('<p class="doc-issuer">%s</p>' % (issuer + mark))

    number = esc(meta.get("doc_number"))
    if not number:
        number = "【待填：发文字号】"
        holes.append("发文字号")
    if meta["direction"] == "up":
        signer = esc(meta.get("signer"))
        if not signer:
            signer = "【待填：签发人】"
            holes.append("签发人")
        out.append('<table class="doc-number-row"><tbody><tr>'
                   '<td class="doc-number-cell"><p class="doc-number-text">%s</p></td>'
                   '<td class="doc-number-cell"><p class="doc-signer-text">签发人：%s</p></td>'
                   "</tr></tbody></table>" % (number, signer))
    else:
        out.append('<p class="doc-number">%s</p>' % number)
    out.append('<hr class="doc-redline">')
    out.append('<h1 class="gov-doc-title">%s</h1>' % esc(meta["title"]))

    if meta["direction"] != "notice":
        recipient = esc(meta.get("recipient"))
        if not recipient:
            recipient = "【待填：主送机关】"
            holes.append("主送机关")
        recipient = recipient.rstrip("：:")
        out.append('<p class="doc-recipient">%s：</p>' % recipient)
    return "\n".join(out)


def tail_html(meta, holes):
    """附件说明 + 发文机关署名 + 成文日期（GB/T 9704 7.3.4.2、7.3.5）。"""
    out = []
    if meta["attachments"]:
        items = "　　".join("%d.%s" % (i, esc(name)) for i, name in enumerate(meta["attachments"], 1))
        out.append('<p class="doc-attach">附件：%s</p>' % items)
    org = esc(meta.get("sign_org")) or esc(meta.get("issuer"))
    if not org:
        org = "【待填：发文机关署名】"
        holes.append("发文机关署名")
    date = meta["sign_date"]
    if not date:
        date = "【待填：成文日期】"
        holes.append("成文日期")
    out.append('<p class="issuer-sign">%s</p>' % org)
    out.append('<p class="doc-date">%s</p>' % date)
    return "\n".join(out)


def record_html(meta):
    """版记：上分隔线 → 抄送机关 → 印发机关和印发日期（末条分隔线落在单元格下框线）。"""
    copy_to = esc(meta.get("copy_to"))
    print_org = esc(meta.get("print_org"))
    print_date = meta["print_date"]
    if not (copy_to or print_org or print_date):
        return ""
    out = ['<hr class="doc-record-line">']
    if copy_to:
        out.append('<p class="doc-copy-to">抄送：%s。</p>' % copy_to.rstrip("。"))
    out.append('<table class="doc-record"><tbody><tr>'
               '<td class="doc-record-cell"><p class="doc-print-org">%s</p></td>'
               '<td class="doc-record-cell"><p class="doc-print-date">%s</p></td>'
               "</tr></tbody></table>"
               % (print_org, (print_date + "印发") if print_date else ""))
    return "\n".join(out)


# ── 正文：层次序数与附件切分 ───────────────────────────────────────────────────
def demote_headings(body):
    """美化：extract_body.py 只产 h1–h3，而公文层次用 h2–h4，整体降一级（附件标题不动）。"""
    def repl(m):
        tag, attrs, text = m.group(1).lower(), m.group(2) or "", m.group(3)
        if tag == "h1" and "annex" in attrs:
            return m.group(0)
        down = "h%d" % (int(tag[1]) + 1)
        return "<%s%s>%s</%s>" % (down, attrs, text, down)

    for level in ("h3", "h2", "h1"):
        body = re.sub(r"<(%s)((?:\s[^>]*)?)>(.*?)</\1>" % level, repl, body, flags=re.S | re.I)
    return body


def number_body(body, beautify, counts):
    """h2 → 一、  h3 → （一）  h4 → 1.；下级在上级变化时重新起算（GB/T 9704 7.3.4）。"""
    state = {"h2": 0, "h3": 0, "h4": 0}

    def repl(m):
        tag, attrs, text = m.group(1).lower(), m.group(2), m.group(3)
        counts[tag] = counts.get(tag, 0) + 1
        inner = LEADING_NO.sub("", text.strip(), count=1) or text.strip()
        if beautify:
            return "<%s%s>%s</%s>" % (tag, attrs, text, tag)
        if tag == "h2":
            state["h2"] += 1
            state["h3"] = state["h4"] = 0
            return "<h2%s>%s、%s</h2>" % (attrs, cn_num(state["h2"]), inner)
        if tag == "h3":
            state["h3"] += 1
            state["h4"] = 0
            return "<h3%s>（%s）%s</h3>" % (attrs, cn_num(state["h3"]), inner)
        state["h4"] += 1
        return "<h4%s>%d.%s</h4>" % (attrs, state["h4"], inner)

    return re.sub(r"<(h[234])((?:\s[^>]*)?)>(.*?)</\1>", repl, body, flags=re.S | re.I)


def cn_num(n):
    if n <= 10:
        return CN[n - 1]
    if n < 20:
        return "十" + CN[n - 11]
    if n % 10 == 0:
        return CN[n // 10 - 1] + "十"
    return CN[n // 10 - 1] + "十" + CN[n % 10 - 1]


def split_annexes(body):
    """<h1 class="annex">题名</h1> 之后的内容切成附件；返回 (正文, [(题名, 内容), …])。"""
    marks = list(re.finditer(r'<h1\b[^>]*\bclass\s*=\s*["\'][^"\']*\bannex\b[^"\']*["\'][^>]*>(.*?)</h1>',
                             body, re.S | re.I))
    if not marks:
        return body, []
    main = body[:marks[0].start()]
    annexes = []
    for i, m in enumerate(marks):
        end = marks[i + 1].start() if i + 1 < len(marks) else len(body)
        title = re.sub(r"<[^>]+>", "", m.group(1)).strip()
        annexes.append((title, body[m.end():end].strip()))
    return main, annexes


def annex_html(index, title, content):
    out = ['<p class="annex-no">附件%d</p>' % index]
    if title:
        out.append('<p class="annex-title">%s</p>' % esc(title))
    out.append(content)
    if not re.search(r"</(?:p|table|ul|ol)>\s*$", content, re.I):
        out.append("<p>　</p>")
    return "\n".join(out)


# ── 检查 ──────────────────────────────────────────────────────────────────────
def strip_tags(html):
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", html)).strip()


def para_texts(html):
    return [strip_tags(m.group(1)) for m in re.finditer(r"<p\b[^>]*>(.*?)</p>", html, re.S | re.I)]


def check_body(body, meta, beautify, problems, warnings):
    kind = meta["doc_kind"]
    flat = strip_tags(body)
    stray_h1 = [m for m in re.finditer(r"<h1\b((?:\s[^>]*)?)>", body, re.I)
                if "annex" not in (m.group(1) or "")]
    if stray_h1 and not beautify:
        problems.append("body.html 用了 %d 个 <h1>：公文标题由脚本按 meta.title 生成，"
                        "正文层次用 h2 / h3 / h4，附件标题用 <h1 class=\"annex\">" % len(stray_h1))
    if not beautify:
        if re.search(r"<hr\b", body, re.I):
            problems.append("body.html 里写了 <hr>：红色分隔线与版记分隔线由脚本生成，正文不画线")
        seen = set()
        for text in para_texts(body):
            for pattern, name in GENERATED_P:
                if name not in seen and pattern.search(text):
                    seen.add(name)
                    problems.append("body.html 里写了「%s」（段落「%s」）：版头、落款、版记由脚本按 "
                                    "meta.json 生成，正文只写事由与事项" % (name, text[:20]))
    if not re.search(r"</p>", body, re.I):
        problems.append("body.html 没有 <p> 段落：公文正文每个自然段一个 <p>（脚本按国标补左空二字）")
    if kind != "纪要" and not meta["title"].strip().endswith(kind):
        problems.append("公文标题应由发文机关名称、事由和文种组成，须以文种「%s」结尾（GB/T 9704 7.2.5）："
                        "现为「%s」" % (kind, meta["title"][:40]))
    if kind == "请示" and re.search(r"[、，,]", esc(meta.get("recipient"))):
        problems.append("请示只能写一个主送机关（《公文处理工作条例》第十六条）：现为「%s」"
                        % esc(meta["recipient"])[:40])
    if meta["direction"] == "notice" and esc(meta.get("recipient")):
        warnings.append("%s 属公布性文种，一般不标主送机关；meta.recipient 已忽略" % kind)

    closings = CLOSINGS.get(kind)
    if closings and not any(c in flat for c in closings):
        warnings.append("%s 缺惯用收束语：结尾补一句「%s」" % (kind, closings[0]))
    for pattern, name in TONE:
        if re.search(pattern, flat):
            warnings.append("正文出现%s：公文语体要庄重准确，改成陈述句" % name)
    if re.search(r"[（(]\s*\d{4}\s*[)）]\s*\d+\s*号", flat):
        warnings.append("政策文号的年份用六角括号〔〕，不用圆括号（）")
    if re.search(r"《[^》]{0,30}(办法|条例|规定|意见|通知)》(?!（)", flat) and "〔" not in flat:
        warnings.append("引用法规政策建议写全称并附文号（如《××办法》（××发〔2026〕1号）），"
                        "文号不确定时标【待核：文号】")


# ── head 覆盖参数 ─────────────────────────────────────────────────────────────
def apply_overrides(head, margin, body_size, line_height):
    fmt = lambda x: ("%.2f" % x).rstrip("0").rstrip(".")  # noqa: E731
    if margin:
        try:
            top, right, bottom, left = (float(x) for x in margin.split(","))
        except ValueError:
            raise ValueError("--margin 格式应为 上,右,下,左（cm），如 3.7,2.6,3.5,2.8")
        if not all(0 <= x < 8 for x in (top, right, bottom, left)):
            raise ValueError("--margin 每边应在 0–8cm 之间")
        page_margin = " ".join(fmt(x) + "cm" for x in (top, right, bottom, left))
        head = re.sub(r"(@page\s*\{\s*margin:\s*)[^;]*", lambda m: m.group(1) + page_margin, head)
        head = re.sub(r"(--page-content-width\s*:\s*)[^;]*",
                      lambda m: m.group(1) + fmt(PAGE_WIDTH_CM - left - right) + "cm", head, 1)
    if body_size:
        if not 12 <= body_size <= 18:
            raise ValueError("--body-size 应在 12–18pt 之间（国标三号 = 16pt，小四 = 12pt）")
        for var in ("--fs-body", "--fs-h1", "--fs-h2", "--fs-h3"):
            head = re.sub(r"(%s\s*:\s*)[^;]*" % var, lambda m: m.group(1) + fmt(body_size) + "pt", head, 1)
    if line_height:
        if not 1.0 <= line_height <= 3.0:
            raise ValueError("--line-height 应在 1.0–3.0 倍之间（国标 28 磅行距 ≈ 1.75）")
        head = re.sub(r"(--lh-body\s*:\s*)[^;]*", lambda m: m.group(1) + fmt(line_height), head, 1)
    return head


def assemble(title, sections, margin, body_size, line_height):
    with open(HEAD, encoding="utf-8") as f:
        head = f.read()
    head = head.replace("{{TITLE}}", esc(title))
    head = apply_overrides(head, margin, body_size, line_height)
    return head + "\n".join(sections).strip() + "\n</body>\n</html>\n"


# ── 门禁 ──────────────────────────────────────────────────────────────────────
def run_gate(out_path, problems, warnings):
    if not os.path.isfile(REVIEW):
        warnings.append("门禁未执行：找不到 html-review")
        return
    proc = subprocess.run([sys.executable, "-B", REVIEW, "--html", out_path,
                           "--genre", "government-doc", "--require-page-furniture"],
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
    ap = argparse.ArgumentParser(description="公文构建")
    ap.add_argument("--dir", required=True, help="work_dir（output/<request_id>）")
    ap.add_argument("--beautify", action="store_true", help="已有公文美化：不重编层次序数，正文问题只报 warning")
    ap.add_argument("--margin")
    ap.add_argument("--body-size", type=float)
    ap.add_argument("--line-height", type=float)
    args = ap.parse_args()

    stage2 = os.path.join(os.path.abspath(args.dir), "stage2")
    out_path = os.path.join(stage2, "formatted.html")
    try:
        meta = load_meta(stage2)
        with open(os.path.join(stage2, "body.html"), encoding="utf-8") as f:
            body = f.read()
    except (OSError, ValueError) as e:
        print(json.dumps({"ok": False, "error": str(e)}, ensure_ascii=False))
        return 2

    problems, warnings, holes = [], [], []
    if re.search(r"<style\b", body, re.I):
        warnings.append("body.html 里的 <style> 已忽略：公文版式按 GB/T 9704 固化在 source/head.html，"
                        "改页边距 / 字号 / 行距用 --margin / --body-size / --line-height")
        body = re.sub(r"<style\b[^>]*>.*?</style>", "", body, flags=re.S | re.I)
    body = re.sub(r"<!DOCTYPE[^>]*>|</?(?:html|head|body)\b[^>]*>", "", body, flags=re.I)
    if args.beautify:
        body = demote_headings(body)

    check_body(body, meta, args.beautify, problems, warnings)
    main_body, annexes = split_annexes(body)
    counts = {}
    main_body = number_body(main_body, args.beautify, counts)

    sections = ['<section role="body">\n%s\n%s\n%s\n</section>'
                % (head_html(meta, holes), main_body.strip(), tail_html(meta, holes))]
    for i, (title, content) in enumerate(annexes, 1):
        sections.append('<section role="annex">\n%s\n</section>'
                        % annex_html(i, title, number_body(content, args.beautify, counts)))
    record = record_html(meta)
    if record:
        sections[-1] = sections[-1].replace("</section>", record + "\n</section>")

    try:
        doc = assemble(meta["title"], sections, args.margin, args.body_size, args.line_height)
    except ValueError as e:
        print(json.dumps({"ok": False, "error": str(e)}, ensure_ascii=False))
        return 2
    with open(out_path, "w", encoding="utf-8") as f:
        f.write(doc)

    body_holes = PLACEHOLDER.findall(main_body + "".join(c for _t, c in annexes))
    if holes:
        warnings.append("版头 / 落款待填 %d 项（交付说明列给用户）：%s" % (len(holes), "、".join(holes)))
    if body_holes:
        warnings.append("正文【待填】/【待核】%d 处（交付说明列给用户）：%s"
                        % (len(body_holes), "、".join(body_holes[:6])))
    if not record:
        warnings.append("未生成版记：需要抄送机关或印发机关时在 meta.json 写 copy_to / print_org / print_date")
    warnings.append("成文日期处的印章需打印后人工加盖，脚本不画印章")
    run_gate(out_path, problems, warnings)

    print(json.dumps({"ok": not problems, "out_path": out_path, "doc_kind": meta["doc_kind"],
                      "direction": meta["direction"],
                      "levels": {k: counts.get(k, 0) for k in ("h2", "h3", "h4")},
                      "annexes": len(annexes),
                      "placeholders": len(holes) + len(body_holes),
                      "problems": problems, "warnings": warnings}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
