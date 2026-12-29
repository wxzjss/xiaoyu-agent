import { useEffect, useRef, useState } from 'react';
import { fmtSize } from './bridge.js';
import { beginEdit, getEdit } from './store.js';
import EditArea from './EditArea.jsx';

/** 附件是视频 / 音频吗（要能直接播放，不能缩成一个纸片图标） */
function mediaKindOf(a) {
  const ext = String((a && a.path) || '').split('.').pop().toLowerCase();
  if (a && a.kind === 'video') return 'video';
  if (a && a.kind === 'audio') return 'audio';
  if (['mp4', 'webm', 'mkv', 'mov', 'm4v', 'flv'].includes(ext)) return 'video';
  if (['mp3', 'wav', 'm4a', 'flac', 'ogg', 'aac'].includes(ext)) return 'audio';
  return '';
}

function rawUrl(path, download) {
  return '/api/attach/raw?path=' + encodeURIComponent(String(path || '')) + (download ? '&download=1' : '');
}

/** 一个附件纸片（图片 / 文件） */
function AttachChip({ a }) {
  const src = a.dataUrl || rawUrl(a.path, false);
  const [failedSrc, setFailedSrc] = useState(null);
  const isImage = a.kind === 'image';
  return (
    /* data-xy-path：拖选 Ctrl+C 时 index.html 靠它认出「选区里带附件」并把真文件写进剪贴板
     * （2026-12-28 修：以前节点上没有任何路径标记，选区复制永远只带走文字）。 */
    <div className="attachChip" title={a.path || ''} data-xy-path={a.path || ''} data-xy-name={a.name || ''} data-xy-kind={a.kind || ''}>
      {isImage && failedSrc !== src ? (
        <img
          className="thumb"
          alt={a.name || ''}
          title={a.name || a.path || ''}
          src={src}
          onClick={() => {
            try { window.openImgView && window.openImgView(src); } catch (e) { /* 打不开就不放大 */ }
          }}
          onError={() => setFailedSrc(src)}
        />
      ) : (
        <div className="ficon">{isImage ? '🖼' : '📄'}</div>
      )}
      {!isImage || failedSrc === src ? <div className="aname">{a.name || ''}</div> : null}
    </div>
  );
}

/** 一个音视频附件（播放器 + 名字/大小/下载） */
function MediaRow({ a }) {
  const kind = mediaKindOf(a);
  const src = rawUrl(a.path, false);
  return (
    /* data-xy-*：同 AttachChip——拖选复制要认出选区里带附件（2026-12-28）。 */
    <div className="fileRow" data-xy-path={a.path || ''} data-xy-name={a.name || ''} data-xy-kind={a.kind || ''}>
      {kind === 'video' ? (
        <video controls preload="metadata" src={src} />
      ) : (
        <audio controls preload="metadata" src={src} />
      )}
      <div className="finfo">
        <div className="fname">{(kind === 'video' ? '🎬 ' : '🎵 ') + String(a.name || '')}</div>
        <div className="fsize">{a.size ? fmtSize(a.size) : ''}</div>
        <a className="fdl" href={rawUrl(a.path, true)} download={a.name || ''}>
          下载
        </a>
      </div>
    </div>
  );
}

export function MessageAttachments({ attachments }) {
  const list = Array.isArray(attachments) ? attachments.filter((a) => a && a.path) : [];
  if (!list.length) return null;
  return (
    <div className="msgAttach">
      {list.map((a, i) => mediaKindOf(a) ? <MediaRow key={'m' + i} a={a} /> : <AttachChip key={'c' + i} a={a} />)}
    </div>
  );
}

/**
 * 主人说的话（含附件、插话标记、改名、回退/编辑/分支/删除）。
 *
 * 【1.1.81】附件改进同一气泡：图墙（`.msgAttach`）移到 `.bubble` 内部上半，
 * 视觉上「同气泡里图在上、字在下」。没文字只发图时气泡本身仍要画（只装图）。
 * 编辑态不受影响：编辑框仍是独立节点，附件在编辑时照旧画在气泡外上方（在编辑就先别分心）。
 * 节点仍由 React 按 key 复用，不「先删后建」。
 */
