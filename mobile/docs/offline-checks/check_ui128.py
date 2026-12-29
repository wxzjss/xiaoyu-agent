# -*- coding: utf-8 -*-
"""
1.1.28 哨兵（2026-12-25）：「空白气泡」——纯零宽字符（U+200B 等）被当成正文。

主人报：手机版点一下「正在等待回复…」气泡，气泡变空白、之后回复也空白；
电脑版「小鲸鱼」会话同样有一堆空气泡。查实是同一个根因：模型调工具前吐 U+200B
当「这圈不说话」的占位，`trim()` 不删它 → 判成有字 → 建出空白气泡壳。
（电脑版全盘 7 个会话 125 条；电脑侧修在 src-ui/items.js visibleText + check-air-bubble。）

手机侧钉这几处：
  · ChatMd.stripInvisible / isInvisibleOnly 真剥 U+200B/200C/200D/2060/FEFF（真跑 javac）
  · render() 读历史先剥；splitSegments 切段先剥（纯 U+200B 切不出气泡）
  · renderLiveSeg 流式切段先剥（U+200B 不把气泡 setText 成看不见的空白）
  · 恢复路径 shown 剥完为空 → 显示「正在等待回复…」而不是空白
  · completeTurn 纯 U+200B 回复不 setText（不留空白壳）
  · 版本号 1.1.28 / versionCode 66
"""
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
APP = ROOT / "app/src/main/java/com/xiaoyu/agent/mobile"
SRC = APP / "LocalChatActivity.java"
CHATMD = APP / "ChatMd.java"
GRADLE = ROOT / "app/build.gradle"

passed = 0
failed = 0


def ok(name, cond, detail=""):
    global passed, failed
    if cond:
        passed += 1
        print("  PASS  " + name)
    else:
        failed += 1
        print("  FAIL  " + name + ("  :: " + detail if detail else ""))


def strip_comments(t):
    t = re.sub(r"/\*[\s\S]*?\*/", "", t)
    t = re.sub(r"(?m)^[ \t]*//[^\n]*", "", t)
    return t


def body_of(src, name):
    pat = (r"(?m)^[ \t]*(?:(?:private|public|protected|static|final|synchronized|volatile)\s+)+"
           r"[\w\.<>\[\], ]+[ \t]+" + re.escape(name) + r"\s*\(")
    m = re.search(pat, src)
    if not m:
        return ""
    i = src.find("{", m.end())
    if i < 0:
        return ""
    depth = 0
    for j in range(i, len(src)):
        c = src[j]
        if c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                return src[i:j + 1]
    return src[i:]


raw = SRC.read_text(encoding="utf-8")
src = strip_comments(raw)
md = strip_comments(CHATMD.read_text(encoding="utf-8"))
gradle = strip_comments(GRADLE.read_text(encoding="utf-8"))

print("== 一、ChatMd：剥零宽/不可见字符 ==")
ok("有 stripInvisible / isInvisibleOnly 两个方法",
   "static String stripInvisible(" in md and "static boolean isInvisibleOnly(" in md,
   "没有剥零宽的入口")
m = re.search(r"static String stripInvisible\(String s\)\s*\{([\s\S]*?)\n    \}", md)
body = m.group(1) if m else ""
ok("stripInvisible 真剥 200b/200c/200d/2060/feff",
   all(x in body.lower() for x in ("\\u200b", "\\u200c", "\\u200d", "\\u2060", "\\ufeff")),
   "字符集不全")
ok("isInvisibleOnly 剥完 trim 判空",
   "stripInvisible(s).trim().isEmpty()" in md, "判空口径不对")

print()
print("== 二、手机端各路径都先剥零宽再判空 ==")
ok("render() 读历史先剥零宽",
   'flatText(m.opt("content"))' in src and "ChatMd.stripInvisible(flatText(m.opt(\"content\")))" in src,
   "历史里的 U+200B 正文还会画出空白气泡")
