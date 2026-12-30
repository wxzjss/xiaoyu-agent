"""Fixed offline product scene. Blender runs this file in a fresh background process."""
import bpy
import json
import math
import sys
from pathlib import Path
from mathutils import Vector

out = Path(sys.argv[sys.argv.index('--') + 1])
spec = json.loads((out / 'recipe.json').read_text(encoding='utf-8'))
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'
scene.unit_settings.scale_length = 0.01
scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.cycles.samples = 24
scene.cycles.use_denoising = True
scene.render.resolution_x, scene.render.resolution_y = (960, 960) if spec['format']=='square' else (864, 1080)
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'PNG'
scene.view_settings.view_transform = 'AgX'
scene.view_settings.look = 'AgX - Medium High Contrast'
scene.world = bpy.data.worlds.new('Studio sky')
scene.world.color = (.25, .28, .33)
product = bpy.data.collections.new('01 · Ceramic set')
studio = bpy.data.collections.new('02 · Studio')
for group in (product,studio): scene.collection.children.link(group)


def material(name,color,roughness=.28,metal=0):
    mat=bpy.data.materials.new(name)
    mat.use_nodes=True
    mat.diffuse_color=(*color,1)
    node=mat.node_tree.nodes.get('Principled BSDF')
    node.inputs['Base Color'].default_value=(*color,1)
    node.inputs['Roughness'].default_value=roughness
    node.inputs['Metallic'].default_value=metal
    return mat


palette={'jade':(.044,.235,.195),'cobalt':(.021,.065,.28),'clay':(.47,.096,.04),'ivory':(.88,.76,.56)}
glaze=material('Glaze',palette[spec['glaze']],.21)
for key,color in palette.items(): glaze['color_'+key]=color
cream=material('Porcelain',(.83,.73,.54),.22)
brass=material('Brushed brass',(.86,.49,.16),.24,.86)
coffee=material('Espresso',(.046,.011,.003),.13)
foam=material('Crema',(.41,.15,.04),.36)
paper=material('Limestone',(.54,.43,.31),.73)


def mesh(name,verts,faces,mats,indices=None,group=product):
    me=bpy.data.meshes.new(name)
    me.from_pydata(verts,[],faces)
    me.update()
    obj=bpy.data.objects.new(name,me)
    group.objects.link(obj)
    for mat in mats: me.materials.append(mat)
    for i,f in enumerate(me.polygons):
        f.use_smooth=True
        if indices: f.material_index=indices[i]
    return obj


def lathe(name,profile,mats,finish,flute=False):
    # Cross section from underside to rim and back down the open interior.
    n=256
    verts=[]; faces=[]; indices=[]
    for i,(r,z) in enumerate(profile):
        for j in range(n):
            a=math.tau*j/n
            relief=.055*(1+math.cos(32*a)) if flute and 5<=i<=9 else 0
            verts.append(((r+relief)*math.cos(a),(r+relief)*math.sin(a),z))
        if i:
            for j in range(n):
                k=(j+1)%n; b=(i-1)*n
                faces.append((b+j,b+k,b+n+k,b+n+j));indices.append(finish(i))
    faces.extend([tuple(reversed(range(n))),tuple(range(len(verts)-n,len(verts)))])
    indices.extend([finish(1),finish(len(profile))])
    return mesh(name,verts,faces,mats,indices)


angle=.51
u=Vector((math.cos(angle),math.sin(angle),0));v=Vector((-u.y,u.x,0))
kind=spec.get('product','cup')

def solid(name,profile,mat):
    return lathe(name,profile,[mat],lambda i:0)


def round_band(name,r,z,width,mat):
    section=[(r+width*math.cos(a),z+width*math.sin(a)) for a in [math.tau*i/24 for i in range(24)]]
    # A closed torus, with no cap across the opening.
    verts=[];faces=[]
    for i,(radius,height) in enumerate(section):
        for j in range(128):
            t=math.tau*j/128
            verts.append((radius*math.cos(t),radius*math.sin(t),height))
            a=i*128; b=(i+1)%24*128; k=(j+1)%128
            faces.append((a+j,a+k,b+k,b+j))
    return mesh(name,verts,faces,[mat])


