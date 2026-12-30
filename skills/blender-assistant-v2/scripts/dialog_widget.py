"""Render one local dialog. Only the host can display it or send the user's answers."""
import argparse
from html import escape
from pathlib import Path
import json
import re
import sys


# Portable version of the personal expert SDK 0.2.0 dialog. No SDK runtime or account tools.
def widget_arguments(title, widget_code):
    return {"title": title, "widget_code": widget_code,
            "loading_messages": json.dumps(["整理卡片内容", "展示卡片"], ensure_ascii=False)}


ROOT = Path(__file__).resolve().parents[1]
SHELL = (ROOT / "assets" / "dialog-widget.html").read_text(encoding="utf-8")
PREFIX, SCRIPT = SHELL.split("<!--panel-->", 1)
LABELS = {
    "answer": "答复", "write": "写作", "action_menu": "选择任务",
    "single_select": "单选", "multi_select": "多选", "form": "补充信息",
    "confirmation": "确认方案", "progress": "当前进度",
    "result": "交付结果", "error": "需要处理"
}
CHOICES = {"radio", "checkbox", "select"}
SHORT = {"text", "number", "date", "select"}
ICONS = {
    "form": "M11 5H7a2 2 0 0 0-2 2v19a2 2 0 0 0 2 2h17a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-4 M11 4h9v4h-9z M10 14h11M10 19h7M10 24h4",
    "choice": "M5 9l2.5 2.5L12 6m4 3h11M5 17l2.5 2.5L12 14m4 3h11M6 24h5m5 0h11",
    "confirmation": "M28 16a12 12 0 1 1-24 0 12 12 0 0 1 24 0M10 16l4 4 8-8",
    "result": "M28 16a12 12 0 1 1-24 0 12 12 0 0 1 24 0M10 16l4 4 8-8",
    "error": "M28 16a12 12 0 1 1-24 0 12 12 0 0 1 24 0M16 10v7m0 4v1",
    "progress": "M28 16a12 12 0 1 1-24 0 12 12 0 0 1 24 0M16 9v8l5 3",
}


def _plain(value, maximum, *, lines=False):
    if (not isinstance(value, str) or not value.strip() or len(value) > maximum
            or "\x00" in value or (not lines and ("\n" in value or "\r" in value))):
        raise ValueError("请提供有效的卡片文案")
    return value.strip()


def text(value, maximum=240):
    return escape(_plain(value, maximum, lines=True), quote=True)


def _options(items, *, minimum=2):
    if not isinstance(items, list) or not minimum <= len(items) <= 8:
        raise ValueError(f"请提供 {minimum} 至 8 个选项")
    values = [_plain(v, 160) for v in items]
    if len(set(values)) != len(values):
        raise ValueError("选项重复")
    return values


