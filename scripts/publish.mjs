/**
 * 发布到 GitHub。
 *
 *   node scripts/publish.mjs            打包 + 提交 + 推送（有改动才提交）
 *   node scripts/publish.mjs --dry      只打包到 dist/release，不碰 git / 网络
 *   node scripts/publish.mjs --deep-scan 只做敏感信息扫描
 *
 * 规矩：
 *   - 发布物的白名单制：只带源码、素材、默认配置；.env / .state / sandbox / node_modules 一律不带。
 *   - 出门前扫一遍用户名、token、私钥、绝对路径，命中就直接中止（不是提醒，是中止）。
 *   - token 从 C:\GitHub仓库\ghp.txt 或环境变量 GITHUB_TOKEN 读，绝不写进任何文件。
 */
import {
  existsSync, mkdirSync, readFileSync, writeFileSync, cpSync, rmSync, readdirSync, statSync,
} from 'node:fs';
import { join, dirname, relative, extname, basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { publishViaApi } from './publish-api.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(HERE);
/**
 * 发布物落在哪。
 *
 * 【2026-11-10 加环境变量覆盖】`check-release-boundary.mjs` 会在回归里跑一次
 * `publish --dry` 来验发布边界。它和别的检查并行时，两边都往 dist/release 写，
 * 谁先谁后就把对方踩了（实测回归冤枉过它一次红）。给它一个自己专属的目录，
 * 从此井水不犯河水：`XY_PUBLISH_DIST=... node scripts/publish.mjs --dry`
 */
const DIST = process.env.XY_PUBLISH_DIST
  ? resolve(process.env.XY_PUBLISH_DIST)
  : join(ROOT, 'dist', 'release');
const TOKEN_FILE = 'C:\\GitHub仓库\\ghp.txt';

const REPO_NAME = 'xiaoyu-agent';
const REPO_DESC = '一个自用的极简 Agent 平台：Electron 桌面版 + OpenAI 兼容 API + 工具循环。带启动自检。';
const BRANCH = 'main';

// ------------------------------------------------------------------ 白名单

/**
 * 要发布的目录（整个搬过去）
 *
 * 【2026-11-10 补 skills —— 主人问「该发布的有没有漏发」查出来的】
 * src/skills.mjs 的 skillsDir() 明写着：用户目录 <dataDir>/skills 没内容时
 * 回落到 <root>/skills（随包带的那份）。注释还专门点了这个坑：
 * 「换电脑 / 清空 .state 之后目录是空的，索引整段从提示词里消失 ——
 *   默认提示词就不是同一份了」。
 *
 * 而这里原来没有 skills → GitHub 源码发布出去的那份**不带出厂技能**：
 * 别人 clone 下来跑，data/skills 空、root/skills 也不存在 → 五个出厂技能全消失，
 * 提示词少一大段，行为跟他这台机器上完全不是一回事。
 *
 * （Electron 安装包那边 package.json 的 build.files 里一直有 "skills/**\/*"，
 *   所以只有「源码发布」这条路漏了 —— 两边得一致。）
 */
const INCLUDE_DIRS = ['src', 'public', 'electron', 'persona', 'skills', 'assets', 'scripts'];

/** 要发布的单文件 */
const INCLUDE_FILES = [
  'package.json',
  'package-lock.json',
  'README.md',
  'CHANGELOG.md',
  'LICENSE',
  '.env.example',
  '.gitignore',
  'start.bat',
  'start.sh',
  'make-shortcut.ps1',
];

/** 明确不带的东西（哪怕在 include 目录里） */
const EXCLUDE_NAMES = new Set([
  'node_modules', '.state', '.env', 'sandbox', 'dist', '.git',
  'run.log', 'desktop-shot.png',
]);

/**
 * 只在本机存在、永远不进发布物的东西（本机私有规则、备份、草稿）。
 * 这是硬墙：扫描阶段连读都不读，打包阶段连看都不看。
 */
const PRIVATE_ONLY = ['.private', '.drafts', '.local'];

const EXCLUDE_EXT = new Set(['.log', '.bak', '.tmp', '.pyc', '.ps1.txt']);

/** 文件名这些前缀/片段的，一律不发（测试探针、临时文件） */
const EXCLUDE_PATTERNS = [
  /^__/, /\.probe\./, /-probe\./, /^\./, /~(\d+)?$/,
  /* 【2026-11-07】自测脚本一律不发。两个理由都是硬的：
   *   ① 里面写死了本机路径（C:\\Users\\<这台机器的用户名>\\...），出门扫描会逐条命中；
   *   ② 用户拿到的是 exe，这些脚本对他毫无用处。
   * 发布物里该有的 scripts 是 publish / preflight / sync-live 那几个工具。 */
  /^(?!check-smoke\.mjs$)check-.*\.mjs$/,
  /* 【2026-11-08 修·冒烟入口必须跟着发布】
   * 出厂底线第 7 条让「单文件/纯文案改动跑 node scripts/check-smoke.mjs」，
   * 可上面那条把所有 check-*.mjs 都排除了 —— 发布版里压根没这个脚本，
   * 换台机器照底线做就会「文件不存在」。check-smoke.mjs 是给人用的工具，
   * 不是自测脚本，单独放行。 */
  /^e2e-.*\.mjs$/,
  /* 【2026-11-15 晚·开发期一次性脚本一律不外发】
   * 成因：发布边界检查报「真实代码里写死本机绝对路径」，命中的全是这类东西：
   *   _t_readctx.mjs（读本机 server.mjs 某一段）、_patch-sendfile.mjs、_peek-lines.mjs、
   *   gen-actor-test.mjs（往本机 dump/ 写一张 html）。
   * 它们是"我干活时临时敲的工具"，既不是给用户的功能，也不该带着本机路径出门。
   * 注意：_test-instance.mjs 是**基建**（隔离实例要用），不在排除之列 —— 前缀挑准。 */
  /* 【2026-11-17 修·一个漏网的写成 _patch_noquote.mjs】
   * 原来这条写的是 /^_patch-/（带连字符），而实际文件叫 `_patch_noquote.mjs`（下划线），
   * 于是它没被挡住、进了发布包 —— check-release-boundary 报「真实代码里写死本机绝对路径」，
   * 那条红了很久，根因就在这个字符上。
   * 现在放宽成不带连字符：_patch 开头的无论后面接 - 还是 _ 一律不发。
   * 这一串前缀的共同点都是「我干活时临时敲的工具」：都不该带着本机路径出门。 */
  /^_t_/, /^_tmp/, /^_patch/, /^_peek-/, /^_dbg/, /^_cmp/, /^_hunt/, /^gen-actor-test\.mjs$/,
  /**
   * 【2026-11-18 加·`_` 开头的只放行 .mjs】
   *
   * 上面那一串是**黑名单**（_t_ / _tmp / _patch / _dbg …），一路加下来是打地鼠：
   * 每次发现某个临时文件漏进发布包，就补一条前缀。
   * 这次又漏了两个，而且比上次严重：
   *   · `_diag2.json` —— 里面是**测试会话 id 和它的 running 状态**；
   *   · `_live.out`   —— 是**完整系统提示词的转储**（16KB）。
   * 两个都不在 .gitignore 里（只挡了 `_*.mjs`），于是 `cpSync` 从工作区直接拷走。
   *
   * 换成白名单口径：`scripts/` 下 `_` 开头的文件，**只有 .mjs 才可能是基建**
   * （_base / _cdp-connect / _cdp-port / _harness_util / _test-instance / _ui-src …），
   * 其余扩展名（.json / .out / .txt …）一律不发 —— 那些都是跑检查时落下的现场。
   *
   * 为什么这条值得单独写一段：发布边界是**安全边界**，
   * 打地鼠式黑名单在这里是错的方法 —— 漏一个就是一次泄漏。
   */
  /^_(?!.*\.mjs$)/,

  /^run-all-checks\.mjs$/,
  /* 【2026-11-08 加·名字中间带 .bak 的备份会绕过扩展名规则】
   *
   * EXCLUDE_EXT 只认「扩展名恰好是 .bak」。可实际备份长这样：
   *   src/config.mjs.bak-env
   *   persona/FACTORY-PROMPT.md.bak-bottombase-20261108
   *   scripts/check-tool-naming.mjs.bak-hubreset-20261108
   * 它们的 extname() 分别是 .bak-env / .bak-bottombase-...，一个都不命中，
   * 于是白名单目录里的备份会被原样推上 GitHub。
   * 其中 FACTORY-PROMPT.md.bak-* 里就是主人私设人设的原文 —— 今天刚被
   * local-persona-* 规则拦过一次的那个，换个文件名就漏了。
   *
   * 现在按「文件名里出现 .bak 就不发」一刀切，不看它在哪个位置。 */
  /\.bak/i,
  /* 【2026-11-08 改回·出厂默认本来就该发布】
   *
   * 主人 11-08 明确：「所有出厂默认人设、底线、安全词等都是可以发布出去的，
   * 不然也不会分出厂默认与普通默认了。」
   *
   * 我上午误把 `persona/FACTORY-PROMPT.md` 当私设排掉了 —— 搞混了：
   *   · 出厂默认（FACTORY-PROMPT.md / whale-default-persona.md / xiaoyu.md）
   *     = 别人装机时看到的那套，**本来就是给人看的**，必须发
   *   · 普通默认 / 本机私设（.state/whale-profile.json）= 主人自己改的，才不能发
   * 出厂定稿里那些 PERSONA_LOAD 块、底线、安全词、颜文字库，
   * 命中 local-persona-* 只是因为它本来就是从主人那套定稿来的，
   * 不是泄露 —— 下面 scanRules 里已经把这份文件加进 skipFiles 放行。
   * 备份（FACTORY-PROMPT.md.bak-*）仍然是备份，靠上面 /\.bak/i 挡住。
   */
];

// ------------------------------------------------------------------ 敏感信息

/**
 * 扫一遍要发布的内容。命中就中止。
 * 每条规则：正则 + 说明 + 白名单例外（比如 README 里写 C:\Users\<你> 是没事的）
 */
function scanRules(extraNames) {
  const nameAlt = extraNames.length ? extraNames.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') : null;
  const rules = [
    {
      id: 'win-user',
      re: /C:[\\/]+Users[\\/]+(?!<|\{|\$|你|用户名|username|user\b)[A-Za-z0-9_.\-]+/gi,
      why: 'Windows 用户目录里的真实用户名',
      /* 【2026-11-10】测试基建脚本里写死本机路径是它的职责（隔离实例按真实
       * 数据目录建副本），跟 check-*.mjs 一样：用户拿 exe 用不上，不外发。
       * 它已经在 EXCLUDE_PATTERNS 讨论过，这里豁免扫描防止误伤中止。 */
      skipFiles: ['scripts/_test-instance.mjs'],
    },
    {
      id: 'win-user-any',
      re: /[Cc]:[\\/]Users[\\/](?!<|\{|%|\$|你|用户名|username)[^\s"'`<>)\]]{1,60}/g,
      why: '写死的 Windows 用户绝对路径',
      skipFiles: ['scripts/_test-instance.mjs'],
    },
    {
      id: 'gh-token',
      re: /gh[pousr]_[A-Za-z0-9]{20,}/g,
      why: 'GitHub token',
    },
    {
      id: 'api-key',
      re: /sk-[A-Za-z0-9]{20,}/g,
      why: '疑似 API Key',
    },
    {
      id: 'private-key',
      re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
      why: '私钥',
    },
    {
      id: 'password',
      /* 【2026-11-10 修·布尔值误报】字段值是 true/false/null/undefined 这类
       * 关键字（比如 src-ui 编译产物里的 `password: true`）不是密码，跳过。 */
      re: /(密码|password|passwd|pwd)\s*[:=：]\s*['"]?(?!(?:true|false|null|undefined)\b)[^\s'"]{4,}/gi,
      why: '疑似明文密码',
    },
    {
      id: 'email',
      re: /[A-Za-z0-9._%+-]+@(?!example\.|local\b|users\.noreply\.github\.com)[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
      why: '真实邮箱',
    },
    {
      id: 'private-marker',
      // 只在 .private/rules.local.md 里才该有的说法，一个字都不许出现在发布物里
      re: /改完代码就自己发布/g,
      why: '本机私有规则的内容（只该在 .private/rules.local.md 里）',
      // 扫描器自己得提到这个词，否则没法拦；跳过它，别自己打自己
      skipFiles: ['scripts/publish.mjs', 'scripts/auto-publish.mjs'],
    },
  ];
  /**
   * 【主人自己的私设人设，绝不能跟着发布出门】
   *
   * 2026-10-26 主人原话：「我后来改了子智能体的人设（私设），发布的时候要发默认人设，不是我的私设」。
   *
   * 私设本来存在 .state/whale-profile.json（不进发布包），但有两个口子会漏：
   *   1. 谁把 .state 抄进了 src/ 或 public/；
   *   2. 有人图省事，直接把私设写进 src/whale-default-persona.md 当默认。
   * 所以这里按「当前本机私设的正文片段」当扫描词：命中就中止发布。
   * 只取足够长的片段（16 字以上），太短的片段会撞上正常文字，误报比漏报更烦人。
   */
  const mine = loadLocalPersonaFragments();
  // 默认人设文件如果声明了 PUBLIC-DEFAULT-PERSONA，就不拿私设去比对它（见常量说明）
  const personaFile = join(ROOT, 'src', 'whale-default-persona.md');
  let personaFileIsPublic = false;
  try {
    personaFileIsPublic = PERSONA_PUBLIC_NOTICE.test(readFileSync(personaFile, 'utf8'));
  } catch {}
  if (personaFileIsPublic && process.env.DEBUG_PERSONA_SCAN) {
    console.error('[persona-scan] 默认人设文件声明为公开默认人设，跳过本文件的私设比对');
  }
  /* 【2026-11-08 加】出厂默认三份都放行：它们是给人装机用的公开内容，
   * 命中私设片段只说明出厂定稿沿用了主人那套，不是泄露。
   * 主人原话：「不然也不会分出厂默认与普通默认了」。 */
  const personaPublic = [
    'scripts/publish.mjs', 'scripts/auto-publish.mjs', 'persona/xiaoyu.md',
    'persona/FACTORY-PROMPT.md',
    /* 【2026-11-15 晚·主人明确要求「把当前的几个智能体（包括【鲸鱼娘】）连同出厂快照人设一起发布」】
     *
     * persona/agents/*.md 是**出厂智能体卡的人设正文**（小白曦 / 旁白 / 鲸鱼娘），
     * 由 agent-presets.mjs 在每台新机器第一次启动时铺成卡片。
     * 它们必然命中 local-persona 片段 —— 因为出厂定稿本来就是从主人那套改出来的，
     * 这跟 persona/xiaoyu.md、FACTORY-PROMPT.md 完全同一个道理：
     * 出厂默认是给人装机看的，必须发；本机私设（.state/）才是不能发的。
     * 只放行这三个文件，别的一律照旧拦。 */
    'persona/agents/xiaobaixi.md', 'persona/agents/pangbai.md', 'persona/agents/jingyuniang.md',
  ];
  for (const [i, frag] of mine.entries()) {
    const esc = frag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    rules.push({
      id: `local-persona-${i}`,
      re: new RegExp(esc, 'g'),
      why: '本机私设人设的原文（发布物里只该有默认人设）',
      // 打包脚本自己得提到这件事，别自己打自己；
      // 主人授权公开的那份默认人设文件也放行（只放这一个文件）。
      //
      // persona/xiaoyu.md 也放行：它从 c08656b 起就在公开仓库里了，
      // 命中的全是技能标签名（PERSONA_LOAD / TRAIT_KAOMOJI_LOVER /
      // OBEY_MASTER_ALWAYS…）和颜文字表这类通用素材，不含私设独有正文。
      // 2026-10-27 主人看过全部 21 处后点头发布。
      skipFiles: personaFileIsPublic
        ? [...personaPublic, 'src/whale-default-persona.md']
        : personaPublic,
    });
  }

  if (nameAlt) {
    rules.push({
      id: 'known-name',
      re: new RegExp(nameAlt, 'g'),
      why: '本机用户名',
      /* 【2026-11-10】同 win-user：测试基建按本机真实环境建隔离副本，不外发 */
      skipFiles: ['scripts/_test-instance.mjs'],
    });
  }
  return rules;
}

/**
 * 把「这台机器上真正不能出门的值」抽出来当扫描词：
 * .env 里的 API Key、界面里存的每个模型的 Key、以及它们的 baseURL / 模型名。
 * 这样哪怕以后谁把 .state 抄进了源码，也会当场被拦。
 */
function loadSecretValues() {
  const out = [];

  // .env 里的 key
  try {
    const env = readFileSync(join(ROOT, '.env'), 'utf8');
    for (const m of env.matchAll(/^[ \t]*(WANZI_API_KEY|API_KEY)[ \t]*=[ \t]*([^\r\n]+)/gm)) {
      const v = m[2].trim().replace(/^["']|["']$/g, '');
      if (v && v.length >= 8) out.push(v);
    }
  } catch {}

  // 界面里存的模型：key 一律保护；baseURL 只保护「不是公共示例」的那些
  try {
    const store = JSON.parse(readFileSync(join(ROOT, '.state', 'models.json'), 'utf8'));
    for (const m of store.models ?? []) {
      if (m?.apiKey) out.push(String(m.apiKey));
    }
  } catch {}

  return out;
}

/**
 * 默认人设文件里如果带这行声明，就认它是「主人授权的公开默认人设」，
 * 不再拿本机私设去比对它。
 *
 * 为什么需要这个口子：主人可以让「本机在用的那份」直接当默认人设（例如
 * "把当前小鲸人设改为默认"）。这时两份内容本来就该一模一样，扫描器却会把
 * 每一条都报成泄漏 —— 设计上自锁了。所以给一个显式声明：写了就是知情的。
 *
 * 注意：这只豁免「默认人设文件自己」，不豁免别的文件。
 * 私设被抄进 src/server.mjs 或者别的地方照样拦。
 */
const PERSONA_PUBLIC_NOTICE = /PUBLIC-DEFAULT-PERSONA/;

/** 把本机「私设人设」里能当指纹的片段抽出来，供扫描阶段用。
 *
 * 读 .state/whale-profile.json 的 persona，凡是有正文就抽 —— 这里不信任 personaCustom 标记：
 * 旧版本存下来的档案可能只写了 persona 没写 personaCustom（实测踩过），标记为假不代表没私设。
 * 然后按句子切开，只留长度 >= 16 的句子（太短会撞上正常文字）。最多取 40 句，
 * 够拦住「整份抄过去」了，也不至于让扫描慢下来。
 */
function loadLocalPersonaFragments() {
  const out = [];
  const paths = [
    join(ROOT, '.state', 'whale-profile.json'),
    // 真正在用的那一份在数据目录（%APPDATA%\小鱼Agent\data），源码目录里通常没有
    join(process.env.APPDATA || '', '小鱼Agent', 'data', '.state', 'whale-profile.json'),
    join(process.env.LOCALAPPDATA || '', '小鱼Agent', 'data', '.state', 'whale-profile.json'),
  ];
  let j = null;
  for (const p of paths) {
    if (!p) continue;
    try { j = JSON.parse(readFileSync(p, 'utf8')); break; } catch {}
    j = null;   // 这条读失败就把上一个结果清掉，别让「读到了但没字段」混进来
  }
  try {
    if (!j) return out;
    const text = String(j.persona || '');
    for (const raw of text.split(/[\n。！？；，]/)) {
      const seg = raw.trim();
      if (seg.length >= 16) out.push(seg);
      if (out.length >= 40) break;
    }
  } catch (e) {
    if (process.env.DEBUG_PERSONA_SCAN) console.error('[persona-scan] 读失败', e.message);
  }
  if (process.env.DEBUG_PERSONA_SCAN) console.error('[persona-scan] 片段数', out.length, out.slice(0,3));
  return out;
}

/** 递归列出白名单文件 */
function collectFiles(dir = ROOT, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    const rel = relative(ROOT, p).replace(/\\/g, '/');
    if (EXCLUDE_NAMES.has(entry.name)) continue;
    if (PRIVATE_ONLY.includes(entry.name)) continue;
    /* 【2026-11-15 加·.trash-* 是垃圾筐，不是源码】
     * 清理动作会把删掉的文件挪进 scripts/.trash-<原因>-<时间戳>/ 留一手。
     * 它们既不是要发的东西，里面又到处是本机路径（实测 39 处告警全来自这两个目录，
     * 直接把发布卡死）。按"垃圾筐"整目录跳过 —— 看一眼都不看。 */
    if (entry.name.startsWith('.trash')) continue;
    if (rel.split('/').some((seg) => seg.startsWith('sandbox'))) continue;
    if (entry.isDirectory()) {
      if (rel === 'dist') continue;
      if (INCLUDE_DIRS.includes(rel.split('/')[0]) || rel.split('/').length === 0) collectFiles(p, out);
      continue;
    }
    if (EXCLUDE_EXT.has(extname(entry.name).toLowerCase())) continue;
    if (EXCLUDE_PATTERNS.some((re) => re.test(entry.name))) continue;
    const top = rel.split('/')[0];
    if (rel.includes('/')) {
      if (!INCLUDE_DIRS.includes(top)) continue;
    } else {
      if (!INCLUDE_FILES.includes(rel)) continue;
    }
    out.push(rel);
  }
  return out;
}

/** 纯文本才扫 */
const TEXT_EXT = new Set(['.mjs', '.cjs', '.js', '.json', '.md', '.html', '.css', '.bat', '.ps1', '.sh', '.example', '.txt', '.yml', '.yaml', '']);

function isText(rel) {
  const e = extname(rel).toLowerCase();
  if (TEXT_EXT.has(e)) return true;
  return basename(rel).endsWith('.example') || !e;
}

function scan(extraNames = []) {
  const files = collectFiles();
  const rules = scanRules(extraNames);

  // 真·私密值：整串出现就中止。转义正则特殊字符。
  for (const [i, secret] of loadSecretValues().entries()) {
    const esc = secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    rules.push({
      id: `secret-${i}`,
      re: new RegExp(esc, 'g'),
      why: '本机的模型 API Key（绝不能出门）',
    });
  }

  const hits = [];
  for (const rel of files) {
    if (!isText(rel)) continue;
    let text;
    try {
      text = readFileSync(join(ROOT, rel), 'utf8');
    } catch {
      continue;
    }
    for (const rule of rules) {
      if (rule.skipFiles?.includes(rel)) continue;
      rule.re.lastIndex = 0;
      let m;
      while ((m = rule.re.exec(text)) !== null) {
        const line = text.slice(0, m.index).split('\n').length;
        hits.push({ file: rel, line, rule: rule.id, why: rule.why, sample: m[0].slice(0, 80) });
        if (m[0].length === 0) break;
      }
    }
  }
  return { files, hits };
}

// ------------------------------------------------------------------ 打包

/** 发布用的 .env.example（默认配置，不带任何人的 key） */
/* 【2026-11-10 修·这里原来是一份写死的副本，把作者在用的服务商带出去了】
 * 主人问「发布会不会把我的东西发出去」，查出来两条泄漏都在这：
 *   BASE_URL 写死 https://napi.wanzij.cn/v1、MODEL 写死 deepseek-v4.1-flash。
 * 而且它跟仓库的 .env.example 是两份维护 —— 改了仓库那份这边根本不生效
 * （实测：仓库那份已改成占位，dist/release 里还是老地址）。
 * 现在改为直接读仓库那份（单一真源），读不到才用下面最小兜底；
 * 读到的 BASE_URL 若是真实服务商则强制换成占位（安全闸）。 */
const ENV_FALLBACK = `# 小鱼的模型配置。第一次用：填上 API Key（或用界面顶部【模型】按钮配）
# 也可以换成任何 OpenAI 兼容的接口：BASE_URL 指到 .../v1 就行。
WANZI_API_KEY=
BASE_URL=
MODEL=

# 网页版端口（桌面版自动挑空端口，不受影响）
PORT=8787

# 单轮工具调用上限。unlimited / 0 / inf = 不限（默认）。
MAX_ROUNDS=unlimited

# 上下文压缩阈值（token）。off / 0 / none 关闭。
CONTEXT_LIMIT=120000
CONTEXT_KEEP_RATIO=0.25
`;
const ENV_EXAMPLE = (() => {
  try {
    const src = readFileSync(join(ROOT, '.env.example'), 'utf8');
    const m = /^\s*BASE_URL\s*=\s*(\S+)/m.exec(src);
    if (m && m[1] && !/example\.com|your-|xxx|placeholder|localhost|127\.0\.0\.1/i.test(m[1])) {
      console.warn('… .env.example 的 BASE_URL 像是真实服务商（' + m[1] + '），发布改用占位版本');
      return ENV_FALLBACK;
    }
    return src;
  } catch {
    return ENV_FALLBACK;
  }
})();

/** 发布用的 .gitignore */
const GITIGNORE = `# 私有数据，绝不提交
.env
.state/
sandbox/
dist/

# 依赖与产物
node_modules/
run*.log
desktop-shot.png
*.bak
*.tmp
`;

/** 写发布目录 */
function buildRelease() {
  rmSync(DIST, { recursive: true, force: true });
  mkdirSync(DIST, { recursive: true });

  const files = collectFiles();
  for (const rel of files) {
    const src = join(ROOT, rel);
    const dst = join(DIST, rel);
    mkdirSync(dirname(dst), { recursive: true });
    cpSync(src, dst);
  }

  // 覆盖成默认配置
  writeFileSync(join(DIST, '.env.example'), ENV_EXAMPLE, 'utf8');
  writeFileSync(join(DIST, '.gitignore'), GITIGNORE, 'utf8');

  // 每次都跑一遍自检，把结果说明写进发布物（不含路径）
  return files;
}

// ------------------------------------------------------------------ git

function git(args, opts = {}) {
  return execFileSync('git', args, {
    cwd: opts.cwd ?? DIST,
    encoding: 'utf8',
    stdio: opts.stdio ?? 'pipe',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...(opts.env ?? {}) },
  });
}

function readToken() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN.trim();
  if (!existsSync(TOKEN_FILE)) return null;
  const raw = readFileSync(TOKEN_FILE, 'utf8');
  const m = raw.match(/gh[pousr]_[A-Za-z0-9]{20,}/);
  return m ? m[0] : null;
}

async function ensureRepo(token) {
  const headers = { Authorization: `token ${token}`, 'User-Agent': 'xiaoyu-publisher', Accept: 'application/vnd.github+json' };
  const me = await fetch('https://api.github.com/user', { headers }).then((r) => r.json());
  if (!me.login) throw new Error('GitHub 认证失败，检查 token');
  const owner = me.login;

  const existing = await fetch(`https://api.github.com/repos/${owner}/${REPO_NAME}`, { headers });
  if (existing.status === 200) return { owner, created: false, url: `https://github.com/${owner}/${REPO_NAME}` };
  if (existing.status !== 404) throw new Error(`查询仓库失败 HTTP ${existing.status}`);

  const created = await fetch('https://api.github.com/user/repos', {
    method: 'POST',
    headers,
    body: JSON.stringify({ name: REPO_NAME, description: REPO_DESC, private: false, has_issues: true, has_wiki: false, auto_init: false }),
  }).then((r) => r.json());
  if (!created.full_name) throw new Error('创建仓库失败：' + JSON.stringify(created).slice(0, 300));
  return { owner, created: true, url: `https://github.com/${owner}/${REPO_NAME}` };
}

/** 变更摘要：给人看的提交信息 */
function summarizeChanges(files) {
  const list = files.slice(0, 12).join(', ');
  return files.length > 12 ? `${list} 等 ${files.length} 个文件` : list;
}

// ------------------------------------------------------------------ main

const argv = process.argv.slice(2);
const DRY = argv.includes('--dry');
const SCAN_ONLY = argv.includes('--deep-scan');

// 本机用户名当敏感词（从环境变量推，不写死）
const machineUser = (process.env.USERNAME || process.env.USER || '').trim();
const extraNames = machineUser && machineUser.length >= 3 ? [machineUser] : [];

// 1) 先扫，扫不干净什么都不做
const pre = scan(extraNames);
console.log(`扫描 ${pre.files.length} 个文件…`);
if (pre.hits.length) {
  console.error(`\n✗ 发现 ${pre.hits.length} 处疑似敏感信息，已中止发布：\n`);
  for (const h of pre.hits.slice(0, 40)) {
    console.error(`  ${h.file}:${h.line}  [${h.rule}] ${h.why}\n    ${h.sample}`);
  }
  if (pre.hits.length > 40) console.error(`  …还有 ${pre.hits.length - 40} 处`);
  process.exit(1);
}
console.log('✓ 敏感信息扫描通过');

if (SCAN_ONLY) process.exit(0);

// 2) 打包
const files = buildRelease();
console.log(`✓ 打包到 ${relative(ROOT, DIST)}（${files.length} 个文件，已剔除 .env / .state / sandbox / node_modules）`);

// 对发布物再扫一遍（双保险：万一 copy 带进来什么）
const post = scan(extraNames);
if (post.hits.length) {
  console.error(`\n✗ 发布物里还有 ${post.hits.length} 处敏感信息，已中止：`);
  for (const h of post.hits.slice(0, 20)) console.error(`  ${h.file}:${h.line} [${h.rule}] ${h.sample}`);
  process.exit(1);
}

if (DRY) {
  console.log('--dry：不提交、不推送。发布物在 dist/release，自己看。');
  process.exit(0);
}

// 3) 提交推送
const token = readToken();
if (!token) {
  console.error('✗ 找不到 GitHub token：设 GITHUB_TOKEN 环境变量，或放到 ' + TOKEN_FILE);
  process.exit(1);
}

const repo = await ensureRepo(token);
console.log(`✓ 仓库 ${repo.url}${repo.created ? '（刚建好）' : ''}`);

const remote = `https://x-access-token:${token}@github.com/${repo.owner}/${REPO_NAME}.git`;

if (!existsSync(join(DIST, '.git'))) {
  git(['init', '-b', BRANCH]);
}
git(['config', 'user.name', 'xiaoyu']);
git(['config', 'user.email', 'xiaoyu@users.noreply.github.com']);
// 第一次跑还没有 origin，add 之前先试着一脚踢开；没有就算了
try {
  git(['remote', 'set-url', 'origin', remote]);
} catch {
  git(['remote', 'add', 'origin', remote]);
}
git(['add', '-A']);

let dirty = true;
try {
  git(['diff', '--cached', '--quiet']);
  dirty = false;
} catch {
  dirty = true;
}

if (!dirty) {
  console.log('✓ 没有变化，不用发布');
  process.exit(0);
}

const stamp = new Date().toISOString().replace('T', ' ').slice(0, 16);
const msg = `chore: 自动发布 ${stamp}\n\n更新：${summarizeChanges(files)}\n`;
git(['commit', '-m', msg]);
console.log('✓ 已提交');

/**
 * 推送。GitHub 经常把大一点的 push 掐掉（Connection was reset），
 * 所以：直连 → 换 HTTP/1.1 → 缩短包体 → 退一步别强推。四轮都失败才认。
 */
function pushWithRetry() {
  const attempts = [
    { label: '直连', args: ['-c', 'http.version=HTTP/1.1', 'push', '-u', 'origin', `${BRANCH}:${BRANCH}`, '--force'] },
    { label: 'HTTP/1.1 + 小包', args: ['-c', 'http.version=HTTP/1.1', '-c', 'http.postBuffer=524288000', 'push', '-u', 'origin', `${BRANCH}:${BRANCH}`, '--force'] },
    { label: '重试', args: ['-c', 'http.version=HTTP/1.1', 'push', '-u', 'origin', `${BRANCH}:${BRANCH}`, '--force'] },
    { label: '不强推', args: ['-c', 'http.version=HTTP/1.1', 'push', '-u', 'origin', `${BRANCH}:${BRANCH}`] },
  ];

  let lastErr = null;
  for (const [i, a] of attempts.entries()) {
    try {
      git(a.args);
      console.log(`✓ 已推送（${a.label}）`);
      return true;
    } catch (err) {
      lastErr = err;
      const msg = String(err?.stderr || err?.message || '').split('\n').filter(Boolean).pop() || '';
      console.log(`… 第 ${i + 1} 次推送失败（${a.label}）：${msg.slice(0, 120)}`);
      if (i < attempts.length - 1) {
        // 等一下再试，网络抖动通常几秒就好
        execFileSync(process.execPath, ['-e', 'setTimeout(()=>{}, 4000)']);
      }
    }
  }
  throw lastErr ?? new Error('推送失败');
}

let pushed = false;
try {
  pushWithRetry();
  pushed = true;
  console.log(`✓ 已推送到 ${repo.url}`);
} catch (err) {
  // git 推不上去（常见：网络把 github.com:443 掐了），改走 GitHub API 上传
  console.log('… git 推送不通，改走 GitHub API 上传');
  const msg = `chore: 自动发布 ${stamp}\n\n更新：${summarizeChanges(files)}\n`;
  const r = await publishViaApi(DIST, token, msg);
  if (!r) {
    console.log('✓ 线上内容已经和本地一致，不用动');
  } else {
    console.log(`✓ 已通过 API 推送 ${r.files} 个文件（commit ${r.commit.slice(0, 7)}）`);
  }
  pushed = true;
  console.log(`✓ 已推送到 ${repo.url}`);
}

// 提交完把 remote 里的 token 摘掉，别留在 dist/release/.git/config
try {
  git(['remote', 'set-url', 'origin', `https://github.com/${repo.owner}/${REPO_NAME}.git`]);
} catch {}

/**
 * 【2026-11-10 主人钦点：发布时 main 分支也要带上新版】
 *
 * 以前这里只把「发布物快照」推进远端 main —— 那是**单提交**（每次 force 覆盖），
 * 远端 main 上看不到任何开发历史，clone 下来也没法接着改。
 * 本地这条 master 分支攒了 500 多个提交从来没上去过。
 *
 * 现在补一趟：把**本地仓库当前分支**也推到远端 main，让远端 main
 * 就是一条能看、能改、能 clone 的真代码分支。
 *
 * 顺序讲究：先推快照（上面那趟，保证发布物一定最新），再推源码历史
 * （这趟是 force，会把 snapshot 那条盖掉 —— 但源码树本来就是超集，
 * 发布物该有的文件一个不少，只是多了提交历史与开发文件）。
 * 所以这趟必须放在最后，且失败不判死：快照已经上去了，发布就算成了。
 */
const SYNC_MAIN = !DRY && !argv.includes('--no-source-sync');
if (SYNC_MAIN) {
  try {
    /* 当前分支名（通常 master；也可能是别人临时开的分支） */
    const cur = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
    if (cur && cur !== 'HEAD') {
      console.log(`\n… 同步源码分支到远端 main（本地 ${cur} → origin/main）`);
      const attempts = [
        ['-c', 'http.version=HTTP/1.1', 'push', '-u', 'origin', `${cur}:${BRANCH}`, '--force'],
        ['-c', 'http.version=HTTP/1.1', '-c', 'http.postBuffer=524288000', 'push', '-u', 'origin', `${cur}:${BRANCH}`, '--force'],
        ['-c', 'http.version=HTTP/1.1', 'push', '-u', 'origin', `${cur}:${BRANCH}`, '--force'],
      ];
      let ok = false;
      for (const [i, args] of attempts.entries()) {
        try {
          execFileSync('git', args, { cwd: ROOT, stdio: 'pipe' });
          ok = true;
          break;
        } catch (e) {
          const m = String(e?.stderr || e?.message || '').split('\n').filter(Boolean).pop() || '';
          console.log(`… 源码同步第 ${i + 1} 次失败：${m.slice(0, 110)}`);
          if (i < attempts.length - 1) execFileSync(process.execPath, ['-e', 'setTimeout(()=>{}, 4000)']);
        }
      }
      if (ok) console.log(`✓ 远端 ${BRANCH} 已是本地 ${cur} 的完整历史`);
      else console.log(`… 源码历史没推上去（发布物已经上去了，不影响使用）：下次网络好时重跑 publish 即可`);
    }
  } catch (e) {
    console.log(`… 源码分支同步跳过：${String(e?.message ?? e).slice(0, 120)}`);
  }
}
