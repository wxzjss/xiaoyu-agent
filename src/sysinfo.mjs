import { execFile, execFileSync } from 'node:child_process';

/**
 * 设备状态：现在只有「电量」。
 *
 * 【2026-11-18 主人要求】「还要让她知道当前设备的电量（仅她知道，不对用户前端显示）」
 *
 * 【2026-12-25 修·读到的电量是过期的（主人报「它好像看不到我电脑真实电量」）】
 *
 * 现场：12-25 02:08 她的上下文里写着「电量 97%」，可 powercfg /batteryreport 的
 * Recent usage 明明白白：00:00 还有 98%，到 03:06 已经只剩 2% —— 那会儿真实电量
 * 早就二十几个百分点了。病根两条：
 *
 *   ① Win32_Battery.EstimatedChargeRemaining 在放电过程中会**卡住不动**
 *      （电池驱动只在状态切换时才更新它，Windows 任务栏看的是另一条路）。
 *      真正实时的是 root\WMI 里的容量二件套：
 *        BatteryStatus.RemainingCapacity + BatteryFullChargedCapacity.FullChargedCapacity
 *      自己算百分比，再配 Charging / Discharging / PowerOnline 三个标志判状态。
 *      Win32_Battery 只留着兜底；两者打架时听容量法的。
 *
 *   ② 原来在 contextMessage 里**同步**起 PowerShell 问 WMI，timeout 只给 3 秒 ——
 *      冷启动的 PowerShell + WMI 动辄四五秒，一超时就 catch 成空串；
 *      而且同步 exec 会把事件循环卡住。现在改成跟亮度/音量同款：
 *      **异步预热（开机一次 + 每 30 秒刷新），同步只读缓存**；
 *      只有缓存一次都没填过（测试直接调 batteryText）才同步兜底查一次。
 *
 * 为什么不显示在前端：主人明确说了只给她知道。
 * 这个值只拼进**模型上下文**（contextMessage 末尾那块），界面一个像素都不画。
 */

const TTL_MS = 30 * 1000;
let _cache = { at: 0, text: '' };
let _refreshing = false;

/** Windows 的电池状态码 → 人话（Win32_Battery 兜底路径用） */
function statusWord(code, acLine) {
  const c = Number(code);
  if (c === 2) return '接着电';
  if (c === 1) return '正在用电池';
  if (c === 6 || c === 7 || c === 8 || c === 9) return '正在充电';
  if (c === 3) return '已充满';
  if (c === 4) return '电量偏低';
  if (c === 5) return '电量告急';
  if (c === 11) return '部分充电';
  if (acLine === true) return '接着电';
  if (acLine === false) return '正在用电池';
  return '';
}

/**
 * 一次 PowerShell 把两条路的数都拿回来（输出小、解析快）：
 *   CAP=剩余容量|满电容量|Charging|Discharging|PowerOnline   ← root\WMI，实时
 *   W32=百分比|BatteryStatus                                  ← Win32_Battery，兜底
 */
const BAT_SCRIPT = [
  '$ErrorActionPreference = "SilentlyContinue"',
  '$r = Get-CimInstance -Namespace root/WMI -ClassName BatteryStatus | Select-Object -First 1',
  '$f = Get-CimInstance -Namespace root/WMI -ClassName BatteryFullChargedCapacity | Select-Object -First 1',
  'if ($r -and $f) { "CAP=$($r.RemainingCapacity)|$($f.FullChargedCapacity)|$([int]$r.Charging)|$([int]$r.Discharging)|$([int]$r.PowerOnline)" }',
  '$b = Get-CimInstance Win32_Battery | Select-Object -First 1',
  'if ($b) { "W32=$($b.EstimatedChargeRemaining)|$($b.BatteryStatus)" }',
].join('\r\n');

/**
 * 把 PowerShell 的输出算成一句人话。导出成 _batteryFromOutput 是给门禁喂合成数据
 * （比如模拟「容量 24% 但 Win32 卡在 97%」那条真实事故）。
 *
 * @returns {string} 例如 `78%（接着电）` / `100%（已充满）` / ''（没有电池或读不出）
 */
