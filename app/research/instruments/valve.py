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
# body
hexb=cyl(1.02,-1.92,-1.02,brass,n=6,bev=.07,name='body'); hexb.rotation_euler=(0,0,math.radians(30)); cyl(.80,-1.02,-.90,brass,name='neck'); cyl(.66,-2.06,-1.92,brass,name='foot'); nut=cyl(.72,-.92,-.74,steel,n=6,bev=.04,name='nut')
# pipes: copper, a glass window each side with brass ferrules
for s in (-1,1):
    a,b=(.86,1.30) if s>0 else (-1.30,-.86); cyl(.50,a,b,brass,axis='x',z=-1.47,bev=.05,name='sock'); a,b=(1.26,1.50) if s>0 else (-1.50,-1.26); cyl(.36,a,b,copper,axis='x',z=-1.47,bev=.01)
    for q in (1.50,2.62): a,b=(q,q+.16) if s>0 else (-q-.16,-q); cyl(.45,a,b,brass,axis='x',z=-1.47,bev=.035,name='ferrule')
    a,b=(1.6,2.68) if s>0 else (-2.68,-1.6)
    g=cyl(.37,a,b,glass,axis='x',z=-1.47,bev=0,name='sight'); so=g.modifiers.new('s','SOLIDIFY'); so.thickness=.045; so.offset=-1
    fl=cyl(.30,a,b,fluid,axis='x',z=-1.47,bev=0,name='fluid')
    a,b=(2.74,6) if s>0 else (-6,-2.74); cyl(.36,a,b,copper,axis='x',z=-1.47,bev=.01,name='pipe')
# coil
cyl(1.40,-.74,-.56,black,bev=.05,name='fl0'); cyl(1.40,1.06,1.24,black,bev=.05,name='fl1'); cyl(1.02,-.56,1.06,core,bev=0,name='core')
w=.0575; helix(1.115,-.56+w*.6,1.06-w*.6,(1.62-1.2*w)/(2*w*1.10),w,copperwire,'coil')
# collar + glass dome
cyl(.78,1.24,1.35,chrome,bev=.035,name='collar'); cyl(.70,1.35,1.48,brass,n=6,bev=.03,name='collar2')
R=.56; H0=2.58; dome=[(R,1.44)]+[(R,H0)]+[(R*math.cos(a),H0+R*math.sin(a)) for a in np.linspace(0,math.pi/2,24)[1:]]; dome[-1]=(1e-4,H0+R)
ri=R-.05; inner=[(ri*math.cos(a) if a<math.pi/2 else 1e-4,H0+ri*math.sin(a)) for a in np.linspace(math.pi/2,0,24)]+[(ri,1.44)]
g=lathe(dome+inner,glass,name='dome'); 
bpy.context.view_layer.objects.active=g; g.select_set(True); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.normals_make_consistent(inside=False); bpy.ops.object.mode_set(mode='OBJECT')
satin=mat('satin',**{'Base Color':(.90,.91,.93,1),'Metallic':1,'Roughness':.33}); noise_bump(satin,26,.02,(.27,.38),(1,1,10))
r=.40; pl=lathe([(1e-4,-.95),(r,-.95),(r,.02),(r-.035,.04),(r-.035,.10),(r,.12),(r,.40),(r-.07,.47),(.17,.49),(.16,.43),(1e-4,.41)],satin,name='plunger')
band=lathe([(r+.004,.19),(r+.014,.20),(r+.014,.30),(r+.004,.31)],copperwire,name='band'); band.parent=pl
Z={'down':1.38,'up':2.06}; TOP=3.07
sprg=helix(.22,0,1,6.5,.026,chrome,'spring')
def setp(z,frame=None):
    pl.location.z=z; a=z+.45; sprg.location.z=a; sprg.scale=(1,1,(TOP-a))
    if frame is not None:
        for o in (pl,sprg): o.keyframe_insert('location',frame=frame); o.keyframe_insert('scale',frame=frame)
