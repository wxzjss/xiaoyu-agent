import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { join } from 'node:path';
import { config } from './config.mjs';

/**
 * 【2026-11-18 加·孤儿回收（mem-gc）】
 *
 * ── 为什么要它 ──────────────────────────────────────
 * 实测这台机器（2026-11-18）：
 *   chronicle   5871 个文件，**5839 个是孤儿**（84.3% 空间 / 77.7MB 里的 65.5MB）
 *   selfnote    65 个里 64 个孤儿（98.5%）
 *   folded / slim / tool-out 也各有一半以上
 *
 * 根因不是「忘了写清理」，是**清理从来没被设计过**：
 * `mem-rotate` 只管 memory-archive 和两个 .trash，别的目录一个都没覆盖；
 * 而删会话的时候只删 sessions/<id>.json，**不会顺手清掉这六个目录里属于它的那份**。
 * 所以每跑一次测试会话就留一堆，越积越多 —— 这是唯一会随时间恶化的地方。
 *
 * ── 为什么不直接删 ──────────────────────────────────
 * 主人的规矩是「不删，只压缩」（mem-rotate 文件头写着）。这里照办，但分两类：
 *
 *   ① 打包类（先 gz 再删，随时能还原）：chronicle / folded / selfnote
 *      这三样都是「对话的衍生内容」—— 史书、压缩存档、她亲手写的笔记。
 *      万一哪天主人想翻某个删掉的会话，从 .gz 里还能捞出来。
 *
 *   ② 打包类（先 gz 再删，随时能还原）：chronicle / folded / selfnote / slim / tool-out
 *      这五样都是**唯一副本**：
 *        · chronicle / folded / selfnote 是「对话的衍生内容」—— 史书、压缩存档、她亲手写的笔记。
 *        · slim 是「工具输出的瘦身原文」。占位行里写着「整份 .state/slim/x/0007-tool.txt，
 *          要原文用 read_file 读它」—— **那就是唯一的一份**。实测全局 12400 个真原文、
 *          26MB，除了 slim 目录哪儿都没有。
 *        · tool-out 是「工具输出的完整原文」，同样是唯一一份。实测 1356 个文件 42.9MB，
 *          在会话正文里抽样 60 个，**一个都找不到全文**。
 *
 * 【2026-11-26 修·不能直删】原来 slim / tool-out 是 mode:'drop'，理由写着
 * 「这两个是工具输出的副本，会话 json 里本来就有截断版，工具重跑也能重生」——
 * **两条理由都是假的**：
 *   ① 会话 json 里只有**占位行/截断版**，不是原文。抽样验证：slim 那 300 个文件里
 *      198/200 在会话正文里找不到；tool-out 60/60 找不到。
 *   ② 「重跑能重生」对已经跑过的旧会话不成立 —— 命令的输出本身就不是确定性的
 *      （时间戳、文件状态、git hash 全在变），重跑得到的是另一个东西。
 * 主人的规矩是「不删，只压缩」。既然它俩是唯一副本，就必须打包，不许直删。
 *
 *   ③ 绝不碰：memory/
 *      那是主人的记忆本。**哪怕会话没了，记忆本也可能是唯一的一份**。
 *      宁可多占几十兆，也不许自动清掉一个字。这条是硬约束，不给开关。
 *
 * ── 安全阀（缺一不可，宁可漏删不可误删） ──────────────
 *   · 只认已知的目录与文件名形态（下面 KINDS 里写死的）
 *   · 孤儿判定 = 会话 id 不在 sessions/ 里，**也不在 sessions/.trash 里**
 *     （移进回收站的会话还可能被还原，它的档案不能当成孤儿）
 *   · 必须超过 days 天没动（默认 14 天）—— 刚删的会话，主人可能明天就后悔
 *   · 一次最多处理 maxFiles 个（默认 3000），别一口气卡死事件循环
 *   · dryRun 能先看清单，不写一个字
 */

