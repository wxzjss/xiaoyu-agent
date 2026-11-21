#!/usr/bin/env node
/**
 * check-inbox-restart-dup.mjs — 【重启后不许把已经落过盘的插话再送一遍】
 *
 * 【2026-11-17 主人报】
 *   「为什么运行过程中重启，会把我运行时插话的消息再发一遍给她？」
 *
 * 两条真实路径：
 *   ① `/api/stop` 把压着的插话抄进历史（带 _steer），但只清了**内存**里的信箱；
 *      进程硬退（重启就是硬退）时落盘那份文件还带着 → 下次启动读回来又送一遍。
 *   ② `/api/interject` 在「这一轮没在跑」分支里，落历史 + 留 inbox 两条路都走。
 *
 * 而 `isSteerAlreadyLanded` 原来有一条致命 `break`：
 *   if (m.role === 'assistant') { if (!m.tool_calls) break; continue; }
 * 「她答过话了 → 后面再插同样的算新话」—— 正常跑对，重启续跑就是病根：
 * 她答的正是这条插话引出来的话，于是被判成新话、重发。
 *
 * 这个哨兵钉四件事：
 *   ① 启动时有 dropAlreadyLanded（跟历史比对的清理），不是只按时间清；
 *   ② agent 步骤边界仍检查插话是否已落盘；
 *   ③ 真跑启动清理：已落盘的删，未落盘及相近时间的独立插话保留；
 *   ④ 同一个 worker 的待发通知只留最新一条。
 */
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeChecker } from './_harness_util.mjs';

const t = makeChecker('inbox / 重启不重发');
const srv = fs.readFileSync('src/server.mjs', 'utf8');
const inbox = fs.readFileSync('src/inbox.mjs', 'utf8');
const team = fs.readFileSync('src/team.mjs', 'utf8');
const agent = fs.readFileSync('src/agent.mjs', 'utf8');

