/**
 * 真实链路验证 —— 用真模型跑一轮「提问 → 调工具 → 回答」。
 *
 *   node scripts/verify-real.mjs
 *
 * 端点来源：老项目 .env 的 WANZI_API_KEY / BASE_URL / MODEL。
 * 跑完自动清理临时数据目录，不碰真实 data/。
 *
 * 这是「假 LLM 测不出来」的那部分：SSE 真实分片、tool_calls 真实格式、
 * 上游真实的 429 / 超时。改 provider 层之后必跑。
 */
import { readFileSync, mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const v0 = resolve(here, '..', '..');

/* 读老 .env */
const env = {};
for (const line of readFileSync(join(v0, '.env'), 'utf8').split(/\r?\n/)) {
  const m = /^([A-Z_]+)=(.*)$/.exec(line.trim());
  if (m) env[m[1]] = m[2];
}
const key = env.WANZI_API_KEY || env.API_KEY;
const base = env.BASE_URL;
const model = env.MODEL;
if (!key || !base) {
  console.error('没有可用端点');
  process.exit(2);
}

const TMP = mkdtempSync(join(tmpdir(), 'xy-real-'));
process.env.XY_DATA = TMP;
process.env.WORKSPACE = join(TMP, 'ws');
mkdirSync(join(TMP, 'ws'), { recursive: true });
writeFileSync(
  join(TMP, 'models.json'),
  JSON.stringify({
    current: 'real',
    endpoints: [{ id: 'real', name: 'real', provider: 'openai', baseURL: base, model, apiKey: key }],
  })
);

const { start } = await import('../src/main.mjs');

const app = await start({ port: 0, uiDir: TMP, mcp: false });
console.log('服务:', app.url, '模型:', model);

try {
  const s = await fetch(app.url + '/api/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: '真机验证' }),
  }).then((r) => r.json());

  const t0 = Date.now();
  const res = await fetch(app.url + '/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sessionId: s.session.id,
      text: '先用 list_dir 工具看一下工作区根目录里有什么，再用一句话告诉我结果。',
    }),
  });

  const raw = await res.text();
  const events = [];
  let text = '';
  let toolCalls = 0;
  let toolResults = 0;
  let toolOk = 0;
  for (const block of raw.split('\n\n')) {
    const em = /^event: (.+)$/m.exec(block);
    const dm = /^data: (.+)$/m.exec(block);
    if (!em) continue;
    events.push(em[1]);
    if (em[1] === 'llm.delta') {
      try {
        text += JSON.parse(dm[1]).text || '';
      } catch {}
    }
    if (em[1] === 'tool.call') toolCalls++;
    if (em[1] === 'tool.result') {
      toolResults++;
      try {
        if (JSON.parse(dm[1]).ok) toolOk++;
      } catch {}
    }
  }

  console.log('耗时:', Date.now() - t0, 'ms');
  console.log('事件序列:', [...new Set(events)].join(' → '));
  console.log(`工具：调用 ${toolCalls} 次，返回 ${toolResults} 次，成功 ${toolOk} 次`);
  console.log('模型回复:', JSON.stringify(text.slice(0, 300)));
  const pass = text.trim() && toolCalls > 0 && toolOk > 0;
  console.log('结果:', pass ? 'PASS（真模型 + 真工具）' : 'FAIL');
} catch (e) {
  console.error('FAIL:', e.message);
  process.exitCode = 1;
} finally {
  await app.close();
  rmSync(TMP, { recursive: true, force: true });
}
