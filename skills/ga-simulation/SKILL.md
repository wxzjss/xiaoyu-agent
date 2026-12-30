---
name: ga-simulation
description: Game-Anything 子技能摘录：simulation。
when: 做游戏对应环节（设计/美术/音频/关卡/验证等）且已决定走 ga 链路时用。
hidden: true
---
【运行前提】摘录自 HKUDS/Game-Anything integrations/skills。依赖 Node/npm 与 ga CLI；无 ga 时只借鉴方法、如实说跑不了。


# Make a player action propagate

Start with the decision. Does cutting a sail change which side catches the wind? Can a driver keep both axles loaded through a dip? Prototype the changed outcome before choosing a solver.

Use `find_parts` for the missing behavior. Preview a candidate with `preview_part` and its `tryPreview`. Try the same action twice at different settings. After `use_part`, open the returned HTML example locally and edit the supplied source inside the game. Keep one time base and one renderer. Compare the unassisted route, then review a fresh player's choices if authorized.

| Search | Part and first interaction | Connect the result to a rule |
| --- | --- | --- |
| 布料撕裂 | `silk-lab` · drag across the silk or press Slash, then vary gust and break strain | Update vertex positions and indices when links tear. In a sail race compute intact triangle area for propulsion. In a platformer count supports left above the opening. |
| 流体涡旋 | `vortex-ink` · inject dye by dragging, reverse circulation, then move the barrier | Measure dye entering a receiver over multiple ticks. For stealth use local concentration for sight range. Keep pressure iterations constant when comparing routes. |
| 独立悬挂 | `rally-rig` · launch, then brake at the crest with two grip values | Evaluate wheel loads on touchdown in a rally or protect cargo by penalizing abrupt suspension movements. The terrain callback takes metres, with Y up. |
| 多足越障 | `ridge-walker` · click the far slope and change stride lift | Draw the six chains from returned hip, knee and ankle points. Count planted supports for a survey shot or anchor a mining drill while stationary. This height field uses Y down. |
| 桁架爆破 | `fault-frame` · click a brace or drop foundations, then vary wind or roof load | Monitor intact supports for a rescue route or use remaining roof height for a demolition target. Wait for secondary failures before scoring. |

For a deterministic comparison, supply the same time increments and replay the same intervention. Check the simulation state as well as the pixels. Keep late frames bounded. If joints extend, inspect reachable distances before changing the art. If fluid leaks, inspect obstacle faces and pressure residuals. If a tower falls untouched, check load and timestep before lowering the failure threshold. In Chromium, compare frame times on the same device with controls active. The examples illustrate game mechanics and carry no structural, vehicle or physical safety rating.


【手机端】手机版（纯 Java，无 Python/Node/.NET 运行时）跑不了本技能的运行时部分：做不了，产物回电脑出——在本技能说明里如实标注「做不了，产物回电脑出」，不许假装。提示词级方法（口径句、检查铁律）可同步进手机版 system 提示。
