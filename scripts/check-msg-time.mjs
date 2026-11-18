import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pathToFileURL } from 'node:url';
import os from 'node:os';

/**
 * 消息时间守卫（2026-11-18）
 *
 * 【主人原话】
 * 「我要求每条消息要显示发送时间，小鱼Agent发消息时能看到以前每条消息的
 *   发送时间以及当前时间」「要有年月日以及具体时间」
 * 「还要让她知道当前设备的电量（仅她知道，不对用户前端显示）」
 *
 * 这条钉四件事：
 *   ① 界面显示的是**年月日 + 时分秒**（不是原来的「时:分」）
 *   ② 发给模型的每条 user/assistant 消息前面带 `[年-月-日 时:分]`
 *   ③ 上下文末尾有【现在】：当前时间 + 设备电量
 *   ④ 电量**不进**前端（只在模型上下文里）
 *
 * 为什么④也要守：主人明确说了「仅她知道，不对用户前端显示」。
 * 哪天有人图省事把它塞进 /api/config 给界面读，这条就会红。
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');

let pass = 0;
let fail = 0;
const bad = [];
const ok = (cond, name, extra) => {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name + (extra ? ' —— ' + extra : '')); console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
};

/* 隔离数据目录，别碰主人的真实数据 */
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'chk-time-'));
process.env.MINI_AGENT_DATA = DIR;

console.log('一、界面：显示年月日 + 具体时间');
{
  const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  ok(/function fmtMsgTime\(/.test(html), '有 fmtMsgTime 格式化函数');
  ok(/getFullYear\(\)/.test(html) && /getMonth\(\) \+ 1/.test(html) && /getDate\(\)/.test(html),
    '格式里带年月日');
  ok(/getHours\(\)/.test(html) && /getMinutes\(\)/.test(html) && /getSeconds\(\)/.test(html),
    '格式里带时分秒');

  /* 真跑一遍那个函数：从 index.html 里抠出来执行 */
  const m = html.match(/function fmtMsgTime\(ts\) \{[\s\S]*?\n\}/);
  ok(!!m, '能把 fmtMsgTime 抠出来');
  if (m) {
    /* 取「第一个 { 之后」到「最后一个 } 之前」—— 比用正则replace花括号稳得多，
     * 里面还有箭头函数和 try/catch 的括号，replace 很容易切错。 */
    const src0 = m[0];
    const body = src0.slice(src0.indexOf('{') + 1, src0.lastIndexOf('}'));
    const fn = new Function('ts', body);
    const got = fn(Date.parse('2026-03-05T07:08:09'));
    ok(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(String(got)),
      '输出形如 2026-03-05 07:08:09', String(got));
    ok(String(got) === '2026-03-05 07:08:09', '年月日时分秒都对', String(got));
    ok(fn(0) === '' && fn(NaN) === '', '时间无效时不画（返回空串）');
  }

  /* 三种气泡都要挂时间 */
  for (const f of ['AssistantBubble.jsx', 'MateBubble.jsx', 'UserBubble.jsx']) {
    const src = fs.readFileSync(path.join(ROOT, 'src-ui', f), 'utf8');
    ok(/attachTime/.test(src), f + ' 挂了时间');
  }
}

console.log('\n二、她看到的每条消息都带时间');
{
  const llm = await import(pathToFileURL(path.join(ROOT, 'src', 'llm.mjs')).href);
  const t1 = Date.parse('2026-11-17T09:05:00');
  const w = llm.wireMessages([
    { role: 'user', content: '早上的话', at: t1 },
    { role: 'assistant', content: '她的回复', _at: t1 + 60000 },
    { role: 'user', content: '没有时间的老消息' },
    /* tool 必须跟它的 assistant 配对，否则 normalizeToolPairing 会当孤儿丢掉
     * （那样这条断言测的就不是"加不加时间"，而是"还在不在"了） */
    { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'f', arguments: '{}' } }], _at: t1 + 120000 },
    { role: 'tool', tool_call_id: 'c1', content: '工具结果', at: t1 + 125000 },
  ]);
  const u = w.find((x) => x.role === 'user' && String(x.content).includes('早上的话'));
  const a = w.find((x) => x.role === 'assistant' && String(x.content).includes('她的回复'));
  ok(!!u && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} /.test(String(u.content)) || /\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(String(u && u.content)),
    'user 消息前面带时间', String(u && u.content).slice(0, 40));
  ok(!!a && /\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(String(a.content)),
    'assistant 消息前面带时间', String(a && a.content).slice(0, 40));
  const old = w.find((x) => x.role === 'user' && String(x.content).includes('老消息'));
  ok(!!old && !/\d{4}-\d{2}-\d{2}/.test(String(old.content)),
    '没时间字段的老消息不硬造时间', String(old && old.content));
  const tool = w.find((x) => x.role === 'tool');
  ok(!!tool && !/\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(String(tool.content)),
    'tool 消息不加时间（上游对格式敏感）');

  /* 幂等：同一条再走一遍不许叠两层 */
  const w2 = llm.wireMessages(w);
  const u2 = w2.find((x) => x.role === 'user' && String(x.content).includes('早上的话'));
  const n = (String(u2 && u2.content).match(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}/g) || []).length;
  ok(n === 1, '重复处理不会叠出两层时间', '数到了 ' + n + ' 个');
}

