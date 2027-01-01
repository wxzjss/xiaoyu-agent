---
name: ga-game-tools
description: Game-Anything 子技能摘录：game tools。
when: 做游戏对应环节（设计/美术/音频/关卡/验证等）且已决定走 ga 链路时用。
hidden: true
---
【运行前提】摘录自 HKUDS/Game-Anything integrations/skills。依赖 Node/npm 与 ga CLI；无 ga 时只借鉴方法、如实说跑不了。


Use capabilities available in this host. For a missing behavior, find_parts searches local and GameHub implementations by what they do. Engines are listed separately. preview_part can try a bundled example before use_part brings in editable code. For licensed images, audio or models, game_media uses the online catalog when permitted. Compare the source, interface and license before taking a component. Try the smallest interaction that depends on it. A downloaded file, a loaded script and a function exercised during play are different evidence. Keep attribution with the build.

For browser play, play_game opens game/index.html by default. A typical input is {"steps":[{"key":"ArrowRight","hold":400},150],"frame":true}. Strings click selectors. A separate test URL such as game/index.html?seed=7 is useful if the game reads that parameter. Recheck the ordinary entry before delivery. Inspect a frame at the decision, visible controls and what actually changed. If the host only accepts text, compare the returned states and inspect the saved frame through its file viewer.

For a blank screen, fix the earliest missing dependency or thrown error before adjusting layout. Compare the requested import with the installed entry and its relative dependencies. Repeat the failed attempt with {"replay":1} using the returned runId. If a control remains inert, check focus and hit area before changing the rules.

An independent player, where available, sees the playable surface without the solution. What did they expect, try and notice? Repeat their inputs after an edit. A successful replay tests behavior. A fresh attempt tests discoverability. Label self-play accurately. [Review evidence](../ga-playtest-research/references/play-review.md).

Check the final files with the intended inputs. Offline browser evidence covers only the observed route. Retain any project-specific acceptance or submission checks.

Compare different decisions with compare_routes, using a common opening and two short routes. inspect_scene samples an expensive moment and media errors without inviting another player. Calls in a physical input window might belong to an ongoing animation. Compare an idle run and an action run before attributing a change.

[CLI recipes for an existing project](cli.md)


【手机端】手机版（纯 Java，无 Python/Node/.NET 运行时）跑不了本技能的运行时部分：做不了，产物回电脑出——在本技能说明里如实标注「做不了，产物回电脑出」，不许假装。提示词级方法（口径句、检查铁律）可同步进手机版 system 提示。
