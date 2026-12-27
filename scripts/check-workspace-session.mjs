import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * 工作区按会话分守卫（2026-11-18）
 *
 * 【主人要求】「工作区不应该是按会话分的吗？为什么所有工作区都在同一个文件夹下？」
 *
 * 这条钉三件事：
 *   ① 每个会话算出来的目录**确实不一样**，而且在自己那个下面；
 *   ② 拿不到合法会话 id 时**退回共享区** —— 宁可退回老行为，也不能因为一个坏 id
 *      让她整轮写不了文件；
 *   ③ 老文件不会「消失」：共享区照样读写放行，但**别人的会话目录**要挡住。
 *
 * 前三节测纯函数（临时目录，不碰真实数据），最后一节是源码护栏 ——
 * 光有纯函数没用，得确认那几个真跑的地方（工具沙箱 / 回退快照 / 预览 / 提示词）
 * 都换了口，别只改了一半。
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');

let pass = 0;
let fail = 0;
const bad = [];
const ok = (cond, name, extra) => {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name + (extra ? ' —— ' + extra : '')); console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
};

/* 隔离：绝不能碰主人真实的 workspace。config.mjs 一旦被 import 就定了值，
 * 所以环境变量必须在 import 之前设好。 */
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-ws-'));
process.env.MINI_AGENT_DATA = TMP;
process.env.WORKSPACE = path.join(TMP, 'workspace');
process.env.WORKSPACE_PER_SESSION = '';

const ws = await import(pathToFileURL(path.join(ROOT, 'src', 'workspace.mjs')).href);

console.log('一、每个会话一个目录，彼此不撞');
{
  const shared = ws.sharedWorkspace();
  ok(typeof shared === 'string' && path.isAbsolute(shared), '共享区是个绝对路径', shared);

  const a = ws.workspaceFor('sess-aaa');
  const b = ws.workspaceFor('sess-bbb');
  ok(a !== b, '两个会话算出两个不同目录');
  ok(a.startsWith(shared) && b.startsWith(shared), '都在共享区底下（不散到别处去）');
  ok(a.includes('sessions') && a.includes('sess-aaa'), '目录里带着自己的会话 id', a);
  ok(fs.existsSync(a) && fs.existsSync(b), '目录是真建出来了（不只是拼了个字符串）');
  ok(ws.workspaceFor('sess-aaa') === a, '同一个会话两次算出来是同一个目录（幂等）');
}

console.log('\n二、坏 id / 关开关 → 退回共享区（不许抛、不许乱建）');
{
  const shared = ws.sharedWorkspace();
  const bads = ['', '   ', null, undefined, '../..', 'a/../b', 'a\\b', 'x'.repeat(100), '有汉字'];
  let allBack = true;
  for (const v of bads) {
    try {
      const got = ws.workspaceFor(v);
      if (got !== shared) { allBack = false; console.log('    ✗ ' + JSON.stringify(v) + ' → ' + got); }
    } catch (e) {
      allBack = false;
      console.log('    ✗ ' + JSON.stringify(v) + ' 抛了：' + e.message);
    }
  }
  ok(allBack, '九种坏 id 一律退回共享区，且不抛');
  let stray = [];
  try { stray = fs.readdirSync(path.join(shared, 'sessions')).filter((d) => !/^[A-Za-z0-9_-]{1,64}$/.test(d)); } catch {}
  ok(stray.length === 0, 'sessions/ 下没被坏 id 建出怪目录', stray.join(','));

  /* 同一个进程里改环境变量 → 立刻生效（守护脚本/出问题时能热退回去） */
  const before = ws.workspaceFor('sess-ccc');
  process.env.WORKSPACE_PER_SESSION = '0';
  const off = ws.workspaceFor('sess-ccc');
  process.env.WORKSPACE_PER_SESSION = '';
  const after = ws.workspaceFor('sess-ccc');
  ok(off === ws.sharedWorkspace(), '设 WORKSPACE_PER_SESSION=0 → 退回全局一份（出问题能立刻退）');
  ok(after === before, '去掉开关 → 又回到按会话分');
}

