import React, { useEffect, useRef, useState } from 'react';

/** 七档的中文名和说明 —— 和 src/core/thinking.mjs 的 levelList 保持一致。 */
export const LEVELS = [
  { id: 'off', label: '关', desc: '不思考，直接答。闲聊、查一下就用这个' },
  { id: 'low', label: '低', desc: '想一点点，回得快' },
  { id: 'medium', label: '中', desc: '默认。日常干活够用' },
  { id: 'high', label: '高', desc: '认真想。写代码、理逻辑' },
  { id: 'xhigh', label: '超高', desc: '想久一点。复杂重构、深度分析' },
  { id: 'max', label: '极限', desc: '能想多久想多久，费 token' },
  { id: 'auto', label: '自动', desc: '按你这轮说的话自己挑档' },
];

const LABEL = Object.fromEntries(LEVELS.map((l) => [l.id, l.label]));

/**
 * 思考档位选择器。
 *
 * 为什么是下拉不是三个按钮：七档塞不下顶栏。
 * 显示「思考：中」—— 只占一个词的位置。
 */
export default function ThinkingPicker({ value, onChange }) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e) => {
      if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDoc);
    return () => document.removeEventListener('pointerdown', onDoc);
  }, [open]);

  const cur = LABEL[value] || '中';

  return (
    <div className="think-wrap" ref={boxRef}>
      <button className="think-btn" onClick={() => setOpen((v) => !v)} title="切换思考档位">
        思考：{cur}
        <span className="caret">▾</span>
      </button>
      {open && (
        <div className="think-menu">
          {LEVELS.map((l) => (
            <button
              key={l.id}
              className={'think-item' + (l.id === value ? ' on' : '')}
              onClick={() => {
                setOpen(false);
                onChange(l.id);
              }}
            >
              <span className="ti-label">{l.label}</span>
              <span className="ti-desc">{l.desc}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
