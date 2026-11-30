#!/usr/bin/env node
/**
 * 门禁：注入给模型的记忆本必须有字数上限，且两种身份走同一套闸。
 *
 * 【这条门禁在防什么 —— 2026-11-27 第四轮严检抓到的 P0-5】
 *
 * `src/agent.mjs:397` 原来是：
 *     memory = __mine ? (readMemoryFor(__mine) || '') : memoryText();
 *
 * 内置身份走 `memoryText()` → 过 `composeMemory()`：22 条注入上限、
 * `MAX_CHARS(12000)` 字数上限、横幅、路径、`memory_search` 提示、关着降级。
 * 自建身份走 `readMemoryFor()` → **`readTextNoBom(f)` 原样返回**，上面六样全无。
 *
 * 实测一份 44799 字节的本子：自建身份注入 44799 字节（≈3 万 token），
 * 内置身份同一份只注入 125 字。**同一条产品里，换个身份就把上下文预算的闸全拆了。**
 *
 * 而记忆本是**只增不减**的（固定区永久保留、滚动 80 条、归档只增），
 * 所以这条路径的注入长度只会一年比一年大 —— 这正是主人要我严检的
 * 「上下文内容系统」里最危险的那种：不是压缩算法有问题，是注入端有个无上限入口。
 *
 * 【为什么主断言盯"注入长度"，不盯"代码里有没有调 composeMemory"】
 * 调了也可以调错（传错文件、传了又拼一遍原文）。长度是唯一不会骗人的东西。
 */
import { mkdirSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const TMP = join(ROOT, '.tmp-gate-mem-inject');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });
process.env.MINI_AGENT_DATA = TMP;

let pass = 0;
let fail = 0;
const t = {
  ok(cond, msg, detail) {
    if (cond) { pass += 1; console.log('  ✓ ' + msg); }
    else { fail += 1; console.log('  ✗ ' + msg + (detail ? '  ← ' + detail : '')); }
  },
};

const url = (p) => pathToFileURL(p).href;
const { config } = await import(url(join(ROOT, 'src/config.mjs')));

// ---------------------------------------------------------------- 0 隔离自检
const isolated = String(config.dataDir).replace(/\\/g, '/').toLowerCase().includes('.tmp-gate-mem-inject');
console.log('\n[隔离] dataDir =', config.dataDir);
if (!isolated) { console.error('!! 隔离没生效'); process.exit(2); }
console.log('[隔离] ✓');

const mem = await import(url(join(ROOT, 'src/my-memory.mjs')));

/* 【2026-11-30 修·这里原来写死 C:/Users/35453/…】
 *
 * 这条断言是**防护**，不是危害：它在验「跑完这一堆之后，主人真实的
 * my-memory.md 一个字节都没变」。所以绝对不能删掉。
 *
 * 但写死路径有两个毛病：换台机器/换个用户 → existsSync 假 → 两个值都 -1，
 * 断言恒真、防护变成摆设；而且 check-test-isolation 也会把它记成「读主人真实目录」。
 *
 * 改法：从 config 现拿。这里的 config 是**主工程**的 config（本脚本已先自检
 * 过隔离生效，dataDir 指向临时目录 —— 但我们要的是**真实**那一份）。
 * 真实入口只有 `XIAOYU_REAL_DATA` 这一个来源，没有就跳过这条断言（不装绿）。 */
const REAL = process.env.XIAOYU_REAL_DATA || '';
const realFile = REAL ? join(REAL, '.state', 'my-memory.md') : '';
const realMtime = realFile && existsSync(realFile) ? readFileSync(realFile, 'utf8').length : -1;

// ---------------------------------------------------------------- 1 造一份大本子
console.log('\n【一】造一份 40KB+ 的自建身份本子');
const WHO = { id: 'gate-custom-1', name: '门禁测试智能体' };
const whoFile = mem.memoryFileFor(WHO);
mkdirSync(join(config.dataDir, '.state', 'my-memory'), { recursive: true });

const BIG = [
  '# 小鱼的记忆',
  '',
  '> 我自己攒的东西。每次开口前先看这里；别把寒暄塞进来。',
  '',
  '# 固定记忆（永久保留，定期合并去重）',
  '',
  Array.from({ length: 400 }, (_, i) => '- 固定事实 ' + i + ' ' + 'x'.repeat(80)).join('\n'),
  '',
  '# 滚动摘要（最多 80 条，满了最旧的滚出去归档）',
  '',
  Array.from({ length: 80 }, (_, i) =>
    '- R' + String(i + 1).padStart(4, '0') + ' [2026-11-01 10:00] 摘要：滚动 ' + i + ' ' + 'y'.repeat(60)).join('\n'),
  '',
  '# 最近详细区（最近 5 轮写细一点，不占上面的名额）',
  '',
  '- R0080 [2026-11-01 10:00] 细节 ' + 'z'.repeat(200),
  '',
  '# 归档索引',
  '',
  '',
].join('\n');
writeFileSync(whoFile, BIG, 'utf8');
t.ok(BIG.length > 40000, '① 前提：造的本子确实够大（>40KB）', BIG.length + ' 字节');

