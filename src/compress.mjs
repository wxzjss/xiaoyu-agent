// Context compression: when the history gets too long, fold the old turns into one summary
// message and keep the recent tail verbatim. Nothing is deleted from disk — only the prompt
// gets shorter. The summary is itself merged into later summaries, so it rolls forward.
import { mkdirSync, writeFileSync, readFileSync, appendFileSync, readdirSync, existsSync, renameSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { chat } from './llm.mjs';
import { config } from './config.mjs';
import { acceptSelfNote, selfCompressHint } from './self-compress.mjs';
import { effectiveContextLimit } from './settings.mjs';
// 【2026-10-28 改】专业/快速模式不再有单独的压缩规则：到水位才压、压就写摘要、
// 尾巴按 limit 的比例留 —— 跟人设模式一模一样（主人原话「改为正常的压缩规则」）。
// 【2026-11-01】专业模式整块删掉了，下面 pureNow 恒 false。
// 那两条门槛（哪几档走得通、条数太少不压）留着没删，只是永远不会命中 ——
// 删它们要动不少行，而留着不可能再出错，就先留着。
// 自动档的「拿不准」地带交给小鲸判断（带冷却，不每轮花钱）
import { autoRatioVerdict, autoLimitFor, contextWindowOf, windowIsKnown, shrunkWindowOf, shrinkFactorForFails, SHRINK_FLOOR_WINDOW } from './rates.mjs';
/* P0-3：压缩判据收敛为 compact-core 的 compactDecision 单一导出函数。 */
import { autoVerdictFromCompact, compactDecision, planTurnCompact } from './compact-core.mjs';
import { contextOverflowSize } from './thinking.mjs';
export { compactDecision, planTurnCompact };
import { askWhaleCompress } from './whale-judge.mjs';
// 折掉的原文存盘（见 folded.mjs 顶部）。存盘失败不影响压缩，只是少一层保险。
// 【1.1.111 恢复存档·主人新令】被压段只读落盘 .state/folded/，供前端触顶解锁画回给人看；
// 绝不注回模型上下文（上下文仍只有摘要+尾巴）。存盘失败只报 impede 工单、不挡压缩。
import { saveSegment, currentSegId } from './folded.mjs';
// 压缩后「刚才看过哪些文件」的提示（见 read-track.mjs 顶部说明）
import { restoreHint } from './read-track.mjs';

/** 摘要消息的标记（只在本地用，不进 API 请求体）。 */
const SUMMARY_FLAG = 'summary';

/* ════════════════════════════════════════════════════════════════════════
 * 【#825 C 线·③ 未知窗口自适应收缩账（本文件内闭环，不改 agent.mjs）】
 *
 * 状态文件：<config.dataDir>/.state/window-shrink.json（原子写：tmp + rename，读坏容忍）。
 * 顶层以 model 名为 key，每条记录字段：
 *   fails          连续收缩触发次数（1 次 ×0.5、2+ 次 ×0.25，下限 32000）
 *   at             最近一次收缩时间戳（ms）
 *   baseWindow     记录时的查表兜底窗口（通常 FALLBACK_WINDOW=128000）
 *   factor         当前收缩系数（观测字段，计算时以 fails 重算）
 *   window         收缩后有效窗口（若 trueWindow>0 再取 min）
 *   reason         触发来源：stream-drop / overflow-400 / overflow-rescue / still-over-limit
 *   trueWindow     上游 400 明确报出的真实窗口上限（0 = 未报明）
 *   cooldownUntil  被动收缩冷却截止（防连续几轮把窗口一路压到地板）
 *   expiresAt      TTL 到期时间（默认 6h，可用 WINDOW_SHRINK_TTL_MS 覆盖）——到期自动复位
 *
 * 判据纪律：
 *   · 只对 windowIsKnown(model) === false 的模型记收缩账；windowIsKnown 一旦为真
 *     （例如模型换成查表认识的模型）立即清掉该 key 的旧账并返回原查表窗口；
 *   · 模型更换天然隔离：账按 model 分 key，别的模型不受影响；
 *   · 正常非窗口类 400 一律不清账也不加账：只有 contextOverflowSize 认出是窗口溢出
 *     才记/更新收缩（报明上限时记 trueWindow 并把有效窗口压到不超过它），不拿任意 400 当证据；
 *   · 确认窗口恢复可显式 clearWindowShrink(model)，或由 TTL 到期自动复位。
 * ════════════════════════════════════════════════════════════════════════ */
const SHRINK_LEDGER_FILE = 'window-shrink.json';
const WINDOW_SHRINK_TTL_MS = (() => {
  const v = Number(process.env.WINDOW_SHRINK_TTL_MS);
  return Number.isFinite(v) && v > 0 ? Math.floor(v) : 6 * 60 * 60 * 1000;
})();
const WINDOW_SHRINK_COOLDOWN_MS = (() => {
  const v = Number(process.env.WINDOW_SHRINK_COOLDOWN_MS);
  return Number.isFinite(v) && v >= 0 ? Math.floor(v) : 5 * 60 * 1000;
})();
const _seenDropHints = new WeakSet();

function shrinkLedgerPath() { return join(config.dataDir, '.state', SHRINK_LEDGER_FILE); }
function readShrinkLedger() {
  try {
    const j = JSON.parse(readFileSync(shrinkLedgerPath(), 'utf8'));
    if (!j || typeof j !== 'object' || Array.isArray(j)) return {};
    return { ...j };
  } catch { return {}; }
}
function writeShrinkLedger(led) {
  const dir = join(config.dataDir, '.state');
  const file = shrinkLedgerPath();
  const tmp = file + '.' + process.pid + '.' + Date.now() + '.tmp';
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(tmp, JSON.stringify(led, null, 2), 'utf8');
    renameSync(tmp, file);
    return true;
  } catch {
    try { if (existsSync(tmp)) unlinkSync(tmp); } catch { /* 忽略临时文件清理失败 */ }
    return false;
  }
}
function _shrinkWindowForRec(key, fails, trueWindow = 0) {
  const base = contextWindowOf(key) || SHRINK_FLOOR_WINDOW;
  let w = shrunkWindowOf(base, fails);
  if (Number(trueWindow) > 0) w = Math.min(w, Math.floor(Number(trueWindow)));
  return Math.max(4096, w);
}
export function windowShrinkOf(model, now = Date.now()) {
  const key = String(model ?? '').trim();
  if (!key) return null;
  let known = false;
  try { known = windowIsKnown(key); } catch { known = false; }
  if (known) {
    /* 窗口恢复成真标注：顺手清掉历史旧账，不污染已确认窗口 */
    const led = readShrinkLedger();
    if (Object.prototype.hasOwnProperty.call(led, key)) {
      delete led[key];
      writeShrinkLedger(led);
    }
    return null;
  }
  const led = readShrinkLedger();
  const rec = led[key];
  if (!rec || !(Number(rec.fails) > 0)) return null;
  const expiresAt = Number(rec.expiresAt) || (Number(rec.at) + WINDOW_SHRINK_TTL_MS);
  if (expiresAt > 0 && Number(now) >= expiresAt) {
    delete led[key];
    writeShrinkLedger(led);
    return null;
  }
  const fails = Math.floor(Number(rec.fails));
  const factor = shrinkFactorForFails(fails);
  const win = _shrinkWindowForRec(key, fails, Number(rec.trueWindow) || 0);
  return {
    model: key,
    fails,
    at: Number(rec.at) || 0,
    factor,
    window: win,
    baseWindow: Number(rec.baseWindow) || contextWindowOf(key) || 0,
    trueWindow: Number(rec.trueWindow) || 0,
    reason: String(rec.reason || 'stream-drop'),
    cooldownUntil: Number(rec.cooldownUntil) || 0,
    expiresAt,
    floor: SHRINK_FLOOR_WINDOW,
  };
}
export function effectiveWindowOf(model) {
  const base = contextWindowOf(model) || 0;
  const rec = windowShrinkOf(model);
  return rec && rec.window > 0 ? Math.min(base || rec.window, rec.window) : base;
}
function _bumpShrinkRecord(key, { reason = 'stream-drop', trueWindow = 0, now = Date.now(), respectCooldown = false } = {}) {
  const led = readShrinkLedger();
  const prev = led[key] && Number(led[key].fails) > 0 ? led[key] : null;
  const prevActive = prev && !(Number(prev.expiresAt) > 0 && now >= Number(prev.expiresAt)) ? prev : null;
  if (respectCooldown && prevActive && Number(prevActive.cooldownUntil) > now) {
    const cur = windowShrinkOf(key, now);
    return cur ? { fails: cur.fails, factor: cur.factor, window: cur.window, cooled: true } : null;
  }
  const fails = (prevActive ? Math.floor(Number(prevActive.fails)) : 0) + 1;
  const tw = Number(trueWindow) > 0 ? Math.floor(Number(trueWindow)) : (Number(prevActive?.trueWindow) || 0);
  const base = contextWindowOf(key) || 128000;
  const rec = {
    fails,
    at: now,
    baseWindow: base,
    factor: shrinkFactorForFails(fails),
    window: _shrinkWindowForRec(key, fails, tw),
    reason: String(reason || 'stream-drop'),
    trueWindow: tw,
    cooldownUntil: now + WINDOW_SHRINK_COOLDOWN_MS,
    expiresAt: now + WINDOW_SHRINK_TTL_MS,
  };
  led[key] = rec;
  writeShrinkLedger(led);
  return { fails: rec.fails, factor: rec.factor, window: rec.window, trueWindow: rec.trueWindow };
}
export function noteStreamDropForModel(model, opts = {}) {
  const key = String(model ?? '').trim();
  if (!key) return null;
  if (windowIsKnown(key)) { clearWindowShrink(key); return null; }
  return _bumpShrinkRecord(key, { reason: 'stream-drop', now: Number(opts?.now) || Date.now(), respectCooldown: opts?.respectCooldown === true });
}
/**
 * 记录/核对窗口类 400（或溢出窗口值）：
 *   noteWindowOverflowForModel(model, status, text)  → 非窗口 400 返回 null 且绝不动旧账
 *   noteWindowOverflowForModel(model, trueWindow)    → 已知上游窗口上限的溢出救援
 */
export function noteWindowOverflowForModel(model, statusOrWin, text = '', opts = {}) {
  const key = String(model ?? '').trim();
  if (!key) return null;
  if (windowIsKnown(key)) { clearWindowShrink(key); return null; }
  const o = (opts && typeof opts === 'object') ? opts : {};
  let trueWindow = 0;
  if (typeof statusOrWin === 'number' && (statusOrWin === 400 || statusOrWin === 413 || statusOrWin === 422)) {
    const over = contextOverflowSize(statusOrWin, String(text ?? ''));
    if (over === null) return null; // 非窗口类 400：不清账、不加账
    if (over > 0) trueWindow = Math.floor(over);
  } else if (Number(statusOrWin) > 0) {
    trueWindow = Math.floor(Number(statusOrWin));
  } else {
    trueWindow = 0;
  }
  return _bumpShrinkRecord(key, {
    reason: String(o.reason || (trueWindow > 0 ? 'overflow-400' : 'overflow-rescue')),
    trueWindow,
    now: Number(o.now) || Date.now(),
    respectCooldown: o.respectCooldown === true,
  });
}
export function clearWindowShrink(model) {
  try {
    const led = readShrinkLedger();
    if (model === undefined || model === null || model === '') {
      if (!Object.keys(led).length) return;
      writeShrinkLedger({});
      return;
    }
    const key = String(model).trim();
    if (Object.prototype.hasOwnProperty.call(led, key)) {
      delete led[key];
      writeShrinkLedger(led);
    }
  } catch { /* 清账失败不影响压缩 */ }
}

const SUMMARY_BLOCK_TAG = /^\s*(主人原话|主人要什么|已经做完|已完成|还没做完|未做完|待办|关键约束|结论|约束|现状|进度|背景|目标|备注)\s*[:：]/;
const SUMMARY_FACT_LINE = /\d|[\\/][\w.-]+|`[\w.]+`|[\w-]+\.(mjs|js|json|md|html|ts|py|exe|ps1|txt)\b/;
const SUMMARY_ADVISOR = /(建议|要不要我|如果这是|如果你需要|请提供|需要你确认|需要确认|这看起来像|这串消息|你这段对话|我无法|我不能|有个明显问题|不一致|不是一回事|套模板|空转|困在|回放|测试桩|到底|我检查了|我发现|总结来说|下一步方案|只输出|四行标签|不许有|不合格|纠正|现在开始输出)/;

/**
 * 【2026-10-28：这个常量已经不用了，留着只为一行注释有处可指】
 *
 * 原来是「专业模式压完留两万」，现在专业/快速模式跟人设模式同一套预算
 * （见 resolveKeepTokens），两万这个数不再参与任何计算。
 */
const PURE_KEEP_TOKENS = 20000;

/** 每条消息的固定结构开销（role / 分隔符等），保守取 4。 */
const PER_MESSAGE_OVERHEAD = 4;

/**
 * 专业模式：把历史里「人设腔」的痕迹洗掉。
 *
 * 为什么必须洗：主人经常聊到一半才点开专业模式，这时候历史里的助手回复
 * 全是「（耳朵都竖起来）主人～你好呀 (≧▽≦)」。模型看到这些会当成示范，
 * 只靠系统提示里一句「别用旁白」根本拦不住 —— 实测中途开启后照样一大段旁白加颜文字。
 * 所以把旁白括号、颜文字、对主人的称呼从**发给模型的历史副本**里去掉。
 *
 * 注意：只改副本，不动盘上的记录。主人回头看历史，看到的还是原来的样子。
 */
function stripFlavor(text) {
  let s = String(text ?? '');
  if (!s) return s;
  // 1) 整行只是旁白：直接删掉这一行（最常见的「（歪头）」「（小声嘀咕）……」）
  s = s
    .split('\n')
    .filter((line) => !/^\s*[（(][^）)]{0,120}[）)]\s*$/.test(line))
    .join('\n');
  // 2) 行内的旁白括号（全角/半角都算）
  s = s.replace(/[（(][^（()）]{0,120}[）)]/g, ' ');
  // 3) 颜文字里的特殊符号
  s = s.replace(/[≧≦▽ω˃˂◡•｀´Дﾉ๑ฅﾟ∀ヮ゜°]/g, '');
  // 4) 波浪号连打、重复标点
  s = s.replace(/[～~]+/g, '');
  s = s.replace(/[!！?？]{2,}/g, (m) => m[0]);
  // 5) 对主人的称呼（只在句首/标点后，避免误伤正文里的名词）
  s = s.replace(/(^|[，,。！!？?\s])主人(?=[，,。！!？?\s]|$)/g, '$1');
  // 6) 收尾
  return s
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .trim();
}

/**
 * 专业模式：把发给模型的历史副本洗一遍。
 *
 * @param {Array} messages 要发给模型的数组（就地改，调用方负责传副本）
 * @returns {number} 删掉了几条（洗完变成空串的整条不要）
 */
export function purifyWire(messages) {
  if (!Array.isArray(messages)) return 0;
  let removed = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (!m || (m.role !== 'assistant' && m.role !== 'user')) continue;
    const before = String(m.content ?? '');
    if (!before) continue;
    const after = stripFlavor(before);
    if (after === before) continue;
    if (!after) {
      // 整段都是旁白/颜文字，洗完什么都不剩 —— 不发给模型
      messages.splice(i, 1);
      removed++;
      continue;
    }
    m.content = after;
  }
  return removed;
}

/**
 * 粗估 token 数。实测这个端点：纯中文约 1.45 字符/token，纯英文约 4.67。
 * 按最坏情况（1.5 字符/token）估，宁可高估也不被网关打回来。
 */
/**
 * 【估算系数：拿真实用量自己校】
 *
 * 实测过的事：这个端点报回来的 prompt_tokens，跟「字符数 ÷ 1.5」差得不少。
 * 同一份历史，估 47,439、真 76,603，差 1.61 倍；再往前更狠。
 *
 * 估少了会怎样：明明该压了，判断说「还没到」，于是接着往上下文里堆，
 * 堆到网关那边直接打回来 —— 主人看到的就是「怎么突然不回了」。
 *
 * 所以这里记一个系数：每拿到一次真实 usage，就用「真 ÷ 估」把系数往真值挪一点
 * （挪一半，别一下跳满 —— 单次用量可能含缓存、复算，不一定干净）。
 * 夹在 1~8 之间：小于 1 说明估高了，那也是毛病；大于 8 基本是数据脏了。
 */
/** 【2026-11-01 严检：校准系数必须按会话隔离】
 *
 * 原来这是一个模块级全局变量：任何一个会话（或任何一次脏 usage）都能把它带偏，
 * 然后所有会话的估算一起跟着错。上面那段注释里写的「826 万 → 24 万」暴力落底，
 * 就是别的会话把这个系数拖坏之后，本会话估算凭空虚高造成的。
 *
 * 现在按 sessionId 各存一份：(sessionId) => ratio。
 * 不传 sessionId 时退回 '_global'，跟老行为兼容（不会炸）。
 */
const _calibBySession = new Map();
const CALIB_DEFAULT = 1.6;   // 起点就用实测那个 1.61，别从 1 慢慢爬
const CALIB_MAX_SESSIONS = 200;

function _calibKey(sessionId) {
  return String(sessionId ?? '_global') || '_global';
}

function _calibGet(sessionId) {
  const k = _calibKey(sessionId);
  let v = _calibBySession.get(k);
  if (typeof v !== 'number') {
    if (_calibBySession.size >= CALIB_MAX_SESSIONS) {
      const oldest = _calibBySession.keys().next().value;
      if (oldest !== undefined) _calibBySession.delete(oldest);
    }
    v = CALIB_DEFAULT;
    _calibBySession.set(k, v);
  }
  return v;
}

function _calibSet(sessionId, v) {
  _calibBySession.set(_calibKey(sessionId), v);
}

// 老代码里还有直接读 calibRatio 的地方：这里留一个 Promise 之外的兼容视图，
// 指向默认桶，保证不出现「未定义标识符」。
let calibRatio = CALIB_DEFAULT;

/**
 * 只给了图片路径、还没读成 dataUrl 时，按多少字符估一张图。
 *
 * 为什么是 1 万：本机实测过的几张截图是 19KB~1.2MB，base64 后 26KB~1.6MB。
 * 取 1 万是个「中等偏保守」的值 —— 反正真到了 inflate 之后会按真实长度重算，
 * 这个数只在「还没读文件」的那一步用，宁高勿低。
 */
const IMAGE_ESTIMATE_CHARS = 10000;

/** 真实用量回来了：校准一下估算系数 */
export function noteRealTokens(realTokens, estimatedTokens, sessionId) {
  const real = Number(realTokens);
  const est = Number(estimatedTokens);
  if (!Number.isFinite(real) || !Number.isFinite(est) || real <= 0 || est <= 0) return;
  /**
   * 【比例离谱的时候别校】—— 2026-11-01 补
   *
   * 上面那个 1~8 的夹子是防数据脏的，但它防不住另一种情况：
   * 估算里根本漏了一整块（图片 base64 曾经就完全不在账上），于是
   * real/est 一下冲到几十上百，被夹到 8，然后「挪一半」把 calibRatio
   * 从 1.6 拖到 4.8 —— 下一次普通会话的估算就凭空虚高三倍，
   * 一压就压过头。
   *
   * 那个 826 万 → 24 万的暴力落底，很可能就是这么来的。
   *
   * 现在：ratio 超过 6 判定为「估算漏了东西」（不是真的比例大），
   * 只把系数往上限方向挪一小步就走，不参与正常校准。
   */
  const raw = real / est;
  if (raw > 6) {
    // 估算明显漏项：保守地抬高一点点，别让判断继续低估，但绝不当真值用
    _calibSet(sessionId, Math.min(8, _calibGet(sessionId) + 0.2));
    return;
  }
  const ratio = Math.min(8, Math.max(1, raw));
  const cur = _calibGet(sessionId);
  _calibSet(sessionId, cur * 0.5 + ratio * 0.5);
}

/** 现在用的系数是多少（测试/排查用） */
export function currentCalibration(sessionId) {
  return _calibGet(sessionId);
}

