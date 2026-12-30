/**
 * exp-guard.mjs —— 经验落盘前的程序验收（2026-12-30 主人钦定）
 *
 * 【主人原话】「所有和经验/教训有关的内容都要加这个闸，得先验，要是有问题直接就地修改」
 *
 * 为什么需要它：压缩是自己写的，写错的经验会一轮轮加强记忆（主人原话担心）。
 * 只靠提高警惕没用——模型写摘要时真会编路径、抄错原话、把猜测当结论。
 * 所以在「内容落盘进记忆」那一刻，程序先查一遍形式上的真假：
 *   ① 绝对路径在不在盘上       —— 查 filesystem，不在就标【待核实·路径不存在】
 *   ② 主人原话抄没抄准         —— 拿历史里真说过的话逐字对账，对不上标【原话待核实】（要有历史才行）
 *   ③ 结论有没有证据锚         —— 决定/坑类条目必须带 文件:行 / 命令输出 / 报错原话，没锚标【无依据】
 *
 * 【为什么只标注、不拒收】（我自己定的，主人可翻案）
 * 整份拒收的代价是死循环：她写错一条 → 程序拒收 → 再递一次工作单 → 她又写错 →
 * 主人看到的就是「一直在写压缩记忆停不下来」（2026-11 那次事故同形状）。
 * 标注的代价是：错条目带着【待核实】进记忆本，下一轮她自己（或程序）看到标记就知道要复验，
 * 而且标记本身不冒充事实——这就从机制上断了「错误经验一轮轮加强」。
 * 程序只能查形式真假（路径在不在、原话抄没抄准、结论有没有锚），
 * 语义对错（这条结论本身对不对）靠下一轮真实执行结果淘汰，这条边界写明不装。
 *
 * 【四处共用】同一个验经验器铺进：
 *   ① 自压摘要 acceptSelfNote（self-compress.mjs，有历史可对账）
 *   ② 长期记忆本 appendRolling/appendFixed（my-memory.mjs，无历史只验路径+证据锚）
 *   ③ 知识卡 saveCard（knowledge.mjs）
 *   ④ 手路库 knowAdd（know.mjs）
 * 技能 save_skill 落盘验一次（调用时不验——每轮验调用太重，落盘验一次后安心用）。
 */

import { existsSync } from 'node:fs';

/** 证据锚：文件:行、命令输出标记、报错原话、路径、``代码`、数字结论带出处 */
const ANCHOR_RE = /([A-Za-z]:[\\/][^\s"'`，。、；：）)]{2,110}|\b[\w./\\-]+\.(?:mjs|js|ts|json|md|py|java|cjs)\s*:\s*\d+|\b[\w./\\-]+\.(?:mjs|js|ts|json|md|py|java|cjs)\b|exit\s*code|报错[：:「"”]|命令输出|输出[：:「]|实测|复跑|EXIT\s*=\s*\d+|\$\s|node\s+\S+|npm\s+run)/i;

/** 已经标过的条目不再重复标（幂等：重复过闸不叠标记） */
const MARKED_RE = /【(待核实·路径不存在|原话待核实|无依据·待复验|推测·未验证|过期·路径不存在)[^】]*】/;

/** 一行是不是「结论/教训」条目：决定、坑、不通、别再、禁止、必须、教训、结论、所以、因此 */
const CONCLUSION_RE = /(决定|坑|不通|别再|禁止|必须|不许|教训|结论|所以|因此|证明|导致|根因|死路|不能这么|不许再|已修|已解决)/;

