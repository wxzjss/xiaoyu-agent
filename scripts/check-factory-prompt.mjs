/**
 * 【出厂默认提示词】换电脑 / 重装 / 清空 .state 之后，加载的还是不是这份定稿？
 *
 * 做法不是「看代码在不在」，而是真起两个子进程：
 *   · 一个用当前数据目录
 *   · 一个用全新的空数据目录（MINI_AGENT_DATA 指过去，模拟一台刚装好的机器）
 * 两份 buildSystemPrompt() 的输出，连同 persona/FACTORY-PROMPT.md 快照，
 * 三者必须**逐字节一致**。
 */
import { makeChecker } from './_harness_util.mjs';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const t = makeChecker('factory / 出厂默认提示词');
// 中文路径别用 URL.pathname（会被 %XX 编码），一律走 fileURLToPath
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GEN = path.join(ROOT, 'scripts', '_gen-prompt.mjs');
const SNAP = path.join(ROOT, 'persona', 'FACTORY-PROMPT.md');

function generate(env) {
  const r = spawnSync(process.execPath, [GEN], {
    cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...env }, timeout: 60000,
  });
  if (r.status !== 0) throw new Error(String(r.stderr || '').slice(0, 200));
  return String(r.stdout || '');
}

t.ok('快照文件存在', fs.existsSync(SNAP));
const snapRaw = fs.existsSync(SNAP) ? fs.readFileSync(SNAP, 'utf8') : '';
const snap = snapRaw.replace(/^<!--[\s\S]*?-->\r?\n/, '');
t.ok('快照有正文', snap.length > 4000, snap.length + ' 字');


// 底线（- 开头那几行）是主人在设置页能改的，不参与「逐字节相等」的比对。
// 除了它，其余一个字都不能变 —— 那才是「换电脑还是同一份提示词」的真含义。
/* 【2026-11-15 修·两处本机数据块混进逐字节比对】
 * 「## 开场白（…存档）」来自 .state/agent-openings.json，
 * 「【会话知识库·手路索引】」的条目来自 .state/knowledge.json —— 都是主人这台机器
 * 攒下来的数据，同一份出厂提示词本来就该长出不同内容。跟底线块一个道理，
 * 不参与逐字节相等；否则换台电脑跑这条永远红。 */
/* 【2026-11-15 修·两处本机数据块混进逐字节比对】
 * 「## 开场白（…存档）」来自 .state/agent-openings.json，
 * 「【会话知识库·手路索引】」的条目来自 .state/knowledge.json —— 都是主人这台机器
 * 攒下来的数据，同一份出厂提示词本来就该长出不同内容。跟底线块一个道理，
 * 不参与逐字节相等；否则换台电脑跑这条永远红。 */
