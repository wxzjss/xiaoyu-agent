#!/usr/bin/env node
/**
 * check-drop-dragback.mjs — 【1.1.139】
 *   ① 拖入无本机路径的图片（网页拖来的 raw.png 等）不再弹「拿不到本机路径，加不进去」直接失败，
 *      改走 dataUrl 上传落盘换回真路径（跟粘贴图片同一条兜底）；
 *   ② 发出去的图片/文件（聊天里带 data-xy-path/key 的节点）按住拖回输入框 → 重新加进附件条。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const html = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
let pass = 0, fail = 0;
const ok = (cond, name, extra = '') => {
  if (cond) { pass++; console.log('  ✔ ' + name); }
  else { fail++; console.log('  ✘ ' + name + (extra ? '  → ' + extra : '')); }
};

ok(html.includes('async function uploadBlobImage(fileOrBlob, name)'), '① 有 uploadBlobImage 兜底助手');
ok(html.includes('const up = await uploadBlobImage(f, f.name || "drop.png");'),
  '① intakeDropped 对无路径图片走上传换路径');
ok(html.includes('String(f.type || "").startsWith("image/")'), '① 兜底按 image 类型触发');
ok(html.includes('（图片会自动转存；文件夹要进去挑文件；网页里拖来的非图片文件没有本机路径）')
  || html.includes('图片会自动转存'), '① 失败提示改口（图片已自动转存）');

ok(html.includes('const XY_ATTACH_MIME = "application/x-xy-chat-attach"'), '② 自定义拖拽 MIME 定义');
ok(html.includes('enableChatAttachDrag'), '② 聊天附件可拖逻辑存在');
ok(html.includes('el.setAttribute("draggable", "true")'), '② 给 [data-xy-path]/[data-xy-key] 挂 draggable');
ok(html.includes('new MutationObserver(() => markDraggable(log))'), '② 新消息渲染后自动补 draggable');
ok(html.includes('e.dataTransfer.setData(XY_ATTACH_MIME, JSON.stringify(payload))'), '② dragstart 写入附件 payload');
ok(html.includes('if (!hasChatAttach(e)) return;'), '② dragover/drop 接住自定义拖拽');
ok(html.includes('addAttachment({ path, name: nameHint || baseName(path), kind: isImage ? "image" : "file", dataUrl });'),
  '② drop 回输入框 addAttachment（带路径）');
ok(html.includes("outbox-out?key=") && html.includes('只有下载链接、没有本机路径'),
  '② 只有 outbox key 的图片兜底上传 / 非图片如实提示');

/* 内联脚本语法必须整块能过 node --check（防手改破语法） */
{
  const cp = await import('node:child_process');
  const re = /<script([^>]*)>([\s\S]*?)<\/script>/g;
  let m, i = 0, bad = 0;
  while ((m = re.exec(html))) {
    const attr = m[1] || ''; const body = m[2]; i++;
    if (!body.trim() || /type=["']module/.test(attr)) continue;
    const f = path.join(os.tmpdir(), 'xy-inline-' + process.pid + '-' + i + '.js');
    fs.writeFileSync(f, body);
    const r = cp.spawnSync('node', ['--check', f], { encoding: 'utf8' });
    try { fs.unlinkSync(f); } catch {}
    if (r.status !== 0) { bad++; console.log('    block', i, String(r.stderr).slice(0, 200)); }
  }
  ok(bad === 0, '③ index.html 全部内联脚本语法通过', 'bad=' + bad);
}

console.log('── check-drop-dragback：' + pass + ' 过 / ' + fail + ' 挂 ──');
process.exit(fail ? 1 : 0);
