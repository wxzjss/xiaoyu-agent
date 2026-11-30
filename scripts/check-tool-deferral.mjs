/**
 * 门禁：工具 schema 渐进加载不能悄悄坏掉。
 *
 * 【为什么值得单独一个 check】
 * 这个机制有三个「一改就静默坏掉、而且坏得很隐蔽」的点：
 *   ① expand_tools 必须一直可用 —— 它一没，所有长尾工具就永久调不了，
 *      而错误表现是「模型说我没有这个工具」，看着像模型笨，不像代码错；
 *   ② 收口不能把核心工具也收掉 —— 读写文件被收成存根，她连读都读不利索；
 *   ③ 参数骨架必须合法 —— parameters.type 不是 object、或者少了 required，
 *      有的网关直接 400，整轮发不出去。
 *
 * 这三样都不是「跑一遍看得见」的，所以钉成断言。
 *
 * 另外守一个收益下限：收口后必须真的比全量小。哪天有人往 CORE_TOOLS 里
 * 一路加名字加到没差多少，这个 check 会先叫出来。
 */
import { enabledToolSchemas, toolSchemasForRequest, deferredToolNames, tools, runTool } from '../src/tools.mjs';
import { isToolEnabled } from '../src/features.mjs';
import { CORE_TOOLS, EXPAND_TOOL } from '../src/tool-deferral.mjs';
import { expandTools, forgetSession } from '../src/tool-expand-book.mjs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SID = '__check_deferral__';
let pass = 0, fail = 0;
const t = (name, ok, detail) => {
  if (ok) { pass++; console.log('  [ok] ' + name); }
  else { fail++; console.log('  [!!] ' + name + (detail ? '  → ' + detail : '')); }
};

console.log('── 工具 schema 渐进加载 ──');

forgetSession(SID);
const full = enabledToolSchemas(SID);
const slim = toolSchemasForRequest(SID);

/**
 * ⓪ CORE_TOOLS 里每一个名字都必须是**真实存在**的工具。
 *
 * 【2026-11-29 加·这张表从来没对过账】
 * 原来 CORE_TOOLS 里写着 `'glob_files'`、`'grep_files'` —— 这两个工具**根本不存在**
 * （真实的叫 `find_files` / `search_files`，而且早就在同一行里了）。
 *
 * 留着不是"无害"，是**误导**：下次有人要查"文件搜索是不是常驻的"，
 * 会看见 `glob_files` 在那儿，以为已经覆盖了；而真正的名字是另一个。
 * 这张表是一份承诺书，承诺书里的名字必须对得上户口本。
 */
{
  const real = new Set(tools.map((x) => x.name));
  const ghosts = [...CORE_TOOLS].filter((n) => !real.has(n));
  t('⓪ CORE_TOOLS 里没有幽灵名（每个都真实存在）',
    ghosts.length === 0, ghosts.length ? '不存在的：' + ghosts.join('、') : '');
}

/**
 * ⓪b 高频改文件的 edit_file 必须常驻。
 *
 * 它一度不在 CORE 里（CORE 只有 write_file）。后果不是"不能用"，是**被迫绕路**：
 * 要改一处，要么先花一轮 expand_tools，要么退化成 write_file 整份重写 ——
 * 后者既费 token 又容易改坏没打算动的部分。
 */
t('⓪b edit_file 在常驻名单里（改一处不该被迫整份重写）', CORE_TOOLS.has('edit_file'));

