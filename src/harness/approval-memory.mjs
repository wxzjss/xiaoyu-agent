/**
 * 【批准记忆 · 三作用域】（2026-12-28 加，权限规则层批 C）
 *
 * 为什么要有：以前 askApproval 没有任何缓存——同一类命令（比如同属 cmd-guard 的
 * 「删文件/删目录」中危）这一轮问过允许、下一轮再来一次照样弹窗。问太勤主人会烦，
 * 烦到最后把审批整个关掉，那才是最大的不安全（cmd-guard 头注释的同一条哲学）。
 *
 * 三个作用域（粒度从小到大，命中优先级从高到低）：
 *   ① 本会话（session）：内存 Map，进程重启即清。同一会话里同一类命令问过一次
 *      以后不再问——「这一轮查删文件你点头了，那这一轮就别再挨个问我了」。
 *   ② 本规则（rule）：落盘 <dataDir>/.state/approvals.json，按 rule id 记，
 *      跨会话跨重启。以后任何会话同类命令都不问。
 *   ③ 永久（forever）：与②同一份文件里标 forever:true。语义上②③在同一文件，
 *      区别只在前端勾选文案与将来「只在本规则停用后还有哪些永久批准」的清理
 *      入口——批 C 先把两档落成同一种数据（rule id + forever 标记），前端勾选
 *      时主人选「本会话不再问 / 永久不再问」两档（见 public/index.html 的
 *      ask_approval 处置）。默认勾选关：不勾 = 只批这一次（老行为不变）。
 *
 * 铁律：
 *   · 只缓存「批准」，**拒绝永不缓存**（主人这次说不许，下次可以再问——
 *     拒绝了缓存成「永远不许」会让她寸步难行且无法自证）。
 *   · 回查异常（文件损坏/读不到）一律按「未批」降级去弹窗，绝不因文件坏了
 *     就放行（fail-closed，与 askApproval 本身的规矩一致）。
 *   · 本模块纯记账：不弹窗、不执行命令、不碰 cmd-guard。判定「问不问」仍在
 *     tools.mjs 的 run_command 接线（先查批准记忆 → 没批才 askApproval）。
 *   · key 究竟用什么粒度：run_command 传 cmd-guard 的 rule id
 *     （如 'delete-files'）；UI 动作（ui_delete 等）将来接入时传它自己的
 *     规则标识。空 rule id 一律不记账、不回查（无规则可记 = 每次都问）。
 */
import fs from 'node:fs';
import path from 'node:path';

/** 落盘文件上限：批准记录一行一条，几百条也就几十 KB；超过 256KB 视为损坏整段重置。 */
const MAX_BYTES = 256 * 1024;
/** 本会话内存表上限：防一个长会话攒出几千条（正常也就几十种规则）。 */
const MAX_SESSION_RULES = 512;

/** 本会话批准（内存）：sessionId -> Set<ruleId> */
const sessionApprovals = new Map();

/** 落盘批准缓存（进程级懒加载；文件不变时复用，主人手改文件后下一次回查前会重读——
 *  用 mtime+size 当指纹，改了就刷新，1 秒内重复回查不重复读盘）。 */
let fileCache = { key: '', at: 0, rules: null };

function rulesFile(dataDir) {
  const base = String(dataDir ?? '').trim();
  return base ? path.join(base, '.state', 'approvals.json') : '';
}

function fileFingerprint(file) {
  try {
    const st = fs.statSync(file);
    return st.mtimeMs + ':' + st.size;
  } catch { return ''; }
}

/** 读落盘批准表：永远返回 { rules: Map<ruleId, {forever, at}>, error? }，不抛。 */
function readFileRules(dataDir) {
  const file = rulesFile(dataDir);
  if (!file) return { rules: new Map() };
  const fp = fileFingerprint(file);
  const now = Date.now();
  if (fileCache.rules && fileCache.key === fp && now - fileCache.at < 1000) {
    return { rules: fileCache.rules };
  }
  let rules = new Map();
  let error = '';
  try {
    const st = fs.statSync(file);
    if (st.size > MAX_BYTES) {
      error = '批准文件过大（' + st.size + ' 字节），按空表处理';
    } else {
      const raw = fs.readFileSync(file, 'utf8');
      const data = JSON.parse(String(raw).replace(/^\uFEFF/, ''));
      if (data && typeof data === 'object' && !Array.isArray(data) && data.rules && typeof data.rules === 'object' && !Array.isArray(data.rules)) {
        for (const [id, v] of Object.entries(data.rules)) {
          if (typeof id !== 'string' || !id.trim()) continue;
          if (v && typeof v === 'object' && v.approved === true) {
            rules.set(id, { forever: v.forever === true, at: typeof v.at === 'string' ? v.at : '' });
          }
        }
      } else {
        error = '批准文件结构不对（需要 { rules: { <规则id>: {approved:true} } }），按空表处理';
      }
    }
  } catch (e) {
    if (e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) {
      rules = new Map();
    } else {
      error = '读批准文件失败：' + String((e && (e.message || e.code)) || e);
      rules = new Map();
    }
  }
  fileCache = { key: fp, at: now, rules };
  return error ? { rules, error } : { rules };
}

