"""Recolor only the generated set, then save to the new variant directory."""
import bpy
import json
import sys
from pathlib import Path

out = Path(sys.argv[sys.argv.index('--') + 1])
spec = json.loads((out / 'recipe.json').read_text(encoding='utf-8'))
mat = bpy.data.materials['Glaze']
rgba = (*mat['color_' + spec['glaze']], 1)
mat.diffuse_color = rgba
mat.node_tree.nodes.get('Principled BSDF').inputs['Base Color'].default_value = rgba
bpy.ops.wm.save_as_mainfile(filepath=str(out/'studio.blend'), relative_remap=False)
bpy.context.scene.render.filepath = '//preview.png'
bpy.ops.render.render(write_still=True)
