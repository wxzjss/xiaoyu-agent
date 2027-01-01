---
name: ga-environment
description: Game-Anything 子技能摘录：environment。
when: 做游戏对应环节（设计/美术/音频/关卡/验证等）且已决定走 ga 链路时用。
hidden: true
---
【运行前提】摘录自 HKUDS/Game-Anything integrations/skills。依赖 Node/npm 与 ga CLI；无 ga 时只借鉴方法、如实说跑不了。


# Game environments

Define the observations the player could obtain and the actions the rules accept. Reproduce a short trace in the browser and headless environment. Check terminal state and reset before training.

[Game environments](workflow.md)

## Local task authoring

Run `ga environment init DIR` in a new directory for a rules-only courier, or on a copy of a game with ga.json, LICENSE and shared game/ga-kernel.js and game/rules.js. Existing sorter, traffic and the rival market scenario have recorded input recipes. For other games fill cases.json with success, failure and truncated action arrays plus one illegal input. For simultaneous turns use {"moves":{"left":"wait","right":"wait"}}. Set the scenario, difficulty and action units in task.json. Match the participating seats. The local host is trusted with all seats. Each player must receive only its projected observation.

Use `ga environment init DIR native` for the Godot harbor. Set GA_GODOT to the executable. For a different trusted Godot scene supply native.json, driver.gd and LICENSE in the project copy. List flat project filenames, privateAssets, actions, goal, maxSteps, units and id. The headless SceneTree driver reads reset or one action per line, runs fixed 60 Hz physics, then prints TASK followed by JSON containing x, y, z in metres and event playing, won or lost. Use the generated driver as the editable reference. Private files stay out of the pack. Bind matching files with GA_SCENE_ROOT. Never run unreviewed scene code.

After changing code or the native manifest run `ga environment refresh DIR 2.0.0` with a new major version. Recheck the generated defaults and cases. Use `ga environment check DIR` then `ga environment pack DIR NEW_DIR`. Verify independently with `node NEW_DIR/run.mjs replay`, `node NEW_DIR/verify.mjs` and `python3 NEW_DIR/verify.py`. This exercises actual transitions and reset budgets. For interactive local clients use `ga environment serve DIR` over the existing JSON Lines protocol. Keep hidden evaluation inputs separate. A rules replay cannot certify a browser build.


【手机端】手机版（纯 Java，无 Python/Node/.NET 运行时）跑不了本技能的运行时部分：做不了，产物回电脑出——在本技能说明里如实标注「做不了，产物回电脑出」，不许假装。提示词级方法（口径句、检查铁律）可同步进手机版 system 提示。
