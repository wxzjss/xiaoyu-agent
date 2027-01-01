---
name: ga-npc-behavior
description: Game-Anything 子技能摘录：npc behavior。
when: 做游戏对应环节（设计/美术/音频/关卡/验证等）且已决定走 ga 链路时用。
hidden: true
---
【运行前提】摘录自 HKUDS/Game-Anything integrations/skills。依赖 Node/npm 与 ga CLI；无 ga 时只借鉴方法、如实说跑不了。


# Make intent observable

Track sensed information, memory lifetime, goal and current commitment separately. When a guard loses sight, remember a location for a bounded interval. Change the hidden player's path while preserving the guard's observations and random state. A different next turn may reveal accidental omniscience.

For two workers heading to one station, distinguish intent from a claim. Show the glance or gesture that precedes a commitment. Resolve simultaneous claims once. Release on cancellation, timeout or loss of access. A short commitment window can prevent oscillation when scores are nearly tied.

Block the route after intent is visible. Watch for a legible change of plan and check the abandoned resource can be claimed again. If surprise is intended, preserve a cue the player can recognize on a later encounter.

[The enemy seems to cheat or forces a single response](references/counterplay.md)

## Further reading

[characters](references/characters.md)

[Perception, hysteresis and blocked plans](references/implementation.md)

[NPCs and opponents](workflow.md)


【手机端】手机版（纯 Java，无 Python/Node/.NET 运行时）跑不了本技能的运行时部分：做不了，产物回电脑出——在本技能说明里如实标注「做不了，产物回电脑出」，不许假装。提示词级方法（口径句、检查铁律）可同步进手机版 system 提示。
