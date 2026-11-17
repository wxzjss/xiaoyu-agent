/**
 * 外观存储 —— 视频背景 + 背景音乐 + 主题参数。
 *
 * 文件：data/skin.json
 * 用户能手改，界面只是入口。
 */
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { existsSync as exists } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR, ROOT, IS_PACKAGED } from '../config.mjs';

const FILE = join(DATA_DIR, 'skin.json');
const MEDIA_DIR = join(DATA_DIR, 'media');

/** 内置素材：源码态在 assets/，打包态也在 assets/（files 会带进去） */
const BUNDLED_VIDEO = join(ROOT, 'assets', 'background.mp4');
const BUNDLED_MUSIC = join(ROOT, 'assets', 'bg-music.m4a');

export const DEFAULTS = {
  /** 视频背景开不开 */
  video: true,
  /** 音乐默认关 —— 没人想一开机就被音乐糊脸 */
  music: false,
  /** 视频暗度 0~1 */
  dim: 0.2,
  /** 暗色薄纱 0~1 */
  veil: 0.14,
  /** 自定义背景路径，空 = 用内置 */
  file: '',
  /** 自定义音乐路径 */
  musicFile: '',
  /** 音量 0~1 */
  volume: 0.35,
  /** 主题跟随背景（抽帧染色） */
  autoTheme: true,
  /** 锁定色，空 = 不锁 */
  themeLock: '',
  /** 染色强度 0~1 */
  themeStrength: 0.6,

};

export async function read() {
  try {
    const j = JSON.parse(await readFile(FILE, 'utf8'));
    return { ...DEFAULTS, ...j };
  } catch {
    return { ...DEFAULTS };
  }
}

export async function write(patch) {
  const cur = await read();
  const next = { ...cur, ...(patch || {}) };
  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(FILE, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

/**
 * 当前该播哪个视频。
 * 自定义优先，其次内置；都没有就返回 null（前端只显示纯色）。
 */
export async function videoPath() {
  const s = await read();
  if (s.file && exists(s.file)) return s.file;
  if (exists(BUNDLED_VIDEO)) return BUNDLED_VIDEO;
  return null;
}

export async function musicPath() {
  const s = await read();
  if (s.musicFile && exists(s.musicFile)) return s.musicFile;
  if (exists(BUNDLED_MUSIC)) return BUNDLED_MUSIC;
  return null;
}

/**
 * 把用户选的本地文件复制进 data/media/。
 * 不直接引用原路径 —— 用户会挪走文件，引用就断了。
 */
export async function importMedia(srcPath, kind) {
  if (!exists(srcPath)) throw new Error('文件不存在：' + srcPath);
  await mkdir(MEDIA_DIR, { recursive: true });
  const ext = String(srcPath).match(/\.[^.]+$/)?.[0] || (kind === 'music' ? '.m4a' : '.mp4');
  const name = `${kind}-${Date.now()}${ext}`;
  const dst = join(MEDIA_DIR, name);
  await copyFile(srcPath, dst);
  return dst;
}

export const MEDIA_DIR_PATH = MEDIA_DIR;
