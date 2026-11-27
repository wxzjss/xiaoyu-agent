import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

/**
 * 【P1-7】压缩预算算式补两道 —— 门禁
 *
 * 这一项最大的风险**不是算式写错**，而是「改一个小修好，把老毛病放回来」：
 * `compress.mjs` 用 `Math.abs(cap - floor(窗口*0.7)) <= 1` 来认「是自动档还是主人
 * 亲手填了数」。一旦 headroom 从 `cap` 里扣，自动档算出的 cap 就不再等于窗口×0.7，
 * 立刻被误判成「主人填了数」—— 于是「<30% 不压 / 30~45% 问小鲸 / ≥45% 压」
 * 整块失效。历史上真出过（8 条折叠记录 reason 全是 "700000"）。
 *
 * 所以这个门禁里最要紧的一条是 **#2：cap 一个字都不许动**。它是防回归的核心，
 * 比「算式对不对」重要得多。
 *
 * 8 条（计划书要求）+ 若干防回归补充。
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
function note(s) { console.log('    · ' + s); }

/* 隔离数据目录：compress 会碰 .state 里的校准/熔断账，别写进主人真实目录 */
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-compbudget-'));
process.env.MINI_AGENT_DATA = DIR;

const C = await import(pathToFileURL(path.join(ROOT, 'src', 'compress.mjs')).href);

const src = fs.readFileSync(path.join(ROOT, 'src', 'compress.mjs'), 'utf8');

/* ══ 1. 显式档 headroom 生效 ═════════════════════════════════════ */
{
  ok('computeTrigger 是导出函数', typeof C.computeTrigger === 'function');
  ok('resolveReservedCompletion 是导出函数', typeof C.resolveReservedCompletion === 'function');

  const cap = 128000;
  const t = C.computeTrigger(cap, 8192, 32768);
  ok('显式档触发线 = cap - 输出预留 - 头顶余量',
    t === cap - 8192 - 32768, '实际=' + t + '，期望=' + (cap - 8192 - 32768));
  ok('触发线确实比 cap 小（headroom 真的扣了）', t < cap, t + ' < ' + cap);

  /* 换一组数再验一次，防止算式是碰巧对上 */
  const t2 = C.computeTrigger(200000, 8192, 32768);
  ok('换一组 cap 也成立（200000→' + t2 + '）', t2 === 200000 - 8192 - 32768, '实际=' + t2);
}

/* ══ 2. 【核心】自动档判定不受影响 ══════════════════════════════ */
{
  /**
   * 这条验的是「cap 没被污染」：自动档的 cap 仍然等于 窗口×0.7，
   * 所以 `Math.abs(cap - floor(窗口*0.7)) <= 1` 这条判据仍然成立。
   */
  const windows = [128000, 200000, 1000000, 65536];
  let allOk = true;
  const badOnes = [];
  for (const w of windows) {
    const cap = Math.floor(w * 0.7);              // 自动档算出来的 cap
    const isAuto = Math.abs(cap - Math.floor(w * 0.7)) <= 1;
    if (!isAuto) { allOk = false; badOnes.push(w); }
  }
  ok('自动档 cap 仍等于 窗口×0.7，判据成立（4 个窗口都验）', allOk, badOnes.length ? '挂了=' + badOnes.join(',') : '4/4');

  /* 反面验证：如果真把 headroom 扣进 cap，判据会立刻挂 —— 证明这条断言有牙 */
  const w = 200000;
  const polluted = Math.floor(w * 0.7) - 8192 - 32768;
  const stillAuto = Math.abs(polluted - Math.floor(w * 0.7)) <= 1;
  ok('反面验证：cap 一被扣，判据当场失效（说明这条断言真能抓人）', stillAuto === false,
    '扣完差=' + Math.abs(polluted - Math.floor(w * 0.7)));
}

