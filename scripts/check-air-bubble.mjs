/**
 * 【空气泡守卫】屏幕上不许出现「只有署名 + 时间、正文一个字都没有」的气泡
 *
 * ══ 这条为什么值得单独一个门禁 ══
 * 主人先后报过三次（2026-11-10 / 11-15 / 11-25），每次的来路都不一样：
 *   ① 服务端落了 `{k:'text', t:''}` 空条目；
 *   ② 压缩记忆走普通 text 事件，被画成气泡后又被折掉；
 *   ③ **孤立的 `</thinking>` 被当成正文**（2026-11-25 这一次）。
 *
 * 第三次的实证（.state/live/smwhl7cen31rh.jsonl，那一轮 115 条 items）：
 *   5 条正文是纯标签 `</thinking>` / `</thinking></thinking>` ×3，
 *   而历史落盘 0 条 —— 差的就是「流式那一侧没剥」。
 *   Markdown 把 `</thinking>` 当未知 HTML 标签吞掉 → 气泡壳在、字没了。
 *
 * ══ 钉哪几层 ══
 * 一、**源头**：llm.mjs 的流式剥离器，孤立结束标签必须剥掉（按真实分块形态回放）。
 * 二、**前端兜底**：items.js 两条路（直播 liveToItems / 历史 turnToItems）
 *     剥完标签后没字 → 不建气泡；`bubbles: []` 也绝不建。
 * 三、**不许误伤**：成对标签的老行为、正常正文一个字都不能少。
 */
import { makeChecker } from './_harness_util.mjs';
import { createThinkStripper } from '../src/llm.mjs';

/* store.js 在模块顶层往 window 上挂东西 —— 端到端那一步要用 buildMerged，先给个最小替身。
 * 必须在 import items.js **之前**准备好（它是静态 import，会在文件顶部就执行）。 */