/** 目录 → 怎么处理。表里没有的目录，这个模块一个字都不碰。 */
const KINDS = [
  {
    /* 史书：docs/<会话>.jsonl，另有 index/ 和 manifest.json 不能动 */
    rel: 'chronicle/docs',
    match: /^(.+)\.jsonl$/,
    mode: 'pack',
    /* 这些不是会话 id，是索引的伴生文件 */
    skip: /^(index|manifest)/,
  },
  {
    /* 【2026-11-26 加·128MB 的纯垃圾】
     * 史书倒排索引 chronicle/index/<会话>.json，跟 docs 一一对应。
     * 实测 6011 个文件 128.3MB，其中 **5929 个是孤儿 117.4MB** —— 占了整个 .state 的
     * 差不多一半，而 KINDS 原来只写了 `chronicle/docs`，index 一个都没人管。
     *
     * 为什么敢收：index 是**纯派生数据**，chronicle.mjs 的 buildChronicle 会按 docs
     * 重新算出来（force 模式全量重建）。丢了不是丢数据，是丢「省下来的重建时间」。
     * 而且 `default.json`（界面用的那本）和 `manifest.json` 必须留着 —— skip 掉。 */
    rel: 'chronicle/index',
    match: /^(.+)\.json$/,
    mode: 'pack',
    skip: /^(default|manifest|_last)$/,
  },
  {
    /* 压缩存档：<会话>.md 或 <会话>/ 目录 */
    rel: 'folded',
    match: /^(.+)\.md$/,
    mode: 'pack',
  },
  {
    /* 她亲手写的压缩记忆完整存档 */
    rel: 'selfnote',
    match: /^(.+)\.txt$/,
    mode: 'pack',
  },
  {
    /* 工具输出瘦身原文：<会话>/ 目录
     * 【2026-11-26 改·drop → pack】这是唯一副本，不是副本的副本（见文件头）。 */
    rel: 'slim',
    dirMode: true,
    mode: 'pack',
  },
  {
    /* 工具输出原始件：<会话>/ 目录
     * 【2026-11-26 改·drop → pack】同上，会话正文里找不到全文。 */
    rel: 'tool-out',
    dirMode: true,
    mode: 'pack',
  },
  /* ══════════════════════════════════════════════════════════
   * 【2026-11-30 加·三个 1.4GB 的大目录，此前没有任何人管】
   *
   * 实测（2026-11-29）：genimg 704MB / images 414MB / outbox 309MB。
   * 三者都不在上面的表里 —— 也就是说 mem-gc 从来没看过它们一眼，
   * 磁盘就靠主人自己清。而它们的性质完全不同，得分开处理：
   *
   *   · images/<会话id>/   —— **按会话 id 分目录**，判据跟 slim 一样：
   *     会话 id 不在 sessions/（含 .trash）就是孤儿。可以直接复用原有逻辑。
   *
   *   · genimg/<file>      —— **文件名不带会话 id**（`<时间>-<提示>-<hash>.png`），
   *     没法按 id 判。但它是**生图结果的唯一副本**（生成一次约 40 秒，
   *     重跑也未必同一张），所以判据必须是「活会话正文里有没有引用这个文件名」。
   *
   *   · outbox/<file>      —— 同样是平铺、同样不带 id，文件名 `o-<hash>-<原名>`。
   *     会话里存的是 `"key":"o-xxx-yyy.mp4"`，属于**明确的引用关系**。
   *     同 genimg：被引用的一律不许动。
   *
   * 后两者的判据都是「**活会话没引用过**」，实现见 liveReferencedNames()。
   * 三者都走 `mode:'pack'`（不直删）：它们是唯一副本，压缩了还能翻回来。
   * ══════════════════════════════════════════════════════════ */
  {
    /* 会话相关的图：.state/images/<会话id>/<hash>.<ext>
     * 判据同 slim：目录名就是会话 id。 */
    rel: 'images',
    dirMode: true,
    mode: 'pack',
    /* 目录名是会话 id → 交给通用的「id 不在 live 里」判定 */
    idFromDir: true,
  },
  {
    /* 生图结果：平铺文件，**没有会话 id**，只能按「活会话有没有引用」判 */
    rel: 'genimg',
    match: /^(.+)$/,
    mode: 'pack',
    /* 不看 id，看引用 */
    refCheck: true,
    /* `_tmp` 是浏览器临时配置目录，不是图；空目录也别当条目 */
    skip: /^(_tmp|\.)/,
  },
  {
    /* 兜底箱：发出去的文件抄一份在这儿。平铺，按引用判。 */
    rel: 'outbox',
    match: /^o-([a-f0-9]{6,})-.*$/i,
    mode: 'pack',
    refCheck: true,
    skip: /^(_|\.)/,
  },
];

