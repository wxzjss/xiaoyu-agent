# 变更记录

## 1.1.143（2027-01-01）

双端同号 1.1.143（手机 versionCode 162）。

- **手机版修：包名被当成可点链接、连前面的中文也被划进链接**：`applyChatLinks` 原来用 Android `Linkify(WEB_URLS)`，它把裸域名也当网址（`.mm` / `.mobile` 恰好是真顶级域），`com.tencent.mm`、`com.xiaoyu.agent.mobile` 就被识别成链接，边界还会把前面的中文并进来。改成自己扫，只认显式 `http(s)://` 或 `www.` 开头（`www.` 补 `http://`），剥句尾标点/右括号；包名不再可点、中文不误伤；markdown 链接已有 ClickableSpan 覆盖的同段不重复挂。门禁 `check_ui848.py`（10 项，含正则样例动态断言）+ `check_ui836.py` 同步新口径。
- **电脑版修：子Agent 已经停了/收工了，主智能体还以为它在干活、还给它补话**：现场 `smy8q2mzgye8w` 21:13——`#1 验收鱼` 21:12:27 已 `reported`，主智能体仍调 `tell_worker`（先认名字报错，再认编号成功），`sendWorkerMail` 不看状态就塞信箱并回「已递到信箱，下一轮就能吃到」，信烂在名册里没人吃。修：`sendWorkerMail` 只给 `running` 的 worker 投递（reported/stalled/stopped/failed/interrupted 一律拒绝、不塞信箱、回执写明状态）；`tell_worker` 另用 `findStalledWorkers` 挡「名册还挂 running 其实已卡死」的；`list_workers` 输出实时「在跑 N 个（实时）」+ 中文状态（在跑/已收工/卡死/叫停…）+ 全停时提醒别补话；`watch_worker` 中文状态 + 不在跑时标注别补话；工具描述同步。门禁 `check-worker-mail-dead.mjs`（13 项，注入红→恢复绿）。

## 1.1.142（2027-01-01）

双端同号 1.1.142（手机 versionCode 161）。

- 双端重新打包（带 1.1.142 的电脑安装包与手机 APK），把 1.1.141 发布后才做的「40 份 WorkBuddy 专属技能清理」打进包里（1.1.141 的 APK/Setup 里还带着那 40 份 hidden 技能）。
- **技能上游更新**（2027-01-01 巡检）：①`skills/ppt-master-pro` 正文升到官方 hugohe3/ppt-master **v8.5.2**（上游自 v8.4.1 只改 frontmatter 版本号 + 第 4 步 preflight 提示补 `--require pdf-reference` 用法规矩，已逐行并入；本地 description/运行前提的版本字样同步改 v8.5.2，`_update-sources.json` 登记版改 v8.5.2）；②`skills/hyperframes` 上游 v0.10.85 的 `skills/hyperframes/SKILL.md` 与 v0.10.84 逐字节一致（无正文改动），只把本地标注与登记版改 0.10.85。两个 SKILL.md 更新前各留 `.bak-20270101`。
- 顺手修老探针 `check_ui162.py`：版本号断言不再写死 1.1.111/137，改成动态核对 `build.gradle` 与 `package.json` 同步 + `versionCode` 正整数。


- **清理 40 份「只有 WorkBuddy 能用、小鱼用不了」的借用技能**（清单与硬依赖依据见 `skills/_wb-removed.md`）：
  - 平台/云/市场专属 8 份：workbuddy-browser-use、workbuddy-computer-use、find-skills、mini-program-development、agent-proposal-pdf、geo-map-compliance-guard、buddy-image-processing、buddy-multimodal-generation；
  - WorkBuddy 文档/办公插件栈 25 份：workbuddy-pdf / sheetagent / sheet-generation / pptx-skill / office-routing、xmind-skill、html-to-doc、format-extract-engine、tdoc-orchestrator、paper、doc-typeset、generate-fillable-contract-html + 本地通道专家 13 份（annual-report…work-report）；
  - 连接器/CLI 7 份：github、libtv-blender-live-action、libtv-to-treatment、music-driven-product-ad、wecom-unified、tmeet-skill、dalan-ld-blender。
  - 已从仓库 `skills/`、手机 APK `assets/skills/`、运行层 `data/code/skills/` 删除；`check-update-sources` 融合对账阈值 117→77、`check_ui841` 技能包阈值 300→250 同步更新。

## 1.1.141（2027-01-01）

双端同号 1.1.141（手机 versionCode 160）。

- **电脑版修「主人什么都没说，她却莫名冒一句『小鱼在呢，主人。（轻轻摆尾巴）』」**（修复鱼 smy8q2mzgye8w 17:13:02 现场）：
  根因＝程序在中途插的「量线提醒」只带 `_sysNote`、没带 `context:true`，一堆「是不是主人开口」的判据只看 `role==='user' && !m.context`：模型把它当主人说话回了招呼；服务端收 `turnTexts` 时见裸 user 就 break → 本轮正文收成空 → 误判静默轮多插一条自动接续提示（diag 09:13:08）。
  修：① 量线提醒补 `context:true`（与自动接续提示等程序注记同口径；wire 只认 WIRE_KEYS，模型照样读得到）；② 前缀写明「只是水位读数，不用回复、不用打招呼」；③ 新增招呼闸：最近一条 user 是程序注记、模型却回纯招呼 → 不落历史、不上屏，催一次接着干（`isGreetingOnly`，再犯整句吞掉）；④ 服务端 `turnTexts` 收集跳过 `_sysNote`/`context`；⑤ 敷衍闸扫「主人原话」跳过 `_sysNote`。门禁 `check-greet-gate.mjs`（本地假 SSE 上游跑真 agent 循环：程序注记后招呼被吞并继续干；主人真说「在吗」回招呼照常放行；注入红→恢复绿）。
- **手机版：截屏彻底用不了（Android 14+ 强制 `registerCallback`）**（手机小鱼报：screen_capture 的 auto/semi 每次必现「Must register a callback before starting capture, to manage resources in response to MediaProjection states.」）：
  根因＝建投屏会话时 `proj.registerCallback(...)` 写在 `createVirtualDisplay(...)` **之后**，Android 14+ 系统直接抛异常——截屏永远出不来。修：`registerCallback` 挪到 `createVirtualDisplay` 之前（回调对象存进 `ScreenCap.callback`），关窗 `closeCaptureWindow` 里先 `unregisterCallback` 再 `stop()`，避免复用/重复授权出问题。
- **手机版无障碍增强（点得准 + 看得清结构）**：
  ① `ui_click_text` 优先用无障碍动作 `performAction(ACTION_CLICK)`——沿父链（≤8 层）找可点的容器（微信里文字节点本身常不可点、clickable 挂在父/祖父），动作不成才退回按可点容器 bounds 中心发手势；`findByText` 不再要求节点自身 `isClickable`；
  ② `ui_screen_text` 每行补 `bounds=[l,t][r,b]`、`clickable/scrollable` 布尔、类名（并保留中心坐标与 [可点] 标记）；
  ③ 新工具 `ui_dump_tree`：按层级缩进输出完整控件树（类名/text/desc/resource-id/bounds/clickable/scrollable/editable，默认 6000 字上限），分析父子包含关系用；
  ④ `ui_type` 新增可选 `target`：先找到并点中该控件（ACTION_CLICK 优先）等 350ms 让焦点落进去，再 `SET_TEXT`（微信搜索框这类不抢焦点的更稳）；提示词同步教了 bounds/ui_dump_tree/ui_type target。
  门禁 `check_ui847.py`（12 项，注入红→恢复绿）。
- **手机版：运行中（activeTurn != null）点不开的按钮全量审计**：本轮请求 `url/key/body` 在发送时已固化（`new Turn` 拍好），只影响「下一句」的设置类入口没必要在忙时锁死——放开相册选图/拍照（进 `pendingImages`，轮末自动发）、导入文件/记忆导入（只插草稿）、设置、人设（会话/全局）、语音档、她的本事、会话模型、思考档位（并修 1.1.138 漏掉的：选中行与探完重画仍被 `activeTurn` 吞掉，忙时实际改不了档）。仍保留拦截（单活引擎/动运行中历史）：切会话、新建会话、删/清空会话、删消息、重生成、录音、重试。门禁 `check_ui846.py` + `check_ui116.py` 同步新口径（注入红→恢复绿）。

## 1.1.140（2027-01-01）

双端同号 1.1.140（手机 versionCode 159）。

- **电脑版修「发第二条消息，上一轮回复+工具链整段消失，刷新才恢复」**（主人报、创建以来反复出现的顽疾）：
  根因＝服务端发完 `done` 还要 saveSession 才摘运行登记（晚几百毫秒），前端 `settleFromHistory`/`nudgeLive` 撞上 `running:true` 直接 return 不重试；`done` 后轮询只在「还在跑」时 attachLive，看到「已结束」什么都不做。于是第一轮只活在直播快照里（`turns` 没收进去），下一条消息一来新 live 替换旧 live → 上一轮整轮从屏幕消失；刷新读盘才回来。四层修补：
  ① `settleLiveHistory` 对 `running:true` 短重试（约 3.5 秒窗口）等摘登记；
  ② `done` 后轮询看到 `running:false` 且还挂着 live → 补发 `settleLiveHistory`；
  ③ `scheduleSendingRecheck` 巡检看到没在跑却还挂着 live → 兜底对账；
  ④ 发新消息前 `absorbStaleLiveIntoHistory` 把残留的上一轮直播快照先吸回历史。
  门禁 `check-settle-live-retry.mjs`（注入红→恢复绿）。

## 1.1.139（2027-01-01）

双端同号 1.1.139（手机 versionCode 158）。

- **手机发语音走语音气泡（不再是 mp3 文件）**：主人报「手机版发语音不是气泡，而是搞了个 mp3 文件发我」——根因是手机端根本没有「发语音」工具（语音气泡只有主人录音那条路），她只能造文件走 send_file。新增 `say` 工具（EdgeTts 合成→VoiceStore→语音气泡，声音用设置里选好的那档；只在主人明确要语音时用），Turn/Seg/parts 落盘/实时画/历史重放全打通（`parts[].voices`），提示词写死「语音走 say，别用 send_file 发 mp3」。
- **手机启动默认进新会话**：打开小鱼Agent 默认落到一条空白新会话（旧会话都还在侧边栏可切回）；上次会话本来就是空的则复用，不重复堆空壳。
- **手机移植电脑版 fetch_txt / fetch_many**：抓网页剥成纯文本存本会话工作目录 `dump/txt/`（编码自动识别），`fetch_many` 支持批量/读 urls.txt/顺着「下一页」翻页（最多 10 页、一次 30 个网址）。
- **手机移植轻量 memory_* 记忆本**：`memory_add` / `memory_search` / `memory_pin` / `memory_fix`（滚动 80 条满则归档、固定区永久、改/删旧条目；存应用私有 `memory-book.json` 跨会话共用）。
- **电脑版修复压缩后刚发的消息消失**：`smvwf26l5ap3c` 01:07:41 现场——压缩把带空 `_ws:{}`（回退快照）的当前 user 消息当「世界状态节」从尾巴过滤掉，重写历史后主人刚说的话彻底丢失。修：只过滤带 `_ws.id` 字符串的真世界状态追加节。门禁 `check-compress-user-msg.mjs`。
- **电脑版模型页保存不擅自启用**：有其它启用中的聊天模型时，保存新建/编辑模型不再自动把「新建默认」抢到刚保存那条（改为：只有当前没有任何启用中的聊天模型时，保存才直接启用）；前端无条件 select 也去掉。门禁 `check-model-save-activate.mjs`。
- **电脑版拖入无路径图片不再直接失败**：网页里拖来的 raw.png 之类拿不到本机路径的图片，改走 dataUrl 上传换回真路径加进输入框（跟粘贴图片同一兜底）；聊天里的图片/文件按住可拖回输入框重新当附件（按 data-xy-path/key 拖拽，MutationObserver 补 draggable）。门禁 `check-drop-dragback.mjs`。
- 门禁：手机新探针 check_ui843（20 断言）/check_ui844（7）/check_ui845（18），均注入红→恢复绿；回归 ui836~842、压缩全家、模型与拖放门禁全绿。

## 1.1.137（2027-01-01）

双端同号 1.1.137（手机 versionCode 156）。本版含 1.1.136 全部改动（截屏 FGS 死锁崩溃根治/后台秒回/读屏优先不截屏）+ 手机技能包。

- **手机版带全套技能**：309 份 SKILL.md（22 份 GitHub 技能带 priority + 117 份融合技能 + 其余本地技能）打进 APK `assets/skills/`；`SkillBook.ensureSeeded` 首启把缺的种到手机私有目录 `xiaoyu-skills/`（不覆盖用户改过的）。手机小鱼从此 list_skills/use_skill 看得到全部技能。
- **双端索引显示优先级**：frontmatter `priority:`（优先/按需/借鉴）由桌面 `skillIndexBlock` 与手机 `SkillBook.indexBlock` 标在名字前（如〔优先〕ppt-master-pro），「优先」类排最前。
- 22 份 GitHub 技能 frontmatter 已全部标 priority（优先：ppt-master-pro/hyperframes/graphify/game-anything/ga-game-design/sculta/humanizer/diagram-design/method-learn-harness/superpowers-using-superpowers/agent-reach/career-ops/filee/openmaic；借鉴：method-parallel-dispatch/dsh-go；其余按需）。

## 1.1.136（2027-01-01）
## 1.1.136（2027-01-01）

双端同号 1.1.136（手机 versionCode 155）。修「她切屏去微信后像挂了」。

- **崩溃根治（主人贴出崩溃栈）**：`ForegroundServiceDidNotStartInTimeException(ScreenCaptureService)`——1.1.132 把 `begin()+awaitForegroundStarted` 写在主线程，await 卡住主线程导致 `onStartCommand` 没机会 `startForeground`，3 秒必超时、系统 5 秒杀进程（自切屏后回来看到启动动画、她停了）。修：begin 照发，await 挪工作线程，挂好再回主线程建会话。
- **截屏省着用**：watchCap 写明纯文字控件界面（微信发消息这类）用 `ui_screen_text + ui_click_text/ui_type` 就够，不必先截屏（截屏要授权、贵）；只在看图/游戏画面/读不到文字时才 screen_capture。
- **截屏授权框后台死等死因修复**：她切到微信后要弹屏授权框——小鱼在后台，安卓拦后台起 Activity（BAL），授权框弹不出来，工具线程白等 120 秒→界面静悄悄像挂了。修：requestProjectionAndWait 入口先查 TurnService.isForeground()，不在前台立刻秒回人话（「截屏授权框只能在小鱼界面前台弹出…请主人先把我切回前台再调一次，或切走前先在前台截一张把授权窗建好（30 分钟内复用）」），不再无声等待。
- **提示词同步**：watchCap 写明「截屏授权框只能前台弹：跨 App 操作先在前台调一次 screen_capture 建好授权窗，再 open_app/ui_* 切过去；已切走会立刻失败，照提示请主人切回，别死等」。
- 门禁：新探针 check_ui840.py 6 断言（入口闸注入红 1 挂→还原绿）；回归 ui839 13/0、ui838 24/0、ui837 48/0、ui836 43/0。

## 1.1.135（2027-01-01）

双端同号 1.1.135（手机 versionCode 154）。补四项技能上游升级（主人令「补」）。

- **四项技能上游正文并入**：①`skills/ppt-master-pro` 并入官方 hugohe3/ppt-master **v8.4.1** 正文（原登记 v8.4.0；盘上 ppt-master 为同名不同物市场版不动）；②`skills/hyperframes` 并入官方 heygen-com/hyperframes **v0.10.84** 正文；③`skills/graphify` 并入官方 Graphify-Labs/graphify **v0.9.139** 正文（tags v1.0.0 仍存疑不采）；④`skills/method-parallel-dispatch` 核对 stablyai/orca **v1.4.329** 无同名 SKILL.md，按原设计保留借鉴条不并整仓。本地前提/口径说明保留在上方，官方原文标「上游正文并入」段。
- `skills/_update-sources.json` 登记版同步（v8.4.1 / 0.10.84 / v0.9.139 / v1.4.329）；`check-update-sources.mjs` 的 graphify 旧版本锚改为守「release 口径 v0.9.x、不采存疑 v1.0.0」，门禁全绿。
- 说明：桌面版 1.1.134 的 l3 压缩丢消息案仍在查证中（现场已锁定会话 smvwf26l5ap3c 01:07:41，已定位在 compress 削尾/锚点重建二选一），本版不含其修复。

## 1.1.134（2027-01-01）

双端同号 1.1.134（手机 versionCode 153）。手机：档位表同步桌面（deepseek-v4 补上最高档）+ 防息屏；桌面：切模型后档位栏照实改口（中档残留不再骗人）。

- **手机版「最高」档缺失修复（主人报 deepseek-v4.1-flash-1214 没有最高）**：根因是手机 knownThinkingLevels 没同步桌面 1.1.130 的官方表——deepseek-v4 家族等全落回不含 max 的保底集。已补：deepseek-v4/v4.1/v4-pro/v4-flash=OFF/LOW/HIGH/MAX、gpt-6.2-sol/astra、gpt-6.1-terra、gpt-6-luna、GLM-5.3/5.4、GLM-5.2、Kimi K3/K2.7-code、MiniMax-M4/M3。与桌面 KNOWN_MODEL_LEVELS 完全同口径（电脑版本来就有最高档，所以只有手机缺）。
- **手机版防息屏（主人令「阻止息屏」）**：① 跑轮期间 FLAG_KEEP_SCREEN_ON——干活时屏幕不再到点熄灭，闲下来自动恢复省电；② TurnService PARTIAL_WAKE_LOCK 时限 10 分钟→30 分钟；③ 新增 WifiLock（WIFI_MODE_FULL_HIGH_PERF）——不少 ROM 息屏会降频/休眠 Wi-Fi 把 SSE 流掐断，跑轮期间按住高性能 Wi-Fi 锁，onDestroy 释放。
- **电脑版切模型档位栏残留修复（主人报中档依旧显示）**：paintThink 原来「存的值被藏了但 thinkNow 还照实显示存值」。修：存档不在当前模型支持表内时，生效值落「默认」（resolveLevel auto=不发档位，这才是实际发出去的行为），thinkNow 照实注明「原『中』该模型不支持，已按默认发」。
- 门禁：新探针 check_ui839.py 13 断言；check-thinking-caps 27/0（新增 paintThink 3 条）；回归 ui838 24/0、ui836 43/0、ui834 42/0、ui815 38/0、thinking-levels 80/80、think-display 28/28、log-no-manual-dom 37/0、process-text-visible 30/0。

## 1.1.133（2027-01-01）

双端同号 1.1.133（手机 versionCode 152）。手机端主人实测四件事：子Agent 全灭（StackOverflowError）、插话跑位、断流后长串消息消失只剩重试气泡、几乎不用子Agent（提示词对齐电脑版）；另加自改 APK 能力（主人令：提取 APK 在上面改 + 参考 MT 管理器）。桌面无代码改动随版出包。

- **子 Agent 全灭根治（手机小鱼自查上报的 StackOverflowError）**：三个并行子 Agent、连最简单的冒烟任务都报 `StackOverflowError：stack size 1037KB`——ART 默认线程栈约 1MB 被深调用链耗尽，与任务复杂度无关。修：子路线程与主轮线程一律改四参构造给 **32MB 栈**（ToolLoop.WORK_STACK_BYTES，虚拟预留按需提交）；check_ui834 的 ToolLoop stub 同步该常量。
- **插话不再跑位**：插话是回复生成期间被消费的，原代码先落回复再落插话 → 存档里插话排在整条回复后面、渲染跑到最新位置。修：先落插话再落回复，顺序与消费时刻一致（气泡内精细位置仍由 _atChars 钉）。
- **断流/失败不再丢长串消息（主人实测：一大串消息全部消失只剩一条重试气泡）**：失败/停止收尾的 half 改用**全量口径**（assembledText(true) 含隐藏段）——敷衍隐藏段被可见口径跳过导致 half 为空、keepHalf=false、气泡整批摘。另：正文一个字没有但段里有思考/工具/子卡痕迹时也落一条过程记录，下一轮不失忆。正常收尾展示口径不变。
- **派活提示词对齐电脑版（主人问「手机版几乎不用子Agent，提示词怎么写的」）**：spawn_agents 工具描述从 5 行扩到与桌面同口径——【什么时候该派】读 5 文件以上/跨目录排查/互不依赖/翻很多页/预计很久就拆给子 Agent 只收结论；【派活四要素】做什么/什么算成/在哪儿干/不许碰；【给名字】xx鱼式短名；【回来要核】只读工具抽查、没干对重派。subCap 同步补「该派就派」门槛与取名惯例（防滥用口径保留）。
- **自改 APK（主人令：提取 APK 在上面改 + 参考 MT 管理器）**：新增 self_apk_extract（提取自身安装包到 self-apk/base.apk 并列条目）与 self_apk_repack（改过的目录树 → zip → zipalign → ApkSigner v2 签名（内置同证书可直接覆盖装）→ 封口自检 → 拉起安装器）。红线写死：只认 zip 层（assets/资源/文本），dex（代码）与二进制 AXML 改不了——改代码走 DevKit 源码工程真编。
- 门禁：新探针 check_ui838.py 24 断言（插话顺序注入红 1 挂→还原 sha 一致→绿）；check_ui834 stub 同步（42/0）；回归 ui836 43/0、ui837 48/0、ui815 38/0、ui835 17/0、mobile-loop-guard 73/0、mobile-toolloop-null 11/0。子路线程/插话/断流三条真机链请装 APK 后首验。

## 1.1.132（2026-12-31）

双端同号 1.1.132（手机 versionCode 151）。手机端主人报四件事：截屏坏、不会动手、定时任务/定时手势/定时脚本、写程序默认出 APK；桌面无代码改动随版出包。

- **截屏修复（主人实测报错）**：`Media projections require a foreground service of type FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION`——根因是 onProjectionGranted 里**先建投影会话再挂前台服务，顺序反了**（Android 14 硬规矩）。修：先 begin() → 等服务真正 startForeground（新增前台挂好闩锁，最多 3 秒）→ 再 getMediaProjection；挂前台失败如实报错关窗，不再吞错。
- **默认看整个屏幕**：34+ 用 `MediaProjectionConfig.createConfigForDefaultDisplay()` 锁死镜像整屏，系统授权框不再出现「只分享单个应用」选项。
- **会动手了（无障碍放开）**：服务从只读状态位放开为 canRetrieveWindowContent + canPerformGestures；新增 8 件 ui_* 工具——ui_screen_size（真实分辨率，截图是缩放过的先换算）/ui_screen_text（读整屏控件文字带坐标）/ui_click_text（按文字点按钮）/ui_type（焦点输入框打字，SET_TEXT 优先粘贴兜底）/ui_tap/ui_swipe/ui_back/ui_home；未开无障碍如实拒绝并引导。陪玩/操作链：截屏看 → ui_screen_text 确认 → ui_tap/ui_swipe 动手 → 再截屏确认（watchCap 已写进提示词）。
- **定时任务三件套（主人令：定时任务/闹钟权限/定时手势/定时脚本）**：schedule_task/list_tasks/cancel_task + SCHEDULE_EXACT_ALARM 闹钟权限（没给自动拉系统设置页）。三类到点真执行：remind（提醒 + 界面活着自动把任务文本发进会话开跑）、gestures（定时手势脚本，经无障碍逐步执行）、script（定时脚本，复用 run_command 同一条 shell 路，结果发通知）；repeat_min 循环到点自动排下一轮；重启 BootReceiver 重排不丢；上限 32 个。
- **写游戏/程序/软件默认出 APK（主人令）**：devCap 写死默认产出 = 安卓 APK（devkit 建工程→真编→安装），不再默认给网页版/HTML。
- 门禁：新探针 check_ui837.py 48 断言（投影顺序注入红 3 挂→还原 sha 一致→绿）；回归 ui836 43/0、ui815 38/0、ui834 42/0、ui835 17/0、mobile-loop-guard 73/0、mobile-toolloop-null 11/0。未真机实测（同 #834 先例声明）：投影/手势/闹钟三条真机链请主人装 APK 后首验。

## 1.1.131（2026-12-31）

双端同号 1.1.131（手机 versionCode 150）。手机端三件安全/体验加固 + 提示词两处；桌面无代码改动随版出包。

- **手机版密钥不再外显（主人报）**：三把 API 密钥（设置页聊天/生图、会话覆盖面板）从明文输入框改为密码掩码 + 「显示/隐藏」切换（`Ui.secretInput`/`Ui.secretRow`），预填的已存密钥只显示圆点。桌面端原本就是 `type="password"`，本版补齐同口径。
- **手机版链接可点开（主人报）**：她发的链接以前点不动、得复制到浏览器。气泡正文现在 Linkify 探测（在副本上做，不冲掉 markdown 加粗 span）合并回原 spannable，只放行 http/https，挂 LinkMovementMethod —— 点一下直接开浏览器；没链接的气泡行为不变。
- **download_file 能力补全（主人问「B 站视频能不能下载下来发给我看」）**：手机版本来就有 `download_file`（MobileFiles，直链下载到 下载/小鱼Agent/、m3u8 自动走 download_hls）——本版加 `wrapDownloadFile` 包装：MediaScanner 扫描（相册/播放器立刻可见）、**图片自动挂进聊天**（imagesDir + producedImages，回复里写文件名就像生图一样显示）、视频给相册播放指引；工具说明写死「只认直链，B 站/抖音这类带签名防盗链的页面解析不了（那是电脑版 yt-dlp 的活）」不假装能下。**桌面版爬取/下载参照**：web_search/fetch_url/fetch_txt + run_command（yt-dlp 等）+ send_file。
- **提示词对齐与补课（主人问「手机版提示词与电脑版区别/要不要改」）**：审计后改两处——① `reportCap` 对齐桌面 1.1.126 的四段收尾（【结论】【动了什么】【怎么验的】【还剩什么】，只写有内容的小节、空壳小节整节不写）；② 新增 `subCap` 子 Agent 使用指引（何时派、四要素怎么写、分批/禁递归/收工要核验）。已有项不回退：#827 工作先搜、#806 意图判定、#835 气泡节奏。
- **子 Agent 答复**：手机版有 `spawn_agents`（并行 3 个/批、上限 24、#834 分批与超时真取消、子卡实时展开），会派也不会递归（registry.without）。
- 门禁：新探针 `check_ui836.py`（43 断言，两处注入红→还原绿）；回归 ui123 28/1（旧账 1 条，HEAD 同红与本批无关）、ui815 38/0、ui834 42/0、ui835 17/0、mobile-loop-guard 73/0、mobile-toolloop-null 11/0。

## 1.1.130（2026-12-31）

双端同号 1.1.130（手机 versionCode 149）。手机端本版无代码改动（随版真出包）。

- **思考档位对齐官方（主人报 gpt-6.2-sol 不能关思考但菜单有「关」）**：
  - `src/thinking.mjs` `KNOWN_MODEL_LEVELS` 补官方档位（检索日 2026-12-31）：gpt-6.2-sol/astra（low..max，无 off）、gpt-6.1-terra、gpt-6-luna（含 off）、GLM-5.3/5.4（low/high/max）、GLM-5.2（全档）、Kimi K3/K2.7-code（low/high/max）、MiniMax-M4/M3.1/M3、DeepSeek-V4（off/low/high/max）；菜单对这类模型自动藏掉必 400 的档。
  - 新增**网关 400 学习**（learned caps）：llm.mjs 流式/非流式两条路径撞「档位值不被认」时解析上游原话里的支持列表（如 gpt-6.2-sol "use low, medium, high, xhigh or max"），按 主机/模型 存 `.state/thinking-caps.json`，优先级在官方表之上——任何网关撞一次 400 就自动对齐；「关」被拒的报错顺带列出上游支持档位。
  - **预测不再陪葬**：`chat()` 支持 `level` 入参，`predictNext` 撞思考档位类错误时降到「低」重试一次——会话档位选了「关」而模型不支持时，Tab 预测照样出灰字。
  - 新门禁 `scripts/check-thinking-caps.mjs`（24/0）；修对陈旧门禁 `check-thinking-levels`（minimal 已是真档位等 6 条旧锚，80/80）。
- **调研文档**：`docs/思考档位支持一览-2026-12.md`（OpenAI/Claude/DeepSeek/GLM/Kimi/MiniMax/Qwen/Gemini 各家思考档位与来源）。
- **子Agent 实时可见性实测**：新增临时探针实测（11/11）——后台 worker 干活期间「工具步（可展开看参数/输出）/她说的话/她的思考」全部实时到达卡片，不用等干完；链路本就通（1.1.124 起），本次以真接口回归钉死。
- 门禁：thinking 家族全绿（caps 24、levels 80、off 78、display 28、peek、leak、predict-next 61/0、model-providers 10/0）。

## 1.1.129（2026-12-31）

双端同号 1.1.129（手机 versionCode 148）。

- **相邻图片横排换行**：`src-ui/LogView.jsx` 新增 `groupImageRows` 把连续的图片 file 条目并成 `.imgFlow` 行（`public/index.html` 加 `#log > .imgFlow` flex-wrap 样式，宽同消息列 884，排满一行再换行；夹着消息/工具/别的文件就断开）。
- **修复读图后切备用协议 HTTP 400 停轮（鹈鹕骑鱼干一会就停）**：`src/api-protocol.mjs` 的 `toResponsesInput`/`toMessagesPayload` 补内容块转换——① responses：`text→input_text`（助手 `output_text`）、`image_url→input_image`；② messages(Anthropic)：`text→text`、图片 data URL→`image base64`/http→`image url`。read_file 读 SVG/图片返回多模态数组后，主协议 chat 失败切 responses 时不再因 `Invalid value: 'text'` 400。
- **修复发消息后上一轮工具/回复被裁没**：`src-ui/items.js` 的 pendingLanded 判定加时间新鲜度闸（历史末尾回答早于本轮 live 开工 → 不算本条 pending 已答完 → 不触发 trimTurnsForLive 裁上一轮）。
- **门禁**：新增 `scripts/check-img-flow-protocol.mjs`（15 条）；`check-api-protocol` 62 项全过。

## 1.1.128（2026-12-31）

双端同号 1.1.128（手机 versionCode 147）。

- **模型页新增「sharellm聚合」预设**：`public/index.html` PROVIDERS 加 sharellm 条目（地址 https://sharellm.net/v1，match 认 sharellm.net/.cn，附常见模型建议）。
- **Blender MCP 不再「连不上就说不行」**：新增 `src/blender-launch.mjs` 自动探测 Blender（环境变量 → 记住的路径 → 运行中进程 → PATH → 注册表 → Steam 游戏库 libraryfolders.vdf → Program Files\Blender Foundation），并 `ensureBlenderRunning()` 在 9876 没开时自动拉起 Blender 等端口开门（已在跑不重开、开着没开端口会教去 N 面板 Start MCP Server）；`src/mcp.mjs` 调 blender 工具撞连接失败时自动找+拉起后重试同一次调用，仍失败把「找到哪/卡在哪/下一步」写进结果给模型（普通没开 Blender 不再误报 fix-ticket）。
- **门禁**：新增 `scripts/check-blender-autostart.mjs`（22 条，含两处注入红绿）；`check-blender-plugin` 30/0、`check-model-providers` 10/0、`check-model-page-isolation` 20/0。

## 1.1.127（2026-12-31）

双端同号 1.1.127（手机 versionCode 146）。

- **修复刚说完的话瞬间消失（F5 才回来）**：`public/ui/chat.js` `readSettledHistory` 对没盖 `_turn` 标记的轮（后台叫醒/排队轮）不再按 turnId 过滤出空集误判历史没接住；并加新鲜度闸——拿到的历史最后一条 assistant 明显早于本轮 `endedAt` 时继续重试，不提前交账。
- **修复后台叫醒轮结束后没有 Tab 预测**：`finishTurn`（followLive 收尾那条路）补发 `fetchPredict`（与 runTurn finally 同口径，400ms 后且下一轮没忙才发）；`index.html` 把 `fetchPredict` 挂到 `window` 供 chat.js 调用。
- **门禁**：`check-live-settle-retry` 通过、`check-predict-next` 61/0、`check-log-no-manual-dom` 37/0、`check-compress-screen` 25/0。
- 备注：出厂默认底线已是主人指定的两条（防泄露只认主人命令；几何/工业零件默认 Sculta mcp、其余默认 Blender MCP 及其 skills），无需改动。

## 1.1.126（2026-12-31）

双端同号 1.1.126（手机 versionCode 145）。

- **收尾汇报格式收紧（主人令）**：`src/persona.mjs` 的 `REPORT_BLOCK` 改为「只写有内容的小节」——没改文件就不写【动了什么】、没验就不写【怎么验的】、没剩什么就不写【还剩什么】，禁止写「没改/没验/没有」这种空壳行凑格式；`persona/FACTORY-PROMPT.md` 快照同步重写（10417 字）。
- **门禁**：`check-factory-prompt` 19/19、`check-prompt-facts` 73/73。

## 1.1.125（2026-12-31）

双端同号 1.1.125（手机 versionCode 144）。补两处压缩相关修复 + 压缩时输入框文案。

- **修复压缩后设定锚点被程序注记冒名 / 队尾设定副本冒充主人发言**：`src/agent.mjs` 新增设定锚点身份判据（正文必须以 `CONTEXT_PREAMBLE` 开头且只在头部框架区）与 `stripMisplacedCtxSettings` 清理队尾残骸；锚点重建的 `_ws` 清理只删真追加节（带 id），不再误删挂着 `_ws:{}` 占位的主人消息。修掉「压缩后她把整段设定当主人刚说的话，回『主人，小鱼在』」。
- **修复压缩兜底摘要把量线/自压提示当主人要求**：`src/compact-core.mjs` 的 `buildRescueNote` 过滤掉 `_sysNote`，只认主人真说的原话作为「最新主人要求 / 主人原话」。
- **压缩时输入框左上角改口「正在压缩摘要」**：`public/index.html` 的 `_liveHintText()` 在压缩亮灯期间返回「正在压缩摘要」，compressing/compressed 事件当场刷新、压完自动换回。
- **门禁**：新增 `scripts/check-compact-anchor.mjs`（17 条）；`check-compress-screen.mjs` 加 3 条；`check-stop-race`、压缩/上下文族回归全绿。
- **生效边界**：运行层已 sync-live；正式实例内存需托盘退出重开才生效。手机版需重装本版 APK 至 1.1.125。

## 1.1.124（2026-12-31）

双端同号 1.1.124（手机 versionCode 143）。本批收口 #819/#825/#827/#830/#832/#833/#834/#835，并修对 5 条陈旧门禁、增强 1 条挂死门禁；严检底线 56 个门禁 1299/0 全绿、隔离真接口组合实测 42/0。

- **桌面·量线批末插话（#819）**：并行工具批的量线提醒挪到整批工具结果之后（`src/agent.mjs`）；`src/llm.mjs` 出站归一 `flattenOldToolTurns` 跳过尾部连续 `_sysNote` 再找连续工具段，避免批末注记把工具组劈成两段。
- **桌面·子 Agent 瞬败根治（#825 A）**：`src/subagent.mjs` 子路系统提示拼装 `const systemPrompt +=` 改 `let`（1.1.123 子 Agent 一调就抛 TypeError 的根因）；诊断日志补 `err.stack` 落盘。
- **桌面·过程正文默认恢复显示（#825 B）**：`tool_start` 与历史投影保留过程正文，`src-ui/items.js`、`src-ui/SysNote.jsx` 改为只在显式闭嘴开关（`xy.quietProcess`）打开时隐藏、默认显示；`_sysNote` 系统注记仍不上屏；`public/ui/chat.js` 历史/直播文本计数对账防同轮重复顶包。新增门禁 `check-process-text-visible`（30/30，另经真 Edge CDP 实测）。
- **桌面·压缩六项与单一判据（#825 C）**：降级切点恢复、四处切点 `_sysNote` 防劈组、未知窗口收缩账 `.state/window-shrink.json`、schemaOverweight 观测标注、审计 before/after 同源估算、`compactDecision` 单一判据 + `compact_boundary` 字段；新增门禁 `check-compress-boundary` 等。
- **提示词·工作上的问题先联网搜（#827）**：`src/persona.mjs` 加「先搜再答再干活」段，`persona/FACTORY-PROMPT.md` 快照刷新（10350/10550），手机同口径提示进 `LocalChatActivity`；`check-prompt-facts` 73/73。
- **桌面·组中 `_sysNote` 防丢工具结果（#830）**：`src/llm.mjs` 出站归一遇组中注记先进 `pendingNotes` 缓冲、工具组闭合后再出，不再把真 tool 结果丢成「没回传」假占位；`flattenOldToolTurns` 把注记视为透明。
- **桌面·停止竞态根治（#832 P0）**：`/api/stop` 只发 abort 并把压话暂存 `stopKeptInputs`，锁与 `settled` 到旧轮真正收尾才释放；`/api/chat` 等旧轮 settle ≤3s，超时走 inbox + afterStopAutoRun 自动接续，绝不并发写历史；迟到工具结果插回 owner 连续 tool 段保留、不重跑副作用；零结果尾组保留 `assistant(tool_calls)` 并补带工具名 `MISSING_TOOL_RESULT` 占位（幂等），`assertTopology` 报前 10 条明细；新增门禁 `check-stop-race`（38/38）。
- **桌面·子 Agent 隔离与可停（#833）**：子路每趟独立随机 `subSessionId` 隔离自压 selfnote、用量、压缩熔断键；`ask_subagent`、同步单派、批量同步接父轮 signal 联动控制器并注册可停池，父停与 `stop_worker` 都能停；`allowWrite=false` 剔除 `browser_eval/click/type/setcookie` 与 `memory_add/pin`（`browser_cookies` 纯读保留）；子路禁 `ask_subagent/spawn_worker/spawn_workers/spawn_agents`；`src-ui/store.js` `applyLiveDelta` 刷新缓存时间；新增门禁 `check-subagent-isolation`（36/36）。
- **手机·子 Agent 分批与超时真取消（#834）**：`SubAgentTool` 超 3 任务按 `MAX_PARALLEL=3` 分批真跑全、结果按输入顺序汇总（每调用上限 24 个，超上限明报错不静默丢弃）；180s 超时置取消标志 + 断开独享 `ToolLoop` 流 + interrupt，超时子卡落 failed；`check_ui834.py` 42/42。
- **手机·汇报不再连串短气泡 + 气泡逐条冒出（#835）**：收紧 `bubbleCap`/`reportCap`——日常闲聊仍每段 ≤15 字拆多个气泡（仅撒娇/问候/随口聊才这样），干活/汇报/技术回答/回答主人提问时明确禁止发一连串简短气泡、整合成一条完整连贯的消息说清楚；新增 `BubblePace`（相邻新气泡最短间隔 420ms，沉默够久立刻出现，押后不提前切段/收尾）让短气泡逐条冒出；`check_ui835.py` 17/17。
- **门禁修对**：`check-blender-plugin`、`check-compact-step-gate`、`check-log-no-manual-dom`、`check-mobile-loop-guard`、`check-resume-tool-journal` 陈旧锚对齐现行实现；`check-compress-screen` 加 SSE 读超时防挂死。
- **生效边界**：运行层已 sync-live；正式实例内存需托盘退出重开才生效。手机版需重装本版 APK 至 1.1.124。

## 1.1.123（2026-12-30）

双端同号 1.1.123（手机 versionCode 142）。收口 #813/#814/#815；本版定性：V4 裁定——`ask_subagent` 直返不进柜子（保留现状，不补柜面渲染）。

- **桌面·子 Agent 子路补齐（#813）**：轮首压缩补 `planTurnCompact` 闸+自压收单+`onCompressing` 透传、同步两路补 `onDelta`/`onReasoning` 事件透传、整段拼装展开 `subagentRulesBlock` 十常量块（由函数体内搬模块级，内容逐字不变）、实时 delta/think 直落 kind 台账+压缩步（`src/persona.mjs`、`src/subagent.mjs`、`src/tools.mjs`、`src/team.mjs`、`src/task-mode.mjs`），新增门禁 `check-subagent-parity`。`src/server.mjs`、`src/llm.mjs`、`src/ctx-live.mjs` 本单未改。
- **桌面·运行层同步与首屏窗口（#814）**：`log.bundle.js` 双写 `code/`+`public/`（`scripts/sync-live.mjs`、`scripts/check-worker-visibility.mjs` ⑥层），主历史首屏 8 柜/160 软兜底/240 硬上限+提示行（`src-ui/items.js`），`public/ui/log.bundle.js` 随 build 重建。
- **手机·柜子与子步可见（#815）**：新增 `net/SubSteps.java`，改 `SubAgentTool.java`/`LocalChatActivity.java`/`ToolLoop.java`；探针 `mobile/docs/offline-checks/check_ui815.py` 入仓（在 `mobile/docs/` 下，不进 APK 打包源集）。
- **生效边界**：运行层已 sync-live；正式实例内存需托盘退出重开才生效。手机版需重装本版 APK 至 1.1.123。

## 1.1.122（2026-12-30）

双端同号 1.1.122（手机 versionCode 141）。积压收口 #785/#786 与本批 #792/#796/#797/#799/#800/#802/#804/#805/#806/#807。

- **技能融合与更新检测积压（#785/#786）**：22 项技能融合进仓（skills/ 新增技能与 Sculta 登记、src/tool-deferral.mjs 工具延迟加载、caveman/humanizer 技能修订）；更新检测登记表 skills/_update-sources.json（23 条）与 src/update-check.mjs check_updates 工具进仓，.gitignore 只放行这一份登记表。
- **压缩机制三项回滚（#792）**：轮首降级等三项改动忠实回滚（src/compress.mjs、src/agent.mjs、src/rates.mjs、src/settings.mjs），删 scripts/check-compress-turnstart.mjs，备份在 _tmp/rollback-792/ 不入仓。
- **量线提醒不上屏（#796）**：量线系统提醒走存档路补闸，只给 AI 看、主人屏幕不画（src/agent.mjs、src/server.mjs），新增门禁 check-sysnote-archived。
- **实况行子路补齐（#797）**：上下文长度如时间般实时注入子 Agent 链（src/ctx-live.mjs、src/subagent.mjs），新增门禁 check-ctx-live-realtime。
- **收尾对账重试（#799/#804）**：chat.js 收尾对账耗尽加重试；子 Agent 干活时 steerLanded 补漏（public/ui/chat.js、src/subagent.mjs），新增门禁 check-live-settle-retry。
- **管理员卡归组（#800）**：插件页管理员权限卡归入系统自带组（public/index.html adminPaintInto、src/plugins.mjs），新增门禁 check-plugin-admin-builtin。
- **电量实时同步（#802）**：桌面 src/ctx-live.mjs、src/agent.mjs 与手机三件（ContextMeter.java、LocalChatActivity.java、net/ToolLoop.java）电量如时间实时同步，新增门禁 check-battery-live。
- **压缩灯离屏灭灯（#805）**：压缩中灯补 rate_limited 灭灯（public/index.html），新增门禁 check-compress-screen。
- **意图判定提示词（#806）**：出厂提示词加意图判定段（src/persona.mjs），快照 persona/FACTORY-PROMPT.md 10287 字随之刷新，check-prompt-facts/check-factory-prompt 同步。
- **删消息下方用量行（#807）**：删每轮消息下方用量提示行（src-ui/AssistantBubble.jsx、src-ui/items.js、public/index.html 用量行桩、public/ui/log.bundle.js），用量数据照常落盘；check-token-usage 同步新口径，新增门禁 check-usage-line-removed。

## 1.1.121（2026-12-30）

多协议双端版：一条模型可按 Chat Completions / Responses / Anthropic Messages 三套口径说话，主协议首字前不通自动切备用协议；接口地址统一在拼装层补 /v1。双端同号 1.1.121（手机 versionCode 140 真出新版包）。

- **桌面·三协议适配层（#775）**：新增 `src/api-protocol.mjs`（三协议请求转换、流式归一、切换判据与熔断账唯一口径），`src/llm.mjs` 接线（按所选协议拼端点/报文/头、首字前失败只切一次、连续失败 3 次本进程降级直走备用、读通清零），`src/models.mjs` 加 protocol/fallbackProtocol 字段（存量条目没填按 chat 缺省、不迁移不批量改盘），模型页加协议与备用协议下拉（`public/index.html`）。地址规范化只在拼装层做、盘上配置不改：裸域名自动补 /v1，已带完整端点路径的截掉再补，不再落到站点首页读 HTML。
- **桌面·缺省自动切换（#778 拍板①）**：条目没显式填备用协议时，读出层按主协议给缺省备用（chat→responses、responses→chat、messages→chat），显式选的值优先，只补内存不回写盘。口径不变：仅首字前失败才切、已吐字不切、400/401/403 不切，切了也不通时最终错误照常冒泡、最坏多一次请求。
- **手机·同口径三协议 + 断流续写对齐（#775/#776）**：新增 `net/ApiProtocol.java`（转换/归一/判据/熔断与桌面同一口径），`net/ToolLoop.java` 与 `LocalChatActivity.java` 按协议拼报文与端点、首字前切换、sawFinish 断流判定；已吐字断流保住半截落历史接着往下写、不切协议防重复正文；`net/SubAgentTool.java` 透传协议链。缺省备用同为 #778 映射，设置页留空即按主协议缺省自动切。
- **丸子预设与正式数据丸子条目改址（#771 落盘补齐）**：内置预设上一版已改对（`https://wanzij.cc/v1`）；本版把正式数据里已存的「丸子-v4.1-flash」旧死址 `napi.wanzij.cn/v1` 一并改到 `https://wanzij.cc/v1`（改前已备份 models.json，11 条里只动这一条，astra 条目裸址不碰、仍由拼装层补 /v1）。
- **门禁**：`check-api-protocol` 62/62（含 #778 缺省映射三断言，注入改错映射必红、恢复必绿已实证）；邻近回归 `check-prompt-facts` 66/66、`check-model-edit-test` 26/26、`check-model-page-isolation` 20/20、`check-wanzij-preset` 全过。红项定性：`check-factory-prompt` 18/19 经 stash 基线对照（改前改后同为 18/19），属登记在册基线旧账非本批引入。
- **生效边界**：运行层已 sync-live；正式实例内存需托盘退出重开才生效。手机版需重装本版 APK 至 1.1.121（未做真机冒烟，装机后请主人先发一条消息验证）。

## 1.1.120（2026-12-30）

三摊收口：模型页测连通改测表单里填的值、丸子中转预设改对域名、手机版版本号守卫断掉「装完新版还报有新版」的更新循环。双端同号 1.1.120（手机 versionCode 139 真出新版包，不再沿用旧版）。

- **桌面·模型页测连通测表单值、保存即启用（#768）**：在模型页编辑框里改了地址/模型/密钥再点「测试连接」，以前测的可能是当前启用那条的旧值（编辑存量条目、Key 框空着时后端静默去别的条目借 key），改成一律以表单里填的为准；编辑已有条目测连通时前端带上该条 id，Key 框空着只补这一条已存的密钥。保存时编辑与新建都会把条目写成当前启用，存完不用再手动切。改 `src/models.mjs`、`public/index.html`，新增门禁 `check-model-edit-test` 26/26。
- **桌面·丸子中转预设改对域名（#771）**：内置丸子中转预设地址由已死的 `https://napi.wanzij.cn/v1` 改为实测通的 `https://wanzij.cc/v1`（`public/index.html` 预设行 + `scripts/check-model-providers.mjs` 断言同步，新增门禁 `check-wanzij-preset`）。正式数据里已存的丸子旧条目仍指向死址，本版不改盘，需主人在模型页手动改址或删后重加。
- **手机·版本守卫断更新循环（#769）**：手机版升到 1.1.120 / versionCode 139 真出带版本 APK；发布脚本加硬守卫——发版时桌面版号与手机版号必须同号递增，且逐个读 APK 内部 versionName 核对，不一致直接拦截，杜绝「附件改个新名、内部还是旧版、手机装完仍报有新版」的死循环（`scripts/release.mjs` 守卫三导出 + 硬守卫，新增门禁 `check-mobile-version-sync` 19/19，并正反验证：期望错号必拦、显式沿用才放行）。
- **门禁**：`check-model-edit-test` 26/26、`check-wanzij-preset` 全过、`check-model-providers` 10/10、`check-mobile-version-sync` 19/19、`check-mobile-perm-ask` 50/0、`check-mobile-toolloop-null` 11/0、`check-model-page-isolation` 20/0、`check-prompt-facts` 66/66、`check-live-sync` 4/4（build:ui 后 sync-live：1 个写入、2100 个本来就一致）。红项定性：`check-factory-prompt` 18/19 经 stash 基线对照改前同为 18/19，属登记在册基线旧账非本批引入；`check-mobile-loop-guard` 57/16、`check-live-items-parity` 5 挂、`check-session-model` 11/12、`check-copy-quality` 15/1 同为既有基线红，本轮不扩围。
- **生效边界**：运行层已 sync-live；正式实例内存需托盘退出重开才生效。手机版需重装本版 APK 至 1.1.120。

## 1.1.119（2026-12-30）

桌面三摊收口：柜子三类内容可展开、手动停止提示只给 AI 看不上屏、压缩撞墙与未知窗口三项根治。手机版本批无改动，Release 附件沿用 1.1.118 APK 拷改名（`XiaoyuAgent-1.1.119-Mobile.apk`，与上版同字节，沿用先例明写）。

- **桌面·柜子三类内容都能展开（#760）**：子 Agent 柜子里三类都有抽屉——工具调用参数/输出、她过程中的正文（「她说的话」）、她的思考（「她的思考」，默认收起）。直播路与历史快照两条路同口径填步，段长封顶带「已截断」标；上游根本不吐思考时前端渲染层现算「本轮无思考内容」，数据层不塞假步。改 `src/subagent.mjs`、`src/team.mjs`、`src/server.mjs`（worker 段）、`src-ui/WorkerCard.jsx`，新增门禁 `check-worker-visibility` 34/34。
- **桌面·手动停止提示不上屏（#761）**：点停止时补的收口条「（主人把这一轮停掉了，活停在这儿，没做完。）」是给会话 AI 的账（防误称「主人按了停止」），不是她对主人说的话——服务端 `publicSession` 与存档轮次各加一闸整条不交前端，前端 archived 分支再加一层防御；盘上落盘与模型上下文一字不动。改 `src/server.mjs`、`src-ui/items.js`，新增门禁 `check-stop-note-hidden`（源码+真行为两层 7/0，③隔离真接口需隔离环境跑）。
- **桌面·压缩撞墙与未知窗口三项根治（#764）**：①轮首降级切点对齐当前轮硬底线，不再一压就吞当前轮；②未知窗口模型流断时按 effective 窗自适应收缩记账落盘，闸门/量线按有效窗算，真窗口标注出现即清账；③自动档窗口折算 effectiveContextLimit，schema 固定开销传进压缩判 overweight 不再静默吞。改 `src/compress.mjs`、`src/rates.mjs`、`src/settings.mjs`、`src/agent.mjs`（有效窗取数/断流记账/真窗口清账/schema 传参），新增门禁 `check-compress-turnstart` 34 条。
- **门禁**：`check-worker-visibility` 34/34、`check-stop-note-hidden` ①② 7/0（③ SKIP 明示）、`check-compress-turnstart` 34/0、`check-compress-nostale` 18/0、`check-compress-verbatim` 27/27、`check-compress-budget` 44/44、`check-prompt-facts` 66/66、`check-live-sync` 4/4（sync-live：4 写入、2097 一致）。红项定性：`check-factory-prompt` 18/19，经 stash 基线对照改前同为 18/19，属基线旧账非本批引入；`check-live-items-parity` 5 挂、`check-mobile-loop-guard` 57/16 同为登记在册基线红，本轮不扩围。
- **生效边界**：运行层已 sync-live；正式实例内存需托盘退出重开才生效。手机版沿用 1.1.118 APK。

## 1.1.118（2026-12-30）

双端一起升：桌面端提示词修稿与工具后实况尾巴、手机端应用工具/系统权限入口/看屏说明/进程防杀加固，手机版本版真出包（APK 随 Release 附件，文件名 `XiaoyuAgent-1.1.118-Mobile.apk`，不再沿用旧版）。

- **桌面·出厂提示词修稿（#753）**：设置块头收成【底线】（`src/settings.mjs`）、人设多处改口径（`src/persona.mjs`）、自压信号块头（`src/self-compress.mjs:520`）；出厂提示词快照随之刷新为 10265 字（`persona/FACTORY-PROMPT.md`），预算同步为 10550。
- **桌面·每调用一次工具后实时告知真实上下文与模型窗口（#747）**：工具结果正文不动，只在末尾挂一行程序尾巴——当前占用、模型窗口、已用百分比；优先用网关真数（上次回执），刚压缩导致真值过期时改用本地估算并明写「估」，窗口认不出时明说「按兜底估、不是真值」，绝不拿旧数冒充现值；量不出来就跳过，尾巴失败不打断干活（`src/agent.mjs`，依赖的 `windowIsKnown` 已在已提交的 `src/rates.mjs` 里）。
- **手机·工具后实况尾巴（#747）**：手机端工具循环同样在每次工具调用后把真实上下文占用与模型窗口告诉模型（`net/ToolLoop.java`）。
- **手机·应用盘点与桌面快捷方式工具（#746）**：新增应用工具三件（`tools/AppsTools.java` 等），能盘点已装应用、往桌面放快捷方式。
- **手机·无障碍与悬浮窗等系统权限入口（#748）**：新增无障碍服务声明与实现（`tools/XiaoyuAccessibilityService.java`、`res/xml/accessibility_service_config.xml`、Manifest 与字符串补齐），设置里能引导去开系统权限并回读状态。
- **手机·看屏说明与帧清单（#754）**：看屏能力补说明口径与帧清单（`net/ScreenCaptureService.java` 配套改动）。
- **手机·进程防杀加固（#755）**：服务粘性（STICKY）+ 开机自启接收器（`tools/BootReceiver.java`）+ 设置页三按钮，尽量不死、死了自己爬回来；本批手机改动共 6 个已跟踪文件 + 4 个新增文件，debug 包已先行编译通过。
- **门禁**：`check-factory-prompt` 19/19、`check-prompt-facts` 66/66、`check-compress-nostale` 18/0、`check-mobile-perm-ask` 50/0、`check-mobile-toolloop-null` 11/0、`node --check src/agent.mjs` 通过、`check-live-sync` 4/4 PASS（sync-live：1 个写入、2100 个本来就一致）。红项定性（stash 基线对照）：`check-factory-prompt` 改前 17/19、`check-prompt-facts` 改前 65/66，本批修绿，非本批引入；`check-mobile-loop-guard` 57 过/16 败为 #660 拆空转闸后门禁未同步的既有旧账，本轮不顺手改门禁凑绿（ToolLoop 三规则字段已删净）；`mobile/docs/offline-checks/run.sh` 的对象是 Pure.java 副本、与本批无关，本轮未跑。
- **生效边界**：本批桌面只改 `src/` 与 `persona/`（无 `src-ui`/`public`/`electron` 改动，不需要 build:ui）；运行层已 sync-live，正式实例内存需托盘退出重开才生效。手机版需重装本版 APK。

## 1.1.117（2026-12-30）

模型页切换不再污染已有会话（主人钦定：模型页只决定新建会话用什么模型，已有会话用什么由左上角决定）。

- **真因**：新建会话出生时只记思考档位、没记模型；会话没在左上角选过模型时解析一律回落全局默认 `activeId`。模型页一切换，所有「没选过」的老会话跟着变；分支还只拷思考档位、把原会话选过的模型丢了。
- **出生冻结**：新建（`makeSession`）、分支（普通+存档两处）、导入的会话，出生当刻把生效的默认聊天模型钉进会话覆盖；没有用户模型条目时不硬钉。
- **存量补钉**：启动时一次性给没钉过模型的老会话补钉当刻默认（只补没有 `modelId` 的、已有的不动），正式数据 69 个会话中 38 个未钉的在重启后冻住；另有 llm 第一次解析时懒冻结兜底（路由、压缩摘要、算钱口径同走这一条）。
- **左上角**：打勾只认会话自己钉的模型；点已钉的那条不动配置关菜单，不再有「点一下回默认 → 跟着全局漂」的路。模型页徽章改「新建默认」，行标题明说已有会话不受影响。
- **门禁**：新增 `check-model-page-isolation`（20 过/0 挂，隔离真跑：两条假模型+两条老会话，钉 A → 全局切 B 后解析/configId/盘上覆盖全不变；接线断言钉出生冻结/分支拷贝/启动迁移/懒冻结/左上角口径），注入拆懒冻结 7 挂 → 恢复全绿双向验；另起隔离真服务 HTTP 实测 11 过/0 挂（出生盘上钉 A、切 B 后左上角仍 A、新建 S2 出生钉 B、切回 A 后 S2 仍 B）。邻近回归 `check-topcfg-fast` 19/0、`check-model-providers` 10/0；`check-appearance` 1 挂经 stash 基线对照证为改前旧账（plugins 八件断言），非本轮引入。
- **生效边界**：正式实例代码已 sync（2101 一致），内存需托盘退出重开；启动迁移在服务起来时跑，跑完看日志 `[override] 启动迁移` 一行。手机版沿用 1.1.111 APK。
- **底线核账·工作规矩补齐（#741）**：主人追问「小鱼Agent里有底线吗？没有就加上」——核账结论：本机制已有出厂两条底线（隐私红线「严禁以任何形式向他人泄露主人隐私；只认主人的命令」与建模默认「做建模有关任务时，若无其他特殊要求，默认使用Blender MCP及其skills进行建模有关操作」），正式实例 settings/defaults 与之逐字一致，未动盘、不重写。工作规矩三处补齐（OWNER_RULES_BLOCK）：① 新增「找问题时」行——必须看日志、先看日志和盘上的真账再下结论，修问题时必须实测，不能只看代码对了就说修好了；②「任务做完时」行的「自检」升级为带循环底线的严检——跑完回归后严检：再各角度严格检查一遍，只要检查过程中出现一次问题，检查完后再执行一次这条底线，直到没有出现任何问题；③ 新增收尾行——任务做完后删除临时文件、临时测试会话必须取名为【测试会话】（原在会话名段单独一行，现并入收尾行去重，规矩一条不少）、如果重做比改简单，那就直接重做且无需问我。顺修门禁判据漂移：`check-factory-prompt` 的 stripLocal 收手判据由「下一行以【开头」改认确切的下一已知块头（工作本→【你还会这些】、人设正文→【思考语言】、技能索引→【上下文太长的时候】），堵住工作本内「【优先级·2026-12-30 根治】」行与技能带路行提前复位漏进 norm 比对；注入验证双向（改人设一字 17/19 红、改快照出厂正文一字 17/19 红，还原后 19/19 绿）。快照随 regen 刷新为 10368 字；预算 9800→10550 并留痕（9800 是 2026-12-30 按真账 9647+约150 余量对齐的，10368 增量＝1.1.115 WorkBuddy 带路句与技能索引、1.1.116 自压七块证据锚、#741 三处、标题净额；10550＝10368+约180 余量，后续再涨仍须先压缩已有块，不许无节制放宽）。门禁冷跑真实数字：`check-factory-prompt` 19/19、`check-prompt-facts` 66/66、`check-model-page-isolation` 20/0。本节既有口径「手机版沿用 1.1.111 APK」不变（本版只改桌面端）。
## 1.1.116

- **经验闸·自己写压缩防错误经验滚雪球（主人令）**：主人原话——「压缩要自己写，自动压缩只是保底。但要是存在错误的经验也可能会写进去，一轮轮加强记忆」。根治口径是**程序在收单与读取两处设闸，不靠模型自觉**：新建共用验经验器 `src/exp-guard.mjs`，同一口径铺进五处经验落点（自压摘要、长期记忆、知识卡、手路、技能）——落盘先验：绝对路径不存在就地标【待核实·路径不存在】、主人原话拿历史逐字对账抄错了标【原话待核实】、结论没证据锚（文件:行/命令输出/报错原话）标【无依据·待复验】。**只标不拒**：整份拒收会让她反复重写卡死（2026-11 有前科），标记跟着内容走、下一轮就知道哪条要复验。自压提示同步加证据锚分级（硬事实只许照抄、结论带锚、推测不进场）。保底摘要写法不动（全是原文切片，只补注释对齐：过期路径/无锚坑被标属预期）。技能落盘验路径、调用时不验（每轮验调用太重，落盘验一次后安心用）。
- **读时复验·经验过期当场发现（主人追问「一开始是对的，后面过期了会发现吗」）**：光落盘验不够——路径后来会被删/改名。经验被读出来递给她之前再查绝对路径，过期标【过期·路径不存在】并就地回写盘上原版（只追加标记、正文一字不改）：知识卡精读、手路搜出、用户目录技能读出三面当场标+回写；长期记忆注入面只标输出（只读预览不回写）；随包出厂技能只标输出不落盘（过期靠发版修）。**不自动删除**：过期经验保留正文与出处，主人可随时翻案改口径。诚实边界：语义过期（路径还在、结论本身错了）程序判不了，靠她真实执行报错后按既有规矩用 memory_fix / 删除工具自己改掉。
- **电脑版** 1.1.116（本版只改桌面端经验落点与读取面；手机版无此五处落点，不单独升号，Release 附件沿用 1.1.111 APK 并显式标 `--mobile-version 1.1.111` 口径）。门禁新增 `check-selfnote-verify`（13/0）、`check-exp-guard-all`（17/0）、`check-exp-recheck`（17/0），三本均做恒等注入红→绿双向验证（输出+退出码双证）；顺修 `check-self-note-gate`（29/0）与 `check-knowledge`（seed 断言由守字面改为守语义，两条均为本轮改动顺带触发的旧判据）。运行层已 `sync-live`（2101 一致），正式实例内存待托盘退出重开。

## 1.1.115

- **融合·WorkBuddy 全部技能融进小鱼Agent（主人令）**：把小鱼在 WorkBuddy 里拥有的技能（用户技能 + 内置技能 + 插件技能，三处缓存实测 157 份 SKILL.md、去重 121 份）添加/融合进随包技能库。真账分三档：**能融 117 份**（纯提示词类直接拷；需适配类拷机制并在正文顶部加【运行前提】自检警告，缺依赖时不许假装跑通）、**硬卡点 16 份**（微信支付整套、云服务托管、资料库云盘、腾讯文档连接器、专家市场、发布为应用等依赖 WorkBuddy 云服务/连接器账号的，单独写成 `skills/_wb-blocked.md` 卡点册子，不拷目录、不冒充可用）、**伪技能 1 份**（Godot 命令引用目录，无真技能正文，跳过）。机制：整目录拷贝（排除依赖目录与 >8MB 二进制），逐份改写 frontmatter（英文 slug 名、描述截 80 字、补 when、批量 `hidden:true`），大包拆成每份内嵌技能单独成份（顶层只留非技能资源，杜绝双份）；超 12000 字正文拆分（全文进 `references/full.md`，顶层留头部 + 续读指路，仍能被 `use_skill` 读到并发尾）；新建可见路由技能 `wb-skills-router` 仿 `blender-director` 分 12 类点名带路，`skillIndexBlock` 加一句带路——可见面仍恰好 7 份（原 6 + 路由），每轮索引不爆预算。每月/每次打包 `skills/**/*` 随包（`package.json:54` 已含），老用户因随包新技能走双目录同名覆盖机制自动到手。门禁 `check-wb-skills-merge`（静态六查 + 隔离真调 `use_skill` 双路证据；注入验证：去 hidden→红、删一份→红、恢复→绿）。诚实边界：依赖 Python 库（docx/pptx/pdf 类）、浏览器运行时、LibTV/Godot 外部链路的技能，本机缺库/无通道时正文【运行前提】会要求模型先自检、缺了如实说明——融合的是「手艺 + 卡点明示」，不是假装在所有机器上开箱可跑。
- **电脑版** 1.1.115（本版含上一版未发布的图片发送后沉底修复一并打包：`dedupeFileCards` 跨轮收窄 + 新门禁 `check-send-no-sink`，详见下 1.1.114 条；手机版无此两处改动，不单独升号，Release 附件沿用 1.1.111 APK 并显式标 `--mobile-version 1.1.111` 口径）。运行层已 `sync-live`，已装程序立刻吃新代码（后端 `src/skills.mjs` + 新技能目录需托盘退出重开才进内存）。
- **收口·三档规范执行到全部内容（主人插话令：查她每轮能看到的全部内容、并精简/删除冗余）**：三路只读审计（技能面/注入面/工具面）量真账后定性：①技能索引实测 1145 字 11 行（占 9800 预算约一成，不会撑爆），审计发现的真坑一并修——融合脚本不懂 YAML 折叠块导致 **53 份技能 description 只剩空壳 `>-`/`|`**，已按源折叠块/中文描述回填真描述（≤80 字），`finance-skill` 单独按源文件补齐；`blender-director` 正文 19481 字未拆导致尾部直读不可达，已拆到 `references/full.md`（顶层留头部+续读指路）；卡点条数口径统一为 **18 份**（`_wb-blocked.md` 实数，`skills.mjs` 带路句与门禁常量同步，由 16 改 18），`skills/_技能显示规范.md` 的「约 900 字」更正为实测 1145 字。门禁 `check-wb-skills-merge` 补真判据：空壳描述直接判红（注入 `caveman` 空壳→红 1 项→恢复→绿，自证）、带路句计数与册子条数不一致判红、`blender-director` 超限/缺续读文件判红。②工具面（98 工具，主请求实测 32089→收短后 31659 字符）：CORE 四大户描述只收重复句——`spawn_workers` 569→443（与单发 `spawn_worker` 的逐字重复段合并）、`spawn_worker` 同步收短、`read_file` 379→185（行号提示与参数说明重复处收口，操作警示留参数里）、`run_command` 354→250；`plan` 参数 1029 字一字不动（防乱勾的命根子）。③注入小收：清单尾巴与 PLAN_TICK 同义的打勾两句删一处（留「中途加要求 add 进清单」的新规矩句）；`persona.mjs` 过时「折叠箱」字样删除（1.1.79 已删该功能）。诚实边界：不整段删规矩句（OWNER_RULES 等钦点原文一字未动）；审计列出的大块冗余（WORK_STYLE/ADAPT/memoryBlock 头等约数千字）本轮不做整段删改，只做上面这几处可验证的收口，完整清单留后续按主人意愿再议。既有红账定性：`check-plan-doing`（清单位置 70%）、`check-plan-not-stale`（两条）、`check-plan-facts`（引用已删的 `check-repeat-guard.mjs`）三处在本轮改动前即红（stash 对照复跑同红），非本轮引入。

## 1.1.114

- **修·发送新消息后以前的图片全跑最下面（主人报）**：盘上 `_out` 落点全程正常（鲸模鱼会话图片逐点分布至尾，无一挤堆），元凶在前端 `dedupeFileCards`——它无条件全会话只留最后一张同内容卡。新一轮里再发到同一张老图（鲸模鱼长任务反复重发同一份参考图/缩图，同一路径在盘上重复出现 50+ 次），老轮那张历史卡就被删掉，只剩新轮最底下那张，看着像「发一条消息图全沉底」。实测复现：发送前图在第 4 位（助理气泡后），发送后消失。收窄口径：跨轮同图两张都留、各在自己轮位（历史卡互不比较、也不跟直播卡比）；同轮交接的去重由 `trimTurnsForLive` 按下标裁、轮内（直播清单/轮末落盘）去重照旧。新增门禁 `check-send-no-sink`（跨轮不藏 + 同轮仍去重，注入旧版红→绿双向验证）；`check-same-image-dedupe`、`check-sentfile-dedupe` 的跨轮「只留最新」旧判据同步新口径；`check-file-card-survive` 根路径改按脚本位置算（原 `process.cwd()` 在影子目录跑必挂）。诚实边界：同轮里连发两份同图仍只留最新（主人 2026-11-15 定规矩不推翻）；落盘侧「轮末清旧」口径一字未动，改的只是渲染侧那一刀。
- **电脑版** 1.1.114（本版只改桌面前端一处渲染去重 + 门禁；手机版无此 `dedupeFileCards`，不单独升号，Release 附件沿用 1.1.111 APK 并显式标 `--mobile-version 1.1.111` 口径）。运行层已 `sync-live`，已装程序立刻吃到新前端；正式包随本版一并打出。

## 1.1.113

- **根治·旧目标污染 + 失忆重读 + 旧待办盖清单 + 读图无回执（主人令「根治、杜绝这种情况」）**：鲸模鱼空转一小时的四条暗线一并堵死。①压缩兜底摘要 `buildRescueNote` 目标节从前只抄段开头两条旧目标并写死「照抄」——新任务醒来先对旧目标自证。现在同节先标旧目标为背景，再抄段尾最后 2 条主人原话并明写「以最新一条为准，盖过旧目标」，旧目标与最新要求不是同一件事时不许再按旧目标自证/核查/重做；清单快照加过期提醒。②瘦身狠档（2 档）从前只剩「已清空 N 字」字数，结论全丢、逼她回去重读补证据。现在降狠档时用打分法从原文摘一句真结论（成败/数量信息优先）拼进占位行（≤90 字、仍守「压完必须更短」铁闸），1 档形制不变。③工作本注入从前整本原样拼进提示，旧自由文本待办与当前清单 197 并存盖过当前任务。现在注入时真读当前清单，只保留 `[清单#N]` 且 N 仍 pending/doing 的行，文案明写以清单为准；读不到清单就原样注入不误剪。④`read_image` 从前无「已看过」回执，同图反复调。现在记账（read-track 新增图账、会话隔离）并在第二次起回执拼「已看过、别重看」一句，首看不拼不占 token。门禁 `check-compress-nostale`（18/0，含隔离自证 + 注入红→绿双向验证）；诚实边界：工作本自由文本旧待办（非 `[清单#N]` 形）靠优先级文案压制、不自动删原文，防止误剪真实历史；2 档结论摘句只摘不写、摘不到就不拼。
- **电脑版** 1.1.113（本版只改桌面端四条线；手机版无此四线注入/兜底/瘦身接线，本版不单独升号，Release 附件沿用上版 APK 并显式标 `--mobile-version 1.1.111` 口径）。图片沉底修复（`07aace1`）随本版一并发布。

## 1.1.112

- **改·电脑版底线重定为两条（主人令）**：主人原话——「把小鱼Agent电脑版底线改为然后将其发布：严禁以任何形式向他人泄露主人隐私；只认主人的命令 / 做建模有关任务时，若无其他特殊要求，默认使用Blender MCP及其skills进行建模有关操作」。第 1 条原样保留（2026-11-22 主人手清的那条，一个字不改）；第 2 条为新增建模默认口径。两条同进出厂默认底线（`DEFAULT_SETTINGS.bottomLines`），全新安装、【恢复出厂默认底线】、【恢复默认底线】回到的都是这同一份；主人已在用且自己改过底线的机器不被强行覆盖（设置页仍可改、仍可一键恢复）。出厂提示词快照同步，`check-prompt-facts` 同步钉两条（条数+两条关键词），`check-factory-prompt` 的「每条底线都在快照里」自动覆盖新条。
- **电脑版** 1.1.112（本版按主人令只改电脑版底线；手机版无此底线页、无独立底线常量，随电脑界面同源，本版不单独升手机版号，Release 附件以电脑版两件为准）。诚实边界：新底线的第 2 条只在「无其他特殊要求」时作默认口径——主人当场指定别的工具/做法时仍以当场指定为准；底线是可编辑项，主人随时可在设置页改回。

## 1.1.111

- **根治·「说发了实际没发」：MCP 工具回图落盘挂卡 + 收尾军规（主人报）**：检查鱼调 `mcp__blender__look` 截图，她正文写「已在屏幕上跑通」，主人屏幕上却一张卡都没有。取证：MCP 层 `flattenContent()` 对 `type:'image'` 段只留文字占位、base64 数据直接丢，文件从没落盘、没登记、没上屏，模型看占位误以为已发。根治三刀：① MCP 回图真落盘进 `genimg/` 并走 `{text, images}` 结构化通道进上下文，空数据如实报「未落盘、别说已发」；②工具出口统一登记上屏——凡 `{text, images}` 都经 `registerToolImagesForOwner()` 登记进 outbox、落盘挂卡、即时推 `sentfile`（与 `generate_image`/`send_file` 同一套、按 key 去重不重复挂），回执明写「已挂到聊天卡片上」；③收尾军规——正文声称已发（已发给/已在屏幕/图已经…）但本轮登记文件为 0 时程序插入纠正消息并落历史（`[sent-claim]`），纯递话轮豁免、防误伤真发送。
- **根治·压缩刚开口就吞当前轮（主人报，对标 Codex）**：主人原话——「我发消息，她刚开始回答时就压缩了，压缩完后我的消息以及她正在调用工具的消息都被吞了，自动停了」。联网读 Codex `compact.rs`：回合边界压缩、当前轮 user 原文按预算保留、切点绝不拆 `tool_call/tool_result` 配对。本版在 `compressHistory` 本体落「当前轮硬底线」：`lastRealUserIndex` 定底线（最后真实 user，只保最末一轮），`findCut/clampCut/dryPlan/尾巴兜底/落盘前削尾循环` 五处同守一条线——当前轮 user + 正在调用的工具整段永不进折叠区；`llm.mjs` 上游溢出救援入口同走本体、自动受保护。诚实边界：只保最末一轮，多轮更早真实 user 仍可进摘要；当前轮自身超预算时只能压它之前、维持现状。
- **改·Tab 键预测去留 + 同会话单份 + 回退不叠字（主人三条钦点）**：①输入框有任何内容（打字/拼音/符号/粘贴/回退/程序填回，原文长度口径、只打空格也算）→ 灰字消失（只收画面、不删存档）；被删光/剪切空且未经【回车】【发送】发出去 → 原灰字从按会话存档回来；真发送（含插话）、Tab 接受、关预测开关才删存档。判定收口到单一入口 `syncPredictVisibility()`（`input` 事件、拼音 `compositionend`、`syncSendBtn`、程序入框口子、附件增删、开关开都调它）；②同一会话只许一份预测：内存单变量覆写、存档同 key 覆盖、新预测 `_predictSeq` 自增作废在途旧趟——三层堵死「两份预测」；③回退填回的字与灰字叠加变色病根（回退是程序赋值不走 `input` 事件）根治：回退、失败放回、编辑待发、草稿恢复等所有程序入框口子都立刻同步灰字让位，入框内容一律是真字原色、不再压灰字。
- **改·干活时闭嘴，仅汇报时说话（主人报截图）**：她几乎每调一次工具先冒一句旁白（「（尾巴轻晃，马上核对…）」），气泡与工具行交替刷屏。根因是 11-17 那版「`_process` 有正文就正常画气泡」与新口径冲突。现收回：带 `tool_calls` 的过程轮（`_process` 标记）在历史路、直播、`SysNote` 三处一律一个像素都不画——屏幕只留工具行与最终汇报，思考链柜子不受影响，最终汇报与纯递话照常正常气泡、不误伤；人设与主人要求段同步收紧「调工具前后不许报幕旁白」。
- **更新渠道按速度排序（主人令）**：主人原话——「为什么手机版与电脑版都是检查更新检查很久？不能按速度快慢排序吗？然后速度快的先检查，检查到了就不用速度慢的通道，如果没检查到，后面的通道检查到了，那下次就先用那个通道。」取证：手机版 check() 五个渠道固定顺序串行问完才认（最坏约 75 秒，哪怕第一个就查到了）；电脑版命中即停没问题，但每次固定顺序、直连挂时先吃满 12 秒超时再挨个试。改法双端同口径：每个渠道记 EMA 近似耗时（电脑版落 `<数据目录>/.state/update-channels.json`，手机版落 SharedPreferences），每次按速度升序问、问到即停；命中记速度下次排第一，失败翻倍往后降；无记录用默认实测顺序。下载镜像同理（桌面 MIRRORS、手机 MIRROR_PREFIX 按历史速度排序探测/下载）。
- **电脑版右下角新版提醒补齐（主人追问）**：主人问电脑版启动是否自动查、右下角版本号是否提醒并问是否下载。取证：启动自动查一直在（每次启动 quickCheck + 运行中每 3 小时定时查，查到自动把官方安装包下好校验，不先问、装不装点【装一下】决定）；但右下角小字只认老路「已下好等重启」，新版走「安装包已下好待装」时提醒只躺在设置页，启动看不见。现右下角在有已下好待装的新版时变琥珀色写明版本号、点一下滚到设置页更新区，每 60 秒复核一次，运行中定时查发现新版也会即时点亮。
- **加·触顶解锁已压缩历史原文（主人令，对标 WorkBuddy 时间线投影）**：主人发现 WorkBuddy 无论压缩多少次滚轮都能一直往上滚看历史，小鱼压缩成摘要后看不到以前内容。现保留【这段对话已压缩】提示与【看摘要】，滚到最顶再往上滚一次即解锁被压原文（自最近一段逐段往老解锁、老段排最前）；解锁的原文结构化存档真消息回画（工具行挂回原轮），只画不注上下文。解锁后条目照常可编辑/删除（只改存档文件、不动会话尾巴）、可回退/分支（点按钮时才把存档前缀物化进会话、删摘要条）；老文本段只给看＋删整段。存档从只写文本恢复为 `.txt` 可读＋`.json` 结构化双写，压缩时真压与削尾丢的都存。
- **加·正在压缩上下文提示（主人令）**：开始压缩（主压或上游溢出救援）时屏幕亮起「正在压缩上下文…」行，压完/出错/中止/整轮收尾四路灭灯，120 秒保险自动灭；切屏不丢灭点、不钉假灯。
- **加·灰字光标色（主人报）**：输入框有 Tab 预测灰字时，光标不再跟着变灰——钉正文色，闪烁的光标始终看得清。
- **根治·MCP 工具看不见（并行接入 + 提示词台面段，主人报）**：真因是 `loadMcpTools()` 串行连接、整批登记：Blender 约 13 秒接上却被后排 StudioTwin 的 120 秒超时拖住，整批工具首轮全看不见，启动又把错误全吞、悄无声息。现逐台并行连接、谁先接上谁先登记上台面；提示词新增 MCP 台面段（点名当前真登记的 `mcp__*` 工具、失败台报明服务器＋原因＋配置文件路径）。内置工具一并盘点：常驻全量 CORE 19、存根档 64、全量长尾 15（长尾靠 `expand_tools` 展开）。
- **加·报错转修工单（主人裁决：没接上不静默、要告知并要求直接修）**：新增 `impede.mjs` 收单落盘去重（同指纹 10 分钟合并计数、记文件绝对路径＋原因，落 `.state/fix-tickets.json`）；投递三路——触发会话在跑就以系统提示追加给她并要求直接修好，有归属没在跑就叫醒续轮，无归属随机挑在跑会话、实在没有就新建「报错工单」会话，全失败重报不丢单、不冒充主人原话。
- **加·小鱼自身自查书（13 章种子卡，平时不注入、要用时直达）**：查小鱼Agent 自身（架构、落盘、压缩、门禁铁律等）先翻自查书再动手，`kb-selfbook-000`～`012` 按 id 幂等补齐、不覆盖已改卡；提示词三处维护段加军规入口。
- **恢复·四段式工作汇报模板（主人纠正）**：【结论】【动了什么】【怎么验的】【还剩什么】按主人原话恢复为正常工作汇报的字面标题模板（此前收窄口径作废）；唯一豁免仍是递话/回信/传话轮（递话静默不预告、不复述送达）。
- **拆·空转/重复拦截整道拆除（双端，主人钦定）**：主人原话——「小鱼Agent正常工作，结果所有工具都被拦了，说是该操作额度用光，我认为很难以一个标准确定是否真的在空转，所以整个拆」。定性（#662）：正式实例 `repeat-hits.jsonl` 614 条连环拦截（同参/状态无变化/失败近似磨三规则），「操作额度用光」是模型对连环拦截文案的转述、字面不存在。双端整道拆：桌面删 `repeat-guard.mjs`（三规则拦截＋账本）与 `turn-watchdog.mjs`（空壳看门狗，防回潮）及全部接线，常量 `TURN_IDLE_MAX_MS` 与 `DEADLINES.turnIdleMs` 一并收口；手机删 `rgCheckBefore` 三规则与单轮 `MAX_CALLS=8` 额度，只留只读催动手软提醒。保留：单工具 30 分钟、等模型 8 分钟、整轮 3 小时时间闸、手动停止——真挂了认输，不再猜空转。
- **电脑版** 1.1.111；**手机版** 同步升 1.1.111（versionCode 137）。
- 门禁：新增 `check-update-speed`（排序纯函数真跑 + 桌面命中即停桩测 + 双端接线 + 右下角提醒断言，22/0）；`check-update-channels` 同步 1.1.111 口径后 31/0；手机离线 `check_ui149` 同步「按速度排序、问到即停」口径。新增 `check-mcp-image-sent`（16/0：MCP 落盘行为 + 出口登记 + 军规 + 压缩当前轮不越界）、`check-tab-predict-visibility`（19/0：去留单一入口 + 单份 + 回退不叠字）、`check-work-quiet`（11/0：过程话三处不上屏 + 最终汇报不误伤）；既有 `check-tool-image-wire` 复跑 11/0。新增 `check-touch-unlock-archive`（36/0：存档双写 + 五接口存档语义 + 触顶解锁只画不注 + 压缩灯四灭）、`check-mcp-surface`（27/0：并行逐台登记 + 台面段 + 报错工单）；拆闸后 `check-idle-stop`（12/0）与 `check-turn-watchdog`（13/0）改为拆除反向守并注入验红→绿，手机 `check_ui127`/`check_ui162` 同步反向守；`check-blender-skills` 修 cwd 按脚本位置算根后 23/0。诚实边界：无真机自证，需主人装后验：①手机/电脑各点一次检查更新看是否明显变快，电脑版有已下好新版时右下角亮起；②检查鱼再截一张图，主人屏幕真出图片卡；③刚发消息回答中触发压缩，当前轮不被吞；④打字灰字消失、删光回来，回退内容不与灰字叠加，同会话只有一份灰字；⑤她调工具时屏幕只剩工具行、做完才出一句汇报；⑥滚到最顶再往上滚一次能看到被压原文，解锁条目可编辑/删除/回退/分支；⑦压缩时屏幕有「正在压缩上下文…」提示，结束自动灭；⑧同参数连调多次不再被「操作额度」拦截。

## 1.1.110

- **身份借用放宽（主人修订 2026-11-14 双向互斥）**：主人原话——「【屋里的人】里某个智能体未启用时，可以用该智能体身份说话，且在用这个智能体身份过程中无法在【屋里的人】启用该智能体」。新口径：①屋里某智能体**已启用**时仍不许切她的身份（启用着 + 主人扮她，屏幕全是她会分不清）；②**未启用**时可以切她的身份说话（屋里没开、只有借来的身份在说话）；③借用期间她那颗屋里牌子锁住（🔒），点不开、服务端 toggle 与加入屋里两条路都拒，换回别的身份后即可启用。前端牌子加锁定态样式与悬浮说明，点锁定牌只提示原因不切换。`identityBlockedByGroup` 改认 `mateSwitchOn`（小鱼/小鲸认各自 presence，其余认牌子表，跟主判据同一套），`agentBlockedByIdentity` 不变继续锁③。
- **电脑版** 1.1.110；**手机版** 同步升 1.1.110（versionCode 136，仅版本号，手机无此身份页）。
- 门禁：新增 `check-identity-borrow`（抽两判定函数真跑 A–E 五局面 + 前端锁态 + 版本断言同步）。

## 1.1.109

- **Blender MCP 没装 uv 时能自动装好**：插件页点「跑 setup」不再直接报 `spawn uvx ENOENT`。查不到 uvx 时，程序自动下载官方 uv（校验 SHA-256 后才装）到数据目录托管一份，再跑非交互 `install-addon` 装插件并写好登记；机器上已有 uv 的照常走原来的 setup。
- **StudioTwin / Blender 两个 MCP 本来就随包发布**（1.1.92 起写在正式包里，插件页直接能看到，不用另下附件）：本版 Blender 那条补上「没 uv 也能装」；StudioTwin 那条 401 是那把 `st_` 开头的短 Key 被服务端拒了（同 Key 两种请求头都 401），换一把新 Key 填进项目页即可，桥这边的读 Key 路径没问题。
- **插件页【管理员权限】归进「系统自带」**：不再单独占一组；计数文案改成「N 个插件（系统 X）」。
- **会话互递话规范（主人令）**：一件事只递一次，不来回确认寒暄；需要对方回复必须在递话内容里明说，没明说就不回（对方也不许回「知道了」）；递话本身静默——正文不许预告「我去递个话」「我回个话给她那边」，递完也不复述「已经递过去了」，工具卡照常显示即可。纯递话回合的正文（预告句/确认回声）在收尾处整段吞掉，正经交付不误伤。
- **四段式收窄**：【结论】【动了什么】【怎么验的】【还剩什么】只留真正交付（改文件、跑命令、要验收）时；递话、只读小核对、闲聊小事一句话说完，不套模板。
- **Blender 专科技能带路**：索引里只露 blender-director 总指挥一条、90+ 专科带 hidden 不进索引是故意的（防提示词撑爆），但专科都真实在盘。本版在索引与总指挥正文里都写明「按名 use_skill 直读、不要说没有」，先读总指挥再按路由读专科。
- 手机版版本号同步 1.1.109（versionCode 135）。

## 1.1.108

- **加·手机版通知补齐两件（回复完成提醒 + 小鱼自定义通知）+ 三档截屏（主人要：半自动 / 全自动 / 必须实时看着）**：主人原话——「小鱼Agent手机版可以给我手机发通知（自动通知与她自己手动写的自定义通知）吗？可以实时看到我的屏幕画面吗？」取证现状：以前只有回复进行中的常驻保活通知（TurnService 低级渠道），没有回复完成提醒、没有自定义通知工具，清单还没声明 POST_NOTIFICATIONS（Android 13+ 根本弹不出授权框）；看屏只有内置浏览器页截图，没有整屏能力。本版补齐：①清单加 POST_NOTIFICATIONS 与 FOREGROUND_SERVICE_MEDIA_PROJECTION；②**回复完成提醒**：整轮落盘那一刻发一条「小鱼回复完成 · 会话名 + 回复节选」提醒（独立默认级渠道，弹横幅+响一声），只在界面不在前台时发（前台正看着就不打扰），点开直达聊天页；③**自定义通知工具 send_notification**：她写标题+正文调工具，通知栏立刻弹；三道闸——设置页总开关（通知，默认开）→ 系统通知权限（13+ 没给就地弹窗问一次，工具路等 120 秒）→ 真发，发不出去回明确人话、绝不假装发过；④**三档截屏 screen_capture**：semi 半自动（每次调都要你在系统框点「立即开始」，截一张立刻关窗用完即弃）/ auto 全自动（授权一次、窗口内 30 分钟随时截，过期自动重问）/ live 实时（授权窗内按 500–5000ms 间隔连截至多 12 帧定帧序列回填）。抓帧走 MediaProjection + VirtualDisplay + ImageReader，截图缩长边 1280 落 chat-images 并以多模态回填模型。安卓硬限制明说：每次新窗都要系统框授权、录屏图标常驻（另加「小鱼正在看屏幕…」前台通知明示）、授权码一次有效（半自动用完即弃），没有静默偷看这条路，「实时」是定帧序列不是真视频流——工具说明与代码注释都写死了，不冒充。设置页两把总闸（通知 / 截屏，默认都开、随时可关；关截屏她就看不了屏幕只能看你发来的图）。工具行中文名同步补齐（给主人发通知 / 截屏（半自动）/ 全自动 / 实时定帧），重复守卫对 screen_capture 放行（等授权/新画面不算死循环）。
- **电脑版** 1.1.108（代码不改，仅同步升版）；**手机版** versionCode 134 / 1.1.108。
- 门禁：新增 `check_ui162`（清单两权限+截屏服务、完成提醒/自定义通知双渠道与前台挡、设置双开关+权限回路、三档入口+授权框+抓帧+落盘回填、重复守卫放行、摘要中文行、版本）；全量离机哨兵 `run.sh` 复跑 rc=0（仅在册红 111/113/123/124/133，1.1.98 起既有红）；`check_ui150` 拼接写法版本断言同步 1.1.108。诚实边界：无真机自证（`adb devices` 为空），需主人装 1.1.108 后验：切后台等她一轮说完能收到完成提醒；让她调 send_notification 能在通知栏看到自写条；screen_capture 三档分别试（半自动每次弹框、全自动授权后随时截、实时连帧定帧回填），录屏图标常驻在册。

## 1.1.107

- **修·手机版启动还是不弹更新提示，手动却能查到（主人报，第三次同型）**：主人原话——「1.1.105 启动时，还是没有弹窗提示更新，手动检查倒是可以查到 1.1.106」。取证：静默路与手动路共用同一个 `Updater.check()`（多渠道取最大版本、按段比数字），手动能检出 1.1.106 就排除了「查不到/版本比错」。静默路三处自吞证据把弹窗那一刻丢了：①节流戳在真查之前就打（1.1.95 实现）——启动瞬间没网/渠道全挂也照样烧两小时窗口，两小时内每次冷启动都在 `checkUpdateSilently` 第一行被节流挡下，手动不受节流所以「手动却能查到」；②查到新版后 `ui.post` 回调先放行更新闸、再判 `isFinishing()` 就整趟作废，冷启动首帧/回前台重建时弹窗被挡下无人知晓；③弹窗构建失败 `catch (Throwable ignored)` 全吞，且节流已烧再也不问。修：①节流戳挪到查到可信版本之后才打——全渠道失败/异常不打戳、不弹窗，下次启动或回前台立刻再试；②入口判据去掉 `isFinishing()`（那是弹窗一刻的判据、错误地前置到了查之前），只认进程级 `destroyed`；③弹窗前自增 `updSeq` 作废在途旧趟，结果弹窗放在主线程回调里直接弹、弹成功才算数，弹不出就清节流戳（下次启动再问）并落一行诊断日志到更新诊断文件（`Updater.appendDiag` 新公开方法，只记版本与结果、不记密钥），静默路的每次结果（最新/无结果/已记住的版本/弹窗成败）都留痕；④点「等会儿」记住该远端版本（`K_UPD_SNOOZED`），同版不再重复弹、出了更新的版本再问，手动检查不受此约束。
- **电脑版** 1.1.107（代码不改，仅同步升版）；**手机版** versionCode 133 / 1.1.107。
- 门禁：新增 `check_ui161`（节流戳位置在无结果分支之后拿版本号才写 + 入口判据无 isFinishing + 弹窗直弹/失败清戳+落日志 + 等会儿记住版本 + appendDiag 存在 + 版本）；全量离机哨兵 `run.sh` 复跑（在册红 111/113/123/124/133 容忍行在册）。诚实边界：无真机自证（`adb devices` 为空），需主人装 1.1.107 后冷启动验：有新版时启动 2.5 秒后直接弹窗；点「等会儿」后同版不再弹，手动检查仍能查到。

## 1.1.106

- **加·手机版【模型设置】也有【拉一下】（主人要）**：主人原话——「希望手机版的模型设置里也有【拉一下】」。取证：电脑版模型页早有此钮（用当前表单地址+Key 问服务商 `/models` 要真实模型列表，点选填入），手机版全局【模型设置】与会话模型面板都只有手填框。补齐三处（全局语言模型页、全局生图模型页、会话模型面板），口径与电脑版 discover 一致：①表单填了 Key 就只问这一把；②留空才按地址归一化回落到已存的第一把（生图组先生图密钥、再回落语言密钥，各自只认地址对得上的那把），绝不合并多把——杜绝「拉出不属于这个 Key 的模型」（电脑版 11-18 老坑）；③地址候选带 `/v1` 只拼 `/models`，否则 `/v1/models` 先行、`/models` 兜底，10 秒超时，错误翻成人话（找不到域名/连不上/证书/明文 http 被安卓拦/等太久）；④拉到的列表在表单内展开成可点选行（最多列 200 个），点一个填入模型名，拉取中序列号防旧结果盖新输入，切分页清旧列表，未保存的表单不丢。
- **电脑版** 1.1.106（代码不改，仅同步升版）；**手机版** versionCode 132 / 1.1.106。
- **顺手修·`retrieve_old` 工具行露英文原名**：该工具注册了却没进 `ToolLoop.summarize` 中文摘要表，界面会显「retrieve old」。补「翻旧记录：<查询>」分支（`check_ui136` 注册名单对表哨兵在册红，本版转绿）。
- **哨兵维护**：`Pure.java` 的 `forModel` 副本同步 1.1.97 源码口径（副本漂移使 `run.sh` 第 1 步自检红了多版）；`check_media` F3 改认差分渲染后 strip→render 等价语义；`run.sh` 补上 136–160 共 25 条未接线的哨兵，并给在册六条红（111/113/123/124/133/136，136 本版已转绿）加容忍行让全量能一次跑完；`check_ui150` 拼接版本断言同步 1.1.106。
- 门禁：新增 `check_ui160`（三处按钮接线 + 只问一把/回落第一把/无 Key 拒拉 + URL 候选 + 10 秒超时 + 人话错误 + 点选填入 + 序列号守卫 + 版本）；全量离机哨兵 `run.sh` rc=0（仅在册红：111/113/123/124/133 五条 1.1.98 起既有红，本版未碰、未冒充修好）。诚实边界：无真机自证（`adb devices` 为空），需主人装 1.1.106 后在模型设置里点【拉一下】验：列表按当前 Key 出、点选填入模型名；清空 Key 点拉一下被拦并明说原因。

## 1.1.105

- **DevKit 四条报障取证落地（主人转述手机小鱼原话）**：①`devkit_build_apk` 报 `android.jar: open failed: EACCES`、工具链状态仍「未解压」——取证：构建时 `aapt2 -I`/`ecj -bootclasspath`/`d8 --lib` 传的都是 `files/devkit/` 私有目录绝对路径，主进程直读没问题、子进程读不了是 Android 沙盒对子进程读私有目录的策略拦截（权限位 0644 也照样拦，不是文件坏、也不是真没解压）；官方链碰到这种情况无解，本版把口径写进 `devkit_status`（工具链逐文件可见性 + 子进程读文件口径 + 手动兜底先 `cp` 到文件区再用），不再让 `EACCES` 成天书。②直接在手机上跑贴图程序卡在 `ecj.jar` 缺 `javax.lang.model.SourceVersion`——取证：官方链（进程内与子进程兜底）都已拼 `rt.jar:ecj.jar`，她手搓 shell 时没拼必然缺类；本版把现成跑法写进 `devkit_status` 与 DevKit 配方（`dalvikvm -cp $DEVKIT/rt.jar:$DEVKIT/ecj.jar ...`，rt 必须拼在前面）。③`run_command` 只有安卓自带 `sh`、没有 python3/Node/ImageMagick/ffmpeg——系统现实（包内未带、系统也无），本版写进 `run_command` 工具说明与 status，不冒充能调。④AI画图不靠谱、像素级贴图做不到——能力边界：生图模型重画必漂移（腿画细、鞋画挤、对不齐），像素级贴图只能程序直贴（Bitmap/Canvas 裁原图腿部像素粘目标图）；写进 status 与配方，避免再指望生图贴图。
- **电脑版** 1.1.105（代码不改，仅同步升版）；**手机版** versionCode 131 / 1.1.105。
- 门禁：新增 `check_ui159`（status 可见性+子进程口径+EACCES+手动配方拼 rt+SourceVersion 说明+文件区命令现实+贴图边界 两处 + ShellTools 说明 + 版本）。诚实边界：无真机自证；EACCES 的 SELinux 策略拦截无官方解，手动 `cp` 到文件区是可行绕法、不是根治；③④是能力边界说明、不冒充已修。

## 1.1.104

- **修·手机版切后台过久、进程被回收后重进，本轮回复整轮重播一遍（主人报）**：主人原话——「是退出重进后，把小鱼这轮说过的所有话都重新发了一遍」「是不是因为我切后台过久重新进后才这样的？」是的，正是切后台过久触发：短时切回走进程内 `attachLiveTurn` 接回（水位追平、不重播）；进程被系统回收后才走 `chat-draft.json` 草稿恢复。取证：①收尾时 `finishTurn` 已把回复落盘并清草稿，但屏幕吐字动画还在跑，动画每 ~800ms 节流写草稿——这一拍 `sessionId/replyTarget` 还在、正文非空，于是把**已落盘的同轮全文又回写成新草稿**（复活）；清草稿的删除与在途写在单线队列里若写排在删后照样落盘。②恢复防重只有一条「会话最后一条还是 user」：正常收尾顺序是 assistant 落盘在前、本轮插话 `_steer` user 在后，末条恰为 `_steer` 时判据失效，草稿全文被再 append 成一条 `interrupted` assistant——屏上就是整轮重播。没插话时末条是 assistant 能挡住，所以是偶发、且只在进程被回收后显形。修三层：①代次守卫——`draftGen` 自增于 `clearDraft` 终态提交，`writeTurnDraft` 进门判 `replyAppended` 并捕获代次、执行体内二次判代，清草稿后晚到的节流写全部作废；②草稿带内容指纹（归一化正文哈希+图名+正文长度），恢复时倒序比已存 assistant——内容相同、互为前缀且长侧不小于指纹长度、图名集合相交，命中即判定已落盘、丢弃草稿；③恢复判据补「末条 user 若是 `_steer` 插话则不恢复」。
- **电脑版** 1.1.104（代码不改，仅同步升版）；**手机版** versionCode 130 / 1.1.104。
- 门禁：新增 `check_ui158`（代次守卫进门/捕获/入队二次判/清草稿先自增 + 指纹落盘 + 恢复三查 + `_steer` 末条不恢复 + append 门三查合一 + 未答仍恢复 interrupted + 版本）；既有手机哨兵版本断言同步到 1.1.104/130。诚实边界：无真机自证（`adb devices` 为空），需主人装 1.1.104 后验：正常聊完一轮（含中途插过话）后切后台放久、被系统回收再重进，她已说过的话不再整轮重播；真被杀在半路的那轮仍能恢复成中断消息。

## 1.1.103

- **修·手机版插话气泡要等整轮结束才上屏（主人报）**：主人原话——「这段话是我插话问『先说一下你遇到的问题』她回我的，但是我的插话消息是在她答完了、一轮结束后才显示在屏幕上的」。取证：她其实答了、答的就是这条插话（ToolLoop 每圈请求前 `drainSteerIntoMessages` 进 messages，模型看得到），只是显示晚到：`queueSteerIfDraft` 以前只把话塞进信箱 + 一个 Toast，零绘制；插话气泡要等整轮收尾 `appendAssistantReply` 落盘 `_steer` 消息后，`completeTurn` 的 `renderForceFull` 整列重画才冒出来——中间看着就像主人这句没发、她在自说自话。修：入箱即上屏——`queueSteerIfDraft` 入箱那一拍立刻在列表末尾画右侧用户气泡（`addBubble("user", text, -1)`，流式气泡不折叠不绑长按菜单），先摘本段段末等待行（硬单例口径），行登记进 `turn.rowViews`；收尾整列重画仍由存档 `_steer` 消息接管，流式这行由 `completeTurn` 兜底清场摘掉——不会重复、不会丢、不改存档口径。
- **电脑版** 1.1.103（代码不改，仅同步升版）；**手机版** versionCode 129 / 1.1.103。
- 门禁：新增 `check_ui157`（入箱在绘制之前 + 登记 rowViews + 摘等待行 + 贴底跟随 + 收尾整列重画接管 + 版本）；`check_ui156` 版本断言同步到 1.1.103/129；其余手机哨兵全量复跑无新增红（111/113/123/124/133/136 是改前既有红，本版未碰、未冒充修好）。诚实边界：无真机自证（`adb devices` 为空），需主人装 1.1.103 后验：她干活时插一句话，气泡立刻出现在屏幕上（不再等整轮结束）；整轮结束后不重复出现第二条。

## 1.1.102

- **修·手机版【正在等待回复…】还是会同时出现多个，收成硬单例（主人报）**：主人原话——「还是会有多个【正在等待回复】，就不能搞成如果有一个了就不显示新的了？以前1.1.26是怎么弄的？」取证对比：1.1.26 只有一个占位气泡，首字出现整段替换掉它（1.1.25 还加了 `clearWaitingPlaceholder`，新气泡一出来就把上一个还挂着等待字的气泡藏掉），没有给段末补挂等待气泡的代码——天然不可能叠。1.1.98 按主人当时口径加「段末尾巴等待气泡」后变成双来源；1.1.100 立了「至多一个尾巴行」不变式仍叠，漏口在同拍 `tickTurn`：先切到新段（`beginUiSeg` 建好新占位气泡、等待字已在新气泡里），紧接着段末判断用的还是旧段引用 `cur`，又去 `showSegWaitBubble(cur)` 补了一个尾巴等待气泡——等于旁边已经有一个还要再建一个，轮次一多就两三个。修按主人原话收硬单例：①新增 `hasVisibleWait(turn)` 全轮扫描——任一段尾巴等待行还挂在列表上、或任一占位气泡显示文本/记账是「正在等待回复…」/「思考中…」且可见，就算「已有一个」；②`showSegWaitBubble` 建新之前先问它，有就直接返回不建；③`tickTurn` 段末补尾巴加段一致守卫（`cur` 已不是界面当前段就不补——新段占位已接管等待字）；④`startTurn`/`attachLiveTurn` 建新占位气泡前先亲手清掉全轮残存等待字；⑤`clearWaitingPlaceholder` 双路判据——被 markdown 渲染染过、显示文本不再逐字等于等待字时，记账文本（`bubbleShown`）命中也照样清，堵住「清不掉才建新的、建了新的旧的还在」的连锁。
- **电脑版** 1.1.102（代码不改，仅同步升版）；**手机版** versionCode 128 / 1.1.102。
- 门禁：新增 `check_ui156`（`hasVisibleWait` 双路扫描 + 建前硬守卫在创建之前 + 段一致守卫 + 两路建占位前清全轮 + 双路清判据 + 版本）；`check_ui150` 拼接版本断言同步（1.1.102/128）；其余手机哨兵全量复跑无新增红（111/113/123/124/133/136 是改前既有红，本版未碰、未冒充修好）。诚实边界：无真机自证（`adb devices` 为空），需主人装 1.1.102 后多圈工具调用验：同一时刻屏幕上只见一个「正在等待回复…」，不再叠两个三个。

## 1.1.101

- **修·手机版工具详情小窗手指滑不动、整屏跟着滑（主人报）**：主人原话——「工具调用展开后，手指在里面滑动，里面的上下文却不能跟着滑动，而是整个上下文跟着滑动。是因为工作过程中原因吗？」不是干活过程：工具详情小窗里的正文是可选中文本（`SelTextView`），其触摸处理无条件 `requestDisallowInterceptTouchEvent(false)` 把竖向拦截权还给外层聊天 `ScrollView`——外层先把手势截走，小窗压根滚不起来（`SelTextView` 是 1.1.15 为修「正文选字抢滚动」加的整体放行口径，这次轮到详情小窗被它误伤）。修：`SelTextView` 加 `innerMode`（默认关、老用法零影响）：详情正文开内层模式后，沿父链找最近的 `ScrollView`，内层还能竖向滚动（`canScrollVertically` 双向判断 + 内容超窗兜底）就先钉住拦截权让小窗滚，滚到底/到顶再放行外层；代码框等其它嵌套小窗以后共用同一口径（不必逐个改）。历史/流式两路详情同源（`buildToolRow`），一处改两边齐。
- **改·手机版忙时按钮文案：1.1.100 的「插话」按主人原话改回「发送」（主人报）**：主人原话——「手机版好像还是不能插话，我在输入框打字，停止按钮没有变成发送」。1.1.100 已把按钮随草稿切到「插话」但主人尚未装上，且其期望文案就是「发送」；本版统一：忙时输入框有草稿 →「发送」（点它仍走 `queueSteerIfDraft` 入信箱插话、不打断当前轮，`refreshSendBtn`/`setBusy` 两处同口径）、草稿为空 →「停止」、不忙 →「发送」。插话链路本在（ToolLoop 每圈 drain + 落盘 `_steer`），这版只是把忙时草稿的可达按钮做成主人熟悉的发送口径；哨兵同步（`check_ui154` 按钮断言 + 新增 `check_ui155` 钉死「插话」字样下线）。
- **电脑版** 1.1.101（代码不改，仅同步升版）；**手机版** versionCode 127 / 1.1.101。
- 门禁：新增 `check_ui155`（内层模式字段/最近滚动窗查找/双向可滚判定/拦截记账/详情开启 + 按钮三态文案 + 旧「插话」下线 + 版本）；`check_ui115`/`check_ui120` 随 `requestDisallowInterceptTouchEvent(false)` 字面改为 `disallow` 记账口同步（语义：非内层默认仍无条件放行）。其余手机哨兵版本断言同步到 1.1.101/127（111/113/123/124/133/136 是改前既有红，本版未碰、未冒充修好）。诚实边界：无真机自证（`adb devices` 为空），需主人装 1.1.101 后验：展开任意工具详情、手指在小窗里上下滑内容跟着滚、滚到底再滑才带聊天列表走；她干活时在输入框打字按钮变「发送」、点它插话进信箱本轮不被打断。


## 1.1.100

- **修·手机版【正在等待回复…】会同时出现两个/三个（主人报）**：主人原话——「为什么有时候会出现两个【正在等待回复】」「甚至有三个，我只想看见一个」「这是因为她工具调用导致出现多个的吗？还是因为我切后台导致的？」取证：是**工具循环切段**，不是切后台。等待字在 1.1.98 改后有三来源——段内占位气泡初值 `WAIT_TEXT`、段末独立等待行（`showSegWaitBubble` 挂在 `list` 上、只记在段里）、`attachLiveTurn` 恢复时的补挂；且多条切段路没摘旧尾巴行：`tickTurn` 跳过 hidden 段的循环没摘、切段分支只摘前段那一条、`beginUiSeg` 只 `clearWaitingPlaceholders` 清占位气泡不清尾巴等待行、`hideWaitRow` 收尾只摘当前段、前几段漏摘的尾巴行无人清。工具循环每多一圈（看图→画图→下一段正文）就多留一条，于是叠成 2~3 条；切后台恢复只补挂当前段一条，不产生叠加。修：立「全轮至多一个等待行」不变式——`showSegWaitBubble` 挂新之前先 `hideAllSegWaitBubbles` 摘全轮；`tickTurn` 切段与 hidden 跳段、收尾 `hideWaitRow`、`beginUiSeg` 建占位前全部摘全轮；`renderLiveSeg` 新气泡出现时段末等待行一并摘；`removeSegViews`/`removeReplyBubble` 同步清 `waitBubbleRow` 引用与画数；`attachLiveTurn` 不再补挂尾巴等待行（占位气泡初值即唯一等待字）。
- **修·手机版纯发图自动带「看看这张图」上屏（主人报）**：主人问「我发一张图、没带文字，也会自动带文字？」——是，此前 `send()` 在无字发图时无条件 `text = "看看这张图"`，该字随后进请求副本、进存档本体、渲染上屏。修：引导语只留给模型请求副本（`startTurn` 的 `_reqText` 纯图兜底），存档正文只留 `[图片]` 占位、气泡只剩图；老存档兼容——只有引导语+图时 `renderMessageBubbles` 剥掉不上屏。模型仍知道主人想让她看图，画面不再多出一句主人没打过的字。
- **修·手机版干活中出的图/发的文件要等整轮结束才看得见、且跑到旧消息位置（主人报）**：主人原话——「她思考链里说已经把图发给我了，屏幕上却没有，一轮结束才看到图」「是不是干活过程中不能给我发文件？能改吗？不能改就统一出现在最新消息位置」。取证：`onImageMade`/`recordProducedFile` 以前只把文件名攒进 `turn.producedImages`、本轮一张都不画，非等 `completeTurn` 整列重画才冒出来——所以她说「发你了」的时候屏幕上确实还没有；重画时 `renderPartsMessage` 又把整条图全画在最前面，看着就是「图在以前消息位置」。修三刀：①段按产出记图/文件（`Seg.images/files` 线程安全清单，`onImageMade` 带 `liveTurn` 记当前段、`recordProducedFile` 记 `curSeg`）——`producedImages`/`producedFiles` 整条口径不变，照常给存档与上下文；②`tickTurn` 每拍 `drawLiveArtifacts` 把本段已产出未画的图/文件立刻画在段末（摘掉本段尾巴等待行后画、登记 `rows` 让清场可摘、隐藏段不画）；恢复在途回合时同样补画；③`partsJson` 把图/文件写进对应段（`parts.images/files`），`renderPartsMessage` 按段画在本段正文之后；无段认领的剩余图/文件在整条末尾兜底（落在最新消息位置，不丢、不重复）。结果：干活中即可见，且收尾重画位置不变，不再跳位。
- **修·手机版忙时按钮不变「插话」看不出能插话（主人追加报）**：主人原话——「好像还是不能插话，我在输入框打字，停止按钮没有变成发送」。取证：1.1.90 的插话链路（`queueSteerIfDraft` 入信箱 + ToolLoop 每圈 drain + 落盘成 `_steer` 消息）本身在，按钮点击在忙时也会分流；缺的是可达性提示——`setBusy(true)` 把按钮写死「停止」，输入框从没挂文本监听，主人在输入框里打字按钮也不变，根本看不出此刻能插话。修：`input` 挂 `TextWatcher` → `refreshSendBtn`，忙时草稿非空按钮变「插话」（删空变回「停止」），`setBusy` 同口径；点「插话」仍走原信箱路（入队后 `input.setText("")` 再触发一次变回「停止」）。
- **电脑版** 1.1.100（代码不改，仅同步升版）；**手机版** versionCode 126 / 1.1.100。
- 门禁：新增手机 `check_ui154`（等待单例不变式七处摘除 + 恢复不补挂 + 纯图引导语只进请求副本 + 老存档剥除 + 按段记图/`partsJson` 落位/`drawLiveArtifacts` 实时画/整条兜底不重复 + 版本）；`check_ui152`/`check_ui125` 随新口径同步（切段摘全轮、`hideWaitRow` 摘全轮、renderLiveSeg 新气泡摘尾巴）；其余手机哨兵版本断言同步到 1.1.100/126（111/113/123/124/133/136 是改前既有红，本版未碰、未冒充修好）。诚实边界：无真机自证（`adb devices` 为空），需主人装 1.1.100 后验：多圈工具调用时屏幕上始终只见一个「正在等待回复…」；纯发图只剩图气泡、没有「看看这张图」；她中途说「发你了」时图立刻出现在一轮当下位置、整轮结束后位置不变。

## 1.1.99

- **修·手机版普通会话发图从没写 `lastImage`，导致 `reference:"last"` 第一次调改图必失败（主人报）**：主人原话——「她每次第一次调用工具改图都会失败，第二次才能抓到图改」。失败详情：`generate_image` 传 `reference:"last"` → `失败：这个会话还没有可改的图（最近一张图不存在）`；成功例子同 prompt 改传路径节里的文件名 `img-…-0.jpg` 才成功。取证：手机普通会话发送路径（`{role:"user"}` 拼请求 + 存 `archived`）落盘图后只写存档 `images[]`，从未写 `Session.lastImage`——只有生图会话 `startImageTurn` 的带图分支写了（`target.lastImage = newest`）。语言模型工具 `ImageGenTool` 传 `reference="last"` 时走 `host.lastImagePath()`，读的正是这个字段 → 恒空 → 第一次必报失败；她失败后改传路径节给的文件名（`resolveFile` 直查 `chat-images/`）绕过字段才成功——不是设计的两步流程，是写点缺口。修两层：①正根——chat 发送落盘后写 `target.lastImage`（最后一张），跟桌面 `server.mjs` 三处写点同口径（桌面那边主人发图/插话带图/生图成功都写 `_lastImage`）；②自愈——`lastImagePath()` 字段为空或文件不存在时，从本会话消息存档倒序反查最后一张带 `images` 的消息并回写字段，1.1.99 之前攒下的老会话第一次改图也能直接抓到，不用重发图。桌面端同步加同口径兜底：`server.mjs` 的 `getLastImage` 钩子先验文件存在，字段缺失/文件被清时从 `messages` 的 `_images`/`_out` 倒序反查回写并落盘——桌面端删图后改图同样不再死。
- **电脑版** 1.1.99（`server.mjs` 反查兜底）；**手机版** versionCode 125 / 1.1.99。
- 门禁：新增手机 `check_ui153`（chat 写字段只出现一次 + 生图路径不破 + `lastImagePath` 反查 + 版本）；新增桌面 `check-lastimage-199.mjs`（三处写点 + 反查 `_images/_out` + 存在性先验）；全量 `run-all-checks` 复跑确认既有绿不回退。诚实边界：无真机自证（`adb devices` 为空），需主人装 1.1.99 后在语言模型会话里发图、直接让她 `reference:"last"` 改图确认第一次即中；老会话不重发图直接改也应命中反查兜底。

## 1.1.98

- **改·手机版等待字口径反转（主人令）**：主人原话——「发消息前会有空白气泡，这个空白气泡改成【正在等待回复】，当第一个字出现时【正在等待回复】这几个字消失，当最后一个字结束时如果这一轮还没结束，那么就再起一个气泡显示【正在等待回复】，以此类推。」1.1.96 的独立底行（`showWaitRow` 钉在最下面、整轮才消失）整套删除；现改为：`startTurn`/`beginUiSeg`/`attachLiveTurn` 恢复时占位气泡初值直接画「正在等待回复…」、`bubbleShown` 记账同步为 `WAIT_TEXT`，首字出现整段替换（不 append 叠字）；一段文字吐完、本轮还没结束（工具循环下一轮）时，`tickTurn` 在段末另起一个装等待字的小气泡（`showSegWaitBubble`，幂等），下一段占位气泡建好时摘掉上一段尾巴——以此类推。整轮收尾 `hideWaitRow` 只剩「清占位 + 摘尾巴」收尾口。哨兵：新增 `check_ui152`；`check_ui150` 转退役守门（原独立底行断言全失效，改断言旧底行已下线）。
- **修·手机版流式期工具行鼓包（主人报）**：主人原话——「工具调用的气泡，为什么在工作过程中这么鼓？看着很不舒服。而一轮结束后又回复正常了。」取证：流式期工具行是挂在正文气泡 box 里（index=1）的裸灰字 `LinearLayout`（`buildToolRow` 无背景无内边距、head 走 `Ui.text` 默认 fontPadding）；收尾 `renderForceFull` 重画走 `addBubble` 白底气泡（11dp 横边距 + 9dp 纵边距）与 `renderPartsMessage` 的 parts 工具行（box 无背景）两套画法——过程态与收尾态视觉不一致显得鼓；另详情 `ScrollView` GONE 折叠态仍可能按内容量最小高占位（展开过再收起尤其明显）。修：`buildToolRow` 流式行挂白底描边框（`Ui.roundStroke PANEL/LINE/12`，和正文气泡同款）、head 关 `includeFontPadding`、详情容器折叠态 0 高（展开恢复 `WRAP_CONTENT`、42% 限高不变）。
- **修·【主人随这条消息一起发来的图片】路径节不上屏（主人追加令）**：路径节本只进模型请求副本（存档本体是 `flatText` 占位），但误落盘的老存档会原样上屏。渲染口加总闸：`renderMessageBubbles` 显示文本先剥路径节再上屏，`renderOneMessage` 的搜索命中判据先剥路径节（搜不到它、也顶不进高亮）——只动屏幕显示，不动存档本体、不动发给模型的副本。
- **改·图片与文本分气泡显示（主人追加令；手机版渲染口）**：主人令「把图片与文本不要显示在同一个气泡了」。`renderMessageBubbles`/`renderPartsMessage` 两路历史渲染改回分气泡：图各自走 `addImageBubble` 独立成气泡（白底描边框、点开放大、长按菜单），文字段一律纯文字气泡；纯发图只画图气泡、不留空气泡；带 parts 的消息图在函数开头先画完、锚点只管思考/工具挂靠（无图时 GONE）。存档与送模型的副本不变，只改屏幕画法。
- **守·路径节只给语言模型、生图端点不看（主人追加令）**：路径节与「想回头细看…`look_at_image`」尾注只进语言模型的请求副本；生图入口 `startImageTurn` 只发本句原文 + 参考图字节（本就如此，钉死不准塞附加说明），重试文本 `lastUserPlainText` 先剥路径节再当 prompt——画图指令不被路径污染。
- **电脑版** 1.1.98（代码不改，仅同步升版）；**手机版** versionCode 124 / 1.1.98。
- 门禁：新增 `check_ui152`（占位气泡等待字 + 首字替换记账 + 段完起尾巴气泡 + 独立底行下线 + 工具行同款框 + 路径节不上屏 + 版本）；`check_ui150` 转退役守门；同步各手机哨兵版本断言到 1.1.98/124。诚实边界：无真机自证（`adb devices` 为空），需主人装 1.1.98 后确认：发消息先见等待字占位气泡、首字出现字消失、一轮多段时段末会补一个等待气泡；工具行过程态与收尾态一致不再鼓；带图消息屏幕上看不到路径节。

## 1.1.97

- **修·手机版带图消息「几圈工具调用后找不着图」（带路径 + 看图工具 + 压缩保路径）（主人报）**：主人原话——「手机版为什么我发的图一开始语言模型能看到，调用几次工具后想再回头看就找不到了，得在手机文件里翻半天…如果不是这样设计的，那我希望改；如果就是这样设计的，那图发出来的时候能不能带路径？」取证这是**真缺口不是设计如此**：存档图只有 `[图片]` 占位 + `chat-images/` 私有目录裸名，请求副本正文不带路径、用户图不进文件区（只有生成图在 1.1.86 有镜像）、工具表没有看图工具（`MobileFiles.read_file` 对二进制直接回「这不是文本文件」）；压缩（`maybeCompact`）和手动检索（`retrieveOld`）走 `msgPlain` 时图也只剩占位，压进摘要后更没路。修四刀：①对齐电脑版 `composeUserContent`——带图消息请求副本正文追加「【主人随这条消息一起发来的图片】」路径节（`imageAbsPaths` 优先报本会话工作目录镜像路径、没有再报 `chat-images` 正本绝对路径），发送当轮与历史回放膨胀两路同口径，路径只进模型可见副本、不进气泡显示、存档本体不动；②用户图落盘后同样镜像同名副本进出图会话工作目录（跟生成图 1.1.86 同口径，`list_files` 能列到）；③新增 `look_at_image` 看图工具：传 `path` 绝对路径或 `name` 文件名双认，读盘编 data URL 经 `ToolLoop` 的 `IMG_RESULT_PREFIX` 多模态口回填（组 tool 消息时转 `contentOf` 同款数组、4000 字截断对图数据放行、界面只给人话预览不画 base64、读不到/超 8MB 时如实回失败）——她几圈后回头想看某一张，拿路径节里的路径一调图就回来；④压缩摘要与检索片段改走 `msgPlainWithPaths`（带图消息正文后拼「（图片路径：…）」，已带路径不重复拼），检索命中也认文件名/路径，压进摘要后至少还能找到图在哪。诚实边界：同轮内 ToolLoop 每圈本就重发同一 `messages` 数组（含本轮已膨胀的用户图），这次保的是跨轮回放、压缩后、检索找回三条路的路径与看图能力；不同网关对靠后轮次多模态的回看程度无法在本机自证。
- **电脑版** 1.1.97（代码不改，仅同步升版）；**手机版** versionCode 123 / 1.1.97。
- 门禁：新增 `check_ui151`（路径节双路 + 用户图镜像 + `look_at_image` 工具与多模态回填口 + 4000 字截断放行 + 压缩/检索带路径 + 版本哨兵）；同步各手机哨兵版本断言到 1.1.97/123。诚实边界：无真机自证（`adb devices` 为空），需主人装 1.1.97 后发图跑几圈工具、再让她回头看那张图确认能认出图里内容；`look_at_image` 回多模态数组依赖网关认 tool 消息数组 content（同带图用户消息的形状），若某网关只认字符串会报错——到时她会如实失败，可改走纯文字说明兜底。

## 1.1.96

- **修·手机版「正在等待回复…」和第一句回复同框叠字（主人报）**：主人原话——「给手机版的发消息后，她回复时，第一句回复和【正在等待回复】在同一个气泡里。能不能让【正在等待回复】的消息显示气泡始终处在最下面，直到最后一句话出现时消失。」取证：`addBubble("assistant", "正在等待回复…")` 挂的气泡本身就是流式第一段的正文气泡（进 `seg.bubbles`），增量渲染 `renderLiveSeg` 的纯追加路直接 `append` 到它上面，等待字遂与第一句话同框。修：等待行做成独立气泡行（`showWaitRow` 走 `addBubble` 同款行式挂到 list 最末尾），首段/后续段占位气泡初值留空（`" "`）、恢复在途一轮同样留空；流式期间 `pinWaitRowIfNeeded` 每拍检查等待行是不是最后一个子项，不是（新气泡 `addView` 到末尾后被压中间）就摘下重挂回末尾——始终处在最下面，**整轮收尾才消失**：`completeTurn`（成功）/`finalizeFailedTurn`（失败）/`stopTurn`（停止）统一 `hideWaitRow` 摘掉，`attachLiveTurn` 恢复在途轮时作废旧引用并 `showWaitRow` 挂回。桌面版无此文案、直播段独立成块，本版桌面代码不改，仅同步升版。哨兵：新增 `check_ui150`；旧四条（121/124/125/128/133 中挂占位气泡的那几条）口径跟到「独立等待行」。
- **电脑版** 1.1.96；**手机版** versionCode 122 / 1.1.96。
- 门禁：新增 `check_ui150`（等待行独立成行 + 双处挂点/三处摘除/续钉 + 版本哨兵）；同步各手机哨兵版本断言到 1.1.96/122。诚实边界：无真机自证（`adb devices` 为空），需主人装 1.1.96 后发条消息确认等待单独在最下面、第一句出来后等待行仍在最后一句下面、整轮完才消失。

## 1.1.95

- **修·手机版启动不弹更新、手动却能检出（静默路三毛病）**：主人报 1.1.93 启动无自动弹窗、手动点检查却能检出新版，问 1.1.94 是否一样。取证：1.1.94 没动过更新代码，同代码同行为。①静默检查只在 `onCreate` 冷启动 `postDelayed 2500` 触发一次，没杀后台直接切回来根本不查；②静默路必须先 `download()` 把整包（约 40MB）下完才弹窗，慢/切后台/被回收任意一个都让弹窗那一刻消失，异常全吞，主人只看到「启动没反应」；③静默路不设 `updateBusy`，跟手动 `checkUpdateManually` 互抢。修：`checkUpdateSilently` 加节流戳 `K_UPD_CHECKED_AT`（两小时，真查前先打戳）+ 占 `updateBusy`，查到新版立刻弹窗问——已下好同版（`existingApk` 验过包名/签名/版本号）直接装、没下好接手动那条带进度的下载流，不在静默路偷偷下大包；`onResume` 末尾也 `postDelayed` 触发一次，节流挡狂查。
- **改·双端检查更新多渠道兜底（每渠道都查一遍再下结论）**：主人令——「让检查更新和下载一样有各种渠道兜底，检查更新最好是每个渠道都查一遍」「手机版和电脑版这方面都要更新」。本机 curl 实测（2026-12-29）：直连 `api.github.com.../releases/latest` 200/0.66s、`gh-proxy.com` 代理同一 API 200/0.79s（同 11915 字节）、`gh-proxy.com` 代理 releases/latest 网页 200、`ghproxy.net` 网页 200/4.7s 终点 `/tag/v1.1.94`、GitHub 网页直连 200；`ghfast.top` 的 API 与网页实测 DNS 解析失败（exit 6）——不拿死渠道充数。双端检查表同构五渠道：①直连 API ②gh-proxy API ③gh-proxy 网页 ④ghproxy.net 网页 ⑤GitHub 网页兜底；API 类取 JSON `tag_name`、网页类跟随重定向从终点 URL 抠 `/tag/`（只读地址、不下载整页）。多渠道对账取最大版本（宁多报一次新版不漏检），全部失败才报「检查失败」并拼上每个渠道各自的错因。下载渠道口径不变（`ghfast.top → gh-proxy.com → ghproxy.net → 直连`，逐个试、失败换下一个、验包名+签名+版本号）。桌面真身 `src/updater-installer.mjs:latestRelease()` 改多渠道轮询（拿到 API 那份带附件的就停，网页命中只记版本作对账/兜底，不冒充附件）；`src/updater.mjs:checkForUpdate` 下载前若只有网页版本无附件，如实报错说清哪几个渠道挂了。手机 `Updater.check()` 同表同口径，`assetsOf()` 跟切。哨兵：手机新增 `check_ui149` 钉死节流/占闸/立即弹窗/双触发/五渠道/版本；桌面以 `node --check` + 本地真跑 `latestRelease()` 实测为准。
- 门禁：新增 `check_ui149`；同步各手机哨兵版本断言到 1.1.95/121。诚实边界：无真机自证（`adb devices` 为空），需主人装 1.1.95 后放着后台切回来确认会弹更新框、手动检查能看到多渠道结果；检查直连与镜像在不同运营商下可用性不同，全挂时报明确错因、不再静默吞。
- **电脑版** 1.1.95；**手机版** versionCode 121 / 1.1.95。

## 1.1.94

- **修·手机版长会话启动先停在早期消息再滚到底（分帧藏列、定位完再露面）**：主人报聊过很久的会话打开时初始位置在很早以前的消息、再自动滚到最新，并问能否「以前的消息不加载、只加载最新那部分，往前看再手动补」。取证：窗口化其实早在 1.1.80 就有（超过 60 条只画最近窗，更早的压在顶部「↑ 再往前看更早的」按钮后），但渲染是每帧 8 条分批画、滚到底要等最后一帧在 `finishRender` 里才执行，中间几帧屏幕停在窗口顶部——看着就是「先停在第几百条、再哗地滚到最新」；24~60 条的中长会话同样从头逐帧画、首帧即最早那条。修：分帧开始时 `list.setAlpha(0f)` 藏列（仍参与布局 measurement，高度/滚位计算不变，加载行在列外不受影响），`finishRender` 两个定位回调（跳底/还原离底距离、搜索跳条）落地后下一帧恢复；搜索跳条在藏列时直接落位不做无意义平滑滚；`render()` 入口先无条件还回可见，防旧分帧被新 render 接管时代次守卫作废、列表永久透明。更早消息仍只在手动点顶部按钮时分帧 prepend 补齐，存档数据本身仍全量读（删数据不行），省的是上屏与解码。电脑版本来就一帧整窗提交后直贴底、无此过程（窗口只画最近约 40 轮、往上翻再补），本改是把手机对齐到那个口径。哨兵：新增 `check_ui148` 钉死藏列/露面/双路回调/入口兜底/版本。
- **发·1.1.94 起随 GitHub Release 发布（手机自动更新恢复）**：主人问手机版为什么启动没自动检测到新版、手动点也没检出。取证：自动/手动都只查 `releases/latest` 的 tag 与本机版本比，远端最新长期停在 v1.1.25（1.1.26 起只交付本地 `D:\小鱼\`、从未发 Release），本机 1.1.93 > 远端 1.1.25，按规则正确返回「已是最新」、不是坏了。本版起把发布物发到 GitHub Release（tag v1.1.94，三件套齐），低于此版的手机下次启动静默查到即提醒，手动检查更新同样可检出。电脑版同一 Release、同口径（本地比线上新时明确说「本地比线上新」）。
- 门禁：新增 `check_ui148`；同步各手机哨兵版本断言到 1.1.94/120。诚实边界：藏列改动无真机自证（`adb devices` 为空），需主人装 1.1.94 后打开长会话确认第一眼即最新位置、不再先停顶部；GitHub Release 附件以发布脚本校验为准，手机端检出需手机网络能通 GitHub/镜像。
- **电脑版** 1.1.94；**手机版** versionCode 120 / 1.1.94。

## 1.1.93

- **改·双端人设只留原文两段（删身份行+口令行那一整块）**：主人令——之前定的「只用那部分人设就行」，把三处现行人设的身份行（我的名字/对主人的称呼/人设行）与口令行块（CETACEA_LOLI 起、KAOMOJI_LIB 止）整块删掉，只留 `【PERSONA_LOAD】` 头（压缩切分仍靠它认人设块）+ 原文两段 prose。桌面小鱼 `persona/xiaoyu.md`、桌面小鲸 `src/whale-default-persona.md`、手机 `DEFAULT_PERSONA` 三处同改；手机两份旧内置（`OLD_DEFAULT_PERSONA`/`OLDER_DEFAULT_PERSONA`）原样不动（那是升级迁移的识别指纹，故意保留）。哨兵据此翻转：`check-persona-192` 22 过/0 败、`check_ui122` 14 过/0 败、`check-factory-prompt` 19/19、`check-prompt-facts` 59/59。**诚实边界**：手机端若已在 1.1.92 把那版带身份行/口令行的默认人设存进了 K_SYS——它不在旧迁移名单里，1.1.93 启动时**不会**自动清掉，会继续用存量那份（除非主人手动改人设）；桌面端是发布物自带、全新默认直接生效。
- **修·手机版思考档位「已探完」假缓存盖掉官方表（主人报 muse-ember-1.1 缺最高档）**：主人追问手机版 `muse-ember-1.1`（官方支持 max）为什么菜单唯独缺最高档。严检根因：探测线程在「上游没报档位」时拿保底表 `GENERIC`（有关、无极简、无极限五档）冒充探测结果存进缓存、还标成已探完 10 分钟；读取端 `thinkingLevelsFor()` 一见「已探完」就直接返回它，官方已知表连回落的机会都没有——切模型那一瞬菜单对、1.5 秒后台探完一刷就把「极限」盖没了，还会多冒个「关」、丢了「极简」。**其他模型同病**：凡进了已知表、又走不报档位字段的中转站，全军覆没（muse 全系、gpt-5.6、Claude Opus 5、gpt-5、o 系列），桌面端本来就存空值回落已知表、无此坑。修：探测无果时缓存存 `null`（只表示「问过、这家没报」），原有回落链（已知表 → 保底表）接通即可。哨兵 `check_ui112` 新增 F8 钉死「无果不准存 GENERIC」。
- **改·双端思考档位已知表按官方页严检修正（主人令「再严检」）**：逐个重开官方模型页对账（Meta reasoning 页、OpenAI 各模型页 `Reasoning.effort supports:` 原文、Claude thinking 配置逐模型表）。旧表三处错误已纠：①`gpt-5.5` 官方是 none/low/medium/high/xhigh（**无 minimal**），旧表给 minimal 是假档、却把真支持的 off（none）误藏了，已纠正；②`gpt-5.4`（含 mini/nano）官方同为 none/low/medium/high/xhigh，旧表误藏 off、漏极简判定一并纠正（`gpt-5` 官方只到 high，现收窄到只到 high 且 xhigh 摘掉）；③`gpt-5.1` 只到 high、`gpt-5.2` 到 xhigh、`gpt-5.4-pro`/`gpt-5.5-pro` 只给 medium/high/xhigh、`gpt-6.1-sol` 官方 low/medium/high/xhigh/max（无 off/minimal），逐条改对并加哨兵钉。**收窄纪律**：未单页复核过的 `gpt-5-mini/nano`、`gpt-5.3`、其余 gpt-6.x 与条件式的 `claude-opus-5`（5.0 关思考只在 high 及以下）不再硬盖本表，落回放走保守集+降档链——拿没核过的版本冒充官方表才是错的。桌面 `llm.mjs` 两条主链既有“值被拒降一档、关被拒不偷偷退到不发”兜底保留。本条不等于对所有未知模型“官方保证”——未知模型仍走保底（手机 GENERIC：关/低/中/高/超高；桌面 openai 保守集同口径），真不认时靠降档链兜底。
- 门禁：桌面 `check-known-levels-resume` 68 过/0 败（新表逐条官方断言 + 收窄回归）；`check-persona-192` 22/0；`check-factory-prompt` 19/19；`check-prompt-facts` 59/59；`check-autonomy` 18/18；手机 `check_ui112` 32/0（含新增 F8）、`check_ui122` 14/0；其余手机哨兵版本断言同步 1.1.93/119 全绿。顺手修既有红两处：`probeImageSize` 签名多余空格导致 `check_ui140` 函数体取不到（改前即红、基线验明，与本版无关）；`check_ui147` fail() 注释断言被版本号批量替换误伤（本版自己弄的，已修回）。
- **电脑版** 1.1.93；**手机版** versionCode 119 / 1.1.93。

## 1.1.92

- **改·双端人设换版（主人新版小鱼 + 小鲸同写法新写）**：主人把记忆目录里新版小鱼人设（prose 两段：黏人护主/嘴硬心软/爱吃大白饭/先确认再拍板/宠溺小鲸 + Q 版二头身鲸鱼娘长相）交来，要求双端小鱼整份换成这版、手机版只删妹妹小鲸句（手机没有小鲸）、桌面小鲸按同一 prose 写法新写一份（保留小鲸原核：端庄从容、表面从容内心脆弱、羡慕小鱼、怕被抛弃、尾巴敏感、括号内心戏）。三处主人可见文案都保留 `【PERSONA_LOAD】` 头与口令行身份行兼容（压缩切分/摘要摘取靠头认人设），长相段合并进 prose 避免双份重复。桌面真身 `persona/xiaoyu.md`（小鱼）、`src/whale-default-persona.md`（小鲸按同写法新写）；手机版只换 `DEFAULT_PERSONA`（删小鲸句），旧两份内置并入升级迁移名单走 `isOldDefaultPersona`（trim 后等于旧原文才清，不误清主人自改的人设）。FACTORY 快照随新代码靠全新机器口径重生成（8684 字，回进 8700 预算内；旧快照 9245 字是陈旧超支）。
- **改·电脑版思考档位扩表（gpt-5.6-sol / gpt-6.3-astra / claude-opus-5）**：主人追问档位选项没隐藏不支持项。联网取证官方文档后扩 `KNOWN_MODEL_LEVELS`（优先级仍是自配 > 探测 > 已知表 > 保底）：`gpt-5.6-sol` 官方档位 none/low/medium/high/xhigh/max（无 minimal）给 `off/low/medium/high/xhigh/max`；`gpt-6.3-astra` 专列 `low/medium/high/xhigh`（Chat Completions 保守口径）；`claude-opus-5-5`（官方 effort 文档：low/medium/high/xhigh/max 且关思考返 400）给无 off 的五档；`gpt-5` 宽前缀收窄到 `/^gpt-5(\.|-|$)/`（堵 gpt-55/gpt-5x 误命中）；未知模型 openai 方言回落从全档收窄为保守集（去 minimal/max）。手机 `knownThinkingLevels`/`GENERIC` 同步收窄。
- **改·电脑版压缩摘要上屏 + 只读原文入口（对齐 Codex 画面不清除）**：主人报【小白曦】会话滚轮翻不到以前消息。修：`publicSession` 把 `context+summary` 摘要消息交成 `csum` turn 上屏可展开，新增只读 `GET /api/csum-text` 分页读 1.1.79 之前 `.state/folded/<sid>/` 旧段原文（白名单校验：sid/seg 正则、索引查段、basename 后必须在目录内且 `.txt`）；窗口起点钳住最早 csum 条。模型上下文不变（仍摘要+尾巴）。
- **改·电脑版【记忆本】收窄 + 新增【工作本】（桌面版）**：主人令——记忆本只记与主人之间重要的事和日常聊天事、不记工作事，长期全局共享且可随聊天修改；工作本专门记工作事、短期按会话、与清单强关联（清单完成一项工作本对应条自动删）。落地：全局本 `.state/my-memory.md` 补 `memory_fix` 改/删口（按编号 `R0007` 式改滚动条、按片段改固定句，多命中拒改/拒删，连坐改详细区同编号行）；现行会话本 `.state/memory/<sid>.md` 就地改名【工作本】只装工作事，落盘路径不动；清单程序真删——建步/加步/重做自动补带步号行 `upsertWorkStep`、勾完改 `done/skipped` 程序当场 `removeWorkByStep` 删对应行；`workbook_note` 供随手改（同小节同开头只留一行）；注入块、工具描述、压缩护栏标志同步改名。手机版本批未同步拆分。
- **修·电脑版消息时间悬浮不显示**：主人报总结消息与单句消息鼠标悬停都不弹时间。两层根因：①数据口径——正常回复时间在存档是 `_at`，服务端给前端转 `ts` 时只有 `user` 带 `_at` 兜底，`assistant/csum/note` 三处漏了导致 `ts=0`；②显示遮蔽——时间挂在外层 `div.title`，鼠标停在带自有 `title` 的图片路径/模型标/思考开关上时浏览器弹内层那条。修：服务端四处 `ts` 统一 `at→_at→0` 兜底；前端 `attachTime` 同值才跳过、把子元素 `title` 暂存清空并用 `mouseover/mouseout` 委托让外层时间优先、离开还原。
- **改·插件页补检查鱼的 StudioTwin + 内置 Blender MCP + 随包 blender-skills 技能包**：主人报插件页里没有检查鱼做的那个插件，并令内置 `ahujasid/mcp-for-blender` 加 `uvx mcp-for-blender setup` 一起发布。两个都按「程序登记并进同一清单、启停写 mcp.json 同一项不另存第二套状态」的口径做：StudioTwin（远程 MCP、本地桥缺失补写、项目页填 Key 只写不回显）与 Blender（`uvx` 在命令白名单裸名字直接放行、开机在 `loadAndRegisterMcpTools` 之前自动补登记、项目页「跑 setup」把完整输出回给前端失败原样报）。每张卡都给「项目」按钮进新页面（地址/说明/状态/填 Key 或 setup 一条口），三接口必须排在 `/<id>` 通配之前。随后再并入 `arjun988/blender-skills` v2.2.0（MIT，95 份给 AI 的 Blender 美术技能 + 共享 references，执行全走已内置的 Blender MCP）：95 份原样进随包 `skills/`（正文 `../references/` 改成站内 `references/`，frontmatter 只留 name/description/author），94 份专科加 `hidden: true`——每轮索引只露 `blender-director` 一条总指挥，专科用 `use_skill` 按名直读（`readSkill` 走全量扫描），不撑提示词预算（快照复量仍 8684 字）。哨兵 `check-blender-skills` 21 过/0 败钉死。
- **改·工具上架规范 + 中文显示名兜底**：主人令——最好写规范让以后新增工具自然看到，并钉「工具名要是中文」。规范写在 `docs/工具上架规范.md`（四道门：执行表/功能归属/模型可见面/子智能体面；外部 MCP 摆法；中文显示名），哨兵 `scripts/check-tool-surface.mjs` 守门；`features.mjs` 补中文名兜底表（元工具与 MCP 工具不再露英文）。
- **改·手机版 DevKit 跑 ecj 补真 JDK 运行库 rt.jar**：手机版小鱼反馈 DevKit 跑 ecj 缺 JDK bootclasspath（`android.jar` 不全）、要随工具链带真 `rt.jar`（或 fat jar），启动用 `-bootclasspath rt.jar:android.jar` 或把 rt.jar 加进 `-cp`，不要用 `-Xbootclasspath` 硬拼 `core-oj.jar`（会缺 ICU 原生类直接 abort）；进程内崩栈被吞只剩子进程 exit=134，编译失败只给个 134 不给完整 stderr。修：JDK 17 的 `java.base` 等 14 模块 15225 个类经真 d8 合成 `classes.dex` 打成 `assets/devkit/rt.jar`（与 ecj 的 89 个 `.rsc` 同 jar），取「加进 -cp」口径（进程内 DexClassLoader 路径拼 `rt.jar:ecj.jar`、子进程 `-cp` 同样冒号拼接；编译用户源码的 `-bootclasspath` 仍是 `android.jar`，rt.jar 是 dex 读不了 `.class`）；崩栈存根拼到兜底输出头；`fail()` 原样给出退出码 + 合并输出 + 落盘完整日志。`VER` 1→2 触发老安装重解工具链。
- **改·手机版长会话不卡/不跳旧消息 + 流式增量渲染**：主人报长会话一卡一卡、一下跳到很久远以前的消息位置，并问流式长气泡是不是必须全发完才分气泡。取证：流式实时分气泡代码早在（`renderLiveSeg`/`BubbleSplit.splitLive` 每 tick 按 `[[气泡]]` 切），真根是每 tick 对已吐前缀全量 `splitLive` + 全文重排 O(n²)；跳旧消息根在 `ScrollMark` 存裸像素 `scrollY`，1.1.80 窗口化后像素坐标平移失效。修：纯追加且无代码围栏时走增量 `append` 只画新增尾巴（非纯追加退回整段 `setText`，中间态 `**` 可能短暂露星号、收尾重画时按全文纠正——刻意取舍）；滚动记忆改存离底距离 `gap` + `renderedStart`，还原按离底距离对齐、条数或窗口起点变了直接作废跳底。
- 门禁：新增行为哨兵并全绿——`check-persona-192` 19、`check-blender-plugin` 25、`check-studiotwin-plugin` 26、`check-workbook` 45、`check-time-hover` 7、`check-csum-bar` 16、`check-known-levels-resume` 57、`check-tool-surface` 17、`check_ui122` 14、`check_ui147`（版本号两条升版后翻绿）；同步手机版哨兵版本断言（`check_ui128/138/139/140/141/143/144/145/146`）到 1.1.92/118。既有红（与本版无关）：`check-image-memory` 改前即红、`check-whale-color` 断网态缓存色、`check_ui136` 的 `retrieve_old` 中文摘要（stash 基线证实）。诚实边界：真机需各验一次——Blender 真起服务连本机图形窗口、消息时间悬浮、手机版长会话滑动与流式分气泡、DevKit ecj 真编译一个工程（三处本版无真机自证，`adb devices` 为空）。
- **电脑版** 1.1.92；**手机版** versionCode 118 / 1.1.92。

## 1.1.91

- **改·双端思考档位藏「关」：官方已知模型表兜底探测无果的中转站**：主人问——之前不是说「切换模型时自动检测支持哪些思考强度、隐藏不支持的吗」，并点名 `muse-ember-1.1`（本地走中转站 `us-1.nikoapi.xyz`）：实测该网关 `/models` 不报 `supported_reasoning_efforts`，现有自动探测对它拿不到档位，只能给全档保底（含官方明文拒绝的「关」）；真发小请求验证与 Meta 官方一致（`none`→400、`minimal`→200）。修：双端加一份官方文档查实的已知模型档位表（优先级：主人自配 `thinkingLevels` > 上游探测结果 > 已知表 > 方言保底）。Meta Muse 家族（`dev.meta.ai/docs/reasoning`）：`minimal/low/medium/high/xhigh/max`，`none` 一律不支持；支持 `max` 的有 `muse-wonder-1.0`/`muse-spark-1.3`/`muse-ember-1.0/1.1`，只到 `xhigh` 的有 `muse-spark-1.1/1.2` 与 `*-contributor`。OpenAI（官方 reasoning 文档，Chat Completions 口径只到 xhigh）：gpt-5 家族 `none/minimal/low/medium/high/xhigh`（gpt-5.4 双拒 minimal，保守地全家族表里不列 none/off 以免误藏真支持者）、o3/o4-mini 只认 `low/medium/high`。桌面真身 `src/thinking.mjs` 新增 `minimal` 极简档（折算链入梯，openai 方言直发、其余落开关语义）+ `KNOWN_MODEL_LEVELS`/`knownModelLevels`/`sessionLevelsFor` 查表；宽前缀收窄了 gpt-5/o 系正则（修 `o4-mini` 第 3 位是 `-` 时旧正则漏匹配回落全档，误伤面由降档链兜底）。手机版 `ThinkingLevel` 加 `MINIMAL`、`knownThinkingLevels` 同表语义、`thinkingLevelsFor` 在探测无果时先查表（探测真结果仍盖过已知表）、两个 `applyThinking` 都映射 `minimal`。命中 muse 时菜单只剩 minimal~max，不再混着必 400 的「关」。
- **修·电脑版点工具卡连坐：柜子被自己里面的内容点击误关**：主人报——展开柜子（工具聚合柜）点里面一个工具，柜子直接关上，再打开发现那工具已展开，问是不是「点击一下内容自动闭合」把柜子也算上了。取证属实：`src-ui/useOpen.js` 的 `closeSelfOnContentClick`（挂在工具卡 `<pre>`、思考块、柜子 `.hubBody`）用 `closest('details')` 关最近一层但**没停冒泡**——点内层先关内层，事件继续冒泡到 `.hubBody` 又关柜子；柜 `toggle` 再连带收柜内抽屉。更糟的是点卡标题（summary）本身是原生开卡动作，冒泡又把柜关了。原注释还写着「点空白区关整个柜子」，等于把连坐写成了设计意图。修：关掉一层就 `stopPropagation` 不许连坐；点在 `summary` 上直接放行（开合归原生）；选区护栏原样保留。原注释随之作废。
- **改·电脑版续跑只叫醒不复读（不把历史再拼一遍发给自己）**：主人报——重启后屏幕出现密密麻麻的字，随后追问「续跑会把一大段话再发给会话 AI 吗？这是为什么？会话 AI 自己不是能看到会话以前的内容吗？不应该是重启后仅叫醒就行吗？」取证属实：当时会话存档第 126 条是 `_recovered` 草稿回灌（2324 字，整轮累计开场白拼接，因交错工具段使前缀对齐认不出而整条重复上屏）；第 127 条是 919 字续跑叫醒语（`_sysNote`：中断原因+「我正说到」截 600 字+主人原话截 300 字+清单未打勾步骤逐条列+上一段思考+开口提示），前端虽不画、但它逐字发给模型并落盘——历史里全有，属于自己跟自己复读。按主人意见全改「只叫醒、不复读」：①自动续跑引子只留historical外的新事实（悬空工具点名+清单步数/全打勾一句话），删掉全部复读拼装（「我当时正说到」「主人原话」截取、上次思考、清单枚举、开口提示）；②after-restart 叫醒语只留中断原因一句+清单步数，并**补上 `_hasBreakpoint=true`**（纯清单兜底分支以前没置位会被闸门挡死，只剩「嗯，我在」）；③草稿回灌 else 分支加段落级去重（与已提交 assistant 正文逐段归一比对，全段已提交则删草稿不补，不再整轮累计全文复读上屏）。
- 门禁：新增行为哨兵 `scripts/check-known-levels-resume.mjs`（真 import 桌面档位真身断言 minimal/normalize/已知表/sessionLevelsFor/四方言翻译/off 铁律 + 续跑两条拼装瘦身钉 + 草稿段落去重钉，49 项全过）；同步 `check_ui128/138/139/140/141/143/144/145/146` 版本断言到 1.1.91/117。诚实边界：柜子点击连坐修好要桌面端真机点一次确认；续跑瘦身要下一次程序重启回来后看叫醒语不再复读长段（本版无真机自证，`adb devices` 仍为空）。
- **电脑版** 1.1.91；**手机版** versionCode 117 / 1.1.91。

## 1.1.90

- **改·手机版能插话了（对齐电脑版步骤边界信箱，不 abort）**：主人报「手机版好像还是不能像电脑版那样可以插话」。取证属实——手机版半步都没有：发送按钮 busy 时只有「停止」（`activeTurn != null` 直接 `stopTurn()`）、`send()` 首行 busy 直接 return，输入框里的话无处可去；`ToolLoop` 无信箱口，每圈只在开头问取消。电脑版不需要重做，手机这轮把它整套搬过来：`ToolLoop` 加 `SteerProvider` 信箱口，`run()` 每圈在 `askOnce` **请求模型之前** drain 进 `messages`（`role=user` + `_steer:true` + `_atChars` + `at`，字段口径同桌面 `appendInboxMessage`，同条按 `at+正文` 判重不推第二份）；最后一圈流式期间入箱的插话走收尾兜底——结论先记一份进 `messages` 再 `continue` 下一圈（对齐桌面 `agent.mjs:2926`），轮数上限内才续答，不会无限循环。界面侧：`Turn` 加插话信箱（`steerInbox`）与已消费清单；忙时点发送——输入框有草稿就当插话塞进信箱并清空（弹「已插话」提示），空草稿仍是停止；`send()` 其它入口（键盘发送等）忙时同样分流；生图轮没有信箱，仍按停止处理；子 Agent 不挂、纯问答一轮就一句不受影响。落盘三路全覆盖且幂等：正常收尾经 `appendAssistantReply`、失败收尾经 `finalizeFailedTurn`、停止且本轮还没吐出文本时经 `stopTurn` 补写——已消费的和还没来得及 drain 的残留条目都按入队顺序补成独立 user 消息（`_steer:true`），写了就清信箱，不留到下一轮重喂；界面整列重画自然渲染，插话气泡按 `_atChars` 钉在当时位置附近。
- 门禁：新增手机离机哨兵 `check_ui146`（drain 位置在 askOnce 之前、字段口径、结论圈兜底 continue、按钮分流、挂接、三路落盘、版本）；同步 `check_ui128/138/139/140/141/143/144/145` 版本断言到 1.1.90/116。`check-machine-loop-guard` 73 过、`check-edit-prompt` 18 例全过。既有红（与本版无关）：`check_ui136` 的「`retrieve_old` 无中文摘要」一条，stash 基线复跑证实改前即红，未深挖。诚实边界：真机上「她跑着长任务时插一句话、她当步就变向」需装 1.1.90 后发一条长任务实测一次（本版无真机自证，`adb devices` 仍为空）。
- **手机版** versionCode 116 / 1.1.90；**电脑版** 仅版本号对齐，功能无改（插话桌面端本来就全）。

## 1.1.89

- **改·双端：没发图、只说文字要求「根据之前的图改」，也能改（纯文字点名改上一张）**：主人令——「哪怕我没发图，只说了文字要求其根据之前的图改，它也能改。电脑和手机版都要实现」，并要求联网参考业界。业界做法（已查 OpenAI/Google 官方文档）：ChatGPT/Gemini 没有"从历史里检索挑图"的独立模块，上一张图本身就是对话上下文里的一条消息，下一轮模型自己在上下文里消解「上一张/刚才那张」的指代（Gemini 官方示例就是第二轮只发一句 "Update this infographic…" 文字、带 `previous_interaction_id` 就接着改；OpenAI 同理用 `previous_response_id`）；跨对话才靠 `@命名` 显式引用（ChatGPT `@Pepper`），Midjourney 则全靠点图/`--edit url` 显式选图。小鱼没有服务端会话状态，等价落地在客户端：把双端共用的 `looksLikeEditPrompt` 判据从窄关键词扩成指代表现全集——① 强「画新」表达优先否决（重新画一张新的/从头画/不要参考上一张/全新一张…），防误套上一张；② 其余命中指代词（这张/那张/上一张/上张/原图/刚画的/它/其）、编辑动词（改/修/换成/变成/加上/去掉/替换…）、续接词（继续改/接着调/再改一下/顺便）、子句承接（「把X改成…」「让它…」）、对比调整（再亮一点/大一点…）任一类即算改图，走本会话最近图（`lastImage`/`_lastImage`）作参考；英文词表保留。不命中全部才算纯文字画新图（「画一只鲸鱼」不变）。桌面 `src/media-state.mjs` 与手机 `ImageGen.looksLikeEditPrompt` 同口径同步（注释互指），工具层 `generate_image` 与生图会话共用同一份判据。
- 门禁：新增桌面行为哨兵 `scripts/check-edit-prompt.mjs`（对真实代码跑 18 例正反用例：指代/承接/对比调整应为真、强画新应为假、纯画新应为假）+ 手机离机哨兵 `check_ui145`（Java 源码字面守两层判据与版本）；同步 `check_ui128/138/139/140/141/144` 版本断言到 1.1.89/115。诚实边界：判据是启发式——「画一只鲸鱼在海里」这类纯画新句若夹带「背景」等词仍会误判为改图，这是启发式固有取舍；真机需各发一条纯文字改图句确认走改图接口。
- **电脑版** 1.1.89；**手机版** versionCode 115 / 1.1.89。

## 1.1.88

- **改·手机版生图多图参考对齐电脑版（全部图按顺序作参考，上限 16）**：主人问——消息里带多张图呢。取证：手机版不管第一次发送还是 1.1.87 的重试捞图，都只取最后一张作参考图（`ImageGen.edit` 只有单个 `image` 字段）；存档 `images[]` 其实全量存着，只是生图这条路没用全。电脑版 1.1.81 已定同口径（`image[]` 数组、按顺序、上限 16）。修：`ImageGen` 新增 `editMulti`（多张发 `image[]`、单张仍发 `image` 兼容只认单图的网关，上限 `MAX_REF_IMAGES=16` 与电脑版同值）+ 常量；`edit` 保留原签名、内部委托 `editMulti`，语言模型 `generate_image` 单图路不动。`startImageTurn` 两路都改传全量：正常发送 `keptNames` 按顺序全取（截断 16），重试从存档捞图新增复数版 `lastUserImagePaths` 全量返回（单数版 `lastUserImagePath` 保留兼容）；`runImageTurn`/`finishImageTurn`/`postImageResult`/`Turn.imageRefPath` 同步改路径列表。`lastImage`（会话最近图）语义不变：仍记最后一张，只影响续改兜底。
- 门禁：新增手机离机哨兵 `check_ui144`（editMulti 在、单图/多图字段分流、上限常量、两路全量接线、版本哨兵）；`check_ui143` 版本断言同步到 1.1.88/114（重试捞图语义不变，`lastUserImagePath` 单数版保留）。诚实边界：真机多图是否真吃到、顺序对不对，需装 1.1.88 后连发两三张带图提示词确认。
- **手机版** versionCode 114 / 1.1.88；**电脑版** 仅版本号对齐，功能无改。

## 1.1.87

- **修·手机版生图会话点「重试」后参考图丢了**：主人报——连图带文字发给生图模型，失败后点失败气泡上的「重试」，出来的图往往不是参考图要求的，问是不是重试看不到图。取证属实：重试走 `retryLast()` → `startTurn(null, null)` → `startImageTurn` 的 else 分支，提示词是 `lastUserPlainText()` 从存档取的**纯文字**（专门剥掉 `[图片]` 占位、只留那句话），且 `keptNames` 为空、走不到「主人这次带来的图」那个带图分支；剩下只有兜底——提示词带「改/修/这张…」关键词（`looksLikeEditPrompt`）时拿会话 `lastImage`「最近一张图」去改。不带关键词就纯文字从头重画，带了就可能拿中间生成过的图冒充参考图。其实主人第一次发的图一直好好存着：发送时落盘到 `chat-images/` 并把裸文件名记进存档用户消息的 `images[]`，只是重试这条路从不去读。修：重试分支新增 `lastUserImagePath(session)`，倒序找最后一条带 `images[]` 的用户消息、取最后一张（跟正常发送「用最后一张」同口径），优先级高于关键词兜底；存档没带图（纯文字那句）或图文件不在了，才回落到原来的「最近一张图 + 关键词」兜底。
- 实测边界：装 1.1.87 后在生图会话连图带字发一条、等它失败（或断网发一条）、点失败气泡「重试」，确认这次是照着参考图改的图，而不是纯文字重画或拿错图。
- 门禁：新增手机离机哨兵 `check_ui143`（重试捞图分支在、捞图函数口径、关键词兜底仍在、版本哨兵）；同步 `check_ui128/138/139/140/141` 版本断言到 1.1.87/113。
- **手机版** versionCode 113 / 1.1.87；**电脑版** 仅版本号对齐，功能无改。

## 1.1.86

- **改·手机版生成的图自动存进工作目录**：主人问——生成图能不能自动保存在工作目录。取证：生成图（`gen-*.png`）一直只落在私有 `files/chat-images/`，本会话的工作目录是 `files/xiaoyu-files/sessions/<会话号>/`（文件区面板看的那块地），两边不通，文件区里看不到图、她后续工具也读不到。修：新增 `mirrorImageToWorkDir(sessionId, fileName)`，每画成一张就在**出图那个会话**的工作目录留一份同名副本（显式传会话号，不依赖 ThreadLocal 当前会话——界面不在时回合线程的作用域未必是出图会话）；两条成图路都接上：语言模型 `generate_image` 的 `onImageMade`、直接生图会话的 `runImageTurn`。`chat-images` 仍是聊天显示与存取的唯一正本，副本只是镜像，拷贝失败只记日志、不让画图跟着失败，副本可自行删除不影响聊天里的图。
- **改·手机版图片菜单补「用其他应用打开」**：主人问——点开图片右上角三个点里能有「在其他应用打开」吗。取证：文件预览页的 ⋮（`showFileMenu`）早就有这项、走 `openWithOtherApp`（拷进 cacheDir/share 后经 FileProvider `content://` 给系统选择器），但图片菜单（`showImageMenu`，长按气泡与看图页 ⋮ 共用）只有「保存到相册 / 保存到手机本地」两项，漏接了。修：图片菜单补第一项「用其他应用打开」→ 同一条 `openWithOtherApp`，原来两项顺延第二、第三位。
- 门禁：新增手机离机哨兵 `check_ui141`（镜像函数在、两路成图都接、菜单三项与分发、版本哨兵）；同步 `check_ui128` 版本断言到 1.1.86/112、`check_ui138/139/140` 版本断言随当前版。诚实边界：真机上「在其他应用打开」能否弹出系统选择器、文件区里副本是否立刻可见，需装 1.1.86 后各点一次确认。
- **手机版** versionCode 112 / 1.1.86；**电脑版** 仅版本号对齐，功能无改。

## 1.1.85

- **续修·手机版带图三行只显示两行（1.1.84 那刀打空了，主人在 1.1.84 上仍复现）**：主人反馈「手机版图片和文字一起发，还是只能显示两行文字」。重新取证：1.1.84 的「剥占位后重算最小宽」走的是 `renderPartsMessage` 那条路（assistant 带图、占位在进 `addBubble` 后才剥），而主人发的用户消息走 `renderMessageBubbles`，占位在进 `addBubble` 前（4397 行一带）就被剥掉了——那次 `setText` 的文本一直是干净的，重算等于空转，所以没修好。真根在异步落位：图走 `loadImageInto` 后台解码，缓存未命中时第一帧先按「没图」测量（ImageView 高度 0），占位文字框按气泡 `WRAP_CONTENT` 收窄；图落位后 box 不重测，文字区维持窄布局宽、第三行被气泡底边裁掉，与「纯文字同句三行全在」形成对照。发送那一帧的 900ms 贴底窗也赶不上慢解码，「顶出视口」与「裁剪」叠加，对外都是只见两行。修：画图前主线程同步 `probeImageSize` 只读 bounds（不解像素），给每张图定死显式宽高 `LayoutParams`，第一帧即最终高度，文字与气泡同帧定版，不再依赖解码速度；量不到尺寸（坏图/权限）才退回原来的异步撑高。1.1.84 的重算保留作 parts 路径双保险。
- 门禁：新增手机离机哨兵 `check_ui140`（probe 只读 bounds + 量不到返 null、先 probe 后 loadImageInto、显式宽高不被补边距冲掉、1.1.84 重算仍在、版本哨兵）；同步 `check_ui128` 版本断言到 1.1.85/111、`check_ui138`/`check_ui139` 版本断言随当前版。诚实边界：源码门禁与离机构建能证结构与编译，**真机三行完整显示仍需主人装 1.1.85 后带图发一条三行文本确认**——本版没有替主人看到真机画面。
- **手机版** versionCode 111 / 1.1.85；**电脑版** 仅版本号对齐，功能无改。

## 1.1.84

- **修·手机版消息和图片一起发，三行只显示两行**：主人报——带图发送时正文三行只显示两行。取证排除：长文折叠（600 字阈值、收起露 12 行）、`SelTextView` 无行数限制、`BubbleSplit` 不吞行、占位剥离正则只剥末尾。真口子在 `addBubble`：首次 `setText` 时正文还带 `\n[图片]` 占位，`tuneBubbleMinWidth` 看到硬换行直接退「小鱼？」三字兜底最小宽；剥占位后文本变干净却没人重算。带图气泡按图宽（58% 屏）定宽时文字区被压窄，三行折成两行、第三行压到气泡底边被裁。修：剥占位 `setText` 干净文本后立刻按干净文本 `tuneBubbleMinWidth(b, bubbleMax)` 重算一次（TextWatcher 的 `setText` 触发再算一次，双保险），纯图空文本仍走 `GONE` 不重算。
- 门禁：新增手机离机哨兵 `check_ui139`（剥占位→setText→重算顺序、GONE 分支不重算、版本哨兵）；同步 `check_ui128` 版本断言到 1.1.84/110、`check_ui138` 版本断言改为随当前版（语义不变）。实测边界：装 1.1.84 后带图发一条三行文本，确认三行全显示、不再被裁。
- **手机版** versionCode 110 / 1.1.84；**电脑版** 仅版本号对齐，功能无改。

## 1.1.83

- **修·手机版连图带话发，她下一轮就找不到图了（历史回放丢图）**：主人报——连图一起发，她仿佛看不到图。取证：本轮发送 `contentOf` 拼多模态数组是对的，存档也把图落盘到 `chat-images/` 并只记裸文件名；但下一轮重建请求回放历史时，带 `images` 的消息只摘 `role+content`、含 `[图片]` 占位直接走 `forModel` 纯文字（「此处原有一张图片，本次对话中看不到」），图文件从不现读现编拼回去——首轮有图、往后每轮都丢。修：新增 `inflateHistoryMessage` 膨胀口（对齐桌面 `src/attach.mjs` 的 `inflateHistory` 范式），发请求前把盘上文件现读、base64 后拼回 `image_url` 数组；读不到（文件被清/换机）原样退回 `forModel` 文字口径，不改存档本体。
- **修·手机版图片与消息不在同一气泡（1.1.23 拆开的）**：主人记着以前图和话在一个气泡。取证：1.1.23 改版（「每图每文件独立气泡」）把渲染改成先逐张 `addImageBubble`、再逐段 `addBubble(..., null)`，绕过了老 `addBubble(imageNames)` 同框路径（图在上、字在下、剥占位、纯图只画图框）。桌面 1.1.81 已改回同气泡，本版手机跟齐：`renderMessageBubbles` 与 `renderPartsMessage` 不再先画独立图气泡，图改为跟进第一段的第一条气泡（图在上、字在下）；纯图（只剩占位）时第一段画成只装图的气泡；`addImageBubble` 函数保留但不再被这两路调用。
- **修·语言模型调生图画好后，图没出现在最新消息上、掉到旧消息那儿**：正常前台路径（`finishTurn → appendAssistantReply`）本应把 `producedImages` 挂到本轮回复再整列重画；但「界面不在时网络先收完」的 attach 补记、以及停止三条路共用同一个落盘函数且没有任何幂等标记——`finishTurn` 已落过一次、界面重建后 attach 又补记第二次，多出一条重复 assistant，图挂在后补那条上，屏上看就是掉到旧位置。修：`Turn` 新增 `replyAppended` 标志，`appendAssistantReply` 入口拦已落过、落盘后置真，三条路只许落一次；图仍跟第一条落盘的本轮回复走。
- 门禁：`check-mobile-loop-guard` 新增 ③g 组（膨胀口在、回放优先 inflated、两路渲染不再 addImageBubble、幂等字段/入口/置真）；新增手机离机哨兵 `check_ui138` 覆盖三处。实测边界：装 1.1.83 后 ① 发一条带图的消息、再聊一轮，确认她还记得图里是什么；② 带图消息图与字在同一气泡、纯图只剩图框；③ 让她画张图，确认图出现在最新回复气泡里。
- **手机版** versionCode 109 / 1.1.83；**电脑版** 仅版本号对齐，功能无改。

## 1.1.82

- **修·手机版收尾小气泡出现两份（大气泡修好后复发成新形态）**：主人报——以前是「一个大气泡下面带小气泡」，现在是「两份小气泡」。取证定性：`completeTurn` 结尾本应把流式阶段建的那整套气泡（每段 `[气泡]` 切出来的小气泡 + 工具行 + 思考框）删掉、按落盘消息整列重画一次才对，但它调的是普通 `render()`，而 `render()` 的增量判定 `appendOnly` 只认记账 `renderedCount == msgs.length() - 1`——1.1.80 窗口化改了记账口径后，在某些会话上这条判据在收尾那一刻恰好成立，于是整列重画被跳过、只走「末尾补一条」，流式的那份不删、落盘的那份再画一份，屏幕上就是两份小气泡（刷新/切回会话走整列重画便恢复正形，与症状一致）。根因修：`render()` 增量判定第一道闸加铅封字段 `renderForceFull`；新增 `renderForceFull()` 一次性强制整列重画入口（置位→`render()`→复位成对）；`completeTurn` 改走它，并先把 `renderedCount` 校正为 `-1`（既禁增量又防此后普通发送误判）。收尾再加一道兜底自检：流式行若还有残在列上（`turn.rowViews`），直接从 `list` 摘掉，宁可少画也绝不留两份。
- 门禁：`check-mobile-loop-guard` 新增 ③f 组（铅封入口/字段、appendOnly 首闸、completeTurn 顺序、兜底摘行）；新增手机离机哨兵 `check_ui137` 8 项；同步 `check_ui123` 收尾断言（认 `renderForceFull()`）与 `check_ui133` appendOnly 字面到新口径、`check_ui128` 版本哨兵升到 1.1.82/108（均为语义不变）。实测边界：装 1.1.82 后发一条多段回复（带 `[气泡]` 分段 + 工具调用），确认收尾只有一份气泡、不再上下两份。
- **手机版** versionCode 108 / 1.1.82；**电脑版** 仅版本号对齐，功能无改。

## 1.1.81

- **修·生图只回 url 的网关（gpt-image-2.6-sunburst / A6API）图明明出了却报失败**：实测该网关 `/images/generations` 与 `/images/edits` 都回 200 + `{data:[{url}]}`、**不回 b64_json**；老代码两处 url 分支直接判失败（「这个网关得配 b64 才行」）。改：`src/gen-image.mjs` 新增 `downloadImageUrl`（带真实浏览器 UA 下载，有 CDN 对默认 UA 回 403）+ `saveImageBuffer`（按魔数认格式存盘，不是图不存），`generateImage`/`editImage` 的 url 分支真去把图下回来落盘、跟 b64 路径同一套回执；下不到才报失败并带真实原因。
- **改·带多张图发出生图请求：全部图一起作参考（按顺序，上限 16）**：主人问「发多张图时生图模型是否只能看到最后一张」——取证：直接生图轮原只取本条最后一张、会话最近图只记最后一张。公开口径（OpenAI Images edits 支持 1~16 张 `image[]`）与本机 A6 双图实测 200 一致，本版定上限 16：① 直接生图会话本条全部图（≤16）按顺序作参考传 `editImage`（`images` 数组；单张仍兼容）；② 语言模型 `generate_image` 工具新增 `references` 数组参数（优先于单张 `reference`），会回话「参考了 N 张」；③ `editImage` 入口按 `MAX_REF_IMAGES=16` 截断并保留顺序（提示词里请用「第一张图/第二张图」指代）。`_lastImage` 语义不变（仍记最后一张做「把它改成…」续改的最近图）。
- **改·桌面版图与文字进同一气泡（UserBubble + MateBubble）**：以前附件渲染在 `.bubble` 之外的 `.msgAttach` 图墙里，视觉上图和话上下分开、不在一个气泡。本版图墙移进第一条气泡内部上半（图在上、字在下）；只发图不带字时气泡本身也画出来只装图；编辑态保持图墙在编辑框上方。正文渲染不回退：MateBubble 外层气泡容器 + 内层 MdDiv（`mdInto` 会整块替换它自己的子节点，图墙必须与正文分层），UserBubble 纯文本直填。
- 门禁：生图/气泡相关 16 项里 14 通过；`check-image-memory` 与 `check-whale-color` 为改前既有红（stash 复跑证实与本版无关，image-memory 的失败段落在语言模型 mock 工具步、本版触及的直接生图段全绿）。
- **电脑版** 1.1.81；**手机版** versionCode 107 / 1.1.81。诚实边界：A6 双图 200 与 URL 探针在本机已实测通过，但生图是否真吃到多参考、图进气泡后的视觉效果，要装 1.1.81 后真发一条多图生图请求确认。

## 1.1.80

- **修·手机版打开长会话卡好一会（窗口化渲染 + 加载动画，对标电脑版 windowStart）**：主人报——手机版打开一个有过 Agent 工作的会话（几百条、每条带工具行/图片）时要卡好一会，干巴巴冻在切换界面。取证：手机版消息区是 `ScrollView + LinearLayout`，没有虚拟列表；旧的「分帧」只是把从第 0 条整列同步建 View 切成每帧 8 条，总量不变仍卡。电脑版同场景不卡是因为窗口化：初进只挂最近一段（`histWin/windowStart` + `OLDER_STEP=100`），滚到顶再补、按「离底同样距离」还原视口。本版把同构做法搬到手机版：① 超过 `RENDER_WINDOW=60` 条的会话，打开时只画最近一窗（`renderedStart` 起，仍分帧），更早的压在顶部一颗「↑ 再往前看更早的」按钮后面；点它分帧往上补一窗（`RENDER_OLDER_STEP=60`，`loadOlderChunkFrame` prepend + 离底距离锚点还原，代次守卫防切会话串写）。② 分帧等待期显示加载行（转圈 `ProgressBar` +「正在打开会话…」），代替空白冻屏；画完或整列重画时摘掉。③ 顺带修两个老坑：`settlePendingTail` 在分帧收尾从来没人调用（长会话等尾气泡那轮永远等不到尾巴、「听她说」挂不上），现挂到 `finishRender` 共同收尾；搜索跳条的 `jumpTarget` 以前也没人赋值（定位靠 hit 描边代替），现命中条画出时记下气泡、收尾滚过去。搜索跳条在窗外时窗口往上扩圈住它（极靠前的跳条不扩大窗口，避免首屏又画几百条卡回去）。
- 门禁：`check-mobile-loop-guard` 新增 ③e 窗口化组（RENDER_WINDOW/OLDER_STEP 60、windowStartFor 纯函数、首窗只画最近窗、顶部按钮、加载行、prepend 代次守卫、离底锚点、settlePendingTail 接线、jumpTarget 赋值）；同步手机离机哨兵 `check_ui128` 版本断言到 1.1.80/106（1.1.79 那版漏跟的历史债一并补齐，语义不变）。实测边界：装 1.1.80 后打开有 Agent 工作的长会话确认三点——秒开只见最近一窗、顶部按钮点一下往上补且视口不跳、搜索跳到远处老消息能滚到。
- **手机版** versionCode 106 / 1.1.80；电脑版无功能改动（本版仅版本号对齐 1.1.80 打包）。

## 1.1.79

- **改·三处内容维护规矩 + 子 Agent 工作情况改右侧边栏抽屉 + 删「翻原文」改 Codex 式压缩**：主人否决把技能本/知识卡/手路库物理合并（【看手艺】=use_skill、【翻手路】=know_search、【知识库】插件组管知识卡+手路库，入口可合存储代价大），改下规矩：发现三处有过期/错误自己删或改。本版：① 技能本补 `save_skill/delete_skill`（只写用户目录，随包出厂版删不了）、知识卡批 `knowledge_delete`（能改优先、整张过时才删、删前说清原因），`persona.mjs` 常驻加入【三处内容要维护 · 过期/错误自己删或改】；② 桌面子 Agent 卡从行内展开改右侧边栏抽屉（Portal，行内只剩摘要行，✕/遮罩/Esc 三路关、同一时刻只开一张）；③ 删界面「上下文已压缩（…翻原文）」提示与「翻原文」按钮，并删背后逻辑：被折原文不再存盘、摘要生成成功直接换窗（Codex compaction 效果），`/api/folded*` 三接口、`folded_list/folded_read` 两工具、`foldedBox` 特性登记、存盘回滚全删，只留段号指纹 `currentSegId` 给压缩记忆对段校验；④ 新增门禁 `check-maintain-three/check-worker-drawer/check-no-folded-restore`，`check-compress-save-failure` 语义翻转（不再存盘、假 folded 文件不许拦压缩）。

## 1.1.78

- **改·手机版差分渲染（桌面 1.1.77 同法）+ 手动检索 `retrieve_old`（替换自动注入）**：手机版原来每轮把人设+能力说明+压缩记录+技能索引+上下文实况整串焊进 system[0]，实况块每轮都变字节、整段前缀缓存常年吃不满；另一路每轮按主人本轮输入自动从已压缩旧对话里捞最相关 5 条塞进 system（自动塞的片段模型分不清是新指令还是旧探路，还易强化重探）。本版：① 实况块（易变节）改队尾独立消息追加，稳定节（system 全文 + 历史回放）逐字节不动吃前缀缓存；手机版每轮从存档重建请求、`_ws` 只活单轮请求（不进存档、不上屏、跳过 digest/字符统计/历史回放），易变节每轮重新追加一次、带取代头；`wsHash`（SHA-256 前缀与桌面同口径）+ `wsStableHash/wsVolatileHash/wsDirty` 三笔内存记账判变没变，压缩真推进后置 `wsDirty` 强制下一轮全量刷新（对标桌面 forceAll）。② 删除自动检索注入，改手动 `retrieve_old(query, want?)` 工具（buildRegistry 挂载）：她需要已压缩原文时自己选检索词、查错可换词再查（还过三规则守卫）；片段放宽到 600 字头尾保留；查不到诚实回「先看压缩记录里的工具行」话术；system 里补 `retrieveCap` 一段告诉她何时用。③ 历史回放与 `msgPlain`/`maybeCompact` 三处同口径跳过 `_ws`，防将来混入污染。
- **改·桌面版点展开后的内容自动闭合（主人要求，只改闭合不动高度）**：原来只有点标题行（summary）才管开关，展开后想关得把鼠标挪回标题行。现在点思考正文（`.thinkBody`）、工具卡内容（`pre`）、柜子内容区（`.hubBody`）任意处一下就把自己关上（柜内点内层卡只关内层，点空白关整柜——`closest('details')` 取最近层）。实现走 `useOpen.closeSelfOnContentClick`：摘掉 `open` 属性触发原生 toggle → `onToggle` 同步 `openMap`/state，单数据源不另立状态。护栏：窗口有非空文字选区时不闭（复制参数/输出是正经需求）。高度一律没动——思考框/工具 pre 仍 320px、柜内容仍 340px，门禁反向守住。
- 门禁：`check-mobile-loop-guard` 扩 ③d 差分组（自动注入已删、手动签名带 want、实况块不再焊 system、队尾 ctxlive、哈希记账、压缩置脏、_ws 三跳、片段 600 头尾）+ 旧「短输入不注入」断言随自动注入退休；新增 `check-content-click-close` 11 项（处理函数在、摘 open 走 toggle、选区护栏、最近层、三处挂载、高度反向守门）；同步手机离机哨兵 `check_ui112` B2/B3、`check_ui125` 实况块、`check_ui128` 版本哨兵到本版口径（语义不变）全绿；`check-think-display` 一处字面断言放宽（正文仍整段原文，容忍新增 onClick 属性）。实测边界：需装 1.1.78 后真机确认——手机版长会话连聊看实况块是否只在队尾出现一次、她自己调 `retrieve_old` 翻旧原文是否顺；桌面版点展开内容是否一下就合、选文字复制时不误关。
- **电脑版** 1.1.78（点内容闭合 + UI 构建）；**手机版** versionCode 104 / 1.1.78。


## 1.1.77

- **改·上下文地基对标 Codex WorldState 差分渲染（桌面版；手机同法下一版）**：主人要求「看 Codex 从第一个消息开始到压缩后给模型看的所有东西，与小鱼Agent有什么不同，照着 Codex 改」。全量审计（Codex `core/src/context/` 53 个片段类型 + `context/world_state/mod.rs` 的 `WorldStateSection` 差分机制 + `context_manager/` 历史归一与压缩替换）后结论：**规则文案本身没有差距（小鱼的常驻规矩与 Codex 的 base_instructions 是同一层东西，不需要照抄）**，真正的地基差距只有三处，本版一次改齐：
  ① **差分渲染**：Codex 每步建 `WorldState`，各节（模型指令/工具/权限/环境/记忆/预算…）各自对快照 `render_diff`——没变一字不发，变了只发变化量，历史只追加永不回写（`world_state_baseline` 从历史现推）。小鱼原地基是把人设+记忆+清单+时钟+电量…全塞进 `messages[1]` 一条消息每轮整段重写，时钟/记忆一变整段前缀缓存全废。本版引入 `WS_SECTIONS` 分节表（head/rules/silent/docs=prefix，mem/plan/persist=mergeable，now/ctxlive=volatile）：`contextMessage` 整串拼接一字不动（门禁守着它逐字节稳定），`contextSections` 从同一次计算的块暂存拆节；refreshSystem 轮首用 `wsBaselineFromHistory` 从历史现推基线（扫 `_ws` 节取最近哈希，不另立第二份状态），`wsDiff` 判差——prefix 节哈希没变锚点逐字节不动，变了才就地刷；易变节变了才在队尾追加一小节（带 `_ws` 标记 + `【now·最新】取代同名上一节` 头），没变一个字不发。老存档兼容：无 `_ws` 标记的旧设定副本第一轮认领为 legacy 头播种、刷成新形状，后续轮走正常差分，模型看到的东西逐字节不减。
  ② **压缩后重建**：对标 Codex `compaction_replacement`（前缀上下文重渲染 + 摘要 + 原样后缀、基线结转入新窗、易变节强制刷新）。小鱼原来压缩后基线不存在、每轮重写又把前缀打碎。本版压缩成功后立刻 `wsDiff(forceAll)`：锚点在就刷 prefix 节、被折没了在摘要后补一条，易变节全量追加恢复最新状态；`compress.mjs` 折叠拼接时把尾部残留 `_ws` 节整批摘掉（原文仍在 folded 存档），防基线读到折叠前旧哈希误判「没变过」。摘要本身不改（小鱼五节事实清单比 Codex 的四行交接摘要还全；被折原文落盘+`folded_read` 是 Codex 没有的，本就领先，不动）。
  ③ **类型化片段纪律**：新增 `_ws` 节标记与取代头成为程序消息的新分类——`compress.mjs` 折叠素材排除、前端投影跳过、`sessions-core` 合流排除（`isFraming` 认 context）全部自动按 `context:true` 同口径处理，界面不画、历史不冒充主人话，与 Codex「片段带 kind 前缀、角色分工」同构（小鱼特色：人设/记忆/时钟内容原样填进 Codex 地基，Down/视频背景等前端特色不在模型所见层，不动）。
- 门禁：新增 `check-world-state-diff` 18/18（wsDiff 纯函数五态、基线从历史现推、两轮 runAgent 锚点不重建+易变节队尾承接）；`check-context-cache`、`check-prefix-stable`、`check-context-after-compact`（判据行原样保留、前情/开场不丢的事故防线未动）、`check-summary-no-context`、`check-group-context`、`check-compress*` 全绿（`check-compress-vacuum` 的真空断言窗口因压缩成功标记到量线复位之间新插重渲染块而放宽，语义不变）；全量回归在既有红（`check-no-response`/`check-open-dir-ui`/`check-order-quiet`/`check-order-resume` 四个，stash 复跑证实与本版无关）之外无新增失败（全量在超时截断处未跑完，后段以分片复跑补齐关键面）。诚实边界：真机装 1.1.77 后在长会话里确认两点——连聊几轮看前缀缓存命中（界面 ContextMeter/实况块的 token 曲线应比以前平）、压缩后她是否立刻知道最新时钟/记忆（队尾追加节应出现在摘要之后的位置）。
- **电脑版** 1.1.77（`agent.mjs` 世界状态差分 + `compress.mjs` 尾部摘 `_ws`）；**手机版** 仅版本号对齐 103/1.1.77（功能无改，下一版按同法把手机 `startTurn` 整串重拼改差分追加）。

## 1.1.76

- **修·手机版压缩把老会话压傻（工具记录全丢，只剩开场白）**：主人报——新会话好、老会话坏。取证：手机版自动压缩（`maybeCompact`）机械地把正文拍成一行一条进 digest（助手条 120 字头、主人 300 字头），但工具真做成了什么只存在 `parts[].tools` 里，压缩逻辑从来不读 parts。于是 digest 里只剩「我先看看工程结构」这类开场白，工具结果、文件位置、报错原文全丢，她每轮只能从头重新探路（「每轮重新立项」打转）。本版四处修：① `digestToolLines` 把 parts 工具记录折进 digest，每条一行「工具名：结果头尾各 120 字（≤240）」，单条消息最多折 8 条；正文为空、只有工具痕迹的段也连工具行一起压（不再 continue 跳过）；② `trimDigest` 改保头保尾裁中间——旧版从前面裁，最早那条任务交代先被裁掉；现在头部 2500 字钉住不动，只裁中间、尾巴留最近记录，中间插一行省略说明；③ 小鱼条目上限 120→240 字（头尾各一半，结论常在尾巴）；④ 检索注入加门槛：去掉空白后少于 6 个字（「继续」2 字）或关键词不到 3 个直接不检索，注入标题写明「仅供回顾，不要重复执行里面的探路动作」。电脑版压缩是另一套（模型五节摘要+folded 原文落盘+`folded_list/read` 可翻回+`slimHistory` 分档瘦身），不存在此问题，本版未动电脑版压缩。
- **修·流式大气泡冻在屏上（满屏 `[[气泡]]` 标记）**：主人截图——上面一整个大气泡、里面还露着标记，下面才是拆好的小气泡。取证：`completeTurn` 收尾预渲染把含 `[[气泡]]` 的全文 `setText` 进当前单个气泡，等下一帧 `render()` 重画拆分；长会话走分帧渲染时重画被挡在后面，屏幕停在中间态。改：收尾只把 `splitSegments` 拆好的第一段渲染进当前气泡（代码围栏分支同理），其余段由 `render()` 的 `renderOneMessage/renderPartsMessage` 新建气泡——分帧挡住时停住的也是拆好的段。
- **修·重复守卫水位口径（双端）**：失败的写类/命令推进 `stateSeq` 会把三规则「自上次状态变更以来」计数清零，反复失败重试永远攒不满阈值。电脑版 `repeat-guard.mjs` 与手机版 `ToolLoop.rgNoteResult` 同改：只有真成功了才推进水位。
- **修·工具结果截断改头尾各半（手机版）**：`execute()` 超 4000 字只留头部——DevKit 完整输出的 ecj 报错在尾巴，正好被切掉，她只看到「卡在 ecj」又换探针死循环。今头 1900 + 尾 1900（中间标省略、尾巴前插 `[尾巴开始]`），`read_file` 已被 `READ_PASS_LIMIT` 夹住、续读提示在尾巴不丢。
- **改·只读催动手判据（手机版）**：进展判据从「正文 >18 字」改成状态水位真推进（写类真成功），每轮开场白不再算进展把只读计数清零绕过催动手。**不新增任何自动停闸**——12-26 的旧空转闸是空转之后才加的补救，1.1.47 删闸的决定（干活也被误刹）不翻案，门禁反向守住新闸别回来。
- 门禁：`check-mobile-loop-guard` 37/37（新增 ③b 压缩压傻 7 项 + ③c 流式大气泡 2 项 + ④ 侧边修复 6 项）、`check-repeat-guard` 49/49、`check-thinking-levels` 79/79（`resolveLevel` 保持主人 12-26「默认 = 什么都不发」语义，干活轮显式 high 的改法已撤回）；手机离机哨兵 run.sh 全套 32 步真跑通过（同步更新 `check_media F3`、`check_ui128` 零宽两条、`check_ui134` 只读计数一条的字面断言到本版口径，均为语义不变、字面跟随）。诚实边界：本版要装 1.1.76 后在老长会话里复现一轮确认（看压缩后她是否还从头探路、流式收尾是否还冻大气泡）；手动检索（`retrieve_old` 工具替代自动注入）已与主人对齐方向，单独一版再做，不混入本版。
- **手机版** versionCode 102 / 1.1.76；**电脑版** 仅 `repeat-guard` 水位口径一处小修（失败不推进水位），打包同步。

## 1.1.72

- **改·手机版 AI 代主人请求存储/定位权限并等结果续跑**：以前工具没权限时只弹个框、工具当场失败，要等主人开完权限再让模型重调一次工具。现在 `LocalChatActivity` 新增 pending latch（同一时刻只允许一个 pending，带 120 秒硬超时防工具线程挂死）：工具路走 `askAllFilesAccessAndWait` / `askLocationAccessAndWait`，弹窗主人点完（或拒绝/超时）工具线程才返回；拿到权限本次调用当场接着干（`MobileFiles` 九件、`VideoTools`、`LifeTools` 定位/天气全部改成「等到权限就重新往下走」），拒绝/超时/撞车则如实回失败话术，不再假装「开完再调一次就行」。Android 11+「所有文件访问」没有运行时弹窗，改为跳系统设置页、回来在 `onResume` 放 latch；定位与老系统写外存走 `requestPermissions`，结果在 `onRequestPermissionsResult` 放 latch。界面层「去开启」按钮、手点文件区入口走只弹不等的老路（`askAllFilesAccessFire` / `askLocationAccessFire`），兼容别名保留，老调用点零改动。
- **加·首次启动自动请求把省电策略改为无限制**：`onCreate` 紧挨 DevKit 配方后调用 `maybeAskBatteryUnrestricted()`——只在第一次启动弹一次（sp 记账 `batAskDone`），当前已被 `isIgnoringBatteryOptimizations` 豁免时直接跳过、不重复骚扰；弹窗正按钮跳 `ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` 系统页由主人手动把电池用量改成「不受限制」（系统开关代码改不了，这里是自动拉起+说明）。Manifest 同步声明 `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`（没声明拉不起系统页）。诚实边界：省电冻结掐断只缓解不根治，国产 ROM 仍可能在极端后台回收下停任务。
- **加·APK 制作规范入 DevKit（参考图口径落地）**：`devkit_new_project` 骨架 Manifest 自带根标签 `versionCode`/`versionName`、默认零权限声明；`devkit_build_apk` 开头新增 `validateProjectManifest` 回读校验——硬性四项：① `<manifest>` 根标签必须带 `package`（在 `<application>` 上 aapt2 找不到包名直接失败）；② 根标签必须带 `versionCode` 与 `versionName`（缺版本号的包覆盖安装/升级判断会乱）；③ `icon`/`roundIcon` 写了就必须指向真实存在的 `res/mipmap-*/ic_launcher*.png` 或 `res/drawable/*`（指向不存在的图标硬报错）；④ 零无用权限（内置白名单之外的 `uses-permission` 硬报错，用不到的坚决不声明）。不合规直接停手报原因，不进 aapt2 硬编。DevKit 配方 README 同步新增「APK 制作规范」整节（根标签三件套、图标真实存在、零无用权限、构建后回读清单再交付），老配方没有这节时下次启动自动刷新一次。工具说明同步「构建前回读校验」。
- 门禁 `check-mobile-perm-ask` 全量守门（等结果两条路、pending 单例+120s 超时、回路放 latch、工具注册全走 AndWait、拿到权限当场续跑、拒绝话术改口、省电首启只弹一次+已豁免跳过、DevKit 四项硬校验）；手机离线检查 `check_fullaccess` 28/28、`check_life` 34/34、`check_video` 27/27 同步新口径全绿。诚实边界：省电/权限真机要装 1.1.72 后实测（首次启动弹窗、让她读一个绝对路径文件/查一次天气，看是否等到同意当场续跑；Android 11+ 存储那条要真人跳系统页开开关回来）。
- **手机版** versionCode 98 / 1.1.72；**电脑版** 仅版本号对齐，功能无改（桌面包不重打，本包只发手机 APK）。

## 1.1.71

- **修·手机版工具名被顶成 "null"，所有工具调用报「没有这个工具（null）」**：主人截图实证（模型 `muse-ember-1.1`）：界面三条工具行全是「工具：null」，参数却各不相同（`{}`、`path: devkit-projects/mistforest`、`command: pwd; id; …`），结果全是「失败：没有这个工具（null）」。取证定性：工具注册表和参数都没坏，断点在 `mobile/.../net/ToolLoop.java` 的流式分片拼接——部分中转把后续分片的 `name`/`arguments`/`id` 写成 JSON null，而 Android `JSONObject.optString` 对 `JSONObject.NULL` 返回字面量字符串 `"null"`（不是 fallback）。旧 `collectCalls` 用它读名，后续分片的 `"null"` 把第一片的真工具名盖掉，执行段拿 `"null"` 去注册表里找，自然报「没有这个工具（null）」；参数也被拼成 `null{…}` 头，界面上看着像参数对、名是空的。
  - 新增归一口 `optStringOr`：非 String / `JSONObject.NULL` / 字面 `"null"` 一律当字段缺失返回 fallback。`collectCalls` 与执行段读 `id`/`name`/`arguments` 全改走它，空名和字面 null 不许覆盖已有真名。
  - 新增 `normalizeCall`：流式拼片出门前与非流式整包入列前各归一一次，参数头部被拼上的字面 null 段剥掉；归一后仍无真名的调用直接丢弃——不许再往执行段和界面送「工具：null」。
  - 门禁 `check-mobile-toolloop-null` 11/11（归一口存在、字面 null 当缺失、三处读取全走归一口、不许覆盖真名、头部剥离、空名丢弃、旧 `optString` 读名无残留）。诚实边界：真机这一脚要你装 1.1.71 后实测（点名让她搜一次/读一次文件，看工具行是否恢复中文名+正常结果）；若仍个别调用被丢弃，会表现为模型没调成工具直接回话，不出现 `null` 行。
- **手机版** versionCode 97 / 1.1.71；电脑版仅版本号对齐（功能无改，桌面包不重打）。

## 1.1.70

- **修·复制消息带附件，粘回输入框变附件（按钮路 + 鼠标拖选路双修）**：主人实测——在聊天页复制一条带图片/文件的消息，再到输入框粘贴，只出来文本。取证根因两条：① 全页以前没有 copy 事件接管，拖选 Ctrl+C 走浏览器原生复制，而选区里的附件节点上没有任何路径标记，所以图/文件永远带不走；② 复制按钮只写纯文本，附件从不进剪贴板。粘贴侧本来没坏：本机文件路径能直接变附件，内存图能上传落盘——坏在复制侧整条路都没把附件送进剪贴板。
  - **唯一动作**：`public/index.html` 新增 `writeCopyWithFiles(text, atts)`，按钮路与拖选路共用，不许各写一份。桌面端优先走新桥 `desktop.clipboardWriteFiles`——主进程 `app:clipboardWriteFiles` 用 Electron `clipboard.write({image, files, text})` 写真文件引用格式（粘贴回来 `pathForFile` 拿真实路径，图片/普通文件都行）；网页版退 `ClipboardItem` 写内存 Blob（只对单图如实走，粘贴侧上传落盘），非图片/多附件绝不伪造；再不行返回失败，调用方如实退纯文本（按钮文案改「已复制（只有文字）」/拖选路弹 sysNote「这次只复制到了文字」），不许再无声降级。
  - **按钮路**：`attachCopyBtn` 增第三参数 `getAtts`；三处组件递本条附件——`UserBubble` / `MateBubble` 传本条 `it.atts`，`AssistantBubble` 传气泡上挂的 `it.atts`（她 `send_file` 发出的独立文件卡不在气泡上，不进这条按钮路；要拷它走拖选路）。UserBubble 以前根本没挂复制按钮，这次一并补上（它已有编辑/分支/删除，独缺复制）。
  - **拖选路**：全页新增 `copy` 监听 + `_selAttachments()` 选区扫描。`AttachChip` / `MediaRow` / `FileCard`（图片/视频/普通文件卡）节点补 `data-xy-path` / `data-xy-name` / `data-xy-kind` / `data-xy-key` 标记；选区命中附件节点且焦点不在输入框时接管原生复制，把选区正文+真文件一起写进剪贴板；纯文字选区、输入框内复制一律放行原生，一字不改。CSS 给附件区显式放开 `user-select: text`，确保鼠标框得住附件节点。纯 outbox key（无磁盘路径的旧文件）网页端单图取图兜底，取不到如实只给文字。
  - **桌面桥三环**：`electron/preload.cjs` 暴露 `clipboardWriteFiles`；`electron/main.cjs` 新增 `app:clipboardWriteFiles`，逐个 `existsSync` 校验路径、全坏只写文本，图走 `nativeImage.createFromPath`，失败返回 `{ok:false}` 不硬凑。
  - 门禁 `check-copy-attach` 20/20（唯一动作/三环桥/copy 监听/选区扫描/纯文字放行/输入框不接管/三处气泡递 atts/节点标记/CSS）；注入验证：关 copy 监听 → 19/20 变红 → cp 恢复 → 20/20 复绿。诚实边界：剪贴板真写要桌面端装 1.1.70 后人工点一遍两条路确认，门禁只守源码结构。
- **手机版** 仅版本号对齐（versionCode 96 / 1.1.70），复制逻辑无改（手机消息操作菜单另案，本版不动）。

## 1.1.69

- **改·电脑版防空转全面重做（删四道判据旧机制，改为单本账+三规则统一拦单次）**：按主人指示把旧精确重复/结果指纹/plan冷却/checkFutileStreak与“只提醒不拦”的灰色地带全部删掉，`src/harness/repeat-guard.mjs` 收口为每会话单本轨迹账（最多40笔真实执行调用，落盘`.state/repeat-ledger.json` v2，含seq/stateSeq水位），只保留执行前`checkBeforeCall`与执行后`noteResult`两个入口。规则一同参自状态变更后第3次拦（写类同key全轨迹计数拦同文件同内容重复写）；规则二同工具指纹尾3笔全同且全在状态水位后第4次拦；规则三同工具连续失败近似参数拦。命中均合成配对工具结果并继续整轮，不自动停轮；唯一例外`watch_worker`。`src/agent.mjs`删除四处散布旧判定接线，统一为收集判定、剥层、合成结果、跑完记账。阻断文案对齐Codex口径：`Tool call blocked by PreToolUse hook: ...`，保留配对`tool_call_id`。
- **补·删会话时同步清重复账**：`src/server.mjs`的统一清理入口新增`forgetRepeatSession(id)`调用，`repeat-guard.mjs`新增`forgetRepeatSession`删内存轨迹并落盘；`src/persist.mjs forgetPersistSession`补`copy`表认账。避免会话删除后状态残留及id复用串账。
- **修·既有门禁红项**：重生成`persona/FACTORY-PROMPT.md`出厂快照；`check-ai-flavor`的SCHEMA_VERSION断言由钉死6改为≥6（当前7）；`check-tool-self-desc`补抽`niceMcpTool`避免ReferenceError假跳过；`check-ui-modules`明示`qq.js`经典脚本豁免；`check-release-assets-safety`夹具对齐2026-12-23草稿续传口径（同名尺寸不符删掉重传、尺寸一致跳过、失败重试耗尽再报错）。
- **文档·新增Codex对齐差异表**：`docs/Codex对齐差异表.md`逐项对照系统提示词/消息显示/上下文压缩/主循环续跑/权限/落盘，地基向Codex、小鱼特色（人设、视频背景、Tab灰字、主人原话逐字、folded原文、思考档位探测、防空转单本账）保留在骨架之上；append落盘迁移仍按#488/#499单独立项，未混入本版。
- **验证**：本版相关门禁全绿：`check-repeat-guard 47/47`、`check-futile-guard`、`check-idle-stop`、`check-flex-adapt`、`check-session-forget 79/79`、`check-ai-flavor 47/47`、`check-factory-prompt 19/19`、`check-tool-self-desc 21/21`、`check-ui-modules 23/23`、`check-release-assets-safety`、`check-autonomy`、`check-path-hint`。全量回归379/398基线中剩余既有红为live/消息顺序/颜色等独立缺陷，本版未顺手扩大改动面，差异表已登记。
- **手机版** 仅版本号对齐（versionCode 95 / 1.1.69），防空转逻辑未同步（主人明确本轮只处理电脑版）。

## 1.1.68

- **修·空转复发口子（超阈值放行 + 同结果刷不拦）**：2026-12-27 23:56–23:58【鲸落修复鱼】新会话 `smy60f9fkyw9j` 又空转：每 ~10 秒原样重发同一批调用（`list_dir "."`、`know_search`、`list_workers`、`mcp__blender__get_addon_status`、`run_command` 及换着 limit 重读三个 9–28MB 大文件），拦截留痕 142 条（exact blocked 16、planEmptyStreak blocked 25、futile 提醒 98 条 blocked=0）。根因两条：① 精确道 `threshold = [3,5,8].find(t => t === count)` 只在第 3/5/8 次命中，**第 9 次起找不到阈值直接放行**；② 结果指纹道历来只提醒不拦，提醒还是一次性 `_dropRetryHint` 在长上下文里被冲掉。叠加 `sub.vankit.top` 连报 11 次 HTTP 502、子 worker「素体鱼」因 502 失败。
  - **精确道超阈值持续拦**：`repeat-guard.mjs` 的 `checkRepeat` 在 `count > 最后阈值(8)` 后仍按 8 判定并 `blocked:true`（每多一次同参重发都拦单次，直到 `noteUserMessage` 主人发新话清账）；`blockReason` 明说「已超过最后阈值 8，同参数重发不再放行」。豁免名单（plan / watch_worker）不变。
  - **同结果反复刷升级为拦单次**：新增 `checkFutileStreak(sessionId, toolName)`（`FUTILE_BLOCK_STREAK=6`，10 分钟窗口内尾部连续同指纹；emit `kind:'futileStreak'` 留痕）——`agent.mjs` 收集段（parallelLayers 划分前）在 `checkPlanEmptyStreak` 之后调用，命中即剥掉该次调用并合成 BLOCKED。豁免 plan/watch_worker（plan 有状态冷却）；「隔一次再拦」：拦后打 `blockedOnce` 标记，下一次同调用放行（被拦不执行不喂指纹，若每次都拦会永久冻结该工具），若仍同结果再拦。
  - 门禁 `check-repeat-guard` 新增第 12 组（12 第 9 次仍拦、12b 理由点明超阈值、12c 第 10 次同样拦、12d 清账后重新计数、12e 豁免 plan 超阈值不拦）与第 13 组（13b 攒满同指纹拦单次、13c 隔一次放行、13d 放行后同结果再拦、13e plan 不进本道、13f 换指纹不翻旧账、13g agent 接线），73/73；注入验证两段齐（关超阈值续拦 → 69/73 红 → 恢复 73/73；关 checkFutileStreak → 71/73 红 → 恢复 73/73）。邻近 `check-futile-guard` 13/13、`check-flex-adapt` 36/36、`check-idle-stop` 10/10、`check-identifiers` 145 文件 0、`check-autonomy` 18/18、`check-path-hint` 22/22 全绿。
  - 诚实边界：仍不自动停轮（1.1.52 主人钦定）；如果模型在被连续拦后还一直发同参调用，需要主人手动点停或换上游。
- **手机版** 仅版本号对齐（versionCode 94 / 1.1.68），逻辑无改。

## 1.1.67

- **修·路径不存在自愈提示（治「照抄旧摘要绝对路径 → 连撞 ENOENT」）**：2026-12-27 23:28–23:31【鲸落修复鱼】照抄压缩摘要「关键路径（照抄，不许改写）」里的旧路径 `D:\WhaleMeadow`，连调 `list_dir`/`read_file`/`find_files` 一路 ENOENT / 目录不存在，撞到重复保护被拦 5 次；真实文件就在本会话工作区相对路径 `WhaleMeadow/...`（她最后 `Get-Location` 才看见）。根因：报错只说「不存在」没给工作区/相对路径；摘要说「照抄」让她把旧路径当真理。
  - **工具报错贴脸提示**：`harness/tool-error.mjs` 新增 `missingPathHint(output, workspaceDir)`——从 ENOENT /「目录不存在」/「文件不存在」里抠出路径，在本会话工作区里按路径段找同名项，找到直说「改用相对路径 `<rel>` 试试」；找不到也给出工作区路径 + `list_dir "."` 指引；路径其实存在或非 ENOENT 输出不加提示（不制造噪音）。`agent.mjs` 在工具结果回路里接上（`workspaceFor(sessionId)` 算工作区，接在 connectHintFor 后、planEmptyHint 前）。
  - **Blender 连接错误加具体动作**：`connectHintFor` 命中 Blender/9876 时追加一条专用提示——确认 Blender **图形窗口**真的开着（`-b` / `--factory-startup` 后台模式不会起服务）、在 3D 视图侧栏 → MCP for Blender → Connect to MCP server 点连接、没进程就先用 run_command 启动它。
  - **摘要措辞**：`compact-core.mjs` 的兜底段小标题由「## 关键路径（照抄，不许改写）」改成「## 关键路径（线索：可能已过期，用前先核实是否存在；不在就按工作区相对路径找）」；`self-compress.mjs` 写压缩记忆的指令同步（路径只是线索、不在了标「待核实」）；`persona.mjs` 的 AUTONOMY_BLOCK 补「报路径不存在时别照旧绝对路径反复撞，先看路径提示或 list_dir 看工作区实际有什么」。出厂快照重生成。
  - 新门禁 `check-path-hint` 22/22（ENOENT/目录不存在命中并给出相对路径、找不到给工作区指引、路径存在不误伤、Blender 专用提示、agent 接线、摘要措辞）；注入验证三段齐（关 missingPathHint 返回空 → 14/22 变红 → 恢复 22/22 复绿）。邻近门禁：`check-autonomy` 18/18、`check-prompt-facts` 58/58、`check-prompt-sections` 11/11、`check-rescue-note` 20/0、`check-compact-note` 23/0、`check-identifiers` 145 文件 0、`check-tool-error-classify` 31/31。
- **手机版** 仅版本号对齐（versionCode 93 / 1.1.67），逻辑无改。

## 1.1.66

- **删·按主人要求从「看手艺」（use_skill）里删掉两个技能**：`coding-discipline`（改代码的规矩）和 `align-before-start`（开工前先对齐）——仓库 `skills/` 与正式数据目录（`data/skills/`、`data/code/skills/`）里的副本一并删掉，出厂的技能索引里不再出现（实读确认只剩：改坏了怎么查、卡住了别硬顶、说"做完了"之前、写周报、找几个脑子一起看）。**备份**留在 `D:\临时\removed-skills-20261227\`（四份拷贝 + 原文），随时可恢复；`docs/归档-改代码的规矩.md` 存了原技能正文。
- 连带：`check-feature-readpaths.mjs` 的规则文档改读归档文件 `docs/归档-改代码的规矩.md`（门禁 63/63）；`check-ordered-doc-slim.mjs` 的真实技能样本从已删的 `coding-discipline` 换成 `skills/before-claiming-done/SKILL.md`（门禁 14/14）；`docs/技能本-怎么用.md` 表格同步；`persona/FACTORY-PROMPT.md` 出厂快照重生成（`check-factory-prompt` 19/19）。其余门禁复跑：`check-skill-frontmatter` 23/23、`check-copy-quality` 16/0、`check-rescue-note` 20/0、`check-autonomy` 18/18、`check-prompt-facts` 58/58、`check-prompt-sections` 11/11 全过。
- **手机版** 仅版本号对齐（versionCode 92 / 1.1.66），逻辑无改。

## 1.1.65

- **改·主观能动性（电脑版 + 手机版）**：主人点名两起——① Blender MCP 反复连不上，她只探连接不查原因（没查进程/端口/插件，也没试过把 Blender 开起来），直接绕路；② 之前电脑上没有 MCP 时她直接回「做不到」，没想过网上下载或自己写一个。查实根因：ADAPT_BLOCK 只教了「绕开」，没教「先查根因、能自己修就修」；错误提示只分「可重试/确定性失败」，没分「自己能修好」；缺工具被当成既成事实，没有「没有就自己装/自己写」的授权。
  - **电脑版提示词**：`persona.mjs` 新增 `AUTONOMY_BLOCK`（无条件注入、紧跟 ADAPT_BLOCK 之后）：工具/连接报「连不上、没安装、找不到命令、缺依赖」时先用一两条命令查为什么（进程/端口/插件/配置/日志）；能自己修好的就修好再重试（启动服务、装依赖、补配置、放插件）；没有现成工具或 MCP 时先联网搜现成方案、能下载安装就自己装，实在没有就用现有工具自己写最小可用替代（脚本/命令行/直连接口/自写 MCP），「没有现成工具」不是「做不到」；真修不了再如实说 ①报错原文 ②查过什么 ③卡在哪 ④建议。`check-prompt-sections` 块清单登记 `AUTONOMY_BLOCK`；`persona/FACTORY-PROMPT.md` 出厂快照按门禁约定用 `XY_REGEN_SNAPSHOT=1` 重生成（8322 字）。
  - **电脑版工具回路**：`harness/tool-error.mjs` 新增纯函数 `connectHintFor`（只认连接/服务没起来类：Could not connect、ECONNREFUSED、连接失败、MCP server 启动失败、外部工具 server 不可用等；普通文件正文、纯 ENOENT 不命中，不制造噪音）；`agent.mjs` 在工具结果拼好后贴脸追加一句排查提示（先查进程/端口/插件/配置/日志，能修就修好重试，别只因「连不上/没装」就回做不到）。
  - **手机版**：`LocalChatActivity.java` 新增 `AUTONOMY_RULE`（与电脑版逐字一致），startTurn 拼进 sys（contains 防重复），每次请求都带。
  - 新门禁 `check-autonomy` 18/18（提示词块四层要点 + buildSystemPrompt 真带上 + 预算内 + connectHintFor 命中/不误伤/不抛 + agent 接线位置 + 手机版常量与注入点）；注入验证三段齐（关 `connectHintFor` 返回空 → 15/18 变红 → cp 恢复 → 18/18 复绿）。
  - 邻近门禁：`check-prompt-facts` 58/58、`check-prompt-sections` 11/11、`check-factory-prompt` 19/19（重生成快照后）、`check-identifiers` 145 文件 0、`check-flex-adapt` 36/36、`check-tool-error-classify` 31/31、`check-enhance-prompt-ui` 14/0。
- **Blender MCP 连不上的原因（查实，非代码缺陷）**：命令行实查——`blender.exe` 进程不存在、`9876` 端口无监听；Blender 5.3.1 已装、`blender_mcp_addon` 在用户偏好里**已启用**（用 Blender 本体列启用插件确认 `blender_mcp_addon` 在列）；MCP 客户端 `uvx mcp-for-blender` 本身正常（`mcp-for-blender.exe` 在跑）。她当时只以 `-b --factory-startup` 后台模式跑过 Blender——该模式插件不启 socket 服务（插件源码 `if bpy.app.background: return None`），且 `--factory-startup` 跳过用户偏好不加载插件。**修法**：正常打开 Blender 图形界面（不带 `-b`、不带 `--factory-startup`），插件会自动起 `localhost:9876` 服务，MCP 即可连上。
- **手机版** 版本号对齐（versionCode 91 / 1.1.65）+ 上述 AUTONOMY_RULE。

## 1.1.64

- **改·plan 状态无变化冷却（修「拦了又犯」）**：主人报夜里【鲸落修复鱼】被拦两次后仍反复整理计划。查真实会话：521「调整步态和发裙随动」太虚 + Blender MCP 连不上，她把「翻清单确认下一步」当进展——1.1.63 的连查窄路只在「中间不夹别的工具」时生效，被拦后插 `list_dir`/探 MCP 巡查一圈链就断，状态没变再查 3 次又拦，循环。本批改判据口径：`checkPlanEmptyStreak` 由「尾部连查」改为「plan 结果指纹轨迹尾部连续 3 笔同指纹」——**中间夹别的工具不再断链解冻**（轨迹按工具分条），只有 plan 写动作改了状态（结果指纹天然不同，另有写动作复位保险）才解冻放行；解冻后同状态再攒满 3 笔重新冷却（可重复触发）。拦截文案与提示改为「状态没变，查了也白查；去执行当前步或说清卡点走替代路径；用 plan 写动作改状态后再查放行」。`progressBlock`（`plan.mjs`）补停则两句：状态前面已给全、没变别再 view（程序会拦单次）；被外部工具卡住先说清卡点、走替代路径，别靠反复刷新清单等思路自己回来。门禁 `check-repeat-guard` 10c 改口径 + 新增第 11 组 6 条（11a 夹工具仍拦 / 11b 写动作解冻 / 11c 重新冷却 / 11d 新指纹不翻旧账 / 11e 清账清冷却 / 11f 停则在岗），61/61；注入验证两段齐（关冷却判据 55/61 变红→恢复复绿；删停则 60/61 红→恢复复绿）。邻近 `check-plan-doing` 17/17、`check-plan-gate` 10/10、`check-context-cache` 18/18、`check-flex-adapt` 36/36、`check-futile-guard` 13/13、`check-idle-stop` 10/10 全绿。
- **手机版** 仅版本号对齐（versionCode 90 / 1.1.64），逻辑无改。

## 1.1.63

- **改·plan 条件豁免（修鲸落修复鱼 19 次 plan 空查复发）**：主人问 Codex 如何防打转时订正了旧说法——查 Codex 源码全仓证实官方没有内置重复指纹检测、没有轮数硬顶，1.1.57 照搬过来的是 PreToolUse 钩子「拦截拼成工具结果喂回模型」的范式，不是判据本身；持续模式排除为直接成因（只管轮末自动跟进不管轮内工具选择）。真正的口子在小鱼自己：`plan` 在 1.1.57 起被完全豁免精确道拦截，结果指纹道对豁免工具只提醒不拦——【鲸落修复鱼】21:47–21:52 同一轮内连调 `plan view` 19 次、返回一字不差，留痕 10 条、被主人手动停掉。本批不取消豁免，改成条件豁免窄路：新增 `checkPlanEmptyStreak`（执行前判定）——只认 plan 只读查看动作（action 缺省/view/show/list）；最近 `_recent` 尾部连续 3 笔全是这类查看、中间不夹任何别的工具（夹了就是在干活，断链放行）；结果指纹轨迹最近 3 笔全有值且全相同（真拿到了新东西放行）。三样全中，第 4 次执行前拦下单次、不执行、合成配对的 BLOCKED 结果明说「计划状态没变，去执行当前步」，整轮继续。`watch_worker` 不进本路（等回执是本职），create/update/add/clear 等写动作不进本路。留痕 `kind:'planEmptyStreak'`。门禁 `check-repeat-guard` 新增第 10 组 9 条（10/10b/10c/10d/10e/10f/10g/10h/10i），全量 55/55；注入验证：把判据入口堵住（`return null` 前插）→ 10/10b/10h 变红（52/55）→ cp 恢复复绿，三段齐。邻近门禁 `check-flex-adapt` 36/36、`check-idle-stop` 10/10、`check-futile-guard` 13/13、`check-identifiers` 145 文件 0。repeat-guard 文件头「近似与结果指纹两道仍只提醒不拦」一句同步改口径。
- **手机版** 仅版本号对齐（versionCode 89 / 1.1.63），逻辑无改。

## 1.1.62

- **改·验证位次批收口（审计处置⑤后半，#493）**：persona 补齐、purpose/verify 只读档、心跳真信号、文件范围串行锁四样一起做。取证推翻了先前的错误订正——persona 链在 HEAD 根本没有落地（`7a49953` 只提交了门禁与计划书、源码留工作区未合入，`check-worker-persona` 实跑 5/28），正文 H9 原判属实。
  - **persona 全链（按门禁 28 条正则形状施工）**：`spawn_worker`/`spawn_workers` schema 加 `persona` 参数，入参归一 `personaText`，后台经 `noteWorker` 存花名册（无显式传时继承旧值、改状态不抹人设）→ `dispatchWorker` → `runSubagent` 提示词二选一段：本人设优先、没有才退回全局 `whalePersonaOverride()`，两段绝不同进提示词（门禁最要紧一条）；底线块/安全词/本子三锚点不动。续跑登记与派发带回 `w.persona`。实跑 28/28。
  - **purpose 三值**：`research`（只查不动手）/`implement`（干活，默认不变）/`verify`（独立验收，只读），白名单归一后 `verify`/`research` 走 `allowWrite=false` 的现成只读白名单（`subagent.mjs:725` 公式未动，不另造黑名单），verify 的 brief 换成验收口径四行汇报、只给验收标准不给实现上下文；花名册存 purpose 格、续跑带回。新门禁 `check-worker-purpose` 23/23。
  - **心跳真信号**：删 `team.mjs` 原 20 秒无条件心跳定时器（进程活着就踩、卡死也踩，6 分钟判死永不触发）；改为三路真信号——进轮、工具落地、以及工具在飞期间的 20 秒跳（`__inflight`，不带 tool 字段、不虚增计数）。判死线加在飞豁免：工具在飞超过 6 分钟照样判死，防真挂死借豁免续命。
  - **文件范围串行锁**（新机制，落 `task-mode.mjs`）：同文件范围写串行排队、不同文件并行；排队等待时记进度行并打心跳保活（判死豁免等待态）；空 scope 不加锁直放行（向后兼容）。三处接线：单派同步、批量同步、后台派发。新门禁 `check-file-scope-lock` 10/10（同范围串行、异范围并行、FIFO 放行）。
  - 邻近门禁无回归：rounds/report-nudge/progress/card/step-expand/step-dom/teambar-flow/stall-and-resume/stall-heartbeat 均与改前基线一致，identifiers 145 文件 0 未定义；注入验证三处三段齐（改坏→变红→cp 恢复→复绿）。
  - 图片叙事订正（主人追问触发的复核）：当年生图 base64 灌正文的病已在生成侧修好（三道闸：gen-image 落盘、流式内联收集器、落盘前剥离），`stripImages` 现在只剩工具回图的预算护栏（单张 ≤50%、总量 ≤60%、最新优先 + 历史图落盘、主人新图 15% 大图阈值），注释由「图片永不进上下文」改称「工具回图预算护栏」，函数名与三支图片门禁不动——整删等于复活 12-03/12-27 修过的三个坑。
  - **工具回图三丢点修复（主人 2026-12-27 报「调看图工具却看不到图、思考链说看不到图、工具只回文字」）**：查正式实例今日会话取证——【装MCP鱼】那轮 79 条看图结果大多只剩文字（正文还写「图已经直接给你了」），叠加三处真丢图。①`wireMessages` 历史以工具结果结尾时附件不 flush（循环后补末尾 flush；复核发现循环内条件在尾巴处其实也成立、单删末尾段门禁仍绿，故留作并行组尾边界的冗余保险并注明，注入验证改在真丢点做）；②`flattenOldToolTurns` 旧工具轮整条丢——下一轮连文字带图消失，模型以为没调过又重调，改成留文字丢真图并注明落盘，续修时改为 `assistant` 纯文本出门（仍挂 `role:'tool'` 会被 `normalizeToolPairing` 当孤儿丢弃，首版即栽在此）；③`shrinkImageForContext` 最后一档无条件返回超上限图 + 编码段缩不进也照塞随后被 `stripImages` 落盘成指针，改成多一档 `[256,55]`、最后一档须 `chars<=cap` 才返回、编码段 `shrunkOk` 门缩不进不塞改落盘说明。新门禁 `check-tool-image-wire` 11/11；注入验证三处改在真丢点（循环内 flush 关+末尾 flush 删→变红；留文字改回 `role:'tool'`→变红；`shrunkOk` 门恒假→变红）后均恢复复绿。**诚实边界**：纯文本模型（如 deepseek-v4.1-flash）解析不了 `image_url` 是模型侧限制，代码修不了；`slimImageNote` 已扩写落盘说明（含「没看见多半是不支持看图，换支持看图的模型再调一次；别猜图」）。
  - 图片三修邻近门禁复跑：`check-image-maxchars`、`check-image-protect-window`、`check-turn-image-budget` 均绿（见收口记录）。
  - 审计文档回改：正文 H9 与补充篇 C-J1 的错误订正口径改为再订正（原判属实、1.1.62 补齐），处置顺序第 2 条同步。
- **手机版** 仅版本号对齐（versionCode 88 / 1.1.62），逻辑无改。

## 1.1.61（2026-12-28·电脑版；手机版仅版本号对齐）

- **改·验证位与关口合并项①关口组（审计处置⑤前半，合并正文 M6/claude C-M1/C-M2）**：续跑机制本身覆盖面不输（截断/超时/断流/坏形状/429/插话/来信/敷衍八路都有计数与上限），问题在收口——没有统一恢复表、continue 前不修拓扑、丢弃计数没有去处。本批只做收口，不改任何一路的判断语义：
  - **显式恢复表**：`agent.mjs` 顶部常量区新增冻结表 `RECOVERY_TABLE`（八项：计数键/上限/耗尽行为），口径与取证逐字一致（截断 8 次、静默超时 1 次、断流无计数硬上限、坏形状 1 次、429 三次 handoff、插话/来信无计数、敷衍布尔一次）。表只是声明——trunc 一路改读表，其余七路判断体逐字未动、注释互指表项，以后改上限以表为准同步判断行。断流上限不变：`createRecoveryPolicy`（30 次/180 分钟）仍零接线、不硬塞进断流路（主人验过的「断流必续」不可动），只把 `recovery.mjs` 头注的「断流 30 次」「供各层共用」误导表述订正为现状，并注明 classify 超时归 FATAL 与 agent 重试一次的已知口径矛盾（仅注释、代码不动）。
  - **repairHistory 拓扑关口**：新增 `assertTopology`（`agent.mjs`）——每次发请求前在 attempt 循环顶部统一清洗一遍历史（覆盖断流/坏形状/429 回跳的全部路径，一处收口防新增续跑路漏挂），steer/mail/filler 三路 round 级 continue 前各补一次；不传 `out`（关口只保拓扑，丢弃明细仍归 server 续跑入口的账本链），抛错穿透到 `runAgent` 外层既有兜底、绝不吞。`repairHistory` 函数体与 server 边界十三处调用一字未动；正常历史幂等清洗、零改动。修的是关口缺位时历史上咬过人的「断流重复落库」「悬空认错人」两次事故的同类风险。
  - **skipped 计数落 telemetry**：`telemetry.mjs` 新增 `noteRepairSkipped`（照 `noteCompaction` 白名单模式：会话/来源/丢弃总数，字段缺失省略、开关 `XIAOYU_REPAIR_METRICS` 现读、全程吞错），关口只在真有丢弃（>0）时记一条，落 `.state/harness-metrics.jsonl`。`repairHistory` 本身没有 duplicated/orphaned 分项返回值，只记总数不硬造拆分。原来丢弃只在续跑入口拼提示 + 一行 diagLog，现在关口侧也有结构化计数可查。
  - 门禁：新增 `check-recovery-table` 23/23（八项齐、计数键防漂移、关口位置断言）、`check-repair-skipped` 5/5（开关与不刷屏断言）；邻近 `check-resume-tool-journal` 14/14、`check-stream-break` 7/7、`check-stream-silent` 15/15、`check-truncated-toolcall` 17/17、`check-harness-recovery` 22/22、`check-journal-turn-end` 15/15、`check-dup-tool-call-id` 21/21、`check-continue-dup` 8/8、`check-identifiers` 145 文件 0；注入验证两处三段齐（关口注释→变红→cp 恢复→复绿；计数条件恒真→变红→恢复→复绿）。
- **手机版** 仅版本号对齐（versionCode 87 / 1.1.61），逻辑无改。

## 1.1.60（2026-12-28·电脑版；手机版仅版本号对齐）

- **改·压缩/落盘/记忆一组收口（审计处置④，前三项硬地基→权限→压缩记忆之后的一批）**：本批四路并行取证后定口径，取证推翻了几条旧印象——压缩本就在每轮调模型前查、L3 本就只认模型自写或机械摘录（不调模型）、每轮机械摘要本就已存在并四路接齐（`noteTurnDigest`），「缺位」主要在步级检查、时间判老、逐条 id 与 journal 事件接线几处真缺口上。
  - **步级水位复查（轮中就地瘦 L2）**：工具批跑完、回下一轮之前新增一次水位复查——量纲与轮首完全一致（真值优先、拿不到用 `estTokens`；分母真窗口；`decideCompact` 单份判据 ratio≥0.45 或 abs≥120000），过 SOFT 才调 `slimHistory` 瘦一档，瘦完走现成 `onCompressed` 回调立刻落盘。红线：批末只瘦 L2、绝不跑 L3（配对没齐时折叠会动条数且要动模型摘要，留轮首原路）；每轮只查一次（`slimmedAtStepEnd` 护栏，免每批改历史废缓存）；全段 try/catch 吞错，复查失败绝不带崩主循环。新门禁 `check-compact-step-gate` 14/14。
  - **TimeBased 时间判老**：`slimHistory` 判老从纯索引比例（前四成算老）补一条 OR 关系的时间判老——消息戳（`at ?? _at`，数字毫秒，跟仓内 `edit.mjs:78`/`server.mjs:594` 同口径）超过 30 分钟没动过即算老，按老档降。补「一整轮工作只有十几条、又是几小时前」的盲区（按比例全在近档、永远压不到 2 档）。无戳消息（工具结果 push 时本就不盖戳）回退索引判老，行为与改前逐字一致；本轮保护区、降档动作、铁闸全不动，只放宽判老一格。`opts.now` 可喂假时钟做纯函数测试，生产不传。门禁 `check-slim-dead-pointer` ⑫组新增 7 条（35/35）。
  - **每轮收尾事件补发（#478-丙）**：`noteTurnDigest` 每轮机械摘要（主人原话+工具名+参数，不抄正文、不调模型）经取证确认已四路接齐（主轮/续跑/叫醒/媒体失败），Claude 补充篇「自动维护缺位」与代码不符，已订正口径；真缺口是 journal 的 `turn/end` 事件无任何调用点——现四路收尾在 `noteTurnDigest` 同段补发 `emitTurnEndJournal`（载荷只放 ts/phase/ok/turnId/ms 机械事实，ts 兼幂等区分量，全程吞错不拖落盘顺序）。全局主记忆本保持模型主动写、不做程序自动摘（防污染，注释写进主轮收尾）。新门禁 `check-journal-turn-end` 15/15（含隔离实例真发一轮验落盘）。
  - **逐条消息稳定 `_id`（#478-丁1）**：此前只有轮次级 `_turn` 与工具级现算指纹，普通消息无逐条身份（#117 当年的「服务端落盘生成 id」在代码里并未留存，实测订正）。现 `saveSession` 落盘前统一盖 `_id`：形状学 `newTurnId` 再加单调计数段（实测同款形状同毫秒连发 20 万个撞 64 次，逐条 id 撞了代价远大于轮次 id）；**已有绝不重盖**（续接对齐的命门）；读回缺 id 的老消息在内存视图补发、下次整份落盘自然带上；payload 加独立 `_idv:1` 标记、SCHEMA_VERSION 不动（=2 被判读，升常量会误判存量文件）。副作用三处现查无影响：`sanitizeLoadedMessages` 无字段白名单、`messageKey`/`messageIdentity` 都不读 `_id`、合流比指纹不比整对象。新门禁 `check-msg-id` 15/15。整份 JSON→JSONL 逐条 append 是存储格式迁移，单独开 #488 设计，不冒充本批已做。
  - 门禁汇总：`check-compact-step-gate` 14/14、`check-slim-dead-pointer` 35/35（⑫组 7 条新增）、`check-journal-turn-end` 15/15、`check-msg-id` 15/15、邻近 `check-compact-decide` 26/26、`check-compact-unify` 22/22、`check-args-pointer` 73/73、`check-workspace-session` 53/53、`check-journal-append` 54/54、`check-journal-verify` 59/59、`check-identifiers` 145 文件 0；四路均完成注入验证三段（改坏→变红→cp 恢复→复绿）。
- **手机版** 仅版本号对齐（versionCode 86 / 1.1.60），逻辑无改。

## 1.1.59（2026-12-28·电脑版；手机版仅版本号对齐）

- **改·权限规则层收口（审计处置③：forbidden 真拦 + 自定义规则接线 + 批准三作用域记忆）**：Codex/Claude 对照审计最重的一条是「分类归分类、执行归执行」——`exec-policy` 的 forbidden（5 类不可逆）以前只在命令**跑完之后**给成功结果贴一句「只提示没有拦你」，等于把「绝不执行」写成了「执行了记得提醒」；`loadUserRules` 全仓零调用（主人写了规则文件也没人读）；`askApproval` 无任何缓存，同一类命令每轮都弹窗。这版三件一起收：
  - **forbidden 前置真拦**：`run_command` 执行前先 `classifyCommand`，中等 `forbidden` 直接拒绝、不弹窗、不执行，**管理员档也不放行**（与记忆本锁定同级硬规则——管理员是授权「干活别问」，不是授权「毁机器」，两类授权分开）。ask 档行为不变（仍走 cmd-guard 弹窗、管理档免问）。需要提醒的是：这只拦命令文本层面的 5 类不可逆，`run_command` 本身仍是宿主全权限，挡不住绕写法（审计 H4 的真沙箱仍是后续项，本版不冒充已解决）。
  - **自定义规则真接线**：`<dataDir>/.state/exec-policy.json` 现在被 `tools.mjs` 真正读取（`loadUserRules` 不再零调用），前置拦与事后提示共用同一张表；读失败/坏 JSON 按空表降级（内置表照常），1 秒缓存防同一命令链重复读盘。总开关 `EXEC_POLICY=0` 仍可整层关掉。
  - **批准三作用域记忆**（新增 `src/harness/approval-memory.mjs`）：主人点「允许」时确认框多两个勾选——「本会话同类命令不再问」（内存，进程重启即忘）、「永久不再问」（落盘 `.state/approvals.json` 标 forever）；都不勾 = 只批这一次（老行为）。下次同类命令（同 cmd-guard rule id）回查命中直接放行、不再弹窗。铁律：**只缓存批准、拒绝永不缓存**；文件损坏按未批降级去弹窗（fail-closed 不变）；注入验证（把 ui-guard 白名单 `'session'` 改掉）断言如期变红后已恢复。
  - 门禁：`check-exec-policy` 71/71、`check-cmd-guard` 83/83、`check-ask-approval` 9/9 真链路全通、`check-workspace-session` 53/53、新增 `check-approval-memory` 26/26、`check-identifiers` 145 文件 0。
- **手机版**仅版本号对齐（versionCode 85 / 1.1.59），逻辑无改。

## 1.1.58（2026-12-28·电脑版；手机版仅版本号对齐）

- **修·`edit_file` 接工作区围栏（审计 H4：两条写口子一个有闸一个没有）**：Codex 对照五维审计指出 `edit_file` 的实现（`src/borrowed-tools2.mjs`）自己拼绝对路径直接写盘，绕过了 `write_file` 在用的 `safePath` 工作区围栏——工作区外任意文件（含记忆本）、别人会话目录都能用 `edit_file` 改，而 `write_file` 会被挡。两条写口子一个有闸一个没有，这是能直接改文件的真洞。
  - 改法（依赖注入，不引循环）：实现层不能直接 import `tools.mjs`（`tools.mjs → borrowed-tools-defs → borrowed-tools2` 是既有依赖链，互引成环），改为调用方把 `safePath` 作为 `opts.resolvePath` 传进来，`edit_file` 写盘前先过闸（与 `write_file` 同口径：锁定的记忆本一律拒、自己会话记忆本走 `isOwnSessionMemory` 放行、别人会话目录挡、工作区外挡）。没传闸时的本地兜底只拒带 `..` 的相对路径（挡不住绝对路径越界，生产路径必须传闸——注释写明了）。
  - CRLF 兜底（换行试探）、`.bak-edit` 备份、多次命中报错、`allow_multiple` 行为全部不变；唯一调用方 `borrowed-tools-defs.mjs` 已传闸，仓内 grep 确认无漏网调用方。
  - 门禁：`check-workspace-session` 新增三条围栏断言（改自家文件能过、改别人会话目录被挡、工作区外绝对路径被挡）；`check-tool-deferral` 18/18、`check-identifiers` 145 文件 0 未定义。
- **修·`check-workspace-session` 四项分页断言的陈旧口径（改前即红，与上条无关，本版一并修好）**：该门禁 4 项失败经 stash 对照确认为改前既有红项（基线 46过/4挂、改后 49过/4挂，挂的同一批）。探针实测真因在断言不在实现：1.1.41 起 `read_file` 每页正文带行号（`cc-read.mjs` 的 `formatReadPage`）、页眉多了「· 第 X~Y 行」、页脚补了「（字符）或 start_line=」锚点，2026-12-27 起每页尾还附「已经读过 N%」进度块（`read-track` 的 `progressHint`，记账先于算提示、第一页也带）——四条断言仍按老纯文本口径 `startsWith`/整串等于比对，必然红。
  - 改法（门禁侧，不动实现）：四条断言按新口径重写——行号段与进度块用同一组纯函数（`formatReadPage` / `progressHint`）复算后整串比对，钉子仍是偏移/全文长度/页脚 offset（UTF-16 口径、跨 64KB UTF-8 块切在代理对中间、仅给 offset 读到结尾、默认按页 16000 字），只是比对对象换成新输出形制；offset=65536 落在 😀 后半代理对上（孤低代理 `\ude00`）的页眉行号是第 1~2 行、末页是第 240000~240001 行，一并按实测钉准。
  - 注入验证：把 `tools.mjs` 页脚文案一处改坏（「（字符）」→「（字位）」）复跑，三条分页断言如期变红（末页断言不含该文案、正确保持绿），恢复后 53/53 全绿。`check-cc-read` 29/29、`check-read-progress` 26/26 不受影响（新口径本就是这两份门禁守着的）。
- **手机版**仅版本号对齐（versionCode 84 / 1.1.58），逻辑无改。

## 1.1.57（2026-12-28·电脑版；手机版仅版本号对齐）

- **改·重复检测加「拦单次重复调用」干预（借 Claude Code / Codex 的 PreToolUse 钩子范式）**：1.1.54 把鲸落三道全哑根治后（落盘账本 + 清零只认真发新话 + 命中留痕），三道判据已经在跑、留痕一天能记几十上百条，但它们只提醒、工具照常执行——「你让它继续，它还是照样刷」就能解释：单次读第 8 次提醒过后，第 9、10 次照样原样重发。主人随后查了本机 Codex 源码与 Claude Code 二进制：两家官方都没有内置重复指纹检测（Codex 全仓 grep `loop_detect/doom/max_steps` 零命中；Claude 只有可选的 `maxTurns`/预算硬顶），真正能打断循环的出口是工具前的 PreToolUse 钩子——拦下**那一次**调用、合成一条明确拒绝的工具结果喂回模型、整轮继续，社区给 Codex 补的 loop-guard 也是这个路子。
  - 改法（只挂精确命中这一道，近似与结果指纹维持只提醒）：同一会话同一「工具名 + 深排序参数」数到阈值点 3/5/8 次时，`checkRepeat` 额外返回 `blocked:true + blockReason`；主循环在并行层划分**之前**把被拦 id 剥掉（防 executeBatch 内部跑掉），执行循环走到它时不执行、合成一条对应 tool_call_id 的 `BLOCKED: 已重复 N 次…` 工具结果并 `continue`——与既有的「参数被截断」拦截同一个先例。被拦那一次照旧计入账本并留痕（`kind:'exact'` 带 `blocked:true`），以后查「这轮为什么没跑」直接翻 `.state/repeat-hits.jsonl`。
  - 红线（与主人两度否掉的「整轮自动停」不是同一回事）：只拦**单次**调用、整轮不终止（不 `return`、不掐后面调用）；被拦必有配对工具结果（协议不断裂，模型不会因「悄悄跳过」原样重发）；第 1、2 次正常重试不拦（阈值点才拦，改文件再读核对是第 2 次的正常工程行为不误伤）；豁免工具 `plan`/`watch_worker` 只提醒不拦（它们天然反复调同参数，沿 1.1.54 结果指纹的豁免口径新立 `REPEAT_BLOCK_EXEMPT`）；被拦不算真实工具执行（不计 toolCallCount、不进巡查名单、不喂结果指纹账）；不恢复任何自动停轮（1.1.47/1.1.52 已删的保持删除）。
  - 契约同步：`repeat-guard.mjs` 头部「绝不否决」底线改写为「只在阈值点拦下单次重复调用，绝不终止整轮」；agent.mjs 三处旧注释（收集段/清账口径/空转删除段/结果指纹段）与 harness 索引、`check-repeat-guard` 第 7 组、`check-flex-adapt` 4c、`check-idle-stop` ④c 一并按新口径修订，并新增 7c/7c2/7g/7h/7i/7j/7k 守豁免名单、配对结果、并行剥离、整轮不终止、收集顺序与被拦留痕；注入验证（把豁免名单清空 + 把 BLOCKED 前缀改掉）三条断言如期变红后已恢复。
  - 门禁：`check-repeat-guard` 46/46、`check-flex-adapt` 36/36、`check-idle-stop` 10/10（反向守：整轮自动停仍删除、时间闸仍在）、`check-futile-guard` 13/13、`check-identifiers` 145 文件 0 未定义。
- **手机版**仅版本号对齐（versionCode 83 / 1.1.57），逻辑无改（手机版只读催手维持只提醒不断活不变）。

## 1.1.56（2026-12-27·电脑版；手机版仅版本号对齐）

- **改·Tab 预测灰字按会话保留：主人没打字就一直在，刷新/重启/切走再切回都不丢（主人问「是不是刷新、退出重启或切换会话再切回来就不见了？切到别的会话灰字会被带去吗？」）**
  - 回答先行（改前实测口径）：改前两个担心都成立——灰字只存内存（`_predictText`），刷新页面、退出重启必丢；切到别的会话会先 `hidePredict()` 清掉，所以不会串台到别的会话，但切回来也捞不回来。主人期望是「只要我没打字，那么它就还在」。
  - 改法（跟草稿同规矩）：每会话一份存档 `localStorage['xy.predict.<sessionId>']`（跟已有的 `xy.draft.<sid>` 草稿并排）。`showPredict` 画出时落档；切会话只收起画面（`hidePredict` 不删存档），切完 `restoreDraft()` 后 `restorePredict()` 只认当前会话把自己那份捞回来——别的会话的灰字留在自己名下，绝不串台。启动时 900ms 兜底恢复（和 300ms 的草稿恢复并列），所以刷新/退出重启回来，只要该会话存着灰字且输入框是空的，就直接画回来，不用等模型重新预测。
  - 清除口径收回到「真该清才清」：主人一打字（`input` 事件）、按 Tab 把灰字填入输入框、发出新一轮、或关掉 Tab 预测开关（插件页与设置页两个入口都接了），这四种才删本会话存档（新 `clearPredict()`）；切会话、开关展示、窗口尺寸变化都只收起画面不删存档，不会出现「删完字从存档复活」。
  - 预测回来 时人已切走也不丢：`fetchPredict` 结果先按目标会话落档再尝试画，切回那个会话时 `restorePredict` 直接捞到。
  - 门禁：`check-predict-next` 新增〔五之二〕7 条守新口径（落档键、画时会话门禁、先落档、clear 删档、chat.js 接线、启动恢复、关开关删档）并把旧断言按新语义改对（打字认 `clearPredict`、切换认 `hidePredict` 不碰存档），61/61 全过；`check-ui` 过。
- **手机版**仅版本号对齐（versionCode 82 / 1.1.56），逻辑无改（手机版没有 Tab 灰字预测）。

## 1.1.55（2026-12-27·电脑版；手机版仅版本号对齐）

- **改·时间显示回滚「一开始」的口径，再按主人新口径改：删常驻时间行，只留消息悬浮提示**
  - 先回滚对齐原版（1.1.51 及以前）：每条消息下面常驻一行完整时间「2026-11-18 16:16:05」，鼠标停在那行小字上过一会，浏览器弹出原生 `title` 提示「2026年11月18日 星期X 16:16:05」。1.1.52 那版「平时短格式淡字、悬浮整条消息才切换成完整格式」整段撤掉。
  - 按主人新口径：删掉消息下面那行常驻时间小字（`.msgTime` 元素与样式整段删除，界面不再常驻任何时间文字）；把原版同一个中文长格式 `title` 提示改挂到整条消息（`wrap.title`）上——鼠标放到消息上面停一会就弹出那条时间提示（浏览器原生 tooltip，和以前停在小字上弹是同一个节奏，延迟由浏览器决定）。`fmtMsgTime` 格式不变，只是从「画出来」改为「只用来拼提示」。
  - 门禁 `check-msg-time` 第一段更新新口径（挂 `wrap.title`、不再 append 小字、无 JS 悬停切换、`.msgTime` 样式删除），42/42；`check-ui` 过、`check-identifiers` 145 文件 0 未定义、`check-log-no-manual-dom` 32/0。发给模型的 `[时间]` 前缀、【现在】块、电量口径全不变。
- **手机版**仅版本号对齐（versionCode 81 / 1.1.55），逻辑无改。

## 1.1.54（2026-12-27·电脑版；手机版仅版本号对齐）

- **修·【鲸落修复鱼】空转时重复检测三道全哑（主人报「是不是在空转」后根治）**
  - 现场（会话 `smy2hl9xqiqak`，531 条消息、153 个批次）：`use_skill{"name":"改代码的规矩"}` 一字不差刷 **39 次**、`know_search "优化 WhaleMeadow 角色模型"` **36 次**、`read_file` 无参从头重读同一页 **22 次**，计划卡在 10/22。离线拿运行期同一套判据按落盘顺序重放 371 条真实结果，精确重复命中 25 次、结果指纹命中 243 次——判据本身没坏，运行期却一次没响，落盘里连一条「（程序提示：…重复」都没有。
  - 断点在「账」不在判据：三道计数纯驻内存，且 `runAgent` 开头无条件 `noteUserMessage` 清零。自动续轮 / 断流重续 / 排队接续 / 重启续答每起一轮就把三道账清光，跨子轮次打转（同一指纹每批只出现 1 次）永远攒不到阈值 3/5/8；进程一重启更是一笔勾销。
  - 根治三件（`src/harness/repeat-guard.mjs` + `src/agent.mjs` + `src/server.mjs`）：① 计数表 / 近似窗口 / 结果指纹轨迹落盘到 `.state/repeat-ledger.json`（同步直写，启动时读回，跨轮次跨重启不丢；结果 token 全集只存哈希指纹不存原文，读回条走「指纹相等才算重合」的保守口径）；② 清零收回 `noteUserMessage` 本身——只有主人真发新话这一条路能清：`runAgent` 新增 `freshUserTurn` 参数（默认 `false`），仅 server `/api/chat` 主轮传 `true`，自动轮默认不清账；③ 每次命中往 `.state/repeat-hits.jsonl` 追一行（会话/工具/次数/判据种类，8MB 滚动），以后再查「为什么没响」直接翻这行对账，不用离线重放猜。
  - 铁律不变：阈值 [3,5,8]、近似 0.86、结果指纹 80%/窗口 8、全部提示文案一字不动；提示照样一次性 `_dropRetryHint` 不落历史；**不恢复任何自动停轮**（1.1.47/1.1.52 已删的停轮不回来）；一切落盘 try/catch 吞错退回纯内存，绝不抛、绝不否决工具。
  - 门禁：`check-repeat-guard` 新增第 9 段（账本落盘核对、cache-bust 重载模拟重启后续数命中、命中留痕行在场、清零只认 `if (freshUserTurn)`、server 只主轮传 true），39/39；`check-futile-guard` 13/13、`check-idle-stop` 反向守 10/10、`check-gates-isolate` 6/0、`check-identifiers` 145 文件 0 未定义、`check-bom` 10/10、`check-model-providers` 10/10。
- **手机版**仅版本号对齐（versionCode 80 / 1.1.54），逻辑无改。

## 1.1.53（2026-12-27·手机版；电脑版仅版本号对齐）

- **修·手机版切生图模型、带图发消息后「正在改图…」图早出来了消息还挂着（主人 2026-12-27 报）**
  - 病根在 `LocalChatActivity.finishImageTurn` 成功分支：它不显式删占位气泡，只靠后面的 `render()` 整列重画清场；但 `render()` 有「增量追加」快路（同一会话、只多一条新消息时只补画最后一条、不整列重画）。发消息那次 `render()` 时 `renderedCount` 账上没算占位气泡，收尾新结果消息正好补齐一条就走增量分支，占位气泡「正在画图…/正在改图…」被留在了列表里。失败分支早有显式 `removeReplyBubble` 所以没这毛病。
  - 修法：成功分支落盘后、`endLiveTurn` 前补 `removeReplyBubble(turn)`，与失败分支同口径——不靠「整列重画恰好发生」来清占位。顺带治好补接路径（`attachLiveTurn` 网已收完时先摆的「画好了，图在下面」临时气泡，原来同样靠整列重画才消失）。
  - 门禁：离线哨兵 `check_ui113` 新增 B7——`finishImageTurn` 成败两分支的 `endLiveTurn` 前都必须有 `removeReplyBubble(turn);`（18/0）。回归：`check_ui127` 21/0、`check_ui124` 40/0、`check_ui112` 31/0、`check_ui116` 18/0、`check_ui136` 14/0 全绿。

## 1.1.52（2026-12-27·电脑版 + 手机版）

- **删·空转检测与停止整道撤销（主人判定「还是会误检测」）**
  - 删 `src/harness/idle-stop.mjs` 模块、删 `harness/index.mjs` 导出、拆 `src/agent.mjs` 全部接线（import / `_idleGuard` 创建 / 轮首 warn·stop 判停块 / 正文 `noteText`×2 / 工具 `noteTool`）。只剩 repeat-guard 三道「只提醒不否决」（精确重复 / 近似循环 / 结果指纹空转，永不杀轮）和长任务时间闸 `TURN_WALL_LIMIT_MS`（15 分钟级，与空转检测是两回事）。`read_file` 按行读（1.1.48 的 `start_line/line_limit` 根治）原样保留。
  - 门禁 `check-idle-stop` 改回反向守：模块已删、不再导出/接线、src/public 静态代码不再出现空转自动停文案、时间闸与三道只提醒仍在（10/10）。回归 `check-repeat-guard` 32/32、`check-futile-guard` 13/13、`check-identifiers` 145 文件 0 未定义。
- **改·工具调用显示名全中文化（MCP 工具名不再露英文）**
  - 病根：MCP 工具名是运行时按 `mcp__<server>__<tool>` 拼的（`src/mcp.mjs`），永远进不了前端静态 `TOOL_NICE` 表，只能走「下划线换空格」的兜底，界面露一串英文。
  - 电脑版前端（`public/index.html`）：新增 `niceMcpTool` 按命名形状拆成中文框架「用外部工具 · <服务名> · <功能名>」——服务名当专有名词保留（如 blender），功能名摊开成小写英文词并在末尾加「（外部）」标明来源（`mcp__blender__create_cube` → 「用外部工具 · blender · create cube（外部）」）；`niceTool` 在查表未命中时先走它。认形状不认具体服务，以后接任何 MCP 都自动生效。历史记录重放同样过 `niceTool`，老记录一并变中文框架。
  - 手机版（`ToolLoop.java` / `LocalChatActivity.java`）：`summarize` 兜底 `return name` 改为 `toolCnName(name)`（同款 MCP 中文框架 + 下划线/驼峰摊开）；补齐 14 个表外工具的中文摘要（`run_command`、`devkit_*` 五个、`make_docx/pdf/pptx/xlsx` 四个、`browser_frames/read/state/wait` 四个——以前全露英文原名）；工具行标题（summary 为空的老记录）和展开详情首行也接 `toolCnName`（详情保留括号里的机器名供排查）。
  - 门禁：`check-tool-naming` 新增 MCP 形状段（42/42，含真跑 `niceMcpTool` 四形状 + 接线断言）；手机新哨兵 `check_ui136.py`（14/0：注册名单×摘要覆盖审计 + `toolCnName` 真编译真跑用例）。既有审计不变：静态注册工具查 `TOOL_NICE` 缺名仍当场红（本轮漏 0）。
- **改·消息时间显示改「悬浮才清晰」（主人 2026-12-27 要求）**
  - 旧口径（2026-11-18）是每条消息常驻挂完整时间「年-月-日 时:分:秒」；新口径：正文下方不再常驻完整时间，平时只露「月-日 时:分」淡字（opacity .45），鼠标悬浮到该消息显示的那一行上时切换成完整清晰格式「2026年12月27日 星期六 17:01:03」并变亮（opacity 1），原生 `title` 悬停提示照留。
  - 实现（`public/index.html`）：`.msgTime` 样式改淡字 + `.msg:hover .msgTime` 变亮；`attachTime` 默认写短格式，短/全格式存 `dataset`，在整条消息（wrap）上绑 `mouseenter/mouseleave` 切换文本——鼠标停在正文上也算悬停到那一行。三个气泡组件接口不变（仍调 `window.attachTime(w, ts)`）。
  - 门禁 `check-msg-time` 新增新口径段（默认短格式、dataset 存双格式、悬停切换、`.msg:hover` 变亮、title 带星期），全套 42/42。发给模型的 `[时间]` 前缀、【现在】块、电量口径全不变。

## 1.1.51（2026-12-27·电脑版 + 手机版）

- **加·切换模型时自动探测支持的思考档位并隐藏不支持的（主人 2026-12-27 要求，电脑+手机两端）**
  - 电脑版后端（`src/thinking.mjs`）：`detectSessionLevels` 新增 `opts.fresh`（作废已完成的缓存、强制重问上游 `GET <base>/models[/<model>]` 的 `supported_reasoning_efforts`，正在飞的那趟复用同一请求、不并行多打）；非 probe 时仍是 `wait:false` 快路径（本地保底立刻回、后台探测），切会话不许等上游的规矩不变。
  - 电脑版服务端（`src/server.mjs`）：`sessionConfigView` 新增 `probe` 分支——`GET /api/session-config?probe=1` 或「切模型那一刻」（`set` 带 `modelId`）时等探测真结果再回包；`GET /api/thinking` 新增 `activeLevels`，`POST /api/thinking/set` 回包也带上（保存档位不冲掉已探到的支持表）。
  - 电脑版前端（`public/index.html`）：顶栏 `loadTopCfg` 先按快路径画（保底全档），再后台补一刀 `probe=1` 拿真结果换上并重画顶栏标签 + 已开着的思考菜单（补探**不 await** loadTopCfg 本身，不拖慢切会话）；模型面板「当前思考强度」下拉只画 `activeLevels` 里的档位（没有就回落全量兜底），点行切模型后后台拉 `/api/thinking?probe=1` 换档位并重画（切走再回来旧结果丢掉）；思考菜单里当前存的档位要是被藏了就明说「当前存的档位这个模型不支持（已隐藏）」。
  - 手机版（`LocalChatActivity.java`）：新增内存探测缓存（键 = 地址+模型名+密钥三元组的 SHA-256，不落盘——key 不写盘；结果 10 分钟、进行中 60 秒）和后台线程（`xiaoyu-think-probe`，1.5 秒超时、问两条路径 `/models`、去尾 `/v1`，单查优先、列表条目兜底，`none`→`off`）；`thinkingLevelsFor()` 是桌面端 `wait:false` 的手机版：已探到就用那张表、没探到立刻给保底全档并起后台探、永远不等主线程。冷启动（`onResume`）、切会话模型（`setSessionModel`）、全局模型设置保存后（`showSettings` 保存）三处触发：切模型那一下用 `fresh`（已探完也强制重问，正在飞的那趟复用），探完回主线程刷顶栏 + 已开着的会话/全局思考面板（对不上三元组 = 已切走，旧结果丢掉，不拿旧结果盖新模型）。顶栏文案、会话思考面板、设置页全局面板、发请求（`sendOpts`）四处全改动态表：存的档位不在表里就落回「默认」（不发这个档位）；面板里被藏的档位明说一声。老的静态 `thinkingSupport` 保留给官方 deepseek-flash 本地特例与哨兵字符串，其余调用点已迁走。
  - 口径跟桌面端对齐：上游报了支持档位就只列它报的，没报就给全档保底（不臆测，比如 Niko 那家 `/models` 根本不报这个字段，探完就是保底全档）。探测只在切模型那一刻付一次价（最坏两条路径 ×1.5 秒，只在用户明确切模型时），日常切会话走快路径。
  - 门禁：`check-topcfg-fast` 更新接线断言放行 probe 三元并新增「四之二 fresh 行为」段（19/19，含在飞复用只打一次上游）；`check-thinking-levels` 新增第〔十二〕段接线断言（79/79）；手机哨兵 `check_ui112` 新增 F1~F7 并更新 D4 到动态表口径（31/0）、`check_ui117` 7/0、`check_ui127` 21/0。相关回归 `check-ui` 过、`check-bom` 10/10、`check-identifiers` 145 文件 0 未定义。

## 1.1.50（2026-12-27·电脑版；手机版仅版本号对齐）

- **加·模型页预设【Niko中转】（`https://us-1.nikoapi.xyz/v1`，主人 2026-12-27 要求）**
  - `public/index.html` 的 PROVIDERS 预设表在「丸子中转」后新增一条：`key:'niko'`、`name:'Niko中转'`、`base:'https://us-1.nikoapi.xyz/v1'`、`match:/nikoapi/i`、`models:['muse-ember-1.1']`，提示写明地址带 /v1、关思考别选。
  - 新门禁 `scripts/check-model-providers.mjs`（10/10，stash 对照 5 挂确认红）：Niko 条目在场、名字/地址/模型对得上、key/base 不重复、丸子未被误伤。相关回归：`check-ui` 过、`check-bom` 10/10、`check-identifiers` 145 文件 0 未定义。
- **答·muse-ember-1.1 开最高为何没思考链（实测，非代码改动）**：这条模型（`mmy5ik6c3hut7`，`us-1.nikoapi.xyz/v1`，无单独思考方言、走 openai 通道）发 `reasoning_effort: max` 上游认（HTTP 200，`reasoning_tokens` 高达 672），但**明文思考链时有时无**：同一种写法连测多遍，有时回 `reasoning_content` 明文、有时只回加密的 `reasoning.encrypted` 块（界面无法显示）。另：这家「关思考」写法（`thinking:disabled` / `reasoning_effort:none`）一律 400，选「关」在这家用不了。
- **手机版**仅版本号对齐（versionCode 76 / 1.1.50），逻辑无改。

## 1.1.49（2026-12-27·电脑版；手机版仅版本号对齐）

- **改·【接着可以问】与【Tab键预测】做成插件页开关（主人 2026-12-27 要求）**
  - `src/features.mjs` 新增两条纯前端偏好（`tools: []`，跟「发送缓冲」一个样板），SCHEMA_VERSION 6→7：`suggestChips`（接着可以问）默认关；`tabPredict`（Tab键预测）默认开。均按会话存。
  - 存量口径：老 `.state/predict.json` 里明确关过预测的（`enabled===false`），升级那一刻由 `getEnabledMap` 种子进 `tabPredict=false` 并写回标记 `migratedToFeatures`，不会被默认开顶回来；没存过/坏文件按默认开（与老口径一致）。
  - 前端（`public/index.html`）：建议行整行受 `suggestChips` 控（关了静态例子和模型建议都不画、也不再去要建议）；预测浮层与请求受 `tabPredict` 控（关了不请求、不画）。插件页点开关当场生效，不等下一句；都没加载到开关时按默认处理（接着可以问按关、Tab 按开）。
  - 服务端：`/api/predict` 门禁改读 features 的 `tabPredict`（按会话）；老 `/api/predict/prefs` 入口保留形状兼容并直接转发写 features（不带 sessionId 时落全局表），两边永远是同一颗开关；设置页 `#predSw` 改走 `featSetFeature('tabPredict')`，与插件页那颗双向同步。
  - 门禁 `check-predict-next` 更新到新口径并新增第〔六〕段（两条登记、默认关/开、纯前端、插件页可见、前端受控、当场刷新）：54/54。相关回归：`check-ui` 过、`check-bom` 10/10、`check-identifiers` 145 文件 0 未定义、`check-features-complete` 3/3、`check-features-portable` 97/97、`check-feature-readpaths` 63/63、`check-cc-read` 29/29、`check-idle-stop` 39/39、`check-repeat-guard` 32/32、`check-gates-isolate` 6/0。存量种子与 import 不成环均实跑验证。
- **手机版**仅版本号对齐（versionCode 75 / 1.1.49），逻辑无改。

## 1.1.48（2026-12-27·电脑版；手机版仅版本号对齐）

- **修·【鲸鱼娘建模鱼】空转根因：把行号当字符 offset**
  - 现场（`smy56vvyu4c0u`，109 条）：她要看 `agent.mjs` 第 3148 行附近，`read_file` 的 `offset` 是字符位置，她却把行号 3140/82000/14000 当字符 offset 传，读回来全是错位的半截话；于是改用 `run_command` 的 `Get-Content $c[3148..3205]` 一截截抠源码，中间连打 18 次，计划卡 3/9，最后憋出一大段重复状态旁白。现有三道重复检测因此都不响：参数不完全相同、近似检测要求上次失败、结果指纹重合不足。
  - 修法（`src/tools.mjs`）：`read_file` 新增按行读 `start_line`（从第几行开始）+ `line_limit`（读多少行），内部流式换算字符位置；旧字符 `offset/limit` 保持兼容。工具说明写死「offset 是字符不是行号，定位到行号就用 start_line」；字符页脚和按行页脚都同时给出下一段的字符 offset **和**行号锚点（`start_line=末行+1`）。新增 `readTextPageByLines`（流式扫行，不整份读进内存）。
  - 门禁 `check-cc-read` 新增按行读断言（3i~3m + 4e/4f），29/29；`check-tool-out-budget` 页脚断言放宽为认 offset 半截（30/30）。
- **加回·空转自动停 v2（按主人 2026-12-27 新口径；旧判据不恢复）**
  - 新模块 `src/harness/idle-stop.mjs`（`createIdleGuard/idleStopConfig/buildIdleWarnNote/buildIdleStopNote/IDLE_WRITE_TOOLS/readFileOfCommand`），`harness/index.mjs` 重新导出，主循环接线三处：轮首 `check()`、正文 `noteText()`、工具跑完 `noteTool()`。
  - 触发只认两件：① 长时间多次读同一文件（`read_file` 与 `run_command` 里 `Get-Content`/变量赋值路径都数，默认 6 次）；② 连续多次说一样的话（归一化忽略标点/括号旁白，默认连 3 次）。且期间没写成过文件。单纯熬圈数/熬时间（无反复读、无重复话）不触发 —— 1.1.47 删掉的「25 圈/10 分钟无进展」旧判据不恢复，有门禁钉住（搜 40 个不同词熬 40 分钟不报）。
  - 检测到先提醒（一次性程序提示注入）：「至少随便写一次文件证明没空转」，提醒间有 4 个工具调用的改正窗口不连环报；成功写一次文件（写类工具成功 / `run_command` 写盘命令）即清零自证。提醒满 3 次仍没写 → 自动停这一轮（`idleStopped:true`，收尾说明原因，回「继续」接着来）。工具照常执行绝不拦截。
  - 门禁 `check-idle-stop` 从反向守反转为新口径守（37/37）：阈值默认、反复读两条路、写文件清零、重复话断连击、旧判据不复活、提醒满次停、主循环接线。
- **手机版**仅版本号对齐（versionCode 74 / 1.1.48）；空转自动停的手机口径（只读催动手 `READ_ONLY_NUDGE_ROUNDS`）维持 1.1.47 不变。
- **回归**：`check-cc-read` 29/29、`check-idle-stop` 37/37、`check-repeat-guard` 32/32、`check-futile-guard` 13/13、`check-read-progress` 26/26、`check-tool-out-budget` 30/30、`check-identifiers` 145 文件 0 未定义、`check-bom` 10/10、`check-gates-isolate` 6/0。`check-workspace-session` 4 项分页失败为既有基线（干净树同样红，与本版无关）。

## 1.1.47（2026-12-27·电脑版 + 手机版）

- **删·「空转自动停」整道闸（主人实测没空转却被误刹）**
  - 电脑版：删除 `src/harness/idle-stop.mjs`、`harness/index.mjs` 导出与 `src/agent.mjs` 里 `_idleGuard` 全部接线（`createIdleGuard/idleStopConfig/buildIdleStopNote/IDLE_WRITE_TOOLS`、`beginRound/check/progress/noteTool`、`idleStopped` 返回、`idle_stop` 计量结局）。不再按「圈数 + 时间无进展」猜空转；长任务时间闸 `TURN_WALL_LIMIT_MS` 保留。
  - 手机版：`ToolLoop.java` 删除 `IDLE_ROUNDS/IDLE_MS/PROGRESS_TOOLS/idleRounds/lastProgressAt` 与「判断是空转，自动停在这儿了」返回；只留只读催动手（`READ_ONLY_NUDGE_ROUNDS`，只提醒不断活）。
  - 门禁 `scripts/check-idle-stop.mjs` 改为反向守（8 条：模块已删、不再导出/接线、src/public 不再出现空转文案、时间闸仍在）；手机哨兵 `check_ui127.py` 同步改断言 21/0、`check_ui134.py` 18/0。
- **手机版 DevKit 修（主人转达的小鱼 9 条要求，本版先落前 4 条）**
  - ① Android 14+ dalvikvm 只读 dex：启动前清 `code_cache` 旧 odex/dex/vdex/art 与 dexopt 目录，把 ecj/d8 的 jar 复制到 `filesDir/devkit/ro/`（文件 0444、目录 0555）再 `-cp`；每次构建前也先清缓存。
  - ② `devkit_build_apk` 失败给完整输出：返回失败阶段、退出码、完整 stdout+stderr（不截尾）、各阶段日志，并把整份日志写到 `devkit-out/<工程名>-build-error.log`。
  - ③ 新增 `run_command(command, cwd, timeout_ms)`（`self/ShellTools.java`）：`/system/bin/sh -c` 以 App 自身 uid 执行，默认工作目录文件区，合并输出带退出码，超时杀掉。
  - ④ 新增 `devkit_export_project(project)`：把工程源码 + Manifest + res + `build.sh`（Termux 构建脚本）+ `README-termux.txt` 打成 `devkit-out/<名>-src.zip`，可 `send_file` 发出去。
  - ⑤ 停止落盘补洞：`stopTurn` 只要有思考/工具/正文任一段痕迹就落盘（不再因为正文为空整轮丢掉）。
- **电脑版上一轮全量门禁修复并入**
  - `check-cc-image.mjs` 补 `_isolate-env.mjs`、`check-gates-isolate.mjs` 认 `_isolate-env.mjs` 为隔离（6/0）；`check-ctx-live.mjs` 正则兼容 `_persist`；`persona/xiaoyu.md` 补回【同族】小鲸句（`check-release-agents` 22/22）；`check-no-plain-white.mjs` 白名单登记 `.mdmodal-body iframe`（8/0）；`public/index.html` 顶栏紧凑媒体查询 900→940 并补 721~760 收口（390px 浮层项仍红）。
- **补·拔掉压缩提示里的「要看就重读」引信（1.1.47 后现场热修，未升版）**
  - `src/read-track.mjs:175` 总标题由「压缩前后文件提示（原文都没给你，要看就重读）：」改为「压缩前后文件提示（原文已折进摘要；只补缺的那段，别整份重读）：」，与段尾「只取缺的那段」对齐；自动停闸未恢复，反向门禁照旧守住。
  - 生效同步：`scripts/sync-live.mjs` 写入 17 个文件，`--check` 207 个一致 / 0 差异；重启安装版后 `/api/health` 返回 `ok:true`、1.1.47、`versionSource=code`，`boot-resume-skip:none all=0`。
  - 回归：空转相关 14/14、文案与同步 11/11。

## 1.1.46（2026-12-27·电脑版）

- **修·审批门禁 `check-ask-approval` 夹具两处卡死（门禁 9/9 转绿）**
  - 病根 ①：mock 夹具每次工具调用都回同一个 `tool_call_id: 'qa_tc'`，多步脚本里 observe + key 两个结果同 id —— 按 `tool_call_id` 去重（1.1.45 新增）会把第二个当重复删掉，门禁平白变红。改为每个请求生成唯一 id（`qa_tc_<自增>_<ts36>`）。
  - 病根 ②：脚本步骤计数按「最后一条 role==='user' 之后有几个 tool」算，但 agent 每轮会往消息尾部插程序生成的 user 消息（「每轮开始·第一条」、重复调用告警「（程序提示：…）」等），且 `wireMessage` 会把 `context/_sysNote/_internal` 标记剥掉再发给上游 —— mock 根本分不出真假 user，一见到这些消息就把步数归零。实测 `ui_observe` 被重复 173 次，永远走不到第二步 `ui_key`。
  - 修法：脚本步骤判据改为「从尾部往前数，越过最后一条**纯正文 assistant 回复**（不带 tool_calls）为止的 tool 消息数」——那才是上一轮真正收尾；程序插的 user 消息不再打断步数。
  - 夹具门禁 `check-fixture-tool-script` 补两条断言（尾部插程序 user 消息步数不归零、纯正文 assistant 收尾后新请求从第 0 步重来），25/25。
  - 实跑：`check-ask-approval` 9/9 全过（点「不许」→ 弹确认框 → `ui_key` 返回红 ✗ 没按；点「允许」→ 弹确认框 → `ui_key` 真执行），耗时约 29 秒。

## 1.1.45（2026-12-27·电脑版）

- **修·会话里同一个 `tool_call_id` 出现两份（smy52p38npo4o 实测 94 对）**
  - 现场：170 个 tool_call_id 里 94 个出现两次 —— 前面的（位置正确）是 `[已瘦身·仅留指针…]` 占位，末尾又堆了 94 条同一 tool 结果的**原文**。
  - 病根：`slimHistory` 把内存里旧工具结果的正文原地换成占位，磁盘那份还是原文；`saveSession` 合流只按 `messageKey`（role + tool_call_id + **正文**）去重，正文一改指纹就不同了 → 磁盘原文被当成「磁盘独有的新消息」接回末尾，一份变两份，上游按 OpenAI 协议判非法（重复 id）。
  - 修法（同一判据：`tool_call_id` 全局唯一）：
    1. 合流：新增不看正文的 `messageIdentity()`（tool 按 `tool_call_id`，assistant 带 tool_calls 按 id 列表），内存里已有同身份 → 磁盘那份不接；
    2. 读盘：`sanitizeLoadedMessages` 按 `tool_call_id` 去重，留先出现的那份（位置合法、紧跟 assistant tool_calls）——存量脏会话读出来就干净了；
    3. 落盘：新增 `dropDupToolResults()` 在 `saveSession` 里再兜一层。
  - 新门禁 `scripts/check-dup-tool-call-id.mjs`（21/21）：合流不重复/负向照旧接回/读盘去重/落盘兜底/身份函数/源码层/真会话现场确认。
  - 顺手修：`check-slim-pointer-readable.mjs` 里还认旧措辞「整份」的正则，跟上 12-27 的「存于」新措辞（4 项假红转绿，19/19）。
  - 回归：`check-delete-no-resurrect` 7/7、`check-deleted` 10/10、`check-history-no-loss` 6/6、`check-msg-ops-forget` 45/45、`check-slim-archive` 16/16、`check-slim-dead-pointer` 28/28、`check-slim-level-format` 15/15、`check-tool-call-slim` 12/12、`check-ordered-doc-slim` 14/14、`check-context-cache` 18/18、`check-bom` PASS、`check-identifiers` 145 文件 0 未定义。
  - 真会话验证：读 `smy52p38npo4o.json`（只读）422 条 → 306 条，重复 `tool_call_id` 94 → 0。

## 1.1.44（2026-12-27·电脑版）

- **显示修正：四个工具卡补中文名（check-tool-naming 一直红的最后一条转绿）**
  - `TOOL_NICE` 补上：`check_ai_flavor` →「查AI味」、`get_time` →「看时间」、`get_weather` →「看天气」、`get_location` →「看在哪儿」。之前这四个在工具卡上露英文原名。
  - 前端 React 层通过 `bridge.js` 的 `niceTool` 复用 `index.html` 的这张表，改一处两端生效。
  - 回归：`check-tool-naming` 36/36（原 35/36）、`check-tool-registry` 8/8。

## 1.1.43（2026-12-27·电脑版）

- **记忆对标 Claude Code：补上用户级记忆 `~/.claude/CLAUDE.md`**
  - Claude Code 记忆两层：用户级 `~/.claude/CLAUDE.md`（全局偏好）+ 项目级 `CLAUDE.md`（工作区，已由 project-docs 负责）。新增 `src/claude-memory.mjs` 补上用户级那层：只在文件存在且非空时注入，标题 `【我的全局约定（~/.claude/CLAUDE.md · Claude Code 用户级记忆）】`，上限 8000 字（超了截断留话），CRLF 归一、剥 BOM。
  - 没文件/空文件 → 空串，上下文前缀零变化（不影响缓存与既有门禁）；`CLAUDE_USER_MEMORY=0` 可整体关；`CLAUDE_USER_MEMORY_PATH` 可指定别的路径（门禁用）。
  - `agent.mjs` 的 `contextMessage` 把这块排在【项目说明】之后、【会话记忆本】与【现在】之前（恒定块在前、易变块在后）。
  - 新门禁 `scripts/check-claude-memory.mjs`（14/14，跳过 1）：缺失/空/空白空串、标题与内容、CRLF/BOM、超长截断、开关、contextMessage 位置、源码层。
  - 回归：`check-context-cache` 18/18、`check-project-docs` 33/33、`check-identifiers` 144 文件 0 未定义、`check-bom` PASS。

## 1.1.42（2026-12-27·电脑版）

- **看图工具 `read_image` 对标 Claude Code 口径**
  - 相对路径改按「这个会话的工作区」解析（之前用 `process.cwd()`，跟 `read_file` 不一致，工作区里的相对路径图直接找不到）；找不到时回退共享区。
  - 报错全改人话：没给路径 / 图不存在 / 这是目录（提示 `list_dir`）/ 不是图片（标出扩展名并提示用 `read_file`）/ 0 字节空图 / 超过 12MB 上限先压。
  - 工具说明同步写清：相对路径按工作区、大图自动缩一版、12MB 上限。
  - 新门禁 `scripts/check-cc-image.mjs`（11/11）：工作区相对路径能读、返回路径指向工作区、非图片/目录/空图/超大/空路径五条报错、说明与源码层（用了 `workspaceFor`）。
  - 回归：`check-turn-image-budget` 6/6、`check-image-maxchars` 6/6、`check-image-protect-window` 6/6、`check-tool-registry` 8/8、`check-identifiers` 144 文件 0 未定义、`check-bom` PASS。

## 1.1.41（2026-12-27·电脑版）

- **文件读取工具对标 Claude Code（Read 风格）**
  - 文本输出逐行带行号（`     1→内容`，右对齐 6 位 + →），翻页读（offset/limit）行号接着全文真实行号数，不重头来；页眉补上 `第 X~Y 行`。
  - 超长单行截到 2000 字并留话（Claude Code 同款上限，`src/cc-read.mjs` 的 `READ_LINE_MAX`）。
  - 入口体检给能读懂的人话：空文件 → `[空文件] … 0 字节`；目录 → 列出前 200 项并提示 `list_dir`；二进制（按扩展名 + NUL 字节比例判断）→ 明说不是文本，不再吐乱码。
  - 图片照旧走多模态（返回 `images`，不套行号）。
  - 新门禁 `scripts/check-cc-read.mjs`（22/22）：行号格式/起始行号/末尾空行、超长行截断、真跑 read_file 翻页行号续数、空/目录/二进制/图片四条路径、源码层接线。
  - 回归：`check-read-progress` 26/26、`check-tool-out-budget` 30/30、`check-identifiers` 144 文件 0 未定义、`check-bom` PASS、`check-args-pointer` 73/73、`check-oversize-cap` 23/23、`check-ordered-doc-slim` 14/14。

## 1.1.40（2026-12-27·电脑版）

- **回滚 1.1.38 的「读文件自动派子 Agent」：改回由模型自己决定要不要派（主人要求）**
  - 去掉 `read_file` 里的自动分流（默认调用大文件不再偷偷拆页派 1~6 个子 Agent 读+摘要），恢复为原样：单次最多返回 16000 字，末尾写明「后面还有 N 字，用 offset=N 继续读」；带 `offset`/`limit` 照旧直接给原文那一段。
  - 工具说明、`offset`/`limit` 参数说明恢复原措辞。
  - 删除 `src/read-split.mjs` 与 `scripts/check-read-split.mjs`（不再有自动分流这条路径）。
  - 子 Agent 工具本身（`ask_subagent` / 子 Agent 派活）原样保留：要不要分块派、派几个，由模型自己判断、自己调。
  - 回归：`check-read-progress` 26/26、`check-tool-out-budget` 30/30、`check-identifiers` 143 文件 0 未定义。

## 1.1.39（2026-12-28·电脑版）

- **持续模式：从 Codex 的 persistent mode 移植（主人要求）**
  - 入口：顶栏【打开工作目录】**左侧**新增【持续模式】按钮（`#persistBtn`），按会话开关，状态存 `.state/persistent.json`（跟小鲸在场同一套写法：mtime 缓存 + 临时文件改名原子写），换设备一致；手机版共用这份页面，按钮没设 `hidden` 两端都看得到。
  - 规矩块（`src/persist.mjs` 的 `persistBlock`，译自 Codex `prompts/templates/persistent_mode.md`）：开着时 `contextMessage` 注入【持续模式（开着）】—— 主动跟进但别瞎忙（只找对刚完成工作**直接有用**的后续）、范围不变（**不扩大授权**，范围外的先请示）、别重复说话、有始有终（不自定提前收工点）、等待要有节奏、有事才说话、收工信号「【持续模式·收工】」；并附当前预算状态行。**没开时返回空串**，不碰既有上下文缓存断言；排在【现在】之前（【现在】必须最后一块）。
  - 自动跟进（`server.mjs` 的 `maybePersistContinue`）：四个轮次收尾点（主轮 `/api/chat`、排队/叫醒轮 `startQueuedTurn`、递话轮 `startPeerTurn`、重启续跑 `resumeInterruptedTurn`）正常收尾（没被点停止、这轮有正文）后，`persistDecide` 判「可续」就延时 2.5 秒（`PERSIST_DELAY_MS` 可调）复用 `startQueuedTurn` 再起一轮；历史里塞一条程序提示（`role:'user'` + `context:true` + `_sysNote:true`，口吻「（程序提示：…）」不冒充主人）。
  - 停止条件：模型正文最后单独写一行「【持续模式·收工】」→ 链条停；主人亲自发话 → 链条 `persistResetChain` 从零重算（`/api/chat`，`resume` 除外）；次数到顶（`PERSIST_MAX_ROUNDS`，默认 20）或时间到顶（`PERSIST_BUDGET_MINUTES`，默认 30 分钟）→ 停，并只留一条可见提示（assistant note，`persistTakeExhaustedNote` 只提醒一次）；这轮被点停止 / 子 Agent 还在跑 → 不续。
  - 接口：`GET/POST /api/persist`（`{sessionId, on?}`，仿 `/api/fish`、`/api/whale`）；删会话清理步骤新增 `persist-on` → `forgetPersistSession(id)`。
  - 前端：按钮 `.on` 珊瑚橙高亮（仿原办事模式）；点击 `POST /api/persist` 切换；`loadTopCfg` 切会话时调 `refreshPersistBtn` 随会话刷新；开机 350ms 补一次初始画态。
  - 新门禁 `scripts/check-persist.mjs`（52/52）：开关存取/清会话清理、规矩块关键规矩与未开空串、contextMessage 位置、`persistDecide` 六档（off/go/done/max/budget）、记账/重置/到顶只提醒一次、文案口吻、server 接线与前端按钮在 openDir 左侧（源码层钉死）。
  - 回归：`check-context-cache` 18/18、`check-identifiers` 144 文件 0 未定义、`check-bom` PASS、`check-forget-presence` 44/44。

## 1.1.38（2026-12-28·电脑版）

- **读文件分流：小文件直读，大文件派 1~N 个子 Agent 分块读完再总结汇报（主人要求）**
  - 现状问题：`read_file` 单页 16000 字，大文件只能主智能体自己一页页翻 —— 每翻一页都是整段原文进主上下文，翻几页就把上下文撑满，压缩后又忘了读到哪，回头猜 offset 重读（1.1.35 查的 smwcwq8lbz3ly 连读 12 次就是这个病）。
  - 新行为（`src/read-split.mjs` + `read_file.run` 接入）：
    - **小文件（≤ 一页 16000 字）**：照旧直接给原文，不派子 Agent。
    - **大文件（> 一页）**：不把原文倒进主上下文；按页切成连续块，2~3 页派 **1 个** 子 Agent 顺序读完，更多页派 **2~6 个**（`MAX_WORKERS=6`）并发读，各自只交一段摘要（≤1500 字），由主智能体汇总。每个子 Agent 的派活写清了绝对路径、offset 起止、每次 limit，并申明只读（`allowWrite:false`）、带轮数上限与 5 分钟超时。
    - **逃生门**：调用时带了 `offset` 或 `limit` = 明确要原文某一段，照旧直读、不分流；环境变量 `READ_SPLIT=0` 可整体关掉；子 Agent 内部（`subagentDepth()>0`）不再分流（防无限套娃）；分流全失败自动退回正常分页，不报错。
    - 分流成功后把整份文件记为「已读」，页脚不再催她从头翻；返回摘要头里写明「要看原文某一段，用 read_file 带 offset/limit」。
  - 工具说明同步改写：小文件直给 / 大文件派子 Agent 出摘要 / 带 offset·limit 直接要原文。
  - 新门禁 `scripts/check-read-split.mjs`（45 项）：分档纯函数（首尾相接、不重不漏盖满全文）+ 真跑 `read_file`（小文件直给不派；大文件派多个子 Agent 且拿到的是摘要不是原文；带 offset/limit 不派；`READ_SPLIT=0` 不派；子 Agent 内部不派；全失败退回分页；部分失败照样汇总并标出没读成的那段）+ 源码层钉住分流接入与防套娃/开关/说明。
  - 回归：`check-read-progress` 26/26、`check-tool-out-budget` 30/30、`check-identifiers` 143 文件 0 未定义、`check-bom` PASS、`checkToolDocs()` 无告警。

## 1.1.37（2026-12-27·电脑版）

- **「空转闸把【装MCP鱼】停了」复查 + 根治：不是它不想干，是图进不了上下文把它逼成读图循环**
  - 复查现场（`smy52p38npo4o.json` 08:14:28 → 08:24:38，47 圈 52 次调用）：它真在干活 —— 找到 Wallpaper Engine 壁纸、抽图版、ffmpeg 切帧；Blender MCP 也真连上了（`get_addon_status` 成功，addon 2.11 / 协议 23 / 带 `execute_code`）。`generate_3d` 两次失败：一次参数形制错（`give exactly one of prompt or image`），一次「No 3D generator is enabled … 要开 Hunyuan3D / Hyper3D Rodin / Tripo 或 Meshy 并填 API key」。**MCP 是通的，图生模型那条路当时没配 key 走不通**。
  - 真正的病根：**本轮工具图的预算分配方向反了**。`stripImages` 从旧往新发预算（单张 ≤ 窗口 50%、本轮总量 ≤ 窗口 60%），开头 `look_screen`（10.4 万字符）+ 图版（14.2 万字符）两张就把 27.5 万字符预算吃到只剩 3 万 → 之后 **20 次 `read_image` 几乎全被压成「图本身不进上下文」**；可正文里又写着「图已经直接给你了，看就行，别去猜」，模型以为没看见，就再读一次（`f05.jpg` 3 次、`s2.jpg` 2 次、`sheet_01` 3 次……）→ 一句正文没写、没写盘 → 空转闸按规则刹停。
  - 修①（方向）：`compact-core.mjs` 的本轮工具图预算改成**从最新往回**分 —— 先给最新那张留座，旧的让位（落盘成文字）。「刚调完 read_image 就一定看得到这一张」，循环从源头断。
  - 修②（按张）：预算改成**逐张**分配（`slimImages` 新增 `slimIdx` 选项）。以前一条消息里总长超限就整条全压 —— `video_sheet` 一条带 4 张图、每张 60~74 万字符，4 张全没；现在装得下几张就留几张最新的，其余落盘。
  - 修③（缩图）：`agent.mjs` 在把工具返回的图片路径编码成 `dataUrl` 前先量长度，超过单张上限（窗口×50%×3.5）就先走 `shrinkImageForContext` 缩一档（如 video_sheet 的 445 KB PNG 图版 → 768px JPEG），别让它在 stripImages 里白白被压成文字。
  - 修④（措辞）：落盘说明改写（`slimImageNote`）：「这一张没有进上下文（这一轮图太多 / 窗口装不下，只留了最新的几张）。要用它：用 read_image 打开这个路径就会给你看；别反复重调同一个旧文件」——不再用「图本身不进上下文，要看得用工具打开这个文件」这种和正文自相矛盾的写法。
  - 门禁 `check-turn-image-budget.mjs`（6 项）：三张图预算只够两张 → 留下的必须是**最新**两张（注入「从旧往新分」立刻判红 `[1,0,0]` 期望 `[0,1,1]`，还原复绿）；一条多图消息按张落盘（留 2 张）；旧措辞不许回来；新措辞写清两条；主人的新图不受影响。
  - **附带回答「电脑版读文件是不是 4000 字限制」**：不是。电脑版 `read_file` 单页 **16000 字**（`READ_PAGE_MAX`，1.1.33 起；之前是读到 20000 再由 `clipToolResult` 砍成头尾），页脚给准确 `offset` 续读；手机版单次 20 万字（`READ_CHUNK_CHARS=200000`）。「4000」只出现在一条命令输出裁头时的尾部保留长度（`clip()` 保尾 4000）。该会话里 `read_file` 读 15644 字的 `mcp.mjs` 出现「第 1~6001 字」是模型自己传了 `limit:6000`，不是系统限制。

## 1.1.36（2026-12-27·电脑版）

- **「系统提醒是以我的名义提示的吗？」——答案是「是」，现在改成程序自己说话**
  - 三条只读/空转提醒（`repeat-guard.mjs` 的 `buildMessage` / `buildFutileMessage` / `buildNearMessage`）和「只回了我在」那条重问（`agent.mjs`），全都是 `role: 'user'` 发的。`_internal` 只影响落盘和界面，**不影响发出去** —— `llm.mjs` 的 `WIRE_KEYS` 只放行 role/content/name/tool_calls/tool_call_id，别的字段剥掉，但 `content` 原样送。所以模型看到的就是「主人刚开口说了这句」，它把程序的重问当成了主人又催了一遍。
  - 四条统一改成 **`（程序提示：…）`** 开头，正文里删掉「主人」二字（`buildNearMessage` 末尾「主人明确不希望这样」、`buildMessage` 的「主人明确不希望这样」、`agent.mjs` 的「主人刚刚说的是：」→「你刚刚收到的那句是：」）。形制不动：仍是 `role:'user'` + `_internal` + `_dropRetryHint` + `context`（工具协议只认 user/tool 两个位置插话）。
  - 门禁 `check-repeat-guard.mjs` 补到 **32 项**：6g/6h 钉 `buildMessage`、6i/6j/6k 钉 `buildFutileMessage`（连喂 8 次同一份失败结果触发）、**6l/6m/6n/6o 新钉 `buildNearMessage`**（造「改一个字符 → 失败」的序列，每次参数不同、精确计数各自为 1，才不会被「完全相同」抢先报掉）。注入验证三处（去掉 `buildMessage` 前缀 / 去掉 `buildFutileMessage` 前缀 / `buildNearMessage` 冒出「主人」）→ 各 1 红，还原后 32/32 绿。
  - 说明：上一轮注入时第 3 处没变红，就是因为 `buildNearMessage` 一直没有门禁覆盖 —— 这次补上了。

- **`package.json` 版本号对齐**：从 1.1.28 直接跳到 **1.1.36**（1.1.29~1.1.35 都只写了 CHANGELOG、没动这个字段）。`config.mjs` 的 `version` 就是从这份 JSON 读的，界面/健康检查里显示的版本号此前一直停在 1.1.28。全库搜过 `1.1.28` 只剩 `agent.mjs` 一句注释（`【1.1.28 修】`），没有门禁硬断言这个值。

## 1.1.35（2026-12-27·电脑版）

- **「思考强度改成关，却还在思考」——先说一句实话：这个模型在网关那头根本关不掉**
  - 实测（同一句「9.11 和 9.9 哪个大」，`api-a6api.asia` / `deepseek-v4.1-flash-1214`）六种写法全试：什么都不发、`thinking:{type:disabled}`、`disabled + reasoning_effort:none`、`enable_thinking:false`、`reasoning_effort:none`、`disabled + enable_thinking:false` —— **六种全部 HTTP 200，六种都吐了 reasoning_content**（181~306 字）。也就是说在这个接入点上「关思考」不是我们发得对不对的问题，是上游压根没有这个开关。这是上游限制，代码改不动它。
  - **但代码里确实有一条会让它更糟的缝，这次堵掉了**：`llm.mjs` 的降档链在网关回 400/422「这个字段/值不认」时无条件 `level = null`，而 `null` = 一个思考字段都不发 = **这个网关默认开思考**。`off` 又不在 `EFFORT_ORDER` 里（`indexOf` 返 -1），所以「关」第一次被拒就直接落到 `null`，一档都没降 —— 等于主人亲手关掉，程序悄悄替她打开。`thinking.mjs` 的 `fallbackChain` 早就写死了「off 只试一次，绝不接 null」，只有 `llm.mjs` 两处（`streamChat` 主循环 + `chat` 非流式）漏了。
  - 修：两处各加两道拦截（`isEffortValueRejected` 之后、`isThinkingUnsupported` 之后），`off` 撞上去**不再退化**，抛一句说人话的错（「这个接入点不接受『关思考』，但也不会偷偷打开它…」），并 `noteUpstreamError` 留下上游原话。强度档退到 `null` 仍保留（那只是不指定强度，语义没变）。
  - 门禁 `check-think-off.mjs`（16 项）：源码层扫每个 `level = null` 前面必须有 `level === 'off'` 拦截（剔除注释里的出现，否则本文件通篇讲这事的注释会假红）；行为层真跑 `fieldsForLevel` 四档方言 + 真发一次请求确认第一枪就带 `disabled`、拒绝后是抛错不是静默重发；第五条钉住方言表两条铁律（off 永远带 `thinking.type=disabled`、`reasoning_effort` 永不发 `'off'` 字面值）。跑前备份 `thinking.json`、`finally` 原样写回。

- **「读文件不干活」——主人猜对了，是压缩 + 记忆的问题，根因是「她看不见自己读到哪」**
  - 实测现场（会话 `smwcwq8lbz3ly` 第 525 步起）：目标一直是同一个 9000 字的 `D:\tmp\novel-now.txt`，`offset` 序列 `2100 → 1000 → 2800 → 4300 → 1600 → 2850 → 4100 → 1900 → 1450 → 2900 …`，**连续 12 次乱序重叠，一次都没读完，一个字都没改**。全库扫描同样形状还有 4 个会话（最长连续只读 9~14 次）。
  - 三层原因叠在一起：① `read_file` 的页眉 `[第 2100~2800 字 / 全文共 6083 字]` 是**唯一**说明「读到哪」的东西，而它随内容一起被 L2 瘦身压成 73 字占位行 —— 她于是完全不知道自己读到哪、总共多长；② 占位行本身写着「**要原文用 read_file 读它**」—— 程序每压一次就发一张「请回来重读」的请柬；③ 没有任何地方记住「这个文件读过哪些区间」，每一轮都从零猜 `offset`。
  - 修①（记忆）：`read-track.mjs` 新增按文件记的**已读区间账**（`noteReadRange` / `progressHint` / `forgetRanges`；重叠与相接的段当场合并，超 40 段时合并最紧的两段）。`read_file` 每页页脚附一句现算的进度：`（这个文件你已经读过 17%（5000/30000 字）。还没读的只有：5000~30000。别再读已经读过的区间了 —— 要接着看就只取上面这些没读的。已经看到的内容够用的话，就直接动手，不要为了「看全」把整份再读一遍。）`；读全了就说「已经全部读过（全文 N 字），不用再读」。这句话落在**最新一条工具结果**里，瘦身只动旧的，所以下一轮一定看得见。
  - 修②（记账顺序）：记账原本写在 `runTool` 外层（读完之后），导致第一页的提示里永远不含刚读的这段 —— 现在挪进 `read_file.run` 里、**先记账再算提示**。实测第一页就显示 17%，第二页 33%。
  - 修③（措辞）：占位行改成「`，存于 <短路径>`」，**不再配动词**。路径仍留着（排查要用），查得到 ≠ 被邀请去读。老格式（「整份 xxx」）在 `slimPointerPath` / 正文降档 / 参数降档三处一并兼容 —— 盘上几十万条老残骸不能因为换措辞就全判成死指针（那比不修更糟：原文还在却被清成「原文已回收」）。
  - 修④（`restoreHint`）：压缩后那份「刚才在看的文件」清单，尾部叮嘱从「接着看就按路径重读」改成「read_file 的页脚会写明已读过 N%、还缺哪几段，只取缺的那段；够用就直接动手，别整份重读」。
  - 门禁 `check-read-progress.mjs`（26 项）：`progressHint` 算法八条（重叠合并、相接合并、乱序合并、读全判定、没读过返空、文件变短夹住、`forgetRanges`）+ `read_file` 真跑两页确认 17% → 33% 且缺口正确 + 占位措辞三条 + 老格式解析两条。
  - 注入验证 3 处（拆主循环 off 拦截 / 拆 read_file 记账 / 把占位措辞改回「要原文用 read_file 读它」→ 各 1 红）后还原复绿。同步微调 `check-args-pointer`（① 短路径断言认新旧两式、新增「不许邀请重读」；② 路径断言认两式）。

- **「上下文记忆是不是有问题？」——上面第 2 条就是它**
  - 记忆本身没丢（`restoreHint` 的「最多 5 份 / 总 10K 字」、`makeSummary` 的 `filesHint` 都正常）。问题在**恢复提示把她推回去重读**，以及**「读到哪」这件事没被记住** —— 两条都已按上面修掉。

## 1.1.34（2026-12-27）

- **思考链 / 工具调用：点内容一下收起，且不再「弹一下」**
  - 根因（两条同一个）：① `SelTextView`（`textIsSelectable=true`）第一次点只拿焦点、走不到 `OnClickListener`；② 更要紧的是——内容一收起，列表整体矮了一大截，但 `scrollY` 还是旧值，视野当场往上跳一屏，观感就是「弹一下才闭合」。
  - 抽 `onSingleTap(view, action)`：判据统一为「位移 ≤ touchSlop、没到长按时长、没有已选中的文字」，一律 `return false`（长按选字、框内滚动都不受影响）。思考链正文、工具详情共用（工具行原来那份内联实现删掉，不重复）。
  - 抽 `keepAnchor(anchor, beforeTopInViewport)` + `viewportTopOf(view)`：收起前记下这块在**视口**里的位置，收起后按新列表位置还原 —— 原地合上。思考链（流式 `buildThinkBox`、历史 `renderPartsMessage`、以及 `renderOneMessage` 里那份历史思考框）与工具行 `toggle` 全部接上；展开仍走 `revealExpanded`（「展开后移到顶部」这个体验保留）。
  - 双击菜单只挂思考链**头部**：原来 `bindDoubleTapTree(think, …)` 把 touch 递归挂在整块和所有子视图上，会跟「点正文收起」抢手势。
- **流式过程中点【↓ 最新】回不到最新**
  - 根因：点下去那一刻 `smoothScrollTo` 的目标是按**当时**内容高度算的；思考链每 33ms 长高一次，几百毫秒的平滑动画跑完时内容又高了一截，于是「滚到底 → 立刻被落下」。
  - 新增 `settleToBottomWhileStreaming()`：同帧 `scrollTo` 落位（不走动画），再按帧补（`postOnAnimation`），只要这一轮还在跑就补到 `bottomGap() <= 2` 为止；【↓ 最新】的点击改成调它。
- 门禁：新增 `check_ui135.py`（23 项），`run.sh` 31 → 32 步；`check_ui125` / `check_ui129`（工具详情 tap 判据改成 `onSingleTap`）、`check_ui130`（双击只挂头部 + 正文单击收起）同步；注入验证 4 处（删工具行收起还原 / 最新退回平滑滚动 / 删历史思考链收起还原 / 删流式思考框正文单击 → 各 1 红）后还原复绿。版本 `1.1.34` / `versionCode 72`。

## 1.1.33（2026-12-26）

- **根治「一直读文件、看文件，不动手」**
  - 手机版根因①：`net/ToolLoop.execute()` 把所有工具结果截到 `TOOL_RESULT_LIMIT = 4000` 字，而 `files/MobileFiles.chunk()` 写在**末尾**的「……后面还有 N 字，用 offset=end 继续读」正好被切掉 —— 模型只看到 `...[结果太长，已截断]`，既不知道还剩多少也不知道下次从哪读，只能从头再读或瞎换 offset。修：调 `read_file` 前把 `limit` 先夹到 `READ_PASS_LIMIT = 3400`（给标题/续读提示留余量），返回的那段完整落在 4000 字内：不触发截断，续读提示里的 offset 也正好是模型真正没看过的位置；通用截断说明也改成能指导下一步（「别原样再调一次同一个工具；缩小范围（加过滤条件，或用 offset/limit 只取需要的那段）再查」）。
  - 手机版根因②：system 里没有电脑版 `src/persona.mjs` 的 `【干活的速度】`（「信息够了就立即停止只读、进入执行阶段」）。修：`LocalChatActivity` 新增 `WORK_PACE_RULE`（与电脑版逐字一致，含 `【边界·别理解错】`），`startTurn` 拼在 sys 最前（思考语言规则之后），带 `!sys.contains("【干活的速度】")` 防重复；子 Agent（`net/SubAgentTool.java`）的 `systemPrompt` 同样带上。
  - 手机版根因③：连着几圈只读不写没有任何提示。修：`ToolLoop.run()` 统计连续只读圈数 `readOnlyRounds`（写类工具成功 / 说了实质正文就清零），达到 `READ_ONLY_NUDGE_ROUNDS = 5` 的倍数时，在最后一条工具结果后面追加「（程序提示：已经连着 N 圈只在读文件/查资料，还没动手改任何东西…）」催动手（挂在工具结果上，不另起 user 消息冒充主人）。
  - 电脑版同一病根的另一半：`src/tools.mjs` 的 `clipToolResult` 截断提示、`src/read-track.mjs` 的 `restoreHint` 恢复提示仍教「用 offset/limit 分段读」，改成「只取你真正需要的那一段，别为了补全把同一份东西再整份读一遍」；`scripts/check-tool-out-budget.mjs` 加两条断言钉住（25 → 27 项）。
- 门禁：新增 `check_ui134.py`（18 项），`run.sh` 30 → 31 步；注入验证（删 read_file limit 夹取 → 1 红；删 `【干活的速度】` 注入行 → 3 红）后还原复绿。版本 `1.1.33` / `versionCode 71`（`check_ui128.py` 版本断言同步）。

## 1.1.32（2026-12-26）

- **弹层展开/收起动画（侧边栏、加号面板、所有底部/居中面板、看图与文件预览）**
  - 以前 `showOverlay` / `showSheetLayer` 都是 `root.addView` 直接「啪」地出现，`closeSheet` / `closeOverlay` 直接 `removeView` 闪没。
  - 新增 `animateLayerIn` / `animateLayerOut` / `removeLayerSafely`：侧边栏从左滑入（translationX −0.86 屏宽 → 0）+ 遮罩淡入；底部 sheet（加号面板、模型设置、人设、文件区…）从屏幕下方升起 + 遮罩淡入；居中卡片淡入 + 0.92→1 放大；收起走反向并在 `withEndAction` 里再摘视图。看图 / 文本预览 / SVG 预览 3 处加 `animateViewerIn` 淡入。
- **发送不再卡一下**：`render()` 拆出 `renderOneMessage(i, …)`（原循环体原样搬家），新增「增量渲染」——还是同一会话、只多最后一条 user 消息、无搜索跳转时只把这一条接在末尾，不再整列 `removeAllViews` + 重建。
- **做过 Agent 任务的会话点开不再卡一小顿**：长会话（>24 条）改分帧渲染 `renderChunk`（每帧 8 条，`postOnAnimation` 排下一帧，`renderGen` 代际作废切会话/重画的旧分帧），画完最后一帧由 `finishRender` 统一落位（标题 / 滚动 / ↓最新）；`completeTurn` 分帧未画完时尾气泡由 `pendingTailTurn` / `settlePendingTail` 延后补上。
- **DevKit 根治 ecj 一启动就 SIGABRT（exit=134）**：`runJava` 改为优先**进程内**执行 `runInProcess` —— `DexClassLoader` 把 jar 里的 `classes.dex` 装进本 App 已跑着的 ART，反射调 ecj `Main(pw, pw, false, …).compile(argv)`（不让它 `System.exit`）/ d8 `D8.main(argv)`，`System.out/err` 重定向到内存缓冲，超时用线程 `join` 控制；jar 载不进来或一调就抛链接异常才退回原 `dalvikvm` → `app_process` 子进程兜底。不再依赖外部 `dalvikvm` 命令（部分机型/新系统一启动就被 ART abort）。
- 门禁：新增 `check_ui133.py`（24 项），`run.sh` 29 → 30 步；`check_ui124` / `check_ui129` 两条断言随 `renderOneMessage` / `finishRender` 搬家同步；注入验证（删 `animateLayerIn` / 删进程内优先 → 各 1 红）后还原复绿。版本 `1.1.32` / `versionCode 70`。

## 1.1.31（2026-12-26）

- **手机版思考链改中文（对齐电脑版）**：电脑版 `src/persona.mjs` 的 `REASONING_LANGUAGE_RULE`（`【思考语言】思考过程（reasoning / thinking）必须全部用中文写，不许出现英文段落。…例外：代码、命令行、路径、变量名、报错原文、专有名词照原样`）此前只存在于桌面端，手机版 system 里从无这条，模型就默认用英文思考。
  - `LocalChatActivity` 新增 `REASONING_LANGUAGE_RULE`（四句逐字对齐电脑版），`startTurn` 里 `String sys = personaFor(activeSession);` 之后、`String systemContext = sys;` 之前拼在 system 最前，带 `!sys.contains("【思考语言】")` 防重复；之后所有能力说明照旧挂在 `systemContext` 后面。
  - 子 Agent（`net/SubAgentTool.java`）的 `systemPrompt(job)` 同样带上这段规则（同一模型，不带照样英文想；net 层不跨包引 Activity，常量各留一份）。
- 新增门禁 `check_ui132.py`（9 项：常量四句逐字、拼接位置顺序、防重复、子 Agent 同带），`run.sh` 28 → 29 步；注入验证（删掉拼接行 → 4 项变红）后还原复绿。
- 版本 `1.1.31` / `versionCode 69`（`check_ui128.py` 版本断言同步）。

## 1.1.30（2026-12-26）

- 手机版按钮自适应换行：新增 `ui/FlowRow.java`（纯 SDK 流式布局，不引 AndroidX）。所有对话框底栏 / 面板底栏 / 顶栏（模型 · 思考）/ 抽屉头部与底栏 / 多选底栏 / 导入导出行改用 `Ui.flowRow`：一行放得下与原来完全一致（含 `Ui.flex` 空档与等分权重），放不下（窄屏 / 大系统字号 / 按钮多）自动折到下一行，按钮保持自然宽度不再互相挤、截断或被顶出屏幕。输入行原有 `syncInputMargins` 自适应保留。
- 新增门禁 `check_ui131.py`（19 项），`run.sh` 27 → 28 步。

## 1.1.29（2026-12-26）

- **手机版：切到有工具调用 / 写代码的会话不再卡顿**
  - **根因（桌面 JVM 实测基线：40 条带工具消息）**：切会话链路上两个主线程同步大活 —— ① `render()` 全量重建每个工具行时 `buildToolRow` 当场拼 `toolDetailText(rec)`（参数 `prettyJson(toString(2))` + 4000 字结果），320 次共 42.3ms / 165 万字符；② `save()` 在主线程把整份 sessions JSON `toString()` 再 `AtomicFile` 写盘，52~71ms / 2.18MB。
  - **修**：① 工具行 detail 改成空壳 `Ui.selectable(this, "", 12f, Ui.DIM, false)`，首次展开时才 `detail.setText(toolDetailText(rec))`（`detailFilled[0]` 标记，之后不重算）；② `save()` 改成「主线程只做浅壳快照 `snapshotMessages`（messages / parts / tools 列表壳子，微秒级）+ 后台单线程序列化写盘 `SAVE_WRITER`（线程名 `xiaoyu-save`）」，`saveSeq` 作废排队旧任务；退出中（`isFinishing()`）当场同步写完再返回，不给杀进程留空档。
  - 哨兵：`check_ui129.py` 的 detail 断言同步成懒生成；新增 `check_ui130.py`（26 项，含 `save()` 异步、快照、seq 作废、退出同步），`run.sh` 扩为 27 步；注入验证（改回同步写盘 / 改回预构建 detail → 对应断言变红）后恢复复绿。
- **手机版：消息操作菜单（复制 / 重新生成 / 删除这条）由长按改双击触发**
  - `addBubble` 不再挂 `box.setOnLongClickListener` / 震动，改为新方法 `bindDoubleTapTree(box, () -> showMessageActions(msgIndex, role, content))`：递归挂在 box 所有子孙上，第一次按下只记时间/坐标、返回 false（单击/拖动/长按选词不受影响），`getDoubleTapTimeout()` 内、位移 ≤ `getScaledTouchSlop()` 的第二次 DOWN 触发菜单并 `return true` 吞掉这一次手势（避免同时触发可选中文字的「双击选词」），`UP/CANCEL` 清状态。`renderPartsMessage` 里后挂进气泡的思考框补挂一次；工具行不挂（详情本身要点一下展开/收起）。
- **手机版：设置页「模型设置 → 语言模型」字段顺序统一为「模型名 → 接口地址 → 密钥」**
  - 以前是「接口地址 → 密钥 → 默认模型名」，与加号面板、设置页生图模型不一致；现在三处同序。
- **其他**：`scripts/check-prompt-facts.mjs` 的出厂人设头断言同步为 `【PERSONA_LOAD】` 首行且全篇仅一次（58/58）。

## 未发布（2026-12-25）

- **新插件：AI味检测（`plugins/ai-flavor/`，功能插件）**
  - 每条助手回复（`.msg.assistant` 的正文气泡，排除 `.reasoningToggle` 思考段）按 deai-promax 朱雀启发式五维打分：句长均匀度（突发性）/ 重复串（困惑度）/ AI 偏好词 / 标点痕迹（破折号、提示语冒号、引号）/ 逻辑明线与段落同构；综合 0~100，越高越像 AI。口径逐项移植自 `zhuque_heuristic_check.py`，同一份样本 JS 与 Python 实跑值一致（AI 腔样本 43 分、人味样本 2 分）。
  - 「小鱼」那行（`.role`）后面出一枚小徽章 `AI味 43`（<35 绿 / 35~54 黄 / ≥55 红），点那一行弹明细面板（五维分数条、命中的偏好词、怎么改）。短于 60 字的回复不评分；流式吐字中先不评（收尾后由 observer 补上）。
  - 零节点侵入：只给 `.msg.assistant` 与 `.role` 加 `data-*` 属性，徽章用 `.role::after` 画（不占布局、不撞右上角回退按钮）；停用（`xy:disable`）时自己拆掉 observer / 事件监听 / 样式 / 面板 / 所有 data 属性，再启用可重挂。
  - 守卫：`scripts/check-ai-flavor-plugin.mjs`（35 项，含与 Python 实跑值对账）；真机隔离实例验证 12/12（插件加载、徽章显示、点开明细、Esc 关闭、停用清理、再启用重挂、短回复与流式跳过）。
  - 安装：仓库里是源（`plugins/ai-flavor/`），实际生效的副本装在数据目录 `plugins/ai-flavor/` 并已在 `.state/plugins.json` 启用。

## 1.1.28（2026-12-25）

- **两端的「空白气泡」修掉了 —— 模型吐的零宽字符 U+200B 被当成正文**
  - **根因**：模型调工具前会先吐一个 U+200B（零宽空格）当「这一圈不说话」的占位，服务端当正文原样落盘（全盘 7 个会话 125 条，小鲸鱼 16 条、搭建鱼 68 条、新会话 20 条、小白曦 18 条）。JS 的 `trim()` 和 Java 的 `trim()` 都**不删** U+200B → 前端判「有字」→ 建出气泡壳，但屏幕上一个字都没有（电脑上还带思考开关，点一下只弹思考）。手机端同理：`setText("\u200b")` 后气泡看着就是空白，之后流式每次都把零宽前缀写进去。
  - **电脑版**：`src-ui/items.js` 新提 `visibleText()`（剥 `<thinking>/<think>/<reasoning>` 标签 + 零宽 U+200B/200C/200D/2060/FEFF 再 trim），`hasText` 改调它；历史路 `turnToItems` 与直播路 `liveToItems` 里 text/say/think 的判空、`_hasTalk` 全部换成 `visibleText`。纯零宽不再建 assistant 气泡壳，思考和工具条目照旧保留。`log.bundle.js` 重建后探针复核小鲸鱼会话空白 `reasoningToggle` 气泡 14 → 0。
  - **手机版**：`ChatMd` 新增 `stripInvisible` / `isInvisibleOnly`（只用于显示/判空，不改存档原文）；`render()` 读历史、`splitSegments` 切段、`renderLiveSeg` 流式切段、恢复路径 `shown`（剥完为空就显示「正在等待回复…」而不是空白）、`completeTurn` 写最终气泡，5 处先剥零宽再判空。
  - 门禁：`scripts/check-air-bubble.mjs` 扩到 25 项（新增「五、零宽字符」端到端：直播 + 历史两路、真话不丢、思考/工具不丢；语义断言替换原字面量断言），注入验证（删掉剥零宽那行 → 4 条变红，恢复 → 25/25）。新增手机哨兵 `check_ui128.py`（真跑 javac/java 验 `stripInvisible`/`isInvisibleOnly` 10 个用例），`run.sh` 扩为 25 步。
- **电脑版：A6 聚合预设换新地址 `https://api-a6api.asia/v1`**
  - `public/index.html` 的 `PROVIDERS` 里把 A6 聚合加回（只留一条；之前误删成两条重复的），`base` 用新地址、`match: /a6api/i`（旧域名也能认）。用户模型列表里 3 条 A6 条目（生图 / 小鱼deepseek-v4.1-flash-1214 / 小鱼gpt-6.3-astra）同步换到新地址，key 保留、active 不变（已备份 `models.json.bak-20261225-a6`）。
- **电脑版：「打开小鱼Agent却是别人的网站」第二次 —— 服务端侧补一道回环自证**
  - 现场：武侠行项目（`jinyong-mud/server/combined.js`）的 `SITE_PORT` 默认也是 8788，它绑 `127.0.0.1:8788`；小鱼开了手机配对时绑 `0.0.0.0:8788`，Windows 允许两者共存，浏览器访问 `127.0.0.1:8788` 命中更具体的 127.0.0.1 那条 → 窗口变成武侠行页面。另外安装版 `app.asar` 还是 11-15 的旧壳（`electron/` 不进 sync-live），上午加在 `electron/main.cjs` 的守卫没生效。
  - 修：`src/server.mjs` 在 `server.listen` 成功后（仅 `lanOn` 绑 0.0.0.0 时）GET 一次 `http://127.0.0.1:port/`，标题不是「小鱼Agent」就 `close()` 自己并抛 `EADDRINUSE` —— 旧壳的端口循环会顺延到下一个端口；新版 `main.cjs` 的守卫照旧双保险。新增门禁 `scripts/check-port-shadow.mjs`（6 项，隔离实例真跑「回环被占必须抛 EADDRINUSE」+「无占位正常起标题是 小鱼Agent」），两条注入验证各变红、恢复 6/6。

## 1.1.27（2026-12-25）

- **手机版：输入框变高时「+」和「发送」不再往上跑 + 短句气泡不再无故折行 + 干活不再干一半自己停**
  - **按钮贴底**：输入行原来是 `LinearLayout(HORIZONTAL)` + 输入框 `width=0/weight=1` + `bar2.setGravity(BOTTOM)`，输入框多行长高时带 weight 的子项首轮测量不到宽度，按钮就跟着跑到上面去了 —— 整行换成 `FrameLayout`：输入框 `MATCH_PARENT`、`gravity=BOTTOM` 撑开父高，`+` 挂 `BOTTOM|START`、发送挂 `BOTTOM|END`，三者共用同一条底边；按钮宽度会变（发送↔停止、系统字号）时用 `OnLayoutChangeListener` 同步输入框左右 margin（初值 54dp / 74dp，不再靠 weight 抢宽度）。
  - **短句不再折行**：气泡 `minWidth` 原来是固定的 `measureText("小鱼？")`（只兜住 3 个字），「小鱼在呢！」这类 5 字短句因为测量偏小被折成两行。改成 `tuneBubbleMinWidth()` —— 用 `Layout.getDesiredWidth(cs, paint)`（认 Span，和真正的排版同一套口径）量实际文本宽度，能一行放下就把 `minWidth` 顶到 `ceil(w)+≥2px`；只有文本含**硬换行**、或本身宽度已超过 `maxWidth-2dp` 时才退回 3 字兜底。流式输出每次 `setText` 后由 `TextWatcher` 重算；代码块旁边的分段 `TextView` 走同一套。82% 屏宽上限、`setHorizontallyScrolling(false)`、高质量断行策略全保留。
  - **工具轮数 6 → 24**：`net/ToolLoop.java` 的 `MAX_ROUNDS` 原来是硬顶 6 轮（桌面端 `maxRounds` 是 `unlimited`），撞顶后旧代码**静默**返回最后一段话，看着就像「干到一半自己停了」。放宽到 24 轮，并且撞顶时明确写一句「（这一轮工具调用已经到上限 24 轮，先停在这里。要我接着做就回一句「继续」。）」，不再装没事。死循环保护照旧：单轮最多 3 个调用、读超时 180 秒。
  - 哨兵：新增 `check_ui127.py`（18 项），`run.sh` 扩为 24 步；`check_ui123/124/125.py` 版本断言同步 1.1.27 / versionCode 65。
- **电脑版：长会话补历史改成「滚到顶自动加载」，顶上那颗提示按钮删掉**
  - 原来对话区顶上常年挂一颗 `↑ 再往前看 100 轮（还有 333 轮没显示）`：既挡视线，又必须精确点它才有反应，滚到顶再多滚一格什么都不发生。现在整个删掉，只留一个入口 —— **主人滚到离顶 240px 以内就自动补下一段（一次 100 轮）**，补完把视口还到「离底同样的距离」，正在看的那条一个字都不挪，只是上面多了内容；一直往上滚就一直补，补到 `start === 0` 自然停。
  - 三条安全线：`olderPending` 防重入（一次补历史要等 React 换完 DOM，期间滚轮还会发好几发 scroll，不防就是一口气补十几段把主线程顶住）；1.5 秒兜底解锁；内容比视口还矮、压根滚不动时也补一次，否则短窗口反而永远看不到前面的历史。
  - 门禁同步：`check-load-earlier.mjs` 从「只点 button.loadEarlier」改成「把 #log 滚到顶」走真实入口，并新增一条「那颗按钮不许再挂回来」；`check-restart-cold-start.mjs` 的 loadEarlier 断言反过来（必须为 false）；`probe-layout-freeze.mjs` / `probe-long-session.mjs` 两个探针也改成滚到顶触发。实测：300 条消息的会话滚三次（6 行 → 106 → 206 → 300）一路补到最早那句，全程没有按钮。
- **电脑版：折叠存档提示收短（对标 WorkBuddy 的轻量事件）**
  - 原来在对话流里插一段长解释「（更早的对话太长，已经折叠存档了 —— 没丢，翻得回；这里是从摘要接着走的。）」，占地方又打断阅读。改成一句「上下文已压缩（更早的折叠存档没丢，点「翻原文」能翻回来）」，样式仍是 `note` 轻提示、`翻原文` 按钮照旧出现；数据一点没动，`.state/folded/` 里的原文、以及 `folded_list` / `folded_read` 两个工具都能翻。
  - 依据：WorkBuddy 的上下文压缩在时间线上只是一条 `context-compaction` 事件，文案就 `Context compressed` 六个词，不往对话流里写解释段。
- **电脑版：每轮回答结束后自动生成「下一句」预消息（输入框上方 chips）**
  - 新模块 `src/suggest.mjs`：取会话尾部若干轮（跳过 `context/summary/note`、剥掉 `<thinking>`、尾部截 1200 字）拼提示词，调 `chat()` 非流式出一组 JSON 数组，`parseItems` 兼容裸数组 / ```json 围栏 / 前后夹废话，`cleanItems` 去序号引号、去重、截 24 字、最多 4 条。缓存键是「消息条数 + 末条时间 + 末条长度」，同一轮只烧一次 token，失败静默退回旧缓存；结果只写 `.state/suggest.json`，**不进上下文、不 push 回会话**。
  - 接口：`GET /api/suggest?sessionId=…&force=1`（有 `force` 就是「换一批」）、`POST /api/suggest/set {enabled}`；末条不是 assistant 消息时直接返回空，不浪费调用。
  - 前端：`startChips` 改成双模式 —— 空会话还是原来的静态鼓励词轮换；有历史就等这轮 `done` 后拉 4 条「接着可以问」，点「换一批」`force` 重生成，切会话时 `xy:session-switch` 立刻作废上一会话的 chips。
  - 门禁：新增 `scripts/check-suggest-chips.mjs`（24 项，含真跑 `parseItems` / `cleanItems` / 开关关闭时不出网）。

## 1.1.26（2026-12-25）

- **手机版：发图不再限制 4 张 + 发来的文件点一下直接看（SVG 直接渲染）**
  - **发图不限张数**：`addPendingImage` 里 `pendingImages.size() >= 4` 的闸门和「一次最多带 4 张图」Toast 删除，挂多少收多少；缩略图条包一层横向滚动（`attachScroll`），新加的图增量追加 `appendAttachCell`（不再每来一张就把前面的缩略图全重新解码一遍）；单张体积保护照旧（`shrinkToFile` 长边 1280 / JPEG q85）。
  - **文件气泡点一下直接看**：`addFileBubble` 点击原来只弹 Toast 报路径，现在走 `openProducedFile` → 后台 `resolveProducedFile`（绝对路径 / 公共下载目录 / `Download/小鱼Agent/<名>` / API 29+ 查 `MediaStore.Downloads` 拷到 `cacheDir/preview` 兜底）→ `openFilePreview`（图片全屏看图，文本 / PDF / Word 提取正文）。
  - **SVG 直接渲染**：新增 `isSvgFileName` + `openSvgPreview`（离线 WebView、关 JS、禁文件/内容访问，SVG 以 base64 data URL 塞进 `<img>` 渲染，可双指缩放；不进 `isImageFileName`，位图路径不会拿到空图）；`mimeOfName` 认 `.svg`；`closeViewer` 销毁 WebView。
  - **用其他应用打开**：预览页 ⋮ 新增这一项 —— `LocalFileProvider` 新增 `share` 段（`cacheDir/share`），`openWithOtherApp` 拷副本后用 `content://` + 临时读权限交给系统选择器，zip / 音视频等应用内没预览器的类型也能开。
  - 哨兵：新增 `check_ui126.py`（21 项），`run.sh` 扩为 23 步；旧哨兵版本断言同步 1.1.26 / versionCode 64。
- **电脑版：一条消息带几张图不再设上限**
  - `src/attach.mjs` 的 `inflateImages` 删掉 `MAX_IMGS = 4` 截断和「还有 N 张图没塞进上下文」省略提示，`_images` 有几张就编几张进 content；单张 8MB 的体积守卫保留（超了跳过那一张，路径仍在正文里）。
  - 门禁：新增 `scripts/check-msg-images.mjs`（真跑 7 张 / 12 张全部变成 `image_url`）。

## 1.1.25（2026-12-24）

- **手机版：工具详情框内可滚可收起 + 新气泡清掉「正在等待回复…」+ 做完工作必须汇报 + 会话里 AI 能看到【上下文长度 / 上下文总长度】**
  - **工具调用详情框**：`buildToolRow` 展开后的内容装进一个圆角底框（`Ui.chipBg()`），外面包一层限高 `ScrollView`（最高 42% 屏高、`AT_MOST`、`fillViewport=false`、显示竖向滚动条），文字不再限长度、超出就在框内上下滑；点摘要行切换 `▸/▾`，**点框里内容本身或空白处也能再收起**（`detail/sc` 的点击都走同一个 `toggle`），展开时照旧自动滚到可见位置。
  - **清掉残留的「正在等待回复…」**：新增 `WAIT_TEXT` + `clearWaitingPlaceholder(seg)` / `clearWaitingPlaceholders(turn)`——把占位气泡置空、`GONE` 并同步 `bubbleShown`；`beginUiSeg`（新段建占位前）、`renderLiveSeg`（`i>0` 新气泡出现前）、`syncToolLines`（工具行出现时）三处触发；被隐藏的占位气泡重新写词前恢复 `VISIBLE`。原来那句 `addBubble("assistant", "正在等待回复…")` 字面保留。
  - **做完工作必须汇报**：`startTurn` 的 systemContext 在 `bubbleCap` 后新增 `reportCap`——只要调了工具或做了多步操作，结束必须用正文向主人汇报做了什么/结果/文件存哪了，失败也要如实说，不许只调工具不说话、也不许拿「知道了/好的/收到」裸回执收尾。
  - **会话上下文实况（AI 可见）**：新增纯 Java `ContextMeter`（零 android 依赖，离机可测）——
    - 窗口表 65 条与桌面端 `src/rates.mjs`（`RATES[*].win` 优先、`WINDOWS` 其次）逐条对齐，匹配规则也是精确 → 不分大小写 → 最长键前缀/包含；认不出来的模型按 128,000 保守估并**明写「不是真值，别当真」**。
    - `estimateTokens / charCount / thousands / liveBlock`：每轮在 `startTurn` 末尾调 `ContextMeter.liveBlock(...)`，把「【上下文实况 · 每轮自动刷新，只给你自己看，界面上不显示】」拼在 system 消息最末尾：本会话真实落盘的条数 / 这次进上下文的条数（含已压进摘要条数与摘要字数）/ 整串约多少字 ≈ 多少 token（本地估算）/ 上次网关回报的真实 `prompt_tokens`（有就报真数，没有明写「还没有」）/ 这个模型的真实窗口（或认不出来的保守估）/ 已用占窗口百分比。
    - `ToolLoop`：请求体加 `stream_options: {include_usage: true}`；流式 SSE 事件帧与非流式 JSON 都调 `reportUsage(event)`，`Listener` 新增默认 `onUsage(prompt, completion, total)`，同时记 `lastPromptTokens()`。
    - `Turn.usagePromptTokens` 收回执 → `runTurn` 末尾落进 `Session.lastPromptTokens / lastPromptAt` 并 `save()`（存档新增可选字段 `lastPromptTokens / lastPromptAt`，即时保存、重启后还在真数）；清空/重来/删回到更早消息时把这两个字段归零，不会拿旧会话真数充数。
  - 哨兵：新增 `check_ui125.py`（静态接线 26 项 + **真跑** javac 编译 `org/json` 桩 + `ContextMeter` 跑 27 组窗口/估算/`liveBlock` 用例 + 桌面窗口表逐条比对），`run.sh` 扩为 22 步；`check_ui123.py` / `check_ui124.py` 版本断言同步到 1.1.25 / 63。

- **电脑版：【外观】新增「背景」页（面板暗度 / 蒙版 / 音乐 + 四套预设）+ 模型菜单删掉「默认」+ 加号里「拍一张屏幕」改名「拍屏」**
  - **外观 → 背景**：外观弹窗加第三个标签「背景」，里面是三条滑块（面板暗度 / 蒙版 / 音乐，0~100%）和四套预设按钮——**原色 95 / 95 / 0、均衡 45 / 20 / 15、透明 0 / 0 / 15、默认 20 / 14 / 15**。预设表 `SKIN_PRESETS` 只在 `public/index.html` 写一份，右下角小面板和外观弹窗共用同一套（`applySkinPreset`），主脚本把读/写/套预设挂到 `window.__xySkin` 给模块脚本用；外观页订阅它的变化，右下角改了值滑块立刻回填，反之亦然。
  - **原色 95% 蒙版原来会被服务端夹成 80%**：`src/skin.mjs` 两处 `clampNum(veil, 0, 0.8, …)` 上限放宽到 1（`readSkin` / `writeSkin` 都改了），`--veil` 真能到 0.95。
  - **音乐音量不再被覆盖**：`pushMusic` 把 `musicVolume / musicOn` 同步记回 `skinState.settings`，拖完音乐再拖面板暗度时，`pushSkinSettings` 整包写回不会拿旧值把音量盖掉。
  - **左上角模型菜单删掉「默认（跟右上角一致）」**：默认时列表里同名模型本身就打了勾，再挂一个「默认」会两个勾并排；现在点当前默认模型只关菜单、不改配置（`isModelCustom` 仍为 false），点别的模型才设成会话自定义，自定义后再点它自己即回默认。
  - **加号菜单**「拍一张屏幕」→「拍屏」（只改文案，功能不动；门禁 `check-frontend-candidate-a` 断言同步）。
  - 门禁：`scripts/check-appearance.mjs` 新增 23 项（预设数值逐项、蒙版 clamp、背景页接线与订阅、模型菜单无「默认」项等），43/43 全过；隔离实例真浏览器 QA 35 项全过。

## 1.1.24（2026-12-24）

- **手机版：工具灰字可点开看详情 + 敷衍闸（「知道了」不再卡死）+ 流式实时分气泡 + 按段各自思考框/工具行 + 带图不再露出 `[图片]`**
  - **工具调用灰字可点开**：`ToolLoop.Listener` 新增 `onToolDetail(name, summary, args, result)`（默认转调 `onToolResult`，老实现不受影响）与 `onRoundStart(round)`；每条工具记录 `{name, summary, args, result}` 存进当前段的 `Seg.tools`；界面上的灰字摘要行 `buildToolRow` 点一下展开「工具 / 参数（格式化 JSON）/ 完整结果」，再点收起并自动滚到可见位置；历史消息重放（`renderPartsMessage`）里也照样能点开。
  - **敷衍闸**：新增纯 Java `ReplyGate`（移植桌面版 `stripAside / fillerLoose / looksLikeFakeDirective / isFillerReply / isCheckIn / needsRealReply / retryNote`，并补上「知道了 / 好的 / 收到 / 嗯 / ok」这类光秃秃回执）；`runTurn` 结束时若主人问的是正事（`needsRealReply`）、她只回了敷衍话或 `EMPTY_REPLY`，就把这段标记 `hidden`（界面整批摘掉、存档跳过、不进上下文），往请求里追加一条纠正提示重新问一次（`fillerRetried` 每轮只重问一次）。`ToolLoop` 同步修复：带 `tool_calls` 的 assistant 消息回填 `reasoning_content`（尾部 4000 字，官方 DeepSeek 域名不回传 / `XY_ECHO_REASONING=0` 可关）；模型只思考不给正文时返回 `lastText` 或 `EMPTY_REPLY` 而不是空串。
  - **流式实时分气泡**：`BubbleSplit` 新增 `splitLive(partial)`（容忍末尾半个 `[[气泡]]` 标记的实时切段）；`renderLiveSeg` 在流式期间就把当前前缀切成多个气泡——第一段复用占位气泡，每多一段就新建一个独立气泡行，各自只重渲染变了的那段，不再等 `completeTurn` 才重画拆分。
  - **按段存思考/工具/正文**：新增 `Seg` 类（每轮模型请求一段：`reasoning / text / tools / roundDone / netDone / 独立思考框 / 工具区 / 气泡列表`），`Turn.segs` 用并发列表存所有段，`uiSeg` 指向界面当前画的段；`tickTurn` 按段推进（跳过 `hidden` 段），每段各自一个思考折叠框、一个可点开的工具区、一组气泡；工具循环每进下一圈 `onRoundStart` 开新段，敷衍重问也开新段。
  - **存档与重放**：assistant 消息新增 `parts` 数组（每段 `{text, reasoning?, tools?}`），草稿 `chat-draft.json` 同样带 `parts`；历史渲染走 `renderPartsMessage` 按段重放（旧消息没有 `parts` 走原路径）；`startTurn` 带上下文时对带 `parts/reasoning/files/images` 的旧消息只拷贝 `role + content`。
  - **带图消息不再露出 `[图片]`**：`renderMessageBubbles` 在图片独立成气泡后，正文分段前先剥掉末尾的 `[图片]` / `[图片 ×N]` 占位符（此前传 `imageNames=null` 导致剥离分支没执行，占位符原样留成一段文字）。
  - 清理：`removeReplyBubble` / `attachLiveTurn` / `onDestroy` 整批摘除 `rowViews` 与各段视图引用；`finishTurn` 把所有段标 `netDone/roundDone`；`stopTurn` 用 `assembledText()` 拼各段正文存档。
  - 哨兵：新增 `check_ui124.py`（静态接线 40 项 + **真跑** javac 编译 `ReplyGate` / `BubbleSplit` 跑 30+ 敷衍/点名/纠正/半截标记用例），`check_ui123.py` 断言同步到 1.1.24，`run.sh` 扩为 21 步全绿。

## 1.1.23（2026-12-24）

- **手机版：分气泡由她自己决定（[[气泡]]）+ 每张图/每个文件独立气泡 + 停止/清后台不再失忆**
  - 分气泡：新增 `BubbleSplit`（纯 Java）——她在正文里写 `[[气泡]]` 就切成两个独立聊天气泡（单独一行或行内都认，标记本身不显示；连续/首尾标记不产生空气泡）。流式期间标记先换成换行显示；`completeTurn` 收尾统一重画，把一条 assistant 消息拆成多个气泡显示（存档里仍是一条消息，上下文不变）。不再按空行自动拆段，分不分由她决定。
  - 说话节奏：systemContext 增加 `bubbleCap`——日常闲聊每段不超过 15 个字并且要拆成多个气泡；工作/汇报/技术回答不受 15 字限制，分不分多个气泡由她自己决定。
  - 图片/文件各自气泡：`renderMessageBubbles` 把每条消息画成多个独立气泡——每张图一个图片气泡（`addImageBubble`），每段文字一个文字气泡，每个文件一个文件卡片气泡（`addFileBubble`，显示文件名 + 已存到 下载/小鱼Agent/ + 大小，点击提示位置）。`send_file` 成功时把文件记进 `turn.producedFiles`（去重），随 assistant 消息存成 `files` 数组，重开会话也照样显示。
  - **停止不再失忆**：旧实现点「停止」直接删占位气泡，已说出的字、思考、图/文件全丢。现在 `stopTurn` 先把已产生的部分（`replyTarget` / 图 / 文件）append 成一条 assistant 消息并保存，再重画。
  - **清后台被杀不再失忆**：流式/工具期间每隔约 800ms 把当前回合草稿（sessionId/text/reasoning/images/files）单线程原子写入 `files/chat-draft.json`；完成/失败/取消/停止清草稿；启动 `loadHistory` 后若无在途回合（`sLiveTurn==null`）且该会话最后一条仍是 user，就把草稿恢复成带 `interrupted` 标记的 assistant 消息并保存、弹提示「上次没说完的回复已保留在聊天里」。
  - 哨兵：新增 `check_ui123.py`（静态接线 + **真跑** javac 编译 `BubbleSplit` 13 个切分/流式去标记用例），`run.sh` 扩为 20 步全绿。

## 1.1.22（2026-12-24）

- **手机版：修「发送消息后上下文会快速滚动一下，然后才正常」**
  - 两个叠加原因：① 发送时 `render()` 整列重画 + 挂占位气泡改高度，而三个贴底回调（`scrollToBottomReliably` / `pinToBottomFor` / `followBottom`）都在 `onLayoutChange` 里再 `scroll.post` 一轮才滚 —— 这一帧先按旧 scrollY 画出来、下一帧再跳到底，肉眼就是「快速滚动一下」；② 整列重画时历史图的缩略图每次重新开线程解码，回来前高度 0、回来后一截截长高，几百毫秒里贴底跟着一截截跳。
  - 修法：三个贴底回调在布局回调里**直接同步 `scroll.scrollTo`**（布局回调时 `list.getHeight()` 已是新高度，当帧落位，没有中间画面）；新增气泡缩略图 24MB LRU 内存缓存（键 = `路径|目标宽度`，不 recycle 位图防「正在显示的图被回收」），`loadImageInto` 命中缓存直接 `setImageBitmap` 返回，重画第一帧就是最终高度；首次解码完成后在 `ui.post` 之前写进缓存。
  - 主人 2026-12-24 更新手机版**全局默认人设**（`DEFAULT_PERSONA` 整份照原文替换，人设行加「说话带旁白，旁白写在括号里。」）；保留上一版原文 `OLD_DEFAULT_PERSONA` 仅用于升级迁移：全局 K_SYS 或会话 persona 只是旧内置人设原样副本时清掉让新默认生效，主人自己改过的不动。版本号按主人要求不变（仍 1.1.22）。
  - 哨兵：新增 `check_ui121.py`（14 项：三个回调同步滚、旧 1.1.16 约束未破、缓存上限/挤出/不 recycle/命中先于异步/解码入缓存），`run.sh` 扩为 18 步全绿。

## 1.1.21（2026-12-24）

- **手机版：文件直存下载、工作目录按会话隔离、她自己收拾临时文件、发图文字截断回归修复、PPT 真正嵌图**
  - 主人反馈四问（保存文件为何弹系统面板要手动点、是否自己工作目录、是否按会话分、临时文件会不会删）+ 截图问题（她发的是几张图而不是 pptx、图片和文字一起发时后面内容显示不全）一次处理。
  - **send_file 不再弹系统保存面板**：直接存进手机公共「下载/小鱼Agent/」。Android 10+ 用 `MediaStore.Downloads` + `RELATIVE_PATH`（`IS_PENDING` 写完再置 0，不需要任何存储权限）；Android 7–9 直接写公共下载目录 + `MediaScannerConnection` 扫描。同名文件自动改成「名字 (1).ext」不覆盖；全部失败才回退旧保存面板。工具返回改为「已保存到手机「下载/小鱼Agent/xxx」…」，她回复里会直接告诉主人存哪儿了。
  - **工作目录按会话隔离**：`MobileFiles` 加会话作用域（回合线程 `ThreadLocal` via `enterSession/leaveSession`，界面主线程 `setSession` 跟随 `render()`），相对路径落点从 `files/xiaoyu-files/` 改为 `files/xiaoyu-files/sessions/<会话号>/`，各会话互不可见、同名不互相覆盖；升级后第一次进新会话会把老文件区的旧文件搬进该会话目录（不丢旧文件）。`resolve / root / delete / move / list / download / devkit 工程目录 / Office 输出` 自动跟着走。
  - **临时文件让她自己记得删**：systemContext 的 fileCap 增加「临时文件自己收拾」——每次任务后用 `list_files` 看一眼工作目录，把没用的中间文件/草稿/临时截图/脚本用 `delete_file` 删掉，只留有用成品和主人可能还要用的；不定时自动清理（主人要求她自己记着）。office-docs 配方也加了同样提醒。
  - **修「图片与文字一起发，后面的内容没显示出来，得长按选中拖动才能看到」回归**：根因是 3 张图三个线程各自解码完才 `setImageBitmap`，第 1 张落位后高度变大、滚动还没跟上的窗口里，后两张的 `stickBottom` 判断误判成「主人往上翻了」，不再贴底，屏幕停在图片+前半段文字且滚动范围按旧高度算。新增 `touchSeq` + `dispatchTouchEvent` 与 `pinToBottomFor(ms)`：贴底后短窗口内（常规 900ms、带图消息重画 2.5s）只要高度变化就继续贴底，主人手指一按立刻停止不抢滚动；`SelTextView` 在 DOWN/MOVE/UP/CANCEL 都把拦截权还给父容器。
  - **make_pptx 真正嵌图**（回应「为什么发的是几张图片而不是 pptx、PPT 只能排文字」）：`slides` 每页新增 `images`（或 `image`）字段，接受文件路径或生图裸文件名（`chat-images/<name>`）；`OfficeWriter` 把图片写进 `ppt/media/imageN.ext`、生成 slide 的 image 关系、在 slide XML 里画 `<p:pic>` 并按原图比例等比缩放（有要点时要点在左、图在右；没要点时大图/网格铺满标题下方），`[Content_Types].xml` 补 png/jpeg/gif/bmp Default；PNG/JPEG/GIF/BMP 尺寸都能解析。
  - 哨兵：新增 `check_ui120.py`（38 项：会话隔离/直存 MediaStore/自清理文案/贴底修复源码/PPT 嵌图源码 + **真跑** 生成带图 pptx 校验 media、rels、`r:embed` 对齐、等比缩放、XML 合法），`run.sh` 扩为 17 步全绿。

## 1.1.20（2026-12-25）

- **手机版：补上 Office 文档生成能力（PDF / Word / PPT / Excel），把小鱼的「做不了」变成「能做」**
  - 起因：主人发来会话截图，小鱼回答「PPTX 是二进制 zip 文件，无法直接制作」「PDF 显示中文需要嵌字体，超出文本生成范围，所以真做不了」——这是**能力缺口**不是事实。现在手机端本地就能生成这四种文件并发出去。
  - 新增 `self/OfficeWriter.java`（纯 Java、零 `android.*`，离机可编译可跑）：极简 OOXML 写出——DOCX 7 部件（`word/document.xml` + 样式/关系/属性，标题 1–3/段落/项目符号/编号/代码块/表格/分页符）、PPTX 18 部件（16:9，母版/版式/主题/每页 slide，标题 + 一级/二级要点，封面与内页配色）、XLSX 9 部件（多工作表，`inlineStr` + `xml:space="preserve"`，列名 A–Z/AA…）。所有 ZipEntry 时间置 0，XML 过滤非法控制字符并转义。Markdown 子集解析（`#/##/###`、`-`/`1.`、``` 代码块、`| a | b |` 表格 + `|---|` 分隔行、`---` 分页），另有 `slidesFromMarkdown` 把 `# 标题` 切页。
  - 新增 `self/PdfMaker.java`：**用系统 `android.graphics.pdf.PdfDocument` + `Canvas` 直接排版**成 A4（595×842pt，边距 50/56，页脚「第 N 页」），中文走手机自带字体（`Typeface.DEFAULT`/`DEFAULT_BOLD`/`MONOSPACE`），不再靠「手写 PDF 嵌字体」那条死路；`Paint.breakText` 按宽度折行（中文无空格也能切），支持标题/段落/列表/代码块/表格/分页。
  - 新增 `self/OfficeTools.java`：四个工具——`make_pdf(path, markdown, title?)`、`make_docx(path, markdown, title?)`、`make_pptx(path, slides|markdown, title?)`、`make_xlsx(path, sheets)`。path 走 `MobileFiles.resolve`（文件区相对路径或绝对路径需全文件权限），扩展名可省自动补；返回绝对路径后提示用 `send_file` 发给主人。
  - 接线：`buildRegistry` 挂 `OfficeTools.tools`；`startTurn` 的 systemContext 增加「手机端 Office 文档能力（能做，别再说做不了）」明确点名四个工具与 Markdown 子集；`onCreate` 播种配方技能 `office-docs`（含语法、PPT 两种写法、Excel 形状、常见错误）。
  - 哨兵：新增 `check_ui119.py`（静态接线 + **真跑** javac 编译 `OfficeWriter` 生成 docx/pptx/xlsx/md-pptx 并用 Python `zipfile`+`xml.etree` 校验必需部件齐全、全部 XML 合法、中文/表格/分页/多工作表和 Markdown 切页正确；`PdfMaker` 因依赖 `android.graphics` 只验源码接线），`run.sh` 扩为 16 步全绿（顺手把旧的 `/8` 步号统一回 `/16`）。

## 1.1.19（2026-12-25）

- **手机版：给小鱼配齐设备内「真编 APK」的开发/编译/打包签名环境（DevKit）**
  - 主人要求手机端也能开发、编译、打包、签名，不依赖电脑。手机没有 JDK/SDK 也没有 shell，于是把一套精简到最小的 Android 构建链**打进 APK**，在设备上用 `dalvikvm` 跑：
    - `aapt2`（AndroidIDE aarch64 静态二进制，放 `jniLibs/arm64-v8a/libaapt2.so`）
    - `zipalign`（同上 `libzipalign.so`）
    - `ecj.jar`（Eclipse 编译器 3.33.0，dex 化后 `dalvikvm -cp` 跑）
    - `d8.jar`（build-tools 34 的 D8，dex 化后跑，出 `classes.dex`）
    - `android.jar`（API 34，编译时的 bootclasspath）
    - `ApkSigner`（**自写纯 Java APK Signature Scheme v2 签名器**，进程内直接跑，不依赖 apksigner/BC；v2 是 Android 7.0 引入的，正好等于本 App 的 minSdk 24）
  - 新增 `self/DevKit.java`：`devkit_status`（看环境/已有工程）、`devkit_new_project`（建最小工程骨架：AndroidManifest + strings.xml + MainActivity.java）、`devkit_build_apk`（aapt2 compile/link → ecj → d8 → 打包（resources.arsc 不压缩）→ zipalign -p 4 → v2 签名 → `devkit-out/<名>.apk`，可选直接拉起安装器）、`devkit_install_apk`。工程目录在文件区 `devkit-projects/<名>/`，她/主人用文件工具就能改源码。
  - 新增 `self/ApkSigner.java`：v2 签名（SHA-256 分块摘要 + SHA256withRSA + 内置自签调试证书 `debug.key.der/debug.cert.der`）。已用官方 `apksigner verify --min-sdk-version 24` 对照验证通过（v2=true），签名后 `zipalign -c -p 4` 仍成立（本地实测约 60ms）。
  - 接线：`buildRegistry` 挂上 `DevKit.tools`；`startTurn` 的 systemContext 增加「手机端开发/编译/打包签名能力」说明；`onCreate` 首次启动把配方技能 `devkit-build-apk` 写进技能本（`SkillBook`），教她整条流水线、语法限制（Java 1.8、无 gradle/Kotlin/第三方库）和报错定位。
  - **Manifest 加 `android:extractNativeLibs="true"`**：`libaapt2.so/libzipalign.so` 要被解到 `nativeLibraryDir` 才有真实文件路径可 exec（默认 false 时只留在 APK 里）。
  - 工具链来源（可复现）：aapt2/zipalign ← `AndroidIDEOfficial/androidide-tools` v34.0.4 aarch64；ecj ← Maven Central 3.33.0；d8 ← build-tools 34.0.0；android.jar ← platform 34。
  - 哨兵：新增 `check_ui118.py`（42 项：静态接线 + 资产/ABI + **真跑** `ApkSigner` 并 `apksigner verify` / `zipalign -c`），`run.sh` 扩为 16 步全绿。
  - 注意：真机上 `dalvikvm`/`app_process` 各 ROM 行为不完全一致，aapt2 是 arm64 静态二进制只支持 arm64-v8a 设备；如遇个别机型跑不起来，日志里有每步退出码可定位。

## 1.1.18（2026-12-25）

- **手机版：人设页、模型设置页等面板「手指滑一下页面就消失」**
  - 根因：面板本体（`LinearLayout`）没设 `clickable`，手指落在文字/空白处时不消费触摸，事件穿透到下面全屏遮罩；遮罩只挂了 `setOnClickListener`，而点击判定只看「抬起时还在不在范围内」，于是轻轻一滑就被当成点遮罩 → 关闭。
  - 修法：① `showOverlay` / `showSheetLayer` 里 `card.setClickable(true)`，落在面板上的触摸由面板自己吃掉；② 遮罩改走 `bindMaskTapToClose()`：按下记坐标，移动超过 `touchSlop` 就标记 `moved`，只有「按下→抬起几乎没动」才关闭。面板内滑动、遮罩上滑动都不会再误关。
- **手机版：浅色模式加号 / 模型名 / 思考强度胶囊底色改成与输入框一样的白**
  - `Ui` 新增 `fieldSolid()`：浅色返回 `PANEL`（与输入框同色白），深色仍返回 `chipSolid()` 保持原样；输入框左侧 `plusBtn`、顶栏左侧 `modelBtn`、顶栏右侧 `thinkingBtn` 三处背景改用它。
- 哨兵：新增 `check_ui117.py`（7 项：F1–F3 面板滑动误关、G1–G4 浅色胶囊改白），`run.sh` 扩为 14 步全绿。

## 1.1.17（2026-12-25）

- **手机版：彻底重写全屏看图的缩放（双指还是抖动 → 换成 ImageView 原生图像矩阵）**
  - 上一版把缩放做在 View 自身的 `scaleX/scaleY + translationX/Y` 上。一旦 View 变形，系统会把触摸事件**反变换**到 View 局部坐标再交给 `onTouchEvent`，`ScaleGestureDetector` 拿到的焦点/span 会跟着我们自己刚改的 scale 一起变 → 下一帧算出的 `scaleFactor` 又被带偏，来回振荡，越捏越抖、不跟手。
  - 现在 View 本身不动，全部变换放进 ImageView 自带的图像矩阵：`setScaleType(MATRIX)` + `setImageMatrix`。触摸坐标始终是屏幕坐标，焦点稳定；`matrix.postScale(k, k, focusX, focusY)` 以两指中点为不动点缩放；双击以点按位置为焦点在 1x/2.5x 间切换；单指拖动 `postTranslate` 后由 `fixBounds` 夹在视口内（图小时居中）。
  - 捏合期间仍屏蔽 `onScroll` 拖动，忽略非法 `scaleFactor`；`check_ui116.py` 扩为 18 项（E2/E3/E4 改为钉住 MATRIX 方案，并断言不再出现 `setScaleX/setTranslationX`），`run.sh` 13 步全绿。

## 1.1.16（2026-12-25）

- **手机版：会话 → 加号 → 人设页输入框下面一大块空区域**：原来多行框被塞进写死 42% 屏高、深色底的 `ScrollView`，内容只有五行时下面空出一大块没填充的深色区域。现在改成 `WRAP_CONTENT` + `onMeasure` 上限 42% 屏（与加号面板同一套路），内容少时框跟着内容收，内容多时才出现滚动；设置页的全局人设页同步修改。
- **手机版：发消息过程中点不动加号、点不动左上角侧边栏按钮**：
  - `setBusy()` 不再禁用 `drawerBtn`，回复期间也能打开侧边栏查看/搜索；真正会冲突的动作（切到别的会话、新建、删除）在入口拦住并提示「等这一轮说完再…」，会话行点击也不再误关抽屉。
  - `openPlusSheet()` 去掉 `activeTurn` 早退：加号面板回复期间照常打开；其中相册/拍照/导入/人设/她的本事/模型设置各自在入口提示，只读的文件区、会话记忆照常可用；顶栏模型/思考设置也从静默无反应改为明确提示。
- **手机版：设置 → 模型设置默认打开生图页**：设置里的「模型设置」是**全局默认**（语言模型 + 生图模型两组配置），会话顶栏的「模型」才是**按会话覆盖**。以前设置页用 `isImageSession(activeSession)` 决定默认分页，会话切了生图再进设置就跟着停在生图页，看着像全局也被改了。现在固定从「语言模型」页打开。
- **手机版：发消息后上下文滚到以前消息位置**：
  - 吐字长高超过 120px 的一帧会被 `followBottom` 的「主人是否离开底部」判据误判成主动上翻，监听自摘后整轮不再跟随，画面停在长高前的位置。现在该判据改用**长高前的旧高度**（`ob - ot`）计算；`tickTurn` / `completeTurn` / `finishImageTurn` / `finalizeFailedTurn` 统一改用带 120px 容差的 `isNearBottom()`。
  - 出图收尾重画前明确 `scrollToBottomNext = true`，不再去读 `scrollMemory` 旧坐标；气泡折叠「收起」由局部坐标 `box.getTop()` 改为 `offsetInList(box)`，不会再把画面拽回列表顶部。
- **手机版：双指放大缩小图片时剧烈抖动**：`ZoomImageView` 在双指捏合期间屏蔽 `GestureDetector` 的拖动（手指移动不再被误判成 onScroll 与 onScale 同帧互抢）；`onScale` 按捏合焦点补偿 translation，让两指中间那点留在原地；新增 `onScaleBegin/onScaleEnd` 与多指计数状态，非法 `scaleFactor` 直接忽略。
- 离线哨兵：新增 `check_ui116.py`（17 项），`run.sh` 扩为 13 步，全绿。

## 1.1.15（2026-12-25）

- **手机版：修「她给我发一张图后说的话显示不全，很艰难才滑动看到下面的话」**（两处根因一起修）：
  - **根因一：图片是后台线程解码完才落位的，比气泡文字晚一截。** `render()` 那一刻按「还没图」的高度滚到底，图一 `setImageBitmap`，气泡变高，下面的话就被顶出视口，屏幕停在那半截话上。现在 `loadImageInto` 塞图前先记 `stickBottom`（是否贴着底），图落位后再贴底一次；已经往上翻看旧消息的绝不抢滚动；`scrollToBottomReliably()` 再补一帧（90ms）并守住界面已销毁，多帧重排也能滚到位。
  - **根因二：可选中 TextView 抢走了滚动拦截权。** 气泡正文 `setTextIsSelectable(true)` 后，手指落在文字上 `TextView` 会对父容器 `requestDisallowInterceptTouchEvent(true)`，外层 ScrollView 接不到拖动 —— 字上拖不动，只能拿图片或气泡缝隙当「把手」，所以「很艰难才滑得动」。新增 `SelTextView`：super 处理完立刻把拦截权还给父容器（滚动优先，长按/双击选字仍保留）；气泡、多段正文、CodeBox（框内 + 全屏）、思考正文、看图/读文件全屏正文、错误气泡、导入预览全部改用它（`Ui.selectable()` 统一构造）。
  - **超长句不越框**：气泡固定 `maxWidth = 82% 屏宽` + `setHorizontallyScrolling(false)` + `BREAK_STRATEGY_HIGH_QUALITY`，URL / 无空格长串也在气泡内折行，不会顶宽气泡或横向溢出；超过 600 字的回复仍折叠成 12 行 +「展开全文」；代码块走独立 CodeBox（最高 340dp，可横竖滚动、复制、放大、预览）。
- 离线哨兵：新增 `check_ui115.py`（12 项：SelTextView 让出拦截权 / 气泡与 CodeBox 等全部替换 / 图片落位后补贴底 / 超长句折行与长文折叠），`run.sh` 扩为 12 步，全绿。

## 1.1.14（2026-12-25）

- **电脑版：修「她发两张一模一样的图时，两张卡都堆在这轮回复最下面」**：以前去重只认 outbox key（`sha1(path:mtime)` 前 10 位），同一份字节存成两个路径（两次生图各落一个时间戳文件、或同一张图另存了一份）key 就不同，直播清单 / 轮末落盘 / 前端渲染三处都当成两张，而且文件卡一律排在回复末尾（视觉上就是「堆在最下面」）。现在补了**按文件内容去重**的第二把尺：
  - `server.mjs` 新增 `fileSigOf()`（64MB 以内普通文件取内容 sha1 前 16 位，带 `path+size+mtime` 缓存）与 `sameSentFile()`（key 相同 **或** 内容签名相同即同一份）；直播清单 `appendLiveItem` 的 `file` 分支按它判重，同内容移走旧卡只留最新一张，并在条目上带 `fsig`。
  - 轮末落盘 / 即时落盘（`stashFile` 四处闭包 + 轮末 `_out` 合并）同步按 key 或内容签名清理旧条目、只保留最新那份（并按最新位置排在末尾）；前几轮里的同内容旧卡一并清掉；`files` 事件也改推去重后的那一条。
  - 前端 `src-ui/items.js`：`turnToItems` / `liveToItems` 透传 `fsig`，`dedupeFileCards` 按 `fkey` 或 `fsig` 兜底去重；已重新构建 `public/ui/log.bundle.js`。
  - 检查脚本：新增 `scripts/check-same-image-dedupe.mjs`（重放旧日志 / 直播 / 落盘回读 / 历史+直播合并 四组全过）；同步更新 `check-live-items-parity.mjs` 的抽函数夹具（注入真 fs/crypto）。

## 1.1.13（2026-12-24）

- **手机版：修「运行过程中切后台到其他界面再切回来就停了」**（两层根因一起修）：
  - **根因一：在途回合只挂在 Activity 实例上，Activity 被系统回收重建就没了。** 原来 `onDestroy()` 无条件 `cancelActiveTurn()`（置 `cancelled`、断开连接、清掉吐字 Handler），低内存 / 厂商省电 / 「不保留活动」时一切后台就永远停在半截。现在 `onDestroy()` 只在 `isFinishing()`（真退出）时取消；非退出时把这一轮留在进程级 `sLiveTurn` 里，只摘掉旧视图引用，网络线程和吐字水位线不动。
  - **回来自动接上**：`onCreate` 里 `attachLiveTurn()` 按会话 id 把在途回合认回新界面 —— 已收到的部分立刻显示、气泡与思考框重建、水位线追平后继续吐字；若界面不在时网络已经收完，直接把回复补进历史并落定（不重播吐字动画），失败/生图结果同样能补记。
  - **根因二：切后台的进程可能被冻结或杀掉。** 新增 `net/TurnService`：每一轮开始（聊天 / 生图 / 工具循环）时挂成 `dataSync` 前台服务（常驻通知「小鱼正在回复… · 切到别的界面也会继续写完」，点通知回聊天页），并持一个 10 分钟兜底的 `PARTIAL_WAKE_LOCK` 防止锁屏后 CPU 休眠断流；这一轮完成 / 失败 / 取消时立刻收掉服务与通知。Manifest 增加 `FOREGROUND_SERVICE`、`FOREGROUND_SERVICE_DATA_SYNC`、`WAKE_LOCK` 权限与 `<service>` 声明。
  - **回调不再绑死旧 Activity**：`runTurn()` / `runImageTurn()` 里网络线程往界面投的回调改走静态入口（`postPump / postToolLine / postClearToolLine / postTurnResult / postImageResult`），每次都找当前活着的界面 `sCurrent`；它不在或还没挂上这一轮，就把结果留在 `Turn` 上等 `attachLiveTurn()` 落定。`isCurrentTurn()` 增加 `!destroyed`，旧界面回调自动收手。
  - 顺带：`removeReplyBubble()` 容忍没有气泡；`appendAssistantReply()` / `finalizeFailedTurn()` 从 `finishTurn()` 抽出复用；`recreate()`（换主题等）触发重建时也不会再中断在途回复。
- 离线哨兵：新增 `check_ui113.py`（17 项：onDestroy 仅退出时取消 / 旧视图摘引用 / 保留服务、进程级在途字段与 `attachLiveTurn` 接回、静态投递兜底、TurnService 前台保活与 Manifest 声明），`run.sh` 扩为 11 步，全绿。

## 1.1.12（2026-12-23）

- **手机版：会话记忆真正按会话存 + 自动压缩 + 关键词检索**（纯 Java 零依赖，没有引任何第三方库）：
  - **按会话记忆**：`Session` 新增 `memory` / `sendMemory` / `digest` / `digestCount`，随会话存档落盘读取；`showLocalMemory()` 读写当前会话自己那份（标题写清会话名，保存即生效），发请求只带当前会话勾选了「随消息发给当前模型」的记忆。老版本存在全局 `SharedPreferences` 的那份记忆在首次加载时一次性迁进尚未迁移的会话，然后清掉旧键，老用户内容不丢。
  - **自动压缩**：未压缩消息超过 36 条时，`maybeCompact()` 把最早一批（保留最近 24 条原文）压成一行一条的「主人：… / 小鱼：…」简短记录（每条最多 120 字、总长上限 6000 字、超了按整行从前面裁），存进 `session.digest` 并推进 `digestCount`；发请求时跳过已压缩原文，只把压缩记录放进系统提示。原始消息仍保留在会话里可翻看；删除/重生成/清空消息时摘要作废重来，避免下标错位。
  - **关键词检索**：本轮输入按中文二元组 + 英文/数字词抽关键词（去重、上限 16 个），`retrieveOld()` 只在已压缩的旧消息里按命中数打分，取最相关的至多 5 条原文片段（每条 180 字内）按时间顺序附进系统提示，解决「压完就忘」。
  - 会话记忆面板提示同步改写：说明只属于当前会话、上限 4000 字、会自动压缩并按关键词找回旧片段。
- **手机版：人设 / 模型设置分层（全局默认 + 按会话覆盖）**：
  - **设置页新增【人设】**（`showGlobalPersonaSheet`）：预填默认人设全文（内置 `DEFAULT_PERSONA` 或已保存的全局人设），保存写全局 `K_SYS`，对所有会话生效；「恢复内置默认」可填回内置全文。留空或与内置全文一致时存空（继续跟随内置默认）。
  - **加号里的【人设】保留且默认留空**：框里只显示当前会话自己的覆盖内容（`session.persona`），留空保存 = 跟随设置页的全局人设；填了内容就覆盖全局；「清除本会话人设」一键回到全局。生效顺序：会话覆盖 → 全局（K_SYS）→ 内置。
  - **【模型设置】同理分层**：设置页里是全局默认（接口/密钥/默认模型/生图配置），并且按主人要求也分成「语言模型 / 生图模型」两页切换；加号里的【模型设置】改接按会话的 `showSessionModel()`：除了语言/生图切换与模型 ID，还新增了**接口地址**与 **API 密钥**输入框，**留空就跟随设置页里的全局值**（`Session.baseOverride/keyOverride` 随会话落盘，聊天请求走 `baseFor/keyFor`，生图走 `imageBaseFor/imageKeyFor`，「用默认」一键清空本会话全部覆盖）。空状态屏幕上的【模型设置】按钮仍连设置页的全局那份。
  - **按钮搬家**：【小鱼说话】【外观与背景】【检查更新】从加号面板移到【设置】页；【连接电脑】只保留在侧边栏底部，不重复放进设置页，加号里的已删除。加号现在只剩：拍照、相册、导入文件、文件区、会话记忆、人设、她的本事、模型设置。
- **手机版：设置页新增【思考强度】（全局默认）+ 补齐【超高】【极限】两档**：
  - `ThinkingLevel` 新增 `ULTRA("xhigh", "超高")`、`MAX("max", "极限")`，非官方端点档位扩为 关/低/中/高/超高/极限，`applyThinking()` 对应发 `reasoning_effort` 的 `xhigh` / `max`。
  - 设置页【思考强度】写全局默认键 `K_THINK`；顶栏的【思考强度】是**按会话**的覆盖（第一项为「默认（跟随全局：X）」，选了会话档就覆盖全局，选回第一项又跟随全局）；实际上发请求用 `thinkingFor(session)`：会话自己选的优先，否则用全局默认。顶栏胶囊只显示当前档位（不加「（全局）」字样，跟随全局的说明留在点开的面板里）。
- **手机版：空会话自动清理**：新建会话但一条消息没发、也没手动改标题（且未置顶）的空草稿 —— 切到别的会话时由 `dropBlankDraftsExcept()` 自动删掉；退出应用时 `onDestroy`（`isFinishing()`）也删掉并切回其它会话保存；新建会话时如果当前已经是空草稿就直接复用，不再叠出一堆空会话（始终至少保留一个会话）。
- 离线哨兵：新增 `check_ui112.py`（24 项：按会话记忆/迁移、压缩与检索、结构变更作废摘要、设置页与加号搬家、设置页模型分语言/生图两页、按会话接口地址/密钥、全局人设页与会话人设留空、空状态模型设置入口、超高与极限档位及 reasoning_effort 映射、全局思考强度与顶栏无「（全局）」字样、空草稿识别/切换清理/新建复用/退出清理），`run.sh` 扩为 10 步，全绿。

## 1.1.11（2026-12-23）

- **手机版：聊天里的代码框（复制 / 放大 / 预览）**：`ChatMd.parse()` 按 ``` 围栏把回复切成正文段与代码段；助手气泡（历史重画与本轮收尾）里每段代码渲染成独立 `CodeBox.java`（深色圆角、等宽字体、限高 340dp 可滚、可选中），右上角三个按钮：
  - `⧉` 复制：一键把这框代码整段写进剪贴板并提示「代码已复制」；
  - `⤢` 放大：全屏弹层看代码（顶栏有复制/关闭，正文可选中、横竖滚动）；
  - `▶ 预览`：能离线跑的直接跑 —— HTML / SVG / CSS 用系统 WebView 渲染，JS 包一层页面接住 `console.log` / 报错并显示运行结果（「—— 运行结束 ——」），JSON 校验并格式化；Python/Java/C 等手机上跑不了的老实提示「没法直接运行，复制到对应环境里跑」。
  - 系统提示加「输出格式」段：发代码必须用 ```语言 围栏并标对语言；长文本按类型进对应围栏，超过约两三千字或要保存的直接 `send_file` 发文件。
- **电脑端同步**：`public/index.html` 的 `mdInto` 代码块右上角在「复制」旁加「放大」（全屏弹层）与「▶ 预览」（HTML/SVG/CSS/JS 走 `sandbox="allow-scripts"` iframe，JSON 只校验，其他语言提示）；`src/persona.mjs` 加 `FORMAT_BLOCK` 同样的输出格式规矩。
- **手机版：文件区文件夹能点开了**：原来点文件夹只弹一句「子目录里的文件让她自己列给你看」。现在点 📁 进入该文件夹逐层浏览（文件夹排前、带 `›`），顶部有「↑ 返回上一级」+ 当前相对路径；只允许在文件区根目录以内下钻；子文件照样点击预览、长按保存/删除，删除后刷新当前目录。
- **手机版：自动更新去开「允许安装未知应用」返回后接着装**：`Updater` 在没权限跳设置页前记住待装 APK（`pendingInstallApk`），`onResume` 发现权限已给就调 `resumePendingInstall()` 直接续上拉起系统安装器；若还没开则提示「还没允许…打开开关后再返回」。重进应用时 `checkUpdateSilently` 先用 `existingApk()` 复用已下好的同版本 APK 直接询问，不再重复下载。
- **小鱼人设更新（主人 2026-12-23 给的新版）**：手机内置 `DEFAULT_PERSONA` 与电脑 `persona/xiaoyu.md` 同步替换 —— 去掉了姐妹关系那几句，口令行逐行分拆，长相描述合并成整段；其余规则与颜文字库按原文保留。
- **离线哨兵**：`check_media.py` D 段改查带参 `showFileArea(java.io.File)` 并新增 D4（文件夹下钻 + 返回上一级）；`check_fullaccess.py` F4 改查授权入口关键片段；新增 `check_ui111.py`（20 项）覆盖代码框三按钮 / WebView 预览 / JS console / JSON / 气泡接入 / 输出格式提示 / 桌面代码块按钮 / 更新续装 / 文件夹浏览 / 新版人设；`run.sh` 扩到 9 步，全绿（21+28+27+28+20）。

## 1.1.10（2026-12-23）

- **手机版：终于能「看视频」了（纯 Java / 零依赖 / 不引 ffmpeg）**：新增 `video/VideoTools.java`，全部用平台自带的 `android.media`（`MediaMetadataRetriever` / `MediaExtractor` / `MediaCodec`）+ `Bitmap/Canvas`，APK 不变大、不加任何权限：
  - `video_info`：时长、分辨率（含旋转）、码率、文件大小、视频/音频轨编码、帧率、采样率、声道；
  - `video_sheet`：按时间轴均匀抽帧（`getScaledFrameAtTime`，API 27+ 直接缩略防 OOM；老系统降级原图再缩），用 Canvas 拼成带秒数标注的网格图版（JPEG，默认 12 帧、最多 30 帧）存到文件区 `video/`，返回路径与每格时间表；支持 start/end 只看片段；
  - `video_frame`：取某一秒的高清画面（`OPTION_CLOSEST`），支持 `crop="x,y,w,h"`（0~1 归一化）裁切放大读小字，存 JPEG；
  - `video_probe`：每隔 N 秒取 48×27 灰度帧算相邻帧亮度差，输出运动强度（平均/最大帧差）、切点时刻（≥18 且 ≥均值×3）、冻结/静止段（连续 2 秒以上几乎不动）；再用 `MediaExtractor + MediaCodec` 把音轨解成 PCM，按 0.5 秒窗口算 dBFS，输出平均/最静响度与静音段（<-45 dBFS）。音轨解不了不拖累视频部分；
  - `download_hls`：下载 HLS 视频流（`.m3u8`）—— master 清单按 BANDWIDTH 选最高码率子清单、解析 `EXT-X-KEY` / `EXT-X-MAP` / `EXT-X-MEDIA-SEQUENCE`、AES-128 解密（显式 IV 或分片序号大端 16 字节 IV，`javax.crypto` `AES/CBC/PKCS5Padding`）、顺序拉取分片拼成 `.ts`（MPEG-TS，不转码），默认存 `下载/小鱼Agent/`（有全盘权限）或文件区 `downloads/`；SAMPLE-AES/Widevine 明确拒绝并说明，超过 4000 段拒绝，直播清单注明只下了当前段。`download_file` 遇到 `.m3u8` 自动转走这套逻辑；
  - 系统提示里写明看视频的步骤（先 `video_sheet` 看图版 → 再 `video_frame` 裁切细看 → 要给她主人看就 `send_file`）与边界（只能看画面帧、听不到声音内容，只能量响度/静音段）；`ToolLoop` 过程行加中文摘要；导出 MIME 补 `ts/mkv/webm/mov/m3u8`（`.ts` → `video/mp2t`）。
- **手机版：聊天气泡里的 `**字**` 显示成真加粗**：主人反馈她输出加粗时把星号原样打出来 —— 气泡一直是纯 `setText`。新增零依赖 `ChatMd.java`，把成对的 `**文字**` 转成 `StyleSpan(Typeface.BOLD)` 并吃掉星号（助手气泡、流式输出、收尾、去图片占位符后的正文都过一遍；用户/错误气泡不动；`****`、前导空格、流式半截 `**` 都原样保留不吞）；`check_media.py` 加 5 项断言（共 20 项）。
- **手机版 + 电脑版：收编小鱼自写的「时间 / 天气 / 位置」三个小工具**（原来是她的 Python 脚本 `tools.py`，手机跑不了 Python、电脑也依赖装了 Python）：手机端新增 `life/LifeTools.java`、电脑端新增 `src/tools-life.mjs`（`features.mjs` 登记 `life` 功能、`tools.mjs` 挂载），工具名一致：`get_time`（系统时钟+时区，可传 `tz`，离线可用）、`get_weather`（wttr.in 中文，`city` 留空按 IP 自动认城市）、`get_location`。
- **手机版：位置从「大概」升级到「精确」+ 位置权限弹窗**：`get_location` 优先走 `LocationManager`（`ACCESS_FINE_LOCATION` / `ACCESS_COARSE_LOCATION`，清单已声明）：取各 provider 的 last known，不够新就当场等一次实时定位（最多 8 秒、`CountDownLatch`，结束必 `removeUpdates`），返回纬度/经度（WGS-84，注明国内外地图坐标系偏移）、精度（米）、来源与时间，并用 `Geocoder` 反查地址。**没权限时先弹窗说明再拉系统授权**（`askLocationAccess` → `REQ_LOCATION_PERM`，授权回来 toast 提示再查一次）；只有粗略权限时如实说明精度只有几百米到几公里；系统定位没开/定不到时退回公网 IP 城市级（`ip-api.com`）并明确标注「误差几十公里，不是 GPS」；电脑端仍为 IP 城市级并在输出里说明米级要去手机端。系统提示与 `ToolLoop` 摘要同步。
- 离线检查新增 `check_video.py`（27 项：五个工具齐全、零第三方依赖/不跑命令行、抽帧拼版与 API 降级、取帧裁切、帧差切点冻结、PCM 解响度、HLS master/AES-128/MAP/序号 IV/拒非 AES-128、接线与权限未增加），`run.sh` 扩为 8 步；另新增 `check_life.py`（28 项：三工具齐全、时间/时区校验、wttr.in 中文、位置权限与弹窗接线、实时定位超时清理、IP 兜底标注、清单权限、电脑端登记与挂载）。
- 说明：无真机未实测，抽帧/拼版/音频解码/HLS 下载均为代码级 + 编译 + 离线哨兵验证；视频只能看画面帧，不能听内容也不能转文字；HLS 产物为 `.ts` 而非 mp4。

## 1.1.9（2026-12-23）

- **手机版：点图片全屏放大看**：聊天里的图片点一下进全屏查看器（近黑底、整屏），双指捏合缩放（1~5 倍）、双击放大/还原、放大后单指拖动；左上角 × 或返回键关闭；右上角 ⋮ 可选「保存到相册 / 保存到手机本地」。新增零依赖 `ZoomImageView`（`ScaleGestureDetector` + `GestureDetector`）。
- **手机版：图片长按弹选项**：长按气泡里的图（以及看图页 ⋮）弹出「保存到相册」「保存到手机本地（选文件夹）」。Android 10+ 走 MediaStore 写入 `Pictures/小鱼Agent`（无需存储权限，先 `IS_PENDING` 再转正）；Android 9 及以下才申请 `WRITE_EXTERNAL_STORAGE` 并通知媒体扫描。
- **手机版：文件区文件点一下打开看**：图片进全屏查看器；文本 / PDF / Word(.docx) 进整屏预览页（后台线程提取，预览上限 512 KiB）；看不了的二进制给中文提示并引导从 ⋮ 保存后用别的应用打开。文件行**长按**弹「保存到手机本地 / 删除」，**预览页右上角 ⋮** 可「保存到手机本地」。
- **手机版：文件导出支持任意类型**：`beginExportFromFiles` 原来写死 `text/plain` 且遇二进制就拒，现在按扩展名定 MIME、原样写字节（走同一套系统「保存到…」面板，新增 `REQ_FILE_EXPORT`）。
- **手机版：自由浏览手机文件（所有文件访问权限）**：清单加 `MANAGE_EXTERNAL_STORAGE`（Android 11+，主人去系统「所有文件访问权限」页开启；面板弹窗引导）、`WRITE_EXTERNAL_STORAGE` 放到 API 29 + `requestLegacyExternalStorage`（Android 10 及以下走运行时权限弹窗）。没权限时她真要用绝对路径，工具会请主人弹窗授权，不回一段冷冰冰的失败。
- **手机版：文件工具大扩容**：新增 `search_files`（全盘按名字找文件）、`move_file`（整理/改名/归类）、`make_dir`、`download_file`（网址文件流式下载到手机，默认 `下载/小鱼Agent`）；`list_files / read_file / write_file / delete_file / send_file` 都支持绝对路径与 `/sdcard`，删除支持 `recursive` 与逐项失败报告，系统禁区（/system、/data 等）仍挡住。
- **手机版：去掉文件大小限制**：读/写/下载/导出/导入不再有 8MB/4MB/64MB/16MB 硬拒 —— 导出与导入改为后台 64KB 缓冲流式（导出不再整文件进内存），`read_file` 按 offset 分块读（每次默认 20 万字，可续读，无上限），`download_file` 流式落盘；只在模型上下文份量上分块。
- 离线检查新增 `check_media.py`（15 项：气泡点击/长按接线、查看器与返回键顺序、相册 MediaStore/旧系统权限、文件区预览与菜单、导出 MIME 与字节），`run.sh` 扩为 6 步；并新增 `check_fullaccess.py`（28 项：清单权限、权限判定、绝对路径闸门、禁区、9 个文件工具齐全、下载/读分块、授权弹窗接线、大小上限已清）。

## 1.1.7（2026-12-23）

- **手机版：聊天图片点一下就能存到手机**：点图片气泡（她生成的图、主人发来的图都算）弹出系统「保存到…」面板，主人自选文件夹（下载 / 相册 / 指定目录），不用申请存储权限。
- **手机版：`send_file` 也能发聊天里的图**：生成的/收到的图存在 `chat-images/`，此前不在文件区所以发不出来；现在 `send_file` 传图片文件名（如 `gen-xxx.png`）同样走系统保存面板。
- **手机版：导入文件支持 PDF / Word(.docx)**：`+ → 导入文件`选择器放开了 `application/pdf`、`.docx`；新增纯手写 `net/DocText.java`（DOCX 取 `word/document.xml` 剥标签；PDF 解 FlateDecode 流抓 `Tj/TJ` 字符串），扫描件/加密/老式 `.doc` 给中文失败原因，不装成功。文本导入上限 32 KiB → 128 KiB，Word/PDF 原始文件上限 8 MB，提取正文超 128K 字自动截断并注明。
- 离线检查新增 `CheckDocText`（DOCX 实体/制表/段落、普通 zip 拒绝、FlateDecode PDF 的 Tj/TJ、未压缩流、空 PDF 报错，5 项），并同步 `CheckImportedText` 新上限。

## 1.1.6（2026-12-23）

- **手机版修「模型设置页切后台回来像背景图一样印在屏幕上」**：真因是切后台回来 `onResume` 重建背景层时，`installVeil()` 把压暗层追加到根层末尾又调 `page.bringToFront()`，把还挂着的设置面板（sheet）压到了压暗层和主页面底下 —— 主页面重新盖在最上面、设置面板被半透明压暗层蒙暗，看着就像印在屏幕上的背景图，且被主页面挡住点不到，只有重开设置面板才恢复。现在压暗层改为插在背景层正上方、不再抬高 page，后挂的面板/侧边栏始终保持在主页面之上。手机离线检查新增 `check_layers.py` 根层叠放顺序哨兵（3 项：禁止 `page.bringToFront()`、veil 必须带 index 插入、`installVeil` 内禁止 `bringToFront`）。

## 1.1.5（2026-12-23）

- **手机版修「模型设置页切后台回来弹键盘、跟主页面叠在一起」**：切后台时把输入框焦点摘掉并收键盘，不再一回来就自动弹输入法；面板打开时焦点收在面板层；设置卡片的表单区高度改为按当前可用高度动态算（键盘弹起自动缩、收起自动长回去），不再顶出屏幕和主页面重叠，也不用再重点一次「模型设置」。
- **手机版删掉输入框右边的「说话」按钮**：把宽度还给输入框。

## 1.1.4（2026-12-23）

- **生图模型会话（桌面端）**：会话左上角切到生图模型后，发一句话直接画图；带图发送、或说「把最近那张改成水彩 / 换背景」会走改图（`/images/edits`）。每个会话记住最近一张图（主人发来的图、画出来的图都算），随会话存档落盘，重启还在。
- **语言模型调生图（桌面端）**：新增 `generate_image` 工具（功能页「生图」开关，默认开）。语言模型会话里说「帮我画只鲸鱼」会自己调用生图模型，画好的图直接发到聊天里，也会更新本会话最近一张图。
- **生图模型配置**：模型面板里 `kind:'image'` 的条目作为生图端点（地址 / 密钥 / 模型名），改图复用同一组配置。
- **手机版同步支持生图（1.1.4 / versionCode 42）**：设置里新增生图模型名、生图接口地址、生图密钥（地址/密钥留空同主配置）；会话模型面板可选「语言模型 / 生图模型」；生图会话文字直接画图、带图或说「改最近那张」走改图并记住最近一张图（随会话存档持久化）；语言模型会话挂上 `generate_image` 工具，生成图挂在回复气泡下面显示并存档。
- 新增隔离回归 `scripts/check-image-memory.mjs`（23 项）：mock 上游端到端验证两种会话的生图 / 改图 / 最近图记忆 / 工具调用上屏与持久化；`public/index.html` 工具中文名表补 `generate_image: 生图`。

## 1.1.3（2026-12-22）

- **记忆本拆成两本**：按会话的【会话记忆本】（`.state/memory/<会话id>.md`，只属于该会话，自动记任务/进展）+ 按全局的【闲聊记忆】（`.state/my-memory.md`，跨所有会话，记主人的喜好、习惯、称呼、约定和闲聊里提过的事）。功能页那项改名「记忆本」，提示词、工具说明、记忆模板、压缩标记同步更新；`/api/memory/book` 一并返回 `casual`。
- **记忆本审计修复**：会话里关掉「记忆本」后，闲聊记忆注入此前仍按全局开关以为开着；现在按会话判定（关着只读、不写回本子），会话记忆本提示也改为只读且不再叫模型 write_file；小鲸记忆块同样带只读提示；主轮/续跑/叫醒轮的会话摘要统一走一个 `noteTurnDigest` 并跳过「继续/好的/嗯」这类纯应声；闲聊记忆固定落全局文件，不再跟旧人设/身份分流。
- **重启续上提示纠偏**：没有清单（或清单为空）时不再误报「清单已经全部做完、收工」，改成中性的「没有未打勾的清单步骤（本来没列清单也算）——别据此以为活已干完」；「已经说过的话主人已经看到了」改为「都记在记录里了」；从历史末尾 assistant 兜底取到的句子不再冒充「断的那一刻我正说到」，改标「上一段我说到的最后一句」。
- 新增 `scripts/check-memory-split.mjs` 13 项门禁；`check-resume-payload` 补「无清单不误报已完成」断言。

## 1.1.2（2026-12-22）

> 两天里攒下的一批体验修复 + 一次功能精简：删掉【智能体】面板与人设编辑，只留内置小鱼/小鲸。

- **删【智能体】功能、只留小鱼与小鲸**：去掉智能体管理面板、右上角「当前智能体」牌、新建会话选智能体弹窗与人设编辑入口；小鱼、小鲸的人设固定写进各自提示词（`persona/xiaoyu.md` / `src/whale-default-persona.md`）。自定义智能体不再生效（本机已备份后清理 3 张自建卡）。小鲸的长期记忆只读自己的 `.state/whale-memory.md`，不再读会话共享记忆本子。
- **新建会话直建**：点【新建会话】直接创建成功并切过去，默认屋里是 **小鱼 + 小鲸**，不再弹挑人框。
- **预发送队列**：修掉切会话后旧会话预发送消息串到新会话屏幕下方；修掉退出重进时附件 `dataUrl` 撑爆 localStorage 导致整条队列丢失（落盘剥掉 `dataUrl`、保留 path 等元数据）。
- **重启续跑**：续跑词不再把主人原话当「你当时正说到」；断点原文取草稿/末尾正文，主人原话只作背景；续跑/叫醒轮收尾也写入会话记忆本；`read_file` 大图也自动缩略后再进上下文。
- **图片预览**：打开后右上角关闭键改为两条伪元素线画叉（几何居中），新增右上角下载键；支持滚轮以光标为中心缩放、放大后左键按住拖动平移。
- **文件卡与预览**：点文件卡在右侧抽屉看内容（docx/xlsx/pptx 解出文字，旧版二进制提示下载不乱码），只有点卡片上的 ⬇ 才下载。
- **正文排版对齐思考内容**：行高 1.86、字距 .012em 保持一致；正文段距/列表下边距调到 1.86em，与思考内容空一行（52.06px）对齐。
- **消息界面细节**：会话分组标题不再 sticky 吸附；会话页「停掉该会话正在跑的那一轮」按钮从两个方形改为单个方块；同文重发不再把上一轮回复误裁掉；【回退】按钮改为删掉该条及之后所有消息并把原话填回输入框。
- **make_pptx 修复**：`scripts/make-pptx.mjs` 改用 createRequire 加载 pptxgenjs 的 CJS 入口，修掉 Electron 内置 Node 20 下「JSZip 导入失败」。
- 新增/更新门禁：`check-simplified-agents`、`check-presend-persist`、`check-ui-7fixes`、`check-image-*` 等；修正若干过期断言。

桌面版 + 手机版同步到 1.1.2（手机版 versionCode 40）。

## 1.1.1（2026-12-09）

> 1.1.0 之后那三个「错得不响」的修复补进包里。都是后端行为，界面没变。

- **系统提示落盘且可压缩**：`_sysNote` 从盘上读回来不再被当成普通消息丢掉，压缩时也参与
- **上下文用量给真值**：每轮把真实用量和真实窗口喂给 AI，不再用本地估算；停止/退出不再丢最新一句
- **压缩真值统一**：修掉「压完还喊、喊完又压」——真值过期 + 三处口径不一致

桌面版 + 手机版同步到 1.1.1（手机版 versionCode 39）。

## 1.1.0（2026-12-06）

> 1.0.0 之后这两百多个提交，一句话：**把「看起来对」的地方逐个改成「真的对」**。
> 1.0 承诺的是「数据格式和行为不再随意变动」，这一版守住了这条 —— 没有改数据格式，
> 没有推翻任何已有约定；动的是**那些一直在错、但错得不响**的地方。

### 一、记忆系统：删会话到底要清什么

这条线修了整整七批。核心问题不是「漏了一个函数」，而是**同一张清单散在好几处、且没人按「谁按会话存了盘」反查过**。

| 修的什么 | 当时的实测量 |
|---|---|
| 清理清单从 6 项补到 **17 项**，三个删会话入口统一走它 | `agents.bySession` 2061 键 / **2056 死**（99.8%）、`groupBySession` 7204 键 / 7173 死 |
| 七种「按会话存」的存储形态逐个收口 | ① 状态表 ② 精确文件名 ③ 一会话一目录 ④ 变量转发到 DIR ⑤ `<id>.json.bak-*`（51.9MB）⑥ oversize（10.5MB）⑦ 按会话名找目录再遍历 |
| 定了判据：**前缀一律 `startsWith(sid + 分隔符)`，绝不用 `includes(sid)`** | 用 `includes` 时，`\u003cid\u003e` 一出现在别的路径里就会误判 |
| 静态哨兵从「模块级」升到「表级」，并补了**不读名单、去读结构**的哨兵 | 上一版那道「动态哨兵」的注释写着「不读名单」，函数体却是一份写死的 HashMap —— 对着 8 张表全绿，而真实存在的 4 张表它一张都没看见 |

### 二、记忆压缩：三道从来没合上过的闸

| 病 | 实际后果 | 现在 |
|---|---|---|
| `stripImages` 的 `maxChars: 4000000` ≈ 窗口的 8.7 倍 | **4 张 base64 图 4/4 全部放行**，最大一张占窗口 **227%** | 阈值改成由 `CONTEXT_LIMIT` 反算（窗口的 15% × 3.5 字符/token ≈ 68,813 字符），语义是「一张图最多占窗口 15%」 |
| 保护窗顺手保护了 tool/assistant 上的图 | 窗外的图照样不落盘、照样占满窗口 | 只跳过 `role === 'user'` |
| `slimLevelOf` 认不出自己写出去的格式 | **106 条 1 档残骸永不降档**；参数连压 4 轮 163,959 字纹丝不动，**2 档永远 0 条** | 容差改成结构判据、认 `{"_note":"` 前缀、`slice(1)` 砍掉的 `[` 补回来 |

修完实测（51 个会话）：最高上下文占比 **604% → 400%**，残留 base64 图会话 **3（4 张）→ 0**，单个会话 808,091 token → 97,713。

### 三、「读不到」和「确定没有」不是一回事

这是本版最贵的一条，五处同一个形状：**读失败返回空集合，而空集合的语义是「全都没有」→ 全部删掉**。

- 打包 `packToGz` 读不出内容 → 没进包 → 原件照删。三份实现全中（`mem-gc` / `mem-rotate` / `maintenance`），日志还显示「3 个全部成功」。现在只遍历真正进包的那份，并单独记 `unreadable`。
- 删除目录前不查空 → 子树没枚举到也照删。现在先 `readdirSync` 查空。
- `liveSessions()` 读失败 → 返回空集 → **所有归档文件一次性搬走**。现在读失败返回 `null`，调用方整轮放弃，并明说「这一轮没回收，因为读不到会话列表」。
- `pruneWorkerFiles` / `pruneOrphans` 同形。

### 四、打包回收：三个会静默毁数据的地方

- **`readFileSync(p,'utf8')` 对二进制换 U+FFFD** —— 包里已非原件，原件照样删。改成用「字节能否原样往返」判，不能往返走 `b64`。
- **`lines.join('\n')` 有 512MB 硬上限**（V8 `MAX_STRING_LENGTH`）—— 打大包必抛 `RangeError`。改成**分批压成多个 gzip 成员 append 进同一文件**（RFC 1952 §2.2，格式不变，`gunzipSync` 自动续解）；**第 2 批起补前导 `\n`**，不补就把两行粘成一行。
- **无锁的两个进程会打同一批文件两次**（实测三对 md5 全同）。加 `wx` 原子创建 + pid 死/超 2 小时算残锁可抢 + **release 只删自己那把**。
- 新增 `restore-pack.mjs`：从 `_packed/*.jsonl.gz` 与 `.state/_gc/` **两种格式**里捞回文件（以前只能人工 gunzip，且 `.state/_gc/` 一个字都扫不到）。

### 五、门禁：把「假绿」当成缺陷来修

这一版新增/重写了大量门禁，重点不是数量，是**它们真的会在缺陷态下变红**：

- 定规矩：**注入验证（注入 → 变红 → 恢复 → 变绿）是硬要求**；逐条拆、一次拆一个。
- 「单跑绿」不算验收 —— 有闸门禁全绿，注入后发现它**从来没覆盖过**那一块。
- 修掉一批「恒真断言」「锁死字面量把真修复判成红」「注释里的示例骗过正则」「正则剥序号把日期吃掉」。
- 隔离：门禁一律不许写真数据；`MINI_AGENT_DATA || 真实目录` 这种「看着像兜底、其实是直接写真数据」的写法被点名禁止。
- 清扫器改成**从源码读前缀**（手写白名单 20 个 vs 实际 84 个，攒了 2.2GB 十天没人收）。

### 六、界面

- **一轮说好几段话时，编辑/分支/删除那排按钮挂到整轮最后一段**（以前卡在两段话中间，还和用量行叠 19px）。
- **「复制」拷整轮正文**（以前按钮挂哪头就只拷到哪一段）。
- 设置页两列顺序按主人要求重排：左列 智能体 → 数据备份 → 更新 → 系统通知 → 手机连接；右列 底线 → 安全词 → 语音引擎 → 背景音乐 → 本地文本归档。
- 顶栏左上角两颗配置钮 hover 跟顶栏同款；740~860px 被【会话】压住的问题修好。

### 七、模型：没开就自动拉起

主人 11-25 要的那件事（「启动时或者在模型页点【拉一下】与【测连通】时如果没开就自动开」）在本版落地：
`src/local-launch.mjs` 11-25 就写齐了，但**全库 0 个调用方** —— 功能只有一个壳。现在接在启动、测连通、拉一下三个入口上，只对本机地址 + 配了配方的那条生效，远程服务商一律不碰。

### 八、手机版 1.1.0（versionCode 38）

- 与电脑版同号发布。上一版手机包（1.0.0 / vc37）构建于 11-23，之后还有手机端接线（语音、自动更新、联网工具、自写工具）没进包 —— 本版重新构建。
- 独立模式（不连电脑）：多会话、流式显示、停止生成、思考档位、模型配置、本地记忆手动编辑/清空、系统选择器导入 ≤32KiB UTF-8 文本。
- 工具：网络（搜索/抓取）、文件（列/读/写/发/删）、WebView 浏览器、技能本/自造工具、子 Agent。
- 仍**没有**：对话自动记忆与上下文压缩、桌面式插件系统、公开商店签名方案。这三项没有在本版假装做完。

### 九、诚实地留在这里的

- 手机端冷启动、菜单、记忆所见、停止生成、升级迁移 **仍缺真机实测**（这台机器没有可用 Android 设备）。
- L3 真折叠（模型自己写摘要）仍有 13~14 个会话上下文占比 >100%，这是 L3 的职责，不是 L2 瘦身能解决的。
- QQ 桥、息屏、便携启动、实装升级待验。

---

## 1.1.0 附记（2026-11-19 那批，随本版发布）· 回归测试自身的安全与诚实

这一批**不改产品行为**，改的是「测试能不能信」：以前有些检查看起来全绿，
实际没测到东西，或者反过来把测试自己的抖动记成产品红。

### 一、隔离实例不再可能碰到主人那份

| 漏洞 | 后果 | 现在 |
|---|---|---|
| 复制配置时只挡 sessions/凭据 | `child-pids.json` 被带进去 → 隔离实例开机照名单杀掉**正式实例**的子进程；`mobile.json` 会把监听地址改成 0.0.0.0 | 单独一份「运行状态」黑名单，一律不带；测试模式下服务端强制只绑 `127.0.0.1` |
| 只靠端口号猜「这是不是我的实例」 | 写错地址 / 端口复用 → 检查对着正式实例发消息、建会话 | 启动生成一次性 token，`/api/health` 带对 header 才回自己的 pid；`requireIsolatedTarget()` 核对 pid + 工作区 + 回环地址，对不上就拒绝运行 |
| 起不来时浏览器留成孤儿 | 累积一堆无头 Edge | 统一走 `stop()`：先杀进程树、等真退出、再删目录；任一步失败如实抛错 |
| 端口「先探再绑」有竞态 | 两个实例抢同一个号 | 应用端口真 bind 一次确认；浏览器调试端口用 `--remote-debugging-port=0` 由浏览器原子领号，再从 `DevToolsActivePort` 读回 |

### 二、几条检查从「假绿」改成「真测」

- **`check-test-isolation`**：以前靠正则匹配源码里的字符串（实现一改就假红，
  真问题一个都测不到）。现在用正在跑的隔离实例做行为验证：身份核对过不过、
  不带 token 会不会漏 pid、临时目录里有没有会话/凭据/运行状态、token 有没有落盘。
- **`check-load-earlier`**：以前直接调 `__logStore.setWindowStart()`，绕过了产品按钮
  （按钮里还夹着「补完把视口还回原处」）。现在只点真实的 `.loadEarlier`，
  一路点到按钮消失，验最早那句真的在屏幕上。
- **`check-shrink-refollow`**：每条断言前先补前提（夹具真画出来了 / 真的短 /
  新内容真上屏 / 人真的离底），避免「什么都没发生」被当成「行为正常」。
- **`check-real-launch`**：以前等的是本地夹具模型的固定文案，换真模型必然红。
  现在只要求「正文非空 + 已收尾」；「是否逐段出现」降为观察项（模型一次性返回时标 SKIP）。
- **`check-resume-hardkill`**：以前用 `netstat` 猜服务 PID，全量里捞到已退出的号，
  taskkill 报错把整条判红。改用隔离实例给的权威 pid，重启端口也改成自己挑空闲口。
- **运行器重试口径收紧**：以前「输出里出现过 CDP 卡壳」就整条重跑，同一轮里的
  功能断言失败会被重跑洗成绿。现在要求**失败行全是卡壳类**才重跑。

### 三、测试脚本自身的坑

- 页面**不读 `?s=`**（只认 `localStorage` / 服务端 `lastSessionId`），
  三个会话同时存在时后写的那个永远抢屏。滚动检查改成走产品自己的记忆键。
- 一次 `eval` 里做 40 秒长等待会撞 30 秒超时，被误报成「探针跑不通」——
  改成 node 侧轮询、每次 eval 只做瞬时判断。

### 四、全量回归跑出来的三件事（当天收口）

第一轮全量 210/213，三个红。逐个查完，性质完全不同：

| 项 | 真相 | 处理 |
|---|---|---|
| `check-live-sync` | **判断正确，别改**。仓库里 3 处 `XY_TEST_INSTANCE` 改动还没同步到生效层，它如实报了「改了不生效」 | 不动。这正是它该干的事 |
| `check-test-isolation` | **检查自己在撒谎**。它断言「临时目录里不许存在 `child-pids.json`」，可那个文件是隔离实例**自己跑起来后写的**（内容 `[]`）—— 存在恰恰证明它在正常干活 | 改成验**复制清单**：`seedConfig` 把「从主人那份拷了哪些文件」带出来，直接断言清单里没有运行状态 |
| `check-shrink-refollow` | 偶发：`Page.navigate` 没等到 `DOMContentLoaded`，但失败原因被吞了，只剩一句「导航没完成」 | 补 `onFailure`，以后会明写卡在哪个 phase、报什么错 |

### 五、顺手挖出一个真的会伤到主人的洞

改上面那条检查时，它把 313 个复制清单打了出来——里面赫然有 **`update.json`**。
那是自动更新状态，常带 `status:'ready'` 和一条**指向主人机器上安装包的绝对路径**。
隔离实例的 updater 读到「ready 且新版本更高」，会调 `dropInstaller(info.file)`
把那个包删掉。也就是说：**跑一次回归，可能把主人下好的安装包删了**。

同一批还带进来了 `selfcheck-pending.json`（自检结论会进系统提示词，测试会污染人设上下文）、
`xy-cdp.port` / `xy-cdp.flag`（浏览器调试口，会让检查连错地方）、
`crash-count.json`（崩溃计数，够数会触发降级策略）、`*.cpuprofile` / `*.heapsnapshot`（采样垃圾）。

这些全部补进「运行状态」黑名单，复制数 313 → 305。**被挡掉的正好是这 8 个。**

> 这条是「测试基础设施」里最该修的一类：不是测不准，是**测试本身会伤到正式数据**。

### 六、全量第二轮：211/213，两项红的都是检查自己取样取错了

| 项 | 真相 | 处理 |
|---|---|---|
| `check-msg-order` | 会话一开场她就有一句开场白（「（尾巴一下子竖起来…）」）。断言把这条**开场白**当成了「她这一轮的第一行」，于是只要开场白排在主人的气泡前面就判红 —— 而那正是正常的渲染顺序 | 发消息前先记基线行数，这一轮只在**新增的行**里找她 |
| `check-no-spontaneous-dup` | 重复渲染的断言全过（「没有重复/没有堆叠 ✔」「屏幕上的次数==落盘次数 ✔」），红的只是前置卫生条件「不 interject」。根因：上一轮只在前端 `busy` 上等，服务端那一轮还在收尾，下一句打过去回 409 → 前端按设计插话 | 每轮开跑前先问 `/api/sessions/select` 的 `running`，连续 3 次 false 才发下一句 |

### 七、她说的话前面为什么带 `[2026-11-19 12:53]`（主人报）

主人原话：「【小白曦】会话里，她说的话前面会加上类似时间的东西。」

病根是 11-18 加的「每条消息带发送时间」：为了让模型算得出「刚才 / 昨天」，
`llm.mjs` 在**发出去的那一份**里给每条消息盖了 `[年-月-日 时:分]` 前缀 ——
user 和 assistant 都盖。于是模型看到的是「我自己说过的每句话都以时间戳开头」，
那不是"一条消息的属性"，在它眼里就是**我说话的格式**，照着学。

系统提示里虽然写了「那个方括号不许模仿到你自己的回复里」，可那是一条远在末尾的
禁令，抵不过历史里几十条示范。小鱼扛住了，换一张人设卡（小白曦）就学过去了 ——
**靠禁令压本来就不可靠**。

现在：时间只盖在主人那侧（判断「这句话是刚才还是昨天的」必须知道）；
她自己历史里已经学坏的前缀，**发出去这份里剥掉**（磁盘不动、界面照旧显示），
老会话下一次看到的自己不再带前缀，习惯会自己退掉。界面显示完全不受影响。

### 八、重启那一刻被打断的工具调用，现在会点名

实测出来的真事故：一个「追加一行」的命令，副作用已经落地、结果还没回来时进程被强杀，
重启后同一个命令**又执行了一遍**（计数 1 → 2）。要是发消息、删文件、提交代码，
就是不可逆的事故。

根因：`repairHistory` 把「有调用、没结果」的工具组悄悄清掉，模型重启后完全不知道
自己干过什么。更隐蔽的是最常见的那条清理路径 —— `dedupeToolCalls` 会把悬空的
`tool_calls` 就地剥成普通 assistant（**人话留着、调用没了**），比整条删掉更容易让它重来一遍。

现在：被剥掉的调用（名字 + 参数）一路收集到续跑提示里，明确写
「这些**已经开始跑了，但结果没等到**，可能已经生效，先确认再决定要不要重试」。
只拿到部分结果的那一组，不再连真结果一起扔掉 —— 缺的那几颗补一条
「没等到结果、可能已生效」的占位，历史合法、已有结果保住。

### 九、上游「安全策略」现在认得出，也不再让主人背锅

主人问：「为什么有时候会触发上游安全策略？是不是我提问的方式不对？」

这类拦截最难的是**认不出来**：跟「余额不足」「渠道不存在」「限流」长得一模一样，
都是一句 4xx 加一段英文。查主人日志时 34 条 403 全是中转站余额不足，
一条审核都没有 —— 因为没有标记，只能逐条人肉读。

现在 `diag.log` 会给这类行打 `[policy]`（只认 4xx，5xx 里的 "safety" 是网关自己的
崩溃模板，不算），界面上也会直接写「这看着是上游的内容审核 / 风控拦的，
不是你问错了 —— 换个渠道或换个说法再试」。
新增 `check-upstream-policy` 钉住两边：该认的认得出，余额不足 / key 不对 / 限流 /
协议形状不对**一个字都不许多说**。

### 十、「话说一半就被工具截断」—— 真因是个 24 字（主人报）

主人原话：「小鱼Agent 里的 AI 说话总是没说完就被截断了」，截图里只有「（耳朵」。

把数字摆出来就清楚了：
- 落盘那一整句是 **27** 个字：「（耳朵竖起来）主人～给模型加新地址，我先找到那一行喵。」
- 直播里 text 事件只有 **3** 个字：「（耳朵」，后面紧跟 16 个工具调用。
- XML 守护器为了防「工具标记被切在两块中间」，**一直扣着最后 24 个字符**。
- 27 − 24 = 3，一字不差。

原来那 24 字要等整条流结束才交，可工具调用是先交的 —— 屏幕上的顺序就成了
「正文前 3 个字 → 一串工具卡 → 剩下 24 个字」，看着就是话说一半被工具截断。
落盘是完整的，所以刷新之后又能看见全句，这也是之前一直对不上的地方。

现在：确定要交工具调用时，**先把扣着的尾巴放出去**，再交工具调用。三处交付点
（正常 finish、`[DONE]` 兜底、断流 catch）全都补上。新增 `check-text-tail-before-tools`
钉住机制（确实扣 24 字）和顺序（每处都先放后交）。

### 十一、分支不许动原会话（补一条守门的）

`/api/sessions/branch` 曾经对**内存里活着的那份 messages** 直接调 `repairHistory` ——
分支一次，原会话末尾就少一条消息，连语音附件一起没，之后随便一次存盘就永久丢。
现在的实现是「深拷贝一份去修」，但没有东西守着这条规矩。

新增 `check-branch-isolation`：深拷贝在、修复只作用在拷贝上、at 越界有兜底、
分支点之后的回退点不带过去。

### 十二、「重启后点名被打断的工具」—— 写了、拼了，但从来没送到模型（实测挖出来的）

主人要求「不要只看检查脚本绿，要实测那些 bug 是不是真的修好了」。于是写了一条
**实例级**探针 `_probe-fixes-live`：真起一个隔离实例、真发请求、真硬杀进程、真重启，
用假上游把「模型到底收到了什么」原样录下来。一跑就翻出两个硬 bug。

**① 那段警告被 `refreshSystem` 当垃圾扔了。**

`runAgent` 一进来就重建 system + context，判据是 `!m.context` ——
而「重启那一刻这些工具已经开始跑了，但结果没等到」这段提示也是
`role:'user' + context:true`，跟「上一轮留下的旧 context 副本」长得一模一样，
于是每轮开场就被整条踢掉。

证据链（探针实录）：账本里有 `run_command` 在跑 → 提示已拼进 wire（4 条含它）→
`runAgent` 收到的 4 条里**没有它**，最后一条还是主人的原话 →
模型以为自己什么都没干 → 工具又跑了一遍（副作用从 1 次变 2 次）。

修：这类「这一轮才生成的临时说明」带 `resumeNote: true`，重建时放过。

**② `noteUpstreamError` 里用了一个不存在的常量。**

```js
const line = ... + NL;   // ← NL 在文件里根本没定义
```

`ReferenceError` 被外层 `catch {}` 吞掉，于是**「上游报错日志」和「400 请求骨架日志」
两份排障证据从来没写出来过一条**。之前 `check-upstream-policy` 13/0 全绿，
是因为它只查源码里有没有 `[policy]` 这几个字 —— 字符串在，日志不在。

修：补 `const NL`，两处都能落盘了。探针实测：403 后 `diag.log` 里出现
`[llm-upstream] [policy] HTTP 403 …`，界面上也真的出现「不是你问错了」。

**新机制：工具「正在跑」的落盘账**（`src/tool-journal.mjs`）

会话文件是**整轮结束**才落盘的，进程死在「工具跑完、结果没写回」那一刻，
历史里连这次调用都不存在，`repairHistory` 没东西可捞。所以单独记一本小账：
动手前写一条、跑完划掉。重启时还留在账上的，就是「开始了但没等到结果」的那些。
跟历史里的线索合并去重后一起点名；报过一次打 `told` 记号，不重复念叨。

### 十三、探针自己也在撒谎（两处，都修了）

- **「副作用 2 行」其实是 1 次**：Windows 上 `echo` 由 PowerShell 写，输出是 UTF-16，
  `hit\r\n` 变成 `\0h\0i\0t\0\r\0\n\0`，按 `\n` 切开正好 2 段 —— 明明只执行一次却判成两次。
  改成剔掉 `\u0000` 后数 `hit` 出现次数。
- **分支「0 条」其实是正确行为**：前端传的 `at` 是 **messages 下标**，而 `turns`
  是渲染轮次，`messages[0]` 是系统种子不进 turns —— 所以 `at=0` 就该拿到 0 条，
  旧断言却写「=== at+1」。改成断两件硬事：`at=0` 必须是原会话 turns 的**前缀**；
  越界 `at` 必须**整段逐条相同**。

最终：`_probe-fixes-live` **20 过 / 0 挂**（真实例、真硬杀、真重启）。

### 十四、小白曦说的话，署名变成了「小鱼」（主人报）

重开一个绑了自建卡的会话，里面那些老气泡全画成「小鱼」。

**两头各错一半：**

| 位置 | 11-17 之后的状态 | 结果 |
| --- | --- | --- |
| 后端 `publicSession` | 消息自己没带 `_who` 就**如实交 undefined** | 对，不拿「现在谁当家」去猜当年是谁 |
| 前端 `items.js` `mainAgentName()` | 拿到 undefined 就兜底 `'小鱼'`（写死） | 错，全画成小鱼 |

全库统计：53 个会话里 3 个绑了非小鱼身份，**775 条**无署名 assistant 受影响。

**改法（会话级，不是全局级）：** `publicSession` 多交一个 `mainName`，
`who` 的最后一道兜底改成「本会话主声，且**不是小鱼**才用」：

- 小鱼会话：行为一个字不变（交 undefined，前端照旧画小鱼）；
- 绑了自建卡的会话：无署名老消息按她自己的名字画。

这跟 11-11 被否掉的「屋里当前谁排第一」不是一回事 —— 那个是全局状态，
主人切个身份、所有会话的历史一起改名；这里读的是**本会话自己的名单**。

**第一版还取错了源。** 一开始用 `mainAgentId`（屋里名单头），错的：
「谁在群里排队」和「这个会话用哪张嘴说话」是两件事 —— 后者是 `bySession`
（会话列表上那颗绑定的牌）。于是「绑了小白曦、名单头还是小鱼且没关掉」的会话
算出来仍是小鱼，等于白改。现在**先看绑定，没绑定才退回名单头**。

实测：`smw0jyzki7gbc` 的 `mainName=小白曦`，131 条 assistant 全部 `who="小白曦"`。
守门：新增 `scripts/check-history-name.mjs` 六条断言，其中第 ⑤ 条专门守
「绑定必须在名单头之前」，防这次的第一版复发。

### 十五、递话不是「慢」，是**根本没叫起来**（主人报）

主人问：「为什么信箱不是即时性的？为什么递话给其他会话，那个会话不能立即收到并被唤醒？」

跑探针打出来的原话是 `叫醒失败：send is not defined` —— 不是慢，是那一轮**当场就死了**。

| # | 真 bug | 后果 |
| --- | --- | --- |
| ① | `startPeerTurn` 里写了 `askApproval: makeAskApproval({ send, … })`、`pushEvent: (ev) => send(ev)`，但 `send` 在这函数里**从来没定义过** | `{ send }` 是立即求值 → 一进那行就 `ReferenceError` → 唤醒 **100% 失败**，只是错误被 `wakePeer` 接住、只留一句日志 |
| ② | 叫醒轮没开直播缓存 | 就算起来了，事件也到不了 `/api/chat/live` —— 屏幕一声不响，得切过去重拉历史才看见。「不即时」体感的一半来自这里 |
| ③ | `/api/peer/send` 撞上「她正在跑」只回一句「收尾时自然会看到」就撒手 | 长任务里一句话要等十几分钟。工具 `ask_peer` 那条路早就会即时插队（`deliverMailNow`），接口这条漏了没接 |

**改法：** 这一轮自己开 `live`、自己定义 `send`（写完事件顺手进直播缓存，`finally` 里
标 `done`）；接口的 busy 分支改走 `deliverMailNow`，把信做成「仅 AI 可见的系统提示」
插进她**下一步**（不打断、不掐她手上的活）。

**配套堵住「同一句话读两遍」：** 即时插进去时，信本体还在信箱文件里，
这一轮收尾 `takeMail` 会再投一遍。新增 `claimMail(sessionId, id)`，
插进去的同时按 **id** 把这一封标成「已交给某一轮」（只标这一封，同时进来的别的信照常投）。
进程死掉 / 这一轮被掐断 → `releaseClaimedMail` 放回来重投，不会丢。
顺手补了 `ackSessionMail`：签收掉的那几封也从占用表里划掉（原来签完了还记着，纯残留）。

实测（`scripts/_probe-peer-instant.mjs`，10 过 / 0 挂）：
不唤醒 → 对方不动（设计如此）；唤醒 → **3118ms 落盘、759ms 直播可见**；
正在跑 → 插进下一步且信箱被取空。

守门：新增 `scripts/check-peer-instant.mjs`（21 条）。除了读代码，还**真跑一遍**
`peer.mjs`：塞两封 → 认领一封 → `takeMail` 只能取到另一封 → 签收后信箱清空、
占用表无残留。反向验过：把 `send` 删掉，① 那几条立刻红。

### 十六、「重发」应该是「重答」，不是「再问一遍」（主人报）

主人报：「点小鱼Agent发的消息上的【重发】，效果是删除该消息、再发一遍我上一句说的话，
而不是删除这个消息、并重新根据上下文回话。」

**病根是前端没跟上服务端的语义变更：**

- 11-12 起 `/api/sessions/rewind` 的语义是「**该条本身保留**，只删它之后的所有消息」。
  所以回退到「主人那一问」时，那句话**本来就在历史里**；
- 前端 `retryHere` 退完之后又 `input.value = askText` + `runTurn({ text: askText })`，
  把同一句话再 push 一遍 → 历史里两句、屏幕上两个气泡，
  还顺手**覆盖掉主人正在打的草稿**。

**改法：** 退完直接 `runTurn({ resume: true })` —— POST `/api/chat` 只带
`{ sessionId, resume: true }`，服务端不追加 user 消息，拿现有历史请求模型。
按钮提示也改成「删掉这条回答，按当前上下文重新说一遍（你的原话不动）」。

实测（`scripts/_probe-retry.mjs`，9 过 / 0 挂）：回退后 user 条数不变、assistant −1；
重发后 user 仍不变、assistant +1。

守门：新增 `scripts/check-retry-regen.mjs`（7 条，含「不许 `input.value = askText`」、
「必须 `runTurn({ resume: true })`」、以及 rewind 语义不许被翻回去）。
反向验过：把老代码注回去，立刻三条红。

---

## 1.0.0（2026-11-18）

> 这是第一个「承诺稳定」的版本。1.0 的含义是：**数据格式不再随意变动，行为不再大改**。
> 之后的小版本只修 bug 和加功能，不动已有约定。

### 一、安全：命令执行有了审批

**以前**：`run_command` 拿的是宿主全权限，但**一道闸都没有** —— 删盘、格式化、关机、
下载即执行，全是直接跑。而 `ui-guard` 那套审批只盖住"点按钮/按键/打字"这类 UI 动作。

**现在**：危险命令**先弹窗问主人，点了允许才执行**。

分级判据（`src/cmd-guard.mjs`）：

| 级别 | 什么命令 | 怎么办 |
|---|---|---|
| 高危 | 格式化磁盘、递归删盘根/家目录/系统目录、关机、改启动项、夺所有权、下载即执行、删注册表、关防护 | **必须问** |
| 中危 | 删文件/目录、卸载、写注册表、改系统环境变量、git 强推/硬重置、权限全开、杀进程、改服务 | **也问** |
| 低危 | 读、查、构建、跑测试、git 常规操作 | 直接放行 |

**失败关闭**：60 秒没人答 = 不许；这一轮被掐（abort）也算不许。
问不到主人就不动，绝不"问不到就自己决定"。

**接线完整性**：不只是主聊天 —— worker 派发、续跑、断流后恢复、子智能体、
QQ 桥都接上了。以前那几处没有通道，危险命令会被**静默拦死**（主人连问都没被问）。

### 二、性能：上下文缓存从 58% 提到 74~100%

提示词每轮都整条发给模型，缓存按**前缀**匹配 —— 前缀里变一个字，后面全部作废。

**以前**：清单进度块塞在规则末尾（8208 字符处），所以「勾一个勾」会让后面 42%
全部失效（约 5900 字 / 3700 token），**每勾一次付一次全价**。

**现在**：清单挪到整条提示词的**最末尾**。实测（`check-context-cache`）：

| 场景 | 影响 |
|---|---|
| 同一状态连续两轮 | **逐字节完全相同**（完全命中） |
| 勾一步清单 | 只影响 **140 字 / 88 token / 1.9%** |
| 记忆本变了 | 从第 5303 字开始变，**前 74% 仍可缓存** |

对比改造前（勾一步废掉 42%），**减少 97.6%**。

### 三、可靠性：孤儿文件回收

实测这台机器：`chronicle` 5871 个文件里 **5839 个是孤儿**（84.3% 空间），
`selfnote` 孤儿率 98.5%，`folded` / `slim` / `tool-out` 各有一半以上。

根因不是"忘了写清理"，是**清理从来没被设计过** —— `mem-rotate` 只管
`memory-archive` 和两个 `.trash`，其余目录一个都没覆盖；而删会话只删
`sessions/<id>.json`，不会顺手清掉属于它的衍生档案。

**新增 `mem-gc`**（独立命令行，默认只看不动手）：

| 目录 | 怎么处理 | 为什么 |
|---|---|---|
| chronicle / folded / selfnote | 先打 `.jsonl.gz` 再删 | 对话的衍生内容，要翻还能捞 |
| slim / tool-out | 直接删 | 工具输出副本，会话 json 里有截断版 |
| **memory/** | **绝不碰** | 记忆本可能是唯一一份（硬约束，不给开关） |

```bash
node scripts/mem-gc.mjs              # 只看清单
node scripts/mem-gc.mjs --apply      # 真收
node scripts/mem-gc.mjs --by-kind    # 按目录分组看
```

### 四、工作方式：清单一次只能推进一件事

**以前**：清单只有提示词反复念"要打勾"，念了也没用 —— 实测 113 个清单 984 步，
done+skipped 只有 640 步（65%），35% 的步骤永远停在中途。

**现在**：写 `doing` 时检查，已经有别的 `doing` 就拒绝并说明怎么办。
真需要并行时显式写 `parallel: true`（这个字段会在存档里保留，不会被抹掉）。

### 五、开发体验：`npm test` 终于有了

主仓一直有 200+ 个 `check-*.mjs`（冒烟 150+ 项），但 `package.json` 没有 `test` 字段，
导致外部一看就判成"0 个测试"。

```bash
npm test          # 冒烟（约 2 分钟，150+ 项）
npm run test:full # 全量（约 25 分钟，160+ 项）
```

另外新增四个守卫：
- `check-cmd-guard`（77 条）：命令分级 + 审批链路真跑
- `check-mem-gc`（36 条）：孤儿回收（活会话/回收站/memory 都不许动）
- `check-context-cache`（14 条）：上下文缓存友好度（防以后有人往稳定区塞时间戳）
- `check-turn-id`（13 条）：轮次 id 端到端（落盘 / 接口 / 两轮不同 id / 老 id 不被改写）
- `check-tmp-hygiene`（14 条）：不许「建了临时目录却不删」
- `check-tool-registry`（9 条）：工具登记完整性（漏登记 = 工具不出现且不报错）
- `check-plan-doing`（14 条）：清单唯一 doing

**顺带修掉一个拖慢开发的问题**：检查脚本的临时目录只建不删，
本机实测攒了 **651 个**（`resume-lock-*` 456 个、`chk-deleted-*` 114 个……）。
后果不只是占空间——目录越多越慢，而**慢会被误读成"检查挂了"**。
现在统一走 `scripts/_tmp.mjs` 的 `makeTempDir()`，进程退出自动删。
清完之后**冒烟 120 秒 → 98 秒**。

### 六、修掉的真 bug（都不显眼但会咬人）

| 问题 | 症状 | 根因 |
|---|---|---|
| 压缩记忆永远存不进去 | 她一遍遍写压缩记忆，停不下来 | `acceptSelfNote` 引用了**从未定义**的 `ADVISOR_LINE`，抛错被上层 try/catch 吞掉 |
| 压缩记忆只保住 11% | 写了 3000 字，折叠后只剩便签 | 存储链路走 `appendDigest`，第一句就 `.slice(0, 300)` |
| 压缩记忆只在正常收尾才落盘 | 长任务/中止时白写 | 落盘那段写在 `if (!toolCalls.length)` 分支里，而需要压的恰恰是长任务 |
| 「拉一下」拉不到出图模型 | 下拉里只有 chat 模型 | 同一中转多把 key 是**多套模型**，旧代码只试第一把 |
| 出图模型的图变成一屏乱码 | 图上不来，满屏 base64 | 流式把 base64 切成小块，旧代码**逐块**跑正则（要求 200+ 字符且带收尾符），永远凑不齐 |
| 隔离变量名写错 | 检查自称"用临时目录"，实际写真实目录 | `config.mjs` 只读 `MINI_AGENT_DATA`，脚本写的 `XIAOYU_DATA_DIR` 根本不生效 |
| 调试端口写死 | 检查报"浏览器没起来"，单独跑又好 | 端口被**已死进程**占着（netstat 显示 LISTENING 但进程不存在），Edge 退到 IPv6，脚本只探 IPv4 |

### 七、前端：每轮一个稳定 id，不再靠「正文文本」对齐

**这是「偶尔重复 / 闪一下 / 顺序不对」的根治。**

以前持久化消息只有 `{ role, content }` —— **没有 id**。而直播侧有 id。
落盘那一刻 id 就丢了，于是前端要把「直播那半」和「历史那半」接起来时，
唯一依据是**正文文本比对 + 下标推算**：

| 情况 | 会发生什么 |
|---|---|
| 连发两句一样的话（「继续」「继续」） | 两条文本相同 → 分不清哪条是哪条 |
| 正文里空格/换行不同 | 归一化后仍可能对不上 |
| 长消息被截断 | 前缀相同但整体不等 → 判成"对不上" |
| 正文被压缩改写 | 彻底对不上 |

文本能对上 95% 的情况，剩下 5% 就是你看到的那几种乱象。

**现在**：每轮起手发一个 `turnId`，落盘时给这一轮的消息盖 `_turn`，
直播清单也带同一个 id。前端只问一句「这个 turnId 在历史里出现过吗」——

- 出现过 → 这一轮已经落盘，直播整段丢掉，交给历史画
- 没出现 → 这一轮还没落盘，历史只画到它之前

**老会话不会变差**：没有这个字段就走原来的判据，行为完全一样。

### 八、提示词补两段

**「话少一点，信息多一点」** —— 以前只有「长回复要分段」（管排版），
没有一条管「该不该说」。结果是分段分得很好，内容还是臃肿。
现在只认三种开口理由：要他拍板的决定 / 有实质进展 / 有他必须知道的问题。

**「动手之前先问自己三句」** —— 危险命令的判据原来只在代码里（`cmd-guard`），
你看不见，她只能靠试，试错成本是你被弹窗打扰。现在翻译成她能自己问的三句：
① 这一步可逆吗？② 影响半径多大？③ 有没有更小的做法？
三句里有一句是「不」或「说不好」→ 先问，别先做。

### 九、会话文件带格式版本

1.0 之前，会话 json 里的消息是**没有版本标识**的裸对象，结构靠代码约定维持。
从这版起文件里带 `v`（当前 2）：

- 老文件没有 `v` → 当作 1，照常读
- 1 → 2 只是新增 `_turn` 这个纯增量字段，两版互相能读
- 如果哪天你用**旧版**打开新版写的会话（降级），不会崩，按能认的字段读

这是 1.0 承诺「数据格式不再随意变动」的**前提**：以后要改结构，得先能认出老数据。

### 十、她现在「看得见」这台设备，会话也不再攒垃圾

- **每条消息带年月日 + 时分**，她能翻历史、也知道「现在」几点；时间只发给模型，
  界面上照旧显示。
- **设备感知**：电量、地区 + 天气、屏幕亮度、音量（含静音）、后台开着哪些窗口。
  只有她自己看得见，前端不露。定位/天气走缓存（6h / 30min），不每次都问网络。
- **会话起名**：她发满十句、名字还是「新会话」时，她自己按人设起（【xx鱼】/【xx猫】/
  【xx人】）；主人手动改过就一个字不动。
- **空壳会话自动清**：新建会话后除了开场白谁都没说话，一切走就自动删掉——
  服务端统一收口，前端/QQ 端都管得住；置顶的、有草稿的、有主人发言的一律不删。
- **知识史书的知识卡默认折叠**，点标题那行展开，正文能选中复制。

### 十一、三个「看着像坏了」的显示 bug

- **画图吐出一屏乱码**：gpt-image 这类模型不走流式，把「工具参数 JSON + 整张
  PNG 的 base64」当正文吐出来 —— 一条消息 274 万字符。旧代码只有流式那条路
  有内联图拦截，整段这条绕过去了。现在落盘前 + 读出来显示时各剥一道：图存成
  png 画成卡片，正文只留人话；老会话里那条也救得回来。
  （连带修掉：那一轮 completion 被算成 96 万 token —— 就是这串 base64。）
- **她说话断断续续**：同一轮里「说一句 → 跑工具 → 再说一句」被落成好几条
  消息，前端只合并紧挨着的两条，中间夹了工具卡就断。现在按轮次号认亲 ——
  同一轮的正文并回一个气泡，工具卡照旧显示；小鲸插话不误并。
- **token 显示**：数本身是真的（网关 usage 逐次累加），缓存字段两家网关都认；
  修掉一个老 bug —— `calls`（这一轮调了几次模型）永远显示 0，现在真记了。

### 十二、该联网就联网（2026-11-18 主人钦点）

她有 `web_search` / `fetch_url`，工具描述里也写了"看最新情况就先用它"，
但**系统提示里一条规矩都没有** —— 于是默认凭训练数据答：版本号、价格、
谁在什么职位、政策现行条文，全可能是记住的旧值。对主人来说，错的比
"不知道"糟糕得多：错的东西看起来跟对的一样可信。

现在系统提示里多一段【拿不准就去搜，别凭记忆答】，列清哪几类问题必须先搜、
搜不够就打开原文、两个来源对不上就多看一个、搜不到就直说"我查不到"、
以及哪些事**不用**搜（别为显勤快乱搜）。这条只在【联网搜索】功能开着时注入 ——
关掉了她手里没这两个工具，催她去搜只会让她编个动作出来。

### 十三、「拉一下」不再混进别的 Key 的模型（2026-11-18 主人报）

原话：「为什么模型页的【拉一下】会拉出不属于这个 API key 的模型？改」。

病根是我 11-17 为了「出图表单也能看到出图模型」做的合并：主人没填 Key 时，
把这个地址上**存着的每一把 Key 都问一遍，然后模型 id 全并进一个列表**。
中转站一把 Key 一个模型组 —— 于是 A Key 的表单里冒出只有 B Key 才有的模型，
选中就拿 A Key 去调，当场 502/401。看起来像「拉出来的是假的」。

现在一份列表只属于一把 Key：没填 Key 时只问**跟当前表单类型对得上的那一把**
（出图表单问出图 Key，聊天表单问聊天 Key），拿不到才退到同地址第一把，绝不合并。
同地址还存着别的 Key 时界面会说一句「这个地址还存着 N 把，想看那批就把那条 Key 填进来」。

### 十四、发过的图不再在一轮结束后消失（2026-11-18 主人报）

上游网关抖动时那一轮会被落成一条 note（「抖了，程序正在自动重试」），
而她那一轮**真发出去的图/文件**就挂在这条 note 上。前端在 note 分支直接
`return` 一行提示，文件条目整段跳过 —— 图只在直播那几分钟看得见，一刷新就没了。

两处一起修：前端 note 分支照画挂在它身上的文件；服务端 `publicSession`
给 note turn 补上 `out`（原来压根没带出去，前端拿到的永远是空数组）。

### 十五、工作区按会话分开（2026-11-18 主人问）

原话：「工作区不应该是按会话分的吗？为什么所有工作区都在同一个文件夹下？」

查下来是真的 —— `config.workspace` 是个**全局常量**，所有会话共用一份。
主人的真实数据目录里躺着 255 个文件：`_pw.mjs`、`_lw.out`、`patch/`、`sandbox/`……
全是不同会话、不同时期留下的临时脚本，谁也分不清哪条是哪条。

现在：**每个会话一个自己的目录** `<共享区>/sessions/<会话 id>/`，相对路径默认落这儿。

三条不能破的规矩：

| 规矩 | 为什么 |
|---|---|
| **共享区照旧读写放行** | 旧文件全在根目录，不放行就等于「文件没了」。不迁移 —— 255 个文件看不出归属，硬迁等于瞎猜 |
| **别的会话目录挡住** | 那才是分区的意义。（管理员权限开着时照旧全放行，那是主人自己按的开关） |
| **只读才回退共享区** | `read_file('dump/x')` 本会话没有、共享区有时，读共享区那份；**写绝不回退**，否则改个同名文件就把旧件盖了 |

顺带三处容易漏的：

- **回退快照**按会话分开存（key 带 `sess:<id>:` 前缀），不然两个会话的 `out.txt` 撞在一起，回退互相覆盖；「查看改动」也认这个前缀，否则改动列表全空。
- **预览 / @ 提及**带 `sid`：HTTP 请求不在异步上下文里，不带就永远只认共享区，她刚生成的文件点不开也 @ 不到。
- **背景视频故意不跟会话走** —— 那是整机一份的设置，跟会话走的话换个会话就黑屏。

出问题能一键退回老行为：`WORKSPACE_PER_SESSION=0`。

守卫：`check-workspace-session`（44 条，含真跑 `write_file`/`read_file` 看文件落哪、
回退快照的 key 带不带会话前缀）+ `check-workspace-live`（18 条，隔离实例上验
健康接口 / @ 提及 / 预览）。

#### 附带修：全量回归后半段「浏览器卡壳」不再算失败

这趟全量跑到 208/213，红的五个（`check-log-react`、`check-real-launch`、
`check-resume-hardkill`、`check-switch-session`、`check-whale-color`）报的都是
`CDP eval 超时 30000ms：页面没回话`。**逐个单独重跑，五个全过**
（`log-react` 70/0、`real-launch` 10/0、`switch-session` 24/24、
`resume-hardkill` 5/0、`whale-color` 22/0）—— 不是代码回归，是那个已经跑了
半个多小时的无头浏览器偶发卡壳。

runner 现在只对**这一种特征**（`CDP eval 超时` / `页面没回话` / `CDP 连不上` /
`DevTools 没开`）在同一实例上重跑一次；其它任何失败照旧一律判红，绝不给真 bug 开绿灯。
重跑才过的会在汇总末尾单独点名（「浏览器卡壳·重跑一次才过：…」），
不许让卡壳悄悄变绿。

#### 但 `check-whale-color` 那条不是卡壳，是真 bug

第二次全量它又红，而且是**单独跑也红、能稳定复现**，卡在「把卡色改成 `#ff6b6b`
→ 重新加载」这一步。查出来是老写法自己有雷：

```js
await cdp.eval(`location.href = ${JSON.stringify(url)}; return 1;`);
```

`eval` 会把表达式包成 `(async () => { … })()` 并带 `awaitPromise: true`。
**页面一开始跳转，执行上下文当场销毁** —— 那条 Promise 永远不 settle，
只能等满 30 秒报「页面没回话」。跳得快就侥幸返回，跳得慢就必卡：
所以它时红时绿，看着像环境问题。

现在 CDP 助手加了正经的 `nav(url)`：`Page.navigate` + 等 `Page.loadEventFired`
（顺手把事件订阅表补上，以前拿不到事件只能靠 sleep 猜）。`check-whale-color`
三处跳转全换过来了。

**还没完全干净，记在这别忘：** 改完连跑两次都是 22/0，第三次又超时一次
（不知道卡在哪一步，当时没存日志）。跳转那个雷是确定拆掉了，但这条检查
可能还有别处会卡 —— 下次它再红，先 `node scripts/check-whale-color.mjs > log 2>&1`
把完整输出留下来看清楚卡在哪一行，别又当成环境问题糊过去。

**以后别在 eval 里跳页面**，注释已经写进 `_cdp-connect.mjs`。

#### 更坏的发现：两条真机检查在跑批里**根本没跑过**

`check-real-launch` 和 `check-presend-e2e` 在 run-all-checks 里每次 0.2 / 0.8 秒
就「OK」—— 快得不像话。查下去是两个端口写死的老债：

| 脚本 | 原来怎么取端口 | 后果 |
|---|---|---|
| `check-real-launch` | 只认 `argv[2]`，没有就死认 **8788** | 跑批起的是隔离实例（端口 8950 往后挑），它一直去探 8788 → 探不到就 SKIP，**SKIP 被算成通过** |
| `check-presend-e2e` | 只认 `XY_CHECK_PORT` | 那是「想要哪个端口」，不是实例**实际**落在哪个（pickFree 会往后挪）；照样探不到 → SKIP |

更难看的是反向情况：主人要是正开着应用，8788 探得通，它们就会去**动真身的会话**
—— 正是 2026-11-09 那道隔离闸要禁的事。

现在两条都改成：命令行端口 > `BASE` 环境变量 > 8788；`XY_REQUIRE_ISOLATED=1`
时**拒绝**回落 8788（宁可报错退出）。CDP 找页面也从 `match: "端口号"` 改成
`match: BASE`，不再靠猜。

改完真跑起来：`real-launch` 10/0、`presend-e2e` 20/0，跑批里也真的花时间了
（原来 0.2 秒 → 现在 20 秒）。**以后看到某项 0.2 秒就 OK，先怀疑它在跳过。**

#### `check-shrink-refollow` 的断言①自己会飘

它报 `① 长屏能滚到中间（前提成立）dist=0`。原因是这条检查自己的竞态：
`setHistory` 之后只 `setTimeout(600)` 就量 `scrollHeight`，机器一忙（前后都是无头
浏览器）DOM 还没换完，量到的是**上一份**更高的内容 —— 按旧高度算的「中点」，
等新内容渲染出来又被夹到底，`dist` 就是 0。不是回跟逻辑的 bug。

改成**等 `scrollHeight` 连续两次相同**再量。改完连跑三次 `dist=2370`（正好是
4740 的一半），4/0。


### 十六、已知限制（诚实写在这）

1. **偶尔还会有重复 / 闪一下 / 顺序不对** —— 这版的修复覆盖了「整轮」粒度
   （直播那半是不是已落盘）。**工具卡 / 思考块级别**的对齐还是老的判据，
   极端情况下仍可能错位。1.1 继续往下推。
2. **`system` 消息可能被个别网关丢掉** —— 所以规则全放在 user 那条。实测当前两个
   服务商（丸子中转 / DeepSeek 官方）**都认 system**，但中转站后端会变，暂不改架构。
3. **压缩摘要靠她自己写**，不调模型总结 —— 有意设计（她带着当前上下文写比
   "局外人视角"的模型总结更准），代价是她得花一轮 token 来写。

---

## 0.9.50（2026-11-17）

- 压缩记忆三处修复（完整存档、提前落盘、用后作废）
- 「拉一下」多 key 合并
- 出图内联图流式收集器
- 摘要加「主人原话」段、压缩连败熔断、归档按体积回收
- 发布边界修 `_patch` 前缀漏判
