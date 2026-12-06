#!/usr/bin/env node
/**
 * check-actions-at-tail.mjs — 【一轮说好几段话时，「编辑/分支/删除/复制」必须挂在整轮最后一段】
 *
 * 【2026-12-06 主人报】
 *   「还有为什么【搭建鱼】里面的最后那一大段话是有两段话在同一个气泡里
 *     且【编辑】【分支】等按钮显示在消息中间？」
 *
 * 真因（三步叠出来的，缺一步都不会出事）：
 *   ① 2026-11-26 为了「工具卡别沉底」，一轮里「说 → 调工具 → 再说」被拆成
 *      多条 assistant item（每条各占原位）；
 *   ② 渲染层 `if (it.cont) return` —— 续接段一律不挂按钮，于是整轮的按钮
 *      全堆在**第一段**上；
 *   ③ `.msg.assistant.contNext { padding-bottom: 6px }` 那条按「续接段不挂按钮」
 *      写的样式，恰好打在**挂着按钮的那一条**上，把 26px 让位空间压成 6px。
 *   结果：按钮 bottom:4px 落在 6px 里，和用量行叠了 19px，视觉上卡在两段话中间。
 *
 * 修法：`items.js` 在 buildMerged 收尾处把「整轮级」字段（rewindId / usageRow /
 * usage / replyChars / userChars，model 只复制不搬）挪到本轮**最后一段**，
 * 打 `actionOwner`；链头打 `actionMoved`（不然两端各挂一排）。CSS 用
 * `.msg.assistant.cont.actionOwner { padding-bottom: 26px }` 把让位空间要回来。
 *
 * 本门禁守的是**危害**，不是那几行字面量：
 *   · 多段轮里挂按钮的**必须恰好一段**（两段都挂 = 屏幕上一轮两排按钮）
 *   · 挂的那一段必须是**最后一段**（挂中间 = 按钮夹在两段话之间，就是主人截图）
 *   · 它用的 rewindId 必须是**整轮起点**（用自己下标 → 编辑/回退会退掉前半段）
 *   · 整轮**只能有一行用量**（搬丢了 = 用量消失；搬重了 = 两行）
 *   · 单段轮不许被这套逻辑碰到（本来就对，别弄坏）
 *   · JS 字段 CSS 看不见 —— 链尾必须把它落到 className 上，否则 26px 永远吃不到
 */
import { makeChecker } from './_harness_util.mjs';
import fs from 'node:fs';

const t = makeChecker('界面 / 按钮归属（整轮末尾）');

/* ══════════════════════════════════════════════════════════════════════════
 * ① 纯逻辑：真跑 buildMerged，看字段最后落在谁身上
 *
 * items.js 依赖 window/document/localStorage，node 里要先垫全局。
 * 顺序要紧：**必须垫完再 import**，它在模块顶层就会碰这些。
 * ══════════════════════════════════════════════════════════════════════════ */
globalThis.window = {
  innerWidth: 1200,
  addEventListener() {}, removeEventListener() {},
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
};
globalThis.document = {
  addEventListener() {}, removeEventListener() {},
  querySelector: () => null, querySelectorAll: () => [],
  documentElement: {}, body: {},
};
globalThis.localStorage = globalThis.window.localStorage;

let buildMerged = null;
let importErr = '';
try {
  ({ buildMerged } = await import('../src-ui/items.js'));
} catch (e) {
  buildMerged = null;
  importErr = String((e && e.message) || e);
}
t.ok('能加载 src-ui/items.js 里的 buildMerged', typeof buildMerged === 'function', importErr);

const TS = 1795000000000;
const U = (txt, at) => ({ role: 'user', text: txt, rewindId: at, ts: TS + at });
const A = (txt, turn, at) => ({ role: 'assistant', text: txt, turn, rewindId: at, ts: TS + at });
const T = (name, turn, at) => ({ role: 'tool', name, ok: true, turn, ts: TS + at });

