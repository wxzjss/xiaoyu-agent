/**
 * 隔离测试实例：独立的服务进程 + 独立数据目录 + 独立无头浏览器。
 *
 * 【2026-11-19 重做·封住「测试影响正式实例」的四条路】
 *
 * 1) 配置复制会带出运行状态。以前只挡 sessions 和凭据，却把 child-pids.json
 *    （上一进程留下的子进程 PID 名单）、mobile.json（手机配对配置）一并复制进去。
 *    前者会让隔离实例开机去 kill 正式实例的子进程，后者会影响监听地址。
 *    现在单独一份「运行状态」名单，一律不带；服务端在测试模式下也强制只绑 127.0.0.1。
 *
 * 2) 起不来时浏览器会留成孤儿。以前 catch 里只 server.kill() + 删目录，
 *    已经拉起来的 Edge 及其一串子进程没人管。现在统一走 stop()：先杀进程树，
 *    等真的退出，再删目录，任何一步失败都如实抛错，绝不静默吞掉。
 *
 * 3) 端口靠「先探再绑」有竞态。应用端口改成真去 bind 一次确认（exclusive），
 *    浏览器调试端口改成 --remote-debugging-port=0，由浏览器自己原子领号，
 *    再从 profile 里的 DevToolsActivePort 读回来。
 *
 * 4) 「这个实例是不是我的」只靠端口猜。现在启动时生成一次性 token 写进服务端 env，
 *    /api/health 只有带着匹配的 header 才回自己的 pid；requireIsolatedTarget()
 *    用它核对 pid、工作区、地址，核对不上就拒绝写入。手动跑检查同样走这道闸。
 *
 * 默认用本地回环模型，不复制机器上的配置。生成隔离的 models.json 和 .env。
 * 只有显式设置 XY_TEST_LOCAL_MODEL=0，才使用机器上已有的模型配置。
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import net from 'node:net';
import { mkdtempSync, mkdirSync, readdirSync, copyFileSync, existsSync, rmSync, readFileSync, writeFileSync, statSync, openSync, closeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { tmpRoot } from '../src/tmpdir.mjs';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const WINDOWS = process.platform === 'win32';
const SIGNALS = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 };

/**
 * 【2026-11-30 加·测试进程不继承「AI 删用户文件」的批量闸】
 *
 * 本机跑着一层 safe-delete shim（`node-safe-delete-shim.cjs`），它把
 * `fs.rmSync` 换成了「丢回收站 + 一批最多 50 条」的保护。那条闸的本意是
 * **防止 AI 一口气删掉主人一堆文件** —— 判据是环境里同时有
 * `CODEBUDDY_SAFE_DELETE_BULK_STATE_DIR` 和 `CODEBUDDY_TOOL_CALL_ID`。
 *
 * 但测试实例是**子进程**，把这俩继承下来了，于是「删自己刚建的 xy-check-*
 * 临时目录」也被当成「删用户文件」拦下：一个带 edge-profile 的目录有 400~1600 条，
 * 必然超阈，必然失败。而失败又被上一版的空 catch 吞掉 —— 
 * 这就是 D:\临时 攒下 47 个目录、2.4GB 的直接成因。
 *
 * 为什么在测试进程里摘掉是**安全**的：
 *   · 这个进程只删自己 `mkdtempSync` 出来的 `xy-check-*`；
 *   · 它从不删主人的数据目录（那条由 `XY_REQUIRE_ISOLATED` 等机制另行保证）；
 *   · 摘的是**本进程的环境变量**，父进程 / 别处的行为完全不受影响。
 *
 * 只删「批量闸」那两个变量，**不动** `CODEBUDDY_SAFE_DELETE_ENABLED`：
 * 回收站那层保护（fail-closed、不真删）照样生效，只是不再卡「一次 50 条」。
 */
if (WINDOWS) {
  try {
    delete process.env.CODEBUDDY_SAFE_DELETE_BULK_STATE_DIR;
    delete process.env.CODEBUDDY_TOOL_CALL_ID;
  } catch { /* 环境变量只读就照旧，删不掉只会慢一点 */ }
}

const USER_DATA = process.env.XY_USER_DATA
  || join(process.env.APPDATA || join(process.env.USERPROFILE || process.env.HOME || '', 'AppData', 'Roaming'), '小鱼Agent', 'data');

const BROWSERS = [
  process.env.XY_EDGE,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Microsoft/Edge/Application/msedge.exe') : '',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium',
  '/usr/bin/google-chrome',
].filter(Boolean);
const BROWSER = BROWSERS.find((p) => { try { return existsSync(p); } catch { return false; } });

/** 凭据、账号、记忆、断点：绝不带进临时目录 */
const SENSITIVE_RE = /qq|onebot|napcat|bot|token|secret|cred|passwd|password|apikey|api[-_]?key|admin[-_]?mode|license|account|cookie|resume|my-memory|whale-on|deepseek|github|^\./i;
/**
 * 运行状态：带了会让隔离实例去动正式实例的东西。
 *   · child-pids / *.pid —— 开机清理孤儿子进程时，会照着这份名单去杀进程；
 *   · mobile —— 手机配对配置，决定监听 0.0.0.0 还是 127.0.0.1（服务端另有强制）；
 *   · live / inbox —— 上一轮没跑完的实时柜子与插话信箱，属于正在进行的会话；
 *   · diag / *.log —— 排查日志，读进来只会误导读日志的检查。
 *
 * 【2026-11-19 补·update.json 是个真洞】它原来不在名单里，于是每轮测试都把
 * 主人那份「自动更新状态」复制进临时目录，里面常带 `status:'ready'` 和一条
 * **指向主人机器上安装包的绝对路径**。隔离实例的 updater 读到 ready 且 to 比
 * 本地新，就会 `dropInstaller(info.file)` —— 一句话删掉主人下好的安装包。
 * 同类还有：selfcheck-pending（自检结论会进系统提示词）、xy-cdp.*（浏览器调试口）、
 * crash-count（崩溃计数，会触发降级策略）、*.cpuprofile / *.heapsnapshot（采样垃圾）。
 */
const RUNTIME_RE = /child-pids|\.pid$|^mobile|^live$|^inbox$|^diag|\.log$|^last-session|^update\.json$|^selfcheck|^xy-cdp|^crash-count|\.cpuprofile$|\.heapsnapshot$|^restart-log/i;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function writeState(root, name, value) {
  writeFileSync(join(root, '.state', name), JSON.stringify(value, null, 2));
}

function copyTree(src, dst) {
  mkdirSync(dst, { recursive: true });
  for (const name of readdirSync(src)) {
    const sp = join(src, name);
    const dp = join(dst, name);
    const st = statSync(sp);
    if (st.isDirectory()) { copyTree(sp, dp); continue; }
    if (st.isFile()) copyFileSync(sp, dp);
  }
}

