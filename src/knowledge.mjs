/**
 * 知识库（2026-11-12 主人钦点）。
 *
 * 【要解决什么】
 * 小鱼Agent 从零到现在踩了太多坑——作用域抓错、双账本打架、乐观气泡错位、
 * 看门狗误杀……这些教训都散落在代码注释和当天的日志里，新会话（或新机器上的
 * 朋友）从零开始干活的活，等于把这些坑重新踩一遍。
 *
 * 知识库就是把这些「弯路」固化成一张张「知识卡」：像岁月史书一样全局共享，
 * 供所有会话的智能体浏览学习；界面上是一座书架，每张卡是一本「书」。
 *
 * 存储：.state/knowledge/cards.json（一张卡一条记录，v1 结构）。
 * 首次初始化时把内置的「踩坑经验」默认卡写进去（可编辑可删除，就是普通卡）。
 *
 * 所有写盘 try/catch 吞掉（跟 resume.mjs 同一规矩：不能拖垮正常对话）。
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { config } from './config.mjs';

const DIR = join(config.dataDir, '.state', 'knowledge');
const FILE = join(DIR, 'cards.json');

/** 卡结构：{ id, title, author, content, tags, createdAt, updatedAt } */
const SCHEMA_VERSION = 1;

/**
 * 内置默认知识卡：重头做小鱼Agent 会绕大弯路的坑，一条条实测过。
 * 只在 cards.json 还不存在时写入一次；写进去之后它们就是普通卡，
 * 主人改了删了都随他，代码不会再「恢复出厂」（知识库不是设置页）。
 *
 * 【2026-11-27 改·署名不再用第三位角色的名字】
 * 原来 8 张卡的 `author` 都写死成那个角色的名字。主人要求发布物里不许出现
 * 关于她的任何内容，而这些卡会在新机器第一次启动时写进 cards.json，
 * `digestForAgent()` 还会把「作者：xxx」拼进给模型看的目录 —— 等于每台新机器
 * 第一次翻知识库就看见那个名字。现在统一署成产品名。
 */
