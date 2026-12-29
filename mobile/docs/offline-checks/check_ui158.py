# -*- coding: utf-8 -*-
"""【1.1.104】切后台过久重进整轮重播：草稿复活与恢复防重三道闸。

背景：进程被回收后走 chat-draft.json 草稿恢复；原实现两个漏口——
  ① 收尾落盘清草稿后，吐字动画的节流写把同轮全文回写成新草稿（复活），
     且在途写与删除在单线队列里若写排在删后照样落盘；
  ② 恢复判据只有「末条是 user」：正常收尾是 assistant 在前、插话 _steer
     user 在后，末条恰为 _steer 时判据失效，把已落盘的轮再 append 一遍。

本检查钉死三层：
  ① 代次守卫：draftGen 字段；writeTurnDraft 进门判 turn.replyAppended 并捕获代次；
     执行体内二次判代；clearDraft 先自增代次再删文件。
  ② 内容指纹：草稿带 fp（归一化正文哈希+图名）与 len；恢复时倒序比已存
     assistant 内容/前缀/图名集合相交，命中即 _dup 丢弃。
  ③ _steer 末条不恢复：_lastIsSteer 判据在 append 条件之前；
     append 门 = !_dup && !_lastIsSteer && last 是 user。
动画节流写走 tickTurn→writeTurnDraft，已由进门终态守卫 replyAppended 覆盖；
版本 1.1.104/130。
"""
import io, os, re, sys

J = os.path.join(os.path.dirname(__file__), "..", "..", "app", "src", "main", "java",
                 "com", "xiaoyu", "agent", "mobile", "LocalChatActivity.java")
src = io.open(J, encoding="utf-8").read()
fails = []

def chk(name, cond):
    print(("PASS " if cond else "NG   ") + name)
    if not cond:
        fails.append(name)

i_gen = src.find("private volatile long draftGen")
chk("① draftGen 字段存在", i_gen >= 0)

i_w = src.find("private void writeTurnDraft(final Turn turn)")
chk("writeTurnDraft 存在", i_w >= 0)
end_w = src.find("private void clearDraft()", i_w)
body_w = src[i_w:end_w] if end_w > i_w else ""
chk("① 进门终态守卫 replyAppended", "turn.replyAppended" in body_w)
chk("① 进门捕获代次 gen", "final long gen = draftGen;" in body_w)
chk("① 写前捕获指纹 fp/len", 'data.put("fp", _h);' in body_w and 'data.put("len", _norm.length());' in body_w)
chk("① 执行体内二次判代", "if (gen != draftGen) return;" in body_w and body_w.find("if (gen != draftGen) return;") < body_w.find('new java.io.File(f.getParentFile()'))

i_c = src.find("private void clearDraft()")
chk("clearDraft 存在", i_c >= 0)
end_c = src.find("private void recoverDraft()", i_c)
body_c = src[i_c:end_c] if end_c > i_c else ""
i_inc = body_c.find("draftGen++;")
i_del = body_c.find("f.delete();")
chk("① clearDraft 先自增代次再删文件", 0 <= i_inc < i_del)

i_r = src.find("private void recoverDraft()")
chk("recoverDraft 存在", i_r >= 0)
end_r = src.find("/**\n     * 【1.1.29 加·切会话卡顿】", i_r)
if end_r < 0:
    end_r = src.find("SAVE_WRITER", i_r)
body_r = src[i_r:end_r] if end_r > i_r else ""
chk("② 恢复倒序扫已存 assistant 比内容", 'for (int i = target.messages.length() - 1; i >= 0 && !_dup; i--)' in body_r)
chk("② 同内容判 _dup", "_ct.equals(_dt)" in body_r)
chk("② 前缀且长度不小于指纹长度判 _dup", '_ct.startsWith(_dt) || _dt.startsWith(_ct)' in body_r and "_dlen >= 0" in body_r)
chk("② 图名集合相交判 _dup", '_ia.optString(j)' in body_r and 'imgs.optString(k).equals(_ia.optString(j))' in body_r)
chk("③ 末条 _steer 判据", 'last.optBoolean("_steer", false)' in body_r)
i_gate = body_r.find('if (!_dup && !_lastIsSteer && last != null && "user".equals(last.optString("role"))) {')
chk("append 门三查合一", i_gate >= 0)
# 未答场景仍能恢复：门内仍构造 interrupted 消息
chk("未答仍恢复 interrupted", 'keep.put("interrupted", true);' in body_r and body_r.find('keep.put("interrupted", true);') > i_gate)

gradle_path = os.path.join(os.path.dirname(__file__), "..", "..", "app", "build.gradle")
gradle = io.open(gradle_path, encoding="utf-8").read()
chk("版本 1.1.105", "versionName '1.1.105'" in gradle)
chk("版本码 131", "versionCode 131" in gradle)

print("")
if fails:
    print("FAIL check_ui158: %d 项未过: %s" % (len(fails), "；".join(fails)))
    sys.exit(1)
print("PASS check_ui158（草稿复活竞态三层修）")
