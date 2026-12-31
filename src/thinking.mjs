/**
 * 思考档位（对齐 dsh-thinking-levels 的思路，按这个平台的体量做简化版）。
 *
 * 三件事：
 *   1. 每套模型能存一个默认档位（关 / 低 / 高 / 最高）
 *   2. 发请求时把档位翻译成**这家网关认的那组字段**再塞进去（见 thinkingFormatOf）
 *   3. 拿不准的模型不发这些字段（非推理模型收到会 400），所以能自动降级
 *
 * 存在 .state/thinking.json：{ level: 'off', perModel: { '<host>/<model>': 'low' } }
 */
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { config } from './config.mjs';
/* 只为了「接入点 id → 地址/模型名」，好把 perModel 的键算成稳定键。
 * models.mjs 只 import config，不回头 import 本文件 —— 不成环。 */
import { endpointFor, listModels, ENV_ID } from './models.mjs';
/* 【2026-11-10 D2·原子写】thinking.json 之前用裸 writeFileSync 直接盖，
 * 进程被杀 / 断电那一刻会留半截 JSON，档位设置整个丢。统一走 writeFileAtomic。 */
import { writeFileAtomic } from './sessions-core.mjs';

const FILE = join(config.dataDir, '.state', 'thinking.json');

/**
 * 能手动选的档位。auto 是「按工具历史自动调度」，不发这个值出去。
 *
 * 【2026-11-09 主人定·只留官方三档：低 / 高 / 最高，默认高】
 *
 * 原来抄了 dsh 的八档（off/on/minimal/low/medium/high/xhigh/max + auto）。
 * 实测下来两件事：
 *   · 「关」「开」不是真正的强度值，行为全看接入点 —— 有的接入点把「开」
 *     当成不思考，长会话里就退化成整整一轮只回一句「嗯，我在」；
 *   · minimal / medium / xhigh 跟相邻档实测没区别，纯属选项太多。
 *
 * 主人原话：「把思考档位只保留 deepseek 官方的那种低、高与最高」「默认档位为高」。
 *
 * 【2026-11-16 主人再定·六档：关 / 低 / 中 / 高 / 超高 / 最高】
 * 对照 WorkBuddy 的档位表（renderer 里 iL 数组：low/medium/high/xhigh，
 * 中文包 effort.xhigh.label = 「超高」），主人要求小鱼补齐中间的「中」
 * 与顶上的「超高」：
 *   · medium 是 OpenAI reasoning_effort 的官方值（o 系列原生认）；
 *   · xhigh 不是 OpenAI 官方值集，部分网关（含 WorkBuddy 用的那批）扩展认它 ——
 *     发出去遇到不认的网关会走现成的降档链（isThinkingUnsupported）自动往下降，
 *     所以加这一档是安全的。
 * 兼容老值：normalizeLevel 里 'medium' 不再折算成 high（它现在是真档位），
 * 'xhigh' 也不再折算成 max（同上）。历史上存过这两个值的会话当场升级成真档位。
 */
export const LEVELS = [
  /**
   * 【2026-12-26 主人要求·「自动」改名「默认」，语义改成「按模型上游自带档位」】
   *
   * 原话：「把思考强度里的【自动】改为【默认】（如果选这个，会按照该模型上游本身
   * 给其设置的思考档位来）」
   *
   * 原来这一档是本地策略：每轮按「这轮有没有工具」现算成 high / low 再发给网关。
   * 现在改回它本该有的样子 —— **一个字段都不发**，上游收不到 reasoning_effort /
   * thinking / enable_thinking 时就用它自己给这个模型配的思考档位。
   * 内部 id 仍叫 'auto'：老会话、老配置盘上存的都是 'auto'，改名会让它们全部失配。
   *
   * 放在第一位：界面按数组顺序画选项，最上面最顺手。
   */
  { id: 'auto', name: '默认', desc: '按模型上游自带档位' },
  { id: 'off', name: '关', desc: '不思考，最快' },
  /* 【2026-12-28 加】minimal 一档：Meta Muse 家族与 OpenAI 新一代都把这档当正式档位
   * （比 low 还轻）。早先 11-09 把它删过——那是当时主流网关不认；现在不认的网关
   * 会被降档链接住，且它只在「已知模型表」守着支持它的模型时才出现，见 knownModelLevels。 */
  { id: 'minimal', name: '极简', desc: '最短思考，省钱快' },
  { id: 'low', name: '低', desc: '简单对话，省钱快' },
  { id: 'medium', name: '中', desc: '速度深度折中' },
  { id: 'high', name: '高', desc: '官方默认，稳' },
  { id: 'xhigh', name: '超高', desc: '比高再深一层' },
  { id: 'max', name: '最高', desc: '重任务，舍得花时间' },
];

/** 默认档位。11-17 钦点过「自动」；【2026-12-26 主人改回】新会话默认「低」。 */
export const DEFAULT_LEVEL = 'low';

/**
 * 老配置里的档位怎么落到这六档上。
 * 会话/模型里存着 on、minimal 的，读到就当场换算，不用主人手动改一遍。
 *
 * 【2026-11-16 档位扩到六档】'medium' 与 'xhigh' 不再折算 ——
 * 它们现在是真档位（「中」「超高」）。历史上存过这两个值的会话/模型
 * 当场升级：原来 medium 折成 high、xhigh 折成 max，现在原样保留，
 * 深度分别多一档 / 少一档，这正是主人这次要的区分度。
 */
