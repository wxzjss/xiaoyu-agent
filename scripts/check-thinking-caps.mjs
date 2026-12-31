#!/usr/bin/env node
/**
 * check-thinking-caps —— 思考档位能力三层闸（2026-12-31）。
 *
 * 背景（主人实测踩坑）：gpt-6.2-sol 不支持关思考（官方 models 页与
 * deployment-checklist 都写明 "GPT-6.2 Astra and Sol do not [support none]"），
 * 但档位菜单里还列着「关」，选了必 400。根因：KNOWN_MODEL_LEVELS 没收
 * gpt-6.2 家族，sharellm 这类网关的 /models 也不报 supported_reasoning_efforts，
 * 探测无果 → 落回方言保底全档。
 *
 * 本门禁钉死三层修复：
 *   ① 官方表补齐：gpt-6.2-sol/astra（low..max 无 off）、gpt-6.1-terra、
 *      gpt-6-luna（含 off）、GLM-5.3/5.4（low/high/max）、Kimi K3/K2.7-code、
 *      MiniMax-M4/M3.1、DeepSeek-V4（off/low/high/max）——检索日 2026-12-31。
 *   ② 上游 400 亲口教的档位当场记住（learned caps，.state/thinking-caps.json）：
 *      llm.mjs 两条请求路径（流式/非流式）撞 isEffortValueRejected 时都调
 *      learnFromUpstreamError；sessionLevelsFor 优先级 learned > 官方表 > 方言保底。
 *   ③ 预测不陪葬：chat() 支持 level 入参；predictNext 撞「关思考」类错误时
 *      降到 low 重试一次。
 *
 * 用法：node scripts/check-thinking-caps.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-think-caps-'));
process.env.MINI_AGENT_DATA = dataDir;

let pass = 0, fail = 0;
const ok = (cond, name, extra) => {
  if (cond) { pass += 1; console.log('  [ok] ' + name); }
  else { fail += 1; console.log('  [!!] ' + name + (extra !== undefined ? ' —— ' + String(extra).slice(0, 240) : '')); }
};

try {
  const {
    parseSupportedEfforts, learnModelLevels, learnedModelLevels,
    sessionLevelsFor, knownModelLevels, learnFromUpstreamError,
  } = await import('../src/thinking.mjs');

  /* ── ① 解析器：从上游 400 原话里抠出支持档位 ── */
  const real1 = String.raw`{"error":{"message":"gpt-6.2-sol does not support reasoning effort \"none\"; use low, medium, high, xhigh or max","type":"invalid_request_error"}}`;
  ok(JSON.stringify(parseSupportedEfforts(real1)) === JSON.stringify(['low', 'medium', 'high', 'xhigh', 'max']),
    'P1 解析 gpt-6.2-sol 真实 400 原话 → low/medium/high/xhigh/max', JSON.stringify(parseSupportedEfforts(real1)));
  ok(JSON.stringify(parseSupportedEfforts('Supported values are: none, low, high')) === JSON.stringify(['off', 'low', 'high']),
    'P2 none 归一成 off', JSON.stringify(parseSupportedEfforts('Supported values are: none, low, high')));
  ok(parseSupportedEfforts('some unrelated 500 error') === null, 'P3 无关报错不硬抠（null）');
  ok(learnFromUpstreamError({ baseURL: 'https://x/v1', model: 'm' }, 500, 'use low, high') === null,
    'P4 只学 400/422，5xx 不学');

  /* ── ② 官方表（检索日 2026-12-31）── */
  const tbl = (m) => knownModelLevels({ baseURL: 'https://x/v1', model: m });
  ok(JSON.stringify(tbl('gpt-6.2-sol')) === JSON.stringify(['low', 'medium', 'high', 'xhigh', 'max']),
    'T1 gpt-6.2-sol 官方档 low..max（无 off）', JSON.stringify(tbl('gpt-6.2-sol')));
  ok(JSON.stringify(tbl('gpt-6.2-astra')) === JSON.stringify(['low', 'medium', 'high', 'xhigh', 'max']),
    'T2 gpt-6.2-astra 同上', JSON.stringify(tbl('gpt-6.2-astra')));
  ok(tbl('gpt-6.1-terra').includes('off') && tbl('gpt-6-luna').includes('off'),
    'T3 gpt-6.1-terra / gpt-6-luna 官方页明列 none → 含 off');
  ok(JSON.stringify(tbl('glm-5.3')) === JSON.stringify(['low', 'high', 'max']),
    'T4 GLM-5.3 仅 low/high/max（思考不可关，其余取值报错）', JSON.stringify(tbl('glm-5.3')));
  ok(JSON.stringify(tbl('kimi-k3.1-pro-highspeed')) === JSON.stringify(['low', 'high', 'max']),
    'T5 Kimi K3.1 Pro（含 HighSpeed）low/high/max', JSON.stringify(tbl('kimi-k3.1-pro-highspeed')));
  ok(JSON.stringify(tbl('deepseek-v4-pro')) === JSON.stringify(['off', 'low', 'high', 'max']),
    'T6 DeepSeek-V4-Pro off/low/high/max（无 medium）', JSON.stringify(tbl('deepseek-v4-pro')));
  ok(tbl('minimax-m4').includes('max') && !tbl('minimax-m4').includes('off'),
    'T7 MiniMax-M4 low..max 不含 off（none 会 400）');

  /* ── ③ sessionLevelsFor：菜单真的把必炸的档藏掉 ── */
  const sol = { baseURL: 'https://sharellm.net/v1', model: 'gpt-6.2-sol', apiKey: 'k' };
  const ids = (ep) => sessionLevelsFor(ep).map((l) => l.id);
  ok(!ids(sol).includes('off'), 'S1 gpt-6.2-sol 档位菜单不再出现「关」', ids(sol).join(','));
  ok(ids(sol).includes('low') && ids(sol).includes('max'), 'S2 low..max 仍在菜单');
  ok(JSON.stringify(knownModelLevels({ baseURL: 'https://x/v1', model: 'never-heard-of-9x' })) === 'null'
    && !ids({ baseURL: 'https://x/v1', model: 'never-heard-of-9x' }).includes('minimal'),
    'S8 表外未知模型仍走保守保底（无 minimal/max 假档）');

  /* ── ④ learned caps：学一次，菜单立刻跟上，重启不丢 ── */
  learnModelLevels(sol, ['low', 'high']);
  ok(JSON.stringify(learnedModelLevels(sol)) === JSON.stringify(['low', 'high']), 'L1 learn 后读回一致');
  ok(JSON.stringify(ids(sol)) === JSON.stringify(['auto', 'low', 'high']),
    'L2 learned 优先于官方表（本网关实测为准）', ids(sol).join(','));
  const capsFile = path.join(dataDir, '.state', 'thinking-caps.json');
  ok(fs.existsSync(capsFile) && fs.readFileSync(capsFile, 'utf8').includes('sharellm.net/gpt-6.2-sol'),
    'L3 learned 落盘 thinking-caps.json（稳定键 主机/模型）');
  ok(JSON.stringify(learnedModelLevels({ baseURL: 'https://other.net/v1', model: 'gpt-6.2-sol' })) === 'null',
    'L4 键按 主机/模型 隔离，别家网关不受牵连');

  /* ── ⑤ 静态：两条请求路径都挂了学习钩；预测会降级重试 ── */
  const llmSrc = fs.readFileSync(path.join(ROOT, 'src', 'llm.mjs'), 'utf8');
  const learnRefs = llmSrc.split('learnFromUpstreamError').length - 1;
  const learnCalls = llmSrc.split('learnFromUpstreamError(').length - 1;
  ok(learnRefs >= 3 && learnCalls >= 2,
    'S1 llm.mjs import + 流式/非流式两处都调 learnFromUpstreamError', 'refs=' + learnRefs + ' calls=' + learnCalls);
  ok(/export async function chat\(\{ messages, tools, signal, sessionId = '', model, level: forcedLevel \}\)/.test(llmSrc),
    'S2 chat() 支持 level 入参');
  ok(/resolveLevel\(forcedLevel \|\| ov2\.level \|\| levelFor\(ep\)/.test(llmSrc),
    'S3 chat 的显式 level 优先于会话覆盖');
  ok(/__learned && __learned\.length \? '上游支持的档位：' \+ __learned\.join\(' \/ '\)/.test(llmSrc)
    && /__learned2 && __learned2\.length \? '上游支持的档位：'/.test(llmSrc),
    'S4 两条路径「关」被拒的报错都带上游支持档位清单');
  const predSrc = fs.readFileSync(path.join(ROOT, 'src', 'predict.mjs'), 'utf8');
  ok(/level: 'low'/.test(predSrc) && /reasoning\|effort\|思考/.test(predSrc),
    'S5 predictNext 撞思考档位类错误降到 low 重试一次');
  const thinkSrc = fs.readFileSync(path.join(ROOT, 'src', 'thinking.mjs'), 'utf8');
  ok(/learnedModelLevels\(ep\) \?\? knownModelLevels\(ep\)/.test(thinkSrc),
    'S6 sessionLevelsFor 优先级 learned > 官方表 > 方言保底');

  /* ── ⑥ paintThink：存的档不被当前模型支持时照实改口（2027-01-01 主人报中档残留） ── */
  const htmlSrc = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  ok(/const effSupported = !activeLevels \|\| activeLevels\.some\(\(l\) => l\.id === stored\);/.test(htmlSrc),
    'P1 paintThink 判断存档是否在当前模型支持表内');
  ok(/const eff = effSupported \? stored : 'auto';/.test(htmlSrc), 'P2 不支持 → 生效值落「默认」（不再挂旧档名）');
  ok(/该模型不支持，已按默认发/.test(htmlSrc), 'P3 thinkNow 照实注明原档不支持');
} catch (e) {
  fail += 1;
  console.log('  [!!] 门禁异常：' + String(e && e.stack || e).slice(0, 600));
}
console.log('── ui / 思考档位三层闸（官方表 + 上游学习 + 预测降级）：' + pass + ' 过 / ' + fail + ' 挂 ──');
try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);