console.log('\n三、上下文末尾有【现在】：当前时间 + 电量');
{
  const agent = await import(pathToFileURL(path.join(ROOT, 'src', 'agent.mjs')).href);
  const ctx = agent.contextMessage('__probe_time__', {});
  ok(ctx.includes('【现在】'), '有【现在】块');
  ok(/现在时间：\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}（星期./.test(ctx),
    '有当前时间（年月日时分秒 + 星期）',
    (ctx.match(/现在时间：[^\n]*/) || [''])[0]);
  /* 它在最末尾 —— 这一块每轮都变，放前面会把缓存全废掉 */
  const at = ctx.indexOf('【现在】');
  ok(at > ctx.length * 0.9, '【现在】在上下文最末尾（≥90%）',
    '位置 ' + at + ' / ' + ctx.length + ' = ' + (at / ctx.length * 100).toFixed(1) + '%');
  ok(/每条历史消息前面都带着/.test(ctx), '解释了她看到的方括号是什么');

  const sysinfo = await import(pathToFileURL(path.join(ROOT, 'src', 'sysinfo.mjs')).href);
  const bat = sysinfo.batteryText();
  if (bat) {
    ok(ctx.includes(bat), '电量拼进了上下文', bat);
    ok(/只给你自己参考，界面上不显示/.test(ctx), '写明「只给她看、界面不显示」');
  } else {
    console.log('  · 这台机器读不到电量（台式机/无电池），跳过电量断言');
  }
}

console.log('\n四、电量不许进前端');
{
  const api = fs.readFileSync(path.join(ROOT, 'src', 'server.mjs'), 'utf8');
  /* 方法一：server 里不许 import batteryText 往接口塞 */
  const importsBattery = /import\s*\{[^}]*batteryText[^}]*\}/.test(api);
  ok(!importsBattery, 'server.mjs 没有 import 电量（它只属于上下文）');
  /* 方法二：前端脚本里不许出现「电量 / battery」 */
  const uiFiles = ['public/index.html', 'src-ui/items.js'];
  let leaked = [];
  for (const f of uiFiles) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    if (/battery|电量/i.test(src)) leaked.push(f);
  }
  ok(leaked.length === 0, '前端源码里不出现电量', leaked.join(', '));
}

console.log('\n' + (fail ? '✗ ' + fail + ' 项没过' : '✓ 全部通过') + '（' + pass + ' 过 / ' + fail + ' 挂）');
if (bad.length) { console.log('\n没过的是：'); bad.forEach((b) => console.log('  · ' + b)); }
try { fs.rmSync(DIR, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);
