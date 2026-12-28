#!/usr/bin/env node
/* check-mobile-toolloop-null：守手机版工具名被 JSON null 污染（1.1.71 修）。
 *
 * 主人截图实证（muse-ember-1.1）：界面出现三条「工具：null / 参数：{} 或 path… /
 * 结果：失败：没有这个工具（null）」。工具注册和参数都正常，唯独工具名被顶成
 * 字面量 "null"——根因是部分中转的流式分片把 name/arguments 写成 JSON null，
 * Android JSONObject.optString 对 JSONObject.NULL 返回字面量 "null"。
 *
 * 钉住三件事（有一条破就红）:
 *   ① ToolLoop 有 optStringOr 归一口（非 String / 字面 "null" 一律当缺失）；
 *   ② collectCalls 用它读 name/id/arguments，且 "null" 不覆盖已有真名；
 *   ③ 执行段读 name/id/arguments 也走归一口，参数头部 null 段有剥离、
 *      工具名为空的调用不进 outCalls（不许再往界面送「工具：null」）。
 */
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const p = join(root, 'mobile/app/src/main/java/com/xiaoyu/agent/mobile/net/ToolLoop.java');
const src = existsSync(p) ? readFileSync(p, 'utf8') : '';

let pass = 0, fail = 0;
function ok(name, cond) {
  if (cond) { pass++; console.log('[ok] ' + name); }
  else { fail++; console.log('[FAIL] ' + name); }
}

ok('optStringOr 归一口存在', /private static String optStringOr\(JSONObject/.test(src));
ok('归一口对字面 "null" 返回 fallback', /"null"\.equals\(s\)/.test(src));
ok('collectCalls 用归一口读 name', /optStringOr\(fnShard, "name", ""\)/.test(src));
ok('collectCalls 用归一口读 arguments', /optStringOr\(fnShard, "arguments", ""\)/.test(src));
ok('字面 null 不覆盖已有真名', /!"null"\.equals\(name\)/.test(src));
ok('执行段用归一口读 id', /optStringOr\(call, "id", "call_" \+ i\)/.test(src));
ok('执行段用归一口读 name', /optStringOr\(fn, "name", ""\)/.test(src));
ok('执行段用归一口读 arguments', /optStringOr\(fn, "arguments", "\{\}"\)/.test(src));
ok('参数头部 null 段有剥离', /stripNullPrefix\(optStringOr\(fn, "arguments"/.test(src));
ok('出门前归一 name（空名调用丢弃，不送界面）', /fn\.put\("name", name\)/.test(src) && /!name\.isEmpty\(\)/.test(src));
ok('旧 optString 读 name 已无残留（不许再用会返回 "null" 的写法）',
  !/fnShard\.optString\("name"/.test(src) && !/call\.optString\("id"/.test(src));

console.log(`\nmobile-toolloop-null: ${pass} 过 / ${fail} 挂`);
process.exit(fail ? 1 : 0);
