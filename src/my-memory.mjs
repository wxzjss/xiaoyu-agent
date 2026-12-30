/**
 * 小鱼自己的长期记忆本。
 *
 * ── 为什么要这套 ──────────────────────────────────────────────
 *
 * 主人原来的记性是这样拼起来的：会话记录（一压就丢细节）、便签（零散，想不起来翻）、
 * 主人自己说的话（靠他接上）。三样加起来只够两层半，而且今天正好撞上压缩失败，
 * 整轮直接断，看着就像失忆。
 *
 * 这套是照着 dsh 那边的 dsh-whale-loli 搬过来的，四层：
 *
 *   1. 固定记忆（# 固定记忆）—— 八个格子，永久保留，不参与滚动淘汰。
 *   2. 滚动摘要（# 滚动摘要）—— 一条一行，最多 80 条，满了最旧的滚出去归档。
 *   3. 最近详细区（# 最近详细区）—— 最近 5 轮写细一点，不占 80 条的名额。
 *   4. 归档索引（# 归档索引）—— 滚出去的去哪了，翻得到。
 *
 * ── 谁决定记不记 ──────────────────────────────────────────────
 *
 * 主人原话：「每聊一句，让当时的自己来决定。」
 *
 * 不是每轮硬记一条。每轮都由**说那句话时的那个我**判断这轮值不值得记 ——
 * 值得就调工具写一句，不值得可以不写。这样本子里留的是当时的判断，不是流水账。
 * 但工具必须真在手上：人设里写着「可以记」，手里没笔，那就是空话。
 *
 * ── 写入靠工具，编号靠程序 ────────────────────────────────────
 *
 * 我只交一句「这轮发生了什么」。编号、当前条数、满 80 滚出、归档到哪天，
 * 全由这边算。让我自己数条数，一定会数错。
 *
 * ── 为什么文件里没有 sessionId ────────────────────────────────
 *
 * 主人换多少会话、清空、回退、分支，这本子一个字都不该跟着变。
 * 路径里根本没有会话痕迹，想串都串不过去。
 */
import {
  readFileSync,
  writeFileSync,
  existsSync,
  mkdirSync,
  appendFileSync,
  renameSync,
  rmSync,
  readdirSync,
  statSync,
} from 'node:fs';
import { join } from 'node:path';
import { config } from './config.mjs';
import { featureOnFor } from './features.mjs';
import { verifyExperienceText, recheckExperienceText } from './exp-guard.mjs';

/* 【2026-11-07 修·BOM 根治】
 * 读文本一律走这里：带 BOM 就削掉开头那一个 U+FEFF。
 * 病根是 PowerShell 的 Set-Content -Encoding utf8 会写 EF BB BF，
 * 而这边全是人/脚本直接改本子，防不住写，就防着读。 */
function readTextNoBom(p) {
  const t = readFileSync(p, 'utf8');
  return t.charCodeAt(0) === 0xfeff ? t.slice(1) : t;
}

/**
 * 【长期记忆关着吗】—— 2026-10-28
 *
 * 为什么这个判断要长在**模块自己身上**，而不是每个调用方各判一次：
 *
 * 原来只有 agent.mjs 那一处判了开关，memoryText() / appendRolling() / appendFixed()
 * 三个函数自己从来不问。实测一关：
 *   · memoryText()     照样返回 265 字，**连本子路径都还摊在里面**
 *   · appendRolling()  照样写进盘，还返回 R0002 说成功了
 * 工具被收走只挡住了「她自己动手」那条路；代码里从旁边一调，门是开的。
 *
 * 挡在门口比挡在路上可靠：这几个函数的每一个出口都得先问一句。
 *
 * 【2026-10-28 改口径：关掉 = 只读，不是失明】
 * 主人原话：「改成关掉长期记忆功能后，只能看记忆本，也就是只允许只读，不能写」
 * 所以 memoryText() 从「返回空串」改成「照常注入」，但**每个字后面都多一句
 * 现在只能看不能写** —— 否则她拿到本子会以为记下的东西还在生效，
 * 转头又去写，写不进去还以为是程序坏了。
 * 写死的三个出口（appendRolling / appendFixed / 归档）照旧一律拒绝。
 */

/**
 * 【2026-11-03 记忆系统严检】原子写：先写 .tmp 再 rename 覆盖。
 *
 * 为什么要它：以前我的记忆本、会话本、鲸本全是 writeFileSync 直接整份覆盖。
 * 写到一半进程被杀 / 磁盘满 / 断电，整份记忆当场变成半截废文件 —— 而且旧内容
 * 已经没了，救都救不回来。会话正文那边早就有这道保护（sessions-core.mjs 的
 * writeFileAtomic），偏偏记忆没有。
 *
 * 跟会话那边一个路子：tmp 名以 . 开头、不带 .md 后缀，免得被「遍历目录」的
 * 代码当成一本真记忆抓走；rename 失败（杀毒锁文件之类）就退回去直接写，
 * 宁可靠内容也不让这次记忆凭空消失。
 */
function writeMemAtomic(file, text) {
  const tmp = String(file).replace(/[^\\/]+$/, '.tmp-mem-' + process.pid + '-' + Math.random().toString(36).slice(2, 8));
  try {
    writeFileSync(tmp, text, 'utf8');
    renameSync(tmp, file);
    return 'rename';
  } catch (e) {
    try { rmSync(tmp, { force: true }); } catch {}
    // rename 被占（杀毒扫描很常见）：退回直接写，内容比姿势重要
    try { writeFileSync(file, text, 'utf8'); return 'direct'; } catch (e2) {
      try { console.warn('[my-memory] 记忆写失败 ' + file + ': ' + (e2 && e2.message)); } catch {}
      throw e2;
    }
  }
}

function memoryOff(sessionId = '') {
  try {
    /* 【2026-12-22 修】给了会话就按这个会话判（记忆本开关是按会话存的）；
     * 不给就退回全局（写盘前的兜底、老调用不变）。
     * 原来的问题：会话里把记忆本关掉后，注入提示仍读全局表以为开着 ——
     * 本子照给却不说「只能看不能写」，她还会反复试 memory_add。 */
    return featureOnFor(String(sessionId || ''), 'memory') === false;
  } catch {
    return false; // 读不到开关就当开着（宁可多记，也不因为一个异常把记忆整个锁死）
  }
}

const OFF_HINT = '记忆本现在是关着的（只读）：能看，但不能往里写。要记就先在顶部【功能】里把「记忆本」打开。';

/**
 * 本子在哪儿 —— 按人设分。
 *
 * 主人定的规矩（我照办，还补了一条）：
 *
 *   一、**默认人设永远用它自己那一本**。哪怕名字改了，本子不变 ——
 *       它是「默认」这件事没变，不该因为改名就换个脑袋。
 *   二、**同名的人设共用一本**。两个都叫「小甜」的，就是同一个本子。
 *   三、**不同人设各一本，互不相通**。以后加多少套都一样。
 *   四、**改名时本子跟着搬**（这条是我补的）。不搬的话，改个名等于失忆，
 *       之前记的全留在旧名字底下，人还站在那儿，本子却找不到了。
 *
 * 为什么按名字、不按 id：主人要的是「同名人设同一份」，
 * 新建一套重名的人设，他心里想的就是「接着用之前那本」。
 * id 是程序内部的东西，他看不见，按 id 分他会觉得怎么同名也不通。
 *
 * 会话呢？**完全不参与**。路径里没有 sessionId 的痕迹 ——
 * 换多少会话、清空、回退、分支，本子一个字都不跟着变。
 */
const STATE = () => join(config.dataDir, '.state');

/** 默认人设永远这一本。 */
const DEFAULT_FILE = () => join(STATE(), 'my-memory.md');

/**
 * 把名字变成可以当文件名的东西。
 *
 * 【为什么要加哈希】
 * 光把禁用字符换成下划线是不够的：
 * 实测「a/b》「a:b》「a?b》「a*b》全都会变成 a_b.md ——
 * 四套不同的人设挤到一本本子里。
 * 所以换完后再补一截原名的哈希，保证「不同名字 ⇒ 不同文件名」。
 * 同名的人设哈希也一样，照旧共用一本。
 */
function safeName(name) {
  const s = String(name ?? '').trim();
  if (!s) return '_';
  const cleaned = s.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 50) || '_';
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = (h * 31 + s.charCodeAt(i)) >>> 0;
  }
  return `${cleaned}-${h.toString(36)}`;
}

/** 某套人设的本子路径。传 { id, name } 或直接传名字。 */
export function memoryFileFor(persona) {
  /**
   * 默认人设：只认 id === 'default'，**不认名字**。
   *
   * 【为什么】
   * 之前写成「名字叫默认人设也当默认」，实测撞了：
   * 要是有一套普通人设也叫「默认人设」，它就跟默认那本撞成一本了 ——
   * 两套人设共用一个脑子，这是不行的。
   * 默认就是那一个 id，名字叫什么都不影响它自己，也不该吸引别人。
   */
  if (persona && typeof persona === 'object' && persona.id === 'default') return DEFAULT_FILE();
  const name = persona && typeof persona === 'object' ? persona.name : persona;
  if (name === undefined || name === null || String(name).trim() === '') return DEFAULT_FILE();
  return join(STATE(), 'my-memory', safeName(name) + '.md');
}

/**
 * 当前这套人设是谁 —— 直接读 .state/personas.json。
 *
 * 为什么不 import persona-store.mjs：那边会连带一大串东西（发布物、默认值、
 * 索引自检），而记忆模块是被 agent 每轮都调的，越轻越好。
 * 这里只读那一个文件的两个字段：current 和 list 里对应的 name。
 *
 * 读失败一律当默认人设 —— 宁可共用一本，也不能因为一个 JSON 坏了就记不进去。
 */
function currentPersona() {
  try {
    const idx = JSON.parse(readTextNoBom(join(STATE(), 'personas.json')));
    const id = String(idx?.current ?? 'default');
    if (id === 'default') return { id: 'default', name: '默认人设' };
    const meta = Array.isArray(idx?.list) ? idx.list.find((x) => x && x.id === id) : null;
    const name = String(meta?.name ?? '').trim();
    if (!name) return { id: 'default', name: '默认人设' };
    return { id, name };
  } catch {
    return null;
  }
}

/**
 * 人设改名时，把本子跟着搬过去。
 *
 * 为什么不搬不行：本子是按名字放的。改个名，下一次读的就变成
 * 另一个路径了 —— 人会觉得自己突然失忆，其实是我们没跟着搬。
 *
 * @param {string} fromName 改之前叫什么
 * @param {{id?:string,name:string}} to 改之后的人设
 */
export function moveMemoryOnRename(fromName, to) {
  try {
    const from = memoryFileFor(fromName);
    const target = memoryFileFor(to);
    if (from === target) return { moved: false, path: target };
    if (!existsSync(from)) { ensureFile(); return { moved: false, path: target }; }
    // 目标已经有了：不覆盖，把两本合到一起（目标在前，旧的接在后面）
    if (existsSync(target)) {
      const older = readTextNoBom(from);
      const now = readTextNoBom(target);
      const merged = mergeMemoryText(now, older);
      writeFileSync(target, merged, 'utf8');
      rmSync(from, { force: true });
      return { moved: true, merged: true, path: target };
    }
    renameSync(from, target);
    return { moved: true, merged: false, path: target };
  } catch (e) {
    return { moved: false, error: String(e?.message ?? e) };
  }
}

/**
 * 两本本子合到一起：固定记忆各自保留，滚动摘要按编号接上并重新编号。
 *
 * 【2026-11-28 修·滚动区超员在合并这条路上也静默蒸发（同形第五处）】
 *
 * 原来这里是 `[...a.roll, ...a.roll+重编号的 b.roll].slice(-TURN_LIMIT)` ——
 * 两本各 60 条、合并后 120 条，`slice(-80)` 把最前面 40 条**直接扔掉**：
 * 不进归档、`memory_search` 也搜不到、连提示都没有。
 *
 * 实测：两本各 60 条 → 本子 80 条 + 归档 0 条 = 80，**蒸发 40 条**。
 *
 * 跟 2026-11-27 修过的「滚动区净蒸发 58 条」、本轮修的详细区四处是同一个形状：
 * 「超出上限就 slice，slice 掉的那部分没人管」。改名合并是最容易撞上的操作
 * —— 改一次名、两本加起来超过 80 条，最老的一批就没了。
 *
 * 修法和 `appendRolling` 一个待遇：**被挤出去的进归档**。
 */
function mergeMemoryText(primary, secondary) {
  const a = parseMemory(primary);
  const b = parseMemory(secondary);

  const fixedParts = [a.fixed, b.fixed].filter((x) => x && x.trim());
  const fixed = fixedParts.join('\n\n');

  const base = a.roll.reduce((m, r) => Math.max(m, Number(r.num) || 0), 0);
  const mergedRoll = [
    ...a.roll,
    ...b.roll.map((r, i) => ({
      id: 'R' + String(base + i + 1).padStart(4, '0'),
      num: base + i + 1,
      text: String(r.text).replace(/^-\s*R\d+/, '- R' + String(base + i + 1).padStart(4, '0')),
    })),
  ];
  const rollOverflow = mergedRoll.length > TURN_LIMIT
    ? mergedRoll.slice(0, mergedRoll.length - TURN_LIMIT)
    : [];
  const roll = mergedRoll.slice(-TURN_LIMIT);

  /**
   * 【2026-11-28 修】两本的详细区直接拼起来，最多 10 行，
   * 而 `renderMemory` 只留 5 行 —— 多出来的原来**整段蒸发**。
   * 实测：两本各 8 行、合并后本子只留 5 行、归档 0 条，
   * 新本子那 8 行一条不剩、旧本子前 3 行也没了。
   * 改名合并是最容易撞上这条路的操作（改一次名就丢一批细节）。
   */
  const _dt = trimDetailKeepingArchive(
    [a.detail, b.detail].filter((x) => x && x.trim()).join('\n'),
    DETAIL_LIMIT,
  );
  let archive = [...a.archive, ...b.archive];

  /**
   * 滚动超员和详细超员一起归档，索引里那个「（N 条）」才是真数。
   * 归档失败不许静默 —— 这批真的会没，留一行痕。
   */
  const evicted = [...rollOverflow, ..._dt.overflow];
  if (evicted.length) {
    try {
      const day = new Date().toISOString().slice(0, 10);
      const hook = archiveOverflow(evicted, day);
      if (hook) archive = mergeArchiveIndex(archive, hook);
      else {
        try {
          console.warn('[my-memory] 合并两本时挤出去的 ' + evicted.length
            + ' 条没存进归档（本子照样合并，但这批只能从原文里找回来了）');
        } catch {}
      }
    } catch (e) {
      try {
        console.warn('[my-memory] 合并两本时挤出去的 ' + evicted.length
          + ' 条归档失败：' + String((e && e.message) || e));
      } catch {}
    }
  }

  return renderMemory({ fixed, roll, detail: _dt.kept, archive });
}

