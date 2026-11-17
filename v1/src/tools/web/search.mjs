/** web_search —— 联网搜索。后端可插拔（默认 DuckDuckGo HTML，无需 key）。 */
export const name = 'web_search';
export const group = 'web';
export const risk = 'net';
export const description = '联网搜东西，返回标题 + 链接 + 摘要。要读某个具体页面用 fetch_url。';

export const parameters = {
  type: 'object',
  properties: {
    query: { type: 'string', description: '搜索词' },
    count: { type: 'number', description: '要几条，默认 8，最多 20' },
  },
  required: ['query'],
};

export async function run({ query, count = 8 }) {
  const q = String(query || '').trim();
  if (!q) return { text: '【失败】query 不能为空', isError: true };
  const n = Math.min(Math.max(1, Number(count) || 8), 20);

  /* 用 DuckDuckGo 的 HTML 版：不需要 key，公开可访问。
     注意：这是尽力而为的实现，被限流时明确报错，不要假装成功。 */
  const url = 'https://html.duckduckgo.com/html/?q=' + encodeURIComponent(q);
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    },
    signal: AbortSignal.timeout(20000),
  });

  if (!res.ok) return { text: `【失败】搜索服务返回 ${res.status}`, isError: true };
  const html = await res.text();

  const results = [];
  const re = /<a[^>]+class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) && results.length < n) {
    const link = decodeEntities(m[1]);
    const title = stripTags(m[2]).trim();
    if (!title) continue;
    results.push({ title, link });
  }

  if (!results.length) {
    return { text: `没搜到「${q}」的结果（可能被限流了，过一会儿再试）` };
  }

  return {
    text: results.map((r, i) => `${i + 1}. ${r.title}\n   ${r.link}`).join('\n'),
  };
}

function stripTags(s) {
  return String(s).replace(/<[^>]*>/g, '');
}

function decodeEntities(s) {
  return String(s)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)));
}