const DEFAULT_CARDS = [
  {
    id: 'kb-seed-001',
    title: '小鱼Agent 架构速览（新会话先读这张）',
    author: '小鱼Agent',
    tags: ['架构', '必读'],
    content: [
      '小鱼Agent 是 Electron 桌面应用：electron/main.cjs 是主进程（窗口/托盘/重启），src/server.mjs 是内嵌服务（8788 端口，路由+轮次+直播），src/agent.mjs 是智能体循环（取信箱→调模型→执行工具），src/tools.mjs 是工具注册表，src-ui/ 是 React 前端（构建产物 public/ui/log.bundle.js），旧 DOM 路径在 public/index.html 内联脚本里（两套并存）。',
      '',
      '关键目录：会话存 <数据根>/.state/sessions/*.json（一条消息一 at 时间戳）；诊断日志 .state/diag.log（排查问题的第一站）；运行实例的数据根在打包态按平台取（Windows 是 %APPDATA%\\小鱼Agent\\data\\，macOS 是 ~/Library/Application Support/小鱼Agent/data\\），开发态源码在仓库根目录。',
      '',
      '改前端要 npm run build:ui 重打 bundle；改 src/ 要 npm run sync 同步到运行实例并重启才生效。改完必须跑 scripts/check-*.mjs 站岗（每个修复都配了站岗，红=回归）。',
    ].join('\n'),
  },
  {
    id: 'kb-seed-002',
    title: '排查问题的标准套路（先看 diag.log 时间线）',
    author: '小鱼Agent',
    tags: ['排查', '必读'],
    content: [
      '查任何「她停了/没回/渲染怪/改不了删不了」的问题，第一步先翻 .state/diag.log 的完整时间线——502、自动接回、重启、插话（interject-steered）、额度（retry-budget-reset / stuck-retry-give-up）这些关键事件全在里面，按时间定位到出事那一刻再去看代码。',
      '',
      '第二条铁律：找问题不许猜，必须真看日志/真读文件再下结论。上来就读源码从零挖是最慢的路。',
      '',
      '第三条：诊断「前端没渲染」时先分清三套账——会话历史（.state/sessions，服务端真相）、直播缓存（liveLogs 的 events+items，本轮实时）、前端清单（照 items 画）。events 在涨 items 不动=渲染断了；历史有屏幕没有=补拉没触发。',
    ].join('\n'),
  },
  {
    id: 'kb-seed-003',
    title: '直播缓存账规矩（必须走 appendLiveCache 一套）',
    author: '小鱼Agent',
    tags: ['架构', '踩坑'],
    content: [
      'server.mjs 里凡是「往 live 缓存写事件」的路径必须走同一个函数 appendLiveCache（合并/seq+rev 游标/items 清单/封顶 notice/压薄全在里面）。主轮、排队轮（startQueuedTurn）、续跑轮（resumeInterruptedTurn）三处 send 都用它。',
      '',
      '新增 send/写缓存路径的做法：①只调 appendLiveCache，禁止再手写 live.events.push——只写 events 不写 items 的话，前端照 items 画，接续轮说什么屏幕都看不见；②禁止「每处各写一份」——一处改了别处漏，两边账永远对不齐。',
      '',
      '乐观气泡（pushPendingUser）的孤儿账有两规矩——同文落盘就收、≥2 条别的 user 未对账也收。谁动这套规矩先跑 check-tool-start-pair 和 check-live-items-parity。',
    ].join('\n'),
  },
  {
    id: 'kb-seed-004',
    title: '并行会话协作规矩（提交前必核对）',
    author: '小鱼Agent',
    tags: ['协作', '踩坑'],
    content: [
      '小鱼主会话和小鲸鱼会话可能同时在改同一个仓库。规矩：',
      '',
      '①改重要默认值必须在站岗里加断言钉死——谁改回去回归直接红，不靠自觉；',
      '②提交前 git status/diff 逐文件核对归属，只 add 自己的文件；',
      '③发现别人改了同一文件先看时间戳，文件安静（5 次采样无变化）再动手；',
      '④别人 add -A 把你的工作区改动一起提交了，用 git show 逐项核对内容无损即可，不用回滚；核对出损了才要补提交。',
    ].join('\n'),
  },
  {
    id: 'kb-seed-005',
    title: '上下文压缩与消息定位（时间戳不会漂）',
    author: '小鱼Agent',
    tags: ['架构', '踩坑'],
    content: [
      '上下文压缩折叠会把会话 messages 数组折短，**数组下标会漂、时间戳（at/_at）不会**。改/删消息一律按 msgAt 定位（locateByMsgAt：at+_at ±2ms 容差，同毫秒取离提示下标近的），带 msgAt 对不上直接报「收进摘要」，绝不退回旧下标——旧下标指向的早就是别的消息，改了就是改错人。',
      '',
      '历史里 _sysNote=true 的消息是程序递的背景（重启提示/团队汇报），不算「主人说的话」：lastUserLine 要跳过它（否则续跑提示套娃），插话额度重置也不认它。',
    ].join('\n'),
  },
  {
    id: 'kb-seed-006',
    title: '续跑机制（resume.json 的账怎么记怎么清）',
    author: '小鱼Agent',
    tags: ['架构', '机制'],
    content: [
      'resume.json（v2 结构，items 数组）记录「断在半路的轮」。记账点：每条轮路径**开局**就 markInterrupted（autoResume:true，taskLine=主人原话）；清账点：正常跑完/主人点停止（ac.abort reason=stop）→ dropInterrupted；quit/handoff 不清（退出路径会覆盖记更全的账）——硬杀/崩溃残留的账就是开机要自动续的那轮。',
      '',
      '续跑执行 resumeInterruptedTurn：peek 不删（闸门没过不能把机会删了），真跑完才 dropInterrupted。开机 boot-resume-go → resume-enter → resume-go:intent。看门狗与重复守卫已于 1.1.111 整道拆除（看门狗误杀长思考、repeat-guard 误拦正常轮询成「操作额度用光」，判空转的标准不可靠），真实故障由 llm 层超时+错误接回兜底（STUCK_RETRY_MAX=10，give-up 落系统提示，主人亲自发消息清账重置额度），单工具 30 分钟与整轮 3 小时时间闸保留。',
      '',
      '注意：重启测续跑要等 resume-done 日志出现才算跑完（LLM 调用中会话文件几分钟不落盘是正常的，别误判「静默失败」）。',
    ].join('\n'),
  },
  {
    id: 'kb-seed-007',
    title: '插话/发送缓冲/信箱递话三套通道',
    author: '小鱼Agent',
    tags: ['机制'],
    content: [
      '主人的消息三条通道：①她没在跑→/api/chat 开新轮；②她在跑→/api/interject→steer 进 inbox steps 槽，agent 循环下一步取走织入（不打断手头的活）；③发送缓冲（功能页 sendBuffer 卡）→ 前端缓冲窗攒一批，到点 extraMessages 一次性发（窗内不算插话），到点她还在跑就整包合成一条走插话。',
      '',
      '会话间递话（ask_peer）：信落 peer.mjs 信箱 + deliverMailNow 即时递送——在跑→steer 带 _sysNote（仅AI可见系统提示，不打主人署名）+直播 notice 条；没在跑→wakePeer 叫醒。_sysNote=true 的消息 agent 落成 context+_sysNote。',
      '',
      '前端分派：回车=直接发（busy 则 interject）；【发送】按钮=sendBuffered 缓冲窗；金框 queueFromInput 待发送机制已死（调用方清零）。',
    ].join('\n'),
  },
  {
    id: 'kb-seed-008',
    title: 'Windows 打包/重启的坑（explorer 委托启动）',
    author: '小鱼Agent',
    tags: ['运维', '踩坑'],
    content: [
      '①直接 Start-Process 启动 小鱼Agent.exe 会闪退（ExitCode=0），要用 explorer.exe 委托启动（模拟双击）。',
      '',
      '②杀进程用 taskkill /PID <主进程> /T /F（Electron 进程树，只杀主进程留一堆子进程）。',
      '',
      '③mac 打包（npm run pack:mac）在 Windows 上打不出来——electron-builder 硬性限制「Build for macOS is supported only on macOS」，连 zip 都拦。朋友要用 mac 版只能 clone 源码 npm start。',
      '',
      '④npm run sync 只同步代码到运行实例；真正发版要 npm run pack:exe 重打 asar。',
      '',
      '⑤e2e/隔离实例用 scripts/_test-instance.mjs（自带 BASE 隔离+XY_REQUIRE_ISOLATED 双保险，防测试污染主人真身会话）。重启服务前查会话空闲（90 秒以上才动手），掐了干一半的活就是事故。',
    ].join('\n'),
  },
  /* 【2026-12-29 主人钦点·小鱼自身自查书】查小鱼Agent自身（代码/配置/日志/构建在哪）
   * 先翻这几章，照章路径进文件——不许满盘搜、不许说「没有这份资料」。
   * 章节用标签「自查书」统一，knowledge_browse(query="自查书") 一次列全目录。
   * 只在 cards.json 不存在时写一次（同 DEFAULT_CARDS 老规矩），写进去后是普通卡可改可删。 */
  {
    id: 'kb-selfbook-000',
    title: '自查书 · 目录（先读这张，按标题进对应章节）',
    author: '小鱼Agent',
    tags: ['自查书', '目录', '必读'],
    content: [
      '查小鱼Agent自身先读这章目录，再按问题进对应章节精读（knowledge_read 带 id）。章节 id 与标题：',
      '',
      '· kb-selfbook-001 应用结构与启动：仓库布局、electron/main.cjs 与 src/server.mjs 谁管什么、端口怎么定。',
      '· kb-selfbook-002 数据目录与会话存储：config.dataDir 怎么算、会话/记忆/知识卡/信箱各落在哪。',
      '· kb-selfbook-003 提示词与人设组装：persona.mjs 各段拼装顺序、硬预算字数、改提示词先量余量。',
      '· kb-selfbook-004 工具注册与可见面：tools.mjs 注册表、存根化、expand_tools、功能开关三道门。',
      '· kb-selfbook-005 MCP 配置与接入：.state/mcp.json 怎么写、命令白名单、并行即时登记、状态看哪。',
      '· kb-selfbook-006 记忆/知识/史书分工：会话记忆本、知识卡、手路、岁月史书各管什么、别写错本。',
      '· kb-selfbook-007 上下文压缩：compact-core/compress 两层、当前轮硬底线、llm 溢出救援入口。',
      '· kb-selfbook-008 更新机制：桌面 quickCheck 与手机 Updater、渠道速度记忆、右下角角标来源。',
      '· kb-selfbook-009 桌面构建与 sync-live：build:ui、sync-live、打包输出目录、验包怎么验。',
      '· kb-selfbook-010 手机版代码与构建：Gradle 缓存路径、JDK、assembleRelease、APK 落盘坑。',
      '· kb-selfbook-011 日志体系与排查套路：diag.log/boot.log/console.log[MCP]/fix-tickets 各看什么。',
      '· kb-selfbook-012 故障定位表：症状→先查哪个文件/日志→关键函数名，一表查完别绕圈。',
      '',
      '检索：knowledge_browse(query="自查书") 列全目录；或搜具体词（MCP、压缩、更新）直达章节。',
    ].join('\n'),
  },
  {
    id: 'kb-selfbook-001',
    title: '自查书 · 第一章 应用结构与启动',
    author: '小鱼Agent',
    tags: ['自查书', '架构'],
    content: [
      '仓库根 D:\\小鱼Agent。启动链：electron/main.cjs（窗口/托盘/重启/单实例锁）→ 拉起内嵌服务 src/server.mjs（startServer，端口默认 8788，actual 写 port.txt 与环境变量 XIAOYU_PORT）→ src/agent.mjs 是智能体循环（取信箱→调模型→执行工具→落盘）。',
      '',
      '关键文件地图：',
      '· electron/main.cjs —— 桌面壳：窗口、托盘、自动更新弹窗自增 updSeq、快速版本检查入口 quickVersionCheck。',
      '· src/server.mjs —— 服务与路由（超大单文件，两万行级）：会话存储、直播缓存 appendLiveCache、MCP 启动段、报错工单投递 deliverFixTickets/flushFixTickets、QQ 通道。',
      '· src/agent.mjs —— 轮循环：每圈 stripImages→sweepDeadPointers→planTurnCompact→slim→compressHistory；收尾「声称已发但 outbox 空」军规纠正。',
      '· src/llm.mjs —— 模型调用与 wireMessages；上下文溢出时 buildRescueNote→compressHistory 救援重发。',
      '· src/tools.mjs —— 工具注册表与出口（registerExternalTools、registerToolImagesForOwner、runTool）；特性 src/features.mjs、存根化 src/tool-deferral.mjs。',
      '· src/persona.mjs —— 提示词组装（REN 人设卡 + 各 BLOCK 段 + toolBlock 台面段）；src/session-memory.mjs / src/know.mjs / 本知识卡。',
      '· src-ui/ —— React 前端源码，构建产物 public/ui/log.bundle.js（npm run build:ui）；旧 DOM 路径在 public/index.html 内联脚本（与 React 两套并存）。',
      '· mobile/ —— 安卓版源码（Java），见第十章。',
      '',
      '查「程序起来没」：先看 <数据目录>/port.txt 端口，再 curl http://127.0.0.1:<port>/api/plugins；启动日志在数据根 boot.log，诊断在 .state/diag.log。',
    ].join('\n'),
  },
  {
    id: 'kb-selfbook-002',
    title: '自查书 · 第二章 数据目录与会话存储',
    author: '小鱼Agent',
    tags: ['自查书', '数据'],
    content: [
      '数据根（config.dataDir）怎么算，看 src/config.mjs：①环境变量 MINI_AGENT_DATA / XIAOYU_DATA_DIR 优先；②「%APPDATA%\\小鱼Agent\\data」的 .state 存在则用它（仓库直跑脚本看同一份真配置，别被探针环境变量带偏）；③回落仓库根。',
      '',
      '正式实例数据根：C:\\Users\\35453\\AppData\\Roaming\\小鱼Agent\\data（Windows 打包态）。三层加载顺序：<数据目录>/code/ → public/ → app.asar —— 改代码要 sync-live 才进生效目录（见第九章）。',
      '',
      '落盘地图（都在 <数据目录>/.state/ 下）：',
      '· sessions/<sid>.json —— 会话真身（messages 一条消息一文件、带稳定 id 与 at 时间戳）；同目录 .tmp-/.bak 是旧副本，定位真会话靠标题+条数+updatedAt。',
      '· memory/<sid>.md —— 会话记忆本（session-memory.mjs）；whale-memory.md 是小鲸跨会话本子。',
      '· knowledge/cards.json —— 本知识库卡片（knowledge.mjs）；inbox/<sid>.json —— 插话/跟进信箱（inbox.mjs，steps 下一步/turns 下一轮）。',
      '· peers/<sid>.jsonl —— 会话互递话信箱（peer.mjs）；mcp.json —— MCP 配置（见第五章）。',
      '· fix-tickets.json —— 报错转修工单队列（impede.mjs）；update-channels.json —— 更新渠道速度分（updater-channels.mjs）。',
      '',
      '注意：数据根目录下那个 mcp.json（根目录、不带 .state）是空示例，真正生效的是 .state\\mcp.json——找配置先去 .state。',
    ].join('\n'),
  },
  {
    id: 'kb-selfbook-003',
    title: '自查书 · 第三章 提示词与人设组装',
    author: '小鱼Agent',
    tags: ['自查书', '提示词'],
    content: [
      '组装入口：src/persona.mjs 的 buildSystemPrompt(sessionId, ...)。段落顺序（改哪段先在这儿定位）：人设正文（persona-store：.state/persona.md 优先于随包 persona/xiaoyu.md）→ TASTE_BLOCK（说话腔调）→ FORMAT_BLOCK → WORK_STYLE_BLOCK → WEB_FIRST/AI_FLAVOR（按功能开关）→ know 索引 → REPORT_BLOCK（干完活四段式，无条件注入）→ OWNER_RULES_BLOCK（主人五条规矩）→ ADAPT/AUTONOMY → 三处维护（含查自身先翻自查书军规）→ 中断归因 → 会话记忆（最后，唯一每轮变长、保缓存前缀）。',
      '',
      '硬预算：提示词约 8700 字红线（scripts/check-prompt-facts.mjs 钉死）。加字前先量余量（加 AI_FLAVOR 后 8459 字、余量约 240），超了等量删减旧注，别硬塞。',
      '',
      '四段式：REPORT_BLOCK 标题必须照字面【结论】【动了什么】【怎么验的】【还剩什么】（标题进正文，不许只写序号）；唯一豁免是递话/回信/传话轮（ask_peer、被递话回复），其余交付收尾一律四段式。递话静默规矩在同段末条：不预告、不复述、收到别念出。',
      '',
      '卡片标题规矩在 toolBlock（persona.mjs 约 1142 行起）：【工具卡标题】description 一句话、写清看什么改什么；该段还现读 _listTools 的 enabledToolSchemas，MCP 台面段（mcp__* 名单与每台连接状态）也在这里组装，只在真有外部工具/有失败时出现。',
      '',
      '工具正则等硬事实别写进提示词又改代码——改提示词跑 scripts/check-prompt-facts.mjs 验。',
    ].join('\n'),
  },
  {
    id: 'kb-selfbook-004',
    title: '自查书 · 第四章 工具注册与可见面',
    author: '小鱼Agent',
    tags: ['自查书', '工具'],
    content: [
      '工具三层可见性（模型「看见工具」靠三处，缺一就出现「她说没有」的假象）：',
      '①请求 tools 字段（enabledToolSchemas→applyDeferral）：MCP 已登记时进 CORE 全量；长尾存根化后只剩名字+一句话+参数骨架（tool-deferral.mjs）。',
      '②系统提示工具清单（persona.mjs toolBlock）：只留 ABILITY_LIST + tips，不列长名单；名字全在 ① 里。',
      '③执行门（runTool 查存在 + isToolEnabled）：剥 schema 只影响「知不知道参数」，不影响「调不调得动」。',
      '',
      '注册链三处缺一不可（tools.mjs registerExternalTools 可执行表+schema 同步补、内置优先防覆盖；features.mjs registerAlwaysOnToolNames 的 ALWAYS_ON 内存集专为外部工具开门；tool-deferral.mjs registerCoreToolNames 防存根化）。tools.mjs 约 4082 行起是这三处与 enabledToolSchemas/toolSchemasForRequest。',
      '',
      '盘点口径（实测 98 个内置工具）：常驻全量 CORE 19 个（read_file/write_file/list_dir/search_files/run_command/plan/web_search/fetch_url/check_ai_flavor/send_file/expand_tools/edit_file/find_files/memory_add/use_skill/memory_search/ask_subagent/spawn_workers/watch_worker）；存根档 64 个（参数说明被剥、靠 expand_tools 展开，先调 expand 别说没有）；全量长尾 15 个（browser_*/video_doctor 等）。MCP 外部工具接上时经 registerCoreToolNames 进 CORE；没接上直接从工具表消失——第五章处理。',
      '',
      '未知工具回执在 runToolInner（tools.mjs 约 4512 行）：编辑距离回候选名。工具上架规范在 docs/工具上架规范.md，四道门：执行表→功能归属 FEATURES→模型可见面→子 Agent 白名单；新工具必须有中文名、进 FEATURES 或 META 豁免，check-tool-surface 管这关。',
    ].join('\n'),
  },
  {
    id: 'kb-selfbook-005',
    title: '自查书 · 第五章 MCP 配置与接入',
    author: '小鱼Agent',
    tags: ['自查书', 'MCP'],
    content: [
      '配置真身：<数据目录>/.state/mcp.json（不是数据根的空示例）。格式：{enabled:true, servers:[{id, command, args, timeoutMs, allowAnyCommand}]}。enabled 不是 true 整表关；单台 enabled===false 跳过。',
      '',
      '现在两台（正式实例）：blender —— command 为 Python Scripts\\uvx.exe 绝对路径、args ["mcp-for-blender"]、allowAnyCommand:true、timeoutMs 60000，约 13 秒接上 14 个工具（工具名 mcp__blender__*）；studiotwin —— node D:\\模型\\studiotwin\\bridge\\studiotwin-mcp-bridge.mjs、timeoutMs 120000。',
      '',
      '接入链：src/mcp.mjs loadMcpTools（并行连接各 server、每台接上立即经 onServer 回调）、loadAndRegisterMcpTools 三处登记（见第四章）。【1.1.111 改】不再串行等齐：哪台先接上哪台先登记，慢台超时不再拖快台。',
      '',
      '命令白名单（isAllowedCommand）：裸名只许 node/npx/python/python3/uvx/uv/bunx/deno；带路径一律要 allowAnyCommand:true 且绝对路径——故意摩擦，防改名木马过闸。子进程环境只透传白名单变量（PATH/SystemRoot/TEMP/APPDATA 等），绝不整个 process.env。',
      '',
      '状态在哪看：①提示词台面段（persona.mjs toolBlock 现读 mcpServerStatus()：已登记点名、没接上点名+原因+配置文件路径）；②启动日志 console 里「已接入外部工具 server=xxx N 个」逐台打；③连接失败工单在 .state/fix-tickets.json（impede.mjs），会自动投给会话 AI 修。',
      '',
      'Blender uv 自举：没装 uv 时自动下载官方 uv、SHA-256 校验后托管到数据目录（ensureUvManaged），非交互跑 install-addon。uvxOk 探针（blenderStatus）口径与 .state/mcp.json 绝对路径配置不一致时，以实际 uvx.exe 存在与否为准。',
      '',
      'MCP 回图：callTool 返回 {text, images}、图落盘 genimg/ 并经 registerToolImagesForOwner 登记上屏（tools.mjs 出口）；「声称已发但 outbox 空」会被 agent 收尾军规纠正。',
    ].join('\n'),
  },
  {
    id: 'kb-selfbook-006',
    title: '自查书 · 第六章 记忆/知识/史书分工',
    author: '小鱼Agent',
    tags: ['自查书', '记忆'],
    content: [
      '四套各管一段，别写错本：',
      '· 会话记忆本（.state/memory/<sid>.md，memory_add 写）：只记本会话重要事与长期全局，每轮拼提示词末尾（memoryBlock）；长期记忆关时只读。',
      '· 工作本（清单绑定、短期按会话，勾完自动删）：干活进度，plan 工具维护，不是长期本。',
      '· 知识卡（.state/knowledge/cards.json，本库）：「怎么做事」的经验与自查书，knowledge_browse/read/save/delete；全局共享、所有会话可见。',
      '· 手路库（know_search/know_add/know_delete）：trigger+steps 轻量索引，常驻提示词的是索引（knowIndexBlock），正文按需翻。',
      '· 岁月史书（chronicle_toc/search/read）：历史编年，翻阅式，不写工作进度。',
      '',
      '维护规矩（提示词【三处内容要维护】段）：技能本/知识卡/手路库发现过期、环境变了不再成立、或当初记错了，能改对的优先改（带 id 更新/同 trigger 覆盖），整份过时无可挽才删，删前在回复里说一句为什么删；随包出厂技能删不了，过期提醒主人。',
      '',
      '主动写规矩（KNOW_WRITE_BLOCK，无条件注入）：活干完回头看，这件事重做要绕大弯子吗？要就收尾前 know_add 记一条，judge 只有一句「下次同类活能不能照它迅速做完」。',
    ].join('\n'),
  },
  {
    id: 'kb-selfbook-007',
    title: '自查书 · 第七章 上下文压缩',
    author: '小鱼Agent',
    tags: ['自查书', '压缩'],
    content: [
      '两层：L2 slimHistory（src/compact-core.mjs，历史瘦身不改条数：降档/掐残/动参数都避开本轮起点之后）；L3 真折叠（src/compress.mjs compressHistory，把旧历史换成摘要、条数变少）。turn-slim.mjs slimRoundMessages 只压 wire 副本（不改原 messages），最近几圈与全局最近工具条原样。',
      '',
      '触发在 src/agent.mjs 每 round 开头：stripImages→sweepDeadPointers→planTurnCompact 量闸门（HARD 约 80%）→shouldSlim 先 slimHistory 并重量→无 selfNote 且 shouldFold 时 buildRescueNote 兜底摘原话→真调 compressHistory。批末工具批只做 L2 不做 L3（红线注释在 agent.mjs 批末段，怕拆工具配对）。',
      '',
      '当前轮硬底线（1.1.111，compress.mjs 本体）：lastRealUserIndex 定当前轮起点，findCut/clampCut 五处收口（主切点/myCut 守卫/dryPlan 探线/probeFloor/削尾循环）都不许越过它——当前轮的主人消息与正在调的工具调用永远完整保留。llm.mjs 的溢出救援入口（contextOverflowSize→buildRescueNote→compressHistory）自动受同一底线保护。',
      '',
      '诚实边界：只保最末一轮，多轮更早真实 user 仍可进摘要；当前轮自身超预算时只能压它之前、压不到线内维持现状。修压缩先跑 scripts/check-mcp-image-sent.mjs 第⑤组与 check-tool-image-wire.mjs。',
    ].join('\n'),
  },
  {
    id: 'kb-selfbook-008',
    title: '自查书 · 第八章 更新机制',
    author: '小鱼Agent',
    tags: ['自查书', '更新'],
    content: [
      '桌面：electron/main.cjs selfCheck 里 quickVersionCheck()（自检跳过也查）→ src/updater.mjs quickCheck（打包版真更新：查到下官方安装包记 ready、不自动装；开发态只查不盖）→ server.mjs startUpdateWatcher 每 3 小时复查（凌晨 1–7 点顺延，失败 6 小时节流）→ 界面右下角 buildTag 点亮（1.1.111 起读 ready.to，琥珀色角标、点击滚到设置更新区、每 60 秒复核、定时查发现即点亮）。',
      '',
      '渠道速度记忆（1.1.111）：src/updater-channels.mjs 落盘 .state/update-channels.json，每渠道记 EMA 近似耗时；orderChannels 按耗时升序（无记录靠后保默认序）、noteChannelOk 清失败、noteChannelFail 分数翻倍降级。桌面 latestRelease() 按排序遍历、API 命中即停；下载镜像 MIRROR_DEFS 带名表同理。手机 Updater.java 同口径（SharedPreferences updChanScores，orderedChannels/orderedMirrors）。',
      '',
      '静默与手动共用 Updater.check()（1.1.107 终版）：节流戳只在拿到可信 remoteVersion 后写（查前不烧窗口）、入口只认 destroyed、弹窗前自增 updSeq 作废旧趟、弹不出清戳下次再问并落诊断日志、点「等会儿」记住版本同版不声重复弹。',
      '',
      '查不到新版先分清：是渠道慢（看 update-channels.json 分数）还是节流戳烧了（看诊断日志）；手动「检查一下」应绕节流直接查。',
    ].join('\n'),
  },
  {
    id: 'kb-selfbook-009',
    title: '自查书 · 第九章 桌面构建与 sync-live',
    author: '小鱼Agent',
    tags: ['自查书', '构建'],
    content: [
      '改动生效三步：①桌面 UI 改动先 node esbuild.config.mjs（产物 public/ui/log.bundle.js）；②仓库根跑 node scripts/preflight.mjs（四关：src 全量 node --check、标识符、页面自检 check-ui、三处一致性）；③node scripts/sync-live.mjs（同步前自动跑 check-ui 闸、校验数据目录防探针污染）把代码同步到正式实例数据目录。正在跑的进程仍用旧内存代码，须重启正式实例才生效——别替主人启动，先查会话空闲（90 秒以上）。',
      '',
      '本机验证三连：exe FileVersion、注册表 DisplayVersion、resources\\app.asar 三者对版才算升版（正式安装在 %LOCALAPPDATA%\\Programs\\xiaoyu-mini-agent，静默安装参数 /S）。',
      '',
      '打包：项目本地 electron-builder.cmd + electronDist=node_modules/electron/dist（必须同时在）；输出换新目录（dist/installer-<ver>）防旧输出撞删除拦截；临时改 package.json 的 build.directories.output+electronDist（无 BOM UTF-8），打完还原为 dist/installer 且删 electronDist。附件命名固定 XiaoyuAgent-<ver>-Setup-x64.exe / -Portable.exe / -Mobile.apk。',
      '',
      '发版：本地长期只本地交付、不强推远端 main；推 HEAD:refs/heads/release-<ver> 新分支，再 scripts/release.mjs --commit <完整40位SHA> --assets-dir <目录>；发布后按 tag 复核 draft:false 且附件大小一致。',
    ].join('\n'),
  },
  {
    id: 'kb-selfbook-010',
    title: '自查书 · 第十章 手机版代码与构建',
    author: '小鱼Agent',
    tags: ['自查书', '手机版'],
    content: [
      '源码在 mobile/（Java）。无 gradlew：用 Gradle 8.11.1 缓存 C:\\Users\\35453\\.gradle\\wrapper\\dists\\gradle-8.11.1-bin\\6i7bnbvog6s3ywqrf1oo1hbef\\gradle-8.11.1\\bin\\gradle.bat + JDK C:\\Program Files\\Microsoft\\jdk-17.0.21.102-hotspot，跑 :app:assembleRelease --offline。验包用 D:/AndroidSdk/build-tools/35.0.0/aapt2.exe。',
      '',
      '构建后 APK 有时不在预期路径（app-release.apk 不落盘）：重跑 assembleRelease 或 --rerun-tasks 才落盘——发布前以实际文件存在+验包 versionCode 为准，别信记忆里的字节数。',
      '',
      '关键文件：net/Updater.java（静默更新与渠道速度）、ToolLoop（工具循环；repeat-guard 三规则与单轮 8 次调用上限已于 1.1.111 双端同步拆除，只留只读催动手提醒）、会话窗口化渲染（长会话只画最近窗）。哨兵在 mobile/docs/offline-checks/check_ui*.py，升版要同步改断言版本号。',
      '',
      '手机【拉一下】（1.1.106）：填了 Key 只问这一把；没填才按同地址回落对应组第一把已存 Key，绝不合并；pullSeq 防旧结果覆盖。',
    ].join('\n'),
  },
  {
    id: 'kb-selfbook-011',
    title: '自查书 · 第十一章 日志体系与排查套路',
    author: '小鱼Agent',
    tags: ['自查书', '排查'],
    content: [
      '第一站永远 <数据目录>/.state/diag.log 时间线：502、自动接回、重启、插话（interject-steered）、额度重置/放弃、中断归因、[sent-claim] 纠正全在这里，按时间找事发时刻再看代码。别上来猜、别满盘搜。',
      '',
      '各日志分工：',
      '· .state/diag.log —— 诊断主线（server 写的结构化事件）。',
      '· boot.log（数据根）—— 启动自检与服务起来（running: 行是隔离实例判据）。',
      '· console 输出 —— [mcp] 段：逐台接上 N 个工具 / 没接上原因（1.1.111 起逐台打，不再整批吞）；[impede] 段：工单投递失败才有。',
      '· .state/fix-tickets.json —— 报错工单队列（pending/routed/seen），「她为什么突然说要修某文件」先看这里。',
      '· sessions/*.json —— 会话真身，核对「她到底说没说过这句」以此为准（标题+条数+updatedAt 定版，排除 .tmp-/.bak 副本）。',
      '',
      '三账分清（前端没渲染时）：会话历史（.state/sessions，服务端真相）/ 直播缓存（liveLogs events+items）/ 前端清单（照 items 画）。events 在涨 items 不动 = 渲染断了；历史有屏幕没有 = 补拉没触发。',
      '',
      '铁律：找问题不许猜，必须真看日志/真读文件再下结论；门禁红了先分清「断言错还是代码错」——断言口径问题改断言并注明，代码真错改代码并留痕，别为了绿而绿。',
    ].join('\n'),
  },
  {
    id: 'kb-selfbook-012',
    title: '自查书 · 第十二章 故障定位表（症状→入口）',
    author: '小鱼Agent',
    tags: ['自查书', '故障'],
    content: [
      '按症状直达，别绕圈：',
      '',
      '· 「她说看不到/没有某 MCP 工具、满盘搜文件」→ 第五章：看提示词台面段与 .state/mcp.json+fix-tickets.json；代码 src/mcp.mjs loadMcpTools/loadAndRegisterMcpTools、src/persona.mjs toolBlock。',
      '· 「她调了工具但图没发出来 / 正文谎报已发」→ src/tools.mjs registerToolImagesForOwner 出口登记；src/agent.mjs 收尾军规 [sent-claim]；门禁 check-mcp-image-sent。',
      '· 「刚发消息就压缩、把当前轮吞了」→ 第七章：src/compress.mjs clampCut 底线、src/llm.mjs 溢出救援入口；门禁 check-mcp-image-sent 第⑤组。',
      '· 「干活时话痨 / 括号旁白报幕」→ 显示层 src-ui/items.js + SysNote.jsx（_process 不上屏）；提示词 OWNER_RULES_BLOCK 工作时句 + TASTE_BLOCK 话少段；门禁 check-work-quiet。注意：旁白只靠提示词强要求，不做剥离堵截。',
      '· 「Tab 预测叠字 / 删光不回来」→ public/index.html syncPredictVisibility（原文长度口径、只藏不删）；门禁 check-tab-predict-visibility。',
      '· 「退出重进整轮重播」→ 草稿恢复防重（1.1.104 代次守卫+内容指纹）；先看 diag.log 时间线定位收尾点。',
      '· 「更新查半天 / 查不到新版」→ 第八章：.state/update-channels.json 分数、诊断日志节流戳；桌面 src/updater-channels.mjs + src/updater-installer.mjs，手机 net/Updater.java。',
      '· 「右下角版本号不提醒有新版」→ public/index.html paintBuildTag/paintReady + electron/main.cjs quickVersionCheck；ready.to 有没有值看 /api/update/status。',
      '· 「未知工具 / 工具不存在」→ 第四章：先 expand_tools 展开存根；runToolInner（tools.mjs 约 4512 行）候选名回执。',
      '· 「报错没人修、静默吞了」→ .state/fix-tickets.json 队列与 [impede] 日志；投递在 src/server.mjs deliverFixTickets/flushFixTickets，收单在 src/impede.mjs reportFixTicket。',
    ].join('\n'),
  },
];