console.log('\n三、异步链路取到了正确的会话（并发不串）');
{
  const got = ws.runInSession('sess-aaa', () => {
    const inner = ws.currentSessionId();
    return new Promise((r) => setTimeout(() => r([inner, ws.workspaceFor(ws.currentSessionId())]), 10));
  });
  const [sid, dir] = await got;
  ok(sid === 'sess-aaa', 'runInSession 里 currentSessionId 就是它', sid);
  ok(dir === ws.workspaceFor('sess-aaa'), '异步里现算的工作区也是它的（不是全局那份）');

  /* 两条链路交错跑：后一条不能把前一条的 id 冲掉 */
  const one = ws.runInSession('sess-aaa', async () => {
    await new Promise((r) => setTimeout(r, 30));
    return ws.currentSessionId();
  });
  const two = ws.runInSession('sess-bbb', async () => {
    await new Promise((r) => setTimeout(r, 5));
    return ws.currentSessionId();
  });
  const [r1, r2] = await Promise.all([one, two]);
  ok(r1 === 'sess-aaa' && r2 === 'sess-bbb', '两条链路交错跑，各自的 id 不串', r1 + ' / ' + r2);

  ok(ws.currentSessionId() === '' , '链路外拿不到 → 空串（不是上一条的残留）');
}

