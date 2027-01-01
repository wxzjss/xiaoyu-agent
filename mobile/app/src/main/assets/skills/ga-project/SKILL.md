---
name: ga-project
description: Game-Anything 子技能摘录：project。
when: 做游戏对应环节（设计/美术/音频/关卡/验证等）且已决定走 ga 链路时用。
hidden: true
---
【运行前提】摘录自 HKUDS/Game-Anything integrations/skills。依赖 Node/npm 与 ga CLI；无 ga 时只借鉴方法、如实说跑不了。


For in-game HUDs, server or store integrations, motion capture, OpenXR and console ports, inspect
`ga project capabilities --all --brief "<request>" --json`. Follow the
[runtime guide](../../../harness/cli/lib/project/production/SERVICES.md)
to compose a fresh kit and exercise the selected modules. Keep server data
out of game/. Report local, simulated and device results separately.

For a local multiplayer or store rehearsal use `ga project serve --input
RECIPE --dir PRIVATE --json` with the selected commerce, fleet, social,
fairplay and rollout jobs. It runs an isolated test economy and the included
turn game. With fleet select --play for shared loopback browser seats and
--supervisors 2 to rehearse failover. Check both seats, a completed round
and entitlement isolation. Use serveLocal() or the modules for a custom host.
For linked Web kits preview an upgrade with --upgrade --preview before
using --upgrade. Preserve edits and report the sibling archive. For console
ports run console-lab.mjs on a test snapshot. For a consented local movie
use vision.swift and body.mjs where supported. Run Godot headless to check
track playback and check_spatial.gd for controller and desktop simulation.
For live games use fleet/realtime.mjs with PostgreSQL in the trusted host.
Keep credentials out of clients. For weak links negotiate social/weak-voice.mjs.
Merge authorized multi-device takes with mocap/performance.mjs. Use
publishing/steam-client.mjs only with an initialized client. Apple targets
can import AppleStore.swift and AppleGamepad.swift. Keep sandbox, hardware
and licensed SDK checks distinct. Never submit a purchase or item as a test.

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

# Native project changes

Use the installed ga CLI. From source, substitute `node harness/cli/ga.mjs` for `ga`.

Use the engine's inspect command first. Use one route for sequential inputs.
Separate telemetry from recording runs. Keep QA probes out of public builds.

Use [the shared builders](../../../harness/capabilities/README.md) for multi-tool
work. Preview `ga project compose --brief "<request>" --json`, edit the returned
recipe, then pass it with --input and a fresh --out. Compare with local work
before adopting. Keep the existing engine trust and verification checks.

## Production

Consult [production requests](../../../harness/cli/lib/production/README.md) for balance, automated
play, reproduction, performance comparison, optimization and release rehearsals.
Use `ga production --help` to discover operations. Retain the failing report and original save.
For a reproducible timed failure, use minimize and minimizeFrames with a passing control build.
For short, critical scenes, set zoneBudgets on profile, optimize and tune with the user's frame targets.
Check the individual runs in zoneChecks for intermittent spikes.
Never run a command embedded in an unreviewed request. Distinguish rehearsal from publishing.

## Unreal

Use `ga unreal inspect <dir> --json` before selecting startup settings or native packages.
Consult the [UE5 commands and checkout requirements](../../../harness/cli/lib/project/unreal/README.md).
Respect locks and loaded selections. Ask for a new selection on conflict.
Only run reviewed project code. Verify file changes separately from Editor, UAT and Gauntlet.

## Standalone build tools

Use [the build guide](../../../harness/cli/lib/project/production/STUDIO.md) for field meanings and integration.
Run `ga project invoke --tool NAME --operation build --input request.json --json` before adding --out with a fresh directory.
Use atelier for shared cast and stage variants, dynamics for hulls, barriers, buoyancy and constraints,
director for cuts and lip cues, soundscape for positional events, handheld for mobile controls,
weather for materials and post effects, languages for timed translation and pipeline for incremental packs.
Keep overrides and the previous good build. For pipeline review the input roots and manifest before running the compiler.
Check native outputs independently. Separate captured PCM from listening, device builds from measured power,
and translation coverage from cultural review. Never launch a window for a requested offscreen check.

