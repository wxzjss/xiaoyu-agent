#!/usr/bin/env node
/**
 * 【P1-8 门禁】「变通能力」这条链站岗。第一层（提示词 + plan replan）先落地，第二三层陆续补。
 *
 * 为什么要有这个门禁：主人 2026-11-25 说「允许她抄近道、耍小聪明，只要最终能完成任务
 * 就行，而不是一条路走到黑、脑子一根筋」。排查出六把锁（见计划书 P1-8），这个脚本
 * 的作用是**把「已经松开的锁」钉住**——改一次提示词就可能被后来的改动静默推翻，
 * 没有门禁的话，下次「一根筋」回来时又得从头查一遍。
 *
 * ⚠️ 主人的红线（2026-10-31 原话）：「清单内容只可增加，无论是否做完，全部保留，
 * 严禁删除，严禁覆盖」。所以 replan **不许删步骤**，只能标 skipped + 追加新步骤。
 * 第 5 组专门验这条，别改松。
 *
 * 不起主程序、不联网、不碰 public/src-ui。
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const t = makeChecker('变通能力 P1-8（check-flex-adapt）');

const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

/* ═══════════════ 1. 提示词：三段式出口在位 ═══════════════ */
{
  const src = read('src/persona.mjs');
  /* 1. 「禁止说自己做不到」必须已经变成「禁止没试就说做不到」——
   *    原话把「此路不通」定性成违规，这是六把锁里最硬的那把。 */
  t.ok('1. 不再无条件「禁止说自己做不到」（改成有条件）',
    !/'工作时：[^\n]*禁止说自己做不到'/.test(src) || /禁止没试就说做不到/.test(src),
    '锁已松：有条件出口');

  t.ok('1b. 有「换路」的合法出口（三段式：试过/查过/换过）',
    /试过[\s\S]{0,80}换过/.test(src) || /换过\s*(≥|>=|不少于)?\s*2\s*条/.test(src));

  /* 1c. 「不要深究」不能把「重新评估方案」也一起禁掉 ——
   *     必须有一句把它和「深究别的无关问题」分开。 */
  t.ok('1c. 「不要深究」有边界（不连重新评估方案一起禁）',
    /重新评估方案|换方案|重新规划/.test(src));
}

/* ═══════════════ 2. 提示词：换路要留痕 ═══════════════ */
{
  const src = read('src/persona.mjs');
  t.ok('2. 换路必须说明「原方法为什么不行 + 改成什么」',
    /(原来那条|原方法)[\s\S]{0,20}(为什么)?[\s\S]{0,10}(不行|不通)/.test(src)
    && /(改成|换|replan)[\s\S]{0,30}(什么|新方案|哪几步)/.test(src));

/* 2b. 【2026-11-26 加·实测逼出来的】光有 replan 这个动作没用，得告诉她**什么时候**用。
 *     实测（`_probe-flex-behavior.mjs`）：她碰到走不通会自己 list_dir 绕过去，
 *     但**一次都没调 replan** —— 因为提示词只说「用了清单就 replan」，
 *     没说清判据。绕过去不重排，清单会一直显示「第一步没做」，
 *     下次她和主人都以为这活儿没干。必须补三条硬判据。
 *
 * 【2026-11-26 修·别钉字面，钉语义】
 *   第一版断言写的是 `/什么时候必须用\s*plan\s*replan/`，而文案写的是
 *   「什么时候必须 replan」—— 少了「用 plan」三个字就判红，可**危害一点没有**。
 *   这是典型的「断言在防我不习惯的措辞，而不是防危害」。判据改成
 *   「说了什么时候该 replan」+ 三条判据关键词都在，不管中间夹什么词。
 *   注入「删掉三条判据」必须变红（见下方自检注释）。 */
{
  const src = read('src/persona.mjs');
  t.ok('2b. 有「什么时候必须 replan」的硬判据（3 条，不靠感觉）',
    /什么时候[\s\S]{0,12}(必须|该|要)[\s\S]{0,12}replan/i.test(src)
    && /做不成/.test(src) && /2\s*种以上/.test(src) && /目标变了/.test(src));

  /* 2c. 危害是「只看清怎么绕，不知道不重排会把清单搞成假象」。
   *   判「不重排」→「清单显示没做」这个**因果**，不要求两个词必须挨着、
   *   也不要求写成「只绕过去不重排」那一种句式。
   *
   *   【2026-11-26 第二次修·还是钉太死】第二版只认「不重排/只绕过去」开头，
   *   而现文案是从「replan」那半句起、用「否则清单一直显示第一步没做」收尾 ——
   *   中间隔了 60 多个字。这次改成认**因果连词**（否则/不然/结果/会一直）
   *   后面跟「清单…没做」，这才是真正要防的那件事：不重排 → 清单说谎。 */
  t.ok('2c. 说清了「只绕过去不重排」的坏处（清单会一直显示没做）',
    /(否则|不然|结果|会一直|就一直)[\s\S]{0,40}清单[\s\S]{0,20}(没做|显示|假象|以为)/.test(src)
    || /(不重排|只绕过去)[\s\S]{0,60}(没做|没干活|一直显示)/.test(src));
}
}

