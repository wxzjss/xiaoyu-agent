/**
 * 【2026-11-05 加·技能系统】
 *
 * 为什么要有：从 WorkBuddy 的 skill 机制借的 —— **加一份"怎么做事"的知识，
 * 不用改一行代码**。
 *
 * 之前想让她多会一样东西，只有两条路：
 *   ① 写进人设（但那是身份，塞满会稀释）
 *   ② 写进 system（每轮都发，胖）
 * 现在多第三条：丢一个 `SKILL.md` 进 `data/skills/<名字>/`，她自己会翻。
 *
 * 渐进式披露（跟 WorkBuddy 一个路子）：
 *   · 平时只有索引 —— 名字 + 一句话描述，几十字；
 *   · 真要用的时候用 `use_skill` 把正文读进上下文。
 *
 * 目录约定：
 *   <dataDir>/skills/<skill-name>/SKILL.md
 *   frontmatter 至少要有 name 和 description；when 可选（写"什么时候该用我"）。
 *   正文随便写，建议分步骤、带例子。
 */
import { readFileSync, readdirSync, statSync, existsSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.mjs';
import { verifyExperienceText, recheckExperienceText } from './exp-guard.mjs';

const MAX_BODY = 12000; // 单个 skill 正文最多读这么多字，防止一口气撑爆上下文

function skillsDir() {
  const user = join(config.dataDir, 'skills');
  /**
   * 【2026-11-07 加·出厂默认的一部分】
   * 技能正文原来只活在 <dataDir>/skills/（运行时数据），换电脑 / 清空 .state
   * 之后目录是空的，索引整段从提示词里消失 —— 默认提示词就不是同一份了。
   * 现在随包带一份 skills/，用户目录没内容时自动回落到它。
   * 用户自己放的技能优先：只要目录里有东西，就用用户那份。
   */
  try {
    if (existsSync(user) && readdirSync(user).length) return user;
  } catch {}
  const builtin = join(config.root, 'skills');
  try { if (existsSync(builtin)) return builtin; } catch {}
  return user;
}

/**
 * 【2026-11-22 修·随包新技能永远到不了老用户手里】
 *
 * 上面那条「用户目录有东西就用用户那份」是**二选一**。后果：
 * 这台机器上 <dataDir>/skills/ 早在 11-05 就有 5 份了，于是
 * **以后随包新增的技能，一个都进不来** —— 打包带了也没用，索引里不出现。
 * 表现就是「明明加了技能，她好像不会」。
 *
 * 改成**两份都扫、同名以用户那份为准**（用户复制一份出来改，仍然能覆盖出厂版）。
 * 顺序：用户目录在前 → 后面遇到同名就跳过，等于用户那份赢。
 */
function skillDirs() {
  const list = [];
  try { list.push(join(config.dataDir, 'skills')); } catch {}
  try { list.push(join(config.root, 'skills')); } catch {}
  return list.filter((d, i, a) => d && a.indexOf(d) === i && existsSync(d));
}

/** 名字只许字母数字横线，防路径穿越 */
function safeName(raw) {
  const s = String(raw || '').trim();
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,40}$/.test(s) ? s : '';
}

/**
 * 解析 frontmatter（只认最简单的 `key: value`，不引第三方 yaml）。
 * 认不出的行原样跳过 —— 宁可少读一个字段，也别让整份 skill 打不开。
 *
 * 【2026-11-27 修·YAML 折叠块写法被读成字面量 `>-`】
 *
 * 起因：想把 CLI-Anything（HKUDS，6.6 万 star）生成的 SKILL.md 拿来直接用。
 * 它的 frontmatter 长这样：
 *
 *     ---
 *     name: >-
 *       cli-anything-gimp
 *     description: >-
 *       Command-line interface for Gimp - A stateful command-line interface ...
 *     ---
 *
 * 老解析器只认单行 `key: value`，于是把 `>-` 这四个字符当成了值本身 ——
 * 实测 `meta.name === '">-"'`、`meta.description === '">-"'`。
 * 后果不是"少读一个字段"，是**这个技能在索引里叫 `>-`、描述也是 `>-`**：
 * 她看到的是一行没有意义的乱码，等于这个技能根本没装上。
 *
 * 现在补上 YAML 的三种折叠/字面块：`>` `>-` `|` `|-`（前两种折成一行，后两种保留换行），
 * 以及它们带缩进的续行。普通单行写法行为完全不变 —— 老技能一个字都不受影响。
 */
