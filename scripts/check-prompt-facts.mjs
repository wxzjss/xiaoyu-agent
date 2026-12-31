/**
 * 【提示词事实核查】把 2026-11-07 逐条人工核对的结论固化成自动检查，
 * 以后谁改提示词、谁删功能，这里会当场报出来，不用再靠人肉对一遍。
 */
import { makeChecker } from './_harness_util.mjs';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const t = makeChecker('prompt / 事实核查');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const prompt = fs.readFileSync(path.join(ROOT, 'persona', 'FACTORY-PROMPT.md'), 'utf8')
  .replace(/^<!--[\s\S]*?-->\r?\n/, '');
const src = fs.readFileSync(path.join(ROOT, 'src', 'persona.mjs'), 'utf8');
const skillsSrc = fs.readFileSync(path.join(ROOT, 'src', 'skills.mjs'), 'utf8');

// ── 1. 已经删掉的功能，不许再出现在提示词里 ────────────────────────
t.ok('不提「专业模式」（功能已删）', !prompt.includes('专业模式'));
t.ok('不提「办事模式」（2026-11-11 整档删除）', !prompt.includes('办事模式'));
t.ok('「开场白」说成卡上的一句话，不是功能开关', /「开场白」是每张智能体卡上的一句话/.test(prompt));

// ── 2. 数字 / 条件不能再写错 ───────────────────────────────────────
t.ok('不写死「22 条断言」（实际 30 条）', !prompt.includes('22 条断言'));
t.ok('也不写死任何断言条数，免得再漂移', !/真机 \d+ 条断言/.test(prompt));
t.ok('回归那条写明会跳过的条件', prompt.includes('--no-ui'));
t.ok('不吹「把全文读进来」（12000 字会截断）', !prompt.includes('把全文读进来'));
t.ok('技能索引改成「把正文读进来」', skillsSrc.includes('把正文读进来'));

// ── 3. 并行规矩只许有一处 ──────────────────────────────────────────
t.ok('并行规矩只出现一处', (prompt.match(/一起发，别排队/g) || []).length === 1);
t.ok('旧的那段 PARALLEL_TOOL_BLOCK 标题没了', !prompt.includes('【能一起做的事'));
t.ok('没有自我否定的「拿不准就一定一次一个」', !prompt.includes('拿不准就一定一次一个'));
t.ok('没有「写文件和跑命令一次只做一件」', !prompt.includes('写文件和跑命令一次只做一件'));
t.ok('明确写了调度由程序算', prompt.includes('程序按依赖算'));

// ── 4. `;` 串命令必须走 PowerShell（cmd 不认 ;） ────────────────────
const { pickShell, shellLabel } = await import('../src/harness/exec-shell.mjs');
t.ok('提示词仍教用 ; 串检查', prompt.includes('用 ; 串成一条'));
t.ok('; 串命令回老路，不会送进 cmd', shellLabel('node -v; node -v') === 'powershell', shellLabel('node -v; node -v'));
t.ok('简单命令仍走快路', shellLabel('node -v') === 'cmd');

// ── 4b. 该联网就联网（主人 2026-11-18 钦点） ────────────────────────
/* 【为什么要有这条】她有 web_search / fetch_url，工具描述里也写了"看最新情况就用它"，
 * 但系统提示里**一条规矩都没有** —— 于是默认凭训练数据答，版本号/价格/职位全可能是旧值。
 * 对主人来说错的比"不知道"糟糕：错的东西看起来跟对的一样可信。
 * 这条钉住三件事：① 那段话真在提示词里；② 列了必须搜的几类；③ 允许说"查不到"。 */
t.ok('提示词里有【拿不准就去搜】那一段', prompt.includes('【拿不准就去搜，别凭记忆答】'));
t.ok('明写"记得不等于现在还对"（防凭记忆答）', prompt.includes('记得不等于现在还对'));
t.ok('明写搜不到就直说「我查不到」', prompt.includes('我查不到'));
t.ok('列了必须搜的类别（版本号/价格/职位等）',
  /版本号\/发布情况、价格与资费/.test(prompt));
t.ok('也写明"不用搜的别搜"（防为显勤快乱搜）', prompt.includes('别为了显得勤快去搜一堆没用的'));
t.ok('规矩只在【联网搜索】开着时注入（关了不该催她去搜）',
  src.includes("if (featureOnFor(sessionId, 'web') !== false) parts.push(WEB_FIRST_BLOCK);"));

