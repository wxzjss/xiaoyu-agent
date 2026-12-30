---
name: graphify
description: Graphify 说明：tree-sitter AST 建图三遍管线（抽取→去重→社区发现），桌面 Python+LLM key 前提。
when: 要对代码仓建结构图谱、找 god nodes/社区/影响面时用。
hidden: true
---
【运行前提】本技能依赖桌面 Python 与 LLM key（Graphify-Labs/graphify）。无 Python 或无 key 时如实说「做不了」。版本口径：以 release v0.9.138 为准；tags 里的 v1.0.0 存疑（未取证其发布性质），技能里标注存疑，不许当已发布版本引用。

## 三遍管线

1. 抽取：tree-sitter 解析 AST，抽实体与关系（EXTRACTED=源码直证、INFERRED=推断，标注分开）
2. 去重合并：同名实体归一、边去重
3. 社区发现：按连通性分社区，找 god nodes（枢纽节点）与跨社区边

产出可查询图谱供影响分析（改这个符号牵连谁）。

【手机端】手机版（纯 Java，无 Python/Node/.NET 运行时）跑不了本技能的运行时部分：做不了，产物回电脑出——在本技能说明里如实标注「做不了，产物回电脑出」，不许假装。提示词级方法（口径句、检查铁律）可同步进手机版 system 提示。
