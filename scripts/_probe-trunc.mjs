#!/usr/bin/env node
/**
 * 【截断工具调用 · 复现探针】—— 2026-11-25 由会话 A 建立，2026-11-29 按真实实现重建
 *
 * 来历：这个文件原本不进 git（`_*.mjs` 被 .gitignore 挡住），11-29 清理临时探针时被误删，
 * 而 `docs/对标整改总计划书.md` 的 P1-1 引用了它（check-plan-facts 因此报红）。
 * 这里按 src/agent.mjs 的**真实契约**重建，不是当初那版猜想。
 *
 * 真实契约（planBlockedCalls，agent.mjs:326）：
 *   入参 toolCalls 形如 { id, function:{ name, arguments } }；markOf(call, i) 返回 '' | 'json' | 'xml'。
 *   返回 Map<id, 档位>：
 *     · 'xml'  → **整批拦**（那条路的 arguments 是本地 stringify 的，永远合法，按 JSON 判等于没判）；
 *     · 'json' → **逐条**试 JSON.parse，抛了才拦（同一批可能一好一坏）。
 *
 * 用法：node scripts/_probe-trunc.mjs
 */
import { planBlockedCalls } from '../src/agent.mjs';

let pass = 0;
let fail = 0;
const ok = (c, n, x) => {
  if (c) { pass += 1; console.log('  [ok] ' + n); }
  else { fail += 1; console.log('  [FAIL] ' + n + (x ? '  -> ' + x : '')); }
};

const jsonMark = () => 'json';

console.log('[场景①] json 档：同一批里一好一坏，只拦解析不动的那条');
{
  const calls = [
    { id: 'c1', function: { name: 'write_file', arguments: '{"path":"a.txt","content":"写到一半' } },
    { id: 'c2', function: { name: 'read_file', arguments: '{"path":"ok.txt"}' } },
  ];
  const blocked = planBlockedCalls(calls, jsonMark);
  ok(blocked instanceof Map, '返回的是 Map', String(blocked && blocked.constructor && blocked.constructor.name));
  ok(blocked.size === 1, '只拦一条', '拦了 ' + blocked.size);
  ok(blocked.get('c1') === 'json', 'c1 被判 json 档', String(blocked.get('c1')));
  ok(!blocked.has('c2'), '合法那条没被误伤');
}

console.log('[场景②] xml 档：整批拦（哪怕 arguments 是合法 JSON）');
{
  const calls = [
    { id: 'x1', function: { name: 'edit_file', arguments: '{"path":"a"}' } },
    { id: 'x2', function: { name: 'run_command', arguments: '{"cmd":"node -v"}' } },
  ];
  const blocked = planBlockedCalls(calls, () => 'xml');
  ok(blocked.size === 2, '整批都被拦（2 条）', '拦了 ' + blocked.size);
  ok(blocked.get('x1') === 'xml' && blocked.get('x2') === 'xml', '两档都标成 xml');
}

console.log('[场景③] 无标记：一条都不拦（截断保护不能误伤正常路径）');
{
  const calls = [
    { id: 'n1', function: { name: 'run_command', arguments: '{"cmd":"node -v"}' } },
    { id: 'n2', function: { name: 'read_file', arguments: '不是JSON但没标记' } },
  ];
  const blocked = planBlockedCalls(calls, () => '');
  ok(blocked.size === 0, '没标记就一条不拦（哪怕参数不是 JSON）', '拦了 ' + blocked.size);
}

console.log('[边界] 空/坏输入不炸');
{
  ok(planBlockedCalls(null, jsonMark).size === 0, 'null 不炸且不拦');
  ok(planBlockedCalls([], jsonMark).size === 0, '空数组不炸');
  ok(planBlockedCalls([{ id: 'z', function: {} }], jsonMark).size === 0, 'arguments 缺失按 {} 处理、不拦');
  const throws = (() => { try { planBlockedCalls([{ id: 't', function: { arguments: '{}' } }], () => { throw new Error('x'); }); return false; } catch { return true; } })();
  ok(throws === false, 'markOf 抛错也不炸（内部吞掉）');
}

console.log('');
console.log('──── 截断工具调用探针：' + pass + ' 过 / ' + fail + ' 挂 ────');
process.exit(fail ? 1 : 0);
