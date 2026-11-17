/** /api/upload、/api/uploads/:sid/:file、/api/outbox/:file */
import { createReadStream, statSync } from 'node:fs';
import { on } from '../router.mjs';
import { json, readBody } from '../http.mjs';
import * as att from '../../store/attachments.mjs';
import { info, warn } from '../../obs/log.mjs';

/** 上传：body { sessionId, name, base64 } */
on('POST', '/api/upload', async (req, res) => {
  const b = await readBody(req);
  try {
    const r = await att.save({ sessionId: b.sessionId, name: b.name, base64: b.data || b.base64 });
    info('upload', 'saved', { name: r.name, size: r.size });
    json(res, 200, { ok: true, file: r });
  } catch (e) {
    warn('upload', 'failed', { name: b.name, message: e.message });
    json(res, 400, { ok: false, error: e.message });
  }
});

/** 附件读回 */
on('GET', '/api/uploads/:sid/:file', async (req, res, params) => {
  const p = att.resolveUpload(params.sid, params.file);
  if (!p) return json(res, 404, { ok: false, error: '没有这个附件' });
  sendFile(res, p);
});

/** 她发出来的文件 */
on('GET', '/api/outbox/:file', async (req, res, params) => {
  const p = att.resolveOutbox(params.file);
  if (!p) return json(res, 404, { ok: false, error: '没有这个文件' });
  sendFile(res, p, true);
});

function sendFile(res, p, download = false) {
  const st = statSync(p);
  const name = p.split(/[/\\]/).pop();
  const ext = (name.match(/\.[^.]+$/) || [''])[0].toLowerCase();
  const mime =
    {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
      '.webp': 'image/webp',
      '.pdf': 'application/pdf',
      '.mp4': 'video/mp4',
      '.zip': 'application/zip',
      '.md': 'text/markdown',
      '.txt': 'text/plain',
    }[ext] || 'application/octet-stream';

  const dispo = download ? `attachment; filename*=UTF-8''${encodeURIComponent(name)}` : 'inline';
  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Length': st.size,
    'Content-Disposition': dispo,
    'Cache-Control': 'private, max-age=300',
  });
  createReadStream(p).pipe(res);
}
