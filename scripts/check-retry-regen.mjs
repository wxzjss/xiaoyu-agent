/**
 * 【2026-11-19 新增·「重发」必须是「重答」，不是「再问一遍」】
 *
 * 主人报：「点小鱼Agent发的消息上的【重发】按钮，效果是删除该消息、
 * 再发一遍我上一句说的话；而不是删除这个消息、并重新根据上下文回话」。
 *
 * 病根（两半，缺一不可）：
 *   ① 服务端 /api/sessions/rewind 从 11-12 起是「该条本身保留，删它之后的所有」——
 *      所以回退到「主人那一问」时，**那句话本来就还在历史里**；
 *   ② 前端 retryHere 却又 `input.value = askText` + `runTurn({text: askText})`，
 *      把同一句话再 push 一遍 → 历史里两句、屏幕上两个气泡。
 *
 * 现在前端改成退完之后 `runTurn({ resume: true })`：
 * POST /api/chat 只带 { sessionId, resume: true }，服务端不追加 user 消息，
 * 拿现有历史直接请求模型 —— 这才是「按上下文重新回答」。
 *
 * 这个检查守三件事：
 *   ① 前端不再把原话重新发一遍（不许退回 runTurn({text: askText})）；
 *   ② 前端真的走 resume 档；
 *   ③ 服务端 rewind 的「保留该条」语义没被改回去（改成删该条的话，重发会把
 *      主人那句话一起吞掉 —— 那是另一种坏）。
 *
 * 用法：node scripts/check-retry-regen.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const SRV = fs.readFileSync(path.join(ROOT, 'src', 'server.mjs'), 'utf8').replace(/\r\n/g, '\n');

let pass = 0, fail = 0;
const ok = (c, m, extra = '') => {
  if (c) { pass++; console.log('  OK   ' + m + (extra ? '  ' + extra : '')); }
  else { fail++; console.log('  [!!] ' + m + (extra ? '  ' + extra : '')); }
};

console.log('重发（regenerate）检查');

/** 抠出 retryHere 整个函数体 */
function grabFn(src, name) {
  const i = src.indexOf('async function ' + name + '(');
  if (i < 0) return '';
  let j = src.indexOf('{', i);
  let depth = 0;
  for (let k = j; k < src.length; k++) {
    const c = src[k];
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return src.slice(i, k + 1); }
  }
  return '';
}

/** 去注释：注释里写着「以前这里是 input.value = askText」这种病史，
 *  不剥掉的话正则会把病历当病灶。字符串里的 // 风险很小（这里只有中文注释），
 *  但为稳妥只剥「整行注释」+「块注释」。 */
function stripComments(s) {
  return s
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1');
}

const fnRaw = grabFn(HTML, 'retryHere');
const fn = stripComments(fnRaw);
ok(Boolean(fnRaw), '找得到 retryHere（重发按钮真正干活的那个函数）');

/* ① 不许再把原话塞回输入框重发 */
ok(!/input\.value\s*=\s*askText/.test(fn), '没有把原话塞回输入框（那会覆盖主人正在打的草稿）');
ok(!/runTurn\(\s*\{\s*text:\s*askText/.test(fn), '没有 runTurn({ text: askText }) —— 那等于把同一句再说一遍');

/* ② 必须走「接着答」这一档 */
ok(/runTurn\(\s*\{\s*resume:\s*true\s*\}\s*\)/.test(fn), '退完之后走 runTurn({ resume: true })：不追加 user 消息，按现有上下文重答');

/* ③ 服务端 rewind 的语义：默认重发保留该条、删它之后；回退(inclusive)连该条一起删 */
ok(/const _cut = inclusive \? i : i \+ 1;/.test(SRV),
  'rewind 默认保留该条、inclusive 连它一起删（2026-12-20 回退按钮新语义，重发生效）');
ok(/const removed = session\.messages\.length - _cut;/.test(SRV) && /session\.messages\.splice\(_cut\)/.test(SRV),
  'rewind 按 _cut 砍尾巴，默认路径不动第 i 条本身');

/* ④ /api/chat 的 resume 档确实不追加 user 消息 */
const chat = (() => {
  const i = SRV.indexOf("url.pathname === '/api/chat'");
  return i < 0 ? '' : SRV.slice(i, i + 20000);
})();
ok(/if \(!resume\) \{[\s\S]{0,4000}?const userMsg = \{ role: 'user'/.test(chat),
  '/api/chat 只在「不是 resume」时才 push 主人那句话');

console.log('\n重发检查：' + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail ? 1 : 0);
