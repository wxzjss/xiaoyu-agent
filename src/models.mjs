// 模型配置：用户可以在界面里添加多个 OpenAI 兼容端点，并指定当前用哪一个。
// 存在 .state/models.json；.env 里的那套永远作为一条只读的「env」来源显示，删不掉。
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.mjs';
/* 【2026-11-10 D2·原子写】models.json 坏一行，整个模型面板就空了 ——
 * 落盘统一走 sessions-core 的 writeFileAtomic（tmp+fsync+rename，进程被杀不留半截）。 */
import { writeFileAtomic } from './sessions-core.mjs';
/* 【2026-12-30 #775】协议字段的唯一归一口径在 api-protocol.mjs（缺省 chat）。
 * 只 import 纯函数、不反向依赖 models，静态导入安全。 */
import { normProtocol, defaultFallbackProtocol, endpointPath, protocolHeaders, toResponsesInput, toMessagesPayload, toResponsesTools, toMessagesTools, v1Base } from './api-protocol.mjs';

const FILE = join(config.dataDir, '.state', 'models.json');
const ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
export const ENV_ID = 'env';

/**
 * 一条模型是拿来干嘛的。
 *
 *   chat  —— 说话、干活（默认，走 /chat/completions）
 *   image —— 生图（走 /images/generations）
 *   video —— 生视频（走 /video/generations 或 /videos）
 *
 * 为什么要分：生图/生视频模型当聊天模型用，上游会回一句人话、状态码 400
 * （code 是 upstream_text_reply 或「该模型不支持当前接口」），看着像「坏了」，
 * 其实只是问错了端点。分清楚之后，「测连通」知道该去哪儿测，
 * 会话左上角选到它们时，/api/chat 会走媒体生成而不是聊天。
 */
export const MODEL_KINDS = ['chat', 'image', 'video'];
export const KIND_CHAT = 'chat';
export const KIND_IMAGE = 'image';
export const KIND_VIDEO = 'video';
const normKind = (v) => (MODEL_KINDS.includes(String(v || '')) ? String(v) : KIND_CHAT);
/**
 * 【2026-12-30 #775】一条聊天模型的 API 协议：chat（OpenAI Chat Completions，
 * 缺省——存量条目没这个字段就按它走，不迁移、不批量改盘）/ responses
 * （OpenAI Responses）/ messages（Anthropic Messages）。fallbackProtocol 是
 * 「首字前失败时切到哪个备用协议」；不填按 #778 缺省映射在读出层补（见下方 withDefaultFallback）。
 * 归一判定复用 api-protocol 的 normProtocol，fallback 认不出来就清空（不猜）。
 */
const normFallbackProtocol = (v) => {
  const s = String(v ?? '').trim().toLowerCase();
  return ['chat', 'responses', 'messages'].includes(s) ? s : '';
};
/**
 * 【2026-12-30 #778】读出层补缺省备用协议：条目盘上没显式填 fallbackProtocol
 * （空/老条目没这字段）时，按主协议给缺省备用（chat→responses、responses→chat、
 * messages→chat，映射在 api-protocol 的 defaultFallbackProtocol）。只补内存视图、
 * 不回写盘；盘上已显式填的（含空串）照原样归一不被覆盖。理由一句话：仅首字前失败
 * 才切、已吐字不切、400/401/403 不切，切了也不通时最终错误照常冒泡，最坏多一次请求。
 */
const withDefaultFallback = (protocol, fallbackRaw) => {
  const fb = normFallbackProtocol(fallbackRaw);
  return fb || defaultFallbackProtocol(protocol);
};
/**
 * 中转站倍率。
 *
 * 【为什么要有这个东西】
 * 丸子、凌风这类中转站，收的是「官方价 × 它的倍率」。
 * 模型名跟官方一模一样（deepseek-v4.1-flash），价目表按名字一套就套到官方价上，
 * 显示出来的钱跟实际扣的钱对不上 —— 有时差一两成，有时差一半。
 *
 * 【为什么不自动抓】
 * 中转站没有统一的价格接口，倍率都在各家自己的后台页面里，抓不到也抓不准。
 * 主人填一个数最实在：1 = 官方原价，0.8 = 打八折，1.5 = 加价五成。
 *
 * 【默认值】
 * 没填 / 填了看不懂的东西 → 1（照官方价算）。宁可少说，也别瞎乘一个数。
 */
export function normMarkup(v) {
  if (v === undefined || v === null || v === '') return 1;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 1;
  // 一位小数够用了；上限压一下，免得手滑填个 10000 把账算飞
  return Math.min(1000, Math.round(n * 1000) / 1000);
}

/**
 * 这一条模型自己的价目。
 *
 * 【为什么要「每条」一份，而不是查一张大表】
 * 价目表（rates.mjs）按模型名查，查到的是**官方价**。
 * 可中转站收的是它自己定的价：同样叫 deepseek-v4.1-flash，丸子可能收 1.5 倍、
 * 凌风可能收 0.8 倍；有的站还有自己的缓存读写价、自己的倍率。
 * 光靠「官方价 × 一个倍率」根本盖不住 —— 所以这里给每条模型一份能自己填的价。
 *
 * 四档，单位一律是「每百万 token」：
 *   inMiss   输入 · 未命中缓存（新内容）
 *   inHit    输入 · 命中缓存（缓存读）
 *   out      输出
 *   cacheWrite  缓存写入（Anthropic 这类，写缓存比原价贵 25%；OpenAI/DeepSeek 没有就留空）
 *
 * 【和倍率怎么配合】
 * 填了就按填的算（填的是**最终价**，不再乘倍率）；
 * 留空 → 回落到「价目表 × 倍率」。
 * 这样主人要么填一个倍率偷懒，要么填四个精确价，两种都行，不会互相打架。
 *
 * @param {*} v 界面上填的东西（对象 / 字符串 / 空）
 * @returns {{inMiss:number|null, inHit:number|null, out:number|null, cacheWrite:number|null}}
 */
