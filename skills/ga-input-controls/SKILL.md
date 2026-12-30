---
name: ga-input-controls
description: Game-Anything 子技能摘录：input controls。
when: 做游戏对应环节（设计/美术/音频/关卡/验证等）且已决定走 ga 链路时用。
hidden: true
---
【运行前提】摘录自 HKUDS/Game-Anything integrations/skills。依赖 Node/npm 与 ga CLI；无 ga 时只借鉴方法、如实说跑不了。


For a HUD, inventory, skill tree or gamepad menu, inspect
`ga project capabilities --all --brief "<request>" --json`. Follow the
[runtime guide](../../../harness/cli/lib/project/production/SERVICES.md)
to compose a fresh kit and exercise the selected modules. Keep server data
out of game/. Report local, simulated and device results separately.

# Track ownership through release

Distinguish a new press from a hold and a release. Retain a brief tap between simulation ticks. Consume a buffered action once and test the last permitted tick, one tick later and just after pause. A key held while closing a menu can accidentally confirm the first choice in play.

Map client coordinates through the current canvas rectangle into the backing buffer, then invert the camera transform. Test corners after resize and zoom. Capture a drag by pointer ID. On cancellation, blur or capture loss, clear the gesture without committing a drop. Release held directions on focus loss.

Try alternating keyboard and touch. Both should reach the same rule transition. One tap producing a pointer action and a synthetic click can charge twice. Count commits, including when UI overlaps the play surface.

[Drag ownership through cancellation](references/implementation.md)

[A hit feels late or a cast seems to disappear](references/response.md)

[Controls and mobile play](workflow.md)


【手机端】手机版（纯 Java，无 Python/Node/.NET 运行时）跑不了本技能的运行时部分：做不了，产物回电脑出——在本技能说明里如实标注「做不了，产物回电脑出」，不许假装。提示词级方法（口径句、检查铁律）可同步进手机版 system 提示。
