import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';

/**
 * 孤儿回收（mem-gc）守卫
 *
 * 这个模块**会删文件**，所以判据必须比只读模块严得多。
 * 全部用隔离数据目录真跑，不碰主人的真实 .state。
 *
 * 核心要钉住的四件事：
 *   ① 活着的会话，一个字都不许动（哪怕它很旧）
 *   ② 回收站里的会话也算活着（还能还原）
 *   ③ memory/ 目录绝不碰（哪怕里面全是孤儿）—— 硬约束
 *   ④ 打包类真的能还原（解 gz 出来内容是原样）
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');

let pass = 0;
let fail = 0;
/** 造给二进制还原断言用的原字节（下面和第六节共用，必须是同一份） */
let BIN_BYTES = null;
/** 三个大目录的正反例路径：准备段里造、断言段里查，所以要跨块可见 */
let imDead = '';
let imLive = '';
const GEN_KEEP = '20260101000000-draw-keeptag.png';
const GEN_DROP = '20260101000001-test-droptag.png';
const OUT_KEEP = 'o-aaaaaaaaaa-keepme.mp4';
const OUT_DROP = 'o-bbbbbbbbbb-dropme.mp4';
const bad = [];
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name + (detail ? ' —— ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' —— ' + detail : '')); }
}
function note(s) { console.log('    · ' + s); }

/* ── 起一个隔离数据目录 ────────────────────────────────── */
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-gc-'));
process.env.MINI_AGENT_DATA = DIR;
const S = (...p) => path.join(DIR, '.state', ...p);

function w(rel, text) {
  const fp = S(rel);
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  fs.writeFileSync(fp, text, 'utf8');
  return fp;
}
function mkSession(id) {
  fs.mkdirSync(S('sessions'), { recursive: true });
  fs.writeFileSync(S('sessions', id + '.json'), JSON.stringify({ id, messages: [] }), 'utf8');
}
/** 把文件时间调到 days 天前 */
function age(fp, days) {
  const t = (Date.now() - days * 86400000) / 1000;
  fs.utimesSync(fp, t, t);
}

/**
 * 【2026-12-03 加·门禁自己造过假红】
 *
 * `scanGc` 的年龄判据是 `st.mtimeMs >= cutoff → 跳过`（还新鲜，可能是别人正在写），
 * cutoff = `Date.now() - days * 86400000`。
 *
 * 于是 `days: 0` 的用例里，**刚写出来的目录 mtime 会和 cutoff 落在同一毫秒**，
 * `>=` 成立 → 这一轮不收 → 断言随机变红。实测连跑三次：过、挂、过。
 * 那不是被测代码的问题，是门禁用「0 天」去赌毫秒。
 *
 * 修法：别赌。造完夹具就把整棵树（含子目录）倒回过去，让「早于 cutoff」是确定的。
 */
function ageTree(base, daysBack = 0.01 /* ≈15 分钟前 */) {
  const t = (Date.now() - daysBack * 86400000) / 1000;
  (function walk(p) {
    let st;
    try { st = fs.statSync(p); } catch { return; }
    if (st.isDirectory()) {
      let kids = [];
      try { kids = fs.readdirSync(p); } catch { kids = []; }
      for (const f of kids) walk(path.join(p, f));
    }
    try { fs.utimesSync(p, t, t); } catch {}
  })(base);
}

