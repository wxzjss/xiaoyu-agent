// 【1.1.75 门禁】手机版三件套守门（电脑版同款移植）
//   ① ToolLoop 重复守卫：单本账 rgCalls + 三规则（同参近似/同指纹/失败near）+ rgNoteResult 记账
//      + 被拦合成 BLOCKED 结果 + 被拦不记账；旧只读催动手保留且不被三规则替换掉
//   ② 话少开关：K_TALKLESS 存、startTurn 拼 TALKLESS_RULE、设置页开关同排自动朗读
//   ③ 压缩修复：条数+字符双触发、主人原话 300 整句、小鱼长回复头尾拼接、不足keep压一半
import { readFileSync } from 'node:fs';

const RD = (p) => readFileSync(p, 'utf8');
const loop = RD('mobile/app/src/main/java/com/xiaoyu/agent/mobile/net/ToolLoop.java');
const act = RD('mobile/app/src/main/java/com/xiaoyu/agent/mobile/LocalChatActivity.java');

let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('FAIL  ' + name); } };

console.log('== ① ToolLoop 三规则 ==');
ok('账本字段 rgCalls 在', loop.includes('private final java.util.List<RgCall> rgCalls'));
ok('常量与电脑版同值(2/3/0.86/40)', loop.includes('RG_SAME_KEY_LIMIT = 2') && loop.includes('RG_SAME_FP_STREAK = 3')
  && loop.includes('RG_NEAR_RATIO = 0.86') && loop.includes('RG_TRAJ_MAX = 40'));
ok('规则一同参 key 判定在', /if \(sameKey >= RG_SAME_KEY_LIMIT\)/.test(loop) && loop.includes('期间没有任何状态变更'));
ok('规则一写类分支在', loop.includes('同一目标、同一内容反复写'));
ok('规则二同指纹判定在', loop.includes('traj.size() >= RG_SAME_FP_STREAK') && loop.includes('c.stateSeq != rgStateSeq'));
ok('规则三失败近似在', loop.includes('与上次参数相似度') && loop.includes('别再磨了'));
ok('记账口 rgNoteResult 在且真跑才调', loop.includes('private void rgNoteResult(')
  && /rgNoteResult\(name, rawArgs, result, !rgIsFailure\(result\)\)/.test(loop));
ok('被拦合成 BLOCKED 且 continue', loop.includes('Tool call blocked by PreToolUse hook: ')
  && /if \(rgBlock != null\) \{[\s\S]{0,900}continue;/.test(loop));
ok('被拦不记账（continue 在记账之前）', loop.indexOf('rgCheckBefore(name, rawArgs)') < loop.indexOf('rgNoteResult(name, rawArgs'));
ok('只读催动手保留（READ_ONLY_NUDGE_ROUNDS）', loop.includes('READ_ONLY_NUDGE_ROUNDS = 5') && loop.includes('只在读文件/查资料'));
ok('写类集合含 write/move/delete/run_command', loop.includes('"write_file"') && loop.includes('"move_file"')
  && loop.includes('"delete_file"') && loop.includes('"run_command"'));
ok('指纹 sha256 前16hex 在', loop.includes('MessageDigest.getInstance("SHA-256")') && loop.includes('i < 8'));

console.log('== ② 话少模式 ==');
ok('K_TALKLESS 键在', act.includes('private static final String K_TALKLESS = "talkLess";'));
ok('TALKLESS_RULE 在（少播报只报结果）', act.includes('【话少模式】') && act.includes('做完只汇报结果'));
ok('startTurn 开关拼（默认关+contains防重复）',
  act.includes('if (sp.getBoolean(K_TALKLESS, false) && !sys.contains("【话少模式】"))'));
ok('设置页开关在（和自动朗读同函数）', act.includes('"话少模式（干活少播报、只报结果）"')
  && act.includes('putBoolean(K_TALKLESS, checked)'));

console.log('== ③ 压缩修复 ==');
ok('字符量第二触发常量在', act.includes('COMPACT_CHARS_LIMIT = 12000'));
ok('双触发判据在', act.includes('boolean byCount = uncompressed > COMPACT_LIMIT;') && act.includes('boolean byChars = false;'));
ok('不足keep改压一半在', act.includes('cut = s.digestCount + Math.max(1, uncompressed / 2);'));
ok('主人原话300整句在', act.includes('DIGEST_USER_CHARS = 300') && act.includes('isUser ? "主人：" : "小鱼："'));
ok('小鱼长回复头尾拼接在', act.includes('…（中略）…') && act.includes('t.substring(t.length() - half)'));
ok('老判据未删（COMPACT_KEEP/trimDigest）', act.includes('COMPACT_KEEP = 24') && act.includes('private static String trimDigest('));

console.log(`\n结果: ${pass} 过 / ${fail} 败`);
process.exit(fail > 0 ? 1 : 0);
