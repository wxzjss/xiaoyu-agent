---
name: hyperframes
description: Hyperframes 说明包：HTML 代码动效渲染 MP4（Puppeteer Chrome + ffmpeg 前提），与 VideoGen 互补。
when: 要把网页/代码动效渲染成视频，或做带字幕/叠加层的成片时用。
hidden: true
---
【运行前提】本技能依赖 Puppeteer Chrome 与 ffmpeg（Windows 上建议先确认二者在 PATH；缺失时如实说「做不了，产物回电脑出」，不要假装渲染成功）。本技能为 heygen-com/hyperframes 的说明包：9 个技能面里，源码未取证的逐项标注「未取证」，不许编造其内部实现。它与内置 VideoGen 互补不替代——VideoGen 是文生视频，hyperframes 是 HTML 代码动效渲染成 MP4。

## CLI 速查

- init：建项目
- preview：本地预览（独立进程起服务看效果）
- render：渲染成 MP4
- skills update：装单个社区技能

## 技能面（README 取证）

- `hyperframes`（主技能：社交视频（动感字幕+叠加层+配乐））
- `style-sampling`（README 有入口行，内部实现未取证）
- `reverse-any-video`（README 有入口行，内部实现未取证）
- `slideshow`（README 有入口行，内部实现未取证）
- `figma`（README 有入口行，内部实现未取证）
- `remotion-to-hyperframes`（README 有入口行，内部实现未取证）

未取证项（源码 tarball 未拉到，逐项如实登记）：各技能内部步骤、catalog blocks 数据结构、社区技能清单。需要时回电脑按官方文档补取证，不许凭标题编细节。

【手机端】手机版（纯 Java，无 Python/Node/.NET 运行时）跑不了本技能的运行时部分：做不了，产物回电脑出——在本技能说明里如实标注「做不了，产物回电脑出」，不许假装。提示词级方法（口径句、检查铁律）可同步进手机版 system 提示。
