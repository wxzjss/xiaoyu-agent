#!/usr/bin/env node
/** 关口组静态门禁：恢复表八项 + attempt-top 关口 + round 三路关口。 */
import './_isolate-env.mjs';
import { readFileSync } from 'node:fs';
import { makeChecker } from './_harness_util.mjs';

const t = makeChecker('恢复表与拓扑关口（关口组）');
const src = readFileSync(new URL('../src/agent.mjs', import.meta.url), 'utf8');
const lines = src.split(/\r?\n/);

// 恢复表冻结且八项齐
t.ok('RECOVERY_TABLE 以 Object.freeze 声明', /export const RECOVERY_TABLE = Object\.freeze\(\{/.test(src));
for (const k of ['trunc', 'timeout', 'drop', 'badshape', 'ratelimit429', 'steer', 'mail', 'filler']) {
  t.ok('恢复表含 ' + k + ' 项', new RegExp(k + ': Object\\.freeze').test(src));
}
t.ok('每项含 key/limit/onExhaust', (src.match(/\{ key:/g) || []).length >= 8);

// 计数键与表一致（防漂移）：trunc/drop/badshape 字面键、429 无后缀键、filler 布尔、timeout 计数
t.ok('trunc 路读表（计数键与上限来自 RECOVERY_TABLE.trunc）',
  /bumpStreak\(sessionId \+ ':' \+ RECOVERY_TABLE\.trunc\.key\)/.test(src)
  && /_tn > RECOVERY_TABLE\.trunc\.limit/.test(src));
t.ok('drop 路计数键字面 :drop 不变', src.includes("bumpStreak(sessionId + ':drop')"));
t.ok('badshape 路计数键字面 :badshape 不变', src.includes("bumpStreak(sessionId + ':badshape')"));
t.ok('429 路计数键仍是裸 sessionId', /const n = bumpStreak\(sessionId\);/.test(src));
t.ok('timeout 路仍是 timeoutRetries<1 只重试 1 次', src.includes('timeoutRetries < 1'));
t.ok('filler 路仍是 __turn.fillerRetried 布尔只 1 次', src.includes('__turn.fillerRetried = true'));

// 关口 helper 存在且体内调 repairHistory
const helperAt = src.indexOf('function assertTopology(');
t.ok('assertTopology 定义存在', helperAt >= 0);
t.ok('assertTopology 体内调 repairHistory', helperAt >= 0 && src.slice(helperAt, helperAt + 900).includes('repairHistory(messages, _out)'));

// attempt-top：一处收口在 for(attempt) 循环体内、请求发送前
const attemptAt = src.indexOf('for (let attempt = 0; ; attempt++)');
const topCallAt = src.search(/^\s*assertTopology\(messages, 'attempt-top', sessionId\);/m);
const sendAt = src.indexOf('slimRoundMessages(messages', attemptAt);
t.ok('attempt-top 关口在 for(attempt) 内且在发送瘦身之前',
  attemptAt >= 0 && topCallAt > attemptAt && sendAt > topCallAt,
  'attempt@' + attemptAt + ' gate@' + topCallAt + ' slim@' + sendAt);

// round 三路 continue 前各有一处关口（以既有事件锚点定位）
t.ok('steer 路 continue 前有 assertTopology(steer)', /type: 'steer', count[\s\S]{0,300}assertTopology\(messages, 'steer'/.test(src));
t.ok('mail 路有 assertTopology(mail) 在 peer_mail 事件前', /assertTopology\(messages, 'mail', sessionId\);\s*\n\s*onEvent\(\{\s*\n\s*type: 'peer_mail'/.test(src));
t.ok('filler 路 continue 前有 assertTopology(filler)', /assertTopology\(messages, 'filler', sessionId\);\s*\n\s*continue;/.test(src));

// 断流注释指向表（:2405 原段附近）
const dropNoteAt = lines.findIndex((l) => l.includes('不设硬上限'));
t.ok('断流注释指向 RECOVERY_TABLE 的 drop 项',
  dropNoteAt >= 0 && /RECOVERY_TABLE/.test(lines.slice(Math.max(0, dropNoteAt - 2), dropNoteAt + 3).join('\n')),
  'dropNoteLine=' + (dropNoteAt + 1));

t.done();
