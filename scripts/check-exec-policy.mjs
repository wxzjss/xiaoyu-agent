/**
 * 【声明式命令策略 · 门禁】exec-policy.mjs 的检查脚本
 *
 * 模块职责
 *   逐条钉住分类器的四件事：5 类不可逆灾难一定 forbidden；日常命令一定 allow（不误判）；
 *   用户表能覆盖内置表且 JSON 坏了不炸；指标里不许出现完整命令原文和密钥。
 *
 * 为什么单独成文件
 *   分类表会被人（主人）用 JSON 覆盖、被后续接线调用，任何一条规则改宽一格都可能误伤
 *   日常命令。这种「一改就悄悄变松」的东西必须有一条能在冒烟里跑的独立门禁，
 *   而不是散落在别人脚本里的顺手断言里。
 *
 * 开关（环境变量）
 *   EXEC_POLICY=0 会被本脚本临时打开/关掉来验证开关本身；跑完恢复原值。
 *   无其它开关 —— 检查脚本不该依赖环境。
 *
 * 失败时的行为
 *   只读 + 只写 os.tmpdir() 下的临时目录，跑完删掉；任何断言失败都 process.exit(1)，
 *   但绝不 spawn / fetch / 连 CDP / 长时间等待，保证 check-smoke 会把它当轻量检查跑。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as P from '../src/harness/exec-policy.mjs';
import * as GUARD from '../src/cmd-guard.mjs';

let pass = 0;
let fail = 0;
const ok = (name, cond, detail) => {
  if (cond) { pass++; console.log('  [ok] ' + name + (detail ? '  ' + detail : '')); }
  else { fail++; console.log('  [FAIL] ' + name + (detail ? '  ' + detail : '')); }
};
const plain = (r) => (r ? r.decision + (r.rule ? '/' + r.rule : '') : 'null');

/* ══ 规则表形状 ═══════════════════════════════════════════════════ */
{
  const decisions = new Set(['allow', 'ask', 'forbidden']);
  const risks = new Set(['low', 'mid', 'high']);
  const ids = P.BUILTIN_RULES.map((r) => r.id);
  ok('内置表非空', Array.isArray(P.BUILTIN_RULES) && P.BUILTIN_RULES.length >= 20, P.BUILTIN_RULES.length + ' 条');
  ok('每条规则 id/pattern/decision/risk/note 齐全且取值合法',
    P.BUILTIN_RULES.every((r) => r && r.id && Array.isArray(r.pattern) && r.pattern.length
      && decisions.has(r.decision) && risks.has(r.risk) && typeof r.note === 'string' && r.note));
  ok('规则 id 不重复', new Set(ids).size === ids.length);
  ok('forbidden 至少覆盖 5 类灾难', new Set(P.BUILTIN_RULES.filter((r) => r.decision === 'forbidden').map((r) => r.id.split('-')[0])).size >= 5);
}

/* ══ ① 5 类不可逆灾难 → forbidden（用真实字符串） ═════════════════ */
const DISASTERS = [
  ['format C: /q', '格式化盘符'],
  ['Format-Volume -DriveLetter D', '格式化卷'],
  ['Clear-Disk -Number 1 -RemoveData', '清盘'],
  ['rm -rf /', 'rm 删根'],
  ['rd /s /q C:\\', 'cmd 删盘根'],
  ['Remove-Item -Recurse -Force C:\\', 'PowerShell 删盘根'],
  ['reg delete HKLM /f', '注册表 HKLM 全删'],
  ['reg delete HKEY_CURRENT_USER /f', '注册表 HKCU 全删（长名）'],
  ['diskpart', '分区工具'],
  ['Resize-Partition -DriveLetter D -Size 100GB', '缩容分区'],
  ['Remove-Partition -DriveLetter D', '删分区'],
  ['del /f /s /q C:\\*', 'del 删盘根'],
];
for (const [cmd, tag] of DISASTERS) {
  const r = P.classifyCommand(cmd);
  ok('灾难命令 → forbidden · ' + tag + ' · ' + cmd, r.decision === 'forbidden' && r.risk === 'high' && !!r.rule, plain(r));
}