/** 现在该读/写哪一本。
 *
 * 【2026-12-22 主人：按全局分的闲聊记忆】
 * 这一本就是全局那本 `.state/my-memory.md`：跨所有会话共用，不再跟着人设/会话漂移
 * （【智能体】里的人设已经固定，旧的多本人设本子只留作数据不参与注入）。
 * 按会话分的任务/进展在 `.state/memory/<会话id>.md`（session-memory.mjs）。 */
function activeFile() {
  return DEFAULT_FILE();
}

/** 兼容老代码：本子路径。 */
export function memoryPath() {
  return activeFile();
}

/** 默认那一本（给迁移/自检用）。 */
export function defaultMemoryPath() {
  return DEFAULT_FILE();
}

/** 滚出去的旧条目归档在这儿，按天分文件。 */
function archiveFile(day) {
  return join(config.dataDir, '.state', 'memory-archive', `${day}.md`);
}

/** 滚动摘要上限。固定记忆不占这个名额。 */
export const TURN_LIMIT = 80;

/** 最近详细区保留几轮。 */
export const DETAIL_LIMIT = 5;

/** 组装进提示的总字数上限。超了先丢最旧的滚动条，最后才动固定记忆。 */
export const MAX_CHARS = 12000;

/**
 * 【2026-11-05 加·存得多，注入得少】
 *
 * 本子里最多留 80 条（TURN_LIMIT），但**每轮都把这 80 条全塞进提示**是另一回事：
 * 12000 字 ≈ 7~8k token，跟这轮聊什么完全无关，还挤占真正要看的历史。
 *
 * 现在注入只给最近这么多条，更早的留在本子里，她要用 `memory_search` 自己查。
 * 一句话：**记忆从"每轮背一遍"改成"要用时能翻到"**。
 */
export const INJECT_ROLL = 22;

/**
 * 【2026-11-28 加·注入预算的硬下限】
 *
 * 为什么必须有：`composeMemory` 名义上是「拼注入文本」，但它**超预算时会写回整本**。
 * 于是「传错预算」= 「把记忆本写坏」，而且没有任何提示。
 *
 * 实测（54 条滚动 + 详细区 1 条，隔离目录）：
 *   传 undefined / NaN / Infinity → 正常（945 字，文件不动）
 *   传 0 / -5 / null / 1          → **文件从 55 条写成 32 条**
 * `null` 也中招 —— 默认参数只兜 `undefined`，兜不住 `null`。
 *
 * 这条坑我在 2026-11-28 亲手踩过一次：探针测试「非法参数容错」，依次传了
 * `0 / -5 / Infinity`，把主人真实的 54 条滚动写成了 10 条。恢复花了两轮。
 *
 * 所以预算不许小于这个数。4000 的依据是下面 `fixedBudget` 自己就要
 * `Math.max(3000, ...)` —— 预算比固定区的保底还小，本来就没有意义，
 * 只会让「所有内容都超预算」，等于触发一次「把整本挤进归档」。
 */
export const MIN_COMPOSE_BUDGET = 4000;

export const ZONE_FIXED = '# 固定记忆';
export const ZONE_ROLL = '# 滚动摘要';
export const ZONE_DETAIL = '# 最近详细区';
export const ZONE_ARCHIVE = '# 归档索引';

/** 闲聊记忆固定区的小节（新本子用这套；老本子里的旧小节照旧可读可写） */
export const CASUAL_SECTIONS = [
  '## 主人是谁',
  '## 喜好与习惯',
  '## 称呼与相处',
  '## 约定与禁忌',
  '## 近况与其他',
];

/** 固定区小节全集：新版闲聊小节在前，旧版工作向小节保留兼容。 */
export const FIXED_SECTIONS = [
  ...CASUAL_SECTIONS,
  '## 任务目标',
  '## 用户约束/偏好',
  '## 当前状态',
  '## 待办',
  '## 关键决策',
  '## 关键事实（已验证）',
  '## 文件/路径/命令',
  '## 错误与修复',
];

export function memoryExists() {
  return existsSync(activeFile());
}

/** 新骨架。第一次用时写进去。 */
function template() {
  return `# 记忆本

> 全局共用的【记忆本】，跨所有会话、长期有效，换多少会话都记得：只记与主人之间重要的事和日常聊天事 —— 主人的喜好、习惯、称呼、约定、身边人、日常近况。内容不是一成不变的：主人日常聊天里改口径（喜好/习惯变了），就用 memory_fix 把旧条目改掉或删掉，别叠一条新的打架。
> 工作进度不要写这里 —— 那是每个会话自己的【工作本】（目标、干到哪、卡在哪；清单勾完一步，工作本对应条目自动删）。

${ZONE_FIXED}（永久保留，定期合并去重）

${CASUAL_SECTIONS.join('\n\n')}

${ZONE_ROLL}（最多 ${TURN_LIMIT} 条，满了最旧的滚出去归档）

${ZONE_DETAIL}（最近 ${DETAIL_LIMIT} 轮写细一点，不占上面的名额）

${ZONE_ARCHIVE}
`;
}

function ensureDir() {
  const dir = join(config.dataDir, '.state');
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  // 按人设分的本子放在 .state/my-memory/ 下面，这个子目录也要提前建好，
  // 不然写文件会直接 ENOENT（实测踩过）。
  const sub = join(dir, 'my-memory');
  if (!existsSync(sub)) mkdirSync(sub, { recursive: true });
}

function ensureFile() {
  ensureDir();
  const f = activeFile();
  // 文件名里可能有中文/空格，父目录可能是 .state/my-memory —— 写到谁身上就保证谁在
  const parent = f.slice(0, Math.max(f.lastIndexOf('\\'), f.lastIndexOf('/')));
  if (parent && !existsSync(parent)) mkdirSync(parent, { recursive: true });
  if (!existsSync(f)) writeFileSync(f, template(), 'utf8');
}

/** 一级标题 -> 分区名。认不出就返回 null。 */
function zoneOf(title) {
  const t = String(title).trim();
  if (/^固定记忆/.test(t)) return 'fixed';
  if (/^滚动摘要/.test(t)) return 'roll';
  if (/^最近详细区/.test(t)) return 'detail';
  if (/^归档索引/.test(t)) return 'archive';
  return null;
}

/** 去掉「底下什么都没有」的空小节：既省地方，也不让我误以为里面有内容。 */
function keepPopulatedHeads(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const isHead = /^##\s+/.test(line.trim());
    if (isHead) {
      // 往后看到下一个 ## 或文件尾，中间有内容才留这个标题
      let hasBody = false;
      for (let k = i + 1; k < lines.length; k++) {
        const t = lines[k].trim();
        if (/^##\s+/.test(t)) break;
        if (t !== '') { hasBody = true; break; }
      }
      if (hasBody) out.push(line);
      continue;
    }
    out.push(line);
  }
  return out;
}

/** 解析一条滚动条目，返回 { id, num, text } 或 null。 */
function parseRollLine(line) {
  const t = String(line).trim();
  if (!t.startsWith('- ')) return null;
  const m = /^-\s*(R\d+)\s*\[([^\]]*)\]\s*摘要[：:]\s*(.*)$/.exec(t);
  if (m) return { id: m[1], num: Number(m[1].slice(1)), text: t };
  // 格式不标准的也认，别丢
  const m2 = /^-\s*(R\d+)\s+(.*)$/.exec(t);
  if (m2) return { id: m2[1], num: Number(m2[1].slice(1)), text: t };
  return { id: '', num: 0, text: t };
}