function ensureDir() {
  try { mkdirSync(DIR, { recursive: true }); } catch {}
}

function normalizeCard(raw) {
  const now = Date.now();
  const c = (raw && typeof raw === 'object') ? raw : {};
  const title = String(c.title ?? '').trim();
  if (!title) return null;
  const content = String(c.content ?? '');
  return {
    id: String(c.id ?? '').trim() || ('kb-' + now.toString(36) + randomBytes(3).toString('hex')),
    title: title.slice(0, 120),
    author: String(c.author ?? '').trim().slice(0, 60) || '佚名',
    tags: Array.isArray(c.tags) ? c.tags.map((t) => String(t).trim().slice(0, 24)).filter(Boolean).slice(0, 6) : [],
    content,
    createdAt: Number.isFinite(Number(c.createdAt)) ? Number(c.createdAt) : now,
    updatedAt: Number.isFinite(Number(c.updatedAt)) ? Number(c.updatedAt) : now,
    /* 【2026-11-13】书架位置。null = 老卡还没迁移，listCards 会按创建时间补。
     * 排序只认 order / createdAt，**绝不认 updatedAt** —— 主人明确不要
     * 「编辑完自动排到后面」。 */
    order: (c.order !== null && c.order !== undefined && Number.isFinite(Number(c.order)))
      ? Number(c.order) : null,
  };
}

