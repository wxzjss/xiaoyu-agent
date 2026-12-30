/**
 * 【2026-12-30 加·#786 GitHub 并入功能更新检测】
 *
 * 干什么：登记表 skills/_update-sources.json 里每项（repo/当前版本/本地落点/许可证）
 * 只读问 GitHub——上游出新版了就把「该 AI 应如何更新」的程序注记递给正在运行的会话
 * （走 _sysNote 通道，模型看得见、屏幕上不画成主人气泡，口径见 agent.mjs 既有插入点
 * 与 #761 两道窄闸；本模块只产注记文本与「待投递」状态，真正投递在 agent.mjs 一处
 * 既有注记插入点顺路取走——不新开任何 user 气泡路径）。
 *
 * 为什么这样分工：
 *  · 纯比对核（parseVersion 本地导出）不碰网、没副作用，门禁 scripts/check-update-sources.mjs
 *    直接 importa 验三结局（有新版/无新版/解析失败）；
 *  · 检测本身只读 GitHub API（releases/latest → 回落 tags → 回落 commits/<default_branch>），
 *    网络失败静默：只记状态（lastCheck.status='network-failed'），不抛、不打扰启动；
 *  · 启动时异步查一次、不 await、不阻塞 startServer（server.mjs listen 回调后 fire-and-forget）；
 *  · AGPL 四项（borrow-only）只登记检测：代码不直融，更新=机制借鉴层复核，
 *    注记模板对它们换「借鉴层复核」句式，不产出「下载替换代码」指令。
 *
 * 登记表放 skills/_update-sources.json 的安全性（施工前已自查）：
 * skills.mjs 的 skillDirs()+listSkills/listSkillsAll 只扫「目录名合规且含 SKILL.md」
 * 的子目录（safeName 只认字母数字横线开头下划线会被拒，见 skills.mjs:64-67,179-182），
 * 根目录下单个 _ 开头 JSON 文件永远进不了技能索引——与既有 _技能显示规范.md、
 * _wb-blocked.md 同款合法放法。
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const SOURCES_FILE = join(ROOT, 'skills', '_update-sources.json');

const NET_TIMEOUT_MS = 8000;
const UA = 'xiaoyu-update-check';

/* ── 纯函数核（可测，无网络无副作用） ─────────────────────────────────── */

/** 解析版本串：'v1.2.3' / '1.2.3' / 'career-ops-v2.0.0' 都归一成数字数组；认不出返回 null。 */
export function parseVersion(raw) {
  if (raw == null) return null;
  const s = String(raw).trim();
  const m = /v?(\d+)\.(\d+)(?:\.(\d+))?/.exec(s) || /(?:^|-)v?(\d+)$/.exec(s);
  if (!m) return null;
  return [Number(m[1]) || 0, Number(m[2]) || 0, Number(m[3]) || 0];
}

/** 解析 commit 基线：'commit:fdb181f@2026-04-10' → {sha:'fdb181f', date:'2026-04-10'}；未知 sha 返回 {sha:null}。 */
export function parseCommitBaseline(raw) {
  const m = /^commit:([0-9a-f]{4,40})@(.+)$/i.exec(String(raw || '').trim());
  if (m) return { sha: m[1].toLowerCase(), date: m[2] };
  return { sha: null, date: null };
}

/**
 * 版本比对三结局：
 *   { verdict:'newer' }    上游比登记表新
 *   { verdict:'same' }     同版（或上游不比登记表新）
 *   { verdict:'unparsable' }  任一侧解析失败——不猜、不误报
 * commit 型基线：登记表只有短 sha 时，上游 sha 以短 sha 为前缀才算同版；
 * 基线 sha 未知（cli-anything 快照）一律 unparsable（只记状态，由人工补 sha）。
 */
export function compareVersions(localRaw, remoteRaw, kind) {
  if (kind === 'commit') {
    const base = parseCommitBaseline(localRaw);
    const remoteSha = String(remoteRaw || '').trim().toLowerCase();
    if (!base.sha || !/^[0-9a-f]{4,40}$/.test(remoteSha)) return { verdict: 'unparsable' };
    return { verdict: remoteSha.startsWith(base.sha) || base.sha.startsWith(remoteSha) ? 'same' : 'newer' };
  }
  const a = parseVersion(localRaw);
  const b = parseVersion(remoteRaw);
  if (!a || !b) return { verdict: 'unparsable' };
  for (let i = 0; i < 3; i += 1) {
    if (b[i] !== a[i]) return { verdict: b[i] > a[i] ? 'newer' : 'same' };
  }
  return { verdict: 'same' };
}