export function _batteryFromOutput(raw) {
  let cap = null;
  let w32 = null;
  for (const line of String(raw || '').split(/\r?\n/)) {
    const s = line.trim();
    if (s.startsWith('CAP=')) {
      const p = s.slice(4).split('|').map((x) => Number(String(x).trim()));
      if (p.length >= 5 && p.every((x) => Number.isFinite(x))) {
        cap = { rem: p[0], full: p[1], charging: p[2] === 1, discharging: p[3] === 1, online: p[4] === 1 };
      }
    } else if (s.startsWith('W32=')) {
      const p = s.slice(4).split('|').map((x) => Number(String(x).trim()));
      if (p.length >= 2 && Number.isFinite(p[0])) w32 = { pct: p[0], status: p[1] };
    }
  }

  let pct = null;
  let word = '';
  /* ① 容量法优先 —— 驱动实时值 */
  if (cap && cap.full > 0 && cap.rem >= 0) {
    pct = Math.max(0, Math.min(100, Math.round(cap.rem / cap.full * 100)));
    if (cap.discharging) word = '正在用电池';
    else if (cap.charging && pct < 100) word = '正在充电';
    else if (cap.online) word = pct >= 100 ? '已充满' : '接着电';
    else if (cap.charging) word = '正在充电';
  } else if (w32 && Number.isFinite(w32.pct) && w32.pct >= 0) {
    /* ② 容量读不到才退回 Win32_Battery */
    pct = Math.max(0, Math.min(100, Math.round(w32.pct)));
    word = statusWord(w32.status);
  }
  if (pct === null) return '';
  return pct + '%' + (word ? '（' + word + '）' : '');
}

/**
 * 异步刷新电量（开机预热 + 定时调用；跟 refreshDevice 同款套路）。
 * 失败保持上一次的文案，不清成空。
 */
export async function refreshBattery() {
  if (process.platform !== 'win32') return;
  const now = Date.now();
  if (_cache.at && now - _cache.at < TTL_MS) return;
  if (_refreshing) return;
  _refreshing = true;
  try {
    const out = await new Promise((resolve, reject) => {
      execFile('powershell', [
        '-NoProfile', '-NonInteractive', '-Command', BAT_SCRIPT,
      ], { encoding: 'utf8', timeout: 8000, windowsHide: true },
      (err, stdout) => (err ? reject(err) : resolve(stdout)));
    });
    _cache = { at: now, text: _batteryFromOutput(out) };
  } catch {
    _cache = { at: now, text: _cache.text };
  } finally {
    _refreshing = false;
  }
}

/**
 * 取电量描述。**同步**（contextMessage 是同步拼的）：平时只读缓存，绝不发子进程；
 * 只有缓存一次都没填过才同步兜底查一次。失败一律返回空串 ——
 * 没电量的机器（台式机）不该让提示词里多一行「查不到」，那是噪声。
 *
 * @returns {string} 例如 `78%（接着电）` / `100%（已充满）` / '' （没有电池或查不到）
 */
export function batteryText() {
  if (process.platform !== 'win32') return '';
  const now = Date.now();
  if (_cache.at) {
    /* 过期了就顺手在后台刷新，这次仍返回旧的（最多旧 30 秒，不会拿旧值顶很久） */
    if (now - _cache.at >= TTL_MS) {
      try { refreshBattery().catch(() => {}); } catch { /* 后台刷新失败不影响读取 */ }
    }
    return _cache.text;
  }
  try {
    const out = execFileSync('powershell', [
      '-NoProfile', '-NonInteractive', '-Command', BAT_SCRIPT,
    ], { encoding: 'utf8', timeout: 8000, windowsHide: true });
    _cache = { at: now, text: _batteryFromOutput(out) };
  } catch { _cache = { at: now, text: '' }; }
  return _cache.text;
}

/** 测试用：把缓存清掉，逼它下次真去查 */
export function _resetBatteryCache() {
  _cache = { at: 0, text: '' };
}

/* ══════════════════════════════════════════════════════════════════
   【2026-11-18 主人要求】位置地区 + 当地天气
   「还要让她知道当前设备的位置地区信息以及该地区天气情况」

   为什么要「异步预热 + 同步读」：
   · contextMessage 是**同步**拼的（一轮开头就要用），里面不能 await；
   · 而这两样都得走网络（定位、天气），一次几百毫秒到几秒。
   所以规定：**永远不在这里等网络**。后台定时刷新，同步只读上一次的结果。
   拿不到就空着 —— 宁可少一行，不能让她说话卡在那儿。

   隐私：定位是把本机出口 IP 发给第三方换城市。主人明确要求这个功能，
   所以做了；但两样都**只进模型上下文**，界面一个像素都不画，也不写进日志。
   ══════════════════════════════════════════════════════════════════ */

/** 定位多久算过期（6 小时 —— 人不会一天换三个城市） */
const GEO_TTL_MS = 6 * 60 * 60 * 1000;
/** 天气多久算过期（30 分钟 —— 够新鲜，又不会把接口打爆） */
const WX_TTL_MS = 30 * 60 * 1000;

let _geo = { at: 0, place: '', lat: 0, lon: 0 };
let _wx = { at: 0, text: '' };
let _warming = false;

/** 天气码 → 中文（WMO，open-meteo 用的就是这套） */
function wxWord(code) {
  const c = Number(code);
  if (c === 0) return '晴';
  if (c === 1) return '少云';
  if (c === 2) return '多云';
  if (c === 3) return '阴';
  if (c === 45 || c === 48) return '有雾';
  if (c >= 51 && c <= 57) return '毛毛雨';
  if (c >= 61 && c <= 67) return '下雨';
  if (c >= 71 && c <= 77) return '下雪';
  if (c >= 80 && c <= 82) return '阵雨';
  if (c >= 85 && c <= 86) return '阵雪';
  if (c === 95) return '雷阵雨';
  if (c === 96 || c === 99) return '雷阵雨伴冰雹';
  return '';
}

