#!/usr/bin/env node
/**
 * 2026-12-20 门禁：真浏览器实测 7 项「已解决」问题的前端落点（隔离实例）。
 *   ① 图片灯箱右上角 × 几何居中（伪元素十字，不再依赖字体字形）
 *   ② 文件卡点击看内容：docx 解文字不乱码、md 正常排版、二进制说人话
 *   ③ 正常说话（md）排版间距：段间距 / 行高与正文一致
 *   ④ 会话分组标题不 sticky
 *   ⑤ 会话停止按钮只画一个方块（不再额外 ☐/⏹ 文本）
 *   ⑥（另脚本 check-image-protect-window 覆盖）tool 小图进当轮上下文
 *   ⑦ dock/docx 点击查看乱码 → 由 ② 的 docx 实测覆盖；并排查其他类型
 * 用法：node scripts/qa-run-isolated.mjs scripts/check-ui-7fixes.mjs
 */
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { connect } from './_cdp-connect.mjs';
import { makeTempDir } from './_tmp.mjs';
import { requireIsolatedTarget, openBrowser, waitPageHome } from './_test-instance.mjs';

const ROOT = 'D:/小鱼Agent';
const BASE = await requireIsolatedTarget();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0;

/* 构造只存储不压缩的最小 zip（测试 xlsx/pptx 解包用；fvUnzip 支持 method 0） */
function makeZip(files) {
  const parts = [], central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const nb = Buffer.from(name, 'utf8');
    const db = Buffer.from(text, 'utf8');
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(0, 8); lh.writeUInt16LE(0, 10); lh.writeUInt16LE(0, 12);
    lh.writeUInt32LE(0, 14); lh.writeUInt32LE(db.length, 18); lh.writeUInt32LE(db.length, 22);
    lh.writeUInt16LE(nb.length, 26); lh.writeUInt16LE(0, 28);
    parts.push(lh, nb, db);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0, 8); ch.writeUInt16LE(0, 10); ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0, 14); ch.writeUInt32LE(0, 16); ch.writeUInt32LE(db.length, 20);
    ch.writeUInt32LE(db.length, 24); ch.writeUInt16LE(nb.length, 28); ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32); ch.writeUInt16LE(0, 34); ch.writeUInt32LE(0, 36);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, nb);
    offset += 30 + nb.length + db.length;
  }
  const cdBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(0, 4); eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(Object.keys(files).length, 8); eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12); eocd.writeUInt32LE(offset, 16); eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...parts, cdBuf, eocd]);
}
const XLSX_B64 = makeZip({
  'xl/sharedStrings.xml': '<sst><si><t>销售明细表</t></si></sst>',
  'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row><c t="s"><v>0</v></c><c><v>1234</v></c></row></sheetData></worksheet>',
}).toString('base64');
const PPTX_B64 = makeZip({
  'ppt/slides/slide1.xml': '<p:sld><a:p><a:t>季度汇报要点</a:t></a:p></p:sld>',
}).toString('base64');
const ok = (c, m, extra) => {
  if (c) { pass++; console.log('  OK   ' + m + (extra !== undefined ? '  · ' + String(extra).slice(0, 160) : '')); }
  else { fail++; console.log('  [!!] ' + m + (extra !== undefined ? '  → ' + String(extra).slice(0, 400) : '')); }
};

const DOCX = join(ROOT, 'dump', 'logo-qimiaodeguoke', '奇妙的果壳LOGO设计理念.docx');
const docxB64 = existsSync(DOCX) ? readFileSync(DOCX).toString('base64') : '';

const READY = `
if (!document.getElementById('input') || typeof booted === 'undefined') return false;
const b = await Promise.race([booted.then(() => true), new Promise((r) => setTimeout(() => r(false), 250))]);
return b;
`;

