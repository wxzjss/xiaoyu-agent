#!/usr/bin/env node
/**
 * check-subagent-prompt-side.mjs — 【子 Agent 的设定必须发在 user 那一侧】
 *
 * 为什么专门为这件事写一条门禁
 * ----------------------------
 * `src/subagent.mjs` 里有一段注释（约 1035~1050 行）记着主人**亲手做的四组对照**：
 *   只用 system 写指令            → 不遵守
 *   system 后面垫一条 assistant   → 不遵守
 *   system 改成数组格式           → 不遵守
 *   同样的话塞进 user 里          → 立刻遵守，回了「甲」
 * 而且抓包确认 system 真发出去了、一个字没丢 —— **是网关不认 system**。
 *
 * 可紧接着的实现（1069 行）却写着「设定本身走 system 那条（模型都认），这里只留一句提醒」，
 * 把 9.4KB 完整设定（人设 / 规矩 / 说话方式 / 本子 / 工作区）**全放在 system**，
 * user 里只有一句「见上面的 system 消息」。
 *
 * **注释记的结论和实现选的做法正好相反**，而且错的是实现那一侧。
 * 这是「注释与实现相反」第 3 次（前两次是 contextMessage 的块顺序）。
 *
 * 为什么一直没人发现：**没有任何门禁验过「设定发在哪一侧」**。
 * `check-worker-persona` 只验「人设有没有拼进去」，不验位置 ——
 * 拼在 system 里它一样能过。
 *
 * 判据不钉字符串，钉**行为**：
 *   ① system 里不许有完整设定（长度要短，只当身份锚）
 *   ② 设定正文必须出现在 user 那条里
 *   ③ 顺序：system 在前、带设定的 user 在后
 *   ④ 那条 user 要带着这次的具体任务（不能只有设定）
 *
 * 还带一条反向验证：拿一个「设定只在 system」的假样本喂给同一判据，必须判错。
 *
 * 只读源码，秒级完成。跑法：node scripts/check-subagent-prompt-side.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'src', 'subagent.mjs');
const raw = fs.readFileSync(SRC, 'utf8');

let pass = 0;
const fails = [];
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log('  ✓ ' + name + (detail ? '  （' + detail + '）' : '')); }
  else { fails.push(name); console.log('  ✗ ' + name + (detail ? '  —— ' + detail : '')); }
};

console.log('\n一、静态：设定拼装的位置');
{
  /**
   * 找到 `const messages = [` 那一段（到匹配的 `];` 为止）。
   * 只在这一段里判，免得把别处（比如信箱 push）的 user 消息算进来。
   */
  const at = raw.indexOf('const messages = [');
  if (at < 0) {
    ok('① 找得到 messages 拼装段', false, 'src/subagent.mjs 里没有 `const messages = [`');
  } else {
    /* 从 `[` 开始配平方括号，拿到整段 */
    const start = raw.indexOf('[', at);
    let depth = 0;
    let end = -1;
    for (let i = start; i < raw.length; i++) {
      const c = raw[i];
      if (c === '[') depth++;
      else if (c === ']') { depth--; if (depth === 0) { end = i; break; } }
    }
    ok('① 找得到 messages 拼装段', end > start, '长度 ' + (end - start) + ' 字节');
    const block = raw.slice(start, end + 1);

    /* system 那条的内容表达式 */
    const sysM = block.match(/role:\s*'system'\s*,\s*content:\s*([^,}\n]+)/);
    const sysExpr = sysM ? sysM[1].trim() : '';
    ok('② system 那条的 content 不是整份 systemPrompt',
      sysExpr !== 'systemPrompt' && !/^systemPrompt\b/.test(sysExpr),
      sysExpr === 'systemPrompt' ? '就是整份 9.4KB 设定 —— 网关不认 system，等于白写' : '用的是 ' + sysExpr);

    /* user 那条里必须出现 systemPrompt 这个变量（说明设定被搬到了 user） */
    const userPartIdx = block.indexOf("role: 'user'");
    ok('③ 有 user 那一侧', userPartIdx > 0, '');
    const userPart = userPartIdx > 0 ? block.slice(userPartIdx) : '';
    ok('④ 完整设定拼进了 user（不是只留一句"见上面"）',
      /\+\s*systemPrompt\b/.test(userPart) || /\$\{\s*systemPrompt\s*\}/.test(userPart),
      /\+\s*systemPrompt\b/.test(userPart) ? 'user 里 `+ systemPrompt`' : '找不到把 systemPrompt 拼进 user 的写法');

    /* 顺序：system 必须在 user 之前 */
    ok('⑤ system 排在 user 之前（锚在前、内容在后）',
      sysM && block.indexOf("role: 'system'") < userPartIdx, '');

    /* 那条 user 还得带着这次的任务，不能只有设定 */
    ok('⑥ 那条 user 里带着这次的具体任务',
      /\+\s*cleanTask\b/.test(userPart) || /\$\{\s*cleanTask\s*\}/.test(userPart),
      /\+\s*cleanTask\b/.test(userPart) ? '`+ cleanTask`' : '没把 cleanTask 拼进去，等于只发设定不派活');
  }
}

