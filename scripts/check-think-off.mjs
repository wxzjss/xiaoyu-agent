/**
 * 门禁：思考档位「关」不许被降级链偷偷翻成「开思考」。
 *
 * ══ 病根（2026-12-27，主人原话）══
 *
 *   「为什么电脑版我思考强度改的关却还是能思考，是模型原因吗？」
 *
 * 代码里有一条**语义反转**的缝：
 *   · `resolveLevel('off')` → 'off' → `fieldsForLevel('off')` → 发 thinking:{type:disabled}
 *     —— 到这里是对的。
 *   · 但只要网关回 400/422 说这个值不认，llm.mjs 的降档链就无条件 `level = null`。
 *   · 而 `null` 在 withEffort 里是「一个思考字段都不发」，
 *     **这个网关省略字段 = 默认开思考**（thinking.mjs 顶部方言表实测过）。
 *
 * 于是「关」在遇到不认的网关时，静默变成了「开」——主人看到的正是「改了关还在想」。
 * 更隐蔽：off 不在 EFFORT_ORDER 里，indexOf 返回 -1，`lower` 恒为 null，
 * 第一次被拒就直接落到 `level = null`，一档都没降。
 *
 * 约定（thinking.mjs 的 fallbackChain 早就写死了，只有 llm.mjs 漏了）：
 *   **off 只有一次机会，被拒就报错，绝不退到「什么都不发」。**
 *
 * ══ 这个门禁守什么 ══
 *   ① 源码层面：llm.mjs 两处降档链（streamChat + chat）里，
 *      `level = null` 之前都必须有 `level === 'off'` 的拦截。
 *   ② 行为层面（真跑代码，不只看字）：用一个「只认 off、别的一律 400」的假网关，
 *      确认 off 档撞上去会抛错，而不是静默重发一条不带字段的请求。
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(HERE, '..', 'src');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('  [ok] ' + name); }
  else { fail++; console.log('  [!!] ' + name + (extra ? '  → ' + extra : '')); }
};

const llm = readFileSync(resolve(SRC, 'llm.mjs'), 'utf8');

/** 取一段源码里所有 `level = null` 出现的位置，逐个看前面 1400 字里有没有 off 的拦截。
 *  必须剔除注释里的出现（本文件通篇都在讲「原来这里无条件 level = null」，
 *  只按字面找会把这些讲解当成真代码，门禁自己就误报）。 */
function offGuardBeforeEachNullReset(text) {
  const out = [];
  const re = /^\s*(?:\} else )?if \(level\) \{ level = null; continue; \}|^\s*level = null;/gm;
  let m;
  while ((m = re.exec(text))) {
    const before = text.slice(Math.max(0, m.index - 1400), m.index);
    const guarded = /level === 'off'/.test(before);
    const line = text.slice(0, m.index).split('\n').length;
    out.push({ line, guarded, code: m[0].trim() });
  }
  return out;
}

console.log('\n── ① 源码：每个 level = null 之前必须拦住 off ──');
{
  const resets = offGuardBeforeEachNullReset(llm);
  ok('源码里找得到 level = null（否则这门禁自己就失效了）', resets.length > 0, '找到 ' + resets.length + ' 处');
  const naked = resets.filter((r) => !r.guarded);
  ok('没有「无 off 拦截的 level = null」', naked.length === 0,
    naked.length ? '裸处：' + naked.map((r) => '第 ' + r.line + ' 行').join('、') : '');
}

console.log('\n── ② 源码：off 撞「不认思考字段」时也必须拦（不能走 isThinkingUnsupported 那条） ──');
{
  /* 主路径：`if (!level) throw` 之后紧跟着就是 `level = null`，
   * 新加的 off 拦截必须夹在这两条之间。 */
  const marker = "if (level === 'off') {";
  const hits = llm.split(marker).length - 1;
  ok('源里有 off 拦截块（至少 2 处：主循环 + chat）', hits >= 2, '实际 ' + hits + ' 处');
  ok('拦截块里带「不会偷偷」这类明确措辞（不是空壳）', /不会偷偷打开它/.test(llm));
  ok('拦截块会 noteUpstreamError（把上游原话留下来）',
    /level === 'off'[\s\S]{0,600}noteUpstreamError/.test(llm));
}

