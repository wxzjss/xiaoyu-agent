#!/usr/bin/env node
/**
 * 守卫：多协议支持与首字前自动切换（#775）。
 *
 * 判活代码（剥注释后）：api-protocol.mjs 的三协议分支、shouldSwitchProtocol 判据
 * （已吐字不许切、404/5xx/连接失败/首字前断流可切、400 不切）、llm.mjs 的切换接线
 * （trySwitchProtocol 只许切一次、熔断降级直走备用）、models.mjs 的 protocol 字段口径、
 * 前端模型页的协议下拉（元素 id + formPayload 带值）；
 * 手机端 ApiProtocol.java / ToolLoop.java / LocalChatActivity.java / SubAgentTool.java
 * （三分支、归一、判据、熔断、sawFinish、NET_RETRY、设置页协议轮换行、子 Agent 透传）。
 *
 * 注入验证（施工时实测）：把 shouldSwitchProtocol 的「已吐字 return false」删掉 →
 * 本脚本红；恢复 → 绿。【#778】再把 defaultFallbackProtocol 的缺省映射改错 →
 * 本脚本红（缺省判据在守）；恢复 → 绿。
 *
 * 跑法：node scripts/check-api-protocol.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
/* 剥块注释 + 行注释（字符串里的 // 极少见，本文件判据不依赖含 // 的字符串字面量比对顺序） */
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const proto = strip(read('src/api-protocol.mjs'));
const llm = strip(read('src/llm.mjs'));
const models = strip(read('src/models.mjs'));
const html = read('public/index.html');
/* 手机端：剥块注释 + 行注释同样判活（判据避开字符串里的 // 字面量比对顺序） */
const mproto = strip(read('mobile/app/src/main/java/com/xiaoyu/agent/mobile/net/ApiProtocol.java'));
const mloop = strip(read('mobile/app/src/main/java/com/xiaoyu/agent/mobile/net/ToolLoop.java'));
const mlca = strip(read('mobile/app/src/main/java/com/xiaoyu/agent/mobile/LocalChatActivity.java'));
const msub = strip(read('mobile/app/src/main/java/com/xiaoyu/agent/mobile/net/SubAgentTool.java'));

let fail = 0;
const ok = (name, cond, extra) => {
  if (cond) console.log('  ✅ ' + name);
  else { fail++; console.log('  ❌ ' + name + (extra !== undefined ? ' —— ' + extra : '')); }
};

/* ── api-protocol：协议常量与端点 ── */
ok('PROTOCOLS 三协议齐（chat/responses/messages）', /export const PROTOCOLS = \['chat', 'responses', 'messages'\]/.test(proto));
ok('normProtocol 认不出落 chat', /function normProtocol[\s\S]{0,220}return PROTOCOLS\.includes\(s\) \? s : 'chat'/.test(proto));
ok('/v1 规范化：已有 /v1 不重复加', /if \(!\/\\\/v1\$\/i\.test\(b\)\) b \+= '\/v1'/.test(proto));
ok('端点三分支（/responses、/messages、/chat/completions）', /p === 'responses' \? '\/responses' : p === 'messages' \? '\/messages' : '\/chat\/completions'/.test(proto));
ok('Messages 头带 x-api-key + anthropic-version', /'x-api-key'/.test(proto) && /'anthropic-version'\] = '2023-06-01'/.test(proto));

/* ── 请求转换三件套 ── */
ok('Responses 输入转换（function_call/function_call_output）', /function_call_output/.test(proto) && /type: 'function_call'/.test(proto));
ok('Messages 载荷转换（tool_result/tool_use/system 顶层）', /type: 'tool_result'/.test(proto) && /type: 'tool_use'/.test(proto) && /system: sys\.join/.test(proto));
ok('工具定义剥壳（Responses 扁平 / Messages input_schema）', /toResponsesTools/.test(proto) && /input_schema/.test(proto));

/* ── 流归一化三协议事件 ── */
ok('Responses 流（output_text.delta / function_call / completed+usage）', /response\.output_text\.delta/.test(proto) && /response\.completed/.test(proto) && /response\.function_call_arguments\.delta/.test(proto));
ok('Messages 流（content_block_delta text/tool_use + message_stop）', /content_block_delta/.test(proto) && /message_stop/.test(proto) && /input_json_delta/.test(proto));
ok('usage 归一（input/output → prompt/completion）', /u\.input_tokens !== undefined/.test(proto) && /prompt_tokens: pt/.test(proto));

/* ── 切换判据（全文只此一处）── */
ok('判据函数 shouldSwitchProtocol 存在', /export function shouldSwitchProtocol/.test(proto));
ok('已吐字绝不切换（emitted>0 直接 false）', /if \(Number\(emitted\) > 0\) return false/.test(proto));
ok('404 与 5xx 可切', /s === 404/.test(proto) && /s >= 500/.test(proto));
ok('连接失败/首字前断流可切', /connectFailed \|\| prematureClose/.test(proto));
ok('400 不在可切集合（换协议不掩盖发错）', !/s === 400/.test(proto.split('shouldSwitchProtocol')[1] || ''));
ok('熔断账（连续失败降级 + 成功清零）', /PROTO_FAIL_DEGRADE_AT = 3/.test(proto) && /noteProtocolOk/.test(proto) && /protocolDegraded/.test(proto));