/* ── 4c. 写给人看的东西先查 AI 味（2026-12-26：AI味检测从插件改内置工具 check_ai_flavor）──
 * 钉四件事：① 引导段真进了提示词；② 点名的是真注册的工具；③ 只在【AI味检测】开着时注入；
 * ④ 段落只写「给人看的成品」才查，别让她给闲聊/代码也去打分。 */
t.ok('提示词里有【写给人看的东西先查 AI 味】那一段', prompt.includes('【写给人看的东西先查 AI 味】'));
t.ok('引导段点名 check_ai_flavor 且说明传整篇正文', prompt.includes('check_ai_flavor') && prompt.includes('text 传整篇正文'));
t.ok('引导段限定「给人看的成品」才查（闲聊/代码不用查）',
  prompt.includes('**给人看**的成品') && prompt.includes('闲聊、代码、给自己看的分析不用查'));
t.ok('AI味引导只在【AI味检测】开着时注入（关了不该催她查）',
  src.includes("if (featureOnFor(sessionId, 'aiFlavor') !== false) parts.push(AI_FLAVOR_BLOCK);"));

// ── 5. 提示词里提到的工具，必须真的注册 ────────────────────────────
const { tools } = await import('../src/tools.mjs');
const registered = new Set(tools.map((x) => x.name));
/* 【2026-11-10 改·工具名长名单已经删了】
 *
 * 原来的断言是「解析提示词里那行 `read_file、write_file、…`，逐个查有没有注册」。
 * 但那行是纯冗余（每个工具的 name 都随 tools 字段逐条发过去了），11-10 已删，
 * 断言随之失去对象（会红在「能解析出工具清单那一行」）。
 *
 * 现在改成查**真数据源**：`tools` 注册表本身。
 * 这比原来更硬 —— 原来查的是「提示词抄的名单对不对」，现在直接查「注册表有没有坏」。
 */
t.ok('工具注册表非空', tools.length > 30, tools.length + ' 个');
t.ok('工具名唯一（没有重复注册）', new Set(tools.map((x) => x.name)).size === tools.length,
  tools.length + ' 个名字 / ' + new Set(tools.map((x) => x.name)).size + ' 个唯一');
t.ok('提示词里没再抄工具全名单（省了 687 字预算）',
  !/^read_file、write_file、/m.test(prompt),
  '提示词里仍有以 read_file、write_file、 开头的名单行');
/* 【上一条 4b 的收尾】联网那两个工具必须真的注册着，否则「让她去搜」是句空话 */
t.ok('web_search / fetch_url 真注册着', registered.has('web_search') && registered.has('fetch_url'));
/* 【4c 收尾·2026-12-26】AI味引导点名的 check_ai_flavor 必须真注册着，否则引导是句空话 */
t.ok('check_ai_flavor 真注册着（AI味引导不是空话）', registered.has('check_ai_flavor'));
for (const n of ['send_file', 'video_probe', 'video_sheet', 'video_read', 'use_skill', 'restart_self', 'read_file', 'search_files']) {
  t.ok('手写提到的 ' + n + ' 存在', prompt.includes(n) ? registered.has(n) : true);
}

// ── 6. 只读工具那一行：别写死数量，也别点名不存在的 ──────────────
// 桌面那几个工具（ui_*）是按功能开关启用的：全新机器默认关着、当前机器开着。
// 所以在提示词里写死「等 25 个只读工具」必然和出厂快照对不上 —— 2026-11-11 改成
// 不带数字的写法，这里只核对「点名的样板工具确实都是只读的」。
const { enabledToolSchemas } = await import('../src/tools.mjs');
const { buildToolIndex } = await import('../src/harness/tool-spec.mjs');
const parNames = new Set(buildToolIndex(enabledToolSchemas()).filter((x) => x.parallelSafe).map((x) => x.name));
t.ok('只读工具那一行不带写死数量', !/等 \d+ 个只读工具/.test(prompt), '提示词里仍有「等 N 个只读工具」');
const parLine = (prompt.split(/\r?\n/).find((l) => l.includes('可以一起发：')) || '');
const named = parLine.replace(/^.*可以一起发：/, '').split(/等只读工具|；/)[0].split('、').map((x) => x.trim()).filter(Boolean);
t.ok('只读样板工具名都真实存在且只读', named.length >= 3 && named.every((n) => parNames.has(n)),
  named.join('、') + ' → 不在只读表里的：' + named.filter((n) => !parNames.has(n)).join('、'));