globalThis.window = globalThis.window || { addEventListener() {}, removeEventListener() {}, location: { href: '' } };
globalThis.localStorage = globalThis.localStorage || { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.document = globalThis.document || { addEventListener() {}, removeEventListener() {} };
const { buildMerged } = await import('../src-ui/items.js');
import fs from 'node:fs';
import path from 'node:path';

const t = makeChecker('ui / 空气泡');
const ROOT = path.resolve(import.meta.dirname, '..');
const rd = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const ITEMS = rd('src-ui/items.js');
const LLM = rd('src/llm.mjs');

/* ── 一、源头：流式剥离器（真实分块形态回放） ─────────────────── */
const feedAll = (chunks) => {
  const feed = createThinkStripper();
  return chunks.map((c) => feed(c)).join('');
};
const same = (name, got, want) => {
  const okv = got === want;
  t.ok(name, okv, okv ? '' : '得到 ' + JSON.stringify(got) + ' / 应为 ' + JSON.stringify(want));
};

same('源头·孤立 </thinking> 单独一块 → 剥光', feedAll(['</thinking>']), '');
same('源头·连续两个结束标签 → 剥光', feedAll(['</thinking></thinking>']), '');
same('源头·三个结束标签 → 剥光', feedAll(['</thinking></thinking></thinking>']), '');
same(
  '源头·标签后紧跟正文（真实分块形态）',
  feedAll(['</thinking>', '（有apktool，直接反编译这个资源插件）']),
  '（有apktool，直接反编译这个资源插件）',
);
same('源头·标签被切在两块中间', feedAll(['</think', 'ing>正文']), '正文');
same('源头·正文在前、标签在尾', feedAll(['（搜谁真的用了这个开关）', '</thinking>']), '（搜谁真的用了这个开关）');

/* 老行为一个字都不许动 */
same('不误伤·成对标签在同一块', feedAll(['<thinking>想一下</thinking>你好']), '你好');
same('不误伤·成对标签跨块', feedAll(['<thinking>我在想', '，还没想完</thinking>你好']), '你好');
same('不误伤·普通正文原样放行', feedAll(['（普通一句话）']), '（普通一句话）');
same('不误伤·正文里出现「think」这个词', feedAll(['I think this is fine']), 'I think this is fine');

/* ── 二、前端兜底：源码判据 ───────────────────────────────────── */
/* 【2026-12-25 改·判据从「锁字面」换成「锁语义」】
 * 原来这里锁的是 `String(it.t||'').replace(标签).trim()` 这串字面量；
 * 现在判空统一收口到 visibleText()（剥思考标签 + 零宽字符），
 * 再锁字面就会把真修复拦死。改成判「分支真的走 visibleText 判空」+「visibleText 真的剥了这两类」。 */
const visCount = ITEMS.split('if (!visibleText(it.t)) continue;').length - 1;
t.ok(
  '直播·text / say 分支都走 visibleText 判空（至少 2 处）',
  visCount >= 2,
  '实际 ' + visCount + ' 处',
);
t.ok(
  '历史·hasText 走 visibleText（剥标签 + 零宽）',
  /function visibleText\(s\)[\s\S]{0,400}?thinking\|think\|reasoning[\s\S]{0,300}?\\u200b/.test(ITEMS)
    && /function hasText\(s\)\s*\{[\s\S]{0,120}?visibleText\(s\)/.test(ITEMS),
  'hasText 是历史路的总闸：纯标签 / 纯零宽字符正文必须判成「没字」',
);
t.ok(
  '历史·assistant 绝不建 bubbles: [] 的空壳',
  !/kind: 'assistant'[\s\S]{0,300}?bubbles: hasText\(text\) \? \[text\] : \[\]/.test(ITEMS),
  '「发了文件但没说话」的轮次不许留空壳（插话那处的 [] 是有意的：附件会单独渲染）',
);
t.ok(
  '历史·assistant 分支入口要求真有正文',
  ITEMS.includes('} else if (hasText(text)) {'),
  '入口从 `hasText(text) || outs.length` 收紧成 `hasText(text)`',
);

/* ── 三、源头源码：只剥「结束标签在前」的残渣 ─────────────────── */
t.ok(
  '源头·有「结束标签在前才剥」的比较',
  LLM.includes('cm.index < om0.index'),
  '没有这条比较就会把 `<thinking>想一下</thinking>你好` 里的思考内容当正文放出去',
);

/* ── 四、端到端：真实形态喂进渲染层，屏幕上必须一个空壳都没有 ────
 *
 * 这一步是「不许只看代码对了就说修好了」的落点：
 * 用跟现场同形的 live 清单（含纯 `</thinking>` 条目）跑一遍 buildMerged，
 * 数**屏幕上真正看得见的字** —— Markdown 会把未知标签吞掉，所以判据必须是
 * 「剥掉 HTML 标签后还剩什么」，只 trim 会把 `</thinking>` 当成"有字"。
 * 修之前这里是 3 个空气泡（实测：撤掉修复立刻复现，主人截图同款）。
 */
const VISIBLE = (s) => String(s == null ? '' : s).replace(/<[^>]*>/g, '').replace(/[\s\u3000\u200b\u200c\u200d\u2060\ufeff]/g, '');
{
  const liveItems = [
    { k: 'think', t: '想一下' },
    { k: 'text', t: '（先看看这个界面长啥样）', process: true },
    { k: 'tool', id: 't1', name: 'run_command', status: 'ok', output: 'ok' },
    { k: 'text', t: '</thinking>' },                                   // ← 纯残渣
    { k: 'tool', id: 't2', name: 'read_file', status: 'ok', output: 'ok' },
    { k: 'text', t: '</thinking></thinking>' },                        // ← 纯残渣
    { k: 'text', t: '（搜谁真的用了这个开关）' },                        // ← 正常正文
  ];
  const res = buildMerged({
    sid: 'smoke-air-bubble',
    turns: [],
    pendingUser: [],
    live: { running: true, startedAt: 1795620508812, items: liveItems, turnId: 'tm-air' },
  });
  const asst = res.items.filter((r) => r && r.kind === 'assistant');
  const shells = asst.filter((r) => {
    const bs = Array.isArray(r.bubbles) ? r.bubbles : [];
    return bs.length === 0 || !bs.some((b) => VISIBLE(b) !== '');
  });
  t.ok('端到端·纯 </thinking> 条目不会变成空气泡', shells.length === 0,
    shells.length ? '还有 ' + shells.length + ' 个空壳：' + shells.map((r) => r.key).join(',') : '');
  t.ok('端到端·正常正文照旧画出来', asst.some((r) => (r.bubbles || []).some((b) => VISIBLE(b).includes('搜谁真的用了这个开关'))));
  t.ok('端到端·过程话也照旧画出来', asst.some((r) => (r.bubbles || []).some((b) => VISIBLE(b).includes('先看看这个界面'))));
}

/* ── 五、零宽字符（U+200B 等）当正文 —— 2026-12-25 主人报「小鲸鱼会话也有空白气泡」 ──
 * 现场：模型调工具前吐一个 U+200B 当「这圈不说话」，trim() 不删它 →
 * hasText 判成有字 → 空气泡（还挂着思考开关）。全盘 7 会话 125 条。
 * 历史 + 直播两条路都要拦住；带真字/带真思考/带工具的不能一起被误杀。 */
{
  const ZW = '\u200b';
  /* 直播：纯零宽 text / say / think 都不出条目 */
  const liveZw = buildMerged({
    sid: 'smoke-air-bubble-zw',
    turns: [],
    pendingUser: [],
    live: {
      running: true,
      startedAt: 1795620508812,
      turnId: 'tm-zw',
      items: [
        { k: 'text', t: ZW },
        { k: 'say', who: '小鲸', t: ZW + '\u200c' },
        { k: 'think', t: ZW },
        { k: 'tool', id: 't9', name: 'read_file', status: 'ok', output: 'ok' },
        { k: 'text', t: ZW + '（凑近看了眼）真话在这' },
      ],
    },
  });
  const liveAsst = liveZw.items.filter((r) => r && r.kind === 'assistant');
  const liveShells = liveAsst.filter((r) => {
    const bs = Array.isArray(r.bubbles) ? r.bubbles : [];
    return bs.length === 0 || !bs.some((b) => VISIBLE(b) !== '');
  });
  t.ok('端到端·直播纯零宽 text/say 不出空气泡', liveShells.length === 0,
    liveShells.length ? '还有 ' + liveShells.length + ' 个空壳：' + liveShells.map((r) => r.key).join(',') : '');
  t.ok('端到端·直播零宽+真字混在一起照常显示',
    liveAsst.some((r) => (r.bubbles || []).some((b) => VISIBLE(b).includes('凑近看了眼'))));
  t.ok('端到端·直播纯零宽 think 也不出空思考条',
    !liveZw.items.some((r) => r && r.kind === 'think' && !VISIBLE(r.text)));

  /* 历史：content 只有 U+200B、带 reasoning + 工具 → 不出 assistant 空壳，思考/工具照旧 */
  const histZw = buildMerged({
    sid: 'smoke-air-bubble-zw-h',
    pendingUser: [],
    live: { running: false, items: [] },
    turns: [
      { role: 'user', text: '在吗' },
      {
        role: 'assistant', turn: 'tm-h', text: ZW, reasoning: '先想一下',
        tools: [{ id: 'c1', name: 'read_file', args: {}, ok: true, output: 'x' }],
      },
      { role: 'assistant', turn: 'tm-h', text: ZW + '真回复' },
    ],
  });
  const histAsst = histZw.items.filter((r) => r && r.kind === 'assistant');
  const histShells = histAsst.filter((r) => {
    const bs = Array.isArray(r.bubbles) ? r.bubbles : [];
    return bs.length === 0 || !bs.some((b) => VISIBLE(b) !== '');
  });
  t.ok('端到端·历史纯零宽正文不出空气泡', histShells.length === 0,
    histShells.length ? '还有 ' + histShells.length + ' 个空壳：' + histShells.map((r) => r.key).join(',') : '');
  t.ok('端到端·历史零宽那圈的真思考没跟着丢',
    histZw.items.some((r) => r && (r.kind === 'think' || r.kind === 'assistant') && VISIBLE(r.text || (r.reasoning || '')).includes('先想一下')));
  t.ok('端到端·历史零宽那圈的工具还在',
    histZw.items.some((r) => r && r.kind === 'tool' && r.name === 'read_file'));
  t.ok('端到端·历史零宽+真字的回复照常显示',
    histAsst.some((r) => (r.bubbles || []).some((b) => VISIBLE(b).includes('真回复'))));
}

t.done();