/* ═══════════════ 3. 提示词：允许抄的近路 / 绝对不许的近路 ═══════════════ */
{
  const src = read('src/persona.mjs');
  t.ok('3. 明写「允许抄的近路」清单',
    /(允许|可以)抄[^。\n]{0,10}近路|近路[^。\n]{0,20}(允许|随便)/.test(src));
  t.ok('3b. 明写「绝对不许抄的近路」清单（防造假底线）',
    /绝对不许[^。]{0,40}近路/.test(src)
    && /(改测试|删断言|伪造|\.skip)/.test(src));
}

/* ═══════════════ 4. repeat-guard（1.1.69 重做版）：单本账 + 三规则，近似磨能认出来 ═══════════════ */
{
  const src = read('src/harness/repeat-guard.mjs');
  /* 4a. 近似判定仍在（规则三·失败近似磨用 Dice 相似度），但不再是独立的「近似循环道」，
   *     它是统一 checkBeforeCall 里的三条规则之一。 */
  t.ok('4a. 有「近似」判定（Dice 相似度在规则三里）',
    /NEAR_RATIO/.test(src) && /diceSimilarity/.test(src));

  /* 4b. 反向保护（新口径）：同参第 2 次不许拦（正常重试/改完再读核对），
   *     第 3 次才拦 —— SAME_KEY_LIMIT 必须 = 2。旧 [3,5,8] 阈值点已随四道判据全删。 */
  t.ok('4b. SAME_KEY_LIMIT=2（第 2 次放行、第 3 次拦；旧阈值点 [3,5,8] 已删）',
    /SAME_KEY_LIMIT\s*=\s*2/.test(src));

  /* 4c. 【1.1.69】统一拦单次：三条规则命中都是同一动作（blocked + 合成配对结果），
   *     例外只剩 watch_worker 一个（等回执是本职）；plan 不再豁免（写动作走状态变更解冻）。 */
  t.ok('4c. 统一拦单次且例外只剩 watch_worker（plan 走状态变更解冻）',
    /BLOCK_EXEMPT/.test(src) && /watch_worker/.test(src) && /blocked/.test(src)
      && !/REPEAT_BLOCK_EXEMPT/.test(src));
}

