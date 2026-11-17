import React, { useEffect, useRef, useState } from 'react';

/**
 * 视频背景 —— 三层结构，照 v0 的做法。
 *
 * 为什么三层而不是直接铺：
 *   第一层放视频，第二层黑蒙版压亮，第三层暗色薄纱统一色调。
 *   少一层，深色面板就会跟视频打架，文字看不清。
 *
 * 性能：页面切到后台就暂停解码，笔记本不至于一直烫。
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

  /* 切到后台暂停，回来继续 */
  useEffect(() => {
    const onVis = () => {
      const v = ref.current;
      if (!v) return;
      if (document.hidden) v.pause();
      else v.play().catch(() => {});
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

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
