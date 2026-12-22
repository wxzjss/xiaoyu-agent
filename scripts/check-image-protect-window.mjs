/**
 * 门禁：图片清理的「本轮保护窗」只能保护 user，不许连带保护 tool/assistant。
 *
 * ══ 【2026-12-03 立·保护窗把 tool 的大图一起保下来了】══
 *
 * `stripImages` 里的 `cut` 是「本轮起点」——最后一条 user 的位置。
 * 原实现按**位置**划界：`i >= cut` 的整段都算「本轮」，一律受保护。
 *
 * 可**主人不可能是 tool 的发送者**。于是保护窗顺手把 tool 上那些几十万字符的
 * base64 图也保护了，而 slimHistory 又不管它们（落在尾巴保留区 `keepFrom` 之后），
 * 两条防线各自都漏同一批消息 —— 104 万字符的图能一路躺到会话结束。
 *
 * 实测（全库 3 个含图会话、4 张图）：
 *   · smwk93jgsai69 msg[382] tool 1,043,638 字符，cut=189 → 在保护窗内，原样留下
 *   · smwu887itkpna msg[17]/[18] tool 各 216,462 字符（同图两份），cut=9 → 同上
 *   · smwgjfw3gggro msg[26] tool 115,162 字符，cut=29 → **不在**窗内，正常落盘
 *   第三张能落盘、前两张不能 —— 差别只在「位置恰好落没落在窗里」，不是任何真实理由。
 *
 * 危害：104 万字符 ≈ 298,182 token = 窗口的 227%。那个会话一旦续跑，
 * 第一句话就超窗口、必然被上游 400 —— 不是"多花点钱"，是**根本发不出去**。
 *
 * 判据（守语义）：
 *   ① 保护窗那个循环里必须有「只对 user 生效」的判据；
 *   ② 反向自证：把那条判据去掉，静态判据必须能红（本门禁用源码扫描实现）；
 *   ③ 不许用 `role !== 'tool'` 这种只排一类的写法 —— assistant 也能挂图。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdirSync, rmSync } from 'node:fs';

const ROOT = 'D:/小鱼Agent';
const SRC = join(ROOT, 'src', 'compact-core.mjs');
const raw = readFileSync(SRC, 'utf8');

let pass = 0, fail = 0;
const ok = (cond, msg, detail) => {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; console.log('  ✗ ' + msg + (detail ? '\n      ' + detail : '')); }
};

/** 抹注释：块注释先删，再逐行剥行注释（不碰字符串）—— MEMORY 第 16 条。 */
function stripComments(src) {
  let out = '', i = 0, mode = 'code';
  const n = src.length;
  while (i < n) {
    const c = src[i], d = src[i + 1];
    if (mode === 'code') {
      if (c === '/' && d === '/') { mode = 'line'; i += 2; continue; }
      if (c === '/' && d === '*') { mode = 'block'; i += 2; continue; }
      if (c === '\'') { mode = 'sq'; out += c; i++; continue; }
      if (c === '"') { mode = 'dq'; out += c; i++; continue; }
      if (c === '`') { mode = 'tpl'; out += c; i++; continue; }
      out += c; i++; continue;
    }
    if (mode === 'line') { if (c === '\n') { mode = 'code'; out += c; } i++; continue; }
    if (mode === 'block') { if (c === '*' && d === '/') { mode = 'code'; i += 2; } else i++; continue; }
    if (mode === 'sq') { if (c === '\\') { out += c + d; i += 2; continue; } if (c === '\'') mode = 'code'; out += c; i++; continue; }
    if (mode === 'dq') { if (c === '\\') { out += c + d; i += 2; continue; } if (c === '"') mode = 'code'; out += c; i++; continue; }
    if (mode === 'tpl') { if (c === '\\') { out += c + d; i += 2; continue; } if (c === '`') mode = 'code'; out += c; i++; continue; }
  }
  return out;
}