/** 绝不自动清理的目录（写在这里是为了让人一眼看到这条硬约束） */
export const NEVER_TOUCH = ['memory', 'memory-archive', 'sessions'];

/**
 * 【2026-11-18 加】测试残留：不用等 days 天，看到就能收。
 *
 * 为什么单独拎出来：`__probe_compact_note_12452.txt` 这种是**检查脚本自己造的**，
 * 会话 id 叫 `__probe_*` / `test-<pid>`，永远不可能是主人要恢复的东西。
 * 而 days=14 的保护期是为了「刚删的会话主人可能明天后悔」——
 * 这条理由对测试残留完全不成立。
 *
 * 实测：光 selfnote 里就积了 72 个这种文件，每个 check 一跑就多几个。
 * 这也是为什么 selfnote 的孤儿率能到 98.5% —— 大头全是测试垃圾。
 */
const TEST_ARTIFACT = /^(__probe|_probe|probe_|test-\d)/;

function stateDir() {
  return join(config.dataDir, '.state');
}

/**
 * 现在还有哪些会话「算活着」。
 * 包括 sessions/ 里的，也包括 sessions/.trash 里的 —— 回收站里的还能还原。
 *
 * ══ 【2026-12-03 修·读不到会话目录 = 「一台机器上所有会话都死了」】══
 *
 * 原来两处 `catch { continue; }` —— 读目录失败就当这个目录里没有会话。
 * 而它的返回值直接决定「谁是孤儿」：**集合为空 = 一切都是孤儿**。
 * 于是杀软锁、权限抖动、磁盘故障造成的**一次 readdir 失败**，
 * 就会让 slim / folded / chronicle / images 里**全部**归档被判孤儿、
 * 打包并从原位置搬走。
 *
 * 实测（注入 sessions 目录 readdir 抛 EPERM，隔离目录）：
 *   · 会话 `sessLive.json` 好端端躺在那儿；
 *   · 它的 `slim/sessLive/` 与 `folded/sessLive.md` 却双双被收走。
 *
 * 而且这条最阴的地方是：**它看起来完全正常**。日志只会说「回收了 N 个孤儿」，
 * 主人要等到翻某个老会话发现压缩存档不见了才会察觉。
 *
 * 修法：读失败**不许当成空**。返回 null 表示「不知道谁活着」，
 * 调用方见到 null 就整轮放弃回收（宁可这次不回收，也不能瞎删）。
 */
function liveSessions() {
  const set = new Set();
  let anyFailed = false;
  for (const rel of ['sessions', join('sessions', '.trash')]) {
    const dir = join(stateDir(), rel);
    let list = [];
    try {
      /* 主 sessions 目录必须存在；.trash 不存在是正常的（新建的库还没有） */
      if (!fs.existsSync(dir)) {
        if (rel === 'sessions') { anyFailed = true; break; }
        continue;
      }
      list = fs.readdirSync(dir);
    } catch {
      /* 读不了 → 不知道谁活着。主目录失败是致命的，.trash 失败也算不可信：
       * 回收站里的会话一样可能被恢复，漏掉它们就是误删。 */
      anyFailed = true;
      break;
    }
    for (const f of list) {
      const m = /^(.+)\.json$/.exec(f);
      /* 【2026-11-26 修·trash 里的文件名带时间戳，剥掉后缀才是会话 id】
       * 实测 sessions/.trash 的 33 个 json 全叫 `<id>-<13位毫秒>.json`。
       * 原来直接把 m[1] 塞进 set，得到的是 'smwukm7jvqpoz-1795517427541' 这整串，
       * 后面 live.has('smwukm7jvqpoz') 永远查不到 —— 于是「回收站里还能还原的会话」
       * 的 chronicle/folded 被当成孤儿打包清掉。上面注释写着「也认 .trash 里能还原的会话」，
       * 但那行代码从这里诞生起就没生效过。
       * 实测：32 个会话 id 被漏，连带 21 个 chronicle/docs 文件误判孤儿。 */
      if (m) set.add(m[1].replace(/-\d{10,}$/, ''));
      /* .trash 里可能被改成 <id>.json.bak 之类，宽松一点也认 */
      else if (!f.startsWith('.') && !f.startsWith('_')) {
        const m2 = /^([A-Za-z0-9_-]{6,})/.exec(f);
        if (m2) set.add(m2[1].replace(/-\d{10,}$/, ''));
      }
    }
  }
  /* null = 不知道谁活着 → 调用方必须整轮放弃（见上面那段注释） */
  if (anyFailed) return null;
  /**
   * 【2026-12-03 加·读成功但一个会话都没有，同样不可信】
   *
   * 上面挡的是「读不出来」。但还有第二种情况：**读成功、返回空数组**。
   * 这在这台机器上不代表「服务器上真的没有会话」——
   * 杀软扫描、同步盘、目录刚被别的进程重建、测试脚本删光会话，
   * 都会留下这个瞬间状态。而空集合的语义是「所有会话都死了」，
   * 拿它去判孤儿就是一次性把整台机器的压缩存档全搬走。
   *
   * 判据：一个正常在用的库不可能一条会话都没有。宁可这一轮不回收
   * （下一轮就好了），也绝不基于「我刚才看到 0 个会话」去删东西。
   */
  if (!set.size) return null;
  return set;
}

