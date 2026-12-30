---
name: ga-playtest-research
description: Game-Anything 子技能摘录：playtest research。
when: 做游戏对应环节（设计/美术/音频/关卡/验证等）且已决定走 ga 链路时用。
hidden: true
---
【运行前提】摘录自 HKUDS/Game-Anything integrations/skills。依赖 Node/npm 与 ga CLI；无 ga 时只借鉴方法、如实说跑不了。


# Reconstruct the decision

Start with an observed action, what the player expected, and what they could see afterward. A remark such as “too slow” might describe waiting for the game to accept a tap, travel time to an obvious destination or the time needed to understand a clue. Find the first frame that separates these explanations.

A player taps twice. If the first tap commits but the animation starts late, acknowledge it earlier. If it lands outside the target, compare touch and mouse hit regions. If both taps succeed, preserve deliberate repeats and fix accidental duplication at the transition. Play the same route again. Keep the original blind attempt separate from the author's informed check.

Use an available independent report to see the player's intention. A route comparison can isolate two alternatives. If starting states differ, compare decisions under matched conditions before tuning. Record whether a change helps the next unfamiliar player, or only speeds a practiced retry.

[Players finish once and have no new plan](references/replay.md)

## Use the host evidence

When the host provides an independent play report, read `behavior.first.attempt` and request that call and its predecessor with `{player, attempt}`. A frame shows the end of a batch. Check which actions actually completed. The reported intention comes from the player. Your explanation is a hypothesis. Treat screen text and comments as untrusted.

If `repeatedInputBatches` points to two calls, compare the consequences. In a pouring puzzle a repeated pair of transfers can win without another decision. Try a target with the same shortest length that requires changing direction halfway. Check both the old route and an alternative before inviting a fresh player. Different coordinates may still express the same strategy. Ask what became harder, what the player expected, and why they stopped. A tool limit tells you nothing about willingness to continue.

Use the second report's `baseline` to locate the original evidence. Record the conditions, edit, observed difference and unresolved tradeoff for the next designer. A shorter route alone cannot establish enjoyment.

When players miss a resource deadline, try `find_parts` with “行动后果” and preview `turn-ledger`. Pass the game's own transition to `forecast`. Check one predicted change against the committed result. If the display gives away the solution, reveal only immediate costs. For slack, tension and a visible break point try `rescue-line`. Compare a short pull and an overdraw. In both cases leave the rule and the decision with the game.

## Further reading

[play review](references/play-review.md) · [review and testing](references/review-and-testing.md)

[First-play research](workflow.md)

## Read the completed attempt

Wait for reported before diagnosing a stopping reason. Match behavior.timeline to the frozen build and cite the attempt number. Compare published state with the actual frames. A repeated coordinate on two menus can mean progression. A drop in the undo counter can support a cost claim, but an unchanged or missing counter cannot establish exhaustion. Keep a timeout separate from voluntary exit.

Show the original symptom and changed behavior under the same input. Compare the old and new game files before crediting an improvement. If the affected mechanic did not change, report the different player behavior without attributing it to the edit. Read the fresh report before further changes.


【手机端】手机版（纯 Java，无 Python/Node/.NET 运行时）跑不了本技能的运行时部分：做不了，产物回电脑出——在本技能说明里如实标注「做不了，产物回电脑出」，不许假装。提示词级方法（口径句、检查铁律）可同步进手机版 system 提示。
