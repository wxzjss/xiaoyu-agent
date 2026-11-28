#!/usr/bin/env node
/**
 * 群聊的上下文里到底有什么。
 *
 * 【为什么单开这一条】
 *
 * `buildCardMessages`（group.mjs）跟主路 `contextMessage`（agent.mjs）是**两套拼装**。
 * 主路那套有 8 个门禁守着，群聊这条一条都没有 —— 于是它静默地缺了七样东西：
 * 长期记忆本、会话记忆本子、当前时间、压缩铁律、项目说明、清单进度、电量。
 *
 * 实测（修前）：群聊发出去 8349 字，记忆本 / 时间 / 压缩铁律**三项全无**。
 * 后果是群聊里的她完全不记得跟主人积累过什么，只会瞪最近 16 条记录现编。
 *
 * 【判据怎么定：不是「三样都有」就完事】
 *
 * ① 必须有：记忆本 / 时间 / 压缩铁律
 * ② 必须没有：清单进度 / 电量 —— 群聊只说一句话不干活，塞这些只有反作用
 *    （这条是**反向断言**，防以后有人「顺手把 contextMessage 整段搬过来」）
 * ③ 记忆本必须走预算闸：造 99KB 的本子，注入段不许超过 4600 字
 *    （群聊每说一句付一次钱，speaker 还串行，不加闸就是账单炸弹）
 * ④ 三条断言都要真跑 `buildCardMessages`，不许查源码字面 ——
 *    「文件里出现过 【我的记忆本】」这种断言，删掉调用照样绿。
 *
 * 【隔离】必须用真名 MINI_AGENT_DATA（写成 XIAOYU_DATA_DIR 会静默落到真实目录，
 * 这条坑在计划书第 12 轮记过）。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/* 【必须用 fileURLToPath，不许手搓 new URL().pathname】
 * 仓库路径里有中文（D:\小鱼Agent），pathname 会把中文编码成 %E5%B0%8F… 直接 ENOENT。
 * 其它门禁都是 fileURLToPath，照抄它。 */
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

let pass = 0; let fail = 0; const bad = [];
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log('  ✓ ' + name + (detail ? '  （' + detail + '）' : '')); }
  else { fail++; bad.push(name + (detail ? ' —— ' + detail : '')); console.log('  ✗ ' + name + (detail ? '  —— ' + detail : '')); }
}
function note(s) { console.log('    · ' + s); }

/* ── 隔离 ── */
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-grpctx-'));
process.env.MINI_AGENT_DATA = DIR;

/* 【必须先验隔离生效】计划书第 8 条：任何落盘的门禁，第一件事是证明它没写真实目录 */
{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'config.mjs'), 'utf8');
  ok('隔离用的是真名 MINI_AGENT_DATA',
    src.includes('MINI_AGENT_DATA'),
    'config.mjs 里能查到这个名字');
}

const group = await import(pathToFileURL(path.join(ROOT, 'src', 'group.mjs')).href);

const AGENT = { id: 'gate-a1', name: '小红', persona: '你叫小红，话少。' };
const MSGS = [
  { role: 'user', content: '大家好，今天干点什么' },
  { role: 'assistant', content: '在的' },
];
const build = (sid = 'gate-grp') => group.buildCardMessages({
  agent: AGENT, messages: MSGS, sessionId: sid, mainName: '小鱼',
});
const flat = (arr) => arr.map((m) => String(m.content || '')).join('\n');

