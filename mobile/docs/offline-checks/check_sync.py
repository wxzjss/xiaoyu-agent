# -*- coding: utf-8 -*-
"""
核对 Pure.java 里的函数体和 LocalChatActivity.java 里的真身是否逐字一致。

存在的意义：Pure.java 是给人看的副本，源码一改它就旧了。旧了的副本跑出来的
「全绿」是假的 —— 测的是昨天的代码。这个脚本把两边的函数体做归一化（去注释、
去空白）再比，不一致就退出码 1。
"""
import re
import sys
from pathlib import Path

# 路径按脚本自身位置推算，别写死盘符 —— 仓库搬到别处也能跑。
HERE = Path(__file__).resolve().parent
SRC = HERE.parent.parent / "app/src/main/java/com/xiaoyu/agent/mobile/LocalChatActivity.java"
COPY = HERE / "Pure.java"

# 要核对的方法名
METHODS = ["contentOf", "flatText", "forModel", "clip", "validateMessages", "shouldCollapse"]


def strip_comments(text: str) -> str:
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    text = re.sub(r"//[^\n]*", "", text)
    return text


def body_of(text: str, name: str) -> str:
    """
    找出 name 方法的函数体（最外层大括号内的内容）。

    必须只认「定义行」：源码里 contentOf 既有定义也有调用点
    （startTurn 里那句 contentOf(userText, images)），只按方法名搜会先撞到调用，
    然后顺着往下的第一个 { 抓成函数的体，比对结果全是假的。
    所以这里要求前面带修饰符 + 返回类型。
    """
    pattern = (r"(?m)^[ \t]*(?:private|public|protected|static|final|synchronized"
               r"|abstract|native|[ \t])*[\w\.<>\[\],\?]+[ \t]+"
               + re.escape(name) + r"[ \t]*\(")
    m = re.search(pattern, text)
    if not m:
        raise SystemExit("源码里找不到方法定义 " + name)
    # 先定位参数列表结束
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
    # 再找函数体开始的 {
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


def norm(body: str) -> str:
    body = strip_comments(body)
    text = re.sub(r"\s+", "", body)
    # 副本为了不依赖源码的 import，用的是全限定名；语义完全相同，归一化掉再比。
    text = text.replace("org.json.JSONException", "JSONException")
    text = text.replace("org.json.JSONArray", "JSONArray")
    text = text.replace("org.json.JSONObject", "JSONObject")
    text = text.replace("java.util.List<String>", "List<String>")
    text = text.replace("java.util.List", "List")
    return text


# validateMessages 在副本里叫 validate（故意，因为副本不抛原始异常类型也没关系）
ALIAS = {"validateMessages": "validate"}

ok = True
src_text = SRC.read_text(encoding="utf-8")
copy_text = COPY.read_text(encoding="utf-8")

for name in METHODS:
    copy_name = ALIAS.get(name, name)
    a = norm(body_of(src_text, name))
    b = norm(body_of(copy_text, copy_name))
    if a == b:
        print("OK   " + name)
    else:
        ok = False
        print("DRIFT " + name + "  ← Pure.java 与源码不一致，离机测试已失真")
        # 指出第一处不同，方便定位
        for idx, (ca, cb) in enumerate(zip(a, b)):
            if ca != cb:
                lo = max(0, idx - 40)
                print("   源码: ..." + a[lo:idx + 40] + "...")
                print("   副本: ..." + b[lo:idx + 40] + "...")
                break
        else:
            print("   长度不同：源码 %d / 副本 %d" % (len(a), len(b)))

sys.exit(0 if ok else 1)