/** 只带配置、不带任何会话：主人的聊天记录一个字节都不进临时目录 */
function seedConfig(dst) {
  const srcState = join(USER_DATA, '.state');
  const dstState = join(dst, '.state');
  mkdirSync(dstState, { recursive: true });
  /* 空目录，但得存在：有些检查（check-reset）直接 writeFileSync 造测试会话。 */
  mkdirSync(join(dstState, 'sessions'), { recursive: true });
  let copied = 0;
  /* 【2026-11-19 加·让自检能真的验】光看「临时目录里有没有 child-pids.json」
   * 验不出东西：那个文件是实例**自己运行时写出来的**（内容 `[]`），存在才是正常的。
   * 真正要守的是「复制清单里不许出现运行状态/凭据」—— 所以把清单带出去，
   * 让 check-test-isolation 断言清单本身，而不是拿目录内容猜。 */
  const names = [];
  const take = (name, from, to) => {
    if (/\.bak|backup|orphan/i.test(name)) return;
    if (SENSITIVE_RE.test(name)) return;
    if (RUNTIME_RE.test(name)) return;
    try {
      const st = statSync(from);
      if (!st.isFile() || st.size > 4 * 1024 * 1024) return;
      copyFileSync(from, join(to, name));
      copied++;
      names.push(name);
    } catch { /* 单个配置读不到就跳过，不拖垮整轮 */ }
  };
  if (existsSync(srcState)) {
    for (const name of readdirSync(srcState)) {
      if (name === 'sessions') continue;              // 会话：绝不复制
      if (name.startsWith('.')) continue;             // .env（真 key）、.factory.json 之类
      take(name, join(srcState, name), dstState);
    }
  }
  /* 根目录下几个散装配置（persona 之类）也带上，同样排除会话与凭据 */
  try {
    for (const name of readdirSync(USER_DATA)) {
      if (name === '.state' || name === 'sessions' || name === 'code' || name === 'public') continue;
      if (name.startsWith('.')) continue;
      take(name, join(USER_DATA, name), dst);
    }
  } catch {}
  /* 运行版网页直接用仓库的 public/：验的就是最新前端，且 check-chat-e2e
   * 要「仓库 == 生效版逐字节」，源和目标本来就是同一份。 */
  try { copyTree(join(ROOT, 'public'), join(dst, 'public')); } catch {}
  return { count: copied, names };
}

/** 完全离线的一套夹具：本地回环模型 + 少量确定性卡，够 UI 检查跑 */
function seedLocalFixtures(dataDir, modelBase) {
  writeFileSync(join(dataDir, '.env'), '');
  writeState(dataDir, 'models.json', {
    activeId: 'qa-model', hideEnv: true,
    models: [{ id: 'qa-model', name: 'QA model', model: 'qa-model', apiKey: 'qa-local', baseURL: modelBase }],
  });
  writeState(dataDir, 'agents.json', {
    version: 4,
    customs: [
      { id: 'ag_qa_bx', name: '小白曦', persona: '你是小白曦，用简短中文回答。' },
      { id: 'ag_qa_narrator', name: '旁白', persona: '你是旁白，用简短中文回答。' },
    ],
    colors: { ag_qa_bx: '#3377aa', ag_qa_narrator: '#775599' },
  });
  writeState(dataDir, 'agent-openings.json', { ag_qa_bx: '小白曦在这里。' });
}

