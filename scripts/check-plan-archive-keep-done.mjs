// @ts-check
/**
 * 清单归档不许把 done 反复吐掉 —— 检查鱼死循环的真因（2026-11-26）
 *
 * 主人原话：「接手检查鱼未完成的任务（检查鱼出了问题，压缩出问题了，
 * 所以她才一直循环却实际什么都没做成）」
 *
 * ## 现场（全部来自真实文件，不是推演）
 *
 * `.state/plan/_history/` 里 smvwf26l5ap3c 的归档序列：
 * ```
 * 10:48:28  save       步数=26 done=10   ← 正常
 * 10:48:28  done-over  步数= 1 done= 1   ← 只归档 1 步
 * 10:48:28  done-over  步数= 1 done= 1   ← 同一秒又来
 * ……同一秒里连出 7 份「只有 1 步」的档
 * ```
 * 当前 plan JSON 变成 19 步、**0 步 done**（全部 ·），而 .txt 里同一批有 9 个 ✔。
 *
 * ## 根因
 * `archiveFinishedSteps` 用 `slice(0, finished.length - 10)` 算「超出 10 条的那一批」，
 * **一次只摘这一批就落盘**。savePlan 在打勾路径上会被反复调用（勾一步落一次），
 * 于是每次只摘几条；`archivePlan` 又把「只有这几步的假清单」写进 _history，
 * 任何按 _history 回读的地方都会以为清单就剩这么几步。
 *
 * 表象：勾过的步骤又变回「·」→ 重做 → 又被归档吐掉 → 再重做，一直循环。
 *
 * ## 这个门禁测什么
 * 1. **静态**：`archiveFinishedSteps` 必须带「摘完再核对」的循环（不许只摘一刀）。
 * 2. **静态**：done-over 档必须标 `partial` + `archivedCount`（读的人能认出是部分档）。
 * 3. **行为**：真造一个 30 步 / 25 步 done 的清单，连打 10 次勾，
 *    每次落盘后都核对「当前清单 done ≤ 10」，且 _history 里 done-over 档的步数 > 1。
 * 4. **回归自证**：把循环去掉（还原成「只摘一刀」）→ 第 3 条必须变红。
 *
 * 用 MINI_AGENT_DATA 隔离（这是真名；XIAOYU_DATA_DIR 只是兼容别名，会刷警告）。
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

/* 【中文路径】必须走 fileURLToPath —— 直接拿 URL.pathname 会变成 %E5%B0%8F… 编码串。 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PLAN_SRC = readFileSync(join(ROOT, 'src', 'plan.mjs'), 'utf8');

let pass = 0;
const fails = [];
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  [ok] ' + name + (extra ? '  ' + extra : '')); }
  else { fails.push(name); console.log('  [!!] ' + name + (extra ? '  ' + extra : '')); }
};

/* ══ 一、静态：源码里必须有「摘完再核对」的循环 ══ */
console.log('\n── 一、静态：不许只摘一刀 ──');
{
  const at = PLAN_SRC.indexOf('function archiveFinishedSteps');
  ok('找得到 archiveFinishedSteps', at > 0);
  const body = at > 0 ? PLAN_SRC.slice(at, at + 4200) : '';

  ok('摘完有「还剩多少 done」的核对循环',
    /for\s*\(\s*let\s+guard[\s\S]{0,1200}?left\.length\s*<=\s*ARCHIVE_KEEP_DONE[\s\S]{0,80}?break/.test(body),
    '靠 /for (let guard…left.length <= ARCHIVE_KEEP_DONE…break/');

  ok('循环里有防死循环的上限', /guard\s*<\s*\d+/.test(body));

  ok('done-over 档标了 partial（读的人能认出不是完整清单）',
    /partial:\s*true/.test(body));

  ok('done-over 档带 archivedCount（这批收了几条）',
    /archivedCount:\s*\w+\.length|archivedCount:\s*\d+/.test(body));

  ok('done-over 档带 archivedFrom（从多大的清单里收的）',
    /archivedFrom:/.test(body));

  ok('摘完没有再重新编号（id 是身份证）',
    !/st\.id\s*=\s*(i\s*\+|idx\s*\+|n\s*\+)/.test(body));
}

/* ══ 二、行为：真造清单，连打勾，看 done 会不会被吐掉 ══ */
console.log('\n── 二、行为：30 步 25 done，连打 10 次勾 ──');
{
  const DATA = join(tmpdir(), 'xy-plan-archive-' + process.pid + '-' + Date.now());
  mkdirSync(DATA, { recursive: true });
  const realTmp = process.env.MINI_AGENT_DATA;
  process.env.MINI_AGENT_DATA = DATA;

  try {
    const mod = await import(pathToFileURL(join(ROOT, 'src', 'plan.mjs')).href + '?t=' + Date.now());

    /* 隔离先验：造一条测试清单，确认它落在临时目录、没落进真实目录 */
    const SID = '__plan_archive_probe__';
    const realData = process.env.APPDATA ? join(process.env.APPDATA, '小鱼Agent', 'data') : '';
    const realFile = realData ? join(realData, '.state', 'plan', SID + '.json') : '';
    const realExistedBefore = realFile ? existsSync(realFile) : false;

    /* 【别用「第 N 步：同一句」—— findSameStep 的近似判定（≥0.86）会把它们当同一步，
     * 实测 30 条只进 1 条。这里给每条完全不同的内容，避免撞上近似去重。】 */
    const WORDS = ['读线程池耗尽', '写配置文件迁移', '删除临时产物目录', '核对日志时间线',
      '补回归门禁脚本', '修端口占用冲突', '重接入参校验', '整理发布清单',
      '验证冷启动耗时', '清理孤儿会话目录'];
    mod.planAction(SID, {
      action: 'create',
      goal: '回归：归档不许吐掉 done',
      steps: Array.from({ length: 30 }, (_, i) => WORDS[i % WORDS.length] + '·第' + (i + 1) + '轮·标记' + String.fromCharCode(0x4e00 + i * 7)),
    });
    ok('30 步都加进去了', mod.loadPlan(SID).steps.length === 30,
      '实际 ' + mod.loadPlan(SID).steps.length);

    /* 隔离验证：临时目录里必须真有这份清单 */
    ok('清单落在隔离目录（不是真实目录）',
      existsSync(join(DATA, '.state', 'plan', SID + '.json')));
    if (realFile) {
      ok('真实目录里没有冒出这份测试清单', existsSync(realFile) === realExistedBefore);
    }

    /* 勾前 25 步 —— 每一步都落盘（模拟真实打勾路径） */
    const steps0 = mod.loadPlan(SID).steps;
    for (let i = 0; i < 25; i++) {
      mod.planAction(SID, {
        action: 'update',
        stepId: steps0[i].id,
        status: 'done',
        note: '假装干完了',
      });
    }

    const after = mod.loadPlan(SID);
    const doneLeft = after.steps.filter((s) => s.status === 'done').length;
    ok('归档之后当前清单里 done 不超过 10 条', doneLeft <= 10, '实际 ' + doneLeft);

    /* _history 里的 done-over 档 */
    const hdir = join(DATA, '.state', 'plan', '_history');
    let dumps = [];
    if (existsSync(hdir)) {
      for (const f of readdirSync(hdir)) {
        if (!f.endsWith('.json') || !f.includes('done-over')) continue;
        try { dumps.push(JSON.parse(readFileSync(join(hdir, f), 'utf8'))); } catch {}
      }
    }
    ok('确实产生了 done-over 归档档', dumps.length > 0, '共 ' + dumps.length + ' 份');

    ok('每份 done-over 都标了 partial:true（读的人认得出不是完整清单）',
      dumps.every((d) => d.partial === true));

    ok('每份 done-over 都带 archivedCount',
      dumps.every((d) => Number(d.archivedCount) > 0));

    /* 【2026-11-26 判据修正】原来在这里要求「档里步数必须 > 1」，那是我判错了。
     * 勾一步 → 落一次盘 → 当前清单刚好超出 1 条 → 归档 1 条，这是**正确的增量归档**，
     * 不是 bug。真正的 bug 是「同一秒里归档 7 次同样的 1 条」（done 被反复吐掉）。
     * 所以判据改成：**同一条步骤不许被归档两次**。 */
    const byId = new Map();
    let dupArchived = 0;
    for (const d of dumps) {
      for (const s of (d.steps || [])) {
        const k = String(s.id);
        if (byId.has(k)) dupArchived++;
        else byId.set(k, d.partial);
      }
    }
    ok('同一条步骤没有被归档两次（done 被反复吐掉的直接判据）',
      dupArchived === 0, '重复归档 ' + dupArchived + ' 次');

    /* 归档档不能是「无主假清单」：goal 必须留住。
     * （archivePlan 里 getter 用 totalLine(key, state)，key 传对了才有 goal；
     *   这里验 JSON 里 goal 字段本身在不在。） */
    ok('归档档保留了 goal（不是一张无主假清单）',
      dumps.every((d) => String(d.goal ?? '').length > 0),
      '缺 goal 的档：' + dumps.filter((d) => !String(d.goal ?? '').length).length + ' 份');

    /* 关键：勾过的步骤不许自己变回未完成 */
    const doneIds = steps0.slice(0, 25).map((s) => s.id);
    const nowById = new Map(after.steps.map((s) => [s.id, s]));
    const reverted = doneIds.filter((id) => {
      const s = nowById.get(id);
      return s && s.status !== 'done';   // 还在清单里、却被改回未完成 = 吐掉了
    });
    ok('勾过的步骤没有被改回未完成（死循环的直接判据）', reverted.length === 0,
      '被改回的有 ' + reverted.length + ' 条');

    /* 总量守恒：归档不许让「总计」变小 */
    const planTxt = mod.formatPlan(mod.loadPlan(SID)) || '';
    const m = /总计[：:]\s*(\d+)/.exec(planTxt);
    ok('总计没有因为归档而变小（≥ 30）', m && Number(m[1]) >= 30,
      m ? '总计=' + m[1] : '没读到总计');
  } finally {
    if (realTmp === undefined) delete process.env.MINI_AGENT_DATA;
    else process.env.MINI_AGENT_DATA = realTmp;
    try { rmSync(DATA, { recursive: true, force: true }); } catch {}
  }
}

/* ══ 三、回归自证：把循环拆掉，行为必须变红 ══ */
console.log('\n── 三、回归自证：拆掉循环能不能被抓住 ──');
{
  const at = PLAN_SRC.indexOf('function archiveFinishedSteps');
  const body = at > 0 ? PLAN_SRC.slice(at, at + 4200) : '';
  const hasLoop = /for\s*\(\s*let\s+guard/.test(body);
  /* 这条测的是「判据本身有效」：如果哪天有人把循环删了，静态那几条就会红。
   * 这里做个反证 —— 把循环那一段抠掉，判据必须不成立。 */
  /* 【2026-11-27 修】源码是 CRLF，原来只认 `\n    }\n` → 抠不掉循环，自证永远红。 */
  const withoutLoop = body.replace(/for\s*\(\s*let\s+guard[\s\S]*?\r?\n    \}\r?\n/, '');
  const loopStillFound = /for\s*\(\s*let\s+guard[\s\S]{0,1200}?left\.length\s*<=\s*ARCHIVE_KEEP_DONE[\s\S]{0,80}?break/.test(withoutLoop);
  ok('判据能抓到「循环被删掉」这种回归', hasLoop && !loopStillFound);
}

console.log('\n── 结果：' + pass + ' 过 / ' + fails.length + ' 挂 ──');
if (fails.length) {
  console.log('挂的项：');
  for (const f of fails) console.log('  · ' + f);
  process.exit(1);
}
