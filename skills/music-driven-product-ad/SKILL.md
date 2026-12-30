---
name: music-driven-product-ad
description: Create 20-second music-driven product advertisements with a self-contained Zen P
hidden: true
source: workbuddy-merge
---

【运行前提】依赖 LibTV + 音乐链路；无通道时如实说明。

# Music-Driven Product Ad

Use the MCP connection's instructions and live schemas for shared identity, project, model, authorization and task-recovery rules. Ordinary media requests do not require a separate basic-creation Skill.

For WorkBuddy's `DeferExecuteTool`, the outer `params` is the complete target-tool argument object; `create_node` model settings belong in its inner `params` dictionary (`params.model`). Keep arrays, numbers and booleans as real JSON types, not `{item: ...}` objects or strings. Verify image-reference modes against the live schema. Before paid generation, prepare with `run=false`, read back the saved model, mode, references and settings, and preflight the same complete parameters before submitting that node. Do not omit rejected constraints or accept a fallback model to proceed.

WorkBuddy's embedded browser and a separate browser session have independent login states. A green connector or successful web login does not override a failed `doctor`; recover through supported authorization controls and stop repeated deletion attempts if revocation fails.

Direct the advertisement in WorkBuddy. By default, create a 20-second soundtrack on Zen Piano before sending the audio and visual plan to LibTV. Generate one matching 20-second Seedance 2.5 video in a fixed side-view horizontal cross-section: the same product or carrier moves right through 3–5 connected spaces while the camera completes one uninterrupted horizontal take. Use the measured music to time the product release, vertical hard-edge crossings, action accents, catch, and camera stop, then composite the verified WAV in post. Treat LibTV as the video-generation and compositing engine, not as a soundtrack generator or the source of the creative method. Use one project duration D for the soundtrack and video, as defined below.

Read the current WorkBuddy browser, computer-control, file, and command-tool documentation before using those capabilities; use only operations actually exposed in this session. Local helpers require Python 3; optional independent key holds and screen capture require the macOS/Chrome/Swift dependencies described in the bundled references. Check those dependencies before paid generation. A missing browser action or media player is a concrete host limitation to report, not permission to replace Zen Piano with synthetic audio or assume an embedded preview works.

## Duration and revisions

- **Default: D = 20 seconds.** An explicit user duration overrides it for the current project; for example, a 25-second request means both the WAV and final video are 25 seconds. This does not rewrite the saved default.
- Carry D through the arrangement, full visual timeline, model parameter, composition clips, and playback-duration checks. References showing 20-second timing are examples for D = 20; rebuild boundaries for another D from the verified music.
- Keep a complete musical phrase and decay inside D. Do not force a whole composition into the ad or cut a sounding cadence. After preserving the complete performance, a short silent tail may fill the remaining duration.
- When the user changes music after a video is submitted, keep monitoring that exact job. Record and verify the replacement cue, then update the composition; do not resubmit the video solely because the soundtrack changed.
- If the user explicitly asks to start video while music is being revised, prepare and submit the authorized visual job from the agreed plan. Revisit timing once the new WAV is verified, and identify any unverified synchronization. Otherwise finish the music before generation.
- Add a Zen Piano screen recording only when requested. Keep site WAV recording as the audio source; deliver the screen capture as a separate video with **no audio track**. Read [screen-recording.md](references/screen-recording.md).

## Ownership Boundary

- Own the brief, music direction, two-reference identity lock, fixed horizontal cross-section form, rhythm map, continuous movement plan, generation topology, and acceptance criteria in this skill.
- Do not select or delegate creative planning to a LibTV Canvas Skill. Use the typed tools actually returned by the current connection; do not invent legacy Agent routes, Skill-decision fields, or tool parameters.
- Before any LibTV operation, read the MCP connection's instructions for current login, project, spend, monitoring, verification, and browser-handoff rules. This is an operational contract, not the creative workflow.
- Resolve and verify the exact LibTV project before operating on it. Open its canvas only when the user asks to see it or a tool returns `makeVisible=true`; use the exact returned handoff URL through an available WorkBuddy browser or the system browser. Keep an explicitly requested visible canvas accessible. If opening is unavailable, return that URL and mark visibility unverified; visibility is not a precondition for otherwise authorized project operations.
- The soundtrack source is not a user-selectable branch: create, perform, record, and download it from `https://zenpiano.art/play` by following the bundled [Zen Piano production workflow](references/zen-piano-production.md).
- Perform directly on the Zen Piano keyboard with documented browser key actions or permitted native keyboard events. For sustained notes on macOS, use the optional native route in the bundled piano workflow. Do not open the MIDI converter, upload MIDI, or use a conversion/import handoff for performance. Bundled scores may be read locally as note references; they do not add a converter step.
- Do not generate music in LibTV. If Zen Piano cannot be used or its WAV cannot be verified, stop and report the blocker instead of silently substituting another music generator.
- Zen Piano is the required performance platform. Choose an instrument available in its current UI that fits the user and advertisement, including grand piano, electric guitar, or electric bass; do not force every genre onto a piano timbre. Follow an explicit instrument choice. Reuse the bundled **三角钢琴顺滑预设** when requested or suitable.
- Compose original material by default, or arrange a bundled repertoire piece when requested or clearly suited to the brief. Identify the piece and arrangement; a repertoire excerpt is not an original composition. This skill contains the score data, preparation tool, recording workflow, and WAV trimming tool it needs.
- The visual form is fixed unless the user explicitly overrides it: one unchanging product, one carrier moving right, 3–5 spaces sharing a horizon at the lower quarter, one unobstructed vertical hard edge at each join, a fixed wide side-view camera with no vanishing point, and no cuts or dissolves.