/* ── ① 启动清理 ── */
t.ok('server 启动时调 dropAlreadyLanded', /dropAlreadyLanded\(\(sid\) =>/.test(srv));
t.ok('inbox.mjs 导出 dropAlreadyLanded', /export function dropAlreadyLanded/.test(inbox));
t.ok('server 从 inbox.mjs 引进来了', /dropAlreadyLanded[^;]*from '\.\/inbox\.mjs'/.test(srv));
t.ok('按时间清的 purgeStale 仍然保留（两道一起）', /purgeStaleInbox\(30 \* 60 \* 1000\)/.test(srv));

/* ── ② agent 步骤边界检查 ── */
t.ok('agent 在投递前检查插话是否已落盘', /if \(isSteerAlreadyLanded\(messages, it\b/.test(agent));

/* ── ③ 真跑启动清理 ── */
{
  const dataDir = fs.mkdtempSync(join(tmpdir(), 'xy-inbox-restart-'));
  process.env.MINI_AGENT_DATA = dataDir;
  try {
    const { dropAlreadyLanded, peekInbox } = await import('../src/inbox.mjs');
    const sid = 'restart-dedup';
    const at = Date.now() - 30000;
    const owner = { who: '身份甲', whoId: 'a' };
    const text = '插一句：用红色';
    const landed = { text, at, ...owner };
    const newer = { text, at: at + 2000, ...owner };
    const otherIdentity = { text, at, who: '身份乙', whoId: 'b' };
    const farApart = { text, at: at + 15000, ...owner };
    const anotherText = { text: '插一句：用白色', at, ...owner };
    const msgs = [
      { role: 'user', content: text, at, _steer: true, _who: owner.who, _whoId: owner.whoId },
      { role: 'assistant', content: '好，改成红色', at: at + 1000 },
    ];
    const inboxDir = join(dataDir, '.state', 'inbox');
    fs.mkdirSync(inboxDir, { recursive: true });
    const inboxFile = join(inboxDir, sid + '.json');
    fs.writeFileSync(inboxFile, JSON.stringify({ sessionId: sid, steps: [landed, newer, otherIdentity, farApart, anotherText], turns: [] }));

    const stats = dropAlreadyLanded((id) => id === sid ? msgs : []);
    const retained = JSON.parse(fs.readFileSync(inboxFile, 'utf8')).steps;
    t.ok('已落盘副本跨过 assistant 回复后仍被清理', !retained.some((item) => item.at === at && item.whoId === 'a' && item.text === text));
    t.ok('两秒内同身份同文的新插话保留', retained.some((item) => item.at === newer.at && item.whoId === newer.whoId && item.text === text));
    t.ok('同毫秒不同身份的同文插话保留', retained.some((item) => item.at === at && item.whoId === 'b' && item.text === text));
    t.ok('时间相差较远的同文插话与未落盘新文本保留', retained.some((item) => item.at === farApart.at && item.text === text)
      && retained.some((item) => item.text === anotherText.text));
    t.ok('只清掉一个副本，并同步磁盘和内存', stats.dropped === 1 && stats.kept === 4
      && JSON.stringify(peekInbox(sid).steps) === JSON.stringify(retained));

    const identitySid = 'restart-dedup-identities';
    const identityFile = join(inboxDir, identitySid + '.json');
    const nextIdentity = { ...otherIdentity, at: at + 1 };
    fs.writeFileSync(identityFile, JSON.stringify({ sessionId: identitySid, steps: [landed, nextIdentity], turns: [] }));
    const identityStats = dropAlreadyLanded((id) => id === identitySid ? msgs : []);
    const identityRetained = JSON.parse(fs.readFileSync(identityFile, 'utf8')).steps;
    t.ok('甲乙相差一毫秒发出同文时只清理已落盘的甲，乙保留', identityStats.dropped === 1 && identityStats.kept === 1
      && JSON.stringify(identityRetained) === JSON.stringify([nextIdentity]));

    const idSid = 'restart-dedup-ids';
    const idFile = join(inboxDir, idSid + '.json');
    const landedWithId = { ...landed, _inboxId: '9681ec4e-6972-4332-a4f5-d17be307a324' };
    const nextWithId = { ...landed, _inboxId: '58558b89-ee53-4003-b2f2-79435b00dd55' };
    fs.writeFileSync(idFile, JSON.stringify({ sessionId: idSid, steps: [landedWithId, nextWithId], turns: [] }));
    const idHistory = [{ ...msgs[0], _inboxId: landedWithId._inboxId }, msgs[1]];
    const idStats = dropAlreadyLanded((id) => id === idSid ? idHistory : []);
    const idRetained = fs.existsSync(idFile) ? JSON.parse(fs.readFileSync(idFile, 'utf8')).steps : [];
    t.ok('同 ID 的残留副本被清理', idStats.dropped === 1
      && !idRetained.some((item) => item._inboxId === landedWithId._inboxId));
    t.ok('同身份同毫秒同文的新 ID 保留', idStats.kept === 1
      && JSON.stringify(idRetained) === JSON.stringify([nextWithId]));
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

/* ── ④ 同一个 worker 只报一次（真凶：worker 汇报刷屏） ──
 *
 * 实盘：一个会话的信箱里 6 条，两两成对 ——
 *   #1「美术角色」被手动停下了 / #1「美术角色」程序重启过
 *   #2、#3 同款
 * 因为 stopWorker 和 reapStalledWorker 两条独立的路都给同一个 worker 发通知。
 * 修法：塞新通知前先把同一 worker 还没被取走的旧通知删掉（dropWorkerNote）。
 */
t.ok('inbox.mjs 导出 dropWorkerNote', /export function dropWorkerNote/.test(inbox));
t.ok('team.mjs 引进 dropWorkerNote', /dropWorkerNote/.test(team) && /from '\.\/inbox\.mjs'/.test(team));
t.ok('notifyWorkerInterrupted 先清旧通知再发',
  /function notifyWorkerInterrupted[\s\S]{0,1200}?dropWorkerNote\(/.test(team));
t.ok('只删带 _sysNote 的（主人说的话不碰）',
  /_sysNote === true && x\.text\.includes\(key\)/.test(inbox));

t.done();