export function normPrice(v) {
  const pick = (x) => {
    if (x === undefined || x === null || x === '') return null;
    const n = Number(x);
    if (!Number.isFinite(n) || n < 0) return null;
    // 上限压一下：填个 99999 也就算了，再多一定是手滑
    return Math.min(99999, Math.round(n * 10000) / 10000);
  };
  let src = v;
  // 老版本 / 手写文件可能是个 JSON 字符串，别因为格式就当没填
  if (typeof src === 'string') {
    try { src = JSON.parse(src); } catch { src = null; }
  }
  if (!src || typeof src !== 'object' || Array.isArray(src)) {
    return { inMiss: null, inHit: null, out: null, cacheWrite: null };
  }
  return {
    inMiss: pick(src.inMiss ?? src.in ?? src.input),
    inHit: pick(src.inHit ?? src.hit ?? src.cacheRead),
    out: pick(src.out ?? src.output),
    cacheWrite: pick(src.cacheWrite ?? src.cacheWritePrice ?? src.cacheCreate),
  };
}

/** 这份价目填了几格（0 = 全空，等于没填） */
export function priceFilled(p) {
  const q = normPrice(p);
  return ['inMiss', 'inHit', 'out', 'cacheWrite'].filter((k) => q[k] !== null).length;
}

/**
 * 价目的币种：'cny' 或 'usd'。
 *
 * 主人可能从官网抄的是美元牌价（OpenAI、Anthropic 都标美元），
 * 也可能抄的是国内官网的元。填的时候选一下，后端存的就是他自己填的那个数，
 * 换算成元交给算钱的那一步 —— 别让他每次自己乘汇率。
 */
export function normPriceCurrency(v) {
  return String(v || '').toLowerCase() === 'usd' ? 'usd' : 'cny';
}

function readRaw() {
  try {
    const raw = JSON.parse(readFileSync(FILE, 'utf8'));
    if (!raw || typeof raw !== 'object') return { models: [], activeId: null };
    return {
      models: Array.isArray(raw.models) ? raw.models : [],
      activeId: typeof raw.activeId === 'string' ? raw.activeId : null,
      /** true = 用户把 .env 那条从界面里删掉了（.env 文件不动，只隐藏） */
      hideEnv: Boolean(raw.hideEnv),
    };
  } catch {
    return { models: [], activeId: null, hideEnv: false };
  }
}

function writeRaw(data) {
  const dir = join(config.dataDir, '.state');
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileAtomic(
    FILE,
    JSON.stringify({ models: data.models, activeId: data.activeId, hideEnv: Boolean(data.hideEnv) }, null, 2),
  );
}

const trimSlash = (s) => String(s ?? '').trim().replace(/\/+$/, '');

