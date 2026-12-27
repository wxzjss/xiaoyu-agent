/**
 * 门禁：Claude Code 用户级记忆 ~/.claude/CLAUDE.md（1.1.43）。
 *
 * 守五件事：
 *   ① 没有文件 → 空串（不注水，不影响既有缓存断言）。
 *   ② 有文件 → 带标题拼出内容；CRLF 归一；BOM 剥掉。
 *   ③ 超长截到 8000 字并留话；空文件 → 空串；CLAUDE_USER_MEMORY=0 可关。
 *   ④ contextMessage 里：有它时排在【项目说明】之后、【会话记忆本】之前、【现在】之前。
 *   ⑤ 源码层：claude-memory.mjs 默认路径就是 ~/.claude/CLAUDE.md。
 *
 * 跑法：node scripts/check-claude-memory.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const t = makeChecker('Claude Code 用户级记忆（~/.claude/CLAUDE.md）');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');

const M = await import('../src/claude-memory.mjs');
const agent = await import('../src/agent.mjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-ccmem-'));
const f = path.join(dir, 'CLAUDE.md');
const prev = process.env.CLAUDE_USER_MEMORY_PATH;
const prevOff = process.env.CLAUDE_USER_MEMORY;

console.log('\n── ① 空/缺失 ──');
{
  process.env.CLAUDE_USER_MEMORY_PATH = path.join(dir, 'nope.md');
  t.ok('1a. 文件不存在 → 空串', M.claudeMemoryBlock() === '');

  fs.writeFileSync(f, '', 'utf8');
  process.env.CLAUDE_USER_MEMORY_PATH = f;
  t.ok('1b. 空文件 → 空串', M.claudeMemoryBlock() === '');

  fs.writeFileSync(f, '   \n\n  ', 'utf8');
  t.ok('1c. 只有空白 → 空串', M.claudeMemoryBlock() === '');
}

console.log('\n── ② 正常内容 ──');
{
  process.env.CLAUDE_USER_MEMORY_PATH = f;
  fs.writeFileSync(f, '\uFEFF第一行\r\n第二行\r\n', 'utf8');
  const b = M.claudeMemoryBlock();
  t.ok('2a. 带标题「我的全局约定」', b.startsWith(M.CLAUDE_USER_MEMORY_TITLE));
  t.ok('2b. CRLF 归一成 LF、BOM 剥掉', b.includes('第一行\n第二行') && !b.includes('\r') && !b.includes('\uFEFF'));
  t.ok('2c. 标题提到 ~/.claude/CLAUDE.md', b.includes('~/.claude/CLAUDE.md'));

  const longF = 'x'.repeat(M.CLAUDE_USER_MEMORY_MAX + 500);
  fs.writeFileSync(f, longF, 'utf8');
  const bl = M.claudeMemoryBlock();
  t.ok('2d. 超长截到 8000 字并留话', bl.includes('没放进来') && bl.length < M.CLAUDE_USER_MEMORY_MAX + 200);

  fs.writeFileSync(f, '约定：说话简短', 'utf8');
  process.env.CLAUDE_USER_MEMORY = '0';
  t.ok('2e. CLAUDE_USER_MEMORY=0 可关', M.claudeMemoryBlock() === '');
  delete process.env.CLAUDE_USER_MEMORY;
}

console.log('\n── ③ contextMessage 位置 ──');
{
  process.env.CLAUDE_USER_MEMORY_PATH = f;
  const K = '__gate_ccmem__';
  const ctx = agent.contextMessage(K, {});
  t.ok('3a. 开着时 contextMessage 出现全局约定块', ctx.includes(M.CLAUDE_USER_MEMORY_TITLE));
  const atU = ctx.indexOf(M.CLAUDE_USER_MEMORY_TITLE);
  const atNow = ctx.indexOf('【现在】');
  t.ok('3b. 排在【现在】之前', atU >= 0 && atNow > atU, '约定 ' + atU + ' / 现在 ' + atNow);
  const atMem = ctx.indexOf('【会话记忆本】');
  if (atMem >= 0) t.ok('3c. 排在会话记忆本之前', atU < atMem, '约定 ' + atU + ' / 记忆本 ' + atMem);
  else t.skip('3c. 排在会话记忆本之前', '本会话还没记忆本块');

  /* 关掉后 contextMessage 里不出现，且稳定区不受影响 */
  process.env.CLAUDE_USER_MEMORY = '0';
  const ctxOff = agent.contextMessage(K, {});
  t.ok('3d. 关掉后不出现', !ctxOff.includes(M.CLAUDE_USER_MEMORY_TITLE));
  delete process.env.CLAUDE_USER_MEMORY;
}

console.log('\n── ④ 源码层 ──');
{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'claude-memory.mjs'), 'utf8');
  const ag = fs.readFileSync(path.join(ROOT, 'src', 'agent.mjs'), 'utf8');
  t.ok('4a. 默认路径是 ~/.claude/CLAUDE.md', /join\(homedir\(\), '\.claude', 'CLAUDE\.md'\)/.test(src));
  t.ok('4b. agent.mjs 接了 claudeMemoryBlock', /claudeMemoryBlock\(\)/.test(ag) && /_umem/.test(ag));
  t.ok('4c. 有环境变量可关', src.includes('CLAUDE_USER_MEMORY'));
}

if (prev === undefined) delete process.env.CLAUDE_USER_MEMORY_PATH; else process.env.CLAUDE_USER_MEMORY_PATH = prev;
if (prevOff === undefined) delete process.env.CLAUDE_USER_MEMORY; else process.env.CLAUDE_USER_MEMORY = prevOff;
try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
t.done();
