import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * check-forget-tables2.mjs —— 【第三批「按会话存、只增不减」的表，删会话要真能抹掉】
 *
 * 2026-12-03 量出来的死键（同一台机器，53 个活会话）：
 *   · `.state/agents.json → bySession`       **2061 键 / 2056 死（99.8%）**
 *   · `.state/agents.json → groupBySession`  **7204 键 / 7173 死（99.6%）**
 *   · `.state/identity.json → bySession`     53 键 / 29 死（54.7%）
 *   · `.state/spectator.json → on`
 *   · `.state/goals.json`
 *
 * 为什么这批比前面几批更该单独一条门禁：
 *   · `agents.bySession` 决定**这个会话由哪个智能体说话** —— 串了就是新会话
 *     顶着别人绑的自定义角色开口说第一句；
 *   · `agents.groupBySession` 决定**群聊里还有谁在场** —— 串了就是凭空多挤进来
 *     几个人，主人根本没请，而且她们会看到这个会话的往来；
 *   · `identity.bySession` 决定**现在是谁在说话**，而 `isOwnerIdentity`
 *     就是靠它判权限的 —— 串了意味着**主人喊安全词她不理**，界面上只有一个
 *     身份小标签不对，其它一切正常。
 *
 * 四条红线：
 *   ① 四个清理函数必须真能抹掉**指定的那一格**
 *   ② **绝不许误伤旁边的格**（这是最容易写错的地方：浅拷贝漏一次就全清）
 *   ③ 清完要回到**各自的默认值**（agents 回小鱼、identity 回主人、旁观者空名单）
 *   ④ 清理不许动**全局字段**（identity.current / agents.customs 是「新会话默认继承谁」，
 *      属于另一条语义，删一个会话不该影响它们）
 *
 * 另加：⑤ 隔离自证 + 真实目录指纹 ⑥ 原子写（不许留半截 JSON）
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');

let pass = 0;
let fail = 0;
const bad = [];
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log('  ✓ ' + name + (detail ? '  （' + detail + '）' : '')); }
  else { fail++; bad.push(name + (detail ? ' —— ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' —— ' + detail : '')); }
}

/* ── ⓪ 隔离自证：不认 MINI_AGENT_DATA 就当场停 ── */
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'check-forget2-'));
process.env.MINI_AGENT_DATA = TMP;
const { config } = await import(pathToFileURL(path.join(ROOT, 'src', 'config.mjs')).href);
const isolated = path.resolve(config.dataDir) === path.resolve(TMP);
console.log('\n── ⓪ 隔离自证 ──');
ok('⓪config.dataDir 指向临时目录（MINI_AGENT_DATA 生效）', isolated, config.dataDir);
if (!isolated) {
  console.log('  !!! 隔离没生效，立刻停机：再往下跑就会往主人真实目录写垃圾 !!!');
  fs.rmSync(TMP, { recursive: true, force: true });
  process.exit(2);
}
const STATE = path.join(TMP, '.state');
const S = (...p) => path.join(STATE, ...p);

/* ── 真实目录指纹（只记这几个文件，跑完必须一字不变） ── */
const REAL_STATE = path.join(process.env.APPDATA || '', '小鱼Agent', 'data', '.state');
function sha(file) {
  try { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); } catch { return 'MISSING'; }
}
const REAL_FILES = ['agents.json', 'identity.json', 'spectator.json', 'goals.json'];
const realBefore = {};
for (const f of REAL_FILES) realBefore[f] = sha(path.join(REAL_STATE, f));

const A = await import(pathToFileURL(path.join(ROOT, 'src', 'agents.mjs')).href);
const I = await import(pathToFileURL(path.join(ROOT, 'src', 'identity.mjs')).href);
const SP = await import(pathToFileURL(path.join(ROOT, 'src', 'spectator.mjs')).href);
const B = await import(pathToFileURL(path.join(ROOT, 'src', 'borrowed-tools.mjs')).href);

