---
name: openui-increment
description: OpenUI 增量两点：HTML→React/Svelte 转换步骤 + 实时预览独立 Python 进程（:7878）。
when: 已生成 HTML 界面要转 React/Svelte，或要起实时预览服务时用。
hidden: true
priority: 按需
---
【运行前提】本技能只补 openui 的两点增量（wandb/openui，Apache-2.0），不装本体。涉及实时预览服务时需独立 Python 进程；无 Python 时该步做不了、产物回电脑出。盘上已有 UI 生成技能（frontend-design/impeccable/web-design-engineer）覆盖生成面，本技能不重复。

## 增量一：HTML→React/Svelte 转换

1. 先把静态 HTML 按组件边界拆分（每块一个组件，状态外提）
2. 样式类映射到目标框架惯用法（React: className + 组件拆分；Svelte: 单文件组件三段式）
3. 事件与状态绑定逐个接线，转换后必须真跑一遍（构建/预览无报错才算完）

## 增量二：实时预览服务

- 起法：独立 Python 进程起预览服务（不塞进主进程），端口约定 :7878
- 流程：边描述边渲染、实时看效果再迭代；服务没起来时如实说，不要假装已预览

参考真源：_tmp/gh18/openui/wandb-openui-42d7ab4/README.md（describe UI→live rendered→convert HTML to React/Svelte）。

【手机端】手机版（纯 Java，无 Python/Node/.NET 运行时）跑不了本技能的运行时部分：做不了，产物回电脑出——在本技能说明里如实标注「做不了，产物回电脑出」，不许假装。提示词级方法（口径句、检查铁律）可同步进手机版 system 提示。
