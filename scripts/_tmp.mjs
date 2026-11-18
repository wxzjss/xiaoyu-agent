import { mkdtempSync, rmSync, existsSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * 检查脚本的临时目录：**建了就一定收**。
 *
 * 【为什么要有这个文件】
 *
 * 2026-11-18 查「为什么全量检查一轮比一轮慢」，翻到 `%TEMP%` 里堆了
 * **338 个 `xy-*` 目录**。全是检查脚本用 `mkdtempSync` 建的、跑完没删的。
 *
 * 静态扫了一遍，只建不收的有 7 个：
 *   check-no-spontaneous-dup / check-page-errors / check-plan-id /
 *   check-presend-e2e / check-real-enhance / check-resume-lock / check-slim-archive
 *
 * 后果不只是占几十 MB：
 *   · 目录越堆越多，下一次 mkdtempSync / 遍历 / 杀进程都变慢；
 *   · **慢会被误读成"某项检查挂了"** —— 那轮 4 个"环境干扰"的红里就混着这个因素；
 *   · 清掉 338 个之后，冒烟从 120 秒回到 98 秒。
 *
 * 为什么不在每个脚本里各写一遍 `finally { rmSync(...) }`：
 *   ① 7 个脚本 = 7 处重复代码，将来新增检查又会漏；
 *   ② 检查经常**不是正常退出**的（超时被 taskkill、抛错、Ctrl-C），
 *      写在外层 finally 里未必跑得到，挂在进程钩子上才兜得住。
 *
 * 用法：
 *   import { makeTempDir } from './_tmp.mjs';
 *   const dir = makeTempDir('xy-mycheck-');   // 跟 mkdtempSync 一样的返回值
 *
 * 想看现场就设 `XY_KEEP_TMP=1` —— 那时一个都不删，并把路径打出来。
 */

const made = [];
let hooked = false;

function ensureHook() {
  if (hooked) return;
  hooked = true;
  /* 正常结束、抛错、被 SIGINT/SIGTERM 掐，都走这里。
   * （被 taskkill /F 强杀时钩子跑不到 —— 那种残留靠下面的 sweepStale 下次顺手收。） */
  process.on('exit', () => { cleanup(); });
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    try { process.on(sig, () => { cleanup(); process.exit(130); }); } catch {}
  }
}

/**
 * 建一个本次进程专属的临时目录，进程结束时自动删。
 * @param {string} prefix 例如 'xy-check-'
 * @returns {string} 目录绝对路径
 */
export function makeTempDir(prefix) {
  ensureHook();
  const dir = mkdtempSync(join(tmpdir(), prefix));
  made.push(dir);
  return dir;
}

/** 删掉本次建的全部临时目录（幂等；正常退出时钩子会自动调一次） */
export function cleanup() {
  if (String(process.env.XY_KEEP_TMP || '') === '1') {
    if (made.length) console.log('[tmp] XY_KEEP_TMP=1，保留：\n  ' + made.join('\n  '));
    made.length = 0;
    return;
  }
  for (const d of made.splice(0)) {
    try { if (existsSync(d)) rmSync(d, { recursive: true, force: true }); } catch {}
  }
}

/**
 * 顺手收掉**以前**遗留的、名字对得上的残留目录。
 *
 * 只删「最后修改时间早于 cutoff」的那些，而且只认调用方给的**具体**前缀 ——
 * 不要把前缀写宽（例如 'xy-' 会碰到别人的东西）。
 *
 * @param {string} prefix 精确前缀，例如 'xy-cc-'
 * @param {number} [olderThanMs] 只收早于「现在 - 这个毫秒数」的（默认 2 小时）
 * @returns {number} 收了几个
 */
export function sweepStale(prefix, olderThanMs = 2 * 60 * 60 * 1000) {
  let n = 0;
  try {
    const base = tmpdir();
    const cutoff = Date.now() - olderThanMs;
    for (const name of readdirSync(base)) {
      if (!name.startsWith(prefix)) continue;
      const full = join(base, name);
      try {
        const st = statSync(full);
        if (!st.isDirectory()) continue;
        if (st.mtimeMs > cutoff) continue;
        rmSync(full, { recursive: true, force: true });
        n++;
      } catch {}
    }
  } catch {}
  return n;
}
