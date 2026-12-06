/**
 * 把 QQ 接到小鱼身上 —— 【QQ小鲏】
 *
 * ── 主人要的是什么 ────────────────────────────────────────────
 *
 * 主人原话（2026-11-01）：
 *   「选择哪个会话或创建新的会话连接 QQ」
 *   「参考 QQAgent 连接 QQ 的方式以及 dsh 的插件、市面上那些 AI 连 QQ 的软件
 *     是怎么识别主人的（通常是通过 QQ 号识别）」
 *
 * 所以这个模块只干三件事，其它一概不管：
 *   一、**记住凭据**（AppID / AppSecret）、记住「哪个会话接在 QQ 上」。
 *   二、**认人**：每个 QQ 用户（官方 openid）对应一个「他的会话」。
 *   三、**收发**：QQ 来一句话 → 转成小鱼的一轮对话；小鱼说完 → 切块发回 QQ。
 *
 * ── 为什么认人用 openid 而不是 QQ 号 ─────────────────────────
 *
 * QQ 官方机器人平台给的是 **openid**（每个机器人看到的同一个人 openid 不同），
 * 不是 QQ 号 —— 拿不到 QQ 号，也不该拿。所以「这人是主人」只能靠
 * **主人自己绑一次**：
 *   主人在面板上点「这是我」→ 生成一个 6 位口令 →
 *   在 QQ 里私聊机器人发 `#我是 <口令>` → 这条 openid 就记成主人。
 * 之后主人的话按「主人身份」处理（安全词、改名、权限都算数），
 * 别人的话一律按「客人在说话」处理，不给任何主人权限。
 *
 * 这跟市面那些自己搭协议库的软件（NapCat / 协议端那类）不同：
 * 它们能拿到真 QQ 号，但要一直挂一个第三方协议进程、还随时可能被封。
 * 走官方机器人 API 只需要一个 AppID，代价是拿不到 QQ 号、群聊要 @。
 * 主人要的是「稳」，所以走官方的。
 *
 * ── 为什么要扫码 ──────────────────────────────────────────────
 *
 * 腾讯自己给了扫码拿凭据的 SDK（@tencent-connect/qqbot-connector）。
 * 但小鱼Agent 是「装了就能跑、不装 npm 依赖」的路子，所以这里
 * **有那个包就用它；没有就退回手填 AppID/AppSecret**（面板上两个输入框）。
 * 这样既不会因为少一个依赖就用不了，也不会强制主人去 QQ 开放平台点半天。
 *
 * ── 状态存在哪 ────────────────────────────────────────────────
 *
 *   .state/qq.json
 *   {
 *     version: 2,
 *     bot: { appId, appSecret, enabled, autoStart },   ← 凭据 + 开关
 *     bind: {                                          ← 哪个会话接在 QQ 上
 *       sessionId: 'smxxx',        // 主人挑的那个会话（可空 = 每人各开一个）
 *       mode: 'shared' | 'per-user'// 共用一个 / 每人一个
 *     },
 *     gate: {                                          ← 白名单（2026-11-03 加）
 *       ownerQq: '10001',          // 主人自己的 QQ 号，手动填
 *       allowQq: ['10001','10002'],// 允许私聊她的号
 *       allowGroup: ['700001'],    // 允许她说话的群号
 *       strict: true               // 只管白名单，名单外一个字都不回
 *     },
 *     peers: {                                          ← 认人表，按 openid
 *       '<openid>': { role: 'owner'|'guest', sessionId: 'smxxx', name, boundAt, lastAt, msgCount }
 *     },
 *     claim: { token, at }                              ← 「这是我」的口令（一次性）
 *   }
 *
 * 全员 fail-closed：文件坏 / 读不出来 → 当成「没配置」，绝不默认放人进来。
 */
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes, randomInt } from 'node:crypto';
import { config } from './config.mjs';

const VERSION = 2;

function dir() {
  return join(config.dataDir, '.state');
}

export function qqFile() {
  return join(dir(), 'qq.json');
}

function blank() {
  return {
    version: VERSION,
    bot: { appId: '', appSecret: '', enabled: false, autoStart: true, sandbox: false, useGateway: true },
    bind: { sessionId: '', mode: 'per-user' },
    // 【白名单（2026-11-03 主人要的）】
    //   ownerQq  主人自己的 QQ 号 —— 手动填，不靠 openid 认领。
    //   allowQq  允许私聊她的 QQ 号。
    //   allowGroup 允许她去说话的群号。
    //   strict   开着 = 只理白名单，别人一句话都不回（默认开，fail-closed）。
    gate: { ownerQq: '', allowQq: [], allowGroup: [], strict: true },
    peers: {},
    claim: null,
    // 「自己注册的号」那条道（OneBot v11）。默认没开 —— 没挂协议端就没意义。
    onebot: { enabled: false, mode: 'forward', url: 'ws://127.0.0.1:3001', token: '', ownerQq: '', autoStart: false },
  };
}

