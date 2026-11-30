import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

/**
 * check-forget-presence.mjs —— 【小鱼/小鲸的开关，删会话时要真能抹掉那一格】
 *
 * 2026-11-30 量出来的病：
 *   `.state/fish-on.json`  3970 个键，**3926 个指向已删的会话（98.9%）**
 *   `.state/whale-on.json` 4831 个键，**4784 个指向已删的会话（99.0%）**
 *   两张表都只增不减 —— 全库没有一处「删会话时顺手清它」。
 *
 * 危害不在体积（两张表加起来 240KB），在**串账**：表以 sessionId 为键，
 * 一旦 id 被复用（恢复会话 / 导入导出 / 手工改 json 都可能），
 * 残留的一格就会落到新会话头上 —— 小鱼被意外静音、或者小鲸没被邀请却自己冒出来。
 *
 * 三条红线（这个门禁真正防的东西）：
 *   ① `forgetFishSession` / `forgetWhaleSession` 必须真的能抹掉**指定的那一格**
 *   ② **绝不许误伤旁边的格** —— 这是最容易写错的地方（浅拷贝漏一次就全清）
 *   ③ 抹掉之后要回到**各自的默认值**：小鱼默认「在」、小鲸默认「不在」，
 *      两者相反，写反了她就再也不说话了
 *
 * 另加两条与环境有关的：
 *   ④ 隔离自证：造的数据绝不能落进主人真实数据目录（MEMORY 第 8 条血案）
 *   ⑤ 原子写：写盘走 tmp + rename，中途被杀不许留半截 JSON
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');

let pass = 0;
let fail = 0;
const bad = [];
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log('  ✓ ' + name + (detail ? '  （' + detail + '）' : '')); }
  else { fail++; bad.push(name + (detail ? ' —— ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' —— ' + detail : '')); }
}

/* ── ⓪ 先验隔离真的生效，再往下跑 ── */
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'check-forget-'));
process.env.MINI_AGENT_DATA = TMP;

/**
 * 真名是 MINI_AGENT_DATA；XIAOYU_DATA_DIR 只是兼容别名（用它会刷警告，且哪天被删就污染真实目录）。
 * 这里先断言我们设的那个开关**真的被 config 认了**，不认就当场停 —— 不许带着「以为隔离了」往下跑。
 */
const { config } = await import('file://' + path.join(ROOT, 'src', 'config.mjs').replace(/\\/g, '/'));
const isolated = path.resolve(config.dataDir) === path.resolve(TMP);
console.log('\n── ⓪ 隔离自证 ──');
ok('⓪config.dataDir 指向临时目录（MINI_AGENT_DATA 生效）', isolated, config.dataDir);
if (!isolated) {
  console.log('  !!! 隔离没生效，立刻停机：再往下跑就会往主人真实目录写垃圾 !!!');
  fs.rmSync(TMP, { recursive: true, force: true });
  process.exit(2);
}

/** 真实目录里这两个文件的内容指纹，跑完要一模一样 */
const REAL_STATE = path.join(process.env.APPDATA || '', '小鱼Agent', 'data', '.state');
function fingerprint(file) {
  try { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); } catch { return 'MISSING'; }
}
const realFishBefore = fingerprint(path.join(REAL_STATE, 'fish-on.json'));
const realWhaleBefore = fingerprint(path.join(REAL_STATE, 'whale-on.json'));

const F = await import('file://' + path.join(ROOT, 'src', 'fish-presence.mjs').replace(/\\/g, '/'));
const W = await import('file://' + path.join(ROOT, 'src', 'whale-presence.mjs').replace(/\\/g, '/'));

const need = [
  ['fish-presence.mjs', 'forgetFishSession', F.forgetFishSession],
  ['fish-presence.mjs', 'setFishOn', F.setFishOn],
  ['fish-presence.mjs', 'fishOn', F.fishOn],
  ['whale-presence.mjs', 'forgetWhaleSession', W.forgetWhaleSession],
  ['whale-presence.mjs', 'setWhaleOn', W.setWhaleOn],
  ['whale-presence.mjs', 'whaleOn', W.whaleOn],
];
console.log('\n── ① 接口都在 ──');
for (const [file, name, fn] of need) ok('①' + file + ' 导出 ' + name, typeof fn === 'function');

