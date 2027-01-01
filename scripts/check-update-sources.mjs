#!/usr/bin/env node
/**
 * 守卫：GitHub 并入功能更新检测（#786）。
 *
 * ① 登记表 skills/_update-sources.json 每项 repo/版本/落点与盘上真实一致：
 *    repo 全名合规、版本非空可解析、localPath 在盘上存在；条数与 dedup-791 真账对账
 *    （22 项上游 → 23 条登记：game-anything/superpowers 以主技能条目代 40+/12 份同源技能）；
 *    AGPL 四项 borrow-only 标注在表；graphify 存疑 tag 并列登记。
 * ② 比对纯函数三结局：有新版 / 无新版 / 版本解析失败（含 commit 型）。
 * ③ 注记模板带 _sysNote 标记断言 + 含自更新指令句；agent.mjs 投递点三行在盘
 *    （takePendingUpdateNote + context:true,_sysNote:true + 去重查）；
 *    server.mjs 启动异步 kickoff 在盘；tools.mjs 有 check_updates 只读工具。
 * ④ 既往 WorkBuddy 融合 117 份溯源对账：能向 GitHub 溯源的登记、
 *    来源不明跳过并计数（meta 无 repo 字段实测在案，不许编仓库名）。
 * ⑤ 登记表文件本身不被当技能扫（safeName 拒下划线开头——静态断言 skills.mjs 过滤逻辑，
 *    并真扫确认 listSkills 不含 _update-sources)。
 *
 * 注入验证（施工时实测，留证据行）：把登记表一项 localPath 改成不存在 →
 * 本门禁红（①落点不存在）；改回 → 绿。
 *
 * 跑法：node scripts/check-update-sources.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

let fail = 0;
const ok = (name, cond, extra) => {
  if (cond) console.log('  ✅ ' + name);
  else { fail++; console.log('  ❌ ' + name + (extra !== undefined ? ' —— ' + extra : '')); }
};

/* ── ① 登记表 ── */
const table = JSON.parse(read('skills/_update-sources.json'));
const src = Array.isArray(table.sources) ? table.sources : [];
ok('登记表可解析且 sources 是数组', Array.isArray(table.sources), typeof table.sources);
ok('登记条数=23（22 项上游真账，ga-*/既有借鉴落点单列）', src.length === 23, '实得 ' + src.length);

const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
let badRepo = [], badVer = [], badPath = [], dupSlug = [];
const seen = new Set();
for (const e of src) {
  if (!REPO_RE.test(String(e.repo || ''))) badRepo.push(e.slug);
  if (!String(e.version || '').trim()) badVer.push(e.slug);
  if (!e.localPath || !fs.existsSync(path.join(ROOT, e.localPath))) badPath.push(e.slug + '→' + e.localPath);
  if (seen.has(e.slug)) dupSlug.push(e.slug);
  seen.add(e.slug);
}
ok('每项 repo 全名合规（owner/repo）', badRepo.length === 0, badRepo.join(','));
ok('每项版本非空', badVer.length === 0, badVer.join(','));
ok('每项本地落点在盘上存在（注入红点）', badPath.length === 0, badPath.join(';'));
ok('slug 不重复', dupSlug.length === 0, dupSlug.join(','));

/* 22 项真账逐项对账（dedup-791-report.md 表内仓库全名） */
const EXPECTED_REPOS = [
  'HKUDS/Game-Anything', 'KnifeLemon/Filee', 'THU-MAIC/OpenMAIC', 'ccch1mneyyy/dsh-Go',
  'wrong-nebula/sculta', 'career-ops-hq/career-ops', 'stablyai/orca', '666ghj/MiroFish',
  'titanwings/distilly', 'xmg2024/nvwa-skill', 'HKUDS/CLI-Anything', 'blader/humanizer',
  'cathrynlavery/diagram-design', 'calesthio/OpenMontage', 'Panniantong/Agent-Reach',
  'JuliusBrussee/caveman', 'Graphify-Labs/graphify', 'obra/superpowers', 'hugohe3/ppt-master',
  'heygen-com/hyperframes', 'amosblomqvist/learnharness', 'wandb/openui',
];
const reposInTable = new Set(src.map((e) => e.repo));
const missingRepos = EXPECTED_REPOS.filter((r) => !reposInTable.has(r));
ok('22 项上游仓库全在登记表（dedup-791 真账）', missingRepos.length === 0, missingRepos.join(','));

/* 版本口径逐项钉（report 原文） */
const byRepo = (r) => src.find((e) => e.repo === r);
/* 【2027-01-01 更新】graphify 已并入 release v0.9.139 正文（2027-01-01 拉取）；v1.0.0 tags 仍存疑不采——
    门禁改守「版本是 release 口径（v0.9.x），不采存疑 v1.0.0」 */