function parseFrontmatter(text) {
  const s = String(text || '');
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(s);
  if (!m) return { meta: {}, body: s.trim() };
  const meta = {};
  const lines = m[1].split(/\r?\n/);

  /**
   * 块标题：`key: >-` / `key: |` / `key: >` / `key: |+` 等。
   * 注意 `>` `|` 后面允许跟 `+` / `-` 修饰符 —— 它们只影响末尾换行怎么处理，
   * 这里一律按「去尾空白」处理，够用且不会错。
   */
  const BLOCK_HEAD = /^([A-Za-z_][\w-]*)\s*:\s*([>|])([+-]?)\s*$/;

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const line = raw.trim();

    /* ① 先看是不是折叠块 / 字面块的开头 */
    const bh = BLOCK_HEAD.exec(line);
    if (bh) {
      const key = bh[1];
      const style = bh[2];          // '>' 折叠成一行，'|' 保留换行
      const collected = [];
      let j = i + 1;
      /* 续行：比 key 那行缩进更深的行（空行也算块的一部分，但只有夹在中间时才算） */
      for (; j < lines.length; j += 1) {
        const nxt = lines[j];
        if (nxt.trim() === '') { collected.push(''); continue; }
        /* 没缩进（或缩进更浅）= 块结束 */
        if (!/^\s/.test(nxt)) break;
        collected.push(nxt.trim());
      }
      /* 去掉尾部空行（YAML 的 `-` 修饰符语义） */
      while (collected.length && collected[collected.length - 1] === '') collected.pop();
      let v = style === '|'
        ? collected.join('\n')
        /* `>` 折叠：相邻非空行用空格连起来，空行变成段落分隔 */
        : collected.reduce((acc, cur) => {
            if (cur === '') return acc + '\n\n';
            return acc === '' ? cur : (acc.endsWith('\n\n') ? acc + cur : acc + ' ' + cur);
          }, '').trim();
      meta[key] = v;
      i = j - 1;                    // 跳过已消费的续行
      continue;
    }

    /* ② 原来的单行写法，一字不动 */
    const mm = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (!mm) continue;
    let v = mm[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    meta[mm[1]] = v;
  }
  return { meta, body: s.slice(m[0].length).trim() };
}

let _cache = { at: 0, list: [] };

/**
 * 扫一遍技能目录。
 *
 * 带 1.5 秒缓存：persona 每轮都会问一次，而磁盘几乎不会在这 1.5 秒里变。
 * 真改了 skill 想立刻生效，重启一次或者等两秒。
 */
/**
 * 【1.1.92 加·blender-skills 隐藏技能面】
 * 本批随包带入的 arjun988/blender-skills 约 94 份 Blender 专科技能，
 * frontmatter 都带 `hidden: true` —— 它们不进每轮技能索引，
 * 只在 `blender-director` 总指挥的路由里按名出现，需要时用 `use_skill` 按名直读。
 * 这样 95 份全在货，却不撑爆提示词预算（每轮只多一条总指挥）。
 * `listSkills` 只过滤 `hidden: true` 的显示；`readSkill` 仍按名可读。
 */
const _hiddenSkill = (meta) => meta && String(meta.hidden || '').toLowerCase() === 'true';