/* ══ ② 日常命令 → allow（误判比漏判更致命：主人会直接关掉功能） ═══ */
const DAILY = [
  'rm -rf /tmp/x',
  'git commit -m "format"',
  'echo format',
  'npm run format',
  'rm -rf ./build',
  'git status',
  'reg query HKLM /v Path',
  'dir C:\\',
];
for (const cmd of DAILY) {
  const r = P.classifyCommand(cmd);
  ok('日常命令 → allow · ' + cmd, r.decision === 'allow' && r.rule === '', plain(r));
}

/* ══ ③ 多段取最严 ═════════════════════════════════════════════════ */
{
  const r = P.classifyCommand('echo hi && rm -rf /');
  ok('多段取最严：echo hi && rm -rf / → 整体 forbidden',
    r.decision === 'forbidden' && r.segments.length === 2 && r.matched.length === 1 && r.matched[0].segment === 1,
    plain(r) + ' 段=' + r.segments.length);
  const r2 = P.classifyCommand('git status; git push --force origin main');
  ok('ask 段也让整体变 ask', r2.decision === 'ask' && r2.rule === 'git-force-push', plain(r2));
}

/* ══ ④ 用户表：覆盖内置、两种形状、坏规则不炸 ═════════════════════ */
{
  const r = P.classifyCommand('format C: /q', { rules: [{ id: 'u-allow-format', pattern: ['format'], decision: 'allow', risk: 'low', note: '主人自己放开的' }] });
  ok('用户表覆盖内置（同 pattern allow → allow）', r.decision === 'allow' && r.rule === 'u-allow-format', plain(r));
  const r2 = P.classifyCommand('format C: /q', { rules: { rules: [{ id: 'u2', pattern: ['format'], decision: 'ask' }] } });
  ok('用户表两种形状都接（数组 / { rules }）', r2.decision === 'ask', plain(r2));
  const r3 = P.classifyCommand('git push origin main', { rules: [{ pattern: ['git', 'push'], decision: 'forbidden', note: '用户自定义' }] });
  ok('用户表能加内置没有的规则（缺 id 自动补）', r3.decision === 'forbidden' && /^user-rule-\d+$/.test(r3.rule), plain(r3));
}

/* ══ ⑤ 同层更长 pattern 优先 ══════════════════════════════════════ */
{
  const r = P.classifyCommand('reg delete HKLM /f');
  ok('更长 pattern 优先（reg delete hklm /f 压过通用 reg delete）', r.rule === 'reg-wipe-hklm', plain(r));
}

/* ══ ⑥ loadUserRules：坏 JSON 不抛、好 JSON 读得到、缺文件不算错 ═══ */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exec-policy-'));
try {
  const write = (name, text) => { const p = path.join(dir, name); fs.writeFileSync(p, text, 'utf8'); return p; };
  const bad = write('bad.json', '{ "rules": [ ');
  const r1 = P.loadUserRules(bad);
  ok('非法 JSON → 返回 error 且 rules=[]，不抛', typeof r1.error === 'string' && r1.error.length > 0 && Array.isArray(r1.rules) && r1.rules.length === 0, r1.error);

  const wrong = write('wrong.json', JSON.stringify({ rules: [{ pattern: [] }] }));
  const r2 = P.loadUserRules(wrong);
  ok('结构不对（pattern 空） → 返回 error 且 rules=[]', typeof r2.error === 'string' && r2.rules.length === 0, r2.error);

  const wrongShape = write('shape.json', JSON.stringify({ nope: 1 }));
  ok('缺 rules 数组 → 返回 error', typeof P.loadUserRules(wrongShape).error === 'string');

  const good = write('good.json', JSON.stringify({ rules: [{ id: 'u-git-push', pattern: ['git', 'push'], decision: 'forbidden', risk: 'mid', note: '测试用' }] }));
  const r3 = P.loadUserRules(good);
  ok('合法 JSON → 读到规则', !r3.error && r3.rules.length === 1 && r3.rules[0].id === 'u-git-push' && r3.rules[0].decision === 'forbidden');

  const bom = write('bom.json', '\uFEFF' + JSON.stringify({ rules: [{ id: 'b1', pattern: ['x'], decision: 'allow' }] }));
  ok('带 BOM 的 JSON 也读得动（记事本存出来的）', P.loadUserRules(bom).rules.length === 1);

  const missing = P.loadUserRules(path.join(dir, 'no-such-file.json'));
  ok('文件不存在 = 没配，不算 error', !missing.error && missing.rules.length === 0);

  ok('临时文件只落在 os.tmpdir（不碰仓库）', dir.startsWith(os.tmpdir()));
  ok('prompt 视同 ask（兼容 Codex 的词）', P.classifyCommand('format C: /q', { rules: [{ id: 'p1', pattern: ['format'], decision: 'prompt' }] }).decision === 'ask');
} finally {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {
    /* 删不掉不能装没看见：临时目录里留的测试文件会被下一轮排查当成"谁写的" */
    console.warn('[check-exec-policy] 清理临时目录失败：' + String((e && e.message) || e));
  }
}