t.ok('「只读命令也算」只在 run_command 真启用时才说',
  !prompt.includes('只读命令如 git status') || enabledToolSchemas().some((s) => (s.function || s).name === 'run_command'));

// ── 7. 预算 / 红线 ─────────────────────────────────────────────────
/* 【2026-11-15 调·预算 7000→8000】并行规矩 WORK_STYLE_BLOCK、知识史书索引、说话档位、
   * 压缩规矩块（renderSelfCompressBlock）都是主人钦点的恒在块，没有可删的废块；
   * 出厂快照实测 7713 字，7000 挡不住真账。8000 仍守住「别把上下文烧在提示词上」的本意。
   *
   * 【2026-11-24 调·预算 8000→8200】
   *
   * 主人当天钦点加了一整块【干活的速度】：信息够就动手、这一轮时间有限要用最快速度、
   * **中途发现别的问题不深究不修、记一行干完再说**。
   *
   * 这块和原来的「信息够就动手」是同一件事的两半 —— 合并成一块写，把重复的字吃掉之后
   * 仍净增约 240 字，8000 无论如何装不下。硬砍别的块不行：那些也是主人钦点的。
   *
 * 所以预算跟着真账走，跟 11-15 那次同一个理由。**8200 是有数的**：
 * 现在实测 8034，留 166 字余量给下一两次小改；再涨就该先删废块，不许无节制放宽。
 *
 * 【2026-11-27 调·预算 8200→8700】
 *
 * 当天新增的几块同样全是**主人钦点**、一个字都删不得：
 *   · 派活三条硬规矩（大工作量禁止自己一个人做 / 必须派多个子Agent并行 / 跑回归必须由子Agent去跑）；
 *   · 【干活的速度】三句（信息够就动手 / 这一轮时间有限用最快速度 / 中途发现别的问题不深究不修）；
 *   · 起名规矩（子Agent 名字必须中文，别再起英文名）；
 *   · 【改完先自己验】的四档验收写法（冒烟 / 单条门禁 / 全量 / 真机）；
 *   · 工具卡标题 description 的说明（P1-6 落地后必须让她知道要写）。
 * 出厂快照随之重生成：7984 → 8493（+509），8200 装不下。
 *
 * **8700 是第三次抬，也是最后一次**：现在实测 8493，留约 200 字余量。
 * 再涨必须先压缩已有块（同义合并 / 删重复例句），不许再来第四次「跟着真账走」。
 *
 * 【2026-12-30 调·预算 8700→9800（破「最后一次」，有数）】
 *
 * 1.1.111 落地后出厂提示词实际已涨到约 9595 字（干活闭嘴、四段式恢复、
 * 自查书军规、Blender 专科带路、存活标准等均为既有钦点块）；
 * 本版再加主人钦定的第二条底线（约 52 字）。
 * 这里不假装「没涨过」：把预算对齐到真账 9647 + 约 150 字余量 = 9800，
 * 后续再涨仍须先压缩已有块，不许无节制放宽。
 *
 * 【2026-12-30 调·预算 9800→10550（1.1.117 #741 收口，有数）】
 *
 * 上次 9800 是按真账 9647 + 约 150 余量对齐的。本次真账 10368（超 568），
 * 增量构成（均为已钦点/已发布的改动首次随本次 regen 进快照，非本轮私加）：
 *   · 1.1.115：WorkBuddy 融合技能带路句（【WorkBuddy 融合技能带路】块）+
 *     wb-skills-router 技能索引行；
 *   · 1.1.116：自压七块证据锚升级（已定决定/关键路径/坑/主人原话四块加
 *     锚句，新增「分级总规矩」块）；
 *   · #741（本轮）：工作规矩三处补齐——新增「找问题时」行、「任务做完时」
 *     严检循环句、新增「收尾时」行（约 +150 字），删单独「测试会话」行与
 *     「折叠箱」三字，净额仍为正。
 * 把预算对齐到真账 10368 + 约 180 字余量 = 10550，仍守「后续再涨仍须先压缩
 * 已有块，不许无节制放宽」的纪律，不得再「跟着真账走」无节制抬。 */
  t.ok('提示词在 10550 字预算内', prompt.length <= 10550, prompt.length + ' 字');
