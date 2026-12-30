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
For optional stride weapon contact set bone, base, tip and radius in
socket-local metres. Include walls and damageable bodies in mask. Check
weapon.last on a thin target, a miss, cover and maxSubsteps overflow.
Keep interaction aim separate. For weapon.scene place direct Base and Tip
markers on the rigid scene. Verify both transformed markers against the
bone-local recipe within 0.5 mm. Run check_prop.gd for the actual grip,
require complete per-clip reports on both LODs and inspect the rendered tip.
For fast melee targets register nearby single-sphere or single-capsule
bodies with attacker.weapon.track using stable keys. Check a crossing,
same-speed travel, reversed registration order and a wall. Keep cover
outside the registry. Untrack before teleporting or reusing a pooled body.
For world stream test a survey route with leadTicks 0 and with future points.
Run survey_stream.gd in the project and compare STREAM_SURVEY misses, failures
and peak residency. Check cold destinations with ground_hit before transferring
a live actor. Cover the graphical renderer separately from headless mode.
For dense paths compare GA_SEGMENTS=1 and GA_FOUR_ROUTES=1 in
world-benchmark.mjs against a saved pager. Check order, startup cost,
residency and frame tails. Discard incomplete ISLAND_SURVEY results.
Follow the point probe with walk_stream.gd -- res://combat/fighter.tscn on
walkable routes. Keep ceilings off the survey floor layer and include both
layers in the fighter collision mask. Check STREAM_WALK waits and blockers.
For gaps and low barriers, mark survey.actions with zero-based segment,
jump or vault kind, landing sector and tolerance in metres. Use crossing.json
for an editable round trip. Compare the actual action and first landing in
walk.json. Point probes still report intentional gaps. Include overhead
colliders in sector bounds and retest after correcting blockers.
For woodland, compare canopy.branches at 0 and the intended detail with
the same seed and route. Inspect sectors.json canopy.peakSector before
setting treeBudget per cell. Account separately for resident trees, proxy
geometry and frame timing. Use live review frames for startup appearance.
For roadside detail use treeProxy morph with optional morphRoadDistance
in metres and proxyBudget for total distant tree triangles. Keep CUSTOM0
and tree_morph.gdshader. Compare simple, fitted and morph on identical --grid
projects using review_canopy.gd. Review the lowest silhouette overlaps and
colour changes, then compare present batch on --grid-batch builds. Keep
near reference PNGs unchanged for compare mode.
For islands keep the source actor tracked, reserve_landing at the destination
and poll landing_clear for the body on physics ticks. Release the marker on arrival or
cancellation. Use survey_ports.gd with two ports and an optional occupied third.
Bind each campaign slot to its own registered player with bind(atlas, player).
For shared districts assign additional_observers and check both actors
with survey_pair.gd, passing the baked grid folder and speed in m/s.
Repeat with an optional third argument for lead seconds. Submit
preview_actor_road for each external walker and keep ground_ready checks.
Review each walker’s waits, seam_hits, shared_ticks and peak residency.
For shared-world cameras use split_view.gd. In graphical survey_pair.gd
runs pass lead seconds then --views 2 and a fresh absolute output folder.
Check views.json, start.png and crossing.png. --max-video-mib and
--max-draws enforce peak device and draw budgets. Exit 5 means over budget.
Use --prime-views 1 with --max-prime-ms to measure loading-screen cost
separately. Also run without priming. For timing use --screenshots 0 and compare --readback 1 and 0 on one bake.
Inspect ground_checks, --max-pager-ms, --p99-frame-ms and --max-frame-ms.
Use route.render.frame_us.index in views.json to locate the interval and
affected tiles. Keep tile_payload.gd and tile_surface.gd with new grids.
Check mesh_preparation for worker, loader and inline counts. For normal
Godot scheduling pass --native-loop 1 with a visible window. Keep this
mode and vsync_mode consistent in comparisons. Check geometry with
survey_cliffs.gd for headlands.
For high-speed road tests run survey_road.gd with grid folder, speed,
preview seconds and optional wait budget in physics ticks. Compare 0 and
0.5 seconds in a graphical run. Inspect wait_position and resident_peak.
For moving woodland tests, compare treeTransition 0 and the chosen width
in metres with travel_canopy.gd on the same --grid cell. Inspect travel.json
and the worst frame pair. Review the extra draws on the production route.
For grid terrain, keep shared rock settings (weathering, bedHeight in metres,
moss) in the recipe. Rebuild to a fresh directory and compare the same route
in both directions after changing far batches or surface detail.
Call `ga project invoke --tool <tool> --operation <name> --input <file> --json` for a preview.
Add `--out <new-dir>` to create a separate editable bundle. Only use --derive, --blend or --motion with --target for
trusted sources with --trusted-package. For overlapping foot plants map both independent hip–knee–ankle chains and review
rootShift and release timing. Keep neutral relative morph meshes at source topology.
For different character facing supply four mapped source alignment landmarks.
For solo foot locks or rigid leg helpers, supply mapped target upper,
mid and tip names in supportChains. Verify holds after import with
check_motion.gd -- --substeps 8 --marker foot.l toes.l using actual
target names. Inspect marker_peak and support_angle_deg in both LODs.
Check actual shoe meshes with --sole support mesh. For separate skinned
shoes use soleFit, opting into rigidBand for hard soles. For a shared
skin set soleFit.selection to footWeights and repeat the mesh in feet.
Set soleFit.lockLod to true to protect these vertices during reduction.
For straight in-place strides use strideFit per clip with two planted feet,
the target motion joint in contacts, maxSpeed in m/s, maxResidual and
maxDrift in metres, and substeps. Rescale plant windows when changing fps.
Check motion_delta_m, sector_hits, span, slip and swing on both imported
LODs. Account for baked displacement when driving the character.
Normalize bone weights and inspect both LODs with --review-sole. Each
foot and its descendants must hold a majority on its own sole. For fixed ramps
merge a passing world.support_plane result.fit into soleFit, specify
maxTiltDegrees and check minBendDegrees against the rig. Recheck with
--terrain scene sectors x y z yaw_radians mask reach on mounted static
ground in the same project. Check both feet outside holds with
--max-swing-penetration-mm and --substeps. Set soleFit.swing with
clearance and maxLift in metres and substeps (1–16) to lift free
ankles on the fitted plane. Recheck the imported meshes against terrain.
Inspect both LODs with
--review-sole clip bone frame /fresh/folder and check --min-span-mm
along each --marker direction for flat holds.
For different bind angles supply disjoint restChains of consecutive mapped
source bones with a maxDegrees bound. For different leg lengths choose
matching leg rest chains by source name in translationFit.starts and set
maxRelativeError. Leave translationScale at 1 for automatic displacement.
For serial forearm twist use twistChains with mapped target endpoints and
unmapped helpers in parent order. Give each helper its cumulative share
of roll. For leaf helpers directly under the forearm with the hand as
their sibling, set layout to parallel and order by distance from the
forearm head. Include the hand and every helper in the combat mask.
Keep these chains off planted limbs. Inspect wrist orientation,
worst_twist and the deformed sleeve on both LODs across a real turn and
a static control. Use check_motion.gd -- --review-roll clip start end
frame /fresh/folder for a striped skin comparison against the passive
bake. Review loop seams after full rotations. For pinching on linear
skins add twistVolume with start, mesh, maxKeys and maxErrorMeters.
Choose morphLod to reduce meshes with corrective keys. Check excludedMixed
and reimport both LODs to measure twist_volume before approval.
Check transfer.translationFit in budget.json, then verify toe drift at
subframes. Use compare_motion.gd against an
approved bake for both LODs. For prop roll use fit_socket.gd with imported
bone names and an approved clip frame. Require exit 0, parent the prop to
Grip and run check_prop.gd with the authored prop scene. Limit contact by
actor mesh and grip radius. Use --require-contact for persistent grips,
--substeps 4 for fast motion and --animate for props with matching
AnimationPlayer clips. Check failed_samples and reuse the sampling options
with --review and the failing clip and fractional frame for both LOD images.
For an editable Blender handoff set packTextures to true in art prepare,
retarget or individual batch rules. Review external image dependencies,
check textures[].editablePacked and both exports' embeddedTextures in
budget.json, then reopen a copy without the source folder. Keep the
editable master outside the runtime distribution. For reviewed Blender
library assemblies enable localizeLibraries with packTextures. Check
indirect links on both rigs, localizedLibraries and boneWidgets. Resolve
overrides, duplicate names and collection instances on a working copy.
Compare a reference and reduced animated GLB with art fit using --model and
--low on trusted inputs with --trusted-package. Review coverage maps, exposure
fractions and missing samples. Use constantSurfaces only for named UV-free meshes with
one static Principled material and no linked inputs. Check both imported
materials against the budget and inspect emissive parts at a distance.
Protect thin shells with preserveMeshes. Use morphLod only with a measured
per-expression error budget. For unanimated relative correctives and group
masks set shapePolicy to bakeRelative, check shapeBake and use morphLod.lockDeformed
to keep displaced vertices. For source Key actions add faceTracks to
retarget with clip, action, sourceMesh, targetMesh and keys mapping source
to target. Check face_weight_error and worst_face after importing both
LODs. Bake drivers and NLA timing into the source curves first. For animated skeletons set expressionStride to 1
on retarget with bakeRelative for all integer frames, or 2–120 for a
sparser check including the final frame. Inspect worst_expression,
expression_frames, expression_markers and expression_marker_error_m
on both LODs after import. For retargeted assets review contact tracks,
skin_samples and expression_samples, run check_motion.gd after import and
inspect expressions on both LODs in preview.tscn. Keep manual import settings and material overrides. Check warnings and the actual runtime in the target
project. For a saved world layout run zone/survey.gd against its real host scene and
district instance with the P05 fighter. Inspect both directions and view captures.
Change only unlocked widths in widths.json, invoke world resize and use resize.json
through the Godot steps below. Re-survey after applying and revert a regression.
For successive edits attach the original layout input as recipe and keep
layoutDigest. Stage the returned layout.json in a copy. Survey again before
accepting recipe.json, layout.json and the scene together. Check that moved
segments stay locked. Restore both data files when reverting the scene.
Draw ridges and valleys with landscape.landforms using local [x,z] paths
and [distance,lift] sections. Inspect grading.json against Godot raycasts
and grid corners. Use grading.maxCut and maxFill for vertical limits.
Append --round-trip to survey_road.gd for two complete directions.
Use survey_lod.gd with grid_coast or batched_coast after baking. Set
--max-far-triangles and --max-error-mm for terrain budgets and inspect
worst.district_xyz on failure. Compare --grid, --grid-batch and --grid-base on the same route. Review frame intervals,
draw counts and submitted primitives. For archipelago bake in the destination project,
check each region digest and prove landing_ready with the live controller. Test
unload, re-entry and missing-region recovery with graphics enabled.
To share scripts across islands, set sharedRuntime to the chart folder
(e.g. res://atlas) on coast, corridor, landscape or woodland's nested landscape.
Keep the chart bundle with linked islands. Use survey_islands.gd for graphical
startup and landing budgets, --first-draw-ms for scene load through
first draw and --frame-p99-ms for later intervals. Add --orbit-draws 60 to
check sustained contact and separate orbit timing from jump timing. Review
per-visit peaks against --max-draw-calls and --max-primitives. Compare
daylight.shadowMode split4 and split2 at fixed shadowDistance. For camera
cuts call queue_cut or Shift+Left/Right. Test --jump-mode staged and check
held_draws, contact_to_draw_us and the full landing time. Inspect
manifest_changes for a rebake in flight. Compare district admit_us
with tile_slowest.mounts and ground_checks before tuning page limits. Use
survey_ports.gd for physics transfers. Set flightPlan for an editable
camera tour (T to fly, Backspace to cancel). Use atlas.fly_route with ordered port
IDs for continuous travel. Call preview_travel each physics tick for external
observers. Verify routes using survey_flight.gd with start and destination
IDs and optional --max-waits. Compare --single-leg on the same route. Check
flight_blocker before retrying missing assets. Run survey_water.gd with a region
id and optional --p95-ms to compare frozen indexed water with a full
scan. Its timing includes synchronous readback. Set daylight on the chart or
standalone district to tune fog and shadow reach. Use world frontage with landscape and frontage to plan roadside houses.
Edit landscape.json, inspect frontage-report.json and grading.json, then
run survey_pads.gd after --grid-batch to check foundations. For visual offshore
formations use world reef to plan stack groups, pins and shipping lanes.
Keep the seed and first shore Z aligned. Use reef on landscape or edit
explicit stacks.json and rebuild shore.json with
the district. Enable stackCollision with a dedicated layer, depth and
freeboard for surface vessels. Bake and run atlas/survey_channel.gd with
region start_x start_z end_x end_z and optional --hull res://boat.tres.
Require exit 0 and clear=true for each fixed-heading leg. Check depth
and turns separately. For named channels pass region --route ID to sweep
the hull and check in-place turns. Compare treeProxy branch (layered conifers), hull and fitted
on the same scatter with review_canopy.gd. Inspect regressions by sector.
For terraced cliffs add headlands.json to the landscape headlands field.
After baking run survey_cliffs.gd with -- grid_coast or -- batched_coast.
Read CLIFF_SURVEY and inspect the mooring approaches before accepting edits.
Keep shore.json beside coast.json for offshore shading. Regenerate the bundle
after coastline edits. The foam mask is visual and cannot prove clearance.
For woodland combine the landscape recipe with stands.json, preserve pinned IDs and
inspect forest.json for density shortfalls and placement conflicts. Record Coast
Grid Bake overrides separately. For dirt tracks tune Trail Feather M and Verge
Scatter in coast.tscn before rebuilding the grid. Set feather to zero for stone
edging. Check meadow placement at ground level and measure
the same walk with and without grass and trail shading.
Open performance.tscn in a moveset bundle for keyed strikes and positional
audio. Map move IDs to pose clips and normalized impact markers on
Fighter/Performer. Verify late contacts, misses and interruption with T/N.
For movesets check the first and last legal ticks, interruptions, blocked
contacts and energy refusals. Compare saved inputs with compare.gd and audit
candidate-replay.json through economy replay. Distinguish fixed-contact
simulation from fresh player input.
For a corridor, test both directions after baking, inspect ground contact and rejected bands,
and preserve hand-placed nodes. For campaign, use separate test slots and keep user saves intact.
For localized dialogue add quest.voices rows with event, zh and en, using
approved local WAV/OGG files or explicit mute. Run check_audio.gd after
Godot import. Keep dialogue and material events on separate players.
Reopen each branch in another language, check the loaded district effects, and reconcile
the ledger with economy replay. For campaign amount changes, use narrative
reprice with the released recipe, a higher version and key/from/to edits.
For spoken prices, reserve muted quest.voices slots and use campaign
amountVoices keyed by event and transaction with bilingual takes. Add
voiceTakes when repricing to a new amount. Check a paid and an unpaid
save in both languages, including a missing file and recovery.
Keep recipe.json with its history. Send price_review to economy replay
to compare actual postings with the new rates. Label scripted runs simulation and keep playtest data separate.

## Unity

Start with `ga unity inspect <dir> --json`, then `deps` and `records --asset` for static references.
Read the [Unity request format](../../../harness/cli/lib/project/unity/README.md).
Only run editor commands with explicit trust in the project and its dependencies.
Use tree or resource to resolve types, then plan a single selected scene, variant or config.
Review changes before apply. Keep settings previews separate from editor validation.
Use verify for file evidence, check for editor validation, test for EditMode and PlayMode,
and build, run or capture for standalone evidence. Preserve manual edits on conflicts.
Use revert with the change ID for authorized recovery.

## Godot

1. Run `ga godot inspect <dir> --json` before choosing scene paths. Inspect is static.
   Use `ga godot --help` for supported commands. Do not execute an unreviewed project.
2. In a trusted project, use `ga godot tree <dir> --trusted-package --json` and
   `ga godot deps <dir> --trusted-package --json` to identify ownership and references.
   Consult the [edit format and examples](../../../harness/cli/lib/project/native/README.md).
3. Prepare a scoped input with create, set, instance or animation operations.
   Use `ga godot plan <dir> --input <input.json> --out <plan.json> --trusted-package --json`.
   Keep both JSON files outside the project. Review scope, node diff and the staged scene.
4. With a saved, closed editor and authorized changes, use
   `ga godot apply <dir> --plan <plan.json> --json` and `ga godot verify <dir> --change <id> --json`.
   On conflict preserve manual work and generate a fresh preview. For authorized recovery use
   `ga godot revert <dir> --change <id> --json`.
5. Test the actual behavior with `ga godot test <dir> --input <checks.json> --change <id> --trusted-package --json`.
   Use capture to inspect a real frame. Report file checks, runtime checks, exports and packaged
   execution separately. Keep logs and journals local.

For other registered project tools, discover `ga project capabilities --json`.
Follow the [project SDK](../../../harness/cli/lib/project/README.md) for their matching lifecycle.

For isolated SDKs use harness/cli/lib/project/pack-sdk.mjs with a module name
and a fresh staging directory. Compare sdk-lock.json before upgrading. Follow
the offline instructions in harness/cli/lib/project/README.md and retain generated
assets and change journals when removing an SDK. Use project invoke for content
bundles and production for timed replay, zone budgets and balance scenarios.

For an explicitly requested AGX search, use `ga component find QUERY --agx`.
Review the license, then use the complete returned reference with
`ga component install REF --agx --out NEW_DIR` and `ga component audit REF --agx --project NEW_DIR`.
Leave downloaded code inert. Keep private paths and project content out of the query.

For licensed GameHub components use `ga component find <purpose> --adapter godot
--engine 4.7.2 --require reuse,modify` and pass the exact returned ref to
`ga component try <ref>` or `ga component install <ref> --out <new-dir>`.
Keep source licenses. Use `ga component audit --project <dir>` to check a lock.
Contribute only explicit selected files via preview and submit to a local
--library. Never include private project content or infer consent to feedback.
See gamehub/README.md for mirrors, review and withdrawal.

For existing Rapier or Godot 3D worlds select dynamics space with examples/space.json.
Keep dynamics build for 2D. For Three.js, Web Audio, pointer, locale and packaging
bindings see [existing 3D and web games](../../../harness/cli/lib/project/production/STUDIO.md#existing-3d-and-web-games).
Verify the original win conditions on a project copy. Report scripted browser,
native engine and device measurements separately.

For moving targets, camera clearance, static instance budgets or game-specific
undo and resume use [sweeps and team revisions](../../../harness/cli/lib/project/production/STUDIO.md#sweeps-rendering-and-team-revisions).
Measure construction cost and image parity as well as frame time. Keep fixed-view
culling restricted to unshadowed locked shots and restore full geometry on cuts.


【手机端】手机版（纯 Java，无 Python/Node/.NET 运行时）跑不了本技能的运行时部分：做不了，产物回电脑出——在本技能说明里如实标注「做不了，产物回电脑出」，不许假装。提示词级方法（口径句、检查铁律）可同步进手机版 system 提示。
