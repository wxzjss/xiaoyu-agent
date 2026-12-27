# -*- coding: utf-8 -*-
"""
1.1.52 哨兵：工具调用显示名全中文化（按主人要求）。

  · 手机版 ToolLoop.summarize() 必须覆盖全部注册工具名（扫 define("xxx") 名单对表），
    表外兜底绝不再 return name（会把 run_command / devkit_build_apk 等英文原名甩到界面上）；
  · ToolLoop.toolCnName() 存在且接进两处出口：summarize 兜底、LocalChatActivity 工具行标题；
  · MCP 形状 mcp__<server>__<tool> 必须拆成中文框架「用外部工具 · 服务 · 功能（外部）」。

真跑部分：把 ToolLoop.toolCnName + prettifyToolWord 抠出来（改名成纯静态类）javac 编译真跑用例。
静态部分：注册名单 × summarize 覆盖审计 + LocalChatActivity 接线。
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
LOOP = APP / "net/ToolLoop.java"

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


def body_of(src, name):
    """从方法签名抠到配平的大括号为止，返回**含签名行**的方法体（给真编译 harness 用时要带签名）。

    老哨兵的 body_of_from_brace 只返回 {...} 块，抠出来的没有方法签名、拼进测试类必报
    「找不到符号 toolCnName」。这里单独给一个含签名的版本，静态断言仍用老 body_of_from_brace 口径。"""
    pat = (r"(?m)^[ \t]*(?:(?:private|public|protected|static|final|synchronized)\s+)+"
           r"[\w\.<>\[\], ]+[ \t]+" + re.escape(name) + r"\s*\(")
    m = re.search(pat, src)
    if not m:
        return ""
    i = src.find("{", m.end())
    if i < 0:
        return ""
    depth = 0
    j = i
    while j < len(src):
        if src[j] == "{":
            depth += 1
        elif src[j] == "}":
            depth -= 1
            if depth == 0:
                return src[m.start():j + 1]
        j += 1
    return src[m.start():]


def body_of_from_brace(src, name):
    pat = (r"(?m)^[ \t]*(?:(?:private|public|protected|static|final|synchronized)\s+)+"
           r"[\w\.<>\[\], ]+[ \t]+" + re.escape(name) + r"\s*\(")
    m = re.search(pat, src)
    if not m:
        return ""
    i = src.find("{", m.end())
    if i < 0:
        return ""
    depth = 0
    j = i
    while j < len(src):
        if src[j] == "{":
            depth += 1
        elif src[j] == "}":
            depth -= 1
            if depth == 0:
                return src[i:j + 1]
        j += 1
    return src[i:]


def main():
    java_files = list(APP.rglob("*.java"))
    all_src = ""
    for f in java_files:
        try:
            all_src += f.read_text(encoding="utf-8") + "\n"
        except Exception:
            pass
    loop_raw = LOOP.read_text(encoding="utf-8")
    loop_src = re.sub(r"/\*.*?\*/", "", loop_raw, flags=re.S)
    loop_src = re.sub(r"//[^\n]*", "", loop_src)
    act_raw = SRC.read_text(encoding="utf-8")
    act_src = re.sub(r"/\*.*?\*/", "", act_raw, flags=re.S)
    act_src = re.sub(r"//[^\n]*", "", act_src)

    print("== 一、注册工具名 × summarize 覆盖审计（不许露英文） ==")
    registered = sorted(set(re.findall(r'ToolRegistry\.define\(\s*"([a-z][a-z0-9_]*)"', all_src)))
    ok("扫得到注册工具名单（>40 个）", len(registered) > 40, "实际=%d" % len(registered))
    sum_body = body_of_from_brace(loop_src, "summarize")
    ok("summarize() 能抠出来", bool(sum_body))
    missing = [n for n in registered if ('"%s".equals(name)' % n) not in sum_body]
    ok("每个注册工具在 summarize 里都有中文摘要", not missing, "漏: %s" % missing)
    ok("summarize 兜底不再 return name（英文原名出界）", "return name;" not in sum_body)
    ok("summarize 兜底接 toolCnName", "return toolCnName(name);" in sum_body)

    print("== 二、toolCnName 形状与接线 ==")
    ok("ToolLoop.toolCnName 为 public static", "public static String toolCnName(String name)" in loop_src)
    ok("prettifyToolWord 驼峰拆词在", "prettifyToolWord" in loop_src and '([a-z0-9])([A-Z])' in loop_src)
    ok("MCP 分支识别 mcp__ 前缀", '"mcp__"' in loop_src)
    ok("MCP 框架文案是中文「用外部工具 ·」", "用外部工具 · " in loop_src)
    build_row = body_of_from_brace(act_src, "buildToolRow")
    ok("LocalChatActivity.buildToolRow 接 toolCnName（老记录兜底）",
       "ToolLoop.toolCnName(name)" in build_row)
    detail = body_of_from_brace(act_src, "toolDetailText")
    ok("LocalChatActivity.toolDetailText 接 toolCnName（详情首行中文名）",
       "ToolLoop.toolCnName(name)" in detail)

    print("== 三、真跑 toolCnName 用例 ==")
    cn_body = body_of(loop_raw, "toolCnName")
    pre_body = body_of(loop_raw, "prettifyToolWord")
    ok("toolCnName / prettifyToolWord 函数体能抠出来", bool(cn_body) and bool(pre_body))
    if cn_body and pre_body:
        tmp = tempfile.mkdtemp(prefix="xy-ui136-")
        try:
            harness = (
                "public final class CnHarness {\n"
                + cn_body.replace("public static String toolCnName", "static String toolCnName") + "\n"
                + pre_body.replace("private static String prettifyToolWord", "static String prettifyToolWord") + "\n"
                + """
  static int fails = 0;
  static void eq(String want, String got) {
      if (!want.equals(got)) { fails++; System.out.println("MISMATCH want=[" + want + "] got=[" + got + "]"); }
  }
  public static void main(String[] a) {
      eq("用外部工具 · blender · create cube（外部）", toolCnName("mcp__blender__create_cube"));
      eq("用外部工具 · obsidian · get note（外部）", toolCnName("mcp__obsidian__get_note"));
      eq("run command", toolCnName("run_command"));
      eq("get user info", toolCnName("getUserInfo"));
      eq("工具", toolCnName(""));
      System.out.println("FAILS=" + fails);
  }
}
"""
            )
            (Path(tmp) / "CnHarness.java").write_text(harness, encoding="utf-8")
            javac = shutil.which("javac")
            # 中文字符串在 Windows javac 控制台下走系统 GBK 解码会崩，强制 stdout/stderr 用 UTF-8 读
            r = subprocess.run([javac, "-encoding", "UTF-8", "CnHarness.java"], cwd=tmp,
                               capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=120)
            ok("javac 编译 CnHarness", r.returncode == 0, (r.stderr or "")[-500:])
            if r.returncode == 0:
                java_bin = shutil.which("java")
                r2 = subprocess.run([java_bin, "-Dfile.encoding=UTF-8", "CnHarness"], cwd=tmp,
                                    capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=60)
                out = (r2.stdout or "") + (r2.stderr or "")
                ok("真跑用例全过（MCP 框架/驼峰摊开/空名兜底）",
                   r2.returncode == 0 and "FAILS=0" in out, out[-800:])
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    print()
    print("passed=%d failed=%d" % (passed, failed))
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    main()
