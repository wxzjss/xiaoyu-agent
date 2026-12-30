"""Only invoked on the fresh output of the bundled scene builder."""
import bpy
import json
import sys
from pathlib import Path

folder=Path(sys.argv[sys.argv.index('--')+1])
scene=bpy.context.scene
spec=json.loads((folder/'recipe.json').read_text(encoding='utf-8'))
name,count={'cup':('Ceramic set',6),'perfume':('Perfume',12),'can':('Beverage',17)}[spec.get('product','cup')]
product=bpy.data.collections.get('01 · '+name)
if not product or not scene.camera or len(product.objects)!=count or len(bpy.data.lights)!=3:
    raise ValueError('Incomplete studio')
for obj in product.objects:
    if obj.type!='MESH' or not obj.data.polygons or obj.data.validate():
        raise ValueError('Invalid product geometry')
    obj.select_set(True)
for obj in scene.objects:
    if obj.name not in product.objects: obj.select_set(False)
# GLB uses metres. The editable scene uses centimetres. Export a scaled copy in memory.
for obj in product.objects:
    obj.scale*=.01
    obj.location*=.01
scene.unit_settings.scale_length=1
bpy.context.view_layer.update()
result=bpy.ops.export_scene.gltf(filepath=str(folder/'product.glb'),export_format='GLB',use_selection=True,export_apply=True)
if 'FINISHED' not in result: raise ValueError('No GLB')
import hashlib
geometry = hashlib.sha256()
for obj in sorted(product.objects, key=lambda item: item.name):
    geometry.update(repr((obj.name, tuple(obj.location), [tuple(v.co) for v in obj.data.vertices], [tuple(f.vertices) for f in obj.data.polygons])).encode())
(folder/'check.json').write_text(json.dumps({'geometry':geometry.hexdigest(),'version':bpy.app.version_string,'objects':sorted(obj.name for obj in product.objects),'materials':sorted(mat.name for mat in bpy.data.materials),'lights':len(bpy.data.lights),'color':list(bpy.data.materials['Glaze'].diffuse_color),'camera':scene.camera.name},indent=2),encoding='utf-8')