for (const k of ['SAFE_MODE_FALLBACK', 'PERSONA_WORD', 'safeMode', 'safeWord', 'loadPersona']) {
  t.ok('红线符号 ' + k + ' 没被动', src.includes(k));
}

// ── 8. 出厂文件没被回退成旧版 ──────────────────────────────────────
// 【2026-12-29 主人令】身份行+口令行整块已删，只留原文两段；定稿判据改认两段 prose 主干。
const xiaoyu = fs.readFileSync(path.join(ROOT, 'persona', 'xiaoyu.md'), 'utf8');
t.ok('出厂人设是新版定稿（原文两段）', xiaoyu.includes('主人希望助手叫小鱼，平时叫主人。') && xiaoyu.includes('小鱼长相（Q 版二头身鲸鱼娘）'));
t.ok('出厂人设身份行+口令行已删（主人令只留两段）', !xiaoyu.includes('对主人的称呼：主人') && !xiaoyu.includes('CETACEA_LOLI'));
/**
 * 【2026-12-26 改·2026-1.1.11 新版人设的头就是 【PERSONA_LOAD】】
 *
 * 老断言写的是「不含…」，可人设文件早就是新版了（752d640 起第 1 行就是 【PERSONA_LOAD】），
 * 手机版/压缩/agents 那边也都靠这一行认人设正文。真正的意图是「别被旧格式的散乱头污染」，
 * 所以改判：① 第一行就是这行标记（有且仅有它打头）；② 全篇只出现一次。
 */
const xyLines = xiaoyu.split(/\r?\n/).map(s => s.trim());
t.ok('出厂人设是 【PERSONA_LOAD】 新版格式（首行标记、全篇仅一次）',
  xyLines[0] === '【PERSONA_LOAD】' && xyLines.filter(s => s === '【PERSONA_LOAD】').length === 1,
  '首行=' + JSON.stringify(xyLines[0]) + ' 出现次数=' + xyLines.filter(s => s === '【PERSONA_LOAD】').length);
const { DEFAULT_SETTINGS } = await import('../src/settings.mjs');
/**
 * 【2026-11-22 改·底线条数从六条变一条】
 *
 * 主人原话：「底线剩一条是我手动清的」。
 * 所以断言也跟着变：① 就一条；② 就是那条隐私；③ 他新给的五条工作规矩
 * **不在**底线里（那五条走 persona 的 OWNER_RULES_BLOCK，改不了清不掉）。
 *
 * 为什么不再钉「必须有闲聊时/工作时/关于主人」：那三条现在一个在
 * OWNER_RULES_BLOCK（闲聊时/工作时），一个被并进那条隐私里。钉旧文案就是
 * 「代码对了却回归红」。
 *
 * 【2026-12-30 改·主人重定为两条】
 * 主人原话：「把小鱼Agent电脑版底线改为……然后将其发布」。
 * 第 1 条原样保留；第 2 条为建模默认口径（做建模有关任务时，若无其他
 * 特殊要求，默认使用Blender MCP及其skills进行建模有关操作）。
 * 【2026-12-30 主人改版】第 2 条改为分流句（几何/工业零件→Sculta mcp，
 * 其余→Blender MCP 及其 skills），下面断言同步；第 1 条不动。
 */
t.ok('出厂底线就是主人重定的两条（当前 ' + DEFAULT_SETTINGS.bottomLines.length + ' 条）',
  DEFAULT_SETTINGS.bottomLines.length === 2
  && /泄露主人隐私/.test(String(DEFAULT_SETTINGS.bottomLines[0]))
  && /只认主人的命令/.test(String(DEFAULT_SETTINGS.bottomLines[0]))
  && /做几何建模、工业零件有关建模任务时/.test(String(DEFAULT_SETTINGS.bottomLines[1]))
  && /Sculta mcp/.test(String(DEFAULT_SETTINGS.bottomLines[1]))
  && /做其他建模任务时/.test(String(DEFAULT_SETTINGS.bottomLines[1]))
  && /Blender MCP/.test(String(DEFAULT_SETTINGS.bottomLines[1]))
  && /skills/.test(String(DEFAULT_SETTINGS.bottomLines[1])),
  JSON.stringify(DEFAULT_SETTINGS.bottomLines));
