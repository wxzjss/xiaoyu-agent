---
name: ga-assets
description: Game-Anything 子技能摘录：assets。
when: 做游戏对应环节（设计/美术/音频/关卡/验证等）且已决定走 ga 链路时用。
hidden: true
---
【运行前提】摘录自 HKUDS/Game-Anything integrations/skills。依赖 Node/npm 与 ga CLI；无 ga 时只借鉴方法、如实说跑不了。


# Check the part at the point of use

Start with a concrete gap. A camera that drifts through scenery needs collision handling. A beautiful authored flyover may interpolate poses without solving that problem. Compare the API, units, coordinate convention and ownership of the render loop. A small independent behavior often fits an existing scene better than a complete scene with its own camera.

When available, find_parts searches by behavior. Online lookup sends the search terms to the catalog only when requested. Keep private brief details out of the query. use_part provides local imports, dependency information, license and sometimes an example. Try an HTML example as a separate play_game entry when useful. Keep the game's own clock in charge and call the smallest useful function where the player will notice it. Compare with the part disabled at the same input. Record the difference, including any cost or loss of control. A demo run alone says nothing about the delivered game.

For models, check scale against the player's reach, pivot against the contact point, material color space, transparent edges and the cost of repeated instances. Check source permission for changes and redistribution including textures, typefaces and music. Keep notices and dependencies alongside the editable source. Run without the network and verify a missing optional decoration does not remove the only cue.

[Source fit experiments](references/source-fit.md) compare cues, camera movement, limited capacity and spatial effects. The local index includes metadata about downloadable components. An indexed match needs a separate online download.

[Import art and sound](workflow.md)

## Make an asset matter to play

For a central part, inspect the real return value or shared geometry before choosing it. A moving platform can supply the actual landing surface. A decorative trail added after resolving the jump cannot. For a visual information game let the module be the readable forecast of a consequential rule. Check that players can distinguish the states before committing.

Publish gameState.partEffect = {id, signal, rule} at rest and after input when applicable. Use the installed ID, a short scalar sampled from the part or its shared input, and the actual affected rule value such as available reach. Read design.partLinks on play_game. Coverage can include idle animation. In a local test freeze just that signal and replay the same controls. Compare legal moves, timing, costs or information available before choosing. If only pixels change after resolution, describe the part as feedback. Remove test overrides from the delivered game.

For assets focus in an interactive game expose the actual installed instance on window.__GA__.parts keyed by its use_part ID. For example, window.__GA__ = {parts:{[id]:instance}}. Call instance.input(...) through that property on a physical action and read the real output into a rule. Preserve an existing __GA__.state if present. Run play_game from a deterministic opening through a consequential action. The host repeats the same inputs in two isolated pages, once normally and once muting instance.input. Publish outcome at every step and the real resource benefits in payoff. A score animation, signal label, cosmetic counter or partEffect alone does not demonstrate a changed reward. For parts without an input method use a small adapter with input that delegates to the real operation, keeping rules outside it. For purely decorative assets read the assets specialty without selecting interactive assets focus.

When the brief requires verification of the installed part, keep the received module and manifest intact. Compose its public interface in a game-owned adapter and pass its actual output into the rules. A fork remains editable, but its behavior cannot be credited to the original import. If the host reports unverified source, compare the receipt and source before investigating input registration.


【手机端】手机版（纯 Java，无 Python/Node/.NET 运行时）跑不了本技能的运行时部分：做不了，产物回电脑出——在本技能说明里如实标注「做不了，产物回电脑出」，不许假装。提示词级方法（口径句、检查铁律）可同步进手机版 system 提示。
