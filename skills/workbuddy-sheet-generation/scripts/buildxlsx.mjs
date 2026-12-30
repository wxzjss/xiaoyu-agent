#!/usr/bin/env node
/**
 * buildxlsx.mjs — 用本机 editor_sdk(腾讯文档表格引擎)把一份声明式 spec 落成 xlsx。
 *
 *   node buildxlsx.mjs <spec.mjs> <output.xlsx> [--engine <url>] [--calc-timeout <sec>]
 *
 * spec.mjs 是模型按 references/build_spec.md 写的 JS 模块(export default {...})。
 * 本脚本是一条命令完成「建簿 → 写入 → 公式门禁 → AIGC 打标 → 保存」的驱动器:
 *
 *   1. 加载并静态校验 spec(结构/类型/坐标/引用闭合),坏 spec 在接触引擎前就报错;
 *   2. create_sheet 建空白簿,逐子表经 MCP 工具写入值/样式/合并/冻结/筛选/验证/条件格式/图表;
 *   3. 公式门禁:引擎写入后**异步**重算,必须轮询到「每个公式格都有结果」再判错——
 *      结构化读(include_formula=true)里有结果的公式格才现身,错误格缺席;
 *      CSV 读(return_csv=true)里错误渲染成 #DIV/0! 等文本。两者取交,命中错误即 exit 1;
 *   4. POST /localapi/custom 写入 AIGC 隐式标识(合规强制,写不进就不许交付);
 *   5. save_file 落到临时名再改名到目标路径,close_file(force) 收尾。
 *
 * 几个不读代码就不会知道的契约(都有实测/源码依据,别"修好"它们):
 *   - set_range_value 写完公式立即返回,计算在 worker 线程上;save 不会等待算完(见门禁)。
 *   - /localapi/custom 写属性不走 mutation、不打 version,靠 metadata_dirty_ 标脏;
 *    于是 save 之后 close 仍报 "unsaved changes"——产物其实已完整落盘,close 用 force=true。
 *   - 颜色三种口径:set_cell_style 要 ARGB("FF4472C4"),条件格式/数据验证要 "#RRGGBB",
 *     set_border 要 RGB("4472C4")。spec 统一写 CSS #RRGGBB,本脚本分发时转换。
 *   - 子表网格默认 200x26,越界写报 grid range out of bound;add_sheet 可带 row_count/col_count,
 *     所以每个 spec 子表都按内容量好尺寸再建,模板自带的 Sheet1 最后删掉。
 *   - add_chart 的 data_range 不能跨子表(多塞 sheet_id 会被静默忽略,实测)——
 *     spec 校验阶段直接拒绝跨表图表数据源。
 *
 * 零依赖(只用 Node 标准库,>= 20.6);成功时 stdout 打一行结果 JSON,错误一律 stderr + exit 1。
 */

import { existsSync, readFileSync } from "node:fs";
import { rename, mkdir, unlink } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { dirname, join, resolve } from "node:path";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";

// ---------------------------------------------------------------------------
// 常量

// 引擎地址的解析顺序与 mcp/src/local_upstream.ts、hooks/save-on-subagent-stop.mjs 一致:
// TENCENT_DOCS_LOCAL_MCP / SHEET_LOCAL_UPSTREAM_URL → ~/.workbuddy/tencent-docs-engine.port → 默认端口。
// 端口文件这一步不能省:Bash 里跑的本脚本不一定继承到宿主注入的 env,直接回落 39099
// 可能连上残留的旧引擎实例。
const DEFAULT_MCP_URL = "http://127.0.0.1:39099/mcp";

// AIGC 隐式标识(GB 45438-2025)。字段集合/顺序/取值口径按 CSIG 隐式标识规范
// (iWiki 4015184282 实现方案 / 4015001661 格式定义);两个预留码字段本地链路算不出可验签的值,留空。
// LOCAL_CONTENT_PRODUCER 是本地包链路的生成合成服务提供者编码,与云端编码不一致是设计如此。
const AIGC_PRODUCER_LOCAL = "00119111010856365494821B355";

// 公式结果错误值(CSV 读回里的显示文本)。只拿这个表去套**公式格**,文本格里的同名字面量不算错误。
const FORMULA_ERROR_RE = /^#(DIV\/0!|N\/A|NAME\?|NULL!|NUM!|REF!|VALUE!|SPILL!|CALC!|GETTING_DATA)$/;

// 单次 set_range_value 携带的单元格上限(引擎读口单次上限 20000 格,写口保守取 1/10)。
const WRITE_CHUNK_CELLS = 2000;
// get_cell_data 单次上限 20000 格(master sheet_mcp_tools.cc)。
const READ_PAGE_CELLS = 20000;

// 引擎对新子表的默认网格。
const DEFAULT_ROWS = 200;
const DEFAULT_COLS = 26;

const HTTP_TIMEOUT_MS = 60_000;
const SAVE_TIMEOUT_MS = 180_000;
const OPEN_POLL_INTERVAL_MS = 250;
const OPEN_TIMEOUT_MS = 30_000;
const CALC_POLL_INTERVAL_MS = 400;

// ---------------------------------------------------------------------------
// 小工具

class SpecError extends Error {}
class EngineError extends Error {}

function fail(message) {
  process.stderr.write(`ERROR: ${message}\n`);
  process.exit(1);
}

function logStage(stage, detail) {
  process.stderr.write(`STAGE:${stage}${detail ? ` - ${detail}` : ""}\n`);
}

/** "A"->0, "B"->1, ... 列字母转 0-based 下标。 */
function colToIndex(letters) {
  let n = 0;
  for (const ch of letters.toUpperCase()) {
    if (ch < "A" || ch > "Z") return -1;
    n = n * 26 + (ch.charCodeAt(0) - 64);
  }
  return n - 1;
}

