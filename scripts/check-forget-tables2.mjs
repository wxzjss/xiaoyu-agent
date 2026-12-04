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

/* 「一个会话一个文件 / 目录」那几处也要核指纹：
 * peers 是**信**、tool-out 是**工具原文**、worker-trace 是**子 Agent 日志**。
 * 只记「目标子项存在与否」而不是整棵树 —— tool-out 有 1000+ 文件，
 * 逐个 sha 会把这条门禁拖慢十几秒，而我要防的危害只是「它被删了 / 被清了」。 */
const REAL_SUB = [
  path.join(REAL_STATE, 'peers'),
  path.join(REAL_STATE, 'worker-trace'),
  path.join(REAL_STATE, 'tool-out'),
  path.join(REAL_STATE, 'inbox'),
  path.join(REAL_STATE, 'plan'),
];
function subCount(dir) {
  try { return fs.readdirSync(dir).length; } catch { return -1; }
}
const realSubBefore = REAL_SUB.map(subCount);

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
 * ⑧ 「一个会话一个文件 / 目录」这三处
 *
 * 【为什么单独一段，而不并进上面那几段】
 * 上面清的全是**表**（`x[sessionId] =`），这一段清的是**文件名**。
 * 静态哨兵原来只扫下标赋值，这三处一张都没被看见 —— 实测：
 *   .state/peers         38 个文件 → 38 个死（连清理函数都没有）
 *   .state/worker-trace  17 个目录 → 17 个死
 *   .state/tool-out      32 个目录 → 32 个死 / 1172 个文件 / 36.2MB
 * 所以这段门禁本身就是「哨兵漏掉的那一层」的存在证明。
 * ══════════════════════════════════════════════════════════ */
