/**
 * check-csum-bar.mjs — 【1.1.92】守「压缩摘要条上屏 + 旧原文只读入口」。
 *
 * 主人报「小白曦滚轮翻不到以前消息」：1.1.79 删翻原文后，摘要消息在界面上整条
 * 消失，滚轮到顶只剩摘要之后的尾巴。1.1.92 对齐 Codex/Muse 口径补回：
 *   · 服务端 publicSession 把 context+summary 摘要交成 csum turn（剥头注、截断 1500）
 *   · 前端 turnToItems 把 csum 画成折叠条（CsumBar），展开看摘要；
 *   · buildMerged 窗口起点必须罩住最早那条 csum（否则滚轮到顶还看不见）；
 *   · 只读接口 /api/csum-text 按段号分页读 .state/folded/<sid> 旧段原文，
 *     路径白名单（段号在索引内、文件在本会话目录、.txt），绝不恢复进上下文。
 *
 * ① 走真代码 buildMerged（纯函数，Node 直接跑）；
 * ② 服务端走源码段落断言（server.mjs 巨型文件、import 起服务，不执行它），
 *    含与 check-no-folded-restore 的分工：旧五样（旧提示文案/isFoldNote/
 *    旧 folded 三接口/两个工具/存盘）仍不回潮，这里只认新口径在册。
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const R = (p) => readFileSync(join(ROOT, p), 'utf8');
let pass = 0, fail = 0;
const ok = (c, n, extra) => {
  if (c) { pass++; console.log('  ok  ' + n); }
  else { fail++; console.log('FAIL  ' + n + (extra !== undefined ? ' :: ' + String(extra).slice(0, 240) : '')); }
};

/* ── ① 真行为：buildMerged / turnToItems ── */
try {
  global.window = global.window || {};
  const itemsMod = await import(pathToFileURL(join(ROOT, 'src-ui/items.js')).href);
  const snap = (turns) => ({ sid: 'csum-test-sid', turns, live: null, pendingUser: [], notes: [], windowStart: 0 });

  /* 摘要条在画面最前面（小白曦的真实形状：csum 第一条，后面是摘要后的尾巴约 15 条） */
  const tail = [];
  for (let i = 0; i < 7; i++) {
    tail.push({ role: 'user', text: '尾巴主人话 ' + i, rewindId: 2 + i * 2 });
    tail.push({ role: 'assistant', text: '尾巴回复 ' + i, rewindId: 3 + i * 2 });
  }
  const r1 = itemsMod.buildMerged(snap([
    { role: 'user', csum: true, seg: 'seg-2-9a347df544', text: '【早期对话摘要 · 原文已压缩】\n目标\n修前端', rewindId: 1 },
    ...tail,
  ]));
  const c1 = (r1.items || []).filter((x) => x.kind === 'csum');
  ok(c1.length === 1, 'csum turn 画出一条折叠条', JSON.stringify((r1.items || []).map((x) => x.kind)));
  ok(c1.length === 1 && c1[0].seg === 'seg-2-9a347df544', '折叠条带着段号（原文入口要用）', c1[0] && c1[0].seg);
  ok((r1.items || [])[0] && (r1.items || [])[0].kind === 'csum', '折叠条在画面第一行（滚轮到顶看得见）', (r1.items || [])[0] && (r1.items || [])[0].kind);

  /* 空摘要（没字也没段号）不占位——防空行复发（note 那条老坑的同款） */
  const r2 = itemsMod.buildMerged(snap([
    { role: 'user', csum: true, seg: '', text: '', rewindId: 0 },
    { role: 'user', text: '真话', rewindId: 1 },
  ]));
  ok((r2.items || []).filter((x) => x.kind === 'csum').length === 0, '空 csum 不占位');

  /* 普通 _sysNote / context 仍整条不上屏（口径不动：程序代递话一个字不上屏） */
  const r3 = itemsMod.buildMerged(snap([
    { role: 'user', sysNote: true, text: '同机伙伴递的话', rewindId: 0 },
    { role: 'user', text: '主人真话', rewindId: 1 },
    { role: 'assistant', text: '收到啦', rewindId: 2 },
  ]));
  const kinds3 = (r3.items || []).map((x) => x.kind);
  ok(!kinds3.includes('csum') && (r3.items || []).every((x) => String(x.text || '').indexOf('同机伙伴') < 0
    || x.kind === 'note'), '_sysNote 仍不上屏（不冒充主人）', JSON.stringify(kinds3));

  /* 【2026-12-30】存档路径防御层：万一 _sysNote assistant 混进 archived turn 交到前端，
   * 画法分支也必须整条跳过（主闸在服务端 publicSession /api/csum-turns，这里是双保险） */
  const r3b = itemsMod.buildMerged(snap([
    { role: 'user', text: '存档里主人真话', archived: true, segId: 'seg-2-abcdef0123', segLocal: 0, rewindId: 9 },
    { role: 'assistant', sysNote: true, text: '（主人把这一轮停掉了，活停在这儿，没做完。）', archived: true, segId: 'seg-2-abcdef0123', segLocal: 1, rewindId: 10 },
  ]));
  ok(!(r3b.items || []).some((x) => String(x.text || '').includes('主人把这一轮停掉了')),
    '存档里的停止注记不上屏（archived 分支防御）', JSON.stringify((r3b.items || []).map((x) => x.kind)));

  /* 窗口钳位：长会话里 csum 在很前面、但总数在 120 上限内 → 起点必须拉到 csum */
  const many = [{ role: 'user', csum: true, seg: 'seg-2-abcdef0123', text: '【早期对话摘要】长会话摘要', rewindId: 1 }];
  for (let i = 0; i < 40; i++) {
    many.push({ role: 'user', text: '第' + i + '问', rewindId: 2 + i * 2 });
    many.push({ role: 'assistant', text: '第' + i + '答', rewindId: 3 + i * 2 });
  }
  const r4 = itemsMod.buildMerged(snap(many));
  const c4 = (r4.items || []).filter((x) => x.kind === 'csum');
  ok(c4.length === 1, '长会话（81 turn）窗口仍罩住 csum 条', 'items=' + (r4.items || []).length);

  /* 超限不崩：300 条时只断言不抛错、条目非空（120 硬上限可以把 csum 顶出去，
   * 那种超长会话靠手动「往前看」补——本哨兵不替主人定那条口径） */
  const huge = [{ role: 'user', csum: true, seg: 'seg-2-abcdef0123', text: '【早期对话摘要】', rewindId: 1 }];
  for (let i = 0; i < 150; i++) {
    huge.push({ role: 'user', text: '问' + i, rewindId: 2 + i * 2 });
    huge.push({ role: 'assistant', text: '答' + i, rewindId: 3 + i * 2 });
  }
  const r5 = itemsMod.buildMerged(snap(huge));
  ok((r5.items || []).length > 0, '超长会话（301 turn）不崩、画面非空');
} catch (e) {
  fail++;
  console.log('FAIL  buildMerged 行为段抛错 :: ' + String((e && e.stack) || e).slice(0, 400));
}