console.log('一、准备一个隔离场景');
{
  /* 活着的会话 liveA（很旧，但不能动）+ 回收站里的 trashB */
  mkSession('liveA');
  fs.mkdirSync(S('sessions', '.trash'), { recursive: true });
  /* 【2026-11-26 修·门禁的假场景放过了真 bug】
   * 原来这里只造 `trashB.json`（纯 id 命名），可**真实回收站里全是**
   * `<id>-<13位毫秒>.json`。于是 P0-1 那个 bug（liveSessions 把整串当 id）
   * 在这套门禁下面跑了几个月都是绿的，真实数据里 32 个会话被漏判成孤儿。
   * 现在两种命名都造：trashB 验纯 id，trashC 验带时间戳。 */
  fs.writeFileSync(S('sessions', '.trash', 'trashB.json'), '{}', 'utf8');
  fs.writeFileSync(S('sessions', '.trash', 'trashC-1795517427541.json'), '{}', 'utf8');

  /* 各种孤儿，全部弄成 30 天前 */
  const t1 = w('chronicle/docs/orphanOld.jsonl', '{"i":0}\n{"i":1}\n');
  const t2 = w('folded/orphanOld.md', '# 旧存档内容');
  const t3 = w('selfnote/orphanOld.txt', '【压缩记忆·存档1】\n正文');
  age(t1, 30); age(t2, 30); age(t3, 30);

  /* 活着的会话，同样很旧 —— 关键反例 */
  const a1 = w('chronicle/docs/liveA.jsonl', '{"i":0}\n');
  const a2 = w('folded/liveA.md', '# 活着的');
  const a3 = w('selfnote/liveA.txt', '活着的笔记');
  age(a1, 30); age(a2, 30); age(a3, 30);

  /* 回收站里的会话，也很旧 —— 关键反例 */
  const b1 = w('chronicle/docs/trashB.jsonl', '{"i":0}\n');
  age(b1, 30);
  /* 带时间戳命名的回收站会话 —— 2026-11-26 补，专门盯 P0-1 那个 bug */
  const b2 = w('chronicle/docs/trashC.jsonl', '{"i":0}\n');
  const b3 = w('folded/trashC.md', '# 带时间戳的回收站会话');
  const b4 = w('selfnote/trashC.txt', '带时间戳的回收站本子');
  age(b2, 30); age(b3, 30); age(b4, 30);

  /* memory/ 里全是孤儿 —— 硬约束反例 */
  const m1 = w('memory/orphanOld.md', '# 记忆本，绝不许动');
  age(m1, 365);

  /* slim / tool-out 的目录形态
   * 【2026-11-26 加·这是唯一副本】slim 和 tool-out 存的是工具输出的**完整原文**，
   * 会话正文里只有占位行/截断版。所以它们必须打包，不许直删 —— 下面第五节验还原。 */
  const d1 = S('slim', 'orphanOld');
  fs.mkdirSync(d1, { recursive: true });
  fs.writeFileSync(path.join(d1, 'a.txt'), 'x'.repeat(500), 'utf8');
  fs.writeFileSync(path.join(d1, 'b.txt'), 'y'.repeat(300), 'utf8');
  /* 【2026-11-30 加·二进制必须逐字节还原】
   * 原来 packToGz 无条件 `readFileSync(p,'utf8')`。一旦打包目录里出现二进制
   * （genimg 的 PNG、images 的截图、outbox 的图/PDF），非法 UTF-8 字节会被换成
   * U+FFFD —— 包里存的已经不是原文件，而 packed 照样加一、原文件照样被删，
   * **一点报错都没有**。实测一张 5.9MB 的 PNG：utf8 往返变 10.8MB、比对 false。
   *
   * 这里造一个「含非法 UTF-8 的真二进制」（PNG 头 + 0xFF 0xFE 这类组合），
   * 打完包把它按 base64 还原出来，**必须逐字节相同**。 */
  BIN_BYTES = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), // PNG magic
    Buffer.from([0xff, 0xfe, 0x00, 0x01, 0x80, 0x81, 0xc0, 0xc1]), // 非法 UTF-8
    Buffer.from('假装是一张图'.repeat(20), 'utf8'),
    Buffer.from([0x00, 0xff, 0xfe, 0xfd]),
  ]);
  fs.writeFileSync(path.join(d1, 'shot.png'), BIN_BYTES);
  age(path.join(d1, 'shot.png'), 30);
  age(path.join(d1, 'a.txt'), 30);
  age(path.join(d1, 'b.txt'), 30);
  age(d1, 30);

  const d2 = S('tool-out', 'orphanOld');
  fs.mkdirSync(d2, { recursive: true });
  fs.writeFileSync(path.join(d2, 'big-tool.txt'), 'Z'.repeat(1200), 'utf8');
  age(path.join(d2, 'big-tool.txt'), 30);
  age(d2, 30);

  /* 活会话的 slim 目录 —— 关键反例（目录形态的 live 判定） */
  const d3 = S('slim', 'liveA');
  fs.mkdirSync(d3, { recursive: true });
  fs.writeFileSync(path.join(d3, 'keep.txt'), 'k'.repeat(200), 'utf8');
  age(path.join(d3, 'keep.txt'), 30);
  age(d3, 30);

  /* ═══════════════════════════════════════════════════════
   * 【2026-11-30 加·三个 1.4GB 的大目录】
   * genimg(704MB) / images(414MB) / outbox(309MB) 此前完全不在回收表里。
   * 三者判据不同，各自造正反例：
   *   · images/<会话id>/    目录名就是会话 id → 跟 slim 同一条判据
   *   · genimg/<file>       文件名不带 id → 只能看「活会话有没有引用」
   *   · outbox/o-<hash>-x   `"key":"o-..."` 是明确引用 → 同上
   * ═══════════════════════════════════════════════════════ */

  /* --- images：孤儿会话目录（该收） + 活会话目录（不许动） --- */
  imDead = S('images', 'orphanOld');
  fs.mkdirSync(imDead, { recursive: true });
  fs.writeFileSync(path.join(imDead, 'aaaa1111.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe]));
  age(path.join(imDead, 'aaaa1111.png'), 30);
  age(imDead, 30);
  imLive = S('images', 'liveA');
  fs.mkdirSync(imLive, { recursive: true });
  fs.writeFileSync(path.join(imLive, 'bbbb2222.png'), 'live image');
  age(path.join(imLive, 'bbbb2222.png'), 30);
  age(imLive, 30);

  /* --- genimg：一张被活会话引用（不许动） + 一张没人引用（该收） --- */
  fs.mkdirSync(S('genimg'), { recursive: true });
  fs.writeFileSync(S('genimg', GEN_KEEP), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x01, 0x02, 0xff]));
  fs.writeFileSync(S('genimg', GEN_DROP), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x03, 0x04, 0xfe]));
  age(S('genimg', GEN_KEEP), 30);
  age(S('genimg', GEN_DROP), 30);

  /* --- outbox：一个被引用（不许动） + 一个没人引用（该收） --- */
  fs.mkdirSync(S('outbox'), { recursive: true });
  fs.writeFileSync(S('outbox', OUT_KEEP), Buffer.from([0x00, 0xff, 0x11]));
  fs.writeFileSync(S('outbox', OUT_DROP), Buffer.from([0x00, 0xff, 0x22]));
  age(S('outbox', OUT_KEEP), 30);
  age(S('outbox', OUT_DROP), 30);

  /* 活会话正文里写上引用（genimg 走路径、outbox 走 key） */
  fs.writeFileSync(S('sessions', 'liveA.json'), JSON.stringify({
    id: 'liveA',
    messages: [
      { role: 'user', content: '给我画一张图' },
      { role: 'assistant', content: '画好了：.state/genimg/' + GEN_KEEP },
      { role: 'assistant', content: '文件在这儿', files: [{ name: 'x.mp4', key: OUT_KEEP }] },
    ],
  }), 'utf8');

  /* 索引伴生文件（不能当孤儿删） */
  w('chronicle/docs/manifest.json', '{"v":1}');
  fs.mkdirSync(S('chronicle/docs/index'), { recursive: true });
  fs.writeFileSync(S('chronicle/docs/index', 'a.idx'), 'idx', 'utf8');

  /* 【2026-11-26 加·chronicle/index 128MB 的孤儿】
   * 倒排索引跟 docs 一一对应，KINDS 原来只写了 docs，index 一个都没人管。
   * 这里造三样：孤儿索引（该收）、default.json（绝不许动）、活会话的索引（不许动）。 */
  const i1 = w('chronicle/index/orphanOld.json', '{"postings":{}}');
  age(i1, 30);
  w('chronicle/index/default.json', '{"postings":{"界面用的":[]}}');
  const i3 = w('chronicle/index/liveA.json', '{"postings":{}}');
  age(i3, 30);

  /* 测试残留（今天的，不等 14 天） */
  const p1 = w('selfnote/__probe_abc.txt', 'probe');

  ok('场景搭好了', fs.existsSync(t1) && fs.existsSync(a1), '');
  note('孤儿 3 个 / 活会话 3 个 / 回收站 1 个 / memory 1 个 / 测试残留 1 个');
}

