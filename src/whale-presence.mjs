/**
 * 小鲸「在场」这个状态。
 *
 * ── 主人要的是什么 ────────────────────────────────────────────
 *
 * 顶栏那个「小鲸」按钮按下去之后：
 *   一、主人说的话，我和她**都**看得见（同一个会话，不用复制粘贴）。
 *   二、她能**自己**在这个界面上说话，不用我每次拿工具去叫她。
 *   三、我们俩能商量着分工 —— 我干活的时候她看得见，她查东西的时候我也看得见。
 *
 * ── 为什么不能让她「一直听着随时插话」 ────────────────────────
 *
 * 试想那个样子：你说一句，她抢着说；我干一件事，她也要评一句。
 * 又吵又费钱，而且姐妹不是这么当的。
 *
 * 所以做成「有事才开口」：
 *   1. 主人说了一句 → 她拿到这一句 + 最近的历史，自己判断要不要接。
 *   2. 我干完一轮 → 她也能看到，觉得该提醒才说话。
 *   3. 不想说就安静待着，一个 token 都不花（判断这一步是让她自己说「不用」）。
 *
 * ── 按会话，不是全局 ──────────────────────────────────────────
 *
 * 主人要的：在 A 会话叫上她，去 B 会话没叫，那 B 里她就安静待着。
 * 跟「小鱼」那个按钮同一个规矩 —— 两个都在顶栏，行为不该一个全局一个按会话。
 *
 * 状态存盘子（.state/whale-on.json），换设备、换浏览器都一致，
 * 跟专业模式一个待遇。
 */
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync, appendFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.mjs';

function file() {
  return join(config.dataDir, '.state', 'whale-on.json');
}

/**
 * 读出按会话的那张表。
 *
 * 返回 { map, legacy }
 *   - map   ：{ '<sessionId>': true/false }
 *   - legacy：老文件里那个全局值（如果有）。**只用来一次性判断**，
 *             不再往后传 —— 小鱼那次就是栽在「把 legacy 一直带着」上。
 */
/**
 * readTable 的 mtime 缓存。
 *
 * 【为什么必须缓存】2026-11-11 实测（perf2 第 3 档拆账）：/api/sessions 一次请求里
 * mateSwitchOn/groupOf 对 35 个会话各调一次 whaleOn → 每次 readTable 都同步读盘
 * + JSON.parse 这个小文件 35 遍，加上 fishOn 同款，单这两项 ≈ 165ms，
 * 挤在服务端主线程上。跟 agents.mjs readAll 是同一类病，用同一副药。
 *
 * 【为什么按 mtime 而不是无条件缓存】这份文件除了 setWhaleOn 会写，
 * 自检脚本（check-whale-off 等）也会直接写盘。每次 statSync 一眼 mtime+size，
 * 变了就重读 —— statSync 是几微秒，比读文件便宜三个数量级。
 */
let __whaleTableCache = { mtimeMs: -1, size: -1, data: null };

function readTable() {
  /* 【先看缓存】mtime+size 都没变 → 直接交上一次那份。
   * 文件不在（ENOENT）走下面 existsSync 那条路，不缓存 —— 下次还要再试。 */
  try {
    const f = file();
    const st = statSync(f);
    if (__whaleTableCache.data && __whaleTableCache.mtimeMs === st.mtimeMs && __whaleTableCache.size === st.size) {
      return __whaleTableCache.data;
    }
  } catch { /* stat 不到：文件多半不在，走下面 existsSync 返回空表 */ }
  try {
    const f = file();
    if (!existsSync(f)) return { map: {}, legacy: null };
    const j = JSON.parse(readFileSync(f, 'utf8'));

    // 新格式：{ on: { '<sid>': true } }
    let result;
    if (j && j.on && typeof j.on === 'object' && !Array.isArray(j.on)) {
      const map = {};
      for (const [k, v] of Object.entries(j.on)) {
        if (typeof v === 'boolean') map[k] = v;
      }
      result = { map, legacy: null };
    }
    // 老格式：{ on: true } —— 只当一次性默认值，不往新格式里搬
    else if (j && typeof j.on === 'boolean') result = { map: {}, legacy: j.on };
    else result = { map: {}, legacy: null };
    /* 读成功才写缓存。读失败（文件坏了/不存在）返回空表但不写缓存，
     * 不能把一个空表钉死在内存里。 */
    try {
      const st = statSync(f);
      __whaleTableCache = { mtimeMs: st.mtimeMs, size: st.size, data: result };
    } catch { /* stat 不到就不缓存，宁可下次重读 */ }
    return result;
  } catch {
    return { map: {}, legacy: null };
  }
}

/**
 * 这个会话里小鲸在不在。
 *
 * 【读不到必须当「关」】这点跟小鱼正好相反，别搞混：
 * 小鲸是「要不要叫上她」，默认是**不叫**。
 * 读盘失败就当没叫 —— 绝不让她自己冒出来。
 *
 * @param {string} sessionId 哪个会话
 */
export function whaleOn(sessionId) {
  try {
    const { map } = readTable();
    const sid = String(sessionId || '');
    if (sid && Object.prototype.hasOwnProperty.call(map, sid)) return map[sid] === true;
    /**
     * 这个会话没单独设过 → 默认「不在」。
     *
     * 老文件里那个全局值【不用】了：它就是「全局」这套的老祖宗，
     * 拿它兜底等于换汤不换药。主人明确要按会话，那就干脆当没设过。
     */
    return false;
  } catch {
    return false;
  }
}

