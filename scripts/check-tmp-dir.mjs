/**
 * check-tmp-dir.mjs —— 临时文件默认落 D:\临时，别再吃满 C 盘
 *
 * 主人原话：「C盘总是满，就不能把文件默认放到D盘吗？」「C盘有些满了，
 * 如果有什么临时文件可以放D:\临时」。
 *
 * 病根（实测）：项目里 70 多处 `os.tmpdir()` / `mkdtempSync(join(tmpdir(), ...))`，
 * Windows 上那返回 `%TEMP%` = C 盘。每跑一次全量回归就留 1~2 个
 * `xy-check-*`（每个几十 MB，含 Edge profile），跑挂的不自清 ——
 * 2026-11-22 实测攒到 210 个，C 盘掉到 0 字节，回归全线假红（ENOSPC）。
 *
 * 现在集中到 `src/tmpdir.mjs` 一个入口。钉住四件事：
 *   ① 默认候选是 D:\临时（存在或建得出来）；
 *   ② XY_TMP 环境变量可以覆盖（测试要用隔离目录，不能真写 D:\临时）；
 *   ③ D 盘整个不可用时退回系统 temp —— 宁可塞 C 盘也不能挂；
 *   ④ adoptTmpEnv 真的把 TEMP/TMP/TMPDIR 改掉了（子进程靠它继承）；
 *   ⑤ 两个大头调用点（run-all-checks / _test-instance）确实接了 tmpRoot。
 */
import { readFileSync, existsSync, mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
let pass = 0;
let fail = 0;
const ok = (cond, name, detail) => {
  if (cond) { pass++; console.log('  OK  ' + name); }
  else { fail++; console.log('  FAIL ' + name + (detail ? '  ← ' + detail : '')); }
};

const src = readFileSync(join(ROOT, 'src', 'tmpdir.mjs'), 'utf8');

console.log('\n[模块] 候选与兜底');
ok(/'D:\\\\临时'/.test(src), '默认候选里有 D:\\临时');
ok(/process\.env\.XY_TMP/.test(src), 'XY_TMP 可以覆盖位置');
ok(/return tmpdir\(\)/.test(src), '全部候选不可用时退回系统 temp');
ok(/export function tmpRoot|export function tmpPath|export function adoptTmpEnv/.test(src),
  '导出 tmpRoot / tmpPath / adoptTmpEnv 三件套');

console.log('\n[实测] 各分支真的跑得通');
{
  /* ① XY_TMP 指到隔离目录 → 必须用它（绝不真写 D:\临时） */
  const iso = mkdtempSync(join(tmpdir(), 'xy-tmpdir-check-'));
  process.env.XY_TMP = iso;
  /* 不用清什么模块缓存 —— tmpRoot() 每次调用都重读 process.env.XY_TMP
   * （tmptir.mjs 的 candidates() 是函数，不是模块加载时固化的常量），
   * 所以同一个 import 就能测完下面全部分支。ESM 里也没有 require.cache 可以删。 */
  const { tmpRoot, tmpPath, adoptTmpEnv } = await import('../src/tmpdir.mjs');
  const r1 = tmpRoot();
  ok(resolve(r1) === resolve(iso), 'XY_TMP 指哪打哪', r1);
  ok(join(r1, 'x') === tmpPath('x'), 'tmpPath 是 join(tmpRoot, prefix)');

  /* ② adoptTmpEnv 改环境变量 */
  const old = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
  const adopted = adoptTmpEnv();
  ok(resolve(adopted) === resolve(iso), 'adoptTmpEnv 返回隔离目录');
  ok(resolve(process.env.TEMP || '') === resolve(iso), 'TEMP 被改掉');
  ok(resolve(process.env.TMP || '') === resolve(iso), 'TMP 被改掉');
  process.env.TEMP = old.TEMP; process.env.TMP = old.TMP; process.env.TMPDIR = old.TMPDIR;

  /* ③ XY_TMP 指一个建不出来的盘 → 不能抛，得自动跳到下一个候选（D:\临时） */
  process.env.XY_TMP = 'Q:\\ surely-not-exist \\ deeper';
  let r2 = null;
  let threw = null;
  try { r2 = tmpRoot(); } catch (e) { threw = e; }
  ok(!threw, '候选建不出来不许抛异常', threw && threw.message);
  ok(r2 === 'D:\\临时' || r2 === resolve('D:\\临时'),
    '坏候选 → 自动跳到下一个候选（本机是 D:\\临时）', r2);
  ok(existsSync(r2), '跳到的那个目录真实存在');

  /* ④ 清掉 XY_TMP，默认候选 D:\临时 应该命中（这台机器 D 盘在） */
  delete process.env.XY_TMP;
  const r3 = tmpRoot();
  ok(r3 === 'D:\\临时' || r3 === resolve('D:\\临时'), '默认落到 D:\\临时', r3);
  ok(existsSync(r3), '那个目录真实存在');

  rmSync(iso, { recursive: true, force: true });
}

console.log('\n[接线] 两个大头确实接上了');
{
  const rac = readFileSync(join(ROOT, 'scripts', 'run-all-checks.mjs'), 'utf8');
  ok(/import \{ adoptTmpEnv/.test(rac), 'run-all-checks 引了 adoptTmpEnv');
  ok(/adoptTmpEnv\(\)/.test(rac), 'run-all-checks 真的调了（子进程靠继承）');
  ok(!/path\.join\(os\.tmpdir\(\), 'xy-runall-logs-'\)/.test(rac), 'run-all-checks 的日志目录不再直接写系统 temp');

  const ti = readFileSync(join(ROOT, 'scripts', '_test-instance.mjs'), 'utf8');
  ok(/import \{ tmpRoot } from/.test(ti), '_test-instance 引了 tmpRoot');
  ok(/mkdtempSync\(join\(tmpRoot\(\), 'xy-check-'\)\)/.test(ti),
    '隔离数据目录走 tmpRoot（每跑一次回归留几十 MB 的就是它）');
}

console.log('\n[防复发] 运行时 src/ 不许再出现裸 tmpdir()');
{
  /* 允许 scripts/check-*.mjs 里的零散用法（run-all-checks 的 adoptTmpEnv 已经把
   * TEMP 环境变量改给子进程了，那些脚本跟着继承，不用改）。
   * 但 src/ 是运行时 —— 它自己产生的临时文件必须走 tmpdir.mjs，
   * 否则「规则只对测试生效、真干活的还写 C 盘」。
   *
   * 只认真正的调用：`tmpdir()` / `os.tmpdir()`。
   * 别用「文件里出现过 node:os 又出现过 tmpdir」这种模糊判据 ——
   * napcat-runtime 用 os.homedir() 找 QQ，会被误伤。 */
  const offenders = [];
  const walk = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, ent.name);
      if (ent.isDirectory()) { walk(p); continue; }
      if (!ent.name.endsWith('.mjs')) continue;
      if (p.endsWith(join('src', 'tmpdir.mjs'))) continue; /* 就它自己该用 */
      const s = readFileSync(p, 'utf8');
      /* 去掉注释行再判，省得注释里的示例代码算违规 */
      const body = s.split('\n')
        .filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l))
        .join('\n');
      if (/(?<!\w)tmpdir\(\)/.test(body)) offenders.push(relative(ROOT, p) || p);
    }
  };
  walk(join(ROOT, 'src'));
  ok(offenders.length === 0, 'src/ 没有裸 tmpdir() 调用（有就记下来逐个迁）',
    offenders.join(', ') || '干净');
}

console.log('\n结果：' + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail ? 1 : 0);