console.log('\n二、扫描：该收的和不该收的');
const gc = await import(pathToFileURL(path.join(ROOT, 'src', 'mem-gc.mjs')).href);
{
  const r = gc.scanGc({ days: 14 });
  const names = r.items.map((x) => x.name);

  ok('认出了旧孤儿（chronicle）', names.includes('orphanOld.jsonl'));
  ok('认出了旧孤儿（folded）', names.includes('orphanOld.md'));
  ok('认出了旧孤儿（selfnote）', names.includes('orphanOld.txt'));
  ok('认出了 slim 的孤儿目录', r.items.some((x) => x.kind === 'slim' && x.isDir && x.name === 'orphanOld'));
  ok('认出了 tool-out 的孤儿目录', r.items.some((x) => x.kind === 'tool-out' && x.isDir && x.name === 'orphanOld'));
  ok('【关键】活会话的 slim 目录没被当成孤儿', !r.items.some((x) => x.kind === 'slim' && x.name === 'liveA'));
  /* 【2026-11-26 加】slim / tool-out 必须是 pack 模式，不许直删（唯一副本） */
  ok('【关键】slim 是打包模式不是直删', r.items.find((x) => x.kind === 'slim')?.mode === 'pack',
    '实际 ' + r.items.find((x) => x.kind === 'slim')?.mode);
  ok('【关键】tool-out 是打包模式不是直删', r.items.find((x) => x.kind === 'tool-out')?.mode === 'pack',
    '实际 ' + r.items.find((x) => x.kind === 'tool-out')?.mode);

  ok('【关键】活会话的 chronicle 没被当成孤儿', !names.includes('liveA.jsonl'));
  ok('【关键】活会话的 folded 没被当成孤儿', !names.includes('liveA.md'));
  ok('【关键】活会话的 selfnote 没被当成孤儿', !names.includes('liveA.txt'));
  ok('【关键】回收站里的会话也算活着', !names.includes('trashB.jsonl'));
  /* 【2026-11-26 加·这一条就是 P0-1 的守卫】
   * 真实回收站的文件名是 `<id>-<13位毫秒>.json`。liveSessions 必须剥掉后缀
   * 才能认出会话 id，否则这里会红。 */
  ok('【关键】带时间戳命名的回收站会话也算活着（chronicle）', !names.includes('trashC.jsonl'),
    names.includes('trashC.jsonl') ? '被当成孤儿了 —— liveSessions 没剥时间戳后缀' : '');
  ok('【关键】带时间戳命名的回收站会话也算活着（folded）', !names.includes('trashC.md'));
  ok('【关键】带时间戳命名的回收站会话也算活着（selfnote）', !names.includes('trashC.txt'));

  ok('【硬约束】memory/ 里的东西一个都没进清单',
    !r.items.some((x) => String(x.kind).startsWith('memory') || String(x.path).includes('memory')));
  ok('【硬约束】NEVER_TOUCH 里写着 memory', gc.NEVER_TOUCH.includes('memory'));

  ok('索引伴生文件没被当成孤儿', !names.includes('manifest.json'));
  ok('index 目录没被当成孤儿', !r.items.some((x) => x.name === 'index'));

  /* 【2026-11-26 加·chronicle/index】 */
  ok('认出了 chronicle/index 的孤儿索引', names.includes('orphanOld.json') && r.items.some((x) => x.kind === 'chronicle/index'));
  ok('【关键】index/default.json 绝不许动', !r.items.some((x) => x.kind === 'chronicle/index' && x.name === 'default.json'));
  ok('【关键】活会话的索引不许动', !r.items.some((x) => x.kind === 'chronicle/index' && x.name === 'liveA.json'));

  ok('测试残留不等 14 天就收', names.includes('__probe_abc.txt'));
  ok('统计里区分出测试残留', r.testN >= 1, 'testN=' + r.testN);
}