/**
 * 【2026-11-30 加·「被活会话引用」的集合】
 *
 * 为什么需要这个：`genimg/` 和 `outbox/` 的文件名**不带会话 id**
 * （`<时间>-<提示>-<hash>.png`、`o-<hash>-<原名>`），没法像 slim 那样
 * 「看 id 在不在 sessions 里」就判定孤儿。
 *
 * 但它们**恰恰被会话历史按文件名引用**：outbox 是 `"key":"o-xxx-yyy.mp4"`，
 * genimg 是正文里一行绝对路径。只要活会话里出现过这个文件名，
 * 删了就是「主人翻老会话，图变成裂图」。
 *
 * 所以判据反过来：**扫一遍所有活会话的正文，把出现过的文件名收进集合**，
 * 不在集合里的才算孤儿。宁可漏删（留着占地方），绝不误删（图没了）。
 *
 * 只扫活会话（含回收站），不扫已删的 —— 已删会话的引用不再有界面入口。
 * 正文可能很大，用 `indexOf` 逐个查太慢，所以整体拼一个大串查一次。
 */
function liveReferencedNames(live) {
  const names = new Set();
  if (!live || !live.size) return names;
  const hay = [];
  for (const rel of ['sessions', join('sessions', '.trash')]) {
    const dir = join(stateDir(), rel);
    let list = [];
    try { list = fs.readdirSync(dir); } catch { continue; }
    for (const f of list) {
      if (!f.endsWith('.json') || f.includes('.bak')) continue;
      const id = f.slice(0, -5).replace(/-\d{10,}$/, '');
      if (!live.has(id)) continue;
      try { hay.push(fs.readFileSync(join(dir, f), 'utf8')); } catch {}
    }
  }
  /* 统一小写 + 正斜杠：Windows 路径两种写法都会出现 */
  const blob = hay.join('\n').toLowerCase().replace(/\\/g, '/');
  return { has: (n) => blob.includes(String(n).toLowerCase()) };
}

/**
 * 把一个待回收项展开成「文件清单」。
 *
 * 【2026-11-26 加·目录形态也要打包】slim / tool-out 是 `<会话id>/` 目录，
 * 里面几百上千个小文件。原来 packToGz 只认文件，目录项既没被打包、
 * 也没被删（runGc 的直删分支已经拆掉了）—— 等于白扫一遍。
 * 现在统一展开：目录递归取文件，每个文件的相对路径一起记进包里。
 *
 * @returns {Array<{path:string, name:string, rel:string}>}
 */
function expandToFiles(item) {
  if (!item.isDir) return [{ path: item.path, name: item.name, rel: item.name }];
  const out = [];
  const walk = (dir, prefix) => {
    let list = [];
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      const fp = join(dir, e.name);
      const rel = prefix ? prefix + '/' + e.name : e.name;
      if (e.isDirectory()) walk(fp, rel);
      else if (e.isFile()) out.push({ path: fp, name: item.name + '/' + rel, rel });
    }
  };
  walk(item.path, '');
  return out;
}