function loadAll() {
  try {
    if (!existsSync(FILE)) return null;   // 没建过 → 走 seed
    const d = JSON.parse(readFileSync(FILE, 'utf8'));
    const list = Array.isArray(d?.cards) ? d.cards : [];
    return list.map((c) => normalizeCard(c)).filter(Boolean);
  } catch {
    return [];
  }
}

function saveAll(list) {
  try {
    ensureDir();
    writeFileSync(FILE, JSON.stringify({ v: SCHEMA_VERSION, cards: list }, null, 2), 'utf8');
    return true;
  } catch {
    return false;
  }
}

/** 首次初始化：写入内置踩坑卡（只在文件不存在时） */
export function initKnowledge() {
  try {
    if (existsSync(FILE)) { ensureSelfbookCards(); return; }
    const cards = DEFAULT_CARDS.map((c) => normalizeCard(c)).filter(Boolean);
    saveAll(cards);
  } catch {}
}

/**
 * 【1.1.111 自查书幂等补齐】卡文件已存在时（老机器），把缺的自查书章节按 id 补进去：
 * id 不存在就 append（排书架末尾），已存在的一个字不动（主人改过的不覆盖）。
 * 这样新机器第一次启动有自查书、老机器升级后也能翻到，不靠删用户卡文件。
 */
