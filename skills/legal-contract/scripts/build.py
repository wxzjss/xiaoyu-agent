#!/usr/bin/env python3
# Copyright (c) 2026, Tencent Inc.
"""合同构建（起草 / 美化）：stage2/body.html + stage2/meta.json → stage2/formatted.html。

脚本生成的部分（模型不写）：封面（合同编号 / 标题 / 当事人 / 签订日期等字段，可带 Logo 占位）、
标题、合同编号 / 签订地点 / 签订日期、当事人信息、默认鉴于条款、条款编号（第X章 / 第X条；英文 PART N / N. / N.k）、
条款互引（data-ref）、金额大写（data-amount）、「（以下无正文）」/ IN WITNESS WHEREOF、签署栏、附件标题与分页、
表格框线、页脚「第 X 页 共 Y 页」/ "Page X of Y"。
之后做必备条款核对与 CT 规则检查（contract_lib.analyze），再跑 html-review 门禁（genre legal-contract）。

用法：python3 build.py --dir <work_dir> [--beautify] [--margin 上,右,下,左] [--body-size 12] [--line-height 1.5]
stdout：{"ok": bool, "out_path": "...", "type": "...", "lang": "zh|en", "cover": bool, "articles": N, "annexes": N,
         "placeholders": N, "missing": [...], "problems": [...], "warnings": [...]}
"""
import argparse
import json
import os
import re
import struct
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.normpath(os.path.join(HERE, "..", "..", "base", "scripts")))
from contract_lib import (ANNEX, CHAP, CHAP_EN, CODES, LANGS, PARTIES_EN, TYPES, Node, analyze,  # noqa: E402
                          annex_match, art_match, blocks_of, cn_int, describe, el, format_amount, format_amount_en,
                          parse, serialize, to_decimal, top_blocks)
import plugin_root  # noqa: E402

PLUGIN = plugin_root.find()  # 源码树比打包产物多一层 local/online，不能写死 ".."
SOURCE = os.path.join(HERE, "..", "source")
HEADS = {"zh": os.path.join(SOURCE, "head.html"), "en": os.path.join(SOURCE, "head-en.html")}
LOGO_PLACEHOLDER = os.path.normpath(os.path.join(SOURCE, "logo-placeholder.png"))
REVIEW = os.path.join(PLUGIN, "skills", "html-review", "scripts", "review_html.py")
PAGE_WIDTH_CM = 21.0
LOGO_BOX_PX = (150, 54)  # 封面 Logo 最大宽高

# build.py 读取的 meta 字段（门禁对照 layout.md §1）
META_KEYS = ("type", "lang", "title", "contract_no", "sign_place", "sign_date", "parties", "purpose", "recital",
             "stance", "term_months", "cover", "logo", "project", "term", "currency")
PARTY_KEYS = ("role", "role_label", "kind", "name", "credit_code", "legal_rep", "address", "contact", "phone",
              "email", "id_no", "fields")
KINDS = ("org", "person")
STANCES = ("中立", "甲方", "乙方")
PLACEHOLDERS = {"zh": "【待填】", "en": "[●]"}
LOGO_PLACEHOLDER_WORDS = ("占位", "placeholder")

# (字段, 标签, 缺省时是否留【待填】)
ORG_FIELDS = (("credit_code", "统一社会信用代码", True), ("legal_rep", "法定代表人", True),
              ("address", "住所", True), ("contact", "联系人", False), ("phone", "联系电话", True),
              ("email", "电子邮箱", False))
PERSON_FIELDS = (("id_no", "居民身份证号码", True), ("address", "住址", True), ("phone", "联系电话", True),
                 ("email", "电子邮箱", False))
ORG_FIELDS_EN = (("credit_code", "Registration No.", True), ("legal_rep", "Legal Representative", True),
                 ("address", "Registered Address", True), ("contact", "Contact Person", False), ("phone", "Tel", True),
                 ("email", "Email", False))
PERSON_FIELDS_EN = (("id_no", "ID / Passport No.", True), ("address", "Address", True), ("phone", "Tel", True),
                    ("email", "Email", False))

# 封面字段：COVER_REQUIRED 里的字段没有值也显示（留空线供手填），其余有值才显示；当事人一行一方（中文）
COVER_REQUIRED = {
    "tech": ("project", "sign_date", "sign_place", "term"),
    "service": ("project", "sign_date", "sign_place", "term"),
    "sale": ("sign_date", "sign_place"),
    "lease": ("sign_date",),
    "labor": ("sign_date",),
    "framework": ("sign_date", "sign_place"),
    "general": ("sign_date", "sign_place"),
    "nda": ("sign_date",),
}
COVER_LABELS = {
    "zh": {"contract_no": "合同编号", "project": "项目名称", "sign_date": "签订日期", "sign_place": "签订地点",
           "term": "有效期限"},
    "en": {"contract_no": "Contract No.", "project": "Project", "sign_date": "Date", "sign_place": "Place of Signing",
           "term": "Term"},
}
COVER_DENSE_ROWS = 6  # 字段行超过此数时收紧封面留白，保证一页放下


