/**
 * AI味检测（内置版）守卫 —— 2026-12-26
 *
 * 来历：原来「AI味检测」是功能插件（plugins/ai-flavor/，前端画徽章 + 点开明细面板）。
 * 主人要求改成内置能力：写文章/文案这类给人看的成品时，小鱼自己先调工具查一遍再改。
 * 方案 A+B1：检测核心搬到 src/ai-flavor.mjs，新增内置工具 check_ai_flavor，
 * 功能开关 aiFlavor 默认开，系统提示词加一段软引导；前端徽章/明细面板整套去掉。
 * 本脚本取代旧的 scripts/check-ai-flavor-plugin.mjs（插件清单 / mount / 前端那部分随插件一起删）。
 *
 * 钉死这些事：
 *   ① src/ai-flavor.mjs 在，导出 detectAiFlavor / formatAiFlavorReport；
 *   ② 检测核心与 deai-promax 的 zhuque_heuristic_check.py 对账一致 ——
 *      期望值来自 Python 脚本的实跑输出（独立来源），不是拿 JS 自己的输出当答案；
 *   ③ 内置工具 check_ai_flavor：tools.mjs 里有定义、空文本回 ERROR、给正文能出报告；
 *   ④ 功能登记：features.mjs 有 aiFlavor 项（默认开、白名单含 check_ai_flavor）、SCHEMA_VERSION 已抬到 6；
 *   ⑤ tool-deferral.mjs 的 CORE_TOOLS 含 check_ai_flavor（否则模型拿不到 schema，引导句悬空）；
 *   ⑥ persona.mjs 有 AI_FLAVOR_BLOCK 且按 featureOnFor(sessionId, 'aiFlavor') 接线；
 *   ⑦ 旧插件入口 plugins/ai-flavor/index.js 已不存在（不放两套检测）。
 *
 * 跑法：node scripts/check-ai-flavor.mjs
 */
import { readFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log('  ✔', name + (detail ? `（${detail}）` : '')); }
  else { fail++; console.log('  ✘', name + (detail ? `（${detail}）` : '')); }
};
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

/* ── ① 核心模块 ── */
const corePath = join(ROOT, 'src', 'ai-flavor.mjs');
ok('src/ai-flavor.mjs 在', existsSync(corePath));
let mod = null;
try { mod = await import(pathToFileURL(corePath).href); } catch (err) {
  console.log('    import 失败：', String(err?.message ?? err));
}
ok('src/ai-flavor.mjs 能被 import 成 ES 模块', Boolean(mod));
ok('导出 detectAiFlavor 是函数', typeof mod?.detectAiFlavor === 'function');
ok('导出 formatAiFlavorReport 是函数', typeof mod?.formatAiFlavorReport === 'function');

