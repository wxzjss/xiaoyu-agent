/** run_command —— 在本机跑一条命令（走 sandbox 隔离）。 */
import { runCommand as exec } from '../../safety/sandbox.mjs';
import { config } from '../../config.mjs';

export const name = 'run_command';
export const group = 'shell';
export const risk = 'exec';
export const description =
  '在本机跑一条命令（Windows 是 cmd 或 PowerShell，mac/Linux 是 sh）。返回 stdout 和 stderr。' +
  '装依赖、跑脚本、压包、转格式全靠它。长活带 timeout_ms；几件不相干的事用 ; 串成一条，别分几次跑。';

export const parameters = {
  type: 'object',
  properties: {
    command: { type: 'string', description: '要执行的命令' },
    timeout_ms: { type: 'number', description: '最多等多少毫秒，默认 120000，长活可给 900000' },
    shell_hint: { type: 'string', enum: ['auto', 'cmd', 'powershell'], description: '选壳，默认 auto' },
  },
  required: ['command'],
};

export async function run({ command, timeout_ms, shell_hint }, ctx = {}) {
  if (!command) return { text: '【失败】command 不能为空', isError: true };

  const r = await exec({
    command,
    timeout: Math.min(Number(timeout_ms) || config.commandTimeout, 15 * 60 * 1000),
    shellHint: shell_hint || 'auto',
    signal: ctx.signal,
  });

  const parts = [];
  if (r.stdout) parts.push(r.stdout.trimEnd());
  if (r.stderr) parts.push('[stderr]\n' + r.stderr.trimEnd());
  if (r.timedOut) parts.push(`[超时] ${Math.round(r.ms / 1000)} 秒没跑完，已杀掉进程树。要更长就传 timeout_ms。`);
  if (!r.timedOut && r.code !== 0) parts.push(`[退出码 ${r.code}]`);
  if (!parts.length) parts.push('（没有任何输出）');

  return { text: parts.join('\n\n'), isError: !r.timedOut && r.code !== 0 };
}
