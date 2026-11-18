import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * 自动起名守卫（2026-11-18）
 *
 * 【主人要求】「当用户累计发出十句消息后，如果用户没有手动改过会话名，
 * 就调用当前会话 API 根据当前会话上下文内容给会话改名」
 *
 * 这条钉四件事（都是**不该花掉模型钱**的情形，必须提前返回）：
 *   ① 主人手动改过（titleBy='user'）→ 一个字都不许动
 *   ② 已经自动起过（titleBy='auto'）→ 不重复起
 *   ③ 不够十句 → 不起
 *   ④ 上下文里没有可用内容 → 不起
 *
 * 再加两条纯函数的行为：名字清洗、上下文抽取。
 *
 * 为什么**不在这里真调一次模型**：那要花钱、还依赖上游能不能通，
 * 会让一条结构检查变成"看网络脸色"。真调用放在全量的真机项里验。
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

/* 隔离数据目录 */
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'chk-autoname-'));
process.env.MINI_AGENT_DATA = DIR;

const an = await import(pathToFileURL(path.join(ROOT, 'src', 'auto-name.mjs')).href);

console.log('一、名字清洗（模型吐什么都要收拾成能用的名字）');
{
  const cases = [
    ['「收尾鱼」', '收尾鱼'],
    ['"前端时间戳"', '前端时间戳'],
    ['名字：整点提醒', '整点提醒'],
    ['**上下文缓存**', '上下文缓存'],
    ['前端时间戳改造\n解释一句', '前端时间戳改造'],
    ['会话', ''],
    ['新会话', ''],
    ['', ''],
    ['啊', ''],            // 太短
  ];
  for (const [input, want] of cases) {
    const got = an.cleanName(input);
    ok(got === want, '清洗 ' + JSON.stringify(input) + ' → ' + JSON.stringify(want), '实际 ' + JSON.stringify(got));
  }
  /* 太长要截 */
  const long = an.cleanName('一'.repeat(30));
  ok(long.length <= 12, '超长名字被截到 ≤12 字', '长度 ' + long.length);
}

console.log('\n二、够不够条件的判定（这些都不该花模型的钱）');
{
  const mk = (n, titleBy) => ({
    titleBy,
    title: '会话' + n,
    messages: Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: '第' + i + '句' })),
  });

  const r1 = await an.maybeAutoName(mk(20, 'user'), '__never__');
  ok(r1 === null, '主人手动改过 → 不改', String(r1));

  const r2 = await an.maybeAutoName(mk(20, 'auto'), '__never__');
  ok(r2 === null, '已经自动起过 → 不重复起', String(r2));

  const r3 = await an.maybeAutoName(mk(9, 'ai'), '__never__');
  ok(r3 === null, '只有 9 句 → 不到十句不起', String(r3));

  const r4 = await an.maybeAutoName(mk(10, 'ai'), '__never__');
  /* 第 10 句会真的去调模型；这里只要求它**不抛异常**，
   * 返回 null（模型没通/没起出名字）或一个名字都算正常。 */
  ok(r4 === null || (typeof r4 === 'string' && r4.length > 0), '正好 10 句 → 走完流程不崩', String(r4));

  const r5 = await an.maybeAutoName(null, '__never__');
  ok(r5 === null, '没有会话对象 → 安全返回 null');
}

console.log('\n三、少一句都不行（边界正好卡在 10）');
{
  ok(an.AUTO_NAME_AFTER === 10, '阈值就是 10', String(an.AUTO_NAME_AFTER));
  const mk = (n) => ({
    titleBy: 'ai', title: 'x',
    messages: Array.from({ length: n }, (_, i) => ({ role: 'user', content: '用户第' + i + '句' })),
  });
  const before = await an.maybeAutoName(mk(9), '__never__');
  ok(before === null, '9 句一律不改');
  /* 10 句那次在上面测过（会真调模型），这里只补一条：带 context 的不算数 */
  const withCtx = {
    titleBy: 'ai', title: 'x',
    messages: [
      ...Array.from({ length: 9 }, (_, i) => ({ role: 'user', content: '真话' + i })),
      { role: 'user', content: '每轮重算的上下文', context: true },
      { role: 'user', content: '程序代递的系统消息', _sysNote: true },
    ],
  };
  const r = await an.maybeAutoName(withCtx, '__never__');
  ok(r === null, 'context / _sysNote 不算「用户说的话」（9 句仍不改）', String(r));
}

console.log('\n四、源码层面的护栏');
{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'auto-name.mjs'), 'utf8');
  ok(/titleBy === 'user'/.test(src), '明确挡掉「主人改过」');
  ok(/AUTO_NAME_AFTER/.test(src), '阈值是常量（不是散落的魔法数字）');
  const srv = fs.readFileSync(path.join(ROOT, 'src', 'server.mjs'), 'utf8');
  ok(/maybeAutoName\(_sessForName/.test(srv), 'server 在轮次收尾调它');
  ok(/\.catch\(\(\) => \{\}\)/.test(srv.split('maybeAutoName(_sessForName')[1] || ''), '不 await（不拖住收尾）');
  ok(/renameSession\(id, title, 'ai'\)/.test(srv), '她自己起的名字标成 ai（可被自动改名换掉）');
  const core = fs.readFileSync(path.join(ROOT, 'src', 'sessions-core.mjs'), 'utf8');
  ok(/titleBy/.test(core), 'titleBy 会落盘');
}

console.log('\n' + (fail ? '✗ ' + fail + ' 项没过' : '✓ 全部通过') + '（' + pass + ' 过 / ' + fail + ' 挂）');
if (bad.length) { console.log('\n没过的是：'); bad.forEach((b) => console.log('  · ' + b)); }
try { fs.rmSync(DIR, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);