console.log('\n四、源码护栏：真干活的那几处都换了口');
{
  const rd = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

  /* ① 工具沙箱：相对路径落到会话目录，且挡住别人的会话目录 */
  const tools = rd('src/tools.mjs');
  ok(/workspaceFor/.test(tools) && /sharedWorkspace/.test(tools), 'tools.mjs 用的是按会话算的那两个');
  /* 只看代码行 —— 注释里还留着「原来是 const ROOT = ...」的说明，那是给人看的 */
  const LF = String.fromCharCode(10);
  const CR = String.fromCharCode(13);
  /* 只看**代码行**：注释里还留着「原来是 const ROOT = ...」的说明，那是给人看的 */
  const codeLines = (t) => t.split(LF).map((l) => l.split(CR).join(''))
    .filter((l) => { const c = l.trim().charAt(0); return c && c !== '*' && !l.trim().startsWith('//'); })
    .join(LF);
  const toolsCode = codeLines(tools);
  ok(!/const ROOT = resolve\(config\.workspace\)/.test(toolsCode), 'tools.mjs 里那个「全局常量 ROOT」已经拆掉了（代码层面）');
  ok(/sessions\\\/\[\^\/\]\+/.test(tools) || /sessions\//.test(tools), 'safePath 挡得住 sessions/<别人>/ 那一层');
  ok(/runInSession/.test(tools), 'runWithToolContext 真把会话塞进了异步链路');

  /* ② 回退快照：三种 key 前缀，读写必须对称 */
  const rw = rd('src/rewind.mjs');
  ok(/sess:/.test(rw) && /root:/.test(rw), 'rewind.mjs 认 sess:/root: 两种前缀');
  ok(/sessions', sid/.test(rw) || /'sessions', sid/.test(rw), '快照根按会话目录算');

  /* ③ 预览 / 查看改动：key 要能解析回真文件，还得允许显式 sid */
  const srv = rd('src/server.mjs');
  ok(/function pvResolveKey/.test(srv), 'server 有快照 key 的解析（否则改动列表全空）');
  ok(/replace\(\/\^sess:\[A-Za-z0-9_-\]\{1,64\}:\//.test(srv), '「查看改动」列表把 sess: 前缀剥掉再给人看（别露内部约定）');
  ok(/pvInsideWorkspace\(p, String\(url\.searchParams\.get\('sid'\)/.test(srv),
    '预览接口接受显式 sid（HTTP 请求里 ALS 是空的，这是唯一办法）');

  /* ④ 提示词里报的目录必须跟她真能写的地方一致 */
  const sub = rd('src/subagent.mjs');
  ok(!/'工作区就在这儿：' \+ \(config\.workspace/.test(sub), '姐妹提示词不再硬写全局 workspace');
  ok(/WS_DIR\(\)/.test(sub), '姐妹提示词用的是现算的那个');

  /* ⑤ 另外两个会写文件的工具也换了 */
  ok(/workspaceFor/.test(rd('src/tools-office.mjs')), '办公导出按会话落');
  ok(/workspaceFor/.test(rd('src/tools-video.mjs')), '视频工具按会话落');
  ok(/workspaceFor/.test(rd('src/outbox.mjs')), '发文件按会话找');

  /* ⑥ 皮肤（背景视频）**故意**不按会话 —— 它是整机设置，换会话不能黑屏 */
  const skin = rd('src/skin.mjs');
  const skinCode = codeLines(skin);
  ok(/sharedWorkspace\(\)/.test(skinCode) && !/sessions/.test(skinCode),
    '背景视频仍按共享区解释（整机一份，不跟着会话走）');

  /* ⑦ 前端点预览要带上会话 id */
  const idx = rd('public/index.html');
  ok(/api\/file\?path=[\s\S]{0,200}sid=/.test(idx), '前端预览请求带了 sid');
}

console.log('\n五、真跑一遍 write_file / read_file（不是看代码，是看文件落哪）');
{
  /* 这里才 import tools.mjs：它一加载就把 config 定下来，必须在环境变量设好之后。 */
  const { runTool, tools, runWithToolContext } = await import(pathToFileURL(path.join(ROOT, 'src', 'tools.mjs')).href);
  const a = await runTool('write_file', { path: '_probe.txt', content: 'A 的东西' }, 'sess-aaa');
  const b = await runTool('write_file', { path: '_probe.txt', content: 'B 的东西' }, 'sess-bbb');
  ok(a.ok === true && b.ok === true, '两个会话各写了一份同名文件，都成功');

  const da = ws.workspaceFor('sess-aaa');
  const db = ws.workspaceFor('sess-bbb');
  const fa = path.join(da, '_probe.txt');
  const fb = path.join(db, '_probe.txt');
  ok(fs.existsSync(fa) && fs.existsSync(fb), '两份文件各自落在自己会话目录里');
  ok(fs.readFileSync(fa, 'utf8').includes('A 的东西') && fs.readFileSync(fb, 'utf8').includes('B 的东西'),
    '内容没有互相覆盖（这才是「分开」的意义）');

  const ra = await runTool('read_file', { path: '_probe.txt' }, 'sess-aaa');
  ok(ra.ok === true && String(ra.output).includes('A 的东西'), 'A 会话相对路径读回来是自己的那份');

  /* 【2026-12-28·分页进度块】read_file 每页尾附「这个文件你已经读过 N%…」进度块
   * （tools.mjs:1108 起，经 read-track 的 noteReadRange/progressHint）：记账先于算提示，
   * 所以**第一页**带进度块是真行为（check-read-progress 2-a/b 专门守着），
   * 块文案按「本次读到的区间」复算（progressHint 纯函数）。下面四条断言按
   * 「复算出进度块并精确比对」写——块在场是预期内的，缺了或错了才红。
   * forgetRanges 清账只是防同名文件跨次累积（本门禁里各文件只读一次，清不清结果一样）。 */
  const { forgetRanges, progressHint } = await import(pathToFileURL(path.join(ROOT, 'src', 'read-track.mjs')).href);
  const _clearReads = () => { try { forgetRanges('sess-aaa'); } catch {} };
  /* 进度块复算：刚记的那一页区间 [from,to) + 全文 → 页尾那句。清账后单段。 */
  const _progFor = (pathArg, from, to, total) => {
    try {
      const h = progressHint('sess-aaa', pathArg, total);
      return h && h.text ? '\n\n' + h.text : '';
    } catch { return ''; }
  };
  _clearReads();

  /* 【2026-12-28·分页口径同步】1.1.41 起 read_file 每页正文带行号（cat -n 风格，
   * cc-read.mjs formatReadPage），页眉也多了「· 第 X~Y 行」，页脚在 offset 后补了
   * 「（字符）或 start_line=…」的行号锚点。这四条断言按新口径重写：
   * 仍以「偏移/全文长度/页脚 offset」为钉子，行号部分比对 formatReadPage 的产物，
   * 进度块比对 progressHint 的复算产物（两边纯函数同口径，不手写字面量）。
   * 注：big 文首 65535 个 x 是单行——offset=65536 时该行被 READ_LINE_MAX 截断（见下）。 */
  const { formatReadPage } = await import(pathToFileURL(path.join(ROOT, 'src', 'cc-read.mjs')).href);

  const text = '前😀中\r\n尾';
  fs.writeFileSync(path.join(da, '_unicode.txt'), text, 'utf8');
  _clearReads();
  const page = await runTool('read_file', { path: '_unicode.txt', offset: 1, limit: 3 }, 'sess-aaa');
  /* 段「😀中」从全文第 0 行的第 1 字起（lineStart=1）、页内自成一行（切点在 \r\n 前） */
  const pageBody = formatReadPage('😀中', 1).text;
  ok(page.ok && String(page.output) ===
    `[第 1~4 字 / 全文共 ${text.length} 字 · 第 1~1 行]\n${pageBody}`
    + `\n\n……后面还有 ${text.length - 4} 字，用 offset=4（字符）或 start_line=2（从第 2 行起）继续读`
    + _progFor('_unicode.txt', 1, 4, text.length),
    '分页保留 UTF-16 偏移和全文长度');
  const aborted = await runTool('read_file', { path: '_unicode.txt' }, 'sess-aaa', AbortSignal.abort());
  ok(aborted.ok === false, '已取消的读取不会返回文件内容');

  // The first byte of the emoji falls at the end of the default stream chunk.
  const big = 'x'.repeat(65535) + '😀\r\n中文'.repeat(240000) + '结尾';
  fs.writeFileSync(path.join(da, '_big.txt'), big, 'utf8');
  /* 【2026-12-28】offset=65536 正好落😀的后半代理对（\ude00），seg 以孤低代理开头、
   * 含一截「\r\n」——页眉行号是第 1~2 行（首行剩半个表情、次行为「中文😀」残段），
   * 尾随「\r\n」在 formatReadPage 里被 split 去空尾。 _progFor 先记账再算提示
   * （与 tools.mjs 同序：清账 → runTool 记账 → progressHint 复算）。 */
  _clearReads();
  const bigPage = await runTool('read_file', { path: '_big.txt', offset: 65536, limit: 9 }, 'sess-aaa');
  /* 【1.1.33 改】没读完时页尾会多一行「……后面还有 N 字，用 offset=end 继续读」（见 tools.mjs READ_PAGE_MAX），
   * 这里改判「页眉+正文一字不差，且页脚 offset 正确」。 */
  const bigSeg = big.slice(65536, 65545);
  const bigBody = formatReadPage(bigSeg, 1).text;
  const bigPageWant = `[第 65536~65545 字 / 全文共 ${big.length} 字 · 第 1~2 行]\n${bigBody}`
    + `\n\n……后面还有 ${big.length - 65545} 字，用 offset=65545（字符）或 start_line=3（从第 3 行起）继续读`
    + _progFor('_big.txt', 65536, 65545, big.length);
  ok(bigPage.ok && String(bigPage.output) === bigPageWant,
    '大文件跨 UTF-8 块仍遵守 UTF-16 分页，包括截在代理对中间', String(bigPage.output).slice(-120));
  const endOffset = big.length - 6;
  _clearReads();
  const endPage = await runTool('read_file', { path: '_big.txt', offset: endOffset }, 'sess-aaa');
  /* 末尾 6 字落在全文末两行：第 240000~240001 行（seg='\r\n中文结尾'，首行空）；
   * 页眉即该行号区间，_fmt.endLine=240001。 */
  const endLineStart = (big.slice(0, endOffset).match(/\r?\n/g) || []).length + 1;
  const endBodyFmt = formatReadPage(big.slice(endOffset), endLineStart);
  const endWant = `[第 ${endOffset}~${big.length} 字 / 全文共 ${big.length} 字 · 第 ${endLineStart}~${endBodyFmt.endLine} 行]\n${endBodyFmt.text}`
    + _progFor('_big.txt', endOffset, big.length, big.length);
  ok(endPage.ok && endPage.output === endWant, '大文件仅给偏移时仍读到结尾', String(endPage.output).slice(-120));
  const bigAbort = await runTool('read_file', { path: '_big.txt' }, 'sess-aaa', AbortSignal.abort());
  ok(!bigAbort.ok, '大文件读取同样响应取消');
  const readFileTool = tools.find((tool) => tool.name === 'read_file');
  const READ_PAGE_WANT = 16000;
  _clearReads();
  const clipped = await runWithToolContext({ sessionId: 'sess-aaa' }, () => readFileTool.run({ path: '_big.txt' }));
  /* 【1.1.33 改】默认读取不再「200000 字头尾截断」（那个输出还会被 clipToolResult 再砍成头 1200+尾 900，
   * 再教模型去分段读 dump → 死循环只读不动手，见 tools.mjs READ_PAGE_MAX 注释）；
   * 现在默认按页返回：页眉 + 16000 字带行号正文 + 页脚（超长单行截到 2000 字留话）+ 进度块。 */
  const clippedFmt = formatReadPage(big.slice(0, READ_PAGE_WANT), 1);
  const clippedBody = clippedFmt.text;
  const _cut = clippedFmt.truncatedLines ? '\n（有 ' + clippedFmt.truncatedLines + ' 行太长，已截到每行前 2000 字）' : '';
  const expected = `[第 0~${READ_PAGE_WANT} 字 / 全文共 ${big.length} 字 · 第 1~1 行]\n${clippedBody}${_cut}`
    + `\n\n……后面还有 ${big.length - READ_PAGE_WANT} 字，用 offset=${READ_PAGE_WANT}（字符）或 start_line=2（从第 2 行起）继续读`
    + _progFor('_big.txt', 0, READ_PAGE_WANT, big.length);
  ok(clipped === expected, '大文件默认读取按页返回（不再头尾截断丢中间）', String(clipped).slice(-120));

  /**
   * 【管理员权限默认是「开」的】—— src/admin-mode.mjs：没显式关过就当开。
   *
   * 开着时 safePath 一律放行，工作区边界**本来就不生效**（这是主人自己按的开关，
   * 不是分区的漏洞）。所以下面这两条得先把会话的管理员关掉，回到沙箱档位再验；
   * 否则测的是「管理员能看全盘」，那本来就该通过。
   */
  const am = await import(pathToFileURL(path.join(ROOT, 'src', 'admin-mode.mjs')).href);
  am.setAdminOn('sess-aaa', false);
  am.setAdminOn('sess-bbb', false);

  /* 别人的会话目录要挡住 —— 拿绝对路径硬闯 */
  const cross = await runTool('read_file', { path: fb }, 'sess-aaa');
  const blocked = cross.ok === false || !String(cross.output).includes('B 的东西');
  ok(blocked, 'A 会话拿绝对路径去读 B 会话的文件 → 被挡住（管理员关掉时）', String(cross.output).slice(0, 80));

  /* 共享区的老文件照样读得到（旧文件不许「消失」） */
  const legacy = path.join(ws.sharedWorkspace(), '_legacy.txt');
  fs.writeFileSync(legacy, '老文件', 'utf8');
  const rl = await runTool('read_file', { path: '_legacy.txt' }, 'sess-aaa');
  ok(rl.ok === true && String(rl.output).includes('老文件'), '共享区的老文件照旧读得到（不是「文件没了」）');

  /**
   * 管理员开着的时候本来就该放行 —— 一起钉住，免得哪天有人为了「挡住别人」
   * 把 fullAccess 那条分支也改了，主人的开关就白按了。
   */
  am.setAdminOn('sess-aaa', true);
  const cross2 = await runTool('read_file', { path: fb }, 'sess-aaa');
  ok(cross2.ok === true && String(cross2.output).includes('B 的东西'),
    '管理员开着时照样能看（这是主人按的开关，不是漏洞）');
  am.setAdminOn('sess-aaa', false);

  /* 列「.」要看得见老文件 —— 只列会话目录的话，她会回主人一句「这里是空的」 */
  fs.writeFileSync(path.join(ws.sharedWorkspace(), '_shared_old.txt'), 'x', 'utf8');
  const ls = await runTool('list_dir', { path: '.' }, 'sess-aaa');
  const lsText = String(ls.output || '');
  ok(lsText.includes('_probe.txt'), '列「.」看得到自己会话里的文件');
  ok(lsText.includes('_shared_old.txt'), '列「.」也看得到共享区的老文件');
  ok(lsText.split(/\r?\n/).some((l) => l.includes('_shared_old.txt') && l.includes('共享区')),
    '共享区那份标了「（共享区）」，不会混');

  /**
   * 回退快照要认会话目录 —— 写类工具把相对路径落进 `sessions/<sid>/`，
   * 快照要是还按共享区解析，`_probe.txt` 就当成「共享区根上那个」（根本不存在），
   * 「查看改动」永远空，回退也还原不回来。
   */
  /* 搜东西：会话目录没有就去共享区补搜（老文件不许「搜不到」） */
  fs.writeFileSync(path.join(ws.sharedWorkspace(), '_needle_shared.txt'), 'MAGICWORD_9527', 'utf8');
  const sf = await runTool('search_files', { pattern: 'MAGICWORD_9527' }, 'sess-aaa');
  const sfText = String(sf.output || '');
  ok(sfText.includes('_needle_shared.txt'), '会话目录搜不到时，补搜共享区把老文件找出来');
  ok(sfText.includes('共享区'), '补搜出来的结果标了「（共享区）」');
  try { fs.unlinkSync(path.join(ws.sharedWorkspace(), '_needle_shared.txt')); } catch {}

  const rw = await import(pathToFileURL(path.join(ROOT, 'src', 'rewind.mjs')).href);
  const snap = {};
  rw.snapshotBeforeWrite(snap, '_probe.txt', 'sess-aaa');
  const keys = Object.keys(snap);
  ok(keys.length === 1 && keys[0].startsWith('sess:sess-aaa:'), '写相对路径拍到的快照 key 带会话前缀', keys.join(','));
  ok(keys.length === 1 && String(snap[keys[0]]).includes('A 的东西'), '拍到的内容是这个会话目录里那份');

  /**
   * 【2026-12-28·edit_file 接围栏】审计 H4：edit_file 原先绕过 safePath，
   * 能改工作区外任意文件（含记忆本）。接闸后：
   *   ① 改自己工作区内的文件照常过（功能不破）
   *   ② 改别人会话目录被挡（与 write_file 同口径）
   *   ③ 改工作区外绝对路径被挡
   */
  const mine2 = path.join(ws.workspaceFor('sess-aaa'), '_edit_probe.txt');
  fs.writeFileSync(mine2, 'hello world\nsecond line\n', 'utf8');
  const ed1 = await runTool('edit_file', { path: '_edit_probe.txt', old_str: 'world', new_str: 'fish' }, 'sess-aaa');
  ok(ed1.ok === true && fs.readFileSync(mine2, 'utf8').includes('hello fish'),
    'edit_file 改自己工作区文件照常过（接围栏不破功能）', String(ed1.output).slice(0, 80));
  const ed2 = await runTool('edit_file', { path: fb, old_str: 'B 的', new_str: '被改了' }, 'sess-aaa');
  ok(ed2.ok !== true && fs.readFileSync(fb, 'utf8').includes('B 的东西'),
    'edit_file 改别人会话目录被挡（与 write_file 同口径）', String(ed2.output).slice(0, 80));
  const outside = path.join(TMP, 'outside_probe.txt');
  fs.writeFileSync(outside, 'outside', 'utf8');
  const ed3 = await runTool('edit_file', { path: outside, old_str: 'outside', new_str: 'pwned' }, 'sess-aaa');
  ok(ed3.ok !== true && fs.readFileSync(outside, 'utf8') === 'outside',
    'edit_file 改工作区外绝对路径被挡（审计 H4 本洞已堵）', String(ed3.output).slice(0, 80));
}

try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}

console.log('\n' + (fail ? '✗ ' + fail + ' 项没过' : '✓ 全部通过') + '（' + pass + ' 过 / ' + fail + ' 挂）');
if (bad.length) { console.log('\n没过的是：'); bad.forEach((b) => console.log('  · ' + b)); }
process.exit(fail ? 1 : 0);