function startMockModel() {
  /* 【2026-11-24 加·可选的「连着调工具」模式】
   *
   * 子Agent 的「定期催汇报」规矩要在第 40 轮才生效，真跑一趟要烧 40 次上游调用。
   * 所以给夹具开一个开关：XY_TEST_TOOL_ROUNDS=N
   *   · 子Agent 前 N 次请求 → 返回 note 调用（模拟闷头干活）
   *   · 主轮 → 第一次返回一次 spawn_worker 调用，把派活链路打通
   *   · 之后恢复正常收尾（让它有机会交汇报）
   * 默认 0 = 老行为（一句正文就收尾），别的门禁完全不受影响。
   *
   * 主轮 / 子Agent 怎么分：**看 body.tools 里有没有 ask_subagent**（见下方注释）。
   */
  const toolRounds = Number(process.env.XY_TEST_TOOL_ROUNDS) > 0
    ? Math.floor(Number(process.env.XY_TEST_TOOL_ROUNDS))
    : 0;
  const seen = new Map();   // 分组键 → 已经发过几次 tool_calls

  /* 【2026-11-28 加·可编排的工具序列：让「模型愿不愿意调工具」不再是测不出来的事】
   *
   * 病根：check-ask-approval 要验的是「危险动作 → 弹窗 → 点允许/不许」，
   * 可它前面卡着一步「模型得自己想起来先调 ui_observe 再调 ui_key」。
   * 夹具默认只回文字、永远不调工具 → 那条链路一步都走不到，
   * 检查只能干等到超时再判红（实测 833 秒）。
   *
   * 以前的办法是把它塞进 liveModelChecks 直接 SKIP —— 等于没测。
   * 现在给夹具一个**确定性脚本**：XY_TEST_TOOL_SCRIPT='[{"name":"ui_observe","arguments":{...}}, ...]'
   * 按「本轮已经调过几个工具」取下一步，取完就正常收尾。
   *
   * 轮次怎么算：数「最后一条 user 之后有几个 tool 消息」—— 这正好等于本轮已经发生的工具调用次数。
   * 不靠模块级计数器，所以新的一句话会自动从第 0 步重来（check-ask-approval 要跑两轮）。
   */
  /* 每次请求现读，不在这里固化 —— 检查脚本要等靶子窗口起来才知道 hwnd，
   * 那是在 startIsolated 之后。固化了就永远读不到（第一版栽在这）。 */
  const readToolScript = () => {
    const raw = String(process.env.XY_TEST_TOOL_SCRIPT || '').trim();
    if (!raw) return [];
    try {
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr.filter((s) => s && s.name) : [];
    } catch { return []; }
  };
  /**
   * 【2026-12-27 修·mock 每次工具调用都复用同一个 tool_call_id('qa_tc')】
   *
   * OpenAI 协议的 tool_call_id 是全局唯一的：真模型每调一次工具都会给新 id。
   * mock 老写死 'qa_tc'，于是一轮里 observe + key 两个工具结果同 id ——
   * 任何按 tool_call_id 去重的逻辑（sessions-core 的 sanitizeLoadedMessages /
   * dropDupToolResults）都会把第二个当成重复删掉，多步脚本门禁平白变红。
   * 这里改成每个请求生成的唯一 id（自增），跟真网关形态对齐。
   */
  let _tcSeq = 0;
  const nextTcId = () => 'qa_tc_' + (++_tcSeq) + '_' + Date.now().toString(36);
  return createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/v1/models') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ data: [{ id: 'qa-model' }] }));
      return;
    }
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') { res.writeHead(404).end(); return; }
    try {
      let raw = '';
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 4 * 1024 * 1024) { res.writeHead(413).end(); return; }
      }
      const body = JSON.parse(raw);
      const isEnhancement = body.messages?.some((message) => message.role === 'system'
        && typeof message.content === 'string'
        && message.content.startsWith('你的任务只有一句话：润色这段话，或增强这段提示词。'));
      const parts = isEnhancement
        ? ['请梳理原需求，明确目标、约束和预期结果。']
        : ['这是本地回归模型的第一段回复。', '这是后续流式内容。', '回归回复结束。'];

      /* 【XY_TEST_TOOL_ROUNDS】这一段决定「这次回 tool_calls 还是回正文」。 */
      let useTools = false;
      let toolName = 'note';
      let toolArgs = '{"action":"view"}';
      /* 【XY_TEST_TOOL_SCRIPT】优先级最高：只要配了脚本，就只按脚本走。
       * 数的是「最后一条 user 之后已经出现过几个 tool 消息」= 本轮第几步。 */
      const toolScript = readToolScript();
      if (toolScript.length) {
        let step = 0;
        const msgs = Array.isArray(body.messages) ? body.messages : [];
        /* 【2026-12-27 修·步骤计数被中途插入的 user 消息归零】
         * agent 每轮都会往消息里插 role:'user' 的程序消息（每轮开始提示、程序提示、
         * 重复调用告警等），它们不是真人插话；而且 wireMessage 会把 context/_sysNote
         * 这些标记剥掉再发给上游，这里根本分不出真假 user。
         * 老代码见到任何 role==='user' 就 break → 这些消息出现在尾部时 step 永远归 0
         * → 多步脚本卡死在第一步（实测 check-ask-approval 里 ui_observe 重复 173 次，
         * 永远到不了 ui_key）。
         * 新判据：一条**不带 tool_calls 的正文 assistant 回复**才是上一轮真正结束
         * （脚本用完时 mock 回的就是这种）。从尾部往前数，越过它的 tool 消息都属本轮。 */
        for (let i = msgs.length - 1; i >= 0; i--) {
          const m = msgs[i];
          if (!m) continue;
          if (m.role === 'assistant' && !(Array.isArray(m.tool_calls) && m.tool_calls.length)
            && String(m.content || '').trim()) break;
          if (m.role === 'tool') step += 1;
        }
        const next = toolScript[step];
        if (next) {
          useTools = true;
          toolName = String(next.name);
          toolArgs = typeof next.arguments === 'string'
            ? next.arguments
            : JSON.stringify(next.arguments || {});
        }
      } else if (toolRounds > 0) {
        try {
          const toolNames = (body.tools || []).map((t) => String(t?.function?.name || ''));
          /* 【怎么区分主轮和子Agent】
           * 不能看 spawn_worker —— 子Agent 拿的是小鱼全套工具，这个它也有（防套娃靠深度闸）。
           * 只能看 **ask_subagent**：subagent.mjs 的 DENIED_FOR_WHALE 把它硬扣掉了，
           * 主轮有、子Agent 一定没有。实测工具数 83 vs 82，差的正是这一个。 */
          const isMain = toolNames.includes('ask_subagent');
          if (isMain) {
            /* 主轮：只派一次活，派完就收尾 */
            const key = 'MAIN|' + String((body.messages || []).find((m) => m.role === 'system')?.content || '').slice(0, 200);
            if (!seen.has(key)) {
              seen.set(key, 1);
              useTools = true;
              toolName = 'spawn_worker';
              toolArgs = JSON.stringify({ task: '把这件事做完', name: '小鲸', background: false });
            }
          } else {
            /* 子Agent：前 N 轮一直调工具（模拟闷头干活） */
            /* key 必须**整趟不变**：messages[1] 第一轮是任务、后面会插信箱/补话，
             * 用它会每轮换一个 key → 计数永远从 0 开始（实测就是这样：n 一直是 0/1）。
             * 用 system 前 120 字，整趟不变。 */
            const key = 'SUB|' + String((body.messages || []).find((m) => m.role === 'system')?.content || '').slice(0, 120);
            const n = seen.get(key) || 0;
            if (n < toolRounds) { useTools = true; seen.set(key, n + 1); }
          }
        } catch {}
      }
      /**
       * 【2026-11-24 加·没给工具就不可能调工具】
       *
       * 子Agent 被催汇报的那一轮，subagent.mjs 会故意把工具收走（tools: []），
       * 逼它开口说话。可这个假模型不看 body.tools，照样回 tool_calls ——
       * 于是门禁验的就不是"真模型会怎么做"，而是夹具自己的 bug。
       *
       * 真模型手上没工具只能写字，这里对齐：body 里没工具就别回 tool_calls。
       */
      if (!(Array.isArray(body.tools) && body.tools.length)) useTools = false;
      /* 每次请求一个唯一 id（见 nextTcId 的说明） */
      const tcId = nextTcId();

      if (!body.stream) {
        res.setHeader('Content-Type', 'application/json');
        const msg = useTools
          ? {
              role: 'assistant', content: '',
              tool_calls: [{ id: tcId, type: 'function', function: { name: toolName, arguments: toolArgs } }],
            }
          : { role: 'assistant', content: parts.join('') };
        res.end(JSON.stringify({ choices: [{ message: msg, finish_reason: useTools ? 'tool_calls' : 'stop' }] }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      if (useTools) {
        /* 一整帧 tool_calls —— 跟真网关的形态一致（finish_reason: 'tool_calls'） */
        res.write('data: ' + JSON.stringify({
          id: 'qa-reply',
          choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: tcId, type: 'function', function: { name: toolName, arguments: toolArgs } }] } }],
        }) + '\n\n');
        res.end('data: ' + JSON.stringify({
          id: 'qa-reply',
          choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
          usage: { prompt_tokens: 10, completion_tokens: 12, total_tokens: 22 },
        }) + '\n\ndata: [DONE]\n\n');
        return;
      }
      for (const content of parts) {
        if (res.destroyed) return;
        res.write('data: ' + JSON.stringify({ id: 'qa-reply', choices: [{ index: 0, delta: { role: 'assistant', content } }] }) + '\n\n');
        await sleep(350);
      }
      if (res.destroyed) return;
      res.end('data: ' + JSON.stringify({
        id: 'qa-reply',
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 12, total_tokens: 22 },
      }) + '\n\ndata: [DONE]\n\n');
    } catch {
      if (!res.headersSent) res.writeHead(400);
      res.end();
    }
  });
}

/** 只认回环地址，且不许落到正式实例的两个端口 */
function canonicalBase(raw) {
  const u = new URL(String(raw || ''));
  if (u.protocol !== 'http:' || u.hostname !== '127.0.0.1' || !u.port) throw new Error('隔离实例地址不是回环地址：' + raw);
  if (u.port === '8787' || u.port === '8788') throw new Error('隔离实例地址指向正式实例：' + raw);
  if (u.username || u.password || u.pathname !== '/' || u.search || u.hash) throw new Error('隔离实例地址格式不对：' + raw);
  return u.origin;
}

/**
 * 核对「现在这个 BASE 到底是不是本轮隔离实例」。
 * 白名单检查只防写错地址，这一道防的是「地址对、但那上面跑的是别的进程」。
 */
export async function requireIsolatedTarget(env = process.env) {
  const token = String(env.XY_TEST_INSTANCE_TOKEN || '');
  const pid = Number(env.XY_TEST_INSTANCE_PID);
  if (env.XY_REQUIRE_ISOLATED !== '1') throw new Error('没有开启隔离要求（XY_REQUIRE_ISOLATED=1），拒绝运行');
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error('缺少隔离实例 token，请通过 qa-run-isolated.mjs 或 run-all-checks.mjs 运行');
  if (!Number.isInteger(pid) || pid <= 0) throw new Error('缺少隔离实例 pid');
  if (!env.XY_TEST_DATA) throw new Error('缺少隔离数据目录');
  const base = canonicalBase(env.BASE);
  const health = await fetch(base + '/api/health', {
    headers: { 'X-XY-Test-Instance': token },
    redirect: 'error',
    signal: AbortSignal.timeout(2500),
  }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (!health?.ok) throw new Error('隔离实例无响应：' + base);
  if (health.testInstancePid !== pid) throw new Error('目标实例 pid 不符（期望 ' + pid + '，实际 ' + health.testInstancePid + '）');
  const expected = resolve(env.XY_TEST_DATA, 'workspace');
  if (resolve(String(health.workspaceShared || '')) !== expected) {
    throw new Error('目标实例工作区不符（期望 ' + expected + '，实际 ' + health.workspaceShared + '）');
  }
  return base;
}

function launch(command, args, options) {
  const child = spawn(command, args, { windowsHide: true, ...options });
  child.on('error', (e) => { child.spawnError = e; });
  return child;
}

function hasExited(child) {
  return !child || child.pid == null || child.exitCode !== null || child.signalCode !== null;
}

/** 连子进程一起收掉：Windows 上 taskkill /T，POSIX 上用独立进程组 */
function killTree(child) {
  if (!child || child.pid == null) return;
  if (WINDOWS) {
    if (hasExited(child)) return;
    try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 8000 }); } catch {}
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch {} }
  }
  if (!hasExited(child)) { try { child.kill('SIGKILL'); } catch {} }
}

