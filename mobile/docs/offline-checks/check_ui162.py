#!/usr/bin/env python3
# 1.1.108: 通知两件（回复完成提醒 + 自定义通知工具）+ 三档截屏（半自动/全自动/实时定帧）
import io, os, re, sys
BASE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(BASE, '..', '..', '..'))
def rd(p):
    with io.open(p, encoding='utf-8') as f: return f.read()
fails = []
def ok(name, cond):
    print(('PASS  ' if cond else 'FAIL  ') + name)
    if not cond: fails.append(name)

mani = rd(os.path.join(ROOT, 'mobile/app/src/main/AndroidManifest.xml'))
ts = rd(os.path.join(ROOT, 'mobile/app/src/main/java/com/xiaoyu/agent/mobile/net/TurnService.java'))
scs = rd(os.path.join(ROOT, 'mobile/app/src/main/java/com/xiaoyu/agent/mobile/net/ScreenCaptureService.java'))
act = rd(os.path.join(ROOT, 'mobile/app/src/main/java/com/xiaoyu/agent/mobile/LocalChatActivity.java'))
tl = rd(os.path.join(ROOT, 'mobile/app/src/main/java/com/xiaoyu/agent/mobile/net/ToolLoop.java'))
gradle = rd(os.path.join(ROOT, 'mobile/app/build.gradle'))

# Manifest: permission + mediaProjection service
ok('清单声明 POST_NOTIFICATIONS', 'android.permission.POST_NOTIFICATIONS' in mani)
ok('清单声明 FOREGROUND_SERVICE_MEDIA_PROJECTION', 'FOREGROUND_SERVICE_MEDIA_PROJECTION' in mani)
ok('清单声明 ScreenCaptureService(mediaProjection)', '.net.ScreenCaptureService' in mani and 'mediaProjection' in mani)

# TurnService helpers
ok('完成提醒渠道 CH_DONE', 'CH_DONE' in ts and '回复完成' in ts)
ok('自定义通知渠道 CH_CUSTOM', 'CH_CUSTOM' in ts)
ok('notifyDone 存在', 'notifyDone(' in ts)
ok('notifyCustom 存在', 'notifyCustom(' in ts)
ok('canNotify 查 13+ 权限', 'canNotify(Context' in ts and 'POST_NOTIFICATIONS' in ts and 'SDK_INT >= 33' in ts)
ok('完成提醒点开直达聊天页', 'openIntent' in ts and 'LocalChatActivity' in ts)
ok('前台标记 setForeground/isForeground', 'setForeground' in ts and 'isForeground' in ts)

# ScreenCaptureService shell
ok('截屏服务壳存在', 'class ScreenCaptureService' in scs)
ok('服务壳前台类型 MEDIA_PROJECTION', 'FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION' in scs)
ok('服务壳明示通知文案', '小鱼正在看屏幕' in scs)
ok('服务壳 begin/end/isWindowOpen', 'static void begin(' in scs and 'static void end(' in scs and 'isWindowOpen()' in scs)

# Activity: switches, permission flow, completion hook
ok('K_NOTIFY 开关常量', 'K_NOTIFY = "notify_on"' in act)
ok('K_SCREENCAP 开关常量', 'K_SCREENCAP = "screencap_on"' in act)
ok('REQ_NOTIFY_PERM=4316', 'REQ_NOTIFY_PERM = 4316' in act)
ok('REQ_PROJECTION=4317', 'REQ_PROJECTION = 4317' in act)
ok('完成提醒钩子 maybeNotifyReplyDone 在 finishTurn 落盘后', 'maybeNotifyReplyDone(turn, reply)' in act and 'appendAssistantReply(turn.session, turn, reply)' in act)
ok('完成提醒仅后台发（isForeground 挡）', 'TurnService.isForeground()' in act)
ok('onResume/onPause 维护前台标记', 'TurnService.setForeground(true)' in act and 'TurnService.setForeground(false)' in act)
ok('通知权工具路 ensureNotifyPermAndWait', 'ensureNotifyPermAndWait()' in act)
ok('设置页通知勾选接线', 'cbNotify' in act and 'K_NOTIFY, cbNotify.isChecked()' in act)
ok('设置页截屏勾选接线', 'cbScreencap' in act and 'K_SCREENCAP, cbScreencap.isChecked()' in act)
ok('通知权限结果回路 REQ_NOTIFY_PERM', act.count('REQ_NOTIFY_PERM') >= 3)

