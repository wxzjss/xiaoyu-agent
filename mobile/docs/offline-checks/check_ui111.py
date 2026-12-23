# -*- coding: utf-8 -*-
"""
1.1.11 哨兵：代码框（复制/放大/预览）、文件区文件夹可点开、自动更新权限返回续装、新版小鱼人设。
"""
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
APP = HERE.parent.parent / "app/src/main/java/com/xiaoyu/agent/mobile"
REPO = HERE.parent.parent.parent
SRC = APP / "LocalChatActivity.java"
CODEBOX = APP / "CodeBox.java"
CHATMD = APP / "ChatMd.java"
UPDATER = APP / "net/Updater.java"
PERSONA_MD = REPO / "persona/xiaoyu.md"

passed = failed = 0


def check(name, cond, okmsg, failmsg=""):
    global passed, failed
    if cond:
        passed += 1
        print("OK   " + name + " " + okmsg)
    else:
        failed += 1
        print("FAIL " + name + " " + (failmsg or okmsg))


def strip_comments(text):
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    text = re.sub(r"//[^\n]*", "", text)
    return text


raw = SRC.read_text(encoding="utf-8")
cb = CODEBOX.read_text(encoding="utf-8")
md = CHATMD.read_text(encoding="utf-8")
up = UPDATER.read_text(encoding="utf-8")

check("A1", CODEBOX.is_file() and "复制代码" in cb and "放大全屏看代码" in cb and "预览运行这段代码" in cb,
      "CodeBox 三按钮（复制/放大/预览）都在", "CodeBox 缺按钮")
check("A2", "WebView" in cb and "loadDataWithBaseURL" in cb and "setJavaScriptEnabled(true)" in cb,
      "预览走系统 WebView 离线跑", "预览没接 WebView")
check("A3", "jsWrapper" in cb and "console.log" in cb and "__p(" in cb + cb,
      "JS 预览能收 console 输出", "JS 预览收不到输出")
check("A4", '"json"' in cb and "JSONTokener" in cb and "没法直接运行" in cb,
      "JSON 校验 + 不支持语言老实提示", "非浏览器语言没提示")
check("A5", "MaxScrollView" in cb and "HorizontalScrollView" in cb and "Typeface.MONOSPACE" in cb,
      "代码框等宽 + 限高滚动", "代码框布局不对")
check("B1", "static List<Block> parse(" in md and 'indexOf("```")' in md and "static boolean hasCode(" in md,
      "ChatMd 能按 ``` 切代码段", "ChatMd.parse 缺")
check("B2", "renderAssistantBody(box, b, content)" in raw and "renderAssistantBody((LinearLayout) turn.bubble.getParent()" in raw,
      "历史气泡 + 收尾都渲染代码框", "渲染没接进气泡")
check("B3", "for (int i = box.getChildCount() - 1; i >= 0; i--)" in raw and '"codeSeg"' in raw,
      "重画前清掉旧代码段，不叠两份", "旧代码段没清")
check("B4", "if (!bodyHasCode && shouldCollapse(role, content, msgIndex))" in raw,
      "带代码的气泡不做长文折叠", "代码气泡仍被折叠")
check("C1", "输出格式：你发代码时必须用 ```语言 围栏包起来" in raw and "send_file 发给主人" in raw,
      "手机版系统提示要求代码围栏/长文本发文件", "系统提示缺输出格式")
check("C2", "代码和长文本怎么发" in (REPO / "src/persona.mjs").read_text(encoding="utf-8"),
      "电脑版系统提示也加了代码框/长文本规矩", "桌面提示缺")
idx = (REPO / "public/index.html").read_text(encoding="utf-8")
check("C3", "showCodeModal" in idx and "previewCodeBlock" in idx and "mdzoom" in idx and "mdrun" in idx,
      "桌面端代码块也有放大/预览", "桌面端代码块缺按钮")
check("D1", "pendingInstallApk" in up and "resumePendingInstall" in up and "existingApk" in up,
      "Updater 记住待装包/回来自动续装/复用已下载 APK", "Updater 没续装逻辑")
_res = raw.find("protected void onResume()")
_res_end = raw.find("protected void onPause()", _res) if _res >= 0 else -1
onres = raw[_res:_res_end] if _res >= 0 and _res_end > _res else ""
check("D2", "Updater.pendingApk()" in onres and "Updater.resumePendingInstall(this)" in onres,
      "onResume 从设置页回来续上安装", "onResume 没接续装")
check("D3", "u.existingApk(info.remoteVersion) != null" in raw,
      "重进应用直接复用已下好的包再问", "重进仍重复下载")
check("E1", "showFileArea(java.io.File dir)" in raw and "showFileArea(target)" in raw and "返回上一级" in raw,
      "文件区文件夹可点进去、可返回上一级", "文件夹仍点不开")
check("E2", "showFileArea(target.getParentFile())" in raw,
      "删除文件后刷新当前目录", "删除后刷新不对")
p = PERSONA_MD.read_text(encoding="utf-8")
check("F1", "我的名字：小鱼。\n对主人的称呼：主人。" in p and "我是小鲸的姐姐" not in p,
      "persona/xiaoyu.md 已换新版人设", "桌面人设文件没换")
check("F2", "我是小鲸的姐姐" not in p and "我是小鲸的姐姐" not in raw
      and "PERSONALITY_SMART_LAZY\\n" in raw and "OBEY_MASTER_ALWAYS\\n" in raw,
      "手机内置人设同步（小鲸那句已去、口令逐行）", "手机内置人设没同步")
check("F3", "【PERSONA_LOAD】" in p and "KAOMOJI_LIB 开心:(≧▽≦)" in p,
      "新人设逐行完整", "新人设内容缺失")

print("\n结果：%d 过 / %d 败" % (passed, failed))
sys.exit(1 if failed else 0)