/* ── llm 接线 ── */
ok('llm 导入适配层', /from '\.\/api-protocol\.mjs'/.test(llm) && /shouldSwitchProtocol/.test(llm));
ok('trySwitchProtocol 只许切一次（_protoSwitched 旗）', /let _protoSwitched = false/.test(llm) && /if \(_protoSwitched\) return false/.test(llm));
ok('切协议判据只认 emitted=0 首字前（连接/HTTP 两处）', (llm.match(/trySwitchProtocol\(\{ emitted: 0/g) || []).length >= 2);
ok('已吐字断流不切换（_xmlAcc.length===0 才调判据）', /_xmlAcc\.length === 0 && trySwitchProtocol/.test(llm));
ok('熔断降级直走备用（protocolDegraded 起步切换）', /protocolDegraded\(ep, _proto\)/.test(llm));
ok('非 chat 流喂协议状态机（createProtocolStream）', /createProtocolStream\(_proto\)/.test(llm) && /_pstream\.feed\(json\)/.test(llm));
ok('续发轮只跑两圈且正常读完 break（不叠无限重试）', /_protoRound < 2/.test(llm) && /if \(!_needRefetch\) break/.test(llm));
ok('读通清熔断计数（noteProtocolOk）', /noteProtocolOk\(ep, _proto\)/.test(llm));
ok('chat 缺省路径保留 stream_options', /stream_options: \{ include_usage: true \}/.test(llm));
ok('非流式口同步协议转换（normalizeNonStream）', /function normalizeNonStream/.test(llm) && /endpointPath\(_proto, ep\.baseURL\)/.test(llm));

/* ── #778 缺省备用映射（没显式填时按主协议补，切判据不变） ── */
ok('缺省备用映射（chat→responses / responses→chat / messages→chat）', /export function defaultFallbackProtocol/.test(proto) && /p === 'responses'\) return 'chat'/.test(proto) && /p === 'messages'\) return 'chat'/.test(proto) && /return 'responses'/.test(proto));
ok('手机缺省备用映射同口径（defaultFallback）', /public static String defaultFallback\(String protocol\)/.test(mproto) && /RESPONSES\.equals\(p\)\) return CHAT/.test(mproto) && /MESSAGES\.equals\(p\)\) return CHAT/.test(mproto) && /return RESPONSES/.test(mproto));
ok('手机回落链末端补缺省（fallbackProtocolFor → defaultFallback(protocolFor)）', /ApiProtocol\.defaultFallback\(protocolFor\(session\)\)/.test(mlca));

/* ── models 字段 ── */
ok('models 读出 protocol/fallbackProtocol（缺省 chat、备用按 #778 补）', /protocol: normProtocol\(pick\.protocol\)/.test(models) && /fallbackProtocol: withDefaultFallback\(normProtocol\(pick\.protocol\), pick\.fallbackProtocol\)/.test(models) && /const withDefaultFallback/.test(models));
ok('saveModel 协议口径：表单没带保原值', /protocol: input\.protocol !== undefined/.test(models) && /fallbackProtocol: input\.fallbackProtocol !== undefined/.test(models));
ok('testModel 按 protocol 探测（_has 回落已存）', /_has\('protocol'\) \? normProtocol\(input\.protocol\)/.test(models) && /endpointPath\(protocol, ep\.baseURL\)/.test(models));

/* ── 前端模型页 ── */
ok('表单有协议下拉（mdlProtocol/mdlFallbackProtocol）', /id="mdlProtocol"/.test(html) && /id="mdlFallbackProtocol"/.test(html));
ok('formPayload 带当前协议+备用', /payload\.protocol = mdlProtocol\.value/.test(html) && /payload\.fallbackProtocol = mdlFallbackProtocol\.value/.test(html));
ok('openForm 回填协议', /mdlProtocol\.value = \(model && model\.protocol\)/.test(html));
ok('列表非缺省协议徽章', /m\.protocol !== 'chat'/.test(html));


