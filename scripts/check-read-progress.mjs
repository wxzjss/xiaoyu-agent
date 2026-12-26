/**
 * 门禁：「读文件不干活」—— 读过的区间必须记得住、说得清、不再邀请重读。
 *
 * ══ 病根（2026-12-27，主人原话）══
 *
 *   「还有就是读文件不干活的原因依旧存在，应该是压缩问题？上下文记忆是不是有问题？」
 *
 * 主人猜得对，确实是压缩 + 记忆的问题。实测现场（会话 smwcwq8lbz3ly 第 525 步起）：
 *
 *   read_file 目标全是同一个 9000 字的 D:\tmp\novel-now.txt，
 *   offset 序列 2100 → 1000 → 2800 → 4300 → 1600 → 2850 → 4100 → 1900 → 1450 → 2900 …
 *   **连续 12 次，区间乱序重叠，一次都没读完，一个字都没改。**
 *
 * 三层原因叠在一起：
 *   ① read_file 的页眉 `[第 2100~2800 字 / 全文共 6083 字]` 是**唯一**说明「读到哪」的东西，
 *      而它随内容一起被 L2 瘦身压成 73 字占位行 —— 她于是完全不知道自己读到哪、总共多长。
 *   ② 占位行本身写着「要原文用 read_file 读它」—— 程序每压一次就发一张「请回来重读」的请柬。
 *   ③ 没有任何地方记住「这个文件读过哪些区间」，于是每一轮都从零开始猜 offset。
 *
 * ══ 这个门禁守什么 ══
 *   ① progressHint 的算法：重叠合并、缺口计算、读全判定、没读过返回空。
 *   ② read_file 页脚真的会带上这句进度（源码层 + 行为层）。
 *   ③ 占位行不许再出现「要原文用 read_file 读它」这种邀请重读的措辞，
 *      同时**必须**仍然给出路径（排查要用）—— 查得到 ≠ 被邀请去读。
 *   ④ 老格式（「整份 xxx」）必须仍然解析得出路径 —— 盘上几十万条老残骸不能因此全判死。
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

console.log('\n── ① progressHint：读过哪些区间，说得清 ──');
{
  const { noteReadRange, progressHint, _clearAll } = await import('../src/read-track.mjs');
  _clearAll();
  const S = '__g1__', P = 'D:/tmp/x.txt', T = 9000;

  ok('没读过的文件 → 空串（不能凭空多说一句）', progressHint(S, P, T).text === '');

  noteReadRange(S, P, 0, 1000, T);
  const h1 = progressHint(S, P, T);
  ok('读了 0~1000 → 覆盖 1000 字', h1.covered === 1000, 'covered=' + h1.covered);
  ok('缺口是 1000~9000', h1.gaps.length === 1 && h1.gaps[0][0] === 1000 && h1.gaps[0][1] === T,
    JSON.stringify(h1.gaps));
  ok('提示里点名了缺口区间', h1.text.includes('1000~9000'), h1.text.slice(0, 120));

  /* 重叠合并：读第二遍同一段不许把覆盖算成 2000 */
  noteReadRange(S, P, 0, 1000, T);
  ok('同一段读两遍，覆盖不翻倍（重叠要合并）', progressHint(S, P, T).covered === 1000,
    'covered=' + progressHint(S, P, T).covered);

  /* 相连合并：1000~2000 紧接着 0~1000，应该合成 0~2000 */
  noteReadRange(S, P, 1000, 2000, T);
  const h2 = progressHint(S, P, T);
  ok('相接的两段合并成一段', h2.covered === 2000 && h2.gaps.length === 1, JSON.stringify(h2.gaps));

  /* 乱序：正是实测那串 offset 的样子 */
  _clearAll();
  for (const [a, b] of [[2100, 2800], [1000, 1600], [2800, 4300], [4300, 5500], [1600, 2850]]) {
    noteReadRange(S, P, a, b, T);
  }
  const h3 = progressHint(S, P, T);
  ok('乱序读也能正确合并（实测那串 offset）', h3.covered === 4500, 'covered=' + h3.covered);
  ok('乱序读后缺口只剩 0~1000 与 5500~9000',
    h3.gaps.length === 2 && h3.gaps[0][0] === 0 && h3.gaps[1][0] === 5500, JSON.stringify(h3.gaps));

  /* 读全 */
  noteReadRange(S, P, 0, T, T);
  const h4 = progressHint(S, P, T);
  ok('读全 → 明说「已经全部读过」', /已经全部读过/.test(h4.text), h4.text.slice(0, 80));
  ok('读全 → 不留缺口', h4.gaps.length === 0);
  ok('读全 → 明确劝「不用再读」', /不用再读/.test(h4.text));

  /* 文件变短了：旧区间不许算到总数之外 */
  _clearAll();
  noteReadRange(S, P, 0, 9000, T);
  const h5 = progressHint(S, P, 500, T);
  ok('文件被改短 → 覆盖按新总字数夹住，不超 100%', h5.covered <= 500, 'covered=' + h5.covered);

  /* 另一道防线：区间账要能随手撕掉 */
  const { forgetRanges } = await import('../src/read-track.mjs');
  forgetRanges(S);
  ok('forgetRanges 之后账清零', progressHint(S, P, T).text === '');
}

