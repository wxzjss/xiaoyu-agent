#!/usr/bin/env node
/**
 * 2026-12-22 门禁：删除【智能体】功能 / 删人设 / 仅留小鱼小鲸 / 新建会话直建 + 默认小鱼小鲸 /
 * 小鲸记忆独立于所有会话。
 * 用法：node scripts/qa-run-isolated.mjs scripts/check-simplified-agents.mjs
 */
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { connect } from './_cdp-connect.mjs';
import { makeTempDir } from './_tmp.mjs';
import { requireIsolatedTarget, openBrowser, waitPageHome } from './_test-instance.mjs';

const ROOT = 'D:/小鱼Agent';
const BASE = await requireIsolatedTarget();
const DATA = String(process.env.XY_TEST_DATA);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0;
const ok = (c, m, extra) => {
  if (c) { pass++; console.log('  OK   ' + m + (extra !== undefined ? '  · ' + String(extra).slice(0, 180) : '')); }
  else { fail++; console.log('  [!!] ' + m + (extra !== undefined ? '  → ' + String(extra).slice(0, 400) : '')); }
};

let browser = null, cdp = null;
const sids = [];
try {
  const st = join(DATA, '.state');
  mkdirSync(join(st, 'personas'), { recursive: true });
  mkdirSync(join(st, 'memory'), { recursive: true });
  writeFileSync(join(st, 'personas', 'default.md'), 'CUSTOM_FISH_PERSONA_MARKER', 'utf8');
  writeFileSync(join(st, 'personas.json'), JSON.stringify({ current: 'default', list: [{ id: 'default', name: '默认人设', builtin: true }] }), 'utf8');
  writeFileSync(join(st, 'whale-profile.json'), JSON.stringify({ persona: 'CUSTOM_WHALE_PERSONA_MARKER', personaCustom: true }), 'utf8');
  writeFileSync(join(st, 'whale-memory.md'), '# 小鲸的记忆\n\n- WHALE_MEMORY_MARKER_123 我自己攒的\n', 'utf8');
  writeFileSync(join(st, 'memory', 'sess-mem-probe.md'), '# 小鱼的本子\n\n- SESSION_MEMORY_MARKER_456 会话里的\n', 'utf8');
  const agentsFile = join(st, 'agents.json');
  let ag = {};
  try { ag = JSON.parse(readFileSync(agentsFile, 'utf8')); } catch { ag = {}; }
  ag.customs = [{ id: 'ag_test', name: '别的', persona: 'CUSTOM_AGENT_PERSONA_MARKER' }];
  ag.bySession = { ...(ag.bySession || {}), 'sess-mem-probe': 'ag_test' };
  ag.groupBySession = { ...(ag.groupBySession || {}), 'sess-mem-probe': ['xiaoyu', 'xiaojing', 'ag_test'] };
  writeFileSync(agentsFile, JSON.stringify(ag, null, 2), 'utf8');

  /* 固定人设 + 小鲸记忆隔离（直接调 prompt 组装，隔离数据目录） */
  const { buildSystemPrompt } = await import('../src/persona.mjs');
  const { listAgents, getAgent, groupAgentIds } = await import('../src/agents.mjs');
  const { getFeatures } = await import('../src/features.mjs');
  const fishPersona = String(buildSystemPrompt({ sessionId: 'sess-mem-probe' }) || '');
  const whalePersona = String(buildSystemPrompt({ sessionId: 'sess-mem-probe', agentId: 'xiaojing' }) || '');
  ok(fishPersona.includes('CETACEA_LOLI') && !fishPersona.includes('CUSTOM_FISH_PERSONA_MARKER'),
    '小鱼提示词用固定内置人设，不读改过的人设文件', fishPersona.includes('CUSTOM_FISH_PERSONA_MARKER') ? '读到了私设' : '');
  ok(fishPersona.includes('SESSION_MEMORY_MARKER_456'), '小鱼仍读当前会话的记忆本子');
  ok(whalePersona.includes('我的名字：小鲸') && !whalePersona.includes('CUSTOM_WHALE_PERSONA_MARKER') && !whalePersona.includes('CUSTOM_AGENT_PERSONA_MARKER'),
    '小鲸提示词用固定内置人设，不读私设/自定义卡', whalePersona.includes('CUSTOM_WHALE_PERSONA_MARKER') ? '读到了私设' : '');
  ok(whalePersona.includes('WHALE_MEMORY_MARKER_123') && !whalePersona.includes('SESSION_MEMORY_MARKER_456'),
    '小鲸只读自己跨会话的 whale-memory，不读会话共享本子',
    '含鲸本=' + whalePersona.includes('WHALE_MEMORY_MARKER_123') + ' 含会话本=' + whalePersona.includes('SESSION_MEMORY_MARKER_456'));

  const ags = listAgents();
  ok(ags.length === 2 && ags.every((a) => a.id === 'xiaoyu' || a.id === 'xiaojing'), '智能体清单只剩小鱼与小鲸', ags.map((a) => a.id + ':' + a.name).join(','));
  ok(!getAgent('ag_test'), '自定义智能体卡片不再生效');
  const feats = getFeatures('sess-mem-probe');
  ok(!feats.features.some((f) => f.id === 'subagent' || f.name === '智能体'), '功能清单里没有【智能体】');
  ok(['ask_subagent', 'spawn_worker', 'list_workers'].every((t) => feats.enabledTools.includes(t)),
    '小鲸相关工具（ask_subagent 等）仍然启用', 'tools=' + ['ask_subagent', 'spawn_worker', 'list_workers'].map((t) => t + ':' + feats.enabledTools.includes(t)).join(' '));

  /* 新建会话：不带 agentIds → 默认小鱼 + 小鲸 */
  const nr = await fetch(BASE + '/api/sessions/new', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: '【测试会话】' }),
  }).then((x) => x.json());
  const sid = nr?.session?.id || '';
  if (sid) sids.push(sid);
  ok(Boolean(sid), '新建会话成功（默认不带智能体参数）', sid || JSON.stringify(nr).slice(0, 150));
  const gr = sid ? await fetch(BASE + '/api/agents/group?sessionId=' + encodeURIComponent(sid)).then((x) => x.json()).catch(() => null) : null;
  const gids = gr && (gr.agentIds || gr.groupAgentIds || gr.members?.map((m) => m.id)) || [];
  ok(Array.isArray(gids) && gids.includes('xiaoyu') && gids.includes('xiaojing') && !gids.includes('ag_test'),
    '默认屋里的人 = 小鱼 + 小鲸', JSON.stringify(gids).slice(0, 120));

  /* 浏览器真点【新建会话】 */
  const profile = makeTempDir('xy-simp-');
  browser = await openBrowser({ url: BASE + '/', profile });
  cdp = await connect({ port: browser.cdpPort, match: BASE });
  const home = await waitPageHome(cdp, { label: 'simplified-agents' });
  if (!home) throw new Error('页面首屏没就绪');
  const READY = `
if (!document.getElementById('input') || typeof booted === 'undefined') return false;
const b = await Promise.race([booted.then(() => true), new Promise((r) => setTimeout(() => r(false), 250))]);
return b;
`;
  let ready = false;
  for (let i = 0; i < 100; i++) {
    ready = await cdp.eval(READY).catch(() => false);
    if (ready) break;
    await sleep(200);
  }
  ok(ready, '页面正常就绪（删掉的面板/人设脚本没有把页面 JS 搞崩）');
  const dom = await cdp.eval(`return {
    ns: !!document.getElementById('newSessionDlg'),
    chip: !!document.getElementById('agentChip'),
    ag: !!document.getElementById('agentListDlg'),
    fp: !!document.getElementById('fishPersonaDlg'),
    wp: !!document.getElementById('whalePersonaDlg'),
    setAgentBtn: !!document.getElementById('openAgentPanelFromSettings'),
    settingsLegend: (document.querySelector('#settingsDlg legend') || {}).textContent || '',
  };`);
  ok(!dom.ns && !dom.chip && !dom.ag && !dom.fp && !dom.wp && !dom.setAgentBtn && !/智能体/.test(dom.settingsLegend),
    '界面里没有【智能体】入口/面板、没有人设面板、没有新建挑选弹窗', JSON.stringify(dom));

  const before = await cdp.eval(`return { sid: window.sessionId || '', n: document.querySelectorAll('#sessList .sessRow, #sessions .sessRow, .sessRow').length };`).catch(() => ({}));
  await cdp.eval(`document.getElementById('sessNew').click(); return 1;`);
  let after = null;
  for (let i = 0; i < 80; i++) {
    await sleep(200);
    after = await cdp.eval(`return {
      sid: window.sessionId || '',
      nsOpen: !!(document.getElementById('newSessionDlg') && document.getElementById('newSessionDlg').open),
      title: window.sessionTitle || '',
      rows: document.querySelectorAll('#sessList .sessRow, #sessions .sessRow, .sessRow').length,
    };`).catch(() => null);
    if (after && after.sid && after.sid !== before.sid) break;
  }
  ok(Boolean(after && after.sid && after.sid !== before.sid && !after.nsOpen), '点【新建会话】直接建好并切过去（不弹挑选框）', JSON.stringify(after));
  if (after?.sid) {
    sids.push(after.sid);
    const gr2 = await fetch(BASE + '/api/agents/group?sessionId=' + encodeURIComponent(after.sid)).then((x) => x.json()).catch(() => null);
    const g2 = gr2 && (gr2.agentIds || gr2.groupAgentIds || gr2.members?.map((m) => m.id)) || [];
    ok(g2.includes('xiaoyu') && g2.includes('xiaojing') && g2.length === 2, '点按钮建出的会话默认就是小鱼 + 小鲸', JSON.stringify(g2));
  }

  console.log(`\n删智能体/人设 + 新建直建 + 小鲸记忆独立：${pass} 过 / ${fail} 挂`);
} catch (e) {
  fail++;
  console.log('脚本出错：' + (e && e.stack ? e.stack : e));
} finally {
  try { if (cdp) cdp.close(); } catch {}
  try { if (browser) await browser.close(); } catch {}
  for (const id of sids) {
    try {
      await fetch(BASE + '/api/sessions/delete', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }),
        signal: AbortSignal.timeout(5000),
      });
    } catch {}
  }
}
process.exitCode = fail ? 1 : 0;
