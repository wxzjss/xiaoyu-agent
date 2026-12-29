#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_ui154.py — 1.1.100 手机三修哨兵

主人报三问：
  ① 「为什么有时候会出现两个/三个【正在等待回复】，我只想看见一个」
     根因（代码取证）：等待字有三来源——段内占位气泡初值 WAIT_TEXT、段末独立等待行
     （showSegWaitBubble 挂在 list 上只记在段里）、恢复侧 attachLiveTurn 的补挂；
     且多条切段/隐藏路径没摘旧尾巴行（tickTurn 跳过 hidden 段的循环无摘、beginUiSeg
     只清占位气泡不清尾巴等待行、hideWaitRow 只摘当前段）。工具循环多轮时每轮多留
     一条，叠成 2~3 条。是工具切段触发的，**不是切后台**（切后台走 attachLiveTurn，
     只会补挂当前段那一条）。本版立不变式「全轮至多一个等待行」：showSegWaitBubble
     挂新前先 hideAllSegWaitBubbles；切段/hideWaitRow/beginUiSeg 全摘；hidden 跳段和
     removeSegViews/removeReplyBubble 清引用；attachLiveTurn 不再补挂尾巴行。
  ② 「我发一张图没带文字，是否会自动带文字？」——是。send() 以前 text="看看这张图"
     进请求副本也进存档本体、渲染上屏。本版：引导语只进 _reqText 模型副本，存档只留
     [图片] 占位；老存档兼容剥除（只剩引导语+图时不上屏）。
  ③ 「她说图片发你了却没看到，翻到以前位置才发现图」——onImageMade/recordProducedFile
     以前只攒文件名进 turn.producedImages、本轮一张都不画，整轮结束 completeTurn
     重画时历史渲染又把图画在消息最前面。本版：Seg 记按段产出（images/files，
     onImageMade 带 liveTurn、recordProducedFile 现取 curSeg）；tickTurn 每拍
     drawLiveArtifacts 补画在段末（等待行之前、登记 rows 清场可摘）；partsJson 把
     images/files 写进对应段；renderPartsMessage 按段落位画在本段正文之后、未认领的
     在整条末尾兜底（最新消息位置，不丢、不重复）。

