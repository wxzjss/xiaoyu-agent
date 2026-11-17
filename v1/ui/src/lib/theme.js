/**
 * 主题染色 —— 让界面「长在背景上」。
 *
 * 思路：从视频里抽一帧，算出主色，用它的色相推导整套 UI 配色。
 * 不是把背景透出来（那会糊），是「染」。
 *
 * 三个必须做的约束：
 *   1. 降采样到 16×9 再平均 —— 全分辨率算会把 GPU 吃干
 *   2. 变化超过阈值才更新 —— 否则画面一动颜色就抖
 *   3. 算完要检查对比度 —— 浅色背景上白字会看不见
 */

/** RGB → HSL */
export function rgbToHsl(r, g, b) {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      default:
        h = (r - g) / d + 4;
    }
    h /= 6;
  }
  return { h: h * 360, s: s * 100, l: l * 100 };
}

/** HSL → hex */
export function hslToHex(h, s, l) {
  h = ((h % 360) + 360) % 360;
  s = Math.max(0, Math.min(100, s)) / 100;
  l = Math.max(0, Math.min(100, l)) / 100;

  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;

  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];

  const to = (v) => Math.round((v + m) * 255).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}

/**
 * 从主色推导整套 UI 变量。
 *
 * 设计原则：
 *   · 色相（H）全系统统一 —— 这是「同一个世界」的感觉来源
 *   · 面板的饱和度压得很低（12~20%）—— 高了就变成彩色卡片，廉价
 *   · 亮度全部压在 6~22% —— 深色底，文字才立得住
 *
 * @param {{h:number,s:number,l:number}} base 主色
 * @param {number} strength 0~1，染色强度
 */
export function derivePalette(base, strength = 0.6) {
  const k = Math.max(0, Math.min(1, strength));
  const h = base.h;

  /* 主色太灰的视频（比如黑白画面）就别染色了，给一个中性蓝 */
  const hue = base.s < 8 ? 220 : h;
  const sat = base.s < 8 ? 0 : k;

  const p = {
    '--bg': hslToHex(hue, 18 * sat, 6),
    '--panel': hslToHex(hue, 16 * sat, 11 + 1 * sat),
    '--panel-2': hslToHex(hue, 15 * sat, 14 + 1 * sat),
    '--raise': hslToHex(hue, 14 * sat, 17 + 1 * sat),
    '--border': hslToHex(hue, 12 * sat, 20 + 2 * sat),
    '--accent': hslToHex(hue, 55 + 10 * sat, 58 + 4 * sat),
    '--dim': hslToHex(hue, 8 * sat, 58),
    '--text': '#e8ecf4',
  };

  /* 对比度保护：面板太亮就把文字压暗，太暗就提亮 */
  const panelL = Number.parseInt(p['--panel'].slice(3, 5), 16) / 2.55;
  if (panelL > 62) {
    p['--text'] = '#12161f';
    p['--dim'] = '#3a4250';
  }

  return p;
}

/**
 * 采样器：从 <video> 上抽色。
 * @returns {{start:()=>void, stop:()=>void, sampleOnce:()=>object|null}}
 */
export function createSampler(video, { interval = 2000, onColor } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = 16;
  canvas.height = 9;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  let timer = null;
  let last = null;

  function sampleOnce() {
    if (!video || video.readyState < 2 || !ctx) return null;
    try {
      ctx.drawImage(video, 0, 0, 16, 9);
      const d = ctx.getImageData(0, 0, 16, 9).data;
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) {
        r += d[i];
        g += d[i + 1];
        b += d[i + 2];
        n++;
      }
      if (!n) return null;
      const hsl = rgbToHsl(Math.round(r / n), Math.round(g / n), Math.round(b / n));
      return hsl;
    } catch {
      /* 跨域或绘制失败，静默跳过 —— 不能因为染色失败把界面搞崩 */
      return null;
    }
  }

  function tick() {
    if (document.hidden) return;
    const c = sampleOnce();
    if (!c) return;
    /* 变化够大才更新：色相差 6° 或亮度差 4 才算「换了场景」 */
    if (last && Math.abs(c.h - last.h) < 6 && Math.abs(c.l - last.l) < 4) return;
    last = c;
    onColor?.(c);
  }

  return {
    start() {
      if (timer) return;
      tick();
      timer = setInterval(tick, interval);
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
    sampleOnce,
  };
}

/** 把一组变量写到 :root */
export function applyPalette(palette) {
  const root = document.documentElement;
  for (const [k, v] of Object.entries(palette)) root.style.setProperty(k, v);
}

/** 清掉所有内联变量，回到 CSS 里的默认值 */
export function clearPalette() {
  const root = document.documentElement;
  for (const k of ['--bg', '--panel', '--panel-2', '--raise', '--border', '--accent', '--dim', '--text']) {
    root.style.removeProperty(k);
  }
}
