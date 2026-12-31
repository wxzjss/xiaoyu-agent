#!/usr/bin/env node
/**
 * 【输入框预测】照 Codex 的 composer prediction 做的那套，跑行为 + 接线双检：
 *
 *   · 行为：从会话消息摘上下文（只读、不碰工具消息/程序插入语），
 *           真发一次到本地假网关（全程不联网），回来的建议被擦成一句干净的话；
 *           会话对象一个字都没被改；请求里不带 tools。
 *   · 开关：真相在 features 的 tabPredict（插件页，默认开；.state/predict.json 只作存量种子）。
 *   · 接线：服务端两条接口都在；前端有预测浮层、Tab 填入（不发送）、打字清掉、设置开关、轮末触发。
 *
 * 跑法：node scripts/check-predict-next.mjs
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dirname, join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

let pass = 0;
let fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (extra !== undefined ? ' —— ' + extra : '')); }
};

const __dir = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dir, '..');

/* 隔离数据目录：必须在 import src 之前设好（config.mjs 在加载那一刻就定死 dataDir） */
const DATA = fs.mkdtempSync(join(os.tmpdir(), 'xy-predict-'));
process.env.MINI_AGENT_DATA = DATA;
fs.mkdirSync(join(DATA, '.state'), { recursive: true });

/* 本地假网关：记下收到的请求体，回一句带引号的预测 */
const REQS = [];
const srv = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    let body = {};
    try { body = JSON.parse(raw || '{}'); } catch { body = {}; }
    REQS.push({ url: req.url, body });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      choices: [{ message: { role: 'assistant', content: '「继续」' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
    }));
  });
});
const PORT = await new Promise((okListen, bad) => {
  srv.on('error', bad);
  srv.listen(0, '127.0.0.1', () => okListen(srv.address().port));
});
fs.writeFileSync(join(DATA, '.state', 'models.json'), JSON.stringify({
  models: [{
    id: 'fake_pred',
    name: '假网关',
    model: 'fake-model',
    baseURL: 'http://127.0.0.1:' + PORT + '/v1',
    apiKey: 'sk-test',
  }],
  activeId: 'fake_pred',
  hideEnv: true,
}, null, 2), 'utf8');
fs.writeFileSync(join(DATA, '.state', 'thinking.json'), JSON.stringify({ level: 'low', perModel: {} }), 'utf8');

