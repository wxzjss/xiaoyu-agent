#!/usr/bin/env node
/* check-copy-attach：守 2026-12-28「复制带附件」两条路。
 *
 * 主人原话纠正：她是按住鼠标拖选消息内容、Ctrl+C，再到输入框 Ctrl+V。
 * 以前全页没有 copy 接管 + 附件节点没有路径标记 → 选区复制只带走正文，
 * 粘回输入框只剩文字（就是这条 bug 的原形）。复制按钮同病。
 *
 * 钉住四件事（有一条破就红）:
 *   ① 唯一动作 writeCopyWithFiles 存在且接桌面桥（desktop.clipboardWriteFiles）；
 *   ② copy 监听存在、选区扫描 _selAttachments 存在、纯文字选区放行原生（!atts.length return）；
 *   ③ 三处气泡组件都把 it.atts 递给 attachCopyBtn（UserBubble/MateBubble/AssistantBubble），
 *      且附件节点带 data-xy-path（AttachChip/MediaRow/FileCard）；
 *   ④ 拖选 CSS 放开（.msgAttach, ... user-select: text）。
 * 行为面只到源码结构（剪贴板真写要 Electron 桌面端人工点一遍，不在本门禁里假装）。
 */
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => { const f = join(root, p); return existsSync(f) ? readFileSync(f, 'utf8') : ''; };

let pass = 0, fail = 0;
function ok(name, cond) {
  if (cond) { pass++; console.log('[ok] ' + name); }
  else { fail++; console.log('[FAIL] ' + name); }
}

const html = read('public/index.html');
const userB = read('src-ui/UserBubble.jsx');
const mateB = read('src-ui/MateBubble.jsx');
const asstB = read('src-ui/AssistantBubble.jsx');
const fileC = read('src-ui/FileCard.jsx');
const preload = read('electron/preload.cjs');
const main = read('electron/main.cjs');

/* ① 唯一动作 + 桌面桥三环 */
ok('唯一动作 writeCopyWithFiles 存在', /async function writeCopyWithFiles\(/.test(html));
ok('唯一动作接桌面桥 clipboardWriteFiles', /window\.desktop\.clipboardWriteFiles/.test(html));
ok('preload 暴露 clipboardWriteFiles', /clipboardWriteFiles:\s*\(payload\)\s*=>\s*ipcRenderer\.invoke\('app:clipboardWriteFiles'/.test(preload));
ok('主进程接 app:clipboardWriteFiles 并校验路径存在', /ipcMain\.handle\('app:clipboardWriteFiles'/.test(main) && /fsExists\(p\)/.test(main));
ok('复制按钮走唯一动作（不再内嵌写剪贴板逻辑）',
  /writeCopyWithFiles\(t,\s*_atts\)/.test(html) && !/const _paths = _atts\.map/.test(html));

/* ② 拖选路：copy 监听 + 选区扫描 + 纯文字放行 */
ok('copy 监听存在', /document\.addEventListener\('copy',/.test(html));
ok('_selAttachments 选区扫描存在', /function _selAttachments\(\)/.test(html));
ok('选区扫描按 data-xy-path / data-xy-key 取节点', /\[data-xy-path\], \[data-xy-key\]/.test(html));
ok('纯文字选区放行原生复制（不拦）', /if \(!atts\.length\) return;/.test(html));
ok('输入框内复制不接管（打字复制放行）',
  /tag === 'input' \|\| tag === 'textarea' \|\| tag === 'select'/.test(html));
ok('附件写不进剪贴板时明说（只有文字/sysNote，不许无声降级）',
  /这次只复制到了文字/.test(html));
ok('copy 监听汇到唯一动作', /writeCopyWithFiles\(text,\s*withPath\)/.test(html));

/* ③ 气泡组件：atts 递给复制按钮 + 节点标记 */
ok('UserBubble 把 it.atts 递给 attachCopyBtn', /attachCopyBtn\(w,\s*undefined,/.test(userB) && /it\.atts/.test(userB));
ok('MateBubble 把 it.atts 递给 attachCopyBtn', /attachCopyBtn\(w,\s*undefined,/.test(mateB) && /it\.atts/.test(mateB));
ok('AssistantBubble 把 it.atts 递给 attachCopyBtn', /\|? it\.atts/.test(asstB) && /_aa\.length \? \(\) => _aa/.test(asstB));
ok('AttachChip 带 data-xy-path', /data-xy-path=\{a\.path/.test(userB));
ok('MediaRow 带 data-xy-path', (userB.match(/data-xy-path=/g) || []).length >= 2);
ok('FileCard 图片卡带 data-xy-path', /data-xy-path=\{String\(f\.path/.test(fileC));
ok('FileCard 文件卡带 data-xy-key（outbox 兜底）', /data-xy-key=\{String\(f\.fkey/.test(fileC));

/* ④ 拖选 CSS */
ok('附件区 user-select 放开（鼠标框得住）',
  /\.msgAttach[\s\S]{0,200}?user-select:\s*text/.test(html));

console.log(`\ncopy-attach: ${pass} 过 / ${fail} 挂`);
process.exit(fail ? 1 : 0);