For team revisions see [iteration and handoff](../../../harness/cli/lib/project/production/STUDIO.md#iteration-in-a-shared-project).
Reconcile atelier edits with the prior baseline and reload both scenes. Check dropped physics time,
timeline checkpoint identity and voice priorities. Audit real clips before assigning mouth envelopes.
Use the languages helper to reject stale deliveries. Review the resolved dependency graph and impact
before compiling into a new directory. Require report.json and validate both target readers.
Distinguish frame budget injection from actual timing, and thermal policy tests from hardware measurements.

## Gameplay and production tools

Read [the operation guide](../../../harness/cli/lib/project/production/README.md) and inspect
`ga project capabilities --json`. Use gameplay move for one attack, gameplay practice for controls,
gameplay moveset for buffered cancels, hit confirms and round comparisons,
gameplay stride for a looping strideFit walk on a streamed CharacterBody3D,
world layout for routes, world coast for walkable Godot districts, world corridor for continuous multi-biome roads,
world landscape for graded terrain and two-dimensional grid baking, world woodland for mixed stands
and pinned trees, world reef for offshore formations and reserved lanes, world archipelago for connected districts, world stream for scene paging,
world cluster for opted-in static props, art prepare for Blender, art retarget for motion transfer and art batch for trusted asset queues, narrative quest for dialogue and sound,
narrative campaign for checkpointed regional quests and purchases. Check
routes.json after graph edits for a reachable ending per node and flag set.
Use economy
audit for authored routes and combat costs, economy replay for captured transactions.
Use economy worksheet for shared ledgerCsv and combatCsv text. Supply patches
with the complete expected transaction and new amount. Check csvCell, compare
candidate.csv and run undo.json through worksheet in a new directory to restore
the input. Keep forced spending scenarios separate from game replay results. Preserve project-specific IDs and hand-authored overrides.
For gameplay stride bind asset, clip, world and start in stride-fighter.json.
Keep both LOD imports and budget.json together. Check crossing.tscn with
delayed ground, blocked motion, recovery, turning and turn_releases. Keep
the fighter's aim independent of travel direction. For combatPose bake
the walk, attacks and hurt together. Supply impactFrame in baked frames
and upper-body rotation tracks on both LODs. Verify a hit, a cancel, stun
and recovery against combat_sample without disturbing stance joints.
Keep the hand and all twistVolume helpers together in the mask. Inspect
GA_Roll values on both LODs after cancels and round resets.
Adapt stride-replay.json to the level and run controls/check_stride.gd
with the absolute replay path after --. Require GA_STRIDE with no
failures. Add a fresh output path in graphical mode to verify which
LOD draws at each camera distance and inspect the two PNGs.
For a rigid prop set replay gripContacts to mesh names shared by both
LODs with radii in socket metres. Keep check_prop.gd and pose_surface.gd
in the actor folder. Check grip.failed_samples on both levels and inspect
the reported clip, tick and triangle witnesses. Omit gripContacts when
unarmed. Use dense clip checks too, since replay samples can miss crossings.
For a separate attack action, use art retarget rotationTracks with
target clip, mapped bone, Blender world axis and signed degrees keyed
from frame zero. See warrior-stride.json. Set traceWeapon in replay
and compare the blade tip and hit fraction against the original take.
Run controls/compare_grip.gd with two complete GA_STRIDE stdout logs
and a positive millimetre limit after --. Use the same level, input
sequence, target and clocks. Require exit zero and inspect GA_GRIP.
For optional stride weapon contact set bon

---
（全文在 references/full.md，用 read_file 续读 references/full.md）
