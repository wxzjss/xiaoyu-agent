/**
 * 出门闸门·tool_calls.arguments 必须是合法 JSON
 *
 * ══ 为什么必须有这份 ══
 *
 * 2026-11-26 严检抓到的 P0：真实数据里 **1267 条** tool_calls 的 arguments
 * 是**撕断的非法 JSON**，覆盖 run_command(1003) / spawn_worker(75) /
 * edit_file(60) / ask_peer(34) / plan(31) / write_file(21) 等 13 种工具。
 *
 * 来源：老版本瘦身代码直接对 arguments 整段做 clipMiddle，留下
 *     {"content": "【压缩记忆...（中间省略 12000 字）…xyz[已瘦身·参数原文 N 字...]
 * 这种未闭合的串。而这条 assistant 消息是**原样透传**发给上游的
 * （WIRE_KEYS 是顶层白名单，tool_calls 数组内部一个字段都不动）。
 *
 * 危害：严格网关见到非法 arguments 直接 400，而这条消息在历史里，
 * **每一轮都重发** → 那个会话从此一句话都发不出去。
 * 实测：补后缀一条都修不好（clipMiddle 从中间砍的），只能降级。
 *
 * 所以 normalizeToolPairing 出门前必须逐条验、不合法的换合法占位。
 *
 * 用法：node scripts/check-wire-args-json.mjs
 */
import { normalizeToolPairing } from '../src/llm.mjs';

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('  \u2714 ' + name); }
  else { fail++; console.log('  \u2718 ' + name + (extra ? '  ← ' + extra : '')); }
};
const head = (s) => {
  console.log('');
  console.log('\u2500'.repeat(60));
  console.log(s);
  console.log('\u2500'.repeat(60));
};

/** 造一段「历史里那种」撕断的参数 */
const BROKEN = '{"content": "【压缩记忆·seg-abc】\\n\\n## 目标\\n修 Harness…（中间省略 12000 字）…xyz'
  + '[已瘦身·参数原文 24000 字，整份 .state/slim/x/0001-args-1795000000000.txt]';

const isJson = (s) => { try { JSON.parse(s); return true; } catch { return false; } };

/** 把 normalizeToolPairing 的输出里所有 tool_calls 参数收集起来 */
const collectArgs = (out) => {
  const arr = [];
  for (const m of out) {
    if (!Array.isArray(m.tool_calls)) continue;
    for (const c of m.tool_calls) {
      if (c && c.function) arr.push({ name: c.function.name, args: c.function.arguments });
    }
  }
  return arr;
};

head('一、撕断的参数必须被替换成合法 JSON');
{
  const list = [
    { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'write_file', arguments: BROKEN } }] },
    { role: 'tool', tool_call_id: 'c1', content: '写好了' },
  ];
  const out = normalizeToolPairing(list);
  const args = collectArgs(out);
  ok('①被替换过（不是原样透传）', args.length === 1 && args[0].args !== BROKEN, JSON.stringify(args[0] && args[0].args).slice(0, 80));
  ok('①替换后是合法 JSON', args.length === 1 && isJson(args[0].args), args[0] && args[0].args);
  ok('①替换后留了说明（模型能看懂这是压缩不是失败）',
    args.length === 1 && /截断|压缩/.test(args[0].args), args[0] && args[0].args);
}

head('二、合法参数一个字都不许动');
{
  const good = JSON.stringify({ path: 'D:/小鱼Agent/src/server.mjs', limit: 100 });
  const list = [
    { role: 'assistant', content: '', tool_calls: [{ id: 'c2', type: 'function', function: { name: 'read_file', arguments: good } }] },
    { role: 'tool', tool_call_id: 'c2', content: '正文' },
  ];
  const out = normalizeToolPairing(list);
  const args = collectArgs(out);
  ok('②合法参数原样保留（逐字节一致）', args.length === 1 && args[0].args === good, args[0] && args[0].args);
}

head('三、空串要补成 {}（网关不接受空 arguments）');
{
  const list = [
    { role: 'assistant', content: '', tool_calls: [{ id: 'c3', type: 'function', function: { name: 'list_dir', arguments: '' } }] },
    { role: 'tool', tool_call_id: 'c3', content: 'ok' },
  ];
  const out = normalizeToolPairing(list);
  const args = collectArgs(out);
  ok('③空串补成 {}', args.length === 1 && args[0].args === '{}', JSON.stringify(args[0] && args[0].args));
}

head('四、一批里混着好的坏的 → 各管各的，互不牵连');
{
  const list = [
    { role: 'assistant', content: '', tool_calls: [
      { id: 'g1', type: 'function', function: { name: 'read_file', arguments: '{"path":"a.md"}' } },
      { id: 'g2', type: 'function', function: { name: 'write_file', arguments: BROKEN } },
      { id: 'g3', type: 'function', function: { name: 'plan', arguments: '{"steps":[]}' } },
    ] },
    { role: 'tool', tool_call_id: 'g1', content: 'a' },
    { role: 'tool', tool_call_id: 'g2', content: 'b' },
    { role: 'tool', tool_call_id: 'g3', content: 'c' },
  ];
  const out = normalizeToolPairing(list);
  const args = collectArgs(out);
  ok('④三条都还在（一条都没被丢掉）', args.length === 3, '实际 ' + args.length);
  ok('④全部合法', args.every((a) => isJson(a.args)), args.map((a) => a.args.slice(0, 30)).join(' | '));
  ok('④好参数没被动（a.md / steps）', args.some((a) => a.args.includes('a.md')) && args.some((a) => a.args.includes('steps')));
  ok('④坏参数被换掉了', !args.some((a) => a.args === BROKEN));
}

head('五、源码硬约束');
{
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const here = path.dirname(fileURLToPath(import.meta.url));
  const src = fs.readFileSync(path.join(here, '..', 'src', 'llm.mjs'), 'utf8');
  ok('⑤normalizeToolPairing 里有 JSON.parse 校验', /normalizeToolPairing[\s\S]{0,3000}JSON\.parse\(fn\.arguments\)/.test(src),
    '没校验就等于没修');
  ok('⑤替换用的占位是 JSON.stringify 出来的合法串', /fn\.arguments = JSON\.stringify\(/.test(src));
  ok('⑤不合法时留了日志（不许静默）', /\[wire\] 发现非法 tool_calls\.arguments/.test(src));
}

console.log('\n' + (fail ? '\u2718 ' + fail + ' 项没过' : '\u2714 全部通过') + '（' + pass + ' 过 / ' + fail + ' 挂）');
process.exit(fail ? 1 : 0);