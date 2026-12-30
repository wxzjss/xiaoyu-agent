---
name: ga-blender
description: Game-Anything 子技能摘录：blender。
when: 做游戏对应环节（设计/美术/音频/关卡/验证等）且已决定走 ga 链路时用。
hidden: true
---
【运行前提】摘录自 HKUDS/Game-Anything integrations/skills。依赖 Node/npm 与 ga CLI；无 ga 时只借鉴方法、如实说跑不了。


# Test a moving landmark

Sketch the decision first. For a rotating signal, identify the observer's camera, the safe direction and which part moves. Test the silhouette at playing distance before spending triangles on railings.

## Make a private working copy

When a player cannot see where a beam points, try `find_parts` with “Blender 灯塔” and `preview_part` with id `watchtower` and steps `["button"]`. Use `use_part` with that id to bring the MIT source, GLB, importer and matching Three.js into the game. Inspect the [generator](../../../harness/reuse/community/watchtower/build.py). Edit the installed game copy. Run in a new background process with a fresh output name. The generator resets its own scene.

```sh
dir=game/part-watchtower/reuse/community/watchtower
blender --background --factory-startup --python-exit-code 1 --python "$dir/build.py" -- "$PWD/$dir/revision.glb"
```

On macOS the executable may be `/Applications/Blender.app/Contents/MacOS/Blender`. Without Blender, the packaged GLB still runs. Disclose that regeneration remains unchecked.

## Put it into play

```js
import * as THREE from './part-three/three.module.js'
import {loadBeacon} from './part-watchtower/reuse/community/watchtower/index.mjs'
const tower = await loadBeacon(THREE, new URL('./part-watchtower/reuse/community/watchtower/revision.glb', import.meta.url))
scene.add(tower.object)
tower.aim(Math.PI / 4, true)
```

The base is at Y=0. The beam starts along +X and rotates around +Y. Keep the light at the lantern height when editing the shaft. The reader accepts this joined, transform-applied static export. Preserve the lamp material name. Use a full glTF loader for rigs, textures or compressed meshes. A grey export calls for checking the Principled BSDF base color. A missing model calls for checking the URL and the GLB response before changing the camera.

Open the returned example with `play_game`, then test the actual game with `inspect_scene`. Check beam on, off and edge-on, including portrait. Retain a fallback direction cue. Dispose on teardown. Compare an original input with `replay_guest`, then check a fresh player's direction choice when authorized. See [3D staging](../ga-threejs/SKILL.md).


【手机端】手机版（纯 Java，无 Python/Node/.NET 运行时）跑不了本技能的运行时部分：做不了，产物回电脑出——在本技能说明里如实标注「做不了，产物回电脑出」，不许假装。提示词级方法（口径句、检查铁律）可同步进手机版 system 提示。