console.log('\n── ③ 行为：真跑 fieldsForLevel，确认 off 发的是 disabled 而不是空 ──');
{
  const { fieldsForLevel } = await import('../src/thinking.mjs');
  const ep = { baseURL: 'https://api.deepseek.com', model: 'x' };       // deepseek 方言
  const epOpenai = { baseURL: 'https://napi.wanzij.cn/v1', model: 'x' }; // openai 方言
  const a = fieldsForLevel('off', ep);
  ok('deepseek 方言 off → thinking.type=disabled', a.fields?.thinking?.type === 'disabled',
    JSON.stringify(a.fields));
  const b = fieldsForLevel('off', epOpenai);
  ok('openai 方言 off → thinking.type=disabled', b.fields?.thinking?.type === 'disabled',
    JSON.stringify(b.fields));
  ok('openai 方言 off → 还带 reasoning_effort=none（只认这个字段的网关兜底）',
    b.fields?.reasoning_effort === 'none', JSON.stringify(b.fields));
  ok('off 的 mode 是 off（不是 on）', b.mode === 'off' && a.mode === 'off');
  /* 反向对照：null（「什么都不发」）确实是一个字段都不发 —— 正是不能拿它顶 off 的理由 */
  const n = fieldsForLevel(null, epOpenai);
  ok('对照：null 就是一个字段都不发（所以它绝不能顶替 off）',
    Object.keys(n.fields).length === 0, JSON.stringify(n.fields));
}

console.log('\n── ④ 行为：真跑一次请求，确认第一枪就带 disabled（不偷开） ──');
{
  /* streamChat 是 async generator，签名 { messages, tools, signal, temperature,
   * sessionId, model, idleMs } —— 档位由模型设置决定，不能直接传 level。
   * 所以这里走它真正的取档路径：把「当前模型」的档位设成 off，看它发出去什么。 */
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    try { calls.push(JSON.parse(init.body)); } catch { calls.push({}); }
    /* 第一枪就拒：网关说这个值不认（正是线上那条降档链的触发条件） */
    return new Response(JSON.stringify({ error: { message: 'unsupported reasoning effort' } }), {
      status: 400, headers: { 'Content-Type': 'application/json' },
    });
  };
  let threw = false;
  /**
   * 【必须备份真配置再还原】第 ④ 段要真的把「当前模型」的档位设成 off ——
   * 那是主人的真实设置（.state/thinking.json）。门禁跑完不还原，
   * 等于悄悄把她的档位改了。备份 → 跑 → finally 原样写回。
   */
  const { readFileSync: rf, writeFileSync: wf, existsSync: ef } = await import('node:fs');
  const { join: jn } = await import('node:path');
  let thinkFile = '';
  let backup = null;
  try {
    const { config } = await import('../src/config.mjs');
    thinkFile = jn(config.dataDir, '.state', 'thinking.json');
    if (ef(thinkFile)) backup = rf(thinkFile, 'utf8');
  } catch { /* 拿不到就退化成「只读断言」 */ }
  try {
    const { activeEndpoint } = await import('../src/models.mjs');
    const { setThinking } = await import('../src/thinking.mjs');
    const ep = activeEndpoint();
    /* 把当前这个模型的档位钉成 off —— 正是主人「改成关」的那一步 */
    setThinking({ modelId: ep.id, modelLevel: 'off' });
    const { streamChat } = await import('../src/llm.mjs');
    try {
      for await (const _ev of streamChat({ messages: [{ role: 'user', content: 'hi' }] })) { /* 只关心发出去的体 */ }
    } catch { threw = true; }
  } catch (e) {
    /* 环境依赖不足（没有模型表等）→ 跳过而不是假绿 */
    console.log('  [--] 跳过：' + String(e.message).slice(0, 80));
  } finally {
    globalThis.fetch = realFetch;
    if (thinkFile && backup !== null) {
      try { wf(thinkFile, backup, 'utf8'); console.log('  [--] 已还原主人的 thinking.json'); } catch { console.log('  [!!] 还原失败：' + thinkFile); }
    }
  }
  if (calls.length) {
    const first = calls[0];
    ok('第一枪就带 thinking.type=disabled', first?.thinking?.type === 'disabled',
      JSON.stringify(first?.thinking));
    const anyNoThink = calls.some((b) => !b.thinking && !b.reasoning_effort && !b.enable_thinking);
    ok('没有任何一条请求是「一个思考字段都不发」（那等于偷开思考）', !anyNoThink,
      anyNoThink ? '有一条裸请求：' + JSON.stringify(calls.find((b) => !b.thinking && !b.reasoning_effort)) : '');
    ok('网关拒绝后是抛错，不是静默重发', threw, threw ? '' : '没有抛错');
  } else {
    console.log('  [--] 跳过行为断言：这次没抓到请求');
  }
}

console.log('\n── ⑤ 源码：方言表两条铁律还在（改这里请先读 thinking.mjs 顶部的实测表） ──');
{
  const th = readFileSync(resolve(SRC, 'thinking.mjs'), 'utf8');
  ok('off 永远带 thinking.type=disabled', /thinking:\s*\{\s*type:\s*'disabled'/.test(th));
  ok('reasoning_effort 永不发 off 字面值', !/reasoning_effort:\s*'off'/.test(th));
  ok('fallbackChain 里 off 只有自己一个（不接 null）', /if \(level === 'off'\) return \['off'\]/.test(th));
}

console.log('\n═══ ' + pass + ' 过 / ' + fail + ' 挂 ═══\n');
process.exit(fail ? 1 : 0);
