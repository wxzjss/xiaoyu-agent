# -*- coding: utf-8 -*-
"""
切后台回复不再停哨兵（1.1.13 加）。

守的是一条真出过事的因果链：主人在回复途中切去别的界面再回来，回复就停在半截。
根因两层：
  1) Activity 被系统销毁重建（低内存 / 厂商省电 / 「不保留活动」）时，
     onDestroy 无条件 cancelActiveTurn() —— 置 cancelled、断连接、清吐字 Handler；
  2) 切后台的进程被冻结 / 杀掉 —— 没有前台服务保活。
修法：
  A. onDestroy 只有 isFinishing() 才取消；非退出时把在途回合留在进程级 sLiveTurn，
     只摘旧视图引用，不取消网络与吐字；
  B. onCreate 里 attachLiveTurn() 把在途回合接回新界面（补记已收完的回复 / 重建气泡与思考框 /
     追平水位线继续吐字）；
  C. 网络线程投回调改走静态入口（找当前活着的界面），界面不在就把结果留在 turn 上；
  D. TurnService 前台服务 + PARTIAL_WAKE_LOCK 在回复期间保活。
"""
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
APP = HERE.parent.parent / "app/src/main"
SRC = APP / "java/com/xiaoyu/agent/mobile/LocalChatActivity.java"
SVC = APP / "java/com/xiaoyu/agent/mobile/net/TurnService.java"
MANIFEST = APP / "AndroidManifest.xml"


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

passed = 0
failed = 0


def check(tag, cond, okmsg, failmsg):
    global passed, failed
    if cond:
        passed += 1
        print("OK   " + tag + " " + okmsg)
    else:
        failed += 1
        print("FAIL " + tag + " " + failmsg)


raw = SRC.read_text(encoding="utf-8")
src = strip_comments(raw)

destroy = body_of(raw, "onDestroy")
destroy_s = strip_comments(destroy)
create = body_of(raw, "onCreate")
attach = body_of(raw, "attachLiveTurn")
run_turn = strip_comments(body_of(raw, "runTurn"))
run_img = strip_comments(body_of(raw, "runImageTurn"))
finish = strip_comments(body_of(raw, "finishTurn"))
complete = strip_comments(body_of(raw, "completeTurn"))
cancel = strip_comments(body_of(raw, "cancelActiveTurn"))
is_cur = strip_comments(body_of(raw, "isCurrentTurn"))
post_result = strip_comments(body_of(raw, "postTurnResult"))
post_pump = strip_comments(body_of(raw, "postPump"))

# ── A. onDestroy：只有退出才取消；非退出只摘视图 ──
check("A1", re.search(r"if\s*\(\s*isFinishing\(\)\s*\)\s*\{\s*cancelActiveTurn\s*\(\s*\)\s*;\s*\}", destroy_s) is not None,
      "onDestroy 只在 isFinishing() 时才 cancelActiveTurn()", "onDestroy 仍无条件取消在途回合")
check("A2", "destroyed = true;" in destroy_s and "if (sCurrent == this) sCurrent = null;" in destroy_s,
      "onDestroy 标记 destroyed 并摘掉 sCurrent", "onDestroy 没摘界面引用")
check("A3", "activeTurn.bubble = null;" in destroy_s and "activeTurn.thinkBody = null;" in destroy_s,
      "非退出时只把旧视图引用摘干净", "没摘旧视图引用（会拖住旧视图树）")
check("A4", "TurnService.stop(this)" in destroy_s and "isFinishing() || sLiveTurn == null" in destroy_s,
      "还有在途回合时保活服务继续挂着", "onDestroy 会把保活服务误停")

# ── B. 进程级在途回合 + 接回新界面 ──
check("B1", "private static volatile Turn sLiveTurn;" in src
      and "private static volatile LocalChatActivity sCurrent;" in src
      and "private static final Handler MAIN = new Handler(Looper.getMainLooper());" in src,
      "在途回合 / 当前界面 / 进程级 Handler 都是静态字段", "缺进程级字段")
check("B2", "if (!attachLiveTurn()) render();" in strip_comments(create)
      and "sCurrent = this;" in strip_comments(create),
      "onCreate 里先登记 sCurrent 再尝试接回在途回合", "onCreate 没接 attachLiveTurn")
check("B3", "turn.session = target;" in attach and "activeSession = target;" in attach
      and "activeTurn = turn;" in attach and "addBubble(\"assistant\"" in attach
      and "buildThinkBox(turn)" in attach and "turn.shownReply = shown.length();" in attach
      and "pumpTurn(turn);" in attach and "completeTurn(turn);" in attach
      and "finalizeFailedTurn(turn, turn.finalError);" in attach,
      "attachLiveTurn 把会话/气泡/思考框/水位线接回来并续吐或落定", "attachLiveTurn 接得不全")
check("B4", "appendAssistantReply(target, turn, turn.finalReply);" in attach
      and "finishImageTurn(turn, turn.imageRefPath" in attach,
      "界面不在时收完的聊天/生图结果回来能补记落定", "后台收完的结果没补记")