export function ensureSelfbookCards() {
  try {
    const cards = loadAll() || [];
    const have = new Set(cards.map((c) => c.id));
    let added = 0;
    let maxOrder = cards.reduce((m, x) => Math.max(m, Number.isFinite(x.order) ? x.order : -1), -1);
    for (const raw of DEFAULT_CARDS) {
      if (!String(raw.id || '').startsWith('kb-selfbook-')) continue;
      if (have.has(raw.id)) continue;
      const c = normalizeCard({ ...raw, order: ++maxOrder });
      if (!c) continue;
      cards.push(c);
      added++;
    }
    if (added) saveAll(cards);
    return added;
  } catch {
    return 0;
  }
}

/** 老卡一次性补 order：按创建时间（发布时间）从早到晚编号。只跑一次。 */
function ensureOrder(cards) {
  let max = -1;
  for (const c of cards) if (Number.isFinite(c.order) && c.order > max) max = c.order;
  const missing = cards
    .map((c, i) => ({ c, i }))
    .filter((x) => !Number.isFinite(x.c.order))
    .sort((a, b) => (a.c.createdAt || 0) - (b.c.createdAt || 0) || a.i - b.i);
  if (!missing.length) return cards;
  let next = max + 1;
  for (const x of missing) x.c.order = next++;
  saveAll(cards);
  return cards;
}

