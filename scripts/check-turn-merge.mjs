#!/usr/bin/env node
/**
 * check-turn-merge.mjs — 【同一轮的正文，不许被工具卡切成好几个气泡】
 *
 * 【2026-11-18 主人报·附截图】「她说话断断续续的，像是被工具调用显示截断了一样」
 *
 * 现场（搭建鱼会话，同一个 turnId=tmwlze1d7bhv0）：
 *   assistant「服务端确实做了转名…」 → tool ×2 →
 *   assistant「找到根因了，我再看两处…」 → tool ×4 →
 *   assistant「图没丢，文件一直躺在盘上…」
 * 屏幕上就是三个各自带署名的气泡，中间夹着工具柜子 —— 读起来一顿一顿。
 *
 * 病根：服务端把一轮里「说一句 → 跑工具 → 再说一句」落成多条 assistant 消息
 * （都带同一个 _turn）。前端 buildMerged 的老判据只看「紧挨着的上一条是不是
 * assistant」，中间夹了 tool item 就合不了。
 *
 * 修法：拿 turnId 认亲 —— 同一轮 + 同一个人 + 都非直播 → 后面的正文并进
 * 这一段第一条气泡；工具卡留在原位（它们本来就该显示）。没 turnId 的老数据
 * 退回原判据，行为不变。
 *
 * 这个哨兵直接跑 buildMerged（真算法，不是 grep 源码）：
 *   ① 真实形状：三段正文夹工具卡 → 一个气泡、三段都在、工具卡张数不变
 *   ② 不同轮不合并（轮次号是分段线）
 *   ③ 没轮次号的老数据仍按「紧挨着」合并
 *   ④ 中间隔了小鲸插话（say）不误并
 */
import { makeChecker } from './_harness_util.mjs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const t = makeChecker('同轮正文合并');
const ROOT = path.resolve(import.meta.dirname, '..');
/* items.js 只在函数体里读 window，给个空对象就能在 node 里跑真算法
 * （跟 check-live-items-parity.mjs 同款加载法，不用起浏览器）。 */
globalThis.window = globalThis.window || {};
const itemsMod = await import(pathToFileURL(path.join(ROOT, 'src-ui', 'items.js')).href);
const { buildMerged } = itemsMod;

/** 拼一份 history turns 的快照（跑完态：live=null） */
function snapOf(turns) {
  return {
    sid: '__merge_probe__',
    turns,
    live: null,
    pendingUser: null,
    notes: [],
    windowStart: 0,
  };
}
function bubblesOf(turns) {
  const r = buildMerged(snapOf(turns));
  return {
    all: r.items,
    asst: (r.items || []).filter((x) => x && x.kind === 'assistant'),
    tools: (r.items || []).filter((x) => x && x.kind === 'tool'),
  };
}
const A = (text, turn, who = '小鱼') => ({ role: 'assistant', turn, text, who, ts: 1, tools: [] });
const TOOL = (name) => ({ role: 'assistant', turn: 'SAME', text: '', who: '小鱼', tools: [{ id: 'x' + name, name, ok: true, output: '' }] });

