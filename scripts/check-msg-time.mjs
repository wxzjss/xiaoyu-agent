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
 * 这条钉五件事：
 *   ① 界面显示的是**年月日 + 时分秒**（不是原来的「时:分」）
 *   ② 发给模型的 **user** 消息前面带 `[年-月-日 时:分]`
 *   ③ assistant **不带**（2026-11-19 改：带了会被她学着说，见 llm.mjs stampTime 注释）
 *   ④ 历史里已经学坏的前缀（正文开头就是方括号）发出去时剥掉，让老会话自己退烧
 *   ⑤ 上下文末尾有【现在】：当前时间 + 设备电量
 *
 * 另外两条老约定照旧守：电量**不进**前端；tool 消息不加时间。
 *
 * 为什么⑤也要守：主人明确说了「仅她知道，不对用户前端显示」。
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

  /* 【2026-12-27 回滚原口径再改】一开始：消息下面常驻完整时间小字，鼠标停在那行小字上
   * 过一会弹出原生 title 的中文长格式。按主人新口径：删掉常驻小字，把同一条 title 提示
   * 改挂整条消息上 —— 鼠标放到消息上面停一会就弹出时间。 */
  {
    const am = html.match(/function attachTime\(wrap, ts\) \{[\s\S]*?\n\}/);
    ok(!!am, '能抠出 attachTime');
    if (am) {
      const body = am[0];
      ok(/wrap\.title\s*=\s*clear/.test(body), '时间提示挂在整条消息上（wrap.title，鼠标放消息上就弹）');
      ok(/星期/.test(body), '提示仍是带星期的中文长格式（和原版悬停弹的一字不差）');
      ok(!/createElement\('span'\)/.test(body) && !/appendChild/.test(body), 'attachTime 不再往消息下面 append 任何常驻小字元素');
      ok(!/mouseenter|mouseleave/.test(body), '不再靠 JS 悬停切换文字（原生 tooltip 延迟弹出）');
    }
    ok(!/\.msgTime\s*\{/.test(html) && !/\.msg:hover \.msgTime/.test(html),
      '消息下面的常驻时间行样式已整段删除（.msgTime 不存在）');
    ok(!/className\s*=\s*'msgTime'/.test(html), '前端不再创建 msgTime 小字元素');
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
  /* 【2026-11-19 改·从「assistant 也要带」翻过来】
   * 主人报：「【小白曦】会话里，她说的话前面会加上 [2026-11-19 12:53]」。
   * 病根就是我们自己在历史里给她的每句话都盖了时间戳 —— 模型看到自己一直这么说话，
   * 就照着学。系统提示里那条禁令压不住这么多示范（小鱼扛住了，换张卡就学过去）。
   * 现在 assistant 一律不加，这条断言反过来守：谁再给她加前缀，这里就红。 */
  ok(!!a && !/\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(String(a.content)),
    'assistant 消息**不带**时间（带了会被她学着说）', String(a && a.content).slice(0, 40));
  /* 已经学坏的老会话：正文开头就带着方括号，发出去这份要剥掉 */
  const wDirty = llm.wireMessages([
    { role: 'user', content: '喂', at: t1 },
    { role: 'assistant', content: '[2026-11-19 12:53] 主人～我在的喵。', _at: t1 + 60000 },
  ]);
  const dirty = wDirty.find((x) => x.role === 'assistant');
  ok(!!dirty && /^主人～我在的喵。$/.test(String(dirty.content)),
    '历史里学坏的时间前缀会被剥掉（老会话自己退烧）', String(dirty && dirty.content));
  const wOnly = llm.wireMessages([
    { role: 'assistant', content: '[2026-11-19 12:53] ', _at: t1 },
  ]);
  const only = wOnly.find((x) => x.role === 'assistant');
  ok(!!only && /^\[2026-11-19 12:53\] $/.test(String(only.content)),
    '整条只有时间戳的空壳不剥成空串', JSON.stringify(only && only.content));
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
  ok(/主人每条话前面都带着/.test(ctx), '解释了主人那句话前面的方括号是什么');
  ok(/你回话时一个字都不许带/.test(ctx), '明确禁止她把方括号带进自己的回复');

  const sysinfo = await import(pathToFileURL(path.join(ROOT, 'src', 'sysinfo.mjs')).href);
  sysinfo._resetBatteryCache && sysinfo._resetBatteryCache();
  const bat = sysinfo.batteryText();
  if (bat) {
    ok(ctx.includes(bat), '电量拼进了上下文', bat);
    ok(/只给你自己参考，界面上不显示/.test(ctx), '写明「只给她看、界面不显示」');
  } else {
    console.log('  · 这台机器读不到电量（台式机/无电池），跳过电量断言');
  }
}

console.log('\n三·电量修复：容量法优先，不信会卡住的 Win32_Battery');
{
  const sysinfo = await import(pathToFileURL(path.join(ROOT, 'src', 'sysinfo.mjs')).href);
  const sysinfoSrc = fs.readFileSync(path.join(ROOT, 'src', 'sysinfo.mjs'), 'utf8');
  ok(/root\/WMI/.test(sysinfoSrc) && /BatteryStatus/.test(sysinfoSrc) && /BatteryFullChargedCapacity/.test(sysinfoSrc),
    '电量读的是 root\\WMI 容量二件套（BatteryStatus + BatteryFullChargedCapacity）');
  ok(typeof sysinfo._batteryFromOutput === 'function', '暴露了 _batteryFromOutput 供门禁喂合成数据');
  /* 真实事故回放：12-25 凌晨容量已经掉到 24%（正在用电池），Win32 卡在 97%（接着电） */
  const stale = sysinfo._batteryFromOutput('CAP=12000|50000|0|1|0\r\nW32=97|2');
  ok(stale === '24%（正在用电池）', '容量 24% vs Win32 卡在 97% → 取 24%（正在用电池）', stale);
  const chg = sysinfo._batteryFromOutput('CAP=40000|50000|1|0|1\r\nW32=99|2');
  ok(chg === '80%（正在充电）', '充电中按容量算 80%（正在充电）', chg);
  const full = sysinfo._batteryFromOutput('CAP=50000|50000|0|0|1\r\nW32=100|2');
  ok(full === '100%（已充满）', '满电接电 → 100%（已充满）', full);
  const fallback = sysinfo._batteryFromOutput('W32=77|2');
  ok(fallback === '77%（接着电）', '容量读不到才退回 Win32_Battery', fallback);
  ok(sysinfo._batteryFromOutput('') === '', '没有任何数据 → 空串（不瞎写）');
  const apiSrc = fs.readFileSync(path.join(ROOT, 'src', 'server.mjs'), 'utf8');
  ok(/import\s*\{[^}]*refreshBattery[^}]*\}\s*from\s*'\.\/sysinfo\.mjs'/.test(apiSrc),
    'server.mjs 导入了 refreshBattery 做异步预热');
  ok(/refreshBattery\(\)\.catch\(\(\) => \{\}\)/.test(apiSrc) && /_warmBatTimer/.test(apiSrc),
    '开机预热 + 定时刷新电量（不在 contextMessage 里同步卡事件循环）');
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