check("B5", "private void beginLiveTurn(Turn turn)" in src and "private void endLiveTurn(Turn turn)" in src
      and "beginLiveTurn(turn);" in strip_comments(body_of(raw, "startTurn"))
      and "beginLiveTurn(turn);" in strip_comments(body_of(raw, "startImageTurn"))
      and "turn.imageTurn = true;" in strip_comments(body_of(raw, "startImageTurn"))
      and "endLiveTurn(turn);" in complete
      and "endLiveTurn(turn);" in strip_comments(body_of(raw, "finalizeFailedTurn"))
      and strip_comments(body_of(raw, "finishImageTurn")).count("endLiveTurn(turn);") >= 2
      and "sLiveTurn = null;" in cancel and "TurnService.stop(this)" in cancel,
      "开始/结束/取消/失败/生图 都同步维护 sLiveTurn 与保活服务", "生命周期维护有漏点")
check("B6", "!isFinishing() && !destroyed" in is_cur,
      "isCurrentTurn 加上 !destroyed，旧界面回调收手", "isCurrentTurn 没挡旧界面")
# 【1.1.53 修·主人报「图出来了，正在改图…还挂在那儿」】生图成功收尾必须显式摘占位气泡：
# 成功分支以前只靠 render() 整列重画清场，但 render() 有增量追加快路，只补画最后一条、
# 不整列重画，占位气泡（不在 renderedCount 账上）被留在列表里。失败分支本来就摘了，
# 成功分支必须同样摘(removeReplyBubble) 且要在成功分支的 endLiveTurn 之前 —— 两处 endLiveTurn
# 各自前面都得有 removeReplyBubble(turn);（失败分支在前、成功分支在后）。
fit_body = strip_comments(body_of(raw, "finishImageTurn"))
ferr_i = fit_body.find("addErrorBubble")
fend_i = fit_body.find("endLiveTurn(turn);", ferr_i if ferr_i >= 0 else 0)
# 成功分支的 endLiveTurn = 第二个 endLiveTurn(turn);
first_end = fit_body.find("endLiveTurn(turn);")
second_end = fit_body.find("endLiveTurn(turn);", first_end + 1) if first_end >= 0 else -1
check("B7", fit_body.count("removeReplyBubble(turn);") >= 2
      and second_end > 0 and "removeReplyBubble(turn);" in fit_body[first_end:second_end] if second_end > 0 else False,
      "生图收尾成败两分支都先 removeReplyBubble 再 endLiveTurn（不靠 render 整列重画清占位）",
      "成功分支没显式摘「正在画图…/正在改图…」占位气泡，增量 render 会把它留下")

# ── C. 网络线程投递不绑死 Activity ──
check("C1", "ui.post(" not in run_turn and "postPump(turn);" in run_turn
      and "postToolLine(turn, " in run_turn and "postClearToolLine(turn);" in run_turn
      and "postTurnResult(turn, reply, error);" in run_turn,
      "runTurn 的界面回调全走静态投递入口", "runTurn 仍绑死旧 Activity 的 ui.post")
check("C2", "postImageResult(turn, refPath, savedName, finalErr);" in run_img and "ui.post(" not in run_img,
      "生图结果也走静态投递", "生图结果仍绑死旧 ui")
check("C3", "LocalChatActivity host = sCurrent;" in post_pump and "host.activeTurn == turn" in post_pump
      and "turn.finalReply = reply;" in post_result and "turn.finalError = error;" in post_result
      and "turn.netDone = true;" in post_result,
      "静态投递找当前活着的界面，不在就把结果留在 turn 上", "静态投递没兜住界面不在的情况")
check("C4", "if (turn.bubble == null) return;" in strip_comments(body_of(raw, "removeReplyBubble")),
      "removeReplyBubble 容忍没有气泡（重建后直接失败收尾）", "removeReplyBubble 仍可能 NPE")

# ── D. 前台服务保活 ──
svc = SVC.read_text(encoding="utf-8") if SVC.is_file() else ""
check("D1", SVC.is_file() and "startForeground(" in svc and "PARTIAL_WAKE_LOCK" in svc
      and "FOREGROUND_SERVICE_TYPE_DATA_SYNC" in svc and "stopForeground(true)" in svc
      and "START_NOT_STICKY" in svc and "com.xiaoyu.agent.mobile.LocalChatActivity" in svc,
      "TurnService 前台服务 + WakeLock + 通知点回聊天页", "TurnService 不完整")
man = MANIFEST.read_text(encoding="utf-8")
check("D2", 'android.permission.FOREGROUND_SERVICE"' in man
      and 'android.permission.FOREGROUND_SERVICE_DATA_SYNC' in man
      and 'android.permission.WAKE_LOCK' in man
      and 'android:name=".net.TurnService"' in man
      and 'android:foregroundServiceType="dataSync"' in man,
      "Manifest 声明前台服务权限与 dataSync 类型", "Manifest 缺前台服务声明")
check("D3", "com.xiaoyu.agent.mobile.net.TurnService.start(this)" in src
      and "com.xiaoyu.agent.mobile.net.TurnService.stop(this)" in src
      and "wanted" in svc,
      "聊天页开始一轮时拉起服务、结束/取消时收掉（带 wanted 防通知卡住）", "聊天页没接保活服务")

print("\n结果：%d 过 / %d 败" % (passed, failed))
sys.exit(1 if failed else 0)
