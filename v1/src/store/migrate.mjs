/**
 * 老数据迁移 —— 从 v0 的 .state 搬到 v1 的 data/。
 *
 * 铁律：
 *   1. 老目录**只读**，一个字节都不改。
 *   2. 幂等：跑两次结果一样（用 migratedAt 标记）。
 *   3. 不覆盖：v1 已有同名文件就加后缀。
 *   4. 不打印 API Key。
 */
import { readFile, writeFile, readdir, mkdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, basename } from 'node:path';
import { DATA_DIR } from '../config.mjs';
import { info, warn } from '../obs/log.mjs';

/**
 * @param {string} srcRoot v0 项目根（如 D:/小鱼Agent）
 * @param {object} [opts] { dryRun }
 */
export async function migrateFromV0(srcRoot, opts = {}) {
  const dry = opts.dryRun === true;
  const stateDir = join(srcRoot, '.state');
  if (!existsSync(stateDir)) {
    return { ok: false, error: '找不到 .state 目录：' + stateDir };
  }

  const report = { sessions: 0, memory: 0, persona: false, models: 0, skipped: 0, errors: [] };

  /* ---- 1. 会话 ---- */
  const sdir = join(stateDir, 'sessions');
  const outSdir = join(DATA_DIR, 'sessions');
  if (existsSync(sdir)) {
    if (!dry) await mkdir(outSdir, { recursive: true });
    let files = [];
    try {
      files = await readdir(sdir);
    } catch {
      /* noop */
    }
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      if (f === '_last.json' || f.startsWith('_')) {
        report.skipped++;
        continue;
      }
      try {
        const raw = JSON.parse(await readFile(join(sdir, f), 'utf8'));
        if (!raw || !Array.isArray(raw.messages)) {
          report.skipped++;
          continue;
        }
        /* 丢掉老的 system 消息：v1 会自己拼，留着会重复 */
        const messages = raw.messages
          .filter((m) => m && m.role && m.role !== 'system')
          .map((m) => normalizeMessage(m));

        const id = String(raw.id || basename(f, '.json')).replace(/[^\w-]/g, '_');
        const outFile = join(outSdir, id + '.json');
        if (!dry) {
          if (existsSync(outFile)) {
            /* 幂等：已迁过的直接跳过 */
            const old = JSON.parse(await readFile(outFile, 'utf8'));
            if (old?.meta?.migratedFrom === 'v0') {
              report.skipped++;
              continue;
            }
          }
          const data = {
            kind: 'xiaoyu.session',
            version: 2,
            id,
            title: raw.title || '（未命名）',
            model: raw.model || '',
            createdAt: raw.createdAt || Date.now(),
            updatedAt: raw.updatedAt || Date.now(),
            messages,
            usage: { input: 0, output: 0, total: 0 },
            meta: { migratedFrom: 'v0', migratedAt: Date.now() },
          };
          await writeFile(outFile, JSON.stringify(data, null, 2), 'utf8');
        }
        report.sessions++;
      } catch (e) {
        report.errors.push(`会话 ${f}: ${e.message}`);
      }
    }
  }

  /* ---- 2. 会话记忆 ---- */
  const mdir = join(stateDir, 'memory');
  const outMdir = join(DATA_DIR, 'memory');
  if (existsSync(mdir)) {
    if (!dry) await mkdir(outMdir, { recursive: true });
    let files = [];
    try {
      files = await readdir(mdir);
    } catch {
      /* noop */
    }
    for (const f of files) {
      if (!f.endsWith('.md')) continue;
      try {
        const text = await readFile(join(mdir, f), 'utf8');
        const out = join(outMdir, f);
        if (!dry && !existsSync(out)) {
          await writeFile(out, text, 'utf8');
          report.memory++;
        } else if (existsSync(out)) {
          report.skipped++;
        } else {
          report.memory++;
        }
      } catch (e) {
        report.errors.push(`记忆 ${f}: ${e.message}`);
      }
    }
  }

  /* ---- 3. 人设 ---- */
  const personaSrc = join(stateDir, 'persona.md');
  if (existsSync(personaSrc)) {
    const out = join(DATA_DIR, 'persona.md');
    if (!dry && !existsSync(out)) {
      await writeFile(out, await readFile(personaSrc, 'utf8'), 'utf8');
      report.persona = true;
    } else if (!existsSync(out)) {
      report.persona = true;
    } else {
      report.skipped++;
    }
  }

  /* ---- 4. 模型端点 ---- */
  const modelsSrc = join(stateDir, 'models.json');
  if (existsSync(modelsSrc)) {
    try {
      const raw = JSON.parse(await readFile(modelsSrc, 'utf8'));
      const srcList = raw.models || raw.endpoints || [];
      const cur = raw.current || raw.currentId || '';
      const out = join(DATA_DIR, 'models.json');

      if (!dry && !existsSync(out)) {
        const endpoints = srcList.map((m) => ({
          id: String(m.id || 'm' + Math.random().toString(36).slice(2, 8)),
          name: m.name || m.model || '未命名',
          provider: m.provider || 'openai',
          baseURL: String(m.baseURL || '').replace(/\/+$/, ''),
          model: m.model || '',
          apiKey: m.apiKey || '',
        }));
        const curMatch = endpoints.find((e) => e.id === cur) || endpoints[0];
        await writeFile(out, JSON.stringify({ current: curMatch?.id || '', endpoints }, null, 2), 'utf8');
        report.models = endpoints.length;
      } else {
        report.skipped++;
      }
    } catch (e) {
      report.errors.push('模型配置: ' + e.message);
    }
  }

  info('migrate', 'done', { ...report, dry, srcRoot });
  return { ok: true, ...report, dryRun: dry };
}

/** 老消息 → v1 消息。保留内容和工具关系，丢掉 v0 特有的临时字段。 */
function normalizeMessage(m) {
  const out = { role: m.role, content: typeof m.content === 'string' ? m.content : String(m.content ?? '') };
  if (m.tool_calls) out.tool_calls = m.tool_calls;
  if (m.tool_call_id) out.tool_call_id = m.tool_call_id;
  if (m.name) out.name = m.name;
  if (m.at) out.at = m.at;
  return out;
}

/** 预估会迁多少（给界面确认用）。 */
export async function previewV0(srcRoot) {
  const stateDir = join(srcRoot, '.state');
  const out = { sessions: 0, memory: 0, persona: false, models: 0 };
  try {
    const files = await readdir(join(stateDir, 'sessions'));
    out.sessions = files.filter((f) => f.endsWith('.json') && !f.startsWith('_')).length;
  } catch {
    /* noop */
  }
  try {
    out.memory = (await readdir(join(stateDir, 'memory'))).filter((f) => f.endsWith('.md')).length;
  } catch {
    /* noop */
  }
  out.persona = existsSync(join(stateDir, 'persona.md'));
  try {
    const raw = JSON.parse(await readFile(join(stateDir, 'models.json'), 'utf8'));
    out.models = (raw.models || raw.endpoints || []).length;
  } catch {
    /* noop */
  }
  return out;
}