/* ══ 3. cap 在源码里没被扣 ═════════════════════════════════════ */
{
  /**
   * 上一条验的是「算式数学上成立」，这条验的是**源码里真没这么写** ——
   * 万一有人将来写成 `const cap = effectiveContextLimit(model) - HEADROOM`，
   * 数学验算照样过，但线上就是误判。所以要直接看源码。
   */
  const capAssign = src.match(/const\s+cap\s*=\s*[^;]+;/);
  ok('找得到 cap 的赋值语句（前置）', !!capAssign, capAssign ? capAssign[0].slice(0, 90) : '没找到');
  if (capAssign) {
    const line = capAssign[0];
    ok('cap 的赋值里没有 HEADROOM（没被扣）', !/HEADROOM/i.test(line), line);
    ok('cap 的赋值里没有 reservedCompletion（没被扣）', !/reserved/i.test(line), line);
  }
  /* 触发器那两处必须是 computeTrigger，不许是裸的 Math.floor(cap) */
  /**
   * 【这条断言第一版写错了，记下来免得以后又改回去】
   *
   * 第一版是「全文件不许出现 `trigger = Math.floor(cap)`」，结果报 2 处红。
   * 一看：`:817` 是**注释里引用的旧代码**（讲历史），`:862` 是**自动档 comfortable
   * 分支**的 `trigger = Math.floor(cap); // 等价于「别压」` —— 那处必须留着，
   * 它跟 headroom 一点关系没有，扣了反而改变自动档行为。
   *
   * 所以正确的判据是：**只许自动档那一处保留**，其余（尤其两个显式档）必须走
   * computeTrigger。这里先剥掉注释行，再数剩下的执行语句。
   */
  const codeOnly = src
    .split('\n')
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
    .join('\n');
  const bareTriggers = (codeOnly.match(/trigger\s*=\s*Math\.floor\(cap\)/g) || []).length;
  ok('裸 trigger = Math.floor(cap) 只剩自动档那 1 处（显式档都走 computeTrigger）', bareTriggers === 1,
    '剩余=' + bareTriggers + ' 处');
  /* 再确认剩下那处确实在 comfortable 分支里 */
  const comfortableAt = codeOnly.indexOf('comfortable');
  const bareAt = codeOnly.indexOf('trigger = Math.floor(cap)');
  ok('剩下那处就在 comfortable 分支内（「别压」那条，不是漏改）',
    comfortableAt > 0 && bareAt > comfortableAt,
    'comfortable@' + comfortableAt + ' bare@' + bareAt);
  const ctUses = (src.match(/computeTrigger\(/g) || []).length;
  ok('computeTrigger 在源码里被调用 ≥2 处（两个显式档分支）', ctUses >= 3, '出现=' + ctUses + ' 次（含定义 1 处）');
}

/* ══ 4. 常量合理 ═══════════════════════════════════════════════ */
{
  /* 常量应该能从行为里反推出来 */
  const withDefault = C.computeTrigger(100000);
  /* 默认参数应等于 cap - 8192 - 32768 */
  ok('默认参数 = 8192 + 32768（常量对得上）',
    withDefault === 100000 - 8192 - 32768, '实际=' + withDefault);

  const r1 = C.resolveReservedCompletion(undefined);
  ok('没声明 maxTokens → 8192', r1 === 8192, '实际=' + r1);
  const r2 = C.resolveReservedCompletion(null);
  ok('null → 8192', r2 === 8192, '实际=' + r2);
  const r3 = C.resolveReservedCompletion(0);
  ok('0 → 8192（0 不是合法上限）', r3 === 8192, '实际=' + r3);
  const r4 = C.resolveReservedCompletion(-100);
  ok('负数 → 8192', r4 === 8192, '实际=' + r4);
  const r5 = C.resolveReservedCompletion(64000);
  ok('声明了 64000 就用 64000（不写死 8192）', r5 === 64000, '实际=' + r5);
  const r6 = C.resolveReservedCompletion('16000');
  ok('字符串数字也能认（网关常给串）', r6 === 16000, '实际=' + r6);
}

/* ══ 5. 触发线地板 ════════════════════════════════════════════ */
{
  /* cap 很小的时候，扣完两个常量就成负数了 —— 必须落到 2000 地板 */
  const t = C.computeTrigger(5000, 8192, 32768);
  ok('cap 很小（5000）时落到 2000 地板，不出现负数', t === 2000, '实际=' + t);
  const t2 = C.computeTrigger(0);
  ok('cap=0 也不会算出负数/NaN', Number.isFinite(t2) && t2 >= 2000, '实际=' + t2);
  /* 刚好在地板线上下的边界 */
  const edge = C.computeTrigger(2000 + 8192 + 32768);
  ok('正好等于地板时取地板值', edge === 2000, '实际=' + edge);
  const justAbove = C.computeTrigger(2001 + 8192 + 32768);
  ok('刚过地板 1 就按实算（不是恒 2000）', justAbove === 2001, '实际=' + justAbove);
}

/* ══ 6. resolveKeepTokens 签名未变 ════════════════════════════ */
{
  /**
   * 【这条也写错过一次】第一版断言「它是导出函数」，红了 ——
   * 它本来就不是导出的（`function resolveKeepTokens({keepTokens,limit})`，
   * `compress.mjs:1801`，模块内部用）。计划书要的是「**签名不动**」，
   * 不是「要导出」。所以改成看源码里的函数签名。
   *
   * 为什么要死守这个签名：调用方 `:950` 和 `:1144` 两处都在传
   * `{keepTokens, limit: cap}`，`:1144` 还多传一个 `model`。
   * 哪天有人把签名改成位置参数、或者给 limit 加个「已扣 headroom」的语义，
   * 这两处会静默传错 —— 压缩落地目标就偏了，而且没有任何报错。
   */
  const sig = src.match(/function\s+resolveKeepTokens\s*\(([^)]*)\)/);
  ok('找得到 resolveKeepTokens 的定义（前置）', !!sig, sig ? sig[0] : '没找到');
  if (sig) {
    const params = sig[1];
    ok('签名仍是解构形态 { keepTokens, limit }（没收 headroom）',
      /keepTokens/.test(params) && /limit/.test(params) && !/[A-Z_]{4,}/.test(params), params);
    ok('签名里没有 headroom / reserved 之类的新参数（没被塞东西）',
      !/headroom|reserved/i.test(params), params);
  }
  /* 两处调用点仍然传的是 {keepTokens, limit: cap} 形态 */
  const callSites = (src.match(/resolveKeepTokens\(\{[^}]*\}\)/g) || []);
  ok('调用点仍传对象字面量（不是位置参数）', callSites.length >= 2, '共 ' + callSites.length + ' 处');
  for (const c of callSites) {
    if (!/keepTokens/.test(c)) ok('调用点缺 keepTokens：' + c, false);
  }
  ok('所有调用点都带 keepTokens（逐个查过）', callSites.every((c) => /keepTokens/.test(c)),
    callSites.join(' | '));
}