# ── meta ──────────────────────────────────────────────────────────────────────
def _resolve_logo(logo):
    """meta.logo：true / "占位" → 占位图；绝对路径 → 用户 Logo；不生成 Logo。返回 (路径或 None, 是否占位)。"""
    if logo in (None, False, ""):
        return None, False
    if logo is True or (isinstance(logo, str) and logo.strip().lower() in LOGO_PLACEHOLDER_WORDS):
        return LOGO_PLACEHOLDER, True
    if not isinstance(logo, str):
        raise ValueError("meta.logo 只能是 true / \"占位\"（用占位图）或 Logo 图片的绝对路径")
    path = logo.strip()
    if not os.path.isabs(path) or not os.path.isfile(path):
        raise ValueError("meta.logo 的图片不存在或不是绝对路径：%s（没有 Logo 文件时写 \"占位\"）" % path)
    if not re.search(r"\.(png|jpe?g)$", path, re.I):
        raise ValueError("meta.logo 只支持 PNG / JPG")
    return path, False


def load_meta(stage2):
    """→ (meta, notes)；notes 是给 warnings 的提示。"""
    with open(os.path.join(stage2, "meta.json"), encoding="utf-8") as f:
        meta = json.load(f)
    if not isinstance(meta, dict) or meta.get("type") not in TYPES:
        raise ValueError("meta.json 的 type 应为：%s" % " / ".join(TYPES))
    if not (meta.get("title") or "").strip():
        raise ValueError("meta.json 需要 title（合同名称）")
    if meta.get("stance") not in (None, "") + STANCES:
        raise ValueError("meta.stance 只能是 %s" % " / ".join(STANCES))
    lang = meta.get("lang") or "zh"
    if lang not in LANGS:
        raise ValueError("meta.lang 只能是 zh（中文合同）/ en（英文合同）")
    meta["lang"] = lang
    if lang == "en":
        cur = str(meta.get("currency") or "RMB").strip().upper()
        if not re.match(r"^[A-Z]{3}$", cur):
            raise ValueError("meta.currency 写三位币种代码，如 RMB / USD / EUR / HKD")
        meta["currency"] = cur
    notes = []
    cover = meta.get("cover")
    if cover is None:
        cover = meta["type"] != "nda"
    if not isinstance(cover, bool):
        raise ValueError("meta.cover 只能是 true / false（不写时保密协议无封面、其他类型有封面）")
    meta["cover"] = cover
    meta["logo"], meta["logo_placeholder"] = _resolve_logo(meta.get("logo"))
    if meta["logo"] and not cover:
        notes.append("meta.logo 只放在封面上，cover 为 false，Logo 未使用")
    defaults = PARTIES_EN[meta["type"]] if lang == "en" else TYPES[meta["type"]]["parties"]
    parties = meta.get("parties")
    if parties is None:
        parties = [{"role": r} for r, _k, _l in defaults]
    if not isinstance(parties, list) or len(parties) < 2:
        raise ValueError("meta.parties 至少两方，如 [{\"role\": \"甲方\", \"name\": \"…\"}, {\"role\": \"乙方\", …}]")
    roles = set()
    for i, p in enumerate(parties):
        if not isinstance(p, dict) or not (p.get("role") or "").strip():
            raise ValueError("meta.parties[%d] 需要 role（甲方 / 乙方 / 丙方；英文 Party A / Party B）" % i)
        if p["role"] in roles:
            raise ValueError("meta.parties 的 role 重复：%s" % p["role"])
        roles.add(p["role"])
        if i < len(defaults):
            p.setdefault("kind", defaults[i][1])
            p.setdefault("role_label", defaults[i][2])
        p.setdefault("kind", "org")
        if p["kind"] not in KINDS:
            raise ValueError("meta.parties[%d].kind 只能是 org（单位）/ person（自然人）" % i)
        fields = p.get("fields") or []
        if not (isinstance(fields, list) and all(isinstance(x, list) and len(x) == 2 for x in fields)):
            raise ValueError("meta.parties[%d].fields 应为 [[\"标签\", \"值\"], …]" % i)
    meta["parties"] = parties
    return meta, notes


def _s(v):
    return v.strip() if isinstance(v, str) else ("" if v is None else str(v))


def _val(v, label, counter, lang="zh"):
    v = _s(v)
    if v:
        return v
    counter.append(label)
    return PLACEHOLDERS[lang]


