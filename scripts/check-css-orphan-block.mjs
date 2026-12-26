#!/usr/bin/env node
/**
 * 【QA · 2026-11-25】index.html 里的 CSS 不许有「丢失选择器的悬空声明块」。
 *
 * 为什么加这个：我在给「会话停了等你来看」加样式时，Edit 的 old_string 里
 * 顺手带上了 `.sessStop {` 这一行，结果把选择器删掉了，只剩一堆
 *   flex: 0 0 auto; margin-left: auto; width: 18px; ... }
 * 悬在 CSS 里。**括号是配平的**（所以通用的括号检查抓不到），
 * 浏览器也不会报错 —— 它只是把这段声明的 .sessStop 样式整个丢掉。
 * 主人当场就看出来了：「停掉这个会话的那一轮按钮样式怎么变了？」
 *
 * 判据：CSS 里任何一个 `{` 前面（跳过注释和空白）必须是一个像样的选择器，
 * 或者是一条 at-rule（@media / @keyframes / @supports …）。
 * 什么都不剩 / 只剩 `;` 或 `}` —— 就是悬空块。
 *
 * 用法：node scripts/check-css-orphan-block.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const FILES = ['public/index.html'];
/* 独立的 .css 文件也一起查（现在没有，将来加也不用改脚本） */
const extraCssDir = path.join(ROOT, 'public');
try {
  for (const f of fs.readdirSync(extraCssDir)) {
    if (f.endsWith('.css')) FILES.push('public/' + f);
  }
} catch {}

let pass = 0;
let fail = 0;
const ok = (c, m, extra) => {
  if (c) { pass++; console.log('  OK   ' + m); }
  else { fail++; console.log('  [!!] ' + m + (extra ? '\n       ' + extra : '')); }
};

/** 从一段 CSS 里找出所有「悬空块」：`{` 之前没有选择器 */
function findOrphans(css, srcName, baseLine = 1) {
  const out = [];
  /* 先把注释挖掉（换成等长空白，保住行号） */
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  for (let i = 0; i < clean.length; i++) {
    if (clean[i] !== '{') continue;
    /* 往回找这一段声明体的开头：上一个 ; } { 之后就是当前选择器的起点 */
    let j = i - 1;
    while (j >= 0 && ' \t\r\n'.includes(clean[j])) j--;
    /* 看 `{` 前面紧跟的是什么 */
    if (j < 0) {
      out.push({ line: baseLine + (clean.slice(0, i).match(/\n/g) || []).length, what: '(文件开头)' });
      continue;
    }
    const prev = clean[j];
    /* 正常情况：`{` 前面是选择器最后一个字符 —— 字母数字、引号、]、)、*、#、.、% …
     * 异常情况：前面是 `;` `}` `,` 或者什么都没有（已由 j<0 处理）。
     * `;` 意味着上一句声明刚结束、又没有新选择器 —— 典型悬空块。 */
    if (prev === ';' || prev === '}' || prev === ',') {
      /* `}` 后面紧跟 `{` 在 CSS 里也不合法（@media 里嵌套是例外，
       * 但那个 `{` 前面是 at-rule 名或 `)`）。这里一律当异常报。 */
      const line = baseLine + (clean.slice(0, i).match(/\n/g) || []).length;
      out.push({ line, what: '前面是 ' + JSON.stringify(prev) });
    }
  }
  return out;
}

for (const rel of FILES) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) continue;
  const raw = fs.readFileSync(abs, 'utf8');
  console.log('\n' + rel);

  if (rel.endsWith('.html')) {
    /* 【2026-12-26 修·假警报】原来的正则 `<style...>([\s\S]*?)</style>` 会把
     * **JS 字符串模板里的 `<style>`** 也算进来（index.html 的代码预览函数里
     * 有 `<style>' + code + '</style>` 这种拼接），匹配到的“块”从 HTML 里的
     * 那个 `<style>` 一路吃到 JS 里的字符串 —— 中间夹着整段 JS，`}, {` 被当成
     * CSS 的悬空块，报「style 块 #3 差 2 / 前面是 ,」。
     *
     * 修法：`<style>` 必须**整行独立**（行首只有空白、`<style>` 后到行尾只有空白或属性），
     * 这样 JS 字符串里的 `<style>...</style>` 不会被认成样式块；
     * 同时跳过 HTML 注释里的 `<style>`（注释里的文字不是样式）。
     * 真正的 CSS 块在 index.html 里都是顶格 `  <style>` 单独一行的写法。 */
    const htmlNoComment = raw.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '));
    const re = /^[ \t]*<style\b[^>]*>[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*<\/style\s*>[ \t]*$/gim;
    let m;
    let idx = 0;
    while ((m = re.exec(htmlNoComment))) {
      idx++;
      const body = m[1];
      const lineBase = (htmlNoComment.slice(0, m.index).match(/\n/g) || []).length + 1;
      const orphans = findOrphans(body, rel, lineBase);
      ok(orphans.length === 0,
        'style 块 #' + idx + ' 没有悬空声明块（每个 { 前面都有选择器）',
        orphans.length
          ? '可疑位置：\n       ' + orphans.slice(0, 5).map((o) => '第 ' + o.line + ' 行（' + o.what + '）').join('\n       ')
          : '');
      /* 顺带做括号配平（这条虽然抓不到悬空块，但能抓真·缺右括号） */
      let d = 0;
      let broke = 0;
      for (const ch of body) {
        if (ch === '{') d++;
        else if (ch === '}') { d--; if (d < 0) { broke++; break; } }
      }
      ok(d === 0 && broke === 0, 'style 块 #' + idx + ' 花括号配平', d !== 0 ? ('差 ' + d) : '');
    }
    ok(idx > 0, 'index.html 里至少有一个 <style> 块', '找到 ' + idx + ' 个');
  } else {
    const orphans = findOrphans(raw, rel, 1);
    ok(orphans.length === 0, '没有悬空声明块',
      orphans.length ? orphans.slice(0, 5).map((o) => '第 ' + o.line + ' 行（' + o.what + '）').join('\n       ') : '');
  }
}

/* 回归钉：主人明说「我喜欢原来的样式」的那个按钮，规则一条都不许少 */
console.log('\n关键规则还在不在');
const html = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
ok(/\.sessStop\s*\{[^}]*width:\s*18px/.test(html),
  '.sessStop 有选择器 + 18px 原尺寸（2026-11-23 那版方块样式）');
ok(/\.sessStop::before\s*\{[^}]*background:\s*currentColor/.test(html),
  '.sessStop::before 仍然用 CSS 画方块（不用 ⏹ 字符）');
ok(/\.sessStop:hover\s*\{[^}]*var\(--err\)/.test(html), '.sessStop:hover 仍然变红');

console.log('\n────────────────────────────');
console.log((fail === 0 ? '✔ ' : '✘ ') + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail === 0 ? 0 : 1);