# WorkBuddy 连接器清单

> 基于 WorkBuddy 桌面端本地连接器市场缓存自动生成。

## 一、数据来源与概览

| 项目 | 说明 |
|---|---|
| 市场清单文件 | `~/.workbuddy/connectors-marketplace/.codebuddy-connector/connectors.json` |
| 市场名称 | codebuddy-connectors-official |
| 市场描述 | CodeBuddy 官方连接器配置索引 |
| 所有者 | CodeBuddy（codebuddy@tencent.com） |
| 缓存元数据 | `~/.workbuddy/.connectors-marketplace.meta.json`（etag `1a1cfea760f4…`） |
| 连接器总数 | 55 个 |

**字段说明**（每个连接器包含以下字段）

| 字段 | 说明 |
|---|---|
| `id` | 连接器唯一标识 |
| `name` / `name_en` | 中文名 / 英文名 |
| `description_zh` / `description_en` | 中文描述 / 英文描述 |
| `type` | 连接器类型：`mcp`（MCP 协议）/ `cli`（命令行）/ `skill-only`（仅技能）/ 空（内置/直连） |
| `source` | 连接器目录标识（对应 `connectors-marketplace/connectors/<source>/`） |
| `examples_zh` / `examples_en` | 触发示例问法（中/英） |

**统计概览**

| 类型 | 数量 |
|---|---:|
| MCP 连接器 | 27 |
| CLI 命令行连接器 | 11 |
| 仅技能连接器 | 2 |
| 其他（未标注类型） | 15 |
| **合计** | **55** |

## 二、目录

