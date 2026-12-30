/**
 * self-compress.mjs —— 压缩记忆这件事，改成「我自己挑」（2026-10-30）
 *
 * 【为什么要这个文件】主人原话：
 *   「压缩是你自己压缩的吗？如果是，你应该会自己挑那些重要的内容，不重要的直接删，
 *    已完成的任务保留清单就够了，具体做了什么可以简洁成一句话甚至直接删。
 *    为什么会频频出现问题」
 *
 * 他说得对。以前压缩是这么干的：真对话被折成一段，交给一个便宜的摘要模型，
 * 按「主人要什么 / 已经做完 / 还没做完 / 关键约束」四个死标签写五条 ——
 * 挑重点这件事，实际上外包给了一台根本不在场的机器。
 * 它不知道哪条是真要紧、哪条是流水账，只能机械地摘，
 * 于是一份档案写满「run_command(cd "D:\小鱼Agent"; node ...)」这种流水，
 * 真正的目标、卡在哪一步、主人骂过什么，全被埋在里头或者直接漏掉。
 *
 * 现在改成：**压缩那一下，我自己写这一轮的记忆。**
 * 我本来就知道自己在干嘛 —— 目标、清单打到第几步、卡在哪儿、主人原话是什么。
 * 摘要模型退到兜底（我这一轮没回来才用它）。
 */

import { memoryText } from './my-memory.mjs';
import { readMemory as readSessionMemory, appendDigest as appendSessionDigest, memoryMtime } from './session-memory.mjs';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.mjs';
import { verifyExperienceText } from './exp-guard.mjs';

/** 压缩记忆开头的记号，收的时候靠它认出「这是压缩写的」并取出存档编号。 */
export const SELF_NOTE_TAG = '【压缩记忆';

/**
 * 【2026-11-17 修·一个从没定义过的符号把「写压缩记忆」整条链路弄死了】
 *
 * `acceptSelfNote` 里写着 `if (ADVISOR_LINE.test(body)) return { ok:false, reason:'顾问腔' }`，
 * 可 `ADVISOR_LINE` **从来没定义过** —— 这个文件是 2026-11-17 才第一次入库的，
 * 在那之前它一直躺在工作区里，这个 ReferenceError 也就一直没被任何守卫发现。
 *
 * 后果是灾难性的，而且极其隐蔽：
 *   · `saveSelfNote` 第一行就调 `acceptSelfNote` → 直接抛 ReferenceError；
 *   · 调用方（agent.mjs）整段包在 try/catch 里 → 抛了也没人喊；
 *   · 于是「她写的压缩记忆」**一条都没进过本子**，`lastSelfNote` 永远是空；
 *   · 上层认为「她还没写」→ 再递一次【该你自己压了】→ 她再写一遍 → 又是空。
 *   主人看到的就是「一直在写压缩记忆、停不下来」（鲸娘建模鱼那个会话）。
 *
 * 现在把这个正则补上（跟 compress.mjs 的 SUMMARY_ADVISOR 一个意思：
 * 她要是把压缩记忆写成了顾问腔/反问/套话，那不算写完）。
 */
const ADVISOR_LINE = /(建议你|要不要我|如果你需要|请提供|需要你确认|需要确认|这看起来像|你这段对话|我无法|我不能|总结来说|下一步方案)/;

/** 一段压缩记忆最多这么长。
 *
 * 【2026-11-16 主人钦点·从 1200 提到 3000】
 *
 * 原话：「查压缩记忆是否存在问题」「你决定」。
 *
 * 查下来的问题就在这个数上：提示词写 1200、程序硬上限也是 1200，
 * 而实际会话压缩比能到 553 条 → 1200 字（搭建鱼那段）。等于一小时的工作
 * 只剩一张便签，细节全灭。提示词那边同时改成「六块固定结构」，
 * 让这 3000 字落在该落的地方：目标 / 清单 / 已定 / 路径命令 / 坑 / 断点。
 *
 * 代价：每段摘要多约 1.5k~2k token。跟「重启后忘光、重做一遍」比，
 * 这点钱可以忽略。 */
export const SELF_NOTE_MAX = 3000;

