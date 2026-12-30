#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
web_search.py :: 联网搜索与网页抓取（无 API key）
================================================
自 web-search-server (MIT License, Copyright (c) 2026 sanqiuyef) 的
搜索/抓取核心改写。

搜索通路：cn.bing.com 直连与百度抓取（国内免代理，多级 CSS 选择器自动降级）优先，
ddgs（DuckDuckGo/Yandex，自动带系统代理）兜底；抓取走 requests+BeautifulSoup
本地正文提取。单文件，失败时明确报错不编造结果。

用法：
  python web_search.py search "query" [--max 10] [--lang zh] [--fresh day|week|month|year]
  python web_search.py fetch <url> [--max-chars 8000]

依赖：pip install requests beautifulsoup4 ddgs
"""
from __future__ import annotations

import argparse
import re
import sys
from datetime import date, timedelta
from urllib.parse import quote

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/126.0 Safari/537.36")


def _die(msg: str, hint: str = "") -> None:
    print(f"[web-search] 错误：{msg}", file=sys.stderr)
    if hint:
        print(f"[web-search] 建议：{hint}", file=sys.stderr)
    sys.exit(2)


def _session():
    import requests
    from urllib.request import getproxies
    s = requests.Session()
    s.headers.update({"User-Agent": UA,
                      "Accept": "text/html,application/xhtml+xml,*/*;q=0.8",
                      "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8"})
    proxies = getproxies()  # 自动带上 Windows/环境变量代理
    if proxies:
        s.proxies.update(proxies)
    return s


# ---------------------------------------------------------------- Bing CN 直连

# 多级 CSS 选择器：Bing 改版时自动降级（自 web-search-server 原样移植）
_BING_RESULT_SELECTORS = [
    "li.b_algo", "#b_results > li",
]
_BING_NON_RESULT = ("b_ad", "b_pag", "b_msg", "b_algoheader", "b_ans_ads")
_BING_TITLE_SELECTORS = ["h2 a", "a[href]", "h2"]
_BING_SNIPPET_SELECTORS = [".b_caption p", ".b_caption", ".b_snippet",
                           ".b_lineclamp2", "p"]
_BING_TIME_DAYS = {"day": 1, "week": 7, "month": 30, "year": 365}


def _bing_search(query: str, max_results: int, lang: str, fresh: str | None):
    from bs4 import BeautifulSoup
    url = f"https://cn.bing.com/search?q={quote(query, safe='')}&count={max_results}"
    if fresh in _BING_TIME_DAYS:
        start = date.today() - timedelta(days=_BING_TIME_DAYS[fresh])
        url += "&filters=" + quote(f'ex1:"ez5_{start:%Y%m%d}_{date.today():%Y%m%d}"', safe="")
    if lang.startswith("zh"):
        url += "&setlang=zh-CN"
    s = _session()
    resp = s.get(url, timeout=15)
    resp.raise_for_status()
    resp.encoding = "utf-8"
    soup = BeautifulSoup(resp.text, "html.parser")
    results, seen = [], set()
    for selector in _BING_RESULT_SELECTORS:
        for li in soup.select(selector):
            classes = " ".join(li.get("class") or [])
            if any(bad in classes for bad in _BING_NON_RESULT):
                continue
            title_el = next((li.select_one(x) for x in _BING_TITLE_SELECTORS
                             if li.select_one(x) and li.select_one(x).get_text(strip=True)), None)
            if title_el is None:
                continue
            href = title_el.get("href", "") if title_el.name == "a" else ""
            if not href:
                a = li.select_one("a[href]")
                href = a.get("href", "") if a else ""
            title = title_el.get_text(strip=True)
            if not title or not href.startswith(("http://", "https://")) or href in seen:
                continue
            seen.add(href)
            body_el = next((li.select_one(x) for x in _BING_SNIPPET_SELECTORS
                            if li.select_one(x) and li.select_one(x).get_text(strip=True)), None)
            results.append((title, href, body_el.get_text(strip=True) if body_el else ""))
            if len(results) >= max_results:
                return results
    return results


def _baidu_search(query: str, max_results: int, lang: str, fresh: str | None):
    """百度网页搜索（中文查询质量好，免代理）。链接为百度跳转链，可直接访问。"""
    from bs4 import BeautifulSoup
    url = f"https://www.baidu.com/s?wd={quote(query, safe='')}&rn={max_results}"
    if fresh in _BAIDU_TIME:
        url += "&gpc=" + quote(f"stf={_BAIDU_TIME[fresh]}")
    s = _session()
    resp = s.get(url, timeout=15)
    resp.raise_for_status()
    resp.encoding = "utf-8"
    soup = BeautifulSoup(resp.text, "html.parser")
    results, seen = [], set()
    for d in soup.select("div.result, div.c-container"):
        h = d.select_one("h3 a") or d.select_one("a[href]")
        if h is None:
            continue
        title = h.get_text(strip=True)
        href = h.get("href", "")
        cls = " ".join(d.get("class") or [])
        # 过滤广告与推广容器（baidu.php 跳转链 / ec_* 电商广告位）
        if "baidu.php" in href or any(c.startswith("ec_") for c in d.get("class") or []):
            continue
        if not title or not href.startswith(("http://", "https://")) or href in seen:
            continue
        seen.add(href)
        snippet = d.get_text(" ", strip=True).replace(title, "", 1).strip()
        results.append((title, href, snippet[:200]))
        if len(results) >= max_results:
            break
    return results


_BAIDU_TIME = {"day": 86400, "week": 604800, "month": 2592000, "year": 31536000}


def _system_proxy() -> str | None:
    from urllib.request import getproxies
    p = getproxies()
    return p.get("https") or p.get("http")


def _ddgs_search(query: str, max_results: int, lang: str, fresh: str | None):
    try:
        from ddgs import DDGS
    except ImportError:
        return []
    region = "cn-zh" if lang.startswith("zh") else "us-en"
    kwargs = dict(query=query, max_results=max_results)
    if fresh in ("day", "week", "month", "year"):
        kwargs["timelimit"] = fresh
    proxy = _system_proxy()
    for backend in ("auto", "duckduckgo", "yandex"):
        try:
            ddgs = DDGS(proxy=proxy) if proxy else DDGS()
            with ddgs:
                rows = list(ddgs.text(region=region, backend=backend, **kwargs))
            if rows:
                return [(r.get("title") or "", r.get("href") or r.get("url") or "",
                         r.get("body") or "") for r in rows]
        except Exception:
            continue
    return []


def do_search(query: str, max_results: int, lang: str, fresh: str | None) -> str:
    try:
        import bs4  # noqa: F401
        import requests  # noqa: F401
    except ImportError:
        _die("缺少依赖", "先运行 pip install requests beautifulsoup4 ddgs")

    # 中文查询：百度优先（Bing CN 对中文多词查询易返回泛化结果）；英文：ddgs 优先
    # （带系统代理，引擎质量好），无代理/失败时退 Bing CN，再退百度。
    if lang.startswith("zh"):
        chain = [_baidu_search, _bing_search, _ddgs_search]
    else:
        chain = [_ddgs_search, _bing_search, _baidu_search]
    for fn in chain:
        try:
            results = fn(query, max_results, lang, fresh)
        except Exception:
            results = []
        if results:
            break
    if not results:
        _die("搜索后端全部失败（百度/Bing/ddgs）",
             "换关键词重试一次；仍失败则告知用户，不要编造结果")
    return "\n\n".join(f"{i}. {t}\n   {h}\n   {b}"
                       for i, (t, h, b) in enumerate(results, 1))


# ---------------------------------------------------------------- 网页抓取

def do_fetch(url: str, max_chars: int) -> str:
    if not re.match(r"^https?://", url):
        _die(f"仅支持 http(s) 链接：{url}")
    try:
        import requests
        from bs4 import BeautifulSoup
    except ImportError:
        _die("缺少依赖", "先运行 pip install requests beautifulsoup4 ddgs")

    try:
        resp = _session().get(url, timeout=20, allow_redirects=True)
        resp.raise_for_status()
    except Exception as e:
        _die(f"抓取失败：{e}", "可能是反爬/登录墙/网络问题；换来源或让用户提供页面内容")
    if len(resp.content) > 8 * 1024 * 1024:
        _die("页面超过 8MB，拒绝抓取")

    resp.encoding = resp.apparent_encoding or resp.encoding
    soup = BeautifulSoup(resp.text, "html.parser")
    for tag in soup(["script", "style", "nav", "header", "footer", "aside",
                     "form", "iframe", "noscript", "svg", "button"]):
        tag.decompose()

    title = (soup.title.get_text(strip=True) if soup.title else "") or url
    node = (soup.find("article") or soup.find("main")
            or soup.find(id=re.compile("content|article|main", re.I)) or soup.body or soup)
    text = "\n".join(node.stripped_strings)
    text = re.sub(r"\n{3,}", "\n\n", text)
    if not text.strip():
        _die("未解析到正文（页面可能纯 JS 渲染或需登录）", "换可直连的来源")
    if len(text) > max_chars:
        cut = text[:max_chars]
        text = (cut[: cut.rfind("\n")] if "\n" in cut else cut)
        text += f"\n\n[web-search] 内容已截断至 {max_chars} 字符，原文更长。"
    return f"# {title}\n\n来源：{url}\n\n{text}"


def main() -> None:
    ap = argparse.ArgumentParser(description="联网搜索与网页抓取（无 key）")
    sub = ap.add_subparsers(dest="cmd", required=True)

    p_s = sub.add_parser("search", help="关键词搜索")
    p_s.add_argument("query")
    p_s.add_argument("--max", type=int, default=10, help="结果条数（默认 10）")
    p_s.add_argument("--lang", default="zh", help="语言偏好 zh/en（默认 zh）")
    p_s.add_argument("--fresh", choices=["day", "week", "month", "year"], default=None,
                     help="时间窗过滤")

    p_f = sub.add_parser("fetch", help="抓取网页正文")
    p_f.add_argument("url")
    p_f.add_argument("--max-chars", type=int, default=8000, help="正文最大字符数（默认 8000）")

    args = ap.parse_args()
    if args.cmd == "search":
        print(do_search(args.query, args.max, args.lang, args.fresh))
    else:
        print(do_fetch(args.url, args.max_chars))


if __name__ == "__main__":
    main()
