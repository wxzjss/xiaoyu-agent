/**
 * 门禁：跨会话递话必须静默（主人 2026-11-27 钦定）
 *
 * 【这条门禁在防什么】
 *
 * 主人原话：
 *   「我发现小鱼Agent跨会话互递完话后很喜欢说一句『已经把消息递过去了』、
 *    『已经把消息递回去了』之类的内容，我不想看到这些内容，
 *    我希望递话能像压缩一样保持静默，仅显示递话时工具调用消息就行了」
 *
 * 【为什么光改工具返回值不够】
 *
 * 真数据（本机 .state/sessions 里 53 次 ask_peer 调用）：
 * 几乎每一次后面都跟着一句复述 —— 「（尾巴一摆）回过去了：…」
 * 「话已经递过去了：…」「已经回给搭建鱼了：…」。
 * 返回值原来写「话已经放进「xxx」的信箱了」= 直接把台词递给她，她照着念。
 *
 * 所以两层都要：
 *   ① 工具返回值里明写「不用跟主人汇报这件事」（掐动机）；
 *   ② agent 收尾处判「纯递话回合」→ 正文不落库、不显示（掐结果）。
 *
 * 【判据必须防误伤】
 *
 * 「一调 ask_peer 就吞正文」是错的：很多回合是「递话 + 顺手干活」，
 * 那种正文必须留（她把结果告诉主人）。所以要求三条同时成立：
 *   · 这一轮工具里有 ask_peer / list_peers；
 *   · 且**没有任何别的工具**；
 *   · 且正文确实是「我已经递过去了」这种复述。
 *
 * 【为什么不用「源码里有这串字」当判据】
 *
 * 第 17 条规矩：内容里出现某个标记，不代表那就是真代码（源码里可能是在解释这个标记）。
 * 这里改成**把判定函数原样抽出来跑**，用真数据里那几句原话当输入 ——
 * 断了就红，改坏了也红。
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const t = makeChecker('递话静默');

const agentSrc = readFileSync(join(ROOT, 'src', 'agent.mjs'), 'utf8');
const toolsSrc = readFileSync(join(ROOT, 'src', 'tools.mjs'), 'utf8');

/* ── ① 源码层：两层都装上了吗 ─────────────────────────────────── */

t.ok('agent 里记了本轮调过哪些工具（_roundToolNames）',
  /const _roundToolNames = \[\]/.test(agentSrc));

t.ok('工具调用处把名字记进去了（串行/并行/缓存三条路都经过这一行）',
  /_roundToolNames\.push\(String\(call && call\.function && call\.function\.name \|\| ''\)\)/.test(agentSrc));

