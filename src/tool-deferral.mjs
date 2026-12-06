/**
 * 工具 schema 渐进加载（deferred tool schemas）。
 *
 * 【为什么做这个】
 * 2026-11-21 实测：我们一共有 89 个工具，整套 OpenAI function schema 序列化出来
 * 38254 字符 / 约 17,000 token。这个数字**每一轮请求都要重发一遍** ——
 * 不是「第一次发、之后命中缓存」，是随着对话往前走、每一圈都得背着它。
 *
 * 翻 Claude Code 2.1.330 的实现（见 /tmp/cc 的 sds-tools 与二进制字符串），
 * 它对这个问题的解法叫 defer_loading：
 *   · 工具在 API 里只留 {name, defer_loading:true} 的存根，**完整 schema 剥掉**；
 *   · 模型通过 deferred_tools_delta 附件知道「有这么个工具存在」，但拿不到参数；
 *   · 真要用时调 ToolSearch（纯本地打分，不烧模型），拿回 tool_reference 指针；
 *   · 官方口径：这一步省了 10.2% 的 fleet cache-creation token。
 *
 * 【我们的做法，比它保守】
 * Claude Code 只把名字给模型，参数全靠 ToolSearch 现取。这在我们这儿风险太大：
 *   1. 我们的上游五花八门（DeepSeek / 通义 / Ollama / 各种中转），
 *      不是每家都稳定支持「先调 A 工具取 B 工具的参数、再调 B」这种两跳；
 *   2. 多一跳就多一整个来回，慢。主人最恨慢。
 *
 * 所以我们用的是「保住一跳」的折中：
 *   · 常驻工具（CORE）：读写文件、跑命令、搜索、派活、清单、记忆 —— 全量 schema；
 *   · 长尾工具（DEFERRED）：**名字 + 一句话 + 无参数**的存根留在 tools 里，
 *     参数 schema 剥掉；模型仍看得见它存在，不会说「我不能」；
 *   · 真要用时调 expand_tools 拿全量，下一轮它就在了。
 *
 * 代价是多一跳；收益是每轮省掉大部分 schema，而且模型不会因为「看不见」而胡说。
 * 对长尾工具（t2s_convert / make_pptx / video_sheet 这种一轮用不了几次的），
 * 多一跳完全值得。
 *
 * 【安全性】
 * runTool 的校验（tools.mjs:3652 runToolInner）只查「这个工具存不存在」和
 * 「这个功能开没开」，**不查它是否在本次下发的 schema 里**。所以剥掉 schema
 * 只影响「模型知不知道参数长什么样」，执行链一个字都不用改 —— 这是能这么干的前提。
 */

/** 常驻工具：这些一轮里随时可能用到，剥掉 schema 得不偿失。 */
export const CORE_TOOLS = new Set([
  /* 读 */
  /* 【2026-11-29 修·两个幽灵名】原来这行写的是
   *     'read_file', 'list_dir', 'search_files', 'glob_files', 'grep_files', 'find_files'
   * 其中 `glob_files` / `grep_files` **根本不存在**（真实的叫 `find_files` / `search_files`，
   * 已经在这一行里了）。留着无害 —— 不存在的名字永远命中不了 —— 但它说明
   * 这张表从来没跟真实工具表对过一次账。哪天有人照着它去找 `glob_files`，
   * 会以为工具丢了。现在由 check-tool-deferral 对账钉死。 */
  'read_file', 'list_dir', 'search_files', 'find_files',
  /* 写 */
  /**
   * 【2026-11-29 补·edit_file 必须在常驻里】
   *
   * 它是最高频的改文件手段，而 CORE 里原来只有 `write_file`。
   * 后果不是"不能用"，是**被迫绕路**：模型要改一处，要么先花一轮 expand_tools
   * 把参数展开，要么退化成 write_file 整份重写 —— 后者既费 token 又容易
   * 把没打算动的部分改坏，正是这个项目反复骂过的毛病。
   *
   * 判据：凡是「一轮里会被反复用到、且参数不看就会写错」的，都该常驻。
   */
  'edit_file', 'write_file', 'run_command',
  /* 进程 */
  'plan', 'note',
  /* 记忆 */
  'memory_add', 'memory_pin', 'memory_search',
  /* 网 */
  'web_search', 'fetch_url',
  /* 派活 */
  'spawn_worker', 'spawn_workers', 'list_workers', 'tell_worker', 'watch_worker', 'ask_subagent',
  /* 说话 / 交件 */
  'say', 'send_file',
  /* 杂 */
  'use_skill', 'restart_self', 'ask_peer', 'list_peers', 'read_peer_mail',
  /* 元工具 */
  'expand_tools',
]);

/**
 * 【2026-11-26 加·外部工具（MCP）不进存根化】
 * 存根化是拿「第一次多跳一轮」换「每轮省参数说明体积」。90 个内置工具这笔账划算；
 * MCP 工具是主人显式配进来的、本来就没几个，再让它先展开一轮纯属白跑。
 */
export function registerCoreToolNames(names) {
  for (const n of Array.isArray(names) ? names : []) {
    const s = String(n || '').trim();
    if (s) CORE_TOOLS.add(s);
  }
}

