---
name: ga-camera-feel
description: Game-Anything 子技能摘录：camera feel。
when: 做游戏对应环节（设计/美术/音频/关卡/验证等）且已决定走 ga 链路时用。
hidden: true
---
【运行前提】摘录自 HKUDS/Game-Anything integrations/skills。依赖 Node/npm 与 ga CLI；无 ga 时只借鉴方法、如实说跑不了。


# Budget the view in seconds

Measure the useful space ahead after reserving UI and touch controls. A turn visible 18 m ahead at 15 m/s gives 1.2 s to read and act. Subtract braking or steering time. If the sign disappears behind scenery for half that interval, increasing contrast alone will do little.

Start with the frame steady. For a follower, keep a small neutral area and anticipate the useful direction. Smooth by elapsed time with a blend of 1 − exp(−dt / τ). A longer τ delays a reversal. Cut on teleport, clamp against the viewport extent at the current zoom and test backing into a wall.

Compare the same approach at low and high render rates. Pause on the last safe input. Check the target stays visible during impact and in reduced motion. [Composition](references/visual.md).

For a browser camera, check the [3D scene scale and renderer](../ga-threejs/SKILL.md) before compensating with a wider lens.

## Further reading

[Test a moving frame during aiming](../ga-assets/references/source-fit.md#framing)

[visual](references/visual.md)

[Follow and exposure implementation](../ga-animation/workflow.md#source-examples) includes focus blending and bounded shake.

[Camera and game feel](workflow.md)


【手机端】手机版（纯 Java，无 Python/Node/.NET 运行时）跑不了本技能的运行时部分：做不了，产物回电脑出——在本技能说明里如实标注「做不了，产物回电脑出」，不许假装。提示词级方法（口径句、检查铁律）可同步进手机版 system 提示。