console.log('\n一、群聊必须带上「记忆 / 钟点 / 别泄压」');
{
  /**
   * 【前提先立：空本子时本来就不该有记忆段】
   *
   * 第一版这里直接断言「有记忆本」，跑出来是红的 —— 可那不是 bug：
   * 隔离目录里本子是空的，`composeMemory` 返回空串，注入模块正确地没写这一段。
   * 拿空数据测「有没有内容」是假断言（MEMORY 第 18 条同款：断言要盯真正的危害）。
   *
   * 真危害只有一个：**本子里有东西的时候，群聊里看不到**。
   * 所以先把本子写点内容，再断言。
   */
  const memFile = path.join(DIR, '.state', 'my-memory.md');
  fs.mkdirSync(path.dirname(memFile), { recursive: true });
  fs.writeFileSync(memFile, [
    '# 我的记忆',
    '',
    '## 用户约束/偏好',
    '- 主人不喜欢空话（GATEPROBE1）',
    '',
    '## 关键事实',
    '- 她的回归要逐条跑（GATEPROBE2）',
  ].join('\n'), 'utf8');

  const out = build();
  const t = flat(out);
  note('群聊总字数：' + t.length + '（' + out.length + ' 条消息）');

  ok('① 本子里有内容时，群聊必须带上长期记忆本', t.includes('【我的记忆本】'),
    t.includes('【我的记忆本】') ? '' : '她只瞪最近 16 条记录现编');
  /* 内容也要真的到 —— 不能只有一个横幅 */
  ok('①b 记忆本正文真的到了（不是空横幅）',
    t.includes('GATEPROBE1') || t.includes('GATEPROBE2'),
    t.includes('GATEPROBE1') ? '命中 GATEPROBE1' : (t.includes('GATEPROBE2') ? '命中 GATEPROBE2' : '一条都没有'));
  ok('② 有当前时间（群里说「刚才 / 昨天」要用）', /【现在】\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(t),
    (t.match(/【现在】[^\n]*/) || [''])[0]);
  ok('③ 有压缩铁律（不然她在群里说「我压一下」）', t.includes('【压缩不许出声】'));

  /* 记忆本的横幅必须带「这不是这次…」的定性 —— 否则她会把本子当成别人发的资料。
   【别钉死「聊天」两个字】memoryText() 的横幅写的是「这是**对话**的内容」，
   钉死某一版文案就是钉字面量（MEMORY 第 18 条同款），文案换个说法就假红。
   要守的是**语义**：有【我的记忆本】标题 + 有一句「不是这次…」的定性。 */
  const bannerOk = t.includes('【我的记忆本】') && /不是这次[^\n]{0,6}的内容/.test(t);
  ok('④ 记忆本横幅说清「不是这次的」', bannerOk,
    bannerOk ? '' : '没有这句定性，她会把记忆当成群里的聊天记录去接');
}

console.log('\n二、不该有的：群聊不干活，塞这些只有反作用');
{
  const t = flat(build());
  ok('⑤ 没有清单进度（群聊只说一句话，不办事）', !t.includes('【正在办】'),
    t.includes('【正在办】') ? '有人把 contextMessage 整段搬过来了' : '');
  ok('⑥ 没有电量（跟群里说话无关）', !t.includes('本机的电量') && !t.includes('这个设备的电量'));
  ok('⑦ 没有项目说明（群聊没有文件上下文）', !t.includes('【项目说明'));
}

console.log('\n二·补、长期记忆关掉时：本子照给，但必须说清「只能看不能写」');
/**
 * 【这一条守的是我自己刚犯的错】
 *
 * 群聊补记忆时，第一版我在 group.mjs 里自己拼横幅（`composeMemory(4000)` + 一句话）。
 * 结果：主人关掉长期记忆后，群聊照样把本子塞进去，**而且不提"现在不能写"** ——
 * 她只会在群里一遍遍试 memory_add，试一次拒一次，莫名其妙。
 *
 * 根因就是「同一件事两条实现」：`memoryText()` 里有这段 off 警告，我自造的那份没有。
 * 现在群聊走 `memoryText(null, 4000)`，这段警告跟着来了。这条断言钉住它不许丢。
 */
{
  const cfgDir = path.join(DIR, '.state');
  const cfgFile = path.join(cfgDir, 'features.json');
  fs.mkdirSync(cfgDir, { recursive: true });
  /* 关掉全局长期记忆 */
  fs.writeFileSync(cfgFile, JSON.stringify({ memory: false }), 'utf8');

  const t = flat(build('gate-grp-off'));
  const offWarned = /长期记忆(现在)?是\*\*关着\*\*|只能看/.test(t);
  ok('⑭ 关掉长期记忆时，群聊里也要说清「只能看不能写」', offWarned,
    offWarned ? '' : '她会以为能写，在群里反复试 memory_add 然后一直被拒');
  ok('⑮ 关掉时本子照样给（不是一关了之，是只读）', t.includes('【我的记忆本】'),
    '关掉≠消失，主人要的是"还能翻，只是不许添"');

  /* 恢复开 */
  fs.writeFileSync(cfgFile, JSON.stringify({ memory: true }), 'utf8');
}