console.log('\n三、真跑回收：文件真的走了，但能还原');
{
  const before = fs.readFileSync(S('folded/orphanOld.md'), 'utf8');
  const r = gc.runGc({ days: 14 });

  ok('chronicle 孤儿被收走', !fs.existsSync(S('chronicle/docs/orphanOld.jsonl')));
  ok('folded 孤儿被收走', !fs.existsSync(S('folded/orphanOld.md')));
  ok('selfnote 孤儿被收走', !fs.existsSync(S('selfnote/orphanOld.txt')));
  ok('slim 孤儿目录被收走（目录壳子也没了）', !fs.existsSync(S('slim/orphanOld')));
  ok('tool-out 孤儿目录被收走', !fs.existsSync(S('tool-out/orphanOld')));

  ok('【关键】活会话的档案还在', fs.existsSync(S('chronicle/docs/liveA.jsonl')) && fs.existsSync(S('folded/liveA.md')));
  ok('【关键】活会话的 slim 目录还在（一个字没动）',
    fs.existsSync(S('slim/liveA/keep.txt')) && fs.readFileSync(S('slim/liveA/keep.txt'), 'utf8') === 'k'.repeat(200));
  ok('【关键】回收站会话的档案还在', fs.existsSync(S('chronicle/docs/trashB.jsonl')));
  ok('【关键】带时间戳命名的回收站会话档案还在',
    fs.existsSync(S('chronicle/docs/trashC.jsonl')) && fs.existsSync(S('folded/trashC.md')) && fs.existsSync(S('selfnote/trashC.txt')));
  ok('【硬约束】memory/ 一个字没动', fs.existsSync(S('memory/orphanOld.md')));
  ok('索引伴生文件还在', fs.existsSync(S('chronicle/docs/manifest.json')) && fs.existsSync(S('chronicle/docs/index/a.idx')));
  ok('chronicle/index 的孤儿索引被收走', !fs.existsSync(S('chronicle/index/orphanOld.json')));
  ok('【关键】index/default.json 还在', fs.existsSync(S('chronicle/index/default.json')));
  ok('【关键】活会话的索引还在', fs.existsSync(S('chronicle/index/liveA.json')));

  /* 还原验证：包里能捞出原文 */
  const zlib = await import('node:zlib');
  const gz = (r.files || []).find((f) => String(f).includes('folded'));
  ok('folded 的包生成了', !!gz, r.files.join(', '));
  if (gz && fs.existsSync(gz)) {
    const raw = zlib.gunzipSync(fs.readFileSync(gz)).toString('utf8');
    const rec = raw.split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const hit = rec.find((x) => x.name === 'orphanOld.md');
    ok('从 .gz 里能捞回原文（逐字一致）', hit && hit.text === before,
      hit ? JSON.stringify(hit.text.slice(0, 20)) : '没找到');
  }

  ok('回收真的释放了空间', r.freed > 0, (r.freed / 1024).toFixed(1) + 'KB');

  /* 【2026-11-26 加·释放量不许虚报】
   * 老代码 `freed += files.reduce((s,f)=>s+f.size,0)` 在目录形态下算的是
   * dirSize() 总和 —— 只要有文件读不出来被跳过，实际就没释放那么多，
   * 日志会虚报。这里拿「扫出来的总字节」和「报了释放的字节」比，
   * 报的**不许超过**实际扫到的。 */
  ok('释放量不许虚报（报的 ≤ 扫到的）', r.freed <= r.totalBytes + 1,
    'freed=' + r.freed + ' scanned=' + r.totalBytes);

  /* 【2026-11-26 加·唯一副本的还原验证】
   * slim / tool-out 存的是工具输出的完整原文，会话正文里没有第二份。
   * 所以「打包」这件事必须真的能逐字还原 —— 这是它敢删的前提。
   * 少一个字节都算丢数据。 */
  const findPkg = (kind) => (r.files || []).find((f) => String(f).replace(/\\/g, '/').includes('/' + kind + '/'));
  const readPkg = (p) => {
    const raw = zlib.gunzipSync(fs.readFileSync(p)).toString('utf8');
    return raw.split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  };

  const slimPkg = findPkg('slim');
  ok('slim 的包生成了', !!slimPkg, (r.files || []).join(', '));
  if (slimPkg) {
    const rec = readPkg(slimPkg);
    const a = rec.find((x) => String(x.name).endsWith('/a.txt') || x.name === 'a.txt');
    const b = rec.find((x) => String(x.name).endsWith('/b.txt') || x.name === 'b.txt');
    ok('【关键】slim 包里的 a.txt 逐字一致', a && a.text === 'x'.repeat(500),
      a ? 'len=' + a.text.length : '没找到');
    ok('【关键】slim 包里的 b.txt 逐字一致', b && b.text === 'y'.repeat(300),
      b ? 'len=' + b.text.length : '没找到');

    /* 【2026-11-30 加·二进制逐字节还原】
     * 这条钉的是 packToGz 那个 `readFileSync(p,'utf8')` —— 对文本无害，
     * 对二进制是**静默毁数据**：字节被换成 U+FFFD，包里已非原件，
     * 而 packed 照样加一、原文件照样删掉。 */
    const img = rec.find((x) => String(x.name).endsWith('/shot.png') || x.name === 'shot.png');
    ok('【关键】二进制文件进了包（没被跳过）', !!img, img ? '' : '包里找不到 shot.png');
    if (img) {
      ok('二进制改用 b64 字段存（不再塞进 text）',
        typeof img.b64 === 'string' && img.text === undefined,
        '字段=' + Object.keys(img).join(','));
      let same = false;
      let gotLen = 0;
      try {
        const back = Buffer.from(String(img.b64 || ''), 'base64');
        gotLen = back.length;
        same = !!BIN_BYTES && back.equals(BIN_BYTES);
      } catch {}
      ok('【关键】二进制逐字节还原（base64 解回来 === 原文件）', same,
        '原 ' + (BIN_BYTES ? BIN_BYTES.length : '?') + 'B / 解回 ' + gotLen + 'B');
    }
    ok('slim 包里带着会话 id（目录层级没丢）', rec.length === 3 && rec.every((x) => String(x.name).startsWith('orphanOld/')),
      rec.map((x) => x.name).join(' | '));
  }

  const toPkg = findPkg('tool-out');
  ok('tool-out 的包生成了', !!toPkg, (r.files || []).join(', '));
  if (toPkg) {
    const rec = readPkg(toPkg);
    const z = rec.find((x) => String(x.name).endsWith('big-tool.txt'));
    ok('【关键】tool-out 包里的原文逐字一致（1200 字一个不少）', z && z.text === 'Z'.repeat(1200),
      z ? 'len=' + z.text.length : '没找到');
  }

  /* ═══════════════════════════════════════════════════════
   * 【2026-11-30 加·三个大目录：该收的收了，被引用的一个字都没动】
   *
   * 这一组断言钉的是「宁可漏删，绝不误删」：
   * genimg / outbox 的文件名不带会话 id，只能靠「活会话正文里有没有出现」判。
   * 判错了的后果是主人翻老会话看到裂图 —— 比多占几百兆严重得多。
   * ═══════════════════════════════════════════════════════ */

  /* images：孤儿会话目录该收，活会话目录不许动 */
  ok('images：孤儿会话目录被收走', !fs.existsSync(imDead),
    fs.existsSync(imDead) ? '还在 ' + imDead : '');
  ok('【关键】images：活会话的目录一个字没动',
    fs.existsSync(imLive) && fs.existsSync(path.join(imLive, 'bbbb2222.png')),
    fs.existsSync(imLive) ? '目录在但文件没了' : '整个目录被删了');

  /* genimg：没被引用的收走，被引用的留着 */
  ok('genimg：没被引用的那张被收走', !fs.existsSync(S('genimg', GEN_DROP)),
    fs.existsSync(S('genimg', GEN_DROP)) ? '还在' : '');
  ok('【关键】genimg：活会话引用过的那张原样留着',
    fs.existsSync(S('genimg', GEN_KEEP)),
    '★被误删了 —— 主人翻老会话会看到裂图');

  /* outbox：同上 */
  ok('outbox：没被引用的那个被收走', !fs.existsSync(S('outbox', OUT_DROP)),
    fs.existsSync(S('outbox', OUT_DROP)) ? '还在' : '');
  ok('【关键】outbox：活会话 files[].key 引用的那个原样留着',
    fs.existsSync(S('outbox', OUT_KEEP)),
    '★被误删了 —— 主人点老会话里的文件会 404');

  /* 被收走的那几张也必须进包（唯一副本，不能只是删掉） */
  const imPkg = findPkg('images');
  ok('images 的包生成了（不是直删）', !!imPkg, imPkg ? '' : '没有 images 包');
  if (imPkg) {
    const rec = readPkg(imPkg);
    const img = rec.find((x) => String(x.name).endsWith('aaaa1111.png'));
    ok('images 包里的图按 base64 存（二进制没被 utf8 毁掉）',
      img && typeof img.b64 === 'string',
      img ? '字段=' + Object.keys(img).join(',') : '包里没找到');
  }
  const genPkg = findPkg('genimg');
  ok('genimg 的包生成了（不是直删）', !!genPkg, genPkg ? '' : '没有 genimg 包');
  const outPkg = findPkg('outbox');
  ok('outbox 的包生成了（不是直删）', !!outPkg, outPkg ? '' : '没有 outbox 包');
}

