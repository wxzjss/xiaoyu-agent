/**
 * 压缩内核·死指针 / 假阳性 回归门禁
 *
 * 锁住 2026-11-26 这轮根治的 5 条判据，任何一条退化都会当场变红：
 *   ① 死指针残骸：比门槛短也要清（不能因「够短」漏掉）
 *   ② 死指针残骸：待在近档也要清（不能因「不在老档」漏掉）
 *   ③ 读源码不能被杀：内容里出现 `[已瘦身` 字面量 ≠ 残骸
 *   ④ 压完必须更短（铁闸）
 *   ⑤ 指针有效时不许写「已回收」，指针失效时不许写「要原文用 read_file 读它」
 *
 * 跑法：node scripts/check-slim-dead-pointer.mjs（必须在仓库根目录）
 */
/* 【2026-11-27 修】必须在任何 import 之前把数据目录指走 —— 见 _isolate-env.mjs 顶部说明。 */
import './_isolate-env.mjs';
import fs from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
process.env.MINI_AGENT_DATA = process.env.MINI_AGENT_DATA || join(here, '..', '.tmp-check-slim');

const { slimHistory, sweepDeadPointers, SLIM_AGE_MS } = await import('../src/compact-core.mjs');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('  [ok] ' + name); }
  else { fail++; console.log('  [!!] ' + name + (extra ? '  → ' + extra : '')); }
};

const mkTool = (text) => ({ role: 'tool', content: text });
const deadNote = (origLen, fakeIdx) =>
  '[已瘦身·原文 ' + origLen + ' 字，整份 .state/slim/__nocase__/' + String(fakeIdx).padStart(4, '0')
  + '-tool-1795000000000.txt，要原文用 read_file 读它]';

/* ── ① 死指针但比门槛短（300 字 < 近档 400） ── */
{
  const body = 'x'.repeat(220) + '\n' + deadNote(5000, 1);
  const msgs = Array.from({ length: 30 }, (_, i) => mkTool('short ' + i));
  msgs[2] = mkTool(body);
  const before = msgs[2].content.length;
  slimHistory(msgs, { sessionId: '__nocase__' });
  const after = msgs[2].content;
  ok('①比门槛短的死残骸也被清',
    after.length < before && after.includes('已清空'),
    'before=' + before + ' after=' + after.length + ' ' + after.slice(0, 60));
}

/* ── ② 死指针落在近档（不靠近档门槛，也不靠老档判据） ── */
{
  const big = 'y'.repeat(5000) + '\n' + deadNote(9000, 2);
  const msgs = Array.from({ length: 40 }, (_, i) => mkTool('filler ' + i));
  /* 放在尾巴保护之外、但还很「年轻」的位置 */
  msgs[8] = mkTool(big);
  slimHistory(msgs, { sessionId: '__nocase__' });
  ok('②近档的死残骸也被清', msgs[8].content.includes('已清空'), msgs[8].content.slice(0, 80));
}

/* ── ③ 读源码不能被杀 ── */
{
  /* 真实情形：read_file 读回本文件源码，`[已瘦身` 出现在中间的常量定义里。
   *
   * 【这条门禁真正要保的不是「一个字都不动」】源码是正常工具结果，该被正常压缩
   * （走 lvl===0 → 1 档，存原文 + 抽样）。**要保的是它别被当成「已压过的残骸」
   * 再压一次** —— 一旦误判成残骸，就会拿一段残骸当「原文」存盘，
   * 真原文从此再也找不回来。所以判据是「压后仍有可读内容 / 原文被完整存下」。 */
  const src = '代码行\n'.repeat(150)
    + 'const SLIM_MARK = "[已瘦身";\n'
    + '代码行\n'.repeat(150);
  const msgs = Array.from({ length: 40 }, (_, i) => mkTool('filler ' + i));
  msgs[5] = mkTool(src);
  const r = slimHistory(msgs, { sessionId: '__nocase__' });
  const after = msgs[5].content;
  /* 原文必须被完整存下来（比对存盘内容，而不是只看长度） */
  let savedOk = false;
  for (const f of r.saved) {
    if (String(f).includes('0005-tool')) {
      try { savedOk = fs.readFileSync(f, 'utf8') === src; } catch { savedOk = false; }
    }
  }
  ok('③源码不被当成残骸（原文完整存盘，未被残骸覆盖）',
    savedOk && !after.includes('已清空'),
    '存盘完整=' + savedOk + ' after=' + after.slice(0, 70));
}