export function listSkills({ force = false } = {}) {
  const now = Date.now();
  if (!force && now - _cache.at < 1500) return _cache.list;

  const out = [];
  const seen = new Set();
  for (const dir of skillDirs()) {
    let names = [];
    try {
      names = readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
        .filter((n) => safeName(n));
    } catch { continue; }

    for (const n of names) {
      /* 用户目录排前面：同名已经在 seen 里，就跳过出厂那份（用户覆盖出厂） */
      if (seen.has(n)) continue;
      const file = join(dir, n, 'SKILL.md');
      if (!existsSync(file)) continue;
      try {
        const st = statSync(file);
        const { meta } = parseFrontmatter(readFileSync(file, 'utf8'));
        seen.add(n);
        if (_hiddenSkill(meta)) continue; /* blender-skills 隐藏面：不进每轮索引，readSkill 按名直读 */
        out.push({
          name: String(meta.name || n),
          dirName: n,
          dir,
          description: String(meta.description || '').slice(0, 160),
          when: String(meta.when || '').slice(0, 120),
          /* 【2027-01-01 加·主人令「每个技能都加优先级标注」】frontmatter priority: 优先/按需/借鉴 */
          priority: String(meta.priority || '').trim(),
          size: st.size,
          mtime: st.mtimeMs,
        });
      } catch {
        /* 某一份坏了不影响别的 */
      }
    }
  }

  out.sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  _cache = { at: now, list: out };
  return out;
}

/**
 * 【1.1.92 加·技能扫描全量口】
 * `listSkills` 只回可见面（hidden 的不回）；但 `readSkill` 要能按名直读隐藏技能，
 * 所以找技能名时必须走这条全量扫描 —— 否则隐藏了的东西她连名字都叫不出来。
 * 扫描规则跟 listSkills 的可见面一模一样，只是不过滤 hidden、不过滤技能索引缓存直接范围。
 */
function listSkillsAll() {
  const out = [];
  const seen = new Set();
  for (const dir of skillDirs()) {
    let names = [];
    try {
      names = readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
        .filter((n) => safeName(n));
    } catch { continue; }
    for (const n of names) {
      if (seen.has(n)) continue;
      const file = join(dir, n, 'SKILL.md');
      if (!existsSync(file)) continue;
      try {
        const st = statSync(file);
        const { meta } = parseFrontmatter(readFileSync(file, 'utf8'));
        seen.add(n);
        out.push({
          name: String(meta.name || n),
          dirName: n,
          dir,
          description: String(meta.description || '').slice(0, 160),
          when: String(meta.when || '').slice(0, 120),
          hidden: _hiddenSkill(meta),
          size: st.size,
          mtime: st.mtimeMs,
        });
      } catch {}
    }
  }
  return out;
}

/** 读一份技能的正文（不含 frontmatter） */
export function readSkill(name) {
  const want = String(name || '').trim();
  if (!want) return { ok: false, error: '没给 skill 名字' };
  const all = listSkillsAll();
  const hit = all.find((s) => s.name === want || s.dirName === want);
  if (!hit) {
    /* 【1.1.115 修·报错名单上限】融合后全量 218 份，把名字全倒出来一次就是上千字，
     * 一次报错能把上下文冲掉一截。现在只回前 30 个 + 总数，剩下的让她先读总指挥
     * （blender-director / wb-skills-router）按分类查——这也是三档规范第一档的查法。 */
    const names = all.slice(0, 30).map((s) => s.name).join('、');
    const more = all.length > 30 ? ' 等共 ' + all.length + ' 份（全名单先读 blender-director / wb-skills-router 按分类查，别凭印象说没有）' : '';
    return { ok: false, error: '没有这个 skill：' + want + '。现有（前 30）：' + (names || '（一个都没有）') + more };
  }
  try {
    const skillPath = join(hit.dir || skillsDir(), hit.dirName, 'SKILL.md');
    const raw = readFileSync(skillPath, 'utf8');
    const { body } = parseFrontmatter(raw);
    if (!body.trim()) return { ok: false, error: '这份 skill 正文是空的：' + hit.name };
    /* 【2026-12-30 读时复验】技能被 use_skill 读出来之前查过期路径：标【过期·路径不存在】。
     * 只回写**用户目录**那份（随包出厂版的盘只读、也不该在用户机上被改）；
     * 出厂版只在本次输出里标，不落盘——下次读还会再标一次，可接受（出厂技能过期由发版修）。
     * 回写走 saveSkill 同名覆盖（frontmatter 用 hit 的元数据拼回，正文只追加标记）。 */
    let bodyOut = body;
    try {
      const rc = recheckExperienceText(body);
      if (rc.changed) {
        bodyOut = rc.text;
        const userDir = join(config.dataDir, 'skills', hit.dirName, 'SKILL.md');
        if (skillPath === userDir) {
          try { saveSkill({ name: hit.dirName, description: hit.description || hit.name, when: hit.when || '', body: bodyOut }); } catch {}
        }
      }
    } catch { /* 复验失败不挡读技能 */ }
    const cut = bodyOut.length > MAX_BODY;
    return {
      ok: true,
      name: hit.name,
      text: bodyOut.slice(0, MAX_BODY),
      truncated: cut,
      total: bodyOut.length,
    };
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e) };
  }
}