/**
 * 【2026-11-15 加·压缩记忆别再画成"她说的空消息"（源头这一刀）】
 *
 * 主人报：「她思考链说要写压缩记忆，然后下一个回复就是空消息，只有署名。」
 *
 * 【病根】压缩记忆（`【压缩记忆·seg-xxx】…`）是**写给程序看的内部工作单**，
 * 走的是她自己的正文通道。程序这边确实收了（saveSelfNote），但同一段文字
 * 也照常被当成"她对主人说的话"：一边推给界面画气泡，一边落进历史。
 * 前端后来加了个渲染过滤（items.js），可那只是**关掉了灯**——盘上、推流里、
 * 上下文里都还在。真正要收的是源头：**这段文字根本不该进对话正文**。
 *
 * 【怎么收】在 agent 收流的时候就分叉：
 *   · 看见记号 `【压缩记忆` → 之后的内容一律归"记忆"，不进 text、不推流、不落历史；
 *   · 剩下的（前面的正文）照常走。
 * 这样界面从头到尾都看不到它，历史里也不会留下一条只有署名、没有字的空消息。
 *
 * 为什么要在**流式**阶段分叉：气泡是逐字吐出来的，等最后再剪，
 * 屏幕上已经先闪出一段"她的话"了。所以这里按块缓冲，攒到能判断开头为止。
 */
export function splitSelfNote(raw) {
  const s = String(raw ?? '');
  const i = s.indexOf(SELF_NOTE_TAG);
  if (i < 0) return { chat: s, note: '' };
  return { chat: s.slice(0, i).replace(/\s+$/, ''), note: s.slice(i) };
}

/**
 * 流式闸门：把"压缩记忆"从正文里剪掉，只让正常说话流到界面。
 *
 * 用法：
 *   const gate = makeSelfNoteGate();
 *   每收到一段 → for (const seg of gate.push(chunk)) 发出去;
 *   每轮开头 → gate.reset()（正文归零，已收到的记忆**不清**）;
 *   收尾     → gate.finish() 把还压着的一小段吐出来;
 *   记忆正文 → gate.note
 */
