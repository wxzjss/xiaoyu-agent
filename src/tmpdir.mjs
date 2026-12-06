/**
 * 【2026-11-22 加·临时文件别再往 C 盘塞】
 *
 * 主人原话：「C盘总是满，就不能把文件默认放到D盘吗？」「C盘有些满了，
 * 如果有什么临时文件可以放D:\临时」。
 *
 * 病根：项目里 70 多处写的是 `os.tmpdir()` / `mkdtempSync(join(tmpdir(), ...))`，
 * 而 Windows 上 `os.tmpdir()` 返回 `%TEMP%`，也就是
 * `C:\Users\<用户名>\AppData\Local\Temp`。于是：
 *   · 每跑一次全量回归，就在 C 盘留 1~2 个 `xy-check-*`（每个几十 MB，含 Edge profile）；
 *   · 跑挂掉的那些不自己清，实测攒到 **161 个**；
 *   · 加上 updater 解压包、napcat 运行时，C 盘就这么满了。
 *
 * 现在集中到这一处：优先 `D:\临时`，D 盘不可用才退回系统 temp。
 * 想改位置用环境变量 `XY_TMP`，别去改业务代码。
 *
 * 为什么做成模块而不是「在每个脚本里改一行」：
 *   70 多个脚本逐个改，改漏一个就是「这个检查还在写 C 盘」，而且以后新加的又会写回去。
 *   一个入口 + 一条回归（check-tmp-dir）就钉死了。
 */
import { existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * 候选顺序：环境变量 → D:\临时 → 系统 temp。
 *
 * 【注意】这里每次都重新读 `process.env.XY_TMP`，不在模块加载时固化。
 * 理由：模块加载那一刻读环境变量，测试里想临时改位置就得重载模块（ESM 里做不到干净重载），
 * 而且主人在设置里改了位置也得重启才生效 —— 读一次环境变量便宜得多。
 */
function candidates() {
  return [
    process.env.XY_TMP,
    'D:\\临时',
    'D:/临时',
  ];
}

let _cached = null;

/**
 * 现在该把临时文件放哪儿。
 *
 * 每次调用都查一遍磁盘（很便宜）—— 不缓存「D 盘在不在」：
 * 主人可能中途把 D 盘拔了 / 盘符变了，那时候得能自动退回系统 temp 而不是报错。
 * @returns {string} 一个**已存在**的目录绝对路径
 */
export function tmpRoot() {
  for (const raw of candidates()) {
    if (!raw) continue;
    const p = resolve(String(raw));
    try {
      if (!existsSync(p)) mkdirSync(p, { recursive: true });
      if (existsSync(p)) return p;
    } catch { /* 这个候选建不出来就试下一个 */ }
  }
  /* 全都不可用才退回系统 temp —— 宁可塞 C 盘，也不能让程序因为没临时目录直接挂 */
  return tmpdir();
}

/**
 * 拼一个临时子目录路径（**不创建**，交给 mkdtempSync 建）。
 *
 * 用法跟原来的 `join(tmpdir(), prefix)` 完全一样，只是换了个根：
 *   mkdtempSync(join(tmpRoot(), 'xy-check-'))
 */
export function tmpPath(prefix) {
  return join(tmpRoot(), String(prefix || ''));
}

/**
 * 【给子进程铺路】把 TEMP/TMP 指到 D 盘。
 *
 * 为什么需要：`node:os` 的 `tmpdir()` 在 Windows 上读的是 `TEMP` 环境变量。
 * 仓库里有七十几个脚本直接 `os.tmpdir()`，逐个改不现实 ——
 * 但**在父进程里改环境变量，子进程会继承**。
 * 所以在 `run-all-checks.mjs` 起头调一次，它派出去的所有 check 脚本就全落到 D 盘了。
 *
 * @returns {string} 实际指向的目录
 */
export function adoptTmpEnv() {
  const root = tmpRoot();
  try { process.env.TEMP = root; } catch {}
  try { process.env.TMP = root; } catch {}
  try { process.env.TMPDIR = root; } catch {}
  _cached = root;
  return root;
}

/** 上一次 adoptTmpEnv 的结果（没调过就是 null） */
export function adoptedTmp() {
  return _cached;
}