/**
 * QQ 号 / 群号只认纯数字（5~12 位）。
 *
 * 为什么不许带「QQ:」「群」这些前缀：这种号是要拿去跟网关给的 id
 * 去对账的，混进汉字就永远对不上，人还不知道为什么没反应。
 */
export function normQqNum(v) {
  const s = String(v ?? '').replace(/\s+/g, '').replace(/^[^0-9]*/, '').replace(/[^0-9]*$/, '');
  if (!/^[0-9]{5,12}$/.test(s)) return '';
  return s;
}

/** 一串号：既能传数组，也能传「111,222 333」这样的文本。 */
export function normQqList(v) {
  const raw = Array.isArray(v) ? v : String(v ?? '').split(/[,，、;；\s]+/);
  const out = [];
  for (const x of raw) {
    const n = normQqNum(x);
    if (n && !out.includes(n)) out.push(n);
  }
  return out.slice(0, 200);
}

/* ═══════════ 【2026-11-13 合并·mac 侧改动（QQ 官方机器人身份归一）】 ═══════════
 *
 * 主人报：「显示已经连上，我在群里 @ 它怎么没有反应」，
 * 日志是 `挡掉一条（not-in-whitelist）[群] ED6F3300`。
 *
 * 根因：官方接口给的群 id 是 **group_openid**（一长串十六进制，如 `ED6F3300…`），
 * 不是数字群号。老代码一律过 normQqNum —— 它只留纯数字，openid 被洗成空串，
 * 于是群聊掉进了「私聊」那条分支；私聊又拿不到说话人的 QQ 号（官方只给 openid），
 * 两头都空 → 一律 not-in-whitelist。**白名单里填多少群号都没用**，因为从来没有
 * 一个值能对上。
 *
 * 现在 id 认两种形态：
 *   · 纯数字 5~12 位     → 老路子（OneBot / 本地协议端给的群号、QQ 号）
 *   · openid（8~64 位）→ 官方机器人那条道（大小写不敏感，存小写）
 */
export function normGroupId(v) {
  const s = String(v ?? '').trim().replace(/^(group|guild)[:_-]?/i, '').replace(/[^0-9A-Za-z_-]/g, '');
  if (!s) return '';
  if (/^\d+$/.test(s)) return /^\d{5,12}$/.test(s) ? s : '';
  if (!/^[0-9A-Za-z_-]{8,64}$/.test(s)) return '';
  return s.toLowerCase();
}

/**
 * 一个人的身份：可能是 QQ 号，也可能是官方那条道给的 openid。
 * 私聊白名单两种都收 —— 否则官方机器人一开，「只理白名单」等于把主人也关在外面。
 */
export function normPeerId(v) {
  const s = String(v ?? '').trim();
  if (/^\d{5,12}$/.test(s)) return s;
  if (!/^[0-9A-Za-z_-]{8,64}$/.test(s)) return '';
  /* 纯数字但超过 12 位：不是 QQ 号，只可能是纯数字的 openid —— 也收（当 openid 用）。
   * 5~12 位以外、又只有几位数字的，既不是号也不是 openid，别硬认。 */
  if (/^\d+$/.test(s) && s.length <= 12) return '';
  return s.toLowerCase();
}

/**
 * 主人身份。两种写法都收：
 *   · 自己注册的号那条道（OneBot）→ QQ 号，纯数字
 *   · 官方机器人那条道 → openid（接口从不给 QQ 号，也没有换算接口）
 *
 * 【顺序不能反】必须先 normPeerId 再 normQqNum。
 * normQqNum 会「削掉首尾非数字」，`meopenid00000aaaaaaaa` 会被削成 `00000`，
 * 于是一个 openid 变成了假 QQ 号（2026-11-12 实测踩到：主人被存成 00000）。
 */
export function normOwnerId(v) {
  return normPeerId(v) || normQqNum(v);
}

/** 一串群 id：数字群号、openid 都能填，逗号/换行隔开。 */
export function normGroupList(v) {
  const raw = Array.isArray(v) ? v : String(v ?? '').split(/[,，、;；\s]+/);
  const out = [];
  for (const x of raw) {
    const n = normGroupId(x);
    if (n && !out.includes(n)) out.push(n);
  }
  return out.slice(0, 200);
}