/* ═══════════════ 4d. 近似检测动态实跑（真调，验「改一点点再试」抓得住） ═══════════════ */
{
  let rg;
  try {
    rg = await import('../src/harness/repeat-guard.mjs?b=' + Date.now());
  } catch (e) {
    t.skip('4d. 近似检测实跑', e.message);
  }
  if (rg) {
    const { checkBeforeCall, noteResult, resetRepeat } = rg;
    /* 真跑一笔：先判定（放行才算真跑）→ 记账。返回判定（null=放行）。 */
    const run = (sid, tool, args, out, ok) => {
      const r = checkBeforeCall(sid, tool, args);
      if (!r || !r.blocked) noteResult(sid, tool, args, out, ok);
      return r;
    };
    /* 模拟真实病灶：拿命令拼路径，每次改一点点（变量名/引号/目录名微调），
     * 但「用命令读一个 json」这件事没变，每次都失败 —— 这正是磨下去的样子。
     * ⚠️ 新规则三要求「连败 ≥2 次 + 本次与上次近似」才拦：前 2 次失败放行，第 3 次拦。 */
    resetRepeat();
    const cmds = [
      '{"command":"cat $HOME/AppData/settings.json"}',
      '{"command":"cat $HOME/AppData/settings1.json"}',
      '{"command":"cat $HOME/AppData/settings2.json"}',
    ];
    const rs = cmds.map((c) => run('near-sid', 'run_command', c, 'ERROR: 找不到文件', false));
    t.ok('4d. 「改一点点再试」连败后第 3 次被拦（规则三 failNear）',
      rs[0] === null && rs[1] === null && !!rs[2] && rs[2].blocked === true && rs[2].rule === 'failNear',
      JSON.stringify(rs.map((r) => ({ rule: r && r.rule }))));

    /* 4e. 但「真的在干不同的事」不许误报 —— 三条完全不同的命令 */
    resetRepeat();
    const diff = [
      '{"command":"git status"}',
      '{"command":"node --version"}',
      '{"command":"ls -la /d/小鱼Agent/src"}',
    ].map((c) => run('diff-sid', 'run_command', c, 'ERROR: 失败', false));
    t.ok('4e. 三条不相干的命令不误报', diff.every((r) => r === null),
      JSON.stringify(diff.map((r) => r && r.rule)));

    /* 4e2 ⚠️ 最关键的防误报：**批量读不同文件、且每次都成功** —— 绝不许报。
     *     这条就是 `check-repeat-guard` 第 1g 条那个场景，也是这个功能最容易翻车的地方。 */
    resetRepeat();
    const batch = ['a.txt', 'b.txt', 'c.txt', 'd.txt'].map((f) =>
      run('batch-sid', 'read_file', JSON.stringify({ path: f }), '文件 ' + f + ' 的独特内容词条各不相同', true));
    t.ok('4e2. 批量读不同文件且都成功 → 一次都不许报（防噪音）',
      batch.every((r) => r === null), JSON.stringify(batch.map((r) => r && r.rule)));

    /* 4f. 换工具就断链（近似链按工具分条；她真的换了路，不该继续说她在磨） */
    resetRepeat();
    run('mix-sid', 'run_command', '{"command":"cat a.json"}', 'ERROR: 失败', false);
    run('mix-sid', 'run_command', '{"command":"cat b.json"}', 'ERROR: 失败', false);
    const mixed = run('mix-sid', 'read_file', '{"path":"a.json"}', '文件内容某某干活中', true);
    t.ok('4f. 换了工具就断链（真换路不算打转）', mixed === null,
      JSON.stringify({ rule: mixed && mixed.rule }));

    /* 4g. 拦下时的提示也必须是一次性的（不攒历史）：_internal + _dropRetryHint */
    resetRepeat();
    run('once-sid', 'run_command', '{"command":"cat a.json"}', 'ERROR: 失败', false);
    run('once-sid', 'run_command', '{"command":"cat b.json"}', 'ERROR: 失败', false);
    const once = run('once-sid', 'run_command', '{"command":"cat c.json"}', 'ERROR: 失败', false);
    t.ok('4g. 拦下提示带 _internal + _dropRetryHint（一次性，不进历史）',
      !!(once && once.message && once.message._internal === true && once.message._dropRetryHint === true));
    resetRepeat();
  }
}