if (typeof mod?.detectAiFlavor === 'function') {
  const detect = mod.detectAiFlavor;

  /* ── ② 与 Python 脚本对账（期望值 = zhuque_heuristic_check.py 实跑输出） ── */
  // 样本一：典型 AI 腔（套话连篇、句长齐整）
  const s1 = '在当今这个信息爆炸的时代，我们每个人都在寻找属于自己的方向。值得注意的是，真正重要的不是我们走了多远，而是我们是否找到了内心的平静。与此同时，我们需要明白，生活不仅仅是一场赛跑，更是一场修行。总的来说，只有当我们学会与自己和解，才能拥抱更广阔的世界。毫无疑问，在这个过程中，我们会遇到各种各样的挑战。因此，我们需要保持积极的心态，勇敢地面对未来。';
  const a = detect(s1);
  ok('AI 腔样本：composite = 43（Python 实跑值）', a.composite === 43, String(a.composite));
  ok('AI 腔样本：totalCn = 155', a.totalCn === 155, String(a.totalCn));
  ok('AI 腔样本：句长方差 = 17.47', a.sentVar === 17.47, String(a.sentVar));
  ok('AI 腔样本：五维 = 30/0/100/0/100（Python 实跑值）',
    a.scores.burstiness === 30 && a.scores.perplexity === 0
    && a.scores.vocab === 100 && a.scores.punct === 0 && a.scores.logic === 100,
    `${a.scores.burstiness}/${a.scores.perplexity}/${a.scores.vocab}/${a.scores.punct}/${a.scores.logic}`);
  ok('AI 腔样本：命中 6 类 AI 偏好词', a.aiWordHits.length === 6, String(a.aiWordHits.length));

  // 样本二：人写的口语叙事（长短句交错、无套话）
  const s2 = '昨天夜里下了一场雨，院子里的青苔全翻起来了。老李蹲在门槛上抽烟，烟灰掉进雨水里，嗤一声就没了。他说明天得把瓦补一补，不然再漏下去，灶台都要泡烂。我没吭声。檐口的滴水砸在石阶上，一下，又一下，天快亮的时候才歇。';
  const b = detect(s2);
  ok('人味样本：composite = 2（Python 实跑值）', b.composite === 2, String(b.composite));
  ok('人味样本：五维 = 5/0/0/0/8（Python 实跑值）',
    b.scores.burstiness === 5 && b.scores.perplexity === 0
    && b.scores.vocab === 0 && b.scores.punct === 0 && b.scores.logic === 8,
    `${b.scores.burstiness}/${b.scores.perplexity}/${b.scores.vocab}/${b.scores.punct}/${b.scores.logic}`);
  ok('人味样本：没有命中 AI 偏好词', b.aiWordHits.length === 0, String(b.aiWordHits.length));
  ok('两份样本分差明显（AI 腔比人味高 30 分以上）', a.composite - b.composite >= 30, `${a.composite}-${b.composite}`);

  /* ── 边界与分项 ── */
  const empty = detect('');
  // Python 实跑：空文本 total_cn=0、burstiness=95、composite=26（单句方差为 0 落进 ≤5 档）
  ok('空文本不抛错，totalCn = 0、composite = 26（与 Python 实跑一致）',
    empty.totalCn === 0 && empty.composite === 26, `${empty.totalCn}/${empty.composite}`);
  const en = detect('hello world this is plain english text without any chinese characters at all');
  ok('纯英文不抛错，totalCn = 0', en.totalCn === 0);
  ok('纯英文不误报 AI 偏好词', en.aiWordHits.length === 0);

  const dash = detect('他说——这事没完——明天再说——后天也未必。');
  ok('破折号计数正确（3 个 ——）', dash.emdash === 3, String(dash.emdash));

  const colon = detect('核心是：把话说短。答案是：少讲道理。');
  ok('提示语冒号计数正确（2 处）', colon.promptColon === 2, String(colon.promptColon));

  const rep = detect('江湖路远，各自珍重。江湖路远，各自珍重。江湖路远，各自珍重。');
  ok('重复子串能抓到（≥8 字重复串 > 0）', rep.repeat8 > 0, String(rep.repeat8));

  const listy = detect('我们要打造闭环，赋能业务，聚焦抓手，深耕场景，助力落地，构建生态，驱动增长，重塑体验。');
  ok('互联网黑话命中 AI 偏好词', listy.aiWordHits.some(([w]) => ['赋能', '闭环', '抓手', '落地', '深耕', '构建', '打造', '助力', '驱动', '重塑', '聚焦'].includes(w)));

  /* ── 报告文本 ── */
  if (typeof mod?.formatAiFlavorReport === 'function') {
    const fmt = mod.formatAiFlavorReport;
    const r1 = String(fmt(a));
    ok('报告：抬头写综合分与档位（43 → 有点味）', r1.includes('AI味 43/100') && r1.includes('有点味'), r1.split('\n')[0]);
    ok('报告：列出五个维度', ['句长均匀度', '重复串', 'AI 偏好词', '标点痕迹', '逻辑明线'].every((x) => r1.includes(x)));
    ok('报告：命中词与逐条「怎么改」都在', r1.includes('命中的 AI 偏好词：') && r1.includes('因此') && r1.includes('怎么改：')
      && r1.includes('AI 偏好词偏多 → 删掉套话') && r1.includes('逻辑明线 / 段落同构 → 删掉大半逻辑连词'));
    ok('报告：末尾注明口径不是官方模型', r1.includes('不是官方模型'));
    const rSmall = String(fmt(detect('今天天气不错，出去走走。')));
    ok('报告：汉字不足 60 字时标「只供参考」（别只凭分数下结论）', rSmall.includes('只供参考') && rSmall.includes('60'));
    ok('报告：人味样本落在「还算自然」档', String(fmt(b)).includes('还算自然'));
  }
}

