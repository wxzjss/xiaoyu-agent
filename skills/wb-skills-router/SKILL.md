---
name: wb-skills-router
description: WorkBuddy 融合技能总带路：写作、代码、办公、搜索、媒体、游戏、建模等九十多份技能的分类与直读名。做事前先按分类翻，use_skill 按名直读正文。
when: 任务可能命中某份融合技能时先读我确认用哪份；不要因为索引没列就说没有这些技能。
---

# WorkBuddy 融合技能带路

这里收着从 WorkBuddy 融合进来的 117 份手艺（frontmatter 带 hidden:true，不进每轮索引）。
全部真实存在，按下面分类用 `use_skill name=<slug>` 直读正文。先看顶部【运行前提】再动手，缺依赖先自检、缺了就如实说，不要假装跑通。
超长技能正文被拆：references/full.md 里是全文，顶层只是前段——需要时用 read_file 续读它。

## 写作味与表达

- `caveman`
- `de-ai-flavor`
- `deai-promax`
- `humanizer`
- `human-writing`
- `write`
- `story-engine-for-creator`
- `knowledge-card`
- `i-have-adhd`

## 代码与调试

- `code-surgeon`
- `code-review-and-quality`
- `systematic-debugging`
- `deep-thinking`
- `dev-expert`
- `dev-god`
- `karpathy-guidelines`
- `frontend-design`
- `impeccable`
- `web-design-engineer`

## 办公文档与表格

- `docx-toolkit`
- `pdf-toolkit`
- `pdf-image-text-extractor`
- `ppt-toolkit`
- `ppt-master`
- `workbuddy-docx-skill`
- `workbuddy-pptx-skill`
- `xmind-skill`

> 本组未融合到的名：workbuddy-sheetagent-skill、workbuddy-pdf-skill

## 搜索与网页

- `multi-search-engine`
- `web-search`
- `web-access`
- `workbuddy-browser-use`
- `tavily-search`
- `reverse-engineer-anything`

> 本组未融合到的名：browser-skills

## 多媒体生成

- `buddy-image-processing`
- `buddy-multimodal-generation`
- `ai97-media`
- `libtv-blender-live-action`
- `libtv-to-treatment`
- `music-driven-product-ad`

## 游戏开发（Godot 全套）

- `godot-dev`
- `godot-debug`
- `godot-deploy`
- `godot-new`
- `godot-core`
- `game-development-pro`
- `gameplay-design`
- `interaction-design`
- `level-design`
- `numerical-design`
- `game-planning`
- `project-scaffold`
- `build-pipeline`
- `asset-generator`
- `code-generator`
- `config-generator`
- `animation-system`
- `audio-system`
- `camera-system`
- `input-system`
- `player-system`
- `save-system`
- `ui-system`
- `external-api`
- `file-manager`

## 建模与三维辅助

- `blender-assistant-v2`
- `dalan-ld-blender`

## 流程与自省

- `preflight`
- `preflight-no-false-start`
- `delivery-no-pseudoblock`
- `session-continuity`
- `self-improving-agent`
- `skill-creator`
- `find-skills`
- `skills-security-check`
- `workbuddy-computer-use`
- `agent-proposal-pdf`

## 地图与合规

- `geo-map-compliance-guard`

## 演示与小程序

- `modern-web-app`
- `agent-browser`
- `ui-ux-pro-max`
- `lucide-icons`
- `workbuddy-office-routing`

> 本组未融合到的名：skill-mini-program-development

## 财经与连接器类

- `finance-skill`
- `github`
- `tmeet-skill`
- `wecom-unified`

## 垂直与专项

- `goutoujunshi`
- `grill-me`
- `grilling`
- `wechat-article-search`

## 硬卡点（不在技能库里，别假装会用）

这 18 份依赖 WorkBuddy 云服务/连接器账号，小鱼独立运行跑不了，名单与卡点写在同目录技能库的 `_wb-blocked.md` 里。

## 用法提醒

- 先按分类选最贴的一份，`use_skill` 读正文再干活；别凭名字猜做法。
- 技能里提到的 WorkBuddy 专属工具名如果小鱼没有对应物，先跑【运行前提】自检，缺了就说明并走小鱼自己的等价工具（如 read_file/run_command/联网搜索），不要编造调用结果。
- 找不到贴切的就别硬套，回头用小鱼已有技能（debug-first/unstick/blender-director 等）。
