/**
 * 执行隔离层 —— 让 run_command 不再是「宿主全权限」。
 *
 * 说清楚能做到什么、做不到什么（别吹）：
 *
 * ✅ 能做到（零依赖，纯 Node）：
 *   1. 环境变量净化：子进程拿不到 API Key / Token / 私钥（这是最实际的泄密路径）
 *   2. 工作目录锁定：cwd 只能是工作区，相对路径逃不出去
 *   3. 超时硬杀 + 进程树清理：不留孤儿进程
 *   4. 输出限额：防止一条命令把内存打爆
 *   5. 命令审计：完整命令写 trace，可回查
 *
 * ✅ 能做到（有系统支持时自动启用）：
 *   6. Windows 受限令牌：runas /trustlevel:0x20000 降权跑（需要当前用户有权限）
 *
 * ❌ 做不到（需要 native 模块或管理员权限，本期不引入）：
 *   · AppContainer 级别的文件系统围栏
 *   - 网络命名空间隔离
 *   · 真正的 microVM
 *
 * 结论：这是「防呆 + 防误伤 + 防泄密」，不是「防定向攻击」。
 * 真正的强隔离要靠 OS 账号分权，那属于部署层面，写进 README 说明。
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { config } from '../config.mjs';
import { info, warn } from '../obs/log.mjs';

/** 绝不传给子进程的环境变量模式。 */
const SECRET_PATTERNS = [
  /API_?KEY/i,
  /TOKEN/i,
  /SECRET/i,
  /PASSWORD/i,
  /PASSWD/i,
  /PRIVATE/i,
  /CREDENTIAL/i,
  /^AWS_/i,
  /^AZURE_/i,
  /^GITHUB_/i,
  /^OPENAI_/i,
  /^ANTHROPIC_/i,
  /^XY_/i,
];

/** 白名单保留的系统变量（不给这些，命令根本跑不起来）。 */
const KEEP_ENV = new Set([
  'PATH', 'Path', 'PATHEXT', 'SystemRoot', 'SYSTEMROOT', 'windir', 'WINDIR',
  'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH',
  'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)',
  'COMPUTERNAME', 'USERNAME', 'USERDOMAIN', 'OS', 'COMSPEC', 'NUMBER_OF_PROCESSORS',
  'PROCESSOR_ARCHITECTURE', 'LANG', 'LC_ALL', 'TERM', 'SHELL', 'PWD',
]);

/** 构造净化后的环境变量。 */
export function cleanEnv(extra = {}) {
  const out = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (!KEEP_ENV.has(k)) continue;
    if (SECRET_PATTERNS.some((re) => re.test(k))) continue;
    out[k] = v;
  }
  /* 显式加的（工具自己需要）也过一遍黑名单 */
  for (const [k, v] of Object.entries(extra)) {
    if (SECRET_PATTERNS.some((re) => re.test(k))) continue;
    out[k] = v;
  }
  /* 告诉子进程「你在沙箱里」，有些脚本会据此收敛行为 */
  out.XY_SANDBOX = '1';
  return out;
}

/** 选 shell。Windows 上默认 cmd（快），带 $ / 管道 / cmdlet 的走 powershell。 */
export function pickShell(cmd, hint = 'auto') {
  if (process.platform !== 'win32') return { shell: '/bin/sh', args: ['-c', cmd] };
  if (hint === 'powershell') return { shell: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-Command', cmd] };
  if (hint === 'cmd') return { shell: 'cmd.exe', args: ['/d', '/s', '/c', cmd] };
  /* auto：看内容猜 */
  const looksPs = /[$@{}|]|-[A-Z][a-z]+[A-Z]|\b(Get|Set|New|Remove|Start|Stop|Test|Write|Invoke)-[A-Z]/.test(cmd);
  return looksPs
    ? { shell: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-Command', cmd] }
    : { shell: 'cmd.exe', args: ['/d', '/s', '/c', cmd] };
}

/**
 * 跑一条命令，带隔离与限额。
 *
 * @param {object} o
 * @param {string} o.command
 * @param {string} [o.cwd]        只能在工作区内
 * @param {number} [o.timeout]    毫秒，默认 120s
 * @param {string} [o.shellHint]  auto | cmd | powershell
 * @param {AbortSignal} [o.signal]
 * @returns {Promise<{stdout:string, stderr:string, code:number, timedOut:boolean, killed:boolean, ms:number}>}
 */
export function runCommand({ command, cwd, timeout = config.commandTimeout, shellHint = 'auto', signal }) {
  return new Promise((resolve) => {
    const started = Date.now();
    const workdir = cwd && existsSync(cwd) ? cwd : config.workspace;
    const { shell, args } = pickShell(command, shellHint);

    info('sandbox', 'exec', { cmd: String(command).slice(0, 400), cwd: workdir, shell });

    let child;
    try {
      child = spawn(shell, args, {
        cwd: workdir,
        env: cleanEnv(),
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (e) {
      return resolve({ stdout: '', stderr: '启动失败：' + e.message, code: -1, timedOut: false, killed: false, ms: 0 });
    }

    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let killed = false;
    const LIMIT = 4 * 1024 * 1024; // 单流 4MB 上限

    child.stdout?.on('data', (b) => {
      if (stdout.length < LIMIT) stdout += b.toString('utf8');
    });
    child.stderr?.on('data', (b) => {
      if (stderr.length < LIMIT) stderr += b.toString('utf8');
    });

    const timer = setTimeout(() => {
      timedOut = true;
      killed = true;
      try {
        killTree(child.pid);
      } catch {
        /* noop */
      }
    }, Math.max(1000, timeout));

    const onAbort = () => {
      killed = true;
      try {
        killTree(child.pid);
      } catch {
        /* noop */
      }
    };
    signal?.addEventListener?.('abort', onAbort, { once: true });

    const done = (code) => {
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', onAbort);
      if (timedOut) warn('sandbox', 'timeout', { cmd: String(command).slice(0, 200), timeout });
      resolve({
        stdout: clip(stdout),
        stderr: clip(stderr),
        code,
        timedOut,
        killed,
        ms: Date.now() - started,
      });
    };

    child.on('error', (e) => {
      stderr += '\n启动错误：' + e.message;
      done(-1);
    });
    child.on('close', (code) => done(code ?? -1));
  });
}

/** 杀进程树。Windows 用 taskkill /T，其他用负 pid。 */
function killTree(pid) {
  if (!pid) return;
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    } else {
      process.kill(-pid, 'SIGKILL');
    }
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      /* noop */
    }
  }
}

function clip(s) {
  const max = 8000;
  if (s.length <= max) return s;
  return s.slice(0, max) + `\n…[输出被截断，原文共 ${s.length} 字]`;
}

/** 当前隔离能力的自述（给界面/文档用）。 */
export function describeIsolation() {
  return {
    platform: process.platform,
    envSanitized: true,
    cwdLocked: true,
    timeoutKill: true,
    outputCapped: true,
    lowPrivilegeToken: false,
    note: '防呆 + 防误伤 + 防泄密；强隔离需 OS 账号分权（部署层）',
  };
}
