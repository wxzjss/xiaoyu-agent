import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';

/**
 * 孤儿回收（mem-gc）守卫
 *
 * 这个模块**会删文件**，所以判据必须比只读模块严得多。
 * 全部用隔离数据目录真跑，不碰主人的真实 .state。
 *
 * 核心要钉住的四件事：
 *   ① 活着的会话，一个字都不许动（哪怕它很旧）
 *   ② 回收站里的会话也算活着（还能还原）
 *   ③ memory/ 目录绝不碰（哪怕里面全是孤儿）—— 硬约束
 *   ④ 打包类真的能还原（解 gz 出来内容是原样）
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');

let pass = 0;
let fail = 0;
const bad = [];
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name + (detail ? ' —— ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' —— ' + detail : '')); }
}
function note(s) { console.log('    · ' + s); }

/* ── 起一个隔离数据目录 ────────────────────────────────── */
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-gc-'));
process.env.MINI_AGENT_DATA = DIR;
const S = (...p) => path.join(DIR, '.state', ...p);

function w(rel, text) {
  const fp = S(rel);
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  fs.writeFileSync(fp, text, 'utf8');
  return fp;
}
function mkSession(id) {
  fs.mkdirSync(S('sessions'), { recursive: true });
  fs.writeFileSync(S('sessions', id + '.json'), JSON.stringify({ id, messages: [] }), 'utf8');
}
/** 把文件时间调到 days 天前 */
function age(fp, days) {
  const t = (Date.now() - days * 86400000) / 1000;
  fs.utimesSync(fp, t, t);
}

console.log('一、准备一个隔离场景');
{
  /* 活着的会话 liveA（很旧，但不能动）+ 回收站里的 trashB */
  mkSession('liveA');
  fs.mkdirSync(S('sessions', '.trash'), { recursive: true });
  fs.writeFileSync(S('sessions', '.trash', 'trashB.json'), '{}', 'utf8');

  /* 各种孤儿，全部弄成 30 天前 */
  const t1 = w('chronicle/docs/orphanOld.jsonl', '{"i":0}\n{"i":1}\n');
  const t2 = w('folded/orphanOld.md', '# 旧存档内容');
  const t3 = w('selfnote/orphanOld.txt', '【压缩记忆·存档1】\n正文');
  age(t1, 30); age(t2, 30); age(t3, 30);

  /* 活着的会话，同样很旧 —— 关键反例 */
  const a1 = w('chronicle/docs/liveA.jsonl', '{"i":0}\n');
  const a2 = w('folded/liveA.md', '# 活着的');
  const a3 = w('selfnote/liveA.txt', '活着的笔记');
  age(a1, 30); age(a2, 30); age(a3, 30);

  /* 回收站里的会话，也很旧 —— 关键反例 */
  const b1 = w('chronicle/docs/trashB.jsonl', '{"i":0}\n');
  age(b1, 30);

  /* memory/ 里全是孤儿 —— 硬约束反例 */
  const m1 = w('memory/orphanOld.md', '# 记忆本，绝不许动');
  age(m1, 365);

  /* slim / tool-out 的目录形态 */
  const d1 = S('slim', 'orphanOld');
  fs.mkdirSync(d1, { recursive: true });
  fs.writeFileSync(path.join(d1, 'a.txt'), 'x'.repeat(500), 'utf8');
  age(path.join(d1, 'a.txt'), 30);
  age(d1, 30);

  /* 索引伴生文件（不能当孤儿删） */
  w('chronicle/docs/manifest.json', '{"v":1}');
  fs.mkdirSync(S('chronicle/docs/index'), { recursive: true });
  fs.writeFileSync(S('chronicle/docs/index', 'a.idx'), 'idx', 'utf8');

  /* 测试残留（今天的，不等 14 天） */
  const p1 = w('selfnote/__probe_abc.txt', 'probe');

  ok('场景搭好了', fs.existsSync(t1) && fs.existsSync(a1), '');
  note('孤儿 3 个 / 活会话 3 个 / 回收站 1 个 / memory 1 个 / 测试残留 1 个');
}

console.log('\n二、扫描：该收的和不该收的');
const gc = await import(pathToFileURL(path.join(ROOT, 'src', 'mem-gc.mjs')).href);
{
  const r = gc.scanGc({ days: 14 });
  const names = r.items.map((x) => x.name);

  ok('认出了旧孤儿（chronicle）', names.includes('orphanOld.jsonl'));
  ok('认出了旧孤儿（folded）', names.includes('orphanOld.md'));
  ok('认出了旧孤儿（selfnote）', names.includes('orphanOld.txt'));
  ok('认出了 slim 的孤儿目录', r.items.some((x) => x.kind === 'slim' && x.isDir && x.name === 'orphanOld'));

  ok('【关键】活会话的 chronicle 没被当成孤儿', !names.includes('liveA.jsonl'));
  ok('【关键】活会话的 folded 没被当成孤儿', !names.includes('liveA.md'));
  ok('【关键】活会话的 selfnote 没被当成孤儿', !names.includes('liveA.txt'));
  ok('【关键】回收站里的会话也算活着', !names.includes('trashB.jsonl'));

  ok('【硬约束】memory/ 里的东西一个都没进清单',
    !r.items.some((x) => String(x.kind).startsWith('memory') || String(x.path).includes('memory')));
  ok('【硬约束】NEVER_TOUCH 里写着 memory', gc.NEVER_TOUCH.includes('memory'));

  ok('索引伴生文件没被当成孤儿', !names.includes('manifest.json'));
  ok('index 目录没被当成孤儿', !r.items.some((x) => x.name === 'index'));

  ok('测试残留不等 14 天就收', names.includes('__probe_abc.txt'));
  ok('统计里区分出测试残留', r.testN >= 1, 'testN=' + r.testN);
}

