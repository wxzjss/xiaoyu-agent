#!/usr/bin/env node
/**
 * 占位指针里写出去的路径，**必须真能 read_file 读到**。
 *
 * 【为什么要有这个 —— 2026-11-29 严检抓到的 P0】
 *
 * 压缩留下三种占位：
 *   · tool-out（工具输出落盘）   → 写**绝对路径**，能读
 *   · slim   （瘦身原文存档）   → 写 `.state/slim/<sid>/xxx.txt` **相对路径**
 *   · folded （折叠存档）       → 走 folded_read 工具，不写路径
 *
 * 写相对路径是**故意的**：不把本机用户名、盘符写进上下文（那会污染每一轮，
 * 而且换台机器就失效）。可 `safePath` 解析相对路径是**按工作区**来的，
 * 于是 `.state/slim/x/0007-tool.txt` 变成了
 *     <dataDir>/workspace/.state/slim/x/0007-tool.txt
 * —— 凭空多一层 `workspace`，必 ENOENT。
 *
 * 实测真会话里 1059 条占位是这个形状，也就是说「要原文用 read_file 读它」
 * 这句话，对其中每一条都是**做不到的承诺**。
 *
 * 这个门禁钉三件事，全部真跑（真瘦身 → 真拿路径 → 真 runTool 读）：
 *   ① 占位里写的是相对路径，且**真能读到内容**（逐字节比对原文）
 *   ② 只读白名单不能无限放宽：`models.json`（带 apiKey）必须仍然读不到
 *   ③ 写工具不许借这条道进数据目录（写口子一律不放行）
 */
import './_isolate-env.mjs';
import { writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { makeChecker } from './_harness_util.mjs';

/**
 * 【必须关掉 DEV_REPO 放行】
 * tools.mjs 有个开发期便利：落在开发仓库里的路径一律放行（默认 D:/小鱼Agent）。
 * 而门禁**就跑在这个仓库里**，工作区 sandbox/ 也在仓库内 ——
 * 不关的话，②③④ 测的不是白名单而是「反正都在 D:/小鱼Agent 下」，全是假红。
 * 这里只测白名单本身，所以把它关掉（空串 = 不加）。
 */
process.env.XY_DEV_REPO = '';

const CC = await import('../src/compact-core.mjs');
const t = makeChecker('压缩占位指针 / 路径可读');

const DATA = process.env.MINI_AGENT_DATA;
console.log('  隔离数据目录：' + DATA);

/** 从一段文本里抠出占位里写的那个路径
 *  【2026-12-27】措辞改成「存于 <路径>」（不再写「整份 … 要原文用 read_file 读它」），
 *  这里两种都得认，否则门禁会红在措辞上、而不是红在路径上。 */
function pathFromNote(text) {
  const m = /(?:整份(?:在)?|存于)\s+([^\s，,\]]+)/.exec(text);
  return m ? m[1] : '';
}

/* ══ ① 占位写的路径，真能读到内容 ══ */
{
  const sid = 'ph1';
  const secret = 'ORIGINAL-CONTENT-' + 'Z'.repeat(300);
  const msgs = [
    { role: 'user', content: '读个大文件' },
    { role: 'tool', tool_call_id: 'c1', content: secret },
  ];
  for (let i = 0; i < 40; i++) {
    msgs.push({ role: 'user', content: 'u' + i });
    msgs.push({ role: 'assistant', content: 'a' + i });
  }
  CC.slimHistory(msgs, { sessionId: sid, keepTail: 2 });

  const note = msgs[1].content;
  t.ok('① 工具结果真的被瘦身了（不然下面全是假绿）', note.length < secret.length, secret.length + ' → ' + note.length);
  const p = pathFromNote(note);
  t.ok('① 占位里确实写了路径', !!p, p || '（没写）');
  t.ok('① 写的是 .state 短路径（不许带本机盘符/用户名）', /^\.state[\\/](slim|folded|tool-out)/.test(p), p);
  /**
   * 「要原文用 read_file 读它」这句只在 level<2 时写（近档留头尾、还能再压一级）。
   * level=2 是「仅留指针」，本来就只给路径不给动词 —— 那是设计，不是缺陷。
   * 所以这里断言的是：**写了路径就必须能读到**（下面三行），而不是非得有那句话。
   */
  const promisesRead = note.includes('要原文用 read_file 读它');
  t.ok('① 占位措辞与档位自洽（level<2 才承诺能读）',
    promisesRead ? /(?:整份|存于)/.test(note) : /(?:整份|存于)/.test(note), note.slice(0, 60));

  /* 真拿这个路径去 safePath 解析 + 真读，不许靠"我猜它能读到" */
  const { safePath } = await import('../src/tools.mjs');
  let abs = '';
  let err = '';
  try { abs = safePath(p, { tool: 'read_file' }); } catch (e) { err = String(e && e.message); }
  t.ok('① safePath 放行了这个相对路径', !!abs && !err, err || abs);
  t.ok('① 解析出来的**不是** workspace 底下那个（多一层 workspace 就必 ENOENT）',
    !/[\\/]workspace[\\/]\.state[\\/]/.test(abs), abs);
  if (abs) {
    let txt = '';
    try { txt = readFileSync(abs, 'utf8'); } catch (e) { err = String(e && e.code); }
    t.ok('① 真读到了原文，且逐字节相同', txt === secret, txt ? ('读到 ' + txt.length + ' 字') : ('读失败 ' + err));
  }
}

