---
name: ga-audio
description: Game-Anything 子技能摘录：audio。
when: 做游戏对应环节（设计/美术/音频/关卡/验证等）且已决定走 ga 链路时用。
hidden: true
---
【运行前提】摘录自 HKUDS/Game-Anything integrations/skills。依赖 Node/npm 与 ga CLI；无 ga 时只借鉴方法、如实说跑不了。


# Listen for the player's next cue

A sound can confirm a press, reveal a hidden change or express a result. Reserve a recognisable attack and frequency region for an urgent cue. A low engine rumble can mask a low warning. Audition them together at maximum activity on small speakers. Short attenuation of the bed around the warning may preserve more character than increasing every peak.

Resume a suspended audio context on a trusted gesture. Schedule envelopes on the audio clock. Ramp gain to avoid clicks, limit repeated voices and disconnect finished nodes. A frame condition that stays true for a second should rarely launch sixty identical sounds. Trigger on the transition.

For adaptive music, follow a perceptible signal with separate enter and leave thresholds so it does not chatter. Align musical changes to the pulse where useful. Keep safety cues immediate. Retry twice, switch tabs, toggle mute and confirm there is one music bed. Preserve a visible equivalent for essential timing.

## Audition a missed warning

Start with the actual transition. Capture one input that changes risk, another that leaves it unchanged and a retry. If the risk change went unnoticed, search `find_parts` for “船笛” and use `preview_part` with id `harbor-bells` and steps `["button",90]`. The analyser shows a rendered signal. To listen, call `use_part`, serve the game locally and open its returned example path in a normal browser. Click Dock, Risk, Lost and Mute. Compare timing against the picture at low volume.

```js
import {createHarborBells} from './part-harbor-bells/reuse/community/harbor-bells/index.mjs'
const audio = new AudioContext()
const bells = createHarborBells(audio, {volume: .45})
// Inside the first pointer or keyboard handler
await audio.resume()
if (previousMargin > 0 && margin <= 0) bells.play('risk', -.4)
```

Use one context across retries, call `bells.mute(true)` when muted and `bells.dispose()` on teardown. For a silent graph inspect context state, output routing and the envelope start time. Keep a text or shape cue in the same frame. The independent player receives screenshots and controls only. Compare muted play visually and record listening separately. Never attribute sound perception to a screenshot-only player.

## Further reading

[Compare discrete cues with continuous sound](../ga-assets/references/source-fit.md#short-cues)

[accessibility](references/accessibility.md) · [adaptive music](references/adaptive-music.md) · [genre sfx](references/genre-sfx.md) · [mix and loudness](references/mix-and-loudness.md) · [recipes](references/recipes.md) · [web audio platform](references/web-audio-platform.md)

[Web Audio envelopes, voice limits, unlock and mixing](workflow.md#source-examples)

[Sound design, event maps and mix checks](workflow.md)


【手机端】手机版（纯 Java，无 Python/Node/.NET 运行时）跑不了本技能的运行时部分：做不了，产物回电脑出——在本技能说明里如实标注「做不了，产物回电脑出」，不许假装。提示词级方法（口径句、检查铁律）可同步进手机版 system 提示。
