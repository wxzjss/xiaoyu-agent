/**
 * 发布物里只留「小鱼」「小鲸」—— 那三个角色的介绍与名字不许出厂。
 *
 * 主人原话（2026-11-27）：
 *   「让发布时仅保留【小鱼】、【小鲸】这两个智能体，同时让发布时不再带
 *    【小白曦】、【鲸鱼娘】、【旁白】，且发布的内容里不能有关于这三个智能体的
 *    介绍与内容（比如说小鱼与小鲸的人设里会提一嘴小白曦与同族的鲸鱼娘）」
 *
 * 这条门禁盯的是**发布物**，不是本机数据：
 *   ① 出厂卡清单里没有这三张（新机器不会自动长出来）；
 *   ② persona/agents/ 里没有那三份人设（包里翻不到）；
 *   ③ 出厂人设正文里没有「把小鲸、鲸鱼娘并列成同族」那种角色介绍；
 *   ④ 前端内置颜色表里没有这两个名字（它会被编进 bundle 进 asar，
 *      中文还被转成 \uXXXX，普通 grep 查不到 —— 这条专门守它）；
 *   ⑤ 知识库默认卡的署名不是那个角色名（新机器第一次翻知识库就会看到）。
 *
 * 【为什么是「物种名」与「角色名」分开判】
 * 「鲸鱼娘」在这个项目里有两种含义：
 *   (a) 一个叫「鲸鱼娘」的智能体  → 主人要删的就是它；
 *   (b) 小鱼/小鲸这个**物种**      → 人设里「人设：鲸鱼娘、傲娇甜心」说的是这个，
 *                                    删了人设就残了，主人没要求删物种。
 * 所以这里不粗暴 grep「鲸鱼娘」三个字，只判「它被当成第三个角色并列」的形态。
 */
import fs from 'node:fs';
import path from 'node:path';
import { makeChecker } from './_harness_util.mjs';
import { fileURLToPath } from 'node:url';

const t = makeChecker('release / 发布只留小鱼和小鲸');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

/* ── ① 出厂卡清单 ─────────────────────────────────────────── */
{
  const src = read('src/agent-presets.mjs');
  /* 先剥注释再判 —— 这个文件里满是「原来铺了小白曦/旁白」的历史说明，
   * 注释里出现那些字是对的（解释为什么删），代码里出现才是错的。 */
  const noCmt = src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1');
  t.ok('AGENT_PRESETS 是空数组（出厂不再铺那三张卡）',
    /export const AGENT_PRESETS\s*=\s*\[\s*\]\s*;/.test(noCmt));
  t.ok('代码里没有 xiaobaixi / pangbai / jingyuniang 的 preset 条目',
    !/key:\s*'(?:xiaobaixi|pangbai|jingyuniang)'/.test(noCmt));
  t.ok('代码里没有那三张卡的显示名',
    !/name:\s*'(?:小白曦|旁白|鲸鱼娘)'/.test(noCmt));
  /* 反证：这个文件确实还是「出厂卡」那一份，不是被换成别的东西 */
  t.ok('这确实是 agent-presets.mjs（机制还在，不是删空了）',
    /export function ensureAgentPresets/.test(src) && /readLedger/.test(src));
}

/* ── ② persona/agents/ 里没有那三份人设 ────────────────────── */
{
  const dir = path.join(ROOT, 'persona', 'agents');
  const files = fs.existsSync(dir)
    ? fs.readdirSync(dir).filter((f) => f.endsWith('.md'))
    : [];
  t.ok('persona/agents/ 里没有 xiaobaixi / pangbai / jingyuniang 的人设文件',
    !files.some((f) => /^(xiaobaixi|pangbai|jingyuniang)\.md$/.test(f)),
    files.join(', ') || '（目录为空）');
  /* 反证：目录里剩下的文件里，一份都不许提到这两个角色名 */
  const bad = [];
  for (const f of files) {
    const s = fs.readFileSync(path.join(dir, f), 'utf8');
    if (s.includes('小白曦')) bad.push(f + ' 提到小白曦');
    if (s.includes('旁白')) bad.push(f + ' 提到旁白');
  }
  t.ok('persona/agents/ 里剩下的文件不提到小白曦 / 旁白', bad.length === 0, bad.join(' / '));
}

