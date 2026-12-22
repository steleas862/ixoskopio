import bpy, math, sys, os, numpy as np
from mathutils import Vector
OUT=os.environ.get('OUT','./out'); RES=int(os.environ.get('RES','1200')); SPP=int(os.environ.get('SPP','96')); WANT=os.environ.get('PASSES','k0,k1,k2,k3,k4,k5,glow,flow').split(','); STATES=os.environ.get('STATES','down,up,mid').split(',')
os.makedirs(OUT,exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True); S=bpy.context.scene; C=bpy.context
def link(o): S.collection.objects.link(o); return o
def mat(name,**k):
    m=bpy.data.materials.new(name); m.use_nodes=True; b=m.node_tree.nodes['Principled BSDF']
    for a,v in k.items(): b.inputs[a].default_value=v
    return m
def noise_bump(m,scale,strength,rough=None,stretch=(1,1,1)):
    n=m.node_tree; b=n.nodes['Principled BSDF']; t=n.nodes.new('ShaderNodeTexNoise'); t.inputs['Scale'].default_value=scale; t.inputs['Detail'].default_value=6; c=n.nodes.new('ShaderNodeTexCoord'); mp=n.nodes.new('ShaderNodeMapping'); mp.inputs['Scale'].default_value=stretch; n.links.new(c.outputs['Object'],mp.inputs['Vector']); n.links.new(mp.outputs['Vector'],t.inputs['Vector'])
    if strength: bp=n.nodes.new('ShaderNodeBump'); bp.inputs['Strength'].default_value=strength; bp.inputs['Distance'].default_value=.02; n.links.new(t.outputs['Fac'],bp.inputs['Height']); n.links.new(bp.outputs['Normal'],b.inputs['Normal'])
    if rough: r=n.nodes.new('ShaderNodeMapRange'); r.inputs['To Min'].default_value=rough[0]; r.inputs['To Max'].default_value=rough[1]; n.links.new(t.outputs['Fac'],r.inputs['Value']); n.links.new(r.outputs['Result'],b.inputs['Roughness'])
copperwire=mat('wire',**{'Base Color':(.86,.30,.12,1),'Metallic':1,'Roughness':.24,'Coat Weight':1,'Coat Roughness':.06,'Coat Tint':(1,.72,.5,1)})
copper=mat('copper',**{'Base Color':(.93,.47,.30,1),'Metallic':1,'Roughness':.2}); noise_bump(copper,7,.05,(.12,.34),(.3,3,3))
brass=mat('brass',**{'Base Color':(.88,.62,.27,1),'Metallic':1,'Roughness':.24}); noise_bump(brass,9,.06,(.16,.36))
steel=mat('steel',**{'Base Color':(.74,.75,.77,1),'Metallic':1,'Roughness':.16,'Anisotropic':.6}); noise_bump(steel,30,.03,(.1,.24),(1,1,14))
chrome=mat('chrome',**{'Base Color':(.86,.87,.9,1),'Metallic':1,'Roughness':.07})
black=mat('nylon',**{'Base Color':(.012,.012,.014,1),'Roughness':.38,'Specular IOR Level':.55}); noise_bump(black,220,.12,(.3,.5))
glass=mat('glass',**{'Base Color':(1,1,1,1),'Roughness':0,'IOR':1.47,'Transmission Weight':1})
core=mat('core',**{'Base Color':(.30,.09,.035,1),'Metallic':1,'Roughness':.4})
fluid=mat('fluid',**{'Base Color':(.75,.88,.95,1),'Roughness':.02,'IOR':1.2,'Transmission Weight':1})
def cyl(r,z0,z1,m,n=96,bev=.03,axis='z',x=0,y=0,z=0,name='c',seg=4):
    bpy.ops.mesh.primitive_cylinder_add(vertices=n,radius=r,depth=z1-z0,location=(0,0,0)); o=C.object; o.name=name
    if axis=='z': o.location=(x,y,(z0+z1)/2)
    else: o.rotation_euler=(0,math.pi/2,0); o.location=((z0+z1)/2,y,z)
    if bev: b=o.modifiers.new('b','BEVEL'); b.width=bev; b.segments=seg; b.limit_method='ANGLE'; b.angle_limit=math.radians(40)
    o.data.materials.append(m); bpy.ops.object.shade_smooth_by_angle(angle=math.radians(35)) if n>12 else None
    return o
def lathe(profile,m,n=128,name='l'):
    v=[];f=[]
    for i in range(n):
        a=2*math.pi*i/n
        for r,z in profile: v.append((r*math.cos(a),r*math.sin(a),z))
    k=len(profile)
    for i in range(n):
        for j in range(k-1): a=i*k+j; b=((i+1)%n)*k+j; f.append((a,b,b+1,a+1))
    me=bpy.data.meshes.new(name); me.from_pydata(v,[],f); me.update(); o=link(bpy.data.objects.new(name,me)); o.data.materials.append(m)
    for p in me.polygons: p.use_smooth=True
    return o
