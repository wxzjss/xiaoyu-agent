/**
 * check-model-edit-test.mjs —— 模型页编辑弹窗【测连通】只测表单值 + 保存即启用（任务 #768，2026-12-30）
 *
 * 主人口径：①弹窗测连通测弹窗表单当前值（含未保存修改），不许静默测 activeId 那条，
 *            也不许按 baseURL 跨条目借 key；
 *          ②点保存成功后把这条设为 activeId（新建默认），老会话已钉 modelId 不受影响。
 *
 * 本门禁真起本地 mock 上游 + 隔离临时数据目录（MINI_AGENT_DATA 自证 dataDir），断言：
 *  ① A(active，mock 通) 与 B(盘上坏地址)：带 B 表单值测连通 → 失败且错文案指向 B 的盘上地址
 *     （不是 A 的成功）—— 现在表单值就是盘上值时测的是 B；
 *  ② 改对 B 的表单值（不保存）再测 → 按新表单值通（证明测表单非盘上值）；
 *  ③ 只传 id（不带 model/baseURL）→ 回退查盘测 B 本人（不传表单的老口径）；全空 → 400 人话报错，绝不测到 A；
 *  ④ 保存 B（编辑已存在条目）→ activeId==B；新建 chat C 保存 → activeId==C；保存视频条目不抢 activeId；
 *  ⑤ 已钉 A 的老会话：保存 B 后解析仍是 A（endpointForForSession / modelNameForSession 口径）。
 * 静态段：剥注释后活代码须含「测连通字段级回退 + 无 activeEndpoint 兜底」与「保存写 activeId」，
 *        且 server.mjs 的 /api/models/test 直传 payload（不拼 active）。
 *
 * 注入验证（脚本外手工做，不写进本文件）：
 *   把 models.mjs 的 testModel 末尾 else 分支改回 `ep = activeEndpoint()` → ③ 全空用例应红；
 *   恢复 → 全绿。saveModel 两处 activeId 赋值删掉 → ④ 应红。
 */
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
let pass = 0, fail = 0;
const ok = (c, n, d) => { if (c) { pass++; console.log('  OK  ' + n); } else { fail++; console.log('  FAIL ' + n + (d !== undefined ? '  ← ' + String(d).slice(0, 300) : '')); } };

/* ── mock 上游：只有「好地址」回 200 假补全 ── */
let mockHits = [];
const mock = createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  let body = {};
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch {}
  mockHits.push({ url: req.url, model: body.model || '', key: (req.headers.authorization || '').replace(/^Bearer\s*/i, '') });
  const send = (s, o) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (req.url && req.url.includes('/chat/completions')) {
    if (String(body.model || '').startsWith('good-')) return send(200, { choices: [{ message: { role: 'assistant', content: 'ok' } }] });
    return send(400, { error: { message: 'mock-bad-model: 这条测连通没通（模型名不对路）' } });
  }
  if (req.url && req.url.includes('/models')) return send(200, { data: [{ id: 'good-chat' }, { id: 'mock-vid-x' }] });
  return send(404, { error: { message: 'mock 没这条' } });
});
await new Promise((r) => mock.listen(0, '127.0.0.1', r));
const goodBase = 'http://127.0.0.1:' + mock.address().port + '/v1';
const badBase = 'http://127.0.0.1:9/v1'; // 无人监听 → ECONNREFUSED（或走 mock 端口判断不行就用它）

/* ── 隔离数据目录：必须在 import models 前设好 env，并自证 dataDir ── */
const tmp = mkdtempSync(join(tmpdir(), 'modeledit-'));
process.env.MINI_AGENT_DATA = tmp;
process.env.XIAOYU_DATA_DIR = tmp;

const read = (p) => readFileSync(join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
/* 剥注释看活代码：粗剥块注释与行注释（本文件断言的都是关键字形，不碰行内字符串字面量误伤） */
function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
}