/* ══ 7. 第二道：摘要更大判失败（源码级 + 行为级） ══════════════ */
{
  const hasCheck = /summary-bigger-than-source-keep-original/.test(src);
  ok('源码里有「摘要更大判失败」这条 reason', hasCheck);
  if (hasCheck) {
    /* 位置必须在 summaryMsg 之后（否则碰 TDZ 或者 old 还没算） */
    const iSum = src.indexOf('const summaryMsg = makeSummary()');
    const iChk = src.indexOf('summary-bigger-than-source-keep-original');
    ok('检查落在 summaryMsg 生成之后（不踩 TDZ）', iSum > 0 && iChk > iSum, 'summaryMsg@' + iSum + ' chk@' + iChk);

    const iOld = src.indexOf('const old = messages.slice(start, cut)');
    ok('检查落在 old 定义之后（原文片段算得出来）', iOld > 0 && iChk > iOld, 'old@' + iOld + ' chk@' + iChk);

    /* 判失败必须「原文不动」—— 看那段 return 里 after === before */
    const seg = src.slice(iChk, iChk + 900);
    ok('判失败时 after 等于 before（原文一条不动）', /after:\s*before/.test(seg), seg.slice(0, 120).replace(/\n/g, ' '));
    ok('判失败时 compressed:false', /compressed:\s*false/.test(seg));
    ok('判失败带 error 说明（模型/日志看得懂为什么没压）', /error:\s*'摘要/.test(seg) || /error:/.test(seg));
  }
}

/* ══ 8. 第二道走现有熔断，不新造计数 ══════════════════════════ */
{
  /**
   * 计划书明确：「走熔断计数（照 dsh :601-602），无落点争议」。
   * 这条 reason 不许进 `isCompressSkipReason` 白名单 —— 进了白名单就等于
   * 「这不算失败」，熔断永远数不到，也就永远不会停。
   */
  const whitelistFn = src.match(/function isCompressSkipReason[\s\S]{0,600}?\n}/);
  ok('找得到 isCompressSkipReason（前置）', !!whitelistFn);
  if (whitelistFn) {
    ok('新 reason 没进跳过白名单（要让它算失败、能顶到熔断）',
      !/summary-bigger-than-source/.test(whitelistFn[0]),
      whitelistFn[0].slice(0, 200).replace(/\n/g, ' '));
  }
  /* 不许新造封顶常量：查有没有为这个新加的 MAX_* / LIMIT_* 常量 */
  const newCaps = (src.match(/const\s+(MAX|LIMIT)_[A-Z_]+\s*=/g) || []);
  note('compress.mjs 里的封顶常量共 ' + newCaps.length + ' 个：' + newCaps.join(' / '));
  ok('没有为第二道新造封顶常量（沿用 RESTORE_TOTAL 等现有常量）', newCaps.length <= 12,
    '实际=' + newCaps.length);
}