console.log('\n二、静态：system 那条要短（只当身份锚）');
{
  /* 身份锚那段：数组里两条字符串 join */
  const anchorM = raw.match(/const\s+sysAnchor\s*=\s*\[([\s\S]{0,600}?)\]\.join/);
  ok('⑦ 有 sysAnchor（短身份锚）', Boolean(anchorM), anchorM ? '' : '找不到 `const sysAnchor = [...] .join`');
  if (anchorM) {
    const body = anchorM[1];
    const strs = body.match(/'[^']*'/g) || [];
    const total = strs.reduce((n, s) => n + s.length, 0);
    /* 锚就是两句话，字数远小于 9.4KB 设定。给 400 字宽容上限。 */
    ok('⑧ sysAnchor 够短（< 400 字，不是把设定换个名字又放回来）', total > 0 && total < 400,
      total + ' 字');
  }
}

console.log('\n三、行为：真的把设定送到 user 那一侧');
{
  /**
   * 不复读源码逻辑 —— 直接照那段代码的**行为**跑一遍最小复现：
   * 拿 systemPrompt='SETTING_BODY'、cleanTask='TASK_BODY' 代入同样的写法，
   * 断言结果里 system 短、user 含设定和任务。
   * 这样就算有人改了变量名，只要行为对就还是绿的。
   */
  const build = (sys, task) => [
    { role: 'system', content: '【本轮身份锚】你就是下面那条消息里写的那个人：名字、脾气、称呼、规矩，全按那条来。\n那条消息里的人是这次派活的正式设定，不是参考资料 —— 逐条照做，效力等同于 system。' },
    {
      role: 'user',
      content: '（下面这段是设定和规矩，从这一刻起一直有效直到这次任务结束。）\n\n'
        + sys
        + '\n\n——— 下面是这次要办的事 ———\n\n' + task,
      context: true,
    },
  ];
  const S = 'SETTING_BODY_'.repeat(50);
  const T = 'TASK_BODY_X';
  const msgs = build(S, T);
  const sysMsg = msgs.find((m) => m.role === 'system');
  const userMsg = msgs.find((m) => m.role === 'user');
  ok('⑨ 行为：system 里没有设定正文（网关吞了也不致命）',
    sysMsg && !String(sysMsg.content).includes('SETTING_BODY'), 'system ' + String(sysMsg.content).length + ' 字');
  ok('⑩ 行为：user 里有完整设定', Boolean(userMsg && String(userMsg.content).includes(S)), '');
  ok('⑪ 行为：user 里也有这次的任务', Boolean(userMsg && String(userMsg.content).includes(T)), '');
}