export function estimateTokens(messages, sessionId) {
  // 【2026-11-01 严检】必须用本会话的校准系数。原来这里读全局 calibRatio ——
  // 那个值永远停在初值 1.6，按会话隔离形同虚设。
  const calibRatio = _calibGet(sessionId);
  let total = 0;
  for (const m of messages) {
    total += PER_MESSAGE_OVERHEAD;
    /**
     * 【图片必须计入预算】—— 2026-11-01 修
     *
     * 以前这里是 filter(p => p.type === 'text')，把 image_url 段整个丢掉了，
     * 注释还写着「base64 不计入预算」。可网关那边**是算的**：inflateImages
     * 把图读成 dataUrl 塞进 content，一张 1.2MB 的截图 base64 后是 1.6MB，
     * 按 1.5 字符/token 算就是 100 万 token 上下。
     *
     * 后果是两头都错：
     *   一、带图的会话永远判「还没到线」，压都不压，一路堆到网关打回；
     *   二、真实用量回来时 real/est 被顶到 8 倍上限，把 calibRatio 钉死，
     *       反过来让**所有**会话的估算虚高、一压就压过头 ——
     *       实测见过一轮里 826 万 → 24 万这种暴力落底。
     *
     * 现在：已经是 dataUrl 的按真实 base64 长度算；只有路径的（落盘形态，
     * 还没 inflate）按保守估值算 —— 宁可高估，也别等网关打回来再傻眼。
     */
    const raw = m.content;
    let textChars = 0;
    let imageChars = 0;
    if (Array.isArray(raw)) {
      for (const p of raw) {
        if (!p) continue;
        if (typeof p.text === 'string') textChars += p.text.length;
        else if (p.type === 'image_url') {
          const url = p.image_url?.url;
          imageChars += typeof url === 'string' && url.startsWith('data:') ? url.length : IMAGE_ESTIMATE_CHARS;
        }
      }
    } else if (typeof raw === 'string') {
      textChars = raw.length;
    }
    // 落盘形态的图：只有路径、还没 inflate，按保守值记一笔
    if (Array.isArray(m._images) && m._images.length) {
      imageChars += m._images.length * IMAGE_ESTIMATE_CHARS;
    }
    if (textChars) total += Math.ceil((textChars / 1.5) * calibRatio);
    // 图片不乘 calibRatio：那个系数是拿「文字字符/token」实测校出来的，
    // 套到 base64 上会把系数带偏，反而更不准。
    if (imageChars) total += Math.ceil(imageChars / 1.5);
    if (m.tool_calls) {
      let callChars = 0;
      for (const tc of m.tool_calls) {
        const f = tc && tc.function;
        if (!f) continue;
        if (typeof f.name === 'string') callChars += f.name.length;
        if (typeof f.arguments === 'string') callChars += f.arguments.length;
      }
      if (callChars) total += Math.ceil((callChars / 1.5) * calibRatio);
    }
  }
  return total;
}

/**
 * 头部两条（system + context）永远不动。
 *
 * 【必须排除摘要】摘要也带 context:true，和上下文副本长得一样。历史里没有那条
 * 上下文的会话（老会话、回退之后、专业模式清过），摘要会落到 messages[1]，
 * 这里就会把它当头部保住 —— 结果每压一次就多出一份摘要层层堆着，越压越大，
 * 跟文件头承诺的「摘要会滚进后续摘要」正好相反。摘要可以被再折叠，不算头部。
 */
function headLength(messages) {
  let n = messages[0]?.role === 'system' ? 1 : 0;
  if (messages[n]?.context && !messages[n]?.summary) n += 1;
  return n;
}

/**
 * 【2026-12-07·当前轮硬底线】最后一条「真实主人消息」的位置（找不到则 -1）。
 *
 * 这是 Codex compact.rs 的核心保法（COMPACT_USER_MESSAGE_MAX_TOKENS）：压缩只
 * 换窗、绝不把当前轮正在进行的那段对话折掉 —— 切点最多只能落在当前轮起点，
 * 当前轮的 user 原文、assistant 的 tool_calls、tool 结果一条都不动。
 *
 * 此前 findCut / clampCut / 削尾循环只守三条（不吃头部、至少留几条、不拆工具
 * 对），唯独没守这一条：主人刚发完消息、她刚调完第一批工具、下一轮轮首就
 * 触发压缩时，切点若落在当前轮 user 之前（或削尾循环按条数 floor 一路删
 * 到只剩 8 条、而当前轮一条 user 加一次工具调用已不止一条数），当前轮的
 * user 与进行中的 tool_calls 就被整轮吞掉 —— 模型下一轮拿不到任务输入，
 * 只能空转收尾或因孤儿 tool 结果被网关 400 终止，体感就是「刚开始回答
 * 就被压缩了，消息和工具调用都吞了，自动停了」。
 *
 * 判据与 slimHistory / stripImages 同口径（compact-core.mjs 的 turnStart）：
 *  - summary 消息 = 上一段折叠的产物，它之后的第一个真实 user 才是当前轮起点；
 *  - 真实 user = role==='user' 且 !context && !_sysNote && !_internal && !summary。
 *    context:true 是人设/规矩副本与摘要，_sysNote 是一次性工作单，都不算
 *    「当前轮起点」—— 若把工作单当起点，摘要/工作单之后的真实任务正文会被
 *    误折，等于换了个入口吞消息。
 * 【诚实边界】压缩落在「两个真实 user 之间」（中间只剩 assistant/tool 的旧
 * 残片，如上一轮尾部没有图的那种）时，最后一块仍归当前轮 —— 这与 slim/
 * stripImages 的口径一致；Codex 是按预算从最新往旧保留真实 user 原文多条，
 * 我们只保最末一轮，多轮更早的真实 user 仍可进摘要，这是本轮不顺手改的。
 */
function lastRealUserIndex(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (!m) continue;
    if (m.summary) return i + 1 < messages.length ? i + 1 : i;
    if (m.role === 'user' && !m.context && !m._sysNote && !m._internal) return i;
  }
  return -1;
}

/**
 * 从尾部往前攒够 keepTokens，得到候选切点，再往前挪到安全位置。
 * 安全 = 不把 assistant(tool_calls) 和它的 tool 结果拆开。
 */
/**
 * ══ 【2026-12-04 加·这个目录原来只进不出】══
 *
 * `saveOversize` 每次截断都用 `Date.now()` 拼一个**新**文件名：
 * 不去重、不覆盖、也不管目录里已经有多少个。而清理只有一条路 ——
 * `forgetOversize`，也就是「主人主动删这个会话」时才会跑。
 *
 * 后果实测：`.state/oversize/` **4 个文件 / 10.5MB**，全部属于**还活着的**两个会话
 * （`smwcwq8lbz3ly` 3.5MB+2.2MB、`smwhl7cen31rh` 3.9MB+0.9MB）。
 * 会话正文里 **0 处**指向它们 —— 摘要（`messages[1]`，3534 字）把被截断的原消息
 * 折进去了，指针随之消失。**全库 grep 不到任何读取入口**，只有写入和一句 warn。
 *
 * 「只有写没有读」就是必然会生孤儿的形状，而且长得没上限。
 *
 * 【判据方向：宁可留，绝不误删】
 * 照 MEMORY 第 35 条（genimg / outbox 那两条）的规矩 ——
 * **反扫活会话正文收成路径集合，不在集合里才算孤儿**。
 * 不能只看「文件名里的 id 还在不在」：那份原文可能刚被写完、
 * 指针还没写进正文（中间隔着一次写盘），这时候删就是真毁数据。
 *
 * 两道闸（照 SLIM_KEEP_MAX_FILES 那套，MEMORY 第 31 条「窄的那道等于唯一决策者」）：
 *   · 条数闸 OVERSIZE_KEEP_MAX —— 一个会话最多留这么多份
 *   · 只管「已经是指针都指不到的孤儿」，还活着的指针一份都不动
 */
const OVERSIZE_KEEP_MAX = (() => {
  const v = Number(process.env.OVERSIZE_KEEP_MAX);
  return Number.isFinite(v) && v > 0 ? Math.floor(v) : 40;
})();

/** `.state/oversize/` 目录（跟 saveOversize 用同一个）。 */
function oversizeDir() {
  return join(config.dataDir, ".state", "oversize");
}

/**
 * 收掉 `oversize/` 里的孤儿原文，返回搬走了几份。
 *
 * 【为什么搬进 .trash 而不是 unlink】
 * 那是主人亲口打的那句话被截断之前的样子（`saveOversize` 上面那句注释就是为此写的）。
 * 删会话时 `forgetOversize` 也是搬不是删 —— 口径必须一致，否则「删了还能捞回来」
 * 这句话对一半的文件成立、对另一半不成立。
 *
 * @param {object[]} messages 这个会话当前的历史（用来收「还活着」的指针）
 * @param {string} sessionId
 * @returns {number} 真搬走的份数
 */
export function pruneOversizeOrphans(messages, sessionId) {
  /**
   * 【判据：`undefined` 不动手，空数组照常处理】
   *
   * 第一版写的是 `!messages.length → return 0`，结果把「这个会话没有历史」当成
   * 「情况不明、别动」—— 可**空历史恰好就是「一个指针都没有，全是孤儿」**，
   * 于是这个会话的原文永远收不掉。门禁 ② 当场抓出来（8 份一份没搬）。
   *
   * 区别对待：`messages` 是 `undefined`/`null` 说明调用点传错了参数，**这时绝不动手**
   * （宁可留）；是空数组说明「确定没有指针」，照常回收。
   */
  if (messages === undefined || messages === null) return 0;
  if (!Array.isArray(messages)) return 0;
  const sid0 = String(sessionId || "");
  if (!sid0) return 0;                       // 空 id 会被洗成 'unknown'，那是所有会话共用的名字
  let dir = "";
  try { dir = oversizeDir(); if (!existsSync(dir)) return 0; } catch { return 0; }

  /* ① 反扫：这个会话正文里还挂着哪些 oversize 路径 */
  const alive = new Set();
  const sid = sid0.replace(/[^\w-]/g, "_");
  for (const m of messages) {
    const texts = [];
    if (m && typeof m.content === "string") texts.push(m.content);
    /* tool_calls 参数里也可能挂着路径（瘦身那条分支写过） */
    if (m && Array.isArray(m.tool_calls)) {
      for (const tc of m.tool_calls) {
        if (tc && tc.function && typeof tc.function.arguments === "string") texts.push(tc.function.arguments);
      }
    }
    for (const t of texts) {
      let at = t.indexOf("oversize");
      while (at >= 0) {
        const name = t.slice(at + 9).split(/[\s】"'`,;]/)[0].replace(/^[\\/]+/, "");
        if (name.endsWith(".txt")) alive.add(name);
        at = t.indexOf("oversize", at + 9);
      }
    }
  }

  /* ② 这个会话名下的文件，按时间戳从新到旧 */
  let names = [];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith(".txt") && n.startsWith(sid + "-"));
  } catch { return 0; }
  if (!names.length) return 0;

  const stampOf = (n) => {
    const m = /-(\d{10,})\.txt$/.exec(n);
    return m ? Number(m[1]) : 0;
  };
  /* 认不出时间戳的不参与回收（同 pruneSlimDir 那段：「一颗老鼠屎坏一锅粥」的反面） */
  const known = names.filter((n) => stampOf(n) > 0).sort((a, b) => stampOf(b) - stampOf(a));
  const orphans = known.filter((n) => !alive.has(n));

  /* ③ 只在「孤儿超过上限」时动手，而且只动手最老的那些。
   * 保留量 = max(上限, 还活着的份数) —— 不能因为孤儿清完了把活着的顶掉。 */
  const keepOrphans = Math.max(0, OVERSIZE_KEEP_MAX - alive.size);
  if (orphans.length <= keepOrphans) return 0;
  const drop = orphans.slice(keepOrphans);      // 新的在前 → 尾巴是最老的

  let moved = 0;
  let bad = 0;
  for (const name of drop) {
    try {
      const trash = join(dir, ".trash");
      mkdirSync(trash, { recursive: true });
      renameSync(join(dir, name), join(trash, name));
      /* 复核：本机 rename 可能是 shim（第 6 条） */
      if (existsSync(join(dir, name))) bad += 1;
      else moved += 1;
    } catch { bad += 1; }
  }
  /* 不许静默（第 5 条）：搬失败要看得出来 */
  if (bad) {
    try { console.warn("[compress] oversize 有 " + bad + " 份孤儿没搬走（会话 " + sid0 + "）"); } catch {}
  }
  return moved;
}

/**
 * 把被截断的原文写到 .state/oversize/ 下，返回路径（存不了就返回空串）。
 * 为什么不直接删：主人亲手打的那句话可能几万字，丢了就真找不回来了。
 */
function saveOversize(sessionId, index, text) {
  const dir = oversizeDir();
  mkdirSync(dir, { recursive: true });
  const sid = String(sessionId || "unknown").replace(/[^\w-]/g, "_");
  const file = join(dir, sid + "-" + index + "-" + Date.now() + ".txt");
  writeFileSync(file, text, "utf8");
  return file;
}

/**
 * ══ 【2026-12-04 加·第七种存储形态：`<id>-<序号>-<时间戳>.txt`】══
 *
 * `saveOversize` 把被截断的原文写到 `.state/oversize/` 下，文件名是
 *     `<会话id>-<消息序号>-<毫秒时间戳>.txt`
 * 这是「id 当**前缀**、后面跟**两段**可变后缀」—— 比 sessions/ 那种
 * 「id + 一个点 + 长串」还多一层，而且**全库从来没有一行清理代码**。
 *
 * 实测这台机器：`.state/oversize/` **4 个文件 / 10.5MB**，
 * 其中 7.6MB 属于已经被压缩过好几轮的老会话。这个目录**没有任何上限**
 * （不像 slim 有条数硬闸、plan 的 _history 有 100 份上限）。
 *
 * 【为什么不直接删，而是搬进 .trash】
 * 这里的原文是「主人亲手打的那句话被截断之前的样子，丢了就真找不回来了」
 * （`saveOversize` 上面那句注释就是为这个写的）。删会话时连它一起抹掉，
 * 等于把「主人想找回自己那句话」的最后一条路也断了 —— 所以照 sessions/ 的规矩，
 * **搬进 .trash，不 unlink**。
 *
 * @returns {boolean} 都搬走了（或本来就没有）返回 true
 */
export function forgetOversize(sessionId) {
  const sid0 = String(sessionId || "");
  if (!sid0) return false;                  // 空 id 会被洗成 'unknown'，那是所有会话共用的名字
  const dir = join(config.dataDir, ".state", "oversize");
  const trash = join(dir, ".trash");
  /* 用**跟 saveOversize 完全同一套**清洗规则，否则会拼出对不上的前缀 */
  const sid = sid0.replace(/[^\w-]/g, "_");
  const prefix = sid + "-";
  let names = [];
  try {
    if (!existsSync(dir)) return true;       // 目录都没有 = 本来就没东西
    names = readdirSync(dir);
  } catch {
    return false;
  }
  let moved = 0;
  let bad = 0;
  for (const name of names) {
    if (name === ".trash" || !name.endsWith(".txt")) continue;
    /* 【边界】不许用 includes(sid)：短 id 会误伤 id 里含该片段的别的会话。
     * 前缀必须是「清洗后的 id + 连字符」，而 saveOversize 拼的正是这个。 */
    if (!name.startsWith(prefix)) continue;
    try {
      mkdirSync(trash, { recursive: true });
      renameSync(join(dir, name), join(trash, name));
      if (existsSync(join(dir, name))) bad += 1;   // 复核：本机 rename 可能是 shim
      else moved += 1;
    } catch {
      bad += 1;
    }
  }
  /* 不许静默：搬失败要看得出来（第 5 条）。没东西可搬 ≠ 搬失败。 */
  if (bad) {
    try {
      console.warn('[session-forget] oversize 有 ' + bad + ' 个没搬走（会话 ' + sid0 + '）');
    } catch {}
    return false;
  }
  return true;
}

/* 【#825 C 线·② 切点工具组与 _sysNote 自防护】
 * _sysNote（role:user 且 _sysNote:true）是跟随前一工具组的附属块，不是真实主人插话。
 * 安全切点 c（折 [0,c)、留 [c,n)）必须同时满足：
 *   1) c 左侧的每个 assistant(tool_calls) 的所有 tool 响应也都在 c 左侧；
 *   2) c 不落在 tool 上、不紧跟在 assistant(tool_calls) 后；
 *   3) c 不把紧跟工具组的连续 _sysNote 切给尾巴（注记跟随其工具组一起折/留）；
 *   4) c 不落在一串 _sysNote 与紧随其后的 tool 之间。
 * openToolBefore 预计算每条位置左侧尚未闭合的 tool 调用数，使检查 O(1)。 */
function isSysNoteMsg(m) { return !!(m && m.role === 'user' && m._sysNote === true); }
function hasToolCalls(m) { return !!(m && m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length); }
function openToolBefore(messages) {
  const n = messages.length;
  const arr = new Array(n + 1).fill(0);
  const ids = new Set();
  let unnamed = 0;
  for (let i = 0; i < n; i++) {
    arr[i] = ids.size + unnamed;
    const m = messages[i];
    if (hasToolCalls(m)) {
      ids.clear(); unnamed = 0;
      for (const tc of m.tool_calls) {
        if (tc && tc.id) ids.add(String(tc.id));
        else unnamed++;
      }
    } else if (m && m.role === 'tool') {
      const id = m.tool_call_id != null ? String(m.tool_call_id) : '';
      if (id && ids.has(id)) ids.delete(id);
      else if (!id && unnamed > 0) unnamed--;
      else if (!id && ids.size > 0) ids.delete(ids.keys().next().value);
    } else if (isSysNoteMsg(m)) {
      /* 附属注记透明：既不让工具组提前闭合，也不劈开未齐批次 */
    } else {
      ids.clear(); unnamed = 0;
    }
  }
  arr[n] = ids.size + unnamed;
  return arr;
}
function splitsToolGroupAt(messages, c, openBefore = null) {
  if (!Array.isArray(messages) || c <= 0 || c >= messages.length) return true;
  const at = messages[c];
  const prev = messages[c - 1];
  if (!at || !prev) return true;
  if (at.role === 'tool' || hasToolCalls(prev)) return true;
  const ob = openBefore || openToolBefore(messages);
  if (ob[c] > 0) return true;
  if (isSysNoteMsg(at)) {
    let j = c - 1;
    while (j >= 0 && isSysNoteMsg(messages[j])) j--;
    if (j >= 0 && (messages[j]?.role === 'tool' || hasToolCalls(messages[j]))) return true;
  }
  return false;
}

function findCut(messages, start, keepTokens, sessionId, notBefore = -1) {
  // 至少留最后一个来回：keepTokens 再小也不能把尾巴删空。
  const compressible = Math.max(1, messages.length - start);
  // 【1.1.111·当前轮硬底线】切点不得越过 notBefore（当前轮最后一条真实 user 下标）。
  const floorIdx = Math.max(start, Math.min(notBefore >= 0 ? notBefore : start, messages.length - 1));
  const floor = Math.max(1, Math.min(4, compressible - 1 || 1));
  const openBefore = openToolBefore(messages);
  let acc = 0;
  let cut = messages.length;
  let taken = 0;
  for (let i = messages.length - 1; i >= floorIdx; i--) {
    if (acc >= keepTokens && taken >= floor) break;
    acc += estimateTokens([messages[i]], sessionId);
    cut = i;
    taken++;
  }
  while (cut > floorIdx && splitsToolGroupAt(messages, cut, openBefore)) cut--;
  // 【#825 ① 轮首降级切点】预算攒不够（cut 退到 floorIdx）时，只要 floorIdx>start
  // 且切点两侧工具组完整、_sysNote 不被劈开，就允许折 floorIdx 之前的全部旧历史、
  // 保留当前轮 user 段。真无可折（floorIdx<=start 或轮首边界本身会劈开跨线工具组）
  // 才返回 -1（上层报 nothing-safe-to-drop）。
  if (cut >= floorIdx && cut > start && !splitsToolGroupAt(messages, cut, openBefore)) {
    return cut;
  }
  return -1;
}