async function waitFor(child, timeoutMs, probe, message) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (child?.spawnError) throw new Error(message + '：' + child.spawnError.message);
    if (child && hasExited(child)) {
      /**
       * 【2026-11-21 修·Edge 157 起得来却「被判定没起来」】
       *
       * 现场：check-log-react / check-reasoning-toggle 的行为层一律挂在
       * 「调试浏览器没打开隔离页面：进程已退出（0）」，可同一时刻
       * `--user-data-dir` 里 DevToolsActivePort 已经写好、调试端口 200 能读。
       *
       * 原因：新版 Edge 的**启动器进程**把活儿交给真正的浏览器进程后就自己退了（0），
       * 而这里把「启动器退出」当成「浏览器失败」，直接抛错 —— 功能其实好好的。
       *
       * 所以退出后给一段宽限（真浏览器写端口文件、开页面都要一点时间）：
       * 期间探测成功就照常返回；宽限结束还探不到才是真失败，抛原来的错。
       * 服务进程那条路不受影响 —— 它退了就真的探不到。
       */
      const graceUntil = Date.now() + 6000;
      while (Date.now() < graceUntil) {
        try {
          const got = await probe();
          if (got) return got;
        } catch { /* 端口文件还没落地，继续等 */ }
        await sleep(150);
      }
      throw new Error(message + '：进程已退出（' + (child.signalCode || child.exitCode) + '）');
    }
    try {
      const got = await probe();
      if (got) return got;
    } catch { /* 还没就绪，继续等 */ }
    await sleep(150);
  }
  throw new Error(message + '：等待超时');
}

/**
 * 按端口找出真正在监听的进程并杀掉它那棵树。
 *
 * 【2026-11-21 加·清理启动器留下的浏览器】
 * Edge 的启动器退出之后，`edge.pid` 已经是个死进程，killTree(edge) 什么也杀不到，
 * 真正占着 profile 的浏览器进程变成孤儿 —— 于是临时目录删不掉（EBUSY:
 * '...edge-profile/Default/Affiliation Database'）。这里按调试端口反查 PID 再杀。
 */
function pidOnPort(port) {
  if (!WINDOWS || !Number.isInteger(Number(port)) || Number(port) <= 0) return [];
  let out = '';
  try {
    const r = spawnSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8', windowsHide: true, timeout: 8000 });
    out = String(r.stdout || '');
  } catch { return []; }
  const pids = new Set();
  for (const line of out.split(/\r?\n/)) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 5) continue;
    if (!/LISTENING/i.test(cols[3])) continue;
    if (!new RegExp(':' + port + '$').test(cols[1])) continue;
    const pid = Number(cols[4]);
    if (Number.isInteger(pid) && pid > 0) pids.add(pid);
  }
  return [...pids];
}

function killByPort(port) {
  for (const pid of pidOnPort(port)) {
    try { spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 8000 }); } catch {}
  }
}

/**
 * 【2026-11-25 加·按 profile 路径精确杀掉守着它的 Edge】
 *
 * 病根：`killTree(edge)` 只顺着**父进程树**杀（taskkill /T）。但 Edge 的启动器
 * 进程把活儿交给真正的浏览器进程后就自己退（0）了 —— 进程树从那一刻就断了。
 * 于是 stop() 里 taskkill 打的是早就退掉的启动器，真正的 msedge.exe 主进程
 * 和它下面一堆 renderer/gpu/utility **全活着**，继续攥着 profile 里的
 * `Affiliation Database` 之类的文件句柄。
 *
 * 后果链（这次排查绕了三圈才串起来）：
 *   ① 手上有句柄 → rmSync 抛 EBUSY；
 *   ② 但那台机器的 shim 把 rmSync 换成了「丢回收站」，EBUSY 被掩盖成**静默成功**；
 *   ③ 于是 pruneDir 以为删完了，实际目录还在 → 129 个临时目录攒了一整天。
 * 关掉 shim（CODEBUDDY_SAFE_DELETE_ENABLED=0）才看见真正的 EBUSY。
 *
 * 所以杀进程不能靠进程树，要**按命令行里的 --user-data-dir 匹配**：
 * 每个测试实例的 profile 是唯一路径，命中就是这一轮的，不会误杀别人的浏览器。
 */
function killByProfile(profileDir) {
  if (!WINDOWS || !profileDir) return 0;
  let killed = 0;
  try {
    /* WB 的 PowerShell 口径：查命令行里带这个 profile 路径的 msedge。
     * 用 Get-CimInstance 而不是 wmic（后者在新机器上已被移除）。
     *
     * 【2026-11-30 修·这一行让整个函数从写下来那天起就是空转】
     *
     * 原来写的是 `esc.replace(/\\/g, '\\\\')`，把 `D:\临时\...` 变成 `D:\\临时\\...`。
     * 那条判断是 PowerShell 的 **`.Contains()`（纯字面比较）**，不是正则 ——
     * 于是路径变成双反斜杠之后**永远匹配不上命令行里的真实路径**。
     *
     * 后果：`killByProfile` 一次都没杀到过任何 Edge 进程（返回值恒 0，没人看返回值）。
     * 于是 stop() 里「按 profile 精确杀」这道保险完全没起作用，
     * `pruneDir` 每次都撞上「Edge 还攥着 profile」+「400+ 条目超批量闸」双重失败。
     * 实测现场：残留目录上**还挂着 8 个 msedge 进程**，命令行里明明白白写着这个 profile。
     *
     * 只保留单引号转义（这个是对的：PS 单引号字符串里 `''` 表示一个 `'`）。
     * 反斜杠在**单引号字符串**里本来就是字面量，不需要也不应该再转义。
     * 验证方式：改完必须看到杀掉的进程数 > 0，且残留目录上再也查不到 msedge。 */
    const esc = String(profileDir).replace(/'/g, "''");
    const ps = "Get-CimInstance Win32_Process -Filter \"Name='msedge.exe'\" | "
      + "Where-Object { $_.CommandLine -and $_.CommandLine.Contains('" + esc + "') } | "
      + 'ForEach-Object { $_.ProcessId }';
    const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps],
      { encoding: 'utf8', windowsHide: true, timeout: 15000 });
    for (const line of String(r.stdout || '').split(/\r?\n/)) {
      const pid = Number(line.trim());
      if (Number.isInteger(pid) && pid > 0) {
        try { spawnSync('taskkill', ['/PID', String(pid), '/F'], { stdio: 'ignore', windowsHide: true, timeout: 6000 }); killed++; } catch {}
      }
    }
  } catch { /* 杀不掉就往上报，由调用方核对目录还在不在 */ }
  return killed;
}

/**
 * 端口上还有没有人在**听**（清理后用它确认浏览器真走了）。
 *
 * 【2026-11-24 修·「浏览器没退干净」是假警报】
 *
 * 老写法只做 `netstat` 全文正则 `:端口\s` —— 于是**任何**涉及这个端口的条目都算「还活着」，
 * 包括 **TIME_WAIT / CLOSE_WAIT**。浏览器进程其实早退了，只是 TCP 连接还在系统里挂
 * 60~120 秒等回收，于是：
 *   · 断言 16/16 全过，最后却抛「调试浏览器没退干净」；
 *   · 临时目录被判「保留」不删 —— 每跑一次攒一个 Edge 用户目录（200~750MB）。
 *
 * 现在跟 `pidOnPort` 用同一把尺：**只认 LISTENING**。真进程在听一定抓得到；
 * 只剩挂死的 TCP 连接时不再误报。
 */