export default function UserBubble({ it }) {
  const wrap = useRef(null);

  /* 悬停按钮 / 时间戳 / 编辑能力：复用 index.html 里那几段打磨过的装饰器。
   * 它们只往这个节点里「加」东西，React 从不重建这个节点（key 稳定），
   * 所以不需要把这些逻辑重写一遍。
   * 编辑（A1）：点「✎ 编辑」不再走手写 textarea，而是把 editKey 记进 store，
   * 由下面的 React 渲染分支换成受控的编辑框。 */
  useEffect(() => {
    const w = wrap.current;
    if (!w) return;
    try { if (!w.querySelector('.msgTime') && window.attachTime) window.attachTime(w, it.ts); } catch (e) { /* 没时间就不画 */ }
    /* 【1.1.111·存档条目】it.archived 时 rewindId 恒 null，下面四个老入口一个都不会挂。
     * 改走存档分支（index.html 的 attachArch*）：定位一律 segId+segLocal(+msgAt)，
     * 编辑/删除只动存档文件；回退/分支才在点按钮时物化。structured=false（老纯文本段）
     * 只给删除整段，不给编辑/回退/分支（没有真结构，物化会造假）。 */
    if (it.archived) {
      const _a = { segId: it.segId, segLocal: it.segLocal, msgAt: it.ts, structured: it.structured };
      try { window.attachArchRewind && window.attachArchRewind(w, _a); } catch (e) {}
      try { window.attachArchEdit && window.attachArchEdit(w, _a, () => beginEdit(it.key, null, _a)); } catch (e) {}
      try { window.attachArchBranchBtn && window.attachArchBranchBtn(w, _a); } catch (e) {}
      try { window.attachArchDelBtn && window.attachArchDelBtn(w, _a); } catch (e) {}
      return;
    }
    try { window.attachRewind && window.attachRewind(w, it.rewindId); } catch (e) {}
    try { window.attachEdit && window.attachEdit(w, it.rewindId, () => beginEdit(it.key, it.rewindId)); } catch (e) {}
    try { window.attachBranchBtn && window.attachBranchBtn(w, it.rewindId); } catch (e) {}
    try { window.attachDelBtn && window.attachDelBtn(w, it.rewindId, it.ts); } catch (e) {}
    /* 【2026-12-28 加·复制带附件】主人复制自己发的带图消息再粘回输入框只出文本。
     * 第三个参数把本条附件（items.js 的 it.atts）递给复制按钮，桌面端写真文件进剪贴板。 */
    try {
      const _ua = Array.isArray(it.atts) ? it.atts.filter((a) => a && a.path) : [];
      window.attachCopyBtn && window.attachCopyBtn(w, undefined,
        _ua.length ? () => _ua : undefined);
    } catch (e) {}
  }, [it.rewindId, it.ts, it.key, it.archived, it.segId, it.segLocal, it.structured]);

  const editing = (() => { try { const e = getEdit(); return !!e && e.key === it.key; } catch (e) { return false; } })();
  const cls = 'msg user' + (editing ? ' editing' : '') + (it.edited ? ' edited' : '');
  return (
    <div
      className={cls}
      ref={wrap}
      data-rewind-id={it.rewindId == null ? undefined : String(it.rewindId)}
      data-at={it.rewindId == null ? undefined : String(it.rewindId)}
    >
      <div className="role">
        {String(it.who || '主人')}
        {it.tag ? <span className="interjectTag">{it.tag}</span> : null}
      </div>
      {editing ? (
        <>
          <MessageAttachments attachments={it.atts} />
          <EditArea text={String(it.text || '')} at={it.rewindId} msgAt={it.ts} />
        </>
      ) : (
        (String(it.text || '') || (Array.isArray(it.atts) && it.atts.length))
          ? (
            <div className="bubble">
              <MessageAttachments attachments={it.atts} />
              {String(it.text || '')}
            </div>
          )
          : null
      )}
    </div>
  );
}
