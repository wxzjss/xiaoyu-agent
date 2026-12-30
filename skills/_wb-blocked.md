# 【WorkBuddy 融合·硬卡点册子】

这些技能依赖 WorkBuddy 云服务/连接器账号，小鱼Agent 独立运行时没有，所以**没有拷进技能库**——不是漏了，是硬搬也跑不起来。
主人问起时直接引用这份册子说明卡点，不要假装这些技能可用。

- `skill-cloud-service` —— 依赖 connect_cloud_service / genie-baas 云托管（云数据库、OAuth、WorkBuddy 账号登录），小鱼无此服务
- `skill-library` —— 依赖 Library 云盘 + space-mount MCP，云同步与空间挂载不在小鱼内
- `skill-marketplace-skill-installer` —— 依赖 WorkBuddy 技能市场工具 search_and_install_skills，小鱼不连那个市场
- `skill-plugin-creator` —— WorkBuddy 插件包三件套规范（manifest + 连接器配置），小鱼插件模型不同，硬搬跑不通
- `skill-recommend-experts` —— 依赖专家市场 suggest_plugin_install 工具，小鱼没有这个市场
- `skill-recommend-plugins` —— 同上，依赖 suggest_plugin_install，小鱼没有
- `skill-sites` —— 发布为应用依赖 workbuddy_sites_deploy 云发布，小鱼走自己打包发布链路
- `skill-expert-manager` —— WorkBuddy 专家包格式 + 专家池，小鱼没有专家中心
- `skill-wecom-forwarded-chat-resources` —— 企微转发注入块 + 企业微信账号链路，小鱼在独立桌面端无企微注入面
- `skill-wecom-media-upload` —— 依赖企微 A2ASendMessage 与媒体库，小鱼没有企微通道
- `skill-workbuddy-html` —— 依赖 DataStore 云后端（托管 Pages 数据），小鱼本地无此后端
- `skill-workbuddy-local-office-edit` —— 依赖 WorkBuddy 本地 editor_sdk 服务（defuddle/insert 等），小鱼无此服务进程
- `tencent-docs` —— 依赖腾讯文档连接器 OAuth 授权，小鱼独立端没有该连接器
- `tencent-saas-docs` —— 依赖腾讯文档企业版连接器 OAuth，小鱼没有
- `library-office-edit` —— 依赖腾讯文档连接器做在线编辑，小鱼没有
- `weixinpay` —— 微信支付通道整套（MCP + 商户链路：pay/register/feedback 三子技能），小鱼桌面端没有商户入驻
- `ima-skills` —— 依赖 ima 账号 + ima-mcp 连接器授权，小鱼没有该连接器
- `ima-mcp` —— ima 知识库连接器授权，小鱼没有

（`weixinpay` 一份含 pay/register/feedback 三个子技能，整体计一份卡点。）