/**
 * 打包一批文件成 .jsonl.gz（每行 {name, path, text}），成功才删。
 *
 * 【2026-11-26 改】返回真实释放的字节数，别让调用方拿「目录总大小」糊弄。
 * 原来 runGc 是 `freed += files.reduce((s,f)=>s+f.size,0)`，那在目录形态下
 * 算的是 dirSize() 的总和 —— 只要有文件读不出来被跳过，实际没那么大，
 * 日志就会虚报「释放了 X MB」。这里改成按**真正删掉的文件**累加。
 */
function packToGz(files, outPath) {
  if (!files.length) return { packed: 0, bytes: 0, freedBytes: 0, skipped: 0, lossy: 0 };
  const base = stateDir();
  const lines = [];
  /* 展开目录，把所有真实文件摊平 */
  const flat = [];
  for (const f of files) for (const x of expandToFiles(f)) flat.push(x);
  if (!flat.length) return { packed: 0, bytes: 0, freedBytes: 0, skipped: 0, lossy: 0 };
  let skipped = 0;
  let lossy = 0;
  /**
   * ══ 【2026-12-03 修·读不出来的文件被「打包成功」顺手删掉了】══
   *
   * 下面这个删除循环原来遍历的是 `flat`（展开后的**全部**文件），
   * 而 `skipped` 只是在读取阶段 `+= 1` 记了一笔 —— 它**没有**把文件从删除列表里摘掉。
   * 于是：读不出来 → 没进包 → 原件照样 unlink。
   *
   * 而 mem-gc.mjs:506 那行日志写的是「读不出来，**没进包也没删**」——
   * 那句话是假的。实测（注入 readFileSync 抛 EACCES）：
   *   原树 3 个文件（其中 1 个读不出来）→ packed=3、目录整棵被删、
   *   包里只有 2 行，那个文件连同内容永久消失。
   *
   * 更狠的是目录形态：`expandToFiles` 里 readdir 失败会直接 return，
   * 那棵子树**一个文件都没枚举到**，而后面 `rmDirSafe(f.path)` 是
   * `rmSync(recursive, force)` —— 整棵子树连内容一起没了，连 skipped 都不加。
   *
   * 这些目录装的是 slim / tool-out / genimg / images / outbox，
   * 全都是**唯一副本**（生图重跑也不一定同一张）。
   *
   * 修法：单独记一份「真正进了包」的清单，删除只遍历这一份。
   */
  const packedFiles = [];
  for (const f of flat) {
    try {
      /**
       * 【2026-11-30 修·二进制文件按 utf8 读会被毁掉】
       *
       * 原来这里无条件 `readFileSync(f.path, 'utf8')`。对纯文本没问题，
       * 但**一旦打包目录里出现二进制（PNG/JPG/PDF…），这一步是破坏性的**：
       * 非法 UTF-8 字节会被替换成 U+FFFD，写进包里的已经不是原文件了。
       *
       * 实测那张 5.9MB 的 PNG：按 utf8 读再写回 → 10.8MB，逐字节比对 false。
       * 而且**没有任何报错** —— `packed` 照样加一、原文件照样被删。
       * 也就是说：「打包成功」这四个字背后，图已经废了，还查不出来。
       *
       * 现在按**字节能不能原样往返**来判，不按扩展名（扩展名会骗人）：
       *   · 能往返 → 还是 `text` 字段，**包格式跟以前完全一样**，老包仍能读；
*   · 不能往返 → 改存 `b64` 字段（base64），恢复时 `Buffer.from(b64,'base64')`。
      * 老包（纯 `text`）仍然能读；新包里的 `b64` 行要按二进制取。
      * 【2026-12-04 更新】**解包入口已经有了**：`scripts/restore-pack.mjs`
      * （`--list` 看有什么、`--get <相对路径>` 捞一份、`--all --out <目录>` 全导；
      *  默认只读，绝不覆盖已存在的文件）。它认这里的 `b64`，也认 maintenance 那边的
      * `{path,text}`，两种包格式都能吃。门禁 `check-restore-pack.mjs` 15 条盯着。
      * 这里只保证「包里存的东西逐字节等于原文件」，并把字段名写清楚。
       *
       * 为什么不在 KINDS 里直接禁止二进制目录：genimg / images / outbox
       * 恰恰是**唯一副本**（生成一张图要 40 秒，重跑也不一定同一张），
       * 不能因为"格式不支持"就不回收，只能把格式补上。
       */
      const buf = fs.readFileSync(f.path);
      const asText = buf.toString('utf8');
      const reversible = buf.equals(Buffer.from(asText, 'utf8'));
      const rec = {
        name: f.name,
        path: String(f.path).replace(base, ''),
      };
      if (reversible) rec.text = asText;
      else { rec.b64 = buf.toString('base64'); lossy += 1; }
      lines.push(JSON.stringify(rec));
      packedFiles.push(f);      // ← 只有进了包的才允许删
    } catch { skipped += 1; /* 读不出来的跳过，也不许删（见上面那段注释） */ }
  }
  if (!lines.length) return { packed: 0, bytes: 0, freedBytes: 0, skipped, lossy };
  const gz = zlib.gzipSync(Buffer.from(lines.join('\n'), 'utf8'), { level: 6 });
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const tmp = outPath + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, gz);
  fs.renameSync(tmp, outPath);      // 先落稳再删原件，绝不留半个包
  let packed = 0;
  let freedBytes = 0;
  for (const f of packedFiles) {
    /* 【不许静默】原来的 `catch {}` 会把「文件明明还在、却算进了 freed」盖住。
     * 现在只有真删成功才计字节，删失败也计一笔账，让调用方知道。 */
    try {
      const sz = fs.statSync(f.path).size;
      fs.unlinkSync(f.path);
      packed += 1;
      freedBytes += sz;
    } catch { /* 删不掉 = 没释放，本来就不该计进去 */ }
  }
  /* 目录形态的壳子：里面清空了，把空目录也收掉（收不掉不算失败，下次再试） */
  for (const f of files) {
    if (!f.isDir) continue;
    /**
     * ══ 【2026-12-03 修·只有「整棵子树都干净了」才能删目录】══
     *
     * 原来这里无条件 `rmDirSafe(f.path)`（= rmSync recursive force）。
     * 只要这个目录里**有一个**文件读不出来，或者 expandToFiles 的 readdir 失败
     * 让某棵子树根本没被枚举到，这一刀就会把剩下的一切连内容一起抹掉。
     *
     * 现在先看一眼：目录里还有东西就说明有文件没进包（或读不出来），
     * 那就**整个留着**，下次再收。宁可多占一轮空间，绝不冒删掉唯一副本的险。
     */
    try {
      const left = fs.readdirSync(f.path);
      if (left.length) continue;     // 还有东西 → 有文件没被收走，目录不许删
    } catch { continue; }            // 读不了这个目录 → 更不许删
    try { rmDirSafe(f.path); } catch {}
  }
  return { packed, bytes: gz.length, freedBytes, skipped, lossy };
}