if kind=='perfume':
    product.name='01 · Perfume'
    glass=material('Clear glass',(.96,.99,1),.055)
    bsdf=glass.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Transmission Weight'].default_value=1
    bsdf.inputs['IOR'].default_value=1.48
    scene.cycles.max_bounces=12
    scene.cycles.transmission_bounces=10
    scene.cycles.samples=48
    scene.cycles.use_adaptive_sampling=True
    solid('Flacon',[(2.5,.1),(2.85,.02),(3.02,.02),(3.19,.1),(3.28,.25),(3.3,.42),(3.3,6.95),(3.27,7.13),(3.15,7.25),(2.98,7.32),(1.14,7.4),(.94,7.55),(.94,8.06),(.73,8.06),(.73,7.45),(.96,7.21),(2.81,7.08),(3.0,6.9),(3.04,1.05),(2.94,.92),(2.75,.85),(2.32,.85)],glass)
    solid('Essence',[(2.68,.87),(2.9,.94),(3.015,1.1),(3.015,6.36),(2.97,6.31),(2.5,6.3)],glaze)
    solid('Collar',[(.86,7.49),(1.03,7.49),(1.09,7.54),(1.09,8.5),(1.03,8.55)],brass)
    solid('Stopper',[(1.63,8.42),(1.77,8.48),(1.82,8.56),(1.82,10.66),(1.77,10.74),(1.66,10.79),(1.48,10.79)],glaze)
    round_band('Cap inlay',1.81,8.72,.035,brass)
    round_band('Base inlay',3.3,1.32,.035,brass)
    round_band('Shoulder inlay',3.3,6.55,.035,brass)
    # A separate curved porcelain medallion with a metallic bezel.
    for name,rad,offset,mat in [('Bezel',1.26,3.31,brass),('Medallion',1.17,3.36,cream)]:
        obj=solid(name,[(rad-.06,0),(rad,.02),(rad,.05),(rad-.04,.075)],mat)
        obj.location=-v*offset+Vector((0,0,3.98))
        obj.rotation_euler=(-v).to_track_quat('Z','Y').to_euler()
    for i in range(3):
        mark=solid('Petal '+str(i),[(.16,0),(.18,.015),(.16,.04)],brass)
        mark.scale.y=2.25
        mark.location=-v*3.43+u*((i-1)*.38)+Vector((0,0,4.15 if i==1 else 3.88))
        mark.rotation_euler=(-v).to_track_quat('Z','Y').to_euler()
        mark.rotation_euler.rotate_axis('Z',(1-i)*.55)
elif kind=='can':
    product.name='01 · Beverage'
    metal=material('Satin aluminium',(.68,.7,.73),.27,1)
    inset=material('Recess',(.12,.13,.135),.36,.88)
    glaze.node_tree.nodes.get('Principled BSDF').inputs['Metallic'].default_value=.48
    solid('Can',[(2.13,.23),(2.44,.17),(2.58,.055),(2.66,.055),(2.78,.24),(3.15,.54),(3.26,.7),(3.3,.85),(3.3,10.77),(3.28,10.91),(3.19,11.08),(2.85,11.53),(2.79,11.68),(2.79,11.9),(2.57,11.9)],glaze)
    round_band('Foot',2.62,.1,.095,metal)
    round_band('Rolled rim',2.78,12,.112,metal)
    solid('Lid',[(2.52,11.8),(2.73,11.9),(2.76,12),(2.61,12.035),(2.48,11.95),(2.41,11.93),(2.18,12.005),(1.9,12.005)],metal)
    score=round_band('Scored opening',.87,12.01,.027,inset);score.scale.x=.84;score.scale.y=1.08;score.location.y=-1.08
    tab=round_band('Pull tab',.68,12.115,.145,metal);tab.scale=(.89,1.3,.48);tab.location.y=.68
    solid('Rivet',[(.21,12.01),(.24,12.07),(.22,12.18),(.17,12.21)],metal)
    for i in range(3):
        round_band('Pinstripe '+str(i),3.29,1.24+i*.18,.04,cream)
    for i in range(6):
        verts=[];faces=[]
        for j in range(257):
            t=math.tau*j/256
            h=4.22+i*.43+.67*math.sin(t*2+.35*i)+.22*math.sin(t*3)
            for dz in [0,.115]:verts.append((3.311*math.cos(t),3.311*math.sin(t),h+dz))
            if j:faces.append((2*j-2,2*j,2*j+1,2*j-1))
        mesh('Wave '+str(i),verts,faces,[cream if i%2==0 else brass])
    round_band('Neck stripe',3.29,10.35,.035,cream)
