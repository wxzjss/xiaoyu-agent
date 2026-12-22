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
  {
    /* 【2026-12-22 加·生视频结果】跟 genimg 同一性质：平铺、文件名不带会话 id、
     * 是生成结果的唯一副本（重跑也不一定同一段），只能按「活会话有没有引用」判。
     * 不登记在这里就会变成第三个没人收的收纳盒。 */
    rel: 'genvideo',
    match: /^(.+)$/,
    mode: 'pack',
    refCheck: true,
    skip: /^(_|\.)/,
  },
];

/** 绝不自动清理的目录（写在这里是为了让人一眼看到这条硬约束） */
export const NEVER_TOUCH = ['memory', 'memory-archive', 'sessions'];

/**
 * ══ 【2026-12-04 加·`_gc` 收纳盒自己的重复包】══
 *
 * `mem-gc.mjs:481` 那句 `if (e.name.startsWith('_')) continue;` 让 `_gc` **永远不会被
 * 自己扫到** —— 收纳盒本来就是这个意思（打包终点站，不该被无限往下套娃）。
 * 但「永远不扫」和「永远不清」是两件事：实测 `_gc` 已经 22 包 125MB，最老的 11-18 的，
 * 而且**没有任何上限**。这个模块只管往里搬，从来不管搬进去多少。
 *
 * 那 22 个包里，有三对是**md5 完全相同**的重复包：
 *   folded/gc-2026-11-29.jsonl.gz   vs -2   4a62111dec95…   mtime 差 6分52秒
 *   slim/gc-2026-11-29.jsonl.gz     vs -2   6cb57e8fe9fc…   mtime 差 7分03秒
 *   tool-out/gc-2026-11-29.jsonl.gz vs -2   61db9d5b4b29…   mtime 差 7分22秒
 * 成因是**维护任务无并发锁**（见 `scripts/maint.mjs` 的 acquireLock）：两轮同时进来，
 * 都在对方删完之前扫到了同一批文件，各自打了一份包。已给 maint 加锁，但**历史重复包
 * 还在**，得有人收。
 *
 * 判据（保守到近乎胆小）：
 *   · **只删「内容完全相同」的**：逐个 md5 比，且**解压后逐字节比**。
 *     不同字节的一律不碰 —— 同名不同内容是最危险的情况（mem-rotate 那次教训）。
 *   · **每组至少留一份**：按 mtime 留最老的（最老的通常是最接近原始数据的那次），
 *     其余同内容的才删。
 *   · **只走 `.trash`，不 unlink**：主人规矩「不删，只压缩」。
 *     删成功的再校验 `existsSync`（本机 rmSync 被 shim 成丢回收站，部分失败不抛错）。
 *   · **目录不存在 / 读不出一个包，一个字都不动**。
 *
 * 明确**不做**的事：按天数/体积淘汰超期包。
 * 那些包是**唯一副本**（原件早删了），超期不等于没人要 —— 主人的老会话随时可能翻。
 * 这一条宁可让 `_gc` 慢慢长，也不许自动清掉还没人验证过的东西。
 */
