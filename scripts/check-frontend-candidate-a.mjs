/**
 * 门禁：暗夜候选稿移植第一批（2026-11-28）
 *
 * 【这条门禁在防什么】
 *
 * 主人让评审 `D:/dsh的工作区/frontend-candidates/A-暗夜工作室.html` 与现有前端的差异，
 * 评审文档在 docs/frontend-candidate-a-review.md，落地清单是它 §6 表里的第 1–10 项。
 * 这一批全是「形态对、成本低、现有真缺」的小改，散在 6 个文件里，没有单点会被别处顺手改掉时发现。
 *
 * 所以逐项钉住。**每条断言都盯「危害」而不是「我不习惯的变化」**（第 18 条规矩）：
 *
 *   1. 定时任务只有「删」没有「停」是**真 bug** —— 停了再想恢复只能删了重建。
 *      断言不只要点存在，还要断言它真的打到了 `/api/cron/toggle` 且没被写死。
 *   2. 状态胶囊：纯 CSS，改了也只影响观感。但**必须走主题变量**，
 *      写死 rgba 亮底主题下会糊（我自己第一版就犯了，所以钉住）。
 *   3. 柜门完成数：计数错 = 主人对着柜门看懂的是假账。
 *   4. 日期分隔：两条危害 —— ①昨天的话被当成今天的；②分隔行把柜子劈成两半（工具卡散架）。
 *   5. 会话按天分组：keyed diff + 锚点插入的结构下，标题清得不干净会让会话行**倒插**。
 *   6. 插件面板分组：总数必须仍是**全量**，不能变成某一组的长度（那正是 11-27 那个 bug）。
 *   7. 配置钮 pill：纯观感，只验它没顺手删掉原有的 hover/open 态。
 *   8. reduced-motion：这不是观感 —— 前庭敏感的人看飞入动画会晕，是易用性底线。
 *   9. 模型徽标：**必须只在变过时出现**。每轮都挂 = 屏幕上一排重复标签，比没有更糟。
 *
 * 用「源码 + 剥注释后结构断言」，不用 CDP：这一批没有一条需要真机才成立
 * （颜色取值、DOM 顺序都能从源里判定），CDP 版的代价是隔离实例 + 60 秒等待，不值。
 *
 * 【第 17 条规矩】凡是断言「源码里出现某串字」，一律先剥注释 ——
 * 这个文件自己就写了大量中文说明，不剥的话它会被自己的注释喂成假绿。
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const t = makeChecker('前端移植·第一批');

const read = (p) => readFileSync(join(ROOT, p), 'utf8');

/** 剥掉 // 与 /* *\/ 注释，字符串字面量原样保留（断言要认字符串）。 */
function stripComments(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  let quote = null;
  while (i < n) {
    const c = src[i];
    const c2 = src[i + 1];
    if (quote) {
      out += c;
      if (c === '\\') { out += c2 ?? ''; i += 2; continue; }
      if (c === quote) quote = null;
      i++;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') { quote = c; out += c; i++; continue; }
    if (c === '/' && c2 === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && c2 === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

const html = read('public/index.html');
const htmlNC = stripComments(html);
const logview = read('src-ui/LogView.jsx');
const logviewNC = stripComments(logview);
const toolcard = read('src-ui/ToolCard.jsx');
const toolcardNC = stripComments(toolcard);
const bubble = read('src-ui/AssistantBubble.jsx');
const bubbleNC = stripComments(bubble);
const sessions = read('public/ui/sessions.js');
const sessionsNC = stripComments(sessions);
const reviewDoc = read('docs/frontend-candidate-a-review.md');

/* ── 1. 定时任务：停 / 继续 ───────────────────────────────────── */
{
  /* 必须真打接口，且方法、参数都对。 */
  t.ok('定时任务行有「停/继续」按钮打 /api/cron/toggle',
    /fetch\(\s*['"]\/api\/cron\/toggle['"]\s*,\s*\{/.test(htmlNC));
  /* 后端 server.mjs 读的是 payload.on（不是 enabled）—— 断言必须按真接口写，
     否则门禁自己会教人去传一个后端不认的字段。 */
  t.ok('启停请求带 id 与 on 两个参数（跟 server.mjs 的 payload.on 对齐）',
    /body:\s*JSON\.stringify\(\s*\{\s*id\s*:\s*t\.id\s*,\s*on\s*:/.test(htmlNC));
  t.ok('按钮文案区分停 / 开（不是恒写一个字）',
    /['"]停['"]/.test(htmlNC) && /['"]开['"]/.test(htmlNC));
  /* 「删」必须还在 —— 修 bug 不许把原功能顺手做没了。 */
  t.ok('原来的「删」按钮还在', /textContent\s*=\s*['"]删['"]/.test(htmlNC));
  /* 停用中的任务要在行上看得出来，否则主人分不清「跑着」和「停了」。 */
  t.ok('停用的任务行有视觉标记（不是靠记忆）',
    /\b(enabled|off|paused)\b/.test(htmlNC) && /cronRow|\.cron/.test(htmlNC));
}

/* ── 2. 工具行状态胶囊 ───────────────────────────────────────── */
{
  t.ok('工具行状态有胶囊样式（圆角 + 内边距）',
    /details\.tool\s*>\s*summary\s+\.status\s*\{[^}]*border-radius/s.test(htmlNC));
  /* 危害：写死 rgba 在亮底主题下会糊成一团。必须走 color-mix + 主题变量。 */
  const statusBlock = (htmlNC.match(/details\.tool\s*>\s*summary\s+\.status\s*\{[\s\S]*?\n\s*\}/) || [''])[0];
  t.ok('胶囊底色走主题变量（color-mix），不写死 rgba',
    /color-mix\(/.test(statusBlock) && !/rgba\(\s*255\s*,\s*255\s*,\s*255/.test(statusBlock));
  /* 光查「有 background」是假绿：写死 rgba 也满足。而且**必须限定选择器**——
     我第一次写的时候正则匹配到了子Agent卡的 `details.wcard > summary .status.ok`（那是另一处，
     本来就写死颜色、这轮不动），测的根本不是工具行。（注入验证当场抓出来的。）
     判定用的是工具行自己的那三块。 */
  const grab = (sel) => {
    const re = new RegExp('details\\.tool\\s*>\\s*summary\\s*\\.status\\.' + sel + '\\s*\\{[^}]*\\}');
    return (htmlNC.match(re) || [''])[0];
  };
  const okBlk = grab('ok');
  const errBlk = grab('err');
  const warnBlk = grab('warn');
  t.ok('工具行三种状态各有自己的底色（ok / err / warn）',
    !!okBlk && !!errBlk && !!warnBlk,
    [okBlk ? '' : 'ok缺', errBlk ? '' : 'err缺', warnBlk ? '' : 'warn缺'].filter(Boolean).join(' '));
  t.ok('工具行三种状态的底色都走 color-mix（写死颜色在亮底主题下会糊）',
    [okBlk, errBlk, warnBlk].every((b) => /color-mix\(/.test(b)),
    [okBlk, errBlk, warnBlk].filter((b) => b && !/color-mix\(/.test(b)).length + ' 处写死');
}

/* ── 3. 柜门完成数 ───────────────────────────────────────────── */
{
  /* 【2026-11-28 改】算法搬进 src-ui/hubSub.js 变成纯函数，这里直接喂数据跑它，
   * 而不是在 ToolCard 里搜 `subTxt = bits.join(` —— 搜写法改个拼法就假绿了。 */
  const grabFn = (src, name) => {
    const i = src.indexOf('function ' + name + '(');
    if (i < 0) throw new Error('找不到 ' + name);
    const j = src.indexOf('{', i);
    let d = 0;
    for (let k = j; k < src.length; k++) {
      if (src[k] === '{') d++;
      else if (src[k] === '}') { d--; if (d === 0) return src.slice(i, k + 1); }
    }
    throw new Error(name + ' 大括号没配平');
  };
  const hubSubSrc = readFileSync(join(ROOT, 'src-ui/hubSub.js'), 'utf8').replace(/\r\n/g, '\n');
  const { hubSubTxt } = new Function(grabFn(hubSubSrc, 'hubSubTxt') + '\nreturn { hubSubTxt };')();

  t.ok('柜门摘要数对了完成数（3 个跑完 → 写 3 个完成）',
    hubSubTxt([{ status: 'ok' }, { status: 'ok' }, { status: 'ok' }]) === '3 个完成');
  t.ok('柜门摘要真有失败会报出来（主人要的：失败不许藏）',
    hubSubTxt([{ status: 'ok' }, { status: 'err' }]) === '1 个完成 · 1 个失败');
  t.ok('柜门摘要不把在跑的算成完成',
    hubSubTxt([{ status: 'run' }, { status: 'run' }]) === '');
  t.ok('柜门摘要真的渲染 subTxt（算了不画等于没做）',
    /className="hubSub"/.test(toolcardNC) && /stat\.subTxt/.test(toolcardNC));
  t.ok('subTxt 跟回来了（不只算不返回）',
    /return\s*\{[^}]*subTxt[^}]*\}/s.test(toolcardNC));
  t.ok('.hubSub 有样式',
    /details\.toolhub\s*>\s*summary\s+\.hubSub\s*\{/.test(htmlNC));
}

/* ── 4. 日期分隔 ─────────────────────────────────────────────── */
{
  t.ok('toRows 会插 day 分隔行',
    /type:\s*'day'/.test(logviewNC) && /dayLabelOf\(/.test(logviewNC));
  t.ok('今天 / 昨天 两种叫法都在',
    /今天\s*·\s*/.test(logviewNC) && /昨天\s*·\s*/.test(logviewNC));
  t.ok('renderRow 有 day 分支并渲染 .daySep',
    /r\.type\s*===\s*'day'/.test(logviewNC) && /className="daySep"/.test(logviewNC));
  /* 危害②：分隔行把柜子劈两半。hoistTurnThinks 的两个方向都必须把 day 当硬边界。 */
  const hoist = (logviewNC.match(/function hoistTurnThinks[\s\S]*?\n\}/) || [''])[0];
  const dayBreaks = (hoist.match(/n\.type\s*===\s*'day'\)\s*break;/g) || []).length;
  t.ok('hoistTurnThinks 前后两向都把日期当硬边界（思考不许跨天）',
    dayBreaks >= 2, '实测 ' + dayBreaks + ' 处');
  t.ok('.daySep 有样式', /\.daySep\s*\{/.test(htmlNC));
}

/* ── 5. 会话按天分组 ─────────────────────────────────────────── */
{
  t.ok('会话列表按天分桶',
    /SESS_BUCKET_LABEL|今天.*昨天|bucketOf|dayBucket/s.test(sessionsNC));
  t.ok('分组标题元素是 .sessGroupHead',
    /sessGroupHead/.test(sessionsNC));
  /* 危害：keyed diff 里 anchor 指到标题上 → 会话行倒插。旧标题必须在主循环前清干净。 */
  const cleanIdx = sessionsNC.search(/classList\.contains\(\s*['"]sessGroupHead['"]\s*\)[\s\S]{0,40}remove\(\)/);
  const loopIdx = sessionsNC.search(/for\s*\(\s*const\s+s\s+of\s+view\s*\)/);
  t.ok('旧分组标题在 diff 主循环之前删（否则 anchor 指错、行会倒插）',
    cleanIdx > 0 && loopIdx > 0 && cleanIdx < loopIdx,
    'clean@' + cleanIdx + ' loop@' + loopIdx);
  t.ok('.sessGroupHead 有样式', /\.sessGroupHead\s*\{/.test(htmlNC));
}

/* ── 6. 插件面板两组标题 ────────────────────────────────────── */
{
  t.ok('插件列表插了分组标题', /featGroupHead/.test(htmlNC) && /className\s*=\s*['"]featGroupHead['"]/.test(htmlNC));
  t.ok('两组标题文字是「系统」与「自己加」', /系统/.test(htmlNC) && /自己加/.test(htmlNC));
  /* 危害：总数变成某一组的长度 —— 正是 11-27 那个 bug 的形状。分母必须仍是全量。 */
  t.ok('总数分母仍是全量（不是某一组的长度）',
    /allRows\.length\s*\+\s*dirCount/.test(htmlNC) || /const\s+total\s*=\s*allRows\.length/.test(htmlNC));
}

/* ── 7. 配置钮外观 ─────────────────────────────────────────── */
{
  /* 【2026-12-06 两次改·这里连踩了两个坑，都记下来免得再犯】
   *
   * 坑一（原断言）：`/.cfgBox\s*\{[^}]*border-radius\s*:\s*999px/` —— 硬锁「必须是胶囊」。
   *   这一项自己的分类就是「纯观感」，而**形状是主人的审美偏好**：主人要求
   *   「回滚回原来的方形那款」时，这条断言会把**主人要的改动**判成红。
   *   正是 MEMORY 第 11 条「锁死字面量会把真修复拦死」（已踩 5 次）。
   *
   * 坑二（我修完坑一又踩的）：改成
   *   `/.cfgBox\s*\{[^}]*background\s*:\s*(?:color-mix\([^)]*var\(|var\()/`
   *   —— 「底色必须走主题变量，不能写死深色」。听着很对，可主人明确要求
   *   「回滚回原来的那款、完全由原来的代码覆盖」，原版就是写死 `#0f1319`。
   *   **换了个字面量继续锁死，同一个坑换个方向再踩一遍。**
   *
   * 所以现在守的只有**真语义**，一律不碰颜：
   *   ① 配置钮有圆角（8px / 999px 都行，主人说了算）；
   *   ② hover 特效跟顶栏那排同款 —— 字色 → accent、边框 → accent、
   *      底 → accent 淡混合。这条是主人 2026-12-06 最后一条要求的原文：
   *      「看界面上的【会话】【清单】【定时】那些按钮，鼠标悬浮到上面会有什么特效，
   *        给左上角模型切换以及当前强度按钮也搞一样的」。
   *      顶栏的三个变化见 index.html 第 173-176 行，这三点缺一个就算没做到。
   *   ③ hover 的底色**不许**写成 `inherit` —— 那取的是 header 的透明底，
   *      实测 hover 变 rgba(0,0,0,0)，整块凹下去。
   *   ④ 原有的 open 态没被顺手删。
   */
  t.ok('配置钮有圆角样式（不锁具体数值：形状是审美，主人可改）',
    /\.cfgBox\s*\{[^}]*border-radius\s*:\s*[^;}]+/s.test(htmlNC));

  const cfgHover = (htmlNC.match(/\.cfgBox:hover\s*\{[\s\S]*?\}/) || [''])[0];
  /* 注意：`color` 这条**不能**写成裸 `/color\s*:\s*var\(--accent\)/`。
   * 注入验证时拆掉字色那条，剩下 `border-color: var(--accent);` 里的 `color:` 子串
   * 照样命中，门禁保持全绿 —— 等于这条断言从来没守过字色。
   * 前面加 `[{;\s]` 把 `-color` 里的那个排除掉（`border-color` 的 `color` 前面是 `-`）。 */
  t.ok('hover 时字色跟顶栏一样亮 accent',
    /[{;\s]color\s*:\s*var\(--accent\)/.test(cfgHover));
  t.ok('hover 时边框跟顶栏一样亮 accent',
    /border-color\s*:\s*var\(--accent\)/.test(cfgHover));
  t.ok('hover 时跟顶栏一样泛一层 accent 淡底（这是主人点名要的"一样的特效"）',
    /background(?:-color)?\s*:\s*color-mix\([^)]*var\(--accent\)[^)]*\)/.test(cfgHover));
  t.ok('hover 底色没有写成 inherit（会取到 header 的透明底，实测变成全透明）',
    !/background(?:-color)?\s*:\s*inherit/.test(cfgHover));
  t.ok('原有的 open 态没被顺手删', /\.cfgBox\.open/.test(htmlNC));
}

/* ── 8. prefers-reduced-motion ──────────────────────────────── */
{
  t.ok('有 @media (prefers-reduced-motion: reduce) 段',
    /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/.test(htmlNC));
  const rm = (htmlNC.match(/@media\s*\(\s*prefers-reduced-motion[\s\S]*?\n\s{0,6}\}/) || [''])[0];
  t.ok('该段确实把动画/过渡压掉了（不是空壳）',
    /animation[^;]*:\s*none|transition[^;]*:\s*none|animation-duration|scroll-behavior\s*:\s*auto/.test(rm));
}

/* ── 9. 模型徽标「只在变过时出现」────────────────────────────── */
{
  t.ok('toRows 里算了 modelBadge', /modelBadge\s*=/.test(logviewNC) && /lastModel/.test(logviewNC));
  /* 危害：每轮都挂 → 屏幕一排重复标签。判据必须是「跟上一轮不同」。 */
  t.ok('只在模型跟上一轮不同时才给徽标',
    /m\s*!==\s*lastModel/.test(logviewNC));
  t.ok('徽标传进了 AssistantBubble', /modelBadge=\{?r\.modelBadge\}?/.test(logviewNC));
  t.ok('AssistantBubble 渲染 .modelTag', /className="modelTag"/.test(bubbleNC));
  t.ok('.modelTag 有样式且走主题变量', /\.role\s+\.modelTag\s*\{/.test(htmlNC) && /var\(--dim\)/.test(htmlNC));
  /* 空模型名不许凭空造标签：这一条**不能查写法**（`if (m && …)` / `if (m) …` 都对）。
     按第 18 条，直接抽那段判断真跑三组数据，看输出对不对。 */
  const badgeFn = (() => {
    const src = logviewNC;
    const start = src.indexOf('let modelBadge');
    if (start < 0) return null;
    /* 只切到模型判断结束 —— 再往下就进日期分隔那段了，那里有 dayKeyOf 这类函数引用，
       整段包进 Function 会 ReferenceError（第一版就是这么崩的）。 */
    const end = src.indexOf('const dk = dayKeyOf', start);
    if (end < 0) return null;
    const body = src.slice(start, end);
    /* 把那段原样包成函数：输入 (it, lastModel)，返回 [badge, newLast]。 */
    try {
      // eslint-disable-next-line no-new-func
      return new Function('it', 'lastModel', body + '; return [modelBadge, lastModel];');
    } catch (e) { return null; }
  })();
  t.ok('能抽出模型徽标的判断逻辑（否则后面三条测的是空气）', typeof badgeFn === 'function');
  if (typeof badgeFn === 'function') {
    const first = badgeFn({ kind: 'assistant', model: 'deepseek-v4.1' }, '');
    t.ok('第一轮有模型名 → 标出来', first[0] === 'deepseek-v4.1');
    const same = badgeFn({ kind: 'assistant', model: 'deepseek-v4.1' }, 'deepseek-v4.1');
    t.ok('同一个模型续下去 → 一个字都不写', same[0] === '');
    const changed = badgeFn({ kind: 'assistant', model: 'kimi-k2' }, 'deepseek-v4.1');
    t.ok('换模型 → 标新的那个', changed[0] === 'kimi-k2');
    const empty = badgeFn({ kind: 'assistant', model: '' }, 'deepseek-v4.1');
    t.ok('老数据没模型名 → 不标，也不把上一轮的名字清掉', empty[0] === '' && empty[1] === 'deepseek-v4.1');
    const notAsst = badgeFn({ kind: 'user', model: 'x' }, 'deepseek-v4.1');
    t.ok('不是助手条目 → 不标', notAsst[0] === '');
  }
}

/* ── 11. 主动拍一张屏幕（§1.7） ────────────────────────────────── */
{
  /* 【要防的危害，逐条对应】
   *   ① 菜单里没入口 = 主人根本发现不了这个能力（等于没做）
   *   ② 打错接口/打错方法 = 按了没反应，还查不出为什么
   *   ③ 拍到了却不挂附件 = 主人以为拍上了，发出去模型什么都没看到（最阴的一种）
   *   ④ 失败静默 = 按了按钮毫无反应，比报错更糟
   *   ⑤ 不复用 addAttachment = 另开一条链路，早晚跟手动选图走偏
   *   ⑥ 后端接口回的是 dataUrl 而不是 path = 附件链路只认 path，挂不上 */
  const srvNC = stripComments(read('src/server.mjs'));

  t.ok('① 加号菜单里有「拍屏」入口',
    /id="pickScreen"[\s\S]{0,200}?<span>拍屏<\/span>/.test(htmlNC));
  t.ok('① 入口有子标题说明干什么（不然跟「图片」分不清）',
    /id="pickScreen"[\s\S]{0,220}?<span class="sub">/.test(htmlNC));

  t.ok('② 前端打的是 POST /api/screen/capture',
    /fetch\('\/api\/screen\/capture'[\s\S]{0,200}?method:\s*'POST'/.test(htmlNC));
  t.ok('② 后端真有这条路由，且限 POST',
    /req\.method === 'POST'[\s\S]{0,80}?url\.pathname === '\/api\/screen\/capture'/.test(srvNC));

  /* 【第二次踩坑，也写在这儿】
   * 收紧到 `/addAttachment\(\{\s*path:\s*r\.path\s*,\s*name:\s*r\.name/` 之后
   * **还是全绿**：因为**粘贴图片**那条路写的是
   *     addAttachment({ path: r.path, name: r.name, kind: 'image', size: r.size, dataUrl });
   * 形状一模一样，断言测到的是粘贴那条，跟截图毫无关系。
   *
   * 教训：同一屏里有两个形状相同的调用时，**必须先把范围夹到「我这一段函数体」**，
   * 再在里面断言。否则测的永远是先出现的那一个。 */
  const shotBody = (() => {
    const i = htmlNC.indexOf("getElementById('pickScreen')");
    if (i < 0) return '';
    /* 从这个入口往后取一段：够装下整个 onclick（含 try/catch/finally），
     * 又不会长到把后面的粘贴链路卷进来。 */
    return htmlNC.slice(i, i + 2200);
  })();
  const callRe = /addAttachment\(\{\s*path:\s*r\.path\s*,\s*name:\s*r\.name/;
  t.ok('③ 拍到了会挂成附件（不挂等于白拍）', callRe.test(shotBody));
  t.ok('③ 挂的 kind 是 image（不是当文件塞进去）',
    /addAttachment\(\{[\s\S]{0,120}?kind:\s*'image'/.test(shotBody));

  t.ok('④ 失败会如实说出来（不许静默什么都不发生）',
    /toast\('没拍成：'/.test(htmlNC));
  t.ok('④ 失败两路都说了（接口回错 / 网络抛错）',
    (htmlNC.match(/没拍成：/g) || []).length >= 2);

  t.ok('⑤ 复用 addAttachment，不另写一套挂附件的路', callRe.test(shotBody));

  t.ok('⑥ 后端回的是本地路径 path（附件链路只认这个）',
    /path:\s*r\.full/.test(srvNC) && /name:\s*'屏幕截图/.test(srvNC));
  t.ok('⑥ 后端复用的是 screen-capture 的 capture，没另写截屏',
    /capture as captureScreen/.test(srvNC) && /await captureScreen\(/.test(srvNC));

  /* 别把「最近看过」那条路搞混：它读的是 /api/screen/frames（历史帧），
   * 这条是现场拍。两条同时存在才对。 */
  t.ok('⑦ 「最近看过」那条路没被这次改动弄坏（两条路各在各的）',
    /\/api\/screen\/frames/.test(htmlNC) && /openScreenFramesDlg/.test(htmlNC));
}

/* ── 评审文档本身 ──────────────────────────────────────────── */
{
  t.ok('评审文档存在且含分级结论',
    /直接值得移植/.test(reviewDoc) && /不建议移植|暂缓/.test(reviewDoc));
  t.ok('评审文档写明了移动端不在范围内',
    /移动端/.test(reviewDoc));
}

t.done();