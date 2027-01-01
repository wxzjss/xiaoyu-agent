/**
 * check-worker-mail-dead.mjs — 【2027-01-01】「子Agent已经停了，还当它在干活、还给补话」门禁。
 *
 * 现场（smy8q2mzgye8w 修复鱼 21:13）：
 *   #1 验收鱼 21:12:27 已 reported（收工），主智能体 21:13 还调 tell_worker("验收鱼")→不认名字，
 *   随后 tell_worker("1") → sendWorkerMail 不看 status 直接塞信箱，回「已递到信箱，它下一轮开头就能吃到」。
 *   信箱烂在花名册里没人吃，主智能体还真以为她在干活。
 *
 * 守：
 *   ① 动态：非 running 状态（reported/stalled/stopped/failed/interrupted）的 worker，sendWorkerMail 必须拒绝、
 *      不往信箱里塞、错误文案写明状态与「没递进去」；
 *   ② 动态：running 的照常收信；workerStatusZh 中文映射齐；
 *   ③ 静态：tools.mjs tell_worker 用 findStalledWorkers 挡「名册还 running 但已卡死」；
 *      list_workers 输出实时「在跑 N 个」+ 中文状态 + 全停提醒。
 *
 * 跑法：node scripts/check-worker-mail-dead.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]+$/, '');
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-worker-mail-'));
process.env.MINI_AGENT_DATA = data;
fs.mkdirSync(path.join(data, '.state'), { recursive: true });

let pass = 0, fail = 0;
const ok = (cond, name, extra) => {
  if (cond) { pass++; console.log('  OK   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? '  — ' + extra : '')); }
};

const tm = await import(pathToFileURL(path.join(ROOT, 'src', 'task-mode.mjs')).href);
const { noteWorker, finishWorker, sendWorkerMail, listWorkers, workerStatusZh } = tm;

const SID = 'zz-worker-mail';
noteWorker(SID, { id: '1', name: '验收鱼', task: '验收', status: 'running' });
noteWorker(SID, { id: '2', name: '回归鱼', task: '回归', status: 'running' });

/* ① running 照常收信 */
let r = sendWorkerMail(SID, '1', '先做 A 再做 B');
ok(r.ok === true && r.queued === 1, '在跑（running）的 worker 照常收补话', JSON.stringify(r));

/* ② reported 已收工 → 拒收 */
finishWorker(SID, '1', { status: 'reported', said: '干完了' });
const before = listWorkers(SID).find((w) => w.id === '1').mails;
r = sendWorkerMail(SID, '1', '再帮我补个预检');
const after = listWorkers(SID).find((w) => w.id === '1').mails;
ok(r.ok === false && r.stopped === true && r.status === 'reported',
  '已收工（reported）的 worker 补话被拒', JSON.stringify(r));
ok(String(r.error || '').includes('递进去') && String(r.error || '').includes('已收工'),
  '拒收回执写明「已收工 / 没递进去」', String(r.error || '').slice(0, 90));
ok(before === after && before === 1, '被拒时信箱一个字没多（不喂死人）', 'before=' + before + ' after=' + after);

/* ③ 其他停止态：卡死 / 被叫停 / 没干成 / 被打断 都拒 */
for (const st of ['stalled', 'stopped', 'failed', 'interrupted']) {
  finishWorker(SID, '2', { status: st });
  const x = sendWorkerMail(SID, '2', '还在吗');
  ok(x.ok === false && x.status === st, st + ' 的 worker 补话被拒', JSON.stringify(x));
}

/* ④ 中文状态映射 */
ok(workerStatusZh('running') === '在跑' && workerStatusZh('reported').includes('已收工')
  && workerStatusZh('stalled').includes('卡死') && workerStatusZh('stopped').includes('叫停'),
  'workerStatusZh 映射齐（在跑/已收工/卡死/叫停）');

/* ⑤ 静态：tools.mjs 两个工具的门禁 */
const tools = fs.readFileSync(path.join(ROOT, 'src', 'tools.mjs'), 'utf8');
const tellBlock = tools.slice(tools.indexOf("name: 'tell_worker'"), tools.indexOf("name: 'rename_session'"));
ok(tellBlock.includes('findStalledWorkers') && tellBlock.includes('已经判定不在干活了'),
  'tell_worker 用 findStalledWorkers 挡住「名册还 running 但已卡死」');
ok(tellBlock.includes('只对还在跑的有效'), 'tell_worker 描述写明只对还在跑的有效');
const listBlock = tools.slice(tools.indexOf("name: 'list_workers'"), tools.indexOf("name: 'schedule_task'"));
ok(listBlock.includes("在跑 ' + running + ' 个（实时）") && listBlock.includes('workerStatusZh(w.status)'),
  'list_workers 输出实时在跑个数 + 中文状态');
ok(listBlock.includes('一个在跑的都没有'), 'list_workers 全停时提醒别补话');

try { fs.rmSync(data, { recursive: true, force: true }); } catch {}
console.log('\n结果：' + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail ? 1 : 0);