else:
    lathe('Saucer',[(2.5,.08),(3.3,.08),(3.4,.01),(3.6,.01),(3.75,.09),(5.6,.23),(6.7,.54),(7.28,.83),(7.43,.95),(7.45,1.04),(7.4,1.11),(7.28,1.14),(6.52,.88),(5.65,.65),(4.4,.5),(3.3,.48),(3.2,.42),(2.7,.42)],[glaze,brass],lambda i:1 if i==11 else 0)
    lathe('Cup',[(1.9,.49),(2.35,.42),(2.54,.44),(2.64,.57),(2.7,.84),(2.8,1.05),(3.03,1.6),(3.34,2.6),(3.66,4.15),(3.76,5.25),(3.84,5.53),(3.86,5.92),(3.88,6.05),(3.84,6.13),(3.75,6.16),(3.67,6.1),(3.64,5.9),(3.55,4.2),(3.25,2.75),(2.87,1.7),(2.6,1.22),(2.3,1.02),(1.9,.94)],[glaze,cream,brass],lambda i:2 if i in [13,14] else int(i>=15),True)
    lathe('Coffee',[(3.43,5.55),(3.61,5.64),(3.62,5.70),(3.57,5.665),(3.46,5.66),(3.36,5.66),(3.2,5.66)],[coffee,foam],lambda i:int(3<=i<=5))
    # Curved handle with a continuous elliptical grip facing camera-right.
    verts=[];faces=[]
    for i in range(81):
        a=math.pi*i/80
        center=u*(3.32+2.32*math.sin(a)-.36*i/80)+Vector((0,0,3.48+1.65*math.cos(a)))
        normal=(u*(1.65*math.sin(a))+Vector((0,0,2.32*math.cos(a)-.36/math.pi))).normalized()
        for j in range(32):
            t=math.tau*j/32
            verts.append(center+.46*math.cos(t)*normal+.56*math.sin(t)*v)
            if i:
                b=(i-1)*32;k=(j+1)%32
                faces.append((b+j,b+k,b+k+32,b+j+32))
    handle=mesh('Handle',verts,faces,[glaze]);handle.data.flip_normals()
    # A separate spoon resting on the table, with a shallow concave bowl.
    verts=[];faces=[]
    for i in range(1,17):
        r=i/16
        for j in range(64):
            t=math.tau*j/64
            verts.append((1.88*r*math.cos(t),1.25*r*math.sin(t)*(1-.17*r*math.cos(t)),.08+.39*r*r))
            if i>1:
                b=(i-2)*64;k=(j+1)%64
                faces.append((b+j,b+64+j,b+64+k,b+k))
    faces.append(tuple(range(64)))
    spoon=mesh('Spoon bowl',verts,faces,[brass]);spoon.location=-4.2*u-9*v;spoon.rotation_euler.z=.51
    spoon.modifiers.new('Thickness','SOLIDIFY').thickness=.06
    spoon.modifiers.new('Soft rim','BEVEL').width=.025
    verts=[];faces=[]
    for i in range(65):
        t=i/64;z=.42-.29*math.sin(math.pi*t/2);width=.19+.24*t**4
        if i>61:width*=math.sqrt(1-((i-61)/3.1)**2)
        for j in range(16):
            a=math.tau*j/16;verts.append((1.75+8*t,width*math.cos(a),z+.095*math.sin(a)))
            if i:
                b=(i-1)*16;k=(j+1)%16;faces.append((b+j,b+k,b+k+16,b+j+16))
    faces.extend([tuple(reversed(range(16))),tuple(range(1024,1040))]);stem=mesh('Spoon handle',verts,faces,[brass]);stem.location=spoon.location;stem.rotation_euler.z=.51
# Seamless cyclorama in camera coordinates.
path=[(-55,0),(14,0)]
for i in range(1,33):
    theta=math.pi*i/64
    path.append((14+9*math.sin(theta),9*(1-math.cos(theta))))
path.append((23,55))
backdrop=[u*x+v*y+Vector((0,0,z)) for y,z in path for x in (-60,60)]
mesh('Surface',backdrop,[(i,i+1,i+3,i+2) for i in range(0,len(backdrop)-2,2)],[paper],group=studio)


def aim(obj,location,target):
    obj.location=location
    obj.rotation_euler=(Vector(target)-obj.location).to_track_quat('-Z','Y').to_euler()


for name,loc,power,size,tint in [('Window',(-12,-10,19),6700,9,(1,.88,.72)),('Rim',(6,10,16),4700,7,(1,.93,.82)),('Bounce',(10,-14,10),1350,11,(.78,.88,1))]:
    light=bpy.data.lights.new(name,'AREA');light.energy=power;light.size=size;light.color=tint
    obj=bpy.data.objects.new(name,light);studio.objects.link(obj);aim(obj,loc,(0,0,3))
cam=bpy.data.cameras.new('Product camera');cam.lens=57
scene.camera=bpy.data.objects.new('Product camera',cam);studio.objects.link(scene.camera)
height=spec['elevation'];a=math.radians(height)
aim(scene.camera,-v*(36*math.cos(a))+Vector((0,0,2+36*math.sin(a))),-v*1.2+Vector((0,0,2)))
if kind!='cup':
    center=Vector((0,0,5.35 if kind=='perfume' else 6.05))
    distance=26 if spec['format']=='portrait' else 29
    aim(scene.camera,center-v*(distance*math.cos(a))+Vector((0,0,distance*math.sin(a))),center)
    for name in ['Window','Rim']:
        lamp=bpy.data.lights[name];lamp.shape='RECTANGLE';lamp.size=4;lamp.size_y=16
    paper.node_tree.nodes.get('Principled BSDF').inputs['Base Color'].default_value=(.43,.38,.32,1)
scene.render.filepath='//preview.png'
bpy.ops.wm.save_as_mainfile(filepath=str(out/'studio.blend'))
bpy.ops.render.render(write_still=True)