const code = stripComments(raw);

console.log('═══ 图片保护窗门禁 ═══\n');

// ── ① 保护窗里必须有「只放过 user」的判据
//   找 `for (let i = cut; ...)` 那个循环，看循环体里有没有 `role === 'user'` + continue
//   【自抓假绿】第一版用 `m.role [!=]== 'user'` 匹配 —— 注入验证时判据被删掉了，② 居然还是绿的：
//   因为源码里**另一个**从 cut 往后写的循环（bigSaved 那段）也带 `role !== 'user'`，
//   而我的正则把两个循环混在一起看，只要有一个带就算过。
//   MEMORY 第 17 条：对真缺陷全绿，先怀疑自己的判据。改法＝**逐循环单独判**，任一循环漏判即红。 */
//   按**大括号配平**截取完整循环体，而不是截前 700 字符 ——
//   第一版就是截 700 字，把第一个循环里的 `continue` 截掉了，于是误判成「无判据」。
//   MEMORY 第 24c 条：量不到就返回 null 时必须把中间量打出来。这里也一样，长度要打。
function extractBlock(src, start) {
  const open = src.indexOf('{', start);
  if (open < 0) return '';
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  return src.slice(start);
}
const loops = [];
{
  const re = /for\s*\(\s*let\s+i\s*=\s*cut\s*;/g;
  let mm;
  while ((mm = re.exec(code))) loops.push(extractBlock(code, mm.index));
}
console.log('     找到「从 cut 往后」的循环:', loops.length, '个，体长:',
  loops.map((L) => L.length).join(' / '), '字符');

ok(loops.length > 0, '① 找得到「本轮保护窗」那个循环（从 cut 往后遍历）',
  '源码里没有 `for (let i = cut; ...)` —— 结构变了，需人工复核');

// 两种**语义等价**的正确写法都要认（MEMORY 第 11 条：守语义不守字面）：
//
//   · 排除式（跳过 user，处理其余）：`if (m.role === 'user') continue;`
//       —— 这是本门禁要的：tool/assistant 的图照清，user 的图留着
//   · 包含式（跳过其余，只处理 user）：`if (m.role !== 'user') continue;`
//       —— 这也是对的：只对 user 施加阈值（bigSaved 那段就是这样）
//
// 【自抓假绿·第 3 次】前两版判据都在这个点上翻车，值得记下来：
//   第 1 版 `m.role [!=]== 'user'` 混着认，注入删判据后照样绿（别处有）；
//   第 2 版把「=== 'user' 且紧跟 continue」当成**包含式**，可它在源码里其实是
//   **排除式**用法（continue 意味着「跳过」）。语义读反了，正常态反而红。
//   教训：判据要读成一句人话再写 —— 「有 continue 的 user 判据」的真正含义是
//   「user 被跳过」，而不是「user 被处理」。
const hasUserGuard = (L) =>
  /m\.role\s*===\s*'user'\s*\)\s*continue/.test(L)      // 排除式：跳过 user
  || /m\.role\s*!==\s*'user'\s*\)\s*continue/.test(L);  // 包含式：只处理 user

const perLoop = loops.map(hasUserGuard);
console.log('     每个循环是否带 user 判据:', perLoop.map((x) => (x ? '有' : '无')).join(' / '));
ok(perLoop.length > 0 && perLoop.every(Boolean),
  '② 每一个「从 cut 往后」的循环都必须显式区分 user（排除式或包含式都算）',
  '有循环完全不区分角色 —— 那个循环会把 tool/assistant 的图一起保护下来');

// ── ③ 不许只排 tool 一类（assistant 也能挂图）
const onlyExcludesTool = loops.some((L) => /m\.role\s*!==\s*'tool'/.test(L))
  && !loops.some((L) => /m\.role\s*===\s*'user'/.test(L) && /continue/.test(L));