console.log('\n── ① 四个清理接口都在 ──');
for (const [mod, name, fn] of [
  ['agents.mjs', 'forgetAgentSession', A.forgetAgentSession],
  ['identity.mjs', 'forgetIdentitySession', I.forgetIdentitySession],
  ['spectator.mjs', 'forgetSpectatorSession', SP.forgetSpectatorSession],
  ['borrowed-tools.mjs', 'forgetGoalSession', B.forgetGoalSession],
]) ok('①' + mod + ' 导出 ' + name, typeof fn === 'function');
if (fail) { console.log('\n接口都不在，后面没法测'); fs.rmSync(TMP, { recursive: true, force: true }); process.exit(1); }

/* ══════════════════════════════════════════════════════════
 * ② agents：bySession（谁在说话）+ groupBySession（屋里还有谁）
 * ══════════════════════════════════════════════════════════ */
console.log('\n── ② agents：谁在说话 / 屋里还有谁 ──');
{
  fs.mkdirSync(S(), { recursive: true });
  /* 造两个自定义智能体，绑到两个会话上 */
  const a1 = A.addAgent({ name: '测试甲', desc: 'd' });
  const a2 = A.addAgent({ name: '测试乙', desc: 'd' });
  const id1 = a1 && (a1.id || (a1.agent && a1.agent.id));
  const id2 = a2 && (a2.id || (a2.agent && a2.agent.id));
  ok('②测试用的两个智能体建出来了', Boolean(id1 && id2), 'id1=' + id1 + ' id2=' + id2);

  A.setSessionAgent('sessA', id1);
  A.setSessionAgent('sessB', id2);
  A.setSessionGroup('sessA', ['xiaojing']);
  A.setSessionGroup('sessB', ['xiaojing']);
  /* 【2026-12-03 加】还要覆盖这两张容易被漏掉的表：
   * groupEnabledBySession（群聊里谁能说话，实测 45 键 36 死）
   * allowedBySession（选人说话的名单） */
  A.setGroupMemberEnabled('xiaojing', 'sessA', false);
  A.setGroupMemberEnabled('xiaojing', 'sessB', false);
  A.setAllowedSpeakers('sessA', ['xiaojing']);

  /* 清 sessA */
  A.forgetAgentSession('sessA');

  const map = fs.existsSync(S('agents.json')) ? JSON.parse(fs.readFileSync(S('agents.json'), 'utf8')) : {};
  ok('②sessA 的「谁在说话」被抹掉了',
    !map.bySession || !Object.prototype.hasOwnProperty.call(map.bySession, 'sessA'),
    JSON.stringify(map.bySession || {}));
  ok('②sessA 的「屋里还有谁」被抹掉了',
    !map.groupBySession || !Object.prototype.hasOwnProperty.call(map.groupBySession, 'sessA'),
    JSON.stringify(map.groupBySession || {}));
  /* ★ 这两条是「第一版只清了两张表」的护栏：
   * 漏掉 groupEnabledBySession 的后果是**新会话里某几张卡一上来就不能说话** ——
   * 主人点开会奇怪「她怎么不理我」，界面上看不出是谁关的。 */
  ok('②★ sessA 的「群聊里谁能说话」也被抹掉了（第一版就漏了这张）',
    !map.groupEnabledBySession || !Object.prototype.hasOwnProperty.call(map.groupEnabledBySession, 'sessA'),
    JSON.stringify(map.groupEnabledBySession || {}));
  ok('②★ sessA 的「选人说话的名单」也被抹掉了',
    !map.allowedBySession || !Object.prototype.hasOwnProperty.call(map.allowedBySession, 'sessA'),
    JSON.stringify(map.allowedBySession || {}));
  ok('②★ 没误伤 sessB（最容易写错的地方）',
    (map.bySession || {}).sessB === id2 && Array.isArray((map.groupBySession || {}).sessB),
    'bySession.sessB=' + (map.bySession || {}).sessB);
  ok('②★ sessB 的「谁能说话」也没被误伤',
    Boolean((map.groupEnabledBySession || {}).sessB),
    JSON.stringify(map.groupEnabledBySession || {}));
  ok('②★ 没动 customs（删会话不该删掉智能体本身）',
    Array.isArray(map.customs) && map.customs.length === 2,
    'customs 长度=' + (map.customs || []).length);
  ok('②清完之后读回来是「没绑」= 回落到小鱼',
    A.sessionAgentId('sessA') === '', 'sessionAgentId=' + A.sessionAgentId('sessA'));

  /* 幂等：再清一次不许出事、不许把别处弄坏 */
  let again = null;
  try { again = A.forgetAgentSession('sessA'); } catch (e) { again = 'THREW ' + e.message; }
  ok('②重复清同一个会话不报错（幂等）', again !== null && String(again).indexOf('THREW') !== 0, String(again));
  ok('②重复清之后 sessB 还在', A.sessionAgentId('sessB') === id2, A.sessionAgentId('sessB'));
  ok('②空 sessionId 不许清任何东西', A.forgetAgentSession('') === false);
}