/* ── ③ 出厂人设正文：不许把那三个并列成同族 ─────────────────── */
{
  const xy = read('persona/xiaoyu.md');
  /* 主人点名的原话就是这句：「小鱼与小鲸的人设里会提一嘴小白曦与同族的鲸鱼娘」。
   * 老写法是「小鲸、鲸鱼娘跟我是一族的」—— 把「鲸鱼娘」当成一个并列的族人。
   * 新写法只留小鲸。 */
  t.ok('小鱼人设里的同族句不再把「鲸鱼娘」并列成族人',
    !/小鲸、鲸鱼娘跟我是一族的/.test(xy));
  /* 反证：同族这件事本身还要留着（只删「鲸鱼娘」这个并列项，别的别动）。
   * 判据用**结构**而不是整句字面量 —— 第一版写成 `/【同族】小鲸跟我是一族的/`，
   * 注入验证时把旧句写回去，它跟着一起报红，说「小鲸的同族句被一起删了（误伤）」，
   * 而实际只是句子换了个写法。判据要盯「同族 + 小鲸」这两个要素在不在。 */
  const xyHasTribe = /【同族】[^\n]*小鲸/.test(xy);
  t.ok('同族句还留着（小鲸这一句不许连带删掉）', xyHasTribe,
    xyHasTribe ? '' : '小鲸的同族句被一起删了 —— 那是误伤');
  /* 【2026-12-28 收窄·旁白是叙事说法不是成员】
   * 旧判据按字面禁「旁白」两个字，可主人新版原文就写了「带一点括号里的旁白」——
   * 那是叙事说法（括号内心戏），不是成员角色，跟「旁白」当智能体是两回事。
   * 收窄成角色形态判据：①「小白曦」当角色名提及；②把「旁白」立成成员——
   * 判据盯「人们/成员/之一/也是/另一个」这类成族表述，纯字面「括号里的旁白」不算。
   * 反证结构保留：下面两条放行句同时断言「叙事旁白说法还在」，
   * 删掉叙事说法也会红，不会只删不留。 */
  const roleish = (t) => /小白曦|旁白[^\n]{0,10}(之一|也是|成员|朋友|姐妹|同族|智能体)|你们|她们/.test(t);
  t.ok('小鱼人设里不把小白曦 / 旁白立成成员（叙事说法保留）',
    !roleish(xy) && xy.includes('括号里的旁白'));
  /* 小鲸的出厂人设（src/whale-default-persona.md）：同样的要求 */
  const xj = read('src/whale-default-persona.md');
  t.ok('小鲸人设里不把小白曦 / 旁白立成成员（叙事说法保留）',
    !roleish(xj) && xj.includes('括号里的旁白'));
  t.ok('小鲸人设里的同族句不再把「鲸鱼娘」并列成族人（本来就没有，守回归）',
    !/小鲸、鲸鱼娘跟我是同族/.test(xj) && !/小鱼、鲸鱼娘跟我/.test(xj));
}