console.log('\n── ② read_file 真的把进度拼进页脚（源码 + 行为） ──');
{
  const tools = readFileSync(resolve(SRC, 'tools.mjs'), 'utf8');
  ok('tools.mjs 引入了 progressHint', /progressHint/.test(tools.split('\n').slice(0, 30).join('\n')));
  ok('read_file 返回值里拼了进度块', /_progBlock/.test(tools) && /progressHint\(_sid, path, page\.total/.test(tools));
  ok('有页眉就记区间（在 read_file 的 run 里，先记账再算提示）',
    /noteReadRange\(_sid, path, off, end/.test(tools));
  ok('记账在 progressHint 之前（否则第一页提示是空的）',
    tools.indexOf('noteReadRange(_sid, path, off, end') <
    tools.indexOf('progressHint(_sid, path, page.total'));

  /* 行为：走真实的 readFile 工具，确认返回里带进度语句 */
  const { _clearAll } = await import('../src/read-track.mjs');
  _clearAll();
  const fsp = await import('node:fs/promises');
  const os = await import('node:os');
  const jn = (await import('node:path')).join;
  const tmp = jn(os.tmpdir(), '_gate_prog_' + Date.now() + '.txt');
  await fsp.writeFile(tmp, 'A'.repeat(30000), 'utf8');
  try {
    const { runTool } = await import('../src/tools.mjs');
    const pick = (r) => (typeof r === 'string' ? r : String((r && (r.output ?? r.text ?? r.content)) || ''));
    if (typeof runTool === 'function') {
      const r1 = await runTool('read_file', { path: tmp, offset: 0, limit: 5000 }, '__gate_prog__');
      const t1 = pick(r1);
      ok('第一页：页脚写明「已读过 N%」以及缺口', /已经读过\s*\d+%/.test(t1), t1.slice(-260));
      const r2 = await runTool('read_file', { path: tmp, offset: 5000, limit: 5000 }, '__gate_prog__');
      const t2 = pick(r2);
      ok('第二页：进度往上走（说明记账生效了）', /已经读过\s*33%/.test(t2),
        (t2.match(/已经读过\s*\d+%/) || [''])[0]);
      ok('第二页的缺口只剩还没读的那段', /10000~30000/.test(t2));
    } else {
      console.log('  [--] 跳过运行断言：拿不到 runTool 导出');
    }
  } finally {
    await fsp.unlink(tmp).catch(() => {});
  }
}

console.log('\n── ③ 占位行：不许再教她回去读，但路径必须还在 ──');
{
  const cc = readFileSync(resolve(SRC, 'compact-core.mjs'), 'utf8');
  /* 只查 slimNote / slimNoteTail 这两个真正产标记的函数体 —— 注释里提到旧措辞是允许的 */
  const fnBody = (name) => {
    const at = cc.indexOf('function ' + name + '(');
    if (at < 0) return '';
    return cc.slice(at, at + 3000);
  };
  const n1 = fnBody('slimNote');
  const n2 = fnBody('slimNoteTail');
  ok('slimNote 里不再产出「要原文用 read_file 读它」', !/要原文用 read_file 读它'/.test(n1),
    (n1.match(/要原文用 read_file 读它/g) || []).slice(0, 1).join());
  ok('slimNoteTail 里不再产出「要原文用 read_file 读它」', !/要原文用 read_file 读它'/.test(n2));
  ok('但路径还在（存于 …）', /'，存于 ' \+ rel/.test(n1) && /'，存于 ' \+ rel/.test(n2));
  ok('死指针（原文已回收）不许写路径', /原文已回收/.test(n1));
}

console.log('\n── ④ 老格式必须仍然解析得出路径（几十万条老残骸不能全判死） ──');
{
  const cc = readFileSync(resolve(SRC, 'compact-core.mjs'), 'utf8');
  const at = cc.indexOf('function slimPointerPath(');
  const body = at >= 0 ? cc.slice(at, at + 2500) : '';
  ok('路径解析同时认「整份」与「存于」', /整份\(\?:在\)\?\|存于/.test(body),
    (body.match(/const m = .*exec\(seg\)/) || [''])[0]);
  ok('解析从 lastIndexOf(SLIM_MARK) 之后开始（躲开讲解文字）', /lastIndexOf\(SLIM_MARK\)/.test(body));
}

console.log('\n═══ ' + pass + ' 过 / ' + fail + ' 挂 ═══\n');
process.exit(fail ? 1 : 0);