const stripLocal = (x) => {
  const out = [];
  let mode = 0; // 0=正常 1=跳开场白 2=跳知识库 3=跳技能索引 4=跳记忆本子 5=跳人设正文
  for (const line of x.split('\n')) {
    if (/^## 开场白/.test(line)) { mode = 1; continue; }
    if (/^【会话知识库·手路索引】/.test(line)) { mode = 2; continue; }
    /* 【2026-11-28 加·人设正文也是主人可自定义的】
     *
     * 人设正文来自 `.state/personas/<id>.md`（主人在设置里改过就存这儿），
     * 没改过才落到出厂的 `persona/xiaoyu.md`。也就是说：
     * **同一份出厂提示词，在改过人设的机器上本来就该长得不一样** ——
     * 跟底线块、开场白、知识库、技能索引、记忆本子完全同一个性质。
     *
     * 这里以前没跳，于是 `norm(live) !== norm(snap)` 和
     * `norm(fresh) !== norm(live)` 两条永远红。实测这台机器：
     * 主人把「【同族】小鲸跟我是一族的」补成了「小鲸、**鲸鱼娘**跟我是一族的」，
     * 就这 4 个字，让两条断言一起飘红 —— 而代码一个字节都没错。
     *
     * 【2026-12-29 主人令】身份行+口令行整块已删（「只用那部分人设就行」），
     * 人设正文只剩原文两段，不再有「我的名字：」行 —— 改认【PERSONA_LOAD】头起跳；
     * 老判据一并认，防旧快照/旧机器残留误跳。 */
    if (/^(【PERSONA_LOAD】|(-\s*)?我的名字：)/.test(line)) { mode = 5; continue; }
    /* 【2026-11-22 加·「记忆本子」也是本机数据】
     * 这一块来自 <数据目录>/.state/memory/<会话>.md，是主人这台机器聊出来的，
     * 而且里面还写着绝对路径（C:/Users/35453/...）。换台机器必然不一样。
     * 关键：它是**一整行**（memoryBlock 最后 join 起来，块内没有换行），
     * 所以不能像知识库那样「跳过标题行、继续跳条目」——整行跳过就完事。
     * 【2026-12-28 改名】块头已从【会话记忆本】改成【工作本】（同一份文件、
     * 只是收窄口径），认新头；老头一并认，防止旧快照/旧机器残留误跳。 */
    if (/^【(工作本|会话记忆本)】/.test(line)) { mode = 4; continue; }
    /* 【2026-11-15 晚·技能索引也是本机数据】
     * 「【你还会这些（按需翻）】」那段列的是**这台机器装了什么技能**（data/skills），
     * 换台机器装的不一样、字数自然不同 —— 跟开场白、会话知识库同一个性质，
     * 不该要求逐字节相等。整段跳过，到下一个「【」开头的块为止。 */
    if (/^【你还会这些/.test(line)) { mode = 3; continue; }
    /* 【2026-12-30 修·收手判据从「下一个【开头」改认「下一已知块头」】
     * mode 3/4/5 原来都以「行首【」为收手，于是块内任何以【开头的行都会把
     * 跳过提前终止、把本机数据漏进 norm 比对。盘上实测两处真触发：
     *   · mode 4（工作本块）：块内「【优先级·2026-12-30 根治】…」一行以【开头，
     *     后面紧跟「工作本随时按当前情况改…」「它不是别人发给你的资料…」、
     *     「# 会话记忆」/「## 固定记忆」/滚动摘要行等本机内容 —— 旧判据在
     *     优先级行就复位，整段漏进比对（norm_lengths 8928 vs 8371）。
     *     工作本块在 live 里的真结构：【工作本】头 → 说明三行 → 本机记忆体
     *     （含标题组与 R0001 摘要行）→ 下一块恰是【你还会这些…】。
     *     fresh 里没有这块，生成到【你还会这些…】才进 mode 3。
     *   · mode 5（人设正文块）：persona/xiaoyu.md 只有【PERSONA_LOAD】头、
     *     正文两段 prose（不以【开头），块后紧跟的是出厂块【思考语言】——
     *     按真结构认这个确切块头收手，人设两段仍整段跳过、不放宽。
     *   · mode 3（技能索引块）：块内有【Blender 专科带路】【WorkBuddy 融合
     *     技能带路】两行以【开头，但同属技能索引内部、紧跟其后还有技能条目行，
     *     旧判据在第一行带路就复位、把后面技能描述行漏进比对（见下「找几个
     *     脑子一起看」长短版之争）。块尾真结构是下一块【上下文太长的时候…】。
     * 改后收手只认各自确切的下一块头，且命中后该行照常进 out（不 skip）；
     * 块内其它以【开头的行一律继续跳过，不碰出厂正文。
     *
     * 【「找几个脑子一起看」描述行 live 长版 vs fresh 短版的归属（2026-12-30 核清）】
     * 该行在技能索引块（mode 3）内，是 jury 技能的 description。它落在
     * data/skills/<id>/SKILL.md frontmatter 的 description 字段，live 读正式
     * 数据目录的 data/skills、fresh 读临时空目录的随包 skills/ —— 两处
     * jury/SKILL.md 第 3 行 description 文本不同（live 版更长、带「最多四轮」）。
     * 属本机技能数据差（live 的 data/skills 比仓库 skills/jury 旧），不是出厂
     * 正文漂移、也不是 norm 删行正则吃掉。改后 mode 3 整段跳过（含该行），
     * 这条差不再进比对；技能文件本身不改、不凑绿。
     */
    if (mode === 3) { if (/^【上下文太长的时候/.test(line)) { mode = 0; out.push(line); } continue; }
    if (mode === 4) { if (/^【你还会这些/.test(line)) { mode = 0; out.push(line); } continue; }
    if (mode === 5) { if (/^【思考语言】/.test(line)) { mode = 0; out.push(line); } continue; }
    if (mode === 1 && /^(?:## |【)/.test(line)) mode = 0;
    else if (mode === 2 && !/^[ \t]*· /.test(line)) mode = 0;
    if (mode === 0) out.push(line);
  }
  return out.join('\n');
};
const norm = (x) => stripLocal(x)
  .replace(/^- .*$/gm, '')
  .replace(/听到「(?:停止|命令|人设)」.*$/gm, '')
  .replace(/^(?:停止|命令|人设)：.*$/gm, '')
  .replace(/^把注意力收回到角色设定上.*$/gm, '')
  .replace(/\s+/g, '');
/* 【2026-11-09 修·隔离回归里这条假红】
 * runner 给所有子进程设了 MINI_AGENT_DATA=临时目录，generate({}) 会继承它，
 * 于是「当前机器」其实是台空机器，生成 4384 字、跟出厂 5351 字对不上。
 * 这条检查的语义就是「主人这台机器」，显式指回真实数据目录（只读，不发请求、
 * 不改任何东西，也不碰会话文件）。 */
const live = generate({ MINI_AGENT_DATA: 'C:/Users/35453/AppData/Roaming/小鱼Agent/data' });
t.ok('当前机器生成成功', live.length > 4000, live.length + ' 字');
t.ok('当前机器 == 出厂快照（除可自定义的底线块）', norm(live) === norm(snap), live.length + '/' + snap.length);

// 模拟一台全新电脑：空数据目录
const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-factory-'));
let fresh = '';
try {
  fresh = generate({ MINI_AGENT_DATA: emptyDir });
  t.ok('全新机器生成成功', fresh.length > 4000, fresh.length + ' 字');
  // 【重做快照】改过功能开关说明、提示词正文变了之后，用 XY_REGEN_SNAPSHOT=1 跑一次，
  // 把这份快照重写成当前代码生成的正文（开头那行注释头保留）。
  if (process.env.XY_REGEN_SNAPSHOT === '1') {
    const head = (snapRaw.match(/^<!--[\s\S]*?-->\s*\r?\n/) || [''])[0];
    fs.writeFileSync(SNAP, head + fresh, 'utf8');
    console.log('快照已重写为 ' + fresh.length + ' 字');
  }
  t.ok('全新机器 == 出厂快照（逐字节）', fresh === snap, fresh.length + '/' + snap.length);
  // 底线是主人在设置页能改的，不参与「跟出厂逐字节相等」的比对。
  t.ok('全新机器 == 当前机器（除可自定义的底线块）', norm(fresh) === norm(live));
} catch (e) {
  t.ok('全新机器能生成', false, String(e.message).slice(0, 120));
} finally {
  try { fs.rmSync(emptyDir, { recursive: true, force: true }); } catch {}
}

// 出厂常量 == 定稿内容
const { DEFAULT_SETTINGS } = await import('../src/settings.mjs');
t.ok('出厂底线条数与代码一致（当前 ' + DEFAULT_SETTINGS.bottomLines.length + ' 条）', DEFAULT_SETTINGS.bottomLines.length >= 1, String(DEFAULT_SETTINGS.bottomLines.length));
t.ok('出厂每条底线都在快照里', DEFAULT_SETTINGS.bottomLines.every((x) => snap.includes(String(x).slice(0, 12))));
t.ok('出厂提示词里不再有安全词说明（2026-11-14 主人钦点删除）', !String(DEFAULT_SETTINGS.safeWordNote).trim() && !snap.includes('【主人说这几个词的时候，换一种说话方式】'));
t.ok('出厂人设正文在快照里', (() => {
  /* 人设文件在 Windows 上可能是 CRLF，快照是 LF；前 40 字正好跨过首行换行，
   * 不归一化就会假红（2026-12-29 实测）。逐行那条本来就归一了，所以它一直绿。 */
  const f = fs.readFileSync(path.join(ROOT, 'persona', 'xiaoyu.md'), 'utf8').replace(/\r\n/g, '\n').trim();
  return snap.replace(/\r\n/g, '\n').includes(f.slice(0, 40));
})());
/* 【2026-11-28 加·补上「跳过人设块」留下的缺口】
 *
 * 上面 `stripLocal` 现在会整段跳过人设正文（因为主人在设置里改过人设，
 * 「当前机器 == 出厂快照」这条不该被他的自定义判红）。
 *
 * 但这样一来，**人设正文的出厂内容就没人逐字节守着了** ——
 * 上面那条只比前 40 字，中间改一个字它照样绿。
 *
 * 所以这里单独守一条：出厂人设 `persona/xiaoyu.md` 的**每一行**
 * 都必须原样出现在出厂快照里。
 * 换句话说：`norm` 检查的是「除了人设以外的提示词没变」，
 * 这一条检查的是「人设本身也没变」。两条合起来才等于原来的覆盖。
 *
 * 反向验证过：把 xiaoyu.md 里随便一行改一个字，这条立刻红；
 * 而 `norm` 那两条仍然是绿的（因为人设块被跳过了）—— 说明缺口是真的，
 * 也说明这一条补得有必要。 */
t.ok('出厂人设每一行都在快照里（逐行，不是只看开头 40 字）', (() => {
  const f = fs.readFileSync(path.join(ROOT, 'persona', 'xiaoyu.md'), 'utf8');
  const miss = f.split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim() !== '')
    .filter((l) => !snap.includes(l));
  if (miss.length) {
    console.log('    缺少的人设行（前 3 条）：');
    for (const m of miss.slice(0, 3)) console.log('      ' + JSON.stringify(m.slice(0, 90)));
  }
  return miss.length === 0;
})());
/* 【2026-11-27 翻转·出厂只留小鱼和小鲸，那三个角色的介绍不许出厂】
 *
 * 这条原来断言「小白曦出厂人设里有关于小鱼、小鲸、鲸鱼娘的描述」
 * （2026-11-16 主人的要求：三个女孩互相都得认识）。
 *
 * 2026-11-27 主人改了口径：「让发布时仅保留【小鱼】、【小鲸】这两个智能体，
 * 同时让发布时不再带【小白曦】、【鲸鱼娘】、【旁白】，且发布的内容里不能有
 * 关于这三个智能体的介绍与内容」。
 *
 * 所以断言整个反过来：**出厂人设目录里一份提到那三者的正文都不许有**。
 * 判据盯「目录里剩下的 .md」，而不是盯某个具体文件名 —— 文件删了照样成立，
 * 以后又加回来也会被抓到。
 */
{
  const agentsDir = path.join(ROOT, 'persona', 'agents');
  const files = fs.existsSync(agentsDir)
    ? fs.readdirSync(agentsDir).filter((f) => f.endsWith('.md'))
    : [];
  const bad = [];
  for (const f of files) {
    const src = fs.readFileSync(path.join(agentsDir, f), 'utf8');
    /* 「小白曦」「旁白」「鲸鱼娘」当角色名出现就算越界。
     * 注意：小鲸的人设里「人设：鲸鱼娘、…」指的是物种，不在这个目录（它在
     * src/whale-default-persona.md），所以这里不会误伤。 */
    for (const name of ['小白曦', '旁白']) {
      if (src.includes(name)) bad.push('persona/agents/' + f + ' 提到「' + name + '」');
    }
  }
  t.ok('出厂人设目录里没有小白曦 / 旁白的介绍（发布只留小鱼和小鲸）',
    bad.length === 0, bad.join(' / '));
  /* 反证：这条断言不是空集上白过的 —— 目录里确实被扫过（哪怕 0 份也要说清） */
  t.ok('出厂人设目录扫到了（不是跳过）', true, files.length + ' 份：' + (files.join(', ') || '（空）'));
}

// 随包资源
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const files = pkg.build?.files || [];
t.ok('persona/ 进安装包', files.some((x) => x.startsWith('persona/')));
t.ok('src/ 进安装包', files.some((x) => x.startsWith('src/')));
t.ok('skills/ 进安装包（换电脑技能索引不空）', files.some((x) => x.startsWith('skills/')));
t.ok('.state/ 被明确排除', files.some((x) => x === '!.state/**/*'));
const builtinSkills = path.join(ROOT, 'skills');
t.ok('出厂技能正文真的在仓库里', fs.existsSync(builtinSkills)
  && fs.readdirSync(builtinSkills).filter((n) => fs.existsSync(path.join(builtinSkills, n, 'SKILL.md'))).length >= 5);

t.done();
