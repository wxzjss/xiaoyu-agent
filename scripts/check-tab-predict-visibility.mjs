#!/usr/bin/env node
/**
 * check-tab-predict-visibility.mjs —— Tab 预测去留钉子（2026-12-29 立）
 *
 * 主人钦点三条（2026-12-29）：
 *   ① 输入框有任何内容（文字/拼音/符号/粘贴/回退/程序填回）→ Tab 灰字消失；
 *      被删/剪切空且未经【回车】【发送】 → 原灰字回来（存档不删）。
 *   ② 同一会话只许一份预测，新替换旧（序号作废旧趟 + 同 key 覆盖 + 内存单份）。
 *   ③ 回退等渠道入框的内容不是灰字，不得与灰字叠加显示。
 *
 * 本门禁钉：
 *   ① input 监听走 syncPredictVisibility（非无条件 clearPredict）；函数只 hide 不删；
 *      空框无附件非busy时 restore；原文长度口径（含空格）。
 *   ② savePredictFor 同 key 覆盖；fetchPredict _predictSeq 作废旧趟；内存单份变量。
 *   ③ 回退/editPending/失败放回/草稿恢复都调 syncPredictVisibility；showPredict/
 *      Tab 接受用原文长度；syncSendBtn 开头同步。
 *   ④ clearPredict 只剩三处语义：Tab接受/showSending发送/关开关。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const t = makeChecker('Tab预测去留：有字消失/删光回来/同会话单份/回退不叠字');
const src = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');

function sliceBetween(a, b) {
  const i = src.indexOf(a);
  if (i < 0) return '';
  const j = src.indexOf(b, i + a.length);
  return src.slice(i, j < 0 ? undefined : j);
}

/* ① input 监听 */
const inputBlock = sliceBetween("input.addEventListener('input', () => {", '/* ── 【2026-12-26 加·输入框预测】');
t.ok('input 监听调 syncPredictVisibility', /syncPredictVisibility\(\)/.test(inputBlock));
t.ok('input 监听不再无条件 clearPredict 删存档', !/clearPredict\(\)/.test(inputBlock));

/* syncPredictVisibility 本体：有内容只 hide，空了 restore，绝不删存档 */
const syncBlock = sliceBetween('function syncPredictVisibility() {', 'window.syncPredictVisibility = syncPredictVisibility;');
t.ok('sync 有内容 → hidePredict', /hasText \|\| hasAtts \|\| composing\) \{ hidePredict\(\); return; \}/.test(syncBlock));
t.ok('sync 空框 → restorePredict', /restorePredict\(\)/.test(syncBlock));
t.ok('sync 绝不删存档（无 dropPredictFor/clearPredict）', !/dropPredictFor|clearPredict/.test(syncBlock));
t.ok('sync 有内容按原文长度（含空格）', /String\(input\.value \|\| ''\)\.length > 0/.test(syncBlock));

/* ② 同会话单份 */
t.ok('savePredictFor 同 key setItem 覆盖', /localStorage\.setItem\(predictKey\(sid\), t\)/.test(src));
t.ok('fetchPredict _predictSeq 作废旧趟', /const seq = \+\+_predictSeq[\s\S]{0,900}if \(seq !== _predictSeq\) return;/.test(src));
t.ok('内存只有一份 _predictText 覆写', /_predictText = t;/.test(src) && /let _predictText = '';/.test(src));

/* ③ 程序入框不叠字 */
t.ok('回退填回后 syncPredictVisibility', /回退填回来的字和 Tab 灰字叠在一起[\s\S]{0,600}syncPredictVisibility\(\)/.test(src));
t.ok('失败放回话后 syncPredictVisibility', /失败放回 = 真字入框[\s\S]{0,200}syncPredictVisibility\(\)/.test(src));
t.ok('编辑待发回框后 syncPredictVisibility', /编辑待发搬回输入框[\s\S]{0,300}syncPredictVisibility\(\)/.test(src));
t.ok('草稿恢复后 syncPredictVisibility', /草稿恢复 = 程序填入真字[\s\S]{0,200}syncPredictVisibility\(\)/.test(src));
t.ok('showPredict 原文长度才不画（空格也算有字）', /if \(String\(input\.value \|\| ''\)\.length\) return;/.test(src));
t.ok('Tab 接受同样原文长度口径', /_predictText && !String\(input\.value \|\| ''\)\.length/.test(src));
t.ok('syncSendBtn 开头同步灰字', /function syncSendBtn\(\) \{[\s\S]{0,600}syncPredictVisibility\(\)/.test(src));
t.ok('拼音 compositionend 同步灰字', /compositionend[\s\S]{0,200}syncPredictVisibility\(\)/.test(src));

/* ④ clearPredict 只留真用掉三处：统计调用点（定义/导出/注释除外粗粗查） */
const calls = (src.match(/clearPredict\(\)/g) || []).length;
t.ok('clearPredict 调用点收紧（<=6，含定义行附近）', calls <= 6, 'calls=' + calls);
t.ok('showSending 仍 clearPredict（真发送删存档）', /_predictSeq\+\+; clearPredict\(\)/.test(src));

t.done();
process.exit(0);