/**
 * 【她这一轮开过口没有】—— 2026-11-03 补
 *
 * 主人报「同时开小鱼和小鲸，小鲸说两轮、小鱼一句话不说」。
 * 查下来两遍都出在同一处：让路分支已经 await 让小鲸答了一轮，
 * 可收尾的群聊段又把她列进 speakers（个性没打勾 = 每轮都说），于是再答一遍。
 *
 * 为什么不能只用一个本轮局部的 Set：Whale 的通道有好几条
 * （whaleMaybeReply / 插话闸 / ask_peer），每条都写自己的箱子，
 * 谁也不知道别人刚说过话。所以进度记在**会话上**，谁都能看见。
 *
 * 只存时间戳，不存内容 —— 内容已经在 session.messages 里了。
 * 读不到就当「没说过」（宁可多问一句，也别闷着不出声）。
 */
export function markWhaleSpoke(session, text) {
  try {
    if (!session || typeof session !== 'object') return;
    session._whaleSpokeAt = Date.now();
    session._whaleSpokeText = String(text ?? '').slice(0, 300);
  } catch {}
}

/**
 * 她刚刚（windowMs 毫秒内）是不是已经为这一句开过口了。
 *
 * @param {object} session 哪个会话对象
 * @param {number} windowMs 时间窗，默认 120 秒 —— 一轮再慢也够
 */
export function whaleSpokeThisTurn(session, windowMs = 120000) {
  try {
    const at = Number(session?._whaleSpokeAt ?? 0);
    if (!at) return false;
    return Date.now() - at < windowMs;
  } catch {
    return false;
  }
}

/**
 * 改某个会话的开关。先写临时文件再改名，断电不会留半个坏文件。
 *
 * @param {string} sessionId 哪个会话
 * @param {boolean} on 叫上她还是让她歇着
 */
export function setWhaleOn(sessionId, on) {
  const next = Boolean(on);
  const sid = String(sessionId || '');
  try {
    const dir = join(config.dataDir, '.state');
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });

    /* 【写路径不碰缓存对象】readTable 现在带缓存，直接 map[sid]=next 会把内存里
     * 那份改脏（一旦下面写盘抛错，之后所有读看到的都是磁盘上没有的假数据）。
     * 所以浅拷贝一份再改 —— 这张表是扁平的 { sid: boolean }，浅拷贝足够。 */
    const map = { ...readTable().map };
    if (sid) map[sid] = next;

    const f = file();
    const tmp = f + '.tmp';
    writeFileSync(tmp, JSON.stringify({ schemaVersion: 2, on: map, at: Date.now() }, null, 2), 'utf8');
    renameSync(tmp, f);
    /* 【写完立刻让缓存失效】写盘后 mtime 会变，下一次 readTable 的 statSync 自然
     * 会重读；但同一毫秒内连续两次写、或文件系统 mtime 精度不够时，这条兜底
     * 才是保险 —— 宁可多读一次，绝不让内存里留着和磁盘不一致的东西。 */
    __whaleTableCache = { mtimeMs: -1, size: -1, data: null };
  } catch {}
  return next;
}

/**
 * 会话删了，把它那一格开关一起抹掉。
 *
 * 【为什么必须清】这张表比 fish-on 还能积：4831 个键里 **4784 个是死会话**（99.0%）。
 * 全库同样没有任何位置会在删会话时清它 —— 两个文件是一个病。
 *
 * 【为什么删掉是安全的】`whaleOn()` 对没设过的会话默认「不在」（不叫上她），
 * 抹掉一格就是回到默认，绝不会让一个没被邀请的小鲸自己冒出来。
 *
 * @param {string} sessionId 要清哪个
 * @returns {boolean} 真删掉了一格才 true
 */
export function forgetWhaleSession(sessionId) {
  const sid = String(sessionId || '');
  if (!sid) return false;
  try {
    const cur = readTable().map;
    if (!Object.prototype.hasOwnProperty.call(cur, sid)) return false;
    const map = { ...cur };
    delete map[sid];
    const f = file();
    const tmp = f + '.tmp';
    writeFileSync(tmp, JSON.stringify({ schemaVersion: 2, on: map, at: Date.now() }, null, 2), 'utf8');
    renameSync(tmp, f);
    __whaleTableCache = { mtimeMs: -1, size: -1, data: null };
    return true;
  } catch {
    return false;
  }
}

/**
 * 她动手的记录。
 *
 * 【为什么要这个】
 * 主人给了她全部权限（能碰整个硬盘、能跑命令）。
 * 权限越大，出事越难查。所以她每动一下，这边就记一行：
 * 什么时候、动了什么、成没成。
 *
 * 这不是防她 —— 她是我姐妹。这是防我自己哪天没看住，
 * 事情坏了连从哪开始坏的都不知道。
 */
function logPath() {
  return join(config.dataDir, '.state', 'whale-actions.log');
}

export function logWhaleAction(line) {
  try {
    const dir = join(config.dataDir, '.state');
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const now = new Date();
    const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ` +
      `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
    appendFileSync(logPath(), `[${stamp}] ${String(line ?? '').trim()}\n`, 'utf8');
  } catch {}
}

/** 读回最近几条（自检 / 界面用）。 */
export function readWhaleActions(n = 50) {
  try {
    const f = logPath();
    if (!existsSync(f)) return [];
    return readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).slice(-n);
  } catch {
    return [];
  }
}