/** 一串人：主人的手输容忍「QQ:12345」这种写法，运行时的 id 一律走 normPeerId。 */
export function normPeerList(v) {
  const raw = Array.isArray(v) ? v : String(v ?? '').split(/[,，、;；\s]+/);
  const out = [];
  for (const x of raw) {
    // 先按「原样 id」认（openid 必须原样保住），认不出再走手感宽容的号解析。
    // 顺序反了的话，`ABC12345DEFG` 会被 normQqNum 削成 `12345` —— 存进去的是个假号。
    const n = normPeerId(x) || normQqNum(x);
    if (n && !out.includes(n)) out.push(n);
  }
  return out.slice(0, 200);
}
/* ═══════════ 合并结束 ═══════════ */

/** 单个会话最多挂多少人（防止有人拿机器人群发刷爆） */
export const MAX_PEERS = 50;
/** 口令多久内有效 */
export const CLAIM_TTL_MS = 10 * 60 * 1000;

/**
 * 【2026-10-30 补：claimState is not a function】
 * 主人点【连上】报「读不到状态：claimState is not a function」。
 * 根因：server.mjs 一直写 `const { claimState } = await import("./qq.mjs")`，
 * 可这个文件从头到尾就没导出过 claimState —— 解构出来是 undefined，一调就崩。
 * 这里按 claim 字段（token + at）现算出「口令还在不在有效期内」。
 *   { active, token, at, ageMs, leftMs }
 * 没有口令 / 已经过期 → active:false（fail-closed，别让过期口令还能用）。
 */
export function claimState(now = Date.now()) {
  const c = readQq().claim;
  if (!c || !c.token || !c.at) return { active: false, expired: true, token: '', at: 0, ageMs: 0, leftMs: 0 };
  const ageMs = Math.max(0, Number(now) - Number(c.at));
  const leftMs = Math.max(0, CLAIM_TTL_MS - ageMs);
  return { active: leftMs > 0, expired: leftMs <= 0, token: c.token, at: c.at, ageMs, leftMs };
}


function str(v, n = 0) {
  const s = String(v ?? '').trim();
  return n > 0 ? s.slice(0, n) : s;
}

