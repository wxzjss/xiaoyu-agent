import { useEffect, useRef } from 'react';
import MdDiv from './MdDiv.jsx';
import { mateColorOf } from './bridge.js';
import { beginEdit, getEdit } from './store.js';
import EditArea from './EditArea.jsx';
import { MessageAttachments } from './UserBubble.jsx';

/**
 * 「别人说的话」—— 小鲸，或群聊里别的智能体卡。
 *
 * 服务端把它存成一个 assistant turn 带 `whale`/`who`，直播清单里是 `k:'say'`。
 * 它单独一条气泡，绝不并进我的 —— 主人要一眼看出哪句不是小鱼说的。
 */
export default function MateBubble({ it, ask }) {
  const wrap = useRef(null);
  const who = String(it.who || '小鲸');
  /* 【2026-11-13 兜底】bubbles 缺失时退回 it.text——任何一条没带 bubbles 的
   * mate 条目都不许画成「只有名字没正文」。 */
  const bubbles = Array.isArray(it.bubbles) && it.bubbles.length
    ? it.bubbles
    : (String(it.text || '').trim() ? [String(it.text || '')] : []);

  useEffect(() => {
    const w = wrap.current;
    if (!w) return;
    try { if (!w.querySelector('.msgTime') && window.attachTime) window.attachTime(w, it.ts); } catch (e) {}
    /* 【1.1.111·存档条目】与 UserBubble 同口径：四动作走存档分支，重发不给。 */
    if (it.archived) {
      const _a = { segId: it.segId, segLocal: it.segLocal, msgAt: it.ts, structured: it.structured };
      try { window.attachArchRewind && window.attachArchRewind(w, _a); } catch (e) {}
      try { window.attachArchEdit && window.attachArchEdit(w, _a, () => beginEdit(it.key, null, _a)); } catch (e) {}
      try { window.attachArchBranchBtn && window.attachArchBranchBtn(w, _a); } catch (e) {}
      try { window.attachArchDelBtn && window.attachArchDelBtn(w, _a); } catch (e) {}
    } else {
      try { window.attachEdit && window.attachEdit(w, it.rewindId, () => beginEdit(it.key, it.rewindId)); } catch (e) {}
      try { window.attachBranchBtn && window.attachBranchBtn(w, it.rewindId); } catch (e) {}
      try { window.attachRetry && window.attachRetry(w, ask ? [{ at: ask.at, text: ask.text }] : []); } catch (e) {}
      try { window.attachDelBtn && window.attachDelBtn(w, it.rewindId, it.ts); } catch (e) {}
    }
    /* 【2026-12-28 加·复制带附件】与 UserBubble 同口径：把本条 it.atts 递给复制按钮。 */
    try {
      const _ma = Array.isArray(it.atts) ? it.atts.filter((a) => a && a.path) : [];
      window.attachCopyBtn && window.attachCopyBtn(w, undefined, _ma.length ? () => _ma : undefined);
    } catch (e) {}
  }, [it.rewindId, it.ts, it.key, ask && ask.at, ask && ask.text, it.archived, it.segId, it.segLocal, it.structured]);

  /* 她发的文件（A2 收编）：由 items.js 直出成独立条目，不再往气泡上挂。 */

  const editing = (() => { try { const e = getEdit(); return !!e && e.key === it.key; } catch (e) { return false; } })();
  /**
   * 【2026-11-11 改·主人问「小鲸的名字为什么是白色的不是蓝色的」】
   *
   * 原来这两行是：
   *   const isWhale = who === '小鲸';
   *   const color = isWhale ? '' : mateColorOf(who);
   * 也就是**故意不给小鲸上色**，只给她挂 `whaleSelf` 后缀（「· 姐妹」）。
   * 结果她永远是默认色 #e6e6e6（灰白），而小白曦、旁白都有颜色 ——
   * 同一个「屋里的人」，只有她像没有身份。
   *
   * 但 AssistantBubble 那边是给小鲸上色的（`who !== '小鱼' ? mateColorOf(who) : ''`），
   * 于是同一个名字在这两种气泡里颜色还不一样。现在统一：**都按她的颜色来**。
   * `whaleSelf` 那个后缀保留（「· 姐妹」是另一回事，跟颜色无关）。
   */
  const isWhale = who === '小鲸';
  const cls = (isWhale ? 'msg whale whaleSelf' : 'msg mate mateSelf') + (it.edited ? ' edited' : '') + (editing ? ' editing' : '');
  const color = mateColorOf(who);
  /* 【CSS 变量】--whoC 决定署名和左边那道线的颜色（见 index.html 的 .role { color: var(--whoC, ...) }） */
  const colorStyle = color && color !== '#e6e6e6' ? { '--whoC': color } : undefined;

  return (
    <div
      className={cls}
      ref={wrap}
      data-who-name={isWhale ? undefined : who}
      style={colorStyle}
      data-rewind-id={it.rewindId == null ? undefined : String(it.rewindId)}
      data-at={it.rewindId == null ? undefined : String(it.rewindId)}
    >
      <div className="role">
        {who}
        {it.spectator ? <span className="specTag">旁观</span> : null}
        {it.tag ? <span className="interjectTag">{it.tag}</span> : null}
      </div>
      {editing ? (
        <>
          <MessageAttachments attachments={it.atts} />
          <EditArea text={bubbles.join('\n\n')} at={it.rewindId} msgAt={it.ts} />
        </>
      ) : (
        <>
          {/* 【1.1.81】图进同一气泡：图墙只进第一条气泡（其余气泡纯文字），与 UserBubble 同口径。
           * 正文仍是 MdDiv（mdInto 会整块替换它自己的子节点），图墙必须放在它外面、
           * 只共用外层 .bubble 容器——外层带 bubble+md 两类让 .bubble.md 的排版规则照常命中内层 .mdp。 */}
          {bubbles.length ? (
            bubbles.map((t, i) => (
              i === 0 ? (
                <div key={'b0'} className="bubble md">
                  <MessageAttachments attachments={it.atts} />
                  <MdDiv text={t} />
                </div>
              ) : (
                <MdDiv key={'b' + i} className={'bubble cont'} text={t} />
              )
            ))
          ) : (
            (Array.isArray(it.atts) && it.atts.length)
              ? <div className="bubble"><MessageAttachments attachments={it.atts} /></div>
              : <MessageAttachments attachments={it.atts} />
          )}
        </>
      )}
    </div>
  );
}
