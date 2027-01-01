---
name: ga-build
description: Game-Anything 子技能摘录：build。
when: 做游戏对应环节（设计/美术/音频/关卡/验证等）且已决定走 ga 链路时用。
hidden: true
---
【运行前提】摘录自 HKUDS/Game-Anything integrations/skills。依赖 Node/npm 与 ga CLI；无 ga 时只借鉴方法、如实说跑不了。


For console controls, persistence and package preflight, inspect
`ga project capabilities --all --brief "<request>" --json`. Follow the
[runtime guide](../../../harness/cli/lib/project/production/SERVICES.md)
to compose a fresh kit and exercise the selected modules. Keep server data
out of game/. Report local, simulated and device results separately.

# Build

Start with a playable transition in the chosen engine. Route player input and simulation through the same state change. Check reset, the visible result and the requested export before expanding the scene.

[Build](workflow.md)


【手机端】手机版（纯 Java，无 Python/Node/.NET 运行时）跑不了本技能的运行时部分：做不了，产物回电脑出——在本技能说明里如实标注「做不了，产物回电脑出」，不许假装。提示词级方法（口径句、检查铁律）可同步进手机版 system 提示。