- [1 MCP 连接器（27）](#类型1-mcp)
- [2 CLI 命令行连接器（11）](#类型2-cli)
- [3 仅技能连接器（2）](#类型3-skill-only)
- [4 其他（未标注类型）（15）](#类型4-other)

---

## 三、连接器明细（按类型）

<a id="类型1-mcp"></a>
### 类型1 MCP 连接器（27）

| 序号 | id | 中文名 | 英文名 | 描述 | 触发示例 |
|---:|---|---|---|---|---|
| 1 | `agentkey` | AgentKey | AgentKey | AgentKey 是 AI 助手获取可信工具和实时数据的能力市场。支持网页搜索、URL抓取、新闻、社交媒体、股票市场价格、电商产品数据、企业/公司数据、天气、地图和地理位置、旅行（航班/酒店）、实时信息或任何第三方API。 | 使用 Agentkey 搜索过去 90 天 Reddit 和 X 上关于 Strava 订阅的讨论。归纳最常见的用户抱怨、功能诉求、价格异议，以及用户仍在用其它 App 解决的工作流。 |
| 2 | `baidu-netdisk` | 百度网盘 | Baidu Netdisk | 连接百度网盘，支持文件浏览、搜索、下载、分享等操作。 | 查看我百度网盘根目录下的文件列表 |
| 3 | `bugly` | Bugly 质量概览 | Bugly Quality Overview | 查看产品的质量概览，包括崩溃率、ANR率、FOOM（OOM）率、启动耗时。 | 查看应用的大盘质量概览 |
| 4 | `bugly-token` | Bugly 质量概览 | Bugly Quality Overview | 查看产品的质量概览 包括崩溃率 anr率 foom（oom）率 启动耗时 | 查看应用的大盘质量概览 |
| 5 | `eplus-mcp` | EPLUS 研效数据 | EPLUS Productivity Data Assistant | 用自然语言查询、探索和分析需求、代码、部署、AI 使用等研效数据。支持查看个人、团队与项目指标，定位空间中的看板与图卡等已有资产，进行灵活统计分析，并将结果保存回 EPLUS 数据看板，快速获得研效洞察。 | 我本周提交了多少代码，和上周相比怎么样 |
| 6 | `gildata` | 恒生聚源 MCP | Gildata MCP | 连接恒生聚源 MCP，查询金融结构化数据、研究报告、公司公告、新闻资讯、条件选股、宏观行业、工商企业数据。支持基金经理观点持仓一致性分析、行业速报生成、金融资讯热点解读。 | 帮我分析张坤在 2024 年底的观点与持仓一致性 |
| 7 | `gongfeng-woa` | Gongfeng | Gongfeng | 工蜂 API 的 MCP 服务器，支持仓库管理、文件操作等功能。 | 列出我在工蜂上的所有仓库 |
| 8 | `iwiki-woa` | iWiki | iWiki | iWiki的MCP服务，为大模型赋予文档创建、检索等能力：支持创建 iWiki 文档、Markdown 文档，能够通过检索找出相关联的文档，也可以获取空间、文档的基本信息和元数据信息。 | 在 iWiki 中创建一篇新的 Markdown 文档，标题是「技术方案设计」 |
| 9 | `kdocs` | 金山文档 | Kingsoft Docs | 创建、搜索和管理金山文档（WPS 云文档）。支持新建多种文档类型（Word/Excel/PDF/PPT/智能表格/多维表格/智能文档）、读取与搜索文档内容、编辑更新、分享、移动重命名整理、标签收藏管理、知识库空间操作、网页剪藏，以及接龙转表格、AI PPT 生成等。 | 搜索我金山文档里所有包含「周报」的文档，列出标题和最近修改时间 |
| 10 | `km` | KM | KM | KM官方MCP，发现腾讯精彩。 | KM今天的热文有啥？ |
| 11 | `mastergo-vibe-mcp` | MasterGo 莫高设计 | MasterGo | 连接 MasterGo 画布，让 AI 进行设计、修改、同步和获取 D2C 代码。 | 使用 MasterGo MCP，为我设计一个任务管理系统界面 |
| 12 | `neo-crm` | 销售易CRM | NeoCRM | 用自然语言查客户、推商机、盘线索、领公海、写跟进，一句话打通销售工作闭环。 | 我要去拜访XXX，帮我准备一下 |
| 13 | `patsnap-search` | 智慧芽专利&文献融合检索 | Patsnap Patent & Literature Search | 在智慧芽全球专利数据库和文献库中进行融合检索，支持自然语言、语义搜索、关键词检索和多维过滤，并获取专利或文献信息。 | 帮我检索固态电池电解质相关的专利和论文 |
| 14 | `pkulaw` | 北大法宝·法律智能检索 | PKULaw · Legal Search | 语义（自然语言描述） + 关键词（精确/模糊查询）双模式检索法规与案例，结果均带 pkulaw.com 原文链接，可追溯、可复核、可直接引用。 | 微信聊天记录作为民事诉讼电子证据，法院的认定标准和审查重点是什么？ |
| 15 | `qingflow` | 轻流 | QingFlow | 轻流低代码平台 MCP 连接器，支持应用搭建、数据操作、流程管理和门户配置。通过智能环境检测与一键安装，适配各类用户环境。 | 帮我在轻流中创建一个员工信息登记表 |
| 16 | `qixinbao-mcp` | 启信宝 | Qixinbao | 通过启信宝 MCP 接入企业全景数据能力，支持用户用自然语言完成企业搜索、工商画像、风险识别、经营动态、知识产权等商业情报分析。 | 查询上海合合信息科技股份有限公司的注册信息 |
| 17 | `tapd-woa` | TAPD（司内版） | TAPD (Internal) | TAPD MCP工具通过MCP协议操作TAPD中的各类资源，包括需求、缺陷、任务、迭代、测试用例、wiki和评论等。 | 查看我的待办需求和缺陷 |
| 18 | `tdx-connector` | 通达信 | Tongdaxin Finance | 通过通达信 MCP 查询全球股票行情数据、条件选股、研究报告、公告资讯和宏观信息。支持个股基本面分析、同行业对比和智能选股筛查。 | 帮我查询贵州茅台(600519)最近的研究报告 |
| 19 | `tencent-health-nges` | 腾讯健康NGES | Tencent Health NGES | 腾讯健康NGES MCP服务，支持智能问数和合规审核等功能 | 帮我查看本月的拜访KPI达成情况 |
| 20 | `tencent-map` | 腾讯地图 | Tencent Map | 接入腾讯地图各类位置服务，包括地点搜索、路线规划（驾车/公交/步行/骑行）、地址正逆解析、沿途搜索和天气查询等。 | 亚洲金融大厦附近有什么美食 |
| 21 | `tencent-recruitment` | 腾讯招聘 | Tencent Recruitment | 腾讯招聘全流程 AI 助手，覆盖校招和社招：需求沟通、搜索简历、面试安排、写面评、胜任力建模、JD 生成。连接后即可用自然语言完成招聘工作。 | 搜一下做过大模型应用的后端校招候选人 |
| 22 | `tyc-mcp` | 天眼查 | Tianyancha | 通过天眼查 MCP 查询多维度企业数据。支持工商登记、股东结构、司法风险、知识产权、董监高、经营数据等 160+ 项企业数据能力，用自然语言完成企业尽调与商业情报分析。 | 查一下北京金堤科技有限公司的基本工商信息 |
| 23 | `weisheng-scrm` | 微盛企微管家SCRM | Weisheng SCRM | 查询或管理企业微信中的客户信息、客户标签、客户群、营销素材、活码、群发、跟进记录、联系人、商机、汇报、抽奖、客户日程、聊天记录等业务能力。 | 帮我查询一下我上周新增了几个客户 |
| 24 | `westock-mcp` | 腾讯自选股 | WeStock | 直连腾讯自选股，实时掌握毫秒级行情与资金动态，用自然语言分析自选数据、设置股价提醒、管理模拟交易，轻松搞定盯盘与投资决策。 | 把宁德时代加到我的自选 |
| 25 | `yuandian-mcp` | 华宇元典法律数据 | Huayu Yuandian Legal Data | 华宇元典法律数据为智能体提供法律法规、案例文书、企业信息 MCP 工具能力。 | 夫妻共同财产是怎么规定的？要现行有效的法条原文，附出处。 |
| 26 | `zfs-fssc-ai` | 中兴新云AI智报 | ZTC AI Assistant | 财务云 AI 报销助手：用自然语言完成报销申请、发票查询识别、报销单查询与费用审批等操作。 | 帮我查询本月已提交的报销单 |
| 27 | `zhiyan-cicd` | 智研构建部署 | ZhiYan CI/CD | 智研构建部署官方MCP，操作能力支持TKE容器部署，查询能力包括：流水线执行记录、制品版本、发布评审单、部署历史等。 | 查看最近的流水线执行记录 |

<a id="类型2-cli"></a>
### 类型2 CLI 命令行连接器（11）

| 序号 | id | 中文名 | 英文名 | 描述 | 触发示例 |
|---:|---|---|---|---|---|
| 1 | `anydev` | 司内研发环境（anydev) | AnyDev | 云研发的Skill服务，为大模型赋予AnyDev环境的全生命周期管理能力：支持查询和智能推荐环境模板、一键创建云研发环境，能够远程执行命令、上传文件、自动化部署，也可以按需开启 SSH 连接、调整环境 CPU/内存/磁盘配置、锁定环境防止回收，以及监控运行状态和排查报错日志。 | 帮我创建一个云研发环境 |
| 2 | `cnb-api` | CNB | CNB | 通过自然语言管理 CNB 平台：仓库、Issue、PR、流水线、制品库等操作。 | 获取当前 Issue 的详情 |
| 3 | `cnb-woa` | CNB（司内版） | CNB (Internal) | 通过自然语言管理 CNB 平台：仓库、Issue、PR、流水线、制品库等操作。 | 获取当前 Issue 的详情 |
| 4 | `dingtalk` | 钉钉 | DingTalk | 通过命令行管理钉钉全产品能力：AI 表格、考勤、日历、群聊与机器人、通讯录、开放平台文档、DING 消息、钉钉文档、钉钉云盘、AI 听记、邮箱、OA 审批、日志、待办。 | 在钉钉群【产品周会】里用机器人发一条通知：今天 15:00 在 3 楼会议室开周会，记得带上周的进展材料 |
| 5 | `feishu` | 飞书 | Feishu | 通过命令行管理飞书/Lark 全产品能力：即时通讯、邮箱、日历、云文档、电子表格、多维表格（Base）、幻灯片、画板、知识库、云空间、妙记、视频会议、任务、审批、考勤、通讯录、OKR 等。 | 在飞书群【产品周会】里用机器人发一条通知：今天 15:00 在 3 楼会议室开周会，请带上周的进展材料 |
| 6 | `tc-chengxin` | 同程程心 | Tongcheng Chengxin | 同程程心可通过自然语言查询机票、火车票、酒店、景点、度假产品等旅行资源，支持火空联程、智能交通推荐、特价机票搜索、景区门票预订，以及完整行程规划，显著提升出行效率。 | 北京到上海的机票，明天出发 |
| 7 | `tencentads` | 腾讯营销投放 | Tencent Ads Delivery | 腾讯营销投放 Skill，为大模型赋予广告投放管理能力：支持广告账户授权、广告/智投项目的创建与更新、创意管理、广告数据查询与分析、推广内容资产管理，以及操作日志查询等完整的广告投放全链路操作。 | 帮我查一下账户 52480523 当前的日预算是多少，并修改为 1000 元 |
| 8 | `tmeet` | 腾讯会议 | Tencent Meeting | 通过命令行创建、查询和管理腾讯会议。支持快速发起会议、查看日程安排、管理参会人员。 | 帮我创建一个明天下午 3 点的会议，主题是周报评审，时长 1 小时 |
| 9 | `wecom` | 企业微信 | WeCom | 企业微信10 人及以下企业支持消息、文档、日程、会议、待办等MCP能力； 10 人以上企业仅支持创建、读取文档和智能表格。 | 查询通讯录中所有属于「研发组」的成员，列出姓名、职位和联系方式 |
| 10 | `xiaoe-cloud-cli` | 小鹅通 | Xiaoe Cloud | 通过自然语言连接小鹅通，完成已支持的课程业务管理和素材上传，如课程查询、课程创建、课程结构查看、资源类型处理、学员列表查询，以及本地图片/音视频/文档上传注册。 | 帮我创建一个新课程，并补齐基础信息 |
| 11 | `zsxq` | 知识星球 | Zsxq | 用自然语言管理知识星球：浏览星球内容、发帖评论、搜索主题、回答问题、管理笔记、查看用户信息。 | 列出我加入的所有星球 |

<a id="类型3-skill-only"></a>
### 类型3 仅技能连接器（2）

| 序号 | id | 中文名 | 英文名 | 描述 | 触发示例 |
|---:|---|---|---|---|---|
| 1 | `ctrip-wendao` | 携程问道 | Ctrip Wendao | 通过携程问道 API 获取旅行规划与攻略。支持酒店查询、机票搜索、景点推荐、行程规划、美食住宿攻略。 | 帮我规划一个三天两夜的三亚旅行 |
| 2 | `netease-mail` | 网易邮箱 | NetEase Mail | 通过 IMAP/SMTP 连接邮箱，支持收发邮件、搜索、附件下载。支持 163、126、yeah.net 等网易邮箱及其他标准 IMAP/SMTP 邮箱。 | 帮我发一封邮件给 colleague@company.com，主题是周报，正文写本周完成了3个任务 |

<a id="类型4-other"></a>
### 类型4 其他（未标注类型）（15）

| 序号 | id | 中文名 | 英文名 | 描述 | 触发示例 |
|---:|---|---|---|---|---|
| 1 | `cloudbase` | 腾讯云 CloudBase | Tencent CloudBase | 腾讯云开发 CloudBase 全栈开发、部署、调试与排障连接器。覆盖 Web 应用、微信小程序、uni-app、原生 App HTTP API、云函数、CloudRun、NoSQL/MySQL 数据库、云存储、静态托管、身份认证、AI 大模型调用、AI Agent、资源巡检与 Spec 工作流。 | 帮我用 CloudBase 创建一个 React Web 应用，并配置登录、数据库和静态托管部署 |
| 2 | `edgeone-pages` | EdgeOne Makers | EdgeOne Makers | 将项目部署到 EdgeOne Makers 并返回线上访问地址，支持全栈、云函数、AI Agent 等开发场景。 | 帮我把当前项目快速部署到 EdgeOne Makers |
| 3 | `fbs-connector` | 福帮手 | Fbsir | 福帮手人机协同连接器：面向 WorkBuddy 的身份识别、场景包查询、首值与继续使用记录、乐包状态确认和超级合伙人交接。 | 先确认我当前的福帮手身份和最稳妥的下一步，再继续推进。 |
| 4 | `github` | GitHub | GitHub | 在 GitHub 上克隆、推送代码，查看和管理仓库与 Pull Request，用自然语言完成代码协作。 | 帮我克隆 https://github.com/torvalds/linux 到本地并简要介绍这个仓库的结构 |
| 5 | `ima-mcp` | ima知识库 |  | 引用知识库资料及文件，浏览知识库详情。 | 在 ima 知识库中搜索『季度复盘』相关的资料 |
| 6 | `lexiang` | 乐享知识库 | Tencent Lexiang | 搜索、创建和管理乐享知识库中的文档。支持导入 Markdown、按标签整理内容、追踪团队文档的更新动态。 | 在乐享知识库里搜索所有包含【API 接口】的文档，返回匹配的文档标题、最后编辑时间和简要内容摘要 |
| 7 | `notion` | Notion | Notion | 创建、搜索和管理 Notion 工作区。用自然语言读取页面、查询数据库、更新内容、整理知识库。 | 搜索我 Notion 里所有包含「周报」的页面，按最近编辑时间排序，列出标题和摘要 |
| 8 | `qcc-company` | 企查查 | Qichacha | 查询和核实企业工商登记信息。支持股东结构、实际控制人、受益所有人、高管团队、对外投资、财务数据、年报及上市信息查询，用自然语言快速完成企业身份核验与背景调查。 | 查询 企查查 的对外投资布局 |
| 9 | `qq-mail` | QQ邮箱 | QQ Mail | 收发、搜索和整理 QQ 邮件。用自然语言读取邮件内容、汇总邮件线程、管理文件夹。 | 找出最近两周来自 hr@company.com 的所有邮件，按时间排序，告诉我总共有几封、主要说的是什么 |
| 10 | `tapd` | TAPD | TAPD | 管理需求、缺陷、任务和迭代。查询项目进度、拆分需求、流转状态、填写工时，覆盖需求到发布的研发全生命周期。 | 查看我的待办需求和缺陷 |
| 11 | `tencent-docs` | 腾讯文档 | Tencent Docs | 创建、编辑和协作腾讯文档。用自然语言管理在线表格、文档和幻灯片，轻松完成内容查询、数据整理和团队协同。 | 帮我在腾讯文档里新建一个在线表格，包含姓名、部门、入职日期三列，并填入示例数据 |
| 12 | `tencent-docs-oa` | 腾讯文档企业版 | Tencent Docs Enterprise | 创建、编辑和协作腾讯文档。用自然语言管理在线表格、文档和幻灯片，轻松完成内容查询、数据整理和团队协同。 | 帮我在腾讯文档里新建一个在线表格，包含姓名、部门、入职日期三列，并填入示例数据 |
| 13 | `tencent-qidian-cs` | 腾讯企点客服 | Tencent Qidian Customer Service | 腾讯企点客服连接器：用自然语言处理工单（查询/创建/更新/状态变更）、查询坐席在线与实时接待、检索/拉取客户资料、拉取人工/大模型/文本机器人的会话记录和消息、查看客服实时监控、会话监控、客服满意度与响应度报表等数据。 | 帮我查一下我最近一周处理的工单 |
| 14 | `tencent-survey` | 腾讯问卷 | Tencent Survey | 创建、管理和分析腾讯问卷。用自然语言快速生成问卷、查看回收数据、设置题目逻辑。 | 帮我创建一个员工满意度调查问卷 |
| 15 | `tencent-weiyun` | 微云 | Weiyun | 查看、下载、删除微云文件，并且提供上传文件到微云、生成分享链接能力，帮你管理微云文件 | 查看我的微云文件列表 |

---

## 附录：连接器 ID 索引

| 序号 | id | 中文名 | 类型 |
|---:|---|---|---|
| 1 | `agentkey` | AgentKey | mcp |
| 2 | `anydev` | 司内研发环境（anydev) | cli |
| 3 | `baidu-netdisk` | 百度网盘 | mcp |
| 4 | `bugly` | Bugly 质量概览 | mcp |
| 5 | `bugly-token` | Bugly 质量概览 | mcp |
| 6 | `cloudbase` | 腾讯云 CloudBase | — |
| 7 | `cnb-api` | CNB | cli |
| 8 | `cnb-woa` | CNB（司内版） | cli |
| 9 | `ctrip-wendao` | 携程问道 | skill-only |
| 10 | `dingtalk` | 钉钉 | cli |
| 11 | `edgeone-pages` | EdgeOne Makers | — |
| 12 | `eplus-mcp` | EPLUS 研效数据 | mcp |
| 13 | `fbs-connector` | 福帮手 | — |
| 14 | `feishu` | 飞书 | cli |
| 15 | `gildata` | 恒生聚源 MCP | mcp |
| 16 | `github` | GitHub | — |
| 17 | `gongfeng-woa` | Gongfeng | mcp |
| 18 | `ima-mcp` | ima知识库 | — |
| 19 | `iwiki-woa` | iWiki | mcp |
| 20 | `kdocs` | 金山文档 | mcp |
| 21 | `km` | KM | mcp |
| 22 | `lexiang` | 乐享知识库 | — |
| 23 | `mastergo-vibe-mcp` | MasterGo 莫高设计 | mcp |
| 24 | `neo-crm` | 销售易CRM | mcp |
| 25 | `netease-mail` | 网易邮箱 | skill-only |
| 26 | `notion` | Notion | — |
| 27 | `patsnap-search` | 智慧芽专利&文献融合检索 | mcp |
| 28 | `pkulaw` | 北大法宝·法律智能检索 | mcp |
| 29 | `qcc-company` | 企查查 | — |
| 30 | `qingflow` | 轻流 | mcp |
| 31 | `qixinbao-mcp` | 启信宝 | mcp |
| 32 | `qq-mail` | QQ邮箱 | — |
| 33 | `tapd` | TAPD | — |
| 34 | `tapd-woa` | TAPD（司内版） | mcp |
| 35 | `tc-chengxin` | 同程程心 | cli |
| 36 | `tdx-connector` | 通达信 | mcp |
| 37 | `tencent-docs` | 腾讯文档 | — |
| 38 | `tencent-docs-oa` | 腾讯文档企业版 | — |
| 39 | `tencent-health-nges` | 腾讯健康NGES | mcp |
| 40 | `tencent-map` | 腾讯地图 | mcp |
| 41 | `tencent-qidian-cs` | 腾讯企点客服 | — |
| 42 | `tencent-recruitment` | 腾讯招聘 | mcp |
| 43 | `tencent-survey` | 腾讯问卷 | — |
| 44 | `tencent-weiyun` | 微云 | — |
| 45 | `tencentads` | 腾讯营销投放 | cli |
| 46 | `tmeet` | 腾讯会议 | cli |
| 47 | `tyc-mcp` | 天眼查 | mcp |
| 48 | `wecom` | 企业微信 | cli |
| 49 | `weisheng-scrm` | 微盛企微管家SCRM | mcp |
| 50 | `westock-mcp` | 腾讯自选股 | mcp |
| 51 | `xiaoe-cloud-cli` | 小鹅通 | cli |
| 52 | `yuandian-mcp` | 华宇元典法律数据 | mcp |
| 53 | `zfs-fssc-ai` | 中兴新云AI智报 | mcp |
| 54 | `zhiyan-cicd` | 智研构建部署 | mcp |
| 55 | `zsxq` | 知识星球 | cli |

_本清单由脚本自动生成；连接器信息均取自 WorkBuddy 本地缓存，名称与描述以中文为主。_