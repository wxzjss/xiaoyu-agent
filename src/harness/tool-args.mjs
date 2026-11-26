/**
 * 【工具参数校验层】—— 2026-11-26
 *
 * ## 管什么
 *
 * 模型发来的工具参数是它自己拼的 JSON，以前我们**直接执行**：少个必填字段就走进
 * safePath(undefined) 报 ENOENT、offset 给 "3" 就在字符串上做数学、enum 写了不存在的值也
 * 一路跑到底再吐一句看不懂的错。这里在执行**之前**拦一道，只做三件事：
 *   ① 硬错：必填没给、类型根本转不过去、enum 不命中 → 列出来交给主控；
 *   ② 软转：'3'→3、'true'→true、单值包成数组 → 记 warning 并给出转好的副本；
 *   ③ 提醒：schema 里没有的字段 → 只 warning，绝不改、绝不拦。
 *
 * 对应 Codex 的 tools/registry.rs、Pi 的 validateToolArguments、DSH 的 ToolDefinition：
 * 值钱的不是「类型对不对」，而是**错了以后那句话怎么写得让模型一次改对**（见 formatArgError）。
 *
 * ## 为什么不放进现有文件
 *
 * tool-spec 管「能不能并行」、tool-protocol 管「调用怎么累积」、tool-error 管「失败怎么
 * 解释」—— 参数校验是第四件事，塞进任何一个都会让那个文件同时背两个决策。而且这里是
 * 纯函数、不 import 仓库里任何东西，检查脚本能直接拉进来跑，不用起整条链路。
 *
 * ## 开关（环境变量）
 *
 * TOOL_ARG_VALIDATE —— 默认**开**；写成 0 / false / off / no（大小写不敏感、容忍前后空格）
 * 就整层关掉。开关**在函数里现读** process.env，不在模块顶层固化：检查脚本要在同一进程里改完
 * 再读，固化了就测不出「关掉到底关没关」。
 *
 * ## 失败时的行为（一律不影响主链路）
 *
 * validateArgs 号称「绝不抛」：外层 try/catch 兜住一切，出意外都 console.warn 一行再返回
 * ok:true 放行。校验层是**建议层**不是闸，它自己崩了绝不能顺带把主人的正常调用拦掉；
 * ok:false 要不要「就不执行」是主控的决定，不是这里的。
 *
 * ## 踩过的坑（改之前先读）
 *
 * ① **硬错文案必须写「没有执行」。** 只写「参数错误」，模型会以为这次调用已经跑过
 *    了（它拿到的是一条 tool 结果），于是不再重试或基于「已执行」做下一步 ——
 *    一次 write_file 就可能变成两次。
 * ② **自动转换只做无损的，不猜。** '3'→3、'true'→true、单值→[值] 是确定的；'yes'→true、
 *    '3.5'→3、'1'→true 是猜，猜错比报错更糟：offset 猜成 0 会静默读到错位置，查不出哪步错的。
 * ③ **null 当「没给」。** 模型很爱用 null 表示「这个我不知道」，把它当类型错误拦，
 *    会把一条本来能跑通的调用挡在门外（下游多半也兜得住）。
 * ④ **只查顶层 + 一层 object 属性，数组元素只查类型。** 再往下必然误伤：spawn_workers.tasks
 *    这种「元素是自由形状对象」的参数，深查就是在给模型立它没被告知过的规矩。
 * ⑤ **不改调用方传进来的对象。** 浅拷贝 + 嵌套对象再拷一层；否则「只是校验一下」
 *    会顺手把 args 原地改掉，日志里发生的就不是模型真正发的东西了（排查时最恨）。
 * ⑥ **未知字段只警告不拦**（上游偶尔带 schema 外的键，拦了是误伤）；但值得提醒 ——
 *    最常见的情况其实是**字段名拼错**（path 写成 paths）。
 * ⑦ **诡异 schema 一律放过**（properties 不是对象、required 不是数组、type 是联合数组）：
 *    那是 schema 写坏了，不是模型的错，硬判只会把「schema 写错」变成「所有调用都被拦」。
 */