/**
 * 自更新注记模板（常量）。投递时包成 { role:'user', content, context:true, _sysNote:true }
 * ——formatUpdateNote 给出 content 原文，外壳由 agent.mjs 既有插入点套（_sysNote
 * 标记断言在门禁里对本常量原文与 agent 投递点双查）。
 */
export const UPDATE_NOTE_HEADER = '（程序提示：GitHub 上游有新版了，这不是主人说的话，是更新检测程序记的一笔。'
  + '请按下面自更新流程处理，处理完在汇报里说明结果。）';
export const UPDATE_SELF_INSTRUCTIONS = '该 AI 应如何更新：下载新版 → 比对本地落点 → 以对应技能/工具形式替换更新'
  + ' → 更新前备份 → 跑对应门禁。AGPL 借鉴项只做机制层复核，不得下载替换代码。';

export function formatUpdateNote(updates) {
  if (!updates || !updates.length) return '';
  const lines = updates.map((u) => {
    const how = u.mode === 'borrow-only'
      ? 'AGPL 借鉴项：只能复核上游机制/提示词有无值得借鉴的变化，不许直融或替换代码'
      : UPDATE_SELF_INSTRUCTIONS;
    return `- ${u.slug}（${u.repo}）：登记版 ${u.version} → 上游新版 ${u.remote}`
      + `；本地落点 ${u.localPath}；许可证 ${u.license}。${how}`;
  });
  return [UPDATE_NOTE_HEADER, ...lines].join('\n');
}

/* ── 登记表读取 ─────────────────────────────────────────────────────── */

export function loadSources() {
  try {
    const j = JSON.parse(readFileSync(SOURCES_FILE, 'utf8'));
    return Array.isArray(j.sources) ? j.sources : [];
  } catch {
    return [];
  }
}

/* ── 只读 GitHub API（失败静默） ───────────────────────────────────────── */

async function ghGet(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(NET_TIMEOUT_MS),
  });
  return res;
}

/** 查一项上游版本：releases/latest → tags 首项 → commits/<default_branch>。只读，永不抛。 */
export async function fetchRemoteVersion(entry) {
  const repo = entry.repo;
  try {
    const r1 = await ghGet(`https://api.github.com/repos/${repo}/releases/latest`);
    if (r1.ok) {
      const j = await r1.json().catch(() => null);
      if (j && typeof j.tag_name === 'string' && j.tag_name) return { remote: j.tag_name, via: 'releases/latest', status: r1.status };
    }
  } catch { /* 回落 */ }
  try {
    const r2 = await ghGet(`https://api.github.com/repos/${repo}/tags?per_page=1`);
    if (r2.ok) {
      const j = await r2.json().catch(() => null);
      if (Array.isArray(j) && j[0] && typeof j[0].name === 'string') return { remote: j[0].name, via: 'tags', status: r2.status };
      /* tags 存在但为空数组（nvwa 这类无 tag 仓）：不再往下试 tags 之外的时间比较，
       * 但 commits 回落对 tag 型登记项无意义——直接落写 status=empty-tags 由调用方
       * 记 unparsable，不冒充查到版本。commit 型登记项才走下面的 commits 回落取 sha。 */
      if (entry && entry.versionKind !== 'commit') return { remote: null, via: 'tags(empty)', status: r2.status };
    }
  } catch { /* 回落 */ }
  try {
    const rr = await ghGet(`https://api.github.com/repos/${repo}`);
    const branch = rr.ok ? (await rr.json().catch(() => null))?.default_branch : null;
    if (branch) {
      const r3 = await ghGet(`https://api.github.com/repos/${repo}/commits/${encodeURIComponent(branch)}`);
      if (r3.ok) {
        const j = await r3.json().catch(() => null);
        const sha = j && j.sha;
        if (typeof sha === 'string' && sha) return { remote: sha, via: `commits/${branch}`, status: r3.status };
      }
    }
  } catch { /* 静默 */ }
  return { remote: null, via: null, status: null };
}

/* ── 检测状态（模块级单例：启动查一次，结果供 agent 顺路投递） ────────────── */

const _state = {
  started: false,
  running: false,
  lastCheck: null,   // {at, total, updated:[], failed, status, fetchLog?}
  pendingNote: null, // 已生成未被活动会话取走的注记原文（content 已带 _sysNote 自证句式）
};

export function updateCheckState() {
  return {
    started: _state.started,
    running: _state.running,
    lastCheck: _state.lastCheck,
    pendingNote: _state.pendingNote,
  };
}

/**
 * 全表只读检测。并发上限 4。任何网络失败只进 failed 名单不抛。
 * opts.fetchOne 可注入（门禁/测试用）；opts.sources 可注入子表。
 */