// ---------------------------------------------------------------- 2 核心：字数上限
console.log('\n【二】核心断言：自建身份注入必须有字数上限');
const viaCustom = mem.memoryText(WHO);
const viaBuiltin = mem.memoryText();

t.ok(viaCustom.length > 0, '② 自建身份确实拿到了内容（不是空串）', '长度 ' + viaCustom.length);
t.ok(viaCustom.length < BIG.length / 2,
  '③ ★自建身份注入必须大幅小于原始文件（不许原样塞进去）',
  BIG.length + ' → ' + viaCustom.length);
t.ok(viaCustom.length <= mem.MAX_CHARS + 800,
  '④ ★自建身份注入不超过 MAX_CHARS(' + mem.MAX_CHARS + ') 量级',
  '实际 ' + viaCustom.length);
t.ok(viaCustom.length !== BIG.length,
  '⑤ 不许与原始文件逐字节相同', '相同 = 原样注入');

// ---------------------------------------------------------------- 3 两种身份结构一致
console.log('\n【三】两种身份要过同一套闸');
t.ok(viaCustom.includes('【我的记忆本】'), '⑥ 自建身份也要有【我的记忆本】横幅');
t.ok(/文件：/.test(viaCustom), '⑦ 自建身份也要报出本子路径（她才知道往哪写）');
t.ok(viaCustom.includes('memory_search'), '⑧ 自建身份也要有「更早的用 memory_search 查」提示');
t.ok(/只给最近 \d+ 条/.test(viaCustom), '⑨ 自建身份也要有注入条数横幅（截断要让她知道）');
t.ok(viaCustom.includes('归档索引'), '⑩ 自建身份也要带上归档索引段');

t.ok(viaCustom.includes('【我的记忆本】') === viaBuiltin.includes('【我的记忆本】'),
  '⑪ 横幅：两种身份一致');
t.ok(/文件：/.test(viaCustom) === /文件：/.test(viaBuiltin), '⑫ 路径行：两种身份一致');
/**
 * 【这条原来写成 `viaCustom.includes(x) === viaBuiltin.includes(x)` —— 假红】
 *
 * 「两种身份结构一致」的意思是**都过同一套 composeMemory、都带同样的区段**，
 * 不是"两本的归档索引段同时有或同时没有" —— 那取决于两本各自的内容，
 * 跟走的是哪条路无关。
 *
 * 但也不能简单判"两个都包含归档索引"：**空本子走的是「还是空的」那条短分支**，
 * 本来就不带任何区段（内置那本此刻就是空的）。所以第二次改还是假红。
 *
 * 真正该判的是：**给两边喂同样内容的非空本子时，注入结果的区段结构必须一致**。
 * 用子进程另开一个干净目录，造两本内容一模一样的本子（一本给内置、一本给自建），
 * 再比它们注入出来的区段标题集合。
 */