/**
 * 扫一遍，返回该回收什么。**只统计，不动手。**
 *
 * @param {{days?: number, maxFiles?: number}} opts
 */
export function scanGc({ days = 14, maxFiles = 3000 } = {}) {
  const base = stateDir();
  const live = liveSessions();
  /**
   * ══ 【2026-12-03 修·不知道谁活着就整轮别动】══
   *
   * `liveSessions()` 读不出会话目录时返回 null（原因见那个函数注释）。
   * 这时**必须**直接收工：空集合的语义是「所有会话都死了」，
   * 拿它去判孤儿 = 把整台机器的压缩存档、工具原文、生成图全部搬走。
   *
   * 返回的 `unknownLive:true` 让上层能显式说「这次没回收，因为读不到会话列表」，
   * 而不是打一行「没有要回收的孤儿 —— 干净的」把真相盖掉。
   */
  if (live === null) {
    return {
      items: [], total: 0, totalBytes: 0, testN: 0, testBytes: 0,
      deferred: 0, byKind: {}, missing: [], cutoffDays: days, unknownLive: true,
    };
  }
  /* 【2026-11-30 加】只有存在 refCheck 类条目时才去拼那坨正文 ——
   * 拼一次要读全部活会话，没必要为用不到的表白付这笔钱。 */
  const REF = KINDS.some((k) => k.refCheck) ? liveReferencedNames(live) : null;
  const cutoff = Date.now() - days * 86400000;
  const found = [];
  const missing = [];

  for (const k of KINDS) {
    const dir = join(base, k.rel.replace(/\//g, path.sep));
    if (!fs.existsSync(dir)) { missing.push(k.rel); continue; }
    let list = [];
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }

    for (const e of list) {
      const fp = join(dir, e.name);

      /* ── 目录形态（slim/<id>/、tool-out/<id>/、folded/<id>/、images/<id>/） ── */
      if (e.isDirectory()) {
        if (e.name.startsWith('_')) continue;         // _packed / _gc 这些是收纳盒
        /* images/ 的目录名就是会话 id —— 跟 slim 一样按 id 判；
         * 其它 dirMode 表项（目前只有 images 带这个标记）走同一条路。
         * 注意：genimg 的 `_tmp/` 是浏览器临时配置，skip 已经挡掉。 */
        if (live.has(e.name)) continue;
        let st;
        try { st = fs.statSync(fp); } catch { continue; }
        /* 测试残留不受 days 保护（它不可能是主人要恢复的数据） */
        const isTest = TEST_ARTIFACT.test(e.name);
        if (!isTest && st.mtimeMs >= cutoff) continue;   // 还新鲜，可能是别人正在写
        found.push({ kind: k.rel, name: e.name, path: fp, isDir: true, size: dirSize(fp), mode: k.mode, isTest });
        continue;
      }

      if (!e.isFile()) continue;
      if (k.kindIsDirOnly) continue;
      if (k.skip && k.skip.test(e.name)) continue;
      const m = k.match ? k.match.exec(e.name) : null;
      if (!m) continue;
      const id = m[1];

      /* 【2026-11-30 加·两种新的「该不该收」判据】
       * 老逻辑只有一条：`id 不在 live 里`。它对 slim / folded / chronicle 成立
       * （文件名/目录名就是会话 id），但 genimg / outbox 的文件名里根本没有 id。 */
      if (k.refCheck) {
        /* 被活会话引用过的一律不动 —— 删了就是「翻老会话看到裂图」 */
        if (REF && REF.has(e.name)) continue;
      } else if (!k.idFromDir) {
        if (live.has(id)) continue;
      }
      let st;
      try { st = fs.statSync(fp); } catch { continue; }
      const isTest = TEST_ARTIFACT.test(id) || TEST_ARTIFACT.test(e.name);
      if (!isTest && st.mtimeMs >= cutoff) continue;
      found.push({ kind: k.rel, name: e.name, path: fp, isDir: false, size: st.size, mode: k.mode, isTest });
    }
  }

  /* 大的先处理：一次限流时，优先清占地方最多的 */
  found.sort((a, b) => b.size - a.size);
  const over = found.length > maxFiles ? found.length - maxFiles : 0;
  const take = found.slice(0, maxFiles);

  const byKind = {};
  let testN = 0;
  let testBytes = 0;
  for (const f of found) {
    if (!byKind[f.kind]) byKind[f.kind] = { n: 0, bytes: 0, test: 0 };
    byKind[f.kind].n++;
    byKind[f.kind].bytes += f.size;
    if (f.isTest) { byKind[f.kind].test++; testN++; testBytes += f.size; }
  }

  return {
    items: take,
    total: found.length,
    totalBytes: found.reduce((s, f) => s + f.size, 0),
    testN,
    testBytes,
    deferred: over,
    byKind,
    missing,
    cutoffDays: days,
  };
}

function dirSize(dir) {
  let n = 0;
  let list = [];
  try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return 0; }
  for (const e of list) {
    const fp = join(dir, e.name);
    try {
      if (e.isDirectory()) n += dirSize(fp);
      else if (e.isFile()) n += fs.statSync(fp).size;
    } catch {}
  }
  return n;
}