console.log('\n三、记忆本必须走预算闸（群聊每句都付钱）');
{
  /**
   * 【样本必须是**真实结构**，否则测不到写盘】
   *
   * 第一版我造的样本是 `# 我的记忆` + `## 用户约束` + 600 行裸 `- 事实N`。
   * 那一坨 `parseMemory` 根本认不出来（它认的是 `# 固定记忆` / `# 滚动摘要`
   * 这两个**精确标题**，裸的 `## 用户约束` 不算），于是：
   *   · 全部内容落在"认不出的前导区"，压根不参与滚动淘汰
   *   · 于是**一个字节都不会被挤出去、也就不会写盘**
   *   · 断言 ⑨b「本子没变」恒成立 —— **假绿**（MEMORY 第 20 条：样本没触发分支）
   *
   * 反向验证抓到了：把 `write:false` 去掉，⑨b 居然还是绿的。
   * 现在改成按产品真实格式造：`# 固定记忆` + `# 滚动摘要` + 200 条 `- R0001 [时间] 摘要：…`。
   */
  const memFile = path.join(DIR, '.state', 'my-memory.md');
  fs.mkdirSync(path.dirname(memFile), { recursive: true });
  const real = [
    '# 我的记忆',
    '',
    '# 固定记忆（永久保留，定期合并去重）',
    '',
    '## 用户约束/偏好',
    '- 主人不喜欢空话',
    '',
    '# 滚动摘要（最多 80 条，满了最旧的滚出去归档）',
    '',
  ];
  /**
   * 【每条都要够长，否则预算压根不超】
   *
   * 第二版我还栽了一次：200 条每条 40 来字，注入只取最近 `INJECT_ROLL=22` 条
   * （`injectFrom = roll.length - 22`），22 × 40 ≈ 900 字 —— **远低于 4000 预算**，
   * 压根没触发 `while (text.length > budget)` 那个挤出循环，
   * 于是"没写盘"是真的，但**不是因为代码对，是因为压根没走到那段**。又一个假绿。
   *
   * 判据：得让**被注入的那 22 条自身**就把 4000 撑爆。
   * 每条 260 字上下 → 22 × 260 ≈ 5700 > 4000 ✓
   * （正文用不同编号拼，保证每条都不同 —— 相同内容会被当成重复而没意义）
   */
  const FILLER = '这条摘要故意写得很长很长，为的是让被注入的那二十二条自身就超出四千字预算，'
    + '这样 composeMemory 才会真的走进挤出循环、才会真的想写盘，断言才有分辨能力。'
    + '光这一句不够，还得再堆一段：记忆本这种东西写起来往往就是一大串流水账，'
    + '今天改了什么、为什么改、当时是怎么判断的、后来发现哪里想错了，'
    + '每一笔都得留够上下文，否则过几天自己回头看只剩一个标题、完全想不起来结论。'
    + '所以真实的本子里每一条都不短，样本也得照着真实长度来造，'
    + '否则测出来的"预算闸生效"只是样本太小的错觉。';
  for (let i = 1; i <= 200; i++) {
    const n = 'R' + String(i).padStart(4, '0');
    real.push(`- ${n} [2026-11-2${i % 9} 10:00] 摘要：这是第 ${i} 条真实格式的滚动摘要。${FILLER}`);
  }
  real.push('', '# 最近详细区（最近 5 轮写细一点，不占上面的名额）', '', '# 归档索引', '');
  fs.writeFileSync(memFile, real.join('\n'), 'utf8');

  const sizeBefore = fs.statSync(memFile).size;
  const rollBefore = (fs.readFileSync(memFile, 'utf8').match(/^- R\d{4} /gm) || []).length;
  note('造的样本：' + sizeBefore + ' 字节 / 滚动 ' + rollBefore + ' 条（真实结构）');

  const out = build('gate-grp'); // 同一个会话，确保读的是同一本
  const seg = out.find((m) => String(m.content || '').includes('【我的记忆本】'));
  const segLen = seg ? String(seg.content).length : 0;
  note('注入的记忆段：' + segLen + ' 字');

  ok('⑧ 巨型本子也不许整份注入（< 4600 字）', segLen > 0 && segLen < 4600,
    segLen >= 4600 ? '注入了 ' + segLen + ' 字，预算闸没生效 —— 群聊账单会炸' : segLen + ' 字');
  ok('⑨ 但也不许压成空（要真的给到内容）', segLen > 1000,
    segLen <= 1000 ? '只给了 ' + segLen + ' 字，等于没给' : segLen + ' 字');

  /* ★★ 本轮最重要的那条断言：取记忆这个动作不许改本子 ★★ */
  const sizeAfter = fs.statSync(memFile).size;
  const rollAfter = (fs.readFileSync(memFile, 'utf8').match(/^- R\d{4} /gm) || []).length;
  note('本子：' + sizeBefore + ' 字节/' + rollBefore + ' 条 → ' + sizeAfter + ' 字节/' + rollAfter + ' 条');
  ok('⑨b ★★群聊取记忆不许改本子（一个字节都不许动）',
    sizeAfter === sizeBefore && rollAfter === rollBefore,
    (sizeAfter !== sizeBefore || rollAfter !== rollBefore)
      ? '本子从 ' + sizeBefore + ' 字节/' + rollBefore + ' 条 被改成 '
        + sizeAfter + ' 字节/' + rollAfter + ' 条'
      : '');

  const totalWithBig = flat(out).length;
  note('巨型本子下的群聊总字数：' + totalWithBig);
  ok('⑩ 总长仍然可控（< 14000 字）', totalWithBig < 14000, totalWithBig + ' 字');
}

