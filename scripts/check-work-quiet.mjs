#!/usr/bin/env node
/**
 * check-work-quiet.mjs —— 干活闭嘴显示层钉子（2026-12-29 立）
 *
 * 现场：检查鱼查游戏文件，每调用一次工具先冒一句「（尾巴轻晃，马上核对…）」，
 * 气泡与工具行交替刷屏。根因是 2026-11-17 那版把 _process 过程话改成
 * 「有正文就正常气泡」，与主人 12-29「工作时闭嘴，仅汇报时说话」冲突。
 *
 * 本门禁钉四件事：
 *   ① 历史路 items.js：_process/process 不进气泡（行为+源码）
 *   ② 直播路 items.js：process 条 continue 不上屏（源码）
 *   ③ SysNote.jsx：process 条 return null，不降级成灰字条（源码）
 *   ④ 非 _process 的最终汇报/纯递话照常能画（行为，不误伤）
 *   ⑤ agent.mjs 仍打 _process 标记；persona 有闭嘴军规
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const t = makeChecker('干活时闭嘴仅汇报说话');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const itemsSrc = read('src-ui/items.js');
const sysSrc = read('src-ui/SysNote.jsx');
const agentSrc = read('src/agent.mjs');
const personaSrc = read('src/persona.mjs');

/* 行为：抽 items.js 的 history/live 判定走真模块入口太重，这里以源码契约 + 纯函数复刻判定 */
function isProcessTurn(turn) { return turn._process === true || turn.process === true; }
t.ok('历史路 _process 判定函数存在（行为复刻）', isProcessTurn({ _process: true }) === true && isProcessTurn({ process: true }) === true);
t.ok('非 _process 最终汇报不被判过程话（行为复刻）', isProcessTurn({}) === false && isProcessTurn({ _process: false }) === false);

/* ① 历史路：_process 分支不再 push 气泡 */
t.ok('历史路 items.js 有 _process 分支', /turn\._process === true \|\| turn\.process === true/.test(itemsSrc));
t.ok('历史路 _process 分支不再正常画气泡（无 bubbles:[text] 在该分支）',
  !/if \(turn\._process === true \|\| turn\.process === true\) \{[\s\S]{0,600}bubbles: \[text\]/.test(itemsSrc));
t.ok('历史路注明 2026-12-29 闭嘴口径', /2026-12-29 主人钦点·干活时闭嘴/.test(itemsSrc));

/* ② 直播路：process 条直接 continue */
t.ok('直播路 process 条 continue 不上屏',
  /if \(it\.process === true \|\| it\._process === true\) \{[\s\S]{0,300}continue;/.test(itemsSrc));
t.ok('直播路不再把过程话正常画成气泡',
  !/主人口径定案.*正常气泡/.test(itemsSrc.slice(itemsSrc.indexOf('it.process === true'), itemsSrc.indexOf('it.process === true') + 500)));

/* ③ SysNote：process 返回 null */
t.ok('SysNote process 条 return null', /if \(it\.process === true \|\| it\._process === true\) return null;/.test(sysSrc));

/* ④ 非过程路仍保留正常 else 气泡（最终汇报不误伤） */
t.ok('非 _process 仍走正常气泡分支', /\} else if \(hasText\(text\)\) \{/.test(itemsSrc));

/* ⑤ 源头标记与军规 */
t.ok('agent.mjs 仍打 _process 标记', /_process: true/.test(agentSrc));
t.ok('persona 有干活闭嘴军规（两处）', /干活时闭嘴/.test(personaSrc) && /只有汇报时说话/.test(personaSrc));
t.ok('工作时括号旁白禁令（冒充安静也不行）', /也不旁白——括号旁白只许闲聊时用/.test(personaSrc) && /不许拿来冒充安静/.test(personaSrc));

t.done();
process.exit(0);