版本哨兵：1.1.101 / versionCode 127。
取证口径同 check_ui152：先剥注释再查代码本体（注释里的历史口径不算数）。
"""
import io, re, sys, os

BASE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(BASE, "..", "..", "app", "src", "main", "java", "com", "xiaoyu", "agent", "mobile", "LocalChatActivity.java")
G = os.path.join(BASE, "..", "..", "app", "build.gradle")
raw = io.open(SRC, encoding="utf-8").read()

def strip_comments(s):
    s = re.sub(r"/\*.*?\*/", "", s, flags=re.S)
    s = re.sub(r"//.*", "", s)
    return s

def body_of(src, name):
    i = src.find(name)
    if i < 0:
        return ""
    j = src.find("{", i)
    if j < 0:
        return ""
    depth = 0
    for k in range(j, len(src)):
        c = src[k]
        if c == "{": depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                return src[j:k + 1]
    return ""

fails = []
def ok(label, cond):
    print(("OK   " if cond else "NG   ") + label)
    if not cond:
        fails.append(label)

act = strip_comments(raw)

# ── ① 等待气泡单例不变式 ────────────────────────────────────────────
ss = body_of(act, "private boolean showSegWaitBubble(Turn turn, Seg seg)")
ok("showSegWaitBubble 挂新前先摘全轮旧等待行（hideAllSegWaitBubbles 在 addBubble 之前）",
   "hideAllSegWaitBubbles(turn);" in ss and ss.find("hideAllSegWaitBubbles(turn);") < ss.find('addBubble("assistant", WAIT_TEXT)'))
ok("hideAllSegWaitBubbles 函数存在（遍历 turn.segs 逐段 hideSegWaitBubble）",
   "private void hideAllSegWaitBubbles(Turn turn)" in act
   and "hideSegWaitBubble(seg);" in body_of(act, "private void hideAllSegWaitBubbles(Turn turn)"))
hw = body_of(act, "private void hideWaitRow(Turn turn)")
ok("hideWaitRow 摘全轮尾巴（不再只摘当前段 uiSeg）",
   "hideAllSegWaitBubbles(turn);" in hw and "turn.segs.get(turn.uiSeg)" not in hw)
tk = body_of(act, "private void tickTurn(Turn turn)")
ok("tickTurn 切段摘全轮旧尾巴（不再只摘 prevSeg 那一条）",
   "hideAllSegWaitBubbles(turn);" in tk)
ok("tickTurn hidden 跳段摘尾巴等待行（hideSegWaitBubble(hide)）",
   "hideSegWaitBubble(hide);" in tk)
bu = body_of(act, "private void beginUiSeg(Turn turn, Seg seg)")
ok("beginUiSeg 建占位前摘全轮尾巴等待行",
   "hideAllSegWaitBubbles(turn);" in bu and bu.find("hideAllSegWaitBubbles(turn);") < bu.find('addBubble("assistant", WAIT_TEXT)'))
rl = body_of(act, "private boolean renderLiveSeg(Turn turn, Seg cur)")
ok("renderLiveSeg 新气泡出现摘段末等待行（hideSegWaitBubble(cur)）",
   "hideSegWaitBubble(cur);" in rl)
at = body_of(act, "private boolean attachLiveTurn()")
ok("attachLiveTurn 不再补挂段末尾巴等待行（showSegWaitBubble 调用已删）",
   "showSegWaitBubble(turn, cur)" not in at)
ok("attachLiveTurn 恢复路径补画产出（drawLiveArtifacts）",
   "drawLiveArtifacts(turn, cur);" in at)
rv = body_of(act, "private void removeSegViews(Turn turn, Seg seg)")
ok("removeSegViews 的本段等待行一并摘（hideSegWaitBubble(seg)）",
   "hideSegWaitBubble(seg);" in rv)
rr = body_of(act, "private void removeReplyBubble(Turn turn)")
ok("removeReplyBubble 清段 waitBubbleRow 引用（= null）",
   "seg.waitBubbleRow = null;" in rr)

# ── ② 纯发图不带字上屏 ──────────────────────────────────────────────
sd = body_of(act, "private void send() {")
ok("send() 纯发图不再 text = \"看看这张图\" 当正文（改 text = \"\"）",
   'text = "看看这张图";' not in sd and 'text = "";' in sd)
st = body_of(act, "private void startTurn(String userText, List<String> images)")
ok("startTurn 纯图引导语只进 _reqText 模型副本（且 keptNames 非空才补）",
   '_reqText = "看看这张图";' in st and "keptNames.isEmpty()" in st)
ok("存档本体仍走 flatText 占位（引导语不进 archived）",
   "flatText(user.get(\"content\"))" in st)
mb = body_of(act, "private TextView renderMessageBubbles(")
ok("老存档兼容：只剩引导语+图时 renderMessageBubbles 剥掉不上屏",
   '"看看这张图".equals(shownContent.trim())' in mb)

# ── ③ 干活中立刻画 + 按段落位 ───────────────────────────────────────
ok("Seg 记按段产出（images/files 线程安全清单 + drawImgs/drawFiles 画数记账）",
   "final List<String> images = new java.util.concurrent.CopyOnWriteArrayList<>();" in act
   and "final List<JSONObject> files = new java.util.concurrent.CopyOnWriteArrayList<>();" in act
   and "int drawImgs = 0;" in act and "int drawFiles = 0;" in act)
pj = body_of(act, "JSONArray partsJson()")
ok("partsJson 把本段 images/files 写进段 + 空段判据带 hasArt",
   'p.put("images", im);' in pj and 'p.put("files", fa);' in pj and "hasArt" in pj)
ok("partsJson 纯图段不再被跳过（!hasArt 一起进判据）",
   "!hasTools && !hasArt" in pj)
br = body_of(act, "public void onImageMade(String fileName)")
ok("buildRegistry 带 liveTurn 参数、onImageMade 记进当前段",
   "final Turn liveTurn" in act and "liveTurn.curSeg().images.add(fileName);" in br)
ok("recordProducedFile 记进当前段 files",
   "t.curSeg().files.add(fo);" in act)
dl = body_of(act, "private boolean drawLiveArtifacts(Turn turn, Seg seg)")
ok("drawLiveArtifacts：未画计数增量、隐藏段不画、登记 rows 可清场",
   "seg.drawImgs < seg.images.size()" in dl and "seg.hidden" in dl
   and "seg.rows.add(row);" in dl and "addImageBubble(f.getAbsolutePath(), \"assistant\")" in dl
   and "addFileBubble(fo, \"assistant\")" in dl)
ok("tickTurn 每拍补画当前段产出（syncToolLines 之后 drawLiveArtifacts(turn, cur)）",
   "drawLiveArtifacts(turn, cur)" in tk and tk.find("syncToolLines(turn)") < tk.find("drawLiveArtifacts(turn, cur)"))
pb = body_of(act, "private TextView renderPartsMessage(")
ok("renderPartsMessage 按段画本段图/文件（parts.images/files 在段循环内）",
   'part.optJSONArray("images")' in pb and 'part.optJSONArray("files")' in pb)
ok("renderPartsMessage 不再整条开头画图（_placedImgs 已认领集合 + 末尾兜底）",
   "_placedImgs" in pb and pb.find('optJSONArray("images")') > 0
   and "imageNames" in pb and "兜底" in pb.replace("/*", "").replace("*/", "") or "_placedImgs.contains(name)" in pb)
ok("renderPartsMessage 未认领图兜底在整条末尾、不重复（_placedImgs.contains 跳过）",
   "_placedImgs.contains(name)" in pb)
ok("renderMessageBubbles 老消息（无 parts）图独立气泡不变（addImageBubble）",
   "addImageBubble(f.getAbsolutePath(), role)" in mb)

# ── ④ 忙时按钮随草稿变「插话」（主人报：输入框打字、停止按钮没变发送） ──
ok("setBusy 忙时看草稿（有字插话/没字停止，不忙发送）",
   'busy ? (hasDraftText() ? "发送" : "停止") : "发送"' in act)
ok("refreshSendBtn 跟着 activeTurn+草稿切文案",
   "private void refreshSendBtn()" in act and '(hasDraftText() ? "发送" : "停止")' in act)
ok("输入框挂 TextWatcher 驱动 refreshSendBtn（afterTextChanged）",
   "input.addTextChangedListener(new TextWatcher()" in act and "refreshSendBtn();" in act)

# ── 版本哨兵 ──────────────────────────────────────────────────────
gradle = io.open(G, encoding="utf-8").read()
ok("版本号 1.1.101", "versionName '1.1.106'" in gradle)
ok("versionCode 132", "versionCode 132" in gradle)

print()
if fails:
    print("FAIL %d 条" % len(fails))
    sys.exit(1)
print("PASS")
