---
name: ga-game-design
description: Game-Anything 子技能摘录：game design。
when: 做游戏对应环节（设计/美术/音频/关卡/验证等）且已决定走 ga 链路时用。
hidden: true
priority: 优先
---
【运行前提】摘录自 HKUDS/Game-Anything integrations/skills。依赖 Node/npm 与 ga CLI；无 ga 时只借鉴方法、如实说跑不了。


# Build the moment the player came for

For a short game, put the rules in the playable page first. Test one input in play_game before building search tools. If a standalone simulation is useful, import the same rules the page runs. Return to real browser play after each finding. Keep helper scripts out of the delivered game.

Play the current build or inspect the brief. Identify the player's verb, the signal they can read before committing and the consequence they can influence. For a new design, pick a nearby [genre](references/genres.md) and borrow one relationship worth testing. Find a second way to deliver the same experience and choose between them by playing the uncertain part.

For example, [fishing](genres/fishing.md) can reward reading a current or managing a struggling fish. In the first, watch the float drift past the target and recast upstream. In the second, feel the line load and ease off before it breaks. A bank selector with fish counts tests arithmetic. It leaves both experiences untested.

Try the obvious tactic, its opposite and a response to the cue. Observe the actual scene at play speed. If the difference exists only in a log, make it perceptible where the player is looking. If all three attempts play alike, change the rule. If the action already feels expressive, protect it when adding challenge. [Player evidence](../ga-playtest-research/references/play-review.md) · [Playable contrast](examples/print.html).

## Pick one question from play

- [The theme changed but the winning move stayed the same](references/rule-change.md)
- [Players pass the lesson and stall at the next encounter](../ga-level-design/references/transfer.md)
- [An upgrade never pays off or one strategy runs away](../ga-economy-balance/references/growth.md)
- [A hit feels late or a cast seems to disappear](../ga-input-controls/references/response.md)
- [The enemy seems to cheat or forces a single response](../ga-npc-behavior/references/counterplay.md)
- [Players finish once and have no new plan](../ga-playtest-research/references/replay.md)

Keep the opening and inputs fixed across builds. Locate the first different consequence, then try a different tactic and a fresh situation. Say what changed in play and what still needs an independent player. A route count establishes reachability. It cannot tell you whether a game is worth repeating.

## Further reading

[gameplay](references/gameplay.md) · [genres](references/genres.md) · [hooks](references/hooks.md) · [mda](references/mda.md)

[First attempts, genre choices and staged design](workflow.md)

## Test whether the decision changes

Name two plausible tactics and the cue that makes the player prefer one over the other. Try both tactics in both situations. For example, bank a catch early when the storm will close the dock, or keep fishing when a buyer rewards a full hold. Keep a recovery move with a real cost. Show the changing constraint before the choice, then show the cost where the player acted.

A warning from playtesting: three puzzles took one, two and three turns but shared the same solved arrangement. Memorizing the destination beat all three. Change a relationship such as what carries forward, which crossing closes, or whether a resource is more valuable now or later. Prove the change by playing the old tactic again and comparing a viable alternative. Preserve an expressive game with multiple winning routes when their consequences differ.

## Try to break the decision

Play the cheapest plausible win before adding presentation. Skip the upgrade, ignore the side objective, hoard the resource or repeat the opening move. For a small deterministic puzzle, search reachable states using the actual rules, then play the shortest candidate in the browser. Include resources, irreversible changes and turn order in the state. For continuous games, compare representative attempts under matching conditions.

Separate inputs from decisions. A six-click win with four corrections may contain only two choices. Remove a planned action and observe what becomes impossible or more expensive later. If nothing changes, cut the action. To deepen a short route, let an early choice change a later opportunity. Avoid padding it with confirmations.

For example, spend the last battery to reveal a safe crossing now or reserve it for the rescue beacon. A visible tide forecast changes which loss is tolerable. Try both plans to the end. If the battery always refills before the beacon, the supposed sacrifice disappears. Make the consequence legible before commitment and let the player recover at a price.

## Give each option a reason to exist

For a small game, make one decision worth replaying. Pick two plausible plans and compare what each preserves at the same milestone. If one pays at least as much on every relevant axis and costs less, remove the weaker plan or give it a benefit that matters before the ending. Extra inputs, a different animation or unused currency cannot pay for a sacrifice.

A courier can sprint to catch a closing gate or coast to retain charge for a hill. Show both the gate timer and the slope before the fork. Play both plans on a short downhill finish and again with the uphill return. Spend the saved charge in the second trial. If both routes always receive the best grade and the reserve never changes a later choice, the extra resource is decorative.

When the rules have numeric benefits, expose comparable higher-is-better fields in gameState.payoff, such as {delivered, energyLeft}. Use compare_routes on matching starts through the same milestone. Check a claimed tradeoff all the way to the ending. Do not invent a score solely for the check.

## Follow the reward to settlement

Write two winning policies and the visible condition that makes each attractive. Run the same fork twice. Spend the saved resource or show which option it unlocks. Then finish both runs. If the reserve disappears unused and both players receive identical rewards, the ending erased that incentive. Let the reserve buy a different opportunity, carry risk forward, or simplify the choice.

Keep intermediate gameState.payoff separate from gameState.settlement. At victory publish only actual displayed or carried rewards in settlement, using stable numeric keys where higher is better. For example a fast delivery might earn a time bonus while a safe trip preserves cargo value. Compare both endings with compare_routes and inspect the receipts on screen. Equal payouts can be intentional if risk or later options differed. A fabricated badge or an irrelevant leftover balance proves nothing.

## Revise before spending a blind play

For a focused tactical game, test the weakest shortcut before finishing the art. Build two reachable situations where the same controls mean the same tactics. Keep both alternatives usable. Run compare_routes with setups and routes on game/index.html. Each setup is a sequence from a fresh start. Each route is a sequence added after either setup. Publish the numeric level before the branch, and outcome plus payoff or settlement after each action. Look for a different column that advances or has a clear advantage in each situation. A tactic that wins more slowly with less health and the same ending needs a benefit the player actually wants.

Follow review.next. A rework result calls for changing the rule and replaying the counterexample. A needs-test result calls for repairing the evidence. Do not replace a failed policy with a convenient one, hide a level, rename a reward or clear the requested focus. Repeat the checks after every edit including edits following the final player.

## Let the player infer the plan

For a short tactical game with visible rewards select depth alongside strategy and levels. Decide what players can give up now for a distinct opportunity later. Carry the consequence into a new decision before settlement. Show the cost and the threatened outcome on the board. Let two viable plans end with different things worth protecting. Test the same pair of tactics in two situations and take the better plan through the ending.

Teach the input with a neutral example. Keep targets, costs, deadlines, danger and remaining resources legible. Remove default arrows to the solution, green rankings and automatic recommendations from both canvas and text. Offer a clue on demand or after failure. Debrief the consequence of the actual move. If the player could choose by following a highlight, ask what evidence could replace it.

Run play_game through a win. For depth, publish compact outcome and actual numeric settlement. The host tries repeating one control, preserving one exception and alternating two controls. If that pays just as well, change when an investment matures or which future options it closes. Keep the same buttons in the same places. After a blind session check whether the player cites a forecast, quotes a recommendation or simply repeats. Fix the strongest observed issue, rerun the winning and losing plans and invite a fresh player on the revised build.


【手机端】手机版（纯 Java，无 Python/Node/.NET 运行时）跑不了本技能的运行时部分：做不了，产物回电脑出——在本技能说明里如实标注「做不了，产物回电脑出」，不许假装。提示词级方法（口径句、检查铁律）可同步进手机版 system 提示。