# Tools registration
ok('注册 send_notification', '"send_notification"' in act)
ok('注册 screen_capture', '"screen_capture"' in act)
ok('send_notification 走 notifyCustom', 'TurnService.notifyCustom(' in act)
ok('screen_capture 三档口径 semi/auto/live', '"semi".equals(mode)' in act and '"live".equals(mode)' in act and 'captureScreenForTool' in act)

# Capture engine
ok('投屏会话内部类 ScreenCap', 'class ScreenCap' in act)
ok('MediaProjection 建会话', 'getMediaProjection(RESULT_OK, data)' in act)
ok('三档入口 captureScreenForTool', 'captureScreenForTool(String modeRaw' in act)
ok('系统授权框 createScreenCaptureIntent', 'createScreenCaptureIntent()' in act)
ok('VirtualDisplay+ImageReader 抓帧', 'createVirtualDisplay(' in act and 'acquireLatestImage()' in act)
ok('落盘 chat-images + IMG 多模态回填', 'imagesDir()' in act and 'IMG_RESULT_PREFIX' in act)
ok('semi 用完即关窗', '"semi".equals(mode)' in act and 'closeCaptureWindow()' in act)
ok('auto 窗口 30 分钟 CAP_WINDOW_MS', 'CAP_WINDOW_MS' in act and '30L * 60L * 1000L' in act)
ok('live 上限夹帧（≤12、间隔 500..5000）', 'LIVE_MAX_FRAMES = 12' in act and 'LIVE_MIN_INTERVAL_MS = 500' in act and 'LIVE_MAX_INTERVAL_MS = 5000' in act)
ok('授权结果回路 onProjectionGranted', 'onProjectionGranted(data)' in act and 'REQ_PROJECTION' in act)
ok('销毁时收截屏窗（仅真退出）', 'if (isFinishing()) closeCaptureWindow();' in act)

# ToolLoop Chinese summaries + repeat-guard 已整道拆除（1.1.111 反向守）
ok('summarize 发通知中文行', '"send_notification".equals(name)' in tl and '给主人发通知' in tl)
ok('summarize 截屏中文行（三档）', '"screen_capture".equals(name)' in tl and '截屏（半自动）' in tl and '实时看着屏幕（定帧）' in tl)
ok('重复守卫已整道拆除（screen_capture 豁免行不存在）', 'if ("screen_capture".equals(name)) return null;' not in tl)
ok('rgCheckBefore 拦截口不存在（反向守）', 'String rgBlock = rgCheckBefore(' not in tl and 'void rgNoteResult(' not in tl)
ok('send_notification 进写类集合 WRITE_TOOLS（催动手判据）', '"send_notification"' in tl and 'WRITE_TOOLS' in tl)

# Version
# 【2027-01-01 修·去写死版本号】老判据把 1.1.111/137 写死，之后每升一版就假红。
# 守护的是「build.gradle 的 versionName 跟 package.json 同步 + versionCode 是正整数」。
import json as _json
_pkgv = _json.loads(rd(os.path.join(ROOT, 'package.json'))).get('version', '')
ok("versionName 同步 package.json（当前 " + _pkgv + "）", ("versionName '" + _pkgv + "'") in gradle)
ok('versionCode 是正整数', re.search(r'versionCode\s+\d+', gradle) is not None)

print()
if fails:
    print('RED %d: %s' % (len(fails), fails))
    sys.exit(1)
print('ALL GREEN')