function indexToCol(index) {
  let s = "";
  let n = index + 1;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function a1(row, col) {
  return `${indexToCol(col)}${row + 1}`;
}

const CELL_RE = /^([A-Za-z]+)(\d+)$/;
/** 解析 "A1" 或 "A1:B2"(可带 "Sheet!" 前缀,前缀另存)。返回 null 表示非法。 */
function parseRange(input) {
  if (typeof input !== "string") return null;
  const m = input.match(/^(?:([^!]+)!)?([A-Za-z]+\d+)(?::([A-Za-z]+\d+))?$/);
  if (!m) return null;
  const first = m[2].match(CELL_RE);
  const last = (m[3] ?? m[2]).match(CELL_RE);
  if (!first || !last) return null;
  const r1 = parseInt(first[2], 10) - 1;
  const c1 = colToIndex(first[1]);
  const r2 = parseInt(last[2], 10) - 1;
  const c2 = colToIndex(last[1]);
  if (r1 < 0 || c1 < 0 || r2 < 0 || c2 < 0) return null;
  return {
    sheet: m[1] ?? null,
    start_row: Math.min(r1, r2),
    start_col: Math.min(c1, c2),
    end_row: Math.max(r1, r2),
    end_col: Math.max(c1, c2),
  };
}

/** CSS #RRGGBB 校验;返回大写 6 位 hex(不带 #)。 */
function hex6(value, what) {
  if (typeof value !== "string") throw new SpecError(`${what} 必须是 "#RRGGBB" 形式的字符串,实际是 ${JSON.stringify(value)}`);
  const v = value.replace(/^#/, "").toUpperCase();
  if (!/^[0-9A-F]{6}$/.test(v)) throw new SpecError(`${what} 必须是 "#RRGGBB" 形式,实际是 "${value}"`);
  return v;
}

/** 日期/日期时间转 Excel 序列号(1900 系统)。按字面年月日时分秒算,不经过 Date 时区。 */
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/;
function daysFromCivil(y, m, d) {
  // Howard Hinnant 的 days_from_civil,纯整数、与时区无关。
  // 2026-10-19 修正:原实现 mp=((m+9)%12)+1 比正确式多 +1,导致
  // 1900-2100 全域约 6440 个 (月份,日) 组合的序列号偏小 1~30(如
  // 2026-11-01 算成 46326 与 2026-10-31 相同——正是日期列重复/缺日的
  // 一种底层来源)。正确式 doy = (153*(m + (m>2?-3:9)) + 2)/5 + d-1。
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe;
}
const EXCEL_EPOCH_DAYS = daysFromCivil(1899, 12, 30);
/** 日历字段校验(2026-10-19 修正:原实现仅靠正则,2026-02-30/25-02-29 静默接受)。 */
function validCivil(y, m, d) {
  return Number.isInteger(y) && m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);
}
function dateToSerial(text) {
  let m = text.match(DATE_RE);
  if (m) {
    const [, y, mo, d] = m.map(Number);
    if (!validCivil(y, mo, d)) return { invalid: `不存在的日历日期 "${text}"(如 02-30、平年 02-29)` };
    return { serial: daysFromCivil(y, mo, d) - EXCEL_EPOCH_DAYS, format: "yyyy-mm-dd" };
  }
  m = text.match(DATETIME_RE);
  if (m) {
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    const hh = Number(m[4]), mi = Number(m[5]), ss = Number(m[6] ?? 0);
    if (!validCivil(y, mo, d)) return { invalid: `不存在的日历日期 "${text}"` };
    if (hh > 23 || mi > 59 || ss > 59) return { invalid: `非法时刻 "${text}"(时分秒超出范围)` };
    const days = daysFromCivil(y, mo, d) - EXCEL_EPOCH_DAYS;
    return { serial: days + (hh * 3600 + mi * 60 + ss) / 86400, format: "yyyy-mm-dd hh:mm" };
  }
  return null;
}
/** dateSequences.start 专用:date-only 契约(拒绝 datetime)。 */
function dateOnlySerial(text, where) {
  if (!DATE_RE.test(String(text))) {
    throw new SpecError(`${where}.start 只接受 "YYYY-MM-DD"(date-only 契约,datetime 请改用逐格 {d:}),实际: ${JSON.stringify(text)}`);
  }
  const parsed = dateToSerial(String(text));
  if (parsed?.invalid) throw new SpecError(`${where}.start ${parsed.invalid}`);
  return { ...parsed, text: String(text) };
}

// ---------------------------------------------------------------------------
// 日期序列确定性生成(dateSequences):长日期序列不由模型逐行枚举,由单一
// start + count + step/unit 确定性展开。正确性由这里与单测保证(闰年/月末/
// 跨月边界),模型只声明意图。

const DATE_SEQ_UNITS = new Set(["day", "week", "month", "year"]);
const MS_PER_DAY = 86400000;

function isLeap(y) {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}
function daysInMonth(y, m) {
  return [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
}
// civil-days 加法:unit=day/week 直接天数加;unit=month/year 按"钉住日号、
// 目标月不足则取该月最后一天"的日历语义(2026-01-31 +1month = 2026-02-28)。
function civilAddDays(days, unit, step) {
  // 由 civil-days 反解 y/m/d(Howard Hinnant civil_from_days)。
  // 注意:本文件 daysFromCivil 返回的是未减 719468 的原始值(era*146097+doe),
  // 因此这里不做 +719468 偏移——2026-10-19 修正(原 +719468 使反解错位,
  // month/year 步进全部算错日期)。
  let z = days;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  let y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  if (m <= 2) y += 1;

  if (unit === "day") return days + step;
  if (unit === "week") return days + step * 7;
  if (unit === "month") {
    // 常数时间归一化(div/mod,2026-10-19 修正:原 while 循环逐月迭代,
    // 巨大 step 会把 driver 挂死——step 1e12 按月要循环一万亿次)。
    let ty = y, tm = m + step;
    ty += Math.floor((tm - 1) / 12);
    tm = (((tm - 1) % 12) + 12) % 12 + 1;
    return daysFromCivil(ty, tm, Math.min(d, daysInMonth(ty, tm)));
  }
  // year
  const ty = y + step;
  return daysFromCivil(ty, m, Math.min(d, daysInMonth(ty, m)));
}

// 序列端点的日历年域(输出契约是 "YYYY-MM-DD",4 位年;低于 1900 落在
// Excel 1900 序列号系统之外,超出 9999 无法以 4 位年表示)。
const SEQ_MIN_YEAR = 1900;
const SEQ_MAX_YEAR = 9999;

// civil-days 反解 y/m/d(Howard Hinnant civil_from_days,与 daysFromCivil 互逆;
// 供序列端点日历年域校验,常数时间)。
function civilFromDays(days) {
  let z = days;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  return [m <= 2 ? y + 1 : y, m, d];
}

function normalizeDateSequences(list, at, sheet) {
  const claimed = new Set(); // "row:col" 已被 dateSequences 声明的格(跨序列冲突检测)
  let occupiedCells = null;  // "row:col" rows 有值格集合(懒构建,首个序列时建一次)
  for (const [i, seq] of (list ?? []).entries()) {
    const where = `${at}.dateSequences[${i}]`;
    if (!seq || typeof seq !== "object") throw new SpecError(`${where} 必须是对象`);
    for (const k of Object.keys(seq)) {
      if (!["range", "start", "count", "step", "unit", "asFormula", "style", "format"].includes(k)) {
        throw new SpecError(`${where} 不支持字段 "${k}"(支持 range/start/count/step/unit/asFormula/style/format)`);
      }
    }
    const range = parseRange(seq.range);
    if (!range) throw new SpecError(`${where}.range 非法: ${JSON.stringify(seq.range)}`);
    if (range.sheet) throw new SpecError(`${where}.range 不带子表前缀`);
    const rows = range.end_row - range.start_row + 1;
    const cols = range.end_col - range.start_col + 1;
    if (rows !== 1 && cols !== 1) {
      throw new SpecError(`${where}.range 必须是单行或单列区域(逐格排日期),实际 ${rows}x${cols}`);
    }
    const n = seq.count;
    if (!Number.isInteger(n) || n < 1) throw new SpecError(`${where}.count 必须是正整数,实际: ${JSON.stringify(n)}`);
    if (rows * cols !== n) {
      throw new SpecError(`${where}.range 尺寸(${rows * cols})与 count(${n})不一致——count/end 一致性是硬约束`);
    }
    const start = dateOnlySerial(seq.start, where);
    const step = seq.step === undefined ? 1 : seq.step;
    if (!Number.isInteger(step) || step < 1) throw new SpecError(`${where}.step 必须是正整数`);
    const unit = seq.unit ?? "day";
    if (!DATE_SEQ_UNITS.has(unit)) throw new SpecError(`${where}.unit 非法: ${JSON.stringify(unit)}(支持 ${[...DATE_SEQ_UNITS].join("/")})`);
    const asFormula = seq.asFormula === true;
    // 样式/格式两种形态共用同一处理(2026-10-19 修正:原实现 asFormula 分支
    // 完全丢掉 style/format,公式格落成无格式序列号显示)。
    let styleName = null;
    if (seq.style !== undefined) {
      if (typeof seq.style !== "string" || !sheet.styles[seq.style]) {
        throw new SpecError(`${where}.style 引用了未定义的样式 "${seq.style}"(在 sheet.styles 里定义)`);
      }
      styleName = seq.style;
    }
    const format = seq.format ?? (styleName && sheet.styles[styleName].format ? undefined : "yyyy-mm-dd");

    // civil-days(= serial + EXCEL_EPOCH_DAYS):civilAddDays 的输入域。
    const startDays = start.serial + EXCEL_EPOCH_DAYS;
    // 域校验(2026-10-19 修正:巨大 step 曾被接受并挂死/产出域外序列号):
    // step/count 必须是安全整数;首/末端点必须落在声明的日历年域内。
    // 在任何展开/写入之前失败——畸形模型参数要快速失败,不能拖死 driver。
    if (!Number.isSafeInteger(step) || !Number.isSafeInteger(n)) {
      throw new SpecError(`${where}: step/count 超出安全整数范围,拒绝展开`);
    }
    const endDays = civilAddDays(startDays, unit, step * (n - 1));
    if (!Number.isSafeInteger(endDays)) {
      throw new SpecError(`${where}: 累计偏移(step×count)超出可表示范围,拒绝展开`);
    }
    const [sy] = civilFromDays(startDays);
    const [ey] = civilFromDays(endDays);
    if (sy < SEQ_MIN_YEAR || sy > SEQ_MAX_YEAR || ey < SEQ_MIN_YEAR || ey > SEQ_MAX_YEAR) {
      throw new SpecError(
        `${where}: 序列端点超出支持的日历年域 ${SEQ_MIN_YEAR}–${SEQ_MAX_YEAR}` +
        `(start=${sy}, end=${ey})——换小 step/count 或改用逐格写入`,
      );
    }
    const positions = [];
    for (let k = 0; k < n; k++) {
      positions.push(
        rows === 1
          ? { row: range.start_row, col: range.start_col + k }
          : { row: range.start_row + k, col: range.start_col },
      );
    }
    // 冲突检测(2026-10-19 修正:原实现会静默覆盖已写入的格):rows 的有值格
    // 与此前 dateSequences 已声明的格都算冲突;显式空白(v:null 样式格)是有意
    // 保留的行为,不算冲突。在写任何格之前对整个序列验完。
    // O(1) 查找(2026-10-19 二次修正:原逐位置 .some() 扫描是 O(n²),大 count
    // 域内合法序列也会挂死 driver——与巨大 step 同类失效,经 count 而非 step)。
    if (occupiedCells === null) {
      occupiedCells = new Set();
      for (const e of sheet.cells) {
        if (e.cell !== null) occupiedCells.add(`${e.row}:${e.col}`);
      }
    }
    for (const pos of positions) {
      const key = `${pos.row}:${pos.col}`;
      if (claimed.has(key)) {
        throw new SpecError(`${where}.range 与之前的 dateSequences 声明重叠(位置 ${a1(pos.row, pos.col)})`);
      }
      if (occupiedCells.has(key)) {
        throw new SpecError(`${where}.range 与 rows 中已有的有值格冲突(位置 ${a1(pos.row, pos.col)})——先移除该格再用日期序列`);
      }
      claimed.add(key);
    }
    for (let k = 0; k < n; k++) {
      const pos = positions[k];
      let cell;
      if (asFormula) {
        // 公式形态(可续算契约):首格 =DATE(y,m,d) 是可编辑锚,其余格都
        // 引用首格——day/week 用天数偏移,month/year 用 EDATE(首格, 累计
        // 月数)。EDATE 以输入日期的日号为锚、短月收敛,与字面量展开逐格
        // 等价(2026-10-19 修正:原实现逐格链式引用上一格,EDATE 链会在
        // 02-29 锚上丢日号算成 03-29;改成锚定首格后改首格全列联动)。
        // 绝对引用($A$2)防拖拽/复制错位。
        const ref = `$${indexToCol(positions[0].col)}$${positions[0].row + 1}`;
        const f =
          k === 0
            ? `=DATE(${startOfExpr(start.text)})`
            : unit === "day" || unit === "week"
              ? `=${ref}+${step * k * (unit === "day" ? 1 : 7)}`
              : `=EDATE(${ref},${step * k * (unit === "month" ? 1 : 12)})`;
        cell = { row: pos.row, col: pos.col, value_type: "FORMULA", formula: f };
        sheet.formulaCells.push({ row: pos.row, col: pos.col, formula: f });
      } else {
        const serial = civilAddDays(startDays, unit, step * k) - EXCEL_EPOCH_DAYS;
        cell = { row: pos.row, col: pos.col, value_type: "NUMBER", number_value: serial };
      }
      const out = { row: pos.row, col: pos.col, cell };
      out.styleName = styleName ?? undefined;
      out.format = format ?? undefined;
      sheet.cells.push(out);
      if (out.styleName || out.format) {
        sheet.styleRuns.push({
          start_row: pos.row, start_col: pos.col, end_row: pos.row, end_col: pos.col,
          styleName: out.styleName ?? null, format: out.format ?? null,
        });
      }
      touch(sheet, pos.row, pos.col);
    }
    // 序列展开后的不变量自检(与实现共享同一 civil-day 运算,防实现漂移):
    // uniqueness + continuity(相邻间隔恰为 step×unit 的日历天数)。
    const seen = new Set();
    let prev = null;
    for (let k = 0; k < n; k++) {
      const d = civilAddDays(startDays, unit, step * k);
      if (seen.has(d)) throw new SpecError(`${where}: 第 ${k + 1} 个日期重复(uniqueness 违反)`);
      seen.add(d);
      if (prev !== null) {
        // 月份/年份步进的日历间隔不是常数(钉住日号在短月收敛),自检只做
        // "递增"断言;day/week 才有恒定间隔。
        if (unit === "day" || unit === "week") {
          const expected = prev + step * (unit === "day" ? 1 : 7);
          if (d !== expected) throw new SpecError(`${where}: 第 ${k + 1} 个日期不连续(continuity 违反)`);
        } else if (d <= prev) {
          throw new SpecError(`${where}: 第 ${k + 1} 个日期未递增(continuity 违反)`);
        }
      }
      prev = d;
    }
  }
}

/**
 * 把 "YYYY-MM-DD" 拆成 DATE(y,m,d) 公式参数。
 */
function startOfExpr(dateStr) {
  const m = String(dateStr).match(DATE_RE);
  if (!m) throw new SpecError(`dateSequence.start 非法: ${JSON.stringify(dateStr)}`);
  return `${m[1]},${Number(m[2])},${Number(m[3])}`;
}

// ---------------------------------------------------------------------------
// spec 加载与校验

const SHEET_NAME_BAD = /[\\/:*?[\]]/;
const BORDER_STYLES = { none: 0, thin: 1, medium: 2, dashed: 3, dotted: 4, thick: 5, double: 6, hair: 7 };
const CF_OPS = { ">": "GT", "<": "LT", ">=": "GTE", "<=": "LTE", "==": "EQ", "=": "EQ", "!=": "NEQ", between: "BETWEEN", notBetween: "NOT_BETWEEN" };
const CHART_TYPES = new Set([
  "line", "markerLine", "stackedLine", "area", "stackedArea", "percentStackedArea",
  "clusteredColumn", "stackedColumn", "percentStackedColumn",
  "clusteredBar", "stackedBar", "percentStackedBar",
  "pie", "doughnut", "scatter", "smoothLineScatter", "radar",
  "clusteredColumnAndLineCombo",
]);
const STYLE_KEYS = new Set(["bold", "italic", "underline", "strike", "font", "size", "color", "fill", "align", "valign", "wrap", "format", "border"]);
const CELL_KEYS = new Set(["v", "f", "d", "style", "format", "link"]);
const SHEET_KEYS = new Set(["name", "rows", "styles", "styleRanges", "merges", "freeze", "filter", "columns", "rowHeights", "validations", "conditionalFormats", "charts", "links", "dateSequences"]);

async function loadSpec(specPath) {
  if (!existsSync(specPath)) fail(`spec 文件不存在: ${specPath}`);
  let mod;
  try {
    mod = await import(pathToFileURL(resolve(specPath)).href);
  } catch (e) {
    fail(`spec 加载失败(${specPath}): ${e.message}`);
  }
  const spec = mod.default;
  if (!spec || typeof spec !== "object" || Array.isArray(spec)) {
    fail(`spec 必须 export default 一个对象 ({sheets:[...]}),实际导出的是 ${Array.isArray(spec) ? "数组" : typeof spec}`);
  }
  return spec;
}

/** 校验并归一化。任何不满足都抛 SpecError(带定位)。返回 { sheets: [NormalizedSheet] }。 */
function normalizeSpec(spec) {
  for (const k of Object.keys(spec)) {
    if (k !== "sheets") throw new SpecError(`spec 顶层不支持字段 "${k}"(只支持 sheets)`);
  }
  if (!Array.isArray(spec.sheets) || spec.sheets.length === 0) {
    throw new SpecError("spec.sheets 必须是非空数组");
  }
  const names = new Set();
  const sheets = spec.sheets.map((raw, i) => normalizeSheet(raw, i, names));
  return { sheets };
}

function normalizeSheet(raw, idx, names) {
  const at = `sheets[${idx}]`;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new SpecError(`${at} 必须是对象`);
  for (const k of Object.keys(raw)) {
    if (!SHEET_KEYS.has(k)) throw new SpecError(`${at} 不支持字段 "${k}"(支持: ${[...SHEET_KEYS].join("/")})`);
  }
  const name = raw.name;
  if (typeof name !== "string" || !name.trim()) throw new SpecError(`${at}.name 必填`);
  if (name.length > 31) throw new SpecError(`${at}.name 超过 31 字符: "${name}"`);
  if (SHEET_NAME_BAD.test(name)) throw new SpecError(`${at}.name 含非法字符(\\ / : * ? [ ]): "${name}"`);
  if (names.has(name)) throw new SpecError(`子表名重复: "${name}"`);
  names.add(name);

  // 命名样式先验完,单元格/范围引用它时才能判存在。
  const styles = {};
  for (const [sname, sdef] of Object.entries(raw.styles ?? {})) {
    styles[sname] = normalizeStyle(sdef, `${at}.styles.${sname}`);
  }

  const sheet = {
    name,
    styles,
    cells: [],        // {row, col, cell:{value_type,...}} 引擎入参形态
    formulaCells: [], // {row, col, formula} 门禁用
    styleRuns: [],    // {start_row,start_col,end_row,end_col, style:{...}} 已合并
    borders: [],      // {start_row,..., positions:[int], border_style:int, border_color:"RRGGBB"}
    merges: [],
    freeze: null,
    filter: null,
    dimensions: [],   // {dimension_type, start_index, end_index, size}
    validations: [],
    condFormats: [],
    charts: [],
    links: [],
    maxRow: -1,
    maxCol: -1,
  };

  normalizeRows(raw.rows, at, sheet);
  normalizeStyleRanges(raw.styleRanges, at, sheet);
  normalizeMerges(raw.merges, at, sheet);
  normalizeFreeze(raw.freeze, at, sheet);
  normalizeFilter(raw.filter, at, sheet);
  normalizeDimensions(raw, at, sheet);
  normalizeValidations(raw.validations, at, sheet);
  normalizeCondFormats(raw.conditionalFormats, at, sheet);
  normalizeCharts(raw.charts, at, sheet);
  normalizeLinks(raw.links, at, sheet);
  // dateSequences 声明式展开(序列不变量仅在声明处校验;手写日期列不推断
  // 序列契约——台账/事件日志/源数据表中的重复或非等差日期是合法数据)。
  normalizeDateSequences(raw.dateSequences, at, sheet);
  coalesceStyleRuns(sheet);
  return sheet;
}

function normalizeStyle(raw, at) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new SpecError(`${at} 必须是对象`);
  for (const k of Object.keys(raw)) {
    if (!STYLE_KEYS.has(k)) throw new SpecError(`${at} 不支持字段 "${k}"(支持: ${[...STYLE_KEYS].join("/")})`);
  }
  const out = {};
  if (raw.bold !== undefined) out.bold = bool(raw.bold, `${at}.bold`);
  if (raw.italic !== undefined) out.italic = bool(raw.italic, `${at}.italic`);
  if (raw.strike !== undefined) out.strike = bool(raw.strike, `${at}.strike`);
  if (raw.underline !== undefined) {
    if (!(raw.underline === true || raw.underline === "single" || raw.underline === "double" || raw.underline === "none")) {
      throw new SpecError(`${at}.underline 只支持 true/"single"/"double"/"none"`);
    }
    out.underline = raw.underline === true ? "single" : raw.underline;
  }
  if (raw.font !== undefined) out.font = str(raw.font, `${at}.font`);
  if (raw.size !== undefined) out.size = int(raw.size, `${at}.size`, 1);
  if (raw.color !== undefined) out.color = hex6(raw.color, `${at}.color`);
  if (raw.fill !== undefined) out.fill = hex6(raw.fill, `${at}.fill`);
  if (raw.align !== undefined) {
    if (!["general", "left", "center", "right"].includes(raw.align)) throw new SpecError(`${at}.align 只支持 general/left/center/right`);
    out.align = raw.align;
  }
  if (raw.valign !== undefined) {
    if (!["top", "center", "bottom"].includes(raw.valign)) throw new SpecError(`${at}.valign 只支持 top/center/bottom`);
    out.valign = raw.valign;
  }
  if (raw.wrap !== undefined) out.wrap = bool(raw.wrap, `${at}.wrap`);
  if (raw.format !== undefined) out.format = str(raw.format, `${at}.format`);
  if (raw.border !== undefined) out.border = normalizeBorder(raw.border, `${at}.border`);
  return out;
}

function normalizeBorder(raw, at) {
  // "thin" → 四边+内部线全用 thin;对象 → 按边指定 {top,bottom,left,right,innerV,innerH},
  // 每边是线型名或 {style, color}。
  const one = (v, what) => {
    if (typeof v === "string") return { style: v, color: null };
    if (v && typeof v === "object" && !Array.isArray(v)) return { style: v.style, color: v.color ?? null };
    throw new SpecError(`${at}.${what} 必须是线型名或 {style, color}`);
  };
  const finish = (b) => {
    if (!(b.style in BORDER_STYLES)) throw new SpecError(`${at} 的线型 "${b.style}" 未知(支持: ${Object.keys(BORDER_STYLES).join("/")})`);
    return { style: BORDER_STYLES[b.style], color: b.color == null ? "000000" : hex6(b.color, `${at} 边框颜色`) };
  };
  if (typeof raw === "string") {
    const b = finish({ style: raw, color: null });
    return { all: b };
  }
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const out = {};
    for (const [k, v] of Object.entries(raw)) {
      if (!["top", "bottom", "left", "right", "innerV", "innerH"].includes(k)) {
        throw new SpecError(`${at} 不支持边 "${k}"(支持 top/bottom/left/right/innerV/innerH)`);
      }
      out[k] = finish(one(v, k));
    }
    return out;
  }
  throw new SpecError(`${at} 必须是线型名(如 "thin")或按边对象`);
}