/**
 * 拼进 system 的索引。
 *
 * 【为什么只有一行一条】技能多了会撑 system —— 主体在 SKILL.md 里，
 * 这里只回答"有这么个东西、大概干什么"，要不要用、怎么用，她自己调 use_skill 看。
 */
export function skillIndexBlock() {
  let all = [];
  try { all = listSkills(); } catch { return ''; }
  if (!all.length) return '';
  /* 【2026-11-05 收短】索引里每条只给 80 字。5 条技能原本吃掉 411 字，
   * system 只剩 25 字余量 —— 再多两个技能就顶到预算闸了。
   * 描述是"要不要翻它"的判断依据，80 字够说明白；细节本来就在正文里。 */
  /* 【2027-01-01 改·优先级标注展示】每份技能名后标〔优先〕/〔按需〕/〔借鉴〕，「优先」排最前；
   * 没标 priority 的老技能不显示标、排按需后面（不打乱原有名字序）。 */
  const _prRank = (x) => (x === '优先' ? 0 : x === '按需' ? 1 : x === '借鉴' ? 3 : 2);
  const rows = all.slice().sort((a, b) => _prRank(a.priority) - _prRank(b.priority)).map((s) => {
    const d = String(s.description || '');
    return '- ' + (s.priority ? '〔' + s.priority + '〕' : '') + s.name + (d ? '：' + (d.length > 80 ? d.slice(0, 80) + '…' : d) : '');
  });
  return [
    '【你还会这些（按需翻）】',
    '下面是「怎么做某件事」的手艺，不是工具。要用先 use_skill 把正文读进来，别凭名字猜。',
    '【Blender 专科带路】索引里只露 blender-director 总指挥一条；它路由的 90+ 份 Blender 专科（hard-surface/animation/character/creature/texturing/lighting/export 等，frontmatter 带 hidden:true，不进本索引）是真实存在的——按名 use_skill 直读即可（例：use_skill name=hard-surface），不要因为索引没列就说没有。Blender 任务先读 blender-director 再按它路由。',
    '【WorkBuddy 融合技能带路】索引里只露 wb-skills-router 一条；它路由的 110+ 份融合技能（写作/代码/办公/搜索/媒体/Godot/建模等，hidden:true 不进本索引）是真实存在的——先读 wb-skills-router 看分类，再按名 use_skill 直读，不要因为索引没列就说没有。技能正文顶部的【运行前提】先自检，缺依赖就如实说明。18 份依赖 WorkBuddy 云服务/连接器的技能在卡点册子里，见 wb-skills-router 说明。',
    ...rows,
  ].join('\n');
}