function rmDirSafe(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }); return true; } catch { return false; }
}

/**
 * 真跑回收。
 *
 * @param {{days?: number, maxFiles?: number, dryRun?: boolean, onProgress?: Function}} opts
 */
export function runGc({ days = 14, maxFiles = 3000, dryRun = false, onProgress = null } = {}) {
  const scan = scanGc({ days, maxFiles });
  /**
   * ══ 【2026-12-03 加·读不到会话列表 = 一个字都不许删】══
   *
   * 这条挡在 dryRun 分支**前面**：连「清单」都不该给 —— 给出来就会有人照着它去删。
   * 真跑时更是一步都不许动，直接返回一个显式的 unknownLive。
   */
  if (scan.unknownLive) {
    try {
      console.warn('[mem-gc] 拿不到可信的会话列表（sessions/ 或 .trash 读不出来，'
        + '或者读出来一个会话都没有），这一轮**一个都没回收** —— '
        + '不知道谁还活着的时候，空集合等于「全是孤儿」');
    } catch {}
    return {
      ...scan, dryRun, packed: 0, dropped: 0, freed: 0, files: [],
      unknownLive: true,
    };
  }
  if (dryRun) {
    return { ...scan, dryRun: true, packed: 0, dropped: 0, freed: 0, files: [] };
  }

  const tag = new Date().toISOString().slice(0, 10);
  const outDirs = [];
  let packed = 0;
  let dropped = 0;
  let freed = 0;

  /* 打包类：按 kind 分组，每组打一个包（顺序处理，别把事件循环堵死） */
  /* 【2026-11-26 改】原来这里写死了三个 rel 且带 `&& !f.isDir`，
   * 于是 slim / tool-out 的目录项**从来没被打包过**。现在改成「凡是 mode==='pack'
   * 的 KINDS 都走这条路」，目录项也一起展开打包。 */
  for (const k of KINDS) {
    if (k.mode !== 'pack') continue;
    const files = scan.items.filter((f) => f.kind === k.rel);
    if (!files.length) continue;
    const out = join(stateDir(), '_gc', k.rel.replace(/\//g, path.sep), 'gc-' + tag + '.jsonl.gz');
    /* 同一天跑两次 → 加序号，绝不覆盖（跟 mem-rotate 的教训一致） */
    let target = out;
    for (let i = 2; fs.existsSync(target) && i < 1000; i++) {
      target = out.replace(/\.jsonl\.gz$/, '-' + i + '.jsonl.gz');
    }
    const r = packToGz(files, target);
    if (!r.packed) {
      /* 【不许静默】一个都没打进去 = 一个都没删。必须留痕，别让人以为清干净了。 */
      try { console.warn('[mem-gc] ' + k.rel + ' 什么都没打进包（' + files.length + ' 项），一个都没删'); } catch {}
      continue;
    }
    packed += r.packed;
    /* 【2026-11-26 改】按「真删掉的文件字节」累加，不再用目录总大小估。
     * 目录形态下有文件读不出来被跳过时，后者会虚报释放量。 */
    freed += r.freedBytes;
    if (r.skipped > 0) {
      try { console.warn('[mem-gc] ' + k.rel + ' 有 ' + r.skipped + ' 个文件读不出来，没进包也没删'); } catch {}
    }
    /* 【2026-11-30 加】有二进制进了包就报一声 —— 不是错误，但要让人知道
     * 这个包里存的是 base64 而不是 text（还原时按 b64 取）。 */
    if (r.lossy > 0) {
      try { console.log('[mem-gc] ' + k.rel + ' 有 ' + r.lossy + ' 个二进制文件（按 base64 存进包，原字节逐字节一致）'); } catch {}
    }
    outDirs.push(target);
    if (onProgress) { try { onProgress({ step: 'pack', kind: k.rel, packed: r.packed, file: target }); } catch {} }
  }

  /* 直删类：只剩 mode==='drop' 的（当前 KINDS 里已经没有条目用它了）。
   * 留着这条分支是为了以后真出现「副本的副本」时不用重写；但**不许有新条目随便进来**，
   * 进之前先证明「会话正文里有逐字全文」—— 2026-11-26 就是这么发现 slim/tool-out 被冤枉的。 */
  for (const f of scan.items) {
    if (f.mode !== 'drop') continue;
    if (rmDirSafe(f.path)) { dropped++; freed += f.size; }
  }

  return {
    total: scan.total,
    /* 【2026-11-26 加】把「扫出来一共多少字节」也带出去 —— 门禁要用它
     * 验「报的释放量不许超过实际扫到的」，否则虚报没人能发现。 */
    totalBytes: scan.totalBytes,
    packed,
    dropped,
    freed,
    files: outDirs,
    byKind: scan.byKind,
    deferred: scan.deferred,
    cutoffDays: days,
  };
}

export default { scanGc, runGc, NEVER_TOUCH };