/** 绝对路径（Windows 盘符 / UNC）：`(D:\x\y)`、"D:/x/y"、裸 `D:\x\y` */
const ABS_PATH_RE = /([A-Za-z]:[\\/][^\s"'`，。、；：）)】]{3,110}|\\\\[^\s"'`，。、；：）)】]{3,110})/g;

/** 只标自己写的不验的路径：过滤掉明显的非路径（URL、盘符:行号引用） */
function isPlausiblePath(p) {
  const v = String(p || '').trim();
  if (v.length < 6) return false;
  if (/^https?:\/\//i.test(v)) return false;
  if (/^\d+$/.test(v)) return false;
  // 「C:\」截断残片（正文里写了一半的路径）长度太短不查——existsSync 必然假，标了也是噪音
  if (/^[A-Za-z]:[\\/]$/.test(v)) return false;
  return true;
}

/**
 * 查一行里的绝对路径在不在盘上。
 * @returns {{bad: string[], checked: number}} bad=不存在的绝对路径（已去重），checked=查过的总数
 */
export function checkAbsPathsInLine(line) {
  const bad = [];
  let checked = 0;
  const seen = new Set();
  for (const m of String(line || '').matchAll(ABS_PATH_RE)) {
    // 截尾巴粘连的标点/「·」等（路径后面跟的句号、括号、破折号）
    const p = String(m[1] || '').trim().replace(/[),.，。、；：）】」』-]+$/, '');
    if (!isPlausiblePath(p)) continue;
    // 「文件:行」引用里的「C:」不是路径——但 ABS_PATH_RE 要斜杠，文件:行没有斜杠，天然排除
    if (seen.has(p)) continue;
    seen.add(p);
    checked++;
    let ok = false;
    try { ok = existsSync(p); } catch { ok = false; }
    if (!ok) bad.push(p);
  }
  return { bad, checked };
}

/** 归一化（原话对账用）：去空白、去引号、统一标点，抄成一字不差才算对上 */
function normQuote(s) {
  return String(s || '')
    .replace(/[“”"']/g, '')
    .replace(/[\s　]+/g, '')
    .replace(/[，。、；：！？,.]+$/, '')
    .trim()
    .toLowerCase();
}

/**
 * 主人原话对账：把「主人原话」节里每行（短）拿去和历史里真说过的话对。
 * 历史形如 [{role:'user', content:'...'}]；也接受纯字符串数组。
 * 有历史却对不上 → 这行标【原话待核实】。没历史（空数组）跳过这项——调用方没给对账料，不假装验过。
 *
 * @returns {{checked: number, mismatched: string[]}} mismatched=对不上的原话行原文（截 80 字展示）
 */
export function checkOwnerQuotes(quoteLines, messages) {
  const hist = (Array.isArray(messages) ? messages : [])
    .filter((m) => m && (m.role === 'user') && typeof m.content === 'string' && m.content.trim())
    .map((m) => normQuote(m.content));
  const out = { checked: 0, mismatched: [] };
  if (!hist.length) return out;
  for (const raw of Array.isArray(quoteLines) ? quoteLines : []) {
    const line = String(raw || '').trim().replace(/^[-\s·•*#>]+/, '');
    if (line.length < 6) continue;
    const q = normQuote(line);
    if (q.length < 6) continue;
    out.checked++;
    // 对账判据：归一化后是历史某条的子串（允许她抄长句的一段）或反过来历史是她的子串（她整句抄）
    const hit = hist.some((h) => h.includes(q) || q.includes(h));
    if (!hit) out.mismatched.push(line.slice(0, 80));
  }
  return out;
}

/**
 * 验一段经验文本：逐行检查，问题行就地改（加标记），好行原样。
 * 幂等：已经标过的行不再重复标。
 *
 * @param {string} text 待验文本
 * @param {object} [opts]
 * @param {Array} [opts.messages] 历史消息（有才做原话对账）
 * @param {boolean} [opts.checkPaths=true] 查绝对路径存在性
 * @param {boolean} [opts.requireAnchor=true] 结论行必须带证据锚
 * @param {boolean} [opts.quoteSection=true] 「主人原话」节的行做原话对账（在该节内才对）
 * @returns {{text: string, flags: {lines: number, badPaths: string[], badQuotes: string[], noAnchor: string[]}, changed: boolean}}
 */
/**
 * 【2026-12-30 读时复验·主人追问】
 *
 * 落盘时验过只保证「写进去那一刻是真的」——经验后来过期怎么办？
 * 路径会被删/改名。只在落盘验、读出来不复验，等于门上了锁却没人看门：
 * 过期经验照样原样递给她。
 *
 * 所以经验被**读出来递给她之前**再查一遍绝对路径：查不到 → 标【过期·路径不存在】，
 * 并按调用方约定就地回写盘上那份（各面自己实现回写，本函数只管标）。
 * 只查路径这一项（读面不查证据锚、不对原话账——那是落盘时验的，读面重验会把两件事混了）。
 */
export function recheckExperienceText(text) {
  const src = String(text ?? '');
  if (!src.trim()) return { text: src, flags: { badPaths: [] }, changed: false };
  const badPaths = new Set();
  let changed = false;
  const out = src.split(/\r?\n/).map((line) => {
    if (MARKED_RE.test(line)) return line;
    const r = checkAbsPathsInLine(line);
    if (!r.bad.length) return line;
    r.bad.forEach((p) => badPaths.add(p));
    changed = true;
    return line + ' 【过期·路径不存在：' + r.bad.join('、') + '】';
  });
  return { text: out.join('\n'), flags: { badPaths: [...badPaths] }, changed };
}

export function verifyExperienceText(text, opts = {}) {
  const src = String(text ?? '');
  const checkPaths = opts.checkPaths !== false;
  const requireAnchor = opts.requireAnchor !== false;
  const doQuoteCheck = Array.isArray(opts.messages) && opts.messages.length > 0;
  const lines = src.split(/\r?\n/);
  let section = '';
  let inQuoteSection = false;
  const quoteIdx = [];
  const badPaths = new Set();
  const noAnchor = [];
  let changed = false;
  const outLines = lines.map((raw, i) => {
    const line = String(raw);
    const headMatch = /^#{0,3}\s*(目标|清单|已定的决定|关键路径|坑|主人原话|现在断在哪|分级总规矩|我做完了什么|还没做完)/.exec(line.trim());
    if (headMatch) {
      section = headMatch[1];
      inQuoteSection = section === '主人原话';
    }
    if (/主人原话/.test(line) && line.trim().length < 30) inQuoteSection = true;
    if (inQuoteSection && /^-?\s*\S/.test(line) && !/^#{1,3}\s/.test(line.trim())) quoteIdx.push(i);
    let next = line;
    // 已标过的行整行跳过（不重复标）
    if (MARKED_RE.test(next)) return next;
    // ── ① 路径存在性（绝对路径才查，相对路径本机根不可靠，留二期）──
    if (checkPaths) {
      const r = checkAbsPathsInLine(line);
      r.bad.forEach((p) => badPaths.add(p));
      if (r.bad.length) {
        next = next + ' 【待核实·路径不存在：' + r.bad.join('、') + '】';
        changed = true;
        return next;
      }
    }
    // ── ③ 证据锚（结论/教训行必须带锚；路径行、原话行、清单勾选行不查）──
    if (requireAnchor) {
      const trimmed = line.trim();
      const isListLine = /^[-·•*]\s*\[[ x]\]/.test(trimmed);
      if (CONCLUSION_RE.test(line) && !ANCHOR_RE.test(line) && !isListLine
        && section !== '关键路径' && section !== '主人原话' && section !== '清单'
        && trimmed.length >= 10) {
        noAnchor.push(trimmed.slice(0, 60));
        next = next + ' 【无依据·待复验】';
        changed = true;
      }
    }
    return next;
  });
  // ── ② 原话对账（主人原话节内逐行）──
  const badQuotes = [];
  if (doQuoteCheck && opts.quoteSection !== false && quoteIdx.length) {
    const qlines = quoteIdx.map((i) => outLines[i]);
    const r = checkOwnerQuotes(qlines, opts.messages);
    if (r.mismatched.length) {
      for (let k = 0; k < quoteIdx.length; k++) {
        const i = quoteIdx[k];
        const probe = String(qlines[k] || '').trim().replace(/^[-\s·•*#>]+/, '');
        if (r.mismatched.some((m) => probe.startsWith(m.slice(0, 20)) || m.startsWith(probe.slice(0, 20)))) {
          if (!MARKED_RE.test(outLines[i])) {
            outLines[i] = outLines[i] + ' 【原话待核实】';
            badQuotes.push(probe.slice(0, 60));
            changed = true;
          }
        }
      }
    }
  }
  return {
    text: outLines.join('\n'),
    flags: {
      lines: lines.length,
      badPaths: [...badPaths],
      badQuotes,
      noAnchor,
    },
    changed,
  };
}