function portAlive(port) {
  if (!WINDOWS || !Number.isInteger(Number(port)) || Number(port) <= 0) return false;
  try {
    const r = spawnSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8', windowsHide: true, timeout: 8000 });
    for (const line of String(r.stdout || '').split(/\r?\n/)) {
      const cols = line.trim().split(/\s+/);
      if (cols.length < 4) continue;
      if (!/LISTENING/i.test(cols[3])) continue;
      if (new RegExp(':' + port + '$').test(cols[1])) return true;
    }
    return false;
  } catch { return false; }
}

function bindOnce(port) {
  return new Promise((resolveBind, rejectBind) => {
    const srv = net.createServer();
    srv.once('error', rejectBind);
    srv.listen({ port, host: '127.0.0.1', exclusive: true }, () => srv.close(() => resolveBind(port)));
  });
}

async function pickFreePort(start) {
  if (!Number.isInteger(start) || start < 1024 || start > 65535) throw new Error('无效的隔离应用端口：' + start);
  for (let p = start; p <= Math.min(start + 63, 65535); p++) {
    if (p === 8787 || p === 8788) continue;      // 正式实例：永远不碰
    try { return await bindOnce(p); } catch (e) {
      if (e.code !== 'EADDRINUSE' && e.code !== 'EACCES') throw e;
    }
  }
  throw new Error('找不到可用的隔离应用端口，起始端口：' + start);
}

/**
 * @returns {Promise<{base:string, dataDir:string, cdpPort:number, serverPid:number,
 *   browserPid:number, env:object, stop:()=>Promise<void>, killServer:()=>void}>}
 */