const CASES = [
  {
    name: 'A 紧邻三段（最容易被看成一坨的那种）',
    turns: [U('办一下', 0), A('第一段', 't1', 1), A('第二段', 't1', 2), A('第三段', 't1', 3)],
    /* renderIdx：全局下标 —— 这一轮里**会渲染出按钮**的那一段是谁 */
    want: { asst: 3, rounds: 1, renderIdx: [2], usageRows: 1 },
  },
  {
    name: 'B 中间隔着工具卡（contNext 不会打，别拿它当判据）',
    turns: [U('办一下', 0), A('第一段', 't1', 1), T('read_file', 't1', 2), A('第二段', 't1', 3)],
    want: { asst: 2, rounds: 1, renderIdx: [1], usageRows: 1 },
  },
  {
    name: 'C 单段轮（本来就对，不许被碰）',
    turns: [U('办一下', 0), A('就一段', 't1', 1)],
    want: { asst: 1, rounds: 1, renderIdx: [0], usageRows: 1 },
  },
  {
    name: 'D 两轮各自独立（各挂自己的，不许串轮）',
    turns: [
      U('第一件事', 0), A('第一件办完了', 't1', 1),
      U('第二件事', 2), A('第二件第一段', 't2', 3), A('第二件第二段', 't2', 4),
    ],
    want: { asst: 3, rounds: 2, renderIdx: [0, 2], usageRows: 2 },
  },
  {
    /* 主人截图那种：说了三段，中间隔着工具，还插了一句嘴。
     * 【插话这格是 2026-12-06 现抓的 bug】第一版扫描把插话当成"下一轮开始"，
     * 插一句之后 —— 按钮留在插话**前**那段，插话后那段一个字都不挂，
     * 屏幕上又变成「按钮卡在消息中间」。
     *
     * usageRows 期望 1（不是 2）：这一轮里插话前后各起过一行用量，收尾 pass 会把
     * 链头那面旗搬到链尾，于是整轮合成一行，落在有 26px 让位空间的地方。
     * 留着 2 行反而是坏的 —— 插话前那段带着 contNext，只有 6px，用量行挤不开。 */
    name: 'E 说→工具→说→插话→说（隔工具 + 插话都在）',
    turns: [
      U('办一下', 0), A('第一段', 't1', 1), T('read_file', 't1', 2),
      A('第二段', 't1', 3),
      { role: 'user', text: '插一句', steer: true, steerAt: TS + 4, rewindId: 4, ts: TS + 4 },
      A('第三段', 't1', 5),
    ],
    want: { asst: 3, rounds: 1, renderIdx: [2], usageRows: 1 },
  },
];