/* ── ① 真实形状：同一轮三段正文 + 中间工具卡 ── */
{
  const r = bubblesOf([
    A('前半句', 'SAME'),
    TOOL('读文件'), TOOL('搜文件'),
    A('中间句', 'SAME'),
    TOOL('跑命令'),
    A('后半句', 'SAME'),
  ]);
  /**
   * 【2026-11-26 改·断言要盯真正的危害，不是盯实现形式】
   *
   * 原来这里断言「只有一个助手 item」，理由是「同一轮的话要连成一段」。
   * 可那条断言有个**假绿**：它只验工具卡**张数**（`r.tools.length === 3`），
   * 注释却写着「它们还留在各自位置」—— 位置从来没验过。
   *
   * 而实测（真算法跑这份数据）旧实现给出的是：
   *     assistant(前半句+中间句+后半句)  tool  tool  tool     ← 三张卡全沉到轮末
   * 这就是主人 2026-11-26 报的「消息堆在一块、中间一张卡都没有、
   * 最底下只有一行『调了 N 次工具』」。
   *
   * 现在改的正是这件事：正文保留各自位置，工具卡回到它们该在的地方，
   * 而视觉上仍然「一个人连着说、只署一次名、段距很小」。
   *
   * 所以断言换成三条**真正的危害**：
   *   ① 工具卡不许沉底 —— 每张卡后面必须还有正文（除非它本来就是最后）
   *   ② 署名只画一次（续接段 roleHidden）
   *   ③ 正文一段不少、一字不重、顺序不变
   */
  const kinds = r.all.map((x) => x.kind).join(',');
  t.ok('工具卡没被沉到轮末（顺序 = 正文/卡交替）',
    kinds === 'assistant,tool,tool,assistant,tool,assistant',
    '实际 ' + kinds);
  t.ok('工具卡一张不少', r.tools.length === 3, '实际 ' + r.tools.length + ' 张');
  t.ok('卡后面还有正文（第一张卡不许直接接轮末）',
    r.all.findIndex((x) => x.kind === 'tool') < r.all.length - 1,
    kinds);
  t.ok('同一轮只画一次署名',
    r.asst.filter((x) => !x.roleHidden).length === 1,
    '画署名的条数：' + r.asst.filter((x) => !x.roleHidden).length);
  t.ok('续接段都标了 cont（不重复挂编辑/回退按钮）',
    r.asst.slice(1).every((x) => x.cont === true),
    JSON.stringify(r.asst.map((x) => !!x.cont)));
  t.ok('三段正文都在、顺序没乱',
    JSON.stringify(r.asst.flatMap((x) => x.bubbles)) === JSON.stringify(['前半句', '中间句', '后半句']),
    JSON.stringify(r.asst.flatMap((x) => x.bubbles)));
}

/* ── ② 不同轮次不合并 ── */
{
  const r = bubblesOf([
    A('第一轮', 'T1'),
    TOOL('读文件'),
    A('第二轮', 'T2'),
  ]);
  t.ok('不同轮次 → 各自一个气泡', r.asst.length === 2, '实际 ' + r.asst.length + ' 个');
  t.ok('正文没串轮',
    JSON.stringify(r.asst.map((x) => x.bubbles[0])) === JSON.stringify(['第一轮', '第二轮']));
}

{
  const r = bubblesOf([A('第一轮', 'T1'), A('第二轮', 'T2')]);
  t.ok('相邻、同署名但明确不同轮次的正文保持独立', r.asst.length === 2);
}

{
  const snap = snapOf([
    { role: 'user', turn: 'T1', text: '本轮开头' },
    A('已经提交的正文', 'T1'),
  ]);
  snap.live = { running: true, turnId: 'T1', items: [] };
  t.ok('同轮空直播清单保留已落盘正文', buildMerged(snap).items.some((x) => x.bubbles?.includes('已经提交的正文')));
  snap.live = { running: true, turnId: 'T1', items: [{ k: 'user', t: '', who: '访客', atts: [{ path: 'C:/example.txt' }] }] };
  const rows = buildMerged(snap).items;
  t.ok('直播接管正文时保留已落盘的开轮用户消息', rows.some((x) => x.kind === 'user' && x.text === '本轮开头'));
  const attachment = rows.find((x) => x.kind === 'mate');
  t.ok('仅附件的身份插话保留署名和附件', attachment?.who === '访客' && attachment.atts[0]?.path === 'C:/example.txt');
  snap.live = { running: false, awaitingHistory: true, turnId: 'T1', items: [{ k: 'text', t: '完整正文' }] };
  const waiting = buildMerged(snap);
  t.ok('已结束但等待历史时保留完整正文，并退出运行态', !waiting.running && waiting.items.some((x) => x.bubbles?.includes('完整正文')));
}