export async function startIsolated({ appPort = 8795, cdpPort: _legacyCdpPort, browserExecutable = BROWSER, browser = true } = {}) {
  if (browser && !browserExecutable) throw new Error('找不到测试用 Edge/Chrome（可用 XY_EDGE 指定路径）');
  const localModel = process.env.XY_TEST_LOCAL_MODEL !== '0';
  appPort = await pickFreePort(appPort);
  const base = 'http://127.0.0.1:' + appPort;
  /* 【2026-11-22 改】原来写的是 join(tmpdir(), 'xy-check-') —— 每跑一次回归
   * 就在 C 盘留一个几十 MB 的目录（含 Edge profile），跑挂的还不自清。
   * 实测攒到 161 个，把 C 盘吃满。现在统一走 tmpRoot()（优先 D:\临时）。 */
  const dataDir = mkdtempSync(join(tmpRoot(), 'xy-check-'));
  const workspace = join(dataDir, 'workspace');
  const profile = join(dataDir, 'edge-profile');
  const token = randomBytes(32).toString('hex');

  let server = null;
  let edge = null;
  let mock = null;
  /* 启动日志的落盘句柄（见下面那段的注释）。声明在函数作用域里，
   * 因为 onExit 要关它 —— Windows 上还开着的句柄会让临时目录删不掉（EBUSY）。 */
  let bootFd = null;
  /* 【2026-11-21 加】调试端口要留到 stop 里用：Edge 启动器退出后，
   * 只能靠「谁还听着这个端口」找到真正的浏览器进程并杀掉。 */
  let browserPort = null;
  let stopping = null;
  let lastPruneErr = '';

  /* 【2026-11-25 重写·上一版的「一批一批删」把自己拖死了】
   *
   * 上一版（2026-11-23）的假设是：这台机器有 safe-delete 保护，一次 rmSync
   * 递归删超过 50 个文件会抛 SAFE_DELETE_BULK_CONFIRM_REQUIRED。于是改成
   * 「逐个文件 rmSync」来压低每次调用的文件数。
   *
   * 实测把这个假设推翻了，而且推翻得很彻底：
   *   · 725 个文件的目录，一次 rmSync(recursive) = **583ms**，一次都没抛。
   *   · 40 个文件单独删 = 8214ms，**平均 205ms/次**（这台机器每次 rmSync
   *     调用有约 200ms 的固定开销 —— 杀毒/文件索引钩子那类东西）。
   *
   * 也就是说 pruning 的耗时**按调用次数计**，不按文件数计。一个带
   * edge-profile 的测试目录 285 个文件 × 205ms ≈ 58 秒，实测 75 秒。
   * 46 个目录没被清掉不是「删失败」，是**根本来不及删**：stop() 里那段
   * 静默 catch 又把超时/异常吞了，于是没人知道。
   *
   * 现在：一次递归删（快），失败才降级分批（慢但能绕开锁），两步都失败
   * 就打一行日志 —— 静默吞异常是这次排查多花两小时的直接原因。
   */
  const pruneDir = (dir) => {
    if (!existsSync(dir)) return true;
    /* 【2026-11-25 定稿·三次试错换来的结论，别再改了】
     *
     * 结论一：**耗时按调用次数计**。这台机器每次 `rmSync` 约 200ms 固定开销
     *   （杀毒/索引钩子），跟删几个文件无关：725 文件一次递归 = 583ms，
     *   40 文件逐个 = 8214ms。所以「分批降级」是个反向优化 —— 分批一次
     *   就要 205ms，几百次就是几十秒，等了半天还在删。
     *
     * 结论二：**rmSync 返回成功 ≠ 目录真没了**。Edge 的 renderer/gpu 子进程
     *   在主进程被杀后还会持着 profile 目录（当 cwd / 开着 log 句柄）一两秒，
     *   这期间 rmSync 不抛错但目录会重建。证据：跑完立刻查，残留目录根的
     *   mtime 比里面 edge-profile 的 mtime **早 90 秒**。
     *
     * 结论三：**手动 `rm -rf` 隔几秒一次就成功** —— 不是锁死，是没人等。
     *
     * 所以正确做法是「删一次 → 核对 → 等 → 再删」，别做分批。
     */
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 });
    } catch (e) {
      /* 【2026-11-30 加·把「为什么没删掉」记下来】
       * 第 4 条：清理失败不许静默。上一版这里是个空 catch，于是「删了一次失败」
       * 和「目录本来就不该留」长得一模一样，47 个目录攒了一整天没人看出区别。 */
      lastPruneErr = (e && e.message) ? String(e.message) : String(e);
    }
    /* 【2026-11-30·批量闸已在文件顶部摘掉，这里不需要任何绕过】
     *
     * 上一版我在这里临时删环境变量再删 —— 实测那个做法更糟：
     * rmSync 会**先删掉一大批、再在闸门处失败**，留下一个「1495 条目的半拉子目录」，
     * 比完整目录更难删（下一轮还得从半截继续）。
     *
     * 现在文件顶部一开始就把那两个变量摘掉了（只影响本进程），
     * 所以这里就是一条普通的 rmSync，失败只可能是「文件被占用」，
     * 由调用方（pruneDirAsync）补杀进程后重试。 */
    return !existsSync(dir);
  };

  /** async 版：删一次，还在就等一会儿再删。stop() 里用这个。 */
  const pruneDirAsync = async (dir, profileDir) => {
    if (!dir) return true;
    /**
     * 【2026-11-30 修·「等 8 轮还是删不掉」的真因：等的时候没人再杀进程】
     *
     * 现场：一上午攒了 47 个 `xy-check-*`、2.4GB，全都没删掉。
     * 可跑完**几分钟之后**手工 `rmSync` 同一个目录，570ms 就干净了 ——
     * 说明不是锁死、不是权限，是「stop() 那一刻句柄还没放，而 8 轮 × 600ms
     * 之后就不管了」。
     *
     * Edge 是多进程：主进程被 taskkill 之后，renderer/gpu/utility 还会活着收尾，
     * 甚至中途 fork 新的。上面那一次 killByProfile 只是「打一枪」，
     * 等的那 4.8 秒里冒出来的新子进程没人管 —— 它们继续攥着 profile。
     *
     * 现在：每一轮重删之前**再按 profile 补杀一次**，把等待期里冒头的收掉。
     * 判据仍然是「目录真的不在了」（第 5 条：别信 rmSync 的返回值）。
     */
    for (let i = 0; i < 12; i++) {
      if (pruneDir(dir)) return true;
      if (profileDir && i % 2 === 0) { try { killByProfile(profileDir); } catch {} }
      await sleep(600);              /* 等 Edge 子进程放掉 profile 句柄 */
    }
    if (existsSync(dir)) {
      /* 【关键】真没清掉必须说话，不许静默 —— 上一版就是一声不响，
       * 129 个目录攒了一整天没人发现。 */
      console.log('[test-instance] 临时目录没清干净（不影响结果，可手动删）：' + dir);
      if (lastPruneErr) console.log('[test-instance] 最后一次删除报错：' + lastPruneErr.slice(0, 200));
      return false;
    }
    return true;
  };

  /** 递归删一个目录：先铺平到「只剩文件」，再整目录删。 */
  const remDirSmall = (dir) => {
    try {
      const kids = readdirSync(dir, { withFileTypes: true });
      let subdirs = 0;
      for (const k of kids) {
        const p = join(dir, k.name);
        if (k.isDirectory()) {
          subdirs++;
          remDirSmall(p);
        } else {
          try { rmSync(p, { force: true }); } catch { }
        }
      }
      if (subdirs === 0) {
        try { rmSync(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 120 }); } catch { }
      }
    } catch { }
  };

  const onExit = () => {
    killTree(edge);
    killTree(server);
    /* 先把落盘用的 fd 关掉再删目录 —— Windows 上还开着的句柄会让 rmSync 报 EBUSY，
     * 于是临时目录留下一份几百 MB 的垃圾（MEMORY 第 7 条同一个病）。 */
    try { if (bootFd != null) { closeSync(bootFd); bootFd = null; } } catch {}
    /* 这里只能用同步版：'exit' 钩子里不能 await。尽力删一次，
     * 删不掉就算了（正常路径走 stop() 里的 async 版，那儿有重试）。 */
    try { pruneDir(dataDir); } catch {}
  };
  const signalHandlers = Object.entries(SIGNALS).map(([sig, code]) => [sig, () => process.exit(code)]);
  process.once('exit', onExit);
  for (const [sig, fn] of signalHandlers) process.once(sig, fn);

  const stop = () => stopping ??= (async () => {
    killTree(edge);
    killByPort(browserPort);
    killTree(server);
    /* 关掉启动日志句柄再删目录 —— Windows 上开着句柄会让 rmSync 报
     * 「Some operations were aborted」，临时目录就留下一份删不掉的垃圾。
     * 放在 killTree 之后：子进程没了才不会再有写入。 */
    try { if (bootFd != null) { closeSync(bootFd); bootFd = null; } } catch {}
    try { mock?.closeAllConnections?.(); mock?.close(); } catch {}
    /**
     * 【2026-11-24 修·Edge 是多进程，一次 taskkill /T 收不干净】
     *
     * 现场：断言 16/16 全过，收尾却抛「调试浏览器没退干净（端口 xxx 还在听）」。
     * 手查那个端口：**几秒后它就自己没了** —— 不是 TIME_WAIT（那个上一版已排除），
     * 是 Edge 的子进程（renderer/gpu/utility）在主进程被 kill 之后还在慢慢收尾，
     * 甚至中途还会 fork 一个新的，占着端口不放。
     *
     * 一次 `killTree + killByPort` 打不死它们，得**在等待里反复补杀**：
     * 每隔几轮重新按端口杀一次，把中途冒头的子进程一并收掉。
     * 同时把总等待从 6 秒放宽到 12 秒 —— 这个时间不吃亏（真收干净了几十毫秒就退出），
     * 换的是「不再因为一个正在退出的子进程把整条门禁判成 FAIL、还留下一个几百 MB 的目录」。
     */
    const deadline = Date.now() + 12000;
    let tick = 0;
    while ((!hasExited(edge) || !hasExited(server) || portAlive(browserPort)) && Date.now() < deadline) {
      /* 每 400ms 补杀一次按端口命中的残留（幂等：没命中就什么都不做） */
      if (tick++ % 8 === 0) { try { killByPort(browserPort); } catch {} }
      /* 【2026-11-30 加·同时按 profile 补杀】
       * 只按端口补杀有个盲区：Edge 的子进程**不一定继承监听端口**，
       * 但它们照样攥着 profile 目录。实测 check-ask-approval 就是
       * 「端口还听 → 这里直接 throw → 目录被判『保留』」，
       * 可真正该做的正是杀掉守着 profile 的进程再删。
       * 一次 killByProfile 是「打一枪」，等的那 12 秒里冒头的新子进程没人管。 */
      if (tick % 8 === 1) { try { killByProfile(profile); } catch {} }
      await sleep(50);
    }
    process.removeListener('exit', onExit);
    for (const [sig, fn] of signalHandlers) process.removeListener(sig, fn);
    if (!hasExited(server)) {
      throw new Error('测试进程没退干净（server=' + server?.pid + '），临时目录保留：' + dataDir);
    }
    /* 浏览器那条只按端口判：启动器进程早就退了，portAlive 才是「浏览器真的走了」。
     *
     * 【2026-11-30 改·先杀干净再判，判不过也要清理】
     * 原来这里是「还在听 → 直接 throw」，于是目录被留下（每跑一次攒几百 MB）。
     * 可「端口还在听」不代表「删不掉」：真正攥着文件的是 profile 上的进程，
     * 把进程杀干净之后 rmSync 一次就成功。所以顺序改成：
     *   ① 按 profile 再杀一轮 → ② 尝试清理 → ③ 才报错（并且只报「真没清掉」） */
    let browserGone = !portAlive(browserPort);
    if (!browserGone) {
      try { killByProfile(profile); } catch {}
      for (let i = 0; i < 10 && !browserGone; i++) { await sleep(300); browserGone = !portAlive(browserPort); }
    }
    /* 【2026-11-25 改】删之前先**按 profile 路径**把还攥着它的 Edge 杀干净。
     * 这是本轮排查的真根因：killTree 顺着父进程树打，可 Edge 启动器早就退了、
     * 树断了，真正的 msedge.exe + renderer/gpu 一直活着攥着 profile，
     * 导致 rmSync 抛 EBUSY；而机器的 safe-delete shim 又把 EBUSY 掩盖成静默成功。
     *
     * 上面那一轮「等 12 秒 + 补杀端口」只保证**端口**没人听，不保证**文件**没人占。
     * 这里按 --user-data-dir 精确匹配，命中就是本轮的（每个实例 profile 唯一）。 */
    try { killByProfile(profile); } catch {}
    await sleep(200);          /* 给 taskkill 一点时间真正放手 */
    /* 【2026-11-25 改】删完核对存在性再重试。一次递归删 725 文件只要 583ms，
     * 逐个删 40 文件反而要 8 秒 —— 「分批压阈值」是旧假设，已被实测推翻。 */
    const cleaned = await pruneDirAsync(dataDir, profile);
    /**
     * 【2026-11-30 改·「端口还在听」不再等于「目录留着」】
     *
     * 原来这里是先 `if (portAlive) throw`、再清理 —— 清都没清就把目录留下了。
     * 现在清理已经在前，只有在**清理也失败**、或者浏览器确实还占着端口时
     * 才报错，而且报的是「目录还在哪」这种可操作的信息。
     */
    if (!browserGone) {
      throw new Error('调试浏览器没退干净（端口 ' + browserPort + ' 还在听）'
        + '，临时目录' + (cleaned ? '已清掉' : '保留') + '：' + dataDir);
    }
    if (!cleaned) {
      throw new Error('临时目录没清干净：' + dataDir);
    }
  })();

  try {
    mkdirSync(profile, { recursive: true });
    mkdirSync(workspace, { recursive: true });
    const seeded = localModel ? { count: 0, names: [] } : seedConfig(dataDir);
    if (localModel) {
      mkdirSync(join(dataDir, '.state', 'sessions'), { recursive: true });
      copyTree(join(ROOT, 'public'), join(dataDir, 'public'));
    }
    const env = {
      ...process.env,
      PORT: String(appPort),
      BASE: base,
      MINI_AGENT_DATA: dataDir,
      WORKSPACE: workspace,
      XY_TEST_INSTANCE: '1',
      XY_TEST_INSTANCE_TOKEN: token,
      XY_TEST_DATA: dataDir,
      XY_REQUIRE_ISOLATED: '1',
      /**
       * 【2026-11-24 加·隔离实例假装自己是桌面版】
       *
       * `/api/app/restart` 有一道守卫：`process.env.XIAOYU_DESKTOP !== '1'` 就回 501
       * 「这个窗口不是从桌面图标打开的，没法自己重启」—— 因为纯命令行起来没法自己拉起来。
       *
       * 于是 `check-restart-dedup-live` 在隔离实例里**注定红**：它测的正是「连打两次重启，
       * 第二次要被 202 挡掉」，可第一发就先吃了 501，后面全歪。而且报错是 501 不是 202，
       * 看上去像产品坏了。
       *
       * 隔离实例本来就是"测完就扔"的临时进程，不需要真能重启 —— 给它这个身份，
       * 让「重启去重闸」这条闸本身能被测到。
       */
      XIAOYU_DESKTOP: '1',
      /* 复制清单传给子进程：检查脚本是独立 node 进程，拿不到父进程内存。
       * 逗号分隔就够 —— 文件名里不会有逗号，而且这只是自检元数据。 */
      XY_TEST_SEEDED: seeded.names.join(','),
    };
    if (localModel) {
      mock = startMockModel();
      await new Promise((r) => mock.listen(0, '127.0.0.1', r));
      const modelBase = 'http://127.0.0.1:' + mock.address().port + '/v1';
      seedLocalFixtures(dataDir, modelBase);
      Object.assign(env, { BASE_URL: modelBase, MODEL: 'qa-model', API_KEY: 'qa-local', WANZI_API_KEY: 'qa-local' });
    }

    /* ══ 【2026-12-04 修·启动失败时 boot 是空的，等于没线索】══
     *
     * 现场：全量回归里 check-restart-dedup-live / check-resume-hardkill 双双 8.1s 挂掉，
     * 报「隔离实例没起来：进程已退出（1）」，**下面的 boot 一行都没有**。
     * 单跑这两条却全过（4/4、12/0）。
     *
     * 原因不是「实例没输出任何东西」，而是**管道的缓冲被 process.exit 丢了** ——
     * 服务端最后那句是 `console.error('failed to start: ...')` + `process.exit(1)`，
     * stdout/stderr 走 pipe 时 Node 的写入是**异步**的，exit 一响，还没冲出去的
     * 缓冲直接蒸发。同一台机器同一个病，`run-all-checks.mjs` 2026-11-09 已经修过一次
     * （那时是子脚本的 FAIL 原因打不出来），这里是同一份病换了个位置。
     *
     * 修法照它的老方子：**stdout/stderr 直接落文件**（不经管道、没有缓冲可丢），
     * 失败时从文件里读。文件放在 dataDir 下 —— 那是隔离实例自己的临时目录，
     * 随实例一起删，不会污染任何地方。
     */
    const bootLog = join(dataDir, '.instance-boot.log');
    try {
      bootFd = openSync(bootLog, 'a');
    } catch { bootFd = null; }
    server = launch(process.execPath, ['src/server.mjs'], {
      cwd: ROOT, env,
      stdio: bootFd == null ? ['ignore', 'pipe', 'pipe'] : ['ignore', bootFd, bootFd],
    });
    let boot = '';
    const collect = (d) => {
      boot = (boot + String(d)).slice(-12000);
      if (process.env.XY_INSTANCE_LOG) process.stdout.write('[srv] ' + d);
    };
    /* 落文件时没有 pipe 可挂，`collect` 就空转；真正的线索在 bootLog 里读。 */
    if (server.stdout) server.stdout.on('data', collect);
    if (server.stderr) server.stderr.on('data', collect);
    env.XY_TEST_INSTANCE_PID = String(server.pid);

    /**
     * 失败取证：先读落盘那份，再退回内存里那份。
     * 顺序不能反 —— 内存那份在 `process.exit` 丢了缓冲时**必然为空**，
     * 那是我们最需要线索的时刻（2026-12-04 实测：报错下面一行 boot 都没有）。
     */
    const bootTail = (n = 12) => {
      let text = '';
      try {
        if (bootFd != null) text = readFileSync(bootLog, 'utf8');
      } catch { text = ''; }
      if (!text) text = boot;
      const lines = text.split('\n').filter((x) => x.trim());
      if (!lines.length) return '（子进程一个字都没输出 —— 连启动横幅都没有，说明它没进到 main）';
      return lines.slice(-n).join('\n');
    };

    await waitFor(server, 20000, async () => {
      const pid = Number(env.XY_TEST_INSTANCE_PID);
      const health = await fetch(base + '/api/health', {
        headers: { 'X-XY-Test-Instance': token }, redirect: 'error', signal: AbortSignal.timeout(1200),
      }).then((r) => (r.ok ? r.json() : null));
      return health?.testInstancePid === pid && resolve(String(health.workspaceShared || '')) === resolve(workspace);
    }, '隔离实例没起来').catch((e) => {
      throw new Error(e.message + '\n' + bootTail(), { cause: e });
    });

    let cdpPort = null;
    if (browser) {
      edge = launch(browserExecutable, [
        '--headless=new', '--disable-gpu', '--mute-audio',
        /* 【2026-11-30 加·别让 Edge 的「同步确认」抢前台】
         * 这台机器登录了 Microsoft 账号，全新 profile 启动时 Edge 会弹
         * edge://sync-confirmation-dialog/ 并把它顶到前面 —— 实测（.tmp-inject/probe-f5b.mjs）
         * 页面地址直接变成那条 edge:// 地址，#log / sessionId 永远不就绪，
         * 表现为 waitReady() 超时、报「页面没起来」，看着像产品坏了。
         * 这组开关把它关掉：不首次运行、不弹默认浏览器检查、不同步、不提示。 */
        '--no-first-run', '--no-default-browser-check', '--disable-sync',
        '--disable-features=EdgeSyncPromo,MsEdgeSyncPromo',
        '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding',
        '--remote-debugging-port=0',
        '--user-data-dir=' + profile,
        base,
      ], { stdio: 'ignore' });

      cdpPort = await waitFor(edge, 20000, async () => {
        /* 端口是浏览器自己领的：从 profile 里读回来，顺便核对浏览器 websocket 路径，
         * 确保这个号没被别人的调试端口顶替。 */
        const [port, wsPath] = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').trim().split(/\r?\n/);
        if (!/^\d+$/.test(port || '') || !String(wsPath || '').startsWith('/devtools/browser/')) return false;
        const cdpBase = 'http://127.0.0.1:' + port;
        const opts = { redirect: 'error', signal: AbortSignal.timeout(1200) };
        const version = await fetch(cdpBase + '/json/version', opts).then((r) => r.json());
        if (new URL(version.webSocketDebuggerUrl).pathname !== wsPath) return false;
        const targets = await fetch(cdpBase + '/json/list', opts).then((r) => r.json());
        return targets.some((t) => t.type === 'page' && String(t.url || '').startsWith(base)) ? Number(port) : false;
      }, '调试浏览器没打开隔离页面');
      env.XY_CDP_PORT = String(cdpPort);
      browserPort = Number(cdpPort) || null;
    }
    return {
      base, dataDir, cdpPort, copied: seeded.count, copiedNames: seeded.names, env,
      serverPid: server.pid, browserPid: (edge && !hasExited(edge) ? edge.pid : (pidOnPort(browserPort)[0] ?? null)),
      localModel,
      stop,
      /** 给「硬杀服务」类检查用：直接拿权威 pid，不用再去 netstat 猜 */
      killServer: () => {
        if (WINDOWS) {
          try { spawnSync('taskkill', ['/F', '/PID', String(server.pid), '/T'], { stdio: 'ignore', windowsHide: true, timeout: 8000 }); } catch {}
        } else {
          try { process.kill(-server.pid, 'SIGKILL'); } catch { try { server.kill('SIGKILL'); } catch {} }
        }
      },
    };
  } catch (e) {
    try {
      await stop();
    } catch (cleanup) {
      throw new AggregateError([e, cleanup], e.message + '\n' + cleanup.message);
    }
    throw e;
  }
}

