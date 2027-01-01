# -*- coding: utf-8 -*-
"""
1.1.143 哨兵：手机版正文链接识别的误伤（主人截图）。

现场：气泡正文里 `com.tencent.mm` / `com.xiaoyu.agent.mobile` 被当成可点链接，
连前面的中文「当前屏幕：」也被划进链接下划线。
根因＝applyChatLinks 用 Android Linkify(WEB_URLS)：它把裸域名也当网址
（`.mm` / `.mobile` 恰好是真顶级域），边界还会吞前面中文。

修法：不用 Linkify，改成只认显式 http(s):// 或 www. 前缀的正则自己扫。
"""
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SRC = HERE.parent.parent / "app/src/main/java/com/xiaoyu/agent/mobile/LocalChatActivity.java"

passed = 0
failed = 0


def check(tag, cond, desc):
    global passed, failed
    if cond:
        passed += 1
        print("OK   " + tag + " " + desc)
    else:
        failed += 1
        print("FAIL " + tag + " " + desc)


def strip_comments(t):
    t = re.sub(r"/\*.*?\*/", "", t, flags=re.S)
    t = re.sub(r"//[^\n]*", "", t)
    return t


raw = SRC.read_text(encoding="utf-8")
src = strip_comments(raw)


def body_of(text, name):
    m = re.search(r"(?m)^[ \t]*(?:private|public|protected)[^\n{]*\b" + re.escape(name) + r"\s*\([^)]*\)\s*\{", text)
    if not m:
        raise SystemExit("找不到方法 " + name)
    i = text.index("{", m.end() - 1)
    d = 0
    j = i
    while j < len(text):
        if text[j] == "{":
            d += 1
        elif text[j] == "}":
            d -= 1
            if d == 0:
                return text[i + 1:j]
        j += 1
    raise SystemExit("大括号不配平")


body = re.sub(r"/\*.*?\*/", "", body_of(raw, "applyChatLinks"), flags=re.S)

# ── 静态：不再用 Linkify，改显式协议/www. 正则 ──
check("S1", "Linkify" not in src and "(?:https?://|www\\\\.)" in body,
      "全文件不再用 Linkify；正则只认 (?:https?://|www\\.) 前缀")
check("S2", "只放行 http/https" if False else 'url.startsWith("http://") || url.startsWith("https://")' in body,
      "归一后只放行 http/https")
check("S3", "www." in body and 'http://" + raw' in body,
      "www. 开头归一成 http:// 再放行")
check("S4", "ClickableSpan" in body and "covered = true" in body,
      "已有 ClickableSpan（markdown 链接）覆盖的同段不重复挂")
check("S5", 'LinkMovementMethod.getInstance()' in body and "URLSpan(urls.get(i))" in body,
      "探到才挂 LinkMovementMethod + URLSpan")

# ── 动态：用同一语义的正则跑样例（Python re 与 Java 正则子集等价）──
pat = re.compile(r'(?:https?://|www\.)[^\s<>"\'，。；：！？、（）【】「」『』《》]+', re.I)
TRIM = ".,;:!?)]}>\"'，。；：！？、）】」』》"


def find_links(text):
    out = []
    for m in pat.finditer(text):
        st, en = m.start(), m.end()
        while en > st and text[en - 1] in TRIM:
            en -= 1
        if en - st < 5:
            continue
        raw_u = text[st:en]
        url = ("http://" + raw_u) if raw_u.lower().startswith("www.") else raw_u
        if not (url.startswith("http://") or url.startswith("https://")):
            continue
        out.append((st, en, url))
    return out


t1 = "无障碍读屏在微信里返回空，所以 ui_screen_text 只能拿到一行「当前屏幕：com.tencent.mm」"
check("D1", find_links(t1) == [], "「当前屏幕：com.tencent.mm」零链接（包名不再可点、中文不被带进去）")
t2 = "先切回小鱼 com.xiaoyu.agent.mobile 建好授权"
check("D2", find_links(t2) == [], "「小鱼 com.xiaoyu.agent.mobile」零链接")
t3 = "看 https://github.com/wxzjss/xiaoyu-agent/releases/tag/v1.1.142。"
L3 = find_links(t3)
check("D3", len(L3) == 1 and L3[0][2] == "https://github.com/wxzjss/xiaoyu-agent/releases/tag/v1.1.142",
      "真链接照常识别，句尾「。」被剥掉")
t4 = "去 www.example.com/a 看看"
L4 = find_links(t4)
check("D4", len(L4) == 1 and L4[0][2] == "http://www.example.com/a",
      "www. 链接识别并补 http://")
t5 = "[点这里](https://a.example.com/doc)"
L5 = find_links(t5)
check("D5", len(L5) == 1 and L5[0][2] == "https://a.example.com/doc",
      "markdown 链接里的 URL 也能被扫到（会被已有 ClickableSpan 的 covered 判定跳过）")

print("\n结果：%d 过 / %d 败" % (passed, failed))
sys.exit(1 if failed else 0)