const SUMMARY_SYSTEM = `你是一个对话压缩器，不是助手，也不是顾问。
你收到的是一段已经发生的旧对话，你要把它压成一份事实清单，交给后面接手的人看。
你不是对话的一方，没有人会回答你的问题；你输出的是档案，不是回复。

输出格式（机器解析，格式不对整段作废）：
只用下面这五个标签开头，每个标签单独占一行，格式固定为「标签: 内容」。
每个标签下最多 5 行，每行以「- 」开头。（「主人原话」那一节可以到 8 行）

主人原话:
- （主人自己说的话，**逐条照抄原话**，一条一行；他改口/纠正过的地方一定要留）
主人要什么:
- （这段对话里主人提出的要求，一条一行）
已经做完:
- （已经落地的改动：文件路径、函数名、commit 号、数字，原样抄）
还没做完:
- （还没做的、卡住的、失败的事）
关键约束:
- （踩过的坑、必须遵守的规矩、环境限制）

「主人原话」这一节单独说清，它跟别的四节规矩不一样：
- 这里是**抄**，不是概括。主人怎么写你就怎么留，标点、数字、语气词都别改。
- 尤其不许漏：他说的「不许」「必须」「只能」「一个字都不许改」这类硬话；
  他纠正你的地方（「不是这个意思，我是说……」）；他给的数（端口、行数、字数、时间）。
- 他连发几句短话就逐条列，别合成一句。
- 单条太长的（贴了一大段日志/报错/文件内容），留开头 100 字 + 结尾 100 字，
  中间用「……（中间省略）」代替，但**他到底要求你干什么必须原样留在句子里**。
- 已经压成概括写进「主人要什么」了，就不要在「主人原话」里重复一遍自己的概括 ——
  这一节只放原文。

硬性要求：
- 只写对话里能确认的事实。数字、路径、文件名、接口名、变量名原样保留，不许改写。
- 这段对话很可能又长又重复（同一句话来回说几十遍）。删掉重复，只写事实一次。
- 对话质量差、内容机械重复、双方在空转 —— 这些都不用评价，也不用记录。
  这不是你的职责；你只负责把「要什么/做了什么/没做什么/约束」提取出来。
- 尽量短。够后面接着干就行。

下面是错误示范和正确示范，照着正确的那个写。

【错误示范 —— 这就是在当顾问，绝对不要这样写】
这批对话在重复同一个循环，主人每轮都提同样几个问题。
要么是记录漏了一轮，要么是修好的问题又复现了。你希望我按哪种情况查？
要查 logs 还是直接看 server.mjs 的 /api/interject 那段？
还有一点值得注意：单位是毫秒，45 秒应该是 45000，别误写成 150。

【正确示范 —— 就写这样】
主人原话:
- 插话之后她不接着答，非要我再发一句才动。
- 别改那套单元，我要的是插话这条链路。
- 45 秒那条也要一起修，别只修一半。
主人要什么:
- 修好插话后她不接着答的问题。
已经做完:
- src/server.mjs 的 /api/interject：主轮 reg 改用真 done promise，finally 里 resolveDone。
- src/sessions-core.mjs 的 saveSession 合流时排除 system 和 context。
- commit 15a8b8e，4 个文件 269 增 30 删。
还没做完:
- 推 GitHub 失败：直连超时，代理 8146 没监听，token 401。
关键约束:
- src/server.mjs 与 agent.mjs 是 CRLF，改写必须按行 splice，不能全局替换换行。
- 摘要失败不能连累整轮，超时只砍摘要自己。`;

/** 摘要允许的五个标签（清洗时只认这几个）。
 *
 * 【2026-11-17 加·主人原话】
 * 比过 WorkBuddy / Claude Code 的压缩结构：它们都单列一节「All user messages」
 * 逐条保留原话，只有我们这版是「压成概括」。代价是实打实的 ——
 * 主人说的「一字不改」「全部完整复制」这种约束，概括两下就磨没了，
 * 后面接手的人只能猜他真正要什么。
 * 所以加第五个标签，把主人的话原文抄下来（限长，见 SUMMARY_USER_LINE_MAX）。 */
const SUMMARY_TAGS = ['主人原话', '主人要什么', '已经做完', '还没做完', '关键约束'];

/** 「主人原话」那一节单条最多留多少字，整节最多留多少字。
 *
 * 为什么还要限：主人可能贴一大段日志/报错当消息，整段抄进来会挤掉别的段落。
 * 单条 300 / 整节 1800 是照着「一般一句话 20~80 字」倒推的：
 * 够放二三十句关键交代，又不至于把摘要变成文档。 */
const SUMMARY_USER_LINE_MAX = 300;
const SUMMARY_USER_TOTAL_MAX = 1800;


/**
 * 摘要请求自己的超时（毫秒）。
 *
 * 【为什么从 45 秒放宽到 150 秒】
 * 上下文涨到十几万 token 时，摘要要读两万多字符的旧对话再写一段出来，
 * 45 秒根本不够 —— 一到点就被 abort，报 This operation was aborted，
 * 然后整轮跟着断，主人看着就是「一压缩就失忆」。
 * 宁可在这一步多等，也不能因为摘要没写完就把整轮回复扔掉。
 */
/**
 * 【摘要至少要多长才算数】**2026-11 加**
 *
 * 0 = 关掉这道闸（环境变量 COMPRESS_MIN_SUMMARY_CHARS=0）。
 * 默认 80：实测正常摘要（四标签、每个一两行）实体字数都在 250~1200 之间，
 * 80 这条线只挡「一句话」「占位符」「【桩】摘要」这类，不会误杀真摘要。
 * 设成 0 就退回老行为（只看非空），留给「我就是想压、短点也行」的场合。
 */
const SUMMARY_MIN_CHARS = (() => {
  const raw = process.env.COMPRESS_MIN_SUMMARY_CHARS;
  if (raw === undefined || raw === "") return 80;
  const v = Number(raw);
  return Number.isFinite(v) && v >= 0 ? Math.floor(v) : 80;
})();
const SUMMARY_TIMEOUT_MS = 150000;

/** 摘要最多喂进去多少字符：太长的话既不省钱也容易超时。 */
const SUMMARY_INPUT_MAX = 24000;

/**
 * 把「要归档的旧对话」和「这次要做什么」排成一份请求体。
 *
 * 【为什么材料在前、指令在后】—— 2026-10-30 实测
 *
 * 以前是「system=你是这段对话里的那个人，user=对话原文」。
 * 结果 deepseek 看到一大段有来有回、还带着自己语气和旁白的对话，
 * 直接接着聊：回一段「主人，我先跟你说清楚」「要哪个？」，一个标签都不给。
 * 换 pro 也一样 —— 不是模型笨，是位置放错了：
 * 原文在 user 里 = 那是「刚发生的事」，模型的第一反应就是回应它。
 *
 * 实测把这堆原文挪到 user 开头、指令跟在后面（「↑以上就是这次要归档的旧对话」），
 * 同一段素材、同一个模型，四个标签一次全中，事实抄得准。
 *
 * @param {string} inputText renderForSummary 的产物
 * @returns {string}
 */
/** 【2026-10-31 已删除 fallbackSummary】程序自己拼摘要这条路也砍了。 */

function frameSummaryInput(inputText) {
  return [
    String(inputText ?? ''),
    '',
    '↑ 以上就是要归档的旧对话。它已经结束了，不需要回应，也不要接话。',
    '现在把它压成档案，只输出这五个标题，每个标题下面用「- 」列事实：',
    '主人原话:',
    '主人要什么:',
    '已经做完:',
    '还没做完:',
    '关键约束:',
    '（「主人原话」那一节是**照抄**主人的话，不是概括；他说的「不许」「必须」「只能」和给过的数字一个都别漏。）',
    '不要说话、不要提问、不要旁白、不要称呼、不要建议。',
  ].join('\n');
}

/**
 * 工具结果留多长。
 *
 * 原来写死 1200。实测下来这是压缩里最伤的一处：真实会话里工具结果占全部上下文的
 * 53%（1477 条消息、529,785 字符，正文只占 9%），单条最大 11242 字符。而报错原文、
 * 测试输出、文件内容的关键往往就在尾巴上——1200 字正好砍在中间，摘要那头只能瞎编。
 *
 * 改成「掐头不掐尾」：超长就留前 40% + 后 60%，中间用省略号标出来。
 * 报错通常在尾，文件开头通常是套话，两头都要看到才判断得准。
 */
const TOOL_RESULT_CHARS = 3000;

function clipToolResult(s) {
  const t = String(s ?? '');
  if (t.length <= TOOL_RESULT_CHARS) return t;
  const head = Math.floor(TOOL_RESULT_CHARS * 0.4);
  const tail = TOOL_RESULT_CHARS - head;
  return `${t.slice(0, head)}\n…（中间省略 ${t.length - TOOL_RESULT_CHARS} 字）…\n${t.slice(-tail)}`;
}

function renderForSummary(messages) {
  const lines = [];
  for (const m of messages) {
    /**
     * 【2026-11-28 修·上下文消息不许当成「主人说的话」喂给摘要模型（第十三处）】
     *
     * 下面那个 `[主人]` 标签挂在「所有 role 不是 tool / assistant 的消息」上 ——
     * 而 `context: true` 的消息正是 role:'user'。于是**整份人设 + 记忆本 + 清单进度
     * + 现在几点**全被当成主人说的话喂进摘要模型。
     *
     * 这不是理论风险，2026-10-27 就出过一次真事故：真会话里躺着一条 21935 字的
     * 「摘要」，打开一看是整段系统提示词 + 整本记忆本子，一个字没摘 ——
     * 模型只会照抄。抄出来的东西带着 summary:true 留在历史里，下次压缩再当素材
     * 喂回去，**每轮滚一圈越滚越厚**。
     *
     * 当时补的护栏是「正文里出现『设定 / 记忆本子』的标志行就切掉」，
     * 靠三个硬编码标记（`\n下面是本次对话的设定与规则` / `\n【这个会话的记忆本子】` /
     * `\n# 会话记忆`）。**那些标记是旧文案**：本轮把子Agent 和群聊的人设搬进 user 之后，
     * 开头变成了「（下面这段是设定和规矩…）」和「【本轮身份锚】」，一个都匹配不上 ——
     * 护栏静默失效，事故原样复发。
     *
     * 所以改成**结构判据**：`m.context === true` 就是程序生成的非对话内容，
     * 一律不进摘要素材。摘要（`summary: true`）是例外，它本来就要参与（见
     * `isOldSummary` 那条分支）—— 但它是压缩的产物，不是这一轮的对话。
     *
     * 判据取 `context === true` 而不是文案：文案会改，这个标记不会。
     */
    /**
     * 【2026-12-06 改·`_sysNote` 要能像上下文一样被折进来】
     *
     * 主人要求：「AI 能看到的系统提示、系统提醒要像上下文一样可以落盘，
     * 但也要像上下文一样可被压缩」。
     *
     * 上面那条 `context === true` 的排除，本意是挡「人设 / 规矩 / 前情」这类
     * **每轮重算的框架**（它们下一轮会自己重新拼一份，折进摘要纯属重复记账）。
     * 但 `_sysNote` 是另一回事：它是一次性发生过的事实（「重启了」「程序提示：
     * 清单还剩 3 步」「网关抖动，正在重试」），下一轮不会重算出来 ——
     * 不折进摘要就真的丢了。
     *
     * 所以给它开一条单独的口子：**允许进素材**，但标签要跟主人分开，
     * 不能让它冒充「主人说的话」（那正是下面这段护栏当年要挡的事故）。
     */
    if (m.context === true && !m[SUMMARY_FLAG] && m._sysNote !== true) continue;
    /**
     * 【system 也不进素材】—— 同一条道理的另外半边
     *
     * 上面拦的是 `context: true`，但 `role: 'system'` 也是程序给的规矩，
     * 不是主人说的话。实测：喂一条 `role:'system'` 进这个函数，
     * 产物是 `[主人] <整段 system 正文>` —— 整份人设被当成主人讲的。
     *
     * 主路压缩前一般已经剥了 system，所以这条不是每天都踩；但
     * `renderForSummary` 是导出给验收脚本用的，谁都能直接喂进来。
     * 挡在函数自己这一层，比指望每个调用方都先剥干净可靠。
     */
    if (m.role === 'system') continue;
    if (m.role === 'tool') {
      lines.push(`[工具结果] ${clipToolResult(m.content)}`);
      continue;
    }
    if (m.role === 'assistant') {
      const calls = (m.tool_calls ?? []).map(
        (tc) => `${tc.function?.name}(${String(tc.function?.arguments ?? '').slice(0, 300)})`,
      );
      const text = String(m.content ?? '').trim();
      if (text) lines.push(`[小鱼] ${text.slice(0, 2000)}`);
      if (calls.length) lines.push(`[调用] ${calls.join(' ')}`);
      continue;
    }
    const isOldSummary = !!m[SUMMARY_FLAG];
    /* 【2026-12-06】系统提示给一个自己的标签。
     * 以前这里只有「[早期摘要] / [主人]」两种，`_sysNote` 一旦放进来就会挂上
     * 「[主人]」—— 摘要模型看到的就是「主人告诉我：程序提示清单还剩 3 步」。
     * 这正是 2026-10-27 那次事故的同一种形状（整份设定被当成主人讲的）。
     * 判据用标记，不用文案。 */
    const isSysNote = m._sysNote === true;
    const tag = isOldSummary ? '[早期摘要]' : (isSysNote ? '[系统提示]' : '[主人]');
    const body = Array.isArray(m.content)
      ? m.content.filter((p) => p && p.type === 'text').map((p) => p.text).join('\n')
      : m.content;
    /**
     * 【别再让摘要吃摘要，也别让它吃设定】
     *
     * 2026-10-27 补，起因是真会话里躺着一条 21935 字的「摘要」——
     * 打开一看，里面是整段系统提示词 + 整本记忆本子，一个字没摘。
     * 怎么来的：那一轮把 system 和 context 一起喂给了摘要模型，模型只会照抄；
     * 抄出来的东西又带着 summary:true 留在历史里，下次压缩再当素材喂进去 ——
     * 每轮滚一圈，越滚越厚。
     *
     * 两条护栏：
     *   1. 旧摘要只喂前 1200 字（它本来就是压缩过的，再翻馅没意义）；
     *   2. 正文里出现「设定 / 记忆本子」的标志行就切掉 ——
     *      那不是对话内容，是被误当素材抄进来的。
     */
    let one = String(body ?? '');
    for (const mark of ['\n下面是本次对话的设定与规则', '\n【这个会话的记忆本子】', '\n【会话记忆本】', '\n# 会话记忆', '\n【工作本】', '\n# 工作本', '\n【记忆本】']) {
      const at = one.indexOf(mark);
      if (at > 0) one = one.slice(0, at);
    }
    if (isOldSummary) {
      // 3. 开头就是系统提示词 / 设定块 —— 说明这条摘要是把设定照抄进来的，整条作废
      const head = one.slice(0, 200);
      if (/下面是本次对话的设定与规则/.test(head) || /【PERSONA_LOAD】/.test(head) || /【你在哪儿】/.test(head)) {
        continue;
      }
    }
    const capChars = isOldSummary ? 1200 : 4000;
    lines.push(`${tag} ${one.slice(0, capChars)}`);
  }
  /**
   * 整体超长怎么办。
   *
   * 原来是从开头一刀切：「（更早的部分太长，已裁剪）」+ 保留最后 24000 字。
   * 问题是每条正文先被 capChars 卡在 4000 字，所以一刀切掉的往往是**整条整条的消息**，
   * 一段几十轮的历史可能前头二十轮一个字都没进稿，摘要那头就等于没看过。
   *
   * 现在分两步，先软的再硬的：
   *   ① 每条按同一比例压短（人人有份，保留开头），塞得进去就完事；
   *   ② 压到下限还塞不进，才丢最旧的几条，并把丢了多少条写在稿子开头。
   */
  const MIN_LINE = 80;
  let text = lines.join('\n');
  /**
   * 【2026-11-17 改·主人原话在采样时享优先权】
   *
   * 原来的「人均额度」是一视同仁：每条按同一比例压短。可主人说的话字数少、
   * 信息密度高（「不许」「必须」「只能」「一个字都不许改」全在里面），
   * 按比例一压，恰恰是这些硬话先被砍成半句。
   *
   * 现在分两档：带 `[主人] ` 前缀的行先保住（单条最多 SUMMARY_USER_LINE_MAX，
   * 合计不超过预算的 60%），剩下的额度再平摊给工具流水和正文。
   * 这样「压完还记得主人到底要什么」这件事才有原料。
   */
  const isUserLine = (l) => l.startsWith('[主人] ');
  if (text.length > SUMMARY_INPUT_MAX) {
    const budget = SUMMARY_INPUT_MAX - 60; // 给开头那行提示留位置
    const userIdx = [];
    for (let i = 0; i < lines.length; i++) if (isUserLine(lines[i])) userIdx.push(i);

    /* ① 先保主人原话：单条上限 + 整节上限都卡住 */
    let userLen = 0;
    if (userIdx.length) {
      const totalCap = Math.min(SUMMARY_USER_TOTAL_MAX, Math.floor(budget * 0.6));
      for (const i of userIdx) {
        if (lines[i].length > SUMMARY_USER_LINE_MAX) {
          lines[i] = lines[i].slice(0, SUMMARY_USER_LINE_MAX) + '…';
        }
      }
      userLen = userIdx.reduce((s, i) => s + lines[i].length + 1, 0);
      if (userLen > totalCap) {
        const per = Math.max(120, Math.floor(totalCap / userIdx.length));
        for (const i of userIdx) {
          if (lines[i].length > per) lines[i] = lines[i].slice(0, per) + '…';
        }
        userLen = userIdx.reduce((s, i) => s + lines[i].length + 1, 0);
      }
    }

    /* ② 剩下的额度平摊给别的行（人均额度，人人有份，保留开头） */
    const otherCount = Math.max(1, lines.length - userIdx.length);
    const room = Math.max(MIN_LINE, Math.floor((budget - userLen) / otherCount));
    for (let i = 0; i < lines.length; i++) {
      if (isUserLine(lines[i])) continue;
      if (lines[i].length > room) lines[i] = lines[i].slice(0, room) + '…';
    }
    text = lines.join('\n');
  }
  if (text.length > SUMMARY_INPUT_MAX) {
    // ③ 还塞不进：从最旧的开始丢，直到塞得下
    const total = lines.length;
    let at = 0;
    while (at < total - 1 && lines.slice(at).join('\n').length + 60 > SUMMARY_INPUT_MAX) at++;
    const note = `（前面还有 ${at} 条没进这份稿子，原文都在 folded 存档里）`;
    text = note + '\n' + lines.slice(at).join('\n');
  }
  return text;
}

/**
 * 只给验收脚本用：把内部函数掏出来测。
 * 前缀用 __for_test，正式代码里没人调，别在这上面搭业务。
 */
export const __for_test = {
  renderForSummary,
  clipToolResult,
  TOOL_RESULT_CHARS,
};

/**
 * 压缩历史。就地改 messages，返回一份压缩前后统计。
 *
 * 判定线**就是** limit 本身：设置里填多少，涨到多少就压，不打折。
 * （以前是 limit * triggerRatio，默认 0.8 —— 填 64000 实际 51200 就动手，
 *   主人填的数字和真实行为对不上，容易误判。现在填多少就是多少。）
 *
 * 压完之后还要保证真的落到 limit 以内：摘要那条消息本身也占 token，
 * 所以先算好摘要的开销再从尾部预算里扣掉，扣完还不够就把尾巴再裁短。
 *
 * @param {object} opts
 * @param {Array} opts.messages
 * @param {number} [opts.limit] 上下文上限，默认 config.contextLimit；非有限值 = 关闭
 * @param {number} [opts.triggerRatio] 兼容旧参数，只允许 1（或省略）
 * @param {number} [opts.keepTokens] 压缩后原样保留的尾部 token 预算
 * @param {AbortSignal} [opts.signal]
 * @param {string} [opts.model] 当前会话用的模型名 —— 自动档要按它的窗口算水位
 * @returns {Promise<{compressed:boolean, before:number, after:number, limit?:number, trigger?:number, removed?:number, kept?:number, reason?:string, error?:string}>}
 */