function bool(v, at) {
  if (typeof v !== "boolean") throw new SpecError(`${at} 必须是布尔值`);
  return v;
}
function str(v, at) {
  if (typeof v !== "string" || !v) throw new SpecError(`${at} 必须是非空字符串`);
  return v;
}
function int(v, at, min = 0) {
  if (!Number.isInteger(v) || v < min) throw new SpecError(`${at} 必须是不小于 ${min} 的整数`);
  return v;
}

function touch(sheet, row, col) {
  if (row > sheet.maxRow) sheet.maxRow = row;
  if (col > sheet.maxCol) sheet.maxCol = col;
}
function touchRange(sheet, r) {
  touch(sheet, r.end_row, r.end_col);
}

function normalizeRows(rows, at, sheet) {
  if (!Array.isArray(rows)) throw new SpecError(`${at}.rows 必须是数组(每行一个数组)`);
  rows.forEach((row, r) => {
    if (!Array.isArray(row)) throw new SpecError(`${at}.rows[${r}] 必须是数组`);
    row.forEach((cell, c) => {
      normalizeCell(cell, r, c, `${at}.rows[${r}][${c}]`, sheet);
    });
  });
}

function normalizeCell(cell, r, c, at, sheet) {
  if (cell === null || cell === undefined) return;
  let obj;
  if (typeof cell === "string") obj = { v: cell };
  else if (typeof cell === "number") obj = { v: cell };
  else if (typeof cell === "boolean") obj = { v: cell };
  else if (typeof cell === "object" && !Array.isArray(cell)) obj = cell;
  else throw new SpecError(`${at} 是非法单元格(${JSON.stringify(cell)})`);

  for (const k of Object.keys(obj)) {
    if (!CELL_KEYS.has(k)) throw new SpecError(`${at} 不支持字段 "${k}"(支持: ${[...CELL_KEYS].join("/")})`);
  }
  const kinds = ["v", "f", "d"].filter((k) => obj[k] !== undefined || (k === "v" && obj.v === null));
  if (kinds.length !== 1) throw new SpecError(`${at} 必须在 v/f/d 中恰好指定一个(实际 ${kinds.length} 个)`);

  const out = { row: r, col: c };
  if (obj.v === null) {
    // 显式空白 + 样式:v:null 表示"这一格保持空白,但要带样式/格式"(如金额列的空行)。
    // 不写任何值(不是 0 也不是空串),样式照常下发;v 与 f/d 混用仍被上面恰好一个的检查拒绝。
    out.cell = null;
  } else if (obj.v !== undefined) {
    if (typeof obj.v === "number") {
      if (!Number.isFinite(obj.v)) throw new SpecError(`${at}.v 不是有限数值`);
      out.cell = { row: r, col: c, value_type: "NUMBER", number_value: obj.v };
    } else if (typeof obj.v === "boolean") {
      out.cell = { row: r, col: c, value_type: "BOOL", bool_value: obj.v };
    } else if (typeof obj.v === "string") {
      if (obj.v.startsWith("=")) throw new SpecError(`${at}: 以 "=" 开头的字符串会被当成文本原样写入是有歧义的——公式请写 { f: "${obj.v}" }`);
      out.cell = { row: r, col: c, value_type: "STRING", string_value: obj.v };
    } else if (obj.v && typeof obj.v === "object" && !Array.isArray(obj.v)) {
      // map/循环统一加样式时,已是 {f}/{d} 的格常被二次包成 {v:{f:...}}。
      throw new SpecError(
        `${at}.v 是单元格对象 ${JSON.stringify(obj.v)}——单元格对象不能嵌套。` +
          `把字段展开到同一层,如 { f: "=...", style: "x" };map 加样式时写成 ` +
          `typeof x === "object" && x !== null ? { ...x, style } : { v: x, style }`,
      );
    } else {
      throw new SpecError(`${at}.v 只支持 string/number/boolean/null`);
    }
  } else if (obj.f !== undefined) {
    if (typeof obj.f !== "string" || !obj.f.startsWith("=") || obj.f.length < 2) {
      throw new SpecError(`${at}.f 公式必须以 "=" 开头(引擎校验规则),实际: ${JSON.stringify(obj.f)}`);
    }
    out.cell = { row: r, col: c, value_type: "FORMULA", formula: obj.f };
    sheet.formulaCells.push({ row: r, col: c, formula: obj.f });
  } else {
    const parsed = dateToSerial(String(obj.d));
    if (parsed === null) throw new SpecError(`${at}.d 只接受 "YYYY-MM-DD" 或 "YYYY-MM-DD HH:mm[:ss]",实际: ${JSON.stringify(obj.d)}`);
    if (parsed.invalid) throw new SpecError(`${at}.d ${parsed.invalid}`);
    out.cell = { row: r, col: c, value_type: "NUMBER", number_value: parsed.serial };
    // 日期格必须带数字格式,否则交付物里是一串序列号(诊断里的真实失效模式)。
    if (obj.format === undefined && !(obj.style && sheet.styles[obj.style]?.format)) {
      obj.format = parsed.format;
    }
  }

  if (obj.style !== undefined) {
    if (typeof obj.style !== "string" || !sheet.styles[obj.style]) {
      throw new SpecError(`${at}.style 引用了未定义的样式 "${obj.style}"(在 sheet.styles 里定义)`);
    }
    out.styleName = obj.style;
  }
  if (obj.format !== undefined) out.format = str(obj.format, `${at}.format`);
  if (obj.link !== undefined) out.link = str(obj.link, `${at}.link`);

  sheet.cells.push(out);
  touch(sheet, r, c);
  if (out.styleName || out.format) {
    sheet.styleRuns.push({
      start_row: r, start_col: c, end_row: r, end_col: c,
      styleName: out.styleName ?? null,
      format: out.format ?? null,
    });
  }
  if (out.link) sheet.links.push({ row: r, col: c, url: out.link });
}