def _field(raw, position, known, standalone=False):
    field = {"label": raw} if isinstance(raw, str) else raw
    if not isinstance(field, dict):
        raise ValueError("字段应为名称或字典")
    name = _plain(field.get("label"), 100 if standalone else 60)
    key = _plain(field.get("id", f"f{position}"), 40)
    kind = _plain(field.get("type", "text"), 12)
    required = field.get("required", True)
    if (not re.fullmatch(r"[A-Za-z][A-Za-z0-9_-]*", key) or key in known
            or any(v["label"] == name for v in known.values())):
        raise ValueError("请使用不同的字段名和有效的字段 ID")
    if kind not in SHORT | CHOICES | {"textarea"} or type(required) is not bool:
        raise ValueError("字段类型或必填设置无效")
    allowed = {"id", "type", "label", "required", "show_if"}
    if kind in CHOICES:
        allowed.add("options")
    if kind in {"text", "textarea", "number"}:
        allowed.add("placeholder")
    if kind in {"text", "textarea"}:
        allowed.add("max_length")
    if kind == "number":
        allowed.update(("min", "max"))
    if kind == "select":
        allowed.add("options_from")
    if field.keys() - allowed:
        raise ValueError("字段参数与控件类型不匹配")
    spec = dict(id=key, label=name, type=kind, required=required)
    if "placeholder" in field:
        spec["placeholder"] = _plain(field["placeholder"], 120)
    if kind in {"text", "textarea"}:
        limit = field.get("max_length", 400)
        if type(limit) is not int or not 1 <= limit <= 1200:
            raise ValueError("字数上限应在 1 至 1200 之间")
        spec["max_length"] = limit
    if kind == "number":
        for attr in ("min", "max"):
            if attr in field:
                n = field[attr]
                if type(n) not in (int, float) or not -1e15 <= n <= 1e15:
                    raise ValueError("数字范围无效")
                spec[attr] = n
        if "min" in spec and "max" in spec and spec["min"] > spec["max"]:
            raise ValueError("最小值不能大于最大值")
    # Only earlier fields can act as parents. No expressions or executable conditions.
    if "show_if" in field:
        cond = field["show_if"]
        if not isinstance(cond, dict) or len(cond) != 1:
            raise ValueError("显示条件只能指定一个上游字段和值")
        parent, match = next(iter(cond.items()))
        if parent not in known or match not in known[parent].get("values", []):
            raise ValueError("显示条件必须引用前面选择题的有效选项")
        spec["show_if"] = cond
    if "options_from" in field:
        parent = _plain(field["options_from"], 40)
        source = known.get(parent, {})
        branches = field.get("options")
        if (source.get("type") not in {"radio", "select"} or not isinstance(branches, dict)
                or set(branches) != set(source["values"])):
            raise ValueError("联动下拉框须覆盖上游单选或下拉框的全部选项")
        spec["options_from"] = parent
        spec["parent_label"] = source["label"]
        spec["branches"] = {k: _options(v, minimum=1) for k, v in branches.items()}
        spec["values"] = list(dict.fromkeys(v for group in spec["branches"].values() for v in group))
    elif kind in CHOICES:
        spec["values"] = _options(field.get("options"))
    return spec


def _data(value):
    return escape(json.dumps(value, ensure_ascii=False, separators=(",", ":")), quote=True)


def _control(spec, standalone=False):
    name, kind = escape(spec["label"]), spec["type"]
    attrs = f'data-key="{spec["id"]}" data-kind="{kind}"'
    if spec["required"]:
        attrs += " data-required"
    if "show_if" in spec:
        attrs += f' data-when="{_data(spec["show_if"])}"'
    if "options_from" in spec:
        attrs += f' data-from="{spec["options_from"]}" data-choices="{_data(spec["branches"])}"'
    if "show_if" in spec:
        attrs += " hidden"
    label = name if not standalone else ("可多选" if kind == "checkbox" else "请选择一项")
    mode = {"radio": "单选", "checkbox": "多选"}.get(kind, "") if not standalone else ""
    tags = [tag for tag in (mode, "" if spec["required"] else "选填") if tag]
    caption = f'<span class="px-caption"><span class="px-name">{label}</span>'
    if tags:
        caption += '<small>' + " · ".join(tags) + '</small>'
    if kind == "textarea":
        caption += f'<small class="px-count" aria-hidden="true">0 / {spec["max_length"]}</small>'
    caption += "</span>"
    if kind in {"radio", "checkbox"}:
        options = spec["values"]
        choices = "".join(f'<label class="px-pick"><input type="{kind}" value="{escape(v)}">'
                          f'<span>{escape(v)}</span></label>' for v in options)
        count = 4 if len(options) in (4, 8) and max(map(len, options)) <= 6 else 2
        if len(options) in (3, 6) and max(map(len, options)) <= 10:
            count = 3
        controls = (f'<fieldset><legend>{caption}</legend><div class="px-options cols{count}">'
                    + choices + '</div></fieldset>')
    else:
        attr = f'aria-label="{name}"'
        if spec["required"]:
            attr += " required"
        if "placeholder" in spec:
            attr += f' placeholder="{escape(spec["placeholder"])}"'
        if "max_length" in spec:
            attr += f' data-limit="{spec["max_length"]}"'
        if kind == "select":
            options = "" if "branches" in spec else "".join(
                f'<option value="{escape(v)}">{escape(v)}</option>' for v in spec["values"])
            if "branches" in spec:
                attr += f' disabled data-wait="请先选择{escape(spec["parent_label"])}"'
            control = f'<select {attr}><option value="">请选择</option>{options}</select>'
        elif kind == "textarea":
            control = f'<textarea rows="3" {attr}></textarea>'
        else:
            for bound in ("min", "max"):
                if bound in spec:
                    attr += f' {bound}="{spec[bound]}"'
            if kind == "number":
                attr += ' step="any" inputmode="decimal"'
            control = f'<input type="{kind}" {attr}>'
        controls = f'<label>{caption}{control}</label>'
    return f'<div class="px-field" {attrs}>{controls}<span role="alert"></span></div>'


