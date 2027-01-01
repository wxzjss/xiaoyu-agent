---
name: ga-threejs
description: Game-Anything 子技能摘录：threejs。
when: 做游戏对应环节（设计/美术/音频/关卡/验证等）且已决定走 ga 链路时用。
hidden: true
---
【运行前提】摘录自 HKUDS/Game-Anything integrations/skills。依赖 Node/npm 与 ga CLI；无 ga 时只借鉴方法、如实说跑不了。


For a requested [WebGL2 effect](../../../harness/capabilities/README.md#webgl2-effects),
use the effects builder. Match the brief to creation.choices under effects
or pass its exact folio ID. For existing Web games preview and apply the
managed binding yourself when the entry is safe. Check the actual overlay,
game input and frame cost. Keep the MIT notice and avoid double mounting.

# Make the next move legible in 3D

Pick one approach where the player must judge distance. Put a familiar object on the ground near the decision point. A shadow or a base ring can reveal which surface a floating object belongs to. Bloom alone rarely will.

**Choose a renderer once.** Keep an existing engine if it works. In a blank project, the local renderer from `use_part` (ID `three` or the helper `scene`) returns ready-to-import GameHub modules alongside its own import. Add the static imports you need in the main HTML module or its sibling entry file. The first host play or scene inspection supplies just those sources, dependencies and notices for offline delivery. A hand-built projection can be cheaper for a constrained view.

**Sculpt an art asset.** Search for 拉面摊, 珠宝甲虫, 天文台, 鲸鱼, 锦鲤, 蘑菇屋, 狐狸面具, 复古相机, 玻璃花房 or 鸟居. Try the returned turn button with `preview_part`. For example, after `use_part` with `iris-beetle`, import `createBeetle` from the returned path. Use `const beetle = createBeetle(THREE)`, add `beetle.object` to the scene and call `beetle.update(elapsedSeconds)` each frame. Keep studio lights and orbit controls out of gameplay unless the player needs them. Call `beetle.dispose()` on removal. Check the silhouette at gameplay size and the reverse angle before spending more geometry on trim.

**Use an interactive art scene.** Search for 水墨长卷, 像素列车, 漫画重拳, 皮影游龙, 彩窗光路, 双曲镶嵌, 音画合成器, 黏土生物, 哥特穹顶 or 折纸群鸟. Preview the returned action and test a second input. Use the supplied demo as an integration reference. Forward pointer events in 1200 × 720 coordinates, update with delta and elapsed seconds, and render using your own Three.js renderer. Check the exposed state for the game objective. Start audio from a user gesture. Keep the shared printroom dependency. Release the scene on exit.

**Match the effect to the interaction.** For a moving light, parent the rig to the thing that moves. For planar reflections, update after camera motion and before the main render. On a tight frame budget, a simple ground mark can communicate height more clearly. For custom fog shaders, clone the engine fog uniforms as well as declaring the fog chunks. If distant objects turn white over several frames, compare `scene.fog.color.getHexString()` before and after ten draws. Three writes output colors back to uniforms. Assign `material.uniforms.fogColor = { value: scene.fog.color.clone() }` so conversion cannot change the scene itself. Keep the mirror enabled while checking the fix.

**Stage the decision.** When a player misses a blocked berth, search `find_parts` for “潮汐码头”. Run `preview_part` with id `tidal-docks` and steps `["button"]`. Compare the raised and lowered bars. After `use_part`, import `createDocks` from the returned path. Add `const port = createDocks(THREE, {draft: 1.6})` and `scene.add(port.object)`. In the game loop use `const readings = port.update(tide, seconds)`. Match the displayed clearance to the game's own pass condition. Release shared geometry once with `port.dispose()`.

Use `inspect_scene` on desktop and phone. Check depth at high and low water with the camera facing across the gates. If the bar disappears against the pier, adjust the camera or silhouette and repeat the original input. Test whether an unfamiliar player now picks a navigable berth. For an editable landmark follow [Blender export and import](../ga-blender/SKILL.md).

**A state change in the scene.** A flat sign on a closed gate can disappear into a detailed backdrop. A gate lit by a single lamp can show that it just unlocked. Here the player action changes the light and the physical opening together. The example uses the lighting export in the renderer's local import menu.

```js
const entry = createLighting({THREE, positions:[[0,2,0]], ambient:0, sunPower:0});
gateFrame.add(entry.object);
function setOpen(open) {
  entry.lamps[0].visible = open;
  gateLeaf.rotation.y = open ? Math.PI / 2 : 0;
  collider.enabled = !open;
}
```

At distance, emissive panels can work for a fraction of the lighting cost. Check whether turning off the lamp changes the player's next move. If the open gate alone reads well, leave it alone.

**Spend detail where it changes a decision.** Keep navigation landmarks distinct at thumbnail size. Repeated geometry works for the backdrop. Where players need to distinguish paths, vary silhouette and spacing before adding more textures. [Compare local scene parts and their costs](references/scene-choices.md).

**Test motion before decoration.** At full speed, turn late, stop, then approach from the other side. Check whether the camera exposes the safe landing in time. Repeat at phone width. If a turn works only on a fast device, compare elapsed time and simulation steps before changing the route. See [camera feel](../ga-camera-feel/SKILL.md) and [physics tuning](../ga-physics-tuning/SKILL.md).

For deforming surfaces, player-controlled vortices, suspension, leg placement or structural breakage, try the [simulation examples](../ga-simulation/SKILL.md).


【手机端】手机版（纯 Java，无 Python/Node/.NET 运行时）跑不了本技能的运行时部分：做不了，产物回电脑出——在本技能说明里如实标注「做不了，产物回电脑出」，不许假装。提示词级方法（口径句、检查铁律）可同步进手机版 system 提示。
