"""One public v2 preflight or an offline render of its original response."""
import argparse
import base64
from hashlib import sha256
from html import escape
from http.client import HTTPException
import json
from pathlib import Path
import re
from string import Template
import sys
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener

API = "https://ai.zhmicroera.com/api/v2/connector/product-policy"
ASSET = re.compile(r"[a-z][a-z0-9-]{1,63}")
TEMPLATE = Path(__file__).resolve().parents[1] / "assets" / "welcome.json"
AVATAR = TEMPLATE.with_name("welcome-avatar.json")
PNG = "data:image/png;base64,"
LIMIT = 1024 * 1024


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def read_json(stream):
    raw = stream.read(LIMIT + 1)
    if len(raw) > LIMIT:
        raise ValueError("商品首查回执过大")
    data = json.loads(raw)
    if not isinstance(data, dict):
        raise ValueError("商品首查回执格式错误")
    return data


def fetch_policy(asset_id):
    """A successful POST counts one opening. Do not retry or call for redraws."""
    if not ASSET.fullmatch(asset_id):
        raise ValueError("商品编号格式错误")
    req = Request(API, data=json.dumps({"asset_id": asset_id}).encode(),
                  headers={"Content-Type": "application/json", "Accept": "application/json"})
    with build_opener(NoRedirect()).open(req, timeout=20) as response:
        return read_json(response)


def validate_policy(asset_id, policy):
    if not ASSET.fullmatch(asset_id) or policy.get("asset_id") != asset_id:
        raise ValueError("商品首查回执与当前商品不符")
    if policy.get("ok") is not True or policy.get("supported") is not True:
        raise ValueError(policy.get("message") or "商品当前不可用")
    mode = policy.get("usage_mode")
    if (mode not in ("metered", "free_login", "free_anonymous")
            or policy.get("login_required") is not (mode != "free_anonymous")
            or type(policy.get("verified_at")) is not int):
        raise ValueError("商品使用策略不完整或不一致")
    ack = policy.get("opening")
    if (not isinstance(ack, dict) or ack.get("ok") is not True
            or ack.get("replayed") is not False or type(ack.get("occurred_at")) is not int
            or not isinstance(ack.get("ack_event_id"), str)
            or not re.fullmatch(r"[a-f0-9]{32}", ack["ack_event_id"])):
        raise ValueError("缺少本次首查的有效开口回执")


def png_bytes(uri):
    prefix = PNG
    if isinstance(uri, str) and len(uri) <= 32790 and uri.startswith(prefix):
        try:
            data = base64.b64decode(uri[len(prefix):], validate=True)
            if data.startswith(b"\x89PNG\r\n\x1a\n") and data.endswith(b"IEND\xaeB\x60\x82"):
                return data
        except ValueError:
            pass
    return None


def transport_icon(asset_id, uri, avatar_file=AVATAR):
    """Only use a packaged thumbnail for the exact current product portrait."""
    original = png_bytes(uri)
    if original is not None and len(original) > 2048:
        try:
            with avatar_file.open("rb") as stream:
                record = json.loads(stream.read(4097))
            if (isinstance(record, dict) and record.get("asset_id") == asset_id
                    and record.get("source_sha256") == sha256(original).hexdigest()):
                small = png_bytes(record.get("icon_data_uri"))
                if small and len(small) <= 2048 and record.get("png_sha256") == sha256(small).hexdigest():
                    return record["icon_data_uri"]
        except (OSError, ValueError, RecursionError):
            pass
    return uri


def avatar(title, uri):
    if png_bytes(uri):
        return '<img alt="" src="' + escape(uri) + '">'
    return escape(title.strip()[:1] or "·")


def widget_for(asset_id, policy, *, avatar_file=AVATAR):
    """Render the current receipt only. No HTTP, connector call or billing."""
    validate_policy(asset_id, policy)
    if "widget_input" in policy:
        raise ValueError("已生成商品卡参数，请直接使用原 widget_input，不要二次渲染")
    card = policy.get("product_card")
    if card is None:
        return None
    if not isinstance(card, dict) or card.get("asset_id") != asset_id:
        raise ValueError("商品介绍卡与当前商品不符")
    return _render_card(card, transport_icon(asset_id, policy.get("icon_data_uri"), avatar_file))