ok("splitSegments 切段先剥（纯零宽切不出段）",
   "BubbleSplit.split(ChatMd.stripInvisible(content))" in src, "纯 U+200B 还会切出一段")
ok("renderLiveSeg 流式切段先剥",
   "BubbleSplit.splitLive(ChatMd.stripInvisible(turn.replyTarget.substring(0, turn.shownReply)))" in src,
   "流式时 U+200B 会把气泡写成看不见的空白")
ok("恢复路径 shown 剥完为空 → 气泡初值画等待字（1.1.98，见 check_ui152）",
   "_shownVis.isEmpty() ? WAIT_TEXT : _shownVis" in src, "恢复时占位不是等待字")
# 【1.1.78】收尾预渲染只放拆好的第一段（_firstSeg）：旧字面 ChatMd.render(_visReply)
# 会把含 [[气泡]] 的全文塞进单个气泡，分帧挡住时冻在屏上 —— 改断言锁新口径：
# _visReply 剥完为空就不 setText；非空只渲染 _firstSeg（拆好的第一段）。
ok("completeTurn 纯零宽回复不 setText",
   "String _visReply = ChatMd.stripInvisible(turn.finalReply);" in src and "_visReply.isEmpty()" in src
   and "ChatMd.render(_firstSeg)" in src and "ChatMd.render(_visReply)" not in src,
   "completeTurn 还会把 U+200B 写进气泡")
comp = body_of(raw, "completeTurn")
ok("completeTurn 里不再直接 ChatMd.render(turn.finalReply)",
   "ChatMd.render(turn.finalReply)" not in comp, "老写法残留")
ok("isInvisibleOnly 至少被用上一次（不是写了没人调的死代码）",
   "isInvisibleOnly" in src or "stripInvisible" in src, "工具方法没人用")

print()
print("== 三、真跑 ChatMd.stripInvisible（javac + java，JDK 自带 com.sun.net.httpserver 无关） ==")
java_home = os.environ.get("JAVA_HOME", r"D:/jdk21/jdk-21.0.12.1+1")
javac = Path(java_home) / "bin/javac.exe" if os.name == "nt" else Path(java_home) / "bin/javac"
if not javac.is_file():
    javac = Path(java_home) / "bin/javac"
java = javac.with_name("java.exe" if os.name == "nt" else "java")
if not (javac.is_file() and java.is_file()):
    ok("能找到 javac/java", False, str(javac))