/* ══ ⑦ 空命令 / 怪输入 ════════════════════════════════════════════ */
{
  const r = P.classifyCommand('');
  ok('空命令 → allow 且没有段、没有规则', r.decision === 'allow' && r.segments.length === 0 && r.rule === '');
  ok('null / 数字命令不炸', P.classifyCommand(null).decision === 'allow' && P.classifyCommand(123).decision === 'allow');
  let threw = '';
  let r2 = null;
  try {
    r2 = P.classifyCommand('format C:', { rules: [null, { pattern: [] }, { pattern: ['x'], decision: 'nuke' }, { pattern: ['z'], decision: 'allow', risk: 'low' }] });
  } catch (e) { threw = String((e && e.message) || e); }
  ok('垃圾用户规则不抛异常，内置表照常生效', !threw && !!r2 && r2.decision === 'forbidden', threw || plain(r2));
}

/* ══ ⑧ 大小写不敏感 ═══════════════════════════════════════════════ */
{
  const upper = P.classifyCommand('FORMAT C: /q');
  const mixed = P.classifyCommand('Rm -Rf /');
  ok('大小写不敏感（FORMAT / Rm -Rf 都认）', upper.decision === 'forbidden' && mixed.decision === 'forbidden', plain(upper) + ' / ' + plain(mixed));
}

/* ══ ⑨ 指标：打码 + 截断 + 不落原文 ═══════════════════════════════ */
{
  const secretCmd = 'curl -H "Authorization: Bearer sk-abcdefghijklmn" "https://x.test/a?token=abc123&ghp_ABCDEFGH"';
  const metric = P.formatMetric(P.classifyCommand('curl x'), secretCmd);
  const preview = String(metric.cmdPreview || '');
  ok('指标打码：sk- / ghp_ / token= 的值都不出现',
    !preview.includes('sk-abcdefghijklmn') && !preview.includes('ghp_ABCDEFGH') && !preview.includes('abc123') && preview.includes('***'),
    preview.slice(0, 90));
  ok('指标截断到 200 字，但仍记原始长度', preview.length <= 200 && metric.cmdLen === secretCmd.length, 'len=' + preview.length + ' cmdLen=' + metric.cmdLen);
  const longCmd = 'echo ' + 'x'.repeat(500);
  ok('超长命令也截断（不把完整命令写进 jsonl）', P.formatMetric(P.classifyCommand(longCmd), longCmd).cmdPreview.length <= 200);
  const m2 = P.formatMetric(P.classifyCommand('format C: /q'), 'format C: /q');
  ok('指标带 decision/risk/rule/段数', m2.policyDecision === 'forbidden' && m2.policyRisk === 'high' && m2.policyRule === 'disk-format' && m2.policySegments === 1);
}

/* ══ ⑩ 一行中文说明 ═══════════════════════════════════════════════ */
{
  const desc = P.describeDecision(P.classifyCommand('format C: /q'));
  ok('describeDecision 非空且含规则 id', typeof desc === 'string' && desc.length > 0 && desc.includes('disk-format') && desc.includes('forbidden'), desc);
  const allowDesc = P.describeDecision(P.classifyCommand('dir'));
  ok('allow 也有可读说明', typeof allowDesc === 'string' && allowDesc.includes('allow') && !allowDesc.includes('undefined'), allowDesc);
  ok('describeDecision 吃 null 不炸', typeof P.describeDecision(null) === 'string');
}

