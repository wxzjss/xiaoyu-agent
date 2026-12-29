# -*- coding: utf-8 -*-
"""【1.1.107】手机启动静默查更新第三次修：查到新版必弹窗 + 弹不出下次再问 + 失败不烧节流 + 等会儿记住版本。

主人原话：「1.1.105 启动时，还是没有弹窗提示更新，手动检查倒是可以查到 1.1.106」。
同型故障已第三次（1.1.93 / 1.1.95 / 这次）。取证：静默与手动共用 Updater.check()，
手动能检出即排除「查不到/版本比错」；问题全在静默路自吞证据：
  ① 节流戳查前就打 → 没网/全渠道挂也烧两小时 → 两小时内冷启动全跳过；
  ② 回调先放行更新闸、再判 isFinishing 整趟作废；
  ③ 弹窗失败 catch 全吞且节流已烧。
钉死：
  ① 入口判据只有 destroyed + updateBusy（无 isFinishing 前置挡）；
  ② 节流戳只在拿到版本号后写（无结果分支 remoteVersion 空检查在写戳之前）；
  ③ 无结果分支不写戳、不弹窗、落日志 silent-check-noresult；
  ④ 弹窗前自增 updSeq；弹窗失败清节流戳 + 落日志 silent-popup-failed；成功落 silent-popup-shown；
  ⑤ 「等会儿」写 K_UPD_SNOOZED 记住远端版本，同版静默不再弹（snoozedVer.equals 比较在）；
  ⑥ Updater.appendDiag 公开静态存在（写诊断文件、只记版本不记密钥）；
  ⑦ 版本 1.1.107/133。
"""
import io, os, sys

BASE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(BASE, "..", "..", "app", "src", "main", "java", "com", "xiaoyu", "agent", "mobile", "LocalChatActivity.java")
UPD = os.path.join(BASE, "..", "..", "app", "src", "main", "java", "com", "xiaoyu", "agent", "mobile", "net", "Updater.java")
G = os.path.join(BASE, "..", "..", "app", "build.gradle")
raw = io.open(SRC, encoding="utf-8").read()
upd = io.open(UPD, encoding="utf-8").read()

fails = []
def ok(label, cond):
    print(("OK   " if cond else "NG   ") + label)
    if not cond:
        fails.append(label)

i = raw.find("private void checkUpdateSilently()")
j = raw.find("键盘一弹，把最新消息顶回输入框上面", i) if i >= 0 else -1
cs = raw[i:j] if (i >= 0 and j > i) else ""

ok("checkUpdateSilently 函数体取到", len(cs) > 800)
ok("① 入口只用 destroyed+updateBusy 挡（无 isFinishing 前置）",
   "if (destroyed || updateBusy) return;" in cs and "isFinishing() || isDestroyed() || updateBusy" not in cs)
ok("② 节流窗仍在（两小时）", "UPD_CHECK_GAP_MS" in cs)
ipos_empty = cs.find("finfo.remoteVersion.isEmpty()")
ipos_put = cs.find("putLong(K_UPD_CHECKED_AT")
ok("② 空版本检查在写戳之前（失败不烧窗）", 0 < ipos_empty < ipos_put)
ok("③ 无结果分支不弹窗只落日志", "silent-check-noresult" in cs and cs.count(".show();") >= 1)
ok("③ 无结果分支不写戳（写戳在分支之后）", "silent-check-noresult" in cs and ipos_put > cs.find("silent-check-noresult"))
ok("④ 弹窗前自增 updSeq 作废旧趟", "updSeq++;" in cs and "seqAtStart != updSeq" in cs)
ok("④ 弹窗失败清节流戳下次再问", "silent-popup-failed" in cs and "remove(K_UPD_CHECKED_AT)" in cs)
ok("④ 弹窗成功落痕", "silent-popup-shown" in cs)
ok("⑤ 等会儿记住远端版本", 'putString(K_UPD_SNOOZED, finfo.remoteVersion)' in cs)
ok("⑤ 同版不再重复弹（snoozed 比较）", "snoozedVer.equals(finfo.remoteVersion)" in cs)
ok("⑥ Updater.appendDiag 公开静态存在", 'public static void appendDiag(Activity host, String line)' in upd)
ok("⑥ 静默路经 appendDiag 落痕", 'Updater.appendDiag(this, "upd-silent "' in raw)
ok("⑦ 版本 1.1.107", "versionName '1.1.107'" in io.open(G, encoding="utf-8").read())
ok("⑦ 版本码 133", "versionCode 133" in io.open(G, encoding="utf-8").read())

print()
if fails:
    print("FAIL check_ui161: %d 项未过: %s" % (len(fails), "；".join(fails)))
    sys.exit(1)
print("PASS check_ui161（启动静默查更新三修）")