def party_title(p):
    return p["role"] + ("（%s）" % p["role_label"] if p.get("role_label") else "")


def party_title_en(p):
    return p["role"] + (' (the "%s")' % p["role_label"] if p.get("role_label") else "")


def doc_noun(meta):
    return "Contract" if meta["type"] == "labor" else "Agreement"


# ── 首部 ──────────────────────────────────────────────────────────────────────
def head_nodes(meta, placeholders):
    if meta["lang"] == "en":
        return head_nodes_en(meta, placeholders)
    nodes = [el("p", {"class": "contract-title"}, meta["title"].strip())]
    for key, label in (("contract_no", "合同编号"), ("sign_place", "签订地点"), ("sign_date", "签订日期")):
        if _s(meta.get(key)):
            nodes.append(el("p", {"class": "contract-meta"}, "%s：%s" % (label, _s(meta[key]))))
    info = el("div", {"class": "party-info"})
    labor = meta["type"] == "labor"
    for p in meta["parties"]:
        noun = "姓名" if p["kind"] == "person" else "名称"
        info.append(el("p", {"class": "party-name"},
                        "%s：%s" % (party_title(p), _val(p.get("name"), p["role"] + noun, placeholders))))
        for key, label, required in (PERSON_FIELDS if p["kind"] == "person" else ORG_FIELDS):
            if key == "legal_rep" and labor:
                label = "法定代表人（主要负责人）"
            if required or _s(p.get(key)):
                info.append(el("p", {"class": "party-field"},
                               "%s：%s" % (label, _val(p.get(key), p["role"] + label, placeholders))))
        for label, value in p.get("fields") or []:
            info.append(el("p", {"class": "party-field"},
                           "%s：%s" % (label, _val(value, p["role"] + str(label), placeholders))))
    nodes.append(info)
    recital = meta.get("recital")
    if recital is None:
        recital = default_recital(meta)
    if isinstance(recital, str) and recital.strip():
        nodes.append(el("p", {"class": "recital"}, recital.strip()))
    return nodes


def head_nodes_en(meta, placeholders):
    title = meta["title"].strip()
    nodes = [el("p", {"class": "contract-title"}, title.upper())]
    if _s(meta.get("contract_no")):
        nodes.append(el("p", {"class": "contract-meta"}, "Contract No.: %s" % _s(meta["contract_no"])))
    noun = doc_noun(meta)
    when = ("on %s" % _s(meta["sign_date"])) if _s(meta.get("sign_date")) else "as of the date last signed below"
    where = (" in %s" % _s(meta["sign_place"])) if _s(meta.get("sign_place")) else ""
    nodes.append(el("p", {"class": "contract-intro"},
                    'This %s (this "%s") is entered into %s%s by and between:' % (title, noun, when, where)))
    info = el("div", {"class": "party-info"})
    labor = meta["type"] == "labor"
    for p in meta["parties"]:
        info.append(el("p", {"class": "party-name"},
                        "%s: %s" % (party_title_en(p), _val(p.get("name"), "%s name" % p["role"], placeholders, "en"))))
        for key, label, required in (PERSON_FIELDS_EN if p["kind"] == "person" else ORG_FIELDS_EN):
            if key == "legal_rep" and labor:
                label = "Legal Representative (Principal)"
            if required or _s(p.get(key)):
                info.append(el("p", {"class": "party-field"},
                               "%s: %s" % (label, _val(p.get(key), "%s %s" % (p["role"], label), placeholders, "en"))))
        for label, value in p.get("fields") or []:
            info.append(el("p", {"class": "party-field"},
                           "%s: %s" % (label, _val(value, "%s %s" % (p["role"], label), placeholders, "en"))))
    nodes.append(info)
    recital = meta.get("recital")
    if recital is None:
        recital = default_recital_en(meta)
    if isinstance(recital, str) and recital.strip():
        nodes.append(el("p", {"class": "recital"}, recital.strip()))
    return nodes


def default_recital(meta):
    cfg = TYPES[meta["type"]]
    roles = "、".join(p["role"] for p in meta["parties"])
    purpose = (meta.get("purpose") or "").strip() or re.sub(r"(合同|协议|合同书|协议书)$", "", meta["title"].strip())
    if meta["type"] == "labor":
        return ("根据%s及有关法律法规的规定，%s遵循合法、公平、平等自愿、协商一致、诚实信用的原则，"
                "签订本合同，共同遵守本合同所列条款。" % (cfg["law"], roles))
    if meta["type"] == "nda":
        return ("鉴于%s拟就%s开展洽谈或合作，其间一方可能向另一方披露保密信息。为保护保密信息，%s根据%s"
                "及有关法律法规的规定，经友好协商，达成如下协议：" % (roles, purpose, roles, cfg["law"]))
    return ("根据%s及有关法律法规的规定，%s在平等、自愿、公平、诚实信用的基础上，就%s事宜经友好协商，"
            "达成如下协议，以资共同遵守：" % (cfg["law"], roles, purpose))


