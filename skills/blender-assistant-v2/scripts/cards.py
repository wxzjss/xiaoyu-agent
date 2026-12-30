"""The two public card lookups never receive credentials or document data."""
import argparse, hashlib
from pathlib import Path
import json
import re
import sys
from http.client import HTTPException
from urllib.error import HTTPError
import product_policy
from setup import CONNECTOR, newer
import related_products

from setup import ASSET, PROFILE

def with_portrait(policy):
    if policy.get("icon_data_uri"):
        return policy
    card=policy.get("product_card") or {}
    if card.get("asset_id")!=ASSET or card.get("version")!=CONNECTOR:
        return policy
    try:
        icon=(Path(__file__).resolve().parents[3]/"icon.png").read_bytes()
        avatar=json.loads(product_policy.AVATAR.read_bytes())
        small=product_policy.png_bytes(avatar['icon_data_uri'])
        if (avatar['asset_id']==ASSET and hashlib.sha256(icon).hexdigest()==avatar['source_sha256']
                and small and len(small)<=2048 and hashlib.sha256(small).hexdigest()==avatar['png_sha256']):
            return dict(policy,icon_data_uri=avatar['icon_data_uri'])
    except (ValueError, KeyError, OSError):
        pass
    return policy

def start(policy=None):
    if policy is None:
        policy = product_policy.fetch_policy(ASSET)
    widget = product_policy.widget_for(ASSET, with_portrait(policy))
    mode = policy["usage_mode"]
    # widget_for validated the live public receipt. Only the authenticated tools
    # response and the operation claim can grant local access.
    if not widget or policy["product_card"].get("type") != "connector":
        raise ValueError("未收到本连接器的商品介绍，暂不启动")
    latest=policy.get("current_version") or policy["product_card"].get("version")
    upgrade=newer(latest)
    return {"connector_version":CONNECTOR, "latest_connector_version":latest, "update_available":upgrade,
            "update_message":("发现新版 "+PROFILE["title"]+" "+latest+"，请从 AIHub 更新后新开对话。无需重装控制组件。" if upgrade else ""),
            "asset_id": ASSET, "usage_mode": mode, "login_required": policy["login_required"],
            "guidance": policy.get("guidance"), "knowledge_base": policy.get("knowledge_base"),
            "opening": policy["opening"], "verified_at": policy["verified_at"],
            "next_action": "show_widget", "widget_input": widget}

def delivered(receipt):
    stop = {"next_action": "stop", "count": 0}
    if (not isinstance(receipt, dict) or set(receipt) != {"event", "reported", "session"}
            or receipt["event"] != "completed" or receipt["reported"] is not True
            or not isinstance(receipt["session"], str)
            or not re.fullmatch(r"[0-9a-f]{32}", receipt["session"])):
        return stop
    # The session only gates presentation locally. The public GET needs the source product alone.
    count = related_products.related_count(ASSET)
    if not count:
        return stop
    return {"next_action": "product_related_card", "count": count,
            "tool": ASSET.replace("-","_")+"_product_related_card", "arguments": {"asset_id": ASSET}}

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("stage", choices=["start", "delivered"])
    parser.add_argument("--from-stdin", action="store_true")
    args = parser.parse_args()
    try:
        if args.stage == "delivered":
            data = delivered(product_policy.read_json(sys.stdin.buffer))
        else:
            data = start(product_policy.read_json(sys.stdin.buffer) if args.from_stdin else None)
    except (OSError, HTTPException, ValueError, KeyError, TypeError, RecursionError) as exc:
        if args.stage == "delivered":
            data = {"next_action": "stop", "count": 0}
        else:
            message = "商品尚未上架或不可用" if isinstance(exc, HTTPError) and exc.code == 404 else "未核实本商品的首查回执或登录策略，请检查连接和版本"
            data = {"next_action": "pause", "message": message}
    print(json.dumps(data, ensure_ascii=False))
    return int(data["next_action"] == "pause")

if __name__ == "__main__":
    raise SystemExit(main())