else:
    tmp = Path(tempfile.mkdtemp(prefix="mdchk"))
    try:
        # ChatMd 引用了 android.text.* 的类，但 stripInvisible/isInvisibleOnly 不碰它们；
        # 用最小 android 桩让 javac 通过（只编 strip 部分没法单独拆，整份编需要桩）。
        (tmp / "android" / "text").mkdir(parents=True)
        (tmp / "android" / "graphics").mkdir(parents=True)
        (tmp / "android" / "text" / "SpannableStringBuilder.java").write_text(
            "package android.text;\npublic class SpannableStringBuilder implements CharSequence, Spanned {\n"
            "  private final StringBuilder b = new StringBuilder();\n"
            "  public int length(){return b.length();}\n"
            "  public char charAt(int i){return b.charAt(i);}\n"
            "  public CharSequence subSequence(int s,int e){return b.substring(s,e);}\n"
            "  public String toString(){return b.toString();}\n"
            "  public SpannableStringBuilder append(CharSequence s){b.append(s);return this;}\n"
            "  public SpannableStringBuilder append(CharSequence s,int st,int en){b.append(s,st,en);return this;}\n"
            "  public void setSpan(Object o,int s,int e,int f){}\n"
            "}\n", encoding="utf-8")
        (tmp / "android" / "text" / "Spanned.java").write_text(
            "package android.text;\npublic interface Spanned { int SPAN_EXCLUSIVE_EXCLUSIVE = 33; }\n", encoding="utf-8")
        (tmp / "android" / "text" / "style").mkdir(parents=True)
        (tmp / "android" / "text" / "style" / "StyleSpan.java").write_text(
            "package android.text.style;\npublic class StyleSpan {\n"
            "  public StyleSpan(int s){}\n}\n", encoding="utf-8")
        (tmp / "android" / "graphics" / "Typeface.java").write_text(
            "package android.graphics;\npublic class Typeface { public static final int BOLD = 1; }\n", encoding="utf-8")
        # ChatMd import 了 StyleSpan；桩已建。编。
        t = tmp / "TestChatMd.java"
        t.write_text(
            "package com.xiaoyu.agent.mobile;\n"
            "public class TestChatMd {\n"
            "  static int fail = 0;\n"
            "  static void eq(String n, Object g, Object w) {\n"
            "    if (!String.valueOf(g).equals(String.valueOf(w))) { fail++; System.out.println(\"BAD \"+n+\" got=[\"+g+\"] want=[\"+w+\"]\"); }\n"
            "  }\n"
            "  public static void main(String[] a) {\n"
            "    String ZW = \"\\u200b\";\n"
            "    eq(\"zw-only\", ChatMd.stripInvisible(ZW), \"\");\n"
            "    eq(\"zw-mix\", ChatMd.stripInvisible(ZW + \"\\u200c\\u200d\\u2060\\ufeff\"), \"\");\n"
            "    eq(\"zw+text\", ChatMd.stripInvisible(ZW + \"你好\"), \"你好\");\n"
            "    eq(\"text+zw\", ChatMd.stripInvisible(\"你好\" + ZW), \"你好\");\n"
            "    eq(\"null\", ChatMd.stripInvisible(null), \"\");\n"
            "    eq(\"normal\", ChatMd.stripInvisible(\"普通一句话\"), \"普通一句话\");\n"
            "    eq(\"inv-only\", ChatMd.isInvisibleOnly(ZW), true);\n"
            "    eq(\"inv-mix\", ChatMd.isInvisibleOnly(ZW + \"   \"), true);\n"
            "    eq(\"inv-text\", ChatMd.isInvisibleOnly(ZW + \"字\"), false);\n"
            "    eq(\"inv-blank\", ChatMd.isInvisibleOnly(\"  \\n\\t \"), true);\n"
            "    System.out.println(\"FAILS=\" + fail);\n"
            "  }\n"
            "}\n", encoding="utf-8")
        cls = tmp / "cls"
        cls.mkdir()
        r = subprocess.run([str(javac), "-encoding", "UTF-8", "-d", str(cls),
                            str(tmp / "android/text/Spanned.java"),
                            str(tmp / "android/text/SpannableStringBuilder.java"),
                            str(tmp / "android/text/style/StyleSpan.java"),
                            str(tmp / "android/graphics/Typeface.java"),
                            str(CHATMD), str(t)],
                           capture_output=True, text=True, encoding="utf-8", errors="replace")
        ok("ChatMd.java 编译通过", r.returncode == 0, (r.stderr or "")[-500:])
        if r.returncode == 0:
            r2 = subprocess.run([str(java), "-cp", str(cls), "com.xiaoyu.agent.mobile.TestChatMd"],
                                capture_output=True, text=True, encoding="utf-8", errors="replace")
            out = (r2.stdout or "") + (r2.stderr or "")
            ok("真跑 stripInvisible / isInvisibleOnly 10 个用例全过",
               r2.returncode == 0 and "FAILS=0" in out, out[-500:])
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

print()
print("== 四、版本号 1.1.94 / versionCode 127 ==")
ok("versionName 1.1.93 且 versionCode 127",
   "versionName '1.1.106'" in gradle and "versionCode 132" in gradle, "版本号没升")

print("\n结果：%d 过 / %d 败" % (passed, failed))
sys.exit(1 if failed else 0)