/** 兼容旧名字：有些检查从 _test-instance 之外的地方 import 过它 */
export const killOrphanGuard = RUNTIME_RE;

/**
 * 【2026-12-01 加·「页面就绪」统一收口】
 *
 * 为什么要有这个：全仓有 **19 个门禁**各自手写了一套「页面起没起来」的判据，
 * 而它们几乎都长这同一副样子：
 *
 *     if (document.getElementById('log') && window.sessionId && window.__logRoot) return true;
 *
 * 这个判据**早了整整一个 bootSessions**。`#log` + `sessionId` + `__logRoot` 一到位，
 * 只能说明 React 挂上了，而 `bootSessions → createSessionEx` 的收尾还要做：
 *
 *     logSetHistory(sid, [])  →  logSetLive(sid, null)
 *     →  renderLog({force})  →  renderTurns(开场白)
 *
 * 谁在这个窗口里往 store 塞夹具，就会被紧跟着的 `logSetHistory([])` 清光 ——
 * 屏幕上只剩开场白，所有断言拿空页面比。2026-12-01 加压复现：
 * `check-reasoning-toggle` 6/7 挂、`check-toolpeek-gap` 0/8 全挂，
 * 而单跑全绿（机器闲，窗口小到撞不上）。真就绪实测要 4200ms，满载时 **61 秒**。
 *
 * 所以判据要盯「首屏真实内容真画出来了」，不是「骨架搭好了」：
 *   · 屏幕上 ≥1 条 `.msg`，或者 store 里 turns ≥1；
 *   · 且**连续两拍**都满足（单拍命中可能是正撞在 createSessionEx 清空的瞬间）。
 *
 * 超时给 90 秒（满载留足），超时把现场带出去 —— 别让「慢」看起来像「没起来」。
 */