export async function checkAllUpdates(opts = {}) {
  const sources = opts.sources || loadSources();
  const fetchOne = opts.fetchOne || fetchRemoteVersion;
  const conc = 4;
  const results = [];
  let idx = 0;
  async function worker() {
    while (idx < sources.length) {
      const entry = sources[idx]; idx += 1;
      let remoteInfo;
      try { remoteInfo = await fetchOne(entry); } catch { remoteInfo = { remote: null, via: null, status: null }; }
      const remote = remoteInfo && remoteInfo.remote;
      if (!remote) {
        results.push({ slug: entry.slug, status: 'network-failed' });
        continue;
      }
      const cmp = compareVersions(entry.version, remote, entry.versionKind);
      results.push({
        slug: entry.slug, repo: entry.repo, version: entry.version, localPath: entry.localPath,
        license: entry.license, mode: entry.mode || 'direct', remote, via: remoteInfo.via,
        verdict: cmp.verdict,
      });
    }
  }
  const n = Math.min(conc, sources.length);
  await Promise.all(Array.from({ length: n }, () => worker()));

  const updated = results.filter((r) => r.verdict === 'newer');
  const failed = results.filter((r) => r.status === 'network-failed' || r.verdict === 'unparsable');
  const anyOk = results.some((r) => r.verdict === 'same' || r.verdict === 'newer');
  const summary = {
    at: new Date().toISOString(),
    total: sources.length,
    checked: results.length,
    updatedCount: updated.length,
    sameCount: results.filter((r) => r.verdict === 'same').length,
    failedCount: failed.length,
    status: anyOk ? 'ok' : 'network-failed',
    updated,
    failed: failed.map((r) => r.slug),
    results,
  };
  _state.lastCheck = summary;
  if (updated.length) _state.pendingNote = formatUpdateNote(updated);
  return summary;
}

/**
 * 启动时异步查一次：不 await、不抛、不打扰。重复调用直接返回已有 Promise 语义的状态。
 * probeOnly=true 时（门禁真查）仍不写 pendingNote 之外的任何盘。
 */
export function kickoffUpdateCheck(opts = {}) {
  if (_state.running) return _state.lastCheck;
  if (_state.started && !opts.force) return _state.lastCheck;
  _state.started = true;
  _state.running = true;
  const p = checkAllUpdates(opts)
    .catch(() => { _state.lastCheck = { at: new Date().toISOString(), total: 0, checked: 0, updatedCount: 0, sameCount: 0, failedCount: 0, status: 'network-failed', updated: [], failed: [], results: [] }; return _state.lastCheck; })
    .finally(() => { _state.running = false; });
  _state.promise = p;
  return p;
}

/** agent.mjs 既有 _sysNote 插入点顺路取走待投递注记；取走即清（只递一次），无则 null。 */
export function takePendingUpdateNote() {
  const n = _state.pendingNote;
  _state.pendingNote = null;
  return n;
}

/** 工具入口用：主动查一次（可强制刷新）并拼成给 AI 看的文本。只读网络，不写盘。 */
export async function runCheckUpdatesTool(opts = {}) {
  const summary = _state.running && _state.promise
    ? await _state.promise.catch(() => _state.lastCheck)
    : await kickoffUpdateCheck({ force: !!opts.force }).catch(() => _state.lastCheck);
  if (!summary || summary.status === 'network-failed') {
    return '更新检测没查成（GitHub 连不上或超时）：' + (summary ? `登记 ${summary.total} 项，本次未取到上游版本。` : '尚无检测结果。')
      + '这只是本次静默失败，不影响使用；稍后再调 check_updates 可重试。';
  }
  const lines = [
    `GitHub 更新检测（${summary.at}，只读 API）：登记 ${summary.total} 项，查到上游版本 ${summary.checked - summary.failedCount} 项。`,
  ];
  if (summary.updated.length) {
    lines.push('有新版 ' + summary.updated.length + ' 项，注记已排队递给正在运行的会话（_sysNote，不上屏冒充主人）：');
    lines.push(formatUpdateNote(summary.updated));
  } else {
    lines.push('没有发现新版（登记版本即上游最新）。');
  }
  if (summary.failed.length) lines.push('未查成/解析失败（静默记账，不打扰）：' + summary.failed.join('、'));
  if (summary._localMissing && summary._localMissing.length) lines.push('本地落点缺失（登记表与盘上不一致）：' + summary._localMissing.join('、'));
  return lines.join('\n');
}

/* 落点存在性（纯本地读盘，给门禁与工具复用；不写任何文件） */
export function localMissingSlugs(sources) {
  const list = sources || loadSources();
  return list.filter((e) => !existsSync(join(ROOT, e.localPath))).map((e) => e.slug);
}