/** 同步读：拿上一次预热的结果，绝不发请求 */
export function envText() {
  const place = String(_geo.place || '');
  const weather = String(_wx.text || '');
  return { place, weather };
}

/**
 * 异步预热。多次并发调用只跑一次。
 * 任何一步失败都**保持上一次的值**（别把好数据清成空）。
 */
export async function warmEnv() {
  if (_warming) return;
  _warming = true;
  const now = Date.now();
  try {
    /* ① 定位（过期才查） */
    if (!_geo.at || now - _geo.at > GEO_TTL_MS) {
      try {
        const r = await fetch('https://ipwho.is/?lang=zh-CN', { signal: AbortSignal.timeout(6000) });
        if (r.ok) {
          const j = await r.json();
          if (j && j.success !== false && Number.isFinite(Number(j.latitude))) {
            const bits = [j.country, j.region, j.city].map((x) => String(x || '').trim()).filter(Boolean);
            /* 去掉重复（有的接口 country=region=city） */
            const uniq = bits.filter((x, i) => bits.indexOf(x) === i);
            _geo = {
              at: now,
              place: uniq.join(' '),
              lat: Number(j.latitude),
              lon: Number(j.longitude),
            };
          }
        }
      } catch { /* 网络不通就沿用旧的 */ }
    }

    /* ② 天气（知道城市、且过期才查）
     *
     * 【换过源】原来用 open-meteo（按经纬度，数据最干净），但实测**国内连不上**
     * （`fetch failed`）—— 定位能拿到武汉，天气却永远空着。
     * 现在改走 wttr.in：国内能通（实测 1.9 秒），而且不用 API key。
     * 也试着保留 open-meteo 做兜底（国外用户那边它更快更准）。
     */
    if (_wx.at && now - _wx.at <= WX_TTL_MS) { /* 还新鲜，不问 */ }
    else {
      /* —— 主源：wttr.in，按城市名 —— */
      const city = String((_geo.place || '').split(' ').pop() || '').trim();
      if (city) {
        try {
          const u = 'https://wttr.in/' + encodeURIComponent(city) + '?format=%C|%t|%h|%w&lang=zh-cn';
          const r = await fetch(u, { signal: AbortSignal.timeout(9000) });
          if (r.ok) {
            const txt = String(await r.text()).trim();
            /* 形如：晴|+13°C|29%|↓18km/h */
            const seg = txt.split('|').map((x) => x.trim());
            if (seg.length >= 2 && seg[1] && !/unknown/i.test(txt)) {
              const bits = [];
              if (seg[1]) bits.push(seg[1].replace(/^\+/, ''));
              if (seg[0]) bits.push(seg[0]);
              if (seg[2]) bits.push('湿度 ' + seg[2]);
              if (seg[3]) bits.push('风 ' + seg[3].replace(/[↓↑→←↙↘↖↗]/g, '').trim());
              _wx = { at: now, text: bits.join('，') };
            }
          }
        } catch { /* 落到下面的兜底 */ }
      }

      /* —— 兜底：open-meteo（按经纬度；国内通常连不上，国外好用） —— */
      if (!_wx.at || now - _wx.at > 5 * 60 * 1000) {
        if (_geo.lat && _geo.lon) {
          try {
            const u = 'https://api.open-meteo.com/v1/forecast'
              + '?latitude=' + _geo.lat + '&longitude=' + _geo.lon
              + '&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m'
              + '&timezone=auto';
            const r = await fetch(u, { signal: AbortSignal.timeout(6000) });
            if (r.ok) {
              const j = await r.json();
              const cur = j && j.current;
              if (cur && Number.isFinite(Number(cur.temperature_2m))) {
                const word = wxWord(cur.weather_code);
                const parts = [Math.round(Number(cur.temperature_2m)) + '°C'];
                if (word) parts.push(word);
                if (Number.isFinite(Number(cur.relative_humidity_2m))) parts.push('湿度 ' + Math.round(Number(cur.relative_humidity_2m)) + '%');
                if (Number.isFinite(Number(cur.wind_speed_10m))) parts.push('风 ' + Math.round(Number(cur.wind_speed_10m)) + 'km/h');
                _wx = { at: now, text: parts.join('，') };
              }
            }
          } catch { /* 两边都拿不到就空着 */ }
        }
      }
    }
  } finally {
    _warming = false;
  }
}

/** 测试用：清缓存 */
export function _resetEnvCache() {
  _geo = { at: 0, place: '', lat: 0, lon: 0 };
  _wx = { at: 0, text: '' };
}