def default_recital_en(meta):
    purpose = _s(meta.get("purpose"))
    if meta["type"] == "labor":
        return ("In accordance with the Labour Law of the People's Republic of China, the Labour Contract Law of the "
                "People's Republic of China and other applicable laws and regulations, the Parties, following the "
                "principles of lawfulness, fairness, equality, voluntariness, consensus and good faith, enter into "
                "this Contract and agree to abide by the terms set out below:")
    if meta["type"] == "nda":
        return ('WHEREAS, the Parties intend to discuss or engage in %s (the "Purpose"), in the course of which either '
                "Party may disclose Confidential Information to the other Party; NOW, THEREFORE, the Parties agree "
                "as follows:" % (purpose or "a potential business relationship"))
    lead = ("WHEREAS, the Parties wish to cooperate in respect of %s; " % purpose) if purpose else ""
    return lead + ("NOW, THEREFORE, in consideration of the mutual covenants set out herein, the Parties, through "
                   "friendly negotiation, agree as follows:")


# ── 封面 ──────────────────────────────────────────────────────────────────────
def _image_size(path):
    """PNG / JPEG 像素尺寸，读不出返回 None。"""
    try:
        with open(path, "rb") as f:
            head = f.read(26)
            if head[:8] == b"\x89PNG\r\n\x1a\n":
                return struct.unpack(">II", head[16:24])
            if head[:2] != b"\xff\xd8":
                return None
            f.seek(2)
            while True:
                marker, size = struct.unpack(">HH", f.read(4))
                if 0xFFC0 <= marker <= 0xFFCF and marker not in (0xFFC4, 0xFFC8, 0xFFCC):
                    h, w = struct.unpack(">xHH", f.read(5))
                    return w, h
                f.seek(size - 2, 1)
    except (OSError, struct.error):
        return None


def fit_size(path, max_w, max_h):
    w, h = _image_size(path) or (max_w, max_h)
    scale = min(max_w / float(w), max_h / float(h))
    return max(1, int(round(w * scale))), max(1, int(round(h * scale)))


def _blank_cell(cls):
    return el("td", {"class": cls}, el("p", {"class": cls + "-text"}, "\u3000"))


def cover_rows(meta):
    """→ [(字段 key, 标签, 值)]；中文当事人一行一方，英文当事人在标题下另排。"""
    lang, labels = meta["lang"], COVER_LABELS[meta["lang"]]
    required = COVER_REQUIRED[meta["type"]]
    rows = []
    if "project" in required or _s(meta.get("project")):
        rows.append(("project", labels["project"], _s(meta.get("project"))))
    if lang == "zh":
        for p in meta["parties"]:
            rows.append(("party", party_title(p), _s(p.get("name"))))
    for key in ("sign_date", "sign_place", "term"):
        if key in required or _s(meta.get(key)):
            rows.append((key, labels[key], _s(meta.get(key))))
    return rows


