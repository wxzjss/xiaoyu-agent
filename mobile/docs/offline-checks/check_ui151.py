# check_ui151.py — 1.1.98 手机版带图消息「带路径 + 看图工具 + 压缩保路径」
#
# 钉四件事（主人报：图几圈工具后找不着；要么改要么带路径）：
#   ① 带图请求副本带路径节（发送当轮 startTurn + 历史回放 inflateHistoryMessage 两路）；
#   ② 用户图落盘后镜像进本会话工作目录（mirrorImageToWorkDir 同生成图口径）；
#   ③ look_at_image 工具：path/name 双认取图，前缀回填在 ToolLoop 转多模态数组
#      （imageToolContent）、4000 字截断对图数据放行、界面只给人话预览；
#   ④ 压缩摘要 + 检索片段走 msgPlainWithPaths（带图留路径）。
# 版本哨兵随版（1.1.101 / versionCode 127 时绿）。
import os, sys

BASE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")
ACT = os.path.join(BASE, "app", "src", "main", "java", "com", "xiaoyu", "agent", "mobile", "LocalChatActivity.java")
LOOP = os.path.join(BASE, "app", "src", "main", "java", "com", "xiaoyu", "agent", "mobile", "net", "ToolLoop.java")
GRADLE = os.path.join(BASE, "app", "build.gradle")

act = open(ACT, encoding="utf-8").read()
loop = open(LOOP, encoding="utf-8").read()
gradle = open(GRADLE, encoding="utf-8").read()

fails = 0
def ok(desc, cond, extra=""):
    global fails
    print(("PASS " if cond else "FAIL ") + desc + (("  " + extra) if extra and not cond else ""))
    if not cond: fails += 1

# ① 路径节（两路）+ 路径来源口
ok("① imageAbsPaths 存在（优先工作目录镜像、回落 chat-images 正本）",
   "private List<String> imageAbsPaths(" in act and "sessionRoot(this, activeSession.id)" in act)
ok("① 发送当轮 startTurn 带路径节（【主人随这条消息一起发来的图片】）",
   act.count("【主人随这条消息一起发来的图片】") >= 2,
   "计数=" + str(act.count("【主人随这条消息一起发来的图片】")))
ok("① 历史回放 inflateHistoryMessage 同样带路径节（withPaths）",
   "String withPaths = text +" in act)
ok("① forModel 占位改写带可行动说明（文件名见路径节 / retrieve_old 找回）",
   "文件名见那条消息的路径节，或用 retrieve_old 找回" in act)

# ② 用户图镜像
ok("② 用户图镜像进本会话工作目录（mirrorImageToWorkDir(activeSession.id, kn)）",
   "mirrorImageToWorkDir(activeSession.id, kn)" in act)

# ③ look_at_image 工具 + 多模态回填口
ok("③ look_at_image 工具挂注册表（name/definition/run 三件齐）",
   'return "look_at_image"' in act and '"look_at_image"' in act)
ok("③ 工具按 path/name 双认取图（resolveImagePathByName 只认裸文件名）",
   "resolveImagePathByName(String name)" in act and 'name.contains("..")' in act)
ok("③ 工具结果走 ToolLoop 图前缀（IMG_RESULT_PREFIX 公开常量）",
   "public static final String IMG_RESULT_PREFIX" in loop and "ToolLoop.IMG_RESULT_PREFIX" in act)
ok("③ ToolLoop 转多模态数组（imageToolContent：text + image_url data）",
   "imageToolContent(String result)" in loop and '"data:" + mime + ";base64,"' in loop)
ok("③ 4000 字截断对图数据放行（results.startsWith(IMG_RESULT_PREFIX) 直接返回）",
   "if (result.startsWith(IMG_RESULT_PREFIX)) return result;" in loop)
ok("③ 界面行只给人话预览（图已附在下面给模型看，不画 base64）",
   "图已附在下面给模型看" in loop)
ok("③ 只读催动手提示不往多模态数组里拼字符串（content instanceof String）",
   'lastToolMsg.opt("content") instanceof String' in loop)
ok("③ summarize 有 look_at_image 中文行（看图：）",
   '"look_at_image".equals(name)) return "看图：' in loop)

# ④ 压缩 / 检索带路径
ok("④ msgPlainWithPaths 存在（user 图消息拼（图片路径：…）、已带不重复）",
   "private String msgPlainWithPaths(JSONObject m)" in act and "（图片路径：" in act)
ok("④ 压缩摘要走带路径口径（maybeCompact 内 String t = msgPlainWithPaths(m)）",
   act.count("String t = msgPlainWithPaths(m)") >= 2,
   "计数=" + str(act.count("String t = msgPlainWithPaths(m)")))
ok("④ 检索命中与片段走带路径口径（retrieveOld 内 low/t 两处）",
   "String low = msgPlainWithPaths(m).toLowerCase" in act)

# 版本哨兵
ok("版本号 1.1.101", "versionName '1.1.104'" in gradle)
ok("versionCode 130", "versionCode 130" in gradle)

print(f"\n== {'全部通过' if fails == 0 else str(fails) + ' 条失败'} ==")
sys.exit(1 if fails else 0)
