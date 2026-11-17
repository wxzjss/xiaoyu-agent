/**
 * /api/skin —— 外观：视频背景 + 音乐。
 *
 * 媒体接口必须支持 Range，否则 <video loop> 拖不动、也起不来。
 * v0 踩过这个坑，这里第一版就带上。
 */
import { createReadStream, statSync, existsSync } from 'node:fs';
import { extname } from 'node:path';
import { on } from '../router.mjs';
import { json, readBody } from '../http.mjs';
import * as skin from '../../store/skin.mjs';
import { info } from '../../obs/log.mjs';

const MIME = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
};

on('GET', '/api/skin', async (req, res) => {
  const s = await skin.read();
  json(res, 200, {
    ok: true,
    skin: s,
    hasVideo: !!(await skin.videoPath()),
    hasMusic: !!(await skin.musicPath()),
  });
});

on('POST', '/api/skin', async (req, res) => {
  const b = await readBody(req);
  const next = await skin.write({
    video: b.video,
    music: b.music,
    dim: typeof b.dim === 'number' ? b.dim : undefined,
    veil: typeof b.veil === 'number' ? b.veil : undefined,
    volume: typeof b.volume === 'number' ? b.volume : undefined,
    file: typeof b.file === 'string' ? b.file : undefined,
    musicFile: typeof b.musicFile === 'string' ? b.musicFile : undefined,
    /* 主题染色 */
    autoTheme: typeof b.autoTheme === 'boolean' ? b.autoTheme : undefined,
    themeLock: typeof b.themeLock === 'string' ? b.themeLock : undefined,
    themeStrength: typeof b.themeStrength === 'number' ? b.themeStrength : undefined,
  });
  json(res, 200, { ok: true, skin: next });
});

/** 导入本地文件：body { kind: 'video'|'music', path } */
on('POST', '/api/skin/import', async (req, res) => {
  const b = await readBody(req);
  const kind = b.kind === 'music' ? 'music' : 'video';
  if (!b.path) return json(res, 400, { ok: false, error: 'path 不能为空' });
  try {
    const dst = await skin.importMedia(String(b.path), kind);
    const next = await skin.write(kind === 'music' ? { musicFile: dst } : { file: dst });
    info('skin', 'import', { kind, size: statSync(dst).size });
    json(res, 200, { ok: true, skin: next, saved: dst });
  } catch (e) {
    json(res, 400, { ok: false, error: e.message });
  }
});

/** 视频流 */
on('GET', '/api/media/video', async (req, res) => {
  const p = await skin.videoPath();
  if (!p) return json(res, 404, { ok: false, error: '没有视频素材' });
  streamFile(req, res, p);
});

/** 音乐流 */
on('GET', '/api/media/music', async (req, res) => {
  const p = await skin.musicPath();
  if (!p) return json(res, 404, { ok: false, error: '没有音乐素材' });
  streamFile(req, res, p);
});

/** 通用：带 Range 的文件流。 */
function streamFile(req, res, file) {
  if (!existsSync(file)) return json(res, 404, { ok: false, error: '文件不存在' });
  const st = statSync(file);
  const type = MIME[extname(file).toLowerCase()] || 'application/octet-stream';
  const range = req.headers.range;

  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    if (m) {
      let start = m[1] ? parseInt(m[1], 10) : 0;
      let end = m[2] ? parseInt(m[2], 10) : st.size - 1;
      if (Number.isNaN(start)) start = 0;
      if (Number.isNaN(end) || end >= st.size) end = st.size - 1;
      if (start > end) {
        res.writeHead(416, { 'Content-Range': `bytes */${st.size}` });
        return res.end();
      }
      res.writeHead(206, {
        'Content-Type': type,
        'Content-Length': end - start + 1,
        'Content-Range': `bytes ${start}-${end}/${st.size}`,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'public, max-age=3600',
      });
      createReadStream(file, { start, end }).pipe(res);
      return;
    }
  }

  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': st.size,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'public, max-age=3600',
  });
  createReadStream(file).pipe(res);
}
