#!/usr/bin/env node
import assert from 'node:assert/strict';

globalThis.window = {};
const { buildMerged, trimTurnsForLive } = await import('../src-ui/items.js');

const user = (text, extra) => ({ role: 'user', text, ...extra });
const assistant = (text, extra) => ({ role: 'assistant', text, ...extra });
const turns = [
  user('上一轮提问'), assistant('上一轮回答'), user('本轮提问'),
  assistant('开头'), assistant('', { tools: [{ id: 'read-1', name: 'read_file', ok: true }] }),
  assistant('结尾'),
];
const items = [
  { k: 'text', t: '开头' },
  { k: 'tool', id: 'read-1', name: 'read_file', status: 'ok' },
  { k: 'text', t: '结尾' },
];

function screen(history, live, pendingUser = []) {
  const rows = buildMerged({ sid: 'history-split', turns: history, live, pendingUser }).items;
  return {
    dialogue: rows.flatMap((row) => row.kind === 'assistant' ? row.bubbles : row.kind === 'user' ? [row.text] : []),
    tools: rows.filter((row) => row.kind === 'tool').map((row) => row.name),
  };
}

const expected = {
  dialogue: ['上一轮提问', '上一轮回答', '本轮提问', '开头', '结尾'],
  tools: ['read_file'],
};

assert.deepEqual(screen(turns, { running: true, items }), expected, '有直播内容时，已落盘的本轮正文和工具在屏幕上各出现一次');
assert.deepEqual(screen(turns, { running: true, items: [] }), expected, '直播还没有条目时不会藏掉现有历史');
assert.deepEqual(screen(turns, { running: false, awaitingHistory: true, items }), expected, '直播结束、等待历史对账时仍只显示一份');
assert.deepEqual(screen(turns, { running: false, items: [{ k: 'text', t: '过期直播' }] }), expected, '关闭直播后只读历史，不再渲染过期快照');

const marked = [
  ...turns.slice(0, 2),
  user('本轮提问', { turn: 't2' }), assistant('开头', { turn: 't2' }),
  user('插一句', { turn: 't2', steer: true }), assistant('结尾', { turn: 't2' }),
];
assert.deepEqual(screen(marked, { running: true, turnId: 't2', items: [items[0], { k: 'user', t: '插一句' }, items[2]] }).dialogue,
  ['上一轮提问', '上一轮回答', '本轮提问', '开头', '插一句', '结尾'],
  '按轮次标识切分时保留起轮提问，插话由直播提供且只出现一次');

assert.deepEqual(screen(turns.slice(0, 2), { running: true, items: [{ k: 'text', t: '新回答' }] }, [{ id: 'p1', text: '新提问' }]).dialogue,
  ['上一轮提问', '上一轮回答', '新提问', '新回答'], '新提问尚未落盘时保留前一轮回答');

const resumed = [assistant('续跑前说的'), assistant('续跑接着说的')];
assert.deepEqual(trimTurnsForLive(resumed), resumed.slice(0, 1), '旧历史找不到用户消息时只去掉最后一条助手消息');
assert.deepEqual(trimTurnsForLive([]), [], '空历史不出错');
assert.equal(trimTurnsForLive(null), null, '非数组历史不出错');
console.log('直播历史切分：9 项通过');
