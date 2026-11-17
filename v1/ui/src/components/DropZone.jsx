import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';

/**
 * 拖拽 + 粘贴上传。
 *
 * 两个入口都要有：
 *   · 拖 —— 桌面用户本能
 *   · 粘 —— 截图之后 Ctrl+V 是最快路径
 *
 * 不做「拖到按钮上」，整窗口都收 —— 拖到哪儿都算。
 */
export function useFileDrop({ sessionId, onUploaded, onError }) {
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);

  const upload = useCallback(
    async (file) => {
      if (!file) return;
      if (file.size > 100 * 1024 * 1024) {
        onError?.(`${file.name} 太大（${(file.size / 1024 / 1024).toFixed(1)}MB），上限 100MB`);
        return;
      }
      try {
        const b64 = await toBase64(file);
        const r = await api.upload(sessionId || '', file.name || 'paste.png', b64);
        if (!r.ok) throw new Error(r.error || '上传失败');
        onUploaded?.(r.file);
      } catch (e) {
        onError?.(e.message || '上传失败');
      }
    },
    [sessionId, onUploaded, onError]
  );

  useEffect(() => {
    const onDragEnter = (e) => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      e.preventDefault();
      depth.current++;
      setDragging(true);
    };
    const onDragOver = (e) => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    };
    const onDragLeave = (e) => {
      e.preventDefault();
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setDragging(false);
    };
    const onDrop = async (e) => {
      e.preventDefault();
      depth.current = 0;
      setDragging(false);
      const files = [...(e.dataTransfer?.files || [])];
      for (const f of files) await upload(f);
    };
    const onPaste = async (e) => {
      const items = [...(e.clipboardData?.items || [])];
      const files = items.filter((i) => i.kind === 'file').map((i) => i.getAsFile());
      if (!files.length) return;
      e.preventDefault();
      for (const f of files) {
        /* 粘贴的截图没有名字，给个时间戳名 */
        const named = f.name && f.name !== 'image.png' ? f : new File([f], `截图-${Date.now()}.png`, { type: f.type });
        await upload(named);
      }
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('paste', onPaste);
    };
  }, [upload]);

  return { dragging };
}

/** 拖拽时的整屏覆盖层 */
export function DropOverlay({ show }) {
  if (!show) return null;
  return (
    <div className="drop-overlay">
      <div className="drop-card">
        <div className="drop-icon">↓</div>
        <div>松手就上传</div>
        <div className="drop-hint">图片 / 文档 / 压缩包 / 视频，单个最大 100MB</div>
      </div>
    </div>
  );
}

function toBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const s = String(r.result || '');
      resolve(s.includes(',') ? s.slice(s.indexOf(',') + 1) : s);
    };
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}