/** 整层只有这一个开关，别再加第二个；值写成这几种就当关掉（转小写后比较） */
const ENV_SWITCH = 'TOOL_ARG_VALIDATE';
const OFF_WORDS = new Set(['0', 'false', 'off', 'no']);

/** enum 不命中最多列几个候选（长枚举别撑爆文案）；错误最多列几条（列 20 条只改第一条） */
const ENUM_SHOW = 12;
const ERR_SHOW = 8;

/**
 * 这一层现在开不开。每次调用都现读 process.env：主控可能在运行期改（设置面板/自检脚本），
 * 顶层固化了就永远读到启动那一刻的值。
 */
export function argValidateEnabled() {
  try {
    const raw = process.env[ENV_SWITCH];
    if (raw == null || String(raw).trim() === '') return true;
    return !OFF_WORDS.has(String(raw).trim().toLowerCase());
  } catch (e) {
    /* 连 process.env 都读不了（极端的嵌入环境）—— 按开处理，别让开关本身变成故障源 */
    console.warn('[tool-args] 读 TOOL_ARG_VALIDATE 失败，按开处理：' + ((e && e.message) || e));
    return true;
  }
}

/* ─────────── 以下纯函数，检查脚本直接 import ─────────── */

function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

const TYPE_ZH = {
  string: '字符串', number: '数字', integer: '整数', boolean: '布尔值 true/false',
  array: '数组', object: '对象', null: 'null',
};
const typeZh = (t) => TYPE_ZH[String(t || '')] || String(t || '未知类型');

/** 把模型给的值说成人话：类型 + 截断的样子（截断是为了不把整份文档贴回给模型） */
function showValue(v, max = 60) {
  if (v === undefined) return '（没给）';
  if (v === null) return 'null';
  if (typeof v === 'string') return '字符串 ' + JSON.stringify(v.length > max ? v.slice(0, max) + '…' : v);
  if (typeof v === 'number') return '数字 ' + v;
  if (typeof v === 'boolean') return '布尔 ' + v;
  if (Array.isArray(v)) return '数组（' + v.length + ' 项）';
  if (isPlainObject(v)) return '对象（' + Object.keys(v).length + ' 个字段）';
  return typeof v;
}

/** 从属性 schema 抠出「期望形状」放进错误对象，文案才写得具体（type/enum 都从这来） */
function expectOf(ps) {
  if (!isPlainObject(ps)) return null;
  const type = typeof ps.type === 'string' ? ps.type : undefined;
  const en = Array.isArray(ps.enum) && ps.enum.length ? ps.enum.slice(0, ENUM_SHOW) : undefined;
  const itemType = isPlainObject(ps.items) && typeof ps.items.type === 'string' ? ps.items.type : undefined;
  if (!type && !en && !itemType) return null;
  return { type, enum: en, itemType };
}

/** 一句话说清「这里该写什么」；错误 message 和 formatArgError 共用 */
function expectHint(exp) {
  if (!exp || typeof exp !== 'object') return '';
  if (Array.isArray(exp.enum) && exp.enum.length) {
    return '只能是 ' + exp.enum.map((x) => "'" + String(x) + "'").join(' / ') + ' 之一';
  }
  if (Array.isArray(exp.type)) return '可以是 ' + exp.type.join(' | ');
  if (!exp.type) return '';
  if (exp.type === 'array') return '要一个数组' + (exp.itemType ? '（元素是' + typeZh(exp.itemType) + '）' : '');
  return '要一个' + typeZh(exp.type) + '（' + exp.type + '）';
}

/** 举一个合法值：enum 优先拿第一个，其余按类型给 */
function exampleFor(exp) {
  if (exp && Array.isArray(exp.enum) && exp.enum.length) return exp.enum[0];
  switch (exp && exp.type) {
    case 'string': return '一段文字';
    case 'number': case 'integer': return 1;
    case 'boolean': return true;
    case 'array': return [exp && exp.itemType === 'object' ? {} : '一项'];
    case 'object': return {};
    case 'null': return null;
    default: return '值';
  }
}