def cover_section(meta, blanks):
    """封面：Logo（可选）→ 合同编号 → 标题 →（英文：between 当事人）→ 字段表（值缺失留空线，记入 blanks）。"""
    lang = meta["lang"]
    colon = "：" if lang == "zh" else ":"
    rows = cover_rows(meta)
    dense = len(rows) + (len(meta["parties"]) if lang == "en" else 0) + (1 if meta.get("logo") else 0) \
        > COVER_DENSE_ROWS
    sec = el("section", {"role": "cover"})
    if meta.get("logo"):
        w, h = fit_size(meta["logo"], *LOGO_BOX_PX)
        sec.append(el("p", {"class": "cover-logo"},
                      el("img", {"src": meta["logo"], "alt": "Logo", "width": str(w), "height": str(h)})))
    no = _s(meta.get("contract_no"))
    if lang == "zh" or no:
        p = sec.append(el("p", {"class": "cover-no"}, COVER_LABELS[lang]["contract_no"] + colon + (" " if lang == "en" else "")))
        if no:
            p.append(no)
        else:
            p.append(el("span", {"class": "cover-blank"}, "\u3000" * 8))
            blanks.append(COVER_LABELS[lang]["contract_no"])
    title = meta["title"].strip()
    gap = "cover-gap-dense" if dense else "cover-gap"
    sec.append(el("p", {"class": "cover-title" + (" cover-title-dense" if dense else "")},
                  title.upper() if lang == "en" else title))
    if lang == "en":
        parties = meta["parties"]
        sec.append(el("p", {"class": "cover-between"}, "between" if len(parties) == 2 else "among"))
        for i, p in enumerate(parties):
            if i and i == len(parties) - 1:
                sec.append(el("p", {"class": "cover-between"}, "and"))
            name = _s(p.get("name"))
            if not name:
                blanks.append("%s name" % p["role"])
            sec.append(el("p", {"class": "cover-party"}, name.upper() if name else PLACEHOLDERS["en"]))
            role = ('(the "%s")' % p["role_label"]) if p.get("role_label") else '("%s")' % p["role"]
            sec.append(el("p", {"class": "cover-role" + (" " + gap if i == len(parties) - 1 else "")}, role))
    else:
        sec.children[-1].add_class(gap)
    table = el("table", {"class": "cover-fields"})
    tbody = table.append(el("tbody"))
    for key, label, value in rows:
        tr = tbody.append(el("tr"))
        tr.append(el("td", {"class": "cover-label", "style": "width: 38%"},
                     el("p", {"class": "cover-label-text"}, label + colon)))
        if value:
            tr.append(el("td", {"class": "cover-value", "style": "width: 52%"},
                         el("p", {"class": "cover-value-text"}, value)))
        else:
            cell = _blank_cell("cover-value")
            cell.attrs["style"] = "width: 52%"
            tr.append(cell)
            blanks.append(label)
        tr.append(el("td", {"class": "cover-pad", "style": "width: 10%"}, el("p", {"class": "cover-pad-text"}, "\u3000")))
    if rows:
        sec.append(table)
    else:
        sec.append(el("p", {"class": "cover-pad-text"}, "\u3000"))
    return sec


# ── 签署栏 ────────────────────────────────────────────────────────────────────
def no_more_node(meta):
    if meta["lang"] == "en":
        return el("p", {"class": "no-more"}, "IN WITNESS WHEREOF, the Parties have executed this %s on the date(s) "
                                             "set out below." % doc_noun(meta))
    return el("p", {"class": "no-more"}, "（以下无正文）")


def signature_lines(p, lang):
    name = _s(p.get("name"))
    if lang == "en":
        if p["kind"] == "person":
            return ["%s: %s" % (p["role"], name), "Signature:", "Date:"]
        return ["%s: %s" % (p["role"], name), "Authorised Signature:", "Name:", "Title:", "Date:", "Company Seal:"]
    if p["kind"] == "person":
        return ["%s（签字）：%s" % (p["role"], name), "日期：　　年　　月　　日"]
    return ["%s（盖章）：%s" % (p["role"], name), "法定代表人或授权代表（签字）：", "日期：　　年　　月　　日"]


def signature_table(meta):
    table = el("table", {"class": "signature-block"})
    tbody = table.append(el("tbody"))
    parties = meta["parties"]
    for i in range(0, len(parties), 2):
        tr = tbody.append(el("tr"))
        for p in parties[i:i + 2]:
            td = tr.append(el("td", {"class": "signature-party"}))
            for line in signature_lines(p, meta["lang"]):
                td.append(el("p", {"class": "sign-line"}, line))
        if len(parties[i:i + 2]) == 1:
            tr.append(el("td", {"class": "signature-party"}, el("p", {"class": "sign-line"}, "　")))
    return table


# ── 正文 ──────────────────────────────────────────────────────────────────────
def is_annex(node, beautify, lang):
    if node.tag not in ("h1", "h2"):
        return False
    if "annex" in node.classes():
        return True
    text = node.text().strip()
    if lang == "en":
        return beautify and bool(annex_match(text, "en")) and len(text) <= 80
    return beautify and bool(ANNEX.match(text)) and len(text) <= 40


def _replace_inline(node, fn):
    """深度遍历，fn(child) 返回 None 保留、返回 str / Node 替换。"""
    for i, c in enumerate(list(node.children)):
        if isinstance(c, Node):
            new = fn(c)
            if new is None:
                _replace_inline(c, fn)
            else:
                node.children[i] = new
                if isinstance(new, Node):
                    new.parent = node


def resolve_spans(blocks, ids, problems, lang="zh", currency="RMB"):
    def fn(c):
        if c.tag == "span" and "data-ref" in c.attrs:
            key = c.attrs["data-ref"].strip()
            if key not in ids:
                problems.append("data-ref=\"%s\" 找不到对应条款：在被引用的 <h2>%s 上写 id=\"%s\""
                                % (key, " / <p class=\"sub\">" if lang == "en" else "", key))
                return c.text() or ("Clause [●]" if lang == "en" else "第【待填】条")
            return ("Clause %s" % ids[key]) if lang == "en" else "第%s条" % cn_int(ids[key])
        if c.tag == "span" and "data-amount" in c.attrs:
            value = to_decimal(c.attrs["data-amount"])
            if value is None or value < 0:
                problems.append("data-amount=\"%s\" 不是合法金额（写阿拉伯数字，如 100000 或 12.5）"
                                % c.attrs["data-amount"])
                return c.text() or PLACEHOLDERS[lang]
            if lang == "en":
                return format_amount_en(value, c.attrs.get("data-currency") or currency)
            return format_amount(value)
        return None

    for b in blocks:
        _replace_inline(b, fn)