export function makeSelfNoteGate() {
  const TAG = SELF_NOTE_TAG;
  let pending = '';        // 还没放行的尾巴（可能是记号的前半截，得等下一块才能定）
  let mute = false;        // 已经进了记忆，后面全吞
  let note = '';           // 攒下来的压缩记忆
  /**
   * 【2026-11-22 修·「消息被工具调用截断」的真凶在这里】
   *
   * 主人报：她发的消息半句话断掉，后面紧接工具柜。
   * 挖到的那条会话（[523]，10032 字）结尾停在「6. 每段开头写「」——
   * 那根本不是她的话，是**把压缩指令原文当正文回吐了出来**，
   * 而指令里第 6 条正好写着示例「【压缩记忆·存档编号】」。
   *
   * 于是这行代码（原来是无条件 indexOf）在正文里找到了那个示例串，
   * 认定「记忆开始了」→ i 之前的内容放行、之后**全部吞进 note 永不出现在历史里**。
   * 屏幕上看到的就是：前半段像样的话（"以下是我收到的系统提示原文……"）落了盘，
   * 后面硬生生截断，还永远补不回来（因为吞掉的部分既不是正文也不算记忆 ——
   * acceptSelfNote 会因为"没有编号/太短/顾问腔"拒收，等于整段人间蒸发）。
   *
   * 关键区别：真正的记忆开头是 **TAG + '·' + 编号 + '】'**（见下面 buildSelfCompressInstruction
   * 里写的 `开头写「${SELF_NOTE_TAG}·${segId}】」`），
   * 而指令里的示例是 TAG 后面紧跟「·存档编号】」这种**占位符**，或者干脆只是提到这个词。
   *
   * 所以现在要求：记号后面必须真的跟一个「编号」才算数（·xxx】，且 xxx 不是"存档编号"这种占位词）。
   * 不满足就当作普通正文，一个字都不吞 —— 宁可漏收一份记忆（退回摘要模型兜底），
   * 也绝不能把主人的对话吃掉半截。
   */
  /**
   * 判定记号后面的东西到底是不是「真记忆的开头」—— **三态**，不是布尔。
   *
   * 【2026-11-22 二次修·切块 1~3 字时漏收】
   *
   * 第一版写的是布尔：`完整编号 → true`，其余全 `false`。
   * 门禁一把切块调到 1 个字就挂了 —— 因为流式是一块一块来的，
   * `pending` 攒到「【压缩记忆·seg」的时候，记号后面的编号**还没收完**，
   * 正则匹配不到结尾的「】」→ 判 false → 整段（含真记忆的开头）当正文放出去，
   * 后面再攒到的记忆正文就落到历史里去了，主人屏幕上能看到压缩指令。
   *
   * 所以必须区分「不是」和「还不知道」：
   *   - 'yes'  ：记号后面跟着真编号（含数字/字母、不是占位词）→ 吞
   *   - 'no'   ：记号后面是占位词（存档编号）或根本不是编号 → 当正文放出
   *   - 'hold' ：还没收到「】」，看不出是哪种 → **先扣着等下一块**
   *
   * hold 必须封顶（40 字），否则正文里只是提到「【压缩记忆」这个词
   * 就会把后面一大段话永远扣住不放 —— 那就变成另一种「人间蒸发」了。
   */
  const noteVerdict = (s, at) => {
    const tail = s.slice(at);                       // 从记号开始的剩余
    const m = /^【压缩记忆\s*[·:：]?\s*([^】\n]{0,40})】/.exec(tail);
    if (m) {
      const id = String(m[1] || '').trim();
      if (!id) return 'no';
      if (/^存档编号$|^编号$|^segId$|^xxx+$/i.test(id)) return 'no';  // 指令里的占位符
      return /[0-9a-zA-Z]/.test(id) ? 'yes' : 'no';  // 真编号至少含一个数字或字母
    }
    /* 没收到「】」：可能这一块正好切在中间 → 扣着等。
     * 但等到 40 字还没闭合，说明它根本不是记忆开头（只是正文里提了这个词）。 */
    const after = tail.slice(TAG.length);
    if (after.length <= 40) return 'hold';
    return 'no';
  };
  return {
    push(chunk) {
      const out = [];
      const s = String(chunk ?? '');
      if (!s) return out;
      if (mute) { note += s; return out; }
      pending += s;
      const i = pending.indexOf(TAG);
      if (i >= 0) {
        const verdict = noteVerdict(pending, i);
        /* 还看不出结果 —— 整段先扣着（一个字都不放），等下一块。
         * 这一步很重要：如果先把「【压缩记忆」当正文放出去，下一块真编号到了
         * 也收不回来了（屏幕已经画上了）。 */
        if (verdict === 'hold') return out;
        if (verdict === 'yes') {
          if (i > 0) out.push(pending.slice(0, i));
          note += pending.slice(i);
          pending = '';
          mute = true;
          return out;
        }
        /* 'no'：记号在、但不是真记忆（指令里的示例 / 只是提到这个词）：
         * 整段照常当正文放出去，不吞。 */
        out.push(pending);
        pending = '';
        return out;
      }
      /* 没有完整记号 —— 但结尾这几个字可能是记号的前半截（流式是一块一块来的，
       * "【压" / "缩记" 这种半截必须先扣着，不然先把半截放出去就再也收不回了）。 */
      let hold = 0;
      const maxK = Math.min(TAG.length - 1, pending.length);
      for (let k = maxK; k > 0; k--) {
        if (TAG.startsWith(pending.slice(-k))) { hold = k; break; }
      }
      const cut = pending.length - hold;
      if (cut > 0) out.push(pending.slice(0, cut));
      pending = pending.slice(cut);
      return out;
    },
    /** 每轮开头清"本条回复"的状态；记忆正文不清（那是要落到本子里的） */
    reset() { pending = ''; mute = false; },
    /** 收尾：还扣着的尾巴（不够组成记号）该放出去了 */
    finish() { const s = pending; pending = ''; return s ? [s] : []; },
    get note() { return note; },
    get muted() { return mute; },
  };
}