/**
 * 「正确写法」片段：只举出错这一个字段，不重造整份参数 —— 重造得知别的字段填什么，
 * 我们只知道错在哪，编一份假的完整参数比不举例子更误导（模型会照抄假值）。
 */
function correctUsage(path, exp) {
  const key = path && path.includes('.') ? path.split('.').pop() : (path || '字段名');
  try { return JSON.stringify({ [key]: exampleFor(exp) }); }
  catch (e) { console.warn('[tool-args] 生成正确写法示例失败：' + ((e && e.message) || e)); return '{"' + key + '": 值}'; }
}

/* 只认十进制：Number('') === 0、Number('0x10') === 16，用 Number() 会把不是数字的
 * 东西偷偷变成合法值，所以先过正则。 */
const NUM_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

/** 严格类型判定（数组元素用：元素只查类型、一概不转，见文件头坑④） */
function typeMatches(type, v) {
  switch (type) {
    case 'string': return typeof v === 'string';
    case 'number': return typeof v === 'number' && Number.isFinite(v);
    case 'integer': return Number.isInteger(v);
    case 'boolean': return typeof v === 'boolean';
    case 'array': return Array.isArray(v);
    case 'object': return isPlainObject(v);
    case 'null': return v === null;
    default: return true;                     // 没见过的类型（any/date…）不妄判
  }
}

/** 无损转换：返回 { ok, value, changed }，ok=false 才是硬错。只认下面几种（坑②） */
function coerceValue(type, value) {
  if (typeof type !== 'string') return { ok: true, value, changed: false };
  switch (type) {
    case 'string':
      if (typeof value === 'string') return { ok: true, value, changed: false };
      /* number/boolean → string 是无损的（String(3) 永远是 '3'）。模型把 session id、
       * path 写成数字的概率很高，拦下来只会白白多一轮。 */
      if (typeof value === 'number' || typeof value === 'boolean') return { ok: true, value: String(value), changed: true };
      return { ok: false };
    case 'number':
    case 'integer': {
      if (typeof value === 'number') {
        if (!Number.isFinite(value)) return { ok: false };
        if (type === 'integer' && !Number.isInteger(value)) return { ok: false };
        return { ok: true, value, changed: false };
      }
      if (typeof value !== 'string') return { ok: false };
      const s = value.trim();
      if (!NUM_RE.test(s)) return { ok: false };
      const n = Number(s);
      if (!Number.isFinite(n)) return { ok: false };
      if (type === 'integer' && !Number.isInteger(n)) return { ok: false };
      return { ok: true, value: n, changed: true };
    }
    case 'boolean': {
      if (typeof value === 'boolean') return { ok: true, value, changed: false };
      if (typeof value === 'string') {
        const s = value.trim().toLowerCase();
        if (s === 'true') return { ok: true, value: true, changed: true };
        if (s === 'false') return { ok: true, value: false, changed: true };
      }
      /* 1 / 0 / 'yes' 都不猜：模型写 '1' 时可能是想表达 1，也可能真是布尔 */
      return { ok: false };
    }
    case 'array':
      if (Array.isArray(value)) return { ok: true, value, changed: false };
      if (isPlainObject(value)) return { ok: false };      // 对象不是「标量包一层」
      return { ok: true, value: [value], changed: true };   // 标量：少写了方括号
    case 'object':
      return isPlainObject(value) ? { ok: true, value, changed: false } : { ok: false };
    case 'null':
      return value === null ? { ok: true, value, changed: false } : { ok: false };
    default:
      return { ok: true, value, changed: false };
  }
}

/**
 * 读出「能校验的部分」；返回 null = 这份 schema 没法校验 → 整层放过（坑⑦）。
 * 顺手兼容 {type:'function', function:{parameters}} 整条工具 schema：tools.mjs 的
 * toolSchemas 就是这个形状，接线时多套一层不至于静默全过。
 */