let browser = null, cdp = null;
try {
  ok(docxB64.length > 1000, '前提：拿到真 docx 样本', 'base64 长度=' + docxB64.length);

  const profile = makeTempDir('xy-ui7-');
  browser = await openBrowser({ url: BASE + '/', profile });
  cdp = await connect({ port: browser.cdpPort, match: BASE });
  const home = await waitPageHome(cdp, { label: 'ui7' });
  if (!home) throw new Error('页面首屏没就绪');
  let ready = false;
  for (let i = 0; i < 100; i++) {
    ready = await cdp.eval(READY).catch(() => false);
    if (ready) break;
    await sleep(200);
  }
  ok(ready, '前提：页面就绪');

  /* 装 fetch 拦截：/__fake/* 的文件内容由测试脚本给 */
  await cdp.eval(`
    window.__fake = {};
    window.__realFetch = window.fetch.bind(window);
    window.fetch = function (u, o) {
      const s = String(u);
      const hit = Object.keys(window.__fake).find((k) => s.includes(k));
      if (hit) {
        const f = window.__fake[hit];
        const bytes = f.b64 ? Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0)) : new TextEncoder().encode(f.text || '');
        return Promise.resolve(new Response(bytes, { status: 200, headers: { 'content-type': f.ct || 'application/octet-stream' } }));
      }
      return window.__realFetch(u, o);
    };
    return 1;
  `);

  /* ── ② / ⑦ 文件预览抽屉：docx / md / 旧二进制 / 文本 ── */
  await cdp.eval(`window.__fake['/__fake/a.docx'] = { b64: ${JSON.stringify(docxB64)} }; window.__fake['/__fake/a.md'] = { text: '# 标题\\n\\n第一段正文，讲一件事。\\n\\n第二段正文，再讲一件事。\\n\\n- 条目一\\n- 条目二\\n' }; window.__fake['/__fake/old.doc'] = { b64: 'AAECAwQFBgcI'.repeat(600) }; window.__fake['/__fake/plain.txt'] = { text: '这是纯文本' }; window.__fake['/__fake/a.xlsx'] = { b64: ${JSON.stringify(XLSX_B64)} }; window.__fake['/__fake/a.pptx'] = { b64: ${JSON.stringify(PPTX_B64)} }; return 1;`);

  const openPreview = async (url, name) => {
    await cdp.eval(`try { document.getElementById('fileView').close(); } catch(e){}; window.openFilePreview(${JSON.stringify(url)}, ${JSON.stringify(name)}); return 1;`);
    let last = null;
    for (let i = 0; i < 50; i++) {
      await sleep(120);
      last = await cdp.eval(`return (function(){
        const d = document.getElementById('fileView');
        const b = document.getElementById('fvBody');
        return { open: !!(d && d.open), text: (b && b.innerText) || '', hasMd: !!(b && b.querySelector('.bubble.md')), hasPre: !!(b && b.querySelector('.fvPre')), hasImg: !!(b && b.querySelector('.fvImg')) };
      })();`).catch((e) => ({ err: String(e && e.message || e) }));
      if (last && last.open && last.text && last.text.trim()) break;
    }
    return last || {};
  };

  const rDocx = await openPreview('/__fake/a.docx', '奇妙的果壳LOGO设计理念.docx');
  if (rDocx.err) console.log('     eval err: ' + rDocx.err);
  ok(rDocx.open, 'docx：点开在抽屉里打开（不是直接下载）', 'open=' + rDocx.open);
  ok(rDocx.hasPre && rDocx.text.length > 30 && !/[\uFFFD]/.test(rDocx.text) && !/PK\u0003|\[Content_Types\]/.test(rDocx.text),
    'docx：解出的是可读文字，不是乱码', JSON.stringify(String(rDocx.text || '').slice(0, 60)));

  const rMd = await openPreview('/__fake/a.md', '说明.md');
  ok(rMd.open && rMd.hasMd, 'md：走 Markdown 渲染（.bubble.md）', 'hasMd=' + rMd.hasMd);
  ok(/第一段正文/.test(rMd.text) && !/^#\s/m.test(rMd.text), 'md：标题/段落在（不是原文带 # 号）', JSON.stringify(String(rMd.text || '').slice(0, 40)));

  const rDoc = await openPreview('/__fake/old.doc', '旧版本.doc');
  ok(rDoc.open && /二进制/.test(rDoc.text) && !/\uFFFD/.test(rDoc.text), '旧版 .doc：提示二进制去下载，不糊乱码', JSON.stringify(String(rDoc.text || '').slice(0, 50)));

  const rTxt = await openPreview('/__fake/plain.txt', '说明.txt');
  ok(rTxt.open && /这是纯文本/.test(rTxt.text), 'txt：按文本显示', JSON.stringify(String(rTxt.text || '').slice(0, 30)));

  const rXls = await openPreview('/__fake/a.xlsx', '销售.xlsx');
  ok(rXls.open && rXls.hasPre && /销售明细表/.test(rXls.text) && /1234/.test(rXls.text), 'xlsx：解出表格文字（共享字符串+数值）', JSON.stringify(String(rXls.text || '').slice(0, 50)));

  const rPpt = await openPreview('/__fake/a.pptx', '汇报.pptx');
  ok(rPpt.open && rPpt.hasPre && /季度汇报要点/.test(rPpt.text) && /第 1 页/.test(rPpt.text), 'pptx：按页解出文字', JSON.stringify(String(rPpt.text || '').slice(0, 50)));

  /* ── ① 灯箱 × 几何居中 + ↓ 下载键 ── */
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const lb = await cdp.eval(`return (function(){
    window.openImgView(${JSON.stringify(PNG)});
    const d = document.getElementById('imgView');
    const btn = d.querySelector('.imgViewClose');
    const dl = d.querySelector('.imgViewDownload');
    const cs = getComputedStyle(btn);
    const be = getComputedStyle(btn, '::before');
    const af = getComputedStyle(btn, '::after');
    const r = btn.getBoundingClientRect();
    const dr = dl ? dl.getBoundingClientRect() : null;
    return {
      open: !!d.open,
      fontSize: cs.fontSize,
      pos: cs.position,
      w: r.width, h: r.height, right: innerWidth - r.right, top: r.top,
      before: { content: be.content, w: be.width, h: be.height, transform: be.transform, left: be.left, top: be.top },
      after: { content: af.content, w: af.width, h: af.height, transform: af.transform },
      hasDl: !!dl, dlTop: dr ? dr.top : 0, dlRight: dr ? innerWidth - dr.right : 0,
    };
  })();`);
  ok(lb.open, '灯箱：打开成功', JSON.stringify(lb).slice(0, 80));
  ok(lb.fontSize === '0px', '× 按钮不再靠字体字形（font-size:0）', lb.fontSize);
  ok(lb.before.content !== 'none' && lb.before.content !== 'normal' && lb.before.w === '14px' && lb.before.h === '2px'
    && /matrix\(/.test(lb.before.transform) && /matrix\(/.test(lb.after.transform),
    '× 由两条伪元素线交叉画出（几何居中）', JSON.stringify(lb.before));
  ok(lb.hasDl && lb.dlTop > lb.top, '灯箱右上角有 ↓ 下载键（在 × 下方）', 'dlTop=' + lb.dlTop + ' closeTop=' + lb.top + ' right=' + lb.dlRight);
  await cdp.eval(`try { document.getElementById('imgView').close(); } catch(e){} return 1;`);

  /* ── ③ 正常说话排版间距 ── */
  const mdCss = await cdp.eval(`return (function(){
    const wrap = document.createElement('div'); wrap.className = 'msg assistant';
    const box = document.createElement('div'); box.className = 'bubble md';
    box.innerHTML = '<p class="mdp">第一段</p><p class="mdp">第二段</p><ul><li>条目一</li><li>条目二</li></ul>';
    wrap.appendChild(box); document.body.appendChild(wrap);
    const p = box.querySelector('.mdp'); const p2 = box.querySelectorAll('.mdp')[1]; const li = box.querySelector('li');
    const pcs = getComputedStyle(p), lcs = getComputedStyle(li);
    const out = { pMb: pcs.marginBottom, pFs: pcs.fontSize, pLh: pcs.lineHeight, liMt: lcs.marginTop, liMb: lcs.marginBottom, liLh: lcs.lineHeight, liFs: lcs.fontSize, mdLs: pcs.letterSpacing };
    const pr1 = p.getBoundingClientRect(), pr2 = p2.getBoundingClientRect();
    out.mdGap = +(pr2.top - pr1.top).toFixed(2);
    wrap.remove();
    const ab = document.createElement('div'); ab.className = 'msg assistant';
    const th = document.createElement('div'); th.className = 'bubble reasoningToggle reasoningShown';
    th.textContent = '第一行思考\\n\\n第二行思考'; ab.appendChild(th); document.body.appendChild(ab);
    const tcs = getComputedStyle(th);
    out.asstLh = tcs.lineHeight; out.asstFs = tcs.fontSize; out.thinkLs = tcs.letterSpacing;
    const tn = th.firstChild; const rg = document.createRange();
    rg.setStart(tn, 0); rg.setEnd(tn, 2); const r1 = rg.getBoundingClientRect();
    const i2 = tn.data.indexOf('第二行'); rg.setStart(tn, i2); rg.setEnd(tn, i2 + 2); const r2 = rg.getBoundingClientRect();
    out.thinkGap = +(r2.top - r1.top).toFixed(2);
    ab.remove();
    return out;
  })();`);
  ok(parseFloat(mdCss.pMb) >= 14, '③ 段落之间有空隙（margin-bottom ≥ 14px）', mdCss.pMb + ' / font ' + mdCss.pFs);
  ok(parseFloat(mdCss.liLh) / parseFloat(mdCss.liFs) >= 1.8, '③ 列表行高舒适（≥ 1.8）', 'line-height=' + mdCss.liLh + ' / ' + mdCss.liFs);
  ok(Math.abs(parseFloat(mdCss.liLh) - parseFloat(mdCss.asstLh)) <= 1.5, '③ md 行高与正常说话正文一致', 'md=' + mdCss.liLh + ' 正文=' + mdCss.asstLh);
  ok(Math.abs(mdCss.mdGap - mdCss.thinkGap) <= 1.5, '③ 正文段间距与思考内容的段间距一致', '正文=' + mdCss.mdGap + 'px 思考=' + mdCss.thinkGap + 'px');
  ok(mdCss.thinkLs === mdCss.mdLs, '③ 字距与思考内容一致', mdCss.mdLs);

  /* ── ④ 分组标题不 sticky ── */
  const grp = await cdp.eval(`return (function(){
    const d = document.createElement('div'); d.className = 'sessGroupHead'; d.textContent = '今天';
    document.body.appendChild(d);
    const cs = getComputedStyle(d); const out = { pos: cs.position };
    d.remove(); return out;
  })();`);
  ok(grp.pos !== 'sticky' && grp.pos !== 'fixed', '④ 会话分组标题不吸附（position 非 sticky）', grp.pos);

  /* ── ⑤ 会话停止按钮只一个方块 ── */
  const stop = await cdp.eval(`return (function(){
    const b = document.createElement('button'); b.className = 'sessStop'; b.textContent = '';
    document.body.appendChild(b);
    const cs = getComputedStyle(b); const be = getComputedStyle(b, '::before');
    const out = { bw: cs.borderTopWidth, bds: cs.borderTopStyle, beforeContent: be.content, beforeW: be.width, beforeH: be.height };
    b.remove(); return out;
  })();`);
  ok(stop.bw === '0px' && stop.bds === 'none', '⑤ 停止按钮无外框（不再有第二个方框）', stop.bw + ' ' + stop.bds);
  ok(stop.beforeContent !== 'none' && stop.beforeW === '10px' && stop.beforeH === '10px', '⑤ 停止按钮只有一个 10px 方块（::before）', JSON.stringify(stop));

  const bundle = readFileSync(join(ROOT, 'public', 'ui', 'log.bundle.js'), 'utf8');
  ok(!bundle.includes('⏹'), '⑤ 打包产物里不再有第二个方块字符 ⏹');
  ok(bundle.includes('openFilePreview'), '② 打包产物里文件卡走 openFilePreview');

  console.log(`\nUI 7 项实测：${pass} 过 / ${fail} 挂`);
} catch (e) {
  fail++;
  console.log('脚本出错：' + (e && e.stack ? e.stack : e));
} finally {
  try { if (cdp) cdp.close(); } catch {}
  try { if (browser) await browser.close(); } catch {}
}
process.exitCode = fail ? 1 : 0;
