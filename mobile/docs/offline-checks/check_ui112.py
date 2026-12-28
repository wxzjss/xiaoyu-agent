# -*- coding: utf-8 -*-
"""
1.1.12 哨兵：记忆按会话 + 自动压缩/关键词检索、设置页（人设/思考强度）与加号搬家、
思考强度补超高/极限、空会话自动清理。
"""
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
APP = HERE.parent.parent / "app/src/main/java/com/xiaoyu/agent/mobile"
SRC = APP / "LocalChatActivity.java"
raw = SRC.read_text(encoding="utf-8")

passed = failed = 0


def check(name, cond, okmsg, failmsg=""):
    global passed, failed
    if cond:
        passed += 1
        print("OK   " + name + " " + okmsg)
    else:
        failed += 1
        print("FAIL " + name + " " + (failmsg or okmsg))


def body_of(sig):
    i = raw.find(sig)
    if i < 0:
        return ""
    j = raw.find("{", i)
    if j < 0:
        return ""
    depth = 0
    k = j
    while k < len(raw):
        c = raw[k]
        if c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                return raw[j:k + 1]
        k += 1
    return raw[j:]


# ── A 记忆按会话 ──
mem = body_of("private void showLocalMemory()")
check("A1", "final Session target = activeSession;" in mem
      and "note.setText(target.memory" in mem
      and "sendMemory.setChecked(target.sendMemory)" in mem
      and "target.memory = text;" in mem
      and "target.sendMemory = sendMemory.isChecked();" in mem
      and "K_LOCAL_MEMORY" not in mem,
      "会话记忆面板读写当前会话自己那份，不再碰全局键",
      "会话记忆面板仍读写全局或没读会话字段")

start = body_of("private void startTurn(String userText, List<String> images)")
check("A2", "target.sendMemory && target.memory != null" in start
      and "只属于本会话" in start,
      "发请求时只带当前会话自己的记忆，且标明是本会话专属",
      "startTurn 仍读全局记忆或没标明本会话")

save = body_of("private void save()")
load = body_of("private void loadHistory()")
check("A3", 'entry.put("memory", session.memory)' in save
      and 'entry.put("digest", session.digest)' in save
      and 'entry.put("digestCount", session.digestCount)' in save
      and 'session.memory = messageText(entry, "memory")' in load
      and 'session.digest = messageText(entry, "digest")' in load
      and 'entry.optInt("digestCount", 0)' in load,
      "记忆/摘要/已压缩条数随会话存档一起读写",
      "存档没持久化按会话记忆或摘要")

check("A4", "legacyMemoryTargets" in load
      and 'sp.edit().remove(K_LOCAL_MEMORY).remove(K_SEND_LOCAL_MEMORY).apply()' in load,
      "老版本全局记忆一次性迁进未迁移会话后清掉旧键",
      "老全局记忆没有迁移逻辑")

# ── B 自动压缩 + 检索 ──
compact = body_of("private void maybeCompact(Session s)")
retrieve = body_of("private String retrieveOld(Session s, String query, int want)")
kw = body_of("private static List<String> keywordsOf(String q)")
check("B1", "COMPACT_LIMIT" in compact and "COMPACT_KEEP" in compact
      and "DIGEST_ITEM_CHARS" in compact and "s.digestCount = cut;" in compact
      and '"小鱼："' in compact and '"主人："' in compact,
      "消息超阈值时把最早一批压成简短的「主人/小鱼」摘要并推进 digestCount",
      "自动压缩没实现")

check("B2", "maybeCompact(target);" in start
      and "本会话更早对话的压缩记录" in start
      and "final int sentFrom = Math.max(0, Math.min(target.digestCount" in start
      and "for (int i = sentFrom; i < target.messages.length(); i++)" in start
      and "retrieve_old" in start
      and "retrieveOld(target, recallQuery)" not in start,
      "发请求时带压缩摘要并跳过已压缩原文；翻旧原文改为手动 retrieve_old 工具（不再自动注入）",
      "startTurn 没有接入压缩摘要或手动检索")

check("B3", "RETRIEVE_MAX" in retrieve and "s.digestCount" in retrieve
      and "addCjkBigrams" in kw and "0x4e00" in kw,
      "中文二元组 + 英文词抽关键词，检索只在已压缩旧消息里取最相关几条",
      "关键词检索实现不完整")

delmsg = body_of("private void deleteMessage(int index)")
regen = body_of("private void regenerate(int index)")
clear = body_of("private void clearSession(Session session)")
check("B4", 'activeSession.digest = "";' in delmsg and "activeSession.digestCount = 0;" in delmsg
      and 'activeSession.digest = "";' in regen
      and 'session.digest = "";' in clear,
      "删除/重生成/清空消息时作废压缩摘要，避免下标错位",
      "消息结构变化后摘要没作废")

