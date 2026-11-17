/**
 * 启动器 —— 绕过 ELECTRON_RUN_AS_NODE 的坑。
 *
 * 背景（v0 踩过，v1 实测又踩了一次）：
 *   如果系统里留了用户级环境变量 ELECTRON_RUN_AS_NODE=1，
 *   electron 启动时会退化成纯 Node，直接报
 *     TypeError: Cannot read properties of undefined (reading 'whenReady')
 *   原因：electron 二进制看到这个变量就把自己当 node 用。
 *
 * 这里在 spawn 前把它从 env 里删掉，比让用户去系统设置里改稳。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

function resolveElectron() {
  const require = createRequire(import.meta.url);
  try {
    /* electron 包在 Node 里被 require 时，导出的就是可执行文件路径 */
    return require('electron');
  } catch {
    /* 没装：给一个明确的错，别让用户对着 whenReady 发呆 */
    console.error('\n找不到 electron。先跑：npm install\n');
    process.exit(1);
  }
}

const bin = resolveElectron();

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
/* 有些工具会留这个，一起清掉 */
delete env.ELECTRON_NO_ATTACH_CONSOLE;

const child = spawn(bin, ['.', ...process.argv.slice(2)], {
  cwd: root,
  env,
  stdio: 'inherit',
  windowsHide: false,
});

child.on('exit', (code) => process.exit(code ?? 0));
child.on('error', (e) => {
  console.error('启动 Electron 失败：', e.message);
  process.exit(1);
});