if (typeof buildMerged === 'function') {
  for (const c of CASES) {
    const res = buildMerged({ sessionId: 'gate-tail', running: false, turns: c.turns, liveItems: [] });
    const items = Array.isArray(res) ? res : (res && res.items) || [];
    const asst = items.filter((it) => it && it.kind === 'assistant');

    /* 【判据照抄渲染层，不照抄实现】
     * AssistantBubble 里能不能挂出那排按钮，逻辑就两句：
     *   if (it.actionMoved) return;
     *   if (it.cont && !it.actionOwner) return;
     * 所以「屏幕上会出现一排按钮」的充要条件 = 下面这个谓词。
     * 盯这个而不是盯 actionOwner 字段本身 —— 将来谁改了实现写法，
     * 只要屏幕上还是只出一排、还在最后一段，就不该被这条门禁拦。 */
    const renders = (it) => !it.actionMoved && (!it.cont || it.actionOwner);
    const renderIdx = asst.map((it, i) => (renders(it) ? i : -1)).filter((i) => i >= 0);

    /* 按「续接链」切轮：cont=false 的 assistant 开新的一轮 */
    const rounds = [];
    asst.forEach((it, i) => {
      if (!it.cont || !rounds.length) rounds.push([i]);
      else rounds[rounds.length - 1].push(i);
    });
    const usageRows = items.filter((it) => it && it.kind === 'assistant' && it.usageRow).length;

    const errs = [];
    if (asst.length !== c.want.asst) {
      errs.push('assistant 条目数 ' + asst.length + ' ≠ ' + c.want.asst +
        '（用例没测到想测的形状，先修用例，别改断言）');
    }
    if (rounds.length !== c.want.rounds) {
      errs.push('切出 ' + rounds.length + ' 轮，应为 ' + c.want.rounds + '（续接链断了/串了）');
    }

    /* ① 会出按钮的段，整份清单必须跟期望一模一样
     *    —— 多一个 = 屏幕上多一排；少一个 = 整轮没有按钮；位置不对 = 卡在消息中间 */
    if (renderIdx.join(',') !== c.want.renderIdx.join(',')) {
      errs.push('出按钮的段是 [' + renderIdx.join(',') + ']，应为 [' + c.want.renderIdx.join(',') + ']' +
        '（' + (renderIdx.length > c.want.renderIdx.length ? '多出来 = 屏幕上多一排' :
          renderIdx.length < c.want.renderIdx.length ? '少了 = 那一段没有编辑/分支/删除' :
            '位置不对 = 按钮卡在消息中间') + '）');
    }

    /* ② 每一轮里，出按钮的那一段必须是**这一轮的最后一段**，且 rewindId 是整轮起点 */
    for (const r of rounds) {
      const hits = r.filter((i) => renders(asst[i]));
      if (hits.length > 1) errs.push('同一轮里有 ' + hits.length + ' 段都挂了按钮 = 屏幕上两排');
      if (!hits.length) { errs.push('有一轮一段按钮都没有（编辑/分支/删除全没了）'); continue; }
      const at = hits[0];
      if (at !== r[r.length - 1]) {
        errs.push('按钮挂在第 ' + at + ' 段，这一轮共 ' + r.length + ' 段（末尾是第 ' +
          r[r.length - 1] + ' 段）—— 挂中间就是主人截图那个样子');
      }
      const headRewind = asst[r[0]].rewindId;
      if (asst[at].rewindId !== headRewind) {
        errs.push('按钮那段的 rewindId=' + asst[at].rewindId + '，应是整轮起点 ' + headRewind +
          '（用自己下标 → 编辑/回退会退掉前半段）');
      }
      if (r.length > 1 && !asst[at].actionOwner) {
        errs.push('多段轮的链尾没打 actionOwner（渲染层靠它放行）');
      }
      /* ③ 「复制」放的是同一条 div 里的 .bubble —— 按钮搬到链尾之后，
       *    不把整轮正文汇到链尾，复制就只拷到最后一段（以前挂链头时只拷第一段，
       *    一样是断的，只是断在另一头）。 */
      if (r.length > 1) {
        const wantCopy = [];
        for (const i of r) {
          for (const b of (asst[i].bubbles || [])) {
            const s = String(b == null ? '' : b);
            if (s) wantCopy.push(s);
          }
        }
        const got = Array.isArray(asst[at].copyBubbles) ? asst[at].copyBubbles : null;
        if (!got) {
          errs.push('多段轮的链尾没有 copyBubbles —— 复制只会拷到最后一段');
        } else if (got.join('\u0001') !== wantCopy.join('\u0001')) {
          errs.push('copyBubbles 是 [' + got.join(' | ') + ']，应为整轮 [' + wantCopy.join(' | ') + ']（复制会漏段）');
        }
      }
    }

    /* ④ 用量行别在搬家路上掉/重 */
    if (usageRows !== c.want.usageRows) {
      errs.push('用量行 ' + usageRows + ' 行，应 ' + c.want.usageRows + ' 行' +
        (usageRows < c.want.usageRows ? '（用量掉没了）' : '（重复显示）'));
    }

    t.ok(c.name, errs.length === 0, errs.length ? '\n      ✗ ' + errs.join('\n      ✗ ') : '');
  }
}

/* ══════════════════════════════════════════════════════════════════════════
 * ② 渲染层：两个标记缺一不可，且 actionOwner 必须落到 className
 * ══════════════════════════════════════════════════════════════════════════ */
const jsx = fs.readFileSync('src-ui/AssistantBubble.jsx', 'utf8');

t.ok('渲染层拦链头（if (it.actionMoved) return）',
  /if\s*\(\s*it\.actionMoved\s*\)\s*return;/.test(jsx),
  '少了这条，链头 cont=false，`it.cont` 判据拦不住它，整轮两排按钮（真机实测过）');

t.ok('渲染层放行链尾（if (it.cont && !it.actionOwner) return）',
  /if\s*\(\s*it\.cont\s*&&\s*!it\.actionOwner\s*\)\s*return;/.test(jsx),
  '续接段默认不挂按钮，链尾靠 actionOwner 例外');

{
  /* JS 字段 CSS 看不见：actionOwner 必须拼进 className，26px 才要得回来。
   * 判据盯「className 里真的带了它」，不盯某个变量名 —— 换写法照样能过。 */
  const clsLine = jsx.split('\n').find((l) => /const\s+cls\s*=/.test(l) && /className|msg assistant/.test(l))
    || jsx.split('\n').find((l) => /const\s+cls\s*=/.test(l)) || '';
  const ownerVar = (jsx.match(/const\s+(\w+)\s*=\s*it\.actionOwner\s*\?/) || [])[1] || null;
  const okCls = !!ownerVar && new RegExp('\\b' + ownerVar + '\\b').test(clsLine);
  t.ok('链尾把 actionOwner 落到 className 上（否则 CSS 的 26px 永远吃不到）', okCls,
    okCls ? '' : 'cls 行里没看到 owner 变量：' + clsLine.trim().slice(0, 120));
}