console.log('\n四、dryRun 不动手');
{
  const f = w('folded/dryProbe.md', 'dry');
  age(f, 30);
  const r = gc.runGc({ days: 14, dryRun: true });
  ok('dryRun 说会收', r.total >= 1);
  ok('dryRun 之后文件还在', fs.existsSync(f));
  ok('dryRun 标了 dryRun: true', r.dryRun === true);
  fs.unlinkSync(f);
}

console.log('\n五、重复跑不覆盖（跟 mem-rotate 那个教训一致）');
{
  for (let i = 0; i < 3; i++) {
    const f = w('folded/dup' + i + '.md', 'v' + i);
    age(f, 30);
    gc.runGc({ days: 14 });
  }
  const packedDir = S('_gc', 'folded');
  const packs = fs.existsSync(packedDir) ? fs.readdirSync(packedDir) : [];
  ok('同一天跑三次 → 三个包，各自独立', packs.length >= 3, packs.join(', '));
  const zlib = await import('node:zlib');
  const texts = packs.map((p) => {
    try { return zlib.gunzipSync(fs.readFileSync(path.join(packedDir, p))).toString('utf8'); } catch { return ''; }
  });
  const got = ['v0', 'v1', 'v2'].filter((v) => texts.some((t) => t.includes('"text":"' + v + '"')));
  ok('三份内容一份都没丢', got.length === 3, '捞到 ' + got.join(','));
}