console.log('\n三、真跑回收：文件真的走了，但能还原');
{
  const before = fs.readFileSync(S('folded/orphanOld.md'), 'utf8');
  const r = gc.runGc({ days: 14 });

  ok('chronicle 孤儿被收走', !fs.existsSync(S('chronicle/docs/orphanOld.jsonl')));
  ok('folded 孤儿被收走', !fs.existsSync(S('folded/orphanOld.md')));
  ok('selfnote 孤儿被收走', !fs.existsSync(S('selfnote/orphanOld.txt')));
  ok('slim 孤儿目录被删', !fs.existsSync(S('slim/orphanOld')));

  ok('【关键】活会话的档案还在', fs.existsSync(S('chronicle/docs/liveA.jsonl')) && fs.existsSync(S('folded/liveA.md')));
  ok('【关键】回收站会话的档案还在', fs.existsSync(S('chronicle/docs/trashB.jsonl')));
  ok('【硬约束】memory/ 一个字没动', fs.existsSync(S('memory/orphanOld.md')));
  ok('索引伴生文件还在', fs.existsSync(S('chronicle/docs/manifest.json')) && fs.existsSync(S('chronicle/docs/index/a.idx')));

  /* 还原验证：包里能捞出原文 */
  const zlib = await import('node:zlib');
  const gz = (r.files || []).find((f) => String(f).includes('folded'));
  ok('folded 的包生成了', !!gz, r.files.join(', '));
  if (gz && fs.existsSync(gz)) {
    const raw = zlib.gunzipSync(fs.readFileSync(gz)).toString('utf8');
    const rec = raw.split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const hit = rec.find((x) => x.name === 'orphanOld.md');
    ok('从 .gz 里能捞回原文（逐字一致）', hit && hit.text === before,
      hit ? JSON.stringify(hit.text.slice(0, 20)) : '没找到');
  }

  ok('回收真的释放了空间', r.freed > 0, (r.freed / 1024).toFixed(1) + 'KB');
}

console.log('\n四、dryRun 不动手');
{
  const f = w('folded/dryProbe.md', 'dry');
  age(f, 30);
  const r = gc.runGc({ days: 14, dryRun: true });
  ok('dryRun 说会收', r.total >= 1);
  ok('dryRun 之后文件还在', fs.existsSync(f));
  ok('dryRun 标了 dryRun: true', r.dryRun === true);
  fs.unlinkSync(f);
}

console.log('\n五、重复跑不覆盖（跟 mem-rotate 那个教训一致）');
{
  for (let i = 0; i < 3; i++) {
    const f = w('folded/dup' + i + '.md', 'v' + i);
    age(f, 30);
    gc.runGc({ days: 14 });
  }
  const packedDir = S('_gc', 'folded');
  const packs = fs.existsSync(packedDir) ? fs.readdirSync(packedDir) : [];
  ok('同一天跑三次 → 三个包，各自独立', packs.length >= 3, packs.join(', '));
  const zlib = await import('node:zlib');
  const texts = packs.map((p) => {
    try { return zlib.gunzipSync(fs.readFileSync(path.join(packedDir, p))).toString('utf8'); } catch { return ''; }
  });
  const got = ['v0', 'v1', 'v2'].filter((v) => texts.some((t) => t.includes('"text":"' + v + '"')));
  ok('三份内容一份都没丢', got.length === 3, '捞到 ' + got.join(','));
}

console.log('\n六、源码层面的硬约束（防止以后有人改坏）');
{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'mem-gc.mjs'), 'utf8');
  ok('KINDS 表里没有 memory 目录', !/rel:\s*'memory'/.test(src));
  ok('NEVER_TOUCH 导出且包含 memory', /export const NEVER_TOUCH[\s\S]{0,80}'memory'/.test(src));
  ok('打包成功才删（先 rename 再 unlink）', /renameSync\(tmp, outPath\)[\s\S]{0,300}unlinkSync/.test(src));
  ok('有 days 保护期', /days = 14/.test(src));
  ok('有 maxFiles 限流', /maxFiles/.test(src));
}

console.log('\n' + (fail ? '✗ ' + fail + ' 项没过' : '✓ 全部通过') + '（' + pass + ' 过 / ' + fail + ' 挂）');
if (bad.length) { console.log('\n没过的是：'); bad.forEach((b) => console.log('  · ' + b)); }

/* 清场 */
try { fs.rmSync(DIR, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);
