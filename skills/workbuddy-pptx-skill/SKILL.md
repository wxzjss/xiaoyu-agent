---
name: workbuddy-pptx-skill
description: 创建、理解与编辑专业的 PowerPoint 演示文稿。适用于根据主题、大纲、文档、数据或参考材料生成完整 .pptx；读懂已有 PPT 并回答关于它的问题（某
hidden: true
source: workbuddy-merge
---

# WorkBuddy PPT 演示文稿 

## 任务路由

| 任务类型 | 执行路径 |
|---| --- |
| 创建、生成PPT（含基于上传材料） | 阅读 [create-from-scratch](create-from-scratch.md) |
| 基于已有 PPTX 模板生成（只用于从零生成新稿，禁止用于 PPT 编辑） | 阅读 [template-reuse](template-reuse.md) |
| 理解已有 PPT / 纯只读问答（不修改原稿） | 阅读 [understand](understand.md) |
| 编辑已有 PPTX（含生成后改稿、需先通读全稿的改稿；勿先走 `understand`） | 阅读 [edit-existing](edit-existing.md) |

---

## 截图禁令（最高优先级，覆盖所有场景）

**禁止截图。禁止使用任何工具、任何方式生成或获取 PPT 页面图片，再用图片判断 PPT 的问题或效果。**

这条规则优先于所有分支文件、工具文档和流程步骤。创建、模板复用、理解、改稿、交付前自检都适用，原有涉及到的需要看图的步骤全部改为根据已有信息直接判定，不允许截图、读图，没有例外；不要因为“只截一页”“只是快速看一眼”“用户没明说不行”而破例。

### 禁止的行为

以下方式**全部禁止**，不是建议，必须执行：

- 用 **LibreOffice / soffice**（含 headless 模式）把 pptx 转 PDF、PNG 或任何图片。
- 用 **PowerPoint、Keynote、WPS、Google Slides、腾讯文档**等办公软件或在线服务导出图片、PDF 再转图，或调用其 COM / AppleScript / 插件接口截图。
- 调用 **slidep screenshot、template-reuse shots / overview、slide 渲染 SDK、无头浏览器（Playwright、Puppeteer、Selenium）、HTML 转图、ffmpeg、ImageMagick、macOS `screencapture`** 等任何渲染或截屏能力。
- 用宿主预览面板、文件缩略图、系统快速预览（Quick Look）、PDF 阅读器或图片查看器打开成品后截屏、录屏、导出图。
- 读取流程或工具已经生成的截图、缩略图、overview 拼图，包括 `source-view/`、`shots/`、`overview/` 里的 PNG。**产物存在也不代表可以看。**
- 为了核对效果而生成临时图片文件，即使看完就删。

### 禁止的原因

当前模型倾向于主动看图，但对 PPT 截图的使用判断力不足，非常容易出现不必要的截图检查和产生幻觉式返工，导致Agent任务耗时严重恶化，代价与产出完成不成正比，所以严格禁止该行为，优先高效交付用户，避免反复截图修正。
