/**
 * 配置层 —— 环境变量 + 路径。
 *
 * 只做两件事：读 .env、算路径。不含任何业务判断。
 * 所有路径一律绝对化，下游模块不接受相对路径。
 */
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
/** 项目根（src 的上一级）。 */
export const ROOT = resolve(__dirname, '..');

/** 解析 .env：只认 KEY=VALUE，忽略注释与空行，不做过任何转义。 */
function parseEnv(text) {
  const out = {};
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key) out[key] = val;
  }
  return out;
}

const envFile = join(ROOT, '.env');
const fileEnv = existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {};

/** 优先级：真实环境变量 > .env > 默认值。 */
function pick(...keys) {
  for (const k of keys) {
    if (process.env[k] !== undefined && process.env[k] !== '') return process.env[k];
    if (fileEnv[k] !== undefined && fileEnv[k] !== '') return fileEnv[k];
  }
  return '';
}

function num(v, fallback) {
  if (v === '' || v === undefined || v === null) return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** 数据目录：默认项目内 data/，可用 XY_DATA 覆盖。 */
export const DATA_DIR = resolve(pick('XY_DATA') || join(ROOT, 'data'));

export const config = {
  port: num(pick('PORT'), 8787),
  host: pick('HOST') || '127.0.0.1',

  /** 工作区：工具只能在这里面自由读写。 */
  workspace: resolve(pick('WORKSPACE') || join(ROOT, 'sandbox')),

  /** 默认端点（界面里可覆盖）。 */
  apiKey: pick('API_KEY', 'WANZI_API_KEY'),
  baseURL: pick('BASE_URL') || 'https://api.deepseek.com',
  model: pick('MODEL') || 'deepseek-chat',
  /** openai | anthropic | gemini */
  provider: pick('PROVIDER') || 'openai',

  /** 单轮工具调用上限，0 = 不限。 */
  maxRounds: num(pick('MAX_ROUNDS'), 0),

  /** 上下文阈值（token 估算）。 */
  contextLimit: num(pick('CONTEXT_LIMIT'), 128000),
  contextKeep: num(pick('CONTEXT_KEEP_TOKENS'), 8000),

  /** 工具输出预算。 */
  toolOutSingle: num(pick('TOOL_OUT_SINGLE'), 8000),
  toolOutTurn: num(pick('TOOL_OUT_TURN'), 120000),

  /** 命令默认超时。 */
  commandTimeout: num(pick('COMMAND_TIMEOUT'), 120000),

  /** 审批超时：等不到答复按拒绝。 */
  approvalTimeout: num(pick('APPROVAL_TIMEOUT'), 60000),

  /** 本机 8787 起试，最多 4 个端口。 */
  portRange: 4,
};

/** 确保数据目录存在（幂等）。 */
export function ensureDataDirs() {
  const dirs = [DATA_DIR, join(DATA_DIR, 'sessions'), join(DATA_DIR, 'memory'), join(DATA_DIR, 'logs'), join(DATA_DIR, 'traces')];
  for (const d of dirs) {
    if (!existsSync(d)) mkdirSync(d, { recursive: true });
  }
  return dirs;
}

/** 相对项目根的展示路径，日志用。 */
export function rel(p) {
  try {
    return String(p || '').replace(ROOT, '.').replace(/\\/g, '/');
  } catch {
    return String(p || '');
  }
}