_NUMERIC = re.compile(r"^[\s(（]*[-+−]?[¥￥$€£]?[\d.,，]+[%‰]?\s*(元|万元)?[)）]*\s*$")


def normalize_table(t):
    """重建为 caption? + thead（首部全 th 行）+ tbody，门禁 SI-02 要求表格结构完整。"""
    rows = t.find_all("tr")
    head_rows = []
    for tr in rows[:-1]:
        if not (tr.elements("th") and not tr.elements("td")):
            break
        head_rows.append(tr)
    caption = [c for c in t.children if isinstance(c, Node) and c.tag == "caption"]
    t.children = []
    for c in caption:
        t.append(c)
    if head_rows:
        t.append(el("thead", None, *head_rows))
    t.append(el("tbody", None, *[tr for tr in rows if tr not in head_rows]))


def style_table(t):
    normalize_table(t)
    t.add_class("contract-table")
    for tr in t.find_all("tr"):
        for cell in tr.elements("td", "th"):
            if cell.tag == "th":
                cell.add_class("th-cell")
            else:
                cell.add_class("td-num" if _NUMERIC.match(cell.text()) else "td-cell")


def _strip_leading(node, pattern):
    """去掉块首文字里模型手写的编号（脚本统一重编）。"""
    for i, c in enumerate(node.children):
        if isinstance(c, str):
            if c.strip():
                node.children[i] = re.sub(pattern, "", c, 1)
                return
        else:
            _strip_leading(c, pattern)
            return


def number_body(blocks, beautify, lang="zh"):
    """起草模式：h1 → 第X章 / PART N，h2 → 第X条 / N.（连续编号），英文 p.sub → N.k；
    带 id 的条 / 款记入互引表；美化模式不改编号。"""
    ids, chap, art, sub, main, annexes = {}, 0, 0, 0, [], []
    en = lang == "en"
    for b in blocks:
        if isinstance(b, Node) and is_annex(b, beautify, lang):
            title = b.text().strip()
            if not beautify:
                hit = annex_match(title, lang)
                rest = (hit[1] if hit else title).strip()
                n = len(annexes) + 1
                title = ("Schedule %d: %s" % (n, rest)) if en else "附件%s：%s" % (cn_int(n), rest)
            annexes.append([el("h1", {"class": "annex-title"}, title)])
            continue
        if annexes:
            annexes[-1].append(b)
            continue
        if not beautify and b.tag in ("h1", "h2"):
            text = b.text().strip()
            if b.tag == "h1":
                chap += 1
                if en:
                    m = CHAP_EN.match(text)
                    b.children = ["PART %d\u2002%s" % (chap, (m.group(2) if m else text).strip().upper())]
                else:
                    m = CHAP.match(text)
                    b.children = ["第%s章　%s" % (cn_int(chap), (m.group(2) if m else text).strip())]
            else:
                art += 1
                sub = 0
                hit = art_match(text, lang)
                rest = (hit[2] if hit else text).strip()
                b.children = [("%d.\u2002%s" % (art, rest)) if en else "第%s条　%s" % (cn_int(art), rest)]
                if b.attrs.get("id"):
                    ids[b.attrs["id"].strip()] = str(art) if en else art
        elif en and not beautify and b.tag == "p" and "sub" in b.classes() and art:
            sub += 1
            _strip_leading(b, r"^\s*\d+(\.\d+)+\.?\s*")
            b.children.insert(0, "%d.%d\u2002" % (art, sub))
            if b.attrs.get("id"):
                ids[b.attrs["id"].strip()] = "%d.%d" % (art, sub)
        main.append(b)
    return main, annexes, ids


def clean_blocks(blocks):
    out = []
    for b in blocks:
        if b.tag == "p" and not b.text().strip() and not b.find_all("img"):
            continue
        if b.tag == "table":
            style_table(b)
        out.append(b)
    return out