/** 写落盘批准表（整份重写：条目少、频率低，简单可靠）。失败只 warn 不抛。 */
function writeFileRules(dataDir, rules) {
  const file = rulesFile(dataDir);
  if (!file) return false;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const obj = { version: 1, rules: {} };
    for (const [id, v] of rules) obj.rules[id] = { approved: true, forever: v.forever === true, at: v.at || new Date().toISOString() };
    const tmp = file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, file);
    fileCache = { key: fileFingerprint(file), at: Date.now(), rules };
    return true;
  } catch (e) {
    try { console.warn('[approval-memory] 写批准文件失败：' + String((e && (e.message || e.code)) || e)); } catch {}
    return false;
  }
}

/**
 * 查：这一类（ruleId）在本会话/规则表里批过没有。
 * @returns {{approved:boolean, scope:string}} scope: 'session'|'rule'|'forever'|''
 *   forever 与 rule 同表，scope 用 forever 区分只是给日志/界面看，判定只看 approved。
 */
export function approvalFor({ sessionId, ruleId, dataDir } = {}) {
  const rid = String(ruleId ?? '').trim();
  if (!rid) return { approved: false, scope: '' };
  const sid = String(sessionId ?? '').trim();
  if (sid) {
    const set = sessionApprovals.get(sid);
    if (set && set.has(rid)) return { approved: true, scope: 'session' };
  }
  try {
    const { rules } = readFileRules(dataDir);
    const hit = rules.get(rid);
    if (hit) return { approved: true, scope: hit.forever ? 'forever' : 'rule' };
  } catch { /* 回查异常按未批 */ }
  return { approved: false, scope: '' };
}

/**
 * 记：主人批准了这一类。scope:
 *   'once'    —— 只批这一次：什么都不存（老行为，调用方直接放行即可，本函数不记）；
 *   'session' —— 本会话记住（内存）；
 *   'rule'     —— 落盘（forever=false）；
 *   'forever' —— 落盘并标永久（forever=true）。
 * 返回实际存进去了没有（once 恒 false：没存是预期内的）。
 */
export function rememberApproval({ sessionId, ruleId, scope, dataDir } = {}) {
  const rid = String(ruleId ?? '').trim();
  if (!rid) return false;
  const sc = String(scope ?? '').trim().toLowerCase();
  if (sc === 'once' || !sc) return false;
  if (sc === 'session') {
    const sid = String(sessionId ?? '').trim();
    if (!sid) return false;
    let set = sessionApprovals.get(sid);
    if (!set) { set = new Set(); sessionApprovals.set(sid, set); }
    if (set.size >= MAX_SESSION_RULES && !set.has(rid)) set.delete(set.values().next().value);
    set.add(rid);
    return true;
  }
  if (sc === 'rule' || sc === 'forever') {
    try {
      const { rules } = readFileRules(dataDir);
      const prev = rules.get(rid);
      rules.set(rid, {
        forever: sc === 'forever' ? true : (prev && prev.forever === true),
        at: new Date().toISOString(),
      });
      return writeFileRules(dataDir, rules);
    } catch { return false; }
  }
  return false;
}

/** 会话删了就撕本表（与 forgetRanges 同规矩：别攒没人认领的 id）。 */
export function forgetSessionApprovals(sessionId) {
  const sid = String(sessionId ?? '').trim();
  if (sid) sessionApprovals.delete(sid);
}

/** 测试用：清掉全部内存态（落盘文件不动，主人数据不许测试脚本顺手清）。 */
export function _clearApprovalMemoryForTest() {
  sessionApprovals.clear();
  fileCache = { key: '', at: 0, rules: null };
}

/** 诊断用：当前两张表各有多少条。 */
export function approvalCounts(dataDir) {
  let file = 0;
  try { file = readFileRules(dataDir).rules.size; } catch {}
  let sess = 0;
  for (const s of sessionApprovals.values()) sess += s.size;
  return { session: sess, file };
}
