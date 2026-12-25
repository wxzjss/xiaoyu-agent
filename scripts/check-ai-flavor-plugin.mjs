/**
 * AI味检测插件守卫（2026-12-25）
 *
 * 钉死四件事：
 *   ① 插件目录 /plugin.json 合法：id=ai-flavor、type=feature、entry 指向的文件真在；
 *   ② index.js 能被当 ES 模块导入：默认导出 mount 函数、命名导出 detectAiFlavor；
 *   ③ 检测核心与 deai-promax 的 zhuque_heuristic_check.py 对账一致 ——
 *      期望值来自 Python 脚本的实跑输出（独立来源），不是拿 JS 自己的输出当答案；
 *   ④ 前端挂载/清理的接线在：只加 data 属性（不动 React 节点）、
 *      'xy:disable' 时自己拆干净、点 .role 开明细。
 *
 * 跑法：node scripts/check-ai-flavor-plugin.mjs
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (name, cond) => {
  if (cond) { pass++; console.log('  ✔', name); }
  else { fail++; console.log('  ✘', name); }
};

const dir = join(ROOT, 'plugins', 'ai-flavor');
const manifestPath = join(dir, 'plugin.json');
const entryPath = join(dir, 'index.js');

/* ── ① 清单 ── */
let meta = null;
try { meta = JSON.parse(readFileSync(manifestPath, 'utf8')); } catch {}
ok('plugins/ai-flavor/plugin.json 在且能解析', Boolean(meta) && typeof meta === 'object');
ok('清单 id = ai-flavor', meta?.id === 'ai-flavor');
ok('清单 type = feature（前端功能插件）', meta?.type === 'feature');
ok('清单 name 叫「AI味检测」', meta?.name === 'AI味检测');
ok('清单 entry 指向的文件存在', Boolean(meta?.entry) && existsSync(join(dir, meta.entry)));
ok('清单 description 写了（插件面板里要显示）', typeof meta?.description === 'string' && meta.description.length >= 10);

/* ── ② 模块导出 ── */
let mod = null;
try { mod = await import(pathToFileURL(entryPath).href); } catch (err) {
  console.log('    import 失败：', String(err?.message ?? err));
}
ok('index.js 能被 import 成 ES 模块', Boolean(mod));
ok('默认导出是挂载函数', typeof mod?.default === 'function');
ok('命名导出 detectAiFlavor 是函数', typeof mod?.detectAiFlavor === 'function');