/* ── ② 服务端源码段：publicSession 交 csum + 只读接口 ── */
const server = R('src/server.mjs');
const cs = server.indexOf("m.summary === true && m.context === true");
ok(cs >= 0, 'publicSession 认 context+summary 双标记交 csum');
const csSeg = server.slice(Math.max(0, cs - 200), cs + 1600);
ok(csSeg.includes('csum: true') && csSeg.includes("seg: _seg"), 'csum turn 带段号字段');
ok(csSeg.includes('1500'), '摘要正文截断 1500 字给界面');
ok(server.includes("url.pathname === '/api/csum-text'"), '只读接口 /api/csum-text 在册');
const apiSeg = server.slice(server.indexOf("'/api/csum-text'"), server.indexOf("'/api/csum-text'") + 2600);
ok(apiSeg.includes('index.json') && apiSeg.includes('!abs.startsWith(dir)') && apiSeg.includes("endsWith('.txt')"),
  'csum-text 路径白名单：索引查段 + 本目录 + .txt');
ok(!/restore/.test(apiSeg), 'csum-text 只读（无 restore 字样、不恢复进上下文）');

/* CsumBar 组件在册且调新接口 */
const bar = R('src-ui/CsumBar.jsx');
ok(bar.includes('/api/csum-text') && bar.includes('看原文'), 'CsumBar 调 /api/csum-text 分页看原文');

/* ── ③ 与 check-no-folded-restore 的分工：旧五样不许回潮（引用其判据复核一遍关键两条） ── */
ok(!server.includes("text: '上下文已压缩（"), '旧压缩提示文案仍不回潮');
ok(!server.includes("url.pathname === '/api/folded'"), '/api/folded 旧接口仍不回潮');

console.log('\n' + pass + ' 过 / ' + fail + ' 败');
process.exit(fail ? 1 : 0);