/* ── ② 小鱼：抹一格、不误伤、回默认「在」 ── */
console.log('\n── ② 小鱼开关 ──');
F.setFishOn('sA', false);
F.setFishOn('sB', true);
F.setFishOn('sC', false);
ok('②三格写进去', F.fishOn('sA') === false && F.fishOn('sB') === true && F.fishOn('sC') === false);
ok('②没设过的会话仍是默认「在」', F.fishOn('sZ') === true);
ok('②forget 已设过的格返回 true', F.forgetFishSession('sA') === true);
ok('②抹掉后回到默认「在」', F.fishOn('sA') === true,
  F.fishOn('sA') === true ? '' : '回到「不在」了 —— 主人会觉得她突然不理人');
ok('②旁边的 sB 没被误伤（还是 true）', F.fishOn('sB') === true);
ok('②旁边的 sC 没被误伤（还是 false）', F.fishOn('sC') === false);
ok('②forget 一个不存在的格返回 false', F.forgetFishSession('nope') === false);
ok('②forget 空 id 返回 false（不许把整张表清了）', F.forgetFishSession('') === false);
{
  const t = JSON.parse(fs.readFileSync(path.join(TMP, '.state', 'fish-on.json'), 'utf8'));
  ok('②盘上 sA 那一格真的没了', !Object.prototype.hasOwnProperty.call(t.on, 'sA'));
  ok('②盘上 sB/sC 还在且值没变', t.on.sB === true && t.on.sC === false);
  ok('②文件格式还是 schemaVersion 2', t.schemaVersion === 2);
}

/* ── ③ 小鲸：抹一格、不误伤、回默认「不在」（跟小鱼相反） ── */
console.log('\n── ③ 小鲸开关 ──');
W.setWhaleOn('sA', true);
W.setWhaleOn('sB', false);
W.setWhaleOn('sC', true);
ok('③三格写进去', W.whaleOn('sA') === true && W.whaleOn('sB') === false && W.whaleOn('sC') === true);
ok('③没设过的会话仍是默认「不在」', W.whaleOn('sZ') === false);
ok('③forget 已设过的格返回 true', W.forgetWhaleSession('sA') === true);
ok('③抹掉后回到默认「不在」', W.whaleOn('sA') === false,
  W.whaleOn('sA') === false ? '' : '回到「在」了 —— 没被邀请的小鲸会自己冒出来');
ok('③旁边的 sC 没被误伤（还是 true）', W.whaleOn('sC') === true);
ok('③forget 一个不存在的格返回 false', W.forgetWhaleSession('nope') === false);
ok('③forget 空 id 返回 false', W.forgetWhaleSession('') === false);
{
  const t = JSON.parse(fs.readFileSync(path.join(TMP, '.state', 'whale-on.json'), 'utf8'));
  ok('③盘上 sA 那一格真的没了', !Object.prototype.hasOwnProperty.call(t.on, 'sA'));
  ok('③文件格式还是 schemaVersion 2', t.schemaVersion === 2);
}

/* ── ④ 反复抹同一格不许抖（幂等） ── */
console.log('\n── ④ 幂等 ──');
F.setFishOn('sD', false);
ok('④第一次抹返回 true', F.forgetFishSession('sD') === true);
ok('④第二次抹返回 false（已经没了）', F.forgetFishSession('sD') === false);
ok('④抹两次后还是默认「在」', F.fishOn('sD') === true);