export function dedupeGcPacks({ dryRun = false } = {}) {
  const root = join(stateDir(), '_gc');
  if (!fs.existsSync(root)) return { groups: 0, dropped: 0, freed: 0, files: [] };

  /* 收全部包：`_gc/<kind>/gc-<日期>[-N].jsonl.gz`，kind 可能带子目录 */
  const packs = [];
  const walk = (d) => {
    let list = [];
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      const fp = join(d, e.name);
      if (e.isDirectory()) { walk(fp); continue; }
      if (e.isFile() && e.name.endsWith('.jsonl.gz')) packs.push(fp);
    }
  };
  walk(root);
  if (packs.length < 2) return { groups: 0, dropped: 0, freed: 0, files: [] };

  /* 按「同一目录下、去掉 -N 后缀」分组 —— 只跟同目录同日期序列的比，
   * 不同 kind 之间就算碰巧一样也不许互删（那是两套独立的回收线）。
   *
   * 【分组正则踩过的坑·两次，别改回去】
   *
   * 第一版：`name.replace(/-\d+(\.jsonl\.gz)$/, '$1')`
   *   把**日期里的连字符也吃了**：
   *     gc-2026-01-01.jsonl.gz   → gc-2026-01[.jsonl.gz]     ← `-01` 被当序号剥了
   *     gc-2026-01-01-2.jsonl.gz → gc-2026-01-01[.jsonl.gz]  ← 只剥了 `-2`
   *   基准和副本落进两个不同的组 → groups 永远 0。
   *
   * 第二版（加锚点 + 兜底）：锚点对了，但我多留了一句
   *     `inDir.has(probe) || /^(.*)-\d{1,3}$/.test(m[1])`
   *   那个兜底本意是「双序号 `gc-x-2-3` 也能往上归一层」，可它对日期同样成立：
   *   `gc-2026-01` 末尾正好也是 `-01` → 兜底通过 → 基准被归成 `gc-2026-01`。
   *   **实测症状跟第一版一模一样**（groups=0），我一度以为是隔离没生效。
   *
   * 现在只剩一条判据：**`<stem>.jsonl.gz` 必须真在盘上**，它才是我的基准。
   * 不靠正则猜「哪个后缀像序号」，靠文件系统说话。
   * 代价：`gc-x-2-3` 这种双序号只往上归一层（`gc-x-2`），极端情况会少合并一组。
   * 那又怎样 —— 少合并只是多占几 MB，误合并是把两份不同的包当成重复，性质完全不同。 */
  const groups = new Map();
  const byDir = new Map();
  for (const p of packs) {
    const dir = path.dirname(p);
    if (!byDir.has(dir)) byDir.set(dir, []);
    byDir.get(dir).push(p);
  }
  for (const [dir, list] of byDir) {
    const inDir = new Set(list.map((p) => path.basename(p)));
    for (const p of list) {
      const name = path.basename(p);
      if (!name.endsWith('.jsonl.gz')) continue;
      const stem = name.slice(0, -'.jsonl.gz'.length);     // 例：gc-2026-01-01-2
      /* 只剥末尾 1~3 位数字当作序号，且要求剥完的 `<stem>.jsonl.gz` **真在盘上**。 */
      let group = stem;
      const m = /^(.*)-(\d{1,3})$/.exec(stem);
      if (m && inDir.has(m[1] + '.jsonl.gz')) group = m[1];
      const key = dir + '\u0000' + group;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(p);
    }
  }

  let dropped = 0;
  let freed = 0;
  const files = [];
  let dupGroups = 0;
  /** 读过但没能比出来的包数 —— 用来把「没有重复」和「比不出来」区分开 */
  let skipped = 0;

  for (const list of groups.values()) {
    if (list.length < 2) continue;
    /* 最老的当基准（mtime 升序，第一个留下） */
    const sorted = list.slice().sort((a, b) => {
      let ma = 0, mb = 0;
      try { ma = fs.statSync(a).mtimeMs; } catch {}
      try { mb = fs.statSync(b).mtimeMs; } catch {}
      return ma - mb;
    });
    const keep = sorted[0];
    let keepBuf = null;
    /** 解压后的字节（只在压缩字节不同时才需要，见下面的两道比对） */
    let keepRaw = null;
    try {
      keepBuf = fs.readFileSync(keep);
    } catch { skipped += list.length; continue; }   // 基准包读不出来 → 这一组一个都不碰，但要计数

    const drop = [];
    for (const p of sorted.slice(1)) {
      let buf = null;
      try {
        buf = fs.readFileSync(p);
      } catch { skipped += 1; continue; }   // 读不出 → 不碰（宁可留着，也不猜）
      /**
       * ══ 两道比对，**都比字节，一个字符串都不造** ══
       *
       * 原来第二道是 `zlib.gunzipSync(buf).toString('utf8')` 再比文本 ——
       * 这就是 MEMORY 第 49 条那个坑，我把它原样搬进了新代码：
       * 实测 `_gc/genimg/` 那对包解压后 **951MB**，`toString('utf8')` 当场抛
       * `Cannot create a string longer than 0x1fffffe8 characters`，
       * 异常被上面的 `catch { continue; }` 吞掉 → **这对 668.8MB 的重复包永远收不到**，
       * `dedupeGcPacks()` 报 `groups=0`，`_gc` 里实际躺着两对 md5 全同的包。
       *
       * 现在两道都是字节级：
       *   ① 压缩后字节相同 → 直接判定重复（最省，绝大多数情况走这条）；
       *   ② 压缩字节不同时才解压比**字节**（不是文本），覆盖「不同 gzip 头/级别、
       *      解压后内容一致」；解压结果仍是 Buffer，`toString` 一次都不调。
       * 为什么还要第二道：同一个内容用不同 level 压出来字节不同，但那是真重复。
       * 为什么不再比文本：字节相等 ⇒ 内容相等，比文本没有任何额外信息量，
       * 只会引入 512MB 上限这个新脆弱点。
       */
      if (buf.equals(keepBuf)) { drop.push(p); continue; }
      try {
        /* 基准的解压结果算一次就够，别在每个副本上重算 */
        if (!keepRaw) keepRaw = zlib.gunzipSync(keepBuf);
        if (zlib.gunzipSync(buf).equals(keepRaw)) drop.push(p);
      } catch { skipped += 1; continue; }   // 解压失败 → 不碰，但要计数
    }
    if (!drop.length) continue;
    dupGroups += 1;
    if (dryRun) { files.push(...drop); continue; }

    const trash = join(path.dirname(keep), '.trash');
    for (const p of drop) {
      let sz = 0;
      try { sz = fs.statSync(p).size; } catch {}
      try {
        fs.mkdirSync(trash, { recursive: true });
        fs.renameSync(p, join(trash, path.basename(p)));
      } catch {
        /* 搬不动就下一个，不许因为一个失败把整轮搞崩 */
        continue;
      }
      /* 删/搬完必须复核：本机 rename 正常，但 trash 可能被占；existsSync 说话最实 */
      if (fs.existsSync(p)) continue;
      dropped += 1;
      freed += sz;
      files.push(p);
    }
  }

  if (!dryRun && dropped === 0 && dupGroups > 0) {
    try { console.warn('[mem-gc] _gc 发现 ' + dupGroups + ' 组重复包，但一份都没搬走'); } catch {}
  }
  /**
   * 【2026-12-05 加·「一组都没找到」和「找到了但一份没解开」必须长得不一样】
   *
   * 上面那句只在 `dupGroups > 0 && dropped === 0` 时报。可这次的真实故障是
   * **更早一步就静默了**：两组真重复包，因为解压后 951MB 转字符串抛错被
   * `catch { continue; }` 吞掉 → `dupGroups=0`、`dropped=0`，
   * 两个数都是 0，看起来跟「_gc 干干净净」一模一样。
   *
   * 所以再加一笔：这一轮**读过但没比出来的包数**。`groups=0 但有 skipped`
   * 就说明「不是没重复，是我没比出来」，得有人去看。
   */
  if (skipped) {
    try {
      console.warn('[mem-gc] _gc 有 ' + skipped + ' 个包读不出/解不开，这次没参与比对'
        + '（不等于「没有重复包」，请检查磁盘或文件完整性）');
    } catch {}
  }
  return { groups: dupGroups, dropped, freed, files, skipped };
}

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
 * ══ 【2026-12-05 修·一个大 kind 打包必崩：Invalid string length】══
 *
 * 实测 `data/logs/maint-2026-12-04.log` 第 13 行：
 *
 *     [2026-12-04T11:16:40.612Z] [孤儿] images: 打包 62 个
 *     [2026-12-04T11:17:42.774Z] [孤儿] 清理失败: Invalid string length
 *
 * 十二分钟后（我量过）genimg 有 **270 项 / 680.3MB** 待回收，而 PNG 走 b64 分支，
 * base64 后约 **907MB**。`lines.join('\n')` 要造一个 907MB 的**单字符串**，
 * V8 的 `MAX_STRING_LENGTH = 536870888`（约 512MB）—— **必然抛 RangeError**。
 *
 * 危害不止「这一组没打成」：
 *   ① 异常从 packToGz 抛到 runGc 的 kind 循环外，外层 maint.mjs 整个 catch 住；
 *   ② 本该在 genimg 之后处理的 **outbox（220.7MB）永远轮不到**；
 *   ③ 日志只说「清理失败」，主人看不出是哪个 kind、也看不出 907MB 这件事；
 *   ④ 万一哪天 join 侥幸没崩（机器内存大、V8 放宽），那个 907MB 字符串
 *      再 `Buffer.from` 一份，峰值直接 1.8GB —— 早晚在别人机器上炸。
 *
 * 修法：**分批压成多个 gzip 成员，拼进同一个文件**。
 *   · gzip 格式原生支持多成员串联（RFC 1952 第 2.2 节），`gunzipSync` 和
 *     `createGunzip` 流式解压都会自动续解后续成员 —— **包格式一个字都没变**，
 *     `restore-pack.mjs` 那边不用动（它本来就是流式 `createGunzip`）。
 *   · 实测：`gzipSync('第1行\n第2行\n') + gzipSync('第3行\n第4行')` 拼起来 gunzip，
 *     得到的就是 `第1行\n第2行\n第3行\n第4行`，逐字节等于一次 join。
 *   · 关键细节：**第 2 批起要在开头补一个 `\n`**。第一个成员结尾没有换行符，
 *     不补就把两行粘成一行了（`line2line3`）—— 这种错在 62 行的包里根本看不出来，
 *     要等某天从包里捞一个 json 出来才发现坏了。
 *   · 每批上限 32MB：单批字符串峰值 32MB，内存不随 kind 体积线性涨。
 *   · 边压边 append 到临时文件，不做 `Buffer.concat` —— 否则 700MB 压缩结果
 *     再 concat 一份，峰值又翻倍（沿用本文件「先落稳再删原件」的老规矩）。
 */
