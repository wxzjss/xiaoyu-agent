# -*- coding: utf-8 -*-
"""
1.1.29 哨兵（第二批，纯 Python 静态断言，不需要真机/模拟器/编译）：

  ① 切到有工具调用/写代码的会话卡顿 → 工具详情懒生成
     buildToolRow 的 detail 先建空壳（Ui.selectable(this, "", 12f, Ui.DIM, false)），
     toggle 首次展开时才 detail.setText(toolDetailText(rec))，之后不重算
     （detailFilled[0] 标记）。

  ② 消息操作菜单由长按改双击
     addBubble 不再挂 box.setOnLongClickListener / performHapticFeedback，
     改为 bindDoubleTapTree(box, () -> showMessageActions(msgIndex, role, content))；
     bindDoubleTapTree：getDoubleTapTimeout() + getScaledTouchSlop() 判双击、
     第二次 DOWN 触发 action 并 return true 吞掉手势（防双击选词）、
     UP/CANCEL 清 swallow、递归 ViewGroup 子孙；
     renderPartsMessage 的思考框（addBubble 之后才挂）补挂一次；
     菜单文案「复制」「删除这条」（非 user 多「重新生成」）、openSheet("消息"…)。

  ③ 设置页模型设置：语言模型字段顺序统一为 模型名 → 接口地址 → 密钥
     与加号面板、生图模型面板一致。

  ④ save() 异步写盘：主线程只做浅快照（snapshotMessages），序列化 + AtomicFile
     写盘在 SAVE_WRITER（单线程 xiaoyu-save）；saveSeq 作废排队旧任务；
     退出中（isFinishing）当场同步 writeStore。
"""
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SRC = HERE.parent.parent / "app/src/main/java/com/xiaoyu/agent/mobile/LocalChatActivity.java"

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


def strip_comments(text):
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    text = re.sub(r"//[^\n]*", "", text)
    return text


def body_of(text, name):
    """取方法体（大括号配平）。text 应已剥注释。"""
    pat = (r"(?m)^[ \t]*(?:(?:private|public|protected|static|final|synchronized|volatile)\s+)+"
           r"[\w\.<>\[\], ]+[ \t]+" + re.escape(name) + r"\s*\(")
    m = re.search(pat, text)
    if not m:
        return ""
    i = text.find("{", m.end() - 1)
    if i < 0:
        return ""
    depth = 0
    j = i
    while j < len(text):
        if text[j] == "{":
            depth += 1
        elif text[j] == "}":
            depth -= 1
            if depth == 0:
                return text[i:j + 1]
        j += 1
    return text[i:]


def bodies_of(text, name):
    """返回同名重载的全部方法体（按出现顺序）。"""
    pat = (r"(?m)^[ \t]*(?:(?:private|public|protected|static|final|synchronized|volatile)\s+)+"
           r"[\w\.<>\[\], ]+[ \t]+" + re.escape(name) + r"\s*\(")
    out = []
    for m in re.finditer(pat, text):
        i = text.find("{", m.end() - 1)
        if i < 0:
            continue
        depth = 0
        j = i
        while j < len(text):
            if text[j] == "{":
                depth += 1
            elif text[j] == "}":
                depth -= 1
                if depth == 0:
                    out.append(text[i:j + 1])
                    break
            j += 1
    return out