function newId() {
  return `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * .env 那套配置：只有在 .env 里真填了 key，才算一条能用的模型。
 * 没 key 的时候不列出来——界面该显示「还没配模型」的空状态，而不是一条点了也用不了的假货。
 */
export function envModel() {
  if (!config.apiKey) return null;
  return {
    id: ENV_ID,
    name: `${config.model}（.env）`,
    model: config.model,
    baseURL: config.baseURL,
    source: 'env',
    keyHint: config.apiKey ? `****${config.apiKey.slice(-4)}` : '',
    hasKey: Boolean(config.apiKey),
    /** 界面别把它当只读：可以编辑（存成普通模型）/ 删除（隐藏） */
    readonly: false,
    fromEnv: true,
    /* .env 那套没有协议字段，一律按 chat 缺省口径（#775）；备用按 #778 缺省映射补 */
    protocol: 'chat',
    fallbackProtocol: defaultFallbackProtocol('chat'),
  };
}

/** 对外展示用：绝不带明文 key，只给尾号。 */
function publicView(m) {
  return {
    id: m.id,
    name: m.name,
    model: m.model,
    baseURL: m.baseURL,
    source: 'user',
    keyHint: m.apiKey ? `****${String(m.apiKey).slice(-4)}` : '',
    hasKey: Boolean(m.apiKey),
    readonly: false,
    /** chat = 说话用的，image = 出图用的（界面据此分组、测连通据此挑端点） */
    kind: normKind(m.kind),
    /** API 协议：chat（缺省）/ responses / messages；fallbackProtocol = 首字前失败时的备用协议（#778 没填按主协议给缺省备用） */
    protocol: normProtocol(m.protocol),
    fallbackProtocol: withDefaultFallback(normProtocol(m.protocol), m.fallbackProtocol),
    /** 中转站倍率：1 = 照官方价，0.8 = 打八折。没填过就是 1 */
    markup: normMarkup(m.markup),
    /** 这一条自己填的价目（全空 = 照价目表 × 倍率算）；单位是「每百万 token」 */
    price: normPrice(m.price),
    /** price 那四个数是用哪种钱填的：'cny' 或 'usd' */
    priceCurrency: normPriceCurrency(m.priceCurrency),
    thinkingLevels: Array.isArray(m.thinkingLevels) ? m.thinkingLevels : undefined,
    createdAt: m.createdAt ?? 0,
    updatedAt: m.updatedAt ?? 0,
  };
}

/** 界面上要显示的模型清单（.env 的排第一位）+ 当前选中的是谁。 */
export function listModels() {
  const { models, activeId, hideEnv } = readRaw();
  const env = envModel();
  const list = [];
  if (env && !hideEnv) list.push(env);
  for (const m of models) {
    if (!m || !ID_RE.test(String(m.id ?? ''))) continue;
    list.push(publicView(m));
  }
  const valid = new Set(list.map((m) => m.id));
  let active = activeId && valid.has(activeId) ? activeId : (list[0]?.id ?? null);
  /* 【2026-12-22】老配置里 activeId 可能被自动选中过生图/生视频模型（现在不让选了）：
   * activeEndpoint 已经会退到能说话的聊天模型，列表里的「正在用」也得跟着退，
   * 否则界面写着生图模型「正在用」、实际说话的是另一条。 */
  const _act = list.find((m) => m.id === active);
  if (_act && (_act.kind === 'image' || _act.kind === 'video')) {
    const _chat = list.find((m) => m.kind === 'chat' || !m.kind);
    if (_chat) active = _chat.id;
  }
  return {
    models: list,
    activeId: active,
    /** 一条都没有 = 界面显示空状态页。 */
    empty: list.length === 0,
    envDefaults: {
      model: config.model,
      baseURL: config.baseURL,
      hasKey: Boolean(config.apiKey),
    },
  };
}

/** 真正拿来发请求的那套参数（含明文 key，只在服务端用）。 */
export function activeEndpoint() {
  const { models, activeId } = readRaw();
  const pick = models.find((m) => m && m.id === activeId);
  // 生图/生视频那条不能拿来「说话」：它没有聊天端点，硬发过去上游只会回人话 + 400。
  // 万一 activeId 真指到它身上（老配置 / 手动改文件），这里退到一条能说话的。
  if (pick && pick.baseURL && pick.model && normKind(pick.kind) === KIND_CHAT) {
    return {
      id: pick.id,
      name: pick.name || pick.model,
      model: pick.model,
      baseURL: trimSlash(pick.baseURL),
      apiKey: pick.apiKey || '',
      source: 'user',
      /* 少数自建/中转接入点说不清是哪家的「思考方言」，允许在 models.json 里直接写死。
       * 认得的四种取值见 thinking.mjs 的 THINKING_FORMATS；不写就按地址自动判断。 */
      thinkingFormat: String(pick.thinkingFormat ?? ''),
      thinkingLevels: pick.thinkingLevels,
      /* 【#775/#778】协议与备用协议（存量没填 = chat 缺省；备用没填按缺省映射补，只在内存、 不回写盘） */
      protocol: normProtocol(pick.protocol),
      fallbackProtocol: withDefaultFallback(normProtocol(pick.protocol), pick.fallbackProtocol),
    };
  }
  // 选中的是 .env 那条、可 .env 里没有 key（装成 exe 之后根本没有 .env 文件），
  // 或者选中的是生图那条：别报「API Key 不能为空」，退到界面里已经配好 key 的第一套能说话的模型。
  if (!config.apiKey || !pick) {
    const withKey = models.find((m) => m && m.baseURL && m.model && m.apiKey && normKind(m.kind) === KIND_CHAT);
    if (withKey) {
        return {
          id: withKey.id,
          name: withKey.name || withKey.model,
          model: withKey.model,
          baseURL: trimSlash(withKey.baseURL),
          apiKey: withKey.apiKey,
          source: 'user',
          thinkingFormat: String(withKey.thinkingFormat ?? ''),
          thinkingLevels: withKey.thinkingLevels,
          protocol: normProtocol(withKey.protocol),
          fallbackProtocol: withDefaultFallback(normProtocol(withKey.protocol), withKey.fallbackProtocol),
        };
    }
  }
  return {
    id: ENV_ID,
    name: `${config.model}（.env）`,
    model: config.model,
    baseURL: config.baseURL,
    apiKey: config.apiKey,
    source: 'env',
    protocol: 'chat',
    fallbackProtocol: defaultFallbackProtocol('chat'),
  };
}

/**
 * 按 id 取某一套模型参数 —— 只读，**不动右上角存的 activeId**。
 *
 * 为什么要有它：左上角切模型只该影响当前会话。
 * 要是这里顺手把 activeId 改了，别的会话就跟着变了，右上角那套设置也被动了。
 *
 * @param {string} id 模型 id（就是右上角列表里那个 id）
 * @returns {object|null} 找不到就 null
 */
/**
 * 【2026-12-06 加·「模型没开就自动拉起」的配方查找】
 *
 * 主人 11-25 原话：「启动小鱼Agent时或者在模型页点【拉一下】与【测连通】时
 * 如果没开就自动开，我要的是该改动是通用的而不是仅这一个模型有效」。
 *
 * 那件事的**执行侧**（`src/local-launch.mjs`：探端口 / 按配方 spawn / 等就绪）
 * 早就写好了，但全库**一个调用方都没有** —— 等于功能只有一个壳。
 * 这里补的是**它缺的那一半**：按「当前这条模型」把配方找出来交给它。
 *
 * 为什么不在 server.mjs 里自己读 models.json：`readRaw()` 是模块内部的，
 * 而且「按 id 找 / 按地址归一化找」这套规矩（去尾斜杠、去尾部 /v1、小写）
 * 已经在本文件里写过一遍（`keyForBaseURL`）—— 再抄一份就是第二份实现，
 * 将来改一处漏一处。所以收在这里，只留一个入口。
 *
 * @param {{id?:string, baseURL?:string}} q
 * @returns {{id:string,name:string,model:string,baseURL:string,launch:object}|null}
 *   没配方（或根本没这条模型）一律返回 null，调用方据此静默跳过。
 */
export function launchEntryFor(q = {}) {
  const { models } = readRaw();
  const id = String(q.id ?? '').trim();
  const base = String(q.baseURL ?? '').trim();
  const norm = (u) => String(u ?? '').trim().replace(/\/+$/, '').replace(/\/v1$/i, '').toLowerCase();
  const usable = (m) => {
    if (!m || !m.launch) return false;
    if (typeof m.launch === 'string') return m.launch.trim().length > 0;
    return String(m.launch.command ?? '').trim().length > 0;
  };
  let hit = id && id !== ENV_ID ? models.find((m) => m && m.id === id && usable(m)) : null;
  if (!hit && base) hit = models.find((m) => m && usable(m) && norm(m.baseURL) === norm(base));
  if (!hit) return null;
  return {
    id: hit.id,
    name: hit.name || hit.model,
    model: hit.model,
    baseURL: trimSlash(hit.baseURL),
    launch: hit.launch,
  };
}

export function endpointFor(id) {
  if (!id) return null;
  const { models } = readRaw();
  const pick = models.find((m) => m && m.id === id);
  if (!pick || !pick.baseURL || !pick.model) return null;
  return {
    id: pick.id,
    name: pick.name || pick.model,
    model: pick.model,
    baseURL: trimSlash(pick.baseURL),
    apiKey: pick.apiKey || '',
    source: 'user',
    kind: normKind(pick.kind),
    /* 见 activeEndpoint 里的说明：这一条说的是哪家的思考方言（可不填） */
    thinkingFormat: String(pick.thinkingFormat ?? ''),
    thinkingLevels: pick.thinkingLevels,
    /* 【#775/#778】协议与备用协议（备用没填按主协议缺省映射补，只在内存） */
    protocol: normProtocol(pick.protocol),
    fallbackProtocol: withDefaultFallback(normProtocol(pick.protocol), pick.fallbackProtocol),
  };
}

/**
 * 【2026-11-10 加】按接口地址找「已保存的那把 key」（只给服务端内部用，不下发前端）。
 *
 * 为什么需要它：`listModels()` 出于安全只回 hasKey/keyHint，**从不带 apiKey**。
 * 而「拉一下模型列表」在编辑已有模型时 Key 框是空的（主人不可能每次重打一遍），
 * 那时候必须用这个地址已存的那把 key 去问 /v1/models。
 * 我第一版写成 `_hit.apiKey`（拿 listModels 的返回去找）——它永远是 undefined，
 * 于是照样拿空 key 去问、照样 401。实测就在这儿栽的。
 *
 * 归一化规则：去尾斜杠 + 去尾部 /v1 + 小写，这样
 * `https://x.com`、`https://x.com/`、`https://x.com/v1` 认为是同一家。
 */
export function keyForBaseURL(baseURL) {
  const list = keysForBaseURL(baseURL);
  return list.length ? list[0].key : '';
}

/**
 * 【2026-11-17 加·同一个地址上可能有**好几把 key**，各能看到不同的模型组】
 *
 * 主人报：「添加模型界面里【拉一下】拉不到出图模型」。
 *
 * 查下来不是服务商的问题，也不是网络问题 —— 是**只试了一把 key**：
 *   同一家中转 napi.wanzij.cn，主人存了三条：
 *     · 丸子 chat  key 尾号 aeXOep → 能看到 3 个 deepseek
 *     · 生图 image key 尾号 jRqpJ0 → 能看到 4 个 gpt-image（就是拉不到的那批）
 *     · claude chat key 尾号 oQr4Rr → 能看到 14 个 claude
 *   旧实现 keyForBaseURL 取「第一条有 key 的」→ 永远拿到 chat 那把 →
 *   下拉里永远只有 deepseek，出图模型一个都不出现。
 *
 * 这是中转站的常见形态：一把 key 一个模型组。所以要「都问一遍、合并」。
 *
 * @param {string} baseURL
 * @param {{kind?: string}} [opts] kind='image' 时把出图那条排最前（出图表单里先看到出图模型）
 * @returns {Array<{key:string, kind:string, name:string}>} 去重后的 key 列表
 */
export function keysForBaseURL(baseURL, { kind = '' } = {}) {
  const norm = (u) => String(u || '').trim().replace(/\/+$/, '').replace(/\/v1$/i, '').toLowerCase();
  const want = norm(baseURL);
  if (!want) return [];
  try {
    const { models } = readRaw();
    const hits = (Array.isArray(models) ? models : [])
      .filter((m) => m && m.apiKey && norm(m.baseURL) === want);
    const pref = String(kind || '').toLowerCase();
    const ranked = pref
      ? hits
        .map((m, i) => ({ m, i, score: String(m.kind || 'chat').toLowerCase() === pref ? 0 : 1 }))
        .sort((a, b) => (a.score - b.score) || (a.i - b.i))
        .map((x) => x.m)
      : hits;
    const out = [];
    const seen = new Set();
    for (const m of ranked) {
      const k = String(m.apiKey);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      out.push({ key: k, kind: String(m.kind || 'chat'), name: String(m.name || m.model || '') });
    }
    return out;
  } catch {
    return [];
  }
}

function normalizeInput(input = {}) {
  const model = String(input.model ?? '').trim();
  const baseURL = trimSlash(input.baseURL);
  if (!model) throw Object.assign(new Error('模型名不能为空'), { status: 400 });
  if (!/^https?:\/\//i.test(baseURL)) {
    throw Object.assign(new Error('接口地址要以 http:// 或 https:// 开头'), { status: 400 });
  }
  const out = {
    model,
    baseURL,
    name: String(input.name ?? '').trim() || model,
    apiKey: String(input.apiKey ?? '').trim(),
    markup: normMarkup(input.markup),
    price: normPrice(input.price),
    priceCurrency: normPriceCurrency(input.priceCurrency),
  };
  if (Array.isArray(input.thinkingLevels)) {
    out.thinkingLevels = input.thinkingLevels.filter((id) => ['auto', 'off', 'low', 'medium', 'high', 'xhigh', 'max'].includes(id));
  }
  /* 【#775】协议字段：表单带了才写（chat/responses/messages），缺省不写进条目——
   * 存量条目跟大多数老界面都没有这个字段，存量不迁移、不批量改盘；
   * fallbackProtocol 带了（可为空串 = 主人明确不要备用）就写进来，认不出归一清空。 */
  if (input.protocol !== undefined) out.protocol = normProtocol(input.protocol);
  if (input.fallbackProtocol !== undefined) out.fallbackProtocol = normFallbackProtocol(input.fallbackProtocol);
  return out;
}

/** 当前「启用中的聊天模型」是哪条（没有返回 null）。
 * 【1.1.139 主人令】保存模型时只在「当前没有任何启用中的聊天模型」的情况下才自动启用
 * 刚保存的那条；已有其他模型启用时不许擅自改 activeId（新建默认）。
 * 口径跟 listModels() 的 active 回落一致：activeId 无效就落到第一条，落到生图/生视频上退到第一条聊天模型。 */
function activeChatIdOf(data) {
  const list = [];
  if (!data.hideEnv && envModel()) list.push({ id: ENV_ID, kind: KIND_CHAT });
  for (const m of (data.models || [])) if (m && m.id) list.push({ id: m.id, kind: normKind(m.kind) });
  if (!list.length) return null;
  let act = data.activeId && list.some((x) => x.id === data.activeId) ? data.activeId : list[0].id;
  const a = list.find((x) => x.id === act);
  if (a && a.kind !== KIND_CHAT) {
    const chat = list.find((x) => x.kind === KIND_CHAT);
    if (chat) act = chat.id;
  }
  const chosen = list.find((x) => x.id === act);
  return chosen && chosen.kind === KIND_CHAT ? chosen.id : null;
}

/** 新增或更新一条模型配置；apiKey 留空表示沿用原值。 */
export function saveModel(input = {}) {
  const fields = normalizeInput(input);
  const data = readRaw();
  const id = String(input.id ?? '').trim();
  const now = Date.now();

  // 「编辑 .env 那条」：改完的东西存成一条普通模型，并切过去。
  // 不回去改 .env 文件——那是主人的配置文件，程序别乱动。
  if (id === ENV_ID) {
    const item = { id: newId(), ...fields, createdAt: now, updatedAt: now, fromEnv: true };
    if (!item.apiKey) item.apiKey = config.apiKey;
    if (input.kind !== undefined) item.kind = normKind(input.kind);
    // 生图那条不能顶替正在用的聊天模型，否则下一句话就没模型说了
    const kind = normKind(item.kind);
    const prevActiveChat = activeChatIdOf(data);
    data.models.push(item);
    /* 【1.1.139 主人令】只在「当前没有任何启用中的聊天模型」或「原来启用的正是 .env 这条
     * （转存后由它的副本接棒）」时才自动设为新建默认；已有别的模型在用就不动 activeId。 */
    if (kind === KIND_CHAT && (!prevActiveChat || prevActiveChat === ENV_ID)) data.activeId = item.id;
    else if (kind !== KIND_CHAT && !prevActiveChat) data.activeId = data.models.find((m) => normKind(m.kind) === KIND_CHAT)?.id ?? null;
    data.hideEnv = true; // 存了副本就别再并列显示 .env 那条
    writeRaw(data);
    const view = publicView(item);
    return { ...view, convertedFromEnv: true };
  }

  if (id && id !== ENV_ID) {
    const i = data.models.findIndex((m) => m && m.id === id);
    if (i < 0) throw Object.assign(new Error('这条模型不存在'), { status: 404 });
    const prev = data.models[i];
    const prevActiveChat = activeChatIdOf(data);
    data.models[i] = {
      ...prev,
      ...fields,
      apiKey: fields.apiKey || prev.apiKey || '',
      id,
      // kind 没传就保持原样（别把已经标成生图的默默改回聊天）
      kind: input.kind !== undefined ? normKind(input.kind) : normKind(prev.kind),
      // 倍率同理：这一版界面还没带这个字段的旧客户端，不该把填好的数冲成 1
      markup: input.markup !== undefined ? normMarkup(input.markup) : normMarkup(prev.markup),
      // 价目同理：老界面不会传这个字段，别把主人填好的四格冲成空
      price: input.price !== undefined ? normPrice(input.price) : normPrice(prev.price),
      priceCurrency: input.priceCurrency !== undefined ? normPriceCurrency(input.priceCurrency) : normPriceCurrency(prev.priceCurrency),
      /* 【#775】协议字段同 price 口径：表单没带（老界面）保原值，别把填好的协议冲成 chat */
      protocol: input.protocol !== undefined ? normProtocol(input.protocol) : normProtocol(prev.protocol),
      fallbackProtocol: input.fallbackProtocol !== undefined ? normFallbackProtocol(input.fallbackProtocol) : normFallbackProtocol(prev.fallbackProtocol),
      updatedAt: now,
    };
    /* 【1.1.139 主人令改口径】编辑保存不再擅自启用：只有当前没有任何启用中的聊天模型
     * 时才自动设为新建默认；已有别的模型在用就保持原样（自己正在用的那条被编辑则本来就没变）。
     * 只动 activeId（新建默认），已钉 modelId 的老会话走会话覆盖解析不受影响；
     * 生图/生视频不能当默认聊天模型。 */
    if (normKind(data.models[i].kind) === KIND_CHAT && (!prevActiveChat || prevActiveChat === id)) data.activeId = id;
    writeRaw(data);
    return publicView(data.models[i]);
  }

  if (!fields.apiKey) throw Object.assign(new Error('API Key 不能为空'), { status: 400 });
  const item = { id: newId(), ...fields, kind: normKind(input.kind), createdAt: now, updatedAt: now };
  const prevActiveChat = activeChatIdOf(data);
  data.models.push(item);
  /* 【1.1.139 主人令改口径】新建聊天模型保存时：只有当前没有任何启用中的聊天模型时才直接设为
   * 新建默认；已有别的模型启用就**不擅自启用**（activeId 保持原样，主人想用再自己点那一行）。
   * 生图/生视频永远不自动选中 —— 它们说不了话，选中了下一句就发不出去。 */
  if (item.kind === KIND_CHAT && !prevActiveChat) data.activeId = item.id;
  writeRaw(data);
  return publicView(item);
}

export function deleteModel(id) {
  // 删 .env 那条 = 只是从界面列表里藏起来，.env 文件一个字都不动
  if (id === ENV_ID) {
    const data = readRaw();
    data.hideEnv = true;
    if (data.activeId === ENV_ID) data.activeId = data.models[0]?.id ?? ENV_ID;
    writeRaw(data);
    return { ...listModels(), uninstalledEnv: true };
  }

  const data = readRaw();
  const i = data.models.findIndex((m) => m && m.id === id);
  if (i < 0) throw Object.assign(new Error('这条模型不存在'), { status: 404 });
  data.models.splice(i, 1);
  if (data.activeId === id) data.activeId = data.models[0]?.id ?? ENV_ID;
  writeRaw(data);
  return listModels();
}

/** 把被删掉的 .env 那条恢复回列表里。 */
export function restoreEnvModel() {
  const data = readRaw();
  data.hideEnv = false;
  if (!data.activeId) data.activeId = ENV_ID;
  writeRaw(data);
  return listModels();
}

/** 切当前用哪个模型。 */
export function selectModel(id) {
  const data = readRaw();
  const valid = new Set([ENV_ID, ...data.models.map((m) => m?.id).filter(Boolean)]);
  if (!id || !valid.has(id)) throw Object.assign(new Error('没有这个模型'), { status: 404 });
  if (id === ENV_ID && !envModel()) throw Object.assign(new Error('.env 里没有可用配置'), { status: 400 });
  if (id === ENV_ID && data.hideEnv) throw Object.assign(new Error('这条已经从列表里删掉了'), { status: 400 });
  const _picked = data.models.find((m) => m && m.id === id);
  if (_picked && normKind(_picked.kind) !== KIND_CHAT) {
    const _word = normKind(_picked.kind) === KIND_VIDEO ? '生视频' : '生图';
    throw Object.assign(new Error('「' + _word + '」模型不能设为默认聊天模型；在会话左上角切到它，发一句话就会生成'), { status: 400 });
  }
  data.activeId = id;
  writeRaw(data);
  return listModels();
}

/**
 * 试一下能不能连通：拿给的表单值优先，缺的字段才回退到「表单带了 id 时那条已存的」。
 * 两样都拿不到就报错——绝不静默改测 activeId 那条（指针会测到错误对象）。
 * 只发一次极短的请求，不落盘、不影响正在用的模型。
 *
 * 两条路分开走（2026-11 加）：
 *   chat  → /chat/completions 发一句 ping
 *   image → /images/generations 画一张最小的图（1:1、最低档），能出图才算通
 *
 * 为什么生图不能沿用 chat 那条：生图模型往 /chat/completions 打，
 * 上游会回一句人话 + 400（code=upstream_text_reply），界面就报「连不上」，
 * 可它明明好好的 —— 只是问错端点了。
 */
export async function testModel(input = {}) {
  const id = String(input.id ?? '').trim();
  const typed = {
    model: String(input.model ?? '').trim(),
    baseURL: trimSlash(input.baseURL),
    apiKey: String(input.apiKey ?? '').trim(),
  };
  // 表单里没传 kind 时，用那条已存的 kind 顶上（改地址不该把生图默默变回聊天）
  let kind = input.kind !== undefined ? normKind(input.kind) : KIND_CHAT;
  if (input.kind === undefined && id && id !== ENV_ID) {
    const stored = readRaw().models.find((x) => x && x.id === id);
    kind = normKind(stored?.kind);
  }
  /* 【2026-12-30 主人钦定·测连通只测表单当前值】字段级回退：表单没带（undefined）的
   * model/baseURL 才按 id 查盘补齐；表单显式带了值就以表单为准（含未保存的修改）。
   * apiKey 例外：前端编辑已有条目时 Key 框留空 = 没带（不提交该字段），那才沿用已存 key；
   * 但**按 baseURL 跨条目找 key 已删**——那会静默测到另一条的通道。 */
  const _has = (k) => Object.prototype.hasOwnProperty.call(input, k) && input[k] !== undefined && input[k] !== null;
  let _stored = null;
  if (id && id !== ENV_ID) _stored = readRaw().models.find((x) => x && x.id === id) || null;
  if (id && id !== ENV_ID && !_stored) throw Object.assign(new Error('这条模型不存在'), { status: 404 });
  const _model = _has('model') ? typed.model : (_stored?.model || '');
  const _base = _has('baseURL') || _has('base') ? trimSlash(_has('baseURL') ? input.baseURL : input.base) : (_stored?.baseURL || '');
  /* key 留空（前端编辑时不提交该字段）= 沿用**这一条**已存的 key，与保存口径一致；
   * 填了就以表单为准。绝不按 baseURL 去别的条目借 key（那是静默测到别的通道）。 */
  let _key = typed.apiKey;
  if (!_key && _stored) _key = _stored.apiKey || '';
  if (!_key && id === ENV_ID) _key = config.apiKey;
  let ep;
  if (_model && _base) {
    ep = { baseURL: _base, apiKey: _key, model: _model };
  } else if (id === ENV_ID && !_key) {
    ep = { baseURL: config.baseURL, apiKey: config.apiKey, model: config.model };
  } else if (id === ENV_ID) {
    ep = { baseURL: _base || config.baseURL, apiKey: _key, model: _model || config.model };
  } else if (id && _stored && !_has('model') && !_has('baseURL') && !_has('base')) {
    ep = { baseURL: _stored.baseURL, apiKey: _stored.apiKey || '', model: _stored.model };
  } else {
    throw Object.assign(new Error('地址和模型名都要填（测连通测的是当前表单里的值）'), { status: 400 });
  }

  if (!ep.baseURL || !ep.model) throw Object.assign(new Error('地址和模型名都要填'), { status: 400 });
  if (!ep.apiKey) throw Object.assign(new Error('API Key 不能为空'), { status: 400 });

  if (kind === KIND_IMAGE) return await testImageModel(ep);
  if (kind === KIND_VIDEO) return await testVideoModel(ep);

  /* 【2026-12-30 #775】测连通按所选协议探测：表单带了 protocol 就用它，没带才回落到
   * 这一条已存的 protocol（同 kind 的回落口径）；都没有 = chat 缺省。
   * endpointPath 统一补 /v1（拼装层纠正、存量条目缺 /v1 时测的也是纠正后的地址，
   * 如 https://wanzij.cc → https://wanzij.cc/v1/chat/completions，盘上不改）。 */
  const protocol = _has('protocol') ? normProtocol(input.protocol) : normProtocol(_stored?.protocol);
  ep = { ...ep, protocol };
  const pingBody = () => {
    if (protocol === 'responses') return { model: ep.model, stream: true, max_output_tokens: 16, instructions: '', input: [{ role: 'user', content: 'ping' }] };
    if (protocol === 'messages') return { model: ep.model, stream: true, max_tokens: 16, system: 'You are a probe.', messages: [{ role: 'user', content: 'ping' }] };
    return { model: ep.model, messages: [{ role: 'user', content: 'ping' }], max_tokens: 16 };
  };

  const started = Date.now();
  // 测连通：这家服务商响应飘得厉害（实测最慢飘到 9 秒以上），所以
  // (1)超时放宽到 45 秒，别卡 20 秒就判死
  // (2)失败自动重试一次，抖一下就报红太冤
  // (3)max_tokens 给 16，吐 1 个字反而容易卡住不出
  const tryOnce = async () => {
    return await fetch(endpointPath(protocol, ep.baseURL), {
      method: 'POST',
      headers: protocolHeaders(protocol, ep),
      body: JSON.stringify(pingBody()),
      signal: AbortSignal.timeout(45_000),
    });
  };
  let res;
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      res = await tryOnce();
      lastErr = undefined;
      break;
    } catch (err) {
      lastErr = err;
      if (attempt === 0) await new Promise((r) => setTimeout(r, 600));
    }
  }
  if (!res) {
    const why = lastErr?.message ?? lastErr;
    const hint = /abort|timeout/i.test(String(why)) ? '（试了两次，都超时了，可能是服务商在排队）' : '';
    throw Object.assign(new Error(`连不上：${why}${hint}`), { status: 502 });
  }
  const ms = Date.now() - started;
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    // 能把人话抠出来就抠出来，别甩一坨 JSON 给主人看
    throw Object.assign(new Error(humanTextOf(text, `接口回了 ${res.status}`)), { status: 502 });
  }
  await res.text().catch(() => '');
  return { ok: true, kind: KIND_CHAT, ms, model: ep.model, baseURL: trimSlash(ep.baseURL), protocol };
}

