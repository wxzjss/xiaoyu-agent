#!/usr/bin/env node
/**
 * check-model-save-activate.mjs — 【1.1.139】电脑版模型页保存不擅自启用。
 *
 * 主人令：模型页点【保存】时——
 *   · 如果当前没有任何启用着的聊天模型 → 可以直接启用刚保存的这条；
 *   · 如果已经有其他启用的聊天模型 → 不许擅自把启用切到刚保存的这条（保持原样，想用自己点）。
 *
 * 旧实现（2026-12-30 保存即启用）在 models.mjs 三处（新建/编辑/编辑.env副本）无条件
 * `data.activeId = item.id`，前端保存后还再调一次 /api/models/select 强行切过去。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-modelsave-'));
process.env.MINI_AGENT_DATA = dir;
process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });

let pass = 0, fail = 0;
const ok = (cond, name, extra = '') => {
  if (cond) { pass++; console.log('  ✔ ' + name); }
  else { fail++; console.log('  ✘ ' + name + (extra ? '  → ' + extra : '')); }
};
const url = (rel) => pathToFileURL(path.join(ROOT, rel)).href;
const { config } = await import(url('src/config.mjs'));
if (config.dataDir !== process.env.MINI_AGENT_DATA) {
  console.error('[隔离自证失败] config.dataDir=' + config.dataDir + ' ≠ 临时目录'); process.exit(2);
}
const m = await import(url('src/models.mjs'));
/* 隔离 .env 那条：本机仓库里的 .env 有真 key，envModel() 会把它算成「已启用模型」。
 * 这里先写一份 hideEnv=true 的空模型表，模拟「一条模型都没有、也没有任何启用」。 */
fs.mkdirSync(path.join(dir, '.state'), { recursive: true });
fs.writeFileSync(path.join(dir, '.state', 'models.json'), JSON.stringify({ models: [], activeId: null, hideEnv: true }));

const base = { baseURL: 'http://127.0.0.1:9/v1', model: 'test-model', apiKey: 'k' };

// ① 一条模型都没有时：保存可以直接启用（后端允许）
const A = m.saveModel({ ...base, name: 'A', kind: 'chat' });
ok(m.listModels().activeId === A.id, '① 没有任何启用模型时：保存后自动启用 A', 'activeId=' + m.listModels().activeId);

// ② 已经有 A 在用：保存新的聊天模型 B 不许擅自启用
const B = m.saveModel({ ...base, name: 'B', model: 'test-model-b', kind: 'chat' });
ok(m.listModels().activeId === A.id, '② 已有启用模型 A 时：保存新模型 B 不擅自启用（仍 A）', 'activeId=' + m.listModels().activeId);

// ③ 编辑 B（非当前启用）也不许抢启用
m.saveModel({ id: B.id, name: 'B改', ...base, model: 'test-model-b', kind: 'chat' });
ok(m.listModels().activeId === A.id, '③ 编辑非启用模型 B 不抢启用（仍 A）', 'activeId=' + m.listModels().activeId);

// ④ 编辑当前启用的 A：依然 A
m.saveModel({ id: A.id, name: 'A改', ...base, kind: 'chat' });
ok(m.listModels().activeId === A.id, '④ 编辑当前启用的 A：仍是 A', 'activeId=' + m.listModels().activeId);

// ⑤ 新建生图模型不动聊天默认
const I = m.saveModel({ ...base, name: '生图', kind: 'image' });
ok(m.listModels().activeId === A.id, '⑤ 新建生图模型不顶掉聊天默认（仍 A）', 'activeId=' + m.listModels().activeId);

// ⑥ 删掉 A 后：删模型照旧回落（activeId 变成列表里第一条可用聊天）
m.deleteModel(A.id);
const afterDel = m.listModels().activeId;
ok(afterDel === B.id, '⑥ 删掉 A 后回落到剩下的聊天模型 B', 'activeId=' + afterDel);

// ⑦ 静态：前端保存后不再无条件调 select
const html = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
const saveBlock = html.slice(html.indexOf("document.getElementById('mdlSave').onclick"), html.indexOf("document.getElementById('mdlSave').onclick") + 4200);
ok(saveBlock.includes('hadChatBefore') && saveBlock.includes('!hadChatBefore && savedId'),
  '⑦ 前端保存自动 select 前有「保存前没有聊天模型」闸');
ok(!/if \(savedId && mdlState\.activeId !== savedId && savedKind === 'chat'\)/.test(html),
  '⑦ 前端不再无条件「保存后自动 select」');

const src = fs.readFileSync(path.join(ROOT, 'src/models.mjs'), 'utf8');
ok(!/if \(item\.kind === KIND_CHAT\) data\.activeId = item\.id;/.test(src)
  && !/if \(normKind\(data\.models\[i\]\.kind\) === KIND_CHAT\) data\.activeId = id;/.test(src),
  '⑧ models.mjs 三处无条件 activeId 赋值已清掉');
ok(/activeChatIdOf\(data\)/.test(src), '⑧ models.mjs 有 activeChatIdOf 判据');

console.log('── check-model-save-activate：' + pass + ' 过 / ' + fail + ' 挂 ──');
process.exit(fail ? 1 : 0);
