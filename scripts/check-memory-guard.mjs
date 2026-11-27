/**
 * 【记忆闸门 · 单一真值源门禁】—— 2026-11-27
 *
 * 验什么：
 *   ① 路径判定（isMemoryBookPath）覆盖**分人设本子**（.state/my-memory/<哈希>.md）等全部分支；
 *   ② 命令判定（commandMentionsMemory）覆盖分人设目录，且不误伤日常命令；
 *   ③ tools.mjs 真的换成这一套（import + 三处委托），旧的散装正则不许回来。
 *
 * 为什么必须钉「分人设本子」：只读模式下它能被 write_file 整本覆盖 ——
 * 那是主人 2026-10-28 定下的「关掉记忆 = 只能看不能写」被绕过。
 */
import { readFileSync } from 'node:fs';
import { isMemoryBookPath, commandMentionsMemory } from '../src/harness/memory-paths.mjs';

let pass = 0, fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('[ok] ' + label); }
  else { fail++; console.log('[FAIL] ' + label + (extra ? '  → ' + extra : '')); }
};

const DATA = 'C:\\Users\\x\\AppData\\Roaming\\小鱼Agent\\data';
const p = (rel) => DATA + '\\' + rel.replace(/\//g, '\\');

/* ① 路径 */
ok(isMemoryBookPath(p('.state/my-memory.md'), DATA) === true, '默认本子 .state/my-memory.md');
ok(isMemoryBookPath(p('.state/my-memory/小鱼-1a2b.md'), DATA) === true, '分人设本子 .state/my-memory/<哈希>.md（本轮修的洞）');
ok(isMemoryBookPath(p('.state/my-memory/任意名字.md'), DATA) === true, '分人设目录下任何 .md 都算（名字形态不限）');
ok(isMemoryBookPath(p('.state/memory/smw123.md'), DATA) === true, '会话本子 .state/memory/<sid>.md');
ok(isMemoryBookPath(p('.state/whale-memory.md'), DATA) === true, '小鲸本子');
ok(isMemoryBookPath(p('.state/whale-memory-archive-1.md'), DATA) === true, '小鲸归档');
ok(isMemoryBookPath(p('.state/whale-reset-backup-2026/x.md'), DATA) === true, '整本备份目录');
ok(isMemoryBookPath('D:\\别的目录\\my-memory.md', DATA) === false, '数据根之外：不管（不误伤）');
ok(isMemoryBookPath(p('.state/sessions/s1.json'), DATA) === false, '会话文件不是记忆本');
ok(isMemoryBookPath(p('.state/plan/p1.json'), DATA) === false, '清单不是记忆本');
ok(isMemoryBookPath('', DATA) === false && isMemoryBookPath(p('.state/my-memory.md'), '') === false, '空入参不抛且判 false');
/* 语义选择：**只要 basename 叫 my-memory*.md 就按本子算**（任何层级）—— 宁可误杀，
 * 因为漏放的代价是本子被覆盖、而误杀的代价只是她换个路径。这条与旧代码的取舍一致。 */
ok(isMemoryBookPath(p('.state123/my-memory.md'), DATA) === true, '任何层级的 my-memory*.md 都算（宁可误杀）');
ok(isMemoryBookPath(DATA + '/.state/my-memory/a.md', DATA) === true, '正斜杠路径同样认');

/* ② 命令 */
ok(commandMentionsMemory("Set-Content -LiteralPath 'C:\\...\\my-memory.md' -Value x") === true, '命令提到 my-memory');
ok(commandMentionsMemory('Set-Content .state/my-memory/小鱼-1a2b.md -Value x') === true, '命令点到分人设目录（本轮修的洞）');
ok(commandMentionsMemory('Set-Content .state\\memory\\smw1.md -Value x') === true, '命令点到会话本子目录（反斜杠）');
ok(commandMentionsMemory('echo whale-memory > x') === true, '命令提到 whale-memory');
ok(commandMentionsMemory('rm -rf .state/whale-reset-backup-1') === true, '命令点到整本备份目录');
ok(commandMentionsMemory('echo hi') === false, '日常命令不误伤（echo hi）');
ok(commandMentionsMemory('git status --short') === false, '日常命令不误伤（git status）');
ok(commandMentionsMemory('') === false && commandMentionsMemory(null) === false, '空命令不抛');

/* ③ 接线：tools.mjs 必须用这一套，旧正则不许回来 */
const tools = readFileSync(new URL('../src/tools.mjs', import.meta.url), 'utf8');
ok(tools.includes("from './harness/memory-paths.mjs'"), 'tools.mjs 导入了单一真值源');
ok(tools.includes('isMemoryBookPath(abs, config.dataDir)'), '路径判定已委托（stateBlocked / isSessionMemoryBook）');
ok(tools.includes('commandMentionsMemory(s)'), '命令判定已委托');
ok(!tools.includes('my-memory.*\\.md/i.test(base)'), '旧的分装正则已删除（不许回来）');

console.log('');
console.log('──── 记忆闸门（单一真值源）：' + pass + ' 过 / ' + fail + ' 挂 ────');
process.exit(fail ? 1 : 0);
