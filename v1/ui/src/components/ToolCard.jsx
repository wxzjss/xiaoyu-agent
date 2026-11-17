import React, { useState } from 'react';

const CN = {
  read_file: '读文件',
  write_file: '写文件',
  list_dir: '看目录',
  search_files: '搜文件',
  run_command: '跑命令',
  web_search: '联网搜',
  fetch_url: '抓网页',
  plan: '任务清单',
  note: '记便签',
  memory_add: '写记忆',
  memory_search: '搜记忆',
};

/** 工具调用折叠卡。默认收起，点开看参数和结果。 */
export default function ToolCard({ item }) {
  const [open, setOpen] = useState(false);
  const state = item.state || 'running';
  const label = CN[item.name] || item.name;

  return (
    <div className="toolcard">
      <div className="toolcard-head" onClick={() => setOpen((v) => !v)}>
        <span className={'state ' + (state === 'ok' ? 'ok' : state === 'err' ? 'err' : '')}>
          {state === 'running' ? '⏳' : state === 'ok' ? '✓' : '✕'}
        </span>
        <span className="name">{label}</span>
        {item.blocked && <span style={{ color: 'var(--warn)' }}>已拦截</span>}
        {item.ms != null && <span>{Math.round(item.ms)}ms</span>}
        {item.chars ? <span className="chars">{fmt(item.chars)}字</span> : null}
        <span className="chev">{open ? '▾' : '▸'}</span>
      </div>
      {open && (
        <div className="toolcard-body">
          {item.args ? <div style={{ marginBottom: 8 }}>{safeJson(item.args)}</div> : null}
          {item.output ? <div>{item.output}</div> : <div style={{ opacity: 0.6 }}>（还没有输出）</div>}
        </div>
      )}
    </div>
  );
}

function safeJson(o) {
  try {
    return JSON.stringify(o, null, 2);
  } catch {
    return String(o);
  }
}

function fmt(n) {
  if (n < 1000) return String(n);
  if (n < 10000) return (n / 1000).toFixed(1) + 'k';
  return Math.round(n / 1000) + 'k';
}