{
  /* deps 漏字段 → 按钮不重挂：数据搬过去了，屏幕上还是老位置。
   * 这是 React 侧最阴的一种"改对了但没生效"。 */
  const depsLine = jsx.split('\n').find((l) => /\}\s*,\s*\[/.test(l) && /it\.rewindId/.test(l)) || '';
  const miss = ['actionOwner', 'actionMoved'].filter((k) => !new RegExp('\\b' + k + '\\b').test(depsLine));
  t.ok('useEffect 的 deps 带上了 actionOwner / actionMoved', miss.length === 0,
    miss.length ? '漏了：' + miss.join(', ') + ' → 数据变了但按钮不重挂' : '');
}

/* ══════════════════════════════════════════════════════════════════════════
 * ③ 样式：链尾得把 26px 要回来，且必须排在 `.cont { padding-bottom: 6px }` 之后
 * ══════════════════════════════════════════════════════════════════════════ */
{
  const cssRaw = fs.readFileSync('public/index.html', 'utf8');
  const css = cssRaw.replace(/\/\*[\s\S]*?\*\//g, '');   /* 注释里的示例不算数 */
  const mBase = /\.msg\.assistant\.cont(?![\w-])[^{]*\{([^}]*)\}/.exec(css);
  const mOwner = /\.msg\.assistant\.cont\.actionOwner[^{]*\{([^}]*)\}/.exec(css);

  t.ok('有 `.msg.assistant.cont.actionOwner` 这条样式',
    !!mOwner, '没有它 → 链尾沿用 6px，按钮和用量行叠 19px（实测）');

  if (mOwner) {
    const px = /padding-bottom\s*:\s*(\d+)px/.exec(mOwner[1]);
    t.ok('链尾的 padding-bottom 是 26px（够放按钮）',
      !!px && Number(px[1]) >= 26, px ? '实际 ' + px[1] + 'px' : '没写 padding-bottom');
  }
  if (mBase && mOwner) {
    /* 同特异性靠源码顺序取胜 —— 写在前面等于没写 */
    t.ok('这条样式排在 `.msg.assistant.cont` 之后（同特异性靠顺序取胜）',
      mOwner.index > mBase.index,
      mOwner.index > mBase.index ? '' : '写在前面会被 .cont 那条盖掉');
  }
}

/* ══════════════════════════════════════════════════════════════════════════
 * ④ 复制：按钮得真的拿到整轮正文，而不是自己那条 div 里的
 * ══════════════════════════════════════════════════════════════════════════ */
{
  const html = fs.readFileSync('public/index.html', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  /* 注释里那段说明也提到 getText，所以先剥注释再找实现，免得被自己的注释骗过 */
  const m = /function attachCopyBtn\s*\(([^)]*)\)/.exec(html);
  t.ok('attachCopyBtn 收第二个参数（整轮正文的取法）', !!m && m[1].split(',').length >= 2,
    m ? '签名：(' + m[1] + ')' : '没找到 attachCopyBtn 实现');
  t.ok('attachCopyBtn 真的用了它（不是收了参数不用）',
    /typeof\s+getText\s*===\s*'function'/.test(html) && /getText\s*\(\)/.test(html));

  /* 【先剥注释再找】上一次栽过：注释里写着「把整轮正文汇总到 copyBubbles 上」，
   * 正则照样匹配到 —— 于是把注入改成 `const _cb = null` 门禁仍然报绿。
   * 判据要落在**真的读了 it.copyBubbles**，不是读到一句说明。 */
  const jsxNC = jsx.replace(/\/\*[\s\S]*?\*\//g, '');
  const callM = /window\.attachCopyBtn\s*\(\s*w\s*,\s*([\s\S]{0,300}?)\)\s*;/.exec(jsxNC);
  const secondArg = callM ? callM[1].trim() : '';
  t.ok('渲染层真的读了 it.copyBubbles 再交给复制按钮',
    /\bit\.copyBubbles\b/.test(jsxNC) && secondArg.length > 8 && !/^undefined$/.test(secondArg),
    callM ? '第二个实参：' + secondArg.slice(0, 80) : '没有以 (w, …) 的形式调用 attachCopyBtn');
}

t.done();