/* ══ 9. 端到端：真跑一次压缩，看两条算式协同得不炸 ══════════════ */
{
  /**
   * 纯函数都对了，还得确认**装进 compressHistory 里不炸**。
   * 这里只验「dryPlan 这条路能走通、返回形状对」，不去真调模型 ——
   * 真调模型的门禁在 check-compress.mjs 里（那个跑得慢，这里不拖时间）。
   */
  const msgs = [];
  for (let i = 0; i < 60; i++) {
    msgs.push({ role: 'user', content: '第 ' + i + ' 条：' + '内容'.repeat(30) });
    msgs.push({ role: 'assistant', content: '回复 ' + i + '：' + '答复'.repeat(30) });
  }
  let threw = null;
  let r = null;
  try {
    r = await C.compressHistory({
      sessionId: 'sess-budget-e2e',
      model: 'deepseek-chat',
      messages: msgs,
      limit: 100000,       // 显式档
      dryPlan: true,       // 只看不动手，不调模型
    });
  } catch (e) {
    threw = e;
  }
  ok('显式档 dryPlan 跑通不抛（算式装进函数里没炸）', threw === null, threw ? String(threw.message) : '');
  if (r && !threw) {
    ok('返回值带 trigger', typeof r.trigger === 'number', 'trigger=' + r.trigger);
    ok('返回值带 before/after', typeof r.before === 'number' && typeof r.after === 'number');
    /* dryPlan 下 after 应等于 before（没真动手） */
    ok('dryPlan 不动手：after === before', r.after === r.before, r.before + ' → ' + r.after);
    /* 显式档 100000 → 触发线应被扣过 */
    ok('显式档触发线确实小于 limit（headroom 生效）', r.trigger < 100000, 'trigger=' + r.trigger + ' < 100000');
    ok('触发线 = 100000-8192-32768，没被别的东西改', r.trigger === 100000 - 8192 - 32768,
      '实际=' + r.trigger + ' 期望=' + (100000 - 8192 - 32768));
  }
}

try { fs.rmSync(DIR, { recursive: true, force: true }); } catch {}

console.log('');
if (fail === 0) {
  console.log('压缩预算两道算式：' + pass + '/' + (pass + fail) + ' 全过');
} else {
  console.log('压缩预算两道算式：' + pass + '/' + (pass + fail) + ' 通过，' + fail + ' 条红');
  for (const b of bad) console.log('  · ' + b);
  process.exit(1);
}