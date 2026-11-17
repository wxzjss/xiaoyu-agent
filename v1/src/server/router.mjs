/**
 * 路由器 —— 20 行核心，剩下的是注册。
 *
 * 为什么不用框架：v0 用 204 个 if 判断写在 16690 行里。
 * 这里把「匹配」和「处理」彻底分开：路由只负责找到 handler，
 * handler 在 routes/*.mjs 里，每个文件管一个域。
 */

const TABLE = [];

/**
 * 注册一条路由。
 * 路径支持 :param，例如 /api/sessions/:id
 */
export function on(method, path, handler) {
  const keys = [];
  const pattern = path
    .split('/')
    .map((seg) => {
      if (seg.startsWith(':')) {
        keys.push(seg.slice(1));
        return '([^/]+)';
      }
      return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('/');
  TABLE.push({ method: method.toUpperCase(), re: new RegExp('^' + pattern + '/?$'), keys, handler });
}

/** 匹配一条路由。返回 { handler, params } 或 null。 */
export function match(method, pathname) {
  const m = String(method || 'GET').toUpperCase();
  for (const r of TABLE) {
    if (r.method !== m) continue;
    const hit = r.re.exec(pathname);
    if (!hit) continue;
    const params = {};
    r.keys.forEach((k, i) => (params[k] = decodeURIComponent(hit[i + 1])));
    return { handler: r.handler, params };
  }
  return null;
}

/** 列出所有已注册路由（/api/health 里展示，方便排查）。 */
export function list() {
  return TABLE.map((r) => ({ method: r.method, pattern: r.re.source }));
}

export function count() {
  return TABLE.length;
}

/** 清空（测试用）。 */
export function reset() {
  TABLE.length = 0;
}
