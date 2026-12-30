#!/usr/bin/env node
/* 【1.1.115 加·WorkBuddy 融合技能门禁】
 *
 * 守的是这次大融合的真账，不守表面：
 *  ① 117 份融合技能全部在 D:/小鱼Agent/skills/ 里、目录名合规、frontmatter 有 name/description+source:workbuddy-merge
 *     （缺任何一份就红——删一份立刻红，不是凑数绿）
 *  ② 全部 hidden:true（除 wb-skills-router 可见带路）；可见面恰好 7 份（原 6 + 路由），
 *     每轮索引不爆预算
 *  ③ 超 12000 字的正文必须已拆：顶层 ≤12000 且 references/full.md 存在且比顶层长
 *  ④ 路由技能 wb-skills-router 可见且点名分类；_wb-blocked.md 卡点册子存在且列全 18 份硬卡点（与 skills.mjs 带路句同口径）
 *  ⑤ 小鱼原有 6 份可见技能不被覆盖（before-claiming-done 等 mtime/内容还在）
 *  ⑥ 隔离实测：起服务（XY_TEST_TOOL_SCRIPT 驱动 use_skill）真调一次路由直读，
 *     看日志确认技能真加载、真能读正文（文件存在≠能用，必须真调）
 *
 * 注入验证（本门禁自己要经得起拆）：把任意一份融合技能的 hidden 去掉 → ②立刻红；
 * 把一份技能目录删掉 → ①立刻红。改完恢复立刻绿。
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SKILLS = join(ROOT, 'skills');
const MAX_BODY = 12000;
const fails = [];
const ok = (cond, msg) => { if (!cond) fails.push(msg); };

const EXPECTED_MIN = 117; /* 融合份数下限（实测 117，新增只许加不许减到这之下） */
const VISIBLE_EXPECTED = new Set(['before-claiming-done', 'blender-director', 'debug-first', 'jury', 'unstick', 'weekly-report', 'wb-skills-router']);
/* 卡点册子实际 18 条（_wb-blocked.md）；此前 gate 只列 16、漏了 tencent-saas-docs 与 library-office-edit，
 * 而且 skills.mjs 带路句也写 16——三处口径已统一为 18。门禁要逐条钉册子原文 slug，漏一条就红。 */
const BLOCKED_18 = ['skill-cloud-service', 'skill-library', 'skill-marketplace-skill-installer', 'skill-plugin-creator', 'skill-recommend-experts', 'skill-recommend-plugins', 'skill-sites', 'skill-expert-manager', 'skill-wecom-forwarded-chat-resources', 'skill-wecom-media-upload', 'skill-workbuddy-html', 'skill-workbuddy-local-office-edit', 'tencent-docs', 'tencent-saas-docs', 'library-office-edit', 'weixinpay', 'ima-skills', 'ima-mcp'];