if (typeof mod?.detectAiFlavor === 'function') {
  const detect = mod.detectAiFlavor;

  /* ── ③ 与 Python 脚本对账（期望值 = zhuque_heuristic_check.py 实跑输出） ── */
  // 样本一：典型 AI 腔（套话连篇、句长齐整）
  const s1 = '在当今这个信息爆炸的时代，我们每个人都在寻找属于自己的方向。值得注意的是，真正重要的不是我们走了多远，而是我们是否找到了内心的平静。与此同时，我们需要明白，生活不仅仅是一场赛跑，更是一场修行。总的来说，只有当我们学会与自己和解，才能拥抱更广阔的世界。毫无疑问，在这个过程中，我们会遇到各种各样的挑战。因此，我们需要保持积极的心态，勇敢地面对未来。';
  const a = detect(s1);
  ok('AI 腔样本：composite = 43（Python 实跑值）', a.composite === 43);
  ok('AI 腔样本：totalCn = 155', a.totalCn === 155);
  ok('AI 腔样本：句长方差 = 17.47', a.sentVar === 17.47);
  ok('AI 腔样本：五维 = 30/0/100/0/100（Python 实跑值）',
    a.scores.burstiness === 30 && a.scores.perplexity === 0
    && a.scores.vocab === 100 && a.scores.punct === 0 && a.scores.logic === 100);
  ok('AI 腔样本：命中 6 类 AI 偏好词', a.aiWordHits.length === 6);

  // 样本二：人写的口语叙事（长短句交错、无套话）
  const s2 = '昨天夜里下了一场雨，院子里的青苔全翻起来了。老李蹲在门槛上抽烟，烟灰掉进雨水里，嗤一声就没了。他说明天得把瓦补一补，不然再漏下去，灶台都要泡烂。我没吭声。檐口的滴水砸在石阶上，一下，又一下，天快亮的时候才歇。';
  const b = detect(s2);
  ok('人味样本：composite = 2（Python 实跑值）', b.composite === 2);
  ok('人味样本：五维 = 5/0/0/0/8（Python 实跑值）',
    b.scores.burstiness === 5 && b.scores.perplexity === 0
    && b.scores.vocab === 0 && b.scores.punct === 0 && b.scores.logic === 8);
  ok('人味样本：没有命中 AI 偏好词', b.aiWordHits.length === 0);
  ok('两份样本分差明显（AI 腔比人味高 30 分以上）', a.composite - b.composite >= 30);

  /* ── 边界与分项 ── */
  const empty = detect('');
  // Python 实跑：空文本 total_cn=0、burstiness=95、composite=26（单句方差为 0 落进 ≤5 档）
  ok('空文本不抛错，totalCn = 0、composite = 26（与 Python 实跑一致）',
    empty.totalCn === 0 && empty.composite === 26);
  const en = detect('hello world this is plain english text without any chinese characters at all');
  ok('纯英文不抛错，totalCn = 0', en.totalCn === 0);
  ok('纯英文不误报 AI 偏好词', en.aiWordHits.length === 0);

  const dash = detect('他说——这事没完——明天再说——后天也未必。');
  ok('破折号计数正确（3 个 ——）', dash.emdash === 3);

  const colon = detect('核心是：把话说短。答案是：少讲道理。');
  ok('提示语冒号计数正确（2 处）', colon.promptColon === 2);

  const rep = detect('江湖路远，各自珍重。江湖路远，各自珍重。江湖路远，各自珍重。');
  ok('重复子串能抓到（≥8 字重复串 > 0）', rep.repeat8 > 0);

  const listy = detect('我们要打造闭环，赋能业务，聚焦抓手，深耕场景，助力落地，构建生态，驱动增长，重塑体验。');
  ok('互联网黑话命中 AI 偏好词', listy.aiWordHits.some(([w]) => ['赋能', '闭环', '抓手', '落地', '深耕', '构建', '打造', '助力', '驱动', '重塑', '聚焦'].includes(w)));
}

/* ── ④ 前端接线（静态检查） ── */
const src = readFileSync(entryPath, 'utf8');
ok('只给 .msg.assistant 加 data 属性（不往 React 节点里插子元素）',
  /dataset\.aiflavor\s*=/.test(src) && /dataset\.aiflavorTier\s*=/.test(src)
  && !/appendChild\(\s*(msg|bubble|role)\b/.test(src));
ok('徽章用 .role::after 伪元素画（不占布局、不撞右上角回退按钮）',
  /\.msg\.assistant\[data-aiflavor\]\s*>\s*\.role::after/.test(src));
ok('分数同时写到 .role 上（伪元素 attr() 读的是 .role 自己的属性，只写 .msg 会显示空数字）',
  /role\.dataset\.aiflavor\s*=/.test(src) && /delete role\.dataset\.aiflavor/.test(src));
ok('监听 xy:disable 并在停用时拆干净',
  /addEventListener\('xy:disable',\s*onDisable\)/.test(src)
  && /removeEventListener\('xy:disable',\s*onDisable\)/.test(src)
  && /function teardown\(\)/.test(src));
ok('停用时清掉 observer / 事件 / 样式 / 所有 data-aiflavor',
  /observer\.disconnect\(\)/.test(src) && /removeEventListener\('click',\s*onDocClick/.test(src)
  && /style\.remove\(\)/.test(src) && /querySelectorAll\('\.msg\.assistant\[data-aiflavor\]'\)/.test(src));
ok('排除了思考段（.reasoningToggle）只测正文', /classList\.contains\('reasoningToggle'\)/.test(src));
ok('流式吐字中不评分（.bubble.streaming 跳过）', /querySelector\('\.bubble\.streaming'\)/.test(src));
ok('短回复不评分（MIN_CN 门槛）', /const MIN_CN\s*=\s*60/.test(src) && /d\.totalCn\s*<\s*MIN_CN/.test(src));
ok('点击 .role 打开明细面板', /\.msg\.assistant\[data-aiflavor\]\s*>\s*\.role'\)/.test(src) && /function openPop\(/.test(src));
ok('模块顶层不碰 document/window（node 导入安全）',
  src.indexOf('export function detectAiFlavor') < src.indexOf('typeof document'));

console.log(`\nAI味检测插件：${pass} 过 / ${fail} 挂`);
process.exit(fail ? 1 : 0);