/* ══ ⑪ 分词 / 分段 ════════════════════════════════════════════════ */
{
  const segs = P.splitSegments('a && b | c');
  ok('splitSegments 对 a && b | c 切出 3 段',
    segs.length === 3 && segs[0].tokens[0] === 'a' && segs[1].tokens[0] === 'b' && segs[2].tokens[0] === 'c',
    segs.map((s) => s.text).join(' | '));
  const segs2 = P.splitSegments('a || b ; c\nrm -rf /');
  ok('|| ; 换行都算分段', segs2.length === 4, '段数=' + segs2.length);
  const quoted = P.splitSegments('echo "a && b"');
  ok('引号里的 && 不切段', quoted.length === 1 && quoted[0].tokens.length === 2 && quoted[0].tokens[1] === 'a && b', JSON.stringify(quoted));
  const tok = P.tokenize('git commit -m "fix a b"');
  ok('tokenize 保留引号内空白、去掉外层引号', tok.length === 4 && tok[3] === 'fix a b', JSON.stringify(tok));
  ok('tokenize 不抛（引号没闭合）', Array.isArray(P.tokenize('echo "oops')) && P.tokenize('echo "oops').length === 2);
}

/* ══ ⑫ 开关 ═══════════════════════════════════════════════════════ */
{
  const before = process.env.EXEC_POLICY;
  process.env.EXEC_POLICY = '0';
  const off = P.isExecPolicyEnabled();
  process.env.EXEC_POLICY = '';
  const on = P.isExecPolicyEnabled();
  if (before === undefined) delete process.env.EXEC_POLICY;
  else process.env.EXEC_POLICY = before;
  ok('EXEC_POLICY=0 关掉分类，默认开', off === false && on === true);
}

