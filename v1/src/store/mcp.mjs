/**
 * MCP server 配置 —— data/mcp.json。
 * 用户自己往里加，界面后续再补（先保证能用）。
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { DATA_DIR } from '../config.mjs';

const FILE = join(DATA_DIR, 'mcp.json');

const SAMPLE = {
  servers: [],
  _example: {
    name: 'filesystem',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-filesystem', 'D:/tmp'],
    note: '这是一个例子，别直接用；换成你要挂的 server',
  },
};

export async function load() {
  try {
    const raw = await readFile(FILE, 'utf8');
    const j = JSON.parse(raw);
    return Array.isArray(j.servers) ? j.servers : [];
  } catch {
    /* 第一次：写一份带例子的空配置，方便用户照着填 */
    try {
      await mkdir(DATA_DIR, { recursive: true });
      await writeFile(FILE, JSON.stringify(SAMPLE, null, 2), 'utf8');
    } catch {
      /* noop */
    }
    return [];
  }
}

export async function save(servers) {
  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(FILE, JSON.stringify({ servers: servers || [] }, null, 2), 'utf8');
  return true;
}
