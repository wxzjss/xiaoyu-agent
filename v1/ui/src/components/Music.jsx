import React, { useEffect, useRef, useState } from 'react';

/**
 * 背景音乐 —— 默认不响，点了才响。
 *
 * 浏览器/Electron 都禁止无交互自动播放，所以：
 *   1. 记住用户上次的选择（skin.music）
 *   2. 如果上次是开着的，第一次点击页面任意位置才真正播放
 *   3. 顶栏给一个小喇叭按钮，随时能关
 */
export default function Music({ onStateChange }) {
  const [cfg, setCfg] = useState(null);
  const [playing, setPlaying] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    fetch('/api/skin')
      .then((r) => r.json())
      .then((d) => setCfg(d.skin || {}))
      .catch(() => setCfg({}));
  }, []);

  /* 上次是开着的话，等一次用户交互再播 */
  useEffect(() => {
    if (!cfg || !cfg.music) return;
    const kick = async () => {
      try {
        await ref.current?.play();
        setPlaying(true);
        setBlocked(false);
      } catch {
        setBlocked(true);
      }
      window.removeEventListener('pointerdown', kick);
      window.removeEventListener('keydown', kick);
    };
    window.addEventListener('pointerdown', kick, { once: true });
    window.addEventListener('keydown', kick, { once: true });
    return () => {
      window.removeEventListener('pointerdown', kick);
      window.removeEventListener('keydown', kick);
    };
  }, [cfg]);

  const toggle = async () => {
    const v = ref.current;
    if (!v) return;
    if (playing) {
      v.pause();
      setPlaying(false);
      await fetch('/api/skin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ music: false }),
      }).catch(() => {});
    } else {
      try {
        v.volume = cfg?.volume ?? 0.35;
        await v.play();
        setPlaying(true);
        setBlocked(false);
        await fetch('/api/skin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ music: true }),
        }).catch(() => {});
      } catch {
        setBlocked(true);
      }
    }
    onStateChange?.(!playing);
  };

  return (
    <>
      <audio ref={ref} src="/api/media/music" loop preload="none" />
      <button
        className={'mb' + (playing ? ' on' : '')}
        onClick={toggle}
        title={playing ? '关掉背景音乐' : blocked ? '点一下开始播放' : '播放背景音乐'}
      >
        {playing ? '♪' : '♪̸'}
      </button>
    </>
  );
}