/* ── ③ 没轮次号的老数据：紧挨着仍合并（行为不变） ── */
{
  const r = bubblesOf([
    { role: 'assistant', text: '老正文A', who: '小鱼' },
    { role: 'assistant', text: '老正文B', who: '小鱼' },
  ]);
  /* 【2026-11-26】「不重复挂按钮 + 不重复署名」是硬要求；至于它是「一条 item 两个
   * bubble」还是「两条 item、后一条 cont」，只是实现形式 —— 这里断言行为：
   * 两段都在、顺序对、署名只一次、后一段标了 cont。 */
  t.ok('老数据两段都在、顺序没乱',
    JSON.stringify(r.asst.flatMap((x) => x.bubbles)) === JSON.stringify(['老正文A', '老正文B']),
    JSON.stringify(r.asst.flatMap((x) => x.bubbles)));
  t.ok('老数据也只画一次署名', r.asst.filter((x) => !x.roleHidden).length === 1);
}

/* ── ④ 中间隔了小鲸插话（say）不误并 ── */
{
  const r = bubblesOf([
    A('小鱼前半', 'SAME', '小鱼'),
    { role: 'assistant', text: '小鲸插一句', who: '小鲸', whale: '小鲸', turn: 'SAME' },
    A('小鱼后半', 'SAME', '小鱼'),
  ]);
  const fish = r.asst.filter((x) => x.who === '小鱼');
  t.ok('小鲸插话单独成泡，不并进小鱼的话', r.all.some((x) => x.kind === 'say'),
    '气泡序列：' + r.all.map((x) => x.kind + ':' + (x.who || '')).join(' / '));
  t.ok('小鱼自己的两段都还在、顺序没乱',
    JSON.stringify(fish.flatMap((x) => x.bubbles)) === JSON.stringify(['小鱼前半', '小鱼后半']),
    JSON.stringify(fish.flatMap((x) => x.bubbles)));
  t.ok('小鱼两段只画一次署名', fish.filter((x) => !x.roleHidden).length === 1);
}

/* ── ⑤ 源码护栏：这条逻辑得真在 buildMerged 里，且 bundle 是重新构建过的 ── */
{
  const src = (await import('node:fs')).readFileSync(path.join(ROOT, 'src-ui', 'items.js'), 'utf8');
  const bundle = (await import('node:fs')).readFileSync(path.join(ROOT, 'public', 'ui', 'log.bundle.js'), 'utf8');
  t.ok('源里有「按轮次号认亲」的判据', /lastAsstTurn === turnId/.test(src));
  t.ok('bundle 已重建（也带这段判据）', /lastAsstTurn/.test(bundle) || /turnId/.test(bundle));
}

/* ── ⑤ note 上挂的文件不许被跳过（主人报「刚发的图这一轮结束后就消失」） ── */
{
  /* 上游网关抖动时那一轮被落成一条 note（「抖了，正在重试」），
   * 她真发出去的图挂在 note 的 out 上。老代码在 note 分支直接 return，
   * 文件条目整段跳过 —— 图只在直播时看得见，一换历史视图就没了。 */
  const r = bubblesOf([
    { role: 'user', text: '画一张' },
    { role: 'assistant', note: true, text: '（上游抖了，正在重试）',
      out: [{ path: 'C:/x/a.png', name: 'a.png', kind: 'image' }] },
  ]);
  t.ok('note 本身照画成一行系统提示', r.all.some((x) => x.kind === 'note'));
  t.ok('挂在 note 上的文件也画出来了（图不会「消失」）',
    r.all.filter((x) => x.kind === 'file').length === 1,
    '条目序列：' + r.all.map((x) => x.kind).join(','));
}

/* ── ⑥ 服务端必须把 note 的 out 送去前端（否则 ⑤ 拿到的是空数组） ── */
{
  const srv = (await import('node:fs')).readFileSync(path.join(ROOT, 'src', 'server.mjs'), 'utf8');
  const i = srv.indexOf('if (m.note === true) {');
  const seg = i >= 0 ? srv.slice(i, i + 1600) : '';
  t.ok('publicSession 给 note turn 带上了 out', /out:\s*Array\.isArray\(m\._out\)/.test(seg),
    seg ? seg.slice(0, 160) : '没找到 note turn 的 push（写法变了？）');
}

t.done();