/** 全部卡：按书架位置排（等于发布时间先后，除非主人拖过）；编辑不动位置。
 *  【2026-11-13 主人钦点】新书排末尾；不要把 updatedAt 当第二判据，
 *  否则创建时间相同的卡一编辑就往后挪。 */
export function listCards() {
  let cards = loadAll();
  if (cards === null) { initKnowledge(); cards = loadAll() || []; }
  cards = ensureOrder(cards);
  return cards.sort((a, b) =>
    (a.order - b.order) ||
    (a.createdAt || 0) - (b.createdAt || 0) ||
    String(a.id).localeCompare(String(b.id)));
}

/** 主人拖完书架：按前端给回来的 id 顺序重编号；没提到的卡接在末尾。 */
export function reorderCards(ids) {
  const wanted = Array.isArray(ids) ? ids.map((x) => String(x)) : [];
  if (!wanted.length) return { ok: false, error: '没给顺序' };
  const cards = loadAll() || [];
  const rank = new Map();
  wanted.forEach((id, i) => { if (!rank.has(id)) rank.set(id, i); });
  let next = rank.size;
  for (const c of cards) if (!rank.has(c.id)) rank.set(c.id, next++);
  for (const c of cards) c.order = rank.get(c.id);
  saveAll(cards);
  return { ok: true, cards: listCards() };
}