function normalizeStyleRanges(list, at, sheet) {
  for (const [i, e] of (list ?? []).entries()) {
    const where = `${at}.styleRanges[${i}]`;
    const range = parseRange(e?.range);
    if (!range) throw new SpecError(`${where}.range 非法: ${JSON.stringify(e?.range)}`);
    if (range.sheet) throw new SpecError(`${where}.range 不带子表前缀(范围本来就属于当前子表)`);
    if (typeof e.style !== "string" || !sheet.styles[e.style]) throw new SpecError(`${where}.style 引用了未定义的样式 "${e.style}"`);
    sheet.styleRuns.push({ ...range, styleName: e.style, format: null, layer: 0 });
    touchRange(sheet, range);
  }
}

function normalizeMerges(list, at, sheet) {
  const seen = [];
  for (const [i, m] of (list ?? []).entries()) {
    const range = parseRange(m);
    if (!range) throw new SpecError(`${at}.merges[${i}] 非法: ${JSON.stringify(m)}`);
    if (range.sheet) throw new SpecError(`${at}.merges[${i}] 不带子表前缀`);
    if (range.start_row === range.end_row && range.start_col === range.end_col) {
      throw new SpecError(`${at}.merges[${i}] 是单格,无需合并: ${m}`);
    }
    for (const prev of seen) {
      const overlap = !(range.end_row < prev.start_row || range.start_row > prev.end_row || range.end_col < prev.start_col || range.start_col > prev.end_col);
      if (overlap) throw new SpecError(`${at}.merges[${i}] 与之前的合并区重叠: ${m}`);
    }
    seen.push(range);
    sheet.merges.push(range);
    touchRange(sheet, range);
  }
}