def helix(r,z0,z1,turns,wire,m,name='h',n=96):
    cu=bpy.data.curves.new(name,'CURVE'); cu.dimensions='3D'; cu.bevel_depth=wire; cu.bevel_resolution=6; sp=cu.splines.new('POLY'); k=int(turns*n); sp.points.add(k)
    for i in range(k+1): a=2*math.pi*turns*i/k; sp.points[i].co=(r*math.cos(a),r*math.sin(a),z0+(z1-z0)*i/k,1)
    o=link(bpy.data.objects.new(name,cu)); cu.materials.append(m); 
    for s in cu.splines: s.use_smooth=True
    return o
# a flare joint: copper tube, flare nut, threads, union; the light comes from the crack between them
ring=mat('crack',**{'Base Color':(.02,.03,.04,1),'Roughness':.4})
wide=.44
cyl(wide,-6,-1.55,copper,bev=.01,name='tubeB'); cyl(.60,-1.72,-1.50,brass,bev=.05,name='sockB'); cyl(.74,-1.52,-1.36,brass,bev=.05,name='sockB2')
hx=cyl(1.16,-1.36,-.52,brass,n=6,bev=.08,name='union'); hx.rotation_euler=(0,0,math.radians(30)); cyl(.80,-.52,-.42,brass,bev=.03,name='shoulder')
# threads: a helix pressed into a cylinder
cyl(.66,-.44,.02,brass,bev=.02,name='stem'); helix(.655,-.42,.0,5.5,.046,brass,'thread')
cyl(.60,-.02,.16,ring,bev=0,name='crack')
nut=cyl(1.24,.10,1.18,brass,n=6,bev=.09,name='nut'); nut.rotation_euler=(0,0,math.radians(18)); lathe([(1.02,1.16),(.98,1.26),(.80,1.46),(.66,1.72),(.62,1.92),(.585,1.965),(.50,1.97),(.445,1.93)],brass,name='cone')
cyl(1.03,.045,.11,brass,bev=.025,name='lip')
cyl(wide,1.7,7,copper,bev=.01,name='tubeT')
# camera
cam=link(bpy.data.objects.new('cam',bpy.data.cameras.new('cam'))); S.camera=cam; cam.location=(0,-14.6,3.0); cam.data.lens=85; d=Vector((0,0,.10))-cam.location; cam.rotation_euler=d.to_track_quat('-Z','Y').to_euler(); cam.data.sensor_width=36; cam.data.dof.use_dof=True; cam.data.dof.focus_distance=d.length-1.0; cam.data.dof.aperture_fstop=5.6
# lights
def area(name,loc,size,power,color=(1,1,1),aim=(0,0,.2)):
    l=bpy.data.lights.new(name,'AREA'); l.shape='RECTANGLE'; l.size,l.size_y=size; l.energy=power; l.color=color; o=link(bpy.data.objects.new(name,l)); o.location=loc; o.rotation_euler=(Vector(aim)-Vector(loc)).to_track_quat('-Z','Y').to_euler(); return o
L={'k0':[area('top',(0,-1.5,8),(5,3.5),260),area('rimL',(-5.5,4.5,2),(1,7),300,(1,.93,.86)),area('rimR',(5.5,4.5,2),(1,7),300,(.86,.93,1)),area('under',(0,-7,-6),(8,2.5),110)]}
for i,az in enumerate((-72,-36,0,36,72)):
    a=math.radians(az); L[f'k{i+1}']=[area(f'strip{i}',(9.5*math.sin(a),-9.5*math.cos(a),2.2),(.9,7.5),420)]
w=bpy.data.worlds.new('w'); S.world=w; w.use_nodes=True; w.node_tree.nodes['Background'].inputs[0].default_value=(0,0,0,1)
S.render.engine='CYCLES'; cy=S.cycles; cy.device='CPU'; cy.samples=SPP; cy.use_adaptive_sampling=True; cy.adaptive_threshold=.02; cy.use_denoising=True; cy.denoiser='OPENIMAGEDENOISE'; cy.max_bounces=14; cy.transmission_bounces=12; cy.glossy_bounces=8; cy.caustics_refractive=False; cy.caustics_reflective=False; cy.sample_clamp_indirect=6; cy.blur_glossy=.5
S.render.resolution_x=S.render.resolution_y=RES; S.render.film_transparent=True; S.view_settings.view_transform='Standard'; S.render.image_settings.file_format='OPEN_EXR'; S.render.image_settings.color_mode='RGBA'; S.render.image_settings.color_depth='16'; S.render.threads_mode='AUTO'
def emit(m,color,strength): b=m.node_tree.nodes['Principled BSDF']; b.inputs['Emission Color'].default_value=(*color,1); b.inputs['Emission Strength'].default_value=strength
import time
for p in WANT:
    if p=='flow': continue
    t=time.time()
    for k,v in L.items():
        for o in v: o.hide_render=(k!=p)
    emit(ring,(.35,.75,1.),60 if p=='glow' else 0)
    S.render.filepath=f'{OUT}/down_{p}.exr'; bpy.ops.render.render(write_still=True); print('DONE',p,'%.0fs'%(time.time()-t),flush=True)
