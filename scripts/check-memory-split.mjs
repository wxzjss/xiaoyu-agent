#!/usr/bin/env node
/**
 * 2026-12-22 门禁：记忆本 = 按会话的【会话记忆本】 + 按全局的【闲聊记忆】。
 * 用法：node scripts/qa-run-isolated.mjs scripts/check-memory-split.mjs
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { requireIsolatedTarget } from './_test-instance.mjs';

const BASE = await requireIsolatedTarget();
const DATA = String(process.env.XY_TEST_DATA || '');
let pass = 0, fail = 0;
const ok = (c, m, extra) => {
  if (c) { pass++; console.log('  OK   ' + m + (extra !== undefined ? '  · ' + String(extra).slice(0, 160) : '')); }
  else { fail++; console.log('  [!!] ' + m + (extra !== undefined ? '  → ' + String(extra).slice(0, 300) : '')); }
};

try {
  const st = join(DATA, '.state');
  mkdirSync(join(st, 'memory'), { recursive: true });
  mkdirSync(join(st, 'my-memory'), { recursive: true });
  // 故意把旧人设索引指到非默认的一套：闲聊记忆仍必须落在全局 .state/my-memory.md
  writeFileSync(join(st, 'personas.json'), JSON.stringify({ current: 'p_other', list: [{ id: 'p_other', name: '旧人设' }] }), 'utf8');
  writeFileSync(join(st, 'my-memory.md'), '# 闲聊记忆\n\n## 喜好与习惯\n\n- CASUAL_MARK_001 主人喜欢安静陪聊\n', 'utf8');
  writeFileSync(join(st, 'my-memory', '旧人设-x.md'), '# 旧本子\n\n- OLD_PERSONA_MARK_999\n', 'utf8');
  writeFileSync(join(st, 'memory', 'sess-A.md'), '# 会话记忆\n\n## 滚动摘要\n- R0001 [2026-12-22 10:00] 摘要：SESS_A_MARK 会话A的活\n', 'utf8');
  writeFileSync(join(st, 'memory', 'sess-B.md'), '# 会话记忆\n\n## 滚动摘要\n- R0001 [2026-12-22 10:01] 摘要：SESS_B_MARK 会话B的活\n', 'utf8');

  const { buildSystemPrompt } = await import('../src/persona.mjs');
  const { memoryText } = await import('../src/my-memory.mjs');
  const { getFeatures, setFeatureFor, FEATURES } = await import('../src/features.mjs');

  const fa = getFeatures('sess-A');
  /* 【2026-12-26 插件页瘦身】「记忆本」已改成 hidden（不再列在插件页，开关搬到设置面板），
   * 定义本身还在 FEATURES 里 —— 查定义读 FEATURES，不读插件页清单。 */
  const mf = FEATURES.find((f) => f.id === 'memory');
  ok(mf && mf.name === '记忆本', 'FEATURES 里这一项叫【记忆本】', mf && mf.name);
  ok(mf && /会话记忆本/.test(mf.desc) && /闲聊记忆/.test(mf.desc), '功能说明写明两本：会话记忆本 + 闲聊记忆', mf && mf.desc.slice(0, 70));
  ok(mf && mf.hidden === true && !fa.features.some((f) => f.id === 'memory'), '记忆本已移出插件页清单（hidden），工具仍归它', mf && mf.hidden);

  const pa = String(buildSystemPrompt({ sessionId: 'sess-A' }) || '');
  const pb = String(buildSystemPrompt({ sessionId: 'sess-B' }) || '');
  ok(pa.includes('【会话记忆本】'), '提示词里有【会话记忆本】标记');
  ok(pa.includes('SESS_A_MARK') && !pa.includes('SESS_B_MARK'), '会话 A 只看到自己的会话记忆', 'A含B=' + pa.includes('SESS_B_MARK'));
  ok(pb.includes('SESS_B_MARK') && !pb.includes('SESS_A_MARK'), '会话 B 只看到自己的会话记忆');
  ok(!pa.includes('CASUAL_MARK_001'), '会话提示词不把全局闲聊记忆混进会话记忆本');

  const casual = String(memoryText() || '');
  ok(casual.includes('【闲聊记忆】') && casual.includes('CASUAL_MARK_001'), '闲聊记忆是全局一本且有横幅', casual.slice(0, 42));
  ok(!casual.includes('OLD_PERSONA_MARK_999'), '闲聊记忆不再跟旧人设目录走（只读全局 my-memory.md）');
  ok(!casual.includes('SESS_A_MARK') && !casual.includes('SESS_B_MARK'), '闲聊记忆不混会话本子内容');

  /* 记忆本关着：两本都只能看不能写，且不再叫她 write_file 去改会话本子 */
  try { setFeatureFor('sess-A', 'memory', false); } catch {}
  const offA = String(buildSystemPrompt({ sessionId: 'sess-A' }) || '');
  ok(offA.includes('关着') && offA.includes('只能看'), '关掉记忆本：会话记忆本提示「只读」', offA.slice(offA.indexOf('【会话记忆本】'), offA.indexOf('【会话记忆本】') + 120).replace(/\n/g, ' '));
  ok(!offA.includes('要更新：直接用 write_file 写这个路径'), '关掉记忆本：不再叫她用 write_file 改会话本子');
  const casualOff = String(memoryText(null, undefined, 'sess-A') || '');
  ok(/闲聊记忆[\s\S]{0,120}关着|关着[\s\S]{0,80}闲聊记忆/.test(casualOff) || (casualOff.includes('关着') && casualOff.includes('只能看')), '关掉记忆本：闲聊记忆也提示「只读」');
  try { setFeatureFor('sess-A', 'memory', true); } catch {}

  /* /api/memory/book 带出全局闲聊记忆 + 会话 + 小鲸 */
  const nr = await fetch(BASE + '/api/sessions/new', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: '【测试会话】' }),
  }).then((x) => x.json()).catch(() => null);
  const sid = nr?.session?.id || '';
  if (sid) {
    const book = await fetch(BASE + '/api/memory/book?id=' + encodeURIComponent(sid)).then((x) => x.json()).catch(() => null);
    ok(book && book.session && book.casual && /my-memory\.md$/.test(String(book.casual.path || '').replace(/\\/g, '/')),
      '/api/memory/book 带出全局闲聊记忆（casual）', book && book.casual && book.casual.path);
    try { await fetch(BASE + '/api/sessions/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: sid }) }); } catch {}
  }

  console.log(`\n记忆本拆分（会话 + 闲聊）：${pass} 过 / ${fail} 挂`);
} catch (e) {
  fail++;
  console.log('脚本出错：' + (e && e.stack ? e.stack : e));
}
process.exitCode = fail ? 1 : 0;