function normalizeFreeze(raw, at, sheet) {
  if (raw === undefined) return;
  if (!raw || typeof raw !== "object") throw new SpecError(`${at}.freeze 必须是 {rows, cols}`);
  const rows = raw.rows ?? 0;
  const cols = raw.cols ?? 0;
  int(rows, `${at}.freeze.rows`);
  int(cols, `${at}.freeze.cols`);
  if (rows === 0 && cols === 0) return;
  sheet.freeze = { rows, cols };
}

function normalizeFilter(raw, at, sheet) {
  if (raw === undefined) return;
  const range = parseRange(raw);
  if (!range) throw new SpecError(`${at}.filter 非法: ${JSON.stringify(raw)}`);
  if (range.sheet) throw new SpecError(`${at}.filter 不带子表前缀`);
  sheet.filter = range;
  touchRange(sheet, range);
}

/** columns: {"A": 14, "C:E": 20} 字符宽;rowHeights: {"2": 30, "5:8": 22} 像素,1-based 行号。 */
function normalizeDimensions(raw, at, sheet) {
  for (const [key, width] of Object.entries(raw.columns ?? {})) {
    const m = key.toUpperCase().match(/^([A-Z]+)(?::([A-Z]+))?$/);
    if (!m) throw new SpecError(`${at}.columns 的键必须是列字母或 "C:E" 区间: "${key}"`);
    const c1 = colToIndex(m[1]);
    const c2 = m[2] ? colToIndex(m[2]) : c1;
    if (c1 < 0 || c2 < 0) throw new SpecError(`${at}.columns 的键非法: "${key}"`);
    if (typeof width !== "number" || !(width > 0)) throw new SpecError(`${at}.columns["${key}"] 必须是正数(字符宽)`);
    // 与 openpyxl/Excel 的列宽单位(字符宽)换算到引擎的像素:约 7px/字符 + 5px 内边距。
    sheet.dimensions.push({ dimension_type: "col", start_index: Math.min(c1, c2), end_index: Math.max(c1, c2), size: Math.round(width * 7 + 5) });
    touch(sheet, 0, Math.max(c1, c2));
  }
  for (const [key, height] of Object.entries(raw.rowHeights ?? {})) {
    const m = key.match(/^(\d+)(?::(\d+))?$/);
    if (!m) throw new SpecError(`${at}.rowHeights 的键必须是 1-based 行号或 "5:8" 区间: "${key}"`);
    const r1 = parseInt(m[1], 10) - 1;
    const r2 = m[2] ? parseInt(m[2], 10) - 1 : r1;
    if (r1 < 0 || r2 < 0) throw new SpecError(`${at}.rowHeights 的键非法(行号从 1 起): "${key}"`);
    if (typeof height !== "number" || !(height > 0)) throw new SpecError(`${at}.rowHeights["${key}"] 必须是正数(像素)`);
    sheet.dimensions.push({ dimension_type: "row", start_index: Math.min(r1, r2), end_index: Math.max(r1, r2), size: height });
    touch(sheet, Math.max(r1, r2), 0);
  }
}

function normalizeValidations(list, at, sheet) {
  for (const [i, v] of (list ?? []).entries()) {
    const where = `${at}.validations[${i}]`;
    const range = parseRange(v?.range);
    if (!range) throw new SpecError(`${where}.range 非法: ${JSON.stringify(v?.range)}`);
    if (range.sheet) throw new SpecError(`${where}.range 不带子表前缀`);
    if (v.list !== undefined) {
      if (!Array.isArray(v.list) || v.list.length === 0 || v.list.some((x) => typeof x !== "string" || !x)) {
        throw new SpecError(`${where}.list 必须是非空字符串数组`);
      }
      sheet.validations.push({ range, list: v.list });
    } else if (v.type !== undefined) {
      const type = String(v.type).toUpperCase();
      if (!["WHOLE", "DECIMAL", "DATE", "TIME", "TEXT_LENGTH"].includes(type)) {
        throw new SpecError(`${where}.type 只支持 WHOLE/DECIMAL/DATE/TIME/TEXT_LENGTH(下拉用 list)`);
      }
      const op = v.op;
      if (!(op in CF_OPS)) throw new SpecError(`${where}.op 非法: ${JSON.stringify(op)}`);
      if (v.value === undefined) throw new SpecError(`${where}.value 必填`);
      const needs2 = CF_OPS[op] === "BETWEEN" || CF_OPS[op] === "NOT_BETWEEN";
      if (needs2 && v.value2 === undefined) throw new SpecError(`${where}.op=${op} 需要 value2`);
      sheet.validations.push({ range, type, op: CF_OPS[op], value: String(v.value), value2: needs2 ? String(v.value2) : undefined });
    } else {
      throw new SpecError(`${where} 需要 list(下拉)或 type+op+value(界值)之一`);
    }
    touchRange(sheet, range);
  }
}

function normalizeCondFormats(list, at, sheet) {
  for (const [i, cf] of (list ?? []).entries()) {
    const where = `${at}.conditionalFormats[${i}]`;
    const range = parseRange(cf?.range);
    if (!range) throw new SpecError(`${where}.range 非法: ${JSON.stringify(cf?.range)}`);
    if (range.sheet) throw new SpecError(`${where}.range 不带子表前缀`);
    if (!(cf?.op in CF_OPS)) throw new SpecError(`${where}.op 非法: ${JSON.stringify(cf?.op)}(支持 ${Object.keys(CF_OPS).join("/")};公式型/数据条本链路不支持)`);
    if (cf.value === undefined) throw new SpecError(`${where}.value 必填`);
    const needs2 = CF_OPS[cf.op] === "BETWEEN" || CF_OPS[cf.op] === "NOT_BETWEEN";
    if (needs2 && cf.value2 === undefined) throw new SpecError(`${where}.op=${cf.op} 需要 value2`);
    const style = cf.style;
    if (!style || typeof style !== "object") throw new SpecError(`${where}.style 必填({fill?, color?, bold?, italic?, underline?, strike?})`);
    for (const k of Object.keys(style)) {
      if (!["fill", "color", "bold", "italic", "underline", "strike"].includes(k)) {
        throw new SpecError(`${where}.style 不支持字段 "${k}"`);
      }
    }
    const out = { range, op: CF_OPS[cf.op], value: cf.value, value2: cf.value2, style: {} };
    if (style.fill !== undefined) out.style.fill = hex6(style.fill, `${where}.style.fill`);
    if (style.color !== undefined) out.style.color = hex6(style.color, `${where}.style.color`);
    for (const k of ["bold", "italic", "underline", "strike"]) {
      if (style[k] !== undefined) out.style[k] = bool(style[k], `${where}.style.${k}`);
    }
    if (Object.keys(out.style).length === 0) throw new SpecError(`${where}.style 至少要有一个字段`);
    sheet.condFormats.push(out);
    touchRange(sheet, range);
  }
}

function normalizeCharts(list, at, sheet) {
  for (const [i, ch] of (list ?? []).entries()) {
    const where = `${at}.charts[${i}]`;
    if (!CHART_TYPES.has(ch?.type)) {
      throw new SpecError(`${where}.type 未知: ${JSON.stringify(ch?.type)}(支持: ${[...CHART_TYPES].join("/")})`);
    }
    const data = parseRange(ch?.data);
    if (!data) throw new SpecError(`${where}.data 非法: ${JSON.stringify(ch?.data)}`);
    // 实测:add_chart 的 data_range 没有子表维度,多塞 sheet_id 会被静默忽略,图表指向自己所在表。
    if (data.sheet) {
      throw new SpecError(`${where}.data 不能跨子表("${ch.data}")——editor_sdk 的图表数据源只支持同表区域;把图表放到数据所在子表,或在该表备一份图表用数据区`);
    }
    const atAnchor = parseRange(ch?.at ?? "");
    if (!atAnchor) throw new SpecError(`${where}.at 必填且是锚点单元格(如 "F2"),实际: ${JSON.stringify(ch?.at)}`);
    const out = {
      type: ch.type,
      data,
      title: ch.title === undefined ? undefined : str(ch.title, `${where}.title`),
      at: { row: atAnchor.start_row, col: atAnchor.start_col },
      width: ch.width === undefined ? 480 : int(ch.width, `${where}.width`, 1),
      height: ch.height === undefined ? 300 : int(ch.height, `${where}.height`, 1),
      firstRowHeader: ch.firstRowHeader !== false,
      firstColCategory: ch.firstColCategory !== false,
      // 系列方向默认按列(use_column_as_series=true):本链路的表都是「每行一条记录、
      // 每列一个字段」,系列即字段列;按行是少数布局,用 byColumn:false 显式翻过。
      byColumn: ch.byColumn !== false,
    };
    sheet.charts.push(out);
    touchRange(sheet, data);
    touch(sheet, out.at.row, out.at.col);
  }
}