/**
 * ⓪c 子智能体那条路若改走存根，白名单里必须有 expand_tools。
 *
 * 现在是"子智能体拿全量表"（理由写在 subagent.mjs 那段注释里：
 * 只读白名单不含 expand_tools，接了存根等于给一张永远翻不到的背面）。
 * 这条断言守的是**将来**：谁要是把子智能体也接上 applyDeferral，
 * 却不给 expand_tools，这里先叫。
 */
{
  const SUB = readFileSync(join(import.meta.dirname, '..', 'src', 'subagent.mjs'), 'utf8');
  const usesDeferral = /applyDeferral\s*\(/.test(SUB);
  if (!usesDeferral) {
    t('⓪c 子智能体没走存根（所以不要求它有 expand_tools）', true);
  } else {
    const roMatch = /const READONLY_TOOLS = new Set\(\[([\s\S]*?)\]\)/.exec(SUB);
    const roNames = roMatch ? [...roMatch[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]) : [];
    t('⓪c 子智能体走存根了 → 白名单必须含 expand_tools',
      roNames.includes('expand_tools'), 'READONLY_TOOLS 里没有 expand_tools');
  }
}

/* ① 元工具必须常驻可用 */
t('expand_tools 注册在工具表里', tools.some((x) => x.name === EXPAND_TOOL.name));
t('expand_tools 通过功能开关检查', isToolEnabled('expand_tools', SID));
t('expand_tools 出现在收口后的 schema 里', slim.some((x) => x.function.name === 'expand_tools'));

/* ② 核心工具一个都不许被收成存根（判据：参数说明还在） */
const coreLost = [...CORE_TOOLS].filter((n) => {
  const s = slim.find((x) => x.function.name === n);
  if (!s) return false; // 这个会话没开这个工具，不算丢
  const f = full.find((x) => x.function.name === n);
  return f && JSON.stringify(s.function.parameters) !== JSON.stringify(f.function.parameters);
});
t('核心工具的参数没有被收掉', coreLost.length === 0, coreLost.join(', '));

/* ③ 参数骨架合法 */
const badType = slim.filter((s) => s.function.parameters && s.function.parameters.type !== 'object');
t('每个工具的 parameters.type 都是 object', badType.length === 0, badType.map((s) => s.function.name).join(','));
const noParams = slim.filter((s) => !s.function.parameters);
t('每个工具都有 parameters 字段', noParams.length === 0, noParams.map((s) => s.function.name).join(','));
const emptyReq = slim.filter((s) => {
  const p = s.function.parameters || {};
  return Array.isArray(p.required) && p.required.some((k) => !(p.properties && p.properties[k]));
});
t('required 里每个键都在 properties 里', emptyReq.length === 0, emptyReq.map((s) => s.function.name).join(','));

/* ④ 工具数量不能因为收口变少（模型得看得见全部工具，只是参数收着） */
t('收口前后工具数量一致', full.length === slim.length, full.length + ' vs ' + slim.length);

/* ⑤ 收益下限：收口后必须真的更小 */
const cn = (s) => (s.match(/[\u4e00-\u9fa5]/g) || []).length;
const tok = (s) => cn(s) + Math.ceil((s.length - cn(s)) / 4);
const a = JSON.stringify(full), b = JSON.stringify(slim);
const saved = tok(a) - tok(b);
t('收口后比全量省 token（实测 ' + saved + '）', saved > 1500);

/**
 * ⑤b 每一个被收成存根的，都必须**真的更短**。
 *
 * 【2026-11-30 加·存根会做负功】
 * 存根有固定成本：一句话描述压到 90 字 + 尾巴约 30 字「（参数只给了名字和类型…）」
 * + 重新序列化一遍 parameters 骨架。有些长尾工具本来就是一句话、一两个参数，
 * 换存根剥掉的东西还没赔进去的多。
 *
 * 实测 90 个工具里 **14 个是负功**，最狠的 `browser_cookies` 154 → 188（+34），
 * 合计多背 291 字符 —— 和 MEMORY 第 11 条「压缩做负功」是同一个形状。
 *
 * 注意这条**不是**在比「全量 vs 收口」的总账（⑤ 已经守了），
 * 而是逐个算：任何一个工具被换长了就是 bug，哪怕总账还是省的。
 */
{
  const byName = new Map(full.map((s) => [s.function.name, s]));
  const negatives = [];
  for (const s of slim) {
    const n = s.function.name;
    const f0 = byName.get(n);
    if (!f0) continue;
    /* 判据：参数说明被剥掉 = 它被换成了存根 */
    const deferred = JSON.stringify(s.function.parameters) !== JSON.stringify(f0.function.parameters);
    if (!deferred) continue;
    const before = JSON.stringify(f0).length;
    const after = JSON.stringify(s).length;
    if (after >= before) negatives.push(n + ' ' + before + '→' + after);
  }
  t('⑤b 没有任何工具被「收口」反而变长', negatives.length === 0,
    negatives.length ? negatives.join('; ') : '');
}

/**
 * ⑤c 负功的修法是「原样放过」，不是「别收它、但仍算长尾」。
 *
 * 这条守的是实现细节里最容易写歪的一步：如果只是 `continue` 到 deferredNames
 * 之前（即不 push 存根、却仍然记成长尾），模型会收到**完整参数**但系统认为它「没展开」——
 * 于是 expand_tools 会说「已展开」而其实什么都没变，白跳一轮。
 * 判据：deferredNames 里的每一个，在 slim 里都必须是**真存根**（参数与全量不同）。
 */
{
  const names = deferredToolNames(SID);
  const byName = new Map(full.map((s) => [s.function.name, s]));
  const fake = names.filter((n) => {
    const s = slim.find((x) => x.function.name === n);
    const f0 = byName.get(n);
    if (!s || !f0) return true;
    return JSON.stringify(s.function.parameters) === JSON.stringify(f0.function.parameters);
  });
  t('⑤c 记为「长尾」的每个工具，参数确实被收起来了', fake.length === 0,
    fake.length ? '仍是全量的：' + fake.join('、') : '');
}

/* ⑥ 展开之后必须恢复成完整 schema */
const target = deferredToolNames(SID)[0];
if (target) {
  const before = slim.find((x) => x.function.name === target);
  expandTools(SID, [target]);
  const after = toolSchemasForRequest(SID).find((x) => x.function.name === target);
  t('展开后 ' + target + ' 恢复完整参数',
    JSON.stringify(after.function.parameters) !== JSON.stringify(before.function.parameters)
    && JSON.stringify(after.function.parameters) === JSON.stringify(full.find((x) => x.function.name === target).function.parameters));
  forgetSession(SID);
} else {
  t('有可展开的长尾工具（deferredToolNames 非空）', false);
}

/* ⑦ 重复展开要被劝住，不能让它原地打转白烧轮次 */
forgetSession(SID);
const tailA = deferredToolNames(SID)[0];
const tailB = deferredToolNames(SID)[1];
if (tailA) {
  const r1 = await runTool('expand_tools', JSON.stringify({ names: [tailA] }), SID);
  t('第一次展开正常返回', r1.ok && String(r1.output).includes('已展开'));
  const r2 = await runTool('expand_tools', JSON.stringify({ names: [tailA] }), SID);
  t('重复展开被劝住（不报错但明确说别再调）',
    r2.ok && String(r2.output).includes('别再调'));
  if (tailB) {
    const r3 = await runTool('expand_tools', JSON.stringify({ names: [tailA, tailB] }), SID);
    t('混合展开只展开新的那个',
      r3.ok && String(r3.output).includes('已展开 ' + tailB) && String(r3.output).includes('之前就展开过'));
  }
} else {
  t('有长尾工具可用于重复展开测试', false);
}

forgetSession(SID);
console.log('\n结果：' + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail ? 1 : 0);