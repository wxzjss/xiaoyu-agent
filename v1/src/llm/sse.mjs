/**
 * SSE 解析 —— 零依赖，按行读，能处理跨 chunk 的半行。
 *
 * 为什么要自己写：v0 用的是 fetch + 手写 buffer 拼接，踩过「一行被切成两半」
 * 和「\r\n 和 \n 混用」两个坑。这里明确处理：
 *   · \r\n / \n / \r 三种行尾
 *   · 事件行可能是 `data:` 或 `data: `
 *   · 一行可能被 chunk 边界切断
 *   · [DONE] 是终止标记（OpenAI 系）
 */

/**
 * 把一个 ReadableStream 转成「一行一个事件」的异步迭代器。
 * yield 的是 data 字段的字符串（不含 `data: ` 前缀），空行不 yield。
 */
export async function* sseLines(stream) {
  const decoder = new TextDecoder();
  let buf = '';

  for await (const chunk of stream) {
    buf += decoder.decode(chunk, { stream: true });

    /* 统一行尾，别在处理逻辑里到处判断 */
    let idx;
    while ((idx = buf.search(/\r\n|\n|\r/)) >= 0) {
      const line = buf.slice(0, idx);
      const sepLen = buf.startsWith('\r\n', idx) ? 2 : 1;
      buf = buf.slice(idx + sepLen);
      const out = parseLine(line);
      if (out !== null) yield out;
    }
  }

  /* 收尾：流结束后 buffer 里可能还剩最后一行（没有结尾换行） */
  buf += decoder.decode();
  if (buf.trim()) {
    const out = parseLine(buf);
    if (out !== null) yield out;
  }
}

/** 解析一行 SSE，返回 data 字符串或 null。 */
function parseLine(line) {
  const t = line.trim();
  if (!t) return null;
  if (t.startsWith(':')) return null; // 注释行
  if (!t.startsWith('data:')) return null; // event: / id: / retry: 都不要
  let d = t.slice(5);
  if (d.startsWith(' ')) d = d.slice(1);
  return d;
}

/** 是不是终止标记。 */
export function isDone(data) {
  return data === '[DONE]' || data === 'DONE';
}

/**
 * 逐条解析成 JSON 对象。解析失败的跳过（有些服务会插心跳）。
 */
export async function* sseJson(stream) {
  for await (const line of sseLines(stream)) {
    if (isDone(line)) return;
    try {
      yield JSON.parse(line);
    } catch {
      /* 非 JSON 的心跳 / 噪音，忽略 */
    }
  }
}

/** 把对象按 SSE 格式写给客户端（我们自己也是 SSE 服务端）。 */
export function formatSse(event, data, id) {
  let out = '';
  if (id) out += `id: ${id}\n`;
  if (event) out += `event: ${event}\n`;
  const payload = typeof data === 'string' ? data : JSON.stringify(data);
  for (const line of payload.split('\n')) out += `data: ${line}\n`;
  return out + '\n';
}