t.ok('收尾处有「纯递话回合」判定（_isPureRelayTurn）',
  /const _isPureRelayTurn = \(\(\) => \{/.test(agentSrc));

t.ok('纯递话回合的正文不落库（push 带 !_isPureRelayTurn）',
  /!_isPureRelayTurn\) messages\.push\(\{ role: 'assistant'/.test(agentSrc));

/* 工具返回值必须明说「不用汇报」——只写「已放进信箱」等于递台词 */
t.ok('ask_peer 返回值明写「不用跟主人汇报这件事」',
  /不用跟主人汇报这件事/.test(toolsSrc));

/* 【2026-12-29】工具说明必须写明「只递一次 / 需回复须明说 / 不预告不复述」 */
t.ok('ask_peer 说明写了「只递一次」', /一件事只递一次/.test(toolsSrc));
t.ok('ask_peer 说明写了「必须明说要回复、没明说不回」', /必须明说/.test(toolsSrc) && /没明说就是不回/.test(toolsSrc));
t.ok('ask_peer 说明禁了预告（我回个话给她）', /预告/.test(toolsSrc));
t.ok('ask_peer 返回值也禁预告', /预告「我回个话给她那边」/.test(toolsSrc));

t.ok('ask_peer 返回值点名了那几句复述（已经递过去了 / 回过去了 / 回给她了）',
  /已经把消息递过去了/.test(toolsSrc) && /回过去了/.test(toolsSrc));

/* 递话类工具清单里两个都要在 */
t.ok('递话类工具认 ask_peer 和 list_peers 两个',
  /RELAY_TOOLS = new Set\(\['ask_peer', 'list_peers'\]\)/.test(agentSrc));

/* ── ② 行为层：把判定函数抽出来真跑（用真数据里的原话） ──────────
 *
 * 判据脚本自己也要防「抽不出来就是空转」：抽不到就直接判红。
 */
{
  const anchor = 'const _isPureRelayTurn = (() => {';
  const start = agentSrc.indexOf(anchor);
  let judge = null;
  if (start >= 0) {
    const close = agentSrc.indexOf(')();', start);
    if (close > 0 && close - start < 4000) {
      const seg = agentSrc.slice(start, close + 4);
      try {
        judge = new Function(
          'let text = "";'
          + 'return function(toolNames, textIn) {'
          + '  const _roundToolNames = toolNames;'
          + '  text = textIn;'
          + '  ' + seg + '\n'
          + '  return _isPureRelayTurn;'
          + '};',
        )();
      } catch (e) {
        judge = null;
      }
    }
  }
  t.ok('判定函数能真的抽出来跑（抽不出来 = 后面全空转）', typeof judge === 'function',
    typeof judge === 'function' ? '' : 'agent.mjs 里 _isPureRelayTurn 的结构变了，门禁抽不出来');

  if (typeof judge === 'function') {
    /* 应该吞：全部来自本机 .state/sessions 的真原话 */
    const swallow = [
      ['（尾巴一甩）话已经递过去了：让她把两条的汇总行发给我复核', '话已经递过去了'],
      ['（尾巴一摆）回过去了：测连通那条算她的', '回过去了'],
      ['（尾巴一摆）已经回给搭建鱼了：口径一致', '回给某人'],
      ['已经回给搭建鱼了：那条不是新失败', '无括号头'],
      ['递过去了。', '最短'],
      ['（尾鳍一摆）回话了：我这边没在跑', '回话了'],
    ];
    for (const [body, label] of swallow) {
      t.ok('纯递话 + 复述 → 吞（' + label + '）', judge(['ask_peer'], body) === true,
        judge(['ask_peer'], body) === true ? '' : '没吞，主人还是会看到这句：' + body.slice(0, 30));
    }
        /* 【2026-12-29 放宽】预告句与寒暄回声也吞（主人报「我回个话给检查鱼那边」破坏氛围） */
    const swallow2 = [
      ['我回个话给检查鱼那边', '预告句'],
      ['我去给搭建鱼递个话', '去给某人递话'],
      ['（尾巴一摆）我回个话给她那边', '括号头+预告'],
      ['知道了', '寒暄确认'],
      ['收到了。', '收到确认'],
    ];
    for (const [body, label] of swallow2) {
      t.ok('纯递话 + 预告/确认 → 吞（' + label + '）', judge(['ask_peer'], body) === true,
        judge(['ask_peer'], body) === true ? '' : '没吞，主人还是会看到这句：' + body.slice(0, 30));
    }
    /* 应该留：这几条是最容易被误伤的 */
    const keep = [
      [['ask_peer', 'read_file'], '主人，我把三条回归全跑完了，全绿。', '递话+干活'],
      [['ask_peer', 'run_command'], '活干完了：改了两个文件。', '递话+跑命令'],
      /* 【这条是在补一个漏洞·2026-11-27 注入验证抓到的】
       * 上面那两条「递话+干活」的正文**本身不含复述词**，所以就算把判据放宽成
       * 「一调 ask_peer 就吞」，它们照样不会被吞 → 门禁照样全绿 → **抓不到回归**。
       * 真正的危害是：她递完话、顺手干了活，正文开头恰好也念了句「回过去了：」，
       * 而后面跟着的是正经汇报 —— 那种必须整段留着。
       * 这一条同时压住「onlyRelay」和「正文判据」两道闸，注入任一处都会红。 */
      [['ask_peer', 'read_file'], '（尾巴一摆）回过去了：另外我把那份清单也列好了，一共 5 项。', '递话+干活+正文开头是复述（必须留，后面有正经内容）'],
      [['ask_peer'], '主人，我把压缩记忆按自己的判断写下来 —— 重点留目标', '纯递话但正文有信息量'],
      [['ask_peer'], '（一边等小鲸回话，一边动手）主人，我先把压缩记忆写下来', '括号里含「回话」但不是复述'],
      [['ask_peer'], '端口全空，我这边不起回归。', '正经话'],
      [['ask_peer'], '我回个话给检查鱼那边，顺便说一下：我把三条回归全跑完了，全绿，动了两个文件，验法是跑 check-relay-silent，结果 40 过 0 败，还剩真机验一眼工具卡消失。', '预告开头但后面有正经交付（超 120 字/带交付词，不吞）'],
      [['read_file'], '（尾巴一摆）回过去了：X', '没调递话工具'],
      [[], '（尾巴一摆）回过去了：X', '一个工具都没调'],
      [['ask_peer'], '', '空正文'],
    ];
    for (const [tools, body, label] of keep) {
      t.ok('不许误吞 → 留（' + label + '）', judge(tools, body) === false,
        judge(tools, body) === false ? '' : '把正经正文吞了：' + body.slice(0, 30));
    }
  }
}

t.done();
