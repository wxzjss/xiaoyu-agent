/**
 * 时间 / 天气 / 位置 —— 三个生活小工具（电脑端原生实现）。
 *
 * 来历：这三个原来是「我」自己写的一个 Python 脚本（tools.py：get_time / get_weather / get_location，
 * 纯标准库）。主人说把它们整合进安装包，并指出位置只能看到大概 —— 想要精确位置，需要权限就弹窗。
 *
 * 所以电脑端不再依赖「这台机器装没装 Python」，直接用 Node/Electron 自带的 fetch 和 Intl：
 *   · get_time     —— 系统时钟 + Intl 时区（离线可用，可选 tz 换时区）
 *   · get_weather  —— wttr.in（中文），city 留空 = 让 wttr 按公网 IP 自己认城市
 *   · get_location —— 公网 IP 定位（ip-api.com，城市级）。电脑上没有 GPS 权限这回事，
 *                     要米级精度得用手机版（手机版会弹窗申请精确位置权限，走 GPS/网络定位）。
 *
 * 手机版对应实现在 mobile/.../life/LifeTools.java，两边工具名/参数保持一致。
 */

const UA = 'Mozilla/5.0 (XiaoyuAgent)';

async function fetchText(url, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: ctrl.signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

export const lifeTools = [
  {
    name: 'get_time',
    description:
      '看现在几点：年、月、日、时、分、秒、星期、时区。默认本机时区，也可以传 tz 查别的时区（如 Asia/Shanghai、UTC）。读的是本机系统时钟，离线也能用。',
    parameters: {
      type: 'object',
      properties: {
        tz: { type: 'string', description: '可选：IANA 时区名，如 Asia/Shanghai；留空=本机当前时区' },
      },
      required: [],
    },
    async run({ tz } = {}) {
      try {
        const zone = tz && String(tz).trim() ? String(tz).trim() : undefined;
        const now = new Date();
        let parts;
        try {
          parts = new Intl.DateTimeFormat('zh-CN', {
            timeZone: zone,
            year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', second: '2-digit',
            weekday: 'long', hour12: false, timeZoneName: 'short',
          }).formatToParts(now);
        } catch (e) {
          return '失败：认不出这个时区「' + zone + '」。用 IANA 名字，如 Asia/Shanghai、UTC、America/New_York';
        }
        const get = (t) => (parts.find((p) => p.type === t) || {}).value || '';
        const wd = { Monday: '星期一', Tuesday: '星期二', Wednesday: '星期三', Thursday: '星期四', Friday: '星期五', Saturday: '星期六', Sunday: '星期日' };
        const effZone = zone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'local';
        return (
          '现在时间：' + get('year') + '-' + get('month') + '-' + get('day') + ' '
          + get('hour') + ':' + get('minute') + ':' + get('second') + ' '
          + (wd[get('weekday')] || get('weekday'))
          + '（时区 ' + effZone + '，' + get('timeZoneName') + '）'
        );
      } catch (e) {
        return '失败：看时间没成（' + String(e?.message ?? e) + '）';
      }
    },
  },

  {
    name: 'get_weather',
    description:
      '查某个城市的实时天气（地点、天气状况、气温、体感、湿度、风速，中文）。city 传城市名（中文或拼音都行，如 上海 / Shanghai）；留空 = 按当前公网 IP 自动认城市。数据来源 wttr.in，需要联网。',
    parameters: {
      type: 'object',
      properties: {
        city: { type: 'string', description: '可选：城市名，如 上海 / Beijing；留空=按网络 IP 自动判断' },
      },
      required: [],
    },
    async run({ city } = {}) {
      const c = city == null ? '' : String(city).trim();
      try {
        const path = c ? encodeURIComponent(c) : '';
        const url = 'https://wttr.in/' + path + '?format=%l+%C+%t+%f+%h+%w&lang=zh';
        const body = (await fetchText(url)).trim();
        if (!body) return '失败：天气服务没返回内容（网络不通或 wttr.in 暂时抽风）';
        if (/Unknown location|要查询的地点/i.test(body)) {
          return '失败：wttr.in 不认这个城市「' + c + '」，换个写法（如 上海 / Shanghai / Beijing）再试';
        }
        return (
          '天气' + (c ? '（' + c + '）' : '（按网络 IP 自动判断城市）') + '：' + body
          + '\n（来源 wttr.in，中文；含天气状况 / 气温 / 体感 / 湿度 / 风）'
        );
      } catch (e) {
        return '失败：查天气没成（' + String(e?.message ?? e) + '）';
      }
    },
  },

  {
    name: 'get_location',
    description:
      '看主人在哪。电脑端没有 GPS，这里按公网 IP 推城市级位置（国家、省、市、区、经纬度、运营商），误差几十公里，会明确标注是估算。要米级精确位置请用手机版 get_location（会弹窗请求位置权限，走 GPS/网络定位）。',
    parameters: {
      type: 'object',
      properties: {},
      required: [],
    },
    async run() {
      try {
        const body = await fetchText('http://ip-api.com/json/?lang=zh-CN');
        const d = JSON.parse(body);
        if (d.status !== 'success') return '失败：查位置失败：' + (d.message || 'ip-api 返回失败');
        return [
          '位置（按公网 IP 估算，城市级）：',
          [d.country, d.regionName, d.city, d.district].filter(Boolean).join(' '),
          '纬度 ' + Number(d.lat).toFixed(4) + '，经度 ' + Number(d.lon).toFixed(4) + '，运营商 ' + (d.isp || '?'),
          '这是按公网 IP 推的位置（误差几十公里），不是 GPS；要精确位置请在手机上用（手机版会弹窗请求位置权限）。',
        ].join('\n');
      } catch (e) {
        return '失败：查位置没成（' + String(e?.message ?? e) + '）';
      }
    },
  },
];