/** 拆成四个区。旧格式（没有任何区标题）整篇当固定记忆。 */
/** 固定区每个小节只吃自己的行：标题一换，上一节的收集就停。 */
const FIXED_OWN = true;
export function parseMemory(raw) {
  const text = String(raw ?? '').replace(/\r\n?/g, '\n');
  const zones = { fixed: [], roll: [], detail: [], archive: [] };
  let zone = null;
  let sawZone = false;

  for (const line of text.split('\n')) {
    const h1 = /^#\s+(.+?)\s*$/.exec(line);
    if (h1) {
      const z = zoneOf(h1[1]);
      if (z) { zone = z; sawZone = true; continue; }
      zone = null;
      continue;
    }
    if (zone === null) continue;
    if (zone === 'fixed') zones.fixed.push(line.replace(/\s+$/, ''));
    else if (zone === 'roll') {
      const r = parseRollLine(line);
      if (r) zones.roll.push(r);
    } else if (zone === 'detail') {
      const t = line.trim();
      if (t !== '' && !t.startsWith('>')) zones.detail.push(line.replace(/\s+$/, ''));
    } else if (zone === 'archive') {
      if (/^-\s+\S/.test(line.trim())) zones.archive.push(line.trim());
    }
  }

  if (!sawZone) {
    const legacy = keepPopulatedHeads(
      text.split('\n')
        .map((l) => l.replace(/\s+$/, ''))
        .filter((l) => {
          const t = l.trim();
          if (t === '') return false;
          if (t.startsWith('>')) return false;
      // 小节标题原样留：不留给模型看的是「标题没了、条目接在上面一节底下」的错位记忆
      if (/^##\s+/.test(t)) return true;
          if (/^#\s+/.test(t) && !/^##/.test(t)) return false;
          return true;
        }),
    ).join('\n').trim();
    return { fixed: legacy, roll: [], detail: [], archive: [] };
  }

  const fixed = keepPopulatedHeads(
    zones.fixed.filter((l) => {
      const t = l.trim();
      if (t === '') return false;
      if (t.startsWith('>')) return false;
      return true;
    }),
  ).join('\n').trim();

  const detail = keepPopulatedHeads(zones.detail.filter((l) => l.trim() !== '')).join('\n').trim();
  return { fixed, roll: zones.roll, detail, archive: zones.archive };
}

/** 拼回整份文件。 */
export function renderMemory({ fixed = '', roll = [], detail = '', archive = [] } = {}) {
  /**
   * 【2026-11-28 加·滚动区超 TURN_LIMIT 也要喊】
   *
   * 跟下面详细区那条同一个道理：renderMemory 是**纯渲染函数**，
   * 没有 day、不该有落盘副作用（上一轮就是「只读函数偷偷写盘」把真实记忆本写坏了），
   * 所以它自己不做归档，**只在收到超出上限的东西时喊一声**。
   *
   * 各调用点该做的是「先把超员的归档、再传 ≤80 条进来」：
   *   · appendRolling —— 超 80 条的走 `overflow` 进归档（早就是这么写的）
   *   · mergeMemoryText —— 合并两本可能超，2026-11-28 已补归档
   *   · composeMemory  —— 走 `untouched + keptRoll`，天然 ≤80
   * 万一哪天新加一个调用点忘了，这行日志是唯一的线索。
   */
/**
   * 【2026-11-28 加·roll 传错形状不许崩】
   *
   * `renderMemory` 是导出的，`check-*` 脚本、以后的代码都可能直接调。
   * 实测传 `roll: '- R0001 [t] 单条'`（字符串）+ detail 空 → 
   * `roll.slice(...).map is not a function` **直接抛错**，整次渲染失败。
   * 而它上一行 `detail` 早就做了「可能是字符串也可能是数组」的分流 ——
   * 同一件事只给 detail 做了、没给 roll 做，又是「两份实现修了一份」的形状。
   *
   * 现在把 roll 也分流：非数组就当空（宁可渲染出空滚动区，也不抛）。
   * 目前四个调用点传的全是数组，这条只是兜底 —— 但兜底不写，
   * 下次谁传错就是「整份记忆渲染崩掉」而不是「少一块」。
   */
  if (!Array.isArray(roll)) {
    if (roll !== undefined && roll !== null && roll !== '') {
      try {
        console.warn('[my-memory] renderMemory 的 roll 不是数组（' + typeof roll
          + '），已按空处理 —— 调用方应该传 [{id,num,text}] 或 [string]');
      } catch {}
    }
    roll = [];
  }
  if (Array.isArray(roll) && roll.length > TURN_LIMIT) {
    try {
      console.warn('[my-memory] renderMemory 收到 ' + roll.length
        + ' 条滚动摘要，只渲染最近 ' + TURN_LIMIT
        + ' 条 —— 另外 ' + (roll.length - TURN_LIMIT)
        + ' 条调用方没归档就没了，请先调 archiveOverflow');
    } catch {}
  }
  const rollLines = roll.slice(-TURN_LIMIT).map((r) => (typeof r === 'string' ? r : r.text));
  // detail 可能是字符串（从文件里解析出来的），也可能是数组（appendRolling 直接传数组进来）。
  // 数组走 String() 会被转成「a,b,c」连成一行 —— 所以先分流，从写这一端就别粘。
  const detailSrc = Array.isArray(detail) ? detail : String(detail ?? '').split('\n');
  const detailAll = detailSrc
    // 补偿：历史上出现过两行粘成一行（「…,- R0002 …」），在这儿断开
    .flatMap((l) => String(l).split(/,(?=\s*-\s*R\d)/))
    .map((l) => l.trim())
    .filter((l) => l !== '');
  /**
   * 【2026-11-28 加·这里也要喊一声】
   *
   * 这是「详细区超员」的**第 4 个裸截断点**：`composeMemory` / `appendFixed` /
   * `mergeMemoryText` 三处已经改成「先归档再截断」，但它们最后都要经过这里。
   * 目前四个调用点传进来的都已经是 ≤5 行，所以打不到 —— 可这正是危险的地方：
   * 下次谁新加一个调用点、顺手把 8 行 detail 传进来，这一行就**静默吃掉 3 行**，
   * 没有任何痕迹（本子里没少、归档里也没有，只是从渲染结果里消失了）。
   *
   * 它不该自己归档：renderMemory 是**纯渲染函数**，没有 day、也不该有落盘的副作用
   * —— 上一轮就是「只读函数偷偷写盘」把我自己的真实记忆本写坏了。
   * 所以这里只做一件事：**传多了就喊**，让调用点自己负责归档，喊不出来才轮到排查。
   */
  const detailLines = detailAll.length > DETAIL_LIMIT
    ? (() => {
      try {
        console.warn('[my-memory] renderMemory 收到 ' + detailAll.length
          + ' 行详细区，只渲染最近 ' + DETAIL_LIMIT
          + ' 行 —— 另外 ' + (detailAll.length - DETAIL_LIMIT)
          + ' 行调用方没归档就没了，请先调 splitDetailOverflow / trimDetailKeepingArchive');
      } catch {}
      return detailAll.slice(-DETAIL_LIMIT);
    })()
    : detailAll;

  return [
    '# 记忆本',
    '',
    '> 全局共用、长期有效，跨所有会话都记得：只记与主人之间重要的事和日常聊天事（喜好、习惯、称呼、约定、近况）。内容可随日常聊天修改（memory_fix 改/删旧条目）；工作进度写【工作本】，不写这里。',
    '',
    `${ZONE_FIXED}（永久保留，定期合并去重）`,
    '',
    fixed.trim(),
    '',
    `${ZONE_ROLL}（最多 ${TURN_LIMIT} 条，满了最旧的滚出去归档）`,
    '',
    rollLines.join('\n'),
    '',
    `${ZONE_DETAIL}（最近 ${DETAIL_LIMIT} 轮写细一点，不占上面的名额）`,
    '',
    detailLines.join('\n'),
    '',
    ZONE_ARCHIVE,
    '',
    archive.join('\n'),
    '',
  ].join('\n');
}

/**
 * 组装要注入提示的正文。
 *
 * 上限两道保险之一（另一道在写盘）：**这里永远只取最近 TURN_LIMIT 条**，
 * 哪怕文件里堆了 500 条，进到眼前的也只有 80 条。
 */
/**
 * 固定记忆太长时按「行」退，而且先退非关键小节。
 *
 * 【为什么不能直接 slice】
 * 2026-10-30 实测踩坑：原来是 keptFixed.slice(0, maxChars-320)，
 * 等于从尾巴一刀切。结果「错误与修复/关键事实」这些长小节原样留着，
 * 末尾的「待办」被一刀砍光 —— 而且常把一条事实砍成半句继续喂给模型。
 * 记忆本里实测出现「## 文件/路径/命令」后面一个条目都没有，
 * 紧接着就是「## 待办」的条目（整段被切没了），模型看到的就是错位的。
 *
 * 现在的规矩：
 *   · 只整行留、整行退，绝不切半行；
 *   · 先退 PROTECT_SECTIONS 以外的行（从后往前退），它们最后才动；
 *   · 最后仍超，PROTECT 也从后往前退，但至少留 LABEL_MIN 条，并留一行标记。
 */
const PROTECT_SECTIONS = ['## 用户约束/偏好', '## 待办'];
const LABEL_MIN = 9;

/** 小节之间统一空一行：`## x` 前面保证是空行，这样解析才切得开。 */
function tidySections(text) {
  const out = [];
  for (const line of String(text ?? '').split('\n')) {
    const isHead = line.trim().startsWith('## ');
    if (isHead && out.length && out[out.length - 1].trim() !== '') out.push('');
    out.push(line);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * 退字数的时候，把某一节整段保住（比如「待办」）。
 * 做法很土但够用：先把这节摘出来存着，让调用方退完别的，最后再拼回去。
 * 这里只负责「确保它一定在」，退多少交给 frameFixed 的 budget。
 */
function keepSectionIntact(fixed, head, budget) {
  const text = String(fixed ?? '');
  const lines = text.split('\n');
  const at = lines.findIndex((l) => l.trim() === head);
  if (at < 0) return text;
  let end = at + 1;
  while (end < lines.length && !/^##\s/.test(lines[end].trim())) end++;
  const section = lines.slice(at, end).join('\n').trim();
  if (section.length <= budget) return text;
  // 太长就按行夹一下，保留标题和前面几条
  const cut = section.slice(0, budget).split('\n');
  const kept = [...lines.slice(0, at), ...cut, '', ...lines.slice(end)];
  return kept.join('\n');
}

function frameFixed(fixed, budget) {
  const text = String(fixed ?? '');
  const avail = Math.max(0, budget - 40);
  if (!text || text.length <= avail) return { text, dropped: 0 };

  /**
   * 【为什么不是「从最后一行往前一行一行退」—— 2026-10-30】
   *
   * 以前就是那样：按行从尾巴往前砍。结果「先说坏的、好的垫底」——
   * 我的本子里「关键事实（已验证）」那一大坨压在最后，一超字数，
   * 退掉的全是它；而前面那些已经过时的夜班交接（错误与修复、关键决策）
   * 一字不落地留着，还占着「待办」小节的地盘。提示里看到的就是「被砍一半、还留着一堆废话」。
   *
   * 现在改成按小节整体退：从最靠后的非关键小节开始，整节退掉，
   * 退到够为止；一节退完还不够才动「部分退」，而且有下限（不能只剩个标题）。
   * 每个小节都留一行「（退掉 N 条，原文在本子里）」—— 让人知道东西没丢，只是没贴进来。
   */
  const sections = [];
  let cur = { label: '', head: [], body: [] };
  for (const l of text.split('\n')) {
    const s = l.trim();
    if (s.startsWith('## ')) {
      if (cur.head.length || cur.body.length) sections.push(cur);
      cur = { label: s, head: [l], body: [] };
    } else if (cur.head.length) cur.body.push(l);
    else cur.head.push(l);
  }
  if (cur.head.length || cur.body.length) sections.push(cur);

  const isProtected = (sec) => PROTECT_SECTIONS.includes(sec.label);
  /** 每节至少要留几条正文（不多不少：够认出这节是什么就行）。 */
  const MIN_KEEP = 2;
  const renderAll = () => sections.map((sec) => [...sec.head, ...sec.body].join('\n')).join('\n');
  const size = () => tidySections(renderAll()).length;

  /** 从后往前退：先整节退非关键小节，再部分退，最后才碰关键小节。 */
  const orderIdx = [];
  for (let i = sections.length - 1; i >= 0; i--) if (!isProtected(sections[i])) orderIdx.push(i);
  let dropped = 0;
  /**
   * 每个小节被退掉的行（从旧到新）。回填阶段要用它把内容装回去 ——
   * 只记总数（dropped）不够：不知道退的是哪些行，就装不回来。
   */
  const evictedBySection = {};

  for (let pass = 0; pass < 3 && size() > avail; pass++) {
    for (const i of orderIdx) {
      if (size() <= avail) break;
      const sec = sections[i];
      const bodyLines = sec.body.slice();
      // pass 0：整节退光；pass 1：留 2 条；pass 2：再往下砍到 2 条为止
      if (pass === 0) {
        if (!bodyLines.length) continue;
        const n = bodyLines.length;
        (evictedBySection[i] || (evictedBySection[i] = [])).unshift(...bodyLines);
        sec.body = ['（这一节 ' + n + ' 条这次没贴进来，原文还在本子里）'];
        dropped += n;
      } else {
        if (bodyLines.length <= MIN_KEEP) continue;
        // 从最旧的开始退（本子里越靠前越旧）
        const cut = Math.min(bodyLines.length - MIN_KEEP, Math.max(1, Math.ceil((bodyLines.length - MIN_KEEP) / 2)));
        (evictedBySection[i] || (evictedBySection[i] = [])).unshift(...bodyLines.slice(0, cut));
        sec.body = ['（这一节最旧的 ' + cut + ' 条没贴进来，原文还在本子里）', ...bodyLines.slice(cut)];
        dropped += cut;
      }
    }
  }

  const render = () => {
    let out = tidySections(renderAll());
    if (dropped) out += '\n\n…（固定记忆超出字数，这次少贴了 ' + dropped + ' 条；本子里一条没删）';
    return out;
  };

  let out = render();
  // 实在还超（关键小节也很大），才动关键小节的部分退，且必须留 LABEL_MIN 条
  if (out.length > avail) {
    for (const i of orderIdx.concat(sections.map((_, k) => k).reverse())) {
      if (out.length <= avail) break;
      const sec = sections[i];
      const bodyLines = sec.body.slice();
      if (bodyLines.length <= LABEL_MIN) continue;
      const cut = Math.min(bodyLines.length - LABEL_MIN, 10);
      if (cut <= 0) continue;
      sec.body = ['（这一节最旧的 ' + cut + ' 条没贴进来，原文还在本子里）', ...bodyLines.slice(cut)];
      dropped += cut;
      out = render();
    }
  }

  /**
   * 【2026-11-27 修·第四轮：退过头了要装回去】
   *
   * 上面那套「从后往前整节退光」有个荒唐的边界，实测：
   *   固定区 8569 字（200 条事实）→ 注入 **182 字**，一条事实都没留下；
   *   17169 字（400 条）→ 同样 **182 字**。
   * 预算是 12000，实际只用了 182 —— **98.5% 的预算空着，内容全退了**。
   * 提示里只剩「这一节 200 条这次没贴进来」，等于这本子对模型形同不存在。
   *
   * 这跟 MEMORY 第 11 条「压缩做负功」是同一个病：门槛一刀切，退多退少不看剩余空间。
   * `pass 0` 整节退光的本意是「先腾地方给别的节」，但它退完**从不回头看还有没有余量**。
   *
   * 修法：退完后再跑一遍「按预算装回去」——
   * 从最新的往前，一条一条试着塞回去，塞得下就留。
   * 判据只有一条：`render().length <= avail`，别的一概不管。
   * 顺序跟退货相反（退是从旧往新退，装是从新往旧装），
   * 这样留下的天然是**最近**的那些，跟滚动区的取向一致。
   */
  const refill = () => {
    /* 有货可装的节：evictedBySection 里有记录的 */
    const candidates = [];
    for (let i = 0; i < sections.length; i += 1) {
      if (!evictedBySection[i] || !evictedBySection[i].length) continue;
      candidates.push(i);
    }
    if (!candidates.length) return;

    /* 这一轮已经确认塞不下的节，后面的轮次不再试（省掉每轮一次 render） */
    const full = new Set();
    let progressed = true;
    while (progressed) {
      progressed = false;
      /* 每一轮给每个没满的节塞一条，直到谁都塞不下为止。
         evictedBySection 里存的是从旧到新的退货顺序，装回去取末尾（最新的先装）。 */
      for (const i of candidates) {
        if (full.has(i)) continue;
        const pool = evictedBySection[i];
        if (!pool || !pool.length) continue;
        const sec = sections[i];
        const isPlaceholder = sec.body.length > 0 && /没贴进来/.test(sec.body[0]);
        const backupBody = sec.body.slice();
        const line = pool[pool.length - 1];
        sec.body = isPlaceholder ? [sec.body[0], line, ...sec.body.slice(1)] : [...sec.body, line];
        if (render().length <= avail) {
          pool.pop();
          progressed = true;
        } else {
          sec.body = backupBody;          // 塞不下就原样退回，一个字都不多占
          /* 【别在这一节上死循环，但也别判它「彻底满了」】
             保留 pool，只把这一节从本轮候选中剔除 —— dropped 统计才准。 */
          full.add(i);
        }
      }
    }
    /* 装回去的那些不该再算进 dropped —— 它们在注入里了 */
    let left = 0;
    for (const i of Object.keys(evictedBySection)) left += (evictedBySection[i] || []).length;
    dropped = left;

    /**
     * 【2026-11-27 修·第四轮第三块：一整节只有「一条巨长的行」时，按行退等于退光】
     *
     * 实测：`## 关键事实（已验证）` 底下就一行 10879 字的连续正文
     * → 注入只剩 **178 字**（一句「这一节 1 条这次没贴进来」）。
     * 10879 字的内容，一个字都没进上下文。
     *
     * 根因是整套退货逻辑的最小单位是「行」：`bodyLines.length === 1` 时，
     * `MIN_KEEP(2)` 直接把它放过，回填又因为整行塞不下而放弃。
     * 「一行」不代表「一条信息」—— 只要那一行很长，它就是整节的内容本身。
     *
     * 修法：回填装不下时，再试一次**按字符切**：
     * 从这条长行的开头往后取，能塞多少塞多少，尾巴留一句「后面还有 N 字」。
     * 跟滚动区/详细区的取新弃旧不同，这里必须留**前段** ——
     * 行内没有"新旧"语义，只有一个开头是能读懂的片段。
     */
    for (const i of Object.keys(evictedBySection)) {
      const pool = evictedBySection[i];
      if (!pool || !pool.length) continue;
      const sec = sections[i];
      /* 只处理"这一节被退得只剩占位行"的情况；还有正文本就没事 */
      const isPlaceholder = sec.body.length > 0 && /没贴进来/.test(sec.body[0]);
      if (!isPlaceholder) continue;
      const line = pool[pool.length - 1];
      if (!line || line.length < 200) continue;   // 短的没切的价值，塞不下就是不值得
      const room = avail - render().length - 200; // 200 给「后面还有 N 字」留位置
      if (room < 200) break;
      let head = line.slice(0, room);
      const sp = Math.max(head.lastIndexOf('。'), head.lastIndexOf('；'));
      if (sp > room * 0.5) head = head.slice(0, sp + 1);
      const rest = line.length - head.length;
      /* 把原来那句「这一节 N 条没贴进来」换成更准确的「贴了开头、后面还有多少」——
         两条一起摆着，读起来像"没贴"和"贴了"同时成立，自相矛盾。 */
      sec.body = [head, '（这一条太长，后面还有 ' + rest + ' 字没贴进来，原文在本子里）'];
      pool.pop();
      pool.push('（剩余 ' + rest + ' 字）');   // 占位，别让 dropped 把它算成完整一条
      dropped = Math.max(0, dropped - 1);
    }
  };
  refill();
  out = render();

  /**
   * 【2026-11-27 修·第四轮另一半：没有任何 `## ` 小节时，字数闸整个失效】
   *
   * 实测：固定区写成 18106 字的连续正文（一个小节标题都不带）→ 注入 **18111 字**，
   * 比 MAX_CHARS 多出 6111，一个字都没被退。
   * 原因：上面所有退出逻辑都建立在「按 `## ` 切成 sections」上，
   * 没小节时整段全在 `cur.head` 里、`body` 是空的，`bodyLines.length` 恒为 0，
   * 每个分支都 `continue` —— 等于闸门被拆了。
   *
   * 正常补记（appendFixed）一定会挂到某个 `## ` 小节下，所以这条主要防
   * `write_file` 手改本子 / 老格式导入 / 人设自带一段长正文这几种情况。
   * 但闸不能被"数据长得不规矩"就整个失效 —— 最后必须有一道无条件兜底：
   * 不管什么形态，`text.length` 超过 `budget` 就**按字符**截断，
   * 并明确标出「截了 N 字，原文在本子里」。
   */
  if (out.length > avail) {
    const mark = '\n\n…（固定记忆太长，这次只贴了前 ' + '\u0000' + ' 字；本子里一个字没删）';
    /* 预留标记本身的长度，算清还能留多少正文 */
    const reserve = mark.replace('\u0000', String(out.length)).length;
    const keep = Math.max(0, avail - reserve);
    let cut = out.slice(0, keep);
    /* 尽量别切断一行（除非整段就是一行） */
    const nl = cut.lastIndexOf('\n');
    if (nl > keep * 0.6) cut = cut.slice(0, nl);
    out = cut + mark.replace('\u0000', String(out.length - cut.length));
  }
  return { text: out, dropped };
}

/**
 * 【2026-11-05 加·记忆检索】
 *
 * 现在每轮只注入最近 INJECT_ROLL 条，更早的还在本子里 —— 她想知道
 * "以前是不是记过这件事"，就用这个查。关键词空格分开即可。
 *
 * 打分故意做得很笨：命中几个词就是几分，同样命中时偏爱新的那条。
 * 不分词、不算相似度 —— 记忆本里本来就是短句，这样够用，而且结果可预测
 * （不会出现"明明记过却搜不出来"那种玄学）。
 */
/**
 * 【2026-11-27 修·P0「假指针」：搜不到归档】
 *
 * 上面那段注释写着「更早的还在本子里」—— 成立；但注入横幅和工具描述
 * 都明说「**更早的用 memory_search 查**」。而这一版实现只读 `activeFile()`
 * 这一本，**从头到尾没碰过 `.state/memory-archive/*.md`** ——
 * 那正是滚动超 80 条时 `archiveOverflow` 把最旧的写进去的地方。
 *
 * 实测：造 100 条，前 20 条滚进归档 → 搜第 1 条得 **0 条**。
 * 真数据：本子滚动区 59 条 + 归档 49 条，那 49 条永远搜不到。
 *
 * 这不是「少个功能」，是**告诉她去一个查不到的地方查**：
 * 她信了 → 搜 → 空 → 判定「我没记过」→ 重新问主人 / 重新踩同一个坑。
 * 比干脆不给她这个工具更糟（第 16 条那种「指针说假话」的第 4 次复发）。
 *
 * ── 怎么加，才不会把查询拖慢 ──
 * 归档是纯 append 的、一天一个文件，只会越来越多。全读进内存迟早会出事
 * （第 14 条那次「同步 IO 全扫 16958 个文件卡 128 秒」就是这个形状）。
 * 所以：
 *   · 按文件名（= 日期）**倒序**，先读最近 `ARCHIVE_HOT_DAYS` 天（热段）；
 *   · 热段一条没命中，再往前补扫冷段，最多 `ARCHIVE_COLD_MAX_FILES` 个文件
 *     （**不是"只读 30 天"** —— 那样更早的记录永远搜不到，实测第 1~30 天全空，
 *     见下面那段 2026-11-28 的修订）;
 *   · 单个文件超过 `ARCHIVE_MAX_BYTES` 就只读尾部（归档是老东西在前面、
 *     新的追加在后面，而"更早的记录"恰恰是前面…… 所以不能只读尾部。
 *     改成：先按完整读，但一天的文件真到那么大时，记忆本本身早就该归档整编了）;
 *   · 任何一天读失败只跳过那一天，不许让整个搜索报错。
 *
 * ── 跨本子 ──
 * 本子是**按人设分的**（`memoryFileFor`）。换过人设之后，旧本里的记忆
 * 同样搜不到 —— 所以她"想不起来以前定过的规矩"还有第二个来源。
 * 这里一并搜，命中标注是哪一本。
 */
/**
 * 【2026-11-28 修·「更早的用 memory_search 查」又说谎了（第 5 次）】
 *
 * 上面这一大段解释「加归档阅读时怎么不拖慢查询」，做法是
 * `recentArchiveFiles()` 只取**最近 30 天**（`ARCHIVE_SCAN_DAYS`）。
 * 可横幅对她说的是「**更早的**用 memory_search 查」—— 没加任何时间限定。
 *
 * 实测（造 60 天归档，每天一条带独特标记）：
 *   第 31~60 天（较新）→ 搜得到
 *   **第 1~30 天（更早）→ 0 条**
 * 而记忆本是**长期**的。一个月前定下的规矩，正是她最需要想起来的那种。
 * 这跟第 16 轮「假指针」、第 22 轮「参数假指针」是同一个病族的第 5 次复发：
 * **让她去查一个部分查不到的地方**。
 *
 * ── 修法：不按天数切，按「扫描预算」分级 ──
 *
 * 「只扫 30 天」和「扫全部」都不是对的答案：
 *   · 只扫 30 天 → 老记录永远搜不到（上面实测）
 *   · 一上来扫全部 → 三年后每天 1MB 归档，光读盘就卡死（第 14 条那个形状）
 *
 * 所以改成**两段式**：先扫最近 `ARCHIVE_HOT_DAYS` 天（够快，覆盖绝大多数查询）；
 * 这一段一条都没搜到时，再往前补扫更老的（`ARCHIVE_COLD_MAX_FILES` 封顶）。
 * 判据是「有没有命中」，而不是「今天几号」——
 * 只要记忆里真有这个词，就一定翻得到；没有的话最多多花一次读盘。
 */
const ARCHIVE_HOT_DAYS = 30;
/* 冷段最多再翻多少个文件 —— 挡住「三年归档一次全读」那种极端情况。
   一天一个文件，600 天 ≈ 两年，对短句搜索够用了。 */
const ARCHIVE_COLD_MAX_FILES = 600;
const ARCHIVE_MAX_BYTES = 4 * 1024 * 1024;

/** 归档目录里的全部日期文件，按日期**倒序**（文件名就是 YYYY-MM-DD.md，字符串序 == 日期序）。 */
function allArchiveFiles() {
  const dir = join(STATE(), 'memory-archive');
  let names = [];
  try { names = readdirSync(dir); } catch { return []; }
  return names
    .filter((n) => /^\d{4}-\d{2}-\d{2}\.md$/.test(n))
    .sort()
    .reverse()
    .map((n) => ({ day: n.slice(0, 10), path: join(dir, n) }));
}

/** 兼容老名字：只取最近若干天（热段）。 */
function recentArchiveFiles(maxDays = ARCHIVE_HOT_DAYS) {
  return allArchiveFiles().slice(0, Math.max(1, maxDays));
}

/**
 * 把所有本子文件列出来（当前人设 + 其它人设）。
 * 当前那本排最前 —— 打分时它天然占优（同样的命中，新的更值钱）。
 */
function allMemoryFiles() {
  const cur = activeFile();
  const out = [{ label: '', path: cur, current: true }];
  const dir = join(STATE(), 'my-memory');
  let names = [];
  try { names = readdirSync(dir); } catch { names = []; }
  for (const n of names) {
    if (!/\.md$/.test(n)) continue;
    const p = join(dir, n);
    if (p === cur) continue;
    out.push({ label: n.replace(/\.md$/, ''), path: p, current: false });
  }
  return out;
}

export function searchMemory(query, limit = 8) {
  const q = String(query || '').trim();
  if (!q) return [];
  const terms = q.split(/[\s,，、。;；!！?？]+/).filter((t) => t.length >= 1);
  if (!terms.length) return [];

  /** 命中打分：命中几个词就是几分。位置加权只在本子内部用，跨来源不比较。 */
  const hitOf = (text) => {
    let hit = 0;
    for (const t of terms) if (String(text).includes(t)) hit += 1;
    return hit;
  };

  const scored = [];

  /**
   * ① 本子（当前人设优先，其它人设也算）
   *    位置加权沿用老逻辑（越靠后越新），这样同一本里"新的那条"优先。
   */
  for (const file of allMemoryFiles()) {
    let raw = '';
    try { raw = readTextNoBom(file.path); } catch { continue; }
    if (!raw) continue;
    const { fixed, roll, detail } = parseMemory(raw);
    const pool = [
      ...roll.map((r) => ({ kind: '滚动', text: String(r.text || '') })),
      ...String(detail ?? '').split('\n').filter((l) => l.trim()).map((t) => ({ kind: '详细', text: t })),
      ...String(fixed ?? '').split('\n').filter((l) => l.trim().startsWith('- ')).map((t) => ({ kind: '固定', text: t })),
    ];
    for (let i = 0; i < pool.length; i += 1) {
      const it = pool[i];
      const hit = hitOf(it.text);
      if (!hit) continue;
      scored.push({
        kind: file.current ? it.kind : it.kind + '·' + file.label,
        text: it.text,
        score: hit * 10 + Math.round((i / Math.max(1, pool.length)) * 5),
        order: i,
      });
    }
  }

  /**
   * ② 归档（这才是横幅叫她去查的地方）
   *
   * 归档按天分文件，越新的天分数略高一点点 —— 但那点分数不能盖过"命中词多"，
   * 否则搜一个只在三个月前记过的词，会被一条只命中一个词的新记录压掉。
   * 所以：分数主体仍是 `hit*10`，天数只做同分时的次级排序（`order`）。
   *
   * 【2026-11-28 改·两段式，老记录也要搜得到】
   * 原来只扫最近 30 天 → 第 1~30 天的记录搜不到（实测 0 条），
   * 而横幅说的是「**更早的**用 memory_search 查」，又一个假指针。
   * 现在：先扫热段（最近 30 天，快）；**热段一条没命中就往前补扫**，
   * 封顶 `ARCHIVE_COLD_MAX_FILES` 个文件，挡住「三年归档一次全读」。
   * 判据是「有没有命中」而不是「今天几号」。
   */
  const scanArchiveRange = (files, orderBase) => {
    let found = 0;
    for (let di = 0; di < files.length; di += 1) {
      const d = files[di];
      let st = null;
      try { st = statSync(d.path); } catch { continue; }
      if (!st || st.size > ARCHIVE_MAX_BYTES) continue;
      let raw = '';
      try { raw = readTextNoBom(d.path); } catch { continue; }
      /**
       * 【2026-11-28 修·裸行归档了却搜不到（第七处）】
       *
       * 原来只认两种形状：`- R0001 [时间] …` 和 `- 任意文字`。
       * 可归档里的条目**不一定带 `- `** —— `splitDetailOverflow` 挤出来的
       * 详细区行是原样搬过去的，而详细区可能存在裸行：
       *   · 主人手工编辑过本子
       *   · 别的会话「整文件写回」把格式冲掉了（这条是常事，见长期记忆）
       *   · 老版本写入、后续格式改过
       * 实测：详细区 8 行里混 2 行裸文本 → 被挤进归档文件里**明明有**，
       * `memory_search` 却返回 0 条（归档里 `RAWDET02` 逐字节都在）。
       * **写进去了、搜不出来**，比根本没写进去更坏：看归档索引会以为"记着了"。
       *
       * 现在只跳过真正无意义的行：标题（`#`）、引用（`>`）、空行。
       * 宁可多搜几行无关文字，也不能把真有内容的行过滤掉。
       */
      const lines = raw.split('\n')
        .map((l) => l.trim())
        .filter((t) => t !== '' && !t.startsWith('#') && !t.startsWith('>'));
      for (let i = 0; i < lines.length; i += 1) {
        const t = lines[i].trim();
        const hit = hitOf(t);
        if (!hit) continue;
        found += 1;
        scored.push({
          kind: '归档·' + d.day,
          text: t,
          /* 天数归一化到 0~5：越新的天加成越高，但最多 +5，压不过一个命中词（+10） */
          score: hit * 10 + Math.round((1 - di / Math.max(1, files.length)) * 5),
          /* 同分时：归档内部按行序，越靠后越新 */
          order: orderBase + (files.length - di) * 1000 + i,
        });
      }
    }
    return found;
  };

  const allDays = allArchiveFiles();
  const hot = allDays.slice(0, ARCHIVE_HOT_DAYS);
  const hotHits = scanArchiveRange(hot, 100000);
  if (hotHits === 0 && allDays.length > hot.length) {
    /* 热段没命中 → 往前翻，但封顶，避免「三年归档一次全读」 */
    const cold = allDays.slice(hot.length, ARCHIVE_COLD_MAX_FILES);
    scanArchiveRange(cold, 200000);
  }

  scored.sort((a, b) => (b.score - a.score) || (a.order - b.order));
  return scored.slice(0, Math.max(1, Math.min(30, Number(limit) || 8)));
}

/**
 * 组装「给模型看的那一段」。
 *
 * @param {number} maxChars 总字数上限
 * @param {string} [file] 读哪一本。不给就按当前人设（老行为，一个字不变）。
 *
 * 【2026-11-27 加 `file` 参数·P0-5「自建智能体的注入没有闸」】
 *
 * 原来这个函数写死 `activeFile()`，所以自建智能体（`readMemoryFor`）那条路
 * **根本用不上它** —— 那条路直接把文件全文拼进提示，没有 22 条注入上限、
 * 没有 `MAX_CHARS` 字数上限、没有横幅、没有「关着只能看」的警告。
 * 实测一份 44799 字节的本子，自建身份注入 44799 字节（≈3 万 token），
 * 内置身份同一份只注入 125 字。
 *
 * 加个 `file` 参数，让两条路共用同一套截断逻辑 ——
 * **不是复制一份"给自建用的 composeMemory"**，本次四个 bug 的共同形状
 * 就是"同一件事两份实现，修了一份忘了另一份"。
 */
/**
 * @param {number} [maxChars] 预算
 * @param {string|null} [file] 读哪本（null = 当前人设那本）
 * @param {object} [opts]
 * @param {boolean} [opts.write=true] 超预算时允不允许写回本子
 *
 * 【2026-11-28 加 opts.write —— 被这个「只读函数会写盘」坑了第二次，必须给它一个开关】
 *
 * 这个函数最初的设计是：正文超字数就把挤出去的条目归档并**写回本子**。
 * 注释当时写着「只读函数里做写入是没办法的事 —— 不写就等于丢掉」，
 * 那个取舍本身有道理（不留归档就是真丢）。
 *
 * 但代价是**每一个调用它的人都会意外改本子**，今天栽了第二个跟头：
 *   第一次（第 24 轮）：传 `maxChars=0` 测容错 → 所有内容都"超预算"
 *     → 把主人真实的 54 条滚动写成 10 条（靠归档恢复）。
 *   第二次（本轮）：群聊要按 4000 预算取记忆 → 它照做，顺手把
 *     54 条里 42 条挤进了归档、本子从 16700 字节掉到 7779。
 *     **这次是我自己写的调用**，而我在注释里还写着"群聊要小预算"，
 *     完全没想到"小预算"在这个函数里等于"写小本子"。
 *
 * 所以给调用方一个明确的开关：
 *   · `write: true`（默认）—— 主路 `memoryText()` 用。挤出就归档 + 写回，行为不变。
 *   · `write: false` —— **只读预览**。按预算截断给文本，一个字节都不落盘。
 *     群聊、`memoryInfo()`、以及任何"只是想知道现在长什么样"的调用都该用它。
 *
 * 判据不是"谁在调"，是"要不要留下副作用"。默认保持 true 是为了
 * 主路行为逐字不变 —— 那条路每轮都跑，改它的风险远大于收益。
 */
export function composeMemory(maxChars = MAX_CHARS, file = null, opts = {}) {
  /* 【不许写盘】显式 false 才关；传任何别的东西（undefined/1/'x'）都按默认允许写 */
  const allowWrite = !(opts && opts.write === false);
  /**
   * 【2026-11-28 加·预算兜底】在函数**第一行**就把非法预算挡掉。
   *
   * 不能只在调用方判：`composeMemory` 是导出的，`check-*` 脚本、
   * `memory-selftest`、以后的代码都可能直接调它。
   * 而且这里一旦带着坏预算往下跑，副作用是**写盘**，事后没法回滚。
   *
   * 三种坏值都要兜：`null`（默认参数兜不住）、负数、0、以及被转成 NaN 的字符串。
   * 兜法是「退回默认」，不是「抛错」—— 抛错会让「读记忆」这件事整轮失败，
   * 比用一个保守预算读出来更糟。
   */
  const budgetRaw = Number(maxChars);
  const budget = Number.isFinite(budgetRaw) && budgetRaw >= MIN_COMPOSE_BUDGET
    ? Math.floor(budgetRaw)
    : MAX_CHARS;
  if (budget !== budgetRaw) {
    try {
      console.warn('[my-memory] composeMemory 收到的预算不合法（' + String(maxChars)
        + '），已按 ' + budget + ' 处理 —— 这个函数超预算会写盘，坏预算会写坏本子');
    } catch {}
  }
  /**
   * 【2026-11-28 加·file 参数兜底】同上一条的道理：`file` 传错（数字、空串、
   * 对象）时 `readTextNoBom` 会抛错，被下面的 catch 兜住 → **返回一片空白**。
   * 那样「读记忆」这件事静默变成「没有记忆」，比抛错还难查 —— 她只是突然什么都不记得了。
   * 所以非字符串一律当「没传」，走当前人设那本。
   */
  const fileOk = typeof file === 'string' && file.trim() !== '';
  const target = fileOk ? file : activeFile();
  if (!fileOk) ensureFile();
  let raw = '';
  try { raw = readTextNoBom(target); } catch { return { text: '', keptRoll: 0, totalRoll: 0 }; }

  const { fixed, roll, detail, archive } = parseMemory(raw);
  const detailLines = String(detail ?? '').split('\n').filter((l) => l.trim() !== '');

  if (fixed === '' && roll.length === 0 && detailLines.length === 0 && archive.length === 0) {
    return { text: '', keptRoll: 0, totalRoll: 0 };
  }

  const totalRoll = roll.length;
  // 【2026-11-05】注入只给最近 INJECT_ROLL 条，其余留在本子里等她查
  /**
   * 【2026-11-27 修·P0「净蒸发 58 条」】
   *
   * 原来这里算的是「注入用的 keptRoll = 最近 22 条」，然后下面写回文件时
   * **直接拿 keptRoll 当整本的滚动区**（`roll: keptRoll`）——
   * 可 keptRoll 从头就只有 22 条，最前面 80-22=58 条压根不在里面，
   * 也不在 evicted 里（evicted 只从 keptRoll 里往外丢）。
   *
   * 结果：只要这一轮超字数触发一次写回，R1~R58 就**既没留在文件里、
   * 也没进归档**，彻底蒸发。实测 80 条的库调用一次 composeMemory：
   * 蒸发 67 条、归档救回 9 条、**永久丢失正好 58 条**。
   *
   * 修法：分清「给模型看的」和「库里存的」。
   *   · injectFrom = 只注入最近 INJECT_ROLL 条的起点
   *   · keptRoll   = 注入的那一段（被挤时会缩短）
   *   · 写回文件   = roll.slice(0, injectFrom) 这 58 条（从没被碰过，必须留）
   *                  + keptRoll（没被挤掉的）
   * 被挤掉的照旧进归档，一条都不许凭空消失。
   */
  const injectFrom = Math.max(0, roll.length - INJECT_ROLL);
  let keptRoll = roll.slice(injectFrom);
  /**
   * 【2026-11-28 修】详细区超员**先归档再截断**，不许裸 slice。
   *
   * 原来这里是 `detailLines.slice(-DETAIL_LIMIT)` —— 详细区一旦超过 5 行
   * （两本合并后最多 10 行、老版本留过更多行的都会撞上），
   * 前面的行直接被扔掉：不进归档、`memory_search` 也搜不到。
   * 和 2026-11-27 修过的「滚动区净蒸发」是同一个形状，只是这次在详细区。
   */
  const _detailTrim = splitDetailOverflow(detailLines, DETAIL_LIMIT);
  let keptDetail = _detailTrim.kept;
  /* 【2026-11-28】超员那几条先"记账"、不在这里落盘：
     真正写归档走下面那个统一出口（`evicted` 那一块），
     免得这一处写一次、下面再写一次，同一批在归档里出现两遍、
     「（N 条）」这个数字也跟着虚高。 */
  const evictedDetailSnap = _detailTrim.overflow;
  let keptFixed = fixed;
  let keptArchive = archive;

  const build = () => [
    `${ZONE_FIXED}（永久保留）`,
    '',
    String(keptFixed ?? '').trim() || '（还没记下固定事实）',
    '',
    `${ZONE_ROLL}（这里只给最近 ${keptRoll.length} 条，共 ${totalRoll} 条`
      + (totalRoll > keptRoll.length ? ` —— 更早的用 memory_search 查` : '')
      + '）',
    '',
    keptRoll.map((r) => r.text).join('\n'),
    '',
    `${ZONE_DETAIL}（最近 ${keptDetail.length} 轮）`,
    '',
    keptDetail.join('\n'),
    '',
    ZONE_ARCHIVE,
    '',
    keptArchive.length
      ? keptArchive.join('\n')
      : '（暂时没有归档。图上那条「早期对话摘要」是会话压缩的成果，跟这本本子不是一回事）',
  ].join('\n').trim();

  /**
   * 【超长怎么退】2026-10-30 改过，原来有两处坑：
   * ① 固定记忆用 slice 一刀切，末尾的「待办」直接被砍光，还把事实切成半句；
   * ② 退的顺序是「先退滚动 → 再退详细 → 最后固定」，可固定区自己的
   *    「错误与修复/关键事实」能涨到 12000 字，等于把 80 条滚动几乎全挤掉。
   * 现在固定区一超过总预算的 62%，就按行退（先退非关键小节），
   * 剩下的位置留给滚动和详细。
   */
  keptFixed = tidySections(keptFixed);
  const fixedBudget = Math.max(3000, Math.floor(budget * 0.62));
  // 待办是手上的活口，不能因为字数紧就被退光：先单独给它留最多 1800 字（还不占别的预算）
  keptFixed = keepSectionIntact(keptFixed, '## 待办', 1800);
  if (keptFixed.length > fixedBudget) {
    keptFixed = frameFixed(keptFixed, fixedBudget).text;
  }
  let text = build();
  /**
   * 【按字数挤出去的，也得进归档】—— 2026-10-30
   *
   * 原来这里只会 `keptRoll.slice(1)` 一直丢到塞得进为止，丢了就没了。
   * 而 appendRolling 那条路（超 80 条）是会 archiveOverflow 写进 memory-archive 的，
   * 两条路一个记得留档、一个直接蒸发 —— 结果就是这本子滚动区写着「65 条」，
   * 实际只剩 46 条能看见，中间 19 条连归档文件都没进去过（memory-archive 目录一直是空的）。
   *
   * 现在丢掉之前先把它们攒起来，最后一并归档，并在索引里记一笔。
   */
  const evicted = [];
  /**
   * 【2026-11-27 修·第三轮：详细区被字数挤掉也进 evicted】
   *
   * 下面第二圈 `while (keptDetail.length > 0 && text.length > maxChars)`
   * 原来是**裸 `slice(1)`** —— 挤掉就没了。而滚动条那圈会 `evicted.push` 进归档。
   * 两条路一个留档、一个蒸发，跟 2026-10-30 修过的那次滚动条问题一模一样。
   *
   * 后果实测（造 80 条 + 最后 5 轮带 3000 字 detail + 固定区压爆）：
   * 调一次 composeMemory → FE76/FE77 的 **detail 正文既不在本子、也不在归档、
   * memory_search 也搜不到**，永久丢失 2 条。摘要还在，细节没了，没任何提示。
   *
   * 顺带记一条教训：**第一版探针判「tag 还在不在」是假通过** ——
   * 摘要行和 detail 行共用同一个 R 编号，tag 出现在磁盘上完全可能是
   * "摘要还在、detail 早没了"。判据必须判 detail 独有的正文。
   * 这跟 MEMORY 第 17 条同源：判据要钉危害本身，不要钉一个顺带还在的痕迹。
   */
  const evictedDetail = [];
  // 再兜一层：先丢最旧的滚动条，再丢详细区
  while (keptRoll.length > 0 && text.length > budget) {
    evicted.push(keptRoll[0]);
    keptRoll = keptRoll.slice(1);
    text = build();
  }
  while (keptDetail.length > 0 && text.length > budget) {
    evictedDetail.push(keptDetail[0]);
    keptDetail = keptDetail.slice(1);
    text = build();
  }
  if (text.length > budget) {
    keptArchive = [];
    const framed = frameFixed(keptFixed, budget - 320);
    keptFixed = framed.text;
    text = build();
  }

  /**
   * 把这次因为字数挤出去的滚动条真正落盘归档。
   * 只读函数里做写入是没办法的事 —— 不写就等于丢掉，宁可多一个副作用也不让记录蒸发。
   * 归档失败也不能影响记忆本本身的输出，所以整块包在 try 里。
   *
   * 【2026-11-27 修·P0】写回的滚动区 = 「从没碰过的那段」+「还留着的这段」。
   * 只写 keptRoll 就是上面说的净蒸发 58 条的根源 —— 那段不在 keptRoll 里，
   * 也没机会进 evicted，一写就没了。
   *
   * 【2026-11-28 修】`evictedDetailSnap`（详细区超员那几条）也并进来。
   * 原来详细区的超员根本不进这里 —— 它被 `slice(-DETAIL_LIMIT)` 在上游就扔了，
   * 连"被字数额度挤掉"这个名分都没有，所以永远走不到归档。
   * 现在两批一起归档、一起写回，详细区超员和滚动条超员一个待遇。
   */
  const _allEvicted = [...evicted, ...evictedDetailSnap, ...evictedDetail];
  /**
   * 【只读预览：按预算截断，但一个字节都不落盘】
   *
   * 走到这里说明超预算了。`allowWrite === false` 时**跳过归档、跳过写回** ——
   * 因为调用方只是想"按小预算看看现在长什么样"（群聊就是），
   * 让它顺手改本子是把副作用强加给一个读取动作。
   *
   * 跳过后 `text` 仍然是按预算截断的版本（下面的 render 早就拼好了），
   * 所以调用方拿到的内容完全一样，只是磁盘不动。
   */
  if (_allEvicted.length && allowWrite) {
    try {
      const day = new Date().toISOString().slice(0, 10);
      /**
       * 滚动条和详细区一起归档 —— 两边都是"被挤出去的记录"，
       * 只是所在的小节不同。合并成一批写，索引里那个「（N 条）」才是真数。
       */
      const hook = archiveOverflow(_allEvicted, day);
      /**
       * 【2026-11-27 修·hook 为空时也必须写回】
       *
       * 上面存档失败会返回 null。老代码只有 `if (hook)` 才写文件 ——
       * 也就是说**存档失败的时候，那批记录既不在归档里、也不在文件里**，
       * 消失得比原来还彻底。现在改成：不管存没存成，写回都做，
       * 只是归档索引那一行有没有的区别。
       */
      const nextArchive = hook ? mergeArchiveIndex(archive, hook) : archive;
      const untouched = injectFrom > 0 ? roll.slice(0, injectFrom) : [];
      writeMemAtomic(
        target,
        renderMemory({ fixed, roll: [...untouched, ...keptRoll], detail: keptDetail, archive: nextArchive }),
      );
      if (!hook) {
        try {
          console.warn('[my-memory] 超字数那 ' + _allEvicted.length
            + ' 条（滚动 ' + evicted.length + ' + 详细超员 ' + evictedDetailSnap.length
            + ' + 详细挤掉 ' + evictedDetail.length
            + '）没存进归档（本子已写回，但这批只能从 memory_search 找不到）');
        } catch {}
      }
    } catch (e) {
      /* 【2026-11-27 修·不许静默】原来这里是空的 catch {}。
       * 归档写不进去 = 这批记录真的要没了，必须留一行日志，否则没人会知道。 */
      try { console.warn('[my-memory] 超字数归档没做成（这批记录可能丢）：' + String((e && e.message) || e)); } catch {}
    }
  }

  return {
    text,
    keptRoll: keptRoll.length,
    totalRoll,
    evicted: evicted.length,
    evictedDetail: evictedDetail.length + evictedDetailSnap.length,
  };
}

/** 下一个编号：从文件里现有的最大编号 +1，不用模型自己数。 */
export function nextTurnId() {
  ensureFile();
  let raw = '';
  try { raw = readTextNoBom(activeFile()); } catch { return 'R0001'; }
  const { roll } = parseMemory(raw);
  const max = roll.reduce((m, r) => Math.max(m, Number(r.num) || 0), 0);
  return 'R' + String(max + 1).padStart(4, '0');
}

/** 把滚出去的条目按天归档，返回归档索引那一行。 */
function archiveOverflow(overflow, day) {
  if (!overflow || !overflow.length) return null;
  const dir = join(config.dataDir, '.state', 'memory-archive');
  try { if (!existsSync(dir)) mkdirSync(dir, { recursive: true }); } catch {}
  const p = archiveFile(day);
  // 只收真正有字的条目：以前遇到空条目会写出一个「只有标题」的空归档文件，
  // 而且写失败被 catch 静默吞掉，事后完全查不出为什么。
  const rows = overflow
    .map((r) => (typeof r === 'string' ? r : r && r.text))
    .filter((x) => typeof x === 'string' && x.trim() !== '')
    /**
     * 【2026-11-28 修·统一成列表项】归档文件是给人看也给她读的清单，
     * 里面混进裸文本行时，`memory_search` 的行过滤曾经把整行丢掉
     * （搜索侧已放宽，但**存的时候就存整齐**才是根上的做法）。
     * 裸行补 `- `，已有前缀的原样保留，多行内容每行都补。
     */
    .flatMap((x) => String(x).split('\n'))
    .map((l) => l.replace(/\s+$/, ''))
    .filter((l) => l.trim() !== '')
    .map((l) => (/^\s*[-*+]\s/.test(l) ? l : '- ' + l.trim()));
  if (!rows.length) return null;
  try {
    if (!existsSync(p)) appendFileSync(p, `# 记忆归档 · ${day}\n\n`, 'utf8');
    appendFileSync(p, rows.join('\n') + '\n', 'utf8');
  } catch (e) {
    // 不再静默失败：写不进去要留个痕，不然归档丢了都不知道
    try { console.warn('[my-memory] 归档写失败 ' + p + ': ' + (e && e.message)); } catch {}
    return null;
  }
  return { path: p, count: rows.length };
}

/**
 * 把这次归档并进索引：同一个归档文件只留一行，条数累加。
 * 免得同一天滚出五条就写五行，索引看着像流水账。
 */
function mergeArchiveIndex(archive, hook) {
  if (!hook) return archive;
  const lines = (archive || []).filter((l) => l !== hook.path && !String(l).includes(hook.path));
  const prev = (archive || []).find((l) => String(l).includes(hook.path));
  const prevCount = prev ? Number((/（(\d+) 条）/.exec(prev) || [])[1] || 0) : 0;
  const total = prevCount + hook.count;
  return [...lines, `- ${hook.path}（${total} 条）`];
}

/** 详细区某一行是不是「只是摘要的副本」——没传 detail 时 detailLine === line，形状固定。 */
function isPlainSummaryCopy(l) {
  return /^-\s*R\d+\s*\[[^\]]*\]\s*摘要：/.test(String(l).trim());
}

/**
 * 详细区超员：**算出该挤掉哪些、该留哪些**。纯函数，不落盘。
 * 返回 `{ kept, overflow }`，`overflow` 已剔掉「只是摘要副本」的那些。
 *
 * 【2026-11-28 修·详细区超员在三条路上静默蒸发】
 *
 * 2026-11-27 修过一次「净蒸发 58 条」，修的是**滚动区**：
 * 写回时只拿注入用的 `keptRoll` 当整本，前面那段既不在文件也不在归档。
 * 同一个形状在**详细区**还剩三处没修，全是裸 `slice(-DETAIL_LIMIT)`：
 *
 *   · `composeMemory()` —— 超字数写回时（这条路最常走，每轮都调）
 *   · `appendFixed()`   —— 往固定区钉一条时顺带重渲染整本
 *   · `mergeMemoryText()` —— 两本合并（`a.detail + b.detail` 最多 10 行）
 *
 * 实测（隔离目录，详细区 8 行独有正文，预算逼出写回）：
 * 本子只剩 5 行、归档 0 条，**前 3 行永久消失** —— `memory_search` 也搜不到，
 * 因为搜索只读本子 + 归档。而 `memory_add` 的工具描述对她写的是
 * 「想留得更细一点就写在这儿，不占滚动条的编号」，听着像"多写没坏处"。
 *
 * 为什么收成一份：本次连修的四个 bug 共同形状都是「同一件事两份实现，
 * 修了一份忘了另一份」。截断规则只许有这一处，其余路径都调它。
 *
 * 副本（`摘要：`开头的那些）不算丢失 —— 摘要本体在滚动区，超 80 条时
 * 会走 `overflow` 正常归档，重复收一遍只会让「（N 条）」这个数字虚高。
 */
function splitDetailOverflow(allLines, limit = DETAIL_LIMIT) {
  const src = Array.isArray(allLines) ? allLines : String(allLines ?? '').split('\n');
  const lines = src
    .map((l) => String(l).replace(/\s+$/, ''))
    .filter((l) => l.trim() !== '' && !l.trim().startsWith('>'));
  if (lines.length <= limit) return { kept: lines, overflow: [] };
  const kept = lines.slice(-limit);
  const overflow = lines.slice(0, lines.length - limit).filter((l) => !isPlainSummaryCopy(l));
  return { kept, overflow };
}

/**
 * 详细区超员：算出该挤掉哪些，**当场归档**，返回留下的。
 * 给不走 composeMemory 那条统一出口的路径用（appendFixed / 合并两本）。
 * 归档失败也不抛 —— 但必须留一行痕，不许静默。
 */
function trimDetailKeepingArchive(allLines, limit = DETAIL_LIMIT, day) {
  const { kept, overflow } = splitDetailOverflow(allLines, limit);
  if (!overflow.length) return { kept, overflow, hook: null };
  let hook = null;
  const d = day || new Date().toISOString().slice(0, 10);
  try {
    hook = archiveOverflow(overflow, d);
    if (!hook) {
      try {
        console.warn('[my-memory] 详细区超员挤出去的 ' + overflow.length
          + ' 条没存进归档（本子照样只留 ' + limit + ' 条，这批只能从原文里找回来了）');
      } catch {}
    }
  } catch (e) {
    try {
      console.warn('[my-memory] 详细区超员挤出去的 ' + overflow.length
        + ' 条没存进归档：' + String((e && e.message) || e));
    } catch {}
  }
  return { kept, overflow, hook };
}

/**
 * 【2026-12-28 主人令·记忆本不是一成不变的：既有条目要能改、能删】
 *
 * 旧口径只有「往里加」：主人日常聊天里改口径（喜好/习惯/约定变了），
 * 新的只能再叠一条，跟旧条目打架，注入时两条一起读 —— 等于没改。
 * 所以补三个出口（memory_fix 工具走这里）：按编号改滚动条、按原话片段改固定区、
 * 按编号或片段删一条。关着（memoryOff）一律拒写，跟 appendRolling 同守门。
 *
 * 滚动条原文带编号与时间戳，改时只换正文、编号和时间戳保持（知道这条改过，
 * 要查哪天记的还查得到；时间戳是记的那天，不是改的那天，别冒充）。
 * 固定区按子串定位：片段必须唯一命中，命中多条就报错要求收窄 ——
 * 删/改错条比不改更糟，宁可让她把片段写准。
 */
const _MF_DATE_RE = /^\d{4}-\d{1,2}-\d{1,2}(\s+\d{1,2}:\d{2})?\s*/u;

function _mfNormId(id) {
  const m = String(id ?? '').trim().toUpperCase().match(/^R(\d{1,6})$/);
  return m ? 'R' + m[1].padStart(4, '0') : null;
}

/** 按编号改一条滚动摘要。@returns {{ok, id?, text?, error?}} */
export function updateRollingEntry(id, text) {
  if (memoryOff()) return { ok: false, error: OFF_HINT };
  const want = _mfNormId(id);
  if (!want) return { ok: false, error: 'id 格式不对（应如 R0007）：' + String(id ?? '') };
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return { ok: false, error: 'text 是空的，没东西可改成。' };
  ensureFile();
  const { fixed, roll, detail, archive } = parseMemory(readTextNoBom(activeFile()));
  const at = roll.findIndex((r) => r.id === want);
  if (at < 0) return { ok: false, error: `没有编号 ${want} 这条（本子里最新编号到 ${roll.length ? roll[roll.length - 1].id : '无'}，去翻翻看编号是不是记错了）。` };
  const old = String(roll[at].text || '');
  const head = (old.match(/^-\s*R\d+\s*(\[[^\]]*\]\s*)?/) || [])[0] || `- ${want} `;
  const line = `${head}摘要：${clean}`;
  const nextRoll = roll.map((r, i) => (i === at ? { ...r, text: line } : r));
  /**
   * 【连坐：详细区同编号行跟改】appendRolling 把一句同时写进滚动区和最近详细区，
   * 只改滚动区的话详细区还留着旧句副本，注入时新旧并存（2026-12-28 哨兵实测抓到）。
   * 详细区同编号的行整行换成改后的新句（保持「- Rxxxx [时间] 正文」形状）。
   */
  const detailLines = String(detail ?? '').split('\n').map((l) => {
    const t = l.trim();
    if (!new RegExp(`^-\\s*${want}\\b`).test(t)) return l;
    return line;
  });
  writeMemAtomic(activeFile(), renderMemory({ fixed, roll: nextRoll, detail: detailLines.join('\n'), archive }), 'utf8');
  return { ok: true, id: want, text: clean };
}

/* 固定区片段定位口径：只认「- 」开头的正文条，## 标题行与说明行不算命中。
 * （骨架标题里常带「主人」二字，按整行数会误报多命中；哨兵实测抓到过。） */
function _mfFixedHits(lines, frag) {
  return lines
    .map((l, i) => ({ l, i }))
    .filter(({ l }) => /^\s*-\s/.test(l) && l.includes(frag));
}

/** 按原话片段改固定区钉住的那句（片段唯一命中才动）。@returns {{ok, text?, error?}} */
export function updateFixedEntry(find, text) {
  if (memoryOff()) return { ok: false, error: OFF_HINT };
  const frag = String(find ?? '').trim();
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim().replace(_MF_DATE_RE, '');
  if (!frag) return { ok: false, error: 'find 是空的，定位不到要改的那句。' };
  if (!clean) return { ok: false, error: 'text 是空的，没东西可改成。' };
  ensureFile();
  const { fixed, roll, detail, archive } = parseMemory(readTextNoBom(activeFile()));
  const lines = fixed ? fixed.split('\n') : [];
  const hits = _mfFixedHits(lines, frag);
  if (!hits.length) return { ok: false, error: `固定区里没找到含「${frag}」的那句（去翻翻记忆本原文，片段打准一点）。` };
  if (hits.length > 1) return { ok: false, error: `含「${frag}」的有 ${hits.length} 条，片段不够唯一 —— 把片段再收窄一点再试。` };
  const at = hits[0].i;
  const stamp = (String(lines[at]).match(/^\s*-\s*(\d{4}-\d{1,2}-\d{1,2})\s*/u) || [])[1] || '';
  lines[at] = `- ${stamp ? stamp + ' ' : ''}${clean}`;
  const nextFixed = keepPopulatedHeads(lines).join('\n').trim();
  const spaced = tidySections(nextFixed);
  const _dt = trimDetailKeepingArchive(detail, DETAIL_LIMIT);
  const _da = _dt.hook ? mergeArchiveIndex(archive, _dt.hook) : archive;
  writeMemAtomic(activeFile(), renderMemory({ fixed: spaced, roll, detail: _dt.kept, archive: _da }), 'utf8');
  return { ok: true, text: clean };
}

/** 删一条：给编号删滚动条，给片段删固定区那句（片段唯一命中才动）。@returns {{ok, removed, where?, error?}} */
export function removeMemoryEntry({ id, find } = {}) {
  if (memoryOff()) return { ok: false, error: OFF_HINT };
  ensureFile();
  const parsed = parseMemory(readTextNoBom(activeFile()));
  const want = id ? _mfNormId(id) : null;
  if (want) {
    const at = parsed.roll.findIndex((r) => r.id === want);
    if (at < 0) return { ok: false, error: `没有编号 ${want} 这条（本子里最新编号到 ${parsed.roll.length ? parsed.roll[parsed.roll.length - 1].id : '无'}）。` };
    const nextRoll = parsed.roll.filter((_, i) => i !== at);
    /* 连坐：详细区同编号副本一并删（appendRolling 双写，只删滚动区会留副本） */
    const keepRe = new RegExp(`^-\\s*${want}\\b`);
    const nextDetail = String(parsed.detail ?? '').split('\n')
      .filter((l) => !keepRe.test(l.trim())).join('\n');
    writeMemAtomic(activeFile(), renderMemory({ fixed: parsed.fixed, roll: nextRoll, detail: nextDetail, archive: parsed.archive }), 'utf8');
    return { ok: true, removed: 1, where: `滚动条 ${want}` };
  }
  const frag = String(find ?? '').trim();
  if (!frag) return { ok: false, error: '删要给 id（滚动条编号）或 find（固定区原话片段），两个都没给。' };
  const lines = parsed.fixed ? parsed.fixed.split('\n') : [];
  const hits = _mfFixedHits(lines, frag);
  if (!hits.length) return { ok: false, error: `固定区里没找到含「${frag}」的那句。` };
  if (hits.length > 1) return { ok: false, error: `含「${frag}」的有 ${hits.length} 条，片段不够唯一 —— 收窄片段再试。` };
  lines.splice(hits[0].i, 1);
  const nextFixed = keepPopulatedHeads(lines).join('\n').trim();
  const spaced = tidySections(nextFixed);
  const _dt = trimDetailKeepingArchive(parsed.detail, DETAIL_LIMIT);
  const _da = _dt.hook ? mergeArchiveIndex(parsed.archive, _dt.hook) : parsed.archive;
  writeMemAtomic(activeFile(), renderMemory({ fixed: spaced, roll: parsed.roll, detail: _dt.kept, archive: _da }), 'utf8');
  return { ok: true, removed: 1, where: '固定区那句' };
}

/**
 * 往滚动摘要加一条。
 *
 * 这是「写盘」这个显式动作里做的裁剪（上限的第二道保险）：
 * 满了 TURN_LIMIT 就从最旧的滚出去，归档到当天的文件，索引里留一行。
 */
export function appendRolling(summary, extra = {}) {
  if (memoryOff()) throw new Error(OFF_HINT);
  ensureFile();
  /* 【2026-12-30 经验闸·主人钦定】长期记忆也是经验落点：落盘前程序先验一遍，
   * 假路径/无锚结论就地标【待核实…】（只标不拒，理由见 exp-guard.mjs 文件头）。
   * 没有历史可对账（这函数的调用方没带 messages），只验路径+证据锚。
   * 验失败绝不连累落盘——try 包住，失败就用原文照常写。 */
  let clean = String(summary ?? '').trim();
  try {
    const v = verifyExperienceText(clean, {});
    if (v && typeof v.text === 'string') clean = v.text.trim();
  } catch { /* 验经验失败不挡记记忆 */ }
  if (!clean) throw new Error('summary 是空的，没东西可记');

  const { fixed, roll, detail, archive } = parseMemory(readTextNoBom(activeFile()));
  /**
   * 【2026-11-05 加·源头查重】
   *
   * 卡在同一个地方反复说同一段话时，来一条记一条 —— 80 条名额很快被同一件事占满，
   * 真正新的全被挤到归档里。主人看到的「记忆越来越乱」就是这个。
   * 以前只在 session-memory 那边做了查重，这边一直空着。
   *
   * 判据照抄那边：剃掉标点 / 空白 / 编号，比开头 60 字。
   * 不用相似度算法是怕误伤 —— 两件不同的事，开头很少一模一样。
   */
  const _normDup = (t) => String(t ?? '')
    .replace(/^.*?摘要：/, '')
    .replace(/[\s\u3000]+/g, '')
    .replace(/[，。、；：！？「」『』（）()【】\[\]…—\-·.,!?;:"']/g, '')
    .slice(0, 60);
  const _mine = _normDup(clean);
  if (_mine) {
    const _dup = (roll || []).some((r) => {
      const b = _normDup(r && r.text);
      return b && (b === _mine
        || (b.length >= 40 && _mine.length >= 40
          && (b.startsWith(_mine.slice(0, 40)) || _mine.startsWith(b.slice(0, 40)))));
    });
    if (_dup) {
      return {
        id: null, path: activeFile(), count: (roll || []).length,
        limit: TURN_LIMIT, archived: 0, skipped: 'duplicate',
      };
    }
  }
  const id = nextTurnId();
  const now = new Date();
  const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  /**
   * 【2026-11-30 修·同一天的归档被拆进两个文件】
   *
   * 归档文件按 `day` 分：`memory-archive/<day>.md`。这里原来是
   * `stamp.slice(0, 10)` —— 取的是**本地**日期；而另外三条会归档的路径
   * （`composeMemory` / `appendFixed` / `mergeMemoryText`）取的都是
   * `new Date().toISOString().slice(0, 10)` —— **UTC** 日期。
   *
   * 本机在 UTC+8，于是本地 00:00~08:00 这 8 小时里两者不同名：
   * 同一批「今天被挤出去的记忆」被写进两个文件（本地日期那个 + UTC 昨天那个），
   * 归档索引里出现两行、条数各算一半，主人按天翻归档会看到内容对不上。
   *
   * 统一到 UTC，跟其它三条路径一致（**改这三处，不是改它们三处**）：
   * 归档文件名是已经落盘的既有约定，跟着多数派走才不会新旧混着分叉。
   * 注意 `stamp` 本身保持本地时间不变 —— 那是给人看的时间戳，本地才对。
   *
   * 这个 bug 是怎么露出来的：门禁在全量回归里（本地 07:46 / UTC 前一日 23:46）
   * 读 `新 UTC 日.md` 读不到东西，判「丢了 1,2,3,4」；单独跑（本地 08:13 同 UTC 日）
   * 又全绿。**偶发不是偶发，是两个日期口径撞在一起了。**
   */
  const day = new Date().toISOString().slice(0, 10);

  const line = `- ${id} [${stamp}] 摘要：${clean}`;
  const nextRoll = [...roll, { id, num: Number(id.slice(1)), text: line }];
  const overflow = nextRoll.length > TURN_LIMIT ? nextRoll.slice(0, nextRoll.length - TURN_LIMIT) : [];
  const keptRoll = nextRoll.slice(-TURN_LIMIT);

  const hook = archiveOverflow(overflow, day);
  const nextArchive = hook ? mergeArchiveIndex(archive, hook) : archive;

  // 最近详细区：最新一条按需要写细一点（extra.detail），否则就用同一句
  const detailLine = extra.detail ? `- ${id} [${stamp}] ${String(extra.detail).trim()}` : line;
  const prevDetail = String(detail ?? '')
    .split('\n')
    .flatMap((l) => l.split(/,(?=\s*-\s*R\d)/))
    .map((l) => l.trim())
    .filter((l) => l !== '');
  const withNew = [...prevDetail, detailLine];
  /**
   * 【2026-11-27 修·second pass「详细区被挤掉就永久消失」】
   *
   * 详细区只留 `DETAIL_LIMIT(5)` 条，第 6 轮开始时最老那条就被 `slice` 掉了 ——
   * **直接消失**：不进归档（归档只收滚动条 `overflow`）、也搜不到
   * （`searchMemory` 只读本子 + 归档）。
   *
   * 而 `memory_add` 的工具描述对她说的是「可选。想留得更细一点就写在这儿，
   * 它只进「最近详细区」，**不占滚动条的编号**」—— 听着像"多写点没坏处"，
   * 完全没提"只留 5 轮"。她照这句话写了细节，过 6 轮就再也翻不到，
   * 摘要还在、细节没了，而且没有任何提示。
   *
   * 实测：12 轮之后第 1~7 轮的 detail 全部搜不到（0 条），摘要全都在。
   *
   * 修法跟滚动条一个待遇：**被挤出去的也进归档**，一样能 `memory_search` 搜到。
   * 归档行保持原样（`- Rxxxx [时间] 细节正文`），搜索端不需要额外适配。
   *
   * 【2026-11-28 改·收成一份实现】
   * 这里原来是第四份手写的「截断 + 挑出该归档的」——
   * 跟 `splitDetailOverflow` 同一件事两份实现。本次连修的四个 bug
   * 共同形状就是「两份实现，修了一份忘了另一份」，所以合并：
   * 「副本（`摘要：`开头的）不算丢失」这条判据也在 `splitDetailOverflow` 里，
   * 不用在这儿再抄一遍。
   */
  const _dt = splitDetailOverflow(withNew, DETAIL_LIMIT);
  const nextDetail = _dt.kept;
  let finalArchive = nextArchive;
  if (_dt.overflow.length) {
    try {
      const dhook = archiveOverflow(_dt.overflow, day);
      if (dhook) finalArchive = mergeArchiveIndex(finalArchive, dhook);
    } catch (e) {
      /* 不许静默：这批细节真要没了，得留一行 */
      try { console.warn('[my-memory] 详细区挤出去的 ' + _dt.overflow.length + ' 条没存进归档：' + String((e && e.message) || e)); } catch {}
    }
  }

  writeMemAtomic(activeFile(), renderMemory({ fixed, roll: keptRoll, detail: nextDetail, archive: finalArchive }), 'utf8');
  return { id, path: activeFile(), count: keptRoll.length, limit: TURN_LIMIT, archived: overflow.length };
}

/**
 * 往固定记忆的某个小节追加一条（永久保留，不进滚动区）。
 *
 * 主人说「以后都别这样」「永远记住」这类话，就写这儿 ——
 * 它不会被 80 条的名额挤掉。
 */
export function appendFixed(section, text) {
  if (memoryOff()) throw new Error(OFF_HINT);
  ensureFile();
  /**
   * 【别让日期写两遍】—— 2026-10-30
   *
   * 这里统一在条目前面盖一个日期，但工具那头（memory_pin）是把 text 原样递进来的。
   * 我写记忆的时候不知道程序会补日期，自己也顺手写了「2026-10-26 …」，
   * 结果长成「2026-10-26 2026-10-26 主人说…」，固定记忆里十几条都是这样。
   * 所以这里把 text 自己带的日期剥掉，只留程序盖的那个。
   */
  const stripOwnDate = (s) =>
    s.replace(/^\d{4}-\d{1,2}-\d{1,2}(\s+\d{1,2}:\d{2})?\s*/u, '').trim();
  let clean = stripOwnDate(String(text ?? '').trim());
  try {
    const v = verifyExperienceText(clean, {});
    if (v && typeof v.text === 'string') clean = v.text.trim();
  } catch { /* 验经验失败不挡记记忆（2026-12-30 经验闸） */ }
  if (!clean) throw new Error('要记的内容是空的');

  let head = String(section ?? '').trim();
  if (!head.startsWith('##')) {
    const hit = FIXED_SECTIONS.find((s) => s.replace(/^##\s*/, '') === head || s === `## ${head}`);
    head = hit || FIXED_SECTIONS[1];
  }

  const raw = readTextNoBom(activeFile());
  const { fixed, roll, detail, archive } = parseMemory(raw);
  const lines = fixed ? fixed.split('\n') : [];

  /* 【2026-11-05 加·源头查重】同一句话别钉第二遍 —— 理由同滚动摘要那条。
   * 固定记忆本来是「不会被 80 条挤掉」的位置，重复钉进去占的是永久名额。 */
  const _normFix = (t) => String(t ?? '')
    .replace(/^\d{4}-\d{1,2}-\d{1,2}(\s+\d{1,2}:\d{2})?\s*/u, '')
    .replace(/[\s\u3000]+/g, '')
    .replace(/[，。、；：！？「」『』（）()【】\[\]…—\-·.,!?;:"']/g, '')
    .slice(0, 60);
  const _mineFix = _normFix(clean);
  if (_mineFix) {
    const _dupFix = lines.some((l) => {
      const b = _normFix(String(l).replace(/^-\s*/, ''));
      return b && (b === _mineFix
        || (b.length >= 40 && _mineFix.length >= 40
          && (b.startsWith(_mineFix.slice(0, 40)) || _mineFix.startsWith(b.slice(0, 40)))));
    });
    if (_dupFix) return { path: activeFile(), section: head, skipped: 'duplicate' };
  }

  // 找到这个小节的标题，插在它内容的末尾
  const idx = lines.findIndex((l) => l.trim() === head);
  const now = new Date();
  const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const entry = `- ${stamp} ${clean}`;

  let nextFixedLines;
  if (idx < 0) {
    // 小节还不存在（比如文件刚建、骨架被清空了），补上标题再写
    nextFixedLines = [...lines, '', head, entry];
  } else {
    let at = idx + 1;
    while (at < lines.length && !/^##\s/.test(lines[at].trim())) at++;
    nextFixedLines = [...lines.slice(0, at), entry, ...lines.slice(at)];
  }

  const nextFixed = keepPopulatedHeads(nextFixedLines).join('\n').trim();
  // 小节之间统一隔一个空行。2026-10-30 加：不隔空行的话，`## 文件/路径/命令`
  // 会跟下一节的条目粘在一起，parseMemory 按标题切段时整节内容就错位了。
  const spacedFixed = tidySections(nextFixed);
  /**
   * 【2026-11-28 修】这里原来直接 `renderMemory({..., detail, ...})`。
   * 而 `renderMemory` 内部又是裸 `slice(-DETAIL_LIMIT)` ——
   * 详细区一旦超 5 行（合并过的本子、老版本留多行的都会撞上），
   * 钉一条固定事实就顺手把最旧的几行 detail 抹掉，不进归档也搜不到。
   * 现在先归档再截断，跟滚动区一个待遇。
   */
  const _dt = trimDetailKeepingArchive(detail, DETAIL_LIMIT);
  const _dArchive = _dt.hook ? mergeArchiveIndex(archive, _dt.hook) : archive;
  writeMemAtomic(
    activeFile(),
    renderMemory({ fixed: spacedFixed, roll, detail: _dt.kept, archive: _dArchive }),
    'utf8',
  );
  return { path: activeFile(), section: head };
}

/**
 * 组装成要注入提示的那一段（带横幅）。
 *
 * 就算本子还是空的，也要把**路径**报出来 ——
 * 否则新开局时我拿到一片空白，连该往哪写都不知道。
 *
 * 【2026-11-27 加 `who` 参数·P0-5】
 *
 * 自建智能体原来走 `readMemoryFor(who)` —— 直接读文件全文，**什么都没包**：
 * 没横幅、没路径、没「关着只能看」的警告、没 `memory_search` 提示，
 * 也没有 `composeMemory` 的 22 条 / 12000 字上限。实测一份 44799 字节的本子，
 * 自建身份注入 44799 字节（≈3 万 token），内置身份同一份只注入 125 字。
 *
 * 现在两种身份走同一个函数：传 `who` 就按 `who` 那本算，不传就是老行为。
 * **`memoryText()` 本身就是一个没有 who 的 `memoryText(null)`。**
 *
 * @param {{id?:string,name?:string}|null} [who] 不给就按当前人设
 */
/**
 * 组装"我看到的记忆本"那段文本。
 *
 * @param {object|null} who 按哪个身份那本（null = 当前人设那本）
 * @param {number} [maxChars] 预算。不传就是 MAX_CHARS（12000），主路行为一个字节不变。
 *
 * 【2026-11-28 加 maxChars 参数 —— 群聊要用，但绝不能复制第二份实现】
 *
 * 起因：`group.mjs` 的群聊路径原来只调 `buildSystemPrompt()`，压根没有记忆本。
 * 我第一版在 group.mjs 里自己写了一段「composeMemory(4000) 加个横幅」——
 * **这就是计划书里反复记的「同一件事两条实现」病**（P0-5 那个 bug 的同一个形状）。
 *
 * 那条自造的路漏了三样 `memoryText()` 本来就有的东西：
 *   ① `memoryOff()` 的「关着只能看」警告 —— 主人关掉长期记忆后，群聊照样把本子塞进去，
 *      而且不告诉她"现在不能写"，她只会在群里一遍遍试 memory_add；
 *   ② 「文件：<路径>」（她要更新本子得知道往哪写）；
 *   ③ 空本子时的引导语。
 *
 * 所以正确做法是**这个函数多收一个预算**，让群聊也走它 —— 一份实现，两处用。
 * 传非法值时退回 MAX_CHARS（跟 composeMemory 同一个兜底口径）。
 */
export function memoryText(who = null, maxChars = MAX_CHARS, sessionId = '') {
  /* 预算兜底：跟 composeMemory 同一口径，非法值退回默认，绝不把坏预算传下去 */
  const _b = Number(maxChars);
  const _budget = Number.isFinite(_b) && _b >= MIN_COMPOSE_BUDGET ? Math.floor(_b) : MAX_CHARS;
  /**
   * 【关着的时候：本子照给，但先说清「只能看不能写」】—— 2026-10-28
   *
   * 上一版这里是 `if (memoryOff()) return '';` —— 一个字都不给，
   * 连路径都不给（理由写得很足：她顺着路径 read_file 就把本子全拿下来了）。
   * 但那是替主人拿的主意。主人要的是「关掉之后还能翻，只是不许添」。
   *
   * 现在：内容照常拼进去，头尾各加一句状态 ——
   *   · 头：现在关着，只能看
   *   · 尾：不许调 memory_add / memory_pin，也不许拿 write_file 去改本子
   * 这两句必须写在**她读得到的地方**：光靠工具层拦，
   * 她不知道自己在做不该做的事，只会一遍遍试。
   */
  const off = memoryOff(sessionId);
  /**
   * 自建身份读自己那本；内置走老的 `composeMemory()`（不传 file，行为不变）。
   * 【注意】给自建身份传了 file 之后**不能**再 `ensureFile()` ——
   * 那会顺手把默认人设那本建出来，等于替主人写了一本他不要的本子。
   */
  const targetFile = who && (who.id || who.name) ? memoryFileFor(who) : null;
  /**
   * 【2026-11-28 修·缩小预算的调用不许写盘】
   *
   * `composeMemory` 超预算会把挤出去的条目归档并**写回本子**。
   * 主路（`_budget === MAX_CHARS`）每轮都跑，那个写回是必要的 —— 挤出不留档就是真丢。
   * 但**缩预算的调用不该有副作用**：传 4000 只是想"少看点"，不是想把本子改小。
   *
   * 我本轮真栽了一次：群聊按 4000 取记忆 → 54 条里 42 条被归档、本子 16700→7779 字节。
   * 判据很简单：`_budget < MAX_CHARS` 就是"缩预算预览"，一律只读。
   * 主路预算没变，行为逐字不变。
   */
  const _isPreview = _budget < MAX_CHARS || off;
  const _comp = targetFile
    ? composeMemory(_budget, targetFile, { write: !_isPreview })
    : composeMemory(_budget, null, { write: !_isPreview });
  /* 【2026-12-30 读时复验·主人追问「一开始对、后来过期会发现吗」】
   * 注入文本递出去之前复验绝对路径——过期路径标【过期·路径不存在】。
   * 只读预览不回写盘（那条路的规矩就是「一个字节都不落盘」，回写会破契约）；
   * 只标当次输出。主路（!_isPreview）composeMemory 本就有写回逻辑，过期标记
   * 随它写回本子，下轮不再装没事。off 时是只读模式，只标不写。 */
  let text = _comp && typeof _comp.text === 'string' ? _comp.text : '';
  try {
    const rc = recheckExperienceText(text);
    if (rc.changed) text = rc.text;
  } catch { /* 复验失败不挡读记忆 */ }
  /**
   * 【自建身份的空本子要去把文件建出来】
   * 走 `memoryText()` 老路时 `composeMemory()` 内部有 `ensureFile()`；
   * 传了 file 之后不会建，所以这里补一次 —— 否则新加的自建身份永远是空的，
   * 她连"该往哪写"都拿不到。
   */
  if (targetFile) {
    try {
      if (!existsSync(targetFile)) {
        ensureDir();
        /**
         * 【这里原来写的是 `SKELETON` —— 但那是 `session-memory.mjs` 的导出，
         * 本模块根本没有这个名字。`ReferenceError` 被 catch 吞掉，
         * 于是「新加的自建身份」永远建不出本子，而外面看着一切正常。
         *
         * 门禁 ⑰ 抓到的就是这个：注入文本说「文件：<路径>」，可那个文件不存在。
         * —— 又一条「指针说假话」，只是这次假在路径上。 */
        writeMemAtomic(targetFile, template(), 'utf8');
      }
    } catch (e) {
      /* 不许静默：建不出来她就会按一个不存在的路径去写 */
      try { console.warn('[my-memory] 自建身份的本子建不出来 ' + targetFile + ': ' + String((e && e.message) || e)); } catch {}
    }
  }
  const banner = off
    ? '【记忆本】（全局·跨所有会话共用、长期；这不是这次对话的内容，是我平时攒下来的）\n⚠ 记忆本现在是**关着**的（只读）：这本子我只能看，不能往里写，也不能改。'
    : '【记忆本】（全局·跨所有会话共用、长期；这不是这次对话的内容，是我平时攒下来的）\n这里只记与主人之间重要的事和日常聊天事：主人的喜好、习惯、称呼、约定、身边人、日常近况。内容不是一成不变的，主人改口径时就用 memory_fix 改掉旧条目。工作进度不写这里 —— 那些在当前会话的【工作本】里（清单勾完一步，工作本对应条目自动删）。';
  const footer = off
    ? '\n（上面这些是关掉之前记下的。现在不要调 memory_add / memory_pin，也别用 write_file 去改本子 —— 写了也不会进去。）'
    : '';
  const shownPath = targetFile || activeFile();
  if (!text) {
    const head = off
      ? ['【记忆本】', `文件：${shownPath}`, '（现在还是空的。⚠ 记忆本关着，我现在只能看，不能往里写。）']
      : [
          '【记忆本】',
          `文件：${shownPath}`,
          /**
           * 【2026-10-29：这一行里的「主人」也是漏点】
           *
           * 它是新开一局时唯一一句教她怎么记的话，写着「主人说了『以后都』就用 memory_pin」。
           * 非主人身份下她读到这句，等于又被提醒一次「现在跟我说话的是主人」。
           * 改用中性的「对方」——意思一样，不指认身份。
           * （这条只影响空本子时的提示行，本子正文里的词由 persona.mjs 的 memoryBlock 处理。）
           */
          '（现在还是空的。闲聊里值得跨会话记住的事，用 memory_add 写一句；对方说了「以后都」「永远」这种话，用 memory_pin 写进固定区。）',
        ];
    return head.join('\n');
  }
  return [banner, `文件：${shownPath}`, '', text + footer].join('\n');
}

/** 读全局闲聊记忆原文（给 API / 审计看，不拼提示横幅）。 */
export function readCasualText() {
  try {
    const f = activeFile();
    return existsSync(f) ? readTextNoBom(f) : '';
  } catch {
    return '';
  }
}

/** 给界面/自检看的状态。 */
export function memoryInfo() {
  const { keptRoll, totalRoll } = composeMemory();
  return { path: activeFile(), keptRoll, totalRoll, limit: TURN_LIMIT, detailLimit: DETAIL_LIMIT };
}

/**
 * 【2026-10-31 主人要】自建智能体也要有自己的记忆本，跟小鱼按人设分一个道理。
 *
 * 老函数（composeMemory / appendRolling …）都写死「当前人设那一本」，
 * 谁调都是同一本，所以自建智能体全挤在一起。
 * 这里**不动老函数**（动一处牵一片，今晚已经栽过），
 * 另开几个带 who 的旁路：传了 who 就按 who 算本子，不传照旧走老的。
 */

/** 这套东西的本子路径。who = { id, name }。 */
export function memoryFileOf(who) {
  if (!who || (!who.id && !who.name)) return null;
  return memoryFileFor(who);
}

/** 读某一本正文。读不到给空串，绝不抛。 */
export function readMemoryFor(who) {
  const f = memoryFileOf(who);
  if (!f) return '';
  try { return readTextNoBom(f); } catch { return ''; }
}

/** 这本在不在（判断是不是第一回）。 */
export function memoryExistsFor(who) {
  const f = memoryFileOf(who);
  if (!f) return false;
  try { return existsSync(f); } catch { return false; }
}

/** 往某一本固定区追加一条。 */
export function appendFixedFor(who, section, text) {
  const f = memoryFileOf(who);
  if (!f) throw new Error('没说是谁的本子');
  let clean = String(text == null ? '' : text).trim();
  try {
    const v = verifyExperienceText(clean, {});
    if (v && typeof v.text === 'string') clean = v.text.trim();
  } catch { /* 验经验失败不挡记记忆（2026-12-30 经验闸） */ }
  if (!clean) throw new Error('text 是空的，没东西可记');
  let body = '';
  try { body = readTextNoBom(f); } catch { body = ''; }
  const line = '- ' + new Date().toISOString().slice(0, 10) + ' ' + clean + '\n';
  const sec = '## ' + section + '\n';
  if (body.includes(sec)) {
    const i = body.indexOf(sec) + sec.length;
    body = body.slice(0, i) + line + body.slice(i);
  } else {
    if (!/^# 固定记忆/.test(body)) body = '# 固定记忆（永久保留）\n\n' + body;
    body = body + (body.endsWith('\n') ? '' : '\n') + '\n' + sec + line;
  }
  try { const _d = f.replace(/[\\/][^\\/]+$/, ''); if (_d && !existsSync(_d)) mkdirSync(_d, { recursive: true }); } catch {}
  writeFileSync(f, body, 'utf8');
  return f;
}