def main():
    raw = SRC.read_text(encoding="utf-8")
    src = strip_comments(raw)
    if not src:
        print("FAIL 读不到 LocalChatActivity.java")
        sys.exit(1)

    # ── 一、工具详情懒生成 ──
    print("== 一、工具详情懒生成（切会话不再一次性算全部 prettyJson） ==")
    row = body_of(src, "buildToolRow")
    ok("buildToolRow：detail 先建空壳 Ui.selectable(this, \"\", 12f, Ui.DIM, false)",
       'Ui.selectable(this, "", 12f, Ui.DIM, false)' in row,
       "detail 仍在构造时就全量填 toolDetailText")
    ok("buildToolRow：detailFilled 标记 + toggle 首次展开才 setText(toolDetailText(rec))",
       "final boolean[] detailFilled = {false};" in row
       and "if (open[0] && !detailFilled[0])" in row
       and "detailFilled[0] = true;" in row
       and "detail.setText(toolDetailText(rec));" in row,
       "懒填充缺失")
    i_toggle = row.find("Runnable toggle")
    i_fill = row.find("detail.setText(toolDetailText(rec));")
    ok("buildToolRow：懒填充在 toggle 体内（点开才算），不在构造路径上",
       i_toggle >= 0 and i_fill > i_toggle,
       "填充不在 toggle 里")
    ok("buildToolRow：toolDetailText(rec) 不再出现在 toggle 之外（构造期 0 次计算）",
       row.count("toolDetailText(rec)") == 1)

    # ── 二、消息操作改双击 ──
    print("== 二、消息操作菜单由长按改双击 ==")
    add = max(bodies_of(src, "addBubble"), key=len)
    ok("addBubble：不再挂 box.setOnLongClickListener / performHapticFeedback",
       "box.setOnLongClickListener" not in add
       and "performHapticFeedback" not in add,
       "还有长按弹菜单的残留")
    ok("addBubble：改为 bindDoubleTapTree(box, () -> showMessageActions(msgIndex, role, content))",
       "bindDoubleTapTree(box, () -> showMessageActions(msgIndex, role, content));" in add)
    db = body_of(src, "bindDoubleTapTree")
    ok("bindDoubleTapTree：签名 (View v, final Runnable action) 且空保护",
       "private void bindDoubleTapTree(View v, final Runnable action)" in src
       and "if (v == null) return;" in db)
    ok("bindDoubleTapTree：用 getDoubleTapTimeout() / getScaledTouchSlop() 判双击",
       "getDoubleTapTimeout()" in db and "getScaledTouchSlop()" in db
       and "now - lastDown[0] <= timeout" in db
       and "<= slop" in db,
       "双击时限/位移判据不全")
    ok("bindDoubleTapTree：第二次 DOWN 触发 action 并 return true 吞掉手势（防双击选词）",
       "action.run();" in db and re.search(r"action\.run\(\);\s*return true;", db) is not None,
       "没吞掉第二下手势")
    ok("bindDoubleTapTree：首次按下只记时间/坐标并 return false（单击/拖动/长按不拦）",
       "lastDown[0] = now;" in db and "lastXY[0] = ev.getX();" in db
       and "return false;" in db
       and db.find("return false;") > db.find("action.run();"))
    ok("bindDoubleTapTree：swallow 在 ACTION_UP / ACTION_CANCEL 清掉并 return true",
       "ACTION_CANCEL" in db and "ACTION_UP" in db
       and "return true;" in db[db.find("else if (swallow[0])"):] if "else if (swallow[0])" in db else False)
    ok("bindDoubleTapTree：递归 ViewGroup 所有子视图挂同一 action",
       "if (v instanceof ViewGroup)" in db
       and "bindDoubleTapTree(g.getChildAt(i), action);" in db)
    rp = body_of(src, "renderPartsMessage")
    ok("renderPartsMessage：思考框双击菜单只挂在头部（挂整块会跟「点正文收起」抢手势）",
       'bindDoubleTapTree(headRef, () -> showMessageActions(msgIndex, "assistant", thinkCopy));' in rp
       and "final String thinkCopy = text;" in rp,
       "思考框双击弹不出菜单")
    ok("renderPartsMessage：工具行不绑双击（详情本身要点一下展开/收起，会冲突）",
       "bindDoubleTapTree" in rp and "bindDoubleTapTree(box" not in rp)
    ok("renderPartsMessage：思考链正文单击 = 收起（onSingleTap + keepAnchor 防「弹一下」）",
       "onSingleTap(bodyRef, () ->" in rp and "keepAnchor(thinkRef, top)" in rp
       and "int top = viewportTopOf(thinkRef);" in rp,
       "点思考链正文不收/不收也会跳")
    sa = body_of(src, "showMessageActions")
    ok("showMessageActions：文案「复制」→ copyText、「删除这条」→ deleteMessage，非 user 加「重新生成」",
       'labels.add("复制");' in sa and 'actions.add(() -> copyText(content));' in sa
       and 'labels.add("删除这条");' in sa and 'actions.add(() -> deleteMessage(index));' in sa
       and 'if (!fromMe)' in sa and 'labels.add("重新生成");' in sa
       and 'openSheet("消息", labels.toArray(new String[0]), actions.toArray(new Runnable[0]));' in sa)

    # ── 三、设置页语言模型字段顺序 ──
    print("== 三、设置页模型设置：语言模型字段顺序 = 模型名 → 接口地址 → 密钥 ==")
    i_cp = src.find("final LinearLayout chatPanel")
    i_ip = src.find("final LinearLayout imgPanel")
    ok("找到 chatPanel 与 imgPanel 两段", i_cp > 0 and i_ip > i_cp)
    chat = src[i_cp:i_ip]
    img = src[i_ip:src.find("final boolean[] showImg")]
    i_chat_model = chat.find("chatPanel.addView(eModel);")
    i_chat_base = chat.find("chatPanel.addView(eBase);")
    i_chat_key = chat.find("chatPanel.addView(eKey);")
    ok("语言模型面板：模型名 → 接口地址 → 密钥（eModel 在 eBase 前、eBase 在 eKey 前）",
       i_chat_model > 0 and i_chat_base > 0 and i_chat_key > 0
       and i_chat_model < i_chat_base < i_chat_key,
       "语言模型字段顺序没对齐")
    ok("语言模型面板：三行标签对应「默认模型名 / 接口地址 / 密钥」且在各输入框前一行",
       chat.find('label("默认模型名")') < i_chat_model
       and chat.find('label("接口地址（OpenAI 兼容，一般到 /v1 为止）")') < i_chat_base
       and chat.find('label("密钥")') < i_chat_key)
    i_img_model = img.find("imgPanel.addView(eImgModel);")
    i_img_base = img.find("imgPanel.addView(eImgBase);")
    i_img_key = img.find("imgPanel.addView(eImgKey);")
    ok("生图模型面板仍是 模型名 → 接口地址 → 密钥（对照没被改坏）",
       i_img_model > 0 and i_img_base > 0 and i_img_key > 0
       and i_img_model < i_img_base < i_img_key)

    # ── 四、存档异步写盘 ──
    print("== 四、save() 异步写盘（主线程不做整份 JSON 序列化） ==")
    sv = body_of(src, "save")
    ws = body_of(src, "writeStore")
    ok("SAVE_WRITER 单线程守护线程（xiaoyu-save）+ saveLock + volatile saveSeq",
       '"xiaoyu-save"' in src and "private final Object saveLock" in src
       and "private volatile long saveSeq = 0L;" in src)
    ok("save()：messages 用 snapshotMessages 浅拷贝快照（不再把活的 session.messages 交给后台线程）",
       '.put("messages", snapshotMessages(session.messages))' in sv
       and "JSONArray snapshotMessages(JSONArray msgs)" in src
       and "JSONArray shallowCopy(JSONArray src)" in src,
       "还没做快照")
    ok("save()：主线程里不再 startWrite/写盘（只剩写 store 的活挪到 writeStore）",
       "store.startWrite()" not in sv and "store.finishWrite" not in sv
       and "data.toString()" not in sv)
    ok("save()：seq 作废旧任务 + 交后台 SAVE_WRITER 执行",
       "saveSeq++;" in sv and "final long seq = saveSeq;" in sv
       and "SAVE_WRITER.execute(() -> {" in sv
       and "if (seq != saveSeq) return;" in sv)
    ok("save()：退出中（isFinishing）当场同步 writeStore + return（不给杀进程留空档）",
       "if (isFinishing()) {" in sv
       and re.search(r"if \(isFinishing\(\)\) \{\s*writeStore\(data\);\s*return;", sv) is not None)
    ok("writeStore：后台序列化 data.toString() + AtomicFile startWrite/finishWrite，失败 failWrite + 回主线程 Toast",
       "out.write(data.toString().getBytes(StandardCharsets.UTF_8));" in ws
       and "store.finishWrite(out);" in ws and "store.failWrite(out);" in ws
       and "runOnUiThread(" in ws and "聊天存档写入失败" in ws)
    ok("save() 仍保留 entry.put 字面量（check_ui112 的断言没破）",
       'entry.put("memory", session.memory)' in sv
       and 'entry.put("digest", session.digest)' in sv
       and 'entry.put("digestCount", session.digestCount)' in sv)

    print()
    print("passed=%d failed=%d" % (passed, failed))
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    main()