ok(!onlyExcludesTool, "③ 不许用 `role !== 'tool'` 这种只排一类的写法",
  "assistant 消息同样能挂图（实测 fetch_url 的返回就是 tool，但生图的 assistant 也可能带），只排 tool 会漏一整类");

// ── ④ 行为验证：真跑一次，确认 tool 上的大图会落盘、user 上的不会
const ISO = 'D:/小鱼Agent/.tmp-chkwin/data';
mkdirSync(join(ISO, '.state', 'sessions'), { recursive: true });
mkdirSync(join(ISO, '.state', 'slim'), { recursive: true });
mkdirSync(join(ISO, '.state', 'images'), { recursive: true });
const prev = process.env.MINI_AGENT_DATA;
process.env.MINI_AGENT_DATA = ISO;

try {
  const mod = await import(pathToFileURL(SRC).href);
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const mk = () => ({
    role: 'tool',
    content: [
      { type: 'text', text: '看图' },
      { type: 'image_url', image_url: { url: PNG } },
    ],
  });
  const big = 'data:image/png;base64,' + Buffer.alloc(200000, 7).toString('base64');

  // 场景 A：tool 上的大图 + 后面跟一条 user（图在保护窗内）
  const msgsA = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: '帮我看图' },
    { role: 'assistant', content: '' },
    { role: 'tool', content: [{ type: 'text', text: 'x' }, { type: 'image_url', image_url: { url: big } }] },
    { role: 'user', content: '继续' },
  ];
  const rA = mod.stripImages(msgsA, 'caseA');
  const stillA = Array.isArray(msgsA[3].content)
    && msgsA[3].content.some((p) => typeof p?.image_url?.url === 'string' && p.image_url.url.startsWith('data:'));
  ok(!stillA && rA.saved >= 1,
    '④ tool 上的大图在保护窗内也必须落盘',
    `tool[3] 的图还在上下文里（saved=${rA.saved}）—— 保护窗又把它保下来了`);

  // 场景 B：user 上的小图必须留着（主人刚贴的，不能清）
  const msgsB = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: [{ type: 'text', text: '看这个' }, { type: 'image_url', image_url: { url: PNG } }] },
  ];
  mod.stripImages(msgsB, 'caseB');
  const stillB = Array.isArray(msgsB[1].content)
    && msgsB[1].content.some((p) => typeof p?.image_url?.url === 'string' && p.image_url.url.startsWith('data:'));
  ok(stillB, '⑤ user 上「这一轮刚贴的」小图必须原样留着（不然我看不见）',
    'user 的新图被清掉了 —— 主人发图我再也看不见，这是反向事故');

  // 场景 C（2026-12-20 主人拍板）：保护窗内 tool 上的小图要留着给模型看
  //   —— 原规矩「保护窗只保 user、tool 一律落盘」是 2026-12-03 自己加的，
  //      导致 read_file / read_image 读到的图当轮也看不见。主人下令改。
  const msgsC = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: '帮我看图' },
    { role: 'assistant', content: '' },
    { role: 'tool', content: [{ type: 'text', text: 'x' }, { type: 'image_url', image_url: { url: PNG } }] },
  ];
  mod.stripImages(msgsC, 'caseC');
  const stillC = Array.isArray(msgsC[3].content)
    && msgsC[3].content.some((p) => typeof p?.image_url?.url === 'string' && p.image_url.url.startsWith('data:'));
  ok(stillC, '⑥ 保护窗内 tool 上的小图要留着（不然工具读的图我看不见）',
    '本轮工具读的小图被清掉了');
} catch (e) {
  ok(false, '④⑤ 行为验证跑不起来', String(e && e.message));
} finally {
  if (prev === undefined) delete process.env.MINI_AGENT_DATA;
  else process.env.MINI_AGENT_DATA = prev;
  rmSync(ISO, { recursive: true, force: true });
}

console.log(`\n═══ ${pass} 过 / ${fail} 不过 ═══`);
process.exit(fail ? 1 : 0);