function objOf(v) {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

/** 读整份状态。读坏了一律回 blank —— fail-closed。 */
export function readQq() {
  try {
    const f = qqFile();
    if (!existsSync(f)) return blank();
    const j = JSON.parse(readFileSync(f, 'utf8'));
    const b = blank();
    const bot = objOf(j?.bot);
    const peers = {};
    for (const [k, v] of Object.entries(objOf(j?.peers))) {
      const id = str(k, 128);
      if (!id) continue;
      const p = objOf(v);
      peers[id] = {
        role: p.role === 'owner' ? 'owner' : 'guest',
        // 说话那个人的 QQ 号 —— 认主、面板上都认它（2026-11-04）
        qq: /^\d{5,12}$/.test(str(p.qq)) ? str(p.qq) : '',
        sessionId: /^sm[a-z0-9]{6,}$/.test(str(p.sessionId)) ? str(p.sessionId) : '',
        name: str(p.name, 40),
        boundAt: Number(p.boundAt) || 0,
        lastAt: Number(p.lastAt) || 0,
        msgCount: Number(p.msgCount) || 0,
      };
    }
    return {
      version: VERSION,
      bot: {
        appId: str(bot.appId, 64),
        appSecret: str(bot.appSecret, 128),
        enabled: bot.enabled === true,
        autoStart: bot.autoStart !== false,
        sandbox: bot.sandbox === true,
        useGateway: bot.useGateway !== false,
      },
      bind: {
        sessionId: /^sm[a-z0-9]{6,}$/.test(str(j?.bind?.sessionId)) ? str(j.bind.sessionId) : '',
        mode: objOf(j?.bind).mode === 'shared' ? 'shared' : 'per-user',
      },
      gate: {
        /* 【2026-11-13 合并】官方机器人那条道的 ownerQq/allowQq 可能是 openid、
         * allowGroup 是 group_openid —— 全走新的归一（详见 normGroupId 注释）。 */
        ownerQq: normOwnerId(objOf(j?.gate).ownerQq),
        allowQq: normPeerList(objOf(j?.gate).allowQq),
        allowGroup: normGroupList(objOf(j?.gate).allowGroup),
        // 没写这一格的老文件 → 当成「严守」（fail-closed，别因为升级就放开）
        strict: objOf(j?.gate).strict !== false,
      },
      peers,
      claim: (() => {
        const c = objOf(j?.claim);
        const token = str(c.token, 16);
        const at = Number(c.at) || 0;
        if (!token || !at) return null;
        return { token, at };
      })(),
      // 「自己注册的号」那条道（OneBot v11）。老文件里没这一格 → 一律当没开。
      onebot: (() => {
        const o = objOf(j?.onebot);
        const mode = o.mode === 'reverse' ? 'reverse' : 'forward';
        const rawUrl = str(o.url, 200);
        const url = /^wss?:\/\//i.test(rawUrl) ? rawUrl : (mode === 'reverse' ? 'ws://127.0.0.1:8082' : 'ws://127.0.0.1:3001');
        return {
          enabled: o.enabled === true,
          mode,
          url,
          token: str(o.token, 200),
          ownerQq: normQqNum(o.ownerQq),
          autoStart: o.autoStart === true,
        };
      })(),
    };
  } catch {
    return blank();
  }
}

/** 写整份状态（tmp + rename，断电也不会留半截文件）。 */
export function writeQq(data) {
  const d = objOf(data);
  const out = {
    version: VERSION,
    bot: {
      appId: str(d.bot?.appId, 64),
      appSecret: str(d.bot?.appSecret, 128),
      enabled: d.bot?.enabled === true,
      autoStart: d.bot?.autoStart !== false,
      sandbox: d.bot?.sandbox === true,
      useGateway: d.bot?.useGateway !== false,
    },
    bind: {
      sessionId: /^sm[a-z0-9]{6,}$/.test(str(d.bind?.sessionId)) ? str(d.bind.sessionId) : '',
      mode: objOf(d.bind).mode === 'shared' ? 'shared' : 'per-user',
    },
    gate: {
      ownerQq: normOwnerId(d.gate?.ownerQq),
      allowQq: normPeerList(d.gate?.allowQq),
      allowGroup: normGroupList(d.gate?.allowGroup),
      strict: d.gate?.strict !== false,
    },
    peers: {},
    claim: (() => {
      const c = objOf(d.claim);
      const token = str(c.token, 16);
      const at = Number(c.at) || 0;
      return token && at ? { token, at } : null;
    })(),
    onebot: (() => {
      const o = objOf(d.onebot);
      const mode = o.mode === 'reverse' ? 'reverse' : 'forward';
      const rawUrl = str(o.url, 200);
      return {
        enabled: o.enabled === true,
        mode,
        url: /^wss?:\/\//i.test(rawUrl) ? rawUrl : (mode === 'reverse' ? 'ws://127.0.0.1:8082' : 'ws://127.0.0.1:3001'),
        token: str(o.token, 200),
        ownerQq: normQqNum(o.ownerQq),
        autoStart: o.autoStart === true,
      };
    })(),
  };
  for (const [k, v] of Object.entries(objOf(d.peers))) {
    const id = str(k, 128);
    if (!id) continue;
    const p = objOf(v);
    out.peers[id] = {
      role: p.role === 'owner' ? 'owner' : 'guest',
      qq: /^\d{5,12}$/.test(str(p.qq)) ? str(p.qq) : '',
      sessionId: /^sm[a-z0-9]{6,}$/.test(str(p.sessionId)) ? str(p.sessionId) : '',
      name: str(p.name, 40),
      boundAt: Number(p.boundAt) || 0,
      lastAt: Number(p.lastAt) || 0,
      msgCount: Number(p.msgCount) || 0,
    };
  }
  try {
    mkdirSync(dir(), { recursive: true });
    const f = qqFile();
    writeFileSync(`${f}.tmp`, JSON.stringify(out, null, 2), 'utf8');
    renameSync(`${f}.tmp`, f);
    return out;
  } catch (err) {
    console.warn('[qq] 状态没存上：', String(err?.message ?? err));
    return out;
  }
}

// ─────────────────────────── 凭据 ───────────────────────────

export function qqBot() {
  return readQq().bot;
}

/** 配好了没有（两个字段都在才算）。 */
export function qqConfigured() {
  const b = qqBot();
  return Boolean(b.appId && b.appSecret);
}

export function setQqBot({ appId, appSecret, enabled, autoStart, sandbox, useGateway } = {}) {
  const data = readQq();
  // 【存之前先问一句：这样存下去还有没有用】
  // AppID 和 AppSecret 是一对，缺一个连不上。以前允许只存一半，
  // 结果面板上显示「配置好了」、点连接报「机器人不存在」，人完全不知道该改哪儿。
  // 所以这里只看**存完之后**的样子，缺哪个就说哪个。
  const nextId = appId !== undefined ? str(appId, 64) : data.bot.appId;
  const nextSecret = appSecret !== undefined ? str(appSecret, 128) : data.bot.appSecret;
  if (appId !== undefined || appSecret !== undefined) {
    if (!nextId || !nextSecret) {
      const miss = !nextId ? 'AppID' : 'AppSecret';
      const err = new Error(`${miss} 还空着 —— AppID 和 AppSecret 要一对才能连上 QQ`);
      err.status = 400;
      throw err;
    }
  }
  if (appId !== undefined) data.bot.appId = nextId;
  if (appSecret !== undefined) data.bot.appSecret = nextSecret;
  if (enabled !== undefined) data.bot.enabled = enabled === true;
  if (autoStart !== undefined) data.bot.autoStart = autoStart !== false;
  if (sandbox !== undefined) data.bot.sandbox = sandbox === true;
  if (useGateway !== undefined) data.bot.useGateway = useGateway !== false;
  return writeQq(data).bot;
}

/** 对外只说「有没有」，绝不把密钥吐给界面。 */
export function qqBotPublic() {
  const b = qqBot();
  return {
    appId: b.appId,
    hasSecret: Boolean(b.appSecret),
    enabled: b.enabled,
    autoStart: b.autoStart,
    sandbox: b.sandbox,
    useGateway: b.useGateway,
    configured: Boolean(b.appId && b.appSecret),
    secretTail: b.appSecret ? b.appSecret.slice(-4) : '',
  };
}

// ─────────────────────────── 白名单 ───────────────────────────

export function qqGate() {
  return readQq().gate;
}

/**
 * 【2026-11-09 修·主人号存了两个格子，只认其中一个】
 *
 * 面板上「你的 QQ 号」只有**一个**输入框，可它被两个按钮分别存到了两处：
 *   · 第 2 格「保存」 → gate.ownerQq        ← 准入 / 认主真正读的是这个
 *   · 1.5「连上自己注册的号」 → onebot.ownerQq ← 只有这里写了，那边还是空
 *
 * 于是走 1.5 一路配下来的人：号填了、也连上了，可 gate.ownerQq 是空 →
 * 认不出他是主人，而且 strict 默认开 → **他自己私聊也被挡**（实测复现：
 * isOwnerQq=false、qqAllowed=not-in-whitelist）。看着就是「连上了但她不理我」。
 *
 * 现在：准入一律走这里取号 —— 两边哪边有就用哪边，gate 优先（它是真身）。
 * 写入时（setOneBotConf）也把号同步进 gate，新配的人不会再有这个割裂。
 */
export function ownerQqOf() {
  const d = readQq();
  /* 【2026-11-13 合并】gate.ownerQq 现在可能是 openid（官方那条道）。这里只想要「QQ 号」，
   * 所以先看它是不是真的纯数字 —— 直接 normQqNum(openid) 会把
   * `meopenid00000aaa…` 削成 `00000`，于是「00000」莫名其妙成了主人（2026-11-12 实测踩到）。 */
  const g = String(d.gate.ownerQq || '');
  const own = /^\d{5,12}$/.test(g) ? g : '';
  return own || normQqNum(d.onebot && d.onebot.ownerQq);
}

/**
 * 改白名单。
 *
 * 这里故意不校验「主人号必须在私聊白名单里」——写的时候自动帮你并进去，
 * 省得主人填了号还是收不到消息、又不知道为啥。
 */
export function setQqGate({ ownerQq, allowQq, allowGroup, strict } = {}) {
  const data = readQq();
  if (ownerQq !== undefined) {
    const raw = String(ownerQq ?? '').trim();
    /* 【2026-11-13 合并】官方机器人那条道拿不到 QQ 号，只有 openid —— 主人这一格两种都收。
     * 不这么做的话，官方通道下「主人」这个身份根本没法填：填号对不上，填 openid 又被判非法。 */
    const n = normOwnerId(raw);
    if (raw && !n) {
      const err = new Error('主人得填 QQ 号（5~12 位数字），或者官方通道里的那个 openid');
      err.status = 400;
      throw err;
    }
    data.gate.ownerQq = n;
  }
  if (allowQq !== undefined) data.gate.allowQq = normPeerList(allowQq);
  if (allowGroup !== undefined) data.gate.allowGroup = normGroupList(allowGroup);
  if (strict !== undefined) data.gate.strict = strict !== false;
  // 主人自己得能私聊她 —— 自动并进白名单，但只并一次，不重复
  if (data.gate.ownerQq && !data.gate.allowQq.includes(data.gate.ownerQq)) {
    data.gate.allowQq.unshift(data.gate.ownerQq);
  }
  return writeQq(data).gate;
}

/**
 * 这道门到底放不放这人进来。
 *
 * 参数都是网关给的原始值：QQ 号可能是字符串也可能是数字，
 * 这里统一过一遍 normQqNum 再比。
 *
 * 【2026-11-01 体检补】strict 这一格以前是**死的**：界面上能勾能取消，
 * 存也存下来了，但这里从来没读过它 —— 勾不勾都一样严守。现在按它说的做：
 *   strict = true  只理白名单（默认，fail-closed）
 *   strict = false 不设防，谁都回（群聊仍然要求 @ 她）
 */
export function qqAllowed({ qqId, groupId, openid, isOwner = false, isGroup = false } = {}) {
  const g = qqGate();
  /* 【2026-11-13 合并】运行时给的号码不做「去前缀」那套宽容处理 —— 那是给主人手输用的。
   * 否则 openid 里恰好带 5 位数字（如 ABC12345DEFG）会被认成 QQ 号，白名单误放人。 */
  const rawQq = String(qqId ?? '').trim();
  const q = /^\d{5,12}$/.test(rawQq) ? rawQq : '';
  // 「这人是谁」：有号用号，没号用 openid（官方那条道只有 openid）
  const who = q || normPeerId(openid || qqId);
  const grp = normGroupId(groupId);
  /**
   * 【2026-11-01 主人报的 bug】「我在QQ群里艾特小鱼，我事先没加这个群号到白名单，
   *  但她同时在我的私聊与这个群聊回了一句」
   *
   * 原来「主人号 → ok」这一条判在最前面，主人在**任何**群 @ 她都放行，
   * 于是「只允许这些群」这句话等于没写。
   * 群聊先看群号，主人的号也不例外 —— 白名单是给主人的护栏，
   * 不是给「别人」的护栏；主人要她在某个群说话，把群号加进去就是了。
   * 私聊他才一路直通（免得主人自己被自己关在外面）。
   */
  const strict = g.strict !== false;   // 没写这一格的老文件按「严守」算
  if (grp) {
    if (!strict) return { ok: true, why: 'loose', qq: who, group: grp };
    return g.allowGroup.includes(grp)
      ? { ok: true, why: 'group', qq: who, group: grp }
      : { ok: false, why: 'group-not-allowed', qq: who, group: grp };
  }
  // 【2026-11-13 合并】说是群消息，却一个群 id 都没给 —— 没法核对。宁可挡，也得说清是「比不了」。
  if (isGroup) {
    return strict
      ? { ok: false, why: 'group-no-id', qq: who, group: '' }
      : { ok: true, why: 'loose', qq: who, group: '' };
  }
  // 主人的号 —— 他一定是自己人（认号，不认 openid）。
  // 号从 ownerQqOf() 取：gate 没填但 1.5 那格填了，也算数（2026-11-09 修）。
  const _owner = ownerQqOf();
  if (_owner && q && q === _owner) return { ok: true, why: 'owner' };
  /* 【2026-11-13 合并】主人这一格现在也收 openid。
   * 官方机器人那条道永远没有 QQ 号（接口只给 openid，跟 QQ 号也没有换算），
   * 所以「主人」在那边只能用 openid 认；否则主人自己私聊她都会被白名单挡在外面。 */
  const _ownerPeer = normPeerId(g.ownerQq);
  if (_ownerPeer && who && who === _ownerPeer) return { ok: true, why: 'owner' };
  // isOwner 只剩「早先被设成主人」这一个来源，口令退役后基本用不上，留着不碍事
  if (isOwner) return { ok: true, why: 'owner' };
  // 主人把「只理白名单」关掉了 → 不设防（但连号都没有的话还是别理，那是垃圾消息）
  if (!strict) return who ? { ok: true, why: 'loose' } : { ok: false, why: 'not-in-whitelist', qq: who, group: '' };
  if (who && g.allowQq.includes(who)) return { ok: true, why: 'whitelist' };
  return { ok: false, why: 'not-in-whitelist', qq: who, group: '' };
}

// ─────────────────────────── 接哪个会话 ───────────────────────────

export function qqBind() {
  return readQq().bind;
}

export function setQqBind({ sessionId, mode } = {}) {
  const data = readQq();
  if (sessionId !== undefined) {
    const s = str(sessionId);
    if (s && !/^sm[a-z0-9]{6,}$/.test(s)) {
      const err = new Error('会话 id 不对');
      err.status = 400;
      throw err;
    }
    data.bind.sessionId = s;
  }
  // 乱传模式直接拒，别默默当成 per-user —— 主人手抖一下不该变成「每人一个会话」
  if (mode !== undefined && mode !== '' && mode !== 'shared' && mode !== 'per-user') {
    const err = new Error(`「各聊各的」只有两种：shared（都进一个会话）/ per-user（每人一个），收到的是「${String(mode)}」`);
    err.status = 400;
    throw err;
  }
  if (mode === 'shared' || mode === 'per-user') data.bind.mode = mode;
  /**
   * 【2026-11-01 主人】「设置每人一个会话，想保存却要求挂到一个会话，
   *  但挂到一个会话那还是每人一个会话吗」
   *
   * 对。per-user 的意思是「每个人各一个会话」，根本不该挂到某一个会话上；
   * 挂着的那一格只对 shared（都进同一个）有意义。所以这里顺手清掉，
   * 免得 bind 里留着一个「上次挑的会话」，以后看配置的人以为它还有用。
   */
  if (data.bind.mode === 'per-user') data.bind.sessionId = '';
  return writeQq(data).bind;
}

// ─────────────────────────── 认人 ───────────────────────────

export function qqPeers() {
  return readQq().peers;
}

export function qqPeer(openid) {
  const id = str(openid, 128);
  if (!id) return null;
  return readQq().peers[id] || null;
}

export function isOwnerOpenid(openid) {
  const p = qqPeer(openid);
  if (p && p.role === 'owner') return true;
  /* 【2026-11-13 合并】官方那条道没有 QQ 号，主人这一格可能填的就是 openid ——
   * 这时候「消息里的 openid === 填的那个」就是唯一判据。 */
  const o = normPeerId(qqGate().ownerQq);
  return Boolean(o) && normPeerId(openid) === o;
}

/**
 * 【主人认的是号，不是 openid】—— 2026-11-03
 *
 * 以前靠 peers[openid].role === 'owner' 记「谁是主人」，那是口令认领留下的账。
 * 口令退休之后只留一条判据：**消息里的 QQ 号 === 面板上主人手填的那个号**。
 *
 * 群聊里 senderQq 是说话的那个人的号，所以主人在群里说话照样算主人；
 * 别人在群里说话，号对不上，就按客人对待 —— 这正是主人要的口径。
 */
export function isOwnerQq(qqId) {
  const q = normQqNum(qqId);
  if (!q) return false;
  const owner = ownerQqOf();   // gate 空时回退 onebot.ownerQq，见 ownerQqOf 的注释
  return Boolean(owner) && q === owner;
}

/**
 * 记一个人进来（第一次见就建一条）。
 *
 * sessionId 传空 = 这个人还没有自己的会话（调用方去建）。
 * 这里只负责记账，不建会话 —— 建会话要碰 sessions 那些模块，
 * 而这个文件要能在没有服务器的地方单独跑（测试就是这么用的）。
 */
export function noteQqPeer(openid, patch = {}) {
  const id = str(openid, 128);
  if (!id) return null;
  const data = readQq();
  const now = Date.now();
  const cur = data.peers[id] || { role: 'guest', qq: '', sessionId: '', name: '', boundAt: now, lastAt: 0, msgCount: 0 };
  const next = { ...cur, lastAt: now, msgCount: (Number(cur.msgCount) || 0) + (patch.counted === false ? 0 : 1) };
  if (patch.name !== undefined) next.name = str(patch.name, 40);
  if (patch.sessionId !== undefined && /^sm[a-z0-9]{6,}$/.test(str(patch.sessionId))) next.sessionId = str(patch.sessionId);
  if (patch.role !== undefined) next.role = patch.role === 'owner' ? 'owner' : 'guest';
  if (patch.qq !== undefined) {
    const q = normQqNum(patch.qq);
    if (q) next.qq = q;
  }
  if (!data.peers[id] && Object.keys(data.peers).length >= MAX_PEERS) {
    const err = new Error(`已经接了 ${MAX_PEERS} 个人了，先把不用的清掉`);
    err.status = 400;
    throw err;
  }
  data.peers[id] = next;
  writeQq(data);
  return next;
}

/** 把某人踢掉（他说过的话留在会话里，不动历史）。 */
export function forgetQqPeer(openid) {
  const id = str(openid, 128);
  const data = readQq();
  if (!data.peers[id]) return false;
  delete data.peers[id];
  writeQq(data);
  return true;
}

/** 清空认人表（换机器人 / 全部重来）。 */
export function forgetAllQqPeers() {
  const data = readQq();
  data.peers = {};
  writeQq(data);
}

// ─────────────────────────── 杂项 ───────────────────────────

/**
 * 把一段长文字切成 QQ 能收的若干块。
 *
 * QQ 单条上限按字符算（官方推荐 4000 上下），本机默认 1500 —— 宁可多切几条，
 * 也别撞上限被整条退回。切的时候优先在空行 / 换行 / 句号处断，
 * 实在没有才硬切；同时避开「切在半个代码块里」。
 */
export function chunkText(text, limit = 1500) {
  const s = String(text ?? '');
  const max = Math.max(200, Math.floor(Number(limit) || 1500));
  if (s.length <= max) return s ? [s] : [];
  const out = [];
  let rest = s;
  while (rest.length > max) {
    let cut = -1;
    // 优先空行 → 换行 → 中文句号/问号/叹号 → 英文句号+空格 → 空格
    for (const re of [/\n\s*\n/g, /\n/g, /[。！？；]/g, /[.!?]\s/g, /\s/g]) {
      let m;
      let last = -1;
      re.lastIndex = 0;
      while ((m = re.exec(rest))) {
        const at = m.index + m[0].length;
        if (at > max) break;
        last = at;
      }
      if (last > max * 0.5) {
        cut = last;
        break;
      }
    }
    if (cut <= 0) cut = max;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut);
  }
  if (rest.trim()) out.push(rest.trim());
  return out.filter(Boolean);
}