export function getCard(id) {
  return listCards().find((c) => c.id === String(id ?? '')) || null;
}

/** 新建/更新。带 id 且存在 → 更新（updatedAt 刷新）；否则新建。 */
export function saveCard({ id, title, author, content, tags }) {
  const cards = loadAll() || [];
  const now = Date.now();
  const nid = String(id ?? '').trim();
  const idx = nid ? cards.findIndex((c) => c.id === nid) : -1;
  if (idx >= 0) {
    const old = cards[idx];
    const upd = normalizeCard({
      ...old,
      title: title ?? old.title,
      author: author ?? old.author,
      content: content ?? old.content,
      tags: tags ?? old.tags,
      createdAt: old.createdAt,
      updatedAt: now,
    });
    if (!upd) return { ok: false, error: '标题不能为空' };
    cards[idx] = upd;
    saveAll(cards);
    return { ok: true, card: upd, created: false };
  }
  /* 新书固定排书架末尾：order 取当前最大 +1。编辑走上面 idx>=0 分支，
   * ...old 带着原 order，一个数字都不动。 */
  const _maxOrder = cards.reduce((m, x) => Math.max(m, Number.isFinite(x.order) ? x.order : -1), -1);
  const c = normalizeCard({ title, author, content, tags, createdAt: now, updatedAt: now, order: _maxOrder + 1 });
  if (!c) return { ok: false, error: '标题不能为空' };
  cards.push(c);   /* 【2026-11-13 主人钦点】新书排书架末尾，不插最前面 */
  saveAll(cards);
  return { ok: true, card: c, created: true };
}

