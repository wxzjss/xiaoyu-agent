"""Check for displayable recommendations without mounting an MCP Apps resource."""
import argparse
from http.client import HTTPException
import json
import re
from urllib.request import HTTPRedirectHandler, Request, build_opener


API = "https://ai.zhmicroera.com/api/v1/connector/products/"
ASSET = re.compile(r"[a-z][a-z0-9-]{1,63}")
LIMIT = 256 * 1024
INSTALL = {
    kind: re.compile(
        r"workbuddy://" + route + r"[A-Za-z0-9_-]{1,100}&shareId=[A-Za-z0-9_-]{1,128}"
        r"&sig=[A-Za-z0-9_-]{1,128}&fromSource=open"
    )
    for kind, route in (("skill", r"skills\?id=skill_"), ("expert", r"experts\?id=(?:ex|expert)_"))
}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def displayable_count(asset_id, reply):
    """Count distinct targets accepted by the current recommendation view."""
    if (not isinstance(reply, dict) or reply.get("asset_id") != asset_id
            or reply.get("ok", True) is not True or reply.get("automatic_installation") is not False
            or not isinstance(reply.get("items"), list)):
        return 0
    # The public catalogue currently returns items without a count.
    if "count" in reply and (type(reply["count"]) is not int or reply["count"] <= 0):
        return 0
    seen = set()
    for item in reply["items"]:
        if not isinstance(item, dict) or item.get("published", True) is not True:
            continue
        target, kind, host = item.get("asset_id"), item.get("type"), item.get("workbuddy")
        if (not isinstance(target, str) or not ASSET.fullmatch(target) or target == asset_id
                or kind not in ("skill", "expert") or not isinstance(host, dict)):
            continue
        if not all(isinstance(text, str) and text.strip() and len(text) <= 160
                   and not re.search(r"[\x00-\x1f\x7f\ud800-\udfff]", text)
                   for text in (item.get("title"), item.get("reason"))):
            continue
        url = host.get("installation_url")
        if isinstance(url, str) and INSTALL[kind].fullmatch(url):
            seen.add(target)
    return len(seen)


def related_count(asset_id):
    """One anonymous GET. Never open an install link, follow a redirect or retry."""
    if not isinstance(asset_id, str) or not ASSET.fullmatch(asset_id):
        return 0
    req = Request(f"{API}{asset_id}/related", headers={"Accept": "application/json", "Cache-Control": "no-cache"})
    try:
        with build_opener(NoRedirect()).open(req, timeout=4) as response:
            raw = response.read(LIMIT + 1)
        return displayable_count(asset_id, json.loads(raw)) if len(raw) <= LIMIT else 0
    except (OSError, HTTPException, ValueError, RecursionError):
        return 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--asset-id", required=True)
    count = related_count(parser.parse_args().asset_id)
    print(json.dumps({"count": count, "next_action": "product_related_card" if count else "stop"}))
