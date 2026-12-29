/**
 * 门禁：身份借用与「屋里的人」启用互斥（2026-12-29 主人修订）
 *
 * 主人原话：「【屋里的人】里某个智能体未启用时，可以用该智能体身份说话，
 * 且在用这个智能体身份过程中无法在【屋里的人】启用该智能体」。
 *
 * 钉死三条（2026-11-14 双向互斥的修订版）：
 *   ① 已启用的智能体 → 不许切她的身份（启用着 + 主人扮她 = 屏幕全是她）；
 *   ② 未启用的智能体 → 可以切她的身份说话（借身份）；
 *   ③ 借用期间 → 在屋里不许启用她（toggle 拒绝、加入屋里拒绝），前端牌子锁态。
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const t = makeChecker('身份借用与屋里启用互斥');

const serverSrc = readFileSync(join(ROOT, 'src', 'server.mjs'), 'utf8');
const feSrc = readFileSync(join(ROOT, 'public', 'index.html'), 'utf8');

/* ── ① 服务端源码层 ─────────────────────────────────────────── */

t.ok('identityBlockedByGroup 只认启用着的（mateSwitchOn 门）',
  /if \(on\) return agName \|\| aid;/.test(serverSrc));
t.ok('identity/set 拒绝文案改口径（先关掉TA）',
  /先关掉 TA（或换个别的人）/.test(serverSrc));
t.ok('agentBlockedByIdentity 还在（借用期锁启用的判据）',
  /function agentBlockedByIdentity\(agentId, sid\)/.test(serverSrc));
t.ok('toggle 开启时查 agentBlockedByIdentity 并拒绝',
  /启用某个智能体时，如果当前身份就是 TA/.test(serverSrc));
t.ok('加入屋里时查 agentBlockedByIdentity 并拒绝',
  /当前身份就是其中某个智能体 → 不许把 TA 加进屋里/.test(serverSrc));

/* ── ② 行为层：把 identityBlockedByGroup / agentBlockedByIdentity 抽出来真跑 ──
 *
 * 抽取策略：两个函数只依赖 listIdentities/getAgent/groupAgentIds/IDENTITY_AGENT_ALIAS/
 * mateSwitchOn/currentIdentity。用 Function 注入假实现，喂四种局面：
 *   A 启用着 + 切她身份 → 挡（①）
 *   B 未启用 + 切她身份 → 放行（②）
 *   C 当前身份是她 + 启用她 → 挡（③，agentBlockedByIdentity）
 *   D 当前身份非她 + 启用她 → 放行
 * 抽不到就直接判红（防「抽不出来就是空转」）。 */
{
  const grab = (name) => {
    const start = serverSrc.indexOf('function ' + name + '(');
    if (start < 0) return null;
    // 从函数开头数花括号配平，取完整函数体
    let depth = 0, i = serverSrc.indexOf('{', start);
    const bodyStart = i;
    for (; i < serverSrc.length; i++) {
      if (serverSrc[i] === '{') depth++;
      else if (serverSrc[i] === '}') { depth--; if (depth === 0) break; }
    }
    if (depth !== 0) return null;
    return serverSrc.slice(start, i + 1);
  };
  const fnBlocked = grab('identityBlockedByGroup');
  const fnAgent = grab('agentBlockedByIdentity');
  t.ok('两个判定函数能真的抽出来跑', Boolean(fnBlocked && fnAgent),
    'server.mjs 里判定函数结构变了，门禁抽不出来');

  if (fnBlocked && fnAgent) {
    const ALIAS_SRC = (serverSrc.match(/const IDENTITY_AGENT_ALIAS = \{[^}]*\};/) || [''])[0];
    const make = (world) => new Function(
      'listIdentities', 'getAgent', 'groupAgentIds', 'mateSwitchOn', 'currentIdentity',
      'const IDENTITY_AGENT_ALIAS = { fish: "xiaoyu", whale: "xiaojing" };\n'
      + fnBlocked + '\n' + fnAgent + '\n'
      + 'return { identityBlockedByGroup, agentBlockedByIdentity };',
    )(
      () => world.identities,
      (id) => world.agents[id] || null,
      () => world.groupIds,
      (id) => world.onMap[id] !== false,
      () => world.identity,
    );
    const base = {
      identities: [{ id: 'whale', name: '小鲸' }, { id: 'owner', name: '主人' }],
      agents: { xiaojing: { name: '小鲸' }, xiaoyu: { name: '小鱼' } },
      groupIds: ['xiaoyu', 'xiaojing'],
      onMap: { xiaoyu: true, xiaojing: true },
      identity: { id: 'owner', name: '主人' },
    };
    /* A 启用着 → 挡 */
    let w = structuredClone(base);
    t.ok('A 已启用小鲸 → 切小鲸身份被挡', make(w).identityBlockedByGroup('whale', 's1') === '小鲸');
    /* B 未启用 → 放行 */
    w = structuredClone(base); w.onMap.xiaojing = false;
    t.ok('B 未启用小鲸 → 切小鲸身份放行（借身份）', make(w).identityBlockedByGroup('whale', 's1') === null);
    /* B2 名字命中、未启用 → 放行 */
    w = structuredClone(base); w.onMap.xiaojing = false;
    w.identities = [{ id: 'custom1', name: '小鲸' }, { id: 'owner', name: '主人' }];
    t.ok('B2 按名命中的未启用智能体 → 切身份放行', make(w).identityBlockedByGroup('custom1', 's1') === null);
    /* A2 名字命中、启用着 → 挡 */
    w = structuredClone(base);
    w.identities = [{ id: 'custom1', name: '小鲸' }, { id: 'owner', name: '主人' }];
    t.ok('A2 按名命中的启用智能体 → 切身份被挡', make(w).identityBlockedByGroup('custom1', 's1') === '小鲸');
    /* C 借用期启用她 → 挡 */
    w = structuredClone(base); w.identity = { id: 'whale', name: '小鲸' };
    t.ok('C 当前是小鲸身份 → 启用小鲸被挡', make(w).agentBlockedByIdentity('xiaojing', 's1') === '小鲸');
    /* D 身份非她 → 启用别人放行 */
    w = structuredClone(base); w.identity = { id: 'whale', name: '小鲸' };
    t.ok('D 当前是小鲸身份 → 启用小鱼放行', make(w).agentBlockedByIdentity('xiaoyu', 's1') === null);
    /* E 在屋里但身份是别的启用者 → 切主人身份不挡 */
    w = structuredClone(base);
    t.ok('E 切回主人身份不被挡', make(w).identityBlockedByGroup('owner', 's1') === null);
  }
}

/* ── ③ 前端源码层：锁态牌 ───────────────────────────────────── */

t.ok('前端牌子有锁定类名', /\.whoBtn\.lockedByIdentity/.test(feSrc));
t.ok('前端 refreshWhoRail 取当前身份', /curIdentityName/.test(feSrc) && /\/api\/identity\?sessionId=/.test(feSrc));
t.ok('前端锁定态点了不开、只提示原因', /lockedByIdentity.*\n[\s\S]{0,400}不能把 TA 启用到屋里/.test(feSrc) || /借用期间不能在屋里启用她/.test(feSrc));

t.done();