console.log('\n── ⑧ 按会话命名的文件 / 目录 ──');
{
  const PEER = await import(pathToFileURL(path.join(ROOT, 'src', 'peer.mjs')).href);
  const TEAM = await import(pathToFileURL(path.join(ROOT, 'src', 'team.mjs')).href);
  const T = await import(pathToFileURL(path.join(ROOT, 'src', 'tools.mjs')).href);

  /* ① peer 信箱：给 sessA / sessB 各塞一封，清掉 sessA 之后
   *    sessA 的文件必须没了、sessB 的必须还在、**内容一条不少**。 */
  PEER.postMail({ from: 'sessB', to: 'sessA', text: '给 A 的一封' });
  PEER.postMail({ from: 'sessA', to: 'sessB', text: '给 B 的一封' });
  const peerA = path.join(TMP, '.state', 'peers', 'sessA.jsonl');
  const peerB = path.join(TMP, '.state', 'peers', 'sessB.jsonl');
  ok('⑧造出了 sessA 的信箱文件', fs.existsSync(peerA));
  ok('⑧造出了 sessB 的信箱文件', fs.existsSync(peerB));

  const peerRet = PEER.forgetSessionPeer('sessA');
  ok('⑧forgetSessionPeer 报「清干净了」', peerRet === true, '返回 ' + peerRet);
  ok('⑧sessA 的信箱文件真的没了（不只是函数返回 true）', !fs.existsSync(peerA),
    '仍在=' + fs.existsSync(peerA));
  ok('⑧★ 没误伤 sessB 的信箱', fs.existsSync(peerB));
  ok('⑧★ sessB 的信**一条不少**', PEER.readBox('sessB').length === 1,
    '实际 ' + PEER.readBox('sessB').length + ' 条');

  /* ② 幂等：再清一次不许抛、也不许返回 false */
  let idem = null;
  try { idem = PEER.forgetSessionPeer('sessA'); } catch (e) { idem = 'throw:' + e.message; }
  ok('⑧重复清同一个信箱不报错、仍报「干净」', idem === true, '返回 ' + idem);

  /* ③ 空 id 必须拒绝 —— 空 id 会被 boxPath 洗成 `.jsonl`，
   *    那是**所有会话共用的一个名字**，拿它去删等于乱删。 */
  ok('⑧空 sessionId 被拒（不许删到 `.jsonl` 这种共用名字）', PEER.forgetSessionPeer('') === false);
  /* ④ 非法 id（带路径分隔符）也必须拒，不许「洗一洗就去删」 */
  ok('⑧非法 sessionId 被拒（`../x` 这种不许洗成别的名字去删）',
    PEER.forgetSessionPeer('../x') === false);

  /* ⑤ worker-trace 目录 */
  const wtA = path.join(TMP, '.state', 'worker-trace', 'sessA');
  const wtB = path.join(TMP, '.state', 'worker-trace', 'sessB');
  fs.mkdirSync(wtA, { recursive: true });
  fs.mkdirSync(wtB, { recursive: true });
  fs.writeFileSync(path.join(wtA, 'w1.txt'), 'A 的轨迹', 'utf8');
  fs.writeFileSync(path.join(wtB, 'w1.txt'), 'B 的轨迹', 'utf8');
  const wtRet = TEAM.forgetWorkerTrace('sessA');
  ok('⑧forgetWorkerTrace 报「清干净了」', wtRet === true, '返回 ' + wtRet);
  ok('⑧sessA 的 worker 轨迹目录整个没了', !fs.existsSync(wtA));
  ok('⑧★ 没误伤 sessB 的轨迹目录', fs.existsSync(wtB));
  ok('⑧★ sessB 的轨迹内容没被动过',
    fs.readFileSync(path.join(wtB, 'w1.txt'), 'utf8') === 'B 的轨迹');

  /* ⑥ tool-out 目录 —— 这一段是体积最大的（实测 36.2MB） */
  const toA = path.join(TMP, '.state', 'tool-out', 'sessA');
  const toB = path.join(TMP, '.state', 'tool-out', 'sessB');
  fs.mkdirSync(toA, { recursive: true });
  fs.mkdirSync(toB, { recursive: true });
  /* 故意放多份：说明「清的是整个目录」，不是只删最近一份 */
  for (let i = 0; i < 5; i++) {
    fs.writeFileSync(path.join(toA, '2026-12-0' + i + '-x.txt'), 'A 的原文 ' + i, 'utf8');
  }
  fs.writeFileSync(path.join(toB, 'keep.txt'), 'B 的原文', 'utf8');
  const toRet = T.forgetToolOut('sessA');
  ok('⑧forgetToolOut 报「清干净了」', toRet === true, '返回 ' + toRet);
  ok('⑧sessA 的 tool-out 目录整个没了（5 份原文一起走）', !fs.existsSync(toA));
  ok('⑧★ 没误伤 sessB 的 tool-out 目录', fs.existsSync(toB));
  ok('⑧★ sessB 的原文还在', fs.readFileSync(path.join(toB, 'keep.txt'), 'utf8') === 'B 的原文');

  /* ⑦ 三条都必须是「本来就没有 → 也报 true」，
   *    否则「没东西删」会一直被记成失败，日志上永远有噪声。 */
  ok('⑧本来就没有的信箱也报 true（没东西删不等于删失败）', PEER.forgetSessionPeer('never-existed') === true);
  ok('⑧本来就没有的轨迹目录也报 true', TEAM.forgetWorkerTrace('never-existed') === true);
  ok('⑧本来就没有的 tool-out 目录也报 true', T.forgetToolOut('never-existed') === true);

  /* ⑧b 中途投递信箱（.state/inbox/<sid>.json）—— 这一处是**第五种**情况：
   *     不是「没人清」（peers 那种），而是「有一个 clearInbox 但它不是干这个的」。
   *
   * 【为什么这个比前几处更阴】
   *   `clearInbox` 全库只有 **1 个**调用点：/api/stop（主人点「停止」）。
   *   `purgeStale` 只按「30 分钟」过期。
   *   光看这两条，会觉得「反正会清」—— 实测当天也确实是 **0 个文件**。
   *   但留下的那条缝是：主人一边看她干活一边插了句话 → 立刻点停止（clearInbox 走的是
   *   「停手，清空压着的插话」这条语义）→ 再把会话删掉。这一串不会留下文件；
   *   而「插了话 → 直接删会话 / 关应用 → 30 分钟内重建同 id」就会留下。
   *   这和 MEMORY 第 26 条同一个形状：**有函数、没调用点**。 */
  const INBOX = await import(pathToFileURL(path.join(ROOT, 'src', 'inbox.mjs')).href);
  INBOX.steer('sessA', '我给 A 插的一句话');
  INBOX.steer('sessB', '我给 B 插的一句话');
  const ibA = path.join(TMP, '.state', 'inbox', 'sessA.json');
  const ibB = path.join(TMP, '.state', 'inbox', 'sessB.json');
  ok('⑧b 造出了 sessA 的信箱文件', fs.existsSync(ibA), ibA);
  ok('⑧b 造出了 sessB 的信箱文件', fs.existsSync(ibB));
  const ibRet = INBOX.forgetInbox('sessA');
  ok('⑧b forgetInbox 报「清干净了」', ibRet === true, '返回 ' + ibRet);
  ok('⑧b sessA 的信箱文件真的没了（不只是函数返回 true）', !fs.existsSync(ibA));
  ok('⑧b ★ 没误伤 sessB 的信箱', fs.existsSync(ibB));
  ok('⑧b ★ sessB 那句插话一条不少',
    (INBOX.peekInbox('sessB').steps || []).some((x) => /B 插的一句话/.test(String(x.text))));
  /* 内存那一格也要清 —— 只删文件不清内存，同一个进程里再读写还是会拿到旧的一句 */
  ok('⑧b ★ 内存里那一格也清了（peekInbox 不再是旧内容）',
    !(INBOX.peekInbox('sessA').steps || []).some((x) => /A 插的一句话/.test(String(x.text))));
  let ibIdem = null;
  try { ibIdem = INBOX.forgetInbox('sessA'); } catch (e) { ibIdem = 'throw:' + e.message; }
  ok('⑧b 重复清同一个信箱不报错、仍报「干净」', ibIdem === true, '返回 ' + ibIdem);
  ok('⑧b 本来就没有的信箱也报 true', INBOX.forgetInbox('never-existed') === true);
  ok('⑧b 空 sessionId 被拒（空 id 会被洗成 `default`，那是所有会话共用的名字）',
    INBOX.forgetInbox('') === false);
  /* 反向：插了话却不该被 clearInbox 那条语义混淆 —— 删完再插一句，还得能落盘 */
  INBOX.steer('sessA', '清完之后新插的一句');
  ok('⑧b 清完之后还能接着用（新插的话正常落盘）', fs.existsSync(ibA));

  /* ⑧c 任务清单（.state/plan/）—— 一个 key 最多 **三个**文件，都叫同一个 key：
   *     `<key>.json`（本体）/ `<key>.txt`（给她看的正文）/ `<key>.board.md`（活档案）。
   *     这一处是所有「按会话命名」的地方里**体积最大的**（实测 98 文件 / 38 key 全死 / 10.1MB），
   *     而且它会**直接进提示词** —— 危害不是「盘上多几个文件」，是新会话一开口就顶着
   *     上一个会话没做完的清单接着干。
   *
   *     必须单独测「三份都清」，不能只测 json：只删一份也算「清过了」，
   *     可 txt / board 留着照样会被读出来。 */
  const PLAN = await import(pathToFileURL(path.join(ROOT, 'src', 'plan.mjs')).href);
  const planDir = path.join(TMP, '.state', 'plan');
  /* savePlan 是模块内部的（不导出），所以走**真实入口** planAction 建清单 ——
   * 这条门禁一直这么做（记忆：注入/验证都要走真 API，不许复刻逻辑）。
   * planAction('create') 会顺带写出 .txt 和 .board.md，正好是「最多三个文件」那条路。 */
  PLAN.planAction('sessA', { action: 'create', steps: ['A 的第一步'] });
  PLAN.planAction('sessB', { action: 'create', steps: ['B 的第一步'] });
  ok('⑧c 造出了 sessA 的三份清单文件',
    fs.existsSync(path.join(planDir, 'sessA.json')) &&
    fs.existsSync(path.join(planDir, 'sessA.txt')) &&
    fs.existsSync(path.join(planDir, 'sessA.board.md')));
  const planRet = PLAN.forgetPlan('sessA');
  ok('⑧c forgetPlan 报「清干净了」', planRet === true, '返回 ' + planRet);
  ok('⑧c sessA 的 .json 没了', !fs.existsSync(path.join(planDir, 'sessA.json')));
  ok('⑧c sessA 的 .txt 也没了（只删 json 不算清）',
    !fs.existsSync(path.join(planDir, 'sessA.txt')));
  ok('⑧c sessA 的 .board.md 也没了',
    !fs.existsSync(path.join(planDir, 'sessA.board.md')));
  ok('⑧c ★ 没误伤 sessB 的 .json', fs.existsSync(path.join(planDir, 'sessB.json')));
  ok('⑧c ★ 没误伤 sessB 的 .txt', fs.existsSync(path.join(planDir, 'sessB.txt')));
  /* 比对**步骤**，不比 goal —— planAction('create') 不设 goal（实测 goal 恒为 ''），
   * 拿一个恒空字段去比，等于这条判据永远成立（正是「假绿」的形状）。 */
  const bSteps = (PLAN.loadPlan('sessB').steps || []).map((x) => String(x.text || ''));
  ok('⑧c ★ sessB 的清单步骤一条不少',
    bSteps.length === 1 && bSteps[0] === 'B 的第一步',
    '读到 ' + JSON.stringify(bSteps));
  ok('⑧c 本来就没有的 key 也报 true', PLAN.forgetPlan('never-existed') === true);
  ok('⑧c 空 key 被拒（空 key 会被洗成 `default`，那是所有会话共用的名字）',
    PLAN.forgetPlan('') === false);

  /* ⑧c-2 ★「删不掉」必须报 false，不许跟「本来就没有」混成同一个 true。
   *
   * 【为什么这条必须单独造】上面那条「删后 existsSync 复核」是**不可达的防御**：
   * 实测本机 `unlinkSync` 只有两种表现 —— 正常删掉，或者抛 `EPERM`。
   * 所以那一行永远为假，注入它永远不会红（2026-12-03 实测：改成空操作，82 条全绿）。
   * 真正被守住的只有下面这条：**把目标路径先占成目录**，`unlink` 必然抛 `EPERM`
   * → 走 catch → 必须 return false。这才是「失败了看得出来」的那条路。 */
  const stuckKey = 'stuck-sess';
  PLAN.planAction(stuckKey, { action: 'create', steps: ['这条删不掉'] });
  const stuckJson = path.join(planDir, stuckKey + '.json');
  fs.unlinkSync(stuckJson);
  fs.mkdirSync(stuckJson);            // 占成目录：unlink 必然 EPERM
  let stuckRet = null;
  try { stuckRet = PLAN.forgetPlan(stuckKey); } catch (e) { stuckRet = 'throw:' + e.message; }
  ok('⑧c ★ 删不掉的时候必须报 false（不许把「删失败」记成「干净」）', stuckRet === false,
    '返回 ' + stuckRet);
  ok('⑧c ★ 删不掉的时候那个路径确实还在（不是报 false 但偷偷删了）',
    fs.existsSync(stuckJson));
  /* 收尾：把占位的目录撤掉，别污染后面的用例 */
  fs.rmdirSync(stuckJson);

  /* ⑧d 超窗截断的原文（.state/oversize/，第七种形态）
   *
   * 文件名是 `<id>-<序号>-<时间戳>.txt` —— **id 当前缀、后面两段可变后缀**。
   * 这一处全库没有一行清理代码（实测 4 个文件 / 10.5MB），所以必须单独守。
   * 判据必须带一侧反例：id 是 `sessA`，要造一个 `sessAB-1-...txt` 看看会不会被误伤
   * —— 前缀判据写成 includes 的话就会。 */
  const C = await import(pathToFileURL(path.join(ROOT, 'src', 'compress.mjs')).href);
  const osDir = path.join(TMP, '.state', 'oversize');
  fs.mkdirSync(osDir, { recursive: true });
  const osA1 = path.join(osDir, 'sessA-12-1795000000001.txt');
  const osA2 = path.join(osDir, 'sessA-13-1795000000002.txt');
  const osB1 = path.join(osDir, 'sessB-9-1795000000003.txt');
  /* ★ 陷阱：`sessAB` 以 `sessA` 打头，但**不是** `sessA-`。写成 includes('sessA') 会误删它 */
  const osAB = path.join(osDir, 'sessAB-1-1795000000004.txt');
  for (const [p, t] of [[osA1, 'A 的原文一'], [osA2, 'A 的原文二'], [osB1, 'B 的原文'], [osAB, 'AB 的原文']]) {
    fs.writeFileSync(p, t, 'utf8');
  }
  ok('⑧d 造出了 sessA 的两份超窗原文', fs.existsSync(osA1) && fs.existsSync(osA2));
  const osRet = C.forgetOversize('sessA');
  ok('⑧d forgetOversize 报「清干净了」', osRet === true, '返回 ' + osRet);
  ok('⑧d sessA 的两份原文都离开原地了', !fs.existsSync(osA1) && !fs.existsSync(osA2));
  /* 软删语义：这是主人亲口打的字被截断前的样子，删了就没有第二条路找回来 */
  const osTrash = path.join(osDir, '.trash');
  const osTrashNames = fs.existsSync(osTrash) ? fs.readdirSync(osTrash) : [];
  ok('⑧d ★ 走的是搬进 .trash（不是 unlink —— 主人可能想找回那句话）',
    osTrashNames.some((n) => n.startsWith('sessA-12-')) && osTrashNames.some((n) => n.startsWith('sessA-13-')),
    '在 .trash 里找到 ' + osTrashNames.join(', ').slice(0, 80));
  ok('⑧d ★ 没误伤 sessB 的原文', fs.existsSync(osB1));
  ok('⑧d ★★ `sessAB-*` 不许被误伤（前缀必须是 id + 连字符，不是 id 本身，更不是 includes）',
    fs.existsSync(osAB));
  ok('⑧d 本来就没有的 id 也报 true', C.forgetOversize('never-existed') === true);
  ok('⑧d 空 sessionId 被拒（会被洗成 `unknown`，那是所有会话共用的名字）',
    C.forgetOversize('') === false);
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

  /* ⑧ 段清的是 peers / worker-trace / tool-out —— 这三处**也在主人真实目录里**，
   *    光核四个 .json 不够（那四个文件本来就跟这三处无关，核了也证明不了隔离）。
   *    判据用「子项个数」，任一变化都点名。 */
  const subChanged = [];
  REAL_SUB.forEach((dir, i) => {
    const now = subCount(dir);
    if (now !== realSubBefore[i]) {
      subChanged.push(path.basename(dir) + ': ' + realSubBefore[i] + ' → ' + now);
    }
  });
  ok('⑦主人真实的五个状态目录子项个数一个没变',
    subChanged.length === 0, subChanged.join('; '));
  ok('⑦核到的真实目录不少于 5 个（peers/worker-trace/tool-out/inbox/plan）',
    REAL_SUB.length >= 5, '实际 ' + REAL_SUB.length);
}

console.log('\n' + (fail ? '✗ ' + fail + ' 项没过' : '✓ 全部通过') + '（' + pass + ' 过 / ' + fail + ' 挂）');
if (bad.length) { console.log('\n没过的是：'); bad.forEach((b) => console.log('  · ' + b)); }

try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);
