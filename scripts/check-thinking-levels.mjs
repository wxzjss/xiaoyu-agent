/**
 * 【思考档位：六档，而且发出去的参数不能错】
 *
 * 主人 2026-11-09 定：「把思考档位只保留 deepseek 官方的那种低、高与最高」→ 再补「还有一个【关】」，「默认档位为高」。
 * 【2026-11-16 主人再定】对照 WorkBuddy（low/medium/high/xhigh，中文「超高」）补齐：
 *   加「中」(medium，OpenAI 官方值) 与「超高」(xhigh，部分网关扩展值，不认就走降档链)。
 *
 * 之前是抄 dsh 的八档（off/on/minimal/low/medium/high/xhigh/max + auto），实测两个坑：
 *   · 「开」只发 thinking:{type:'enabled'}，在这个接入点上**一段思考都没有**，
 *     长会话里直接退化成整轮只回一句「嗯，我在」；
 *   · 带上 thinking 字段时 reasoning_effort 会被网关忽略（同一句话实测）。
 *
 * 所以现在：六档 关/低/中/高/超高/最高，默认高，强度档只发 reasoning_effort，不带 thinking。
 */
import { makeChecker } from './_harness_util.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const t = makeChecker('thinking / 档位');
const root = __ROOT;
const src = fs.readFileSync(path.join(root, 'src', 'thinking.mjs'), 'utf8');
const html = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
/* 【2026-11-17 加】还要验 server 的新会话默认值、以及 llm 的降档分支 */
const srv = fs.readFileSync(path.join(root, 'src', 'server.mjs'), 'utf8');
const agentSrc = fs.readFileSync(path.join(root, 'src', 'llm.mjs'), 'utf8');

const mod = await import('../src/thinking.mjs');

// ── ① 八档（2026-11-17 加回「自动」；2026-12-29 加回真档 minimal——Meta Muse /
//        gpt-5 家族官方就是 minimal..max，KNOWN_MODEL_LEVELS 依赖它） ──────────
const ids = mod.LEVELS.map((l) => l.id);
t.ok('档位正好八个', mod.LEVELS.length === 8, ids.join(','));
t.ok('就是 默认/关/最小/低/中/高/超高/最高', ids.join(',') === 'auto,off,minimal,low,medium,high,xhigh,max', ids.join(','));
/* 默认档排第一位：界面按数组顺序画选项，最上面最顺手 */
t.ok('默认档排第一个', ids[0] === 'auto', ids[0]);
/* 【2026-12-26 主人改】「自动」改名「默认」（语义=按模型上游自带档位）；新会话默认「低」 */
t.ok('auto 档的显示名是「默认」', mod.LEVELS[0].name === '默认', mod.LEVELS[0].name);
t.ok('auto 档的描述写明按上游自带档位', /上游/.test(mod.LEVELS[0].desc), mod.LEVELS[0].desc);
t.ok('全局默认档位是 low', mod.DEFAULT_LEVEL === 'low', mod.DEFAULT_LEVEL);

const sessionIds = (endpoint) => mod.sessionLevelsFor(endpoint).map(({ id }) => id).join(',');
const deepSeek = { baseURL: 'https://api.deepseek.com/v1', model: 'deepseek-flash' };
t.ok('官方实测的 DeepSeek 接入点只提供自动和关', sessionIds(deepSeek) === 'auto,off');
/* 【2026-11-22 改·主人要求「思考档位恢复多档可选」】
 * 原来这条钉的是「中转站同名模型能力未知 → 只给自动」。那条规则已经被推翻了：
 * 实测 api.gonka24.com 的 deepseek-v4-flash-0731，low 和 high 的思考链长度、
 * 措辞明显不同（medium / xhigh / max 也全 200，只有字面 'off' 会 400）。
 * 把「官方 deepseek 固定强度」的实测结论放大到所有中转站，结果就是主人的
 * 选择权被没收 —— 界面上只剩一个「自动」。
 *
 * 现在的规矩：没探测到就按 2026-12-28 收窄口径给保守集 off/low/medium/high/xhigh
 * （minimal 只有 Meta/gpt-5 家族认、max 只有 Muse/gpt-5.6/Claude 认——都不进未知保底，
 * 免得把假档列给表外模型）。官方 api.deepseek.com 仍然只给 auto,off（那条实测是准的）。 */