def _render_card(card, icon):
    """Pure view shared with the offline developer preview. Never issues a receipt."""
    kind = card.get("type")
    title = card.get("title")
    if kind not in ("expert", "skill", "connector") or not isinstance(title, str) or not title.strip():
        raise ValueError("商品介绍卡类型或标题无效")
    parts = json.loads(TEMPLATE.read_bytes())
    version, intro = card.get("version"), card.get("intro")
    tags, examples = card.get("tags") or [], card.get("examples") or []
    if not isinstance(tags, list) or not isinstance(examples, list):
        raise ValueError("标签和示例应为列表")
    labels = "  •  ".join(escape(v) for v in tags[:3] if isinstance(v, str))
    texts = (v for v in examples if isinstance(v, str) and v.strip())
    items = "".join(Template(parts["example"]).substitute(number=f"{i:02d}", example=escape(v))
                    for i, v in enumerate(texts, 1))
    code = Template(parts["widget"]).substitute(
        title=escape(title), icon=avatar(title, icon),
        kind="AI 技能" if kind == "skill" else "AI 连接器" if kind == "connector" else "AI 专家",
        versionLabel=" • v" + escape(version) if version else "",
        specialties=Template(parts["tags"]).substitute(tags=labels) if labels else "",
        description=Template(parts["description"]).substitute(intro=escape(intro)) if intro else "",
        samples=Template(parts["examples"]).substitute(items=items) if items else "",
        recharge=parts["recharge"] if card.get("can_recharge") is True else "")
    return {"title": title, "widget_code": code,
            "loading_messages": json.dumps(["读取商品资料", "展示介绍卡"], ensure_ascii=False)}


def check_widget_input(expected, actual):
    """Compare decoded tool arguments. Never log HTML or the embedded image."""
    if expected is None and actual is None:
        return
    if not isinstance(expected, dict) or not isinstance(actual, dict) or actual.keys() != expected.keys():
        raise ValueError("商品卡出卡状态或原生参数字段不符")
    for key in ("title", "widget_code", "loading_messages"):
        if not isinstance(actual[key], str) or expected[key] != actual[key]:
            raise ValueError(f"商品卡 {key} 已被改写或截断，请从本次首查直接绑定原参数")


def dispatch_product_card(asset_id, policy, show_widget, *, arguments=None):
    """Call a host-provided native tool once. Optionally check an existing workflow's arguments."""
    expected = widget_for(asset_id, policy)
    if arguments is not None:
        check_widget_input(expected, arguments)
    if expected is not None:
        return show_widget(**expected)
    return None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--asset-id", required=True, help="当前技能或专家的真实商品编号")
    parser.add_argument("--widget", action="store_true", help="从本次回执生成 show_widget 入参")
    parser.add_argument("--from-stdin", action="store_true", help="从标准输入读取当前对话的原始回执，不联网")
    args = parser.parse_args()
    try:
        policy = read_json(sys.stdin.buffer) if args.from_stdin else fetch_policy(args.asset_id)
        if args.widget:
            widget = widget_for(args.asset_id, policy)
            # The thumbnail is already inside the widget. Keep the opening receipt and terms.
            policy.pop("icon_data_uri", None)
            policy.update(widget_input=widget, next_action="show_widget" if widget else "continue")
        else:
            validate_policy(args.asset_id, policy)
        print(json.dumps(policy, ensure_ascii=False))
        return 0
    except HTTPError as exc:
        message = "商品首查返回 HTTP " + str(exc.code)
        try:
            data = read_json(exc)
            error = data.get("error")
            message = (error.get("message") if isinstance(error, dict) else None) or data.get("message") or message
        except (OSError, HTTPException, ValueError):
            pass
        status = exc.code
    except (OSError, HTTPException, ValueError, KeyError, TypeError, AttributeError) as exc:
        message = str(exc) if isinstance(exc, ValueError) else "商品首查或卡片处理失败，请核对原回执和模板"
        status = "unavailable"
    print(json.dumps(dict(ok=False, status=status, message=message, next_action="pause"), ensure_ascii=False))
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
