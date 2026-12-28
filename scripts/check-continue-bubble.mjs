// 【1.1.74 门禁】截图症状守门：「继续」乐观气泡轮末不消失、F5 才清
//   根因（实查 src-ui/store.js dropLandedPending）：时间对账只认 ①同文落盘 ②更晚的主人话；
//   压缩把历史整体重排后「继续」被挤出同文窗口、也没有更晚的主人话——两条都够不着它。
//   判定边界（不误吞刚发出的气泡）：live 已结束（running===false/done）且历史尾部主人的话
//   之后确有 assistant 正文、且入账超过 3 秒，才收（她答完=这轮真结束了）。
//   静态核对：兜底块三条件俱在、settleScreenPending 是唯一入口、dropPendingForScreen 仍导出。
import { readFileSync } from 'node:fs';
const store = readFileSync('src-ui/store.js', 'utf8');

let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('FAIL  ' + name); } };

console.log('== ① 轮末兜底收账块 ==');
ok('标记在（截图实锤注释）', store.includes('1.1.74·截图实锤'));
ok('判据含 live 已结束', /turnEnded = !lv \|\| lv\.running === false \|\| lv\.done === true/.test(store));
ok('判据含主人的话之后有正文（跳过系统注）',
  store.includes("t.role === 'assistant' && !t.sysNote"));
ok('判据含入账超 3 秒（防误吞刚发的）', /Date\.now\(\) - \(Number\(p\.createdAt\) \|\| 0\) > 3000/.test(store));
ok('命中即收（return false）', /if \(_hasReply && Date\.now\(\) - \(Number\(p\.createdAt\) \|\| 0\) > 3000\) return false/.test(store));

console.log('== ② 接线仍在 ==');
ok('settleScreenPending 仍被多处调用（>=3）',
  (store.match(/settleScreenPending\(st\.turns\)/g) || []).length >= 3);
ok('dropPendingForScreen 导出仍在', /export function dropPendingForScreen\(\)/.test(store));
ok('dropLandedPending 原判据未删（①②）',
  store.includes('if (tt && (tt === n') && store.includes('tts >= createdAt + TS_SLACK'));

console.log(`\n结果: ${pass} 过 / ${fail} 败`);
process.exit(fail > 0 ? 1 : 0);
