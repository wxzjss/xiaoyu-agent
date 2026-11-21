import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { link, lstat, mkdir, open, readdir, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const UUID = /^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const MAX_TITLE = 200;
const MAX_TEXT_BYTES = 1024 * 1024;
const MAX_RECORD_BYTES = MAX_TEXT_BYTES * 6 + 2048;

function archiveError(code, message, cause) {
  return Object.assign(new Error(message, { cause }), { code });
}

function corrupt(message, cause) {
  return archiveError('ARCHIVE_CORRUPT', message, cause);
}

function normalizeId(id) {
  if (typeof id !== 'string' || id.length !== 36 || !UUID.test(id)) {
    throw archiveError('INVALID_ARCHIVE_INPUT', '归档 ID 必须是 UUID。');
  }
  return id.toLowerCase();
}

function validTitle(title) {
  return typeof title === 'string' && title.length > 0 && title.length <= MAX_TITLE &&
    title === title.trim() && title.isWellFormed() && !/[\u0000-\u001f\u007f]/.test(title);
}

function validText(text) {
  return typeof text === 'string' && text.length <= MAX_TEXT_BYTES && text.isWellFormed() &&
    text.trim().length > 0 && !text.includes('\0') && Buffer.byteLength(text) <= MAX_TEXT_BYTES;
}

function digest(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function validDate(date) {
  return typeof date === 'string' && Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString() === date;
}

async function pathStat(path) {
  try {
    return await lstat(path, { bigint: true });
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function ensureDirectory(path, create) {
  let stat = await pathStat(path);
  if (!stat && create) {
    try {
      await mkdir(path, { mode: 0o700 });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    stat = await pathStat(path);
  }
  if (stat && !stat.isDirectory()) throw corrupt('归档目录类型异常。');
  return Boolean(stat);
}

async function loadRecord(path, id, kind) {
  const before = await pathStat(path);
  if (!before) return null;
  if (!before.isFile() || before.size > MAX_RECORD_BYTES) throw corrupt('归档记录文件异常。');
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  let buffer;
  try {
    const after = await file.stat({ bigint: true });
    if (!after.isFile() || after.dev !== before.dev || after.ino !== before.ino || after.size !== before.size) {
      throw corrupt('归档记录在读取时发生变化。');
    }
    buffer = await file.readFile();
  } finally {
    await file.close();
  }
  let record;
  try {
    record = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer));
  } catch (error) {
    throw corrupt('归档记录无法按 UTF-8 解析。', error);
  }
  if (record?.version !== 1 || record.kind !== kind || record.id !== id || !validTitle(record.title) ||
      !validText(record.text) || record.bytes !== Buffer.byteLength(record.text) ||
      record.sha256 !== digest(record.text) || !validDate(record.createdAt) ||
      (kind === 'inbox' && !validDate(record.deliveredAt))) {
    throw corrupt(kind === 'inbox' ? '收件箱投递记录校验失败。' : '归档记录校验失败。');
  }
  return record;
}

async function syncDirectory(path) {
  // Windows 的 Node 文件接口不能同步目录句柄。
  if (process.platform === 'win32') return;
  const directory = await open(path, 'r');
  try {
    await directory.sync();
  } finally {
    await directory.close();
  }
}

async function publish(path, directory, record) {
  const temp = join(directory, `.${randomUUID()}.tmp`);
  const file = await open(temp, 'wx', 0o600);
  try {
    try {
      await file.writeFile(JSON.stringify(record), 'utf8');
      await file.sync();
    } finally {
      await file.close();
    }
    // 在同一目录原子新增最终文件，已有同 ID 时保留第一个完整版本。
    try {
      await link(temp, path);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    await syncDirectory(directory);
  } finally {
    await unlink(temp).catch(() => {});
  }
}

function samePayload(a, b) {
  return a.id === b.id && a.title === b.title && a.sha256 === b.sha256 && a.text === b.text;
}

function publicRecord(record, delivery, includeText = false) {
  const { id, title, sha256, bytes, createdAt, text } = record;
  const receipt = delivery ? { destination: 'inbox', sha256, bytes, deliveredAt: delivery.deliveredAt } : null;
  return { id, title, sha256, bytes, createdAt, receipt, ...(includeText ? { text } : {}) };
}

async function withArchiveErrors(run) {
  try {
    return await run();
  } catch (error) {
    if (['INVALID_ARCHIVE_INPUT', 'ARCHIVE_CONFLICT', 'ARCHIVE_CORRUPT', 'ARCHIVE_IO'].includes(error.code)) {
      throw error;
    }
    throw archiveError('ARCHIVE_IO', '本地归档或收件箱读写失败，请检查存储后用同一 ID 重试。', error);
  }
}

export function createArchiveWork(dataDir) {
  const root = resolve(dataDir);
  const stateDir = join(root, '.state');
  const archiveDir = join(stateDir, 'archive-work');
  const recordsDir = join(archiveDir, 'records');
  const inboxDir = join(archiveDir, 'inbox');
  const recordPath = (id) => join(recordsDir, `${id}.json`);
  const deliveryPath = (id) => join(inboxDir, `${id}.json`);

  async function ensureRecords(create = false) {
    if (create) await mkdir(root, { recursive: true, mode: 0o700 });
    return await ensureDirectory(stateDir, create) && await ensureDirectory(archiveDir, create) &&
      await ensureDirectory(recordsDir, create);
  }

  async function loadDelivery(record) {
    if (!await ensureDirectory(inboxDir, false)) return null;
    const delivery = await loadRecord(deliveryPath(record.id), record.id, 'inbox');
    if (delivery && (!samePayload(record, delivery) || record.createdAt !== delivery.createdAt)) {
      throw corrupt('收件箱投递记录与归档内容不一致。');
    }
    return delivery;
  }

  async function load(id, includeText) {
    id = normalizeId(id);
    if (!await ensureRecords()) return null;
    const record = await loadRecord(recordPath(id), id, 'archive');
    if (!record) return null;
    return publicRecord(record, await loadDelivery(record), includeText);
  }

  return {
    create(input) {
      return withArchiveErrors(async () => {
        const id = normalizeId(input?.id);
        const { text, deliver = false } = input;
        const title = typeof input.title === 'string' ? input.title.trim() : input.title;
        if (!validTitle(title)) throw archiveError('INVALID_ARCHIVE_INPUT', '归档标题需为 1 至 200 个字符的单行文本。');
        if (!validText(text)) throw archiveError('INVALID_ARCHIVE_INPUT', '归档正文需为非空且不超过 1 MiB 的 UTF-8 文本。');
        if (typeof deliver !== 'boolean') throw archiveError('INVALID_ARCHIVE_INPUT', '投递授权须为布尔值。');

        const expected = {
          version: 1, kind: 'archive', id, title, text, sha256: digest(text),
          bytes: Buffer.byteLength(text), createdAt: new Date().toISOString(),
        };
        await ensureRecords(true);
        const path = recordPath(id);
        let record = await loadRecord(path, id, 'archive');
        if (!record) {
          await publish(path, recordsDir, expected);
          record = await loadRecord(path, id, 'archive');
        }
        if (!record) throw corrupt('归档写入后无法读回。');
        if (!samePayload(record, expected)) {
          throw archiveError('ARCHIVE_CONFLICT', '归档 ID 已用于其他标题或正文。');
        }

        let delivery = await loadDelivery(record);
        if (deliver && !delivery) {
          await ensureDirectory(inboxDir, true);
          await publish(deliveryPath(id), inboxDir, {
            ...record, kind: 'inbox', deliveredAt: new Date().toISOString(),
          });
          delivery = await loadDelivery(record);
          if (!delivery) throw corrupt('投递写入后无法读回。');
        }
        return publicRecord(record, delivery);
      });
    },

    list() {
      return withArchiveErrors(async () => {
        if (!await ensureRecords()) return [];
        const records = [];
        for (const name of await readdir(recordsDir)) {
          const id = name.slice(0, -5);
          if (!name.endsWith('.json') || id.length !== 36 || id !== id.toLowerCase() || !UUID.test(id)) continue;
          const record = await loadRecord(recordPath(id), id, 'archive');
          if (record) records.push(publicRecord(record, await loadDelivery(record)));
        }
        return records.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
      });
    },

    get(id) {
      return withArchiveErrors(() => load(id, false));
    },

    read(id) {
      return withArchiveErrors(() => load(id, true));
    },
  };
}