def card(kind, title="", description="", *, options=None, fields=None, facts=None,
         product_name="", draft="", placeholder=""):
    """Pass the full argument object unchanged to show_widget."""
    if kind not in LABELS:
        raise ValueError("不支持该本地卡片类型")
    if isinstance(facts, dict) and ({"available", "held"} <= facts.keys()
                                  or {"可用积分", "已预留积分"} <= facts.keys()):
        raise ValueError("本商品积分只使用 Apps 积分卡")
    heading = escape(_plain(title, 100))
    byline = "<small>" + text(product_name, 60) + "</small>" if product_name else ""
    icon = {"answer": "result", "write": "form"}.get(kind, kind)
    parts = [PREFIX.replace("<!--icon-->", ICONS.get(icon, ICONS["choice"]))
             .replace("<!--heading-->", heading).replace("<!--byline-->", byline)]
    if kind == "answer" and not description:
        raise ValueError("请提供答复正文")
    if kind != "write" and (draft or placeholder):
        raise ValueError("只有写作卡接收初稿或写作提示")
    if description:
        parts.append('<p class="px-summary">' + text(description, 100000 if kind == "answer" else 1200) + '</p>')
    if facts:
        if not isinstance(facts, dict) or len(facts) > 8:
            raise ValueError("卡片最多展示八条记录")
        pairs = ("<div><dt>"+text(k, 50)+"</dt><dd>"+text(v, 600)+"</dd></div>" for k, v in facts.items())
        parts.append("<dl>"+"".join(pairs)+"</dl>")
    if kind == "write":
        if not isinstance(draft, str) or "\x00" in draft or not isinstance(placeholder, str):
            raise ValueError("写作卡需要纯文本初稿和提示")
        parts.append('<div class="px-controls" data-panel="write"><div class="px-grid">'
                     '<div class="px-field" data-key="draft" data-kind="textarea" data-required>'
                     '<label><span class="px-caption"><span class="px-name">正文</span><small class="px-count" aria-hidden="true"></small></span>'
                     f'<textarea aria-label="正文" required rows="7" placeholder="{escape(placeholder)}">'
                     f'\n{escape(draft)}</textarea></label><span role="alert"></span></div>')
        parts.append(SCRIPT)
    elif kind in ("single_select", "multi_select", "action_menu", "confirmation", "form"):
        if kind == "confirmation":
            options = ["采用这份方案", "需要调整", "暂不决定"]
        if kind != "form":
            fields = [dict(label=title, type="checkbox" if kind == "multi_select" else "radio", options=options)]
        if not isinstance(fields, list) or not 1 <= len(fields) <= 8:
            raise ValueError("一次只询问一至八个必要字段")
        known = {}
        parts.append(f'<div class="px-controls" data-panel="{kind}"><div class="px-grid">')
        for index, raw in enumerate(fields, 1):
            spec = _field(raw, index, known, standalone=kind != "form")
            known[spec["id"]] = spec
            parts.append(_control(spec, standalone=kind != "form"))
        parts.append(SCRIPT)
    else:
        if kind == "answer":
            parts.append('<footer><span class="px-note" role="status"></span>'
                         '<button type="button" class="px-answer-copy">复制回答</button></footer>')
            parts.append("</article>" + SCRIPT[SCRIPT.index("<script>"):])
        else:
            parts.append("</article>")
    parts.append("</section>")
    return widget_arguments(LABELS[kind], "".join(parts))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--example", choices=LABELS, help="仅用于开发包中的离线示例")
    args = parser.parse_args()
    try:
        if args.example:
            examples = ROOT / "assets" / "dialog-cards.json"
            spec = json.loads(examples.read_bytes())[args.example]
        else:
            spec = json.load(sys.stdin.buffer)
        print(json.dumps(card(**spec), ensure_ascii=False))
    except (TypeError, ValueError, OSError) as exc:
        raise SystemExit("无法生成卡片，请核对类型、参数和必填项") from exc