ok('graphify 以 release 口径（v0.9.x）为准、不采存疑 v1.0.0', /^v0\.9\.\d+$/.test(String(byRepo('Graphify-Labs/graphify')?.version || '')), byRepo('Graphify-Labs/graphify')?.version);
ok('graphify tags v1.0.0 存疑并列登记', Array.isArray(table.suspectTags)
  && table.suspectTags.some((t) => t.repo === 'Graphify-Labs/graphify' && t.tag === 'v1.0.0'));
ok('nvwa 无 tag 用 commit 短 hash+日期', /^commit:[0-9a-f]{4,}@\d{4}-\d{2}-\d{2}$/.test(byRepo('xmg2024/nvwa-skill')?.version || ''), byRepo('xmg2024/nvwa-skill')?.version);
ok('distilly tag v0.01', byRepo('titanwings/distilly')?.version === 'v0.01');
ok('career-ops v2.0.0', byRepo('career-ops-hq/career-ops')?.version === 'v2.0.0');

/* AGPL 四项 borrow-only */
const agplRepos = ['ccch1mneyyy/dsh-Go', '666ghj/MiroFish', 'calesthio/OpenMontage', 'amosblomqvist/learnharness'];
const agplBad = agplRepos.filter((r) => byRepo(r)?.mode !== 'borrow-only'
  || !/AGPL/.test(String(byRepo(r)?.license || '')));
ok('AGPL 四项 borrow-only 标注在表', agplBad.length === 0, agplBad.join(','));
const readUc = read('src/update-check.mjs');
ok('AGPL 注记句：借鉴项只复核机制、不直融代码', /AGPL 借鉴项：只能复核/.test(readUc));

/* ── ② 比对纯函数三结局 ── */
const uc = await import(pathToFileURL(path.join(ROOT, 'src/update-check.mjs')).href);
ok('无新版：同版 → same', uc.compareVersions('v1.2.3', 'v1.2.3', 'tag').verdict === 'same');
ok('无新版：上游更老 → same（不误报）', uc.compareVersions('v2.0.0', 'v1.9.9', 'tag').verdict === 'same');
ok('有新版：v1.2.3 → v1.3.0 → newer', uc.compareVersions('v1.2.3', 'v1.3.0', 'tag').verdict === 'newer');
ok('有新版：career-ops-v2.0.0 前缀剥离后比对', uc.compareVersions('v2.0.0', 'career-ops-v2.1.0', 'tag').verdict === 'newer');
ok('解析失败：登记侧空 → unparsable', uc.compareVersions('', 'v1.0.0', 'tag').verdict === 'unparsable');
ok('解析失败：上游侧乱码 → unparsable', uc.compareVersions('v1.0.0', 'no-version-here', 'tag').verdict === 'unparsable');
ok('commit 型：同 sha 前缀 → same', uc.compareVersions('commit:fdb181f@2026-04-10', 'fdb181fdeadbeef', 'commit').verdict === 'same');
ok('commit 型：不同 sha → newer', uc.compareVersions('commit:fdb181f@2026-04-10', '0123abc0000', 'commit').verdict === 'newer');
ok('commit 型：基线 sha 未知 → unparsable（不猜）', uc.compareVersions('commit:unknown@main-snapshot', 'abcdef0', 'commit').verdict === 'unparsable');

/* 检测管线（注入 fetchOne，不碰真网） */
const fakeFetch = async (e) => {
  if (e.repo === 'blader/humanizer') return { remote: 'v9.9.9', via: 'releases/latest', status: 200 };
  if (e.repo === 'Graphify-Labs/graphify') return { remote: 'v0.9.139', via: 'releases/latest', status: 200 };
  return { remote: null, via: null, status: null };
};
const fakeSummary = await uc.checkAllUpdates({ sources: src.slice(0, 3).concat([byRepo('blader/humanizer'), byRepo('Graphify-Labs/graphify')]).filter(Boolean), fetchOne: fakeFetch });
ok('注入管线：检出 1 项新版', fakeSummary.updatedCount === 1, JSON.stringify(fakeSummary.updatedCount));
ok('注入管线：登记版即最新判 same', fakeSummary.sameCount >= 1);
ok('注入管线：网络失败静默进 failed 不抛', fakeSummary.failedCount >= 1 && fakeSummary.status === 'ok');

const noteText = uc.formatUpdateNote([
  { slug: 'humanizer', repo: 'blader/humanizer', version: 'v5.0.2', remote: 'v9.9.9', localPath: 'skills/humanizer', license: 'MIT', mode: 'direct' },
  { slug: 'method-learn-harness', repo: 'amosblomqvist/learnharness', version: 'commit:c89952a@unknown', remote: 'deadbeef0', localPath: 'skills/method-learn-harness', license: 'AGPL', mode: 'borrow-only' },
]);