/* ── ⑤ 原子写：写盘路径不许直接 writeFileSync 目标文件 ── */
console.log('\n── ⑤ 原子写 ──');
for (const f of ['fish-presence.mjs', 'whale-presence.mjs']) {
  const src = fs.readFileSync(path.join(ROOT, 'src', f), 'utf8');
  const fn = /export\s+function\s+forget(?:Fish|Whale)Session\s*\([\s\S]*?\n\}/.exec(src);
  const body = fn ? fn[0] : '';
  ok('⑤' + f + ' 的 forget 函数找得到', !!body);
  if (body) {
    ok('⑤' + f + ' 写盘先落 .tmp 再 rename', /\.tmp/.test(body) && /renameSync/.test(body),
      /\.tmp/.test(body) && /renameSync/.test(body) ? '' : '直接写目标文件的话，进程被杀会留半截 JSON，整张表废掉');
    ok('⑤' + f + ' 写完让缓存失效', /__\w+TableCache\s*=\s*\{\s*mtimeMs\s*:\s*-1/.test(body),
      /__\w+TableCache\s*=\s*\{\s*mtimeMs\s*:\s*-1/.test(body) ? '' : '不清缓存 → 同一毫秒内读到旧表，删了像没删');
  }
}

/* ── ⑥ 写盘失败时绝不许把内存缓存改脏 ──
 *
 * 【为什么这条必须有，2026-11-30 撞出来的】
 * forget 里如果写 `const map = cur; delete map[sid]`（漏了浅拷贝），
 * 正常路径下**一切看起来都对**：磁盘删了、读回默认值、旁边格没动，
 * 上面 ②③④ 全绿 —— 我当时就是这样跑完 38/38 的。
 *
 * 真危害只在**写盘失败**那一刻露出来：
 *   · 磁盘还是 `sX: false`（没删掉）
 *   · 内存缓存里那格已经被 delete 了
 *   · 于是 `fishOn('sX')` 返回 true，而磁盘说的是 false
 * 两边说的不是一回事，而且内存那份是错的。等缓存被 mtime 逼着重读，
 * 值又变回 false —— 主人看到的就是「小鱼时在时不在」。
 * 这正是各模块注释里反复警告「写路径不碰缓存对象」的原因（setFishOn 那边写对了，
 * 我抄 forget 的时候漏了）。
 *
 * 造法：把 `.tmp` 那个路径先占成目录，renameSync 必然失败。
 */
console.log('\n── ⑥ 写盘失败时内存缓存不许改脏 ──');
for (const [label, mod, setId, getId, forget, file, sid] of [
  ['小鱼', F, F.setFishOn, F.fishOn, F.forgetFishSession, 'fish-on.json', 'sX'],
  ['小鲸', W, W.setWhaleOn, W.whaleOn, W.forgetWhaleSession, 'whale-on.json', 'sX'],
]) {
  setId(sid, false);
  const before = getId(sid);
  const tmpPath = path.join(TMP, '.state', file + '.tmp');
  let blocked = false;
  try { fs.mkdirSync(tmpPath, { recursive: true }); blocked = true; } catch { /* 已经在 */ }
  let threw = false;
  let ret;
  try { ret = forget(sid); } catch { threw = true; }
  const onDisk = JSON.parse(fs.readFileSync(path.join(TMP, '.state', file), 'utf8')).on[sid];
  const fromMem = getId(sid);
  /* 清掉挡路的目录，让后面的段还能正常写 */
  try { fs.rmdirSync(tmpPath); } catch {}

  ok('⑥' + label + ' 写盘失败时 forget 不抛错（吞掉并返回 false）',
    !threw && ret === false, threw ? '抛出来了' : '返回 ' + ret);
  ok('⑥' + label + ' 写盘失败后磁盘保持原值',
    onDisk === false, '磁盘上是 ' + JSON.stringify(onDisk));
  ok('⑥' + label + ' 写盘失败后内存读到的也必须跟磁盘一致',
    fromMem === false && fromMem === before,
    fromMem === false ? '' : '内存返回 ' + JSON.stringify(fromMem) + '、磁盘是 false —— 缓存被改脏了，'
      + '主人看到的就是「' + label + '时在时不在」');
}

/* ── ⑦ 隔离复核：主人真实目录一个字节都没动 ── */
console.log('\n── ⑦ 真实目录没被动 ──');
const realFishAfter = fingerprint(path.join(REAL_STATE, 'fish-on.json'));
const realWhaleAfter = fingerprint(path.join(REAL_STATE, 'whale-on.json'));
ok('⑦真实 fish-on.json 内容指纹没变', realFishBefore === realFishAfter,
  realFishBefore === realFishAfter ? 'sha256 一致' : '被改了！隔离失效');
ok('⑦真实 whale-on.json 内容指纹没变', realWhaleBefore === realWhaleAfter,
  realWhaleBefore === realWhaleAfter ? 'sha256 一致' : '被改了！隔离失效');

/* 收尾：本机 rmSync 可能是「丢回收站」，删完必须复核 */
fs.rmSync(TMP, { recursive: true, force: true });
if (fs.existsSync(TMP)) {
  console.log('    · 临时目录没删掉（本机 rmSync 是丢回收站，200ms 左右），不影响结论');
}

console.log('');
if (fail === 0) {
  console.log('小鱼/小鲸开关清理：' + pass + '/' + (pass + fail) + ' 全过');
} else {
  console.log('小鱼/小鲸开关清理：' + pass + '/' + (pass + fail) + ' 通过，' + fail + ' 条红');
  for (const b of bad) console.log('  · ' + b);
  process.exitCode = 1;
}