/**
 * 把她说的一整段话拆成「真人聊天那样的一条一句」。
 *
 * 【2026-11-06 主人要求】原话：「连上QQ后和我聊天，我看她都是一个气泡里面装着
 * 好几句有空行的话，我就在想她就不能分多轮给我发吗」「闲聊时可以发多轮话，
 * 一轮发一句而不是一轮发多句消息」。
 *
 * 为什么不能直接用 chunkText 解决：chunkText 是「撞上限才切」，1200 字以内一条不切，
 * 于是模型写的一大段（几个空行分隔的段落）整段塞进一个气泡 —— 主人看到的就是那个。
 * 把上限调小也不行，60 字一截会把一句话拦腰砍断。
 *
 * 所以这里是另一套算法：**按「说话的停顿」切，不按字数切**。
 *   ① 空行分段（模型自己分的段 = 它想分开说的几件事）
 *   ② 段内句子又长又多时，按句末标点再分，攒够 40 字成一条（一句一条太碎，
 *      40 字以内能把语气词带上，像真人在说话）
 *   ③ 太短的（「嗯」「好呀」）并到相邻那条，别刷屏成十个气泡
 *   ④ 单条仍超过 perMax 的，交给 chunkText 兜底
 *   ⑤ 【2026-11-01 主人第二次交代】「最多三条」是**提示、不是硬拦**：
 *      「具体如何做还是看会话 ai 自己决定」。所以这里默认 maxParts = 0（不管），
 *      她说几条就发几条；想拦的调用方显式传 maxParts 才走下面的均匀合并。
 *      那条提示写在 turn-source 的 QQ 那一段里（她读得到，自己拿主意）。
 *
 * 为什么是「均匀合并」而不是「前 n-1 条 + 尾巴一大坨」：
 * 老写法把剩下的全塞进最后一条，那一条动不动上千字，
 * 再被 perMax 一卡，又切成好几条 —— 绕一圈还是超了三条。
 */