def body_problems(blocks, lang):
    """起草模式：模型不写结尾语与签署栏。"""
    out = []
    end_re = r"IN WITNESS WHEREOF|intentionally left blank" if lang == "en" else r"（?以下无正文"
    sign_re = r"Signature|Signed by|Company Seal" if lang == "en" else r"盖章|签字|签章"
    for b in blocks:
        if b.tag == "p" and re.search(end_re, b.text(), re.I):
            out.append("body.html 不写「以下无正文」/ IN WITNESS WHEREOF 与签署栏，脚本生成")
        if b.tag == "table" and re.search(sign_re, b.text(), re.I if lang == "en" else 0):
            out.append("body.html 不写签署栏表格，脚本按 meta.parties 生成")
    return out


# ── head 覆盖参数 ─────────────────────────────────────────────────────────────
def apply_overrides(head, margin, body_size, line_height):
    fmt = lambda x: ("%.2f" % x).rstrip("0").rstrip(".")  # noqa: E731
    if margin:
        try:
            top, right, bottom, left = (float(x) for x in margin.split(","))
        except ValueError:
            raise ValueError("--margin 格式应为 上,右,下,左（cm），如 2.54,3.17,2.54,3.17")
        if not all(0 <= x < 8 for x in (top, right, bottom, left)):
            raise ValueError("--margin 每边应在 0–8cm 之间")
        page_margin = " ".join(fmt(x) + "cm" for x in (top, right, bottom, left))
        head = re.sub(r"(@page(?:\s+cover)?\s*\{\s*margin:\s*)[^;]*", lambda m: m.group(1) + page_margin, head)
        head = re.sub(r"(--page-content-width\s*:\s*)[^;]*", lambda m: m.group(1) + fmt(PAGE_WIDTH_CM - left - right)
                      + "cm", head, 1)
    if body_size:
        if not 9 <= body_size <= 16:
            raise ValueError("--body-size 应在 9–16pt 之间（五号 10.5 / 小四 12 / 四号 14）")
        head = re.sub(r"(--fs-body\s*:\s*)[^;]*", lambda m: m.group(1) + fmt(body_size) + "pt", head, 1)
        head = re.sub(r"(--fs-h2\s*:\s*)[^;]*", lambda m: m.group(1) + fmt(body_size) + "pt", head, 1)
    if line_height:
        if not 1.0 <= line_height <= 3.0:
            raise ValueError("--line-height 应在 1.0–3.0 倍之间")
        head = re.sub(r"(--lh-body\s*:\s*)[^;]*", lambda m: m.group(1) + fmt(line_height), head, 1)
    return head


def assemble(title, sections_html, lang="zh", margin=None, body_size=None, line_height=None, cover=False):
    with open(HEADS[lang], encoding="utf-8") as f:
        head = f.read()
    head = head.replace("{{TITLE}}", re.sub(r"[<>&]", "", title))
    if cover:
        # 有封面时正文页码重起，而 counter(pages) 只能取全文总页数（含封面），「共 Y 页」会多 1，页脚只留当前页
        head = head.replace('" 页 共 " counter(pages) " 页"', '" 页"').replace('" of " counter(pages)', "")
    head = apply_overrides(head, margin, body_size, line_height)
    return head + sections_html.strip() + "\n</body>\n</html>\n"


# ── 门禁 ──────────────────────────────────────────────────────────────────────
def run_json(cmd):
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, universal_newlines=True)
    out = (proc.stdout or "").strip()
    try:
        return proc.returncode, json.loads(out)
    except ValueError:
        return proc.returncode, {"error": (proc.stderr or out).strip()[-300:]}


def run_gate(out_path, genre, problems, warnings, soft=(), skip=()):
    """soft：降为 warning 的门禁代码（美化时原文不是「第X条」编号，LC-02 不拦）；
    skip：不适用的门禁代码（英文合同没有「第X条」，LC-02 改由 analyze 的条款切分把关）。"""
    if not os.path.isfile(REVIEW):
        warnings.append("门禁未执行：找不到 html-review")
        return
    rc, res = run_json([sys.executable, "-B", REVIEW, "--html", out_path, "--genre", genre,
                        "--require-page-furniture"])
    if rc == 2 or (rc != 0 and "actionable_feedback" not in res):
        warnings.append("门禁未执行：%s" % (res.get("error") or "exit %d" % rc))
        return
    for issue in res.get("actionable_feedback") or []:
        issue = str(issue)
        if any("[%s]" % c in issue for c in skip):
            continue
        (warnings if "WARNING" in issue or any("[%s]" % c in issue for c in soft) else problems).append(issue)


