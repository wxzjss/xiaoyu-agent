/**
 * 【2026-11-19 新增·历史气泡的署名不许被兜成「小鱼」】
 *
 * 主人报：「小白曦会话的历史记录里，小白曦的名字变成了小鱼」。
 *
 * 查下来是两头各错一半：
 *   · 后端 11-17 改对了 —— 消息自己没带 _who 就**如实交 undefined**，
 *     不拿「现在谁当家」去猜当年是谁；
 *   · 前端拿到 undefined 之后兜底写死 '小鱼'（items.js mainAgentName）——
 *     于是小白曦那个会话里 128 条 11-17 之前落盘的老消息，全画成了「小鱼」。
 *
 * 现在的口径：按**本会话自己的主声**兜底，且只在它不是小鱼时才用。
 *   · 小鱼会话：行为一个字不变（交 undefined，前端画小鱼）；
 *   · 绑了自建卡的会话：那些老消息本来就该是她的。
 * 跟 11-11 被否掉的「屋里当前谁排第一」不是一回事 —— 那个是全局状态。
 *
 * 这个检查守三件事：兜底逻辑在、不许退回「故意交 undefined」、
 * 接口真把这个会话的主声交出去。
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log('  [ok]', name, detail); }
  else { fail++; console.log('  [!!]', name, detail); }
};

const src = readFileSync(join(ROOT, 'src', 'server.mjs'), 'utf8');

console.log('历史署名兜底检查');

/* ① 兜底必须真的存在，而且带着「不是小鱼才用」这个限定 */
ok('① 无署名老消息会按「本会话主声」兜底',
  /if \(mainNameOfSession && mainNameOfSession !== '小鱼'\) return mainNameOfSession;/.test(src),
  '');

/* ② 不许退回「故意丢成 undefined」那条老路（那正是这次要修的） */
ok('② 没有退回「void mainNameOfSession; return undefined」',
  !/void mainNameOfSession;\s*\n\s*return undefined;/.test(src),
  '');

/* ③ 接口要把会话主声交出去（前端和排障都要能看见） */
ok('③ publicSession 会交出 mainName',
  /mainName: mainNameOfSession,/.test(src), '');

/* ④ 前端那条写死的兜底还在（小鱼会话靠它，不能顺手删掉） */
const items = readFileSync(join(ROOT, 'src-ui', 'items.js'), 'utf8');
ok('④ 前端的「小鱼」兜底保留（小鱼会话的行为不许变）',
  /function mainAgentName\(\) \{\s*return '小鱼';/.test(items), '');

/* ⑤ 兜底的证据来源必须是「这个会话绑的卡」优先，名单头只是退路。
 *
 * 【为什么专门守这条】第一版这里取的是 `mainAgentId`（屋里名单头）。
 * 「谁在群里排队」和「这个会话用哪张嘴说话」是两件事 —— 前者是 groupBySession，
 * 后者是 bySession（会话列表那颗牌）。于是「绑了小白曦、名单头还是小鱼且没关掉」
 * 的会话，兜底算出来仍是小鱼，等于白改。这一条就是防它再退回去。 */
const block = (src.match(/const mainNameOfSession = \(\(\) => \{[\s\S]*?\n  \}\)\(\);/i) || [''])[0];
const iBind = block.indexOf('sessionAgentId');
const iRoster = block.indexOf('mainAgentId');
ok('⑤ 兜底先看「绑的卡」，没绑定才退回名单头',
  Boolean(block) && iBind >= 0 && iRoster > iBind,
  block ? ('绑定位置=' + iBind + '，名单头位置=' + iRoster) : '没找到 mainNameOfSession 这段');

/* ⑥ 数据侧只做「影响面」统计，不判红：
 *    统计绑卡会话里「名单头和绑定不是同一个人」的个数 —— 这个数字正是 ⑤ 存在的理由。
 *    哪天真要再改口径，先看这个数就知道会波及多少会话。 */
try {
  const dataDir = join(process.env.APPDATA || '', '小鱼Agent', 'data');
  const agPath = join(dataDir, '.state', 'agents.json');
  if (existsSync(agPath)) {
    const ag = JSON.parse(readFileSync(agPath, 'utf8'));
    const by = ag.bySession || {}, grp = ag.groupBySession || {}, en = ag.groupEnabledBySession || {};
    const nameOf = {};
    for (const a of (ag.customs || [])) nameOf[a.id] = a.name;
    nameOf.xiaoyu = '小鱼'; nameOf.xiaojing = '小鲸';
    let bound = 0; const drift = [];
    for (const [sid, card] of Object.entries(by)) {
      if (!card || card === 'xiaoyu' || !nameOf[card]) continue;
      bound++;
      const ids = Array.isArray(grp[sid]) ? grp[sid] : [];
      const onMap = (en[sid] && typeof en[sid] === 'object') ? en[sid] : {};
      const head = ids.filter((id) => onMap[id] !== false)[0];
      if (head && nameOf[head] && nameOf[head] !== nameOf[card]) {
        drift.push(sid + '（名单头「' + nameOf[head] + '」/ 绑定「' + nameOf[card] + '」）');
      }
    }
    ok('⑥ 绑卡会话的清单能读出来（' + bound + ' 个）', bound > 0, '');
    if (drift.length) {
      console.log('  [i] 其中名单头与绑定不一致的 ' + drift.length + ' 个 —— 按绑定走，不判红：'
        + drift.slice(0, 3).join('；'));
    }
  } else {
    ok('⑥ 这台机器没有数据目录，跳过影响面统计', true, '');
  }
} catch (e) {
  ok('⑥ 影响面统计没跑成（不影响产品）', true, String(e && e.message || e).slice(0, 80));
}

console.log('\n历史署名兜底：' + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail ? 1 : 0);