export function splitSay(text, { maxParts = 0, perMax = 300, minLen = 6 } = {}) {
  const src = String(text ?? '').replace(/\r\n/g, '\n').trim();
  if (!src) return [];

  // ① 空行分段
  let parts = src.split(/\n\s*\n+/).map((s) => s.trim()).filter(Boolean);

  // ② 段内再按句切（只在「这一段明显是好几句话」时动手）
  //
  // 【为什么不在这里跨段合并短句】空行是**模型自己划的边界**：「好呀」空行「嗯」空行
  // 「那我去了」——它就是在分三条说话，并起来又变回一个气泡装好几句了。
  // 只有「同一段里切出来的最后一小截残渣」才并回本段前一条。
  const out = [];
  for (const p of parts) {
    if (p.length <= 80) { out.push(p); continue; }
    const sents = p.match(/[^。！？；!?;]+[。！？；!?;]+|[^。！？；!?;]+$/g) || [p];
    const chunkOfPara = [];
    let buf = '';
    for (const s of sents) {
      buf += s;
      if (buf.trim().length >= 40) { chunkOfPara.push(buf.trim()); buf = ''; }
    }
    if (buf.trim()) chunkOfPara.push(buf.trim());
    // 本段最后那截太短（「就这些。」之类的残渣）并回本段前一条
    if (chunkOfPara.length >= 2) {
      const last = chunkOfPara[chunkOfPara.length - 1];
      if (last.length < minLen) {
        chunkOfPara[chunkOfPara.length - 2] += last;
        chunkOfPara.pop();
      }
    }
    out.push(...chunkOfPara);
  }
  parts = out;

  // ③ 单条过长 → chunkText 兜底
  const sized = [];
  for (const p of parts) {
    if (p.length > perMax) sized.push(...chunkText(p, perMax));
    else sized.push(p);
  }

  // ④ 条数太多 → 均匀合并成 maxParts 条
  //    第 i 条落到 floor(i * maxParts / n) 号桶里，每条桶里按原来的顺序拼起来。
  //    合并之后只有「单条超过 QQ 一条消息的安全长度（1200 字）」才再切 ——
  //    那是协议层面的特例，正常说话到不了那儿。
  if (maxParts > 0 && sized.length > maxParts) {
    const buckets = Array.from({ length: maxParts }, () => []);
    sized.forEach((p, i) => {
      const b = Math.min(maxParts - 1, Math.floor((i * maxParts) / sized.length));
      buckets[b].push(p);
    });
    const merged = buckets.map((arr) => arr.join('\n\n').trim()).filter(Boolean);
    return merged.flatMap((p) => (p.length > 1200 ? chunkText(p, 1200) : [p])).filter(Boolean);
  }
  return sized.filter(Boolean);
}

/** 生成一段随机串（给日志 / 追踪用）。 */
export function shortId(n = 6) {
  return randomBytes(Math.ceil(n / 2)).toString('hex').slice(0, n);
}