console.log('\n六、源码层面的硬约束（防止以后有人改坏）');
{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'mem-gc.mjs'), 'utf8');
  ok('KINDS 表里没有 memory 目录', !/rel:\s*'memory'/.test(src));
  ok('NEVER_TOUCH 导出且包含 memory', /export const NEVER_TOUCH[\s\S]{0,80}'memory'/.test(src));
  /**
   * 【2026-12-05 改·这条原来锁了「300 字符内」这个距离，被真重构拦死了】
   *
   * 原来写的是 `/renameSync\(tmp, outPath\)[\s\S]{0,300}unlinkSync/` ——
   * 要求这两句离得很近，<= 300 字符。我把写包逻辑抽成 `writeGzLines()`（分批压多 gzip 成员，
   * 修 512MB 上限那个崩溃）之后，rename 和 unlink 之间隔了一个函数边界和大段注释，
   * 这条就红了 —— 而它红的方向是错的：**我要保证的是「先落稳包、再删原件」这个顺序**，
   * 不是「两句必须挨着」。（MEMORY 第 11 条：守语义不守字面。）
   *
   * 现在分两条判语义：
   *   ① 写包那段里 rename 出现在外层的 unlink 之前（包先落稳）；
   *   ② rename 之前不许出现「先删后写」的反序。
   * 用**位置先后**判，不用固定距离。
   */
  const renameAt = src.indexOf('renameSync(tmp, outPath)');
  const unlinkAt = src.indexOf('fs.unlinkSync(f.path)');
  ok('打包成功才删（源码里 rename 落稳的位置在删原件之前）',
    renameAt > 0 && unlinkAt > 0 && renameAt < unlinkAt,
    'renameAt=' + renameAt + ' unlinkAt=' + unlinkAt);
  ok('反向：没有「先删原件后落包」的反序写法',
    !/for\s*\(const f of packedFiles\)[\s\S]{0,200}?unlinkSync[\s\S]{0,400}?writeGzLines/.test(src));
  ok('有 days 保护期', /days = 14/.test(src));
  ok('有 maxFiles 限流', /maxFiles/.test(src));
}

/* ═══════════════════════════════════════════════════════════════════
 * 七、读不出来 / 不知道谁活着 —— 这两件事以前都会被「正常回收」掩盖
 *
 * 这一节守的是 2026-12-03 挖出来的三个缺陷。共同形状：
 * **代码看起来在「跳过出问题的那个」，实际把「出问题」当成了「确定没有」。**
 *
 *   ⑦a 读不出来的文件 → 旧代码只记一笔 skipped，删除循环照样 unlink
 *   ⑦b 目录里 readdir 失败 → 那棵子树没被枚举，而 rmDirSafe(recursive) 整棵删
 *   ⑦c 会话列表读失败/为空 → 空集合 = 一切皆孤儿 → 全部归档搬走
 *
 * 三个都用**注入**验（patch 掉对应 API，让被测代码真走到那条错误分支），
 * 不是复刻逻辑 —— 复刻只能证明「我理解的实现是对的」。
 * ═══════════════════════════════════════════════════════════════════ */