/* ══════════════════════════════════════════════════════════
 * ③ identity：bySession（这个人是谁在说话，管着安全词权限）
 * ══════════════════════════════════════════════════════════ */
console.log('\n── ③ identity：谁在说话（安全词权限） ──');
{
  /* 造一个「主人切到小鱼」的会话 + 一个正常的会话 */
  I.setIdentity('fish', 'sessA');
  I.setIdentity('whale', 'sessB');
  ok('③前置：sessA 此刻不是主人（安全词会失效）', I.isOwnerIdentity(null, 'sessA') === false,
    'identity=' + I.currentIdentityId('sessA'));

  const stBefore = JSON.parse(fs.readFileSync(S('identity.json'), 'utf8'));
  const currentBefore = stBefore.current;

  I.forgetIdentitySession('sessA');
  const st = JSON.parse(fs.readFileSync(S('identity.json'), 'utf8'));
  ok('③sessA 那一格被抹掉了',
    !st.bySession || !Object.prototype.hasOwnProperty.call(st.bySession, 'sessA'));
  ok('③★ 清完回落到主人（权限恢复）', I.isOwnerIdentity(null, 'sessA') === true,
    'identity=' + I.currentIdentityId('sessA'));
  ok('③★ 没误伤 sessB', (st.bySession || {}).sessB === 'whale',
    'bySession.sessB=' + (st.bySession || {}).sessB);
  ok('③★ 没动全局 current（那是「新会话默认继承谁」，另一条语义）',
    st.current === currentBefore, currentBefore + ' → ' + st.current);
  ok('③没删掉自定义身份 / 没动 customs',
    Array.isArray(st.customs) && st.customs.length === (stBefore.customs || []).length);
  ok('③空 sessionId 不许清', I.forgetIdentitySession('') === false);
}

/* ══════════════════════════════════════════════════════════
 * ④ spectator：旁观者名单
 * ══════════════════════════════════════════════════════════ */
console.log('\n── ④ spectator：旁观者名单 ──');
{
  SP.setSpectators('sessA', ['甲', '乙']);
  SP.setSpectators('sessB', ['丙']);
  ok('④前置：sessA 有两个旁观者', SP.spectatorsOf('sessA').length === 2,
    JSON.stringify(SP.spectatorsOf('sessA')));

  const r = SP.forgetSpectatorSession('sessA');
  ok('④清掉返回 ok', r && r.ok === true, JSON.stringify(r));
  ok('④sessA 的旁观者没了（回到默认 = 关闭）', SP.spectatorsOf('sessA').length === 0,
    JSON.stringify(SP.spectatorsOf('sessA')));
  ok('④★ 没误伤 sessB', JSON.stringify(SP.spectatorsOf('sessB')) === '["丙"]',
    JSON.stringify(SP.spectatorsOf('sessB')));
  ok('④isSpectator 对已清会话返回 false', SP.isSpectator('sessA', '甲') === false);
  ok('④重复清不报错', SP.forgetSpectatorSession('sessA').ok === true);
  ok('④空 sessionId 被拒', SP.forgetSpectatorSession('').ok === false);
}