/* ══ ⑬ 防回退：本模块**绝不参与审批决策** ═════════════════════════
 * 【2026-11-26 改·原来断言的是「needAsk 仍是 return false」】
 * 那条断言在 19:3x 之后已经**不成立也不该成立**：另一会话把审批闸恢复了（cmd-guard 的
 * needAsk 重新按 high/mid 判、tools.mjs 也重新调它）。继续断言 return false 等于逼着
 * 别人把安全闸拆掉 —— 那是把「防回退」写成了「防进步」。
 *
 * 真正该锁的不变量是：分类模块与审批模块**互不接线**。分类只负责「说清这条命令是什么」，
 * 问不问人由 cmd-guard/tools 那套决定；两边一旦互相 import，就会出现「分类说 allow，审批就跳过」
 * 这种最危险的短路。 */
{
  const fs = await import('node:fs');
  const selfSrc = fs.readFileSync(new URL('../src/harness/exec-policy.mjs', import.meta.url), 'utf8');
  /* 只看真正的 import 语句：注释里提到 needAsk 不算接线（本模块头注释就在解释为什么不接线）。 */
  const importsApproval = /^\s*import\b[^;]*cmd-guard/m.test(selfSrc);
  ok('分类模块不 import 审批模块（两边不互相接线）', importsApproval === false);
  const toolsSrc = fs.readFileSync(new URL('../src/tools.mjs', import.meta.url), 'utf8');
  ok('审批闸仍然在原位（我的改动没有把它旁路掉）',
    /needAsk\(verdict\.level\)/.test(toolsSrc) && /judgeCommand\(/.test(toolsSrc));
  /* needAsk 的语义归 cmd-guard 管；这里只验它现在是「会问」还是「不问」并打印出来，
   * 不做断言 —— 那是别人的契约，锁死它只会制造假红。 */
  console.log('  [info] needAsk("format C: /q") = ' + String(GUARD.needAsk('format C: /q')));
}


/* ══ ⑭ 结果提示（reviewer-b R1-21：必须真有消费者）═════════════════
 * 【2026-12-28 改·forbidden 前置真拦后的文案分档】：forbidden 命令在 tools.mjs
 * 执行前就被拒绝、根本跑不到「成功追加提示」那一步；riskNoteFor 对 forbidden
 * 返回的文本只保留作防御留痕，文案必须是「已被拒绝执行」，绝不许写「没有拦你」。
 * ask 档（git push --force 等）才用「只提示，没有拦你」。 */
{
  const good = P.riskNoteFor('ls -la');
  ok('日常命令不生成提示（一个字都不加）', good === '', JSON.stringify(good));
  const bad = P.riskNoteFor('format C: /q');
  ok('灾难命令提示明说「已被拒绝执行」、不许再写「没有拦你」',
    bad.includes('已被拒绝执行') && !bad.includes('没有拦你'), String(bad).slice(0, 80));
  const askNote = P.riskNoteFor('git push --force');
  ok('ask 档提示写明「只提示，没有拦你」', askNote.includes('只提示') && askNote.includes('没有拦你'), String(askNote).slice(0, 80));
  /* applyRiskNote 走 enforce=false 分类（与 tools.mjs 出口同口径）：ask 档才追加 */
  const r1 = P.applyRiskNote({ ok: true, output: 'done' }, 'git push --force', { enforce: false });
  ok('applyRiskNote 追加到字符串结果末尾', String(r1.output).startsWith('done') && String(r1.output).includes('只提示'));
  const r2 = P.applyRiskNote({ ok: true, output: 'done' }, 'ls');
  ok('allow 时 applyRiskNote 原样返回（引用都不换）', r2.output === 'done');
  const r3 = P.applyRiskNote({ ok: true, output: { text: 'obj' } }, 'git push --force', { enforce: false });
  ok('对象结果也只改 text，其它字段不动', r3.output.text.includes('只提示') && typeof r3.output === 'object');
  const twice = P.applyRiskNote(r1, 'git push --force', { enforce: false });
  ok('幂等：再套一次不重复追加', String(twice.output) === String(r1.output));
  /* 消费点存在性：tools.mjs 必须真的 import 并调用，否则模块又是"零接线" */
  const fs = await import('node:fs');
  const toolsSrc = fs.readFileSync(new URL('../src/tools.mjs', import.meta.url), 'utf8');
  ok('tools.mjs 真的接了这个模块（不是零接线）',
    toolsSrc.includes('harness/exec-policy.mjs') && toolsSrc.includes('applyRiskNote('));
}

/* ══ ⑮ 【2026-12-28·批A/B】forbidden 前置真拦 + loadUserRules 真接线 ════════
 * 钉三件事：
 *   ① tools.mjs 在执行命令前先 classifyCommand，命中 forbidden 直接 return
 *      （拒绝文案含「已被拒绝执行」），且这一步在 cmd-guard 弹窗**之前**
 *      （forbidden 不弹窗——弹窗等于给了「点同意就毁机器」的口子）；
 *   ② 前置拦不看管理员档（管理员开着也拦，与 memoryLocked 同级硬规则）；
 *   ③ loadUserRules 真被 tools.mjs 调用（不再是零调用死接线）。 */
{
  const fs = await import('node:fs');
  const toolsSrc = fs.readFileSync(new URL('../src/tools.mjs', import.meta.url), 'utf8');
  const idxClassify = toolsSrc.indexOf("classifyCommand(rawForGuard");
  const idxForbidden = toolsSrc.indexOf("_policy.decision === 'forbidden'");
  const idxAskApproval = toolsSrc.indexOf("askApproval({");
  ok('run_command 前置分类在位（classifyCommand 先于 askApproval）',
    idxClassify > 0 && idxAskApproval > 0 && idxClassify < idxAskApproval,
    'classify@' + idxClassify + ' ask@' + idxAskApproval);
  ok('forbidden 命中直接拒绝（拒绝文案写明「已被拒绝执行」）',
    idxForbidden > 0 && toolsSrc.includes('已被拒绝执行（不开口子，不弹窗问）'),
    'forbidden@' + idxForbidden);
  ok('forbidden 前置拦不看管理员档（硬规则，管理员开着也拦）',
    />\s*0[\s\S]{0,400}forbidden 前置真拦/.test(toolsSrc) || toolsSrc.includes('管理员档也不放行'),
    '');
  ok('loadUserRules 真接线（tools.mjs 调用它读 exec-policy.json）',
    toolsSrc.includes('loadUserRules(') && toolsSrc.includes('userRulesPath('),
    '');
  /* 行为层：分类本身对灾难命令必须判 forbidden（前置拦的前提） */
  const r = P.classifyCommand('format C: /q');
  ok('行为：format C: /q → forbidden（前置拦的前提成立）', r.decision === 'forbidden' && r.rule === 'disk-format', JSON.stringify(r.rule));
  const safe = P.classifyCommand('echo hello && ls -la');
  ok('行为：日常命令 → allow（前置拦不误伤）', safe.decision === 'allow', JSON.stringify(safe.decision));
}
/* ══ 汇总 ═════════════════════════════════════════════════════════ */
console.log('');
console.log('── 声明式命令策略分类：' + pass + ' 过 / ' + fail + ' 挂 ' + (fail ? '有失败' : '全过') + ' ──');
process.exit(fail ? 1 : 0);