# camera
cam=link(bpy.data.objects.new('cam',bpy.data.cameras.new('cam'))); S.camera=cam; cam.location=(0,-14.6,3.0); cam.data.lens=85; d=Vector((0,0,.52))-cam.location; cam.rotation_euler=d.to_track_quat('-Z','Y').to_euler(); cam.data.sensor_width=36; cam.data.dof.use_dof=True; cam.data.dof.focus_distance=d.length-1.0; cam.data.dof.aperture_fstop=5.6
# lights
def area(name,loc,size,power,color=(1,1,1),aim=(0,0,.3)):
    l=bpy.data.lights.new(name,'AREA'); l.shape='RECTANGLE'; l.size,l.size_y=size; l.energy=power; l.color=color; o=link(bpy.data.objects.new(name,l)); o.location=loc; o.rotation_euler=(Vector(aim)-Vector(loc)).to_track_quat('-Z','Y').to_euler(); return o
L={'k0':[area('top',(0,-1.5,8),(5,3.5),260),area('rimL',(-5.5,4.5,2),(1,7),300,(1,.93,.86)),area('rimR',(5.5,4.5,2),(1,7),300,(.86,.93,1)),area('under',(0,-7,-6),(8,2.5),110)]}
for i,az in enumerate((-72,-36,0,36,72)):
    a=math.radians(az); L[f'k{i+1}']=[area(f'strip{i}',(9.5*math.sin(a),-9.5*math.cos(a),2.2),(.9,7.5),420)]
w=bpy.data.worlds.new('w'); S.world=w; w.use_nodes=True; w.node_tree.nodes['Background'].inputs[0].default_value=(0,0,0,1)
S.render.engine='CYCLES'; cy=S.cycles; cy.device='CPU'; cy.samples=SPP; cy.use_adaptive_sampling=True; cy.adaptive_threshold=.02; cy.use_denoising=True; cy.denoiser='OPENIMAGEDENOISE'; cy.max_bounces=14; cy.transmission_bounces=12; cy.glossy_bounces=8; cy.caustics_refractive=False; cy.caustics_reflective=False; cy.sample_clamp_indirect=6; cy.blur_glossy=.5
S.render.resolution_x=S.render.resolution_y=RES; S.render.film_transparent=True; S.view_settings.view_transform='Standard'; S.render.image_settings.file_format='OPEN_EXR'; S.render.image_settings.color_mode='RGBA'; S.render.image_settings.color_depth='16'; S.render.threads_mode='AUTO'
def emit(m,color,strength): b=m.node_tree.nodes['Principled BSDF']; b.inputs['Emission Color'].default_value=(*color,1); b.inputs['Emission Strength'].default_value=strength
import time
for st in STATES:
    pl.animation_data_clear(); sprg.animation_data_clear(); S.render.use_motion_blur=False; S.frame_set(1)
    if st=='mid': setp(Z['down']+.06,0); setp(Z['up']-.02,2); S.render.use_motion_blur=True; S.render.motion_blur_shutter=1.7; S.frame_set(1)
    else: setp(Z[st])
    crop=st!='down'; S.render.use_border=crop; S.render.use_crop_to_border=False
    if crop: S.render.border_min_x,S.render.border_max_x,S.render.border_min_y,S.render.border_max_y=.38,.62,.60,.99
    for p in WANT:
        t=time.time()
        for k,v in L.items():
            for o in v: o.hide_render=(k!=p)
        emit(copperwire,(1,.20,.03),.34 if p=='glow' else 0); emit(core,(1,.27,.05),30 if p=='glow' else 0); emit(fluid,(.40,.80,1.),1.1 if p=='flow' else 0)
        S.render.filepath=f'{OUT}/{st}_{p}.exr'; bpy.ops.render.render(write_still=True); print('DONE',st,p,'%.0fs'%(time.time()-t),flush=True)