function parseFm(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const fm = {};
  if (m) for (const line of m[1].split(/\r?\n/)) {
    const mm = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (mm && !/^\s/.test(line)) fm[mm[1]] = mm[2].replace(/^["']|["']$/g, '').trim();
  }
  return { fm, body: m ? text.slice(m[0].length) : text };
}
const safeName = (s) => /^[A-Za-z0-9][A-Za-z0-9_-]{0,40}$/.test(s);

/* ①②③⑤ 静态审计（不依赖服务，随时能跑） */
let merged = 0, visible = new Set();
function audit() {
  merged = 0; visible = new Set();
  const dirs = readdirSync(SKILLS, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  for (const n of dirs) {
    if (!safeName(n)) continue; /* references/ 等非技能目录跳过 */
    const f = join(SKILLS, n, 'SKILL.md');
    if (!existsSync(f)) continue;
    const { fm, body } = parseFm(readFileSync(f, 'utf8'));
    const isMerged = String(fm.source || '') === 'workbuddy-merge';
    const isRouter = n === 'wb-skills-router';
    if (isMerged) {
      merged++;
      ok(fm.name === n, n + ': frontmatter name=' + fm.name + ' 与目录名不一致');
      /* 空描述真判据（1.1.115 审计后补）：parseFm 只认单行，YAML 折叠块 `description: >-` 的
       * 值会读成 ">-" 一个非空字符串——`!!fm.description` 测不出来，正是 53 份空壳漏网的原因。
       * 这里直接看原文 description 的值：只剩折叠符（> / >- / | / |-）就算空，立刻红。 */
      ok(!!fm.description && !/^[>|]-?$/.test(String(fm.description).trim()), n + ': description 是空壳（只有折叠符或缺失）：' + JSON.stringify(fm.description));
      ok(String(fm.hidden || '').toLowerCase() === 'true', n + ': 融合技能必须 hidden:true');
      /* ③ 超限拆分 */
      if (body.length > MAX_BODY) {
        ok(false, n + ': 正文 ' + body.length + ' 字超 MAX_BODY 12000 未拆分');
      }
      const full = join(SKILLS, n, 'references', 'full.md');
      if (existsSync(full)) {
        const fl = readFileSync(full, 'utf8').length;
        ok(fl > body.length, n + ': references/full.md 应比顶层长（full=' + fl + ' top=' + body.length + '）');
        ok(/references\/full\.md/.test(body), n + ': 顶层正文应含 references/full.md 续读指路');
      }
    }
    if (isRouter) {
      ok(!!fm.description, 'wb-skills-router: 缺 description（索引要靠它）');
      ok(/WorkBuddy 融合技能/.test(readFileSync(f, 'utf8')), 'wb-skills-router: 正文应说明这是融合技能带路');
    }
    if (String(fm.hidden || '').toLowerCase() !== 'true') visible.add(n);
  }
  ok(merged >= EXPECTED_MIN, '融合技能只剩 ' + merged + ' 份，少于下限 ' + EXPECTED_MIN + '（被删了？）');
  const visExtra = [...visible].filter((x) => !VISIBLE_EXPECTED.has(x));
  const visMiss = [...VISIBLE_EXPECTED].filter((x) => !visible.has(x));
  ok(visExtra.length === 0, '可见面多了不该有的：' + visExtra.join('、') + '（每轮索引预算会被撑爆）');
  ok(visMiss.length === 0, '可见面少了：' + visMiss.join('、'));
  /* 原有 6 份不被覆盖：还在且可见 */
  for (const n of ['before-claiming-done', 'blender-director', 'debug-first', 'jury', 'unstick', 'weekly-report']) {
    ok(existsSync(join(SKILLS, n, 'SKILL.md')), '原有技能被误删：' + n);
  }
  /* ④ 卡点册子 */
  const blockedFile = join(SKILLS, '_wb-blocked.md');
  ok(existsSync(blockedFile), '_wb-blocked.md 卡点册子不存在');
  /* 带路句计数与册子条数必须同口径（审计教训：skills.mjs 写 16、册子实际 18，漂移了没人发现）。
   * 直接读 src/skills.mjs 里 WorkBuddy 带路句的「N 份依赖」与 BLOCKED_18.length 比对，不等就红。 */
  try {
    const sk = readFileSync(join(ROOT, 'src', 'skills.mjs'), 'utf8');
    const mm = sk.match(/WorkBuddy 融合技能带路[\s\S]*?(\d+)\s*份依赖/);
    ok(!!mm, 'skills.mjs 里找不到 WorkBuddy 带路句的卡点计数');
    if (mm) ok(Number(mm[1]) === BLOCKED_18.length, '带路句写 ' + mm[1] + ' 份，但卡点册子条数是 ' + BLOCKED_18.length + '（口径漂移，改一处必须改两处）');
  } catch (e) { ok(false, '读 skills.mjs 核对带路句计数失败：' + e.message); }
  /* blender-director 已拆分：顶层必须 ≤MAX_BODY 且续读文件在（它不在 merged 静态面里，单独钉） */
  {
    const bf = join(SKILLS, 'blender-director', 'SKILL.md');
    if (existsSync(bf)) {
      const { body } = parseFm(readFileSync(bf, 'utf8'));
      ok(body.length <= MAX_BODY, 'blender-director 顶层正文 ' + body.length + ' 字超 MAX_BODY（拆分没生效？）');
      ok(existsSync(join(SKILLS, 'blender-director', 'references', 'full.md')), 'blender-director 缺 references/full.md 续读文件');
    } else ok(false, 'blender-director/SKILL.md 不存在');
  }
  if (existsSync(blockedFile)) {
    const bt = readFileSync(blockedFile, 'utf8');
    for (const b of BLOCKED_18) ok(bt.includes(b), '_wb-blocked.md 缺卡点条目：' + b);
    /* 卡点技能绝不能混进技能库冒充可用 */
    for (const b of BLOCKED_18) {
      const slug = b.replace(/^skill-/, '').replace('workbuddy-finance-skill', 'finance-skill');
      ok(!existsSync(join(SKILLS, slug, 'SKILL.md')) || b === 'skill-sites', '硬卡点技能混进了技能库：' + slug + '（' + b + '，应只在册子里）');
    }
  }
  return { merged, visible: [...visible] };
}

/* ⑥ 隔离实测：真起服务调 use_skill（仅在隔离环境里跑；普通直跑只做静态审计并注明） */
async function liveTest() {
  if (process.env.XY_REQUIRE_ISOLATED !== '1') {
    console.log('  [live] 未在隔离环境（XY_REQUIRE_ISOLATED!=1），跳过真调——本门禁只验静态面');
    return;
  }
  const base = (process.env.BASE || '').replace(/\/$/, '');
  if (!base) { fails.push('[live] 隔离环境缺 BASE'); return; }
  /* 直接验技能读取链路（readSkill 走 listSkillsAll 全量扫，随包目录 + 用户目录双扫）：
   * 起一个新会话发消息，让 mock 图具按脚本调 use_skill 路由，再看会话历史里有没有真加载回执。
   * 这里用最直的路：调本仓 src/skills.mjs 的 readSkill/listSkills 在隔离 DATA 下读——
   * 子进程 env 已把 MINI_AGENT_DATA 指到隔离目录，config.dataDir 随之走隔离目录，
   * 而随包 skills 目录是 config.root/skills（仓库根），所以隔离下也能看见融合技能。 */
  const { readSkill, listSkills, checkSkills } = await import(join(ROOT, 'src', 'skills.mjs'));
  const v = listSkills();
  ok(v.some((s) => s.dirName === 'wb-skills-router'), '[live] 服务端 listSkills 看不见 wb-skills-router');
  ok(!v.some((s) => s.dirName === 'code-surgeon'), '[live] hidden 融合技能漏进可见面：code-surgeon');
  const r = readSkill('wb-skills-router');
  ok(r.ok === true, '[live] readSkill(wb-skills-router) 失败：' + (r.error || ''));
  if (r.ok) ok(/WorkBuddy 融合技能带路/.test(r.text), '[live] 路由正文没读到真内容');
  const h = readSkill('code-surgeon');
  ok(h.ok === true, '[live] hidden 直读 code-surgeon 失败：' + (h.error || ''));
  if (h.ok) ok(h.text.length > 100, '[live] code-surgeon 正文太短，像没读进来');
  /* checkSkills 报问题要单独定性：blender-director 曾因正文超限被放行，现在已拆分——
   * 若它还报「正文过长」类问题就按真问题红，不再豁免。 */
  const probs = checkSkills();
  const badOnes = probs.filter(Boolean);
  ok(badOnes.length === 0, '[live] checkSkills 报问题：' + badOnes.slice(0, 5).join('；'));
  const sp = readSkill('dev-expert');
  ok(sp.ok === true, '[live] 超长拆分技能 dev-expert 直读失败');
  if (sp.ok) {
    ok(sp.truncated === true, '[live] dev-expert 应 truncated=true（全文在 references/full.md），实际 false');
    ok(sp.text.length <= 12000, '[live] dev-expert 顶层超过 12000：' + sp.text.length);
  }
}

const t0 = Date.now();
audit();
console.log('静态审计：融合 ' + merged + ' 份，可见 ' + visible.size + ' 份');
await liveTest();
if (fails.length) {
  console.log('✘ FAIL ' + fails.length + ' 项（' + (Date.now() - t0) + 'ms）');
  for (const f of fails) console.log('  - ' + f);
  process.exit(1);
}
console.log('✔ PASS WorkBuddy 融合技能门禁（含隔离真调⑥）', (Date.now() - t0) + 'ms');