/* ── 手机端 ApiProtocol.java ── */
ok('手机 /v1 规范化：已有 /v1 不重复加（ApiProtocol.v1Base）', /if \(!b\.endsWith\("\/v1"\)\) b \+= "\/v1"/.test(mproto));
ok('手机端点三分支（/responses、/messages、/chat/completions）', /v1Base\(base\) \+ "\/responses"/.test(mproto) && /v1Base\(base\) \+ "\/messages"/.test(mproto) && /v1Base\(base\) \+ "\/chat\/completions"/.test(mproto));
ok('手机 Responses 转换（function_call_output / function_call）', /function_call_output/.test(mproto) && /"type", "function_call"/.test(mproto));
ok('手机 Messages 转换（tool_result / tool_use / system 顶层）', /"type", "tool_result"/.test(mproto) && /"type", "tool_use"/.test(mproto) && /r\.put\("system"/.test(mproto));
ok('手机流归一（StreamNorm：output_text.delta / content_block_delta / message_stop）', /response\.output_text\.delta/.test(mproto) && /content_block_delta/.test(mproto) && /message_stop/.test(mproto));
ok('手机切换判据（emitted>0 直接 false / 404 / 5xx / 连接失败）', /if \(emitted > 0\) return false/.test(mproto) && /httpStatus == 404/.test(mproto) && /httpStatus >= 500/.test(mproto) && /connectFailed \|\| prematureClose/.test(mproto));
ok('手机熔断账 + 请求级重试上限（FAIL_DEGRADE_AT=3 / NET_RETRY_MAX=5）', /FAIL_DEGRADE_AT = 3/.test(mproto) && /NET_RETRY_MAX = 5/.test(mproto) && /isRetryableStatus/.test(mproto));

/* ── 手机 ToolLoop 接线 ── */
ok('ToolLoop 按协议拼报文（buildBody 三分支）', /private JSONObject buildBody\(String proto\)/.test(mloop) && /ApiProtocol\.RESPONSES\.equals\(p\)/.test(mloop) && /ApiProtocol\.MESSAGES\.equals\(p\)/.test(mloop));
ok('ToolLoop 首字前切换（shouldSwitch emitted=0 两处：HTTP 与连接失败）', (mloop.match(/shouldSwitch\(0, /g) || []).length >= 2);
ok('ToolLoop 只许切一次（switched 旗）', /boolean switched = false/.test(mloop) && /if \(!switched &&/.test(mloop));
ok('ToolLoop Messages 头（x-api-key + anthropic-version）', /setRequestProperty\("x-api-key"/.test(mloop) && /setRequestProperty\("anthropic-version"/.test(mloop));
ok('ToolLoop sawFinish 断流判定 + prematureDrop 分流', /boolean sawFinish = false/.test(mloop) && /private Exception prematureDrop/.test(mloop) && /StreamDroppedException/.test(mloop));
ok('ToolLoop 断流续写（半截落历史 + 一次性接着往下写）', /从断开的地方接着往下写完/.test(mloop) && /partialText/.test(mloop));
ok('ToolLoop 熔断直走备用 + 读通清零（degraded / noteOk）', /ApiProtocol\.degraded\(breakerId\(\), proto\)/.test(mloop) && /ApiProtocol\.noteOk\(breakerId\(\), proto\)/.test(mloop));

/* ── 手机无工具路径（LocalChatActivity） ── */
ok('askModel 按协议拼端点与头（endpoint(proto, base) + x-api-key）', /ApiProtocol\.endpoint\(proto, base\)/.test(mlca) && /setRequestProperty\("x-api-key"/.test(mlca));
ok('askModel 首字前切换（shouldSwitch emitted=0 两处）', (mlca.match(/shouldSwitch\(0, /g) || []).length >= 2);
ok('readReply sawFinish 判定（没收尾不算完整）', /boolean sawFinish = false/.test(mlca) && /if \(!sawFinish\)/.test(mlca));
ok('已吐字断流保半截（AskDroppedException，不切协议）', /AskDroppedException/.test(mlca) && /catch \(AskDroppedException d\)/.test(mlca));
ok('失败收尾不删半截（keepHalf 落历史才留气泡）', /boolean keepHalf/.test(mlca) && /if \(keepHalf\)/.test(mlca) && /if \(!keepHalf\) removeReplyBubble/.test(mlca));
ok('旧口径「未保存这次回复」已删（不再直接抛错丢半截）', !/未保存这次回复/.test(mlca));
ok('buildPayload 按协议重建（敷衍重问 + 切换共用）', /private static byte\[\] buildPayload/.test(mlca) && /buildPayload\(turn, turn\.protocol\)/.test(mlca));
ok('设置页协议轮换行保存（K_PROTOCOL / K_FALLBACK_PROTOCOL）', /putString\(K_PROTOCOL, protoOptions\[protoSel\[0\]\]\)/.test(mlca) && /putString\(K_FALLBACK_PROTOCOL, fbOptions\[fbSel\[0\]\]\)/.test(mlca));
ok('usage 认 input_tokens（Responses/Messages 口径）', /usage\.optInt\("input_tokens"/.test(mlca));

/* ── 手机子 Agent 协议透传 ── */
ok('SubAgentTool 协议字段 + 透传 ToolLoop（protocol/fallbackProtocol/modelId）', /public SubAgentTool protocol\(String value\)/.test(msub) && /loop\.protocol\(protocol\)\.fallbackProtocol\(fallbackProtocol\)\.modelId\(modelId\)/.test(msub));
ok('注册表挂子 Agent 时透传协议链', /\.protocol\(liveTurn != null \? liveTurn\.protocol/.test(mlca) && /\.fallbackProtocol\(liveTurn != null \? liveTurn\.fallbackProtocol/.test(mlca));

console.log('\n多协议门禁：' + (fail ? fail + ' 挂' : '全过') + '（共 ' + 62 + ' 项断言）');
process.exit(fail ? 1 : 0);