function readSchema(schema) {
  let s = schema;
  if (isPlainObject(s) && s.type === 'function' && isPlainObject(s.function)) s = s.function.parameters;
  if (!isPlainObject(s)) return null;
  if (Array.isArray(s.type)) return null;                        // 联合类型：没法定夺
  if (s.type !== undefined && s.type !== 'object') return null;  // 不是对象参数，不归这层管
  if (!isPlainObject(s.properties)) return null;                 // properties 缺失/写坏
  const required = Array.isArray(s.required) ? s.required.filter((k) => typeof k === 'string') : [];
  return { properties: s.properties, required };
}

const joinPath = (base, key) => (base ? base + '.' + key : key);

/**
 * 校验一层 object 的 required + 每个字段，必要时递归一层。
 * depth 0 = 顶层（自动转换 / 未知警告 / 一层嵌套 / 数组元素查类型）；1 = 嵌套那层。
 */
function walkObject(plan, container, depth, out, basePath, warnUnknown) {
  const props = plan.properties;
  const has = (k) => Object.prototype.hasOwnProperty.call(props, k);

  /* ① 必填。null 也算没给（坑③）：放下去只会在下游变成更难读的 TypeError。required 里有、
   * properties 里却没有的键直接跳过 —— 那是 schema 写坏了，不该拿模型的调用顶罪。 */
  for (const key of plan.required) {
    if (!has(key)) continue;
    const v = container[key];
    if (v !== undefined && v !== null) continue;
    const path = joinPath(basePath, key);
    const exp = expectOf(props[key]);
    out.errors.push({
      path, code: 'missing',
      /* message 不写「要一个字符串」：formatArgError 会给每条补一行 ↑ 提示，写两处就重复了 */
      message: '缺少必填参数「' + path + '」',
      expected: exp,
    });
  }

  /* ② 逐个字段。用 Object.keys(container) 而不是 props：未知字段也得看一遍 */
  for (const key of Object.keys(container)) {
    const path = joinPath(basePath, key);
    const ps = props[key];
    if (!has(key) || !isPlainObject(ps)) {
      if (warnUnknown && !has(key)) {
        out.warnings.push({
          path, code: 'unknown',
          message: 'schema 里没有「' + path + '」这个参数（可能名字拼错了；不影响执行）',
        });
      }
      continue;
    }
    const raw = container[key];
    if (raw === undefined || raw === null) continue;   // 必填的上面报过；选填空值放过

    const r = coerceValue(ps.type, raw);
    if (!r.ok) {
      const exp = expectOf(ps);
      out.errors.push({
        path, code: 'type',
        message: '参数「' + path + '」类型不对：' + (expectHint(exp) || '类型不符')
          + '，实际给的是 ' + showValue(raw) + '（这种转不过去）',
        expected: exp,
      });
      continue;
    }
    if (r.changed) {
      container[key] = r.value;                 // container 是副本，改它不动调用方（坑⑤）
      out.warnings.push({
        path, code: 'coerced',
        message: '「' + path + '」收到 ' + showValue(raw) + '，已自动转成 ' + showValue(r.value),
      });
    }
    const v = r.value;

    /* ③ enum 只认严格相等：1 和 '1' 不是一回事 —— schema 写的 enum 就是契约 */
    if (Array.isArray(ps.enum) && ps.enum.length && !ps.enum.some((x) => x === v)) {
      const exp = expectOf(ps);
      out.errors.push({
        path, code: 'enum',
        message: '参数「' + path + '」' + (expectHint(exp) || '值不在允许范围里') + '，实际写的是 ' + showValue(v),
        expected: exp,
      });
      continue;
    }

    /* ④ 一层嵌套。先拷一份再递归：不然自动转换会把调用方传进来的子对象原地改掉（坑⑤） */
    if (depth === 0 && isPlainObject(ps.properties) && isPlainObject(v)) {
      const sub = { ...v };
      container[key] = sub;
      walkObject({
        properties: ps.properties,
        required: Array.isArray(ps.required) ? ps.required.filter((k) => typeof k === 'string') : [],
      }, sub, 1, out, path, false);
    }

    /* ⑤ 数组元素只查类型、不转、不深入（坑④）：转了就等于替模型改了它发来的数据 */
    if (depth === 0 && ps.type === 'array' && Array.isArray(v)
      && isPlainObject(ps.items) && typeof ps.items.type === 'string') {
      const it = ps.items.type;
      for (let i = 0; i < v.length; i++) {
        if (typeMatches(it, v[i])) continue;
        out.errors.push({
          path: path + '[' + i + ']', code: 'type',
          message: '参数「' + path + '[' + i + ']」类型不对：数组元素要' + typeZh(it) + '（' + it + '）'
            + '，实际给的是 ' + showValue(v[i]),
          expected: { type: it },
        });
      }
    }
  }
}

