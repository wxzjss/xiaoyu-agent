/** fetch_url —— 抓网页正文（去掉脚本样式，压成纯文本）。 */
export const name = 'fetch_url';
export const group = 'web';
export const risk = 'net';
export const description = '抓一个网页，返回标题 + 正文纯文本。要存成文件就自己再调 write_file。';

export const parameters = {
  type: 'object',
  properties: {
    url: { type: 'string', description: '完整 URL（http/https）' },
    maxChars: { type: 'number', description: '最多返回多少字，默认 30000' },
  },
  required: ['url'],
};

export async function run({ url, maxChars = 30000 }) {
  let u;
  try {
    u = new URL(String(url));
  } catch {
    return { text: '【失败】URL 格式不对', isError: true };
  }
  if (!/^https?:$/.test(u.protocol)) return { text: '【失败】只支持 http/https', isError: true };

  const res = await fetch(u, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    },
    signal: AbortSignal.timeout(30000),
    redirect: 'follow',
  });

  if (!res.ok) return { text: `【失败】${u.hostname} 返回 ${res.status}`, isError: true };

  const ct = res.headers.get('content-type') || '';
  if (!/text|html|json|xml/i.test(ct)) {
    return { text: `【失败】不是文本内容（${ct}）`, isError: true };
  }

  const html = await res.text();
  const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').trim();

  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr|br)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const max = Math.min(Math.max(1000, Number(maxChars) || 30000), 200000);
  const body = text.length > max ? text.slice(0, max) + `\n…[截断：全文 ${text.length} 字]` : text;

  return { text: (title ? `# ${title}\n${u.href}\n\n` : '') + body };
}
