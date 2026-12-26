/**
 * 时间 / 天气 / 位置 —— 三个生活小工具（电脑端原生实现）。
 *
 * 来历：这三个原来是「我」自己写的一个 Python 脚本（tools.py：get_time / get_weather / get_location，
 * 纯标准库）。主人说把它们整合进安装包，并指出位置只能看到大概 —— 想要精确位置，需要权限就弹窗。
 *
 * 所以电脑端不再依赖「这台机器装没装 Python」，直接用 Node/Electron 自带的 fetch 和 Intl：
 *   · get_time     —— 系统时钟 + Intl 时区（离线可用，可选 tz 换时区）
 *   · get_weather  —— wttr.in（中文），city 留空 = 按公网 IP 估城市名再查（标明是估算）
 *   · get_location —— 公网 IP 定位（ip-api.com，城市级）。电脑上没有 GPS 权限这回事，
 *                     要米级精度得用手机版（手机版会弹窗申请精确位置权限，走 GPS/网络定位）。
 *
 * 手机版对应实现在 mobile/.../life/LifeTools.java，两边工具名/参数保持一致。
 */

/* 【2026-12-26】UA 不能冒充浏览器：原来写 'Mozilla/5.0 (XiaoyuAgent)'，
 * 实测这样 wttr.in 会当浏览器、返回一整页 HTML（剥完标签只剩下坐标和温度，没有地名），
 * ip-api 也会空回/连不上。改成非浏览器 UA，两边才稳定回纯文本。 */
const UA = 'XiaoyuAgent/1.0';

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
      '查某个城市的实时天气（地点、天气状况、气温、体感、湿度、风速，中文）。city 传城市名（中文或拼音都行，如 上海 / Shanghai）；留空 = 按公网 IP 估算当前所在城市（电脑没 GPS，误差几十公里，结果里会写明是估算；要按当前位置查请用手机版）。数据来源 wttr.in，需要联网。',
    parameters: {
      type: 'object',
      properties: {
        city: { type: 'string', description: '可选：城市名，如 上海 / Beijing；留空=按公网 IP 估算当前城市' },
      },
      required: [],
    },
    async run({ city } = {}) {
      const c = city == null ? '' : String(city).trim();
      try {
        if (!c) {
          /* 【2026-12-26 修】city 留空原来直接打 wttr.in 空路径（让 wttr 按公网 IP 猜）：
           *  · wttr.in 的 %l 在按 IP 查时回的是经纬度（实测 "34.773200,113.722000"），不是城市名，
           *    模型拿到一串坐标只能自己猜是哪儿 → 容易答错地点；
           *  · 公网 IP 定位本身误差几十公里（运营商出口常在别的城市），必须写明是「估算」。
           * 现在先用 ip-api 把公网 IP 解析成「省 市 + 坐标」，按城市名查 wttr.in（不认再用坐标查），
           * 结果里带地名并标明估算。电脑没 GPS，要精确到当前位置请用手机版。 */
          let ip = null;
          try {
            const d = JSON.parse(await fetchText('http://ip-api.com/json/?lang=zh-CN'));
            if (d && d.status === 'success') ip = d;
          } catch { ip = null; }
          const tail = '\n（来源 wttr.in，中文；电脑没有 GPS，这份是按公网 IP 推的城市，误差几十公里，可能偏到别的城市；要按当前位置查请用手机版 get_weather）';
          if (ip && (ip.city || ip.regionName)) {
            const name = [ip.regionName, ip.city].filter(Boolean).join(' ');
            const byCity = 'https://wttr.in/' + encodeURIComponent(ip.city || ip.regionName) + '?format=%l+%C+%t+%f+%h+%w&lang=zh';
            const b1 = (await fetchText(byCity)).trim();
            if (b1 && !/Unknown location|要查询的地点/i.test(b1)) {
              return '天气（按公网 IP 估算的城市：' + name + '）：' + b1 + tail;
            }
            if (Number.isFinite(Number(ip.lat)) && Number.isFinite(Number(ip.lon))) {
              const byLL = 'https://wttr.in/' + Number(ip.lat).toFixed(4) + ',' + Number(ip.lon).toFixed(4) + '?format=%C+%t+%f+%h+%w&lang=zh';
              const b2 = (await fetchText(byLL)).trim();
              if (b2 && !/Unknown location|要查询的地点/i.test(b2)) {
                return '天气（按公网 IP 估算的城市：' + name + '）：' + b2 + tail;
              }
            }
            return '失败：wttr.in 不认按公网 IP 估的城市「' + name + '」，直接传 city（如 city=上海）再试';
          }
          const body0 = (await fetchText('https://wttr.in/?format=%C+%t+%f+%h+%w&lang=zh')).trim();
          if (!body0) return '失败：天气服务没返回内容（网络不通或 wttr.in 暂时抽风）';
          return '天气（按公网 IP 估算，没拿到具体城市名）：' + body0 + tail;
        }
        const path = encodeURIComponent(c);
        const url = 'https://wttr.in/' + path + '?format=%l+%C+%t+%f+%h+%w&lang=zh';
        const body = (await fetchText(url)).trim();
        if (!body) return '失败：天气服务没返回内容（网络不通或 wttr.in 暂时抽风）';
        if (/Unknown location|要查询的地点/i.test(body)) {
          return '失败：wttr.in 不认这个城市「' + c + '」，换个写法（如 上海 / Shanghai / Beijing）再试';
        }
        return (
          '天气（' + c + '）：' + body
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