function normalizeLinks(list, at, sheet) {
  for (const [i, l] of (list ?? []).entries()) {
    const where = `${at}.links[${i}]`;
    const cell = parseRange(l?.cell);
    if (!cell) throw new SpecError(`${where}.cell 非法: ${JSON.stringify(l?.cell)}`);
    if (cell.sheet) throw new SpecError(`${where}.cell 不带子表前缀`);
    if (cell.start_row !== cell.end_row || cell.start_col !== cell.end_col) throw new SpecError(`${where}.cell 必须是单格`);
    sheet.links.push({ row: cell.start_row, col: cell.start_col, url: str(l.url, `${where}.url`), text: l.text });
    touch(sheet, cell.start_row, cell.start_col);
  }
}

/**
 * 把样式引用合并成大区间:先按 (层,样式,format) 分组,组内把每个 run 拆成逐行段、
 * 行内取连续列段,再纵向合并相同列段。
 *
 * 层决定下发顺序与覆盖关系:styleRanges(layer 0)先下,单元格自身的 style/format
 * (layer 1)后下——同一格两者都有时,更具体的单元格设置生效。
 */
function coalesceStyleRuns(sheet) {
  const groups = new Map(); // key -> { layer, styleName, format, runs }
  for (const run of sheet.styleRuns) {
    const layer = run.layer ?? 1;
    const key = JSON.stringify([layer, run.styleName ?? null, run.format ?? null]);
    if (!groups.has(key)) groups.set(key, { layer, styleName: run.styleName ?? null, format: run.format ?? null, runs: [] });
    groups.get(key).runs.push(run);
  }
  const merged = [];
  // 稳定排序:同层内保持首次出现的顺序
  const ordered = [...groups.values()].sort((a, b) => a.layer - b.layer);
  for (const { styleName, format, runs } of ordered) {
    // 行内连续列合并:多行 run 拆到它覆盖的每一行(只按 start_row 归行会丢掉其余行)
    const byRow = new Map();
    for (const r of runs) {
      for (let row = r.start_row; row <= r.end_row; row++) {
        if (!byRow.has(row)) byRow.set(row, []);
        byRow.get(row).push(r);
      }
    }
    const rowRuns = [];
    for (const [row, list] of byRow) {
      list.sort((a, b) => a.start_col - b.start_col);
      let cur = null;
      for (const r of list) {
        if (cur && r.start_col <= cur.end_col + 1) {
          cur.end_col = Math.max(cur.end_col, r.end_col);
        } else {
          if (cur) rowRuns.push(cur);
          cur = { start_row: row, end_row: row, start_col: r.start_col, end_col: r.end_col };
        }
      }
      if (cur) rowRuns.push(cur);
    }
    // 纵向合并:列区间相同的相邻行段
    rowRuns.sort((a, b) => a.start_col - b.start_col || a.start_row - b.start_row);
    const byCols = new Map();
    for (const r of rowRuns) {
      const ck = `${r.start_col}:${r.end_col}`;
      if (!byCols.has(ck)) byCols.set(ck, []);
      byCols.get(ck).push(r);
    }
    for (const list of byCols.values()) {
      list.sort((a, b) => a.start_row - b.start_row);
      let cur = null;
      for (const r of list) {
        if (cur && r.start_row <= cur.end_row + 1) {
          cur.end_row = r.end_row;
        } else {
          if (cur) merged.push(cur);
          cur = { ...r, styleName, format };
        }
      }
      if (cur) merged.push(cur);
    }
  }
  sheet.styleRuns = merged;
}

// ---------------------------------------------------------------------------
// 引擎客户端

class Engine {
  constructor(baseUrl, token) {
    this.base = baseUrl; // http://127.0.0.1:39099
    this.authHeaders = token ? { Authorization: `Bearer ${token}` } : {};
    this.rpcId = 0;
  }

  async httpPost(path, body, timeoutMs = HTTP_TIMEOUT_MS) {
    let res;
    try {
      res = await fetch(this.base + path, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...this.authHeaders },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      throw new EngineError(`连不上 editor_sdk(${this.base}${path}): ${e.message}`);
    }
    const text = await res.text();
    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      throw new EngineError(`editor_sdk 返回非 JSON(${path}, HTTP ${res.status}): ${text.slice(0, 200)}`);
    }
    return { status: res.status, payload };
  }

  async httpGet(path, timeoutMs = HTTP_TIMEOUT_MS) {
    let res;
    try {
      res = await fetch(this.base + path, { headers: this.authHeaders, signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      throw new EngineError(`连不上 editor_sdk(${this.base}${path}): ${e.message}`);
    }
    const text = await res.text();
    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      throw new EngineError(`editor_sdk 返回非 JSON(${path}, HTTP ${res.status}): ${text.slice(0, 200)}`);
    }
    return { status: res.status, payload };
  }

  /** MCP tools/call。返回工具文本(结构化数据在 text 的 JSON 里)。失败抛 EngineError。 */
  async call(tool, args, timeoutMs = HTTP_TIMEOUT_MS) {
    const { status, payload } = await this.httpPost("/mcp", {
      jsonrpc: "2.0",
      id: ++this.rpcId,
      method: "tools/call",
      params: { name: tool, arguments: args },
    }, timeoutMs);
    if (payload?.error) throw new EngineError(`${tool}: ${payload.error.message ?? JSON.stringify(payload.error)}`);
    const content = payload?.result?.content;
    const text = Array.isArray(content) ? content.map((c) => c.text ?? "").join("\n") : "";
    if (payload?.result?.isError) throw new EngineError(`${tool}: ${text || "未知错误"}`);
    if (status !== 200) throw new EngineError(`${tool}: HTTP ${status} ${text.slice(0, 200)}`);
    return text;
  }

  async callJson(tool, args) {
    const text = await this.call(tool, args);
    try {
      return JSON.parse(text);
    } catch {
      throw new EngineError(`${tool}: 返回不是 JSON: ${text.slice(0, 200)}`);
    }
  }
}

// ---------------------------------------------------------------------------
// 建簿主流程

function portFileUrl(home = homedir()) {
  try {
    const port = readFileSync(join(home, ".workbuddy", "tencent-docs-engine.port"), "utf8").trim();
    if (/^\d{2,5}$/.test(port)) return `http://127.0.0.1:${port}/mcp`;
  } catch {
    // 端口文件不存在或不可读,回落默认端口
  }
  return null;
}

function resolveEngineUrl(flagValue, env = process.env, home = homedir()) {
  return flagValue?.trim()
    || env.TENCENT_DOCS_LOCAL_MCP?.trim()
    || env.SHEET_LOCAL_UPSTREAM_URL?.trim()
    || portFileUrl(home)
    || DEFAULT_MCP_URL;
}

/**
 * editor_sdk 开鉴权时宿主把 editor_sdk_token 与 TENCENT_DOCS_LOCAL_MCP 成对注入。只发给宿主显式注入的本机端点:
 * 端口文件 / 默认端口 / 手填的 --engine 可能是本机任意进程占的口,带上 token 等于把它交出去。
 * 与 hooks/save-on-subagent-stop.mjs 的 resolveUpstreamAuthToken 同一判定。
 */
function resolveEngineAuthToken(engineUrl, env = process.env) {
  const token = env.editor_sdk_token?.trim();
  const explicit = env.TENCENT_DOCS_LOCAL_MCP?.trim() || env.SHEET_LOCAL_UPSTREAM_URL?.trim();
  if (!token || !explicit || engineUrl !== explicit) return undefined;
  try {
    const { hostname } = new URL(engineUrl);
    return hostname === "127.0.0.1" || hostname === "localhost" ? token : undefined;
  } catch {
    return undefined;
  }
}

function engineFromEnv(flagValue) {
  const raw = resolveEngineUrl(flagValue);
  let url;
  try {
    url = new URL(raw);
  } catch {
    fail(`引擎地址不是合法 URL: "${raw}"(来自 --engine / TENCENT_DOCS_LOCAL_MCP / SHEET_LOCAL_UPSTREAM_URL / 端口文件)`);
  }
  if (!/^https?:$/.test(url.protocol)) fail(`引擎地址必须是 http(s):// 开头: "${raw}"`);
  return { base: `${url.protocol}//${url.host}`, token: resolveEngineAuthToken(raw) };
}

/** 把一份命名样式(含单元格 format 覆盖)翻成 set_cell_style 的 format 入参。 */
function toStyleFormat(style, formatOverride) {
  const format = {};
  if (style.bold !== undefined) format.bold = style.bold;
  if (style.italic !== undefined) format.italic = style.italic;
  if (style.strike !== undefined) format.strike_through = style.strike;
  if (style.underline !== undefined) format.underline = style.underline;
  if (style.font !== undefined) format.font_family = style.font;
  if (style.size !== undefined) format.font_size = style.size;
  if (style.color !== undefined) format.font_color = `FF${style.color}`;
  if (style.fill !== undefined) format.background_color = `FF${style.fill}`;
  if (style.align !== undefined) format.horizontal_align = style.align;
  if (style.valign !== undefined) format.vertical_align = style.valign;
  if (style.wrap !== undefined) format.wrap_text = style.wrap;
  const nf = formatOverride ?? style.format;
  if (nf !== undefined) format.number_format_pattern = nf;
  return format;
}