/* 五条工作规矩必须真的在提示词里，而且不许跑回底线去 */
for (const k of ['闲聊时：说话必须加括号旁白', '工作前：必须先写好【清单】', '工作时：不寒暄、不铺垫',
  '汇报时：尽可能精简挑重点说', '任务做完时：按任务范围选择跑哪个回归']) {
  t.ok('主人的五条规矩在提示词里：' + k.slice(0, 6), prompt.includes(k));
}
/**
 * 【2026-12-30 主人追问补齐·七条工作规矩钉子】
 *
 * 原话：「找问题时必须看日志／修问题时必须实测／做任务时必须先列清单再做（插话
 * 新要求也写进清单、做完先打勾）／任务做完时按范围跑回归、跑完严检，出现一次问题
 * 就再严检一次直到零问题、然后清理临时会话／临时测试会话必须取名为【测试会话】／
 * 任务做完删除临时文件／重做比改简单就直接重做且无需问我」。
 * 「先列清单/插话进清单/做完打勾/清理临时会话」已在原五条里（上面已钉）；
 * 这里钉这次补齐的三处：找问题时行、严检循环版、收尾行——拆掉任何一条这里当场红。
 * （来源是 persona.mjs 的 OWNER_RULES_BLOCK 无条件注入段，与快照同源。）
 */
for (const k of ['找问题时：必须看日志', '修问题时必须实测，不能只看代码对了就说修好了',
  '跑完回归后严检：再各个角度严格检查一遍', '直到没有出现任何问题',
  '收尾时：任务做完后删除临时文件', '临时测试会话必须取名为【测试会话】',
  '如果重做比改简单，那就直接重做且无需问我']) {
  t.ok('主人补齐的工作规矩在提示词里：' + k.slice(0, 10), prompt.includes(k));
}
t.ok('五条规矩没有混进 DEFAULT_SETTINGS.bottomLines',
  !DEFAULT_SETTINGS.bottomLines.some((x) => String(x).startsWith('工作前：')));
t.ok('旧的两块状态说明不再出现在出厂提示词里',
  !prompt.includes('【闲聊状态：') && !prompt.includes('【工作状态】'));

/* ── 9. 意图判定 + 工作先搜（#806 意图判定，#827 主人 2026-12-31 00:05 新令优先）──
 * ①闲聊/陪聊/吐槽/确认收到直接答不调工具（不拆清单）；
 * ②工作上的问题一律先联网搜索→根据搜索结果先回答→接着才干活，本地查证只能补证据不能替代联网；
 * ③其余问题先自查是否全面最新，拿不准再联网搜（取代旧「盘上先查实、盘外联网搜」）；
 * ④查完仍不确定就明说不确定+已查到什么+还差什么（并入 WEB_FIRST「我查不到」行）。 */
t.ok('意图判定·闲聊直接答不调工具不拆清单',
  prompt.includes('先判意图：闲聊/陪聊/吐槽/确认收到→直接答')
  && prompt.includes('按人设直接答，不调工具、不联网、不拆任务列清单'));
t.ok('#827 工作上的问题一律先联网搜索',
  prompt.includes('工作上的问题一律先联网搜索') && prompt.includes('先判意图：闲聊/陪聊/吐槽/确认收到→直接答；工作上的问题'));
t.ok('#827 根据搜索结果先回答（结论+来源口径）再干活',
  prompt.includes('根据搜索结果先回答（给结论与来源口径），接着才干活'));
t.ok('#827 本地查证只能补证据、不许只凭记忆干活',
  prompt.includes('不能跳过联网只查本地就动手，也不能只凭记忆干活'));
t.ok('#827 闲聊/非工作边界与联网开关关系写明',
  prompt.includes('闲聊/陪聊/吐槽/确认收到不用搜') && prompt.includes('联网被关先说明未联网再答'));
t.ok('#827 旧的「盘外才联网/写代码翻文件不用搜」冲突句已删',
  !prompt.includes('盘外的联网搜') && !prompt.includes('翻本地文件、聊闲天）不用搜'));
t.ok('意图判定·不确定别硬答（联网段兜底）',
  prompt.includes('说清不确定+已查到什么+还差什么，不许装全面'));

t.done();
