# -*- coding: utf-8 -*-
"""
1.1.22 哨兵：发送消息后「上下文快速滚动一下才正常」。

根因（两条叠加）：
  1) 发送时 render() 整列重画 + 挂占位气泡改高度；scrollToBottomReliably / followBottom /
     pinToBottomFor 三个贴底回调都在 onLayoutChange 里再 scroll.post 到下一轮才滚 ——
     这一帧按旧 scrollY 画出来，下一帧再跳到底 = 肉眼看到的「快速滚动一下」。
  2) 整列重画时历史消息里的图每次都开线程重新解码，回来前高度 0、回来后一截截长高，
     几百毫秒里列表连续变高、贴底跟着一截截跳。
修法：
  · 三个贴底回调在 layout 回调里直接同步 scroll.scrollTo（当帧落位，无中间画面）；
  · 气泡缩略图按「路径|目标宽度」进 24MB LRU 内存缓存（不 recycle），命中时当场
    setImageBitmap，重画第一帧就是最终高度。
"""
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
SRC = ROOT / "app/src/main/java/com/xiaoyu/agent/mobile/LocalChatActivity.java"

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


def strip_comments(t):
    t = re.sub(r"/\*.*?\*/", "", t, flags=re.S)
    t = re.sub(r"//[^\n]*", "", t)
    return t


def body_of(src, name):
    pat = (r"(?m)^[ \t]*(?:(?:private|public|protected|static|final|synchronized)\s+)+"
           r"[\w\.<>\[\], ]+[ \t]+" + re.escape(name) + r"\s*\(")
    m = re.search(pat, src)
    if not m:
        return ""
    i = src.find("{", m.end())
    if i < 0:
        return ""
    depth = 0
    j = i
    while j < len(src):
        if src[j] == "{":
            depth += 1
        elif src[j] == "}":
            depth -= 1
            if depth == 0:
                return src[i:j + 1]
        j += 1
    return src[i:]


def layout_bodies(method_body):
    """取出方法里每个 onLayoutChange(...) { ... } 的体。"""
    out = []
    for m in re.finditer(r"onLayoutChange\s*\([^)]*\)\s*\{", method_body):
        i = m.end() - 1
        depth = 0
        j = i
        while j < len(method_body):
            if method_body[j] == "{":
                depth += 1
            elif method_body[j] == "}":
                depth -= 1
                if depth == 0:
                    out.append(method_body[i:j + 1])
                    break
            j += 1
    return out


def main():
    src = strip_comments(SRC.read_text(encoding="utf-8"))
    if not src:
        print("FAIL 读不到 LocalChatActivity.java")
        sys.exit(1)

    print("== 一、贴底回调改同步滚动（布局回调内不再 post） ==")
    for name in ("scrollToBottomReliably", "pinToBottomFor", "followBottom"):
        b = body_of(src, name)
        lbs = layout_bodies(b)
        ok(name + " 在 onLayoutChange 回调里直接同步 scrollTo",
           len(lbs) >= 1 and all("scroll.post(" not in lb and "scroll.scrollTo(0, Math.max(0, list.getHeight() - scroll.getHeight()));" in lb
                                 for lb in lbs),
           "仍有 scroll.post 或缺少同步 scrollTo")
    rely = body_of(src, "scrollToBottomReliably")
    ok("scrollToBottomReliably 仍保留立即滚 + 90ms 兜底（无布局变化时也能到底）",
       "postDelayed" in rely and "90" in rely and rely.count("!isFinishing()") >= 2)
    ok("followBottom 仍用旧高度判是否贴底（1.1.16 约束没破）",
       "int oldH = Math.max(0, ob - ot);" in body_of(src, "followBottom"))
    ok("pinToBottomFor 仍守 touchSeq / 超时 / removeOnLayoutChangeListener",
       "touchSeq != seq" in body_of(src, "pinToBottomFor")
       and "list.removeOnLayoutChangeListener(this);" in body_of(src, "pinToBottomFor"))

    print("== 二、缩略图内存缓存（重画不再重新异步解码） ==")
    ok("缓存上限 24MB + accessOrder LRU",
       "THUMB_CACHE_MAX_BYTES = 24L * 1024 * 1024;" in src
       and "new java.util.LinkedHashMap<String, Bitmap>(16, 0.75f, true)" in src)
    put = body_of(src, "thumbCachePut")
    ok("thumbCachePut 累加并挤掉最旧项", "thumbCacheBytes > THUMB_CACHE_MAX_BYTES" in put
       and "it.remove();" in put and "thumbCacheBytes -= e.getValue().getByteCount();" in put)
    ok("缓存不 recycle 位图（不会出现正在显示的图被回收）", ".recycle()" not in put and ".recycle()" not in body_of(src, "thumbCacheGet"))
    load = body_of(src, "loadImageInto")
    hit = load.find("thumbCacheGet(cacheKey)")
    post = load.find("iv.post(")
    ok("loadImageInto 先查缓存、命中就当场 setImageBitmap 并 return",
       hit >= 0 and post > hit and "if (cached != null && !cached.isRecycled())" in load
       and "iv.setImageBitmap(cached);" in load and "return;" in load[hit:post])
    ok("异步解码完把结果放进缓存（在 ui.post 回来之前）",
       "if (done != null) thumbCachePut(cacheKey, done);" in load
       and load.find("thumbCachePut(cacheKey, done);") < load.find("iv.setImageBitmap(done);"))
    ok("缓存键包含路径和目标宽度", 'final String cacheKey = path + "|" + targetW;' in load)

    print("== 三、发送路径未破坏原有顺序约束 ==")
    st = body_of(src, "startTurn")
    ok("startTurn 仍是「先 render 再挂占位气泡」（1.1.97 起占位初值留空，等待走独立行 showWaitRow）",
       st.find("render();") >= 0 and st.find("turn.bubble = addBubble(\"assistant\", \" \");") > st.find("render();"))
    ok("send() 仍先清空输入再 startTurn", "input.setText(\"\");" in body_of(src, "send"))

    print()
    print("passed=%d failed=%d" % (passed, failed))
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    main()