let models, llm, so;
try {
  models = await import('../src/models.mjs');
  const cfg = await import('../src/config.mjs');
  ok(String(cfg.config.dataDir).toLowerCase() === String(tmp).toLowerCase().replace(/\\/g, '/') || String(cfg.config.dataDir).toLowerCase().includes(String(tmp).toLowerCase().slice(0, 30)),
    '隔离自证：dataDir 在临时目录内', cfg.config.dataDir + ' vs ' + tmp);
  ok(!String(cfg.config.dataDir).toLowerCase().includes('小鱼agent') || String(cfg.config.dataDir).toLowerCase().includes(String(tmp).toLowerCase().slice(0, 20)),
    '隔离自证：没指到真实数据目录', cfg.config.dataDir);

  /* ── 造 A(active，通) 与 B(盘上坏：坏地址+坏模型名) ── */
  console.log('\n[造模型]');
  const A = models.saveModel({ name: 'gateA', model: 'good-chat', baseURL: goodBase, apiKey: 'sk-A-good', kind: 'chat' });
  mkdirSync(join(tmp, '.state'), { recursive: true });
  const B = models.saveModel({ name: 'gateB', model: 'bad-chat', baseURL: badBase, apiKey: 'sk-B-bad', kind: 'chat' });
  models.selectModel(A.id);
  ok(models.listModels().activeId === A.id, '起点：activeId = A', models.listModels().activeId);
  ok(models.activeEndpoint().id === A.id, '起点：activeEndpoint 是 A', models.activeEndpoint().id);

  /* ── ① 带 B 的表单值（与盘上一致）测连通 → 失败必须指向 B，不能是 A 的成功 ── */
  console.log('\n[①测连通测表单值对象 = B]');
  let err1 = '';
  try { await models.testModel({ id: B.id, name: 'gateB', model: 'bad-chat', baseURL: badBase, kind: 'chat' }); }
  catch (e) { err1 = String(e?.message ?? e); }
  ok(/连不上|mock-bad-model/i.test(err1), '① 带 B 表单值测连通 → 失败（没有拿 A 的成功冒充 B）', err1);

  /* ── ② 表单改对（不保存）再测 → 按新表单值通 ── */
  console.log('\n[②测连通测未保存的表单修改]');
  mockHits = [];
  let t2 = null, err2 = '';
  try { t2 = await models.testModel({ id: B.id, model: 'good-chat', baseURL: goodBase, apiKey: 'sk-B-formkey', kind: 'chat' }); }
  catch (e) { err2 = String(e?.message ?? e); }
  ok(t2 && t2.ok === true, '② 改对表单值（不保存）再测 → 通', err2 || JSON.stringify(t2));
  ok(t2 && t2.model === 'good-chat' && String(t2.baseURL || '').includes(String(mock.address().port)),
    '② 返回的 model/baseURL 是表单里的新值', JSON.stringify(t2));
  ok(mockHits.length > 0 && mockHits.every((h) => h.model === 'good-chat' && h.key === 'sk-B-formkey'),
    '② mock 实际收到的就是表单的 model+key（' + mockHits.length + ' 次命中）', JSON.stringify(mockHits));

  /* ── ③ 回退口径：只传 id 查盘测 B；全空报错不测 A ── */
  console.log('\n[③缺表单字段的回退]');
  let err3 = '';
  try { await models.testModel({ id: B.id }); } catch (e) { err3 = String(e?.message ?? e); }
  ok(/连不上/i.test(err3), '③ 只传 id → 回退查盘测 B 本人（坏地址失败，不借 A 的好地址）', err3);
  let err4 = '';
  try { await models.testModel({}); } catch (e) { err4 = String(e?.message ?? e); }
  ok(/地址和模型名都要填/.test(err4), '③ 全空 → 人话报错，绝不静默测 activeId 那条', err4);

  /* ── ⑤ 先钉老会话（在保存 B 之前钉 A） ── */
  console.log('\n[⑤老会话隔离]');
  so = await import('../src/session-overrides.mjs');
  llm = await import('../src/llm.mjs');
  const OLD = 'modeleditold0000001';
  so.setOverride(OLD, { modelId: A.id, level: 'low' });
  ok(llm.modelNameForSession(OLD) === 'good-chat' && llm.configIdForSession(OLD) === A.id,
    '钉好老会话：解析出 A', llm.modelNameForSession(OLD) + '/' + llm.configIdForSession(OLD));

  /* ── ④ 保存即启用 ── */
  console.log('\n[④保存后 activeId]');
  models.saveModel({ id: B.id, name: 'gateB', model: 'bad-chat', baseURL: badBase, kind: 'chat' });
  ok(models.listModels().activeId === B.id, '④ 编辑保存 B → activeId == B（徽章「新建默认」转移）', models.listModels().activeId);
  ok(llm.modelNameForSession(OLD) === 'good-chat' && llm.configIdForSession(OLD) === A.id,
    '④⑤ 保存切默认后，老会话仍解析 A（已钉 modelId 不受影响）', llm.modelNameForSession(OLD));
  ok(so.getOverride(OLD).modelId === A.id, '④⑤ 老会话覆盖盘上没被 saveModel 动过', so.getOverride(OLD).modelId);

  const C = models.saveModel({ name: 'gateC', model: 'good-chat-2', baseURL: goodBase, apiKey: 'sk-C', kind: 'chat' });
  ok(models.listModels().activeId === C.id, '④ 新建 chat C 保存 → activeId == C', models.listModels().activeId);
  const V = models.saveModel({ name: 'gateV', model: 'mock-vid-x', baseURL: goodBase, apiKey: 'sk-V', kind: 'video' });
  ok(models.listModels().activeId === C.id, '④ 新建视频条目保存不抢 activeId（仍是 C）', models.listModels().activeId);
  ok(llm.modelNameForSession(OLD) === 'good-chat', '④⑤ 再保存别的条目，老会话还是 A', llm.modelNameForSession(OLD));

  /* ── 静态段：剥注释判活代码 ── */
  console.log('\n[静态接线]');
  const msrc = stripComments(read('src/models.mjs'));
  const testSeg = msrc.slice(msrc.indexOf('export async function testModel'), msrc.indexOf('export async function testModel') + 6000);
  ok(/_has\('model'\)\s*\?\s*typed\.model/.test(testSeg), '静态：测连通以表单 model 为准（字段级回退在册）');
  ok(/_has\('baseURL'\)/.test(testSeg) && /_stored\?\.model/.test(testSeg), '静态：缺字段才回退按 id 查盘（_stored 兜底在册）');
  ok(/地址和模型名都要填（测连通测的是当前表单里的值）/.test(testSeg), '静态：拿不到就人话报错在册');
  ok(!/ep\s*=\s*activeEndpoint\(\)/.test(testSeg), '静态：testModel 里已无 activeEndpoint 兜底（不许静默测 activeId）');
  ok(!/_want|_hit\.apiKey/.test(testSeg), '静态：按 baseURL 跨条目借 key 已删（testModel 段内无 _want/_hit）');
  ok(/if \(normKind\(data\.models\[i\]\.kind\) === KIND_CHAT\) data\.activeId = id/.test(msrc),
    '静态：编辑保存写 activeId 在册（saveModel 编辑分支）');
  ok(/if \(item\.kind === KIND_CHAT\) data\.activeId = item\.id/.test(msrc),
    '静态：新建保存写 activeId 在册（saveModel 新建分支）');
  const ssrc = stripComments(read('src/server.mjs'));
  ok(/testModel\(payload \?\? \{\}\)/.test(ssrc), '静态：server /api/models/test 直传请求体 payload（不拼 active）');
  const html = read('public/index.html');
  ok(/const payload = formPayload\(\);[\s\S]{0,8000}body: JSON\.stringify\(payload\)/.test(html.slice(html.indexOf("document.getElementById('mdlTest')"), html.indexOf("document.getElementById('mdlTest')") + 12000)),
    '静态：前端 mdlTest 把 formPayload() 三值（model/baseURL/apiKey 或 id 补 key）发出去');
} catch (e) {
  fail++;
  console.log('  FAIL 脚本异常  ← ' + (e && e.stack ? e.stack : e));
} finally {
  try { await new Promise((r) => mock.close(r)); } catch {}
  try { rmSync(tmp, { recursive: true, force: true }); } catch {}
  const cleared = !existsSync(tmp);
  console.log(cleared ? '  OK  隔离目录已清除并复核不存在' : '  FAIL 隔离目录没清干净：' + tmp);
  if (!cleared) fail++;
}

console.log('\n────────────');
console.log((fail === 0 ? '全部通过：' : '有失败：') + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail === 0 ? 0 : 1);
