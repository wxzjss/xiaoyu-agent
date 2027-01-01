#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""check_ui842 —— 忙时可换档/可发图（轮末自动发）+ APK 默认图标（2027-01-01）。"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
ACT = ROOT / "mobile/app/src/main/java/com/xiaoyu/agent/mobile/LocalChatActivity.java"
DK = ROOT / "mobile/app/src/main/java/com/xiaoyu/agent/mobile/self/DevKit.java"

_pass = 0
_fail = 0


def ok(cond, name, extra=""):
    global _pass, _fail
    if cond:
        _pass += 1; print("  [ok] " + name)
    else:
        _fail += 1; print("  [!!] " + name + ((" —— " + str(extra)[:160]) if extra else ""))


a = ACT.read_text(encoding="utf-8")
d = DK.read_text(encoding="utf-8")
ok("thinkingBtn.setEnabled(true);" in a, "S1 思考档位按钮不再随 busy 禁用")
seg = a[a.find("private void showSessionThinking()"):a.find("private void showSessionThinking()") + 400]
ok("activeTurn != null" not in seg, "S2 showSessionThinking 无 activeTurn 拦截")
ok("图先存着，这轮说完自动发出去" in a, "S3 send() 忙时有图→暂存+提示")
ok("if (!pendingImages.isEmpty()) {" in a.split("private void send()")[1][:600], "S4 send() 忙分支先收图")
end = a[a.find("private void endLiveTurn(Turn turn)"):a.find("private void endLiveTurn(Turn turn)") + 900]
ok("ui.postDelayed(" in end and "send();" in end, "S5 endLiveTurn 轮末自动发暂存图")
ok("writeDefaultIcon" in d and "mipmap-xxxhdpi" in d and "ic_launcher.png" in d, "S6 DevKit.newProject 生成默认图标")
ok('android:icon=\\"@mipmap/ic_launcher\\"' in d and "iconOk" in d, "S7 清单写 android:icon/roundIcon")
ok("每个 APK 都要有图标" in a and "generate_image 画一张 512" in a, "S8 devCap 教她换专属图标")
print("── check_ui842：" + str(_pass) + " 过 / " + str(_fail) + " 挂 ──")
sys.exit(1 if _fail else 0)