/* ── ③ 注记模板 + 投递点 ── */
ok('注记头自证「不是主人说的话」', noteText.includes('这不是主人说的话'));
ok('注记含自更新指令句（下载→比对→替换→备份→门禁）',
  /下载新版 → 比对本地落点 → 以对应技能\/工具形式替换更新 → 更新前备份 → 跑对应门禁/.test(uc.UPDATE_SELF_INSTRUCTIONS));
ok('AGPL 项注记不用下载替换句式', noteText.includes('AGPL 借鉴项：只能复核上游机制/提示词'));
const agent = read('src/agent.mjs');
ok('agent 投递点取注记（takePendingUpdateNote）', agent.includes('takePendingUpdateNote()'));
ok('agent 投递带 _sysNote+context 标记（不冒充主人）',
  /context: true, _sysNote: true/.test(agent) && agent.includes('content: _updNote'));
ok('agent 投递去重查（历史已有同款不重递）', agent.includes("includes('GitHub 上游有新版了')"));
const server = read('src/server.mjs');
ok('启动异步检测 kickoff 在盘（隔离实例跳过）',
  server.includes('kickoffUpdateCheck()') && server.includes("XY_TEST_INSTANCE !== '1'"));
const tools = read('src/tools.mjs');
ok('check_updates 只读工具在盘', tools.includes("name: 'check_updates'") && tools.includes('runCheckUpdatesTool'));
ok('注记走 _sysNote 路径，无新 user 气泡代码（本模块不 push 裸 user）',
  !/messages\.push\(\{\s*role: 'user', content: _updNote \}\)/.test(agent));

/* ── ④ WorkBuddy 融合 117 份溯源对账 ── */
const skillsDir = path.join(ROOT, 'skills');
const wbAll = fs.readdirSync(skillsDir, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .filter((n) => fs.existsSync(path.join(skillsDir, n, 'SKILL.md'))
    && read('skills/' + n + '/SKILL.md').slice(0, 2000).includes('source: workbuddy-merge'));
let traceable = 0;
for (const slug of wbAll) {
  const metaP = path.join(skillsDir, slug, '_skillhub_meta.json');
  if (!fs.existsSync(metaP)) continue;
  try {
    const j = JSON.parse(fs.readFileSync(metaP, 'utf8'));
    if (j.repo || j.githubRepo || j.repository) traceable += 1;
  } catch {}
}
/* 【2027-01-01 改·阈值跟随清理】按主人令删掉 40 份硬依赖 WorkBuddy 平台、小鱼用不了的融合技能
 * （清单与依据见 skills/_wb-removed.md）：117 → 77。守的是「融合技能对账不漏、可溯源的必须在表内」。 */
ok('融合技能对账：总数≥77 且可溯 GitHub 者与表内一致（0 条融合登记）',
  wbAll.length >= 77 && src.every((e) => !String(e.note || '').includes('workbuddy-merge') || e.repo),
  'wb=' + wbAll.length);
console.log('  ℹ️ 融合技能溯源：共 ' + wbAll.length + ' 份，frontmatter/meta 能溯 GitHub 仓库名者 '
  + traceable + ' 份，来源不明跳过 ' + (wbAll.length - traceable) + ' 份（meta 字段实测只有 marketplace/skillhub，无 repo 字段；新登记的 humanizer/caveman/ppt-master 上游条目来自 dedup-791 真账，非 meta 溯源）');

/* ── ⑤ 登记表不被当技能扫 ── */
ok('登记表文件在 skills/ 根下且以 _ 开头（safeName 拒收下划线开头）',
  fs.existsSync(path.join(ROOT, 'skills/_update-sources.json')));
const skillsSrc = read('src/skills.mjs');
ok('skills.mjs 扫描过滤逻辑在盘（safeName + 含 SKILL.md 才算技能）',
  skillsSrc.includes('safeName') && skillsSrc.includes("'SKILL.md'"));
try {
  const sm = await import(pathToFileURL(path.join(ROOT, 'src/skills.mjs')).href);
  const names = sm.listSkills({ force: true }).map((s) => s.dirName || s.name);
  ok('真扫：_update-sources 不进技能索引', !names.some((n) => String(n).includes('_update-sources')));
} catch (e) {
  ok('真扫 listSkills 可执行', false, String(e?.message || e));
}

console.log(fail ? `\n❌ check-update-sources: ${fail} 项红（退出码 1）` : '\n✅ check-update-sources: 全绿');
process.exit(fail ? 1 : 0);