# ── C 设置页 / 加号搬家 ──
st = body_of("private void openSettingsSheet()")
check("C1", '"模型设置", "人设", "思考强度", "小鱼说话", "外观与背景", "检查更新"' in st
      and '"连接电脑"' not in st and "this::connectDesktop" not in st
      and "this::showGlobalPersonaSheet" in st
      and "this::showDefaultThinkingSheet" in st
      and "this::showVoiceSheet" in st and "this::showLook" in st
      and "this::checkUpdateManually" in st,
      "设置页含模型设置/人设/思考强度/小鱼说话/外观/检查更新，不放连接电脑",
      "设置页条目不对")

plus = body_of("private void openPlusSheet()")
check("C2", '"拍照", "相册", "导入文件", "文件区", "会话记忆", "人设"' in plus
      and '"她的本事", "模型设置"' in plus
      and "小鱼说话" not in plus and "外观与背景" not in plus
      and "检查更新" not in plus and "连接电脑" not in plus
      and "this::showSessionModel" in plus and "this::showSettings" not in plus,
      "加号移除小鱼说话/外观/检查更新/连接电脑，模型设置按会话覆盖",
      "加号面板没搬干净")

gp = body_of("private void showGlobalPersonaSheet()")
check("C3", "field.setText(defaultPersonaText())" in gp
      and 'sp.edit().putString(K_SYS, text).apply()' in gp
      and "sp.edit().remove(K_SYS).apply()" in gp
      and "恢复内置默认" in gp and "DEFAULT_PERSONA" in gp,
      "设置页全局人设预填默认人设全文、写 K_SYS，可恢复内置默认",
      "全局人设页缺失或行为不对")

ps = body_of("private void showPersonaSheet()")
check("C4", "field.setText(target.persona" in ps and "personaFor(target)" not in ps
      and "覆盖" in ps and "留空" in ps and "清除本会话人设" in ps,
      "会话人设框默认留空（不预填全局人设），填了才覆盖全局",
      "会话人设仍预填实际生效人设")

check("C5", "configure.setOnClickListener(v -> showSettings());" in raw,
      "空状态屏幕的模型设置按钮连的是设置页全局模型设置",
      "空状态模型设置按钮没连设置页")

settings = body_of("private void showSettings()")
check("C6", '"语言模型"' in settings and '"生图模型"' in settings
      and "chatPanel" in settings and "imgPanel" in settings
      and "chatPanel.setVisibility(img ? View.GONE : View.VISIBLE)" in settings
      and "imgPanel.setVisibility(img ? View.VISIBLE : View.GONE)" in settings
      and "isImageSession(activeSession)" in settings,
      "设置页模型设置也分语言模型 / 生图模型两页切换",
      "设置页没有分语言 / 生图两页")

sm = body_of("private void showSessionModel()")
ssm = body_of("private void setSessionModel(")
check("C7", "final EditText baseField" in sm and "final EditText keyField" in sm
      and "baseField.setText(target.baseOverride" in sm
      and "keyField.setText(target.keyOverride" in sm
      and "留空 = 设置页" in sm
      and "target.baseOverride = nb;" in ssm and "target.keyOverride = nk;" in ssm
      and 'entry.put("baseOverride", session.baseOverride)' in save
      and 'entry.put("keyOverride", session.keyOverride)' in save
      and 'session.baseOverride = messageText(entry, "baseOverride")' in load
      and 'session.keyOverride = messageText(entry, "keyOverride")' in load
      and "String base = baseFor(activeSession);" in start
      and "String key = keyFor(activeSession);" in start
      and "if (imageKeyFor(session).isEmpty())" in raw
      and "imageBaseFor(target)" in body_of("private void startImageTurn("),
      "加号模型设置加了接口地址/密钥输入框（留空跟随设置页），并按会话持久化生效",
      "按会话接口地址/密钥没做或没接进请求")

# ── D 思考强度（1.1.51 加 F 段：切换模型时自动探测支持档位）──
check("D1", 'ULTRA("xhigh", "超高")' in raw and 'MAX("max", "极限")' in raw
      and "ThinkingLevel.ULTRA, ThinkingLevel.MAX" in raw,
      "思考强度补齐超高(xhigh)与极限(max)两档",
      "缺超高/极限档")

applyt = body_of("private static void applyThinking(")
check("D2", 'body.put("reasoning_effort", "xhigh")' in applyt
      and 'body.put("reasoning_effort", "max")' in applyt,
      "超高/极限按 reasoning_effort xhigh/max 发出",
      "新档位没映射到 reasoning_effort")

check("D3", 'K_THINK = "thinkingDefault"' in raw
      and "private ThinkingLevel defaultThinking()" in raw
      and "private ThinkingLevel thinkingFor(Session session)" in raw
      and start.count("thinkingFor(target)") >= 2,
      "全局默认思考强度 + 会话覆盖回落链，发请求用 thinkingFor",
      "全局思考默认没接进请求")