/**
 * 校验一次工具调用的参数，**绝不抛异常**（外层 try/catch 兜一切）。
 *
 * @param {object} schema OpenAI function parameters 风格
 * @param {object} args   模型发来的参数对象（已 JSON.parse 过的）
 * @returns {{ok:boolean, errors:Array, warnings:Array, coerced:object}}
 *   ok=false 只表示「有硬错」，要不要因此不执行是主控的事；coerced 永远可直接用。
 */
export function validateArgs(schema, args) {
  const result = { ok: true, errors: [], warnings: [], coerced: args };
  try {
    const plan = readSchema(schema);
    if (!plan) return result;                   // 没法校验 → 放过（坑⑦）

    let input = args;
    if (input === undefined || input === null) input = {};
    if (!isPlainObject(input)) {
      /* 整个参数不是对象：下游一律按对象解构，真的没法执行；文案要说清是「整体」不对 */
      result.errors.push({
        path: '', code: 'type',
        message: '整个参数必须是一个对象（{"字段": 值}），实际给的是 ' + showValue(input),
        expected: { type: 'object' },
      });
      result.ok = false;
      result.coerced = input;
      return result;
    }

    const copy = { ...input };
    result.coerced = copy;
    walkObject(plan, copy, 0, result, '', true);
    result.ok = result.errors.length === 0;
    return result;
  } catch (e) {
    /* 校验层自己出错 —— 一律放行 + 留一行痕（不变量④）：绝不能因为「检查器坏了」
     * 拦掉主人的一次正常调用 */
    console.warn('[tool-args] 参数校验自身异常，按「不校验」放行：' + ((e && e.message) || e));
    return { ok: true, errors: [], warnings: [], coerced: args };
  }
}

/**
 * 给模型看的硬错文案。四个必须有的要素（少一个模型就得再错一轮）：哪个工具（它一次
 * 可能发好几个）、哪个字段错在哪、正确写法示例（从 schema 的 type/enum 现推）、
 * 「重新发一次这个工具调用」。没有错就返回空串（别拿空错误浪费 token）。
 *
 * @param {string} toolName
 * @param {Array} errors validateArgs 的 errors
 * @returns {string}
 */
export function formatArgError(toolName, errors) {
  const list = Array.isArray(errors) ? errors.filter((e) => e && typeof e === 'object') : [];
  if (!list.length) return '';
  const name = String(toolName || '这个工具');
  const shown = list.slice(0, ERR_SHOW);
  const lines = shown.map((e, i) => {
    const path = String(e.path || '');
    const msg = String(e.message || ('参数「' + (path || '?') + '」不对'));
    /* message 里已经写了「要一个字符串 / 只能是 a / b」就不再重复一行 ↑：
     * 同一句连着出现两遍，模型会以为有两处不同的错。 */
    const hint = expectHint(e.expected);
    const tail = hint && !msg.includes(hint) ? '\n   ↑ ' + hint : '';
    const usage = path ? correctUsage(path, e.expected) : '{"字段名": 正确的值}';
    return (i + 1) + '. ' + msg + tail + '\n   正确写法：' + usage;
  });
  return '【参数不对，没有执行】「' + name + '」这次调用**一个动作都没做**'
    + '（没读写任何文件、没跑任何命令），下面 ' + list.length + ' 处要改：\n'
    + lines.join('\n')
    + (list.length > shown.length ? '\n……还有 ' + (list.length - shown.length) + ' 处没列出来，先把上面这些改对。' : '')
    + '\n改好之后，重新发一次这个工具调用（同一个工具名、带上全部参数，别只发改错的那个字段）。';
}
