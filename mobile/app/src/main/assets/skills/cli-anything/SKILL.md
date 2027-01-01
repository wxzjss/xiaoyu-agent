---
name: cli-anything
description: CLI-Anything 说明：把桌面应用生成可调用 CLI 的 hub/harness 七阶段方法（桌面 Python 前提）。
when: 要把某个桌面软件桥接成命令行工具、或生成它的 Agent 技能时用。
hidden: true
priority: 按需
---
【运行前提】本技能依赖 Python 与 CLI-Anything 的 cli-hub 生成器/harness（HKUDS/CLI-Anything，Apache-2.0）。无 Python 或未装 hub 时如实说「做不了」。本机 src/skills.mjs 已能解析其生成的 SKILL.md 的 YAML 折叠块，本技能补的是「生成器」这一半：把桌面应用桥接成可被 Agent 调用的 CLI。

## 七阶段

1. 探查应用接口（脚本/插件/无头模式）→ 2. 设计命令面（动词-名词）→ 3. 写 harness（参数校验、结构化输出）→ 4. 加 REPL 皮肤 → 5. 写技能说明（SKILL.md）→ 6. 验证真跑（真命令真输出）→ 7. 发布（版本、许可证、回滚）。

细节全文在 references/full.md（上游 HARNESS.md，续读指路见顶层正文尾）。

【手机端】手机版（纯 Java，无 Python/Node/.NET 运行时）跑不了本技能的运行时部分：做不了，产物回电脑出——在本技能说明里如实标注「做不了，产物回电脑出」，不许假装。提示词级方法（口径句、检查铁律）可同步进手机版 system 提示。