def route_findings(findings, beautify, problems, warnings):
    # 首部由脚本按 meta 生成，其中的【待填】单独汇总，不重复计入正文
    placeholders = [f for f in findings if f["code"] == "CT-27" and f["where"] != "首部"]
    for f in findings:
        if f["code"] == "CT-27":
            continue
        line = describe(f)
        if beautify:
            warnings.append("原文问题（美化不改内容，建议另做合同审查）：" + line)
        elif CODES[f["code"]][2]:
            problems.append(line)
        else:
            warnings.append(line)
    if placeholders:
        total = sum(int(re.search(r"\d+", f["msg"]).group(0)) for f in placeholders)
        sample = "；".join(f["where"] + "「" + f["excerpt"] + "」" for f in placeholders[:5])
        warnings.append("[CT-27] 正文待填空白 %d 处（交付说明列给用户）：%s%s"
                        % (total, sample, " 等" if len(placeholders) > 5 else ""))
        return total
    return 0


# ── 主流程 ────────────────────────────────────────────────────────────────────
def main():
    ap = argparse.ArgumentParser(description="合同构建")
    ap.add_argument("--dir", required=True, help="work_dir（output/<request_id>）")
    ap.add_argument("--beautify", action="store_true", help="已有合同美化：不改编号与内容，问题只报 warning")
    ap.add_argument("--margin")
    ap.add_argument("--body-size", type=float)
    ap.add_argument("--line-height", type=float)
    args = ap.parse_args()

    stage2 = os.path.join(os.path.abspath(args.dir), "stage2")
    out_path = os.path.join(stage2, "formatted.html")
    try:
        meta, notes = load_meta(stage2)
        with open(os.path.join(stage2, "body.html"), encoding="utf-8") as f:
            body_html = f.read()
    except (OSError, ValueError) as e:
        print(json.dumps({"ok": False, "error": str(e)}, ensure_ascii=False))
        return 2

    lang = meta["lang"]
    problems, warnings, head_placeholders, cover_blanks = [], list(notes), [], []
    if re.search(r"<style\b", body_html, re.I):
        warnings.append("body.html 里的 <style> 已忽略：合同版式由 source/head*.html 固化，"
                        "改字号 / 行距 / 页边距用 --body-size / --line-height / --margin")
    body_html = re.sub(r"<style\b[^>]*>.*?</style>", "", body_html, flags=re.S | re.I)
    blocks = clean_blocks(top_blocks(parse(body_html)))
    if not args.beautify:
        problems.extend(dict.fromkeys(body_problems(blocks, lang)))
    main_blocks, annexes, ids = number_body(blocks, args.beautify, lang)
    resolve_spans(main_blocks + [b for a in annexes for b in a], ids, problems, lang, meta.get("currency"))

    head = head_nodes(meta, head_placeholders)
    body = el("section", {"role": "body"})
    for n in head + main_blocks:
        body.append(n)
    body.append(no_more_node(meta))
    body.append(signature_table(meta))
    sections = [body]
    for a in annexes:
        sec = el("section", {"role": "annex"})
        for n in a:
            sec.append(n)
        if sec.children[-1].tag not in ("p", "table"):
            sec.append(el("p", None, "　"))
        sections.append(sec)
    cover = cover_section(meta, cover_blanks) if meta["cover"] else None
    if cover is not None:
        body.attrs["data-page-restart"] = "1"
    try:
        doc = assemble(meta["title"], "\n".join(serialize(s) for s in ([cover] if cover else []) + sections),
                       lang, args.margin, args.body_size, args.line_height, cover is not None)
    except ValueError as e:
        print(json.dumps({"ok": False, "error": str(e)}, ensure_ascii=False))
        return 2
    with open(out_path, "w", encoding="utf-8") as f:
        f.write(doc)

    result = analyze(blocks_of(sections), meta["type"], meta)
    missing = [r["name"] for r in result["checklist"] if not r["found"]]
    n_body = route_findings(result["findings"], args.beautify, problems, warnings)
    if head_placeholders:
        warnings.append("首部待填 %d 项（交付说明列给用户）：%s" % (len(head_placeholders), "、".join(head_placeholders)))
    if cover_blanks:
        warnings.append("封面留空 %d 项（打印后手填；有值时补进 meta.json 重跑）：%s"
                        % (len(cover_blanks), "、".join(cover_blanks)))
    if cover is not None and meta.get("logo_placeholder"):
        warnings.append("封面 Logo 是占位图（交付说明告诉用户：在 Word 里右键图片 →「更改图片」换成公司 Logo）")
    run_gate(out_path, "legal-contract", problems, warnings, ("LC-02",) if args.beautify else (),
             ("LC-02",) if lang == "en" else ())
    articles = sum(1 for u in result["units"] if u["kind"] in ("article", "section"))
    print(json.dumps({"ok": not problems, "out_path": out_path, "type": meta["type"], "lang": lang,
                      "cover": cover is not None, "articles": articles, "annexes": len(annexes),
                      "placeholders": n_body + len(head_placeholders), "missing": missing,
                      "problems": problems, "warnings": warnings}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