/**
 * 常驻工具表本身也要改：加一个 expand_tools。
 * 它必须在 CORE 里 —— 模型得先能调它，才能把别的工具展开。
 */
export const EXPAND_TOOL = {
  name: 'expand_tools',
  description:
    '把某个工具的参数说明展开出来，展开后这一轮就能正常调它。手上大部分工具默认只给名字和一句话，参数是收起来的 —— 要用哪个、又不确定参数怎么写，先调这个（names 里写工具名，一次可以写好几个），它会告诉你完整参数，然后你再调那个工具。已经常驻的工具（读写文件、跑命令、搜索、派活、清单、记忆）不用展开。',
  parameters: {
    type: 'object',
    properties: {
      names: {
        type: 'array',
        items: { type: 'string' },
        description: '要展开的工具名，可以一次写好几个',
      },
    },
    required: ['names'],
  },
};

/** 一句话简介：把顶层描述压到一行，给存根用。 */
function oneLine(text, max = 90) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

/**
 * 参数「骨架」：只留类型 + 参数名 + required，把每条参数的说明文字剥掉。
 *
 * 【为什么不做成空参数】
 * 一开始我图省事，存根的 parameters 给的是 `{type:'object',properties:{}}` ——
 * 干净，但模型连「这个工具要哪些参数」都不知道，等于每次都得先展开，
 * 那还不如不省。骨架版至少保住了「要传哪些键」这个最重要的信息，
 * 大部分情况下模型照着键名就能填对，只有拿不准语义时才需要展开。
 *
 * 保留的：type / properties 的键 / 每个键的基础类型 / required / enum
 * 剥掉的：每个键的 description（这才是占体积的大头）
 */
function paramSkeleton(p) {
  if (!p || typeof p !== 'object') return { type: 'object', properties: {} };
  const out = { type: p.type || 'object' };
  if (p.properties && typeof p.properties === 'object') {
    out.properties = {};
    for (const [k, v] of Object.entries(p.properties)) {
      if (!v || typeof v !== 'object') { out.properties[k] = {}; continue; }
      const slim = {};
      if (v.type) slim.type = v.type;
      if (v.enum) slim.enum = v.enum;
      if (v.items && typeof v.items === 'object' && v.items.type) slim.items = { type: v.items.type };
      /* 嵌套一层对象（像 make_pptx 的 deck）：保留结构类型就行，不往下钻 —— 钻下去体积又回来了 */
      else if (v.type === 'object') slim.additionalProperties = true;
      out.properties[k] = slim;
    }
  }
  if (Array.isArray(p.required) && p.required.length) out.required = p.required;
  return out;
}

/**
 * 把一份完整 schema 列表变成「常驻全量 + 长尾存根」。
 *
 * @param {Array} schemas  enabledToolSchemas() 出来的完整列表
 * @param {Set<string>} expanded  这个会话已展开过的工具名
 * @returns {{schemas: Array, deferredNames: string[], saved: number}}
 */
export function applyDeferral(schemas, expanded = new Set()) {
  const out = [];
  const deferredNames = [];
  let saved = 0;

  for (const s of schemas) {
    const f = (s && s.function) || {};
    const name = f.name || '';
    if (!name) continue;

    const keepFull = CORE_TOOLS.has(name) || expanded.has(name);
    if (keepFull) {
      out.push(s);
      continue;
    }

    /* 长尾：留名字 + 一句话 + 参数骨架，参数的说明文字剥掉。
     * 骨架而不是空表，理由见上面 paramSkeleton 的注释。 */
    const stub = {
      type: 'function',
      function: {
        name,
        description: oneLine(f.description) + '（参数只给了名字和类型，写法拿不准就先调 expand_tools）',
        parameters: paramSkeleton(f.parameters),
      },
    };

    /**
     * 【2026-11-30 修·存根反而更长就别存根】
     *
     * 存根本身有固定成本：一句话描述压到 90 字（超了还要加「…」）、
     * 再加尾巴「（参数只给了名字和类型，写法拿不准就先调 expand_tools）」约 30 字，
     * 还得把 `parameters` 的骨架重新序列化一遍（`{}`、`type`、`required` 都在）。
     *
     * 而有些长尾工具**本来就是一句话、参数只有一两个**：`list_terminals`、`browser_state`、
     * `screen_on` 这种。把它换存根，剥掉的 description 还没赔进去的多。
     * 实测 90 个工具里 14 个是负功，最多一个 `browser_cookies` 从 154 字涨到 188 字（+34），
     * 合计多背 291 字符 —— 跟 MEMORY 第 11 条「压缩做负功」是同一个形状。
     *
     * 判据跟那条一样，只用「压完确实更短」：不更短就原样放过，一个字不动。
     * 原样放过还有个附带好处 —— 它不再是长尾，模型不用多跳一轮 expand_tools。
     */
    if (JSON.stringify(stub).length >= JSON.stringify(s).length) {
      out.push(s);
      continue;
    }

    saved += JSON.stringify(s).length - JSON.stringify(stub).length;
    out.push(stub);
    deferredNames.push(name);
  }

  return { schemas: out, deferredNames, saved };
}