/** 上游错误正文里那句人话（抠不出来就原样截一段）。 */
function humanTextOf(text, fallback) {
  const raw = String(text || '').trim();
  if (!raw) return fallback;
  let msg = '';
  let code = '';
  try {
    const j = JSON.parse(raw);
    const e = j?.error;
    /* 【2026-11-09】很多中转站把错误直接写成 {"error":"一句话"}（字符串），
     * 以前只认 {error:{message}}，这种就整个掉到 fallback，界面上只剩
     * 「接口回了 400：{"error":"insufficient balance"}」—— 主人看了以为是「测不了」。 */
    if (typeof e === 'string') msg = e.trim();
    else {
      msg = String(e?.message ?? j?.message ?? '').trim();
      code = String(e?.code ?? j?.code ?? '').trim();
    }
  } catch {
    /* 不是 JSON */
  }
  /* 认毛病的时候要**连 code 一起看**：有的中转站把关键信息只放在 code 里
   * （实测 {"error":{"message":"The image generation tool encountered an error","code":"no_available_account"}}），
   * 只看 message 会漏掉。 */
  const whole = String(msg || raw) + ' ' + code;
  /* 常见毛病翻成人话，并且**带上下一步该干什么** —— 光说「失败」等于没说 */
  if (/insufficient\s*balance|quota|余额不足|欠费|not enough/i.test(whole)) {
    return '这个接入点说「余额不足」—— 去那边充点钱，或者换一个接入点';
  }
  if (/no_available_account|no\s+available\s+account|无可用账号|no_available_channel/i.test(whole)) {
    return '这个接入点「没有可用账号」—— 多半是那条线路没给这个模型开，换个接入点或换个模型名';
  }
  /* 【2026-11-13】本机 DeepSeek（8321）的登录过期：上游拒绝的原文里带着
   * 「重新登录 chat.deepseek.com」「INVALID_TOKEN」这些字样——别让它撞进
   * 下面 401 那条被误翻成「Key 不对」：这个 key 没错，是网页登录过期了。 */
  if (/INVALID_TOKEN|chat\.deepseek\.com/i.test(whole)) {
    return '本机 DeepSeek 的网页登录过期了 —— 点「重新登录」去浏览器再登一次';
  }
  if (/invalid.*(api.?key|token)|unauthorized|401/i.test(whole)) {
    return 'Key 不对（401）—— 检查 API Key 有没有复制全、有没有多一个空格';
  }
  if (/model.*(not\s*found|not\s*exist|invalid)|unknown\s*model/i.test(whole)) {
    return '这个模型名对方不认 —— 核对一下模型名（大小写、版本号都算）';
  }
  if (/rate\s*limit|429|too\s*many\s*requests/i.test(whole)) {
    return '被限流了（429）—— 等一会儿再测';
  }
  if (msg) return code ? `${msg}（${code}）` : msg;
  return `${fallback}：${raw.slice(0, 300)}`;
}