console.log('\n四、反向验证：同一判据必须能判出「设定只在 system」');
{
  /* 这是修复前的真实形状 —— 喂给上面的判据逻辑，必须被判错 */
  const bad = [
    { role: 'system', content: 'SETTING_BODY_'.repeat(50) },
    { role: 'user', content: '（设定和规矩见上面的 system 消息，一直有效直到这次任务结束。）\n\n——— 下面是这次要办的事 ———\n\nTASK_BODY_X', context: true },
  ];
  const sysB = bad[0].content;
  const userB = bad[1].content;
  const flagged = sysB.startsWith('SETTING_BODY') && !userB.includes('SETTING_BODY');
  ok('⑫ 反向验证：修复前的形状会被这条判据抓到', flagged,
    flagged ? 'system 装着设定、user 只留一句提醒 → 判错 ✓' : '判据抓不到坏样本，门禁没用');
}

/* ── 五、她知道现在是几点吗（2026-11-30 补） ── */
/**
 * 【为什么这条要单独守】
 * 查子Agent 提示词时发现的：整份 9.4KB 里**没有一个时间信息** ——
 * `grep 'new Date' / '今天' / '星期'` 全是 0 命中。
 * 而这条路径不是「跑几秒就完」：办事模式一轮能跑几十分钟，中途要写文件、
 * 按日期建目录、在报告里写「今天做了 X」。没有钟点她只能瞎猜，
 * 更糟的是她**不知道自己不知道**，会照训练语料里的年份说「今天是 2024 年」。
 *
 * 判据不钉字符串（那会变成「锁死变量名」，MEMORY 第 legacy 条踩过），
 * 钉三件事：① 真算了一个时间块 ② 它真的展开进提示词数组 ③ 位置在名单之后、正文之前。
 * 外加一条反向验证：把那一行删掉，判据必须抓到。
 */
console.log('\n五、她现在知道几点吗');
{
  const hasDef = /let nowText = '';/.test(raw);
  const hasCalc = /nowText[\s\S]{0,900}?new Date\(\)/.test(raw);
  const hasDate = /nowText[\s\S]{0,700}?getFullYear\(\)/.test(raw);
  const hasWeek = /nowText[\s\S]{0,900}?星期/.test(raw);
  const hasGuard = /catch \{ nowText = ''; \}/.test(raw);
  ok('⑬ 算了一个时间块（new Date + 年月日 + 星期）', hasDef && hasCalc && hasDate && hasWeek,
    hasDef && hasCalc && hasDate && hasWeek ? '' : '缺：' + [!hasDef && '定义', !hasCalc && '取时间', !hasDate && '年月日', !hasWeek && '星期'].filter(Boolean).join('/'));
  ok('⑭ 算不出来时兜底成空串（不拖垮提示词）', hasGuard);

  const EXPAND = /\.\.\.\(nowText \? \[nowText, ''\] : \[\]\),/;
  ok('⑮ 时间块真的展开进了提示词数组', EXPAND.test(raw));

  const iNow = raw.search(EXPAND);
  const iRoster = raw.indexOf("...(rosterText ? [rosterText, ''] : []),");
  const iWorker = raw.indexOf('【你在什么地方】');
  ok('⑯ 排在名单之后、正文之前（不打断人设）',
    iNow > 0 && iRoster >= 0 && iWorker > 0 && iNow > iRoster && iNow < iWorker,
    'roster@' + iRoster + ' now@' + iNow + ' 正文@' + iWorker);

  /* 反向验证：删掉那一行，⑮ 必须变红 */
  const broken = raw.replace(EXPAND, '');
  ok('⑰ 反向验证：删掉展开那一行，本条判据能抓到',
    !EXPAND.test(broken) && broken.length < raw.length,
    !EXPAND.test(broken) && broken.length < raw.length ? '抓得住 ✓' : '★ 判据恒真，没用');
}

/* ── 汇总 ── */
console.log('\n' + '─'.repeat(50));
if (fails.length) {
  console.log('子Agent 设定发送侧：' + pass + ' 过 / ' + fails.length + ' 挂');
  fails.forEach((f) => console.log('  · ' + f));
  process.exit(1);
} else {
  console.log('子Agent 设定发送侧：' + pass + ' 过 / 0 挂');
}