/**
 * 策略层 —— 只做判断，不做执行，不弹窗。
 *
 * 这是 v0 最大的漏洞所在：ui-guard 只管 6 个 UI 动作，
 * 而 run_command 拿着宿主全权限跑，一条审批都没有。
 * 这里把「什么危险」变成一张全项目共用的表。
 */
import { resolve, relative, isAbsolute, sep } from 'node:path';
import { config } from '../config.mjs';
import { RISK, VERDICT } from '../core/events.mjs';

/* ---------------------------------------------------------------- 路径 */

/**
 * 判断路径是否在工作区内。
 * 注意：这里只做字符串层面的包含判断，符号链接穿越要在 sandbox 层处理。
 */
export function inWorkspace(p) {
  if (!p) return false;
  const ws = resolve(config.workspace);
  const abs = isAbsolute(p) ? resolve(p) : resolve(ws, p);
  const rel = relative(ws, abs);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/** 规范化路径（相对路径按工作区解析）。 */
export function resolvePath(p) {
  if (!p) return config.workspace;
  return isAbsolute(p) ? resolve(p) : resolve(config.workspace, p);
}

/* ---------------------------------------------------------------- 危险词 */

/**
 * 危险动作词表。
 *
 * v0 的经验（照抄，别重踩）：
 *   · 只认中文。英文词在控件名里含义太泛（"Format Document" ≠ 格式化磁盘），
 *     加了会误伤一片，实测立刻挡掉 VS Code 的日常操作。
 *   · 只挡「做了就收不回来」的。保存/关闭/新建一律放行，挡这些工具就没法用了。
 */
export const DANGER_WORDS = [
  { re: /删除|移除|清空|清倒|格式化|卸载|永久|销毁|抹掉|重置所有/, why: '会丢东西', level: 'destructive' },
  { re: /支付|付款|购买|下单|结账|转账|汇款|提交订单|确认交易|充值|打赏/, why: '会花钱', level: 'destructive' },
  { re: /退出登录|注销|登出|解绑|解封|删除账号/, why: '要重新折腾一遍', level: 'risky' },
];

/**
 * 命令里的危险模式。
 * 命中 destructive → 直接拒；命中 risky → 需确认。
 */
export const DANGER_COMMANDS = [
  // 递归删除 / 强制删除
  { re: /\brm\s+(-[a-zA-Z]*[rf][a-zA-Z]*\s+)+/i, why: '递归/强制删除', level: 'destructive' },
  { re: /\b(del|erase)\s+.*\/[fsq]/i, why: '强制删除', level: 'destructive' },
  { re: /Remove-Item[^\n]*(-Recurse|-Force)/i, why: '递归/强制删除', level: 'destructive' },
  { re: /\brmdir\s+.*\/s/i, why: '递归删目录', level: 'destructive' },
  { re: /\brd\s+.*\/s/i, why: '递归删目录', level: 'destructive' },
  // 磁盘级
  { re: /\bformat\s+[a-z]:/i, why: '格式化磁盘', level: 'destructive' },
  { re: /\bmkfs(\.|\s)/i, why: '格式化文件系统', level: 'destructive' },
  { re: /diskpart|Clear-Disk|Initialize-Disk/i, why: '磁盘操作', level: 'destructive' },
  // 覆盖式重定向到系统路径
  { re: />\s*(\/dev\/sd|C:\\\\Windows|C:\/Windows)/i, why: '覆盖系统文件', level: 'destructive' },
  // 关机/重启
  { re: /\b(shutdown|reboot|Stop-Computer|Restart-Computer)\b/i, why: '关机/重启', level: 'risky' },
  // 权限提升
  { re: /\b(sudo|runas)\s/i, why: '提权执行', level: 'risky' },
  // 注册表
  { re: /reg\s+(add|delete)|Set-ItemProperty[^\n]*HKLM|Remove-Item[^\n]*HKLM/i, why: '改注册表', level: 'risky' },
  // 管道下载执行
  { re: /(curl|wget|Invoke-WebRequest|iwr)[^\n|]*\|\s*(ba)?sh/i, why: '下载即执行', level: 'destructive' },
  { re: /(curl|wget|Invoke-WebRequest|iwr)[^\n|]*\|\s*(node|python|powershell)/i, why: '下载即执行', level: 'destructive' },
];

/** 只读命令（可自动放行）。 */
export const READONLY_COMMANDS = [
  /^(ls|dir|cat|type|head|tail|wc|file|stat|pwd|whoami|date|echo|which|where)\b/i,
  /^(git\s+(status|log|diff|show|branch|remote|rev-parse))\b/i,
  /^(node|npm|pnpm|yarn)\s+(-v|--version)$/i,
  /^(python|python3)\s+--version$/i,
  /* 带常见只读开关的（实测漏了这些，白白问了 60 秒） */
  /^(dir)\s+(\/[a-z]+\s*)*$/i,
  /^(ls)\s+(-[a-zA-Z]+\s*)+$/i,
  /^(cat|type|head|tail)\s+\S+$/i,
  /^(pwd|whoami|hostname|date|uname|ver)\s*$/i,
  /* 纯查看环境 */
  /^(Get-Location|Get-ChildItem|Get-Process|Get-Date|Get-Item)\b[^|;]*$/i,
];

/**
 * 命令分级。
 * @returns {{level:'safe'|'risky'|'destructive'|'unknown', why?:string}}
 */
export function classifyCommand(cmd) {
  const c = String(cmd || '').trim();
  if (!c) return { level: 'safe' };

  for (const d of DANGER_COMMANDS) {
    if (d.re.test(c)) return { level: d.level, why: d.why };
  }
  for (const r of READONLY_COMMANDS) {
    if (r.test(c)) return { level: 'safe' };
  }
  /* 不带重定向、不带管道、不带分号串联的短命令，按 unknown 处理 —— 不自动拒，但要问 */
  return { level: 'unknown' };
}

/* ---------------------------------------------------------------- 工具风险声明 */

/**
 * 每个工具自己声明的风险。没有声明的按 exec 处理（最保守）。
 * 这张表是「能力清单」的运行时版本。
 */
export const TOOL_RISK = {
  read_file: RISK.READ,
  list_dir: RISK.READ,
  search_files: RISK.READ,
  write_file: RISK.WRITE,
  run_command: RISK.EXEC,
  web_search: RISK.NET,
  fetch_url: RISK.NET,
  plan: RISK.READ,
  note: RISK.WRITE,
  memory_add: RISK.WRITE,
  memory_search: RISK.READ,
};

export function riskOf(toolName) {
  return TOOL_RISK[toolName] || RISK.EXEC;
}

/* ---------------------------------------------------------------- 判定 */

/**
 * 核心判定。不执行、不弹窗，只给结论。
 *
 * 三态：
 *   allow —— 直接放行
 *   ask   —— 需要人类点头
 *   deny  —— 拒绝
 *
 * 铁律：判不准就 ask；一旦判不准且没法问，按 deny。
 *
 * @param {string} toolName
 * @param {object} args
 * @returns {{verdict:string, risk:string, reason:string, level?:string}}
 */
export function decide(toolName, args = {}) {
  const risk = riskOf(toolName);

  /* 1. 读类：只有路径越界才需要问 */
  if (risk === RISK.READ) {
    if (toolName === 'read_file' && args.path && !inWorkspace(args.path)) {
      return { verdict: VERDICT.ASK, risk, reason: '要读工作区外的文件' };
    }
    return { verdict: VERDICT.ALLOW, risk, reason: '只读' };
  }

  /* 2. 写类：工作区内放行，区外要问 */
  if (risk === RISK.WRITE) {
    if (args.path && !inWorkspace(args.path)) {
      return { verdict: VERDICT.ASK, risk, reason: '要写工作区外的位置：' + args.path };
    }
    /* 文件名里带危险词也要问 */
    const name = String(args.path || '');
    for (const d of DANGER_WORDS) {
      if (d.re.test(name)) {
        return { verdict: d.level === 'destructive' ? VERDICT.ASK : VERDICT.ALLOW, risk, reason: `文件名含「${d.why}」` };
      }
    }
    return { verdict: VERDICT.ALLOW, risk, reason: '工作区内写入' };
  }

  /* 3. 命令类：最需要小心 */
  if (risk === RISK.EXEC) {
    const cls = classifyCommand(args.command || '');
    if (cls.level === 'destructive') {
      return { verdict: VERDICT.DENY, risk, reason: '危险命令：' + cls.why, level: cls.level };
    }
    if (cls.level === 'risky') {
      return { verdict: VERDICT.ASK, risk, reason: '需要确认：' + cls.why, level: cls.level };
    }
    if (cls.level === 'unknown') {
      return { verdict: VERDICT.ASK, risk, reason: '这条命令没有匹配到已知安全模式，需要确认', level: cls.level };
    }
    return { verdict: VERDICT.ALLOW, risk, reason: '只读命令', level: cls.level };
  }

  /* 4. 网络：放行，但记录 */
  if (risk === RISK.NET) {
    return { verdict: VERDICT.ALLOW, risk, reason: '网络请求' };
  }

  return { verdict: VERDICT.ASK, risk, reason: '未知工具，按最保守处理' };
}