/* ── ④ 铁闸：压完不许更长 ── */
{
  const msgs = [];
  for (let i = 0; i < 40; i++) msgs.push(mkTool('f' + i));
  /* 门槛附近：401 字（近档门槛 400） */
  msgs[6] = mkTool('z'.repeat(401));
  const before = msgs[6].content.length;
  slimHistory(msgs, { sessionId: '__nocase__' });
  const after = msgs[6].content.length;
  ok('④压完不比原文长', after <= before, before + ' → ' + after);
}

/* ── ⑤ 活指针不许说「已回收」，死指针不许说「要原文用 read_file」 ── */
{
  const msgs = Array.from({ length: 40 }, (_, i) => mkTool('filler ' + i));
  msgs[3] = mkTool(deadNote(8000, 3) + '\n' + 'w'.repeat(3000));
  slimHistory(msgs, { sessionId: '__nocase__' });
  const s = msgs[3].content;
  ok('⑤死指针写完不许留「要原文用 read_file 读它」',
    !s.includes('要原文用 read_file 读它'), s.slice(0, 90));
}

/* ── ⑥ 幂等：连跑三次结果一致 ── */
{
  const build = () => {
    const msgs = Array.from({ length: 60 }, (_, i) => mkTool('item ' + i + ' ' + 'q'.repeat(300)));
    msgs[5] = mkTool(deadNote(7000, 4) + '\n' + 'r'.repeat(2000));
    msgs[9] = mkTool('s'.repeat(2500));
    return msgs;
  };
  const a = build(); slimHistory(a, { sessionId: '__nocase__' });
  const snap1 = JSON.stringify(a);
  slimHistory(a, { sessionId: '__nocase__' });
  const snap2 = JSON.stringify(a);
  slimHistory(a, { sessionId: '__nocase__' });
  const snap3 = JSON.stringify(a);
  ok('⑥连跑三次完全幂等', snap1 === snap2 && snap2 === snap3);
}

/* ── ⑦ 【2026-11-26 加·独立清扫器】不受 55% 闸门约束 ──
 *
 * 这一条盯的是最隐蔽的一层：死指针清理原来只挂在 slimHistory 里，
 * 而 slimHistory 只在上下文到 55% 才跑。一个 30% 的会话，
 * 它那几百条死指针躺一辈子也清不掉 —— 实测真实数据 1010 条（23.9%）。
 *
 * 所以 sweepDeadPointers 必须：
 *   ① 不管多少 token，只要看到死指针就清
 *   ② 活指针一个字都不许动
 *   ③ 幂等（连跑三次结果一致）
 *   ④ 不是残骸的正文一个字都不许动
 */
{
  /* 小会话（远不到 55%），里面埋一条死指针 */
  const dead = deadNote(5000, 77);
  const msgs = [
    { role: 'user', content: '帮我看下这个文件' },
    mkTool(dead),
    { role: 'assistant', content: '看完了。' },
    { role: 'user', content: '好' },
  ];
  const before = msgs[1].content.length;
  const r1 = sweepDeadPointers(msgs, { sessionId: '__nocase__' });
  ok('⑦小会话（远不到 55%）的死指针也被清',
    r1.cleaned === 1 && msgs[1].content.length < before,
    'cleaned=' + r1.cleaned + ' before=' + before + ' after=' + msgs[1].content.length);
  ok('⑦清完只留一句真话（原文已回收）', msgs[1].content.includes('原文已回收'), msgs[1].content.slice(0, 80));
  ok('⑦清完不许留假路径', !msgs[1].content.includes('read_file 读它'), msgs[1].content.slice(0, 80));

  /* 幂等：再跑两次，一个字都不许动 */
  const snap1 = JSON.stringify(msgs);
  sweepDeadPointers(msgs, { sessionId: '__nocase__' });
  sweepDeadPointers(msgs, { sessionId: '__nocase__' });
  ok('⑦连跑三次完全幂等', JSON.stringify(msgs) === snap1);
}