t.ok('中转站同名模型能力未知时给保守集（含 off，不含 minimal/max 假档）',
  sessionIds({ ...deepSeek, baseURL: 'https://example.invalid/v1' }) === 'auto,off,low,medium,high,xhigh',
  sessionIds({ ...deepSeek, baseURL: 'https://example.invalid/v1' }));
t.ok('明确声明可以覆盖已知能力，即使声明没有手动档', sessionIds({ ...deepSeek, thinkingLevels: [] }) === 'auto');
t.ok('仅显示声明过的有效档，按界面顺序去重',
  sessionIds({ baseURL: 'https://example.invalid/v1', thinkingLevels: ['xhigh', 'medium', 'medium', 'bogus'] }) === 'auto,medium,xhigh');
/* 【2026-11-22 改·同上】
 * 原来这条要求「模型声明里只有 off/low/high 时，砍成只剩 auto,off」——
 * 但模型**自己报**了 low 和 high，那是它的能力声明，凭什么替它砍掉？
 * 现在的规矩是「模型自己报的 → 信它」，声明了哪几档就显示哪几档（外加自动）。 */
t.ok('模型自己声明了强度档就照它显示（不再被砍成只剩开关）',
  sessionIds({ ...deepSeek, thinkingLevels: ['off', 'low', 'high'] }) === 'auto,off,low,high',
  sessionIds({ ...deepSeek, thinkingLevels: ['off', 'low', 'high'] }));

// ── ② 老值都能落到七档里，不会卡住 ────────────────────────────
/* 【2026-11-17 改】默认从 high 变成 auto（主人钦点）。
 * 认不出的、空的一律落 auto —— 它比写死 high 更贴合实际（每轮现算）。 */
const CASES = [
  ['auto', 'auto'], ['off', 'off'], ['low', 'low'], ['medium', 'medium'],
  ['high', 'high'], ['xhigh', 'xhigh'], ['max', 'max'],
  ['minimal', 'minimal'], /* 【2026-12-29 起 minimal 是真档位（gpt-5/Muse 官方值），不再折算 */
  ['on', 'auto'], ['', 'low'], ['胡说八道', 'low'],
];
for (const [input, want] of CASES) {
  const got = mod.normalizeLevel(input);
  t.ok('老值 ' + JSON.stringify(input) + ' → ' + want, got === want, got);
}

// ── ③ auto（默认）解析成 null = 一个思考字段都不发，听上游自己的档位 ──
/* 【1.1.76 订正】上一版曾在 auto 干活轮上加回显式 high——那是改主人 12-26
 * 「默认 = 什么都不发」的既定语义，已撤回。保持 null 口径（干活轮规划变浅
 * 只能靠主人把新会话默认/显式档位调高来治，不在 resolveLevel 偷改）。 */
t.ok('auto + 有工具 → null（不发，听上游；12-26 语义不变）', mod.resolveLevel('auto', { hasTools: true }) === null);
t.ok('auto + 没工具 → null（不发，听上游）', mod.resolveLevel('auto', { hasTools: false }) === null);
t.ok('auto + toolHeavy → null（不发，听上游）', mod.resolveLevel('auto', { toolHeavy: true }) === null);
t.ok('auto + 空 ctx → null', mod.resolveLevel('auto', {}) === null);
for (const fmtEp of [
  { baseURL: 'https://api.openai.com/v1', model: 'x' },
  { baseURL: 'https://api.deepseek.com/v1', model: 'x' },
  { baseURL: 'https://open.bigmodel.cn/api/paas/v4', model: 'x' },
  { baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'x' },
]) {
  const f = mod.fieldsForLevel('auto', fmtEp).fields;
  t.ok('默认档对 ' + fmtEp.baseURL + ' 一个思考字段都不发', Object.keys(f).length === 0, JSON.stringify(f));
  const w = mod.withEffort({ model: 'x', messages: [] }, 'auto', fmtEp).body;
  t.ok('默认档 withEffort 不改请求体', Object.keys(w).join(',') === 'model,messages', Object.keys(w).join(','));
}
{
  const w = mod.withEffort({ model: 'x', messages: [] }, null, { baseURL: 'https://api.openai.com/v1', model: 'x' }).body;
  t.ok('withEffort(null) 一个字段都不加', Object.keys(w).join(',') === 'model,messages', Object.keys(w).join(','));
}
/* 显式选的档位一个字都不许被 auto 逻辑改动 */
for (const lv of ['off', 'low', 'medium', 'high', 'xhigh', 'max']) {
  t.ok('显式 ' + lv + ' 原样返回', mod.resolveLevel(lv, { hasTools: true }) === lv);
}
/* 网关绝不能收到 'auto' 这个字面值 */
t.ok('fieldsForLevel 绝不会把 auto 漏给网关',
  JSON.stringify(mod.fieldsForLevel('auto', { baseURL: 'https://api.openai.com/v1', model: 'x' }))
    .indexOf('"auto"') < 0);