const GZIP_CHUNK_BYTES = 32 * 1048576;

/**
 * 把 lines 写成**一个** `.jsonl.gz` 文件（内部按 32MB 分批压成多成员）。
 *
 * @returns {number|null} 落盘字节数；一行都没有时返回 null（不建文件）
 */
function writeGzLines(lines, outPath) {
  const tmp = outPath + '.tmp-' + process.pid;
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  let bytes = 0;
  let batch = [];
  let size = 0;
  let first = true;
  const flush = () => {
    if (!batch.length) return;
    /* 第 2 批起补前导换行：上一个成员结尾没有 `\n`，不补两行会粘连 */
    const text = (first ? '' : '\n') + batch.join('\n');
    const gz = zlib.gzipSync(Buffer.from(text, 'utf8'), { level: 6 });
    if (first) fs.writeFileSync(tmp, gz);
    else fs.appendFileSync(tmp, gz);
    first = false;
    bytes += gz.length;
    batch = [];
    size = 0;
  };
  for (const line of lines) {
    const add = line.length + 1;
    /* `size &&` 保证单行自己就超 32MB 时不会无限 flush（它自己成一批，压就是了） */
    if (size && size + add > GZIP_CHUNK_BYTES) flush();
    batch.push(line);
    size += add;
  }
  flush();
  if (first) return null;
  fs.renameSync(tmp, outPath);      // 先落稳再删原件，绝不留半个包
  return bytes;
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
      * `{path,text}`，两种包格式都能吃。门禁 `check-restore-pack.mjs` 22 条盯着。
      * 【2026-12-04 再修·我上一版这句只对了一半】这里写的「两种包格式都能吃」是真的，
      * 但**这里打出来的包它压根扫不到** —— restore-pack 第一版只扫三处 `_packed/`，
      * `.state/_gc/` 下这 22 个包（当时 125MB）一个都不认识，`--list` 报「扫到 99 个包」。
      * 「格式能吃」和「路径被看见」是两件事，我拿前者当了后者的证明（MEMORY 第 44 条）。
      * 现在它扫 `_gc` 了，并且 `_gc` 出来的文件带 `_gc/<kind>/` 前缀、导出还原原布局。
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
  /* 【2026-12-05 改】分批压（多 gzip 成员），不再 join 成一个 512MB+ 的单字符串 */
  const gzLen = writeGzLines(lines, outPath);
  if (!gzLen) return { packed: 0, bytes: 0, freedBytes: 0, skipped, lossy };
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
  return { packed, bytes: gzLen, freedBytes, skipped, lossy };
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
 * ══ 【2026-12-05 加·互斥要加在**真干活的那个函数**里，不是加在某个入口上】══
 *
 * 上一轮我在 `scripts/maint.mjs` 加了 `_gc/.maint.lock`，以为「同一批文件被打包两次」
 * 就此解决。**没解决** —— 实测今天 `_gc/genimg/` 里又躺了一对：
 *   gc-2026-12-04.jsonl.gz      mtime 02:38:26
 *   gc-2026-12-04-2.jsonl.gz    mtime 02:49:03   ← 相隔 11 分钟
 * 两个包 md5 完全相同（00f7981a1847…），解压后各 951MB / 267 行。
 *
 * 判据是「有没有调用点」而不是「有没有那把锁」（MEMORY 第 16 条）：
 * `grep runGc` 出来有**两个**入口 —— `scripts/maint.mjs`（有锁）和
 * `scripts/mem-gc.mjs --apply`（**没锁**）。锁加在入口上，就等于只堵了一扇门。
 *
 * 现在把锁搬到 runGc 里：谁调它都得先拿锁。`maint.mjs` 那把保留（它还护着
 * 打包 + 归档轮转 + 孤儿清理这一整串），两把锁不冲突 —— 内层拿不到就直接返回
 * 「这一轮跳过」，不抛错（跳过 ≠ 失败）。
 *
 * 只在 `dryRun === false` 时拿：看清单不该被另一个进程挡住。
 */
function acquireGcLock(stateDirPath) {
  const dir = join(stateDirPath, '_gc');
  const file = join(dir, '.gc.lock');
  const mine = { pid: process.pid, at: Date.now() };
  const readLock = () => {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
  };
  const alive = (pid) => {
    if (!pid || pid === process.pid) return false;
    try { process.kill(pid, 0); return true; } catch (e) { return e && e.code === 'EPERM'; }
  };
  /**
   * 【2026-12-05 改·空实现从方法简写改成箭头属性】
   *
   * 原来是 `return { ok: true, release() {} }`。语义一样，但写在一行中间时
   * `check-identifiers` 会把它当**调用** `release()`（它的 methodDef 正则要求
   * `^\s*name(args) {`，行内对象字面量匹配不上）→ 报「release 没用过也没声明过」。
   *
   * 改 `release: () => {}` 一是消掉这个误报，二是「什么都不做的 release」
   * 本来就更像一个属性而不是方法，读起来也不容易误会成「这里真会干活」。
   */
  try { fs.mkdirSync(dir, { recursive: true }); } catch { return { ok: true, release: () => {} }; }
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = fs.openSync(file, 'wx');    // 原子：不存在才能建
      fs.writeSync(fd, JSON.stringify(mine));
      fs.closeSync(fd);
      return {
        ok: true,
        release() {
          /** 只删自己那把 —— 无条件删比不删更坏（会把别人刚抢到的删掉） */
          const cur = readLock();
          if (cur && cur.pid === process.pid && cur.at === mine.at) {
            try { fs.unlinkSync(file); } catch {}
          }
        },
      };
    } catch (e) {
      if (!e || e.code !== 'EEXIST') return { ok: true, release: () => {} };   // 别的错不挡活
      const cur = readLock();
      const stale = !cur || !alive(cur.pid) || (Date.now() - Number(cur.at || 0) > 2 * 3600 * 1000);
      if (stale) { try { fs.unlinkSync(file); } catch {} continue; }
      return { ok: false, holder: cur };
    }
  }
  return { ok: false, holder: null };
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
      dedupe: { groups: 0, dropped: 0, freed: 0, files: [] },
      packFail: [],
    };
  }
  if (dryRun) {
    /* 【2026-12-04 加】dry-run 也要能看出「_gc 里有几组重复包」——
     * 否则「只看清单」看不出收纳盒在涨，等于没有可观测性。
     * 传 dryRun:true，一个字节都不搬。 */
    let dup = { groups: 0, dropped: 0, freed: 0, files: [] };
    try { dup = dedupeGcPacks({ dryRun: true }); } catch {}
    return { ...scan, dryRun: true, packed: 0, dropped: 0, freed: 0, files: [], dedupe: dup, packFail: [] };
  }

  const tag = new Date().toISOString().slice(0, 10);
  const outDirs = [];
  /** 哪个 kind 打包失败、失败原因 —— 必须报给调用方，不许只打日志 */
  const packFail = [];
  let packed = 0;
  let dropped = 0;
  let freed = 0;

  /**
   * 拿锁。拿不到就**整轮跳过**（不是失败：另一个进程正在干同一件事）。
   * 跳过要显式报出去 —— 否则「跳过」和「没活干」长得一样。
   */
  const LOCK = acquireGcLock(stateDir());
  if (!LOCK.ok) {
    try {
      console.warn('[mem-gc] 另一个进程正在回收（pid=' + (LOCK.holder && LOCK.holder.pid)
        + '），这一轮跳过');
    } catch {}
    return {
      ...scan, dryRun: false, packed: 0, dropped: 0, freed: 0, files: [],
      dedupe: { groups: 0, dropped: 0, freed: 0, files: [] },
      packFail: [],
      lockBusy: true,
      lockHolder: LOCK.holder && LOCK.holder.pid,
    };
  }
  const releaseLock = () => { try { LOCK.release(); } catch {} };
  /**
   * ══ 【2026-12-05 补·监听器用完必须撤，不然每调一次就漏三个】══
   *
   * 第一版只 `process.on(...)` 不 `off`。实测（同进程连调 15 次 runGc）：
   *   exit 监听器 0 → 15，并打出 3 条 MaxListenersExceededWarning。
   *
   * 生产上 runGc 一天一次，一天一个新进程，所以不会真炸。
   * 但两个地方会吃到：
   *   ① 门禁里同进程连调多次 —— 警告会污染输出，读起来像测试自己坏了；
   *   ② 更关键：那些监听器闭包里攥着**当次的** LOCK。函数返回后再触发 exit，
   *      它还会去 release 一把早就过期的锁 —— 甚至可能在别人持锁期间把 `file` 删掉
   *      （虽然 release 里比对了 at，删不掉，但那是靠第二道防线兜的，不是设计如此）。
   *
   * 现在 finally 里先 off 再 release：锁只还一次，监听器只活一次调用。
   */
  const onExit = () => releaseLock();
  const onInt = () => { releaseLock(); process.exit(130); };
  const onTerm = () => { releaseLock(); process.exit(143); };
  process.on('exit', onExit);
  process.on('SIGINT', onInt);
  process.on('SIGTERM', onTerm);
  const offAll = () => {
    try { process.removeListener('exit', onExit); } catch {}
    try { process.removeListener('SIGINT', onInt); } catch {}
    try { process.removeListener('SIGTERM', onTerm); } catch {}
  };
  /* 下面整段都在 try 里跑，结束无论如何要把锁还回去 —— 不然下一轮被自己的残锁挡住 */
  try {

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
      /**
       * ══ 【2026-12-05 加·一个 kind 崩了不许带走其余 kind】══
       *
       * 原来这里没有 try —— packToGz 一抛（比如 907MB 字符串超 V8 上限），
       * 异常直接穿出整个 kind 循环，外层 maint.mjs 一句 `[孤儿] 清理失败` 收工。
       * 于是 `genimg` 后面的 `outbox`（实测 1588 项 220.7MB）**永远轮不到**，
       * 而且日志里连「outbox 没跑」都不会出现 —— 跟本文件反复修的
       * 「失败不许静默」是同一个病：崩溃本身看得见，**被顺带跳过的部分看不见**。
       *
       * 改成每组自兜：这一组失败就记一笔、把 `packFail` 报出去，接着处理下一组。
       * 失败的那组**一个文件都没删**（packToGz 是先落稳才删），原件安全。
       */
      let r;
      try {
        r = packToGz(files, target);
      } catch (e) {
        packFail.push({ kind: k.rel, items: files.length, error: e && e.message ? e.message : String(e) });
        try {
          console.warn('[mem-gc] ' + k.rel + ' 这一组打包失败（' + files.length + ' 项，'
            + '一个都没删）: ' + (e && e.message ? e.message : e));
        } catch {}
        continue;
      }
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

    /**
     * 【2026-12-04 加】顺手收一遍 `_gc` 里的重复包。
     *
     * 放在**打包之后**：这一轮新打的包也可能跟已有的撞上（同一轮里两次 pack 同一个 kind
     * 不会发生，但同日重跑会）。收完再报数字，主人看到的就是「这一轮真正净减了多少」。
     *
     * 失败不许影响主流程：孤儿回收才是正事，去重是附加动作。
     * 但**也不许静默** —— 出错要打出来，别让人以为「没报错 = 没重复包」。
     */
    let dup = { groups: 0, dropped: 0, freed: 0 };
    try {
      dup = dedupeGcPacks({ dryRun: false });
      if (dup.dropped) {
        try { console.log('[mem-gc] _gc 收纳盒里 ' + dup.dropped + ' 个重复包搬进 .trash（内容完全相同，' + (dup.freed / 1048576).toFixed(1) + 'MB）'); } catch {}
      }
    } catch (e) {
      try { console.warn('[mem-gc] _gc 去重失败: ' + (e && e.message ? e.message : e)); } catch {}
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
      /* 【2026-12-04 加】_gc 去重的账单独报，不混进 freed ——
       * 那笔账是「收纳盒内部腾空间」，不是「从原目录回收」，混在一起会虚报清理量。 */
      dedupe: dup,
      /* 【2026-12-05 加】哪几个 kind 一组都没打成（空数组 = 全成）。
       * 调用方必须把这条报出来，否则「清理失败」那句话看不出是哪一组、
       * 也看不出后面还有几组被它带崩。 */
      packFail,
    };
  } finally {
    /* 锁一定要还 —— 中途抛了也要还，否则下一轮被自己的残锁挡住，
     * 而「被残锁挡住」和「没有活干」长得一模一样（MEMORY 第 5 条）。
     * 先撤监听器再 release：撤完就不会有第二个监听器把同一把锁再 release 一次。 */
    offAll();
    releaseLock();
  }
}

export default { scanGc, runGc, dedupeGcPacks, NEVER_TOUCH };
