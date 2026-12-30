---
name: ga-workshop
description: Game-Anything 子技能摘录：workshop。
when: 做游戏对应环节（设计/美术/音频/关卡/验证等）且已决定走 ga 链路时用。
hidden: true
---
【运行前提】摘录自 HKUDS/Game-Anything integrations/skills。依赖 Node/npm 与 ga CLI；无 ga 时只借鉴方法、如实说跑不了。


For recipes, NPCs, backend saves, LiveOps or collaboration, check the
[shared creation workflow](../../../harness/capabilities/README.md#workshop-tools-in-a-creation-round).
Use the current creationKit or run `ga project compose --dir PROJECT --brief "<request>" --out FRESH --json`
for an existing game. Inspect defaults and replace sample settings. When the
project is trusted and NPCs are requested, exercise the controller with
`--trusted-package` on a fresh compose or the next creation turn. Check both
replay and gameplay outcome. Only use `--informed` for a separately reviewed
advisor. Keep simulation data separate from live accounts and events.

Choose the smallest relevant tool. Start with `ga knowledge find` or a JSON filter on type, stage, constraint and fault. Read the returned sources and acceptance conditions. Save a selected id as JSON and run `ga knowledge recipe --input request.json --out recipe.json`. Check template compatibility before using the suggested command. Preserve authored files and original inputs.

Use the installed harness at harness/cli/lib/workshop for the README, SDK modules and examples. Each command has --help. Keep local state outside the game in a private directory. Prefer a new output file for each attempt.

- In a game checkout use `ga knowledge find --dir PROJECT` and pass that directory again for recipe generation. Edit the resulting tree and story beats. A generic controller checks integration and may lose. Compare actual verifier metrics under the same seed.
- Review the game before `ga npc play --dir PROJECT --trusted-package --input recipe.json --out session.json`. Only add `--informed` after separately reviewing the declared agents/informed.mjs or agents/warden.mjs, which runs with host permissions. Replay the session with the same project and trust flag. Pass the recording directly to LiveOps ingest and report as simulation.
- For a policy comparison keep split, seed, difficulty and scenario fixed. Compare a probe or original controller against one edited setting with `ga npc compare --dir PROJECT --trusted-package --packet CONTROL --input CANDIDATE` on recorded environment runs. Check the first differing choice, failures and gameplay metrics. Report reuse of project policies.
- For a browser profile use the full harness with local Chromium and omit --informed. Replay a completed record. Distinguish a completed exploration loop, feedback-driven retries and a verified game win.
- Use ga-npc-behavior for design, then `ga npc run` and `ga npc replay` with a saved trace. Test a blocked goal and save/resume before accepting a narrative change.
- Use `ga liveops ingest` and `report` with pseudonymous events and an explicit origin. Preserve time zone, cutoff and cohort denominators. Preview and review a calendar change before apply or rollback.
- Use `ga backend serve` on loopback or attach trusted ga-online rules with the SDK. Never put passwords or bearer tokens in artifacts. Verify with two clients, a stale revision and a retry after restart.
- For game packages start with `ga collab manifest --dir PROJECT` and review dependencies. For team changes capture `ga collab snapshot` before editing. Use send, check, apply, then build. Read conflicts before writing. Prefer a new handoff over overwriting a manual edit. Undo only local writes.
- Run examples/combine.mjs with a new private directory for a combined simulation. Report real artifacts, failed checks and simulator limits separately.


【手机端】手机版（纯 Java，无 Python/Node/.NET 运行时）跑不了本技能的运行时部分：做不了，产物回电脑出——在本技能说明里如实标注「做不了，产物回电脑出」，不许假装。提示词级方法（口径句、检查铁律）可同步进手机版 system 提示。