/* ═══════════════ 5. plan replan：不删步骤、必须带原因（红线） ═══════════════ */
{
  const planSrc = read('src/plan.mjs');
  const toolsSrc = read('src/tools.mjs');

  t.ok('5a. plan 的 action 枚举里有 replan',
    /enum:\s*\[[^\]]*'replan'/.test(toolsSrc.replace(/"/g, "'")),
    '没加枚举 = 模型根本调不到');

  t.ok('5b. replanAction 有实现',
    /function\s+replanAction|replanAction\s*=/.test(planSrc)
    || /action\s*===\s*'replan'/.test(planSrc));

  /* 5c ⚠️ 红线：replan 不许 splice/filter 掉步骤。静态扫比对动态实跑便宜，
   *    所以两条都要（静态防手滑，动态防绕路）。 */
  const replanBody = (() => {
    const i = planSrc.indexOf("action === 'replan'");
    if (i < 0) return '';
    return planSrc.slice(i, i + 2600);
  })();
  t.ok('5c. replan 分支里没有删步骤的写法（splice/filter/清空 steps）',
    replanBody.length > 0
    && !/state\.steps\s*=\s*state\.steps\.filter/.test(replanBody)
    && !/state\.steps\.splice/.test(replanBody)
    && !/state\.steps\s*=\s*\[\]/.test(replanBody),
    replanBody ? '已扫 2600 字符' : '⚠️ 没找到 replan 分支');

  t.ok('5d. replan 必须带 reason（原方案为什么不行）',
    /replan[\s\S]{0,600}reason/.test(planSrc) || /reason[\s\S]{0,600}replan/.test(planSrc)
    || /args\.reason/.test(planSrc));
}

/* ═══════════════ 6. replan 动态实跑（真调一次，看行为） ═══════════════ */
{
  /**
   * 【2026-11-25 修·这个门禁原来在污染主人的真实数据，必须记住这个坑】
   *
   * 第一版以为「plan 的落盘位置跟 HOME/USERPROFILE 走」，于是改这俩环境变量 + 改
   * `process.cwd` 来做隔离。**完全没用** —— `plan.mjs:510` 用的是
   * `join(config.dataDir, '.state', 'plan')`，而 `config.dataDir` 来自
   * `src/config.mjs` 的环境变量，跟 HOME 一点关系都没有。
   *
   * 结果：这个门禁每跑一次就往 `%APPDATA%\小鱼Agent\data\.state\plan` 里写一堆
   * `flex-*` / `e2-*` 假清单，连 `_history` 都写。跑到第 N 次被
   * `check-plan-session.mjs` 的「plan 目录没有孤儿清单」当场抓住（已有 12 份）。
   *
   * 【2026-11-26 又修一次·名字也搞错了】
   * 第二版写成 `XIAOYU_DATA_DIR` —— `config.mjs` 只是在「只给了这个错名」时
   * **兼容**着用（并大声警告「请改脚本」）。真名是 **`MINI_AGENT_DATA`**。
   * 用错名虽然也能隔离，但每跑一次刷一行警告，而且哪天兼容被删就直接污染真实目录。
   * 现在统一用真名。
   */
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-flex-'));
  const oldData = process.env.MINI_AGENT_DATA;
  const oldWrong = process.env.XIAOYU_DATA_DIR;
  let plan;
  try {
    process.env.MINI_AGENT_DATA = tmp;
    /* 旧错名也要清掉：留着它会让 config 继续走兼容分支并刷警告 */
    delete process.env.XIAOYU_DATA_DIR;
    /* 必须用 query 破缓存，让模块在环境变量设好之后才初始化 config */
    plan = await import('../src/plan.mjs?a=' + Date.now());
  } catch (e) {
    t.skip('6. replan 动态实跑', '模块加载失败：' + e.message);
  }

  if (plan) {
    /* 先确认隔离真的生效了 —— 不确认的话，这段测试又会写进主人真实目录。 */
    t.ok('6z. 隔离生效：测试清单写进临时目录，不碰真实数据',
      !fs.existsSync(path.join(process.env.APPDATA || '', '小鱼Agent', 'data', '.state', 'plan', 'flex-6z-probe.json')),
      'MINI_AGENT_DATA=' + tmp.slice(0, 40));

    const KEY = 'flex-' + Date.now();
    plan.planAction(KEY, { action: 'create', goal: '造一个走不通的路', steps: ['原方案第一步', '原方案第二步'] });
    const beforeAll = plan.planAction(KEY, { action: 'view' }).state.steps;
    const before = beforeAll.map((s) => s.text);
    const beforeIds = beforeAll.map((s) => s.id);
    /* 真调 replan：老步骤该变 skipped，新步骤该追加，总数只增不减 */
    let r;
    try {
      r = plan.planAction(KEY, {
        action: 'replan',
        reason: '原方案的接口根本不存在',
        steps: ['换成走本地脚本', '验证结果'],
      });
    } catch (e) {
      r = null;
      t.ok('6a. replan 不抛错', false, e.message);
    }
    if (r) {
      const after = r.state.steps;
      const afterText = after.map((s) => s.text);
      t.ok('6a. replan 后步骤总数只增不减（红线：严禁删除）',
        after.length > before.length && before.every((x) => afterText.includes(x)),
        '前 ' + before.length + ' → 后 ' + after.length);
      t.ok('6b. 老步骤被标成 skipped（不是删掉）',
        after.filter((s) => s.status === 'skipped').length >= 2,
        JSON.stringify(after.map((s) => ({ t: s.text.slice(0, 6), s: s.status }))));
      t.ok('6c. 新步骤是 pending 且**是这次新加的**（不是原本就有的 pending）',
        after.filter((s) => s.status === 'pending' && !beforeIds.includes(s.id)).length >= 2,
        '新 pending 的 id：' + JSON.stringify(after.filter((s) => !beforeIds.includes(s.id)).map((s) => s.id)));
      t.ok('6d. 原因写进了老步骤的 note（可审计）',
        after.some((s) => s.status === 'skipped' && /接口根本不存在/.test(String(s.note || ''))),
        JSON.stringify(after.map((s) => String(s.note || '').slice(0, 12))));
    }

    /* 6e. 不给 reason 必须拒（否则「换路」会退化成悄悄改道）。
     * ⚠️ 判据不能只认 /ERROR/ —— 没实现 replan 时它会回「未知 action」，
     *    那是 ERROR 但不是我们想要的 ERROR，会变成假通过。必须验「是 replan 实现自己拒的」。 */
    const KEY2 = 'flex-noreason-' + Date.now();
    plan.planAction(KEY2, { action: 'create', steps: ['甲'] });
    const r2 = plan.planAction(KEY2, { action: 'replan', steps: ['乙'] });
    const r2t = String(r2.text || '');
    t.ok('6e. replan 不带 reason 直接拒（不许悄悄改道）',
      !/未知\s*action|不认识的\s*action/.test(r2t) && /reason/.test(r2t), r2t.slice(0, 70));
    /* 6f. 拒了之后清单一个字不能动（拒绝不能有副作用） */
    const st2 = plan.planAction(KEY2, { action: 'view' }).state.steps;
    t.ok('6f. 拒了之后清单原样（拒绝无副作用）',
      st2.length === 1 && st2[0].status === 'pending', JSON.stringify(st2.map((s) => s.status)));

    /* 6g ⚠️ 实测踩过的真缺陷：清单撞满上限时 replan，
     *     第一版「先标 skipped 再 push」→ 旧的 200 步全作废、新的一条没加 = 任务悬空。
     *     判据：replan 完必须还有「没落地的步骤」，否则这单活儿根本没人接着干。 */
    const KEY3 = 'flex-full-' + Date.now();
    const many = []; for (let i = 0; i < 200; i++) many.push('老步骤' + i);
    plan.planAction(KEY3, { action: 'create', steps: many });
    plan.planAction(KEY3, { action: 'replan', reason: '原方案不通', steps: ['新方案甲', '新方案乙'] });
    const after3 = plan.planAction(KEY3, { action: 'view' }).state.steps;
    const open3 = after3.filter((s) => s.status !== 'done' && s.status !== 'skipped');
    t.ok('6g. 撞满上限时 replan 不许「全作废但没加新的」（任务悬空）',
      open3.length > 0, '未完成 ' + open3.length + ' 步 / 共 ' + after3.length + ' 步');

    /* 6h 装不下时的「如实说被截了」。
     * ⚠️ 动态场景构造不出来 —— 试过用 199 步填满，结果 `remain` 是 0（全 open），
     *    容量反而够，5 步全接上了。真实约束下更难触发：`archiveFinishedSteps`
     *    会把 done/skipped 收走只留 10 条，room 恒 ≥ 190。
     *    所以这里只验**保护代码在位**（防御性），不硬造一个假场景骗自己。 */
    const planSrc2 = read('src/plan.mjs');
    t.ok('6h. 有「装不下就如实说、且不动老步骤」的保护代码',
      /没接上[\s\S]{0,120}(action:"add"|补)/.test(planSrc2)
      && /什么都没动/.test(planSrc2),
      '防御性保护，真实场景难触发（归档会腾位置）');
  }

  /* 收尾：把临时目录删掉。删不掉不算失败（本机 rmSync 有 shim，见 MEMORY 第 5 条）。 */
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 不影响结论 */ }
  if (fs.existsSync(tmp)) console.log('  [--] 临时目录没清干净（不影响结论）：' + tmp);
  /* 还原环境变量：不给后面的用例（以及同进程的其它模块）留脏环境 */
  if (oldData === undefined) delete process.env.MINI_AGENT_DATA;
  else process.env.MINI_AGENT_DATA = oldData;
  if (oldWrong !== undefined) process.env.XIAOYU_DATA_DIR = oldWrong;
}

/* ═══════════════ 7. 确定性失败要标出来（别说"再试试"） ═══════════════ */
{
  let te;
  try { te = await import('../src/harness/tool-error.mjs?c=' + Date.now()); }
  catch (e) { t.skip('7. retryable 判定', e.message); }
  if (te) {
    const { isRetryableError, toolErrorText, TOOL_ERROR } = te;
    t.ok('7a. 文件不存在 / 权限 / 命令不存在 → 判「重试没用」',
      isRetryableError('ENOENT: no such file or directory') === false
      && isRetryableError('permission denied') === false
      && isRetryableError('command not found') === false);

    t.ok('7b. 网络抖动这类 → 仍算可重试（别一刀切）',
      isRetryableError('socket hang up') === true && isRetryableError('') === true);

    t.ok('7c. 确定性失败的文案里明确说「换路，别重试第三次」',
      /确定性失败[\s\S]{0,80}(换|别重试)/.test(
        toolErrorText(TOOL_ERROR.FAILED, { name: '读文件', detail: 'ENOENT: no such file' })));

    t.ok('7d. 可重试的失败不乱加这句（别误伤）',
      !/确定性失败/.test(toolErrorText(TOOL_ERROR.FAILED, { name: '读文件', detail: 'socket hang up' })));

    /* 7e. 底线：ABORTED 仍然绝对禁止重试 */
    t.ok('7e. ABORTED 仍然绝对禁止重试（旧规矩不许被新改动松掉）',
      /不用重试/.test(toolErrorText(TOOL_ERROR.ABORTED, { name: '跑命令' })));
  }
}

/* ═══════════════ 8. 工具名拼错要给候选 ═══════════════ */
{
  const src = read('src/tools.mjs');
  t.ok('8a. unknown tool 会给出候选（不再只回一个名字）',
    /unknown tool[\s\S]{0,300}你是不是想用/.test(src));

  t.ok('8b. 有编辑距离实现（候选才算出来的，不是硬编）',
    /function _editDistance/.test(src));
}

t.done();