/* ── ④ 前端内置颜色表 ─────────────────────────────────────── */
{
  const br = read('src-ui/bridge.js');
  /* 这张表会被 esbuild 编进 public/ui/log.bundle.js 进 asar，
   * 而且中文被转成 \uXXXX —— 所以除了这份源码，还要核对构建产物。
   *
   * 【必须先剥注释】bridge.js 里那段说明**原文引用了要删的两行**
   * （「原来这里还有 `'小白曦': '#e6e6e6'` 和 `'旁白': '#c8a8e8'` 两条」）——
   * 那是解释「为什么删」的历史留痕，必须留着，不该被判红。
   * 直接在整份源码上 grep 会把注释当成真代码（第 17 条规矩的老坑）。
   */
  const brNoCmt = br
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1');
  t.ok('前端内置颜色表里没有「小白曦」', !/['"]小白曦['"]\s*:/.test(brNoCmt));
  t.ok('前端内置颜色表里没有「旁白」', !/['"]旁白['"]\s*:/.test(brNoCmt));
  t.ok('小鱼 / 小鲸的颜色还在（表不是被清空了）',
    /['"]小鱼['"]\s*:\s*'#[0-9a-f]{6}'/i.test(brNoCmt) && /['"]小鲸['"]\s*:\s*'#[0-9a-f]{6}'/i.test(brNoCmt));

  /* 构建产物：字面 与 \uXXXX 转义 两种写法都要查 */
  const bundlePath = path.join(ROOT, 'public', 'ui', 'log.bundle.js');
  if (fs.existsSync(bundlePath)) {
    const b = fs.readFileSync(bundlePath, 'utf8');
    const esc = (s) => s.split('').map((c) => '\\u' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')).join('');
    const hitBX = b.includes('小白曦') || b.includes(esc('小白曦'));
    const hitPB = b.includes('旁白') || b.includes(esc('旁白'));
    t.ok('构建产物 log.bundle.js 里没有「小白曦」（含 \\u 转义形态）', !hitBX);
    t.ok('构建产物 log.bundle.js 里没有「旁白」（含 \\u 转义形态）', !hitPB);
  } else {
    t.ok('构建产物存在（没法核对说明还没 build:ui）', false, 'public/ui/log.bundle.js 不存在，先 npm run build:ui');
  }
}

/* ── ⑤ 知识库默认卡署名 ───────────────────────────────────── */
{
  const kb = read('src/knowledge.mjs');
  /* 这 8 张卡会在新机器第一次启动时写进 cards.json，
   * digestForAgent() 还会把「作者：xxx」拼进给模型看的目录 —— 等于出厂即暴露。 */
  t.ok('知识库默认卡的署名不是那个角色名',
    !/author:\s*'鲸鱼娘'/.test(kb));
  t.ok('知识库默认卡署名改成产品名了（不是被删成空）',
    /author:\s*'小鱼Agent'/.test(kb));
}

/* ── ⑥ 发布脚本的白名单里不再放行那三份 ────────────────────── */
{
  const pub = read('scripts/publish.mjs');
  const noCmt = pub
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1');
  t.ok('publish.mjs 不再放行那三份出厂人设',
    !/persona\/agents\/(?:xiaobaixi|pangbai|jingyuniang)\.md/.test(noCmt));

  const rb = read('scripts/check-release-boundary.mjs');
  const rbNoCmt = rb
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1');
  t.ok('release-boundary 的 persona 白名单不再点名那三份',
    !/persona\/agents\/(?:xiaobaixi|pangbai|jingyuniang)\.md/.test(rbNoCmt));
}

/* ── ⑦ 发版说明里不许有「某角色人设补齐」这类产品介绍 ──────── */
{
  /* `scripts/release.mjs` 是发版说明模板，会随 GitHub 源码发布出去。
   * 里面原本有一条「**小白曦人设补齐**：她的人设里补上了小鱼、小鲸、鲸鱼娘的
   * 描述」—— 那是**产品能力说明**（讲"某张卡的人设补了什么"），
   * 不是"修了哪个 bug"，正是主人要清的那种「关于这三个智能体的介绍与内容」。
   *
   * 【为什么不顺手把同文件里其他命中一起删】
   * 那些是**故障复现步骤**（「关掉小鱼、开启小白曦，结果是……」），
   * 描述技术现象、带实测数字，是排障证据。清掉等于毁掉可追溯性，
   * 而且没有人设介绍 —— 不属于主人要求清的范围。
   * 判据因此盯得很窄：只禁「角色名 + 人设 + 补齐/补上/描述」这种介绍句式。
   */
  const rel = read('scripts/release.mjs');
  /* 【必须先剥注释】我在上面那段注释里**原文引用了**要禁的那句
   * （「**小白曦人设补齐**：她的人设里补上了小鱼、小鲸、鲸鱼娘的描述」）——
   * 那是解释「为什么删」的留痕，必须留着。直接在整份源码上测会把注释判成
   * 真代码，自己把自己弄红（第 17 条规矩的老坑，我这次又踩了一次：
   * 第一版没剥，写完就红了一条，一查是自己注释里那句话）。 */
  const relNoCmt = rel
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1');
  t.ok('发版说明里没有「某角色的人设补齐」这类介绍',
    !/(?:小白曦|旁白|鲸鱼娘)[^\n]{0,20}人设[^\n]{0,20}(?:补齐|补上|补了)/.test(relNoCmt));
}

/* ── ⑧ 打包配置：persona 目录仍进包（换机器还能读人设）────────── */
{
  const pkg = JSON.parse(read('package.json'));
  const files = pkg.build?.files || [];
  t.ok('persona/ 仍然进安装包（小鱼、小鲸的人设要随包走）',
    files.some((x) => String(x).startsWith('persona/')));
}

t.done();
