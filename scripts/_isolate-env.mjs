/**
 * 【门禁隔离引导】—— 2026-11-27
 *
 * 为什么需要单独一个模块：ESM 的 import 会**先于**主体语句执行。
 * 门禁里写 `process.env.MINI_AGENT_DATA = ...` 再 `await import('../src/x.mjs')` 看起来很对，
 * 但只要上面任何一个静态 import 间接引入了 config.mjs，config 就会在 env 设置**之前**把
 * dataDir 固化成当时那个值。
 *
 * 【2026-11-27 更严重的发现】这个会话的进程环境里 MINI_AGENT_DATA 已经被设成
 * **主人的真实数据目录**。于是所有「没设就用真实目录」的门禁都以为自己在隔离，其实全在写真实数据 ——
 * 实测真实 .state 里因此攒了 879 个测试探针、约 7MB。
 *
 * 所以这里**不再相信继承来的值**：一律新建临时目录（除非显式 XY_KEEP_DATA_DIR=1）。
 * 需要真数据的脚本（修复工具 / 数据质量检查）自己用硬编码路径读，不靠这个 env。
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

if (process.env.XY_KEEP_DATA_DIR !== '1') {
  const dir = mkdtempSync(join(tmpdir(), 'xy-gate-'));
  process.env.MINI_AGENT_DATA = dir;
  process.env.XY_GATE_TMP = dir;
  /* 进程结束顺手删掉（check-tmp-hygiene 的思路：建了临时目录就要有人收）。 */
  try {
    process.on('exit', () => {
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* 删不掉留着也无害 */ }
    });
  } catch { /* 注册失败不影响隔离 */ }
}
