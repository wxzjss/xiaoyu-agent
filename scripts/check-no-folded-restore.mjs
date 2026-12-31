#!/usr/bin/env node
/**
 * check-no-folded-restore —— 守「翻原文已删、压缩按 Codex 式」（1.1.79）。
 *
 * 主人 2026-12-28 要求：删掉「上下文已压缩（…翻原文…）」那句提示和「翻原文」按钮，
 * 后面的逻辑改成 Codex 效果（摘要接管窗口、原文不存盘、无恢复）。
 *
 * 删掉的五样，一样都不许回潮：
 *   ① server 对话投影里的压缩提示文案（「上下文已压缩（…」）
 *   ② SysNote 的「翻原文」按钮与 isFoldNote 匹配
 *   ③ public/index.html 的 window.openFoldedArchive 弹窗
 *   ④ /api/folded* 三个接口
 *   ⑤ folded_list / folded_read 两个工具 + foldedBox 特性登记 + compress 的 saveSegment 存盘
 *
 * 守住的一样：
 *   ⑥ currentSegId 还在且可复现（压缩记忆对段校验的指纹，删了会拿错摘要换原文）
 *   ⑦ compress 真压路径不再有「存不上整轮不压」的 archive-failed 回滚
 */
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const R = (p) => readFileSync(join(ROOT, p), 'utf8');
// 隔离数据目录：必须在动态 import folded/config 之前钉好，跑完即删，绝不碰正式数据
const TMP_DATA = mkdtempSync(join(tmpdir(), 'xy-folded-gate-'));
process.env.MINI_AGENT_DATA = TMP_DATA;

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  XX  ' + n); } };

const server = R('src/server.mjs');
const sysnote = R('src-ui/SysNote.jsx');
const index = R('public/index.html');
const tools = R('src/tools.mjs');
const features = R('src/features.mjs');
const compress = R('src/compress.mjs');
const folded = R('src/folded.mjs');

ok(!server.includes("text: '上下文已压缩（"), '① 服务端对话投影不再补压缩提示');
ok(!sysnote.includes('isFoldNote') && !/>\s*翻原文\s*</.test(sysnote) && !sysnote.includes('openFoldedArchive(sid)'), '② SysNote 无翻原文按钮');
ok(!/window\.openFoldedArchive\s*=/.test(index), '③ 前端无翻原文弹窗入口');
ok(!server.includes("url.pathname === '/api/folded'") && !server.includes("'/api/folded/"), '④ /api/folded 三接口已删');
ok(!/name:\s*'folded_(list|read)'/.test(tools), '⑤ folded_list/folded_read 工具已删');
ok(!features.includes("id: 'foldedBox'"), '⑤ foldedBox 特性登记已删');
/* ⑤ 1.1.111 触顶解锁存档：compress 折前调 saveSegment 存 folded 段，且存档能读回真消息 */
{
  const { saveSegment, readSegmentMessages } = await import('../src/folded.mjs');
  const sid = 'check-no-folded-' + process.pid;
  const segMsgs = [
    { role: 'user', content: '被折原文第一句' },
    { role: 'assistant', content: '被折回复', _at: 123 },
  ];
  const entry = saveSegment({ sessionId: sid, fromIndex: 0, toIndex: 2, messages: segMsgs, tokens: 20, summary: '折摘要', reason: 'gate' });
  const back = entry ? readSegmentMessages(sid, entry.id) : null;
  ok(compress.includes('saveSegment({') && !!entry && !!back && back.ok && back.messages.length === 2
    && back.messages[1].content === '被折回复', '⑤ compress 折前调 saveSegment 存 folded 段且能读回');
}
ok(!compress.includes('archive-failed-keep-original'), '⑦ 无「存不上整轮不压」回滚');

/* ⑥ currentSegId 还在且稳定可复现 */
{
  const { currentSegId } = await import('../src/folded.mjs');
  const msgs = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: '主人第一句原话' },
    { role: 'assistant', content: '好的' },
  ];
  const a = currentSegId(msgs, 'sess-A');
  const b = currentSegId(msgs, 'sess-A');
  ok(/^seg-\d+-[0-9a-f]{10}$/.test(a) && a === b, '⑥ currentSegId 形状对且可复现：' + a);
  ok(currentSegId(msgs, 'sess-B') !== a, '⑥ 不同会话段号不同');
  const msgs2 = msgs.map((m, i) => (i === 1 ? { ...m, content: '完全不一样的一句' } : m));
  ok(currentSegId(msgs2, 'sess-A') !== a, '⑥ 开头那句变了段号就变');
}

try { rmSync(TMP_DATA, { recursive: true, force: true }); } catch {}
console.log('\n结果 ' + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail ? 1 : 0);
