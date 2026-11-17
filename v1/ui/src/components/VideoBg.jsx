import React, { useEffect, useRef, useState } from 'react';
import { createSampler, derivePalette, applyPalette, clearPalette } from '../lib/theme.js';

/**
 * 视频背景 —— 三层结构 + 主题染色。
 *
 * 三层：视频 / 黑蒙版 / 暗色薄纱。少一层，深色面板就跟视频打架。
 *
 * 染色：挂一个 16×9 的隐藏 canvas，每 2 秒抽一帧算主色，
 * 推导出整套 UI 变量写进 :root。变化够大才更新，否则颜色会抖。
 *
 * 性能：页面切到后台就暂停解码 + 停止抽帧。
 */
export default function VideoBg() {
  const [cfg, setCfg] = useState(null);
  const [ok, setOk] = useState(true);
  const ref = useRef(null);

  useEffect(() => {
    let alive = true;
    fetch('/api/skin')
      .then((r) => r.json())
      .then((d) => {
        if (!alive) return;
        setCfg(d.skin || {});
        if (!d.hasVideo) setOk(false);
      })
      .catch(() => setOk(false));
    return () => {
      alive = false;
    };
  }, []);

  /* 染色 */
  useEffect(() => {
    const video = ref.current;
    if (!video || !cfg) return;

    /* 锁定色优先：用户指定了就照指定的染，不抽帧 */
    if (cfg.themeLock) {
      const base = hexToHsl(cfg.themeLock);
      if (base) applyPalette(derivePalette(base, cfg.themeStrength ?? 0.6));
      return;
    }

    /* 关掉染色 or 没视频 —— 回到默认深灰 */
    if (cfg.autoTheme === false || !ok || cfg.video === false) {
      clearPalette();
      return;
    }

    const sampler = createSampler(video, {
      interval: 2000,
      onColor: (hsl) => applyPalette(derivePalette(hsl, cfg.themeStrength ?? 0.6)),
    });

    const kick = () => {
      if (document.hidden) sampler.stop();
      else sampler.start();
    };
    video.addEventListener('loadeddata', kick);
    document.addEventListener('visibilitychange', kick);
    if (video.readyState >= 2) kick();

    return () => {
      sampler.stop();
      video.removeEventListener('loadeddata', kick);
      document.removeEventListener('visibilitychange', kick);
    };
  }, [cfg, ok]);

  if (!cfg || cfg.video === false || !ok) return null;

  return (
    <div className="bg-layer" aria-hidden="true">
      <video
        ref={ref}
        className="bg-video"
        src="/api/media/video"
        autoPlay
        loop
        muted
        playsInline
        preload="auto"
        onError={() => setOk(false)}
      />
      <div className="bg-mask" style={{ opacity: cfg.dim ?? 0.2 }} />
      <div className="bg-veil" style={{ opacity: cfg.veil ?? 0.14 }} />
    </div>
  );
}

function hexToHsl(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex));
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
  }
  return { h: h * 360, s: s * 100, l: l * 100 };
}