/**
 * 生图那条的「测连通」：真去画一张最小的图。
 *
 * 为什么不只探端口：地址通、key 错、模型名错，三种毛病在端口上长得一模一样。
 * 只有真出图才算通。代价是要等 30~40 秒，所以界面那边得说清楚「正在画」。
 */
async function testImageModel(ep) {
  const started = Date.now();
  let res;
  try {
    res = await fetch(`${trimSlash(ep.baseURL)}/images/generations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ep.apiKey}` },
      body: JSON.stringify({ model: ep.model, prompt: 'a single blue dot', n: 1, size: '1024x1024' }),
      signal: AbortSignal.timeout(180_000),
    });
  } catch (err) {
    const msg = err?.name === 'TimeoutError' ? '等了 3 分钟还没出图' : `连不上：${err?.message ?? err}`;
    throw Object.assign(new Error(msg), { status: 502 });
  }
  const ms = Date.now() - started;
  const text = await res.text().catch(() => '');
  if (!res.ok) {
    throw Object.assign(new Error(humanTextOf(text, `接口回了 ${res.status}`)), { status: 502 });
  }
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw Object.assign(new Error('回了 200，可正文不是 JSON —— 地址可能填到了聊天那面上'), { status: 502 });
  }
  const d = Array.isArray(json?.data) ? json.data[0] : null;
  if (!d || (!d.b64_json && !d.url)) {
    throw Object.assign(
      new Error('回了 200，但没有图 —— 这个模型名在 /images/generations 上不出图，换个模型名试试'),
      { status: 502 },
    );
  }
  return { ok: true, kind: KIND_IMAGE, ms, model: ep.model, baseURL: trimSlash(ep.baseURL) };
}