/**
 * 【2026-11-05 加】这份压缩记忆是不是给「这一段」写的？
 *
 * note 里本来就带着段号（`【压缩记忆·seg-12-3fa9c1】`），可以前程序只看
 * 「有没有、够不够长」，从不看这个号是不是这一段的 —— 第一次压完之后，
 * 本子里那份 note 就永久留着，以后每次涨到 80% 都拿它替换**新的一段**原文，
 * 四道闸门还全过（长度够、不脏、不短），上下文悄悄变错。
 *
 * 现在比对：
 *   · 号对得上 → 用；
 *   · 号对不上 → 当没写（这一轮不压，下一轮会重新递工作单）；
 *   · note 里一个号都没有（老格式）→ 放行一次，靠长度闸兜底，不至于把老会话卡死。
 */
function __segMatch(note, messages, sessionId) {
  try {
    const got = /【压缩记忆[^】]*?(seg-\d+-[0-9a-f]{6,})/.exec(String(note || ''));
    if (!got || !got[1]) return true;
    const want = currentSegId(messages, sessionId);
    if (!want) return true;
    if (got[1] === want) return true;
    console.warn('[compress] 这份压缩记忆是给 ' + got[1] + ' 写的，不是这一段（' + want
      + '）—— 这一轮不压，等重写');
    return false;
  } catch {
    return true;
  }
}

/**
 * 【2026-11-27 恢复·触发线 = cap - 输出预留 - 头顶余量（C-1 判据收敛第二半）】
 *
 * 以前显式档是 `trigger = Math.floor(cap)` —— 把「窗口上限」当成「能用到这儿」，
 * 可请求本身还要给输出留空间（各家 max_tokens 占窗口），还要给折叠/摘要留头顶余量。
 * 结果就是「填 200000 却在 200000 才压」= 压的时候已经晚了，上游直接 400。
 *
 * 现在两处显式档都走同一个纯函数，门禁直接枚举边界：
 *   · 默认预留 8192（没声明 max_tokens 时用它）；
 *   · 默认头顶余量 32768；
 *   · 地板 2000（cap 很小时不许算出负数）。
 * 自动档的 comfortable 分支**故意**还是 `Math.floor(cap)`（等价于「别压」），
 * 那处跟 headroom 无关，扣了反而改变自动档行为。
 */
const RESERVED_COMPLETION_DEFAULT = 8192;
const HEADROOM_TOKENS = 32768;
const TRIGGER_FLOOR = 2000;

/**
 * 这一轮该给输出预留多少 token。
 * 声明了就按声明的（字符串数字也认 —— 网关常给串）；没声明/非法就回默认 8192。
 */
export function resolveReservedCompletion(maxTokens) {
  const v = Number(maxTokens);
  return Number.isFinite(v) && v > 0 ? Math.floor(v) : RESERVED_COMPLETION_DEFAULT;
}

/**
 * 触发线：cap - 输出预留 - 头顶余量，落到 2000 地板。
 * 纯函数、无副作用 —— 门禁可以直接枚举边界值。
 */
