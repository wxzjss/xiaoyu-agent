/**
 * 工具注册表 —— 全项目唯一的工具出口。
 *
 * 铁律：
 *   1. 任何工具调用都必须经过 dispatch()，它内部过审批闸门。
 *   2. 工具不认识审批层 —— 审批在出口做，工具只专注干活。
 *   3. 加工具 = 加一个文件 + 在下面 import 一行。
 */
import { gate } from '../safety/approval.mjs';
import { info, warn } from '../obs/log.mjs';
import { clip } from './_kit.mjs';

import * as fsRead from './fs/read.mjs';
import * as fsWrite from './fs/write.mjs';
import * as fsList from './fs/list.mjs';
import * as fsSearch from './fs/search.mjs';
import * as shellRun from './shell/run.mjs';
import * as webSearch from './web/search.mjs';
import * as webFetch from './web/fetch.mjs';
import * as metaPlan from './meta/plan.mjs';
import * as metaNote from './meta/note.mjs';
import * as memAdd from './memory/add.mjs';
import * as memSearch from './memory/search.mjs';
import * as fileSend from './file/send.mjs';
import * as chronSearch from './chronicle/search.mjs';
import * as chronCatalog from './chronicle/catalog.mjs';
import * as chronRead from './chronicle/read.mjs';
import * as kbAdd from './knowledge/add.mjs';
import * as kbSearch from './knowledge/search.mjs';
import * as kbList from './knowledge/list.mjs';
import * as peerSend from './peer/send.mjs';
import * as peerList from './peer/list.mjs';
import * as peerRead from './peer/read.mjs';

/** 注册表：name → 定义。 */
const REGISTRY = new Map();

function register(mod) {
  if (!mod?.name || typeof mod.run !== 'function') {
    warn('tools', 'bad_module', { name: mod?.name });
    return;
  }
  REGISTRY.set(mod.name, mod);
}

for (const m of [
  fsRead, fsWrite, fsList, fsSearch, shellRun, webSearch, webFetch,
  metaPlan, metaNote, memAdd, memSearch, fileSend,
  chronSearch, chronCatalog, chronRead,
  kbAdd, kbSearch, kbList,
  peerSend, peerList, peerRead,
]) {
  register(m);
}

/**
 * 注册外部工具（MCP 用）。
 * 单独开一个口子而不是直接暴露 REGISTRY，是为了将来加校验/限流时只有一个地方改。
 */
export function registerExternal(def) {
  register(def);
}

/** 给模型看的工具清单（OpenAI 风格）。 */
export function toolSpecs({ enabled } = {}) {
  const list = [...REGISTRY.values()];
  const filtered = enabled ? list.filter((t) => enabled.includes(t.name)) : list;
  return filtered.map((t) => ({
    name: t.name,
    description: t.description || '',
    parameters: t.parameters || { type: 'object', properties: {} },
  }));
}

/** 全部工具名（界面列功能用）。 */
export function toolNames() {
  return [...REGISTRY.keys()];
}

/** 每个工具的自述（风险、说明）。 */
export function toolCatalog() {
  return [...REGISTRY.values()].map((t) => ({
    name: t.name,
    description: t.description,
    risk: t.risk || 'exec',
    group: t.group || 'misc',
  }));
}

/**
 * 执行一个工具调用。**这里是唯一入口，审批也在这里。**
 *
 * @param {object} o
 * @param {string} o.name
 * @param {object} o.args
 * @param {object} [o.ctx]  { askFn, signal, turnId, trace }
 * @returns {Promise<{text:string, images?:string[], isError?:boolean, blocked?:boolean, ms:number}>}
 */
export async function dispatch({ name, args = {}, ctx = {} }) {
  const started = Date.now();
  const tool = REGISTRY.get(name);

  if (!tool) {
    return { text: `【失败】没有这个工具：${name}`, isError: true, ms: 0 };
  }

  /* 1. 审批闸门 —— 绕不过去 */
  const verdict = await gate(name, args, ctx);
  if (!verdict.allowed) {
    info('tools', 'blocked', { name, verdict: verdict.verdict, reason: verdict.reason });
    return {
      text: `【已拦截】${verdict.reason || '需要主人确认，但没有得到允许'}。换一个不需要授权的办法，或者请主人手动做这一步。`,
      isError: true,
      blocked: true,
      ms: Date.now() - started,
    };
  }

  /* 2. 执行 */
  try {
    info('tools', 'call', { name, args: summarizeArgs(args) });
    const out = await tool.run(args, ctx);
    const text = typeof out === 'string' ? out : out?.text ?? '';
    const result = {
      text: clip(text),
      images: out?.images,
      outbox: out?.outbox,
      isError: out?.isError === true,
      ms: Date.now() - started,
    };
    info('tools', 'result', { name, ok: !result.isError, chars: result.text.length, ms: result.ms });
    return result;
  } catch (e) {
    warn('tools', 'failed', { name, ms: Date.now() - started, err: e });
    return {
      text: `【失败】${name}：${e.message || e}`,
      isError: true,
      ms: Date.now() - started,
    };
  }
}

/** 日志里别塞整份文件内容。 */
function summarizeArgs(args) {
  const out = {};
  for (const [k, v] of Object.entries(args || {})) {
    if (typeof v === 'string' && v.length > 200) out[k] = v.slice(0, 200) + '…';
    else out[k] = v;
  }
  return out;
}
