/**
 * 【2026-11-19 新增·被打断的工具调用必须点名】
 *
 * 背景（实测出来的真事故）：
 *   工具副作用已经落地，结果还没回到模型时进程被强杀 →
 *   repairHistory 把那组「有调用、没结果」的工具悄悄 pop 掉 →
 *   模型重启后完全不知道自己干过什么 → 原样再跑一遍。
 *
 *   探针实测：一个 `Add-Content ... -Value hit` 的命令，强杀前文件里 1 行，
 *   重启后变成 2 行 —— 同一个命令执行了两次。要是发消息 / 删文件 / 提交代码，
 *   就是不可逆的事故。
 *
 * 这条检查验两件事（都不需要真模型）：
 *   ① repairHistory 会把砍掉的调用**收集起来**（原来一声不吭）；
 *   ② 续跑提示里出现这些调用的名字，且明说「别原样再执行一遍」。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]+$/, '');
let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log('  [ok]', name, detail); }
  else { fail++; console.log('  [!!]', name, detail); }
};

const { repairHistory } = await import(pathToFileURL(join(ROOT, 'src', 'agent.mjs')).href);

/* ══ ① 有调用、没结果 → 收集进 out.dropped ══ */
{
  const msgs = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: '干活' },
    {
      role: 'assistant',
      content: '我先写个文件',
      tool_calls: [
        { id: 'call_A', type: 'function', function: { name: 'run_command', arguments: '{"command":"echo hit >> f.txt"}' } },
      ],
    },
    /* 注意：这里**没有** tool 结果 —— 正是「跑到一半被杀」的形状 */
  ];
  const out = { dropped: [] };
  repairHistory(msgs, out);
  ok('① 有调用没结果时，调用被收集下来（不再一声不吭）',
    out.dropped.length === 1 && out.dropped[0].name === 'run_command',
    out.dropped.length ? JSON.stringify(out.dropped[0]).slice(0, 120) : '什么都没收集到');
  ok('① 收集项带着参数（模型据此判断自己当时要干什么）',
    /echo hit/.test(out.dropped[0]?.args || ''), out.dropped[0]?.args || '');
  ok('① 那一组确实被从历史里清掉了（历史仍然合法）',
    !msgs.some((m) => m.role === 'assistant' && m.tool_calls?.length),
    '剩 ' + msgs.length + ' 条');
}

/* ══ ② 部分有结果 → 只收集没等到结果的那些，已有结果不许被连坐扔掉 ══ */
{
  const msgs = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: '干活' },
    {
      role: 'assistant',
      content: '',
      tool_calls: [
        { id: 'call_ok', type: 'function', function: { name: 'read_file', arguments: '{"path":"a.txt"}' } },
        { id: 'call_lost', type: 'function', function: { name: 'run_command', arguments: '{"command":"rm -rf tmp"}' } },
      ],
    },
    { role: 'tool', tool_call_id: 'call_ok', content: 'a.txt 的内容' },
  ];
  const out = { dropped: [] };
  repairHistory(msgs, out);
  const names = out.dropped.map((d) => d.name);
  ok('② 只点名没等到结果的那个（拿到结果的不用管）',
    names.length === 1 && names[0] === 'run_command',
    JSON.stringify(names));
  /* 【2026-11-19 改】原来这里断言「历史里还有 call_ok 的结果」。老实现是把
   * assistant 连同已经拿到的结果一起截掉，这条就红 —— 而那是真损失：
   * 结果是真的，扔了模型就得重跑一次工具。现在改成补占位结果，两样都得在。 */
  ok('② 已经拿到的结果没被连坐扔掉（那是真结果，扔了就得重跑）',
    msgs.some((m) => m.role === 'tool' && m.tool_call_id === 'call_ok' && /a\.txt 的内容/.test(m.content)),
    '历史里还有 call_ok 的结果');
  const place = msgs.find((m) => m.role === 'tool' && m.tool_call_id === 'call_lost');
  ok('② 没等到结果的那颗补了明确的占位（历史合法，且不许当成成功）',
    Boolean(place) && /没等到结果/.test(place.content) && /可能已经生效/.test(place.content),
    place ? place.content.slice(0, 60) : '没补占位，历史会是「有调用没结果」的非法形状');
}

/* ══ ③ 不带 out 调用的老路径行为不变 ══ */
{
  const msgs = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: '干活' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'call_X', type: 'function', function: { name: 'run_command', arguments: '{}' } }] },
  ];
  let threw = '';
  try { repairHistory(msgs); } catch (e) { threw = String(e && e.message || e); }
  ok('③ 不传 out 也不报错（老调用点不受影响）', !threw, threw || '正常返回');
  ok('③ 不带 out 时照样清理了不完整的那组',
    !msgs.some((m) => m.role === 'assistant' && m.tool_calls?.length), '剩 ' + msgs.length + ' 条');
}

/* ══ ④ 续跑提示真的会写出这段提醒 ══ */
{
  const src = readFileSync(join(ROOT, 'src', 'server.mjs'), 'utf8');
  ok('④ 续跑入口把 dropped 传进了 repairHistory（不是单参调用）',
    /repairHistory\(history, _repair\)/.test(src), '找到 repairHistory(history, _repair)');
  ok('④ 续跑提示里明说「已经开始跑了，但结果没等到」',
    /已经开始跑了，但结果没等到/.test(src));
  ok('④ 续跑提示里明说「别原样再执行一遍」',
    /别原样再执行一遍/.test(src));
  ok('④ 要求先确认实际效果（该看文件就看文件）',
    /该看文件就看文件/.test(src));
}

console.log(`\n被打断的工具调用点名：${pass} 过 / ${fail} 挂`);
process.exit(fail ? 1 : 0);