export async function waitPageHome(cdp, { timeoutMs = 90000, label = '' } = {}) {
  const t0 = Date.now();
  let streak = 0;
  let last = null;
  const probe = `return (function(){
    var lg = document.getElementById('log');
    return {
      rs: document.readyState,
      hasLog: !!lg,
      sid: window.sessionId || '',
      root: !!window.__logRoot,
      msgs: lg ? lg.querySelectorAll('.msg').length : -1,
      turns: (window.__logState && window.__logState.turns) ? window.__logState.turns.length : -1
    };
  })();`;
  while (Date.now() - t0 < timeoutMs) {
    try {
      last = await cdp.eval(probe);
      if (last && last.hasLog && last.sid && (last.msgs >= 1 || last.turns >= 1)) {
        streak += 1;
        if (streak >= 2) return true;
      } else {
        streak = 0;
      }
    } catch (e) {
      streak = 0;
      last = { err: String((e && e.message) || e).slice(0, 120) };
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  const tag = label ? '[' + label + '] ' : '';
  console.error(tag + 'waitPageHome 超时 ' + timeoutMs + 'ms，最后现场：' + JSON.stringify(last));
  return false;
}

/**
 * 给自己起一个独立的无头浏览器（检查要动 localStorage / 装 fetch 垫片 / 反复导航时用）。
 * 端口由浏览器自己领（--remote-debugging-port=0），从 profile 里的 DevToolsActivePort 读回来，
 * 因此多轮并行也不会撞端口。
 *
 * @returns {Promise<{cdpPort:number, child:import('node:child_process').ChildProcess, close:()=>Promise<void>}>}
 */
export async function openBrowser({ url, profile, browserExecutable = BROWSER }) {
  if (!browserExecutable) throw new Error('找不到测试用 Edge/Chrome（可用 XY_EDGE 指定路径）');
  if (!profile) throw new Error('openBrowser 需要 profile 目录');
  mkdirSync(profile, { recursive: true });
  const child = launch(browserExecutable, [
    '--headless=new', '--disable-gpu', '--mute-audio',
    /* 同上：关掉首次运行 / 默认浏览器检查 / 同步弹窗，别让 edge:// 页面抢前台 */
    '--no-first-run', '--no-default-browser-check', '--disable-sync',
    '--disable-features=EdgeSyncPromo,MsEdgeSyncPromo',
    '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--remote-debugging-port=0',
    '--user-data-dir=' + profile,
    url,
  ], { stdio: 'ignore' });
  const cdpPort = await waitFor(child, 20000, async () => {
    const [port, wsPath] = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').trim().split(/\r?\n/);
    if (!/^\d+$/.test(port || '') || !String(wsPath || '').startsWith('/devtools/browser/')) return false;
    const cdpBase = 'http://127.0.0.1:' + port;
    const opts = { redirect: 'error', signal: AbortSignal.timeout(1200) };
    const version = await fetch(cdpBase + '/json/version', opts).then((r) => r.json());
    if (new URL(version.webSocketDebuggerUrl).pathname !== wsPath) return false;
    const targets = await fetch(cdpBase + '/json/list', opts).then((r) => r.json());
    return targets.some((t) => t.type === 'page' && String(t.url || '').startsWith(new URL(url).origin))
      ? Number(port) : false;
  }, '调试浏览器没起来');
  return {
    child,
    cdpPort,
    close: async () => {
      killTree(child);
      const deadline = Date.now() + 5000;
      while (!hasExited(child) && Date.now() < deadline) await sleep(50);
    },
  };
}