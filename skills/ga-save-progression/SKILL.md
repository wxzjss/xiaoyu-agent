---
name: ga-save-progression
description: Game-Anything 子技能摘录：save progression。
when: 做游戏对应环节（设计/美术/音频/关卡/验证等）且已决定走 ga 链路时用。
hidden: true
---
【运行前提】摘录自 HKUDS/Game-Anything integrations/skills。依赖 Node/npm 与 ga CLI；无 ga 时只借鉴方法、如实说跑不了。


# Restore the choice, including its costs

Separate episode state from campaign grants and preferences. Save at a committed boundary with the random state, pending effects, timers and schema version. Give durable grants a stable identity. Reloading on either side of an award must not duplicate it.

Compare playing straight through with resuming just before a choice. Give both the same next input and compare available options and results. Reset held input on resume. Check pause time and clocks across a background tab.

Test missing storage, interrupted writes, old data and an unknown future version. Keep the recoverable copy until migration succeeds. A failed local save should be visible without destroying the current run.

[A resumable reward transaction](references/implementation.md)

[Saves and progression](workflow.md)


【手机端】手机版（纯 Java，无 Python/Node/.NET 运行时）跑不了本技能的运行时部分：做不了，产物回电脑出——在本技能说明里如实标注「做不了，产物回电脑出」，不许假装。提示词级方法（口径句、检查铁律）可同步进手机版 system 提示。