/**
 * 生视频那条的「测连通」：只验证地址能到、Key 能过、模型在列表里 —— 不真去生成。
 *
 * 为什么不跟生图一样真画一张：视频一条要跑几分钟、按秒计费（一条几块到十几块），
 * 点一下「测连通」就下单太贵了。这里改成读 /models：401/403 说明 Key 不对，
 * 列表里没有它说明模型名或渠道不对；都过了就说明地址和身份没问题，真正生成留到聊天里。
 */
async function testVideoModel(ep) {
  const started = Date.now();
  let res;
  try {
    /* 【#775】GET /models 同样过 /v1 规范化：条目存 https://wanzij.cc（无 /v1）时
     * 拼装层纠正成 https://wanzij.cc/v1/models，不改盘上配置 */
    res = await fetch(`${v1Base(ep.baseURL)}/models`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${ep.apiKey}` },
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err) {
    const msg = err?.name === 'TimeoutError' ? '等了 30 秒还没连上' : `连不上：${err?.message ?? err}`;
    throw Object.assign(new Error(msg), { status: 502 });
  }
  const ms = Date.now() - started;
  const text = await res.text().catch(() => '');
  if (!res.ok) {
    throw Object.assign(new Error(humanTextOf(text, `接口回了 ${res.status}`)), { status: 502 });
  }
  let ids = [];
  try {
    const json = JSON.parse(text);
    ids = (Array.isArray(json?.data) ? json.data : [])
      .map((x) => (typeof x === 'string' ? x : x?.id))
      .filter(Boolean);
  } catch { /* 不是 JSON 也当列表没给 */ }
  if (ids.length && !ids.includes(ep.model)) {
    throw Object.assign(
      new Error('这个地址的模型列表里没有「' + ep.model + '」—— 核对模型名（视频模型要在服务商那边开通）'),
      { status: 502 },
    );
  }
  return {
    ok: true,
    kind: KIND_VIDEO,
    ms,
    model: ep.model,
    baseURL: trimSlash(ep.baseURL),
    listChecked: ids.length ? 'listed' : 'unlisted',
  };
}

/** 给提示词/顶栏用的一句话描述。 */
export function activeLabel() {
  const ep = activeEndpoint();
  return ep.apiKey ? `${ep.model} · ${ep.baseURL}` : `${ep.model} · 未配置 API Key`;
}

/**
 * 「这个地址上到底有没有人在听」—— 只探端口，不发请求。
 *
 * 为什么不直接复用 testModel() 发一次真请求：
 *   - 启动时网络上如果慢，一条 chat 请求能卡 20 秒，把整个服务启动拖住；
 *   - 我们要回答的问题只是「地址填错了吗」，TCP 能不能握上手就足够回答，
 *     不需要模型真的回一句话（那是「试连通」按钮该干的事）。
 *
 * 为什么这件事必须有人做（2026-10-26）：
 *   模型地址被写成 http://127.0.0.1:18599 —— 一个根本不存在的本地服务。
 *   界面上一切正常，只有发消息时才会 ECONNREFUSED，而那个错当时又被当成
 *   「连接断了一下」反复重试，主人看到的是「卡在发送中」和「连接一直断」，
 *   完全看不出真正的原因。地址写错是**静态错误**，应该在发消息之前就说出来。
 *
 * @param {string} baseURL 形如 https://napi.wanzij.cn/v1
 * @param {{timeoutMs?:number}} [opts]
 * @returns {Promise<{ok:boolean, host:string, port:number, reason?:string, ms:number}>}
 */
export async function probeEndpoint(baseURL, opts = {}) {
  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 3000;
  const started = Date.now();
  let url;
  try {
    url = new URL(trimSlash(baseURL));
  } catch {
    return { ok: false, host: String(baseURL || ''), port: 0, reason: '地址不是合法的 URL', ms: 0 };
  }
  const isHttps = url.protocol === 'https:';
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const port = Number(url.port) || (isHttps ? 443 : 80);

  const { connect } = await import('node:net');
  const tls = isHttps ? await import('node:tls') : null;

  return await new Promise((resolve) => {
    let settled = false;
    const done = (ok, reason) => {
      if (settled) return;
      settled = true;
      try { sock.destroy(); } catch { /* 已关就算了 */ }
      resolve({ ok, host, port, reason, ms: Date.now() - started });
    };

    let sock;
    try {
      sock = isHttps
        ? tls.connect({ host, port, servername: host, timeout: timeoutMs })
        : connect({ host, port, timeout: timeoutMs });
    } catch (err) {
      return resolve({ ok: false, host, port, reason: String(err?.message ?? err), ms: Date.now() - started });
    }

    sock.once(isHttps ? 'secureConnect' : 'connect', () => done(true));
    sock.once('timeout', () => done(false, `${timeoutMs} 毫秒内没有应答`));
    sock.once('error', (err) => {
      const code = err?.code || '';
      if (code === 'ECONNREFUSED') done(false, '这个端口上没有服务在听（连接被拒绝）');
      else if (code === 'ENOTFOUND') done(false, '这个域名解析不出来（拼错了吗）');
      else if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') done(false, '这台主机 / 这个网段到不了');
      else if (code === 'CERT_HAS_EXPIRED') done(false, '证书过期了');
      else if (/CERT|SELF_SIGNED/i.test(code)) done(false, `证书有问题（${code}）`);
      else done(false, code || String(err?.message ?? err));
    });
  });
}
