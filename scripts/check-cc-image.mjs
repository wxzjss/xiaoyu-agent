/**
 * 门禁：看图工具（read_image）对齐 Claude Code 的读图口径（1.1.42）。
 *
 * 守五件事：
 *   ① 相对路径按「这个会话的工作区」找（跟 read_file 一致），不再按 process.cwd()。
 *   ② 人话报错：不是图片（提示用 read_file）/ 目录 / 空文件 / 超过 12MB。
 *   ③ 正常图片返回 { text, images:[路径] }，图真的递进多模态通道。
 *   ④ 工具说明写清相对路径按工作区、大图自动缩、12MB 上限。
 *   ⑤ 源码层：readImage 里用了 workspaceFor。
 *
 * 跑法：node scripts/check-cc-image.mjs
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import './_isolate-env.mjs';
import { makeChecker } from './_harness_util.mjs';

const t = makeChecker('看图工具 read_image（路径/报错/多模态）');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');

const { runTool } = await import('../src/tools.mjs');
const ws = await import('../src/workspace.mjs');

const SID = '__gate_ccimg__';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

function errText(r) {
  if (!r) return '';
  if (typeof r === 'string') return r;
  if (r.ok === false) return String(r.error ?? r.output ?? r.message ?? JSON.stringify(r));
  return String(r.output ?? r.text ?? '');
}

console.log('\n── ① 相对路径按会话工作区 ──');
{
  const dir = ws.workspaceFor(SID);
  fs.writeFileSync(path.join(dir, 'rel.png'), PNG);
  const r = await runTool('read_image', { path: 'rel.png' }, SID);
  const out = (r && typeof r === 'object' && r.output !== undefined) ? r.output : r;
  t.ok('1a. 工作区里的相对路径能读到图（不是按 cwd 找）', !!(out && Array.isArray(out.images) && out.images.length === 1), JSON.stringify(out).slice(0, 160));
  t.ok('1b. 返回的路径指向工作区里那张', !!(out && out.images && path.resolve(out.images[0]) === path.resolve(dir, 'rel.png')), out && out.images && out.images[0]);

  fs.writeFileSync(path.join(dir, 'note.txt'), 'hello');
  const r2 = await runTool('read_image', { path: 'note.txt' }, SID);
  t.ok('1c. 不是图片 → 人话报错并提示用 read_file', /这不是图片/.test(errText(r2)) && /read_file/.test(errText(r2)), errText(r2).slice(0, 160));

  fs.mkdirSync(path.join(dir, 'sub'), { recursive: true });
  const r3 = await runTool('read_image', { path: 'sub' }, SID);
  t.ok('1d. 目录 → 明说这是目录并提示 list_dir', /这是目录/.test(errText(r3)) && /list_dir/.test(errText(r3)), errText(r3).slice(0, 160));

  fs.writeFileSync(path.join(dir, 'empty.png'), Buffer.alloc(0));
  const r4 = await runTool('read_image', { path: 'empty.png' }, SID);
  t.ok('1e. 0 字节空图 → 明说空文件', /0 字节/.test(errText(r4)), errText(r4).slice(0, 160));

  fs.writeFileSync(path.join(dir, 'huge.png'), Buffer.alloc(12 * 1024 * 1024 + 16, 1));
  const r5 = await runTool('read_image', { path: 'huge.png' }, SID);
  t.ok('1f. 超过 12MB → 明说太大先压', /图太大/.test(errText(r5)) && /12MB/.test(errText(r5)), errText(r5).slice(0, 160));

  const r6 = await runTool('read_image', { path: '' }, SID);
  t.ok('1g. 空路径 → 明说没给路径', /没给图片路径/.test(errText(r6)), errText(r6).slice(0, 160));
  /* 门禁自己在工作区里造了 12MB 的图，跑完清掉，别在主人工作区留垃圾 */
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}

console.log('\n── ② 工具说明与源码层 ──');
{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'borrowed-tools.mjs'), 'utf8');
  const defs = fs.readFileSync(path.join(ROOT, 'src', 'borrowed-tools-defs.mjs'), 'utf8');
  t.ok('2a. readImage 用 workspaceFor 解析相对路径', /workspaceFor\(currentSessionId\(\)\)/.test(src));
  t.ok('2b. 说明写了相对路径按工作区', defs.includes('相对路径按这个会话的工作区找'));
  t.ok('2c. 说明写了 12MB 上限', defs.includes('12MB'));
  t.ok('2d. 说明写了大图自动缩', defs.includes('大图会自动缩'));
}

t.done();
