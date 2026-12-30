---
name: ga-start
description: Game-Anything 子技能摘录：start。
when: 做游戏对应环节（设计/美术/音频/关卡/验证等）且已决定走 ga 链路时用。
hidden: true
---
【运行前提】摘录自 HKUDS/Game-Anything integrations/skills。依赖 Node/npm 与 ga CLI；无 ga 时只借鉴方法、如实说跑不了。


For a requested [WebGL2 effect](../../../harness/capabilities/README.md#webgl2-effects),
use the effects builder. Match the brief to creation.choices under effects
or pass its exact folio ID. For existing Web games preview and apply the
managed binding yourself when the entry is safe. Check the actual overlay,
game input and frame cost. Keep the MIT notice and avoid double mounting.

For recipes, NPCs, backend saves, LiveOps or collaboration, check the
[shared creation workflow](../../../harness/capabilities/README.md#workshop-tools-in-a-creation-round).
Use the current creationKit or run `ga project compose --dir PROJECT --brief "<request>" --out FRESH --json`
for an existing game. Inspect defaults and replace sample settings. When the
project is trusted and NPCs are requested, exercise the controller with
`--trusted-package` on a fresh compose or the next creation turn. Check both
replay and gameplay outcome. Only use `--informed` for a separately reviewed
advisor. Keep simulation data separate from live accounts and events.

For new or existing Godot 4, Unity or Unreal projects, once gameplay code
exists, preview `ga project bind <engine-root> --brief "<requested changes>" --preview --json`.
Inspect candidates against the active scene and owner, then select --source
yourself and preview again with any --input tuning JSON. Apply the same
arguments without --preview and with --expect <revision> from that preview.
Check unmatched tools. Exercise the ordinary entry and report engine evidence
separately from source edits. Never wire the adapter from a test. Undo before
switching scripts. See [native binding](../../../harness/capabilities/README.md#native-game-scripts).

For Web gameplay changes, read creationKit.callbacks on start and next.
When ready, run `ga project bind <dir> --json` yourself. New adoptions link
automatically. For another public game object use --api with its global name.
For private Web engines, preview `ga project bind <dir> --preview --json`.
Read callbacks.engine.sites and the referenced source lines for the world,
renderer, camera and actor. Apply the derived modules, then play the normal
entry and verify document.documentElement.gaEngine alongside visible results.
Detach before editing original scripts and rebind after changes.
If missing or pending, inspect the actual input, state and render functions
and implement the smallest adapter in the game itself. Never rely on a test
script to connect it. Preserve conflicts. Play the served entry with real
input, verify the state, visible feedback and reset. Check for double steps.
Use `ga project bind <dir> --undo` to detach a managed link.

Read `creationKit` from the current creation result. Use
`ga project capabilities --all --brief "<request>" --json` for available
tools and specialist routes. Follow the [integration guide](../../../harness/capabilities/README.md).
Replace defaults with project content, connect the relevant runtime exports
and test the player's action. Preserve edited outputs. Do not count staged
files as gameplay or launch an engine just to discover tools.

Start from [what the player came to do](../ga-game-design/SKILL.md). Which uncertain moment could make the rest of the design unnecessary? Make it possible to try that moment with real input and readable feedback. A small scene can answer whether aiming feels expressive. A menu describing the aiming system cannot.

For a game about conducting, a missed beat might change the next entrance or simply sound wrong. Try a late cue and listen for a reason to adjust. If the pleasure comes from shaping a phrase, scoring every tap might get in the way. Choose what fits this brief.

Ask which detail could change the cost of a mistake. Braking before a blind corner depends on [sight lines](../ga-camera-feel/SKILL.md) as well as [traction](../ga-physics-tuning/SKILL.md). A promise that matters later depends on [what the character remembers](../ga-npc-behavior/SKILL.md).

When a decision fails in play, match the observed problem to [sound and mute](../ga-audio/SKILL.md), [interactive simulation](../ga-simulation/SKILL.md), [3D staging](../ga-threejs/SKILL.md), [Blender geometry](../ga-blender/SKILL.md) or [first-play research](../ga-playtest-research/SKILL.md). Search for optional parts only when a concrete problem calls for them.

[CLI projects and existing checkpoints](workflow.md)


【手机端】手机版（纯 Java，无 Python/Node/.NET 运行时）跑不了本技能的运行时部分：做不了，产物回电脑出——在本技能说明里如实标注「做不了，产物回电脑出」，不许假装。提示词级方法（口径句、检查铁律）可同步进手机版 system 提示。