// ── ④ 兜底口径：跟界面默认显示一致（2026-11-17 改为 auto） ──────
t.ok('没设过落 auto（display 与勾选同一口径）', /const level = normalizeLevel\(raw\.level\)/.test(src)
  && /return DEFAULT_LEVEL;/.test(src));

// ── ⑤ 发出去的字段：强度档不许再带 thinking ────────────────────
const fOff = mod.fieldsForLevel('off');
t.ok('关：显式发 disabled', JSON.stringify(fOff.fields).indexOf('"disabled"') >= 0, JSON.stringify(fOff.fields));
for (const lv of ['low', 'medium', 'high', 'xhigh', 'max']) {
  const f = mod.fieldsForLevel(lv);
  t.ok(lv + '：只发 reasoning_effort',
    JSON.stringify(f.fields) === JSON.stringify({ reasoning_effort: lv }),
    JSON.stringify(f.fields));
  t.ok(lv + '：不带 thinking（带了会被网关忽略 effort）', f.fields.thinking === undefined);
}

// ── ⑥ 降档链把新档排进强度梯度 ────────────────────────────────
const order = src.match(/const EFFORT_ORDER = \[([^\]]+)\]/)?.[1] || '';
t.ok('EFFORT_ORDER 是 minimal→low→medium→high→xhigh→max',
  order.replace(/[\s']/g, '') === 'minimal,low,medium,high,xhigh,max', order.trim());

// ── ⑦ 前端兜底表跟后端一致 ────────────────────────────────────
const fb = html.slice(html.indexOf('const FALLBACK_LEVELS'), html.indexOf('const FALLBACK_LEVELS') + 800);
const fbIds = [...fb.matchAll(/id:\s*'([a-z]+)'/g)].map((m) => m[1]);
t.ok('前端兜底表也是七个', fbIds.join(',') === 'auto,off,low,medium,high,xhigh,max', fbIds.join(','));
t.ok('前端初始值是 low（跟新会话默认一致，别先闪一下别的档）', /level:\s*'low'/.test(html));
t.ok('前端「默认」档名与后端一致', fb.includes("name: '默认'"), fb.slice(0, 200));
t.ok('前端「默认」档描述与后端一致', fb.includes("desc: '按模型上游自带档位'"), fb.slice(0, 200));
t.ok('前端不再把「自动」当选项名', !fb.includes("name: '自动'"));

// ── ⑧ 新会话默认档位 = low（2026-12-26 主人改回） ─────────────
t.ok('新会话默认档位是 low', /const NEW_SESSION_DEFAULT_LEVEL = 'low'/.test(srv));
t.ok('新会话落盘用常量而不是硬编码 low', !/setOverride\(id, \{ level: 'low' \}\)/.test(srv));

// ── ⑨ 「值不被认」能降一档（xhigh 在官方 OpenAI 会 400） ────────
t.ok('有 isEffortValueRejected 判据', typeof mod.isEffortValueRejected === 'function');
t.ok('xhigh 被拒能认出来', mod.isEffortValueRejected(400, 'unsupported reasoning effort: xhigh') === true);
t.ok('key 错不该被当成档位问题', mod.isEffortValueRejected(400, 'invalid api key') === false);
t.ok('5xx 不该被当成档位问题', mod.isEffortValueRejected(500, 'unsupported reasoning effort') === false);
t.ok('llm.mjs 主路径会降一档', /isEffortValueRejected\(r\.status, lastText\)/.test(agentSrc));

// ── ⑩ 删掉的档位不许在源码里复活（'on' 仍是非法档位；minimal 自 2026-12-29
//        起是真档位——Meta Muse / gpt-5 家族官方值，KNOWN_MODEL_LEVELS 在用） ──
t.ok('thinking.mjs 里没有 on 的档位定义（minimal 已是真档，允许存在）',
  !/id:\s*'on'/.test(src));
t.ok('KNOWN_MODEL_LEVELS 的 minimal 档是发给真认它的家族（muse/gpt-5）',
  /muse-.*'minimal'|gpt-5.*'minimal'|'minimal'/.test(src) && /muse-wonder-1\\\.0/.test(src));

/* 【2026-12-27 主人要求「切换模型时自动测、隐藏不支持的」】
 * 三处接线都要在：服务端两条接口带 activeLevels、前端顶栏补探和模型面板
 * 切模型探测、模型面板下拉只画 activeLevels。少一条，界面就会在切模型
 * 那一刻露回不支持的档位，或者保存一次档位就把已探到的档位冲掉。 */
{
  const srvSeg = srv;
  const thinkGet = srvSeg.indexOf("url.pathname === '/api/thinking'");
  t.ok('GET /api/thinking 带 activeLevels', thinkGet > 0
    && /activeLevels/.test(srvSeg.slice(thinkGet, thinkGet + 1200)));
  t.ok('GET /api/thinking 的 probe 分支在（切模型那一刻等真结果）',
    /probe \? \{ fresh: true \} : \{ wait: false \}/.test(srvSeg));
  const thinkSet = srvSeg.indexOf("url.pathname === '/api/thinking/set'");
  t.ok('POST /api/thinking/set 回包也带 activeLevels（不冲掉已探到的档位）',
    thinkSet > 0 && /activeLevels/.test(srvSeg.slice(thinkSet, thinkSet + 1600)));
  t.ok('POST /api/session-config/set 切模型时带 probe',
    /switchingModel/.test(srvSeg) && /probe: switchingModel/.test(srvSeg));
  t.ok('前端顶栏 loadTopCfg 后台补探 probe=1（且不 await 它）',
    /session-config\?sessionId=.*&probe=1/.test(html)
    && /fetch\(`\/api\/session-config\?sessionId=\$\{encodeURIComponent\(selectedId\)\}&probe=1`\)\s*\n\s*\.then/.test(html));
  t.ok('前端模型面板切模型后喊 probeActiveThinking，那刀拉 /api/thinking?probe=1',
    /probeActiveThinking\(\)/.test(html) && html.includes("fetch('/api/thinking?probe=1')"));
  t.ok('前端 paintThink 只画 activeLevels 里的档位（没有就回落全量兜底）',
    /for \(const lv of \(activeLevels \|\| thinkState\.levels\)\)/.test(html));
  t.ok('前端 paintThink 先认 thinkState.activeLevels 再回落',
    /Array\.isArray\(thinkState\.activeLevels\)/.test(html));
}

// ── ⑪ 描述不许太长（长了会把档位名挤成竖排，2026-11-17 主人报过） ──────
{
  const longest = mod.LEVELS.reduce((a, l) => (String(l.desc || "").length > String(a.desc || "").length ? l : a), { desc: "" });
  t.ok("最长描述不超过 12 字（超了容易把名字挤扁）", String(longest.desc || "").length <= 12,
    longest.name + ": " + longest.desc);
  /* 前端兜底表同理 */
  const fbl = [...fb.matchAll(/desc:s*'([^']+)'/g)].map((m) => m[1]);
  const fl = fbl.reduce((a, d) => (d.length > a.length ? d : a), "");
  t.ok("前端兜底表描述也不超 12 字", fl.length <= 12, fl);
  /* 菜单项名字不许缩、不许换行 —— 这是竖排的直接原因 */
  t.ok('档位名有 flex:0 0 auto + nowrap 保护', html.includes('.cfgMenuItem > span:not(.ck):not(.desc)'));
}

t.done();