{
  /* 活指针：原文真的存在 → 一个字都不许动 */
  const sid = '__sweep_live__';
  const dir = join(process.env.MINI_AGENT_DATA, '.state', 'slim', sid);
  fs.mkdirSync(dir, { recursive: true });
  const liveFile = join(dir, '0003-tool-1795000000000.txt');
  fs.writeFileSync(liveFile, 'z'.repeat(4000), 'utf8');
  const liveNote = '[已瘦身·原文 5000 字，整份 .state/slim/' + sid
    + '/0003-tool-1795000000000.txt，要原文用 read_file 读它]';
  const body = 'w'.repeat(900) + '\n' + liveNote;
  const msgs = [{ role: 'user', content: 'hi' }, mkTool(body)];
  const r = sweepDeadPointers(msgs, { sessionId: sid });
  ok('⑦活指针的残骸一个字都不动', r.cleaned === 0 && msgs[1].content === body,
    'cleaned=' + r.cleaned);
  ok('⑦活指针还留着可读路径', msgs[1].content.includes('read_file 读它'));
}

{
  /* 普通正文：不是残骸的，哪怕带「整份」字样也不许动 */
  const plain = '这是普通正文，里面提到「整份」两个字但根本不是残骸标记。';
  const msgs = [{ role: 'tool', content: plain }];
  const r = sweepDeadPointers(msgs, { sessionId: '__nocase__' });
  ok('⑦普通正文（提到「整份」但不是残骸）一个字不动',
    r.cleaned === 0 && msgs[0].content === plain);
}

{
  /* 没有 messages / 空数组不许炸 */
  ok('⑦空输入不炸', sweepDeadPointers([]).cleaned === 0);
  ok('⑦null 输入不炸', sweepDeadPointers(null).cleaned === 0);
  ok('⑦undefined 输入不炸', sweepDeadPointers(undefined).cleaned === 0);
}

/* ── ⑧ 源码硬约束：这俩入口必须都还在，且 sweep 不许依赖 slimHistory ── */
{
  const src = fs.readFileSync(join(here, '..', 'src', 'compact-core.mjs'), 'utf8');
  ok('⑧sweepDeadPointers 是 export 的', /export function sweepDeadPointers/.test(src));
  /* sweep 的函数体里不许**调用** slimHistory —— 那会让「独立于闸门」变成空话。
   *
   * ══ 【2026-11-28 修·又把「注释里提到」判成「真的调用」】（MEMORY 第 17/18 条）══
   *
   * 原断言是 `!body.includes('slimHistory')`。今天我在 sweep 里加注释解释
   * 「slimHistory 那条路只解决以后新产生的、存量得靠这里擦」——
   * 一句**解释为什么不能依赖它**的注释，把这条门禁判红了。
   *
   * 这就是第 18 条问过的那句话：这条断言在防「危害」，还是在防「我不习惯的变化」？
   * 真正的危害是**函数体里出现对 slimHistory 的调用**，不是出现这四个字。
   * 所以先剥注释再看。 */
  /* 【2026-11-28 修·这两行自己丢了】上面那段注释写清了「剥注释再判」，
   * 可算 body 起止的两行在改注释时被一起删掉了 —— 门禁一跑就 ReferenceError，
   * 后面 ⑧ 那几条断言一条都没跑到（红是崩，不是判据不过）。这里补回来：
   * 起点 = 函数声明处，终点 = 下一个顶层 export（没有就收到文件尾）。 */
  const bodyStart = src.indexOf('export function sweepDeadPointers');
  const bodyEnd = (() => {
    if (bodyStart < 0) return src.length;
    const next = src.indexOf('\nexport ', bodyStart + 10);
    return next < 0 ? src.length : next;
  })();
  const body = src.slice(bodyStart, bodyEnd);
  const codeOnly = body
    .replace(/\/\*[\s\S]*?\*\//g, '')     // 块注释
    .replace(/^\s*\/\/.*$/gm, '');        // 行注释
  ok('⑧sweepDeadPointers 内部不调用 slimHistory', !codeOnly.includes('slimHistory'), codeOnly.slice(0, 120));

  const agent = fs.readFileSync(join(here, '..', 'src', 'agent.mjs'), 'utf8');
  ok('⑧agent.mjs 引入了 sweepDeadPointers', /import \{[^}]*sweepDeadPointers[^}]*\} from '\.\/compact-core\.mjs'/.test(agent));
  /* 关键：必须在 _gate.shouldSlim 那个 if 之外调用，否则又变成「等闸门」 */
  const callIdx = agent.indexOf('sweepDeadPointers(messages');
  const gateIdx = agent.indexOf('if (_gate.shouldSlim)');
  ok('⑧agent 里的调用不在 shouldSlim 分支内', callIdx > 0 && gateIdx > 0 && callIdx < gateIdx,
    'callIdx=' + callIdx + ' gateIdx=' + gateIdx);
}

