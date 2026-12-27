/**
 * 门禁：本轮工具图的预算必须「最新的先分」
 *
 * ══ 【2026-12-27 立·从旧往新发预算，把最新那张挤掉了】══
 *
 * 现场（smy52p38npo4o【装MCP鱼】08:14:28 → 08:24:38，47 圈 52 次调用）：
 *   · 这一轮开头 look_screen（10.4 万字符）+ 图版（14.2 万字符）两张就把
 *     本轮工具图预算（窗口 60%）吃到只剩 ~3 万；
 *   · 之后 20 次 read_image 几乎全被压成「图本身不进上下文」—— 模型没看到图，
 *     却被正文告知「图已经直接给你了，看就行」，以为没看见，于是再读一次：
 *     f05.jpg 3 次、s2.jpg 2 次、sheet_01 3 次…… 20 次读图耗在循环里，
 *     一句正文没写、没写盘 → 空转闸按规则刹停。
 *   · 根因不是预算太小，是分配方向反了：先来的大图占满座位，最新那张进不去。
 *
 * 判据（守语义，走真函数）：
 *   ① 三张图、预算只够最新的两张 → 被留下的必须是**最新的**那两张（旧的落盘）；
 *   ② 一条消息里带多张图（video_sheet 四连图）→ 可以只留装得下的那几张，
 *      不再「一条超限整条全没」；
 *   ③ 落盘的那句说明必须写清「没进上下文」+「用 read_image 打开就会给你看」，
 *      不许再写「图本身不进上下文，要看得用工具打开这个文件」那种请柬；
 *   ④ 主人的新图（role:'user'）不受影响。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdirSync, rmSync } from 'node:fs';

const ROOT = 'D:/小鱼Agent';
const SRC = join(ROOT, 'src', 'compact-core.mjs');

let pass = 0, fail = 0;
const ok = (cond, msg, detail) => {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; console.log('  ✗ ' + msg + (detail ? '\n      ' + detail : '')); }
};

const ISO = 'D:/小鱼Agent/.tmp-chkimgbud/data';
mkdirSync(join(ISO, '.state', 'sessions'), { recursive: true });
mkdirSync(join(ISO, '.state', 'slim'), { recursive: true });
mkdirSync(join(ISO, '.state', 'images'), { recursive: true });
const prevData = process.env.MINI_AGENT_DATA;
const prevCtx = process.env.CONTEXT_LIMIT;
process.env.MINI_AGENT_DATA = ISO;
process.env.CONTEXT_LIMIT = '1000';   // → 单张上限 round(1000*0.5*3.5)=1750，总预算 round(1000*0.6*3.5)=2100

/** 造一张「长度刚好 L 字符」的 dataUrl 图（合法 PNG 头 + 填充，能过正则）。 */
const PNG_HEAD = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const imgOf = (L) => {
  const prefix = 'data:image/png;base64,';
  const need = Math.max(0, L - prefix.length - PNG_HEAD.length);
  return prefix + PNG_HEAD + 'A'.repeat(need);
};
const countImgs = (m) => (Array.isArray(m.content)
  ? m.content.filter((p) => p && p.type === 'image_url' && typeof p.image_url?.url === 'string'
      && p.image_url.url.startsWith('data:')).length
  : 0);
const mkTool = (L) => ({
  role: 'tool',
  content: [
    { type: 'text', text: '[这是一张图片] test.jpg —— 图已经直接给你了，看就行，别去猜。' },
    { type: 'image_url', image_url: { url: imgOf(L) } },
  ],
});

try {
  const mod = await import(pathToFileURL(SRC).href);
  const { stripImages } = mod;

  /* ① 三张图，预算只够两张 → 留下的是最新的两张 */
  {
    const msgs = [
      { role: 'system', content: 'sys' },
      { role: 'user', content: '看这几张图' },
      { role: 'assistant', content: '' },
      mkTool(1500),   // 旧、大
      mkTool(1000),   // 中
      mkTool(1000),   // 最新
    ];
    stripImages(msgs, 'case1');
    const kept = [3, 4, 5].map((i) => countImgs(msgs[i]));
    ok(kept[2] === 1 && kept[1] === 1 && kept[0] === 0,
      '① 预算不够时留下的是最新的两张（旧的大图让位）',
      '各消息保留的图数 = ' + JSON.stringify(kept) + '（期望 [0,1,1]）');
  }

  /* ② 一条消息带 3 张图 → 装得下几张就留几张，不是整条全没 */
  {
    const msgs = [
      { role: 'system', content: 'sys' },
      { role: 'user', content: '铺图版' },
      { role: 'assistant', content: '' },
      {
        role: 'tool',
        content: [
          { type: 'text', text: '铺好了：4 张' },
          { type: 'image_url', image_url: { url: imgOf(800) } },
          { type: 'image_url', image_url: { url: imgOf(800) } },
          { type: 'image_url', image_url: { url: imgOf(800) } },
        ],
      },
    ];
    stripImages(msgs, 'case2');
    const m = msgs[3];
    const n = countImgs(m);
    ok(n === 2, '② 一条多图消息只落盘装不下的那一张（留 2 张）',
      '留下 ' + n + ' 张，期望 2 张（预算 2100，单张 800）');
    ok(Array.isArray(m.content) && m.content.some((p) => p.type === 'text' && /没有进上下文/.test(p.text)),
      '②b 被落盘的那张有写明「没有进上下文」的说明',
      Array.isArray(m.content) ? JSON.stringify(m.content.map((p) => p.type)) : typeof m.content);
  }

  /* ③ 落盘说明的措辞 */
  {
    const src = readFileSync(SRC, 'utf8');
    const noteBody = src.slice(src.indexOf('function slimImageNote'), src.indexOf('function slimImages'));
    ok(!/图本身不进上下文，要看得用工具打开这个文件/.test(noteBody),
      '③ slimImageNote 里不再有「图本身不进上下文，要看得用工具打开这个文件」旧措辞');
    ok(/这一张没有进上下文/.test(src) && /read_image/.test(src.slice(src.indexOf('function slimImageNote'), src.indexOf('function slimImageNote') + 600)),
      '③b 新措辞写清「这一张没有进上下文」+「用 read_image 打开就会给你看」');
  }

  /* ④ 主人的新图（user）不受这套预算影响 */
  {
    const msgs = [
      { role: 'system', content: 'sys' },
      {
        role: 'user',
        content: [
          { type: 'text', text: '看这个' },
          { type: 'image_url', image_url: { url: imgOf(400) } },
        ],
      },
      { role: 'assistant', content: '' },
      mkTool(1000),
      mkTool(1000),
    ];
    stripImages(msgs, 'case4');
    ok(countImgs(msgs[1]) === 1, '④ 主人这一轮贴的图仍然原样留着（不走工具图的预算）',
      'user 上的图数 = ' + countImgs(msgs[1]));
  }
} catch (e) {
  ok(false, '行为验证跑不起来', String(e && e.stack || e));
} finally {
  if (prevData === undefined) delete process.env.MINI_AGENT_DATA; else process.env.MINI_AGENT_DATA = prevData;
  if (prevCtx === undefined) delete process.env.CONTEXT_LIMIT; else process.env.CONTEXT_LIMIT = prevCtx;
  rmSync(ISO, { recursive: true, force: true });
}

console.log(`\n═══ ${pass} 过 / ${fail} 不过 ═══`);
process.exit(fail ? 1 : 0);
