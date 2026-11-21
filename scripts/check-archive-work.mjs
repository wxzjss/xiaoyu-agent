import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createArchiveWork } from '../src/archive-work.mjs';

const dataDir = await mkdtemp(join(tmpdir(), 'xiaoyu-archive-check-'));
const root = join(dataDir, '.state', 'archive-work');
const recordsDir = join(root, 'records');
const inboxDir = join(root, 'inbox');
const archive = createArchiveWork(dataDir);
const work = { id: randomUUID(), title: '本地归档', text: '第一行\r\n第二行，含中文及补充字符𠮷\n' };
const failWith = (code) => ({ code });
const sha256 = createHash('sha256').update(work.text).digest('hex');
const bytes = Buffer.byteLength(work.text);
const recordPath = (id) => join(recordsDir, `${id}.json`);
const deliveryPath = (id) => join(inboxDir, `${id}.json`);
const record = (path) => readFile(path, 'utf8').then(JSON.parse);
const pass = (label) => console.log(`  [ok] ${label}`);

try {
  assert.deepEqual(await archive.list(), []);
  assert.equal(await archive.get(work.id), null);
  assert.equal(await archive.read(work.id), null);
  assert.deepEqual(await readdir(dataDir), []);
  pass('空目录查询返回空结果，无额外落盘');

  for (const input of [null, { ...work, id: '../escape' }, { ...work, id: `${work.id}\n` },
    { ...work, title: '第一行\n第二行' }, { ...work, text: '  ' }, { ...work, text: '\ud800' },
    { ...work, text: '文'.repeat(400000) }, { ...work, deliver: 'true' }]) {
    await assert.rejects(archive.create(input), failWith('INVALID_ARCHIVE_INPUT'));
  }
  await assert.rejects(archive.read('../escape'), failWith('INVALID_ARCHIVE_INPUT'));
  assert.deepEqual(await readdir(dataDir), []);
  pass('拒绝路径、无效标题、非 UTF-8 字符、超限和非布尔授权');

  const created = await archive.create({ ...work, id: work.id.toUpperCase() });
  assert.deepEqual(created, { id: work.id, title: work.title, sha256, bytes, createdAt: created.createdAt, receipt: null });
  assert.deepEqual(await archive.get(work.id), created);
  assert.deepEqual(await archive.read(work.id), { ...created, text: work.text });
  assert.deepEqual(await archive.list(), [created]);
  assert.equal((await record(recordPath(work.id))).text, work.text);
  await assert.rejects(readdir(inboxDir), { code: 'ENOENT' });
  pass('仅归档保留原文和摘要，未授权时不创建收件箱');

  assert.deepEqual(await archive.create(work), created);
  await assert.rejects(archive.create({ ...work, text: '不同正文', deliver: true }), failWith('ARCHIVE_CONFLICT'));
  await assert.rejects(archive.create({ ...work, title: '不同标题', deliver: true }), failWith('ARCHIVE_CONFLICT'));
  await assert.rejects(readdir(inboxDir), { code: 'ENOENT' });
  pass('同 ID 原样重试可复用，改标题或改正文拒绝且不会投递');

  const delivered = await archive.create({ ...work, deliver: true });
  assert.deepEqual(delivered.receipt, { destination: 'inbox', sha256, bytes, deliveredAt: delivered.receipt.deliveredAt });
  const inboxOnDisk = await record(deliveryPath(work.id));
  assert.equal(inboxOnDisk.text, work.text);
  assert.equal(inboxOnDisk.sha256, sha256);
  assert.equal(inboxOnDisk.deliveredAt, delivered.receipt.deliveredAt);
  assert.deepEqual(await archive.create({ ...work, deliver: true }), delivered);
  assert.deepEqual(await archive.create({ ...work, deliver: false }), delivered);
  assert.deepEqual(await readdir(inboxDir), [`${work.id}.json`]);
  pass('经明确授权投递并读回，重复请求保持一件和同一回执');

  const moduleUrl = new URL('../src/archive-work.mjs', import.meta.url).href;
  const child = spawnSync(process.execPath, ['--input-type=module', '--eval', `
    import { createArchiveWork } from ${JSON.stringify(moduleUrl)};
    const archive = createArchiveWork(process.argv[1]);
    const id = process.argv[2];
    process.stdout.write(JSON.stringify({ details: await archive.get(id), content: await archive.read(id), list: await archive.list() }));
  `, dataDir, work.id], { encoding: 'utf8', cwd: fileURLToPath(new URL('..', import.meta.url)) });
  assert.equal(child.status, 0, child.stderr);
  assert.deepEqual(JSON.parse(child.stdout), { details: delivered, content: { ...delivered, text: work.text }, list: [delivered] });
  pass('独立 Node 进程可查回归档原文和同一份回执');

  const racing = { ...work, id: randomUUID(), deliver: true };
  const anotherArchive = createArchiveWork(dataDir);
  const same = await Promise.all([archive.create(racing), anotherArchive.create(racing), archive.create(racing)]);
  assert.deepEqual(same, [same[0], same[0], same[0]]);
  const contested = { ...work, id: randomUUID(), deliver: true };
  const conflict = await Promise.allSettled([archive.create(contested), anotherArchive.create({ ...contested, title: '竞争标题' })]);
  const admitted = conflict.filter(({ status }) => status === 'fulfilled');
  assert.equal(admitted.length, 1);
  assert.equal(conflict.find(({ status }) => status === 'rejected').reason.code, 'ARCHIVE_CONFLICT');
  assert.deepEqual(await archive.get(contested.id), admitted[0].value);
  assert.equal((await readdir(recordsDir)).length, 3);
  assert.equal((await readdir(inboxDir)).length, 3);
  pass('多个实例并发重试只写一次，同 ID 竞争仅一个版本胜出');

  const pending = { ...work, id: randomUUID(), deliver: true };
  await mkdir(deliveryPath(pending.id));
  await assert.rejects(archive.create(pending), failWith('ARCHIVE_CORRUPT'));
  assert.equal((await record(recordPath(pending.id))).text, work.text);
  await rm(deliveryPath(pending.id), { recursive: true });
  assert.equal((await archive.get(pending.id)).receipt, null);
  assert.ok((await archive.create(pending)).receipt);
  pass('归档提交后投递异常会报错，消除异常后同 ID 可继续');

  const originalDelivery = await readFile(deliveryPath(work.id));
  await writeFile(deliveryPath(work.id), JSON.stringify({ ...inboxOnDisk, text: '被篡改的投递正文' }));
  await assert.rejects(archive.get(work.id), failWith('ARCHIVE_CORRUPT'));
  await assert.rejects(archive.list(), failWith('ARCHIVE_CORRUPT'));
  await assert.rejects(archive.create({ ...work, deliver: true }), failWith('ARCHIVE_CORRUPT'));
  await writeFile(deliveryPath(work.id), originalDelivery);
  assert.deepEqual(await archive.get(work.id), delivered);
  const originalArchive = await readFile(recordPath(work.id));
  await writeFile(recordPath(work.id), Buffer.from([0xff, 0xfe]));
  await assert.rejects(archive.read(work.id), failWith('ARCHIVE_CORRUPT'));
  await writeFile(recordPath(work.id), originalArchive);
  pass('投递摘要与磁盘正文不匹配、归档 UTF-8 损坏均会报错');

  const other = join(dataDir, '其他目录');
  const moved = `${inboxDir}-原件`;
  await mkdir(other);
  await rename(inboxDir, moved);
  await symlink(other, inboxDir, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(archive.get(work.id), failWith('ARCHIVE_CORRUPT'));
  await assert.rejects(archive.create({ ...work, deliver: true }), failWith('ARCHIVE_CORRUPT'));
  assert.deepEqual(await readdir(other), []);
  pass('拒绝通过目录链接读取或向其他目录投递');

  console.log('本地归档与收件箱回归全部通过');
} finally {
  await rm(dataDir, { recursive: true, force: true });
}