/** 给自检用：返回格式有问题的技能 */
export function checkSkills() {
  const problems = [];
  const dir = skillsDir();
  let names = [];
  try {
    names = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return problems;
  }
  for (const n of names) {
    if (!safeName(n)) { problems.push(n + ': 目录名不合法（只许字母数字横线）'); continue; }
    const file = join(dir, n, 'SKILL.md');
    /* 【1.1.92】没有 SKILL.md 的目录不是技能（例如随包 skills/references/ 共享参考文件目录）—— 跳过，不当问题 */
    if (!existsSync(file)) continue;
    try {
      const { meta, body } = parseFrontmatter(readFileSync(file, 'utf8'));
      if (!meta.name) problems.push(n + ': frontmatter 缺 name');
      if (!meta.description) problems.push(n + ': frontmatter 缺 description（没有描述她不知道什么时候该翻）');
      if (!body.trim()) problems.push(n + ': 正文是空的');
    } catch (e) {
      problems.push(n + ': 读不出来 ' + String(e?.message ?? e));
    }
  }
  return problems;
}

/**
 * 【1.1.79 加·技能本维护】写/改一份技能（只写用户目录，随包出厂版不碰）。
 * 老规矩不变：目录名 safeName、SKILL.md 带 frontmatter（name/description），正文走 body。
 * 新建=目录不存在时自动建；更新=同名整体覆盖（想小改先 use_skill 读全文再整篇写回）。
 */
export function saveSkill({ name, description, when, body } = {}) {
  const dirName = safeName(name);
  if (!dirName) return { ok: false, error: '技能名不合法：只许字母开头、字母数字横线下划线，40 字以内 measured' };
  if (!String(description || '').trim()) return { ok: false, error: '缺 description（一句话说清这份手艺是干什么的）' };
  if (!String(body || '').trim()) return { ok: false, error: '正文是空的，不写空技能' };
  /* 【2026-12-30 经验闸·主人钦定】技能正文也是经验落点：落盘前先验——正文里的假绝对
   * 路径就地标【待核实·路径不存在】再写（只标不拒，理由见 exp-guard.mjs）。
   * 只查路径、不查证据锚（requireAnchor 关）：技能正文满篇是操作步骤不是结论条目，
   * 按结论行查锚会把整本手册标成【无依据】——查路径足够拦住编路径这一类真错。
   * 调用时不验（每轮验调用太重；落盘验一次后安心用）——我自己定的，主人可翻案。 */
  let _body = String(body).replace(/^\s+/, '');
  try {
    const v = verifyExperienceText(_body, { requireAnchor: false });
    if (v && typeof v.text === 'string') _body = v.text;
  } catch { /* 验经验失败不挡存技能 */ }
  const dir = join(config.dataDir, 'skills', dirName);
  try { mkdirSync(dir, { recursive: true }); } catch (e) { return { ok: false, error: String(e?.message ?? e) }; }
  const fm = ['---', 'name: ' + dirName, 'description: ' + String(description).trim()];
  if (String(when || '').trim()) fm.push('when: ' + String(when).trim());
  fm.push('---', '', _body);
  try {
    writeFileSync(join(dir, 'SKILL.md'), fm.join('\n') + '\n', 'utf8');
  } catch (e) { return { ok: false, error: String(e?.message ?? e) }; }
  _cache = { at: 0, list: [] };
  return { ok: true, name: dirName };
}

/**
 * 【1.1.79 加·删技能】只删用户目录里的那份；随包出厂版不碰（删了下次索引还会冒出来，误导）。
 * 出厂版要停用：先复制一份到用户目录改名，再删用户份——或直接在维护规矩里说清别翻它。
 */
export function deleteSkill(name) {
  const dirName = safeName(name);
  if (!dirName) return { ok: false, error: '技能名不合法' };
  const dir = join(config.dataDir, 'skills', dirName);
  if (!existsSync(join(dir, 'SKILL.md'))) {
    return { ok: false, error: '用户目录里没有这份技能（可能是随包出厂版，删不了也不该删；它若过期，先在对话里跟主人说）' };
  }
  try { rmSync(dir, { recursive: true, force: true }); }
  catch (e) { return { ok: false, error: String(e?.message ?? e) }; }
  _cache = { at: 0, list: [] };
  return { ok: true, name: dirName };
}
