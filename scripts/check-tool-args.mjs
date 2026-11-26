/**
 * check-tool-args.mjs — 守「工具参数校验层」的底线。
 *
 * 为什么这个检查脚本直接 import ../src/tools.mjs 而不是读文本抽参数：
 * 要拿**真实**的 90 份 schema 过一遍（防崩），而 import 实测只要 ~0.2s、没有副作用
 * （不起服务、不连调试口、不写盘）。哪天它变重或开始有副作用，就退回「读文件抽
 * parameters 字面量再 JSON.parse」那条路 —— 那时记得把原因写在这行下面。
 *
 * 只 import 被测模块 + node 内置，纯内存断言，冒烟级 60s 够跑几十遍。
 */
import { validateArgs, formatArgError, argValidateEnabled } from '../src/harness/tool-args.mjs';

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  [ok]   ' + name + (extra ? '  ' + extra : '')); }
  else { fail++; console.log('  [FAIL] ' + name + (extra ? '  ' + extra : '')); }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

console.log('=== 工具参数校验层 tool-args.mjs ===');

/* ── ① 缺必填 + 给模型看的文案 ── */
const S_REQ = { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] };
const r1 = validateArgs(S_REQ, {});
ok('缺必填 → ok:false', r1.ok === false && r1.errors.length === 1);
ok('缺必填 → code=missing 且错误里带字段名', r1.errors[0] && r1.errors[0].code === 'missing'
  && r1.errors[0].path === 'path' && /path/.test(r1.errors[0].message));
const txt = formatArgError('read_file', r1.errors);
ok('formatArgError 带【参数不对，没有执行】前缀', txt.startsWith('【参数不对，没有执行】'), txt.split('\n')[0].slice(0, 28) + '…');
ok('formatArgError 含工具名 / 字段 / 正确写法', txt.includes('read_file') && txt.includes('path') && txt.includes('正确写法'));
ok('formatArgError 有「重新发一次这个工具调用」', txt.includes('重新发一次这个工具调用'));
ok('没错误时 formatArgError 返回空串（不浪费 token）', formatArgError('read_file', []) === '');

/* ── ② 类型硬错 ── */
const r2 = validateArgs({ type: 'object', properties: { name: { type: 'string' } } }, { name: { a: 1 } });
ok('类型不可转（object 给 string）→ 硬错 code=type', r2.ok === false && r2.errors[0] && r2.errors[0].code === 'type');

/* ── ③ 无损自动转换 ── */
const r3 = validateArgs({ type: 'object', properties: { offset: { type: 'number' } } }, { offset: '3' });
ok('"3" → 3 自动转（coerced 里是数字）', r3.ok === true && r3.coerced.offset === 3);
ok('自动转记 warning code=coerced', r3.warnings.some((w) => w.code === 'coerced' && w.path === 'offset'));
ok('自动转不改调用方传进来的对象', (() => {
  const a = { offset: '3' };
  validateArgs({ type: 'object', properties: { offset: { type: 'number' } } }, a);
  return a.offset === '3';
})());
const r4 = validateArgs({ type: 'object', properties: { force: { type: 'boolean' } } }, { force: 'true' });
ok("'true' → true 自动转", r4.ok === true && r4.coerced.force === true);
ok("'yes' 不瞎猜布尔（硬错）", validateArgs({ type: 'object', properties: { force: { type: 'boolean' } } }, { force: 'yes' }).ok === false);
const r5 = validateArgs({ type: 'object', properties: { files: { type: 'array', items: { type: 'string' } } } }, { files: 'a.txt' });
ok('单值 → 数组（少写方括号那种）', r5.ok === true && same(r5.coerced.files, ['a.txt']));

/* ── ④ enum ── */
const S_ENUM = { type: 'object', properties: { action: { type: 'string', enum: ['add', 'view', 'clear'] } } };
const r6 = validateArgs(S_ENUM, { action: 'del' });
ok('enum 不命中 → 硬错 code=enum', r6.ok === false && r6.errors[0] && r6.errors[0].code === 'enum');
ok('enum 硬错文案列出候选值', /add/.test(r6.errors[0].message) && /clear/.test(r6.errors[0].message), r6.errors[0].message);
ok('enum 命中 → 通过', validateArgs(S_ENUM, { action: 'view' }).ok === true);

/* ── ⑤ 未知字段只警告 ── */
const r7 = validateArgs({ type: 'object', properties: { path: { type: 'string' } } }, { path: 'a.txt', paths: 'b.txt' });
ok('未知字段 → 只 warning（code=unknown）、不算错', r7.ok === true && r7.errors.length === 0
  && r7.warnings.some((w) => w.code === 'unknown' && w.path === 'paths'));
ok('未知字段原样保留、不改值', r7.coerced.paths === 'b.txt');

/* ── ⑥ 诡异 schema 一律放过（这一层绝不能自己变成故障源） ── */
const LENIENT = [
  ['空 schema {}', {}, { a: 1 }],
  ['null schema', null, { a: 1 }],
  ['undefined schema', undefined, { a: 1 }],
  ['没有 properties', { type: 'object' }, { a: 1 }],
  ['required 不是数组', { type: 'object', properties: { a: { type: 'string' } }, required: 'a' }, {}],
  ['type 是联合数组', { type: ['object', 'null'], properties: { a: { type: 'string' } }, required: ['a'] }, {}],
  ['properties 不是对象', { type: 'object', properties: 5, required: ['a'] }, {}],
  ['properties 是数组', { type: 'object', properties: ['a'] }, {}],
];
let lenientOk = true;
let threw = 0;
for (const [label, sch, arg] of LENIENT) {
  try {
    const rr = validateArgs(sch, arg);
    if (!rr || rr.ok !== true || rr.errors.length !== 0) { lenientOk = false; console.log('     ↳ ' + label + ' 没放过'); }
  } catch (e) { threw++; console.log('     ↳ ' + label + ' 抛了：' + ((e && e.message) || e)); }
}
ok('诡异 schema 8 种一律放过（不抛、ok:true）', lenientOk && threw === 0);

