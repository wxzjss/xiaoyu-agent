---
name: ga-physics-tuning
description: Game-Anything 子技能摘录：physics tuning。
when: 做游戏对应环节（设计/美术/音频/关卡/验证等）且已决定走 ga 链路时用。
hidden: true
---
【运行前提】摘录自 HKUDS/Game-Anything integrations/skills。依赖 Node/npm 与 ga CLI；无 ga 时只借鉴方法、如实说跑不了。


# Measure the maneuver

Draw the actual contact shape and the thinnest obstacle. At 12 units/s and 60 ticks/s a point crosses 0.2 units per tick. A thinner barrier can be skipped. Use a sweep for fast motion or substeps sized for relative travel. Enlarging every collider makes grazing feel unfair. Resolve the earliest hit and check the remaining motion at corners.

From rest on a flat approach, ideal braking distance is speed squared divided by twice the deceleration magnitude. Add distance traveled during input latency. Compare that sum with the visible warning distance. An impossible stop can look like sluggish steering.

Use fixed simulation steps and interpolate the picture. Compare identical timed presses at 30, 60 and 120 renders/s. Probe the last legal launch tick and first illegal one. Distinguish a missed input window from a trajectory that cannot reach the target. [Jump and timing examples](references/tuning.md).

## Further reading

[tuning](references/tuning.md)

[Physics tuning](workflow.md)


【手机端】手机版（纯 Java，无 Python/Node/.NET 运行时）跑不了本技能的运行时部分：做不了，产物回电脑出——在本技能说明里如实标注「做不了，产物回电脑出」，不许假装。提示词级方法（口径句、检查铁律）可同步进手机版 system 提示。
