/**
 * 门禁：批准记忆三作用域（2026-12-28 加，权限规则层批 C）
 *
 * 守四件事：
 *   ① 本会话作用域：rememberApproval(session) 后 approvalFor 同会话命中、别的会话不命中；
 *   ② 落盘作用域：rememberApproval(rule/forever) 写 approvals.json，换进程（清内存缓存）
 *      重读仍命中；once 不落任何东西；
 *   ③ 拒绝不缓存的铁律：本模块压根没有「记拒绝」的入口——批准过后「撕掉」也只能撕批准；
 *   ④ 接线：tools.mjs 回查在 askApproval 之前、rememberApproval 只在批准后调；
 *      前端 askConfirm 带 opt 勾选；server 透传 scope。
 *
 * 跑法：node scripts/check-approval-memory.mjs（自带隔离临时目录，不碰主人数据）
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('  [ok] ' + name); }
  else { fail++; console.log('  [FAIL] ' + name + (extra ? '  → ' + extra : '')); }
};

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-appr-'));
const DATA = TMP;
const M = await import(pathToFileURL(path.join(ROOT, 'src', 'harness', 'approval-memory.mjs')).href);

console.log('\n── ① 本会话作用域 ──');
{
  M._clearApprovalMemoryForTest();
  ok('没记过 → 未批', M.approvalFor({ sessionId: 's1', ruleId: 'delete-files', dataDir: DATA }).approved === false);
  const r = M.rememberApproval({ sessionId: 's1', ruleId: 'delete-files', scope: 'session', dataDir: DATA });
  ok('remember session 返回 true', r === true);
  const hit = M.approvalFor({ sessionId: 's1', ruleId: 'delete-files', dataDir: DATA });
  ok('同会话同规则 → 命中（scope=session）', hit.approved === true && hit.scope === 'session', JSON.stringify(hit));
  ok('别的会话不命中（不串台）', M.approvalFor({ sessionId: 's2', ruleId: 'delete-files', dataDir: DATA }).approved === false);
  ok('同会话别的规则不命中', M.approvalFor({ sessionId: 's1', ruleId: 'git-force', dataDir: DATA }).approved === false);
  M.forgetSessionApprovals('s1');
  ok('forgetSessionApprovals 后清零', M.approvalFor({ sessionId: 's1', ruleId: 'delete-files', dataDir: DATA }).approved === false);
}

console.log('\n── ② 落盘作用域 ──');
{
  M._clearApprovalMemoryForTest();
  ok('once 不存（返回 false，也无命中）',
    M.rememberApproval({ sessionId: 's1', ruleId: 'delete-files', scope: 'once', dataDir: DATA }) === false
    && M.approvalFor({ sessionId: 's9', ruleId: 'delete-files', dataDir: DATA }).approved === false);
  ok('rule 落盘返回 true',
    M.rememberApproval({ sessionId: 's1', ruleId: 'delete-files', scope: 'rule', dataDir: DATA }) === true);
  const file = path.join(DATA, '.state', 'approvals.json');
  ok('approvals.json 真落盘了', fs.existsSync(file), file);
  /* 模拟重启：清内存缓存再查 */
  M._clearApprovalMemoryForTest();
  const hit = M.approvalFor({ sessionId: 'whoever', ruleId: 'delete-files', dataDir: DATA });
  ok('重启后（别的会话）仍命中 scope=rule', hit.approved === true && hit.scope === 'rule', JSON.stringify(hit));
  ok('forever 落盘', M.rememberApproval({ sessionId: 's1', ruleId: 'git-force', scope: 'forever', dataDir: DATA }) === true);
  M._clearApprovalMemoryForTest();
  const hit2 = M.approvalFor({ sessionId: 'whoever', ruleId: 'git-force', dataDir: DATA });
  ok('forever 重读 scope=forever', hit2.approved === true && hit2.scope === 'forever', JSON.stringify(hit2));
  /* forever 之后再以 rule 记，不能把永久降级掉 */
  M.rememberApproval({ sessionId: 's1', ruleId: 'git-force', scope: 'rule', dataDir: DATA });
  M._clearApprovalMemoryForTest();
  const hit3 = M.approvalFor({ sessionId: 'x', ruleId: 'git-force', dataDir: DATA });
  ok('forever 不被 rule 记账降级', hit3.scope === 'forever', JSON.stringify(hit3));
}