/**
 * 收她写回来的压缩记忆。
 *
 * 规矩：宁可这一次不收（退回让摘要模型兜底），也不许收一句空话 ——
 * 收错了就是把自己压失忆，比不压还糟。
 *
 * @param {string} raw 她这一轮的正文
 * @returns {{ok:boolean, text?:string, reason?:string}}
 */
export function acceptSelfNote(raw, opts = {}) {
  const s = String(raw ?? '').trim();
  if (!s) return { ok: false, reason: '空' };
  const at = s.indexOf(SELF_NOTE_TAG);
  if (at < 0) return { ok: false, reason: '没有编号（对不回是哪一段）' };
  const body = s.slice(at).trim();
  if (body.length < 40) return { ok: false, reason: '太短' };
  if (ADVISOR_LINE.test(body)) return { ok: false, reason: '顾问腔' };
  // 全是工具流水/横杠，也算没写
  const solid = body.replace(/[\s\-*#>|`~·【】]/g, '');
  if (solid.length < 30) return { ok: false, reason: '没有实字' };
  /* 【2026-12-30 主人钦定·经验收单先验】
   * 旧判据只看「像不像一份摘要」，不看「里面的经验是真是假」——错路径、抄错的原话、
   * 无锚结论全能进记忆本，一轮轮加强（就是这次要治的病）。
   * 现在过闸：绝对路径查存在性、主人原话拿历史对账、结论没锚标【无依据】。
   * 只标不拒——拒收会让她反复重写卡死（2026-11 有前科）；标了她下一轮就知道哪条要复验。
   * opts.messages 传历史才对原话账；没传就只验路径+证据锚。
   * verifyExperienceText 在 exp-guard.mjs，四处经验落点共用同一口径。 */
  let text = body;
  let flags = null;
  try {
    const v = verifyExperienceText(body, { messages: opts.messages, quoteSection: true });
    text = String(v.text || body).slice(0, SELF_NOTE_MAX);
    flags = v.flags;
  } catch { /* 验经验失败绝不连累收单——宁可收一份没验的，也不把整段压丢 */ }
  return { ok: true, text, flags };
}

/**
 * 从记忆本里取出最近一条压缩记忆（合并时用）。
 *
 * 【2026-11-04 修死循环 · 最重要的那条】
 *
 * 这里原来读的是 `memoryText()` —— 那是**我自己**的长期记忆本（my-memory.md），
 * 可压缩记忆是写进**这个会话自己的本子**（.state/memory/<sid>.md）的。
 * 两边永远对不上，于是 lastSelfNote 一直返回空串：
 *   · agent.mjs 每小时都以为「这一轮我还没写过压缩记忆」，把【该你自己压了】
 *     一遍遍地塞进同一轮对话；
 *   · 主人看到的正是「压完又超线又压」的死循环，
 *     而记录里「尾巴最近 5 条」「最旧的 89 条」反复变 —— 因为每一轮都在重新探线。
 *
 * 现在改读会话本子。读不到就老实返回空串（也就照老路提醒）。
 *
 * @param {string} sessionId 会话 id —— 没有它就没法定位本子，直接返回空
 */
export function lastSelfNote(sessionId, wantSegId) {
  const sid = String(sessionId || '').trim();
  if (!sid) return '';
  /* 【2026-11-17】先读完整存档（.state/selfnote/<会话>.txt）。
   * 这是她自己写的那份六块正文，最长 3000 字 —— 折叠就该用它，
   * 不能再用本子里被砍到 300 字的滚动摘要。 */
  {
    const full = readNoteFile(sid);
    if (full && full.trim()) {
      /* 这份已经被折叠用掉了（墓碑）—— 两条路都不许再拿它顶，
       * 让她按新段号重写一份。 */
      if (full.startsWith(NOTE_CONSUMED)) return '';
      const want0 = String(wantSegId || '').trim();
      const tagAt = full.lastIndexOf(SELF_NOTE_TAG);
      if (tagAt >= 0) {
        /* 段号对得上 = 就是给这一段写的，直接用。 */
        if (!want0 || full.includes(want0)) return full.slice(tagAt, tagAt + SELF_NOTE_MAX);
        /**
         * 段号对不上时**不许无条件认**——那正是 2026-11-05 修过的坏：
         * 拿上一段的摘要去换这一段的原文，四道闸门全过，上下文悄悄变错。
         * 只给一个很窄的例外：文件是**刚写的**（1 小时内），说明多半是
         * 「她写的段号跟工作单差一位」这种笔误，不是陈年旧稿。超过就老实返回空，
         * 让她按新段号重写一遍 —— 顶多花她一轮，总比压错强。
         */
        const age = noteFileAge(sid);
        if (age >= 0 && age <= 60 * 60 * 1000) {
          try {
            console.warn('[self-note] 完整存档段号对不上（要 ' + want0 + '，' + Math.round(age / 60000) + ' 分钟前写的）→ 按「刚写过」认下来');
          } catch { /* 日志失败不影响 */ }
          return full.slice(tagAt, tagAt + SELF_NOTE_MAX);
        }
        return '';
      }
    }
  }
  try {
    const t = readSessionMemory(sid) || '';
    /**
     * 【2026-11-05 加】按段号取。
     *
     * 不传 wantSegId 就照旧取最近一条（兼容老调用）；
     * 传了就只认「给这一段写的那份」—— 段号对不上就当没写过，
     * 让调用方重新递工作单，而不是拿上一段的摘要去换这一段原文。
     */
    const want = String(wantSegId || '').trim();
    if (want) {
      const at = t.lastIndexOf(want);
      if (at >= 0) {
        const tagAt = t.lastIndexOf(SELF_NOTE_TAG, at);
        if (tagAt >= 0) return t.slice(tagAt, Math.min(t.length, tagAt + SELF_NOTE_MAX));
      }
      /**
       * 【2026-11-16 修·段号对不上就别把话卡死】
       *
       * 现场：修理鱼 12:31~12:43 把同一个本子 write_file 写了 6 遍，
       * 段号一直写的是上一段的 seg-2-57a7ea6f58，而工作单要的是 seg-2-b9d0bbda25。
       * 对不上 → 这里返回空 → 上层认为「她还没写」→ 再递工作单 → 她再写一遍。
       * 从外面看就是「一直在写压缩记忆、一直在重复思考」。
       *
       * 判据退一步：本子是**刚被写过**的（一小时内），且最后一条确实是带编号的
       * 压缩记忆，就认它是这一段的。段号对不上只记一笔，不再当成「没写」。
       * 为什么敢这么松：一小时内写进本子的东西，不可能是「上一段的旧摘要」——
       * 那正是不认它的唯一理由。
       */
      const age = Date.now() - memoryMtime(sid);
      if (!(age >= 0 && age <= 60 * 60 * 1000)) return '';
      const i = t.lastIndexOf(SELF_NOTE_TAG);
      if (i < 0) return '';
      try {
        console.warn('[self-note] 段号对不上（要 ' + want + '，本子是另一次写的，' + Math.round(age / 60000) + ' 分钟前）→ 按「刚写过」认下来');
      } catch { /* 日志失败不影响 */ }
      return t.slice(i, Math.min(t.length, i + SELF_NOTE_MAX));
    }
    const i = t.lastIndexOf(SELF_NOTE_TAG);
    if (i < 0) return '';
    return t.slice(i, Math.min(t.length, i + SELF_NOTE_MAX));
  } catch {
    return '';
  }
}

/**
 * 把我这一轮写的压缩记忆落到这个会话的记忆本里（滚动摘要区）。
 *
 * 【为什么需要它】原来只导出 acceptSelfNote（只做校验、不写盘），
 * 而全项目**一处都没有调用它** —— 也就是说：我写了压缩记忆，程序压根没接，
 * 下一轮 lastSelfNote 还是空，提醒照旧发。写和读这两头都断了。
 *
 * 落盘走 appendSessionDigest：它自带编号（R0001…）、自带查重、满 80 条自动归档，
 * 而且「## 滚动摘要」本来就是给人回看的那一段，位置正好。
 *
 * @returns {{ok:boolean, text?:string, reason?:string, added?:boolean, skipped?:string}}
 */
export function saveSelfNote(sessionId, raw, opts = {}) {
  const got = acceptSelfNote(raw, opts);
  if (!got.ok) return got;
  const sid = String(sessionId || '').trim();
  if (!sid) return { ok: false, reason: '没有会话 id，不知道该写进哪个本子' };
  try {
    /**
     * 【2026-11-17 修·压缩记忆被砍成 300 字（上限写 3000 却只存 300）】
     *
     * 原来这里只调 appendSessionDigest，而它内部第一句就是
     * `.slice(0, 300)` —— 那是给「人看的滚动摘要」定的长度，
     * 可压缩记忆是**喂给折叠用的正文**，SELF_NOTE_MAX 明明是 3000。
     * 实测：写进去 2790 字，读回来 301 字，保住 11%。
     * 也就是说就算她写满了 3000 字六块结构，折叠后也只剩一张便签 ——
     * 「重启后忘光、重做一遍」有一半是这个造成的。
     *
     * 现在：**正文另存一份完整的**（.state/selfnote/<会话>.txt，按 SELF_NOTE_MAX 截），
     * 本子里的滚动摘要照旧记一条 300 字的（那是给人翻的，不需要全文）。
     * 读的时候先读完整那份，读不到才回落到本子 —— 老会话不用迁移。
     */
    writeNoteFile(sid, got.text);
    let added = true;
    let skipped;
    try {
      const oneLine = String(got.text)
        .replace(/\r\n?/g, '\n')
        .replace(/\n+/g, ' ⏎ ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 400);
      const r = appendSessionDigest(sid, oneLine);
      added = !(r && r.added === false);
      skipped = r && r.skipped;
    } catch { /* 本子记不上不影响正文已经存好 */ }
    return { ok: true, text: got.text, added, skipped };
  } catch (e) {
    return { ok: false, reason: '写不进本子：' + (e && e.message ? e.message : e) };
  }
}

/* ── 压缩记忆的完整存档（2026-11-17 加） ────────────────────────────
 *
 * 为什么不复用会话本子：本子里的「滚动摘要」是给人翻的，一条 300 字刚好；
 * 而压缩记忆是**折叠正文**，要按六块写满 3000 字。两件事长度差十倍，
 * 塞进同一处必然有一边被砍。分开存，各按各的规矩来。
 */
function noteDir() {
  const d = join(config.dataDir, '.state', 'selfnote');
  try { if (!existsSync(d)) mkdirSync(d, { recursive: true }); } catch {}
  return d;
}

function noteFile(sessionId) {
  const sid = String(sessionId || '').replace(/[^a-zA-Z0-9_-]/g, '') || 'default';
  return join(noteDir(), sid + '.txt');
}

/** 写一份完整的压缩记忆（原子替换：先写 .tmp 再 rename） */
function writeNoteFile(sessionId, body) {
  try {
    const f = noteFile(sessionId);
    const tmp = f + '.tmp';
    writeFileSync(tmp, String(body || '').slice(0, SELF_NOTE_MAX), 'utf8');
    renameSync(tmp, f);
    return true;
  } catch { return false; }
}

/** 读完整的压缩记忆；文件不在/读不出来返回空串（老会话会走到这里，回落到本子） */
function readNoteFile(sessionId) {
  try {
    const f = noteFile(sessionId);
    if (!existsSync(f)) return '';
    return String(readFileSync(f, 'utf8') || '');
  } catch { return ''; }
}

/** 完整存档是多久前写的（毫秒）。读不到返回 -1（调用方据此当「不新鲜」）。 */
function noteFileAge(sessionId) {
  try {
    const f = noteFile(sessionId);
    if (!existsSync(f)) return -1;
    return Date.now() - statSync(f).mtimeMs;
  } catch { return -1; }
}

/**
 * 【2026-11-17 加·这份笔记用掉了就删掉】
 *
 * 为什么必须删：`lastSelfNote` 有个「1 小时内段号对不上也认」的宽口子
 * （那个宽口子是为了防「她写错一位数字就永远压不动」的死循环）。
 * 可笔记要是压完还留着，下一段一到线，这个宽口子就会把**上一段的摘要**
 * 当成这一段的交上去 —— 四道闸门全过，上下文悄悄变错，最难查的那种。
 *
 * 所以折叠一成功就调这个清掉。清掉之后宽口子无货可认，自然老实返回空。
 */
/**
 * 【2026-11-17 加·这份笔记用掉了就作废（留个墓碑，不删文件）】
 *
 * 为什么必须作废：`lastSelfNote` 有个「1 小时内段号对不上也认」的宽口子
 * （那个宽口子是为了防「她写错一位数字就永远压不动」的死循环）。
 * 可笔记要是压完还留着，下一段一到线，这个宽口子就会把**上一段的摘要**
 * 当成这一段的交上去 —— 四道闸门全过，上下文悄悄变错，最难查的那种。
 *
 * 为什么是「写墓碑」而不是「删文件」：
 * 删掉之后 lastSelfNote 会回落到会话本子里那份 300 字的滚动摘要，
 * 而本子那条路也有个同样的宽口子 —— 等于换个地方复活。墓碑写下来，
 * 两条路都一眼看出「这份已经用掉了」，谁都不许再拿它顶。
 */
const NOTE_CONSUMED = '\u0000consumed';

export function clearSelfNote(sessionId, segId = '') {
  try {
    const f = noteFile(sessionId);
    writeFileSync(f + '.tmp', NOTE_CONSUMED + '|' + String(segId || ''), 'utf8');
    renameSync(f + '.tmp', f);
    return true;
  } catch { return false; }
}

/**
 * 真要给她看的那一段「该你压了」。
 *
 * 为什么不复用 buildSelfCompressInstruction：那条是塞进模型对话里的指令，
 * 这条是要**给她自己看**、提醒她这一轮必须先动手把记忆写出来的。
 */
/**
 * 【1.1.92 真压缩·预算 8700 不动】
 *
 * 原版 1431 字里，前 5 条编号规矩和后面「七块结构」说的是同一件事（目标/清单/坑/主人原话各被说了两遍），
 * 第 7、8 条也各有一半在重复。合并后 DOM 锚点不变：标题、七块名、「写完立刻接着干」「写给自己看」
 * 都还在，只是每件事只说一遍。省约 550 字，补 1.1.74/1.1.79 两块已入提示词的欠账，
 * 不抬预算（check-prompt-facts / check-autonomy 的 8700 判据原样不动）。
 */
export function renderSelfCompressBlock(on = true) {
  if (!on) return '';
  return [
    '【上下文太长的时候，是**你自己挑**重点，不是别人代挑】',
    '真压起来时程序会给你旧对话的原文存档编号，你亲手写一段压缩记忆。开头写「【压缩记忆·存档编号】」，正文最多 3000 字，按七块写，缺一块就算没写完；其余（工具流水、「我先看看」）一个字都不要：',
    '   · ## 目标 —— 这段活干什么、怎么算做完（接上全靠它）',
    '   · ## 清单 —— 打到第几步、哪几步打勾；做过的缩成一句、能删就删；未做的**照抄原文**别转述',
    '   · ## 已定的决定 —— 走过的路、为什么；否掉的方案也写一句为什么否。每条结论必须带证据锚（文件:行 / 命令输出 / 报错原话），没锚的标「【无依据·待复验】」，别当事实往下推',
    '   · ## 关键路径·命令·参数 —— 文件、命令原文、端口、会话 id；**照抄**，路径存疑标「待核实」别当事实；程序收单时会查绝对路径在不在，不在会被标「【待核实·路径不存在】」',
    '   · ## 坑 —— 卡在哪、什么被证明不通、哪条报错说明什么（比做过什么值钱，必须留）。「被证明不通」必须带锚（报错原话/命令输出/文件:行），只是猜的标「【推测·未验证】」不许当结论；拿不准就写「没验过」别写「不通」',
    '   · ## 主人原话 —— 硬要求**单独抄一块、逐句照抄**，别揉进别处、别概括、别转述；最要紧那几句（三到八句）一句话一行，长的留头尾、中间「……」带过。逐句照抄：程序会拿你写的和历史里主人真说过的逐字对账，对不上的会被标「【原话待核实】」',
    '   · ## 分级总规矩 —— 硬事实（路径/命令/数字/原话）只许照抄；结论必须带证据锚；推测只许标「【推测】」进场。写错的结论一旦被标「无依据」，下一轮先复验再用，不许直接当真往下引用',
    '   · ## 现在断在哪 —— 最后一句是什么、下一步做什么；不许反问「要不要继续」',
    '【写完之后立刻接着干原来那件事，中间不许停】压完不算交差：不许说「压缩好了/先停在这/这一轮到此为止」，别把活留到下一轮。界面会显示【压缩中】工具条，你压完马上接着干。',
    '【压缩记忆是写给**你自己**看的】不许在回复里复述、贴、摘要、引用它；主人问「压了什么」只答「记住了」或一句概括，别把正文倒出来。',
    /**
     * 【2026-11-22 加·自己认得出「该压了」的信号】
     *
     * 从 deepseek-stack 的 ds-context-reset 借的（那份 skill 的核心就这一条）：
     * 压缩不能只靠「窗口占了多少」这一个阈值，还得看**行为**。
     *
     * 为什么：修理鱼那段 30 万 token，程序按比例一路没到线，可她已经在那儿打转了 ——
     * 反复翻同一个文件、同一条修复改三遍、把刚查过的事实又忘掉。
     * 等 token 到线才压，等于让她带着坏状态又跑了十万 token。
     *
     * 这段是给她自己看的：一旦发现自己出现下面任何一种，就**立刻**把当前这段
     * 写成压缩记忆（编号用程序最近给的那个），把「坑」和「关键路径」写清楚，
     * 而不是继续硬顶。不改压缩触发逻辑，只让她有提前交班的自觉。
     */
    '9. 【认出该压的信号 —— 出现任何一条就别硬顶，先写记忆】',
    '   · 同一个文件/同一段代码这一轮翻到第三遍；',
    '   · 同一条修复换着法子改了两遍还是同一个错；',
    '   · 刚查过的事实（路径、端口、命令、结论）转头又去查一遍；',
    '   · 开始重复自己前面说过的话、或者反复说「我再确认一下」；',
    '   · 主人的某句硬要求在脑子里已经模糊了。',
    '   出现这些，说明不是活难，是这一段已经太旧了。先把这段写成压缩记忆（目标、坑、关键路径、主人原话照抄），存档落盘后再往下做。【压缩自救·2026-12-29】上下文>70%或连压2次立即停手自写交接，不等系统自动压；交接只写状态/路径/数字/下一步，禁抄日志原文、禁贴大段代码。',
  ].join('\n');
}

export function selfCompressHint(o = {}) {
  const segId = String(o.segId ?? '未编号');
  const tokens = Number(o.tokens) || 0;
  const window = Number(o.window) || 0;
  const kept = Number(o.kept ?? 0);
  const removed = Number(o.removed ?? 0);
  const pct = window > 0 ? ((tokens / window) * 100).toFixed(1) + '%' : '?';
  const parts = [
    '【该你自己压了】',
    `这一轮历史 ${tokens} token（占窗口 ${pct}），最旧的 ${removed} 条要折成你写的这段摘要，编号 ${segId}，还没真折。`,
    `现在先动手把这一段亲手写成压缩记忆再接着干：写完程序会把那 ${removed} 条折起来、只留你写的这段（最多 ${SELF_NOTE_MAX} 字）。`,
  ];
  if (o.planText && String(o.planText).trim()) {
    parts.push('', '【清单（已做完的打勾就好，别复述过程）】', String(o.planText).trim().slice(0, 1500));
  }
  if (kept) parts.push('', `（尾巴最近 ${kept} 条原文不动，别把它们也写进来）`);
  parts.push(
    '',
    '规矩：目标一句；清单做完的打勾、没做完的写卡在哪；主人原话硬要求照抄；工具流水一个字不要。',
    `开头写「${SELF_NOTE_TAG}·${segId}】」。不许反问我，不许说「要我继续吗」。`,
    '',
    '【写完马上回去干活】压完不算交差：写完这段记忆就**立刻接着做压缩之前那件事**，',
    '一个字都别提「压缩好了」、别提「记忆写好了」、别说「先停在这」「这一轮到此为止」。',
    '界面会自己显示一条【压缩中】的工具条，主人看得见进度，你只管接着干。',
  );
  return parts.join('\n');
}