export function normalizeLevel(v) {
  const s = String(v ?? '').trim();
  if (['auto', 'off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(s)) return s;
  /* 【2026-12-26 改】老值 'on' 的语义是「开思考、不指定强度」——
   * 正好等于现在的「默认」档（什么都不发，听上游自己的档位），归 'auto'。
   * 空 / 认不出的一律落 DEFAULT_LEVEL（现在 = 低）。 */
  if (s === 'on') return 'auto';
  return DEFAULT_LEVEL;
}

const LEVEL_IDS = new Set(LEVELS.map((l) => l.id));
/** 强度梯度（off / auto 不是强度值，单独处理）
 * 【2026-11-16 扩到五档】low < medium < high < xhigh < max
 * 【2026-12-28】minimal 正式入梯（比 low 还轻一档），降档链从哪档起步都有它。 */
const EFFORT_ORDER = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
/** 同上，导出给 llm.mjs 的「值不被认就降一档」用 */
export const EFFORT_ORDER_PUBLIC = EFFORT_ORDER;

/** 一次请求最多试几次（降档用的） */
const MAX_ATTEMPTS = 3;

function readRaw() {
  try {
    const raw = JSON.parse(readFileSync(FILE, 'utf8'));
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

function writeRaw(data) {
  const dir = join(config.dataDir, '.state');
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileAtomic(FILE, JSON.stringify(data, null, 2));
}

/** 全局默认档位 + 每个模型的覆盖值 */
/**
 * 【2026-11-10 D6·孤儿键惰性清洗】
 *
 * perModel 的键有两代：老键是接入点 id（模型一删一建 id 就变，设置落在再也没人读的键上，
 * 实测盘上就躺着 `mmvkk4li5x2td: off` 这种真孤儿），新键是 host/model 稳定键。
 * 读侧（getThinking）顺手把「跟现有任何接入点的 id、host/model 稳定键都对不上」的键清掉，
 * 并当场落盘一次。节流：**每进程生命周期最多清一次**（模块级布尔）——
 * 就算第一次读的时候模型表还没就绪、清不成，也不再反复试，读路径必须保持便宜。
 *
 * 「只清真孤儿」：id 键和稳定键是**并存**的（见 setThinking 的双键存储），
 * 键只要跟两边任意一边对得上就留着，绝不动。
 */
let __orphanSwept = false;

function sweepOrphanPerModelKeys(perModel) {
  if (__orphanSwept) return null;
  __orphanSwept = true;
  try {
    const keys = Object.keys(perModel || {});
    if (!keys.length) return null;
    /* 有效键全集：所有接入点的 id + 它们的稳定键。.env 那条也认（它一直是个合法 id）。 */
    const validIds = new Set([ENV_ID]);
    const stableKeys = new Set();
    for (const m of listModels().models) {
      if (m && m.id) validIds.add(String(m.id));
      const sk = perModelKeyOf(m);
      if (sk) stableKeys.add(sk);
    }
    const killed = keys.filter((k) => !validIds.has(k) && !stableKeys.has(k));
    if (!killed.length) return null;
    const cleaned = { ...perModel };
    for (const k of killed) delete cleaned[k];
    try { console.log('[thinking] 清掉 ' + killed.length + ' 个孤儿键：' + killed.join(', ').slice(0, 200)); } catch {}
    return cleaned;
  } catch {
    /* 模型表读不出来就别清 —— 宁可多留几个死键，也不能误删活设置 */
    return null;
  }
}

export function getThinking() {
  const raw = readRaw();
  /**
   * 【2026-11-09 改】默认「高」。
   *
   * 原来的默认是 off（完全不思考），理由是「网关对不认识的字段会掐流」。
   * 可实测发现另一头更糟：不思考 + 长会话 = 整轮只回一句「嗯，我在」。
   * 现在只有三档，且默认高 —— 稳比省那点 token 重要。
   *
   * 老配置里存的 off/on/minimal… 在这里**当场换算**，不用主人挨个改。
   */
  const level = normalizeLevel(raw.level);
  const perModel = raw.perModel && typeof raw.perModel === 'object' ? raw.perModel : {};
  const clean = {};
  for (const [k, v] of Object.entries(perModel)) {
    if (v === null || v === '') continue;
    clean[k] = normalizeLevel(v);
  }
  /* 【2026-11-10 D6】读侧顺手清孤儿键，清动了就落盘一次（每进程最多一次）。 */
  const swept = sweepOrphanPerModelKeys(clean);
  if (swept) {
    writeRaw({ level, perModel: swept });
    return { level, perModel: swept };
  }
  return { level, perModel: clean };
}

/** 改全局默认 / 某个模型的档位 */
export function setThinking(input = {}) {
  const cur = getThinking();
  const next = { level: cur.level, perModel: { ...cur.perModel } };

  if (input.level !== undefined) {
    /* 先换算再校验：老值（off/on/minimal）不该报错，
     * 它们都还能落到六档里的某一档（medium/xhigh 自 11-16 起是真档位）。 */
    const lv = normalizeLevel(input.level);
    if (!LEVEL_IDS.has(lv)) {
      const e = new Error(`没有这个思考档位：${input.level}`);
      e.status = 400;
      throw e;
    }
    /* 老档位（off/on/minimal）一律换算成六档之一，不报错 ——
     * 界面上还有旧缓存、或者外部脚本还在传老值时，不该因此改不动设置。
     * medium/xhigh 自 2026-11-16 起是真档位，原样通过。 */
    next.level = normalizeLevel(input.level);
  }

  if (input.modelId !== undefined) {
    const id = String(input.modelId);
    /* 稳定键：地址 + 模型名。模型删了重建、id 变了，这条设置还认得回来。 */
    const stable = perModelKeyOf(asEndpoint(id));
    if (input.modelLevel === null || input.modelLevel === '') {
      delete next.perModel[id];
      /* 稳定键一起删掉，否则「清掉这个模型的设置」会被稳定键又盖回来 */
      if (stable) delete next.perModel[stable];
    } else if (LEVEL_IDS.has(input.modelLevel) || normalizeLevel(input.modelLevel)) {
      const lv = normalizeLevel(input.modelLevel);
      /* 两个键都写：
       *   · 稳定键给「重新加同一个模型」用（真正的长期存储）；
       *   · id 键给界面用（模型面板读的是 perModel[activeId]，见 public/index.html 的 paintThink）。
       * 读的时候稳定键优先，所以老键就算留着也不会盖掉新值。 */
      next.perModel[id] = lv;
      if (stable) next.perModel[stable] = lv;
    } else {
      const e = new Error(`没有这个思考档位：${input.modelLevel}`);
      e.status = 400;
      throw e;
    }
  }

  writeRaw(next);
  return getThinking();
}

/**
 * 从接入点地址里取「主机」（含端口，小写）。取不到就给空串，绝不抛。
 *
 * @param {string} baseURL 形如 https://napi.wanzij.cn/v1
 * @returns {string} 'napi.wanzij.cn'
 */
export function hostOf(baseURL) {
  const raw = String(baseURL ?? '').trim();
  if (!raw) return '';
  try {
    return new URL(raw).host.toLowerCase();
  } catch { /* 不是合法 URL 就手工抠一段，别让一个脏配置把整轮弄挂 */ }
  const m = raw.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').match(/^[^/?#]+/i);
  return m ? m[0].toLowerCase() : '';
}

/** 认得的四种「思考方言」 */
export const THINKING_FORMATS = ['openai', 'deepseek', 'zai', 'qwen'];
const FORMAT_SET = new Set(THINKING_FORMATS);

/** 某个接入点现在该用哪一档（模型自己的设置优先，键可能是稳定键或老的 id 键） */
export function levelFor(target) {
  const t = getThinking();
  const ep = asEndpoint(target);
  /* 先认稳定键（host/模型名）—— 模型被删了重建、id 变了也还认得出来。
   * 再退回老的 id 键（兼容主人已经存下的设置）。最后才用全局。 */
  const stable = perModelKeyOf(ep);
  if (stable && t.perModel[stable] !== undefined) return normalizeLevel(t.perModel[stable]);
  const id = typeof target === 'string' ? String(target).trim() : String(ep?.id ?? '');
  if (id && t.perModel[id] !== undefined) return normalizeLevel(t.perModel[id]);
  return normalizeLevel(t.level);
}

/**
 * 这个接入点说的是哪家的「思考方言」。
 *
 * 为什么必须分：同一件事（关思考 / 开思考），各家认的字段完全不一样 ——
 * 实测（2026-11-09，两台网关四种写法都试过）：
 *
 *   | 请求体                          | 飞鱼 ai.feiyuapi.top | 丸子 napi.wanzij.cn |
 *   |--------------------------------|----------------------|---------------------|
 *   | 什么都不发                       | 19 tok ❌ 还在想      | 22 tok ❌ 还在想     |
 *   | reasoning_effort:"none"         | 0 ✅                 | 49 tok ❌ 静默忽略   |
 *   | thinking:{type:"disabled"}      | 0 ✅                 | 0 ✅                |
 *   | reasoning_effort:"off"          | 200 / 0 tok          | **HTTP 400** ❌      |
 *
 * 两条铁律由此而来：
 *   · 关思考**永远**带上 `thinking.type='disabled'`（唯一全网关都认的写法）；
 *   · `reasoning_effort` 这个字段只在 openai 方言下发，而且**永不发 'off' 字面值**。
 *
 * @param {object|null} ep 接入点（{ baseURL, model, id }）
 * @returns {'openai'|'deepseek'|'zai'|'qwen'}
 */
export function thinkingFormatOf(ep) {
  /* 少数自建/中转接入点说不清是哪家，允许在配置里直接写 thinkingFormat 指定 */
  const forced = String(ep?.thinkingFormat ?? '').trim().toLowerCase();
  if (FORMAT_SET.has(forced)) return forced;
  const host = hostOf(ep?.baseURL);
  if (!host) return 'openai';
  if (host.includes('api.deepseek.com')) return 'deepseek';
  /* 智谱：开放平台 bigmodel.cn，企业版 open.bigmodel.cn，老名字 zhipu */
  if (host.includes('bigmodel.cn') || host.includes('zhipu')) return 'zai';
  /* 通义 / 百炼：dashscope.aliyuncs.com，国际站 dashscope-intl.aliyuncs.com */
  if (host.includes('dashscope') || host.includes('aliyuncs')) return 'qwen';
  return 'openai';
}

/** 会话选择器只列出已确认的档位。自动是本地策略，始终可选。 */
const modelCapabilityCache = new Map();

/**
 * 【2026-11-27 恢复·wait:false 快路径】
 *
 * 病根（2026-11-25 实测）：切会话时 /api/session-config 会 await 这里去问上游 `/models`，
 * 超时 1.5 秒、两层循环串行 —— 最坏卡好几秒；切到正在跑的会话更明显（顶栏图要 882~1804ms）。
 *
 * 约定：`opts.wait === false` = 调用方**不许等上游**：
 *   · 立刻返回本地能算出来的档位（已配置的 / 默认的）；
 *   · 探测照旧在后台跑（同一个 cache entry），跑完下次调用就能用上 —— 不能白探。
 *
 * 【2026-12-27 加·`opts.fresh === true`（主人要求「切换模型时自动测」）】
 *   · 切模型那一刻不吃新鲜度缓存：不管这家几分钟前探过什么，都重新问一遍上游，
 *     再把这一刻真正支持的档位给出去，让界面立刻藏掉不支持的；
 *   · 只在「切模型」这一个用户动作里用（前端调 /api/session-config?probe=1 ，
 *     还有模型面板的 /api/thinking?probe=1）——切会话还是走 wait:false 快路径，
 *     不许因为这个把顶栏又拖慢（check-topcfg-fast 钉着）；
 *   · 代价上限仍是探测本身那一次 /models 请求（1.5 秒超时、两条路径），
 *     只在用户明确切模型时付一次，不影响日常切会话。
 */
export async function detectSessionLevels(ep, fetchModel = fetch, opts = {}) {
  if (Array.isArray(ep?.thinkingLevels) || !ep?.model || !ep?.baseURL) return sessionLevelsFor(ep);
  const key = createHash('sha256').update(JSON.stringify([ep.baseURL, ep.model, ep.apiKey])).digest('hex');
  let entry = modelCapabilityCache.get(key);
  /* fresh：切模型那一刻强制重探——旧 entry 还在跑也等它的结果（同一趟请求），
   * 已经探完的就作废重问；作废只动这一家的条目，不影响别的模型。 */
  const fresh = Boolean(opts && opts.fresh);
  if (entry && fresh && entry.done) {
    modelCapabilityCache.delete(key);
    entry = null;
  }
  if (!entry || entry.until <= Date.now()) {
    entry = { until: Date.now() + 60_000, done: false, value: undefined };
    entry.result = (async () => {
      try {
        const url = new URL(ep.baseURL);
        if (!['http:', 'https:'].includes(url.protocol)) return undefined;
        url.search = '';
        url.hash = '';
        const modelsPath = url.pathname.replace(/\/+$/, '') + '/models';
        const options = {
          headers: ep.apiKey ? { Authorization: `Bearer ${ep.apiKey}` } : {},
          signal: AbortSignal.timeout(1500),
          redirect: 'error',
        };
        const paths = [modelsPath];
        if (!url.pathname.replace(/\/+$/, '').endsWith('/v1')) paths.push(modelsPath.replace(/\/models$/, '/v1/models'));
        let levels;
        for (const path of paths) {
          for (const suffix of ['/' + encodeURIComponent(ep.model), '']) {
            url.pathname = path + suffix;
            const response = await fetchModel(url, options);
            if (!response.ok) { await response.body?.cancel(); continue; }
            const data = await response.json().catch(() => null);
            const model = Array.isArray(data?.data) ? data.data.find((item) => item?.id === ep.model) : data;
            if (model?.id !== ep.model) continue;
            levels = model.supported_reasoning_efforts ?? model.supported_reasoning_effort ?? model.thinkingLevels;
            if (Array.isArray(levels)) break;
          }
          if (Array.isArray(levels)) break;
        }
        if (!Array.isArray(levels)) return undefined;
        entry.until = Date.now() + 600_000;
        return levels.map((level) => level === 'none' ? 'off' : level);
      } catch { return undefined; }
    })().then((v) => { entry.done = true; entry.value = v; return v; });
    modelCapabilityCache.set(key, entry);
    if (modelCapabilityCache.size > 128) modelCapabilityCache.delete(modelCapabilityCache.keys().next().value);
  }
  /* 【2026-11-27】快路径：不 await。
   *   · 后台已经探完了（entry.done）→ 用探到的结果（否则「白探」，下次还得再问一遍）；
   *   · 还在探 → 先给本地保底档位，绝不卡在这里等上游。 */
  if (opts && opts.wait === false) {
    return sessionLevelsFor(entry.done ? { ...ep, thinkingLevels: entry.value } : ep);
  }
  /* fresh 不等同于 wait:true 的老口径：上面已经把已完成的旧结果作废重问了，
   * 这里等的是**新一趟**探测的结果（正在跑的那趟复用同一 entry.result，不重复打上游）。 */
  return sessionLevelsFor({ ...ep, thinkingLevels: await entry.result });
}

/**
 * 【2026-12-28 加·官方已知模型档位表（中转站探测拿不到档位时的兜底）】
 *
 * 起因（实测 2026-12-28）：主人那条 muse-ember-1.1 走中转站 us-1.nikoapi.xyz，
 * 它的 /models 条目只有 id/object/created/owned_by，不报
 * supported_reasoning_efforts → 探测无果、只能给全档，连上游明文拒绝的「关」
 * 都留着。这张表收**官方文档查实**的模型档位，命中就按官方来。
 *
 * 优先级（sessionLevelsFor 里）：主人自配 thinkingLevels > 上游探测结果 >
 * 本表 > 方言保底。探测一旦有结果盖过本表，所以本表只在「探测不到」时生效，
 * 不会拿旧情报压住新事实。
 *
 * 表里只收官方一手文档写死的（引用日期 2026-12-28，2026-12-29 主人要求严检后
 * 逐个重开官方模型页复核，下列修正以复核日为准）：
 *   · Meta Muse 家族（dev.meta.ai/docs/reasoning）：minimal/low/medium/high/
 *     xhigh/max，none 一律不支持（发了 400）。其中 muse-wonder-1.0、
 *     muse-spark-1.3、muse-ember-1.0/1.1 支持 max；muse-spark-1.1/1.2 与
 *     *-contributor 不支持 max（只到 xhigh）。
 *   · OpenAI 各官方模型页（developers.openai.com/api/docs/models/<model>，页面
 *     原文 "Reasoning.effort supports:" 一行）：
 *       gpt-5     = minimal/low/medium/high（无 none/xhigh/max）；
 *       gpt-5.1   = none/low/medium/high；
 *       gpt-5.2   = none/low/medium/high/xhigh；
 *       gpt-5.4   = none/low/medium/high/xhigh（无 minimal；mini/nano 同页同表）；
 *       gpt-5.4-pro = medium/high/xhigh；
 *       gpt-5.5   = none/low/medium/high/xhigh（无 minimal）；
 *       gpt-5.5-pro = medium/high/xhigh；
 *       gpt-5.6   = none/low/medium/high/xhigh/max（无 minimal）；
 *       gpt-6.1-sol = low/medium/high/xhigh/max（无 none/minimal）；
 *       gpt-6.3-astra：Chat Completions 只到 xhigh（max 会 400，Responses 才有），
 *                     本应用走 Chat Completions 故只列 low/medium/high/xhigh。
 *     o 系列（o1/o3/o4-mini）：官方老指南口径只认 low/medium/high（模型页未单列
 *     支持表），维持三档；gpt-5 / gpt-5-mini / gpt-5-nano 里 mini、nano 两页未
 *     单列支持表，**不从 gpt-5 本名推**，落回放保底（见下方收窄注）。
 *   · Claude（官方 platform.claude.com/docs/en/build-with-claude/thinking/
 *     reference/configuration 逐模型表，2026-12-29 复核）：Opus 5.5 / Opus 5.6
 *     的 "disabled" 列是 400 error（关思考直接 400），effort 全档 low..max →
 *     表里不含 off。原 Opus 5（5.0）"disabled" 仅在 high 及以下 effort 可用
 *     （条件式）——本表仍保守不列 off，免得用户在高档上点「关」吃 400。智谱 glm
 *     走 zai 开关方言（fieldsForLevel 已处理），不在此表；未知 openai 兼容模型
 *     回落保守集（见 sessionLevelsFor）。
 * 匹配是**模型名归一后精确/前缀**（去掉 vendor 前缀如 meta/、openai/，
 * 小写），不是主机匹配：同一模型名走哪家网关都认得；名字对不上就回落老口径。
 * 官方改档位的话改这一处即可；表只影响界面列哪几档，不拦截发出去的值
 * （值不被认时降档链照常兜底）。
 */
const KNOWN_MODEL_LEVELS = [
  /* Meta（官方 dev.meta.ai/docs/reasoning，2026-12-29 复核） */
  { re: /^muse-wonder-1\.0$/, levels: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] },
  { re: /^muse-spark-1\.3$/, levels: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] },
  { re: /^muse-spark-(1\.[12]|1\.3-contributor|1\.2-contributor)$/, levels: ['minimal', 'low', 'medium', 'high', 'xhigh'] },
  { re: /^muse-ember-1\.[01]$/, levels: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] },
  /* OpenAI（官方模型页 developers.openai.com/api/docs/models/<model>，
   * 2026-12-29 主人要求严检后逐页重开复核；每条带页面原文 "Reasoning.effort
   * supports:" 的值。-pro 变体页单列 medium/high/xhigh，须排在同号本名前截住；
   * 带日期快照后缀（-2026-03-05 等）靠 (-|$) 一并命中本名）。 */
  { re: /^gpt-5\.4-pro(-|$)/, levels: ['medium', 'high', 'xhigh'] },
  { re: /^gpt-5\.5-pro(-|$)/, levels: ['medium', 'high', 'xhigh'] },
  { re: /^gpt-5\.6(-|$)/, levels: ['off', 'low', 'medium', 'high', 'xhigh', 'max'] },
  /* 【2026-12-29 严检修正】gpt-5.4 本名/mini/nano 官方页都是
   * none/low/medium/high/xhigh——旧表误藏了 off（none 是正式档），补回。 */
  { re: /^gpt-5\.4(-|$)/, levels: ['off', 'low', 'medium', 'high', 'xhigh'] },
  /* 【2026-12-29 严检修正】gpt-5.5 本名官方页是 none/low/medium/high/xhigh
   * ——旧表给的 minimal 是假档（官方双拒）、off 是真档却误藏了。 */
  { re: /^gpt-5\.5(-|$)/, levels: ['off', 'low', 'medium', 'high', 'xhigh'] },
  { re: /^gpt-5\.2(-|$)/, levels: ['off', 'low', 'medium', 'high', 'xhigh'] },
  /* 【2026-12-29 严检修正】gpt-5.1 只到 high（官方页），旧宽口径多列了 xhigh。 */
  { re: /^gpt-5\.1(-|$)/, levels: ['off', 'low', 'medium', 'high'] },
  /* 【2026-12-29 严检修正】gpt-5 本名只到 high（官方页 minimal/low/medium/high）。
   * 【收窄】旧宽口径 /^gpt-5(\.|-|$)/ 会把 gpt-5.3 这类没单页复核过的子版本、
   * 以及 gpt-5-mini/nano（其页面未单列支持表）一并误盖本表。注意别写成
   * /^gpt-5(-|$)/——那同样会误命中 gpt-5-mini。现在只认本名与带日期快照的本名
   * （gpt-5-2025-08-07 式）；其余未复核子版本**返回 null 落回保底集**（保底是
   * 宁可多列、靠降档链兜底的保守集；拿没单页核过的版本冒充官方表才是错的）。
   * 手机版同口径（本名 equals 或 gpt-5-202 前缀）。 */
  { re: /^gpt-5(-202|$)/, levels: ['minimal', 'low', 'medium', 'high'] },
  /* 【2026-12-29 严检修正】gpt-6.1-sol 官方页：low/medium/high/xhigh/max（无
   * none/minimal）；须排在下面 gpt-6 宽口径之前截住。 */
  { re: /^gpt-6\.1-sol(-|$)/, levels: ['low', 'medium', 'high', 'xhigh', 'max'] },
  /* 【2026-12-28 补·12-29 复核保留】gpt-6.3-astra：官方指南明说 Chat Completions
   * 口径只认 low/medium/high/xhigh（max 只在 Responses API），本应用走
   * Chat Completions 故不列 max/off/minimal（少列比多列被 400 强，降档链兜底）。
   * 【收窄】旧 /^gpt-6(\.|-|$)/ 把 6.1-sol 等都误盖成这张四档表；现收窄到本名，
   * 其余 gpt-6.x 未逐页复核者落回放（返 null 走保底），不硬盖。 */
  { re: /^gpt-6\.3-astra(-|$)/, levels: ['low', 'medium', 'high', 'xhigh'] },
  /* 【2026-12-28 补·12-29 复核保留】Claude Opus 5.5/5.6（官方 thinking 配置逐模型表）：
   * "disabled" 列 400 error → 不含 off；effort 五档 low..max。认 claude-opus-5-5/
   * 5-6（点号版 claude-opus-5.5 同理归一后是 5.5，靠 (-|$) 命中）。 */
  { re: /^claude-opus-5[.-][56](-|$)/, levels: ['low', 'medium', 'high', 'xhigh', 'max'] },
  /* o 系列：o1 / o1-mini / o3 / o3-mini / o4-mini —— 第 3 位可能是 -（o4-mini）或结尾，
   * 所以不能只用 /^o[134](-|$)/（那会把 o4-mini 漏掉回落全档）；认 o1/o3/o4 前缀，
   * o1/o3/o4-mini 这几个号的档位官方就只有 low/medium/high（同上，宽前缀的误伤由降档链兜）。 */
  { re: /^o[134]/, levels: ['low', 'medium', 'high'] },
  /* 【2026-12-31 补·官方 models 页 + deployment-checklist 复核（检索日 2026-12-31）】
   * gpt-6.2 家族：官方页 Reasoning 一栏只有 low/medium/high/xhigh/max，
   * deployment-checklist 原话 "GPT-6.2 Astra and GPT-6.2 Sol do not [support none]"；
   * 本应用 Chat Completions 实测上游 400 原话：gpt-6.2-sol
   * "does not support reasoning effort \"none\"; use low, medium, high, xhigh or max"
   * （sharellm.net，2026-12-31 14:34）——主人踩的正是这一格：菜单里有「关」，
   * 选了必 400。gpt-6.1-terra / gpt-6-luna 官方页则明列 none，给全档含 off。 */
  { re: /^gpt-6\.2-(sol|astra)(-|$)/, levels: ['low', 'medium', 'high', 'xhigh', 'max'] },
  { re: /^gpt-6\.1-terra(-|$)/, levels: ['off', 'low', 'medium', 'high', 'xhigh', 'max'] },
  { re: /^gpt-6-luna(-|$)/, levels: ['off', 'low', 'medium', 'high', 'xhigh', 'max'] },
  /* 【2026-12-31 补·腾讯云《深度思考》文档（intl.cloud.tencent.com/zh/document/product/1300/80637，
   * cloud.tencent.com.cn/document/api/647/131208）+ 千问平台思考模式页，检索日 2026-12-31】
   * 各家官方档位（openai 方言网关转发同样适用；zai/qwen/deepseek 方言走 fieldsForLevel
   * 的开关字段，本表只决定菜单列哪几档）：
   * · GLM-5.4 / 5.3 / 5.3-Flash / 5.3-FlashX：仅 low/high/max，其余取值报错，思考不可关；
   *   GLM-5.2 全档（none/minimal=放弃思考，low/medium→high、xhigh→max 上游映射）；
   * · Kimi K3 / K3.1 Pro（含 HighSpeed）：low/high/max；Kimi K2.7 Code：不支持
   *   reasoning_effort（发了轻则被忽略重则 400，降档链兜底）；
   * · MiniMax-M4 / M3.1-Flash：low..max，不支持 none（传入 400）；MiniMax-M3：强度
   *   参数被忽略（adaptive，思考不可关）——给 effort 档只为把「关」藏掉；
   * · DeepSeek V4 Pro / Flash（openai 方言网关）：none/low/high/max（无 medium）。 */
  { re: /^glm-5\.[34](-|$)/, levels: ['low', 'high', 'max'] },
  { re: /^glm-5\.2(-|$)/, levels: ['off', 'low', 'medium', 'high', 'xhigh', 'max'] },
  { re: /^kimi-k3(\.1)?(-pro)?(-highspeed)?(-|$)/, levels: ['low', 'high', 'max'] },
  { re: /^kimi-k2\.7-code(-|$)/, levels: ['low', 'high', 'max'] },
  { re: /^minimax-m4(-|$)/, levels: ['low', 'medium', 'high', 'xhigh', 'max'] },
  { re: /^minimax-m3(\.1-flash)?(-|$)/, levels: ['low', 'medium', 'high', 'xhigh', 'max'] },
  { re: /^deepseek-v4(\.1)?(-|$)/, levels: ['off', 'low', 'high', 'max'] },
];

/** 模型名归一：小写、去掉 vendor 前缀（meta/xxxx、openai/xxxx），供已知表精确匹配用。 */
/* ═══ 【2026-12-31 加·上游亲口教出来的档位（learned caps）】═══
 *
 * 网关对不认的档位回 400 时，原话里经常带着完整支持列表（例如
 * gpt-6.2-sol: "does not support reasoning effort \"none\"; use low, medium,
 * high, xhigh or max"）。这是比任何文档都准的一手事实 —— 当场解析、按
 * 「主机/模型」稳定键存进 .state/thinking-caps.json；sessionLevelsFor 在
 * 探测无果时优先用它。于是任何网关 × 任何模型，只要撞过一次 400，
 * 下一次档位菜单就会把不支持的档（比如「关」）藏掉，主人选不到必炸的档。
 *
 * 优先级（sessionLevelsFor）：主人自配 thinkingLevels / 上游探测结果
 * > learned（本网关实测）> KNOWN_MODEL_LEVELS（官方文档表）> 方言保底。
 */
const CAPS_FILE = join(config.dataDir, '.state', 'thinking-caps.json');
const learnedCache = new Map();
const EFFORT_TOKENS = new Set(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);

/** 从上游报错原话里解析出支持档位列表；认不出返回 null。 */
export function parseSupportedEfforts(text) {
  const t = String(text ?? '');
  if (!t) return null;
  const m = t.match(/use\s+((?:[a-z]+)(?:\s*,\s*[a-z]+)*(?:\s*,?\s*or\s+[a-z]+)?)/i)
    || t.match(/supported[^:.\n]{0,40}:\s*([a-z]+(?:\s*,\s*[a-z]+)*)/i);
  if (!m) return null;
  const raw = m[1].split(/,|\s+or\s+/i).map((s) => s.trim().toLowerCase()).filter(Boolean);
  const out = [];
  for (const tok of raw) {
    const lv = tok === 'none' ? 'off' : tok;
    if (EFFORT_TOKENS.has(lv) && !out.includes(lv)) out.push(lv);
  }
  return out.length ? out : null;
}

function readCaps() {
  try {
    const j = JSON.parse(readFileSync(CAPS_FILE, 'utf8'));
    return j && typeof j === 'object' ? j : {};
  } catch { return {}; }
}
function writeCaps(data) {
  const dir = join(config.dataDir, '.state');
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileAtomic(CAPS_FILE, JSON.stringify(data, null, 2));
}

/** 记住某个网关×模型真正支持的档位（内存 + 落盘，重启不丢）。 */
export function learnModelLevels(ep, levels) {
  const key = perModelKeyOf(ep);
  const clean = Array.isArray(levels) ? levels.filter((l) => EFFORT_TOKENS.has(l)) : [];
  if (!key || !clean.length) return null;
  learnedCache.set(key, clean.slice());
  try {
    const cur = readCaps();
    cur[key] = { levels: clean, at: new Date().toISOString() };
    writeCaps(cur);
  } catch { /* 落盘失败也留着内存版，本进程内照样生效 */ }
  return clean.slice();
}

/** 读某个网关×模型学到的档位（内存缓存优先，其次读盘）。 */
export function learnedModelLevels(ep) {
  const key = perModelKeyOf(ep);
  if (!key) return null;
  const hit = learnedCache.get(key);
  if (hit) return hit.slice();
  const cur = readCaps();
  const v = cur && cur[key];
  const levels = v && Array.isArray(v.levels) ? v.levels.filter((l) => EFFORT_TOKENS.has(l)) : null;
  if (levels && levels.length) { learnedCache.set(key, levels); return levels.slice(); }
  return null;
}

/**
 * 撞到「档位值不被认」的 400/422 时调：把上游列的支持档学下来。
 * 返回学到的数组（认不出返回 null），调用方可把它拼进给主人看的报错里。
 */
export function learnFromUpstreamError(ep, status, text) {
  if (status !== 400 && status !== 422) return null;
  const levels = parseSupportedEfforts(text);
  if (!levels) return null;
  return learnModelLevels(ep, levels);
}

export function normalizedModelId(ep) {
  const raw = String(ep?.model ?? '').trim().toLowerCase();
  return raw.includes('/') ? raw.slice(raw.lastIndexOf('/') + 1) : raw;
}

/** 已知模型表查表：命中返回官方档位数组（内部档位名），没命中返回 null。 */
export function knownModelLevels(ep) {
  const id = normalizedModelId(ep);
  if (!id) return null;
  for (const row of KNOWN_MODEL_LEVELS) {
    if (row.re.test(id)) return row.levels.slice();
  }
  return null;
}

export function sessionLevelsFor(ep) {
  const format = thinkingFormatOf(ep);
  const configured = ep?.thinkingLevels;  /* 【2026-11-22 回滚·主人要求「思考档位恢复多档可选」】
   *
   * 上一版这里把「官方 deepseek 只认开关」的实测结论放大成了全局规则：
   * verified 只给 ['off']，再被下面的 `format === 'openai' || id === 'off'` 一卡，
   * 官方 deepseek 的会话里就只剩一个「自动」—— 主人的选择直接消失了。
   *
   * 那条实测本身没错（api.deepseek.com 官方确实固定强度），但**不能拿它去限制
   * 中转站**：实测 api.gonka24.com 的 deepseek-v4-flash-0731，low 和 high 的
   * 思考链长度、措辞明显不同（low 会先写「分析用户的请求」的分点，high 直接一句结论），
   * medium / xhigh / max 全部 200，只有字面值 'off' 会 400。
   *
   * 所以分两层：
   *  · 模型自己报了 supported_reasoning_efforts / thinkingLevels → 信它
   *  · 没报 → 按方言给「保守但可用」的一组（openai 兼容一律给全档）
   * 官方 deepseek 仍按实测只给 off（它真不区分强度，给多了是骗主人）。
   */
  const isOfficialDeepseek = format === 'deepseek' && hostOf(ep?.baseURL) === 'api.deepseek.com';
  /* 【2026-12-28】已知模型表垫在探测之后、方言保底之前：configured（自配或探测结果）
   * 有就用它；没有才查表（官方文档档位）；表里也没有才回到 deepseek 官方特例 /
   * 方言保底。探测拿到真结果会经 configured 进来盖过本表，不会用旧情报压新事实。
   * 【2026-12-31 再加一层·上游 400 亲口教的（learned）】网关把「这个模型到底认哪些档」
   * 写进 400 原话时（例：gpt-6.2-sol "does not support reasoning effort \"none\";
   * use low, medium, high, xhigh or max"），当场解析存进 .state/thinking-caps.json，
   * 下次画菜单就用它——比任何文档都准的一手事实，优先于官方表（它描述的是
   * 主人正在用的这家网关，而不是官方直连）。 */
  const fallback = learnedModelLevels(ep) ?? knownModelLevels(ep)
    ?? (isOfficialDeepseek ? ['off'] : null);
  const supported = Array.isArray(configured) ? configured : fallback;
  if (supported) {
    return LEVELS.filter(({ id }) => id === 'auto' || supported.includes(id));
  }
  /* 没配置也没探测结果：
   *  · openai 兼容（含所有中转站、Ollama、乱七八糟的网关）→ 【2026-12-28 收窄】
   *    原全档 `LEVELS.slice()` 会把 minimal/max 也列给不支持的模型（主人实测切到
   *    表外中转模型时看到假档位）。minimal 只有 Meta/gpt-5 家族认、max 只有
   *    Muse/gpt-5.6/Claude 认——都不在「未知模型」的保底里。不在表里、探测又无果
   *    的未知模型只给 off/low/medium/high/xhigh 五档，含 off 是因为多数 openai
   *    兼容网关认 reasoning_effort:none 或忽略该字段；真不认的会被降档链接住。
   *    已知表命中的模型不走这里（fallback 非空提前返回），不受此收窄影响。
   *  · deepseek / zai / qwen 方言：传输层只有一个开关，给 off + 一档 on 就够。 */
  if (format === 'openai') return LEVELS.filter(({ id }) => ['auto', 'off', 'low', 'medium', 'high', 'xhigh'].includes(id));
  return LEVELS.filter(({ id }) => id === 'auto' || id === 'off' || id === 'medium');
}

/**
 * perModel 的稳定键：主机 + '/' + 模型名。
 *
 * 【为什么要换】老的键是接入点 id（如 mmvkk4li5x2td）。模型一删一建 id 就变，
 * 于是主人设的档位落在一个再也没人读的孤儿键上 —— 实测 .state/thinking.json 里
 * `mmvkk4li5x2td: off` 就是一个已经不在 models.json 里的 id。
 * 换成「地址 + 模型名」之后，重新加同一个模型还是同一个键。
 *
 * @returns {string} 'ai.feiyuapi.top/deepseek-v4.1-flash'（算不出来就是空串）
 */
export function perModelKeyOf(ep) {
  const host = hostOf(ep?.baseURL);
  const model = String(ep?.model ?? '').trim();
  if (!host || !model) return '';
  return host + '/' + model;
}

/** 把「接入点对象」或「接入点 id」统一成接入点对象（认不出就 null） */
function asEndpoint(target) {
  if (!target) return null;
  if (typeof target === 'object') return target.baseURL || target.model ? target : null;
  const id = String(target).trim();
  if (!id) return null;
  try {
    return endpointFor(id);
  } catch {
    return null;
  }
}

/**
 * 把配置里的档位解析成「这一轮真正要发给网关的档位」。
 *
 * 【2026-12-26 主人改·「默认」档 = 按模型上游自带档位】
 *
 * 原话：「把思考强度里的【自动】改为【默认】（如果选这个，会按照该模型上游
 * 本身给其设置的思考档位来）」
 *
 * 所以 'auto'（界面上的「默认」）解析成 **null** —— 调用方拿到 null 就
 * 一个思考字段都不发（withEffort(null) → fields 为空），上游用它自己给这个
 * 模型配的档位。原来「按有没有工具现算成 high/low」的逻辑已经删掉。
 *
 * 显式选了的档位原样返回。
 *
 * @param {string} level 配置里的档位（可能是 auto）
 * @param {{hasTools?:boolean, toolHeavy?:boolean}} [_ctx] 保留参数位（老调用点还在传）
 * @returns {string|null} 具体档位；'auto'（默认）→ null（什么都不发）
 */
export function resolveLevel(level, _ctx = {}) {
  const lv = normalizeLevel(level);
  if (lv === 'auto') return null;
  return lv;
}

/**
 * 把档位翻译成真正发给网关的那一组字段（**按接入点的方言分派**）。
 *
 * 这里是整个功能的要害，参数都是实测出来的（见 thinkingFormatOf 上方的表），
 * 不是照文档猜的。四种方言 × 四个档位的对照：
 *
 *   | 档位          | openai（默认）                        | deepseek                | zai                                        | qwen                             |
 *   |---------------|---------------------------------------|-------------------------|--------------------------------------------|----------------------------------|
 *   | off           | thinking:{type:disabled} + effort:none | thinking:{type:disabled} | thinking:{type:disabled, clear_thinking:false} | thinking:{type:disabled} + enable_thinking:false |
 *   | low/medium/high/xhigh/max | reasoning_effort: 档位      | thinking:{type:enabled} | thinking:{type:enabled, clear_thinking:false} | enable_thinking:true             |
 *
 * ── deepseek 官方：不认 reasoning_effort，三档等价 ────────────────
 *
 * 实测 2026-11-09，接入点 mmvjvxqzcxple（api.deepseek.com / deepseek-flash），
 * 交错采样 10 轮、"鸡兔同笼"、max_tokens=4000，看 usage.completion_tokens_details
 * .reasoning_tokens 的中位数：
 *
 *   | 发什么                      | reasoning_tokens 中位 | 区间     |
 *   |----------------------------|----------------------|----------|
 *   | 什么都不发（对照）            | 84                   | 58~93    |
 *   | thinking:{type:enabled}     | 74.5                 | 68~92    |
 *   | reasoning_effort:low        | 77.5                 | 62~88    |
 *   | reasoning_effort:high       | 77.5                 | 66~94    |
 *   | reasoning_effort:max        | 78                   | 61~128   |
 *   | thinking:{type:disabled}     | 没有（null），正文 3 tok | —      |
 *
 * 判据：低/高/最高 三档相对「什么都不发」的差（-6.5 / -6.5 / -6）全都落在
 * 对照组自身抖动（35 tok）以内 —— 也就是说**这个字段对思考长度没有任何影响**，
 * 而且是 HTTP 200 静默忽略，不报错。
 *
 * 所以 deepseek 方言只发开/关：`thinking:{type:'enabled'|'disabled'}`。
 * 主人在这类接入点上选「低/高/最高」发出去的东西一模一样 —— 这是上游的限制，
 * 不是我们的 bug。**别再改成发 reasoning_effort**，实测过没用。
 * （界面上想提示「该模型只有开/关」是另一件事，要主人点头再动。）
 *
 * 唯一的例外是 host 里带 deepseek 但其实是中转站的（比如 ai.feiyuapi.top），
 * 那种会被判成 openai 方言，走 reasoning_effort —— 实测那家是认的。
 *
 * 两条铁律（改动这里请先读一遍）：
 *   1. 关档位**永远**带 `thinking.type='disabled'` —— 这是唯一全网关都认的关闭写法。
 *      光发 `reasoning_effort:'none'` 在丸子那种网关上会被静默忽略（实测照样 49 tok）。
 *   2. `reasoning_effort` 只在 openai 方言下发，且**永不发 'off' 字面值** ——
 *      丸子网关对它回 HTTP 400 `unsupported reasoning effort: "off"`。
 *
 * 之前「关了还在想」的根因：代码把 off 原样当成本值发出去，网关回 400，
 * 降级逻辑以为「模型不支持这个字段」，于是把它整个删掉重发 —— 变成"什么都不发"，
 * 而网关默认就是开思考。所以关掉档位时**必须显式发 disabled**，不能靠省略字段。
 *
 * @param {string} level 解析后的档位（off/low/medium/high/xhigh/max；老值当场换算）
 * @param {object|null} [ep] 这一轮用的接入点；不传按 openai 方言（保住老调用点行为）
 * @returns {{fields: object, mode: 'off'|'effort'|'on'}}
 */
export function fieldsForLevel(level, ep = null) {
  if (!level) return { fields: {}, mode: 'on' };
  /* null / '' 是降级链里「什么都不发」那一档，上面已经挡掉了。
   * 剩下的一律先换算成七档之一，别把 on / minimal 这些老值漏给网关。
   * （medium / xhigh 自 11-16 起是真档位，不再是「老值」。）
   *
   * 【2026-12-26】'auto'（界面上的「默认」）= 什么都不发，让上游用它自己
   * 给这个模型配的档位。以前这里兜底成 low，现在不能兜了 —— 主人要的就是
   * 「别替他发，听上游的」。 */
  const norm = normalizeLevel(level);
  if (norm === 'auto') return { fields: {}, mode: 'on' };
  const lv = norm;
  const fmt = thinkingFormatOf(ep);

  if (lv === 'off') {
    if (fmt === 'zai') {
      // 智谱认 clear_thinking（要不要把上一轮的思考清掉），这里明确清掉
      return { fields: { thinking: { type: 'disabled', clear_thinking: false } }, mode: 'off' };
    }
    if (fmt === 'qwen') {
      // 通义/百炼的原生开关是 enable_thinking，但 thinking.type 也认，两个一起发最稳
      return { fields: { thinking: { type: 'disabled' }, enable_thinking: false }, mode: 'off' };
    }
    if (fmt === 'deepseek') {
      /* 【2026-11-09 实测】官方不认 reasoning_effort（交错采样 10 轮，
       * low/high/max 的 reasoning_tokens 中位 77.5/77.5/78，相对「什么都不发」
       * 的 84 全在噪声内）。所以这里只发开关，别加 effort —— 加了也白发。
       * 详见上方方言表下的实测记录。 */
      return { fields: { thinking: { type: 'disabled' } }, mode: 'off' };
    }
    // openai 方言（含所有没认出来的中转站）：两条路一起发，
    // thinking.type 是官方语义，reasoning_effort:'none' 是给只认这个字段的网关兜底。
    return { fields: { thinking: { type: 'disabled' }, reasoning_effort: 'none' }, mode: 'off' };
  }

  if (fmt === 'deepseek') {
    /* 官方只有「开/关」一个布尔语义，强度由模型自己定。
     * 实测（2026-11-09）它连 reasoning_effort 都不认，三档发出去一模一样，
     * 详见上方方言表下的实测记录。所以这里刻意不带 effort。 */
    return { fields: { thinking: { type: 'enabled' } }, mode: 'on' };
  }
  if (fmt === 'zai') {
    return { fields: { thinking: { type: 'enabled', clear_thinking: false } }, mode: 'on' };
  }
  if (fmt === 'qwen') {
    return { fields: { enable_thinking: true }, mode: 'on' };
  }
  return { fields: { reasoning_effort: lv }, mode: 'effort' };
}

/**
 * 兼容旧调用：给 body 加档位字段。
 *
 * @param {object} body 原始请求体
 * @param {string|null} level 档位
 * @param {object|null} [ep] 这一轮用的接入点（决定用哪家方言）
 */
export function withEffort(body, level, ep = null) {
  const { fields, mode } = fieldsForLevel(level, ep);
  if (!Object.keys(fields).length) return { body, effort: null, mode };
  return { body: { ...body, ...fields }, effort: level ?? null, mode };
}

/**
 * 这个错误是不是「上下文塞爆了」，而且带上游报的窗口大小。
 *
 * 这是 2026-10-27 补的：真会话已经到 104 万 token（compress.mjs 自己都算得出来），
 * 而压不压的线是 80%×窗口 = 104.8 万 —— 一直卡在「马上要压、又还没到线」的缝里。
 * 上游这时候直接回 400 context_length_exceeded，而 llm.mjs 原来遇到 400 就立刻抛错，
 * 一个字都不试着救。主人看到的就是「聊两句就爆」。
 *
 * 所以这里认出这类报错，顺便把上游自己说的窗口捞出来，让 llm.mjs 能当场压到那个数以内。
 * @returns {number|null} 上游报的窗口大小（认不出就是 null）
 */
export function contextOverflowSize(status, text) {
  if (status !== 400 && status !== 413 && status !== 422) return null;
  const t = String(text ?? '');
  const hit = /context[_ ]length|context_length_exceeded|maximum context|too many tokens|exceeds? the maximum|prompt is too long|input is too long/i.test(t);
  if (!hit) return null;
  //
  // 报错里常常两个数一起出现：请求量 + 窗口量，谁大谁小都不一定
  // （实测两种都遇过：「maximum context length is 1048576 tokens. However, you requested
  //   1045901 tokens」请求量比窗口小；「prompt is too long: 1200000 tokens > 1048576」请求量大）。
  // 所以不能只靠大小猜，先认「窗口」旁边那个数。
  const WIN_NEAR = /(?:maximum context\s*length\s*is|maximum\s*(?:context|prompt)?\s*(?:length|size)?\s*(?:is|=)?\s*|context\s*(?:length|window)\s*(?:is|=|of)?\s*|max(?:imum)?\s*=?\s*|limit\s*(?:is|=)?\s*|>\s*)(\d{4,9})/i;
  const near = t.match(WIN_NEAR);
  if (near) {
    const n = Number(near[1]);
    if (Number.isFinite(n) && n >= 4096) return n;
  }
  const nums = (t.match(/\d{4,9}/g) || []).map(Number).filter((n) => n >= 4096);
  if (!nums.length) return -1; // 认出来了，但没说大小
  // 没有上下文线索：取最小的那个（窗口通常比超量的请求还小）
  return Math.min(...nums);
}

/**
 * 这个错误是不是「模型不认 reasoning 字段」。
 *
 * 注意检查的是 `reasoning_effort` / `thinking` 这一类参数名，
 * 不能拿 off 本身当判据——网关对 "off" 回的正是 unsupported reasoning effort，
 * 但那是「值不合法」，不是「这个模型不支持思考」。
 */
export function isUnsupportedEffortError(status, text) {
  const t = String(text ?? '');
  if (status !== 400 && status !== 422) return false;
  return /reasoning_effort|reasoning effort|reasoning\.effort|thinking|UNSUPPORTED_REASONING|unknown.*parameter/i.test(t);
}

/**
 * 这个错误是不是「模型压根不支持思考」——只在这种情况下才降级。
 * 判据：报错里点名 reasoning/thinking 字段，且不是「值不合法」那种。
 */
export function isThinkingUnsupported(status, text) {
  const t = String(text ?? '');
  if (!isUnsupportedEffortError(status, text)) return false;
  // 网关说 "unsupported reasoning effort: off" 属于值不对，重试用别的值没意义
  return /unknown|not support|unsupported parameter|unrecognized|unexpected/i.test(t)
    && !/unsupported reasoning effort/i.test(t);
}

/**
 * 这个错误是不是「档位值本身不被认」——可以往下降一档重试。
 *
 * 【2026-11-17 加·超高/最高在官方 OpenAI 会 400】
 *
 * `xhigh` 不是 OpenAI 官方 reasoning_effort 的值（官方只有 low/medium/high），
 * 部分中转站认它，官方接口直连时回的是：
 *   HTTP 400  "unsupported reasoning effort: xhigh"
 * 或者 `invalid value for 'reasoning_effort'`。
 *
 * 原来的 isThinkingUnsupported 故意**排除**了这种错误（注释写「重试用别的值没意义」）——
 * 那句话在「模型压根不支持思考」的场景下是对的，但漏了另一种情况：
 * 模型支持思考，只是**不认这一档**。这时候往下退一档完全有意义，
 * 而不是让整轮直接失败（主人看到的是一句话都出不来）。
 *
 * 判据：400/422 + 报错里点名 effort 值域。
 * 注意不退到 'off' —— 那是主人明确关掉的语义，不能偷偷打开。
 */
export function isEffortValueRejected(status, text) {
  if (status !== 400 && status !== 422) return false;
  const t = String(text ?? '');
  if (!/effort/i.test(t)) return false;
  return /unsupported reasoning effort|invalid value|not a valid|unknown.*effort|effort.*(?:invalid|unsupported)|enum/i.test(t);
}

/**
 * 降档顺序：失败时依次往下降，最后退到「什么都不发」。
 *
 * 【关 档位不再退到「什么都不发」】以前 off 的链是 [off, null]，
 * 可「什么都不发」在这个网关上的意思正是**开思考** —— 退到那一步等于把
 * 主人亲手关掉的思考又打开了（就是「关了还在想」这个 bug 的一半）。
 * 现在 off 只试一次，真被拒就老实报错。
 */
function fallbackChain(level) {
  if (level === 'off') return ['off'];
  if (level === 'on') return ['on', null];
  const i = EFFORT_ORDER.indexOf(level);
  if (i < 0) return [null];
  const chain = [level];
  for (let k = i - 1; k >= 0; k--) chain.push(EFFORT_ORDER[k]);
  chain.push(null);
  return [...new Set(chain)];
}

/**
 * 依次尝试「当前档 → 更低档 → 不带这个字段」。
 *
 * @param {(body:object, level:string|null) => Promise<any>} attempt
 *   用给定的请求体真正发一次；返回 result，抛错要带上 status / text
 * @param {object} baseBody 原始请求体
 * @param {string|null} level 解析后的档位
 * @param {object|null} [ep] 这一轮用的接入点（决定字段用哪家方言）
 */
export async function attemptWithFallback(attempt, baseBody, level, ep = null) {
  const chain = fallbackChain(level);
  let lastErr = null;
  for (const lv of chain) {
    const { body } = withEffort(baseBody, lv, ep);
    try {
      return { result: await attempt(body, lv), effort: lv ?? null };
    } catch (err) {
      lastErr = err;
      const status = err?.status ?? 0;
      const text = err?.text ?? err?.message ?? '';
      // 只有「模型不支持思考」才降档；key 错、网络断、参数值不合法都直接抛。
      if (!isThinkingUnsupported(status, text)) throw err;
    }
  }
  throw lastErr ?? new Error('思考档位降级也没成');
}

/** 界面/顶栏用的一句说明 */
export function levelName(id) {
  return LEVELS.find((l) => l.id === id)?.name ?? id;
}