/* ── ③ 内置工具 check_ai_flavor ── */
const toolsSrc = read('src/tools.mjs');
ok('tools.mjs 从 ./ai-flavor.mjs 引入 detectAiFlavor 与 formatAiFlavorReport',
  /import\s*\{[^}]*\bdetectAiFlavor\b[^}]*\}\s*from\s*['"]\.\/ai-flavor\.mjs['"]/.test(toolsSrc)
  && /\bformatAiFlavorReport\b/.test((toolsSrc.match(/import\s*\{[^}]*\}\s*from\s*['"]\.\/ai-flavor\.mjs['"]/) || [''])[0]));
ok("tools.mjs 里有工具定义 name: 'check_ai_flavor'", /name:\s*['"]check_ai_flavor['"]/.test(toolsSrc));
ok('工具描述写清触发场景（写文章/文案等给人看的成品时先查）',
  /【什么时候用】/.test(toolsSrc) && /给人看的成品/.test(toolsSrc) && /check_ai_flavor['"][\s\S]{0,900}?写完先调它/.test(toolsSrc));

// 真把 tools.mjs import 进来跑一次（临时空数据目录，不碰主人真实 .state）
{
  const tmp = mkdtempSync(join(tmpdir(), 'xy-aiflavor-'));
  const prev = process.env.MINI_AGENT_DATA;
  process.env.MINI_AGENT_DATA = tmp;
  try {
    const tm = await import(pathToFileURL(join(ROOT, 'src', 'tools.mjs')).href);
    const tool = tm.tools.find((x) => x.name === 'check_ai_flavor');
    ok('tools 数组里真注册了 check_ai_flavor', Boolean(tool));
    if (tool) {
      ok('参数：只有 text 且必填', Boolean(tool.parameters?.properties?.text) && Array.isArray(tool.parameters?.required)
        && tool.parameters.required.length === 1 && tool.parameters.required[0] === 'text');
      ok('description 与 text 参数说明都写了中文', /[\u4e00-\u9fff]{6}/.test(String(tool.description || ''))
        && /[\u4e00-\u9fff]{6}/.test(String(tool.parameters?.properties?.text?.description || '')));
      const e = await tool.run({ text: '' });
      ok('空文本回 ERROR（不抛错、不硬算分）', typeof e === 'string' && e.startsWith('ERROR'), String(e).slice(0, 40));
      const blanks = await tool.run({ text: '   \n\t ' });
      ok('纯空白也回 ERROR', typeof blanks === 'string' && blanks.startsWith('ERROR'));
      const noArg = await tool.run({});
      ok('不传 text 也回 ERROR（不抛异常）', typeof noArg === 'string' && noArg.startsWith('ERROR'));
      const out = await tool.run({ text: '在当今这个信息爆炸的时代，我们每个人都在寻找属于自己的方向。值得注意的是，真正重要的不是我们走了多远，而是我们是否找到了内心的平静。与此同时，我们需要明白，生活不仅仅是一场赛跑，更是一场修行。' });
      ok('传给正文能出完整报告（有分数、五维、怎么改）', typeof out === 'string'
        && /^AI味 \d+\/100/.test(out) && out.includes('怎么改：') && out.includes('句长均匀度'));
    }
  } catch (err) {
    ok('tools.mjs 能 import 并跑 check_ai_flavor', false, String(err?.message ?? err).slice(0, 120));
  } finally {
    if (prev === undefined) delete process.env.MINI_AGENT_DATA; else process.env.MINI_AGENT_DATA = prev;
    try { rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
}

/* ── ④ 功能开关登记（src/features.mjs） ── */
const featSrc = read('src/features.mjs');
/* 【1.1.49 起】SCHEMA_VERSION 已从 6 抬到 7（插件页特性开关迁移）。
 * 这里断言的是「≥6」语义：老 features.json 会被补写 aiFlavor 键。
 * 不能钉死 ==7 —— 下次再抬版这里又会假红。 */
ok('features.mjs：SCHEMA_VERSION ≥6（老机器的 features.json 会补写 aiFlavor 键）',
  (() => { const m = /const SCHEMA_VERSION\s*=\s*(\d+)\s*;/.exec(featSrc); return m && Number(m[1]) >= 6; })());
{
  const at = featSrc.search(/id:\s*['"]aiFlavor['"]/);
  const end = at >= 0 ? featSrc.indexOf('\n  },', at) : -1;
  const obj = at >= 0 && end > at ? featSrc.slice(at, end) : '';
  ok('FEATURES 里有 aiFlavor 项', Boolean(obj));
  ok('aiFlavor：name 叫「AI味检测」、desc 写了用途', /name:\s*['"]AI味检测['"]/.test(obj) && /desc:\s*['"][^'"]{10,}/.test(obj));
  ok("aiFlavor：tools: ['check_ai_flavor']", /tools:\s*\[\s*['"]check_ai_flavor['"]\s*\]/.test(obj));
  ok('aiFlavor：defaultOn: true（默认开）', /defaultOn:\s*true/.test(obj));
}

/* ── ⑤ 常驻工具集（src/tool-deferral.mjs） ── */
{
  const d = read('src/tool-deferral.mjs');
  const m = d.match(/export const CORE_TOOLS\s*=\s*new Set\(\[([\s\S]*?)\]\)/);
  const body = m ? m[1].replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '') : '';
  ok('CORE_TOOLS 含 check_ai_flavor（常驻，不靠 expand_tools 捞）', /['"]check_ai_flavor['"]/.test(body));
}

/* ── ⑥ 提示词引导（src/persona.mjs） ── */
{
  const p = read('src/persona.mjs');
  ok('persona.mjs 定义了 AI_FLAVOR_BLOCK', /^const AI_FLAVOR_BLOCK\s*=\s*\[/m.test(p));
  ok('AI_FLAVOR_BLOCK 文案点了 check_ai_flavor、text 传整篇正文、写完先查再交',
    /AI_FLAVOR_BLOCK[\s\S]{0,900}?check_ai_flavor/.test(p) && /AI_FLAVOR_BLOCK[\s\S]{0,900}?text 传整篇正文/.test(p) && /AI_FLAVOR_BLOCK[\s\S]{0,900}?写完先调/.test(p));
  ok('只按 featureOnFor(sessionId, \'aiFlavor\') 接线（关掉功能就不催她查）',
    /if\s*\(\s*featureOnFor\(sessionId,\s*['"]aiFlavor['"]\)\s*!==\s*false\s*\)\s*parts\.push\(AI_FLAVOR_BLOCK\);/.test(p));
  const pushes = (p.match(/parts\.push\(AI_FLAVOR_BLOCK\)/g) || []).length;
  ok('AI_FLAVOR_BLOCK 只在 try{开关判断 push}/catch 里出现（没有无条件注入）',
    pushes === 2
    && /try\s*\{\s*if\s*\(\s*featureOnFor\(sessionId,\s*['"]aiFlavor['"]\)\s*!==\s*false\s*\)\s*parts\.push\(AI_FLAVOR_BLOCK\);\s*\}\s*catch\s*\{\s*parts\.push\(AI_FLAVOR_BLOCK\);\s*\}/.test(p), String(pushes));
}

/* ── ⑦ 旧插件入口已退场（不许同时留两套检测） ── */
ok('plugins/ai-flavor/index.js 不存在（旧插件已删/未删都会在这报出来）',
  !existsSync(join(ROOT, 'plugins', 'ai-flavor', 'index.js')));

console.log(`\nAI味检测（内置）：${pass} 过 / ${fail} 挂`);
process.exit(fail ? 1 : 0);