console.log('\n── ③ 降级安全 ──');
{
  /* 空 ruleId：不记不查 */
  ok('空 ruleId → remember=false', M.rememberApproval({ sessionId: 's1', ruleId: '', scope: 'session', dataDir: DATA }) === false);
  ok('空 ruleId → approvalFor 未批', M.approvalFor({ sessionId: 's1', ruleId: '', dataDir: DATA }).approved === false);
  /* 非法 scope：不存 */
  ok('非法 scope → false', M.rememberApproval({ sessionId: 's1', ruleId: 'nix', scope: 'whatever', dataDir: DATA }) === false);
  /* 文件损坏 → 按未批降级、不抛 */
  const file = path.join(DATA, '.state', 'approvals.json');
  fs.writeFileSync(file, '{ 不是 JSON', 'utf8');
  M._clearApprovalMemoryForTest();
  let threw = false, hit = null;
  try { hit = M.approvalFor({ sessionId: 's1', ruleId: 'delete-files', dataDir: DATA }); } catch { threw = true; }
  ok('批准文件损坏 → 不抛、按未批', !threw && hit && hit.approved === false, JSON.stringify(hit));
  /* 没给 dataDir：本会话内存仍可用，但落盘类返回 false */
  M._clearApprovalMemoryForTest();
  ok('无 dataDir 时 session 仍可记', M.rememberApproval({ sessionId: 's1', ruleId: 'r1', scope: 'session' }) === true);
  ok('无 dataDir 时 rule 落不了盘（false）', M.rememberApproval({ sessionId: 's1', ruleId: 'r2', scope: 'rule' }) === false);
}

console.log('\n── ④ 接线（源码层） ──');
{
  const tools = fs.readFileSync(path.join(ROOT, 'src', 'tools.mjs'), 'utf8');
  ok('tools.mjs import 了 approval-memory',
    tools.includes("from './harness/approval-memory.mjs'"));
  const idxFor = tools.indexOf('approvalFor({');
  const idxAsk = tools.indexOf('await askApproval({');
  ok('回查真的在 askApproval 之前（先查记忆，没批才弹窗）',
    idxFor > 0 && idxAsk > 0 && idxFor < idxAsk, 'for@' + idxFor + ' ask@' + idxAsk);
  ok('rememberApproval 只在批准后分支里（在「主人允许了」日志之后、拒绝 return 之前隔开）',
    /主人允许了[\s\S]{0,600}rememberApproval\(/.test(tools)
    && tools.indexOf('rememberApproval({') > tools.indexOf('主人允许了'));
  const ui = fs.readFileSync(path.join(ROOT, 'src', 'ui-guard.mjs'), 'utf8');
  ok('ui-guard.askApproval 认 {yes,scope} 形状并白名单归一',
    ui.includes("r.scope === 'session'") && ui.includes("r.scope === 'forever'") && ui.includes("'once'"));
  const srv = fs.readFileSync(path.join(ROOT, 'src', 'server.mjs'), 'utf8');
  ok('server 透传 approveScopes 给前端', srv.includes('approveScopes'));
  ok('server 答复路透传 scope', srv.includes("scope: String((b && b.scope) || 'once')"));
  const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  ok('前端确认框带「记住」勾选（opt）并回传 scope',
    html.includes('本会话同类命令不再问') && html.includes('scope: yes ? _scope'));
}

console.log('\n── 汇总：' + pass + ' 过 / ' + fail + ' 挂 ──');
try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);