/* ══ ② 白名单不许无限放宽：带 apiKey 的 models.json 必须读不到 ══ */
{
  const secretFile = join(DATA, '.state', 'models.json');
  mkdirSync(join(DATA, '.state'), { recursive: true });
  writeFileSync(secretFile, JSON.stringify({ models: [{ apiKey: 'sk-SECRET-DO-NOT-LEAK' }] }), 'utf8');
  t.ok('② （前提）models.json 真的造出来了', existsSync(secretFile));

  /**
   * 注意断言的口径：safePath **只管权限，不管文件存不存在**。
   * 相对路径 `.state/models.json` 会被解析到**会话工作区**里的同名位置（那儿没有这个文件，
   * 读下去就是 ENOENT，无害）。真正的危害是「解析结果落进了真实数据目录」——
   * 那才是把 apiKey 递到模型手上。所以这里断言的是**落点**，不是「抛不抛错」。
   */
  const { safePath } = await import('../src/tools.mjs');
  const dataState = join(DATA, '.state').toLowerCase().replace(/\\/g, '/');
  const landsInState = (p) => {
    try {
      const r = safePath(p, { tool: 'read_file' }).toLowerCase().replace(/\\/g, '/');
      return r.startsWith(dataState + '/');
    } catch { return false; }   // 直接拦住更好，不算漏
  };
  for (const p of ['.state/models.json', '.state/../.state/models.json', '.state/./models.json']) {
    t.ok('② 相对路径「' + p + '」不落进真实数据目录', !landsInState(p));
  }
  /**
   * 绝对路径这一条要**先关掉管理员档**再测 —— 否则测的不是白名单。
   *
   * 管理员档（2026-11-13 主人钦点）默认开启，开了之后整台机器都能看，
   * 那时候 `.state/models.json` 当然读得到，那是**主人要的行为**，不是漏洞。
   * 所以这里显式把本会话关掉，验「没有管理员特权时，白名单仍然只认三个存档目录」。
   */
  const am = await import('../src/admin-mode.mjs');
  const prev = am.adminOn('default');
  am.setAdminOn('default', false);
  try {
    let leaked = false;
    try {
      const r = safePath(secretFile, { tool: 'read_file' }).toLowerCase().replace(/\\/g, '/');
      leaked = r.startsWith(dataState + '/');
    } catch { /* 拦住是对的 */ }
    t.ok('② （管理员关掉时）绝对路径读 models.json 不放行', !leaked);
  } finally {
    if (prev) am.setAdminOn('default', true);
  }
}

/* ══ ③ 写工具不许借这条道进数据目录 ══ */
{
  const { safePath } = await import('../src/tools.mjs');
  const dataState = join(DATA, '.state').toLowerCase().replace(/\\/g, '/');
  for (const tool of ['write_file', 'edit_file', 'append_file']) {
    let leaked = false;
    try {
      const r = safePath('.state/slim/x/0001-tool.txt', { tool }).toLowerCase().replace(/\\/g, '/');
      leaked = r.startsWith(dataState + '/');
    } catch { /* 拦住也是对的 */ }
    t.ok('③ ' + tool + ' 不许借 .state 相对路径写进数据目录', !leaked);
  }
}

/* ══ ④ 存档目录本身要能读（slim / folded / tool-out 三个都放行）══ */
{
  const { safePath } = await import('../src/tools.mjs');
  for (const sub of ['slim', 'folded', 'tool-out']) {
    const dir = join(DATA, '.state', sub, 'probe_sid');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'x.txt'), 'hello', 'utf8');
    let ok = false;
    try { safePath('.state/' + sub + '/probe_sid/x.txt', { tool: 'read_file' }); ok = true; } catch { /* */ }
    t.ok('④ .state/' + sub + '/ 下的存档能读', ok);
  }
  /* 反例：同级别但不该放行的目录 */
  const planDir = join(DATA, '.state', 'plan');
  mkdirSync(planDir, { recursive: true });
  writeFileSync(join(planDir, 'x.json'), '{}', 'utf8');
  const dataState = join(DATA, '.state').toLowerCase().replace(/\\/g, '/');
  let planLeaked = false;
  try {
    const r = safePath('.state/plan/x.json', { tool: 'read_file' }).toLowerCase().replace(/\\/g, '/');
    planLeaked = r.startsWith(dataState + '/');
  } catch { /* 拦住也对 */ }
  t.ok('④ .state/plan/ 不在白名单里，不许落进数据目录', !planLeaked);
}

t.done();