let PASS_ALL = false;
try {
  const mod = await import(pathToFileURL(join(ROOT, 'src', 'predict.mjs')).href);

  console.log('〔一、从会话里摘上下文（只读）〕');
  const sess = {
    id: 's1',
    title: '测试',
    messages: [
      { role: 'assistant', content: '这是程序摘要，不是真对话', summary: true },
      { role: 'user', content: '〔程序自动插入〕任务提醒：先列清单' },
      { role: 'user', content: '帮我看看今天的日志' },
      { role: 'assistant', content: '看完了，有三个报错，我正在查第二个。' },
      { role: 'tool', content: '{"ok":true}' },
      { role: 'tool', content: '日志内容 1000 行…' },
      { role: 'assistant', content: '查到了，第二个报错是端口被占了。' },
    ],
  };
  const built = mod.buildPredictMessages(sess);
  ok('能拼出消息', Array.isArray(built) && built.length >= 4);
  ok('第一条是 system（预测器说明）', built[0].role === 'system' && /预测/.test(built[0].content));
  ok('最后一条是 user（催它只输出一句话）', built[built.length - 1].role === 'user' && /只输出/.test(built[built.length - 1].content));
  const mid = built.slice(1, -1);
  ok('中间是最近的主人/小鱼对话', mid.some((m) => m.role === 'user' && m.content === '帮我看看今天的日志')
    && mid.some((m) => m.role === 'assistant' && /端口被占了/.test(m.content)));
  ok('工具消息不进预测上下文', !mid.some((m) => /"ok":true|日志内容 1000 行/.test(m.content)));
  ok('程序插入的「user」文本不当成主人说的话', !mid.some((m) => /程序自动插入/.test(m.content)));
  ok('摘要块（summary）不进预测上下文', !mid.some((m) => /这是程序摘要/.test(m.content)));
  ok('第一条对话是 user（不以 assistant 开头）', mid[0].role === 'user');
  ok('没东西可预测 → null', mod.buildPredictMessages({ messages: [] }) === null
    && mod.buildPredictMessages({}) === null
    && mod.buildPredictMessages({ messages: [{ role: 'tool', content: 'x' }] }) === null);
  {
    const long = { messages: [{ role: 'user', content: '啊'.repeat(2000) }, { role: 'assistant', content: '嗯'.repeat(5000) }] };
    const b = mod.buildPredictMessages(long);
    const a = b.find((m) => m.role === 'assistant');
    const u = b.find((m) => m.role === 'user' && m.content !== b[b.length - 1].content);
    ok('超长消息截尾（assistant ≤ 900 字）', a.content.length <= 900, a.content.length);
    ok('超长消息截尾（user ≤ 300 字）', u.content.length <= 300, u.content.length);
  }
  {
    const many = { messages: Array.from({ length: 40 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: '第' + i + '句' })) };
    const b = mod.buildPredictMessages(many);
    ok('只取最近 maxMsgs 条（不把整本历史都发出去）', b.length <= 12, b.length);
  }

  console.log('〔二、把模型输出擦成一句干净的话〕');
  ok('剥掉包裹引号', mod.cleanSuggestion('「继续」') === '继续');
  ok('剥掉「主人：」前缀', mod.cleanSuggestion('主人：把刚才那个改一下') === '把刚才那个改一下');
  ok('剥掉「预测：」前缀、只取第一行', mod.cleanSuggestion('预测：再看看日志\n解释一大堆') === '再看看日志');
  ok('剥掉代码围栏', mod.cleanSuggestion('```\n好的就这样\n```') === '好的就这样');
  ok('剥掉列表符号', mod.cleanSuggestion('- 继续吧') === '继续吧');
  ok('「（没有预测）」当没有', mod.cleanSuggestion('（没有预测）') === '');
  ok('空输入 → 空串', mod.cleanSuggestion('') === '' && mod.cleanSuggestion(null) === '');
  ok('太长截到 60 字', mod.cleanSuggestion('字'.repeat(200)).length === 60);

  console.log('〔三、真发一遍（本地假网关，不联网）〕');
  const before = JSON.stringify(sess);
  const r = await mod.predictNext(sess, { sessionId: 's1' });
  ok('拿回建议并被擦干净', r.text === '继续', JSON.stringify(r));
  ok('只发了一次请求', REQS.length === 1, REQS.length);
  const sent = REQS[0].body || {};
  ok('请求里没有 tools（不调工具）', sent.tools === undefined && sent.tool_choice === undefined);
  ok('请求里带上了会话上下文', Array.isArray(sent.messages) && sent.messages.some((m) => /端口被占了/.test(String(m.content))));
  ok('会话对象一个字节都没被改（不写历史）', JSON.stringify(sess) === before);

  console.log('〔四、开关：真相在 features 的 tabPredict（默认开、可关、存得住）〕');
  const feat = await import(pathToFileURL(join(ROOT, 'src', 'features.mjs')).href);
  ok('默认开着（features 的 tabPredict）', mod.getPredictPrefs().enabled === true && feat.featureOnFor('', 'tabPredict') === true);
  feat.setFeature('tabPredict', false);
  ok('插件页关掉后 getPredictPrefs 跟着关（不再读 .state/predict.json）', mod.getPredictPrefs().enabled === false);
  feat.setFeature('tabPredict', true);
  ok('插件页再打开', mod.getPredictPrefs().enabled === true);
  ok('按会话关：只影响该会话', (() => {
    feat.setFeatureScoped('tabPredict', false, 'sessA');
    const a = mod.getPredictPrefs('sessA').enabled === false;
    const b = mod.getPredictPrefs('sessB').enabled === true;
    feat.setFeatureScoped('tabPredict', true, 'sessA');
    return a && b;
  })());

  console.log('〔五、接线：服务端接口 + 前端交互〕');
  const serverSrc = fs.readFileSync(join(ROOT, 'src', 'server.mjs'), 'utf8');
  const html = fs.readFileSync(join(ROOT, 'public', 'index.html'), 'utf8');
  const predictSrc = fs.readFileSync(join(ROOT, 'src', 'predict.mjs'), 'utf8');
  ok('服务端有 GET /api/predict/prefs', /req\.method === 'GET' && url\.pathname === '\/api\/predict\/prefs'/.test(serverSrc));
  ok('服务端有 POST /api/predict/prefs', /req\.method === 'POST' && url\.pathname === '\/api\/predict\/prefs'/.test(serverSrc));
  ok('服务端有 POST /api/predict', /req\.method === 'POST' && url\.pathname === '\/api\/predict'/.test(serverSrc));
  ok('服务端关掉开关时直接回空（不发请求）', /if \(!getPredictPrefs\(sid\)\.enabled\) return json\(res, 200, \{ ok: true, text: '', disabled: true \}\)/.test(serverSrc));
  ok('老 /api/predict/prefs POST 已转发到 features（两边同一颗开关）', /setFeatureScoped\('tabPredict'/.test(serverSrc));
  ok('预测走非流式 chat，且不传 tools', /chat\(\{\s*messages,\s*sessionId: sid,\s*signal: ctl\.signal,?\s*\}\)/.test(predictSrc) && !/chat\(\{[\s\S]{0,120}tools/.test(predictSrc));
  ok('前端有预测浮层元素', html.includes('id="predictGhost"'));
  ok('前端有 Tab 接受逻辑', /e\.key === 'Tab' && !e\.shiftKey[\s\S]{0,400}input\.value = t;/.test(html));
  {
    /* 【1.1.125 改锚】现行 Tab 块多了 _predictText/输入框空/非拼音门与 clearPredict 注释，
     * 旧正则的 600 字窗口会被后面的回车发送段挤爆；改成从 Tab 分支截到 return 为止，
     * 仍只验「只填草稿、不调 send/interject」。 */
    const tabSeg = (html.match(/if \(e\.key === 'Tab'[^\n]*\n[\s\S]{0,1400}?input\.value = t;[\s\S]{0,400}?return;\s*\}/) || [''])[0];
    ok('Tab 接受后只填草稿、不调用 send/interject', tabSeg.length > 0 && !/\bsend\(|interject\(/.test(tabSeg), tabSeg.slice(0, 80));
  }
  /* 【1.1.125 改锚】12-29 口径改成 syncPredictVisibility 统一管藏/恢复（打字先藏不删档），不再直接调 clearPredict */
  ok('打字即隐藏预测（input 事件先走 syncPredictVisibility）',
    /input\.addEventListener\('input', \(\) => \{[\s\S]{0,700}?syncPredictVisibility\(\)/.test(html));
  ok('轮末触发了预测请求', /fetchPredict\(_predSid\)/.test(html) && html.includes("fetch('/api/predict'"));
  ok('设置里有预测开关，且与插件页同一颗（走 featSetFeature）', html.includes('id="predSw"') && html.includes("featSetFeature('tabPredict'"));
  ok('预测开关关着就不请求（_featPref 门禁）', /_featPref\('tabPredict'\) === false/.test(html));
  ok('预测失败静默（不弹红条/不 alert）', !/fetchPredict[\s\S]{0,500}alert\(/.test(html));
  /* 【1.1.125 扩窗】__xySetSessionId 里先放发送缓冲再收灰字，260 字窗被注释顶爆，放宽到 600 */
  ok('切换会话时只收起画面、不删存档（hidePredict 不碰 localStorage）', /__xySetSessionId[\s\S]{0,600}hidePredict\(\)/.test(html) && !/function hidePredict\(\) \{[\s\S]{0,400}localStorage/.test(html));

  /* 【2026-12-27 按会话保留】主人要求：没打字灰字就一直在（刷新/重启/切回不丢），
   * 切到别的会话不串台。钉住新口径：按会话存档、切回恢复、启动恢复、打字/接受/关开关删存档。 */
  console.log('〔五之二、Tab灰字按会话保留（刷新/重启/切回不丢、切走不串）〕');
  const chatJs = fs.readFileSync(join(ROOT, 'public', 'ui', 'chat.js'), 'utf8');
  ok('灰字按会话存 localStorage（xy.predict.<sid>）', /'xy\.predict\.'/.test(html) && /localStorage\.setItem\(predictKey\(sid\)/.test(html));
  ok('showPredict 落档且带会话门禁（sid 对不上当前会话不画、存）', /function showPredict\(text, sid\)/.test(html) && /sessionId !== sid/.test(html) && /savePredictFor\(owner, t\)/.test(html));
  ok('fetchPredict 结果先按会话落档再画（人切走也存得到、切回捞）', /savePredictFor\(wanted, r\.text\)[\s\S]{0,120}showPredict\(r\.text, wanted\)/.test(html));
  ok('clearPredict 删存档（打字/Tab接受/发新轮/关开关都走它）', /function clearPredict\(\)[\s\S]{0,300}dropPredictFor\(sid\)/.test(html) && /clearPredict\(\)/.test(html));
  ok('切会话开头只收起、切完恢复目标会话灰字（chat.js 接线）', /hidePredict/.test(chatJs) && /restorePredict/.test(chatJs) && /restoreDraft[\s\S]{0,400}restorePredict/.test(chatJs));
  ok('启动恢复上次会话灰字（DOMContentLoaded 兜底）', /restorePredict\(\)/.test(html) && /xy\.predict\./.test(html));
  ok('关预测开关连存档删（#predSw 与插件页两处都走 clearPredict）', (html.match(/clearPredict\(\)/g) || []).length >= 4);

  console.log('〔六、接着可以问 / Tab键预测成插件页开关（2026-12-27 主人要求）〕');
  const featSrc = fs.readFileSync(join(ROOT, 'src', 'features.mjs'), 'utf8');
  ok('FEATURES 登记了 suggestChips（接着可以问，默认关）', /id: 'suggestChips'[\s\S]{0,400}defaultOn: false/.test(featSrc) && featSrc.includes('接着可以问'));
  ok('FEATURES 登记了 tabPredict（Tab键预测，默认开）', /id: 'tabPredict'[\s\S]{0,400}defaultOn: true/.test(featSrc) && featSrc.includes('Tab键预测'));
  ok('两条都是纯前端偏好（tools: []，不辖工具）', /id: 'suggestChips'[\s\S]{0,600}tools: \[\]/.test(featSrc) && /id: 'tabPredict'[\s\S]{0,600}tools: \[\]/.test(featSrc));
  {
    const list = feat.getFeatures('').features;
    const sc = list.find((f) => f.id === 'suggestChips');
    const tp = list.find((f) => f.id === 'tabPredict');
    ok('插件页清单里能看见两条（没 hidden）', Boolean(sc) && Boolean(tp));
    ok('出厂默认：接着可以问关、Tab键预测开', sc && sc.defaultOn === false && tp && tp.defaultOn === true);
  }
  ok('SCHEMA_VERSION 已升到 7（缺键补写会触发）', /const SCHEMA_VERSION = 7;/.test(featSrc));
  ok('种子逻辑在：只认老 predict.json 里 enabled===false', /legacy\.enabled === false/.test(featSrc));
  ok('前端建议行整行受开关控（refresh 先判 _featPref）', /_featPref\('suggestChips'\) !== true[\s\S]{0,120}wrap\.hidden = true/.test(html));
  ok('前端要建议前先过开关（askTips 不关不发）', /_featPref\('suggestChips'\) !== true\) return/.test(html));
  ok('插件页点开关当场刷新两颗（不装等下一句）', /featList\.addEventListener[\s\S]{0,3000}id === 'suggestChips'[\s\S]{0,120}refreshSuggestChips/.test(html) && /id === 'tabPredict'[\s\S]{0,200}clearPredict\(\)/.test(html));

  PASS_ALL = fail === 0;
} catch (err) {
  console.log('  ❌ 检查脚本本身没崩 —— ' + String((err && err.stack) || err));
  fail++;
} finally {
  try { srv.closeAllConnections?.(); } catch {}
  await new Promise((okClose) => { srv.close(okClose); setTimeout(okClose, 1000).unref?.(); });
  try { fs.rmSync(DATA, { recursive: true, force: true }); } catch {}
}

console.log('');
console.log((PASS_ALL ? '全部通过：' : '有失败：') + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail === 0 ? 0 : 1);
