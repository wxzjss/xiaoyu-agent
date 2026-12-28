/**
 * 【1.1.92 加】压缩摘要条：会话里被压缩掉的那一段历史，在画面上留一条可展开的
 * 折叠条（对齐 Codex/Muse 的 /compact 口径：模型上下文换摘要、画面记录不清除）。
 *
 * 主人报「小白曦滚轮翻不到以前消息」：1.1.79 删翻原文后摘要整条不上屏，滚轮到顶
 * 只剩摘要之后的尾巴，看起来像以前的消息全没了。这里补回一条**默认收起**的条：
 *   · 第一行：【这段对话已压缩】+ 段号 + 摘要字数（服务端的 csum turn 已截断 1500 字）
 *   · 点「展开」看摘要全文；
 *   · 有段号的再给一颗「看原文（存档）」：走只读接口 /api/csum-text 分页拉旧段原文。
 *     没有存过原文的老会话（1.1.79 之后新压缩不存盘）接口回 ok:false，条上就只显
 *     一行「这一段没有存原文」——摘要本身就是那段历史的全部留存了。
 * 刻意不挂气泡样式：它不是谁说的话，不该被当成对话内容。
 */
import { useState } from 'react';

export default function CsumBar({ it, sid }) {
  const [open, setOpen] = useState(false);
  const [rawOpen, setRawOpen] = useState(false);
  const [rawText, setRawText] = useState('');
  const [rawOff, setRawOff] = useState(0);
  const [rawTotal, setRawTotal] = useState(0);
  const [rawDone, setRawDone] = useState(true);
  const [rawErr, setRawErr] = useState('');
  const [busy, setBusy] = useState(false);

  const seg = String(it.seg || '');
  const fullText = String(it.text || '').replace(/^[\s　]+|[\s　]+$/g, '');

  async function loadRaw(off) {
    if (!sid || !seg || busy) return;
    setBusy(true);
    setRawErr('');
    try {
      const r = await fetch('/api/csum-text?sid=' + encodeURIComponent(sid)
        + '&seg=' + encodeURIComponent(seg) + '&off=' + off + '&n=60000');
      const j = await r.json();
      if (!j || !j.ok) {
        setRawErr(String((j && j.error) || '读不到原文'));
        setRawDone(true);
        return;
      }
      setRawText((prev) => (off > 0 ? prev + j.text : j.text));
      setRawOff(Number(j.off) + Number(j.n));
      setRawTotal(Number(j.total) || 0);
      setRawDone(!!j.done);
    } catch (e) {
      setRawErr('拉原文失败：' + String((e && e.message) || e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="sysnote csumbar">
      <span>【这段对话已压缩】去掉了更早的来回，只留下面这份摘要在上下文里</span>
      <button type="button" className="sysnoteBtn" onClick={() => setOpen((v) => !v)}>
        {open ? '收起摘要' : '看摘要'}
      </button>
      {seg ? (
        <button
          type="button"
          className="sysnoteBtn"
          onClick={() => {
            const next = !rawOpen;
            setRawOpen(next);
            if (next && rawOff === 0) loadRaw(0);
          }}
        >
          {rawOpen ? '收起原文' : '看原文（存档）'}
        </button>
      ) : null}
      {open ? (
        <div className="csumtext">{fullText}</div>
      ) : null}
      {rawOpen ? (
        <div className="csumtext">
          {rawErr ? <div>{rawErr}</div> : null}
          {!rawErr && rawText ? <pre>{rawText}</pre> : null}
          {!rawErr && !rawDone ? (
            <button type="button" className="sysnoteBtn" onClick={() => loadRaw(rawOff)} disabled={busy}>
              {busy ? '拉取中…' : '继续往下看（已看 ' + rawOff + ' / ' + rawTotal + ' 字）'}
            </button>
          ) : null}
          {!rawErr && rawDone && rawText ? <div>—— 原文到此为止（共 {rawTotal} 字）</div> : null}
        </div>
      ) : null}
    </div>
  );
}