/** 把命名样式里的 border 定义摊成 set_border 调用参数列表。 */
function toBorderCalls(range, border) {
  if (!border) return [];
  const defs = border.all
    ? [{ positions: [0, 1, 2, 3, 4, 5], def: border.all }]
    : Object.entries({
        top: 0, bottom: 1, left: 2, right: 3, innerV: 4, innerH: 5,
      })
        .filter(([k]) => border[k])
        .map(([k, pos]) => ({ positions: [pos], def: border[k] }));
  // 相同 (style,color) 合并到一次调用
  const byKey = new Map();
  for (const { positions, def } of defs) {
    const key = `${def.style}|${def.color}`;
    if (!byKey.has(key)) byKey.set(key, { def, positions: [] });
    byKey.get(key).positions.push(...positions);
  }
  return [...byKey.values()].map(({ def, positions }) => ({
    ...range,
    border_positions: positions,
    border_style: def.style,
    border_color: def.color,
  }));
}

async function buildSheet(engine, fileId, sheetMeta, spec) {
  const sheetId = sheetMeta.sheet_id;

  if (spec.dimensions.length > 0) {
    await engine.call("sheet_set_dimension_size", { file_id: fileId, sheet_id: sheetId, dimensions: spec.dimensions });
  }

  for (let i = 0; i < spec.cells.length; i += WRITE_CHUNK_CELLS) {
    const chunk = spec.cells.slice(i, i + WRITE_CHUNK_CELLS).map((c) => c.cell).filter((cell) => cell !== null);
    if (chunk.length === 0) continue;
    await engine.call("sheet_set_range_value", { file_id: fileId, sheet_id: sheetId, values: chunk });
  }

  for (const run of spec.styleRuns) {
    const style = run.styleName ? spec.styles[run.styleName] : {};
    const format = toStyleFormat(style, run.format ?? undefined);
    const range = { sheet_id: sheetId, start_row: run.start_row, start_col: run.start_col, end_row: run.end_row, end_col: run.end_col };
    if (Object.keys(format).length > 0) {
      await engine.call("sheet_set_cell_style", { file_id: fileId, ...range, format });
    }
    for (const call of toBorderCalls(range, style.border)) {
      await engine.call("sheet_set_border", { file_id: fileId, ...call });
    }
  }

  for (const m of spec.merges) {
    await engine.call("sheet_merge_cell", { file_id: fileId, sheet_id: sheetId, start_row: m.start_row, start_col: m.start_col, end_row: m.end_row, end_col: m.end_col });
  }
  if (spec.freeze) {
    await engine.call("sheet_set_freeze", { file_id: fileId, sheet_id: sheetId, row_count: spec.freeze.rows, col_count: spec.freeze.cols });
  }
  if (spec.filter) {
    await engine.call("sheet_set_filter", { file_id: fileId, sheet_id: sheetId, start_row: spec.filter.start_row, start_col: spec.filter.start_col, end_row: spec.filter.end_row, end_col: spec.filter.end_col });
  }
  for (const v of spec.validations) {
    const args = { file_id: fileId, sheet_id: sheetId, ranges: [a1(v.range.start_row, v.range.start_col) + (v.range.start_row === v.range.end_row && v.range.start_col === v.range.end_col ? "" : `:${a1(v.range.end_row, v.range.end_col)}`)] };
    if (v.list) {
      args.type = "LIST";
      args.select_options = v.list.map((text, i) => ({ id: `o${i + 1}`, text }));
    } else {
      args.type = v.type;
      args.op = v.op;
      args.formula1 = v.value;
      if (v.value2 !== undefined) args.formula2 = v.value2;
    }
    await engine.call("sheet_set_data_validation", args);
  }
  for (const cf of spec.condFormats) {
    // 引擎约定:数字直接 "100",字符串要带双引号。
    const literal = (x) => (typeof x === "number" || (typeof x === "string" && /^-?\d+(\.\d+)?$/.test(x)) ? String(x) : JSON.stringify(String(x)));
    const formulas = [literal(cf.value)];
    if (cf.value2 !== undefined) formulas.push(literal(cf.value2));
    const style = {};
    if (cf.style.fill) style.bg_color = `#${cf.style.fill}`;
    if (cf.style.color) style.font_color = `#${cf.style.color}`;
    if (cf.style.bold !== undefined) style.bold = cf.style.bold;
    if (cf.style.italic !== undefined) style.italic = cf.style.italic;
    if (cf.style.underline !== undefined) style.underline = cf.style.underline;
    if (cf.style.strike !== undefined) style.strikethrough = cf.style.strike;
    await engine.call("sheet_add_conditional_format", {
      file_id: fileId,
      sheet_id: sheetId,
      ranges: [`${a1(cf.range.start_row, cf.range.start_col)}:${a1(cf.range.end_row, cf.range.end_col)}`],
      rule: { type: "CF_CELL_IS", cell_is: { op: cf.op, formulas }, style },
    });
  }
  for (const l of spec.links) {
    await engine.call("sheet_set_link", { file_id: fileId, sheet_id: sheetId, row: l.row, col: l.col, url: l.url });
  }
  for (const [i, ch] of spec.charts.entries()) {
    await engine.call("sheet_add_chart", {
      file_id: fileId,
      sheet_id: sheetId,
      chart_type: ch.type,
      drawing_id: `chart_${sheetId}_${i}`,
      title: ch.title,
      data_range: { start_row: ch.data.start_row, start_col: ch.data.start_col, end_row: ch.data.end_row, end_col: ch.data.end_col },
      first_row_as_header: ch.firstRowHeader,
      first_column_as_category: ch.firstColCategory,
      use_column_as_series: ch.byColumn,
      location: { row_index: ch.at.row, col_index: ch.at.col, width: ch.width, height: ch.height, horizontal_offset: 0, vertical_offset: 0 },
    });
  }
}

/** 简单 RFC4180 解析(足够覆盖引擎 return_csv 的输出)。 */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** 公式门禁:轮询到「每个公式格都算出结果」再判错。返回 {formulaCount}。 */
async function gateFormulas(engine, fileId, spec, calcTimeoutMs) {
  if (spec.formulaCells.length === 0) return { formulaCount: 0 };
  const sheetId = spec.sheetId;
  const deadline = Date.now() + calcTimeoutMs;
  const pending = new Map(spec.formulaCells.map((c) => [`${c.row}:${c.col}`, c]));
  const errors = [];

  // 读范围 = 公式格的包围盒(而不是整表),按 20000 格/页分页。
  let minR = Infinity, minC = Infinity, maxR = -1, maxC = -1;
  for (const c of spec.formulaCells) {
    minR = Math.min(minR, c.row); minC = Math.min(minC, c.col);
    maxR = Math.max(maxR, c.row); maxC = Math.max(maxC, c.col);
  }

  for (;;) {
    const resolved = new Map(); // "r:c" -> {present:bool, csvText:string}
    for (let r0 = minR; r0 <= maxR; r0 += Math.max(1, Math.floor(READ_PAGE_CELLS / (maxC - minC + 1)))) {
      const r1 = Math.min(maxR, r0 + Math.max(1, Math.floor(READ_PAGE_CELLS / (maxC - minC + 1))) - 1);
      const struct = await engine.callJson("sheet_get_cell_data", { file_id: fileId, sheet_id: sheetId, start_row: r0, start_col: minC, end_row: r1, end_col: maxC, include_formula: true });
      for (const cell of struct.cells ?? []) {
        const key = `${cell.row}:${cell.col}`;
        if (pending.has(key)) {
          if (!resolved.has(key)) resolved.set(key, {});
          resolved.get(key).present = true;
        }
      }
      const csv = await engine.callJson("sheet_get_cell_data", { file_id: fileId, sheet_id: sheetId, start_row: r0, start_col: minC, end_row: r1, end_col: maxC, return_csv: true });
      const grid = parseCsv(csv.csv_data ?? "");
      for (let r = r0; r <= r1; r++) {
        for (let c = minC; c <= maxC; c++) {
          const key = `${r}:${c}`;
          if (!pending.has(key)) continue;
          if (!resolved.has(key)) resolved.set(key, {});
          resolved.get(key).csvText = grid[r - r0]?.[c - minC] ?? "";
        }
      }
    }

    for (const [key, cell] of pending) {
      const state = resolved.get(key) ?? {};
      if (typeof state.csvText === "string" && FORMULA_ERROR_RE.test(state.csvText.trim())) {
        errors.push({ ...cell, error: state.csvText.trim() });
        pending.delete(key);
      } else if (state.present) {
        pending.delete(key);
      }
    }

    if (pending.size === 0 || errors.length > 0) break;
    if (Date.now() > deadline) {
      const left = [...pending.values()].map((c) => `${a1(c.row, c.col)}(${c.formula})`).join(", ");
      throw new EngineError(`子表「${spec.name}」有 ${pending.size} 个公式在 ${Math.round(calcTimeoutMs / 1000)}s 内没有算出结果: ${left}`);
    }
    await new Promise((r) => setTimeout(r, CALC_POLL_INTERVAL_MS));
  }

  if (errors.length > 0) {
    const lines = errors.map((e) => `  ${spec.name}!${a1(e.row, e.col)}: ${e.error}  (公式 ${e.formula})`);
    throw new EngineError(`公式门禁:子表「${spec.name}」有 ${errors.length} 个公式错误——修 spec 后重跑:\n${lines.join("\n")}`);
  }
  return { formulaCount: spec.formulaCells.length };
}

