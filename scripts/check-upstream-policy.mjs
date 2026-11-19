/**
 * 【2026-11-19 新增·上游「安全策略」到底能不能认出来】
 *
 * 主人问：「为什么有时候会触发上游安全策略？是不是我提问的方式不对？」
 *
 * 这类拦截最难的地方不是修，是**认不出来**：它和「余额不足」「渠道不存在」
 * 「限流」一样，都是一句 HTTP 4xx 加一段英文。之前查主人的日志，
 * 34 条 403 全是中转站余额不足，一条审核都没有 —— 因为没有标记，
 * 只能人肉逐条读。
 *
 * 现在 llm.mjs 会给这类拦截打 `[policy]`，并在界面上直接说「不是你问错了」。
 * 这条检查钉住三件事：
 *   ① 认得出来：带「安全策略 / 内容审核 / content_filter」的 4xx → 提示是人话的审核说明；
 *   ② 不误伤：余额不足、401、模型不存在 → 一个字都不许多说；
 *   ③ 5xx 不算：网关崩了自己吐出来的 "safety" 模板，不是审核，别吓主人。
 */
import { pathToFileURL } from 'node:url';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url)).replace(/[\\/]scripts$/, '');
const llm = await import(pathToFileURL(join(ROOT, 'src', 'llm.mjs')).href);

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log('  [ok]', name, detail); }
  else { fail++; console.log('  [!!]', name, detail); }
};

const HIT = '（这看着是上游的内容审核';
const say = (status, raw) => String(llm.humanErrorOfUpstream(status, raw).text || '');

/* ══ ① 认得出来 ══ */
const cases = [
  [403, '{"error":{"message":"当前会话被上游安全策略封锁"}}', '中文·安全策略'],
  [400, '{"error":{"message":"content_filter triggered"}}', '英文·content_filter'],
  [403, '{"error":{"message":"该内容未通过内容审核"}}', '中文·内容审核'],
  [422, '{"error":{"message":"Input was blocked by policy"}}', '英文·blocked by policy'],
];
for (const [st, raw, name] of cases) {
  ok('① 认得出' + name, say(st, raw).includes(HIT), say(st, raw).slice(0, 60));
}

/* ══ ② 不误伤（这条最重要：别把所有报错都说成审核） ══ */
const noHit = [
  [403, '{"code":"INSUFFICIENT_BALANCE","message":"Insufficient account balance"}', '余额不足'],
  [401, '{"error":{"message":"Invalid API key"}}', 'key 不对'],
  [404, '{"error":{"message":"model not found"}}', '模型不存在'],
  [429, '{"error":{"message":"rate limit exceeded"}}', '限流'],
  [400, '{"error":{"message":"Messages with role \'tool\' must be a response to a preceding message"}}', '协议形状不对'],
];
for (const [st, raw, name] of noHit) {
  ok('② 不误伤·' + name, !say(st, raw).includes(HIT), say(st, raw).slice(0, 60));
}

/* ══ ③ 5xx 不算审核 ══ */
ok('③ 5xx 里出现 safety 字样也不当审核',
  !say(500, '{"error":{"message":"internal safety guard crashed"}}').includes(HIT),
  say(500, '{"error":{"message":"internal safety guard crashed"}}').slice(0, 60));

/* ══ ④ 原文照旧带出来（她能看见上游到底说了什么） ══ */
const t = say(403, '{"error":{"message":"当前会话被上游安全策略封锁"}}');
ok('④ 上游原话没有被吞掉', /安全策略封锁/.test(t), t.slice(0, 80));

/* ══ ⑤ diag.log 的标记真的落到代码里（不是只写在注释里） ══ */
{
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(join(ROOT, 'src', 'llm.mjs'), 'utf8');
  ok('⑤ 日志行会打 [policy] 标记', /\[llm-upstream\]' \+ pol/.test(src) || /' \[llm-upstream\]' \+ pol/.test(src),
    '找到 [llm-upstream] + pol');
  ok('⑤ 判定只认 4xx', /s >= 400 && s < 500/.test(src));
  /* 【2026-11-19 加·「字符串在、日志不在」这种假绿要挡住】
   * 实测抓到的：noteUpstreamError 拼行用了 `NL`，而这个常量压根没定义 ——
   * ReferenceError 被 catch 吞掉，两份排障日志（上游报错、400 骨架）
   * 一条都没写出来过。可上面 ⑤ 那两条断言照样全绿，因为字符串确实在源码里。
   * 所以这里再钉一次：用到 NL 的行，文件里必须真有 const NL = ... */
  const usesNL = /\+ NL;/.test(src);
  const defsNL = /const NL = /.test(src);
  ok('⑤ 用了 NL 就必须定义 NL（否则日志一行都写不出来）',
    !usesNL || defsNL, '用到=' + usesNL + ' 定义=' + defsNL);
}

console.log('\n上游安全策略识别：' + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail ? 1 : 0);