/* ── ⑦ 嵌套一层 ── */
const S_DECK = {
  type: 'object',
  properties: { deck: { type: 'object', properties: { pages: { type: 'number' } }, required: ['pages'] } },
};
const r8 = validateArgs(S_DECK, { deck: {} });
ok('嵌套一层必填生效（path=deck.pages）', r8.ok === false && r8.errors[0] && r8.errors[0].path === 'deck.pages');
const arg8 = { deck: { pages: '1' } };
const r9 = validateArgs(S_DECK, arg8);
ok('嵌套一层自动转生效，且不原地改原对象', r9.ok === true && r9.coerced.deck.pages === 1 && arg8.deck.pages === '1');
const r10 = validateArgs(S_DECK, { deck: { pages: 1, extra: 2 } });
ok('嵌套里的未知字段不警告（未知只看顶层）', !r10.warnings.some((w) => w.path === 'deck.extra'));

/* ── ⑧ 数组元素只查类型、不转 ── */
const r11 = validateArgs({ type: 'object', properties: { steps: { type: 'array', items: { type: 'string' } } } }, { steps: ['a', 2] });
ok('数组元素类型不符 → 硬错（path=steps[1]）', r11.ok === false && r11.errors.some((e) => e.path === 'steps[1]'));

/* ── ⑨ integer 不猜小数 ── */
const S_INT = { type: 'object', properties: { n: { type: 'integer' } } };
ok("integer 的 '3' → 3", (() => { const x = validateArgs(S_INT, { n: '3' }); return x.ok && x.coerced.n === 3; })());
ok('integer 给 3.5 不截断（硬错）', validateArgs(S_INT, { n: 3.5 }).ok === false);
ok('integer 给 "3.5" 也不截断（硬错）', validateArgs(S_INT, { n: '3.5' }).ok === false);

/* ── ⑩ 选填 / 全对 / 整体不是对象 / 整条 function schema ── */
const r12 = validateArgs({ type: 'object', properties: { path: { type: 'string' }, offset: { type: 'number' } }, required: ['path'] }, { path: 'a.txt' });
ok('选填字段没给不报错、也不塞假字段', r12.ok === true && r12.errors.length === 0 && !('offset' in r12.coerced));
ok('全对的参数：ok 且零 warning', validateArgs(S_REQ, { path: 'a.txt' }).warnings.length === 0);
const r13 = validateArgs(S_REQ, 'path=a.txt');
ok('整体不是对象 → 硬错（path 为空串、文案说"整个参数"）', r13.ok === false
  && r13.errors[0].path === '' && /整个参数/.test(r13.errors[0].message));
ok('兼容 {type:"function",function:{parameters}} 整条 schema',
  validateArgs({ type: 'function', function: { name: 'read_file', parameters: S_REQ } }, {}).ok === false);

/* ── ⑪ 开关 ── */
const KEY = 'TOOL_ARG_VALIDATE';
const saved = process.env[KEY];
delete process.env[KEY];
ok('未设置 → 默认开', argValidateEnabled() === true);
process.env[KEY] = '0';
ok('TOOL_ARG_VALIDATE=0 → 关', argValidateEnabled() === false);
process.env[KEY] = 'OFF';
ok('=OFF → 关（大小写不敏感）', argValidateEnabled() === false);
process.env[KEY] = '  No  ';
ok('="  No  " → 关（前后空格容忍）', argValidateEnabled() === false);
process.env[KEY] = '1';
ok('=1 → 开', argValidateEnabled() === true);
if (saved === undefined) delete process.env[KEY]; else process.env[KEY] = saved;
ok('开关在函数里现读（不是模块顶层固化）', argValidateEnabled() === true);

/* ── ⑫ 全量自检：90 份真实 schema 都压一遍（只防崩，不要求全绿） ── */
let schemas = [];
try {
  const m = await import('../src/tools.mjs');
  schemas = Array.isArray(m.toolSchemas) ? m.toolSchemas : [];
} catch (e) {
  console.log('  [FAIL] import ../src/tools.mjs 失败：' + ((e && e.message) || e));
  fail++;
}
ok('拿到真实 schema 表', schemas.length >= 50, schemas.length + ' 份');
let bad = 0;
let withReq = 0;
let worst = '';
for (const s of schemas) {
  const params = (s && s.function && s.function.parameters) || s;
  if (Array.isArray(params && params.required) && params.required.length) withReq++;
  try {
    /* 空参数：必填全缺，正好把每份 schema 的每条路径都压到 */
    const rr = validateArgs(params, {});
    if (!rr || typeof rr.ok !== 'boolean' || !Array.isArray(rr.errors)
      || !Array.isArray(rr.warnings) || !rr.coerced || typeof rr.coerced !== 'object') bad++;
  } catch (e) {
    bad++;
    worst = ((s && s.function && s.function.name) || '?') + ': ' + ((e && e.message) || e);
  }
}
ok('全部 ' + schemas.length + ' 份真实 schema 都跑得动（不抛、返回形状对）', bad === 0, bad ? bad + ' 份坏了 ' + worst : '');
ok('有 required 的工具数：' + withReq + ' / ' + schemas.length, withReq > 0);

console.log('\n工具参数校验层：' + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail ? 1 : 0);