function buildAigcPayload() {
  // Label=1(属于人工智能生成合成);预留码留空(本地链路拿不到接入单私钥,算不出可验签值)。
  const produceId = randomUUID().replace(/-/g, "");
  return JSON.stringify({
    Label: "1",
    ContentProducer: AIGC_PRODUCER_LOCAL,
    ProduceID: produceId,
    ContentPropagator: AIGC_PRODUCER_LOCAL,
    PropagateID: produceId,
  });
}

// ---------------------------------------------------------------------------
// main

function parseArgs(argv) {
  const positional = [];
  let engine;
  let calcTimeout = 60;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--engine") engine = argv[++i];
    else if (argv[i] === "--calc-timeout") calcTimeout = Number(argv[++i]);
    else positional.push(argv[i]);
  }
  if (positional.length !== 2 || !Number.isFinite(calcTimeout) || calcTimeout <= 0) {
    fail("用法: node buildxlsx.mjs <spec.mjs> <output.xlsx> [--engine <url>] [--calc-timeout <秒>]");
  }
  return { specPath: positional[0], output: positional[1], engine, calcTimeoutMs: calcTimeout * 1000 };
}

async function main() {
  const t0 = Date.now();
  const { specPath, output, engine: engineFlag, calcTimeoutMs } = parseArgs(process.argv.slice(2));

  // 不覆盖已有文件:目标路径可能是用户的原表(SKILL 要求撞名时加时间戳另起名)。
  // 构建失败不会产出文件,所以「修 spec 后重跑」不受影响。
  const outAbs = resolve(output);
  if (existsSync(outAbs)) {
    fail(`目标文件已存在,不覆盖: ${outAbs}。换一个文件名(如加 _<YYYYMMDD_HHMMSS>)后重跑`);
  }

  logStage("SPEC", specPath);
  let spec;
  try {
    spec = normalizeSpec(await loadSpec(specPath));
  } catch (e) {
    if (e instanceof SpecError) fail(`spec 校验失败: ${e.message}`);
    throw e;
  }

  const { base, token } = engineFromEnv(engineFlag);
  const engine = new Engine(base, token);
  const probe = await engine.httpGet("/localapi/version").catch(() => null);
  if (probe?.status === 401) {
    fail(token
      ? `本机 editor_sdk(${base})拒绝了宿主注入的 editor_sdk_token(401)。重启 WorkBuddy / 腾讯文档 AI 引擎后重试`
      : `本机 editor_sdk(${base})开启了鉴权(401),但本进程没有可用的 editor_sdk_token:需要宿主把 editor_sdk_token 与 TENCENT_DOCS_LOCAL_MCP 一起注入环境,且 --engine 不另指地址`);
  }
  const version = probe?.payload;
  if (!version || version.code !== 0) {
    fail(`连不上本机 editor_sdk(${base})。桌面端/WorkBuddy 运行时它应常驻;端口不是默认值时用 --engine 或 TENCENT_DOCS_LOCAL_MCP 指定`);
  }
  logStage("ENGINE", `${base} (version=${version.version ?? "?"} commit=${(version.commit_id ?? "").slice(0, 10) || "?"})`);

  const fileId = `gen_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`;
  let created = false;
  let savedTo = null;
  try {
    logStage("CREATE");
    await engine.call("create_sheet", { file_id: fileId });
    created = true;

    // create 是异步的:模板物化 + 打开完成前,任何工具调用都会撞 "No workbook open"。
    let firstInfo = null;
    const openDeadline = Date.now() + OPEN_TIMEOUT_MS;
    while (Date.now() < openDeadline) {
      try {
        firstInfo = await engine.callJson("sheet_get_sheet_info", { file_id: fileId });
        break;
      } catch {
        await new Promise((r) => setTimeout(r, OPEN_POLL_INTERVAL_MS));
      }
    }
    if (!firstInfo) throw new EngineError(`editor_sdk 打开新工作簿超时(${OPEN_TIMEOUT_MS / 1000}s)`);
    const templateSheetId = firstInfo.sheets?.[0]?.sheet_id;
    // spec 里若有叫 Sheet1 的子表,先把模板表改名让位(否则 add_sheet 撞名),最后再删模板表。
    const specHasSheet1 = spec.sheets.some((s) => s.name === "Sheet1");
    if (templateSheetId && specHasSheet1) {
      await engine.call("sheet_rename_sheet", { file_id: fileId, sheet_id: templateSheetId, name: "__template__" });
    }

    // 能力探测:AIGC 打标走 /localapi/custom(2026-09 才进引擎)。缺了它产物就没有合规标识,
    // 宁可当场失败也不静默交付无标识的表。
    const probe = await engine.httpGet(`/localapi/custom?file_id=${encodeURIComponent(fileId)}`);
    if (probe.status === 404) {
      throw new EngineError("本机 editor_sdk 过旧(没有 /localapi/custom,无法写入 AIGC 合规标识)。请升级腾讯文档 AI 引擎后再生成");
    }
    if (probe.payload?.code !== 0) {
      throw new EngineError(`自定义属性接口异常: ${JSON.stringify(probe.payload).slice(0, 200)}`);
    }

    // 两阶段建簿:先按 spec 顺序把全部子表建出来,再逐表填内容。跨表引用在写入时
    // 逐字解析,引用尚不存在的表会得到 #REF!(引擎实测:先写 Summary 的
    // =COUNTIF(Data!A1:A3,"S") 再建 Data → #REF!;两表都在 → 2),因此建表必须
    // 完整先于任何公式写入。spec 的表顺序、公式文本都不动。
    const sheetIdByName = new Map();
    for (const s of spec.sheets) {
      const rows = Math.max(s.maxRow + 1, DEFAULT_ROWS);
      const cols = Math.max(s.maxCol + 1, DEFAULT_COLS);
      const added = await engine.callJson("sheet_add_sheet", { file_id: fileId, name: s.name, row_count: rows, col_count: cols });
      const sid = added.sheet_id;
      if (!sid) throw new EngineError(`sheet_add_sheet(${s.name}) 没回 sheet_id: ${JSON.stringify(added).slice(0, 200)}`);
      s.sheetId = sid;
      sheetIdByName.set(s.name, sid);
      logStage("SHEET", `${s.name} (${rows}x${cols}, ${s.cells.length} 格, ${s.formulaCells.length} 公式)`);
    }
    for (const s of spec.sheets) {
      await buildSheet(engine, fileId, { sheet_id: s.sheetId }, s);
    }
    if (templateSheetId) {
      await engine.call("sheet_delete_sheet", { file_id: fileId, sheet_id: templateSheetId });
    }

    let formulaCount = 0;
    for (const s of spec.sheets) {
      const g = await gateFormulas(engine, fileId, s, calcTimeoutMs);
      formulaCount += g.formulaCount;
    }
    logStage("GATE", `${formulaCount} 个公式全部算出且无错误`);

    logStage("AIGC");
    const label = await engine.httpPost("/localapi/custom", { file_id: fileId, action: "set", properties: { AIGC: buildAigcPayload() } });
    if (label.payload?.code !== 0) {
      throw new EngineError(`AIGC 标识写入失败: ${JSON.stringify(label.payload).slice(0, 200)}`);
    }

    logStage("SAVE", output);
    await mkdir(dirname(outAbs), { recursive: true });
    const tmpOut = `${outAbs}.building-${process.pid}.xlsx`;
    const saved = await engine.call("save_file", { file_id: fileId, file_path: tmpOut }, SAVE_TIMEOUT_MS);
    if (!existsSync(tmpOut)) throw new EngineError(`save_file 报告成功但产物不存在: ${JSON.stringify(saved).slice(0, 200)}`);
    if (existsSync(outAbs)) {
      await unlink(tmpOut).catch(() => {});
      throw new EngineError(`构建期间目标文件被创建,不覆盖: ${outAbs}`);
    }
    await rename(tmpOut, outAbs);
    savedTo = outAbs;

    const elapsed = Date.now() - t0;
    const result = {
      status: "success",
      file: outAbs,
      sheets: spec.sheets.map((s) => ({ name: s.name, cells: s.cells.length, formulas: s.formulaCells.length })),
      formula_count: formulaCount,
      elapsed_ms: elapsed,
      engine: { version: version.version, commit_id: version.commit_id },
    };
    process.stdout.write(JSON.stringify(result) + "\n");
  } finally {
    if (created) {
      // /localapi/custom 写的属性走 metadata_dirty_(不打 version),save 后 close 仍会报
      // "unsaved changes";产物此刻已完整落盘,这是元数据标记的误报,故 force。
      // 失败路径同理:关闭只是释放引擎内存与文件锁,不落盘。
      await engine.call("close_file", { file_id: fileId, force: true }).catch(() => {});
    }
  }
  if (!savedTo) process.exit(1);
}

main().catch((e) => {
  fail(e instanceof EngineError ? e.message : `未预期的错误: ${e.stack ?? e.message}`);
});
