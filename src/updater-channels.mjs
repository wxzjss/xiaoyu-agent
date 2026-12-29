/**
 * 更新渠道速度记忆（1.1.111）。
 *
 * 主人原话：「为什么手机版与电脑版都是检查更新检查很久？不能按速度快慢排序吗？
 * 然后速度快的先检查，检查到了就不用速度慢的通道，如果没检查到，后面的通道检查到了，
 * 那下次就先用那个通道。」
 *
 * 以前两端都是写死顺序挨个串行问（手机版甚至问完五个才认）。这台机器到 GitHub
 * 的链路抖得厉害：直连时通时不通，固定顺序意味着每次都要先吃一个死渠道的超时，
 * 再轮到上次真正管用的那条。现在：
 *   - 每个渠道记一个「慢速移动平均耗时」（EMA，毫秒），成功问到才更新；
 *   - 每次检查/下载按 EMA 从快到慢排序，快的先问、问到即停；
 *   - 失败的渠道乘惩罚往后降，连续失败越降越靠后（但不永久拉黑，排序靠后依然会轮到）；
 *   - 第一次没有记录时用调用方给的默认顺序（实测过的静态排序）。
 *
 * 落盘在 <数据目录>/.state/update-channels.json；坏了/丢了就当没有记忆，
 * 顶多慢一次，绝不挡住检查更新。纯函数排序逻辑（orderChannels）不碰文件，方便门禁真跑。
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { config } from './config.mjs';

const FILE = join(config.dataDir, '.state', 'update-channels.json');

const EMA_ALPHA = 0.5; // 新样本权重：最近一次最能代表当前网络
const FAIL_PENALTY = 2; // 失败一次记分翻倍，越失败越靠后

let cache = null;

function load() {
  if (cache) return cache;
  try {
    const j = JSON.parse(readFileSync(FILE, 'utf8'));
    cache = (j && typeof j === 'object') ? j : {};
  } catch {
    cache = {};
  }
  return cache;
}

function save() {
  try {
    mkdirSync(dirname(FILE), { recursive: true });
    writeFileSync(FILE, JSON.stringify(cache || {}, null, 2), 'utf8');
  } catch {}
}

/**
 * 按历史速度给一组渠道排序：有近似耗时记录的优先按耗时升序，
 * 没有记录的渠道排在有记录的后面（相对顺序保持调用方给的默认顺序）；都无记录时原样返回。
 * @param {string[]} names 渠道名（默认顺序）
 * @param {Record<string, number>} [scores] name → 近似耗时（毫秒），可注入便于测试
 */
export function orderChannels(names, scores) {
  const src = Array.isArray(names) ? names.slice() : [];
  const sc = scores || load();
  return src
    .map((n, i) => ({ n, i, ms: typeof sc?.[n] === 'number' && Number.isFinite(sc[n]) && sc[n] > 0 ? sc[n] : Infinity }))
    .sort((a, b) => (a.ms - b.ms) || (a.i - b.i))
    .map((x) => x.n);
}

/** 记一次成功：EMA 更新耗时，并把该渠道的失败计数清掉 */
export function noteChannelOk(name, ms) {
  if (!name) return;
  try {
    const st = load();
    const prev = st[name];
    const v = Number(ms);
    const next = (prev && typeof prev.ms === 'number' && Number.isFinite(prev.ms) && v > 0)
      ? prev.ms * (1 - EMA_ALPHA) + v * EMA_ALPHA
      : (v > 0 ? v : 4000);
    st[name] = { ms: Math.round(next), fail: 0, at: Date.now() };
    save();
  } catch {}
}

/** 记一次失败：耗时分加倍惩罚、失败计数 +1（下次排得更靠后） */
export function noteChannelFail(name) {
  if (!name) return;
  try {
    const st = load();
    const prev = st[name];
    const base = (prev && typeof prev.ms === 'number' && Number.isFinite(prev.ms) && prev.ms > 0) ? prev.ms : 8000;
    st[name] = {
      ms: Math.round(Math.min(base * FAIL_PENALTY, 120000)),
      fail: ((prev && Number(prev.fail)) || 0) + 1,
      at: Date.now(),
    };
    save();
  } catch {}
}

/** 给门禁/诊断看的当前排序（读盘上的分数） */
export function channelScores() {
  const st = load();
  const out = {};
  for (const [k, v] of Object.entries(st || {})) {
    if (v && typeof v.ms === 'number') out[k] = v.ms;
  }
  return out;
}
