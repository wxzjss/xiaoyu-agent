/**
 * 粘贴到输入框：图片和文件都要能进附件条（2026-11-30）
 *
 * ══ 为什么要有这个文件 ══
 *
 * 主人报「从资源管理器复制的文件，Ctrl+V 没反应」。
 * 真凶是一行写死的类型判断：`it.type.startsWith('image/')` ——
 * 非图片的 file 条目直接被跳过，PDF/docx/zip 一个都进不来。
 *
 * 修法是**分两条路**，顺序不能反：
 *   ① 本机文件（Explorer 里 Ctrl+C）→ File 带真实磁盘路径 → 一个字节都不用读，
 *      直接复用 dragDrop 的 intakeDropped（它本来就认任意类型）；
 *   ② 内存里的图（截图工具）→ 没有路径 → 读成 dataUrl 上传落盘。
 * 反过来的话，一张 5MB 的本地图片会被白白读成 dataUrl 再传一遍。
 *
 * ══ 断言盯的是什么 ══
 *
 * 第 18 条规矩：断言盯**危害**，不盯"我不习惯的变化"。
 * 这里的危害只有两个，其余都是实现自由：
 *   危害 A：粘贴又只能贴图了（文件进不来）→ 主人报的那个症状复发；
 *   危害 B：本机文件被无谓地整份读成 dataUrl 再上传（会慢、会占带宽）。
 * 所以断言落在「还认不认非图片的 file」和「先问路径还是先读内容」上，
 * 不去钉具体的循环写法、变量名或函数怎么拆。
 *
 * 另外还要钉住**不退化**：纯文本粘贴必须仍然放行给浏览器
 * （不然 Ctrl+V 一段文字会变成空操作，输入框里什么都出不来）。
 */
import fs from 'node:fs';
import { makeChecker } from './_harness_util.mjs';

const t = makeChecker('ui / 粘贴文件到输入框');
const html = fs.readFileSync('public/index.html', 'utf8');

/* 把 paste 那段抠出来单独看 —— 整个文件 2 万多行，通篇匹配会撞上别的地方 */
const START = "input.addEventListener('paste'";
const i0 = html.indexOf(START);
t.ok('粘贴监听还在', i0 >= 0);
const seg = i0 < 0 ? '' : html.slice(i0, html.indexOf('/* 草稿暂存', i0));

/* ── 危害 A：不许再只认图片 ─────────────────────────────────
 * 旧写法把类型判断塞在**收集阶段**：
 *     if (it.kind === 'file' && it.type.startsWith('image/')) { ... }
 * 那就等于「非图片直接不存在」。现在收集阶段只问 kind === 'file'。 */
console.log('\n一、非图片文件也得能粘贴进来（危害 A）');
{
  const collectLoop = /for \(const it of items\) \{[\s\S]*?\}/.exec(seg);
  const body = collectLoop ? collectLoop[0] : '';
  t.ok('收集阶段只按 kind === \'file\' 判断（不带类型过滤）',
    /it\.kind !== 'file'/.test(body) || /it\.kind === 'file'/.test(body),
    body ? '' : '找不到收集循环');
  t.ok('收集阶段**没有**把 image/ 写进筛选条件（否则文件又进不来）',
    !/image\//.test(body),
    /image\//.test(body) ? '收集时就过滤了 image/ → 非图片文件又被丢掉' : '');
  /* 空集反证：上面两条要是因为「整段被删」而真空过，这里会炸 */
  t.ok('反证：这段确实在处理 clipboardData 的 items', /clipboardData/.test(seg) && /getAsFile/.test(seg));
}

/* ── 危害 B：本机文件不该被无谓读成 dataUrl ───────────────── */
console.log('\n二、本机文件先问路径，不白读内容（危害 B）');
{
  /* 【2026-11-30 补·这条原来漏了】
   * 第一版只断言「pPath >= 0」—— 只要源码里**还有任何一处**出现 pathForFile 就算过。
   * 于是把 `const hasPathForFile = !!(window.desktop && window.desktop.pathForFile)`
   * 改成 `= false`（彻底废掉本机路径这条路、全走上传）时，门禁照样全绿。
   * 真判据不是「这个名字出现过」，而是「这个开关**真的由 pathForFile 决定**」。 */
  const gate = /const hasPathForFile\s*=\s*([^;]+);/.exec(seg);
  t.ok('hasPathForFile 由 desktop.pathForFile 现算，不是写死的常量',
    Boolean(gate) && /window\.desktop/.test(gate[1]) && /pathForFile/.test(gate[1])
      && !/^[a-z]*false$/i.test(gate[1].trim()),
    gate ? '' : '找不到 hasPathForFile 赋值');
  t.ok('有路径时直接 addAttachment（不经过 dataUrl 上传）',
    /if \(path\) \{[\s\S]{0,400}addAttachment\(\{ path/.test(seg));
  /* 顺序：pathForFile 的出现位置必须在 readAsDataURL 之前。
   * 反过来 = 先读全量再问路径，5MB 图片白读一遍。 */
  const pPath = seg.indexOf('pathForFile');
  const pRead = seg.indexOf('readAsDataURL');
  t.ok('先问路径、后读内容（顺序不许反）',
    pPath >= 0 && pRead > pPath,
    pPath < 0 || pRead < 0 ? '缺一个分支' : ('pathForFile@' + pPath + ' readAsDataURL@' + pRead));
}

/* ── 不退化：纯文本粘贴必须放行 ──────────────────────────── */
console.log('\n三、不退化：纯文本照旧交给浏览器');
{
  t.ok('没有 file 条目时直接 return（不 preventDefault）',
    /if \(!files\.length\) return;/.test(seg));
  /* 关键：preventDefault 必须在「确认有文件」之后，不能在函数第一行。
   * 放在第一行的话，Ctrl+V 一段文字也会被吞掉 —— 输入框一个字都不出。 */
  const pRet = seg.indexOf('if (!files.length) return;');
  const pPrevent = seg.indexOf('e.preventDefault()');
  t.ok('preventDefault 排在「有文件」判断之后（纯文本不被吞）',
    pRet >= 0 && pPrevent > pRet,
    'return@' + pRet + ' preventDefault@' + pPrevent);
}

/* ── 复用而不是另写一套 ─────────────────────────────────── */
console.log('\n四、复用拖拽那条路（不另写一套附件逻辑）');
{
  t.ok('整批本机文件走 intakeDropped（跟拖拽同一个口径）',
    /await intakeDropped\(cdt\)/.test(seg),
    /intakeDropped/.test(seg) ? '' : '没复用 → 两套逻辑迟早走岔');
  t.ok('intakeDropped 定义在 paste 监听之前（不会用到还没声明的函数）',
    html.indexOf('async function intakeDropped') < i0);
  /* intakeDropped 本身得认任意类型，否则复用它也只算贴图 */
  const dropSeg = html.slice(html.indexOf('async function intakeDropped'));
  const dropBody = dropSeg.slice(0, dropSeg.indexOf('\n}\n'));
  t.ok('intakeDropped 按 isImg 分 image/file 两类（不是只收图）',
    /isImg\(path\) \? ["']image["'] : ["']file["']/.test(dropBody));
}

t.done();