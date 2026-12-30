---
name: ga-performance
description: Game-Anything 子技能摘录：performance。
when: 做游戏对应环节（设计/美术/音频/关卡/验证等）且已决定走 ga 链路时用。
hidden: true
---
【运行前提】摘录自 HKUDS/Game-Anything integrations/skills。依赖 Node/npm 与 ga CLI；无 ga 时只借鉴方法、如实说跑不了。


# Isolate the expensive moment

Time first visible scene and first accepted action separately. An animated loader can mask an unresponsive start. Record a crowded sequence and a second traversal. A stall only on first contact suggests compilation, decoding or lazy construction. Growing cost on every retry suggests leaked resources.

At 60 Hz a frame has roughly 16.7 ms. Inspect slow frames as well as the mean. Change one cost at a time. Reduce render scale while holding simulation constant to probe pixel load. Freeze nonessential updates while keeping the same picture to probe CPU work. Check object, texture, listener and audio voice counts after repeated restarts.

Replay the same difficult input after optimizing. Lowering particle density is often harmless until those particles are the only warning.

## When the HUD responds but the scene disappears

Compare the first frame with a moving view several frames later. If a reused offscreen target loses geometry after a fullscreen pass, inspect WebGL’s `DEPTH_WRITEMASK` immediately before clearing depth. A pass that leaves `depthMask(false)` can prevent the next clear from replacing old depth. Restore depth writes before clearing that target and replay the movement. If the mask was already enabled, inspect the active framebuffer, clipping planes and face culling before changing the art.

## Further reading

[recipes](references/recipes.md)

[Smooth browser play](workflow.md)


【手机端】手机版（纯 Java，无 Python/Node/.NET 运行时）跑不了本技能的运行时部分：做不了，产物回电脑出——在本技能说明里如实标注「做不了，产物回电脑出」，不许假装。提示词级方法（口径句、检查铁律）可同步进手机版 system 提示。