console.log('\n四、顺序：extras 要贴在 system 之后、聊天记录之前');
{
  const out = build();
  const sysAt = out.findIndex((m) => m.role === 'system');
  const extrasAt = out.findIndex((m) => String(m.content || '').includes('【我的记忆本】'));
  const firstChatAt = out.findIndex((m) => String(m.content || '').startsWith('主人：'));
  note('system 在 ' + sysAt + ' / extras 在 ' + extrasAt + ' / 第一条聊天在 ' + firstChatAt);
  ok('⑪ extras 排在 system 之后', extrasAt > sysAt, extrasAt + ' > ' + sysAt);
  ok('⑫ extras 排在聊天记录之前（记录才是这一轮要读完的）',
    firstChatAt < 0 || extrasAt < firstChatAt,
    'extras ' + extrasAt + ' / 聊天 ' + firstChatAt);
}

console.log('\n五、真实数据目录必须毫发无伤');
{
  /* 这个门禁全程只在 tmp 里造数据；再核一次真实目录没被碰 */
  const realState = path.join(process.env.APPDATA || '', '小鱼Agent', 'data', '.state', 'my-memory.md');
  if (fs.existsSync(realState)) {
    const st = fs.statSync(realState);
    ok('⑬ 真实 my-memory.md 还在（没被隔离失败清掉）', st.size > 0, st.size + ' 字节');
  } else {
    ok('⑬ 真实 my-memory.md 不存在（这台机器没配过，跳过）', true);
  }
}

console.log('\n' + '─'.repeat(50));
if (fail) { console.log('不通过 ' + fail + ' 项：'); bad.forEach((b) => console.log('  · ' + b)); }
console.log('群聊上下文：' + pass + ' 过 / ' + fail + ' 挂');

try { fs.rmSync(DIR, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);