## Workflow

### 1. Resolve the advertising brief

Capture or infer:

- product and the visual feature that must remain recognizable;
- objective: awareness, launch, feature proof, conversion, prestige, or social engagement;
- audience, platform, aspect ratio, resolution, locale, and call to action; the default duration is 20 seconds;
- desired brand attributes and forbidden associations;
- available product references, music references, brand assets, copy, and legal constraints;
- product or carrier, its single rightward movement verb, and the physical force that drives it;
- 3–5 connected spaces, a shared horizon at the lower quarter, unobstructed vertical hard-edge seams, wide-shot scale ratios, and the opening/ending action of the same protagonist.

Ask only when a missing choice would materially change the result. Otherwise state a reasonable assumption and continue.

### 2. Define the horizontal scroll system and music

Read [references/music-direction.md](references/music-direction.md) and [references/ad-form-and-rhythm.md](references/ad-form-and-rhythm.md).

The ad form is fixed by [references/ad-form-and-rhythm.md](references/ad-form-and-rhythm.md). Do not choose among montage, product-hero, problem–solution, or other cut-based forms unless the user explicitly requests a different form.

Produce a compact director brief containing:

- constant product, carrier, rightward movement verb, and physical driver;
- 3–5 spaces, a shared lower-quarter horizon, unobstructed vertical hard seams, explicit side-view geometry, wide-shot scale ratios, carrier dynamics, visual height arc, color-temperature arc, and 2–3 specific near-catch actions;
- opening product-loss action, camera-start moment, ending catch, camera stop, product handling, rightward exit, and final empty-frame hold;
- genre family and reference adjectives, without copying a protected recording;
- BPM range, meter, groove density, and sync strategy;
- musical material: original cue or identified repertoire arrangement;
- how the selected instrument expresses lead, rhythmic pulse, bass motion, and atmosphere;
- energy curve and intended contrast points;
- negative sound constraints;
- Zen Piano timbre and performance plan: register roles, pulse, motif, chord voicing, independent note lengths and overlaps, articulation, dynamics, and sustain; include a short audition when choosing a new sound.

All directional motion points right. The camera remains a distant wide side view, level and unchanged in height, distance, and angle. Every space has no vanishing point, the horizon remains at the lower quarter, people stay at 1/4–1/3 of frame height, and the carrier remains small. Product truth, audience, platform, and brand tone determine the spaces, materials, color, and performance details without altering those structural rules.

### 3. Lock the two visual references

Read [references/product-lock.md](references/product-lock.md).

- Use exactly two visual references for Seedance: `@图片1` is the single canonical product image; `@图片2` is one 3:4 head-and-shoulders protagonist identity image used only at the opening and ending.
- With usable uploaded references, analyze and reuse them. Do not redraw them merely for cleanliness. When either asset is missing or unusable, generate it with Seedream 5.0 Pro using the bundled asset Prompt, inspect it, and only then continue downstream.
- Lock the protagonist's face, hair, and skin texture in `@图片2`. Describe one complete outfit separately in the Seedance video Prompt and keep it identical at the opening and ending; do not rely on the portrait to define full-body scale or clothing.
- Write one concise product definition, prevent product text from appearing on other objects, and define the real contact relationship for the opening and ending. Do not provide landmark, lighting, city, or space reference images.

### 4. Create, perform, and analyze the Zen Piano soundtrack

Read [references/zen-piano-production.md](references/zen-piano-production.md) in full and follow it for instrument setup, browser performance, site recording, WAV download, local verification, and silence trimm

> 【续读·本技能全文较长】上面是前段，正文后半在同目录 references/full.md——需要细节时用 read_file 读它（路径：music-driven-product-ad/references/full.md）。别因为没读全就说这技能不存在或缺步骤。
