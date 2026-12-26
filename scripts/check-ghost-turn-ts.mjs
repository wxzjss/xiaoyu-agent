#!/usr/bin/env node
/**
 * check-ghost-turn-ts.mjs — 【幽灵清理（ghost-turn-clean）必须同时认 at 和 ts】
 *
 * 2026-12-26 裙摆鱼（smy2hl9xqiqak）实测：这一轮其实已经跑了 50 分钟，
 * 可 02:21:22 被打了一句「静了 30 分钟（判定早结束）」并把 runningTurns 记
 * 录删了 —— /api/running 空、界面绿点没了，轮子还在后台烧 token。
 *
 * 真因：落盘再读回来的 live 事件只有 `ts`（journalLiveEvent 存的 {k:'ev', ev}，
 * 里面没有 at），幽灵清理只读 `e.at` → NaN → _lastAlive 停在 startedAt。
 *
 * 判据（守语义不守字面）：幽灵清理这一段里，取事件时间必须同时认 at 与 ts，
 * 不许再出现只取 `.at` 的写法。
 */
import fs from 'node:fs';
import { makeChecker } from './_harness_util.mjs';

const t = makeChecker('server / 幽灵清理认 ts');

const stripComments = (s) => s
  .replace(/\/\*[\s\S]*?\*\//g, ' ')
  .replace(/^\s*\/\/.*$/gm, ' ');
const code = stripComments(fs.readFileSync('src/server.mjs', 'utf8'));

/* 幽灵清理整段：从 `let _lastAlive = Number(t.startedAt) || 0;` 到它后面的
 * 30 分钟判据为止（这段是唯一给 runningTurns 判「静了多久」的地方）。 */
const startAt = code.indexOf('let _lastAlive = Number(t.startedAt) || 0;');
t.ok('找得到幽灵清理的 _lastAlive 段', startAt > 0);
let region = '';
if (startAt > 0) {
  const endAt = code.indexOf('_nowMs - _lastAlive', startAt);
  region = endAt > 0 ? code.slice(startAt, endAt + 80) : code.slice(startAt, startAt + 4000);
}
const both = (region.match(/\.at\s*\?\?\s*[A-Za-z_$][\w$]*\.ts/g) || []).length;
t.ok('取事件时间同时认 at 与 ts（至少两处：第一条事件 + 尾部最近一条）', both >= 2, '命中 ' + both + ' 处');
t.ok('不再有只读 .at 的取时间写法',
  !/Number\(\s*[A-Za-z_$][\w$]*\s*&&\s*[A-Za-z_$][\w$]*\.at\s*\)/.test(region)
  && !/\.events\[i\]\.at\b/.test(region));