console.log('\n七、读不出来 / 不知道谁活着（三个「把异常当成空」的坑）');
{
  /* ── ⑦a 读不出来的文件，不许删 ── */
  const dirA = S('slim', 'unreadable-sess');
  fs.mkdirSync(dirA, { recursive: true });
  fs.writeFileSync(path.join(dirA, 'ok1.txt'), 'GOOD-ONE');
  fs.writeFileSync(path.join(dirA, 'ok2.txt'), 'GOOD-TWO');
  const SECRET = 'IRREPLACEABLE-MUST-SURVIVE-' + Date.now();
  const badFile = path.join(dirA, 'unreadable.txt');
  fs.writeFileSync(badFile, SECRET);
  /* 必须老化：否则「还在」可能只是因为「本来就不够旧」，跟注入无关 → 假绿 */
  ageTree(dirA);

  const origReadSync = fs.readFileSync.bind(fs);
  let patchHits = 0;
  fs.readFileSync = function (p, ...rest) {
    if (String(p).includes('unreadable.txt')) {
      patchHits++;
      const e = new Error('EACCES: permission denied, open ' + p);
      e.code = 'EACCES';
      throw e;
    }
    return origReadSync(p, ...rest);
  };
  let rA;
  try { rA = gc.runGc({ days: 0, maxFiles: 50 }); }
  finally { fs.readFileSync = origReadSync; }

  ok('⑦a 注入真的生效了（被测代码走到了抛错分支）', patchHits > 0, 'hits=' + patchHits);
  ok('⑦a 读不出来的那个文件还在（不许「没进包却删掉」）', fs.existsSync(badFile));
  ok('⑦a 它的内容一个字没少', fs.existsSync(badFile) && origReadSync(badFile, 'utf8') === SECRET);

  const zlib = await import('node:zlib');
  const packsA = fs.existsSync(S('_gc', 'slim')) ? fs.readdirSync(S('_gc', 'slim')) : [];
  const allText = packsA.map((p) => {
    try { return zlib.gunzipSync(origReadSync(path.join(S('_gc', 'slim'), p))).toString('utf8'); } catch { return ''; }
  }).join('\n');
  ok('⑦a 可读的那两个确实进了包（证明这一轮真的跑了打包）',
    allText.includes('GOOD-ONE') && allText.includes('GOOD-TWO'));
  ok('⑦a 读不出来的那个没进包（所以上一条「还在」才有意义）', !allText.includes('IRREPLACEABLE-MUST-SURVIVE'));
  ok('⑦a 目录里还有东西时不许删目录（整棵留着）', fs.existsSync(dirA));

  /* ── ⑦b 目录里某棵子树 readdir 失败 → 不许 recursive 整棵删 ── */
  const rootB = S('slim', 'deepfail-sess');
  const deepB = path.join(rootB, 'subdeep');
  fs.mkdirSync(deepB, { recursive: true });
  fs.writeFileSync(path.join(rootB, 'normal.txt'), 'NORMAL-PAYLOAD');
  const DEEP = 'DEEP-ONLY-COPY-MUST-SURVIVE';
  fs.writeFileSync(path.join(deepB, 'deep-only.txt'), DEEP);
  ageTree(rootB);      // 同上：够旧才谈得上「该不该删」

  const origReaddir2 = fs.readdirSync.bind(fs);
  let deepHits = 0;
  fs.readdirSync = function (p, ...rest) {
    const s = String(p).replace(/\\/g, '/');
    /* 只让 expandToFiles 那一次失败：否则 rmSync 也会因为读不了而删失败，
     * 那样「整棵被误删」这个危害就复现不出来，断言会变成假绿。 */
    if (s.endsWith('/slim/deepfail-sess/subdeep') && (new Error().stack || '').includes('expandToFiles')) {
      deepHits++;
      const e = new Error('EPERM: scandir ' + p);
      e.code = 'EPERM';
      throw e;
    }
    return origReaddir2(p, ...rest);
  };
  try { gc.runGc({ days: 0, maxFiles: 50 }); }
  finally { fs.readdirSync = origReaddir2; }

  ok('⑦b 注入真的生效了（expandToFiles 那一层抛过错）', deepHits > 0, 'hits=' + deepHits);
  ok('⑦b 没被枚举到的深层唯一副本还在（不许 recursive 一刀切）',
    fs.existsSync(path.join(deepB, 'deep-only.txt')));
  ok('⑦b 它的内容没丢',
    fs.existsSync(path.join(deepB, 'deep-only.txt'))
    && fs.readFileSync(path.join(deepB, 'deep-only.txt'), 'utf8') === DEEP);
  ok('⑦b 整个会话目录还留着（里面有没进包的东西）', fs.existsSync(rootB));

  /* ── ⑦c 会话列表读不出来 / 读成空 → 一个字都不许收 ── */
  const dirC = S('slim', 'live-sess');
  fs.mkdirSync(dirC, { recursive: true });
  fs.writeFileSync(path.join(dirC, 'x.txt'), 'LIVE-ARCHIVE-DATA');
  const liveSessJson = S('sessions', 'live-sess.json');
  fs.mkdirSync(S('sessions'), { recursive: true });
  fs.writeFileSync(liveSessJson, JSON.stringify({ id: 'live-sess' }));
  /* 归档必须够旧 —— 否则「归档还在」只是因为不够旧，guard 拆了也照样绿 */
  ageTree(dirC);

  /* 先验「读失败」这一支 */
  const origReaddir3 = fs.readdirSync.bind(fs);
  let sessHits = 0;
  fs.readdirSync = function (p, ...rest) {
    const s = String(p).replace(/\\/g, '/');
    if (s.endsWith('/.state/sessions')) {
      sessHits++;
      const e = new Error('EPERM: scandir ' + p);
      e.code = 'EPERM';
      throw e;
    }
    return origReaddir3(p, ...rest);
  };
  let rC;
  try { rC = gc.runGc({ days: 0, maxFiles: 50 }); }
  finally { fs.readdirSync = origReaddir3; }

  ok('⑦c 注入真的生效了（sessions 目录抛过错）', sessHits > 0, 'hits=' + sessHits);
  ok('⑦c 读不到会话列表 → 一个都不收（不是「全是孤儿」）', rC.total === 0, 'total=' + rC.total);
  ok('⑦c 明确标了 unknownLive（不许伪装成「干净的」）', rC.unknownLive === true);
  ok('⑦c 活会话的归档原封不动', fs.existsSync(dirC));

  /* 再验「读成功但空」这一支 —— 这才是最容易漏的：
   * 目录好好开着，只是那一刻没有 .json，空集合同样等于「全死」。
   *
   * 注意：不能简单改名成 `xxx.json.hidden` —— liveSessions 对
   * 「不以 . 或 _ 开头」的条目有个宽松兜底（<id>-<时间戳>.json 那种），
   * 会把它认回成会话 id。那不是 bug，是保守方向（宁可多认几个活会话）。
   *
   * 也不能只挪走这一个会话：准备段造的 liveA.json 还在里面，
   * 那样 sessions/ 非空、live 集合非空，测的就不是「空」这一支了
   * （第一版就栽在这——挪走一个还剩一个，total=2，断言红得莫名其妙）。
   * **要真正造出「空目录」，得把 sessions/ 连同 .trash 一起清空。** */
  const park = path.join(DIR, 'parked-sessions');
  fs.mkdirSync(park, { recursive: true });
  const parked = [];
  for (const sub of ['sessions', path.join('sessions', '.trash')]) {
    const d = S(sub);
    if (!fs.existsSync(d)) continue;
    for (const f of fs.readdirSync(d)) {
      if (sub === 'sessions' && f === '.trash') continue;
      const from = path.join(d, f);
      const to = path.join(park, sub.replace(/[\\/]/g, '_') + '__' + f);
      fs.renameSync(from, to);
      parked.push([from, to]);
    }
  }
  const leftInSessions = fs.existsSync(S('sessions'))
    ? fs.readdirSync(S('sessions')).filter((f) => f !== '.trash').length : 0;
  ok('⑦c 场景造对了：那一刻 sessions/ 里真的一个会话都没有',
    leftInSessions === 0, '还剩 ' + leftInSessions + ' 个 —— 那就没测到「空」这一支');

  let rC2;
  try { rC2 = gc.runGc({ days: 0, maxFiles: 50 }); }
  finally {
    for (const [from, to] of parked) { try { fs.renameSync(to, from); } catch {} }
  }

  ok('⑦c 会话目录读成功但一个会话都没有 → 同样一个都不收',
    rC2.total === 0, 'total=' + rC2.total);
  ok('⑦c 这一支也标 unknownLive', rC2.unknownLive === true);
  ok('⑦c 那一刻归档也完好', fs.existsSync(dirC));
  ok('⑦c 搬回来的会话没丢（用例自己也得干净）',
    fs.existsSync(liveSessJson) && fs.existsSync(S('sessions', 'liveA.json')));

  /* 反例：会话确实存在时，孤儿照样要收 —— 别把保护做成「什么都不干」 */
  const orphanD = S('slim', 'truly-orphan');
  fs.mkdirSync(orphanD, { recursive: true });
  fs.writeFileSync(path.join(orphanD, 'y.txt'), 'ORPHAN-DATA');
  ageTree(orphanD);   // 反例尤其不能靠毫秒运气
  const rC3 = gc.runGc({ days: 0, maxFiles: 50 });
  ok('⑦c 反例：真有孤儿时照样收（保护不许变成「永远不干活」）',
    !fs.existsSync(orphanD), 'orphan still exists=' + fs.existsSync(orphanD));
  ok('⑦c 反例：这一轮没标 unknownLive', !rC3.unknownLive);
}

console.log('\n' + (fail ? '✗ ' + fail + ' 项没过' : '✓ 全部通过') + '（' + pass + ' 过 / ' + fail + ' 挂）');
if (bad.length) { console.log('\n没过的是：'); bad.forEach((b) => console.log('  · ' + b)); }

/* 清场 */
try { fs.rmSync(DIR, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);