dt = body_of("private void showDefaultThinkingSheet()")
check("D4", "defaultThinking()" in dt and "全局默认思考强度" in dt
      and "showSheetLayer(card, true)" in dt
      and "validateThinking(base, model, keyFor(activeSession), thinkingFor(activeSession))" in raw,
      "设置页有全局思考强度面板，顶栏按会话覆盖+全局默认显示（1.1.51 改走动态表）",
      "全局思考强度面板缺失")

check("D5", 'thinkingBtn.setText("思考强度 · " + thinking.label + " ▾")' in raw
      and "（全局）" not in body_of("private void updateHeader(")
      and '"（跟随全局：" + globalNow.label + "）"' in raw,
      "顶栏思考强度按钮去掉（全局）字样，面板里保留跟随全局说明",
      "顶栏还带着（全局）或面板少了跟随全局")

# ── F 1.1.51 切换模型自动探测支持思考档位 ──
probe = body_of("private void probeThinkingLevels(final String base, final String model, final String key, final boolean fresh)")
check("F1", "supported_reasoning_efforts" in raw
      and "fetchThinkingLevels(final String base, final String model, final String key)" in raw
      or "fetchThinkingLevels(String base, String model, String key)" in raw,
      "探测问上游 /models 的 supported_reasoning_efforts（跟桌面端同口径）",
      "手机版没有问上游支持档位的代码")

check("F2", "ThinkingLevel[] thinkingLevelsFor(String base, String model, String key)" in raw
      and "thinkingOptionsFor(" in raw
      and "validateThinking(" in raw,
      "UI 走 thinkingLevelsFor/thinkingOptionsFor/validateThinking 动态表",
      "UI 没接动态档位表")

check("F3", "refreshThinkingProbe(baseFor(target), modelFor(target), keyFor(target))" in body_of("private void setSessionModel("),
      "切会话模型后自动触发 fresh 探测",
      "切会话模型没触发探测")

check("F4", "refreshThinkingProbe(base, model, eKey.getText().toString().trim())" in body_of("private void showSettings()"),
      "全局模型设置保存后自动触发 fresh 探测",
      "全局保存没触发探测")

check("F5", "onThinkingLevelsProbed" in raw
      and "thinkingSheetRepaint" in raw and "defaultThinkingRepaint" in raw,
      "探测回主线程刷顶栏并重画开着的思考面板（对不上三元组就丢）",
      "探完没有回刷顶栏/面板")

send = body_of("private void startTurn(String userText, List<String> images)")
check("F6", "ThinkingLevel[] sendOpts = thinkingLevelsFor(base, model, key);" in send
      and send.count("applyThinking(body, sendOpts, thinkingFor(target))") == 1
      and send.count("applyThinking(extra, sendOpts, thinkingFor(target))") == 1,
      "发请求走动态表 sendOpts，存的档位不在表里就落回默认",
      "发请求还在走静态支持表")

check("F7", 'validateThinking(base, model, keyFor(activeSession), thinkingFor(activeSession))' in body_of("private void updateHeader(")
      and "thinkingBtn.setText(\"思考强度 · \" + thinking.label + \" ▾\")" in raw,
      "顶栏文案按动态表 validate（不支持的存档落回默认、不显示错档）",
      "顶栏文案没走动态表")

check("F8", "ThinkingSupport.GENERIC.options" not in probe
      and "found == null || found.length == 0 ? null : found" in probe,
      "探测无果存 null 不存 GENERIC 保底表（1.1.93 根治：防假「已探完」盖掉已知表丢最高档）",
      "探测无果又拿保底表冒充结果，已知表会被盖掉")

# ── E 空会话自动清理 ──
blank = body_of("private static boolean isBlankDraft(Session s)")
check("E1", "s.messages.length() == 0" in blank and 's.title.trim().isEmpty()' in blank
      and "!s.pinned" in blank,
      "空会话草稿判据：无消息、未改标题、未置顶",
      "空会话判据不对")

check("E2", "dropBlankDraftsExcept(session);" in raw
      and "sessions.remove(i);" in body_of("private void dropBlankDraftsExcept(Session keep)"),
      "切到别的会话时把空草稿删掉",
      "切换会话没清理空草稿")

check("E3", "if (activeSession != null && isBlankDraft(activeSession))" in body_of("private void newSession()"),
      "新建会话时若当前已是空草稿则直接复用，不叠一堆空会话",
      "新建会话会不断制造空草稿")

destroy = body_of("protected void onDestroy()")
check("E4", "isFinishing() && activeSession != null && sessions.size() > 1 && isBlankDraft(activeSession)" in destroy
      and "activeSession = orderedSessions().get(0);" in destroy
      and "save();" in destroy,
      "退出时自动删掉没发过消息的空会话并切到其它会话保存",
      "退出时没清理空会话")

print("\n结果：%d 过 / %d 败" % (passed, failed))
sys.exit(1 if failed else 0)
