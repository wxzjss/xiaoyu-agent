---
name: ga-ux-flow
description: Game-Anything 子技能摘录：ux flow。
when: 做游戏对应环节（设计/美术/音频/关卡/验证等）且已决定走 ga 链路时用。
hidden: true
---
【运行前提】摘录自 HKUDS/Game-Anything integrations/skills。依赖 Node/npm 与 ga CLI；无 ga 时只借鉴方法、如实说跑不了。


# Follow one attempt

Trace the distance between deciding and acting. Can a first-time player see the target, tell which control moves it, and recognize the result before looking away? Try the screen with instructions covered. If two objects compete, reveal the later affordance at the moment it becomes useful. Hide redundant decoration before shrinking the only legible cue.

A paused game should return to the same intent. Test keyboard focus, held input, audio and one mistaken back action. Compare a retry from failure with a cold start. Repeating a solved introduction can hide whether the player learned anything from the failure.

## Further reading

[hud ui](references/hud-ui.md) · [onboarding](references/onboarding.md) · [player flow](references/player-flow.md)

[UX flow, onboarding, HUD and feel](workflow.md)


【手机端】手机版（纯 Java，无 Python/Node/.NET 运行时）跑不了本技能的运行时部分：做不了，产物回电脑出——在本技能说明里如实标注「做不了，产物回电脑出」，不许假装。提示词级方法（口径句、检查铁律）可同步进手机版 system 提示。
