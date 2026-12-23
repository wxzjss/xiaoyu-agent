# -*- coding: utf-8 -*-
"""
根层叠放顺序哨兵（2026-12-23 加）。

守的是一条真出过事的因果链：切后台回来时 onResume 会重建背景层并调
installVeil()；如果 installVeil() 把 veil 追加到 root 末尾再 page.bringToFront()，
当时还挂着的模型设置面板 sheet 就会被压到 veil 和 page 底下 ——
看起来就是「回到主页面了，但设置页像背景图一样印在屏幕上」。
（详见 LocalChatActivity.installVeil 的注释。）

断言（一律先剥注释再看代码，免得注释里的字样骗过检查）：
  A. 源码里不存在任何 `page.bringToFront(` 调用（会重排根层）
  B. installVeil 函数体里 `root.addView(veil` 必须带 index 参数（插在背景层上，
     而不是追加到末尾）
  C. installVeil 函数体里不出现 bringToFront
"""
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SRC = HERE.parent.parent / "app/src/main/java/com/xiaoyu/agent/mobile/LocalChatActivity.java"


def strip_comments(text: str) -> str:
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    text = re.sub(r"//[^\n]*", "", text)
    return text


def body_of(text: str, name: str) -> str:
    pattern = (r"(?m)^[ \t]*(?:private|public|protected|static|final|synchronized"
               r"|abstract|native|[ \t])*[\w\.<>\[\],\?]+[ \t]+"
               + re.escape(name) + r"[ \t]*\(")
    m = re.search(pattern, text)
    if not m:
        raise SystemExit("源码里找不到方法定义 " + name)
    i = m.end() - 1
    depth = 0
    while i < len(text):
        if text[i] == "(":
            depth += 1
        elif text[i] == ")":
            depth -= 1
            if depth == 0:
                break
        i += 1
    j = text.find("{", i)
    if j < 0:
        raise SystemExit("方法 " + name + " 没有函数体")
    depth = 0
    k = j
    while k < len(text):
        if text[k] == "{":
            depth += 1
        elif text[k] == "}":
            depth -= 1
            if depth == 0:
                return text[j + 1:k]
        k += 1
    raise SystemExit("方法 " + name + " 的大括号不配平")


ok = True
src = strip_comments(SRC.read_text(encoding="utf-8"))

# A. 全文件不许再出现 page.bringToFront(
if re.search(r"page\s*\.\s*bringToFront\s*\(", src):
    ok = False
    print("FAIL A 源码里还有 page.bringToFront() 调用 —— 会把已打开的面板压到 page 底下")
else:
    print("OK   A 没有 page.bringToFront() 调用")

veil_body = strip_comments(body_of(SRC.read_text(encoding="utf-8"), "installVeil"))

# B. addView(veil 必须带 index（等价写法：addView(veil, idx) / addView(veil, 0)）
adds = re.findall(r"root\s*\.\s*addView\s*\(\s*veil\s*(?:,\s*[^)]+)?\)", veil_body)
if not adds:
    ok = False
    print("FAIL B installVeil 里找不到 root.addView(veil ...)")
else:
    # 允许 addView(veil, <index>) 或 addView(veil, <index>, <lp>) 两种形式
    bad = [a for a in adds if not re.search(r"root\s*\.\s*addView\s*\(\s*veil\s*,\s*[^,)]+", a)]
    if bad:
        ok = False
        print("FAIL B installVeil 里 veil 被追加到末尾（缺 index）：" + bad[0])
    else:
        print("OK   B installVeil 把 veil 插在背景层正上方（带 index）")

# C. installVeil 里不许 bringToFront
if re.search(r"bringToFront\s*\(", veil_body):
    ok = False
    print("FAIL C installVeil 里还有 bringToFront —— 会打乱面板叠放顺序")
else:
    print("OK   C installVeil 里没有 bringToFront")

sys.exit(0 if ok else 1)