/* ── ⑨ 【2026-11-26 加·looksLikePath 不许误伤活指针】 ──
 *
 * `整份` 这两个字在正常中文里也会出现，所以 slimPointerPath 加了「必须像路径」
 * 这道判据（含分隔符 + 像扩展名）。但**这道判据本身有反向风险**：
 * 万一真实的指针写法不符合它，可读的原文指针就会被判成死指针清掉 —— 真丢内容。
 *
 * 所以必须钉住：三种历史指针格式（老绝对路径 / 新短径 / 早期相对）全部通过判据。
 * 这三条要是红了，说明判据收得太紧，宁可直接删掉这条判据也别留着误伤。
 */
{
  const { __slimPolicy } = await import('../src/compact-core.mjs');
  const probe = __slimPolicy?.pointerPath;
  if (!probe) {
    ok('⑨slimPointerPath 通过 __slimPolicy 暴露出来（供门禁验判据）', false,
      '没暴露就验不了，判据收紧了也没人发现');
  } else {
    const p3 = join(process.env.MINI_AGENT_DATA, '.state', 'slim', '__nine__', '0001-tool-1795000000000.txt');
    fs.mkdirSync(join(process.env.MINI_AGENT_DATA, '.state', 'slim', '__nine__'), { recursive: true });
    fs.writeFileSync(p3, 'ok', 'utf8');

    /* ① 新短径：`.state/slim/x/0001-tool-...txt` */
    const short = probe('[已瘦身·仅留指针 100 字，整份 .state/slim/__nine__/0001-tool-1795000000000.txt]');
    ok('⑨新短径形态能认出来', !!short && short.replace(/\\/g, '/').endsWith('0001-tool-1795000000000.txt'),
      JSON.stringify(short));

    /* ② 老绝对路径 */
    const abs = probe('[已瘦身·原文 100 字，整份在 ' + p3.replace(/\//g, '\\') + '，要原文用 read_file 读它]');
    ok('⑨老绝对路径形态能认出来', !!abs && abs.replace(/\\/g, '/').endsWith('0001-tool-1795000000000.txt'),
      JSON.stringify(abs));

    /* ③ 普通讲解文字（带「整份」但不是路径）必须认不出 → 返回空 */
    const text = probe('[已瘦身·原文 100 字，整份 写回去；父目录不存在会自动建]');
    ok('⑨讲解文字不会被当成路径', text === '', JSON.stringify(text));

    /* ── ⑩ 【2026-11-26 加·首次匹配会把活指针判死，真丢内容】 ──
     *
     * 老写法 `/整份(?:在)?\s*([^，\]]+)/.exec(s)` 没有 g，取的是**全文第一次**
     * 出现「整份」的位置。残骸正文里「整份」完全可能先出现在讲解文字里
     * （「整份写回去的时候要小心」），于是抓到的是半句中文 → looksLikePath 判否 →
     * 返回空 → isDeadPointer 的 `if (!p) return true` 判死 →
     * **活指针被清成「原文已回收」，原文变成没人指得到的孤儿。**
     *
     * 实测：真实库 1758 条待清残骸里 19 条的原文文件其实还在（误杀），
     * 样本 smwj7l4twjoa7 第 107 位就命中「整份」，真指针在 260 字处的末尾。
     *
     * 判据必须钉住「讲解在前、真指针在后」这一种形状 ——
     * 它同时穿过了 ⑨ 的两道判据（像路径 + 讲解不算路径），只有「取最后一处」才能过。
     */
    const realAbs = p3.replace(/\//g, '\\');
    const mixed =
      '整份写回去的时候要小心，父目录不存在会自动建。\n'
      + '[已瘦身·原文 900 字，整份在 ' + realAbs + '，要原文用 read_file 读它]';
    const got = probe(mixed);
    ok('⑩讲解在前/真指针在后：必须解析出真指针', !!got && got.replace(/\\/g, '/').endsWith('0001-tool-1795000000000.txt'),
      '解析出 ' + JSON.stringify(got) + '（空=活指针会被误杀，真丢内容）');

    /* 混合形状下，sweep 也不许把这条清掉（端到端，不只是解析器） */
    {
      const msgs = [
        { role: 'user', content: '开头' },
        { role: 'tool', content: mixed },
        { role: 'assistant', content: '结论一' },
        { role: 'user', content: '再来' },
        { role: 'tool', content: 'x'.repeat(40) },
        { role: 'assistant', content: '结论二' },
      ];
      const before = msgs[1].content;
      const r = sweepDeadPointers(msgs, { sessionId: '__ten__' });
      ok('⑩混合形状的活指针，sweep 一条都不许清',
        r.cleaned === 0 && msgs[1].content === before,
        'cleaned=' + r.cleaned + ' 正文变了=' + (msgs[1].content !== before));
    }

    /* 反向：真死的还得清，不许因为修这个把清理整个废掉 */
    {
      const gone = join(process.env.MINI_AGENT_DATA, '.state', 'slim', '__ten__', 'gggg-tool-1795000000001.txt');
      const deadText = '整份写回去要小心\n[已瘦身·原文 900 字，整份在 ' + gone.replace(/\//g, '\\') + '，要原文用 read_file 读它]';
      const msgs = [
        { role: 'user', content: '开头' },
        { role: 'tool', content: deadText },
        { role: 'assistant', content: '结论一' },
        { role: 'user', content: '再来' },
        { role: 'tool', content: 'x'.repeat(40) },
        { role: 'assistant', content: '结论二' },
      ];
      const r = sweepDeadPointers(msgs, { sessionId: '__ten__' });
      ok('⑩真死指针（原文不存在）照样清掉，清理没被废掉',
        r.cleaned === 1 && msgs[1].content.includes('原文已回收'),
        'cleaned=' + r.cleaned + ' 正文=' + JSON.stringify(msgs[1].content.slice(0, 60)));
    }
  }
}

/* ── ⑪ 【2026-12-26 加·裙摆鱼死循环】本轮刚读的结果不许被降成指针 ──
 *
 * 裙摆鱼那轮（smy2hl9xqiqak）714 次工具调用里 282 次 read_file：
 * 本轮读进来的结果被 slimHistory 当成「老消息」掐成指针/残片 → 读回来看不了 →
 * 重新读 → 又被掐。判据：最后一条「真人 user」之后的消息，slimHistory 一个字都不许动；
 * 这条线之前的旧消息照常瘦身（不能为了豁免本轮把整个瘦身关掉）。
 */
{
  const msgs = [];
  for (let i = 0; i < 60; i++) msgs.push(mkTool('old ' + i + ' ' + 'a'.repeat(3000)));
  msgs.push({ role: 'user', content: '把那个文件改一下' });
  const turnStart = msgs.length;
  for (let i = 0; i < 30; i++) msgs.push(mkTool('cur ' + i + ' ' + 'b'.repeat(3000)));
  const beforeTurn = msgs.slice(turnStart).map((m) => m.content);
  slimHistory(msgs, { sessionId: '__nocase__' });
  const curUntouched = msgs.slice(turnStart).every((m, i) => m.content === beforeTurn[i]);
  const oldShrunk = msgs.slice(0, 60).some((m) => m.content.length < 3000);
  ok('⑪本轮（最后一条真人 user 之后）刚读的结果一个字不动', curUntouched,
    '被掐了 ' + msgs.slice(turnStart).filter((m, i) => m.content !== beforeTurn[i]).length + ' 条');
  ok('⑪本轮之前的旧消息照常瘦身', oldShrunk);
}

/* ── ⑫ 【2026-12-27 加·TimeBased 确定性降档】时间戳判老 ──
 *
 * 索引比例判老有个盲区：只有一轮工作（短历史）时，前四成之外全是「近档」，
 * 哪怕是三天前跑完的也压不到 2 档。新增时间判老：消息戳（at ?? _at，数字毫秒）
 * 超过 SLIM_AGE_MS（30 分钟）没更新 → 按老档降（工具结果直接 2 档仅留指针）。
 * 这组全靠 opts.now 喂假时钟，断言纯函数确定性，不碰真实时钟。
 *
 * 形状设计：一条目标工具结果放在索引比例的「近档」（oldLine 之后、stop 之前），
 * 只靠时间戳决定它落老档还是近档 —— 同形状只改戳/只改 now，差分即证据。
 */
{
  const NOW0 = 1800000000000; /* 假时钟原点（固定毫秒，地基不用 Date.now()） */
  const mk = (ts) => ({ role: 'tool', content: 'M'.repeat(3000), ...(ts ? { at: ts } : {}) });
  /* 同形状 builder：head=0（首条非 system）；60 条里放 1 条目标在下标 45（近档）；
   * keepTail 默认 14 → stop=46；span=46，oldLine=18 → 目标在近档。
   * 填充条短到不触发瘦身（各 10 字），目标唯一变量。 */
  const build = (targetTs, extraTail) => {
    const msgs = Array.from({ length: 60 }, () => mkTool('f'));
    msgs[45] = mk(targetTs);
    if (extraTail) msgs.push(...extraTail());
    return msgs;
  };

  /* ⑫a 未达年龄线（戳距 now 仅 1 分钟）→ 不按老档降，只到近档 1 档（保留残片+指针） */
  {
    const msgs = build(NOW0 - 60 * 1000);
    slimHistory(msgs, { sessionId: '__age_a__', now: NOW0 });
    const c = msgs[45].content;
    ok('⑫时间判老·未达线不降老档（只到近档1档，残片还在）',
      c.includes('[已瘦身·原文') && c.length > 200,
      'len=' + c.length + ' head=' + JSON.stringify(c.slice(0, 40)));
  }

  /* ⑫b 喂 now 越过线（戳距 now 31 分钟）→ 降到老档 2 档指针（正文不留） */
  {
    const msgs = build(NOW0 - 31 * 60 * 1000);
    slimHistory(msgs, { sessionId: '__age_b__', now: NOW0 });
    const c = msgs[45].content;
    ok('⑫时间判老·越线降到老档2档（仅留指针，正文清空）',
      c.includes('[已瘦身·仅留指针') && c.length < 200,
      'len=' + c.length + ' head=' + JSON.stringify(c.slice(0, 40)));
  }

  /* ⑫c 无时间戳 → 回退索引比例：同下标近档行为与改前一致（1 档，不误降 2 档） */
  {
    const msgs = build(0);
    slimHistory(msgs, { sessionId: '__age_c__', now: NOW0 + 10 * SLIM_AGE_MS });
    const c = msgs[45].content;
    ok('⑫时间判老·无戳消息回退索引判老（近档仍1档，不误降）',
      c.includes('[已瘦身·原文'),
      'len=' + c.length + ' head=' + JSON.stringify(c.slice(0, 40)));
  }

  /* ⑫d index 老但时间新 → 仍按索引老降（OR 语义，时间新不能把索引老救回来） */
  {
    const msgs = Array.from({ length: 60 }, () => mkTool('f'));
    msgs[5] = mk(1800000000000 - 1000); /* 下标 5 < oldLine(18) = 索引老；戳距 now 仅 1 秒 */
    slimHistory(msgs, { sessionId: '__age_d__', now: 1800000000000 });
    const c = msgs[5].content;
    ok('⑫时间判老·索引老时间新仍降老档（OR语义）',
      c.includes('[已瘦身·仅留指针'),
      'len=' + c.length + ' head=' + JSON.stringify(c.slice(0, 40)));
  }

  /* ⑫e 本轮保护区内时间再老也不降（守 turnStart 红线，先于判老） */
  {
    const msgs = Array.from({ length: 30 }, () => mkTool('old ' + 'a'.repeat(3000)));
    msgs.push({ role: 'user', content: '改一下那个文件' });
    const ts = 1800000000000 - 3 * 24 * 60 * 60 * 1000; /* 三天前 */
    msgs.push({ role: 'tool', content: 'M'.repeat(3000), at: ts });
    msgs.push(mk(ts));
    const beforeA = msgs[msgs.length - 2].content;
    const beforeB = msgs[msgs.length - 1].content;
    slimHistory(msgs, { sessionId: '__age_e__', now: 1800000000000 });
    ok('⑫时间判老·本轮保护区内三天前的戳也不降（turnStart 红线优先）',
      msgs[msgs.length - 2].content === beforeA && msgs[msgs.length - 1].content === beforeB,
      'lenA=' + msgs[msgs.length - 2].content.length + ' lenB=' + msgs[msgs.length - 1].content.length);
  }

  /* ⑫f 纯函数确定性：同输入同 now 跑两遍，判老结果一致（喂假时钟可复现）。
   * 注：原文落盘文件名带 Date.now() 毫秒戳，逐字比对会差在文件名上 ——
   * 那是落盘副作用不是判老不确定性，所以比档位与字数口径（剥掉文件名比）。 */
  {
    const tag = (c) => String(c).replace(/\.state\/slim\/[^，\]]+/g, 'P');
    const b1 = build(NOW0 - 31 * 60 * 1000);
    const b2 = build(NOW0 - 31 * 60 * 1000);
    slimHistory(b1, { sessionId: '__age_f__', now: NOW0 });
    slimHistory(b2, { sessionId: '__age_f__', now: NOW0 });
    const lvlOf = (c) => (c.includes('仅留指针') ? 2 : (c.includes('[已瘦身') ? 1 : 0));
    ok('⑫时间判老·同输入同now两次判老一致（纯函数确定性）',
      lvlOf(b1[45].content) === lvlOf(b2[45].content) && tag(b1[45].content) === tag(b2[45].content),
      'L1=' + lvlOf(b1[45].content) + ' L2=' + lvlOf(b2[45].content));
  }

  /* ⑫g _at 兜底口径：只有 _at 没有 at 也要认（与仓内 at ?? _at 一个口径） */
  {
    const msgs = Array.from({ length: 60 }, () => mkTool('f'));
    msgs[45] = { role: 'tool', content: 'M'.repeat(3000), _at: NOW0 - 31 * 60 * 1000 };
    slimHistory(msgs, { sessionId: '__age_g__', now: NOW0 });
    const c = msgs[45].content;
    ok('⑫时间判老·只有_at的越线消息也降老档（at ?? _at 口径）',
      c.includes('[已瘦身·仅留指针'),
      'len=' + c.length + ' head=' + JSON.stringify(c.slice(0, 40)));
  }
}

fs.rmSync(join(here, '..', '.tmp-check-slim'), { recursive: true, force: true });
console.log('\n' + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail ? 1 : 0);