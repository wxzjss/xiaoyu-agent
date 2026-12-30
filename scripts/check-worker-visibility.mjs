#!/usr/bin/env node
/**
 * check-worker-visibility —— 子Agent 柜子里三类内容（工具调用 / 说的话 / 思考链）都能展开。
 *
 * 【2026-12-30】#758 只读查证结论：后台派发 dispatchWorker 没传 onToolStep 也没传
 * onDelta，柜子里只有纯文本流水点不开（盘上 477 个带 tool 字段的步 0 个）、收尾只剩
 * end 事件 note 400 字；runSubagent 只认 text/tool_calls/usage，reasoning/think 被丢弃。
 *
 * 三类全链钉死（缺一环就断）：
 *   ① 工具调用 — team.mjs dispatchWorker 传 onToolStep → 推 toolstep 事件 + 落台账 meta
 *   ② 说的话   — team.mjs 传 onDelta（缓冲成段推 delta 事件），note 不再是唯一正文出口
 *   ③ 思考链   — subagent.mjs 认 reasoning 事件（攒一圈一段走 onReasoning）、team.mjs
 *                传 onReasoning 推 think 事件、server.mjs 落 think 步、收尾无 think
 *                时如实补「本轮无思考内容」
 *
 * 判活代码必须剥注释：注释里写了 onToolStep 也不算数（死代码/注释里提一句必须红）。
 *
 * 用法：node scripts/check-worker-visibility.mjs
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { makeChecker } from './_harness_util.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(HERE);
const t = makeChecker('ui / 子Agent 柜子三类内容可见可展开');

const read = (rel) => {
  const p = join(ROOT, rel);
  return existsSync(p) ? readFileSync(p, 'utf8') : '';
};

/** 剥掉 /* ... *\/ 与 // ... 注释（不剥字符串里的 // —— 本文件判的都是正经代码行） */
function stripComments(src) {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (c === '/' && n === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end < 0 ? src.length : end + 2;
      out += ' ';
    } else if (c === '/' && n === '/') {
      while (i < src.length && src[i] !== '\n') i++;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}
const live = (rel) => stripComments(read(rel));

/* ═══ ① team.mjs：后台派发三路全传（剥注释后判活代码）══════════════ */
{
  const s = live('src/team.mjs');
  t.ok('dispatchWorker 传 onToolStep（活代码）',
    /onToolStep\s*:\s*\((st|step)\)\s*=>/.test(s) || /onToolStep\s*:\s*function/.test(s));
  t.ok('onToolStep 推 toolstep 事件', /pushEv\(\s*'toolstep'/.test(s));
  /* 第 3 个实参是 `String(st && st.title || '')` 自带括号，不能用 `[^)]*` 一把扫 */
  t.ok('onToolStep 落台账 meta（刷新不丢）',
    /noteWorkerProgress\(\s*sid\s*,\s*key\s*,\s*String\(\s*st\s*&&\s*st\.title[\s\S]{0,40}?,\s*st\s*\)/.test(s));
  t.ok('dispatchWorker 传 onDelta（活代码）', /onDelta\s*:\s*\(/.test(s));
  t.ok('onDelta 缓冲成段（≥800 字冲刷，不是逐字推事件）', /__saidBuf/.test(s) && /__flushSaid/.test(s));
  t.ok('delta 事件推得出去', /pushEv\(\s*'delta'/.test(s));
  t.ok('dispatchWorker 传 onReasoning（活代码）', /onReasoning\s*:\s*\(/.test(s));
  t.ok('think 事件推得出去', /pushEv\(\s*'think'/.test(s));
  /* note 不再是唯一正文出口：end 的 note 仍在（兼容），但正文已由 delta 通道承载 */
  t.ok('end 的 note 仍在（不破坏现有清单形状）', /note\s*:\s*text\.slice\(0,\s*400\)/.test(s));
  t.ok('正文出口不只剩 note（delta 通道在）', /pushEv\(\s*'delta'/.test(s) && /onDelta/.test(s));
}

/* ═══ ② subagent.mjs：思考分支（对齐 llm 的 reasoning 事件形制）══════ */
{
  const s = live('src/subagent.mjs');
  t.ok('subagent 有 onReasoning 参数', /onReasoning\s*=\s*null/.test(s));
  t.ok("认 llm 的 reasoning 事件（ev.type === 'reasoning'）",
    /ev\.type\s*===\s*'reasoning'/.test(s));
  t.ok('reasoning 攒进缓冲', /reasoningBuf\s*\+=/.test(s));
  t.ok('圈末冲刷思考（_flushReasoning 定义 + 调用）',
    /_flushReasoning\s*=\s*\(\)\s*=>/.test(s) && (s.match(/_flushReasoning\(\)/g) || []).length >= 2);
  t.ok('超 64K 单圈思考先切一段（防爆）', /reasoningBuf\.length\s*>\s*65536/.test(s));
  /* 老三路不许被思考分支挤掉 */
  t.ok('text/tool_calls/usage 三路仍在',
    /ev\.type\s*===\s*'text'/.test(s) && /ev\.type\s*===\s*'tool_calls'/.test(s) && /ev\.type\s*===\s*'usage'/.test(s));
}

/* ═══ ③ server.mjs：落步（工具封顶 + delta/think 落步 + 无思考如实补）══ */
{
  const s = live('src/server.mjs');
  t.ok("server 认 delta/think 冷", /ev\.kind\s*===\s*'delta'\s*\|\|\s*ev\.kind\s*===\s*'think'/.test(s));
  t.ok('delta/think 段封顶 20000 且带已截断标',
    s.includes('20000') && /已截断，原长/.test(s));
  /* 无思考补句在前端渲染层（数据层不塞假步，见 server 注释）；server 侧只许有注释提及 */
  t.ok('server 数据层不塞假 think 步（无思考补句归前端）',
    !/steps\.push\(\{\s*kind:\s*'think',\s*t:\s*'本轮无思考内容'/.test(s));
  t.ok('toolstep 的 args/output 在直播路也封顶（args 4000 / output 20000）',
    /_clipW\(m\.args,\s*4000\)/.test(s) && /_clipW\(m\.output,\s*20000\)/.test(s));
  t.ok('历史路 _workers 快照补齐段认 delta/think（从 liveLogs 摘）',
    /_ev\.kind\s*!==\s*'delta'\s*&&\s*_ev\.kind\s*!==\s*'think'/.test(s));
}

/* ═══ ④ 前端：三类都画可展开抽屉，思考默认收起 ═══════════════════ */
{
  const s = read('src-ui/WorkerCard.jsx');
  t.ok('有 TextStep 组件（话/思考抽屉）', /function\s+TextStep\(/.test(s));
  t.ok('认 delta/think 两种 kind', /s\.kind\s*===\s*'delta'/.test(s) && /s\.kind\s*===\s*'think'/.test(s));
  t.ok('思考标题「她的思考」', s.includes('她的思考'));
  t.ok('正文标题「她说的话」', s.includes('她说的话'));
  t.ok('抽屉默认收起（useOpen false）', /useOpen\(key,\s*false\)/.test(s));
  t.ok('truncated 标「已截断」', /已截断/.test(s));
  t.ok('无 think 步时渲染层降级「本轮无思考内容」', /本轮无思考内容/.test(s) && /sawThink/.test(s));
  t.ok('末注 note 也走 TextStep（不再只是 400 字小字）', /kind\s*:\s*'note'/.test(s));
  t.ok('老数据仍退回纯文本（不能变空白）', /wplain/.test(s) && /\{body\s*\|\|/.test(s));
}

/* ═══ ⑤ 行为：把 appendLiveItem 抠出来真跑三类事件 ════════════════ */
{
  const srv = read('src/server.mjs');
  const pick = (name) => {
    const i = srv.indexOf('function ' + name + '(');
    if (i < 0) return null;
    let depth = 0;
    let started = false;
    for (let k = i; k < srv.length; k++) {
      if (srv[k] === '{') { depth++; started = true; }
      else if (srv[k] === '}') { depth--; if (started && depth === 0) return srv.slice(i, k + 1); }
    }
    return null;
  };
  const fn = pick('appendLiveItem');
  t.ok('拿到 appendLiveItem 源码', Boolean(fn));
  if (fn) {
    const runtime = new Function(
      'const LIVE_MAX_EVENTS = 20000;\n' + fn + '\nreturn appendLiveItem;',
    )();
    const items = [];
    runtime(items, { type: 'worker', wid: '9', name: '工-9', kind: 'start', text: '开始干', startedAt: 1000 });
    runtime(items, { type: 'worker', wid: '9', name: '工-9', kind: 'think', text: '先看一眼目录再动手' });
    runtime(items, {
      type: 'worker', wid: '9', name: '工-9', kind: 'toolstep', text: '',
      meta: { name: 'run_command', title: '跑命令', args: '{"command":"echo hi"}', output: 'hi', ok: true, ms: 12, round: 1 },
    });
    runtime(items, { type: 'worker', wid: '9', name: '工-9', kind: 'delta', text: '我先跑一下看看输出。' });
    runtime(items, { type: 'worker', wid: '9', name: '工-9', kind: 'end', text: '', note: '干完了', endedAt: 2000 });

    const card = items.find((x) => x && x.k === 'worker');
    const steps = (card && card.steps) || [];
    t.ok('三类全在 steps 里（toolstep + delta + think）',
      steps.some((s) => s.kind === 'toolstep' && s.tool === 'run_command')
      && steps.some((s) => s.kind === 'delta' && String(s.text).includes('我先跑一下'))
      && steps.some((s) => s.kind === 'think' && String(s.text).includes('先看一眼目录')),
      'kinds=' + steps.map((x) => x.kind).join(','));
    t.ok('有 think 时 end 不多塞步',
      steps.filter((s) => s.kind === 'think').length === 1);

    /* 无思考降级：整趟没 think → end 不产生任何步（补句在前端渲染层，见 WorkerCard），
     * 数据层 steps 只剩 start+delta，不塞假 think */
    const items2 = [];
    runtime(items2, { type: 'worker', wid: '5', name: '工-5', kind: 'start', text: '开始干', startedAt: 1000 });
    runtime(items2, { type: 'worker', wid: '5', name: '工-5', kind: 'delta', text: '只说了句话' });
    runtime(items2, { type: 'worker', wid: '5', name: '工-5', kind: 'end', text: '', note: '完', endedAt: 2000 });
    const card2 = items2.find((x) => x && x.k === 'worker');
    const steps2 = (card2 && card2.steps) || [];
    t.ok('整趟无 think → 数据层不塞假步（前端渲染层降级显示）',
      !steps2.some((s) => s.kind === 'think') && steps2.length === 2,
      'kinds=' + steps2.map((x) => x.kind).join(','));
  }
}

/* ═══ ⑥ 【#814】运行层 bundle 断言层（源码绿 ≠ 正式实例可见）═════════
 * 背景：#811 V1 实证——源码 bundle（429652B，含 TextStep/isToolStep/sawThink）
 * 与运行层 code/public/ui/log.bundle.js（382907B 旧包，探针 0 命中）分家，
 * 而本门禁此前只验 src/ 与 src-ui/，34/34 全过仍假绿。
 *
 * 正式口径（盘上实测，2026-12-30 #814）：服务端 readPublic 只读
 * `data/public/ui/log.bundle.js`（PUBLIC_OVERRIDE，server.mjs:650）；
 * `data/code/public/ui/log.bundle.js` 同样必须与源码一致（#814 修 sync-live
 * 双写）。两处运行层都做探针 + 哈希断言；正式目录不存在时用 skip 明示，
 * 绝不假绿（skip 不计数，但回执必须写明隔离降级口径）。 */
{
  const dataRoot = join(process.env.APPDATA || '', '小鱼Agent', 'data');
  const layers = [
    ['源码 bundle', join(ROOT, 'public', 'ui', 'log.bundle.js')],
    /* 正式运行层（用户数据目录，真实 %APPDATA% 下） */
    ['运行层 code bundle（data/code/public/ui）', join(dataRoot, 'code', 'public', 'ui', 'log.bundle.js')],
    ['运行层 public bundle（data/public/ui·真·readPublic 口径）', join(dataRoot, 'public', 'ui', 'log.bundle.js')],
  ];
  const sha = (buf) => createHash('sha256').update(buf).digest('hex');
  let srcBuf = null;
  try { srcBuf = readFileSync(layers[0][1]); } catch { srcBuf = null; }
  t.ok('源码 log.bundle.js 可读', Boolean(srcBuf), srcBuf ? srcBuf.length + 'B' : '读不到 ' + layers[0][1]);
  if (srcBuf) {
    const srcText = srcBuf.toString('utf8');
    for (const needle of ['TextStep', 'isToolStep', 'sawThink']) {
      t.ok('源码 bundle 含 ' + needle, srcText.includes(needle));
    }
    /* 【#814】esbuild 把提示文案转成 \uXXXX 转义（"更早还有"在 bundle 里是
     * \u66F4\u65E9…），字面 includes 必假红——判 early-hint key + 转义片段双探针。 */
    t.ok('源码 bundle 含 #814 首屏提示（early-hint + 转义文案）',
      srcText.includes('early-hint') && srcText.includes('\\u66F4\\u65E9'));
  }
  for (const [name, p] of layers.slice(1)) {
    if (!existsSync(p)) {
      /* 正式目录不存在（别家机器/隔离CI）：skip 明示降级，不得假绿 */
      t.skip(name + ' 断言（正式目录不存在，隔离降级）', p);
      continue;
    }
    let buf = null;
    try { buf = readFileSync(p); } catch { buf = null; }
    t.ok(name + ' 可读', Boolean(buf), buf ? buf.length + 'B' : '读不到');
    if (!buf) continue;
    const txt = buf.toString('utf8');
    for (const needle of ['TextStep', 'isToolStep', 'sawThink']) {
      t.ok(name + ' 含探针 ' + needle + '（旧包必红）', txt.includes(needle));
    }
    if (srcBuf) {
      t.ok(name + ' 与源码 bundle 逐字节一致（sha256）',
        buf.equals(srcBuf),
        'sha256 run=' + sha(buf).slice(0, 12) + ' src=' + sha(srcBuf).slice(0, 12) + ' bytes run=' + buf.length + ' src=' + srcBuf.length);
    }
  }
}

t.done();