export function deleteCard(id) {
  const cards = loadAll() || [];
  const i = cards.findIndex((c) => c.id === String(id ?? ''));
  if (i < 0) return { ok: false, error: '这张卡不存在（可能已经被删了）' };
  const [gone] = cards.splice(i, 1);
  saveAll(cards);
  return { ok: true, card: gone };
}

/**
 * 导入一批卡（导入文件 / 别处粘贴的 JSON）。
 * 规矩：同 id 覆盖（updatedAt 保留文件里较新的），其余追加；新卡 id 撞了老卡但内容不同 → 换新 id 追加。
 */
export function importCards(payload) {
  let incoming = payload;
  if (typeof payload === 'string') {
    try { incoming = JSON.parse(payload); } catch { return { ok: false, error: '这不是能认的 JSON' }; }
  }
  const rawList = Array.isArray(incoming) ? incoming
    : Array.isArray(incoming?.cards) ? incoming.cards : null;
  if (!rawList) return { ok: false, error: '没有找到卡（要 { "cards": [...] } 或数组）' };
  const cards = loadAll() || [];
  let added = 0, updated = 0;
  let _importOrder = cards.reduce((m, x) => Math.max(m, Number.isFinite(x.order) ? x.order : -1), -1);
  for (const raw of rawList) {
    const c = normalizeCard(raw);
    if (!c) continue;
    const i = cards.findIndex((x) => x.id === c.id);
    if (i >= 0) {
      if (cards[i].updatedAt >= c.updatedAt) continue;   // 本地较新，跳过
      cards[i] = c; updated++;
    } else {
      c.order = ++_importOrder;
      cards.push(c); added++;   /* 【2026-11-13 主人钦点】导入的卡同样排末尾 */
    }
  }
  saveAll(cards);
  return { ok: true, added, updated };
}

/** 导出全部卡（导入导出同一格式，闭环） */
export function exportCards() {
  return { v: SCHEMA_VERSION, exportedAt: Date.now(), cards: listCards() };
}

/** 搜索：标题/内容/作者/标签都搜，命中的词越多排越前（给智能体用） */
export function searchCards(query, limit = 20) {
  const q = String(query ?? '').trim();
  const cards = listCards();
  if (!q) return cards.slice(0, limit);
  const terms = q.split(/\s+/).filter(Boolean);
  const scored = [];
  for (const c of cards) {
    const hay = (c.title + '\n' + c.content + '\n' + c.author + '\n' + (c.tags || []).join('\n')).toLowerCase();
    let score = 0;
    for (const t of terms) if (hay.includes(t.toLowerCase())) score++;
    if (score > 0) scored.push({ score, card: c });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((x) => x.card);
}

/** 给智能体的浏览文本：目录（标题+作者+标签）或单卡全文 */
export function digestForAgent(query, id, limit = 20) {
  if (id) {
    const c = getCard(id);
    if (!c) return '没有这张卡（id 不对，或者已经被删了）。先用不带 id 的方式列目录。';
    return `【${c.title}】作者：${c.author}${(c.tags || []).length ? '｜标签：' + c.tags.join('、') : ''}\n——\n${c.content}`;
  }
  const cards = searchCards(query, limit);
  if (!cards.length) return '知识库还没建，或者没有命中的卡。用 knowledge_save 建一张吧。';
  const lines = cards.map((c, i) => {
    const brief = c.content.replace(/\s+/g, ' ').slice(0, 80);
    return `${i + 1}. 【${c.title}】作者：${c.author}${(c.tags || []).length ? '｜' + c.tags.join('、') : ''}｜id=${c.id}\n   ${brief}${c.content.length > 80 ? '…' : ''}`;
  });
  return `知识库共 ${listCards().length} 张卡，命中 ${cards.length} 张：\n` + lines.join('\n')
    + '\n要看全文就用 knowledge_read 带 id 精读那一张。';
}