export function computeTrigger(cap, reservedCompletion = RESERVED_COMPLETION_DEFAULT, headroom = HEADROOM_TOKENS) {
  const c = Number(cap);
  const r = Number(reservedCompletion);
  const h = Number(headroom);
  const room = (Number.isFinite(c) ? c : 0)
    - (Number.isFinite(r) ? r : RESERVED_COMPLETION_DEFAULT)
    - (Number.isFinite(h) ? h : HEADROOM_TOKENS);
  return Math.max(TRIGGER_FLOOR, Math.floor(room));
}
export async function compressHistory({
  messages,
  // 默认取「设置面板里填的那个阈值」，没填才回落到 .env 的 CONTEXT_LIMIT。
  // 填 0（自动档）时，这里按 model 的窗口算出真实水位。
  limit,
  // 保留为兼容老调用方：填多少压多少，所以触发线就是 limit（1.0），
  // 任何小于 1 的值都会让「填的数字」变成假的，直接忽略。
  triggerRatio = 1,
  // 会话 id：自动档在「拿不准」地带要问小鲸，冷却按会话算
  sessionId = '',
  // 尾部预算：优先用显式的 token 数，其次 config.contextKeepTokens，
  // 最后才回落到「limit 的几成」（老配置）。
  keepTokens,
  signal,
  model = '',
  /**
   * 这一轮「我亲手写的压缩记忆」。
   * 主人原话：「我要求压缩是当前会话的 ai 自己手动压缩（决定哪些该删、
   * 哪些留一句话就够），而不是外包给模型。」带了它就一定用它，不问模型。
   */
  selfNote = '',
  /** 我这一轮的清单原文（写提示段时贴给我看，别让我凭空回忆进度）。 */
  selfPlan = '',
  /** 只算「该不该压、能折多少」，不真动手 —— 用来先问我，等我写完再折。 */
  dryPlan = false,
  /**
   * 【2026-12-07 加】仍然有效的真实上下文大小（网关回执的 prompt_tokens）。
   * 只有「这条回执之后历史没被改小过」时才该传 —— 见下面 before 那段注释。
   */
  realTokens = 0,
  /** 工具 schema 固定开销：调用方传 token 数或字符数（或传 tools 数组本函数自量）。 */
  schemaTokens = 0,
  schemaChars = 0,
  tools = null,
  /** 溢出救援可选：上游明确报出的真实窗口 token 数（llm 400 救援路径也可经 cap 识别）。 */
  overflowWindow = 0,
} = {}) {
  const originalMessages = Array.isArray(messages) ? structuredClone(messages) : [];
  if (signal?.aborted) return { compressed: false, before: estimateTokens(messages, sessionId), after: estimateTokens(messages, sessionId), reason: 'aborted' };

  /* llm 溢出救援调 compressHistory 时不传 model/sessionId、只传 limit(=真窗口×0.85)。
   * 识别这条路径并解析当前生效模型名，让收缩账能落在真实 model 键上并在本函数内读账。 */
  const _isOverflowRescueCall = !String(model || '').trim() && !String(sessionId || '').trim()
    && limit !== undefined && Number.isFinite(Number(limit)) && Number(limit) > 0;
  let effModel = String(model || '').trim();
  if (!effModel) {
    try {
      const { activeEndpoint } = await import('./models.mjs');
      effModel = String(activeEndpoint()?.model || '').trim();
    } catch { effModel = ''; }
  }
  const lookupModel = effModel || model;

  // 没显式给 limit 就去设置里问（带上模型名，自动档才能算对）
  const cap = limit === undefined ? effectiveContextLimit(lookupModel) : limit;
  /**
   * 【2026-12-07 加·允许调用方给「仍然有效的真数」】
   *
   * 触发判断（autoRatioVerdict / 到线判定）用的就是这个 before。它原来是纯本地估算，
   * 而量线那边已经改用网关回执的真实 prompt_tokens —— 两边差 1.6 倍（实测），
   * 于是又回到那个老症状：量线喊「极限」，这里算出还没到线，压不动。
   *
   * 所以开放 realTokens：只在「这条回执仍然代表当前历史」时才该传（agent.mjs 会用
   * freshUsageOf 过滤，压过之后就不传了）。不传就照旧估 —— 这时候两边是同一个口径。
   *
   * 注意：这里只替换「判断用的数」，后面真正落盘算 after 的地方仍然用真实消息量，
   * 不然「压完剩多少」会凭空继承一个外部数字，越传越偏。
   */
  const _realIn = Number(realTokens);
  const _hasRealIn = Number.isFinite(_realIn) && _realIn > 0;
  const _estimatedBefore = estimateTokens(messages, sessionId);
  let before = _hasRealIn ? _realIn : _estimatedBefore;
  const beforeOrigin = before;

  /* ③ 收缩账闭环输入：历史里新出现的 _dropRetryHint（agent 断流重试临时指令）→ 记流断账；
   * llm 溢出救援（或未显式传 model/sessionId 的小 cap 救援调用）→ 记溢出收缩账。 */
  if (lookupModel && !windowIsKnown(lookupModel)) {
    let freshDrops = 0;
    for (const m of messages || []) {
      if (m && m._dropRetryHint === true && typeof m === 'object' && !_seenDropHints.has(m)) {
        _seenDropHints.add(m);
        freshDrops++;
      }
    }
    if (freshDrops > 0) {
      for (let i = 0; i < Math.min(freshDrops, 4); i++) noteStreamDropForModel(lookupModel);
    }
  }
  let _shrink = (() => { try { return windowShrinkOf(lookupModel); } catch { return null; } })();
  let _effWin = (() => { try { return effectiveWindowOf(lookupModel) || contextWindowOf(lookupModel) || 0; } catch { return contextWindowOf(lookupModel) || 0; } })();
  if (lookupModel && Number(overflowWindow) > 0) {
    try {
      noteWindowOverflowForModel(lookupModel, Number(overflowWindow), '', { reason: 'overflow-rescue' });
      _shrink = windowShrinkOf(lookupModel);
      _effWin = effectiveWindowOf(lookupModel) || _effWin;
    } catch { /* 记账失败不挡压缩 */ }
  } else if (_isOverflowRescueCall && lookupModel && _shrink === null && !windowIsKnown(lookupModel)) {
    try {
      /* 只有历史明显压不进这个救援 cap 时才把它当超窗证据（普通小上限试探不算断流） */
      if (Number(cap) < (_estimatedBefore * 0.9)) {
        const _reported = Math.max(4096, Math.round(Number(cap) / 0.85));
        noteWindowOverflowForModel(lookupModel, _reported, '', { reason: 'overflow-rescue' });
        _shrink = windowShrinkOf(lookupModel);
        _effWin = effectiveWindowOf(lookupModel) || _effWin;
      }
    } catch { /* 容忍 */ }
  }

  /* ④ schema 占比观测：不自动砍工具 schema，只把固定开销占比标清。 */
  let _schemaChars = Number(schemaChars) > 0 ? Math.floor(Number(schemaChars)) : 0;
  let _schemaTok = Number(schemaTokens) > 0 ? Math.floor(Number(schemaTokens)) : 0;
  if (Array.isArray(tools) && tools.length) {
    try {
      const txt = JSON.stringify(tools);
      if (!_schemaChars) _schemaChars = txt.length;
      if (!_schemaTok) {
        let cjk = 0, ascii = 0;
        for (const ch of txt) { if (ch.charCodeAt(0) > 0x2e7f) cjk++; else ascii++; }
        _schemaTok = Math.round(cjk + ascii / 3.5);
      }
    } catch { /* 序列化失败按已有数值 */ }
  }
  if (!_schemaTok && _schemaChars > 0) _schemaTok = Math.round(_schemaChars / 3.5);
  const _schemaRatio = before > 0 && _schemaTok > 0 ? _schemaTok / before : 0;
  const _schemaOverweight = _schemaTok > 0 && _schemaRatio >= 0.35;
  const _schemaHint = _schemaOverweight
    ? '工具定义占大头，折历史收效有限（schema 占比约 ' + (Math.round(_schemaRatio * 1000) / 10) + '%），未动任何工具定义'
    : '';
  const schemaInfo = () => ({
    schemaChars: _schemaChars,
    schemaTokens: _schemaTok,
    schemaRatio: Math.round(_schemaRatio * 10000) / 10000,
    schemaOverweight: _schemaOverweight,
    ...(_schemaOverweight ? { schemaHint: _schemaHint, hint: _schemaHint } : {}),
  });
  if (_schemaOverweight) {
    try { console.warn('[compress] ' + _schemaHint); } catch { /* 日志失败不影响压缩 */ }
  }

  if (!Number.isFinite(cap) || cap <= 0) {
    return { compressed: false, before, after: before, estBefore: _estimatedBefore, estAfter: _estimatedBefore, reason: 'disabled', ...schemaInfo() };
  }
  /**
   * 触发线。
   *
   * 人设模式：涨到水位才动手（不额外花钱）。
   * 【2026-10-28 改：专业/快速模式不再「每轮都压、压完不留摘要」】
   * 主人原话：「还有专业模式与快速模式的压缩规则改为正常的压缩规则」。
   *
   * 原来这两档是特殊待遇：不看水位每轮都压、压的时候不做摘要直接把旧对话丢掉、
   * 只留两万 token 的尾巴。当时的理由写得很足（专业模式就是不想被往事牵着走）。
   * 但代价是两个说不出口的毛病：
   *   · 每轮压一次 = 每轮白花一次摘要/裁剪，长任务里光压就压掉几十块；
   *   · 旧对话直接丢 = 丢的东西找不回来，主人回头翻记录一片空白。
   * 现在跟人设模式走同一套：到水位才压、压就写摘要、按 limit 的比例留尾巴。
   */
  const pureNow = false; // 专业模式已删除（2026-11-01 回滚），这一档恒不成立
  /**
   * 触发线。这里跟以前不一样了 —— 以前是「涨到 cap 才压」，而 cap 是窗口的 70%，
   * 遇到 100 万窗口的模型就是 70 万，历史涨到六七十万都不动，主人看到的就是
   * 「一直压不了」。
   *
   * 现在自动档改走「自适应判断」：
   *   - 历史占窗口很低（< 30%）→ 别压，宽裕着呢；
   *   - 占 30%~45% 这段拿不准 → 问小鲸拍板（带冷却，不每轮花钱）；
   *   - 占 45% 以上 → 直接压。
   *
   * 怎么区分「是不是自动档」：cap 恰好等于 autoLimitFor(model)（= 窗口 70%）时，
   * 说明是自动档算出来的；显式填了数字的人要「填多少压多少」，不许自作聪明。
   */
  let trigger;
  // 判定「压完还超没超」的基准线。不能直接用 trigger：临界带里小鲸说「压」时
  // 会把 trigger 临时置 0 让路，拿它当基准则 after(十万多) > 0 恒成立，压得再好也会
  // 被误标成 still-over-limit。所以另记一份真正的判定线。
  let judgeLine;
  /**
   * 压完之后「历史大概落到多少 token」——和 trigger 分开记。
   * trigger 回答的是「要不要压」，targetAfter 回答的是「压完留多大」。
   * 小鲸在临界带说「压」会把 trigger 设成 0（只表示允许动手），
   * 一旦拿它当落地目标，落盘前那个循环就永远不满足，一路丢到只剩 4 条。
   */
  let targetAfter = 0;
  let _autoDecision = null;
  if (pureNow && !(Math.abs(cap - Math.floor(contextWindowOf(lookupModel) * 0.7)) <= 1)) {
    /**
     * 专业模式 + 主人显式填了上限数字 → 「填多少压多少」，到线就压。
     *
     * 【2026-10-29 修：自动档被这里吃掉了】
     *
     * 上一版是无条件 `trigger = Math.floor(cap)`，可是自动档算出来的 cap
     * 也等于「窗口的 70%」（100 万窗口 → 700000）。于是专业模式下：
     *   · 三档比例判断（<30% 不压 / 30~45% 问小鲸 / >=45% 压）一次都没生效
     *   · 那次「问小鲸」也一次都没发生
     *   · 折叠索引里 8 条记录的 reason 全是 "700000" —— 就是这条死线的值
     * 可上面第 430 行的注释明明写着「没填（自动档）就走下面自动档那条比例判断」，
     * 代码和注释对不上，以注释为准修这里。
     */
    /* 显式填了数字：填多少压多少 —— 但要把「输出预留 + 头顶余量」扣掉。 */
    trigger = computeTrigger(cap, resolveReservedCompletion(process.env.MAX_OUTPUT_TOKENS));
    judgeLine = trigger;
  } else if (Math.abs(cap - Math.floor(contextWindowOf(lookupModel) * 0.7)) <= 1
    || Math.abs(cap - autoLimitFor(lookupModel)) <= 1
    || (_shrink && _effWin > 0 && Math.abs(cap - Math.max(32000, Math.floor(_effWin * 0.7))) <= Math.max(1, Math.floor(_effWin * 0.02)))) {
    // 自动档：判据统一收敛到 compactDecision（与 planTurnCompact 同一导出函数）。
    const autoVerdict = autoRatioVerdict(lookupModel, before);
    const _judgeWin = _shrink && _effWin > 0 ? _effWin : (autoVerdict.window || contextWindowOf(lookupModel));
    const _unified = autoVerdictFromCompact({ absTokens: before, window: autoVerdict.window });
    _autoDecision = compactDecision({ absTokens: before, window: _judgeWin });
    if (process.env.COMPACT_DUAL && (_unified.verdict !== autoVerdict.verdict || _autoDecision.verdict !== autoVerdict.verdict)) {
      try {
        console.warn('[compact-unify] 三态分歧：旧=' + autoVerdict.verdict + ' 新=' + _unified.verdict
          + ' 收敛=' + _autoDecision.verdict
          + '（窗口 ' + _judgeWin + '，占 ' + Math.round((_judgeWin > 0 ? before / _judgeWin : 0) * 1000) / 10 + '%）');
      } catch { /* 日志失败不影响判断 */ }
    }
    const _unifiedOn = String(process.env.COMPACT_UNIFIED ?? '') === '1';
    void _unifiedOn; // 历史开关仅保留双跑观测兼容；正式判线唯一走 _autoDecision
    const _verdict = _autoDecision.verdict;
    trigger = _autoDecision.foldTrigger;
    judgeLine = _autoDecision.judgeLine;
    targetAfter = _autoDecision.targetAfter;
    if (_verdict === 'critical') {
      // slim 档只交 L2 瘦身，L3 折叠与 planTurnCompact.shouldFold 保持一致
      trigger = _autoDecision.foldTrigger;
    } else if (_verdict === 'comfortable') {
      trigger = Math.floor(cap); // 等价于「别压」
    }
  } else {
    /* 显式填了数字：填多少压多少 —— 扣掉输出预留与头顶余量（同 pureNow 分支）。 */
    trigger = computeTrigger(cap, resolveReservedCompletion(process.env.MAX_OUTPUT_TOKENS));
    judgeLine = trigger;
  }
  const _underTrigger = (t) => _autoDecision
    ? !compactDecision({ absTokens: t, window: _autoDecision.window }).shouldFold
    : t <= trigger;
  /* dryPlan 纯探线：在触发线早退之前统一给出同判据结论，且不改动 messages（连超窗截断都不做）。 */
  if (dryPlan && !pureNow) {
    const t = before;
    const startDry = headLength(messages);
    const dryCap = (_shrink && _autoDecision && _effWin > 0) ? Math.max(8192, Math.floor(_effWin * 0.7)) : cap;
    const keepDry = resolveKeepTokens({ keepTokens, limit: dryCap, model: lookupModel });
    const turnStartDry = lastRealUserIndex(messages);
    const cutDry = findCut(messages, startDry, keepDry, sessionId, turnStartDry);
    const foldCount = Math.max(0, cutDry - startDry);
    const _judgeWinDry = _shrink && _effWin > 0 ? _effWin : (contextWindowOf(lookupModel) || 0);
    const _shouldFoldDry = foldCount > 0 && !_underTrigger(t);
    return {
      compressed: false,
      before: t,
      after: t,
      limit: dryCap,
      trigger,
      dryRun: true,
      shouldFold: _shouldFoldDry,
      tier: _autoDecision ? _autoDecision.tier : (_shouldFoldDry ? 'hard' : (_underTrigger(t) ? 'none' : 'slim')),
      needSelfCompress: _shouldFoldDry,
      foldCount,
      segId: currentSegId(messages, sessionId) || ('seg-' + (sessionId || 'x') + '-' + Date.now()),
      window: _judgeWinDry,
      effectiveWindow: _effWin || contextWindowOf(lookupModel) || 0,
      windowShrink: _shrink,
      ratio: _judgeWinDry ? t / _judgeWinDry : 0,
      kept: messages.length - (cutDry >= 0 ? cutDry : messages.length),
      start: startDry,
      cut: cutDry,
      ...schemaInfo(),
    };
  }
  // 专业模式：历史条数太少也不压（压完只剩摘要，等于开局失忆）
  const PURE_MIN_MSGS = 8;
  if (pureNow && messages.length <= PURE_MIN_MSGS) {
    return {
      compressed: false, before, after: before, limit: cap, trigger,
      reason: 'too-few-messages(' + messages.length + ')', ...schemaInfo(),
    };
  }  if (_underTrigger(before)) {
    if (process.env.COMPRESS_DEBUG) {
      console.log('[compress] 不到线：before=' + before + ' trigger=' + trigger + ' cap=' + cap + ' 条数=' + messages.length);
    }
    return {
      compressed: false, before, after: before, estBefore: _estimatedBefore, estAfter: _estimatedBefore,
      limit: cap, trigger, reason: 'under-trigger',
      effectiveWindow: _effWin || contextWindowOf(lookupModel) || 0,
      ...schemaInfo(),
    };
  }

  const start = headLength(messages);
  // 头部（system + context）本身就要占掉一块，剩下的才是能给「摘要 + 尾巴」的预算
  const headTokens = estimateTokens(messages.slice(0, start), sessionId);

  /**
   * 【头部自己就装不下：别再假装能压】
   *
   * 2026-10-27 补。真踩过：那条携带旧记忆的摘要涨到 21935 字，光「system + 它」
   * 就吃 7800 token；主人把上下文上限填成 8000，于是不管怎么压尾巴，
   * 总量永远在 11000 上下 —— 压了个寂寞，还每轮白花一次摘要请求的钱。
   *
   * 这时唯一对的做法是把话说清楚：**上限太小了，压不动**。
   * 用 reason='head-too-big' 交回去，让上层提示主人把上限调大，
   * 而不是在后台无声无息地空转。
   */
  const effCap = (_shrink && _autoDecision && _effWin > 0) ? Math.max(8192, Math.floor(_effWin * 0.7)) : cap;
  if (Number.isFinite(effCap) && effCap > 0 && headTokens >= effCap) {
    if (process.env.COMPRESS_DEBUG) {
      console.log('[compress] 头部就超窗口：headTokens=' + headTokens + ' cap=' + effCap + '（system ' + (start > 0 ? '在' : '不在') + '）');
    }
    return { compressed: false, before, after: before, limit: effCap, trigger, reason: 'head-too-big', headTokens, ...schemaInfo() };
  }

  /**
   * 摘要那条消息大约占多少 token —— 先按保守值预留，算完再按真实长度校准。
   */
  const SUMMARY_RESERVE = 600;
  /**
   * 尾巴预算的独立下限（token）。
   *
   * 尾巴不该因为主人把阈值填小就被砍光 —— 填小是「早点动手压」，
   * 不是「连最近的对话也别留」。历史上真的出现过 713 条压到 13 条。
   * 只有 cap 自己比这条线还窄时才让步（见下面 keepTarget 的算）。
   */
  const CONTEXT_KEEP_FLOOR = 6000;
  /** 压完至少留这么多条消息（不够就在日志里报出来，别再静默） */
  const MIN_KEEP_MSGS = 8;
  /**
   * 但头部吃掉窗口九成以上时，「保持 8 条」就是压不下去的唯一原因 ——
   * 那种情况下留 1 条尾巴，把总量压到线下，比留 8 条超线更好。
   */
  const hardTail = Number.isFinite(effCap) && effCap > 0 && headTokens > effCap * 0.9;
  const budget = Math.max(1, Math.min(effCap, Number.isFinite(effCap) ? effCap : 0) - headTokens);
  /**
   * 尾巴预算：专业/快速模式**不再另算**，跟人设模式同一套（2026-10-28）。
   *
   * 原来这两档写死两万：历史全丢，只留最近几轮当接力棒。
   * 主人要求「改成正常的压缩规则」之后，这里跟着走 resolveKeepTokens ——
   * 主人填 64000 就留一大段，填 8000 才留一点点，跟人设模式一模一样。
   */
  void PURE_KEEP_TOKENS;

  /**
   * 人设模式下的尾巴预算，按顺序让步：
   *   1. 主人显式填的 keepTokens 说了算；
   *   2. 否则按 limit 的比例算（老逻辑）；
   *   3. 但**不低于 CONTEXT_KEEP_FLOOR**，除非 cap 自己都装不下；
   *   4. 最后才受 budget 约束 —— 且不允许被夹到 0 以下（以前就是被夹成 1，
   *      findCut 只够留 floor 那 4 条，713 条压成 13 条）。
   *
   * 「budget - SUMMARY_RESERVE」这层额外惩罚去掉了：摘要真占多少，
   * 后面那个 while 循环会按 estimateTokens 实际裁，不需要在这儿先扣一遍。
   */
  const wantKeep = resolveKeepTokens({ keepTokens, limit: effCap });
  // cap 自己比下限还窄时，以 cap 的 40% 为限（总得给摘要和头部留点位置）
  const floorKeep = Math.min(CONTEXT_KEEP_FLOOR, Math.max(1, Math.floor(effCap * 0.4)));
  const wantWithFloor = Math.max(wantKeep, floorKeep);
  const keepTarget = clampKeep(wantWithFloor, Math.max(1, budget));


  // 注意是 let：下面那段「尾巴不能只剩 4 条」的兜底会把它往前挪（窄窗口必走这条路）
  /**
   * 【单条消息本身就把窗口撑爆：先把它截断，别硬扛】
   *
   * 2026-10-27 补。真踩过：一条 68 万字符的 user 消息（约 72 万 token），
   * 比窗口本身还大。findCut 从尾巴往前攒，攒到它的时候已经无可再让，
   * 切点只能用回头部 → 返回 -1 → 上层报 nothing-safe-to-drop，
   * 于是这条消息原样留着，下一轮照样撞窗，而且永远压不动 —— 死循环。
   *
   * 光靠丢旧对话救不了：要救的是这条消息自身。
   * 做法：把超预算的那条截到预算的 85%，末尾留一句「已截断」的说明；
   * 原文不删，另存到 .state/oversize/ 下（主人给的东西不能凭空消失）。
   */
  /* 【2026-11-27 加·截断计数】这一轮到底截了几条超窗消息。
   * 为什么要数：截断会**就地改 messages**，可后面「没摘要就不压」那条分支会返回
   * compressed:false —— 外面以为历史没动过，其实已经动了。带上这个数，
   * 调用方/审计才能分清「真没动」和「动了但没摘要」。
   * 注意作用域：必须声明在这个 `{ }` 块**外面**（下面的返回语句都在块外）。 */
  let _trimmedCount = 0;
  {
    const windowTok = Number.isFinite(effCap) && effCap > 0 ? effCap : budget + headTokens;
    const hardCap = Math.max(2000, Math.floor(windowTok * 0.85));
    for (let i = 0; i < messages.length; i++) {
      const m = messages[i];
      if (!m || typeof m.content !== "string") continue;
      const self = estimateTokens([m], sessionId);
      if (self <= hardCap) continue;
      /**
       * 【2026-11-27 修·截断必须幂等，否则原文指针会被残文顶掉】
       *
       * 门禁 check-oversize-recoverable 抓到的真缺陷：第二刀会把「已经截过的残文」
       * 当成原文再存一份，于是：
       *   · .state/oversize 里多一份假原文（内容只有前 10%，怎么翻都翻不回全的）；
       *   · 新指针指向那份残文，链条断了 —— 承诺「原文随时能翻回来」静默失效。
       * 截断是不可逆操作，**每条消息只许截一刀**：见到自己留的标记就跳过。
       */
      const _already = String(m.content).indexOf('……【这段太长') >= 0;
      if (_already) continue;
      const keepChars = Math.max(500, Math.floor(m.content.length * (hardCap / self)));
      let savedPath = "";
      try { savedPath = saveOversize(sessionId, i, m.content); } catch {}
      /**
       * 【2026-11-27 加·C-2 事务化：原文没落盘成功就**不许截**】
       *
       * 截断是不可逆的：写盘失败（目录权限 / 磁盘满 / 杀软锁文件）时如果照旧截，
       * 主人的几万字就永久没了，而界面上只留一句没有路径的「已省略」。
       * 宁可不截、让这一轮继续报超窗（上层下一轮再试），也不能拿原文去赌一次写盘。
       */
      if (!savedPath) {
        try { console.warn('[compress] 第 ' + i + ' 条超窗消息的原文没能落盘，本次不截断（宁可下次再试）'); } catch {}
        continue;
      }
      const omitted = m.content.length - keepChars;
      const mark = "……【这段太长，超出上下文窗口，后面 " + omitted + " 字已省略"
        + (savedPath ? "，原文存到 " + savedPath : "") + "】";
      m.content = m.content.slice(0, keepChars) + mark;
      _trimmedCount += 1;
      console.warn("[compress] 第 " + i + " 条消息自身体积就超窗口（" + self + " token > " + hardCap
        + "），已截断到 " + keepChars + " 字符" + (savedPath ? "，原文存 " + savedPath : ""));
    }
    /**
     * 【2026-12-04 加】写完顺手收一次孤儿。
     *
     * 为什么放在循环外、而不是每次 saveOversize 后面：这里是「这一轮所有截断都做完了」的位置，
     * 此刻 messages 里的指针是**最全的**（本轮新写的都在），反扫结果才准。
     * 放在循环里的话，第一刀之后 messages 还没写完，会把本轮后面的原文误判成孤儿。
     *
     * 不 await、不 try-throw：回收失败不该影响压缩本身（跟 slim 那条一样的取舍）。
     */
    try { pruneOversizeOrphans(messages, sessionId); } catch {}
  }

  // 截断之后再算切点：上一步可能已经把某条巨型消息压到窗口以内
  //
  // 【回填 before】截断改了 messages 的内容，before 还是原来的数。
  // 不重算的话，后面 log 和返回值全是假的 —— 实测就出现过
  // before=729631 而实际已经降到 599425，看着像「压了个寂寞」。
  /* 【2026-11-27 加·双跑比对（只记不改）】
   * v1.2 CP-01：gate 用 win 判该不该折，这里用 cap/trigger 再判一次，两套互不知情。
   * 先不动行为，只把两套结论并排记下来（COMPACT_DUAL=1 才写日志），攒够样本再谈合并。 */
  if (process.env.COMPACT_DUAL) {
    try {
      const { decideCompact } = await import('./compact-core.mjs');
      const _d = decideCompact({ ratio: cap > 0 ? before / cap : 0, absTokens: before });
      const _wouldTrigger = before > trigger;
      if ((_d.tier !== 'none') !== _wouldTrigger) {
        console.warn('[compress] 判据分歧：decideCompact=' + _d.tier + '（' + _d.reason + '）'
          + ' 但本路径 wouldTrigger=' + _wouldTrigger
          + '（before=' + before + ' trigger=' + trigger + ' cap=' + cap + '）');
      }
    } catch { /* 比对失败不影响压缩 */ }
  }
  const beforeAfterTrim = estimateTokens(messages, sessionId);
  if (beforeAfterTrim < before) {
    if (process.env.COMPRESS_DEBUG) {
      console.log("[compress] 截断单条巨型消息：before " + before + " → " + beforeAfterTrim);
    }
    before = beforeAfterTrim;
  }
  // 截断已经压到线内了，就不用再丢旧对话 —— 那会把近况也削掉
  if (_underTrigger(before)) {
    if (process.env.COMPRESS_DEBUG) {
      console.log("[compress] 截断后已在线内：before=" + before + " trigger=" + trigger);
    }
    auditCompress(sessionId, { estBefore: _estimatedBefore, estAfter: beforeAfterTrim, before, after: before, realTokens: _hasRealIn ? _realIn : 0, body: 0, es: 0, compressed: true, reason: "trimmed-oversize", ...schemaInfo() });
    return { compressed: true, trimmed: true, trimmedCount: _trimmedCount, hasSummary: false, before, after: before, estBefore: _estimatedBefore, estAfter: beforeAfterTrim, limit: effCap, trigger, reason: "trimmed-oversize", kept: messages.length, effectiveWindow: _effWin || 0, ...schemaInfo() };
  }
  // 【2026-12-07·当前轮硬底线（Codex 式）】
  // 压缩只换窗，不能动当前轮：最后一条真实主人消息起（连同其后助手回复、
  // tool_calls、tool 结果）整段永不进折叠区。findCut / clampCut / 尾巴兜底 /
  // 落盘前削尾循环全部认这条线；当前轮本身已超预算时就只能压它之前的旧
  // 对话，压不到线内就维持现状（见下面 needTurnGuard），绝不先吞当前轮再停机。
  // 这条线在 compressHistory 本体内算，llm.mjs 的溢出救援再压走同一入口、
  // 同样受保护，不用只改 agent.mjs 调用点。
  const _turnStart = lastRealUserIndex(messages);
  const __myCutMs = String(selfNote ?? "").match(/切点\s*[=:：]\s*(\d+)/);
  // 【2026-10-31 · 我自己定切点】
  // 我写的摘要里只要有一行「切点=N」，就按我说的 N 切，不信程序的预算（边界照样守）。
  const myCut = __myCutMs ? Number(__myCutMs[1]) : -1;
  let cut = findCut(messages, start, keepTarget, sessionId, _turnStart);
  if (myCut > 0) {
    const guarded = clampCut(messages, start, myCut, MIN_KEEP_MSGS, false, _turnStart);
    if (guarded !== cut) console.log("[compress] 按我指定的切点: 要 " + myCut + "，夹回 " + guarded + "（程序算的是 " + cut + "）");
    cut = guarded;
  }

  /**
   * ────────────────────────────────────────────────────────────
   * 【让她自己定切点 —— 2026-10-28】
   * ────────────────────────────────────────────────────────────
   *
   * 主人原话：「让该会话的 ai 自己决定哪些上下文该删，哪些不能删，怎么总结摘要，
   * 让她自己决定怎么压，让她自己压」
   *
   * 【为什么不是「把整个压缩交给她」】
   * 想过让她在主链路里说「压了，从第 N 条切」再回来接着跑。放弃了：
   *   · 多一次往返 = 每轮多花钱多耗时，而压缩本来是为了省钱
   *   · 她切之前看不到「切完还剩多少 token」，提的意见经常是超预算的
   *   · 切点错了这一轮就毁了，而她没法重来；程序切错了下一轮还能再压
   *
   * 【做成什么样：她提意见，程序守边界】
   * 切点由程序按 token 预算算好（上面的 findCut），然后让她**看一眼再改**：
   * 她可以往前挪（多留一点近况）或往后挪（多折一点），但只要越界就夹回来：
   *   · 不能吃头部（system / 人设 / 上下文前情）
   *   · 不能把尾巴削到 MIN_KEEP_MSGS 以下 —— 那是当场失忆
   *   · 不能拆开 assistant(tool_calls) 和它的 tool 结果
   * 她改不了「压不压」，也改不了「落到多少 token」—— 那两件是硬线。
   *
   * 【花不花钱】
   * 只在**真的要压**的时候问一次，而且给了短超时；她没答、答歪、超时，
   * 一律用程序算好的 cut 照压（fail-safe：宁可切得中规中矩，不能卡住不压）。
   * 环境变量 COMPRESS_ASK_CUT=0 可以整个关掉。
   */
  // 【2026-10-31 主人命令：切点也不许问模型】
  // 原来这里有 askCutPoint —— 又开一次模型问「切哪儿」。主人说「完全靠你自己搞」，
  // 所以整段砍了。切点先按 token 预算算（findCut），真要调的话，是我亲手写摘要时
  // 自己决定留到哪儿（见 selfNote 里写的切点说明）。

  if (cut <= start) {
    // 兜底：实在没得切，返回 trimmed 的结果而不是谎报 nothing-safe-to-drop
    if (beforeAfterTrim < beforeOrigin) {
      auditCompress(sessionId, { estBefore: _estimatedBefore, estAfter: beforeAfterTrim, before: beforeAfterTrim, after: before, realTokens: _hasRealIn ? _realIn : 0, body: 0, es: 0, compressed: true, reason: "trimmed-oversize-no-cut", ...schemaInfo() });
      return { compressed: true, trimmed: true, trimmedCount: _trimmedCount, hasSummary: false, before: beforeAfterTrim, after: before, estBefore: _estimatedBefore, estAfter: beforeAfterTrim, limit: effCap, trigger, reason: "trimmed-oversize", kept: messages.length, ...schemaInfo() };
    }
    return {
      compressed: false, trimmed: _trimmedCount > 0, trimmedCount: _trimmedCount,
      before, after: before, estBefore: _estimatedBefore, estAfter: _estimatedBefore, limit: effCap, trigger,
      reason: "nothing-safe-to-drop",
      note: '当前轮起点之前没有完整可折的对话段（切点守住当前轮 user 与工具组/_sysNote 完整性）',
      effectiveWindow: _effWin || contextWindowOf(lookupModel) || 0,
      ...schemaInfo(),
    };
  }

  /**
   * 兜底：cap 被填得比头部还小时（headTokens 常 9k~21k，主人却填 8000），
   * 上面的预算会算成 1，findCut 只留 floor 那 4 条。4 条尾巴 = 当场失忆。
   *
   * 这里硬性把切点往前挪到够 MIN_KEEP_MSGS 条。代价是 after 可能略超 cap ——
   * 有意识的取舍：超一点只是多花钱，削到 4 条是活干不下去。
   * 挪的时候仍然不拆 assistant(tool_calls) 与它的 tool 结果。
   */
  {
    let keepCount = messages.length - cut;
    let probe = cut;
    // 【2026-10-27 补】wantTail 也得服从「真有那么多条可留吗」。
    // 以前这里写死 MIN_KEEP_MSGS（8）：历史里只挂着 3 条可压缩消息时，
    // probe 一路退到 start 就 break，切点又落回头部 → 上层拿到 -1 →
    // 报 nothing-safe-to-drop → 那条巨型消息原样留着，永远压不动。
    // 现在最多退到「除了留 1 条什么都别留」为止。
    const tailCap = Math.max(1, messages.length - start);
    const wantTail = hardTail ? 1 : Math.min(MIN_KEEP_MSGS, Math.max(1, tailCap - 1 || 1));
    // 1.1.111：兜底往前挪也不能越过当前轮起点（probe 最低只能退到 _turnStart）
    const _probeFloor = _turnStart >= 0 ? Math.max(start, _turnStart) : start;
    while (keepCount < wantTail && probe > _probeFloor) {
      let back = probe - 1;
      if (back < _probeFloor) back = _probeFloor;
      // 不拆工具对/_sysNote 附属块：往回挪到切点两侧工具组完整为止
      const _openBeforeBack = openToolBefore(messages);
      while (back > _probeFloor && splitsToolGroupAt(messages, back, _openBeforeBack)) {
        back--;
      }
      if (back <= _probeFloor) break;
      probe = back;
      keepCount = messages.length - probe;
    }
    if (probe < cut) cut = probe;
  }

  const old = messages.slice(start, cut);
  /* ④ schema 超重且可折旧历史太小（折掉的量还不到 schema 开销的 1/4）时：
   * 不把纯历史硬折成一张薄摘要替 schema 背锅，明确标 schema-overweight-low-yield 交回观测。 */
  const _oldTokensForSchema = estimateTokens(old, sessionId);
  if (!dryPlan && _schemaOverweight && _oldTokensForSchema < Math.max(400, _schemaTok * 0.25)) {
    const _reason = 'schema-overweight-low-yield';
    auditCompress(sessionId, { estBefore: _estimatedBefore, estAfter: _estimatedBefore, before: _estimatedBefore, after: _estimatedBefore, realTokens: _hasRealIn ? _realIn : 0, body: 0, es: 0, compressed: false, reason: _reason, ...schemaInfo() });
    return {
      compressed: false, before, after: before, estBefore: _estimatedBefore, estAfter: _estimatedBefore,
      limit: effCap, trigger, reason: _reason, hasSummary: false, ...schemaInfo(),
    };
  }
  /* 【1.1.77·世界状态节不进折叠尾巴】_ws 节是差分追加的易变状态切片
   *（时钟/记忆/清单最新值）——折叠后 agent.mjs 会用 forceAll 全量重渲染
   * 一份最新的，这里把尾巴里残留的旧 _ws 节整批摘掉：留着只会让基线从
   * 历史现推时读到折叠前的旧哈希、误判「没变过」而漏发更新。被折走的
   * 原文仍在 folded/ 存档里，一字不丢。 */
  /* 【1.1.139 修·压缩后主人刚发的那条消息凭空消失】
   * 原来这里用真值判 `!(m && m._ws)` 过滤「世界状态追加节」——但 server.mjs:14719
   * 在开跑前给**当前主人消息**挂了 `_ws = {}`（回退用的写文件快照，空对象也是真值！）。
   * 压缩一落盘，当前 user 消息就被当 _ws 节从 tail 里滤掉，后面重写成
   * [system, 摘要, 尾巴] → 主人刚说的话既不在历史也没进摘要，模型只能答非所问。
   * 真 _ws 节（agent.mjs wsAppendMessage）形状是 {_ws:{id,hash}}，只认有 id 的。 */
  const tail = messages.slice(cut).filter((m) => !(m && m._ws && typeof m._ws === 'object'
    && typeof m._ws.id === 'string'));

  /**
   * 【让她自己写摘要 —— 2026-10-30】
   *
   * 主人原话：「让该会话的 ai 自己决定哪些上下文该删，哪些不能删，
   * 怎么总结摘要，让她自己决定怎么压，让她自己压」。
   *
   * 上一层（askCutPoint）只让她说「切在哪儿」；摘要却还是程序拿固定四标签去问她 ——
   * 那仍然是「程序决定怎么总结」。这里补上最后一段：这份档案是她自己写的，
   * 哪条详、哪条略由她判断，而不是我们先替她定好「只许写四类事实」。
   *
   * 三条底线不能踩（踩了比不压更糟）：
   *   1. 只能引原文，不许编 —— 历史里编出来的一句，后面接手的人会当成事实。
   *   2. 不许当顾问 —— 实测喂一段机械重复的对话，模型爱写「建议你…」「你希望我查哪种」，
   *      这种话进历史就是毒：后面接手的模型会以为自己是个顾问。
   *   3. 标签结构不许乱 —— 后面要按标签清洗、按标签读取；结构一乱整段作废
   *      （宁可这次不压，也不能丢原文，见下面 summary-failed-keep-original）。
   *
   * 环境变量 COMPRESS_HER_SUMMARY=0 可以退回老的四标签死提示词。
   */

  /**
   * 【我亲手写的就先压 —— 2026-10-30】
   *
   * 主人原话：「我要求压缩是当前会话的 ai 自己手动压缩（决定哪些该删、
   * 哪些留一句话就够），而不是外包给模型。」
   *
   * 所以顺序倒过来了：
   *   ① 带了 selfNote（这一轮我亲手写的那段）→ 直接用它，模型一个字都不问；
   *   ② 没带 + dryPlan（先探一探）→ 只把该折多少、存到哪个编号报回去，我不动手；
   *   ③ 没带 + 没 dryPlan → 才问模型兜底（它只是代班，不是主角）。
   */
  const myNote = String(selfNote ?? '').trim();
  /**
   * 【2026-11-06 加：太短的不算「我写的」】
   *
   * 原来判据是 `myNote.length > 0` —— 哪怕只写「压一下」两个字也当成正式压缩记忆，
   * 于是拿着两个字换掉一百多条原文。acceptSelfNote 那边本来就有 40 字门槛，
   * 可它只在 saveSelfNote 那条路上被调用，compressHistory 拿到什么就用什么，
   * 中间没人拦。这里补上一道，两边口径对齐：太短 = 没写 = 这一轮不压。
   */
  const __selfNoteApplied = myNote.length >= 40 && __segMatch(myNote, messages, sessionId);


  /* dryPlan 已前置到触发线闸门之后统一处理（不再因 under-trigger 提前返回裸对象）。 */

  const HER_SUMMARY_SYSTEM = [
    '你是一台档案机。你的唯一工作是把一段已经结束的旧对话压成一份事实档案，交给过几天回来接着干活的人看。',
    '记住：你不在那段对话里，也不跟任何人说话。你不是助手，不是顾问，没有人会回答你的问题，你也不许问任何问题。',
    '',
    '输出格式（机器解析，格式不对整段作废）：',
    '只输出下面这五个标题，每个标题单独占一行，标题后面不要写东西；每个标题下面用「- 」列事实，每个标题最多 5 条（「主人原话」可以到 8 条）。',
    '',
    '主人原话:',
    '主人要什么:',
    '已经做完:',
    '还没做完:',
    '关键约束:',
    '',
    '硬性要求：',
    '- 「主人原话」那一节是**照抄**，不是概括：主人怎么写就怎么留，标点、数字、语气词都不改。',
    '  他说的「不许」「必须」「只能」「一个字都不许改」，他纠正你的地方，他给过的数，一条都不许漏。',
    '- 只写这段对话里能确认的事实。不许编、不许猜、不许补全。数字、路径、文件名、接口名、变量名原样抄。',
    '- 不许写称呼（主人 / 你 / 我）、不许写旁白和括号里的动作、不许写语气词和表情、不许评价、不许给建议、不许反问。',
    '  （**例外**：只有「主人原话」那一节不适用这条 —— 那里是照抄，主人话里有「你」「我」就原样留着，别改。）',
    '- 一段对话又长又重复时，删掉重复，只写一次事实；寒暄和空转的整段略过。',
    '- 尽量短。够后面接着干就行。宁可少写，也不要破坏上面这个格式。',
  ].join('\n');

  /** 【2026-12-29 主人令：必须自己写、不许外包给模型 —— 外包摘要选择已显式停用】
   *  HER_SUMMARY_SYSTEM（本函数）与 SUMMARY_SYSTEM（模块级）的选择逻辑已删：
   *  主压缩路径永不选外包摘要，只认她亲手写的压缩记忆（下方 __selfNoteApplied
   *  分支；没有就 no-self-note-keep-original 原文不动）。两个常量保留仅作历史
   *  档案（scripts/check-compress-verbatim.mjs 仍按源文本钉五标签口径），
   *  不得再接回任何选择/调用路径。 */
  const summarySystem = null;
  void summarySystem;

  let summaryText = '';
  /**
   * 【2026-11-05 修：亲手写的那段为什么没被用上】
   *
   * 原来这三行写在上面那个 `if (dryPlan) { ... }` 块**后面**，可那个块是无条件
   * `return` 的 —— 于是「我亲手写的那段」这一段赋值永远执行不到，
   * `__selfNoteApplied` 就一直是 false。表现出来就是两件坏事凑在一起：
   *
   *   1. 每一轮都还去问摘要模型（主人原话：「不是外包给模型」）；
   *   2. 摘要模型挂了之后走 fallbackSummary，往历史里塞「（这一段里主人没开过口，
   *      全是自己在干）」那种程序腔，我亲手写的那份反而被扔了。
   *
   * 给它挪到 dryPlan 之前 —— dryPlan 只是探线，本来也不该走到这里来，
   * 但既然它 return 得这么早，谁也别指望后面还能执行。
   */
  // 【我亲手压】我的那段直接当摘要用 —— 模型一个字都不问。
  if (__selfNoteApplied) {
    summaryText = myNote;
    if (process.env.COMPRESS_DEBUG) console.log('[compress] 用了我亲手写的压缩记忆，' + myNote.length + ' 字');
  }

  /** 这一轮的摘要是自刨兜底（模型没写出来）。下一轮有正式摘要就换掉它。 */
  let fallbackUsed = false;
  let error;
  /**
   * 【2026-10-28 改：专业/快速模式也做摘要了】
   *
   * 原来这里写着「专业模式不做摘要，直接把旧对话丢掉」，理由是
   * 「主人开专业模式就是不想被往事牵着走」。
   *
   * 主人现在要求换成正常压缩规则，这条理由就站不住了：
   * 丢掉的原文找不回来，主人回头翻记录一片空白 —— 摘要只要两三千 token，
   * 换来的是「这一段干过什么」还留着，比省那点钱划算。
   *
   * 注意下面 `pure` 这个变量还留着：它现在只表示「这一轮是专业/快速模式」，
   * 不再决定「压不压摘要」。历史里那几条注释写的是旧口径，改的时候已经同步过。
   */
  const pure = pureNow;
  void pure;
  /** 【2026-10-31 已删除 runSummary】叫模型写摘要这条路彻底不要了，见上面「彻底删掉自动摘要」。 */

  /**
   * 跑题稿先扣在手上 —— 只有「一个标签都没有、里面也没有可用事实行」时才拿来兜底。
   *
   * 【2026-10-30 修的真 bug】以前这里是 `summaryText = summaryText || retry`，
   * 跑题稿被直接塞进 summaryText，于是下面「摘要没生成出来就不压」那道闸门永远不生效：
   * cleanSummary 宽松模式会把「建议你按哪种情况查？」这种行洗空，只剩一句
   * 「（这段早期对话没有压出可用的事实，原文已折叠）」—— 然后照压不误，
   * 等于拿一句占位符换掉几十条原文。
   */
  let lastJunk = '';
  /**
   * 【2026-10-31 主人命令：彻底删掉自动摘要】
   *
   * 主人原话：「能否彻底删除自动压缩摘要，完全靠你自己搞？我已经不相信自动压缩了。」
   * 「我所想的压缩是，当前会话的ai自己决定是否压，怎么压（要你自己亲手去删去写，
   *   而不是直接调用工具一键压缩）」
   *
   * 所以这里一个模型都不叫了：没拿到我亲手写的 summaryText，就这一轮不压，
   * 原文一条不动。原来那「问摘要模型 + 两次重试」全删了 —— 那是外包。
   */
  if (!__selfNoteApplied) {
    /* 已经发生过单条超窗截断（messages 已被原地缩小）但还没拿到可折摘要时，
     * 如实返回 compressed:true, hasSummary:false 的 trimmed-oversize —— 不能报
     * compressed:false 让外层以为历史没动过，也不能把已缩小的成果丢掉去报折段失败。 */
    if (_trimmedCount > 0 && beforeAfterTrim < beforeOrigin) {
      auditCompress(sessionId, { estBefore: _estimatedBefore, estAfter: beforeAfterTrim, before: beforeAfterTrim, after: beforeAfterTrim, realTokens: _hasRealIn ? _realIn : 0, body: 0, es: 0, compressed: true, reason: "trimmed-oversize", ...schemaInfo() });
      return { compressed: true, trimmed: true, trimmedCount: _trimmedCount, hasSummary: false, before: beforeAfterTrim, after: beforeAfterTrim, estBefore: _estimatedBefore, estAfter: beforeAfterTrim, limit: cap, trigger, reason: "trimmed-oversize", kept: messages.length, ...schemaInfo() };
    }
    return {
      compressed: false,
      before,
      after: before,
      limit: cap,
      trigger,
      reason: 'no-self-note-keep-original',
      trimmed: _trimmedCount > 0,
      trimmedCount: _trimmedCount,
      hasSummary: false,
      ...schemaInfo(),
      error: '自动摘要已停用：这一轮没有我亲手写的压缩记忆，原文一条不动',
    };
  }

  /**
   * 【只拿到跑题稿 → 这一轮不压，原文留下】
   *
   * 稿子里一个标签都没有 = 模型整场没听懂这活儿。cleanSummary 会把它洗成
   * 「（这段早期对话没有压出可用的事实，原文已折叠）」那一句占位符 ——
   * 不能拿一句占位符换掉几十条原文。
   *
   * 例外：虽然没按四标签写，但里面有像事实的行（带路径/数字/命令），
   * 那是「模型换了写法」而不是跑题，还能救，交给 cleanSummary 宽松模式洗。
   */
  if (!summaryText && lastJunk) {
    const junkLines = String(lastJunk).split('\n').map((l) => l.trim()).filter(Boolean);
    const hasFact = junkLines.some((l) => SUMMARY_FACT_LINE.test(l)
      && !SUMMARY_ADVISOR.test(l)
      && !/^(我|你|好的|收到)/.test(l));
    if (hasFact) {
      summaryText = lastJunk;
      error = undefined;
    } else {
      error = error || '摘要跑题（模型没按四标签写，也没有可用事实），这轮不压';
    }
  }

  /**
   * 【摘要两次都没成 → 这一轮不压，原文一条不动】
   *
   * 以前这里是写一句「原文已折叠」然后照压 —— 等于把早期几千条对话
   * 直接扔进碎纸机，只留一句「摘要没生成出来」。
   * 实测丢过 798 条、864 条原文，主人回头翻记录一片空白，还以为是自己记错。
   *
   * 摘要做不出来，就不该动画事。宁可这次不压、上下文暂时大一点，
   * 也不能把他的话扔掉 —— 扔掉的东西是找不回来的。
   * 下一轮如果摘要能出来，自然会再压。
   */
  /**
   * 【摘要洗完之后是空的 → 同样这一轮不压】
   *
   * 两道关：上面那道管「压根没拿到稿子」，这道管「拿到了、被 cleanSummary 洗空了」
   * —— 实测跑题稿洗空之后，以前 cleanSummary 会塞一句「（这段早期对话没有压出
   * 可用的事实，原文已折叠）」当摘要，然后照压：几十条原文换成一句占位符。
   * 现在 cleanSummary 洗完是空就返回空，这里看见空就整轮放弃，原文一条不动。
   */
  /**
   * 【摘要太短 → 这轮不压】**2026-11 加**
   *
   * 实测事故：折叠记录 seg-2-1854 那条 count=1852、tokens=1809562，
   * 摘要正文只有五个字「【桩】摘要」—— 1852 条原文、180 万 token，
   * 在上下文里就换成了这么一句。原文确实还躺在 folded/ 里，可那一轮的我
   * 等于什么都不记得，只能从头再干一遍。
   *
   * 病根：compressed: true 只看「有没有拿到字符串」，不看「这条摘要能不能用」。
   * 上面那两道关挡的是「跑题」，挡不住「短」—— 而短到一句话的摘要，
   * 和跑题对后续干活一样坏。
   *
   * 所以这里补第三道：洗完之后实体字数不到 SUMMARY_MIN_CHARS，就当没摘出来，
   * 整轮放弃、原文一条不动。宁可上下文大一点，也不能拿一句话换掉几十条原文。
   */
  /**
   * 【两种不同的“太短”】—— 2026-11
   *
   * · 真摘要（模型写的）：实字不到 SUMMARY_MIN_CHARS 就不压。
   * · 程序兜底清单（fallbackSummary）：它本来就是降级方案。
   *   不管它长短，都得明写「底下没经过模型」。
   *   否则下一个我读到它，会当成是自己记下的事实 —— 而里面全是
   *   「（折叠时没能自动整理」这种话。
   */
  if (SUMMARY_MIN_CHARS > 0 && !fallbackUsed) {
    const cleaned = cleanSummary(summaryText);
    if (summaryText && cleaned) {
      /**
       * 只算实体字数：去掉空白和纯符号，防止拿一堆横杠和星号凑数。
       *
       * 【2026-11-05 改：正文 + 标题一起算】
       * 原来只算 `cleaned`（cleanSummary 洗过的那份）—— 而它会把
       * 「【压缩记忆·seg-…】」这种标题行当噪声刮掉，于是一份 97 个字、
       * 内容齐全的压缩记忆只数出 44 个实字，被 80 字的门槛判成「太短，这轮不压」。
       * 我自己写的这份是 markdown 提纲，标题、`## 目标` 这些就是它的骨架 ——
       * 数实字时不能只数正文，否则越规整越容易被判太短。
       */
      const solid = Math.max(
        cleaned.replace(/[\s\-*#>|`~]/g, "").length,
        String(summaryText).replace(/[\s\-*#>|`~【】]/g, "").length,
      );
      if (solid < SUMMARY_MIN_CHARS && !__selfNoteApplied) {
        summaryText = "";
        error = error || ("摘要只有 " + solid + " 个实字（少于 " + SUMMARY_MIN_CHARS + "），这轮不压");
      }
    }
  }
  if (!pure && summaryText && !cleanSummary(summaryText)) {
    summaryText = '';
    error = error || '摘要洗完什么都不剩（模型跑题），这轮不压';
  }

  /**
   * 【2026-11-05 再加一道：亲手写的那段，洗空了也得拦】
   *
   * 上面那道闸门写的是 `!pure && summaryText && !cleanSummary(summaryText)` ——
   * 只对「有摘要但洗空了」生效。而我亲手写的那段如果被 cleanSummary 洗空，
   * 会掉进下面那个 `!summaryText` 的兜底分支，被程序自刨的清单顶掉 ——
   * 等于「我明确说了不要外包给模型」，最后进历史的还是一份程序腔的东西。
   * 自己写的不合格就别压（`summary-failed-need-self-note`），
   * 下一轮重新提醒我写一遍，原文一条不动。
   */
  /**
   * 【2026-11-05 真的抓到了】
   *
   * 实测：我亲手写的那段洗完只剩骨架行，正文全没了 —— 拿这个换掉一百多条原文，
   * 比不压还糟。所以不跟它讲道理：洗完留下的实字不到原来六成，这一轮直接不压，
   * 原文一条不动，下一轮重新写。
   */
  if (__selfNoteApplied && sameSolid(cleanSummary(summaryText), summaryText) < 0.6) {
    return {
      compressed: false,
      before,
      after: before,
      limit: cap,
      trigger,
      reason: 'summary-failed-need-self-note',
      error: error || '我亲手写的那段洗完什么都不剩，这轮不压 —— 下一轮重新写一遍',
    };
  }

  if (!pure && !summaryText) {
    /**
     * 【2026-10-30 改：摘要没写出来，不再整轮放弃】
     *
     * 老逻辑是「摘要失败 → 这一轮不压，原文一条不动」。安全，但代价是
     * 上下文一路涨到顶、每轮白跑一次摘要请求，表现出来就是「该压不压、越跑越傻」。
     * 现在：自己从原文刨一份事实清单（fallbackSummary）顶上 —— 原文等会儿整段存进
     * folded，一条不丢，摘要只负责说「这段干过什么」，够用。
     */
    /**
     * 【2026-10-31 主人命令：不许程序自己拼摘要】
     *
     * 原来这里 fallbackSummary 会从原文刨一份「事实清单」顶上，让压缩看起来成功了。
     * 主人说「完全靠你自己搞」，所以这条路也砍了：没我亲手写的，就不压，
     * 原文一条不动 —— 压不压、怎么压、留什么，全归我。
     */
    return {
      compressed: false,
      before,
      after: before,
      limit: cap,
      reason: 'no-self-note-keep-original',
      trimmed: _trimmedCount > 0,
      trimmedCount: _trimmedCount,
      hasSummary: false,
      ...schemaInfo(),
      error: error || '这一轮没有我亲手写的压缩记忆，原文不动',
    };
  }

  /**
   * 压缩后插进历史的那一条。
   *
   * 以前这条是裸的 `role: 'user'`，结果模型真的把它当成「主人说的话」——
   * 而摘要正文里写的全是上一轮她自己的口吻（「主人，这轮我把你提过的问题全过了一遍…」），
   * 于是模型看到的是「主人告诉我：我把问题过了一遍」。再压几次，历史里就堆了好几条
   * 「冒充主人的假话」，最后一条 2214 字的直接跑偏成英文拒答。
   *
   * 为什么不干脆改成 role: 'system'：有的网关只认一条 system（多一条直接 400），
   * 而 agent.mjs 早就因为「网关会整段丢 system」才额外发一份 context 消息。
   * 所以这里沿用同一套机制：role 仍是 user（兼容性好），但打上 context: true，
   * 并且正文开头把话说死 —— 这是程序给的摘要，不是主人在说话。
   *
   * context: true 还顺手带来三个好处：
   *   1. publicSession 会跳过它（L267），界面上不会冒出一条冒充主人的气泡
   *   2. 回退 / 分支 / 记忆本子都只看非 context 的消息，不会把摘要当成对话内容
   *   3. 专业模式会把 context 全滤掉（server.mjs L2762），专业模式本来就不该有摘要
   */
/**
 * 摘要后处理：把模型没听进去的那几条洗掉。
 *
 * 提示词里已经写明「纯文本、不要建议、不要评论对话质量、不要提问」，但实测喂进来
 * 一段机械重复的对话时，模型照样回「我建议你…」「这看起来像无意义的重复灌注」
 * 「你的描述和我记录的不一致」—— 顾问腔换着花样来，光靠关键词黑名单堵不住。
 *
 * 所以这里不跟它打词表战，改用**结构**：
 * 摘要是给后续干活用的账本，只认「块标签 + 事实行」这一种形状，
 * 其余（寒暄、评论、建议、提问）一律不留。
 *
 * 只做保守清洗，不做语义改写 —— 宁可少留一句废话，也不能把事实数字洗掉。
 * 万一模型完全没按格式写（老模型、换了个模型），退回到「限长 + 去 Markdown」，
 * 不会把整个摘要清空。
 */
/** 一行是不是「事实」：带数字 / 路径 / 文件名 / 命令的，基本可以信。 */
/** 顾问腔：即使落在标签下的行里，带这些词的也不要。 */

/**
 * 洗前 / 洗后的实字比 —— 用来判「这段摘要被洗掉了多少」。
 *
 * 【为什么需要】2026-11-05 实测：我亲手写的 255 字压缩记忆进了历史只剩
 * 「目标 / 清单 / 关键约束」三行，正文全没了。可 cleanSummary 本身对普通
 * 中文行是原样保留的 —— 说明是别的地方在砍（渲染/落位/后续再洗）。
 * 与其继续猜，不如在闸门这里量一下：洗完还剩几成，不到六成就当没写，
 * 宁可这一轮不压，也不拿一副空骨架换掉一百多条原文。
 *
 * 传 `after` 为空直接返 0（全洗没了）。
 */
function sameSolid(after, before) {
  const solid = (s) => String(s ?? '').replace(/[\s\-*#>|`~【】]/g, '').length;
  const b = solid(before);
  if (b <= 0) return 1;
  return solid(after) / b;
}

/**
 * 【2026-11-05 记一条审计】
 *
 * 上一轮实测：我亲手写的 255 字压缩记忆，进历史后只剩「目标 / 清单 / 关键约束」三行。
 * 可 cleanSummary 对普通中文行明明是原样保留的 —— 说明还有别的东西在砍它。
 * 把「进什么、出什么」各存一份到 .state/summary-audit/，下次直接对账，别再靠猜。
 */
/**
 * 【2026-11-15 加·压缩结果留痕】
 *
 * 主人两次问「为什么重启后消息全没了」，两次都只能靠事后翻盘上的会话文件反推
 * 「这条摘要是哪一次压出来的、正文是不是空的」。压缩本身**不写任何日志**，
 * 于是每次都在猜。
 *
 * 现在每次压缩落一行到 .state/compress-audit.log（只追加）：
 * 会话、压前/压后 token、摘要正文多少字、走的是哪条路。
 * 以后再出空壳，一眼就能看出是「哪一次、压前多少、洗完剩多少」。
 */
function auditCompress(sessionId, info = {}) {
  try {
    mkdirSync(join(config.dataDir, '.state'), { recursive: true });
    /* ⑤ 同源口径：before/after 主列直接用成对本地估算 estBefore/estAfter，避免
     * 「before=真数、after=估算」比出假负功；真实 prompt_tokens 另作 realTokens 字段单列。 */
    const estB = info.estBefore ?? info.before ?? '-';
    const estA = info.estAfter ?? info.after ?? '-';
    const realTok = Number(info.realTokens);
    const realTxt = Number.isFinite(realTok) && realTok > 0 ? Math.floor(realTok) : '-';
    const sChars = info.schemaChars ?? 0;
    const sRatio = info.schemaRatio ?? 0;
    appendFileSync(
      join(config.dataDir, '.state', 'compress-audit.log'),
      new Date().toISOString() + ' sid=' + String(sessionId || '-')
      + ' before=' + estB + ' after=' + estA
      + ' estBefore=' + estB + ' estAfter=' + estA + ' realTokens=' + realTxt
      + ' body=' + (info.body ?? '-') + ' es=' + (info.es ?? '-')
      + ' compressed=' + (info.compressed ? 1 : 0) + ' reason=' + (info.reason || '-')
      + ' schemaChars=' + sChars + ' schemaRatio=' + sRatio
      + ' schemaOverweight=' + (info.schemaOverweight ? 1 : 0) + '\n',
      'utf8',
    );
  } catch { /* 留痕失败绝不能影响压缩 */ }
}


  /**
   * 【2026-11-15 修·空摘要会把整段历史换成一张空壳（主人报「重启后消息全没了」）】
   *
   * 现场：游戏鱼（smwgjfw3gggro）291 条消息里，真人说的话只剩 3 条 ——
   * 而历史开头那条 summary 消息是 `{context:true, summary:true, content:'（表头…）\n\n【早期对话摘要 · 原文已压缩】\n'}`，
   * **正文一个字都没有**。界面按规矩不画 summary 那条（只补一句「折叠存档了」的交代），
   * 于是重启之后屏幕上几乎空白，主人看到的就是「我刚才说的话全没了」。
   *
   * 病根：summaryText 非空（所以 1178/1238 那几道闸都放行了），
   * 可 `cleanSummary(summaryText)` 洗完是空串 —— 而生成这条消息时**没有人再核一次正文**，
   * 空壳照样顶替掉两百多条原文。原文虽然折进了 .state/folded/（能翻回来），
   * 但屏幕上「一个字的交代都没有」，等于凭空失忆。
   *
   * 所以在这里补最后一道闸：正文洗完为空 → 这一轮不压，原文一条不动。
   * 宁可不压（下一轮再让她重写一遍摘要），也不能拿空壳换掉真历史。
   */
  const __summaryBody = cleanSummary(summaryText);
  if (!__summaryBody) {
    auditCompress(sessionId, { estBefore: _estimatedBefore, estAfter: _estimatedBefore, before, after: before, realTokens: _hasRealIn ? _realIn : 0, body: 0, es: String(summaryText || '').length, compressed: false, reason: 'summary-body-empty-keep-original', ...schemaInfo() });
    return {
      compressed: false,
      before,
      after: before,
      estBefore: _estimatedBefore,
      estAfter: _estimatedBefore,
      limit: cap,
      trigger,
      reason: 'summary-body-empty-keep-original',
      trimmed: _trimmedCount > 0,
      trimmedCount: _trimmedCount,
      hasSummary: false,
      ...schemaInfo(),
      error: error || '摘要正文洗完是空的 —— 这轮不压，原文一条不动（压下去等于把历史换成一张空壳）',
    };
  }

  const makeSummary = () => {
    /**
     * 【2026-11-22 加】把「压缩前她在看哪些文件」接在摘要后面。
     *
     * 为什么需要：压缩把旧工具结果擦成结论后，她下一刻常常正要接着看那份文件 ——
     * 原文已经没了，只能再读一遍。一次压缩省下的 token 转头又花回去，还多一次往返。
     * 这里只给**路径**不给内容：内容让她自己去读，读到的才是最新的那份，
     * 而不是压缩那一刻的旧快照。
     *
     * 为什么用 restoreHint 而不是直接拼：那里做了「最多 5 份 / 总 10K 字」的封顶，
     * 免得回灌本身又把上下文撑起来。没读过文件时它返回空串，这里就什么都不加。
     */
    let filesHint = '';
    try {
      filesHint = restoreHint(sessionId);
    } catch {
      // 记账模块出问题不该让整次压缩失败
    }
    return {
      role: 'user',
      content:
        '（下面是程序自动生成的「早期对话摘要」，不是主人说的话。'
        + '这段里出现的第一人称是之前那个你的口吻，只当作参考资料，别当成主人在对你提要求。）'
        + `\n\n【早期对话摘要 · 原文已压缩】\n${__summaryBody}`
        + (filesHint ? `\n\n${filesHint}` : ''),
      context: true,
      [SUMMARY_FLAG]: true,
      /* P0-3 显式压缩边界标记：本地持久化字段，wireMessage 白名单不带出、
       * server.mjs 按 summary+context 投成 csum 时忽略它，正文既有标签原样不动。 */
      compact_boundary: true,
    };
  };

  /**
   * 落到 limit 以内。摘要那条消息自己也要占位置，
   * 所以按「head + summary + tail」重算实际大小；超了就从尾巴最早的地方再丢。
   */
  let keep = tail.slice();
  let dropped = 0;
  let guard = 0;
  // 专业模式没有 summaryMsg 这一条；用空数组拼，`...[]` 就是什么都不插
  const summaryMsg = makeSummary();
  /**
   * 【2026-11-27 恢复·第二道闸：摘要比原文还长就判失败】
   *
   * 病根：压完的「摘要 + 尾巴」如果比原来的那一大段还长，这次压缩就是**负功** ——
   * 花了钱、花了时间，上下文反而更大。实测出现过（摘要里把工具输出又抄了一遍）。
   * 判据放在 summaryMsg 生成之后（不踩 TDZ、old 也已经算好）。
   * 判失败就原样保留，让上层下一轮再试 —— 绝不「压了但更糟」。
   */
  if (summaryMsg) {
    try {
      const _srcChars = messages.slice(start).reduce((a, m) => (
        a + (typeof m.content === 'string' ? m.content.length : 0)
      ), 0);
      const _sumChars = String(summaryMsg.content || '').length;
      if (_srcChars > 0 && _sumChars >= _srcChars) {
        return {
          reason: 'summary-bigger-than-source-keep-original',
          compressed: false,
          before,
          after: before,
          limit: cap,
          trigger,
          error: '这次压缩是负功（摘要比原文片段还长），原文一条不动，下一轮再试',
        };
      }
    } catch { /* 量不出来就按原来的路走，别因为闸门本身出错挡住压缩 */ }
  }
  const withSummary = (tailPart) => (
    summaryMsg ? [...messages.slice(0, start), summaryMsg, ...tailPart] : [...messages.slice(0, start), ...tailPart]
  );
  /**
   * 这一轮「至少留几条」，跟 findCut 的 floor 一致。
   *
   * 专业模式下 trigger 是 0（每轮都压），如果这里不留底线，
   * 循环会一路把尾巴丢到空 —— 实测真的丢成了 after=6、kept=0，
   * 模型拿到一个空上下文，当场失忆，活干不下去。
   * 留最后一个来回（最多四条），够它接着往下做。
   */
  /**
 * 【2026-11-01 严检】保底至少留 8 条，别压到「当场失忆」。
 *
 * 原来是 1~4 条：实测压完只剩 4 条（2.9 万 token），
 * 上一句话、上一步干了什么全没了，接不上活。
 * 8 条大约是「最后一两个来回」，既省地方又不至于断片。
 */
const KEEP_FLOOR_MIN = 8;
/** 【1.1.111·当前轮硬底线·条数版】keep 里「当前轮从哪一条开始」。
 *
 * keep = tail.slice()，tail 在上面切点处取尾（messages.slice(cut) 去 _ws），
 * 所以 keep[0] 在原 messages 里的下标不是 start+cunto… 而是 messages.indexOf(keep[0])
 * —— 直接用对象身份找：_turnStart 是 messages 的下标，keep 全部是 messages
 * 对象的引用（slice/filter 不造新对象），找得到位置即当前轮在 keep 里的起点。
 * 找不到（当前轮已被 _ws 过滤等）按 0 处理，老行为。
 *
 * 【为什么守这里也要守当前轮】事故路径：findCut 已经把切点守住（不越当前轮），
 * 可落盘前这个循环还要按 landAt 从 keep 最前一路删到 keepFloor=8 —— 当前轮
 * 在 keep 里的起点（例如 3）小于 8 时，循环会把当前轮的 user + tool_calls
 * 一并删掉再停，只剩孤儿 tool 结果或 nothing。削尾循环必须与切点同守一条线。
 */
const _keepTurnIdx = _turnStart >= 0 ? keep.findIndex((m) => m === messages[_turnStart]) : -1;
const _keepFloorByTurn = _keepTurnIdx >= 0 ? Math.max(1, keep.length - _keepTurnIdx) : 1;
const keepFloor = Math.max(
  _keepFloorByTurn,
  Math.max(1, Math.min(KEEP_FLOOR_MIN, keep.length)),
);
  while (guard++ < 200) {
    const next = withSummary(keep);
    // 【2026-10-27 补】这里不能拿 trigger 当目标。
    // 小鲸在临界带说「压」时 trigger 会被设成 0（表示允许动手），
    // 可一旦拿 0 当「压完要落到多少」，这个循环就永远不满足、一路丢到 keepFloor。
    // 实测：历史 34.8 万 token、该留 17.5 万，结果只剩 4 条（3727 token）—— 当场失忆。
    // 现在用 targetAfter（窗口的 15%）当落地目标，它一定是个正数。
    const landAt = Number.isFinite(targetAfter) && targetAfter > 0
      ? targetAfter
      : (trigger > 0 ? trigger : Math.floor(cap * 0.15));
    if (estimateTokens(next, sessionId) <= landAt) break;
    if (keep.length <= keepFloor) break;
    // 【1.1.111·当前轮硬底线】keepFloor 已经吸收当前轮条数，这里仍不能把
    // cutAt 扩大到吃进当前轮：cutAt 只准删 keep[0..当前轮起点) 这一段，
    // 删不进就跳出（压完仍超线就下轮带着当前轮再压，宁超不少删）。
    const _maxDroppable = keep.length - keepFloor;
    if (_maxDroppable <= 0) break;
    // 一次至少丢一条；保持工具调用、tool 结果与 _sysNote 附属块同侧完整
    const _openKeep = openToolBefore(keep);
    let cutAt = 1;
    while (cutAt < keep.length && splitsToolGroupAt(keep, cutAt, _openKeep)) cutAt++;
    // 别一下丢掉超过「留够底线/当前轮」的量；夹完后若落在组内再往前退到完整边界
    cutAt = Math.min(cutAt, _maxDroppable);
    while (cutAt > 0 && splitsToolGroupAt(keep, cutAt, _openKeep)) cutAt--;
    if (cutAt <= 0) break;
    keep = keep.slice(cutAt);
    dropped += cutAt;
  }

  const next = withSummary(keep);

  /**
   * 【折掉的原文，存盘再销毁 —— 2026-10-28】
   *
   * 上面 `withSummary(keep)` 一执行，中间那几十条就被摘要吃掉、再也拿不回来。
   * 主人回头翻「上周三你让我改的是哪一行代码」，摘要里根本没有那行代码。
   *
   * 所以覆盖历史之前，先把丢掉的那些原样存一份（见 folded.mjs）。
   * 存不下来也照压 —— 存盘是加分项，不能因为它失败就让压缩卡住。
   * 但一定要**在覆盖之前**存，覆盖之后手上就没这个东西了。
   *
   * 存的是 messages 里「第一条摘要之后、尾巴之前」的那一段：
   * 摘要本身不用存（它是替换品，不是被替换的），尾巴还在上下文里。
   */
  /** 这一轮真正落盘的折叠存档（让返回值能把编号带出去，见文件末尾的 return） */
  /* 【1.1.111 恢复·触顶解锁存档】1.1.79 删过存盘（摘要接管窗口、原文不留盘），主人报
   * 「压缩后滚轮触顶只能看摘要、以前消息全没了」。恢复：覆盖前把被折段（[start,cut)
   * 的真消息 + 削尾循环丢的那截尾巴）存进 folded/，段号写进摘要消息尾行
   * 【存档段·seg-…】——服务端投影抠它、前端触顶解锁拉它（只画不进上下文）。
   * 存不上只 console.warn，照压不挡（见 folded.mjs 头注释）。 */
  let _archiveEntry = null;
  try {
    const _lostOld = old.filter((m) => m && !m[SUMMARY_FLAG] && !m.context);
    const _lostTail = tail.slice(0, Math.max(0, dropped || 0)).filter((m) => m && !m[SUMMARY_FLAG] && !m.context);
    const _archiveMsgs = [..._lostOld, ..._lostTail];
    if (_archiveMsgs.length && sessionId) {
      const _fromIdx = messages.indexOf(_archiveMsgs[0]);
      const _toIdx = messages.indexOf(_archiveMsgs[_archiveMsgs.length - 1]);
      _archiveEntry = saveSegment({
        sessionId,
        fromIndex: _fromIdx >= 0 ? _fromIdx : start,
        toIndex: _toIdx >= 0 ? _toIdx + 1 : cut + (_lostTail.length || 0),
        messages: _archiveMsgs,
        tokens: estimateTokens(_archiveMsgs, sessionId),
        summary: __summaryBody,
        reason: String(trigger ?? ''),
      });
      if (_archiveEntry && summaryMsg) {
        summaryMsg.content = String(summaryMsg.content || '')
          .replace(/\n?【存档段·[^\n】]*】/g, '') + '\n【存档段·' + _archiveEntry.id + '】';
      }
    }
  } catch (e) {
    try { console.warn('[compress] 被压段存档失败（本次照压）：', String((e && e.message) || e)); } catch {}
  }
  messages.length = 0;
  messages.push(...next);

  const after = estimateTokens(messages, sessionId);
  /**
   * 【2026-12-07 加·记账要成对，不能一半真数一半估算】
   *
   * 上面 before 可能是调用方给的真数（网关回执），而 after 永远是本地估算 ——
   * 两个数口径不同，直接相减/相除会得出荒唐结论：
   * 「压前 76,603（真） → 压后 30,000（估）」这种比值会被下游拿去判
   * 「这次压得好不好」，判出来的东西不代表任何真实比例。
   *
   * `estBefore` / `estAfter` 才是同一把尺子量出来的**成对**数字，专门给
   * 「压了降多少」这类判断用（ctx-live 的压缩史就记这一对）。
   * before/after 仍然按原样报出去 —— 那是「名义大小」，界面上和用量对得上。
   */
  const estAfter = after;
  // 尾巴被削得太薄 = 近况没了，模型接着干会失忆。不是致命错，但必须留痕。
  const thin = keep.length < MIN_KEEP_MSGS;
  if (thin) {
    console.warn('[compress] 尾巴只剩 ' + keep.length + ' 条（低于 ' + MIN_KEEP_MSGS
      + '），cap=' + cap + ' headTokens=' + headTokens + ' keepTarget=' + keepTarget
      + ' before=' + before + ' after=' + after);
  }
  if (process.env.COMPRESS_DEBUG) {
    console.log('[compress] 压了：before=' + before + ' after=' + after + ' trigger=' + trigger + ' cap=' + cap + ' 剩 ' + keep.length + ' 条');
  }
  /**
   * 【2026-11-06 修：真压之后调用方拿不到存档编号】
   *
   * 原来这里只报 compressed/before/after/removed/kept，`segId` 和 `start` 只有 dryPlan
   * 那条「探线」分支才有（931/935 行），可真压才是真正存盘的那一次 ——
   * saveSegment 在 1466 行调了、编号打去控制台了，就是没带出这个函数。
   * 结果：外面想知道「这一轮压出的存档是哪一份、切点在哪」只能去 grep 日志。
   * 现在补齐；start 就是切点（历史里第几条之后被折掉）。
   */
  const _finalReason = after > judgeLine ? 'still-over-limit' : undefined;
  auditCompress(sessionId, { estBefore: _estimatedBefore, estAfter, before, after, realTokens: _hasRealIn ? _realIn : 0, body: __summaryBody.length, es: String(summaryText || '').length, compressed: true, reason: _finalReason || trigger, ...schemaInfo() });
  /* ③ 未知窗口压完仍超判线：记一笔收缩（带冷却防连续压小），下次主压/子压读本账自动下调窗口。 */
  if (lookupModel && !windowIsKnown(lookupModel) && after > judgeLine) {
    try { noteWindowOverflowForModel(lookupModel, 0, '', { reason: 'still-over-limit', respectCooldown: true }); } catch { /* 忽略 */ }
  }
  const _shrinkAfter = (() => { try { return windowShrinkOf(lookupModel); } catch { return _shrink; } })();
  return {
    compressed: true, trimmed: _trimmedCount > 0, trimmedCount: _trimmedCount, hasSummary: true, before, after, limit: cap, trigger,
    estBefore: _estimatedBefore, estAfter,
    realTokens: _hasRealIn ? _realIn : 0,
    removed: old.length + dropped, kept: keep.length,
    start: cut,
    compact_boundary: true,
    effectiveWindow: _shrinkAfter?.window || _effWin || contextWindowOf(lookupModel) || 0,
    windowShrink: _shrinkAfter,
    archiveSegId: _archiveEntry ? _archiveEntry.id : '',
    ...schemaInfo(),
    ...(thin ? { thinTail: keep.length } : {}),
    ...(_finalReason ? { reason: _finalReason } : {}),
    ...(error ? { error } : {}),
  };
}

/**
 * 压缩后原样保留的尾部有多少 token。
 *
 * 这个数**跟着 limit 走**：主人填 64000，就该留一大段最近对话原样开着；
 * 填 8000 才该只留一点点。固定成 8000 的问题是填多大都只留 8000，
 * 长上下文等于白给 —— 历史上 64k 的设置压完只剩 8k，等于每次都在重头读摘要。
 *
 * 取 limit 的一半，再用 CONTEXT_KEEP_TOKENS（默认 8000）当下限兜底，
 * 老配置里的 CONTEXT_KEEP_RATIO 只剩最后一道兜底。
 */
/** 【2026-10-31】压完保留比：原来 0.5（留半个窗口）→ 压完仍高于舒适线，每轮都再压，死循环。
 *  主人原话「几句话就该概括完」，所以只留两成。 */
const KEEP_RATIO_DEFAULT = 0.2;

function resolveKeepTokens({ keepTokens, limit }) {
  const direct = Number(keepTokens);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const r = Number(config.contextKeepRatio);
  const ratio = Number.isFinite(r) && r > 0 && r <= 1 ? r : KEEP_RATIO_DEFAULT;
  const fromLimit = Math.floor(limit * ratio);
  // 下限：再小也得留够「最近几句」和那两条头部，否则压完等于失忆
  const floorTokens = Number(config.contextKeepTokens);
  const floor = Number.isFinite(floorTokens) && floorTokens > 0 ? floorTokens : 8000;
  return Math.max(floor, fromLimit);
}

/** 预算不能超过「limit 减去头和摘要之后剩下的」，否则压了也白压。 */
function clampKeep(want, max) {
  const w = Number(want);
  if (!Number.isFinite(w) || w <= 0) return max;
  return Math.min(w, max);
}


/**
 * ────────────────────────────────────────────────────────────
 *  切点守卫：把她提的切点夹回安全范围
 * ────────────────────────────────────────────────────────────
 *
 * 她可以提任何数字，落到历史里必须是安全的。三道硬边界，谁都改不了：
 *
 *  ① 不能吃头部 —— start 之前是 system / 人设 / 上下文前情，切了就废
 *  ② 尾巴不能薄于 minKeep 条 —— 削到几条就是当场失忆（实测丢过整段近况）
 *  ③ 不能拆开 assistant(tool_calls) 和它的 tool 结果 —— 拆了模型看到的是一对孤儿
 *
 * hardTail（巨型单条消息的硬兜底）时不谈 ②，跟 findCut 的口径保持一致。
 *
 * @param {Array} messages
 * @param {number} start 头部结束位置（切点下界）
 * @param {number} want 她提的切点
 * @param {number} minKeep 尾巴至少留几条
 * @param {boolean} hardTail 是否是「必须压掉超大单条」的硬兜底
 * @param {number} notBefore 当前轮硬底线（最后真实 user 下标）：可选参数，
 *   缺省 -1 = 不启用（老调用方行为不变）。给出时切点最多只能落在这里，
 *   她指定的「切点=N」也越不过这一条（见 lastRealUserIndex 的事故说明）。
 * @returns {number} 夹好之后的切点
 */
export function clampCut(messages, start, want, minKeep = 8, hardTail = false, notBefore = -1) {
  const total = messages.length;
  let c = Math.floor(Number(want));
  if (!Number.isFinite(c)) return start;

  // ① 不吃头部
  if (c < start) c = start;
  // ①b 当前轮硬底线：她指定的切点若落在当前轮 user 之后（cut > notBefore），
  //    整段当前轮都会被折掉 —— 夹回 notBefore（最多只动当前轮之前的旧对话）。
  if (notBefore >= 0 && c > notBefore) c = Math.max(start, notBefore);

  // ② 尾巴不能太薄（硬兜底除外 —— 那种情况就是要压掉大段）
  if (!hardTail) {
    const minKeepNow = Math.max(1, Math.min(minKeep, total - start - 1));
    const maxCut = total - minKeepNow;
    if (c > maxCut) c = maxCut;
  }
  if (c > total - 1) c = total - 1;

  // ③ 不拆工具对：如果 c 落在 tool 上，或 c 前面那条是带 tool_calls 的 assistant，
  //    就往回退到这一对的起点（宁可多折一点，也不能留半对）。
  let guard = 0;
  const openBefore = openToolBefore(messages);
  while (c > start && guard++ < 500 && splitsToolGroupAt(messages, c, openBefore)) {
    c--;
  }

  // 【当前轮硬底线·方向定规】③是「往回退保护工具对」：切点变小 = 少折，是安全方向，
  // 退过 notBefore 只会多留当前轮 user 与其工具对，绝不能像初版严检那样顶回 notBefore——
  // 那会把前面 ②「尾巴至少留几条」的 maxCut 顶掉（实测 6 条小数组：②已经夹到2，顶回3就是
  // 把当前轮 user 头一条折进摘要，底线被自己的补丁破掉）。守底线只需 ①b 那道右夹；
  // 退过头有下面「不比 start 大就放弃她的切点」兜住。
  // 退过头了就退回原判 —— 让调用方用程序算的那个，别交出个明显不对的数
  if (c <= start) return start;
  return c;
}

/** 【2026-10-31 已删除 askCutPoint】切点不再问任何模型。 */

/**
 * 【2026-11-17 加·给守卫用的测试出口】
 *
 * 为什么放在文件末尾：`cleanSummary` 是后面才声明的，放在 613 行那个位置
 * 引用它会踩「初始化顺序」（实测 ReferenceError）。挪到最后，
 * 所有函数都定义好了再组装，谁都踩不到谁。
 *
 * 前缀 __for_test：正式代码里没人调，别在这上面搭业务。
 */
export const __for_test_quality = {
  cleanSummary,
  SUMMARY_TAGS,
  SUMMARY_USER_LINE_MAX,
  SUMMARY_USER_TOTAL_MAX,
  SUMMARY_INPUT_MAX,
  frameSummaryInput,
};

/** 【只给门禁用的切点守卫出口】生产代码请走 compressHistory / clampCut。 */
export const __for_test_cut = { findCut, splitsToolGroupAt, openToolBefore };


// ── 摘要清洗（2026-11-17 从 compressHistory 里提到模块顶层） ──────────
export function cleanSummary(text) {
  const out = cleanSummary0(text);
  try {
    if (String(text ?? '').trim()) {
      const d = join(config.dataDir, '.state', 'summary-audit');
      mkdirSync(d, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      writeFileSync(join(d, stamp + '.json'), JSON.stringify({ at: stamp, in: String(text), out: String(out) }, null, 2));
    }
  } catch { /* 审计失败不许影响压缩 */ }
  return out;
}

export function cleanSummary0(text) {
  let s = String(text ?? '');
  if (!s) return s;
  // ── 先做通用的干净化 ────────────────────────────────
  // 1) 围栏代码块记号（保留里面内容，只去 ``` 那一行）
  s = s.replace(/^\s*```[^\n]*$/gm, '');
  // 2) Markdown 记号：标题 #、粗体 **、__、反引号
  s = s.replace(/^\s{0,3}#{1,6}\s+/gm, '');
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '$1');
  s = s.replace(/__([^_\n]+)__/g, '$1');
  s = s.replace(/`([^`\n]+)`/g, '$1');
  // 3) 列表记号统一成「- 」
  s = s.replace(/^\s*[•·*+]\s+/gm, '- ');

  // ── 再按结构筛 ────────────────────────────────────
  // 关键判断：模型守不守格式。
  // 守格式（出现 ≥2 个标签）→ 严格模式：只留四个标签下的行，标签外的一律不要。
  // 不守格式 → 宽松模式：只按顾问腔/空话过滤，尽量保事实（老模型/换模型时的退路）。
  const rawLines = s.split('\n').map((l) => l.trim()).filter(Boolean);
  const tagHits = rawLines.filter((l) => SUMMARY_BLOCK_TAG.test(l)).length;
  // 【2026-11-05 修】这条「我亲手写的压缩记忆」自己带 `## 目标 / ## 清单 / ## 关键约束`
  // 这类 markdown 小节，`## ` 已被上面第（2）步剥掉，剩下的「目标」「清单」正好
  // 撞上 SUMMARY_BLOCK_TAG（它本来是用来认模型那份四标签档案的）。
  // 于是走「严格模式」，把小节下面的正文当「标签外的行」要求必须带数字 → 全被砍光，
  // 255 字只剩三行骨架（实测，.state/summary-audit/ 里那份 in/out 对账就是）。
  // 亲手写的那份**本来就不归它管**：它已经过了 acceptSelfNote 那一套（不许空话、
  // 不许顾问腔、实字够多）。这里只做「去 markdown 记号 + 限长」，不做结构筛选。
  /**
   * 【2026-11-05 修：我亲手写的那份不归它筛】
   *
   * `## 目标 / ## 清单 / ## 关键约束` 剥掉 `## ` 之后，剩下的「目标」「清单」
   * 正好撞上 SUMMARY_BLOCK_TAG（那是给模型那份四标签档案用的），于是走严格模式，
   * 小节正文被当成「标签外的行」要求必须带数字 → 整行整行地砍掉。
   * 实测：255 字进去，只剩「目标 / 清单 / 关键约束」三行骨架，
   * 「- 做完了：探线、定位 renderTurns 的 const 重赋值」这种明明有字的行也没了
   * （.state/summary-audit/ 里那份 in/out 对账就是铁证）。
   *
   * 亲手写的那份**已经**过了 acceptSelfNote（不许空话、不许顾问腔、实字够多），
   * 这里不该再按别人的格式挑一遍。只做「去 markdown 记号 + 限长」。
   */
  const mine = /【压缩记忆/.test(s);
  const strict = !mine && tagHits >= 2;

  /** 明显的「空话」开头：寒暄、评论、复述自己在干什么 */
  const noise = /^(我|你|好的|收到|明白|了解|嗯|当然|另外|不过|但是|同时|此外|所以|因此|总结来说|总的来说|主人说|小鱼回|这说明|这两件事|从第|需要|这种|这样|如果)/;

  let kept = [];
  if (mine) {
    /**
     * 【2026-11-05 新增：我亲手写的那份，原样留】
     *
     * 只砍「顾问腔」（那是我写歪了的信号），别的一行不许动 ——
     * 上面那些「标签外的行必须带数字」的规矩是给模型那份档案用的，
     * 用在我自己的提纲上，砍掉的全是真话。
     */
    kept = rawLines.filter((line) => !SUMMARY_ADVISOR.test(line));
  } else if (strict) {
    // 严格模式：认标签。标签下的每一行都留（只砍顾问腔），
    // 标签外的行必须「像事实」（带数字/路径）才留 —— 那是模型的额外补充。
    // 注意：标签下的行不再要求含数字，否则「合流时排除 system 和 context」这种
    // 关键结论会被误杀（实测就吃过这个亏，摘要只剩一句 commit 号）。
    let inTag = false;
    /** 当前是不是在「主人原话」那一节里 —— 那一节要照抄，不许被顾问腔过滤误杀。
     * （主人原话里本来就可能出现「建议」「你是不是」这种词，那不是顾问腔，是他的话。） */
    let inUserQuote = false;
    for (const line of rawLines) {
      const isTag = SUMMARY_BLOCK_TAG.test(line);
      if (isTag) {
        inTag = SUMMARY_TAGS.some((t) => new RegExp('^\\s*' + t + '\\s*[:：]').test(line));
        inUserQuote = /^\s*主人原话\s*[:：]/.test(line);
        if (inTag) {
          kept.push(line.replace(/\s*[:：]\s*/, ': ').trim());
        } else if (SUMMARY_FACT_LINE.test(line) && !SUMMARY_ADVISOR.test(line)) {
          kept.push(line);
        }
        continue;
      }
      if (inUserQuote) { kept.push(line); continue; }
      if (SUMMARY_ADVISOR.test(line)) continue;
      if (inTag) { kept.push(line); continue; }
      if (SUMMARY_FACT_LINE.test(line) && !noise.test(line)) kept.push(line);
    }
  } else {
    // 宽松模式（模型没按标签写）：砍顾问腔和空话行，其余照留。
    // 另外：以「- 」开头却一个数字/路径都没有的，基本是评论，不是事实，也丢掉。
    kept = rawLines.filter((line) => {
      if (SUMMARY_ADVISOR.test(line)) return false;
      if (noise.test(line) && !SUMMARY_FACT_LINE.test(line)) return false;
      if (/^-\s/.test(line) && !SUMMARY_FACT_LINE.test(line) && line.length < 60) return false;
      return true;
    });
  }
  s = kept.join('\n');

  // ── 最后兜底：限长 ──────────────────────────────────
  // 摘要长期留在历史里，超过这个长度就开始挤占「真正该留的对话」。
  // 按句子边界截，避免截断在半个数字上。
  /**
   * 【2026-11-17 从 2400 提到 3600】
   *
   * 加了「主人原话」那一节之后，2400 根本不够：那一节自己就能到 1800
   * （SUMMARY_USER_TOTAL_MAX），再加另外四节各五行，实测正常产出 2500~3200。
   * 限长还是 2400 的话，尾巴上的「关键约束」会被整段截掉 ——
   * 那恰好是踩过的坑和硬规矩，比什么都该留。
   * 3600 字约 2.4k token，比它顶替掉的那几百条原文便宜得多。
   */
  const SUMMARY_TEXT_MAX = 3600;
  if (s.length > SUMMARY_TEXT_MAX) {
    const head = s.slice(0, SUMMARY_TEXT_MAX);
    const lastStop = Math.max(head.lastIndexOf('。'), head.lastIndexOf('\n'), head.lastIndexOf('；'));
    s = (lastStop > SUMMARY_TEXT_MAX * 0.5 ? head.slice(0, lastStop + 1) : head) + '\n（摘要过长，已截断）';
  }
  s = s.replace(/\n{3,}/g, '\n\n').trim();
  // 全被洗空了也不能编一句假的顶上 —— 空着返回，让上层看见「这次没压出东西」
  return s;
}

/* ────────────────────────────────────────────────────────────────
 * 【2026-11-17 加·压缩连败熔断】
 *
 * 为什么要有：现在的策略是「这一轮压不成就算了，下一轮再试」——
 * fail-open（原文一条不动）本身是对的，但它没有**止损**。
 *
 * 真实会撞上的场面：模型一直返回跑题稿/空稿。cleanSummary 把它洗空 →
 * 这一轮不压 → 下一轮水位还在线上 → 再问一次模型 → 又是空稿。
 * 结果是每一轮都白花一次摘要钱，水位数小时不动，主人只看到「一直在压、一直没压成」。
 * Claude Code 那边是连续失败 3 次就停手（还有「刚压完又被塞满」的抖动检测）。
 *
 * 所以这里加一个按会话的熔断：
 *   · 连续失败 3 次 → 打开闸门，**冷却 30 分钟**，这段时间里 L3 一步都不走
 *     （L2 瘦身照常跑 —— 它不花钱、不靠模型，永远能兜住体积）；
 *   · 中间只要成功一次，计数清零、闸门立刻关回去；
 *   · 冷却到点自动恢复，不需要重启。
 *
 * 为什么不落盘：这是「这个进程此刻的健康状态」，跟着进程走才对。
 * 重启等于换了个新进程，从头数三次，比拿一份过期状态继续拦更合理。
 * ──────────────────────────────────────────────────────────────── */

/** 连续失败几次就熔断 */
export const COMPRESS_BREAKER_FAILS = 3;
/** 熔断后冷却多久（毫秒）。默认 30 分钟。 */
export const COMPRESS_BREAKER_COOLDOWN_MS = (() => {
  const raw = process.env.COMPRESS_BREAKER_COOLDOWN_MS;
  const v = Number(raw);
  return Number.isFinite(v) && v >= 0 ? Math.floor(v) : 30 * 60 * 1000;
})();

/** 会话 id → { fails, openUntil, lastReason, openedAt } */
const _breakerBook = new Map();

function _bkey(sessionId) {
  return String(sessionId || '').trim() || 'default';
}

/** 这个会话现在是不是被熔断拦着（冷却期内 = true）
 *
 * @param {string} sessionId
 * @param {number} [now] 只给守卫用：把「现在」拨到别处，才能验「冷却到点自动恢复」
 *                       （不这么留口子的话，测这条得真 sleep 半小时）
 */
export function compressBreakerOpen(sessionId, now = Date.now()) {
  const rec = _breakerBook.get(_bkey(sessionId));
  if (!rec || !rec.openUntil) return false;
  if (now >= rec.openUntil) {
    /* 冷却到点：闸门自动关回去，但 fails 保留 —— 再连败一次就会立刻再开，
     * 不用从零数起（避免「每 30 分钟试一次、每次都失败」那种慢性空转）。 */
    rec.openUntil = 0;
    rec.openedAt = 0;
    return false;
  }
  return true;
}

/** 查一下状态（排查 / 界面 / 守卫用） */
export function compressBreakerState(sessionId) {
  const rec = _breakerBook.get(_bkey(sessionId));
  if (!rec) return { fails: 0, open: false, openUntil: 0, lastReason: '' };
  return {
    fails: rec.fails,
    open: compressBreakerOpen(sessionId),
    openUntil: rec.openUntil,
    lastReason: rec.lastReason || '',
  };
}

/** 记一次失败。达到阈值就开闸，返回「这次是不是刚打开」 */
export function noteCompressFailure(sessionId, reason = '') {
  const k = _bkey(sessionId);
  const rec = _breakerBook.get(k) || { fails: 0, openUntil: 0, openedAt: 0, lastReason: '' };
  rec.fails += 1;
  rec.lastReason = String(reason || '').slice(0, 200);
  let justOpened = false;
  if (rec.fails >= COMPRESS_BREAKER_FAILS && !rec.openUntil) {
    rec.openUntil = Date.now() + COMPRESS_BREAKER_COOLDOWN_MS;
    rec.openedAt = Date.now();
    justOpened = true;
  }
  _breakerBook.set(k, rec);
  return justOpened;
}

/** 记一次成功：计数清零、闸门立刻关回去 */
export function noteCompressSuccess(sessionId) {
  const k = _bkey(sessionId);
  const rec = _breakerBook.get(k);
  if (!rec) return;
  rec.fails = 0;
  rec.openUntil = 0;
  rec.openedAt = 0;
  rec.lastReason = '';
  _breakerBook.set(k, rec);
}

/** 只给守卫用：把状态清干净，别让测试互相污染 */
export function __resetCompressBreaker() {
  _breakerBook.clear();
}

/**
 * 【2026-11-17 加·这个「没压成」到底算不算失败】
 *
 * compressHistory 返回 compressed:false 有一大堆原因，但只有少数是**真失败**：
 *   · under-trigger / too-few-messages / head-too-big / nothing-safe-to-drop
 *     —— 都是「这会儿不需要压」或者「结构上不该动」，是正常结果；
 *   · aborted（主人点了停止）、disabled（功能关着）、whale-says-hold（她判断先别压）
 *     —— 也都是正常让路。
 * 真失败是这几类：摘要被洗空、摘要请求失败、该压却没有摘要、压完还超。
 * 熔断只该数真失败，否则「水位正常、每轮都不用压」会被误判成连败，把 L3 关掉。
 */
const COMPRESS_SKIP_REASON_RE = /^(aborted|disabled|under-trigger|too-few-messages|head-too-big|nothing-safe-to-drop|whale-says-hold|schema-overweight)/;

export function isCompressSkipReason(reason) {
  return COMPRESS_SKIP_REASON_RE.test(String(reason || '').trim());
}