/* ══════════════════════════════════════════════════════════
 * ⑤ goals：常驻目标
 * ══════════════════════════════════════════════════════════ */
console.log('\n── ⑤ goals：常驻目标 ──');
{
  /* goalSet 在 borrowed-tools.mjs 里不是导出的，只能走它自己的写盘形状：
   * 这里直接造文件，验 forgetGoalSession 真能抹掉那一格。
   * 造完再走真函数清 —— 不清就只是「我删了个 json」，什么都没证明。 */
  fs.writeFileSync(S('goals.json'), JSON.stringify({
    sessA: { text: '一串没做完的目标', history: [], done: false, updatedAt: Date.now() },
    sessB: { text: '另一个目标', history: [], done: false, updatedAt: Date.now() },
  }, null, 2), 'utf8');

  ok('⑤前置：sessA 有目标', JSON.parse(fs.readFileSync(S('goals.json'), 'utf8')).sessA.text.length > 0);

  B.forgetGoalSession('sessA');
  const g = JSON.parse(fs.readFileSync(S('goals.json'), 'utf8'));
  ok('⑤sessA 的目标被抹掉了', !Object.prototype.hasOwnProperty.call(g, 'sessA'), JSON.stringify(Object.keys(g)));
  ok('⑤★ 没误伤 sessB', g.sessB && g.sessB.text === '另一个目标');
  ok('⑤重复清不报错', B.forgetGoalSession('sessA') === true);
  ok('⑤空 sessionId 被拒', B.forgetGoalSession('') === false);
}

/* ══════════════════════════════════════════════════════════
 * ⑥ 原子写：不许留半截 JSON（写盘途中被杀也要能读回旧内容）
 * ══════════════════════════════════════════════════════════ */
console.log('\n── ⑥ 原子写 / 不留半截 JSON ──');
{
  const before = fs.readFileSync(S('identity.json'), 'utf8');
  const parseBefore = JSON.parse(before);
  /* 把 tmp 目标占成目录，逼 rename 必然失败 */
  const tmpDir = S('identity.json.tmp');
  let touched = false;
  try {
    fs.mkdirSync(tmpDir, { recursive: true });
    touched = true;
  } catch {}
  let threw = false;
  try { I.forgetIdentitySession('sessB'); } catch { threw = true; }
  /* 无论抛不抛，原文件都必须是**完整的旧 JSON** —— 不许变成半截 */
  let stillOk = false;
  let sameAsBefore = false;
  try {
    const now = fs.readFileSync(S('identity.json'), 'utf8');
    JSON.parse(now);                    // 能解析 = 不是半截
    stillOk = true;
    sameAsBefore = now === before;      // 写失败就不该动原文
  } catch {}
  if (touched) { try { fs.rmdirSync(tmpDir); } catch {} }
  ok('⑥写盘失败时原文件仍是可解析的完整 JSON（不是半截）', stillOk);
  ok('⑥写盘失败时原文件内容一个字没变', sameAsBefore,
    '抛错=' + threw);
}

/* ══════════════════════════════════════════════════════════
 * ⑦ 真实目录一个字节都没被碰
 * ══════════════════════════════════════════════════════════ */
console.log('\n── ⑦ 隔离核对（主人真实数据目录） ──');
{
  const changed = [];
  for (const f of REAL_FILES) {
    const now = sha(path.join(REAL_STATE, f));
    if (now !== realBefore[f]) changed.push(f + ': ' + realBefore[f].slice(0, 8) + ' → ' + now.slice(0, 8));
  }
  ok('⑦主人真实的四个状态文件一字未改', changed.length === 0, changed.join('; '));
}

console.log('\n' + (fail ? '✗ ' + fail + ' 项没过' : '✓ 全部通过') + '（' + pass + ' 过 / ' + fail + ' 挂）');
if (bad.length) { console.log('\n没过的是：'); bad.forEach((b) => console.log('  · ' + b)); }

try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);