let sameStructure = null;
try {
  const TMP2 = join(ROOT, '.tmp-gate-mem-inject-same');
  rmSync(TMP2, { recursive: true, force: true });
  mkdirSync(TMP2, { recursive: true });
  const subScript3 = `
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const ROOT = ${JSON.stringify(ROOT)};
const TMP = ${JSON.stringify(TMP2)};
process.env.MINI_AGENT_DATA = TMP;
const mem = await import(pathToFileURL(join(ROOT, 'src/my-memory.mjs')).href);
/** 同一份内容，写进两本 */
const SAME = [
  '# 小鱼的记忆',
  '',
  '# 固定记忆（永久保留，定期合并去重）',
  '',
  '- 2026-11-01 固定事实一条',
  '',
  '# 滚动摘要（最多 80 条，满了最旧的滚出去归档）',
  '',
  Array.from({ length: 30 }, (_, i) =>
    '- R' + String(i + 1).padStart(4, '0') + ' [2026-11-01 10:00] 摘要：第 ' + i + ' 条').join('\\n'),
  '',
  '# 最近详细区（最近 5 轮写细一点，不占上面的名额）',
  '',
  '- R0030 [2026-11-01 10:00] 细节一条',
  '',
  '# 归档索引',
  '',
  '- /x/2026-10-01.md（12 条）',
  '',
].join('\\n');
const builtinFile = join(TMP, '.state', 'my-memory.md');
/** 【别猜文件名】memoryFileFor 会加个哈希后缀（same-one-wh1hmn.md），
 *  第一版手写 'same-one.md' 导致自建那本根本没被写入 → 注入出空串 → 假红。
 *  直接问函数要路径。 */
const WHO_SAME = { id: 'same-custom', name: 'same-one' };
const customFile = mem.memoryFileFor(WHO_SAME);
mkdirSync(join(TMP, '.state', 'my-memory'), { recursive: true });
writeFileSync(builtinFile, SAME, 'utf8');
writeFileSync(customFile, SAME, 'utf8');
const a = mem.memoryText();
const b = mem.memoryText(WHO_SAME);
/** 只比区段标题，不比路径行和内容 */
const zones = (x) => (x.match(/^# .+$/gm) || []).join('|');
console.log(JSON.stringify({
  aLen: a.length, bLen: b.length,
  aZones: zones(a), bZones: zones(b),
  aHasBanner: a.includes('【我的记忆本】'), bHasBanner: b.includes('【我的记忆本】'),
}));
`;
  const out3 = execFileSync(process.execPath, ['--input-type=module', '-e', subScript3],
    { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
  const r3 = JSON.parse(String(out3).trim().split('\n').pop());
  sameStructure = r3;
  t.ok(r3.aZones === r3.bZones && r3.aZones.length > 0,
    '⑬ 同一份内容喂给两种身份，注入的区段结构必须一致',
    '内置=[' + r3.aZones + '] 自建=[' + r3.bZones + ']');
  t.ok(r3.aHasBanner && r3.bHasBanner, '⑬b 两边都带横幅');
  t.ok(Math.abs(r3.aLen - r3.bLen) <= 120,
    '⑬c 同样内容注入出来的长度要接近（差 ≤120 字，只差路径行长）',
    r3.aLen + ' vs ' + r3.bLen);
  rmSync(TMP2, { recursive: true, force: true });
} catch (e) {
  t.ok(false, '⑬ 同结构对比的子进程没跑起来', String((e && e.message) || e).slice(0, 150));
}

// ---------------------------------------------------------------- 4 关掉记忆要降级
console.log('\n【四】关掉长期记忆时，自建身份也必须降级成「只读」');
const featFile = join(config.dataDir, '.state', 'features.json');
let offCustom = '';
try {
  mkdirSync(join(config.dataDir, '.state'), { recursive: true });
  writeFileSync(featFile, JSON.stringify({ memory: false, schema: 5 }), 'utf8');
  /* features.mjs 有缓存，得让缓存失效 —— 用子进程最稳，不受本进程缓存影响 */
  const subScript = `
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const ROOT = ${JSON.stringify(ROOT)};
process.env.MINI_AGENT_DATA = ${JSON.stringify(TMP)};
const mem = await import(pathToFileURL(join(ROOT, 'src/my-memory.mjs')).href);
const t = mem.memoryText(${JSON.stringify(WHO)});
console.log(JSON.stringify({ len: t.length, hasWarn: t.includes('只能看'), hasBanner: t.includes('【我的记忆本】'), tail: t.slice(-60) }));
`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', subScript],
    { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
  const r = JSON.parse(String(out).trim().split('\n').pop());
  offCustom = r.tail;
  t.ok(r.hasWarn, '⑭ ★关着时自建身份也要说「只能看，不能写」', 'tail=' + r.tail);
  t.ok(r.hasBanner, '⑮ 关着时横幅还在（不是整个字都不给）');
} catch (e) {
  t.ok(false, '⑭ 子进程没跑起来', String((e && e.message) || e).slice(0, 150));
} finally {
  try { rmSync(featFile, { force: true }); } catch {}
}

// ---------------------------------------------------------------- 5 空本子也要能建
console.log('\n【五】全新的自建身份：空本子要提示、且文件要真建出来');
const WHO2 = { id: 'gate-custom-2', name: '全新智能体' };
const f2 = mem.memoryFileFor(WHO2);
rmSync(f2, { force: true });
const emptyText = mem.memoryText(WHO2);
t.ok(emptyText.includes('还是空的'), '⑯ 空本子要明确说「还是空的」', emptyText.slice(0, 60));
t.ok(existsSync(f2), '⑰ 而且真的把文件建出来了（不然她连往哪写都不知道）');
t.ok(/文件：/.test(emptyText), '⑱ 空本子也要给路径');

// ---------------------------------------------------------------- 6 老行为不能被改坏
console.log('\n【六】内置身份（不传 who）的行为必须一个字不变');
const dflt = mem.memoryText();
t.ok(typeof dflt === 'string' && dflt.length > 0, '⑲ memoryText() 照常返回内容', '长度 ' + dflt.length);
t.ok(dflt.includes('【我的记忆本】'), '⑳ 内置横幅照旧');
t.ok(/文件：/.test(dflt), '㉑ 内置路径照旧');

// ---------------------------------------------------------------- 7 真实目录没被碰
console.log('\n【七】真实数据目录必须毫发无伤');
if (!realFile || realMtime < 0) {
  console.log('  （没有 XIAOYU_REAL_DATA 或真实 my-memory.md，跳过 —— 不装绿）');
} else {
  const realNow = existsSync(realFile) ? readFileSync(realFile, 'utf8').length : -1;
  t.ok(realMtime === realNow, '㉒ 真实 my-memory.md 没被改过', realMtime + ' → ' + realNow);
}

rmSync(TMP, { recursive: true, force: true });

console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败（共 ' + (pass + fail) + ' 条）\n');
process.exit(fail === 0 ? 0 : 1);
