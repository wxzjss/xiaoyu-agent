/**
 * 【记忆本路径 · 单一真值源】—— 2026-11-27
 *
 * 为什么单独一个模块：
 *   以前「这是不是记忆本」这个判断**散在 tools.mjs 里三处**（stateBlocked / isSessionMemoryBook /
 *   commandTouchesMemory），各写一套正则。三套一漂移就出现真缺口：stateBlocked 只认 basename 是
 *   my-memory*.md，而**分人设的本子**放在 .state/my-memory/<名字哈希>.md —— basename 是 xx-1a2b.md，
 *   一条都不匹配。于是「关掉长期记忆 = 只读」这条主人钦定的规矩，在分人设本子上是开着的
 *   （只读模式里 write_file 照样能整本覆盖）。
 *
 * 现在：路径判定只在这里做一份，三处调用方全部改成调它。
 *
 * 记住的边界（主人 2026-10-28 原话：「关掉之后只能看，不能写」）：
 *   · 关掉 ≠ 看不见：读类工具（read_file / list_dir）照旧放行，拦只在写侧；
 *   · 只锁「记忆本那几份」，不是把整个 .state 关禁闭（会话/清单/便签/信箱都不受影响）。
 *
 * 纯函数、不碰文件系统 —— 门禁可以直接喂字符串验。
 */

/** 承载记忆本的目录名（在 .state 下）。加新目录必须同时改这里 + 门禁。 */
export const MEMORY_DIRS = Object.freeze(['memory', 'my-memory']);

/** 文件名形态（在任何层级都算记忆本）。 */
const BOOK_FILE_RE = [
  /^my-memory.*\.md$/i,
  /^whale-memory.*\.md$/i,
  /^whale-memory-archive.*\.md$/i,
];

/**
 * 这个绝对路径是不是记忆本？
 * @param {string} abs 绝对路径
 * @param {string} dataDir 数据根（config.dataDir）
 * @returns {boolean}
 */
export function isMemoryBookPath(abs, dataDir) {
  try {
    const s = String(abs || '').replace(/\\/g, '/');
    const root = String(dataDir || '').replace(/\\/g, '/').replace(/\/+$/, '');
    if (!s || !root) return false;
    if (s !== root && !s.startsWith(root + '/')) return false;   // 数据根之外：不管
    const rel = s === root ? '' : s.slice(root.length + 1);
    if (!rel) return false;
    const seg = rel.split('/').filter(Boolean);
    if (seg[0] === '.state') seg.shift();                        // 允许 .state 前缀，也允许已经剥掉
    if (!seg.length) return false;
    if (MEMORY_DIRS.includes(seg[0])) return true;               // .state/memory/** 与 .state/my-memory/**
    if (seg[0].startsWith('whale-reset-backup-')) return true;   // 整本备份里也是本子内容
    const base = seg[seg.length - 1] || '';
    return BOOK_FILE_RE.some((re) => re.test(base));
  } catch {
    return false;
  }
}

/**
 * 命令里点到记忆本了吗？
 *
 * 【能力边界，别当成漏洞修】命令是一整段字符串，猜不了语义。这里只能认「提到了那些名字」，
 * 变量拼路径、node -e 之类的写法**拦不住** —— 真要堵死得靠进程级隔离（另一件事）。
 * 所以：这一层是「提高门槛」，不是「安全边界」。
 *
 * @param {string} command
 * @returns {boolean}
 */
export function commandMentionsMemory(command) {
  try {
    const s = String(command ?? '');
    if (!s) return false;
    if (/my-memory/i.test(s)) return true;
    if (/whale-memory/i.test(s)) return true;
    if (/whale-reset-backup-/i.test(s)) return true;
    /* 前缀允许「行首 / 空白 / 引号 / 分隔符」—— 命令里常见 `Set-Content .state\memory\x.md`，
     * .state 前面是个空格，只写 [\\/] 会漏。 */
    if (/(^|[^A-Za-z0-9_.-])\.state[\\/]memory([\\/]|$)/i.test(s)) return true;
    /* 【2026-11-27 补】分人设的本子目录：.state/my-memory/<名字哈希>.md。
     * 旧正则只认 .state/memory，于是 Set-Content .state/my-memory/xx.md 能直接盖掉。 */
    if (/(^|[^A-Za-z0-9_.-])\.state[\\/]my-memory([\\/]|$)/i.test(s)) return true;
    return false;
  } catch {
    return false;
  }
}
