# Shared workshop: materials with wear, a room to reflect, lights, camera, render loop. Used by valve2, relay2, leak2.
import bpy, math, os, time, numpy as np, cv2
from mathutils import Vector
OUT=os.environ.get('OUT','out2'); RES=int(os.environ.get('RES','1100')); SPP=int(os.environ.get('SPP','64')); WANT=os.environ.get('PASSES','k0,k1,k2,k3,k4,k5,glow,flow,depth').split(','); STATES=os.environ.get('STATES','down,up,mid').split(',')
os.makedirs(OUT,exist_ok=True); rng=np.random.default_rng(5)
bpy.ops.wm.read_factory_settings(use_empty=True); S=bpy.context.scene; C=bpy.context
def link(o): S.collection.objects.link(o); return o
# ---- wear map: R scratches, G smudges, B dust
def wear():
    n=2048; a=np.zeros((n,n),np.uint8)
    for i in range(1150):
        p=rng.uniform(0,n,2); th=rng.choice([rng.normal(.4,.35),rng.uniform(0,math.pi)]); L=rng.exponential(95)+18; k=rng.normal(0,.0016); pts=[]
        for t in np.linspace(0,L,14): pts.append(p+np.array([math.cos(th+k*t),math.sin(th+k*t)])*t)
        cv2.polylines(a,[np.int32(np.array(pts)*8)],False,int(rng.uniform(50,235)),1,cv2.LINE_AA,3)
    s=np.zeros((n,n),np.float32)
    for sc,w in((9,.2),(28,.3),(90,.5)): q=cv2.GaussianBlur(rng.standard_normal((n,n)).astype(np.float32),(0,0),sc); s+=w*(q/q.std())
    y,x=np.mgrid[0:n,0:n].astype(np.float32)
    for i in range(16):   # fingers
        cx,cy=rng.uniform(150,n-150,2); r=rng.uniform(70,110); d=np.hypot((x-cx)/r,(y-cy)/(r*1.35)); m=d<1.2; ridges=.5+.5*np.sin(np.hypot(x-cx+30,y-cy-60)*.62+2*np.sin((x-cx)/38)); s+=np.where(m,np.clip(1.15-d,0,1)*ridges*1.6,0)
    s=np.clip(.35+.22*s,0,1); d=np.zeros((n,n),np.uint8)
    for i in range(2600): c=rng.integers(0,n,2); cv2.circle(d,(int(c[0]),int(c[1])),int(rng.choice([1,1,1,2])),int(rng.uniform(60,255)),-1,cv2.LINE_AA)
    im=bpy.data.images.new('wear',n,n,float_buffer=False); im.colorspace_settings.name='Non-Color'; o=np.ones((n,n,4),np.float32); o[...,0]=a/255.; o[...,1]=s; o[...,2]=cv2.GaussianBlur(d,(0,0),.7)/255.; im.pixels.foreach_set(o.ravel()); im.pack(); return im
WEAR=wear()
def math_(t,op,a,b=None):
    q=t.nodes.new('ShaderNodeMath'); q.operation=op
    for i,v in enumerate((a,b)):
        if v is None: continue
        if isinstance(v,(int,float)): q.inputs[i].default_value=v
        else: t.links.new(v,q.inputs[i])
    return q.outputs[0]
def surface(name,color,metal=1,rough=.2,scale=.22,scratch=.5,smudge=.16,dust=.4,wear=.35,vary=.10,vscale=2.2,lines=None,grain=0,**extra):
    """color; roughness; scale of the wear map; how much of each; worn edges; colour drift; lines=(axis 'X'|'Y'|'Z'|'R', per unit, depth): marks of the tool that cut it."""
    m=bpy.data.materials.new(name); m.use_nodes=True; t=m.node_tree; L=t.links; b=t.nodes['Principled BSDF']; b.inputs['Metallic'].default_value=metal
    for a,v in extra.items(): b.inputs[a.replace('_',' ')].default_value=v
    co=t.nodes.new('ShaderNodeTexCoord'); mp=t.nodes.new('ShaderNodeMapping'); mp.inputs['Scale'].default_value=(scale,)*3; mp.inputs['Location'].default_value=tuple(rng.uniform(0,1,3)); mp.inputs['Rotation'].default_value=(.13,.21,.4); L.new(co.outputs['Object'],mp.inputs['Vector'])
    im=t.nodes.new('ShaderNodeTexImage'); im.image=WEAR; im.projection='BOX'; im.projection_blend=.25; L.new(mp.outputs['Vector'],im.inputs['Vector']); sp=t.nodes.new('ShaderNodeSeparateColor'); L.new(im.outputs['Color'],sp.inputs['Color']); scr,smu,du=sp.outputs[0],sp.outputs[1],sp.outputs[2]
    # worn edges: where the rounded normal leaves the flat one
    bv=t.nodes.new('ShaderNodeBevel'); bv.samples=6; bv.inputs['Radius'].default_value=.055; ge=t.nodes.new('ShaderNodeNewGeometry'); dt=t.nodes.new('ShaderNodeVectorMath'); dt.operation='DOT_PRODUCT'; L.new(bv.outputs['Normal'],dt.inputs[0]); L.new(ge.outputs['Normal'],dt.inputs[1]); ed=math_(t,'MULTIPLY',math_(t,'SUBTRACT',1.0,dt.outputs['Value']),7.0); ed=math_(t,'MULTIPLY',math_(t,'MINIMUM',ed,1.0),math_(t,'ADD',smu,.35)); ed=math_(t,'MULTIPLY',ed,wear)
    r=math_(t,'ADD',math_(t,'ADD',rough-smudge*.4,math_(t,'MULTIPLY',smu,smudge)),math_(t,'MULTIPLY',scr,.12*scratch)); r=math_(t,'SUBTRACT',r,math_(t,'MULTIPLY',ed,.05)); r=math_(t,'MAXIMUM',r,.03); L.new(r,b.inputs['Roughness'])
    # colour: drifts slowly, brighter on worn edges
    nz=t.nodes.new('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value=vscale; nz.inputs['Detail'].default_value=5; L.new(co.outputs['Object'],nz.inputs['Vector'])
    mx=t.nodes.new('ShaderNodeMix'); mx.data_type='RGBA'; c=np.array(color); mx.inputs['A'].default_value=(*(c*(1-vary*1.6)*np.array([1,.93,.84])).clip(0,1),1); mx.inputs['B'].default_value=(*(c*(1+vary*.6)).clip(0,1),1); rm=t.nodes.new('ShaderNodeMapRange'); rm.inputs['From Min'].default_value=.36; rm.inputs['From Max'].default_value=.62; L.new(nz.outputs['Fac'],rm.inputs['Value']); L.new(rm.outputs['Result'],mx.inputs['Factor'])
    m2=t.nodes.new('ShaderNodeMix'); m2.data_type='RGBA'; L.new(mx.outputs['Result'],m2.inputs['A']); m2.inputs['B'].default_value=(*(c*1.12+.05).clip(0,1),1); L.new(ed,m2.inputs['Factor']); L.new(m2.outputs['Result'],b.inputs['Base Color'])
    # relief: scratches, tool marks, grain
    h=math_(t,'MULTIPLY',scr,-.35*scratch)
    if lines:
        ax,per,dep=lines; sx=t.nodes.new('ShaderNodeSeparateXYZ'); L.new(co.outputs['Object'],sx.inputs['Vector'])
        if ax=='R': v=math_(t,'SQRT',math_(t,'ADD',math_(t,'MULTIPLY',sx.outputs[0],sx.outputs[0]),math_(t,'MULTIPLY',sx.outputs[1],sx.outputs[1])))
        else: v=sx.outputs['XYZ'.index(ax)]
        n1=t.nodes.new('ShaderNodeTexNoise'); n1.noise_dimensions='1D'; n1.inputs['Scale'].default_value=per; n1.inputs['Detail'].default_value=6; L.new(v,n1.inputs['W']); h=math_(t,'ADD',h,math_(t,'MULTIPLY',n1.outputs['Fac'],dep))
    if grain: g=t.nodes.new('ShaderNodeTexNoise'); g.inputs['Scale'].default_value=grain; g.inputs['Detail'].default_value=3; L.new(co.outputs['Object'],g.inputs['Vector']); h=math_(t,'ADD',h,math_(t,'MULTIPLY',g.outputs['Fac'],.55))
    bp=t.nodes.new('ShaderNodeBump'); bp.inputs['Strength'].default_value=.55; bp.inputs['Distance'].default_value=.006; L.new(h,bp.inputs['Height']); L.new(bv.outputs['Normal'],bp.inputs['Normal']); L.new(bp.outputs['Normal'],b.inputs['Normal'])
    if dust:   # settles on what faces up
        sn=t.nodes.new('ShaderNodeSeparateXYZ'); L.new(ge.outputs['Normal'],sn.inputs['Vector']); up=math_(t,'MAXIMUM',sn.outputs[2],.06); f=math_(t,'MULTIPLY',math_(t,'MULTIPLY',du,up),dust); df=t.nodes.new('ShaderNodeBsdfDiffuse'); df.inputs['Color'].default_value=(.55,.52,.47,1); ms=t.nodes.new('ShaderNodeMixShader'); L.new(f,ms.inputs['Fac']); L.new(b.outputs[0],ms.inputs[1]); L.new(df.outputs[0],ms.inputs[2]); L.new(ms.outputs[0],t.nodes['Material Output'].inputs['Surface'])
    return m
brass=surface('brass',(.87,.61,.27),rough=.23,lines=('Z',22,.5),scratch=.42,vary=.10,vscale=1.3)
brassf=surface('brassface',(.87,.61,.27),rough=.25,lines=('X',30,.45),scratch=.45,vary=.10,vscale=1.3)
copper=surface('copper',(.93,.46,.29),rough=.20,lines=('Z',0.001,0),scratch=.6,vary=.22,vscale=1.7,smudge=.22)
copperx=surface('copperx',(.93,.46,.29),rough=.20,scratch=.6,vary=.22,vscale=1.7,smudge=.22)
steel=surface('steel',(.70,.71,.73),rough=.20,lines=('Z',34,.6),scratch=.6,vary=.05)
chrome=surface('chrome',(.80,.81,.83),rough=.10,scratch=.5,vary=.03,smudge=.10,dust=.2)
satin=surface('satin',(.86,.87,.89),rough=.30,lines=('Z',46,.9),scratch=.5,vary=.03)
black=surface('nylon',(.014,.014,.016),metal=0,rough=.40,scratch=.45,vary=.15,grain=170,wear=.10,dust=.55,Specular_IOR_Level=.5)
wire=surface('wire',(.84,.29,.11),rough=.24,scale=.5,scratch=.35,vary=.16,vscale=3.2,wear=0,dust=.25,Coat_Weight=.9,Coat_Roughness=.07,Coat_Tint=(1,.70,.48,1))
braze=surface('braze',(.86,.78,.60),rough=.34,scratch=.2,vary=.2,vscale=9,grain=28)
silver=surface('silver',(.93,.91,.87),rough=.22,scratch=.6,vary=.05)
glass=bpy.data.materials.new('glass'); glass.use_nodes=True; q=glass.node_tree.nodes['Principled BSDF']; q.inputs['Base Color'].default_value=(.985,1,.995,1); q.inputs['Roughness'].default_value=0; q.inputs['IOR'].default_value=1.47; q.inputs['Transmission Weight'].default_value=1
paint=bpy.data.materials.new('paint'); paint.use_nodes=True; q=paint.node_tree.nodes['Principled BSDF']; q.inputs['Base Color'].default_value=(.70,.70,.67,1); q.inputs['Roughness'].default_value=.55
rubber=surface('rubber',(.010,.010,.011),metal=0,rough=.6,scratch=.1,vary=.1,wear=0,dust=.7)
def cyl(r,z0,z1,m,n=96,bev=.03,axis='z',x=0,y=0,z=0,name='c',seg=4,rot=0):
    bpy.ops.mesh.primitive_cylinder_add(vertices=n,radius=r,depth=z1-z0,location=(0,0,0)); o=C.object; o.name=name
    if axis=='z': o.location=(x,y,(z0+z1)/2); o.rotation_euler=(0,0,rot)
    elif axis=='x': o.rotation_euler=(0,math.pi/2,0); o.location=((z0+z1)/2,y,z)
    else: o.rotation_euler=(math.pi/2,rot,0); o.location=(x,(z0+z1)/2,z)
    if bev: b=o.modifiers.new('b','BEVEL'); b.width=bev; b.segments=seg; b.limit_method='ANGLE'; b.angle_limit=math.radians(40)
    o.data.materials.append(m); bpy.ops.object.shade_smooth_by_angle(angle=math.radians(35)) if n>12 else None
    return o
def box(x0,x1,y0,y1,z0,z1,m,bev=.05,name='b'):
    bpy.ops.mesh.primitive_cube_add(size=1,location=((x0+x1)/2,(y0+y1)/2,(z0+z1)/2)); o=C.object; o.name=name; o.scale=(x1-x0,y1-y0,z1-z0); bpy.ops.object.transform_apply(location=False,scale=True); q=o.modifiers.new('b','BEVEL'); q.width=bev; q.segments=5; o.data.materials.append(m); bpy.ops.object.shade_smooth_by_angle(angle=math.radians(35)); return o
def lathe(profile,m,n=160,name='l'):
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
def helix(r,z0,z1,turns,w,m,name='h',n=96,jitter=0,ends=0):
    """jitter: every turn lies a little differently, as wound by a machine that is not perfect. ends: closed turns of a spring."""
    cu=bpy.data.curves.new(name,'CURVE'); cu.dimensions='3D'; cu.bevel_depth=w; cu.bevel_resolution=6; sp=cu.splines.new('POLY'); k=int(turns*n); sp.points.add(k); J=np.cumsum(rng.normal(0,1,int(turns)+3)); J-=np.linspace(J[0],J[-1],len(J)); J=J/max(1e-6,np.abs(J).max()); R=rng.normal(0,1,int(turns)+3)
    for i in range(k+1):
        q=turns*i/k; a=2*math.pi*q; u=i/k; j=np.interp(q,range(len(J)),J)*jitter*.6; rr=r+np.interp(q,range(len(R)),R)*jitter*.35
        if ends: s=np.interp(q,[0,ends,turns-ends,turns],[0,2*w*ends*.98/(z1-z0),1-2*w*ends*.98/(z1-z0),1]); u=s
        sp.points[i].co=(rr*math.cos(a),rr*math.sin(a),z0+(z1-z0)*u+j,1)
    o=link(bpy.data.objects.new(name,cu)); cu.materials.append(m)
    for s in cu.splines: s.use_smooth=True
    return o
def tube(points,w,m,name='t'):
    cu=bpy.data.curves.new(name,'CURVE'); cu.dimensions='3D'; cu.bevel_depth=w; cu.bevel_resolution=6; sp=cu.splines.new('BEZIER'); sp.bezier_points.add(len(points)-1)
    for b,p in zip(sp.bezier_points,points): b.co=p; b.handle_left_type=b.handle_right_type='AUTO'
    o=link(bpy.data.objects.new(name,cu)); cu.materials.append(m); return o
def word(txt,x,y,z,size,m,depth=.014,rx=90,rz=0,name='w'):
    cu=bpy.data.curves.new(name,'FONT'); cu.body=txt; cu.size=size; cu.align_x='CENTER'; cu.align_y='CENTER'; cu.extrude=depth; cu.bevel_depth=min(.012,depth*.4); cu.bevel_resolution=2; o=link(bpy.data.objects.new(name,cu)); o.location=(x,y,z); o.rotation_euler=(math.radians(rx),0,math.radians(rz)); cu.materials.append(m); return o
def torus(R,r,m,axis='z',x=0,y=0,z=0,name='o'):
    bpy.ops.mesh.primitive_torus_add(major_radius=R,minor_radius=r,major_segments=128,minor_segments=20,location=(x,y,z),rotation=(0,math.pi/2,0) if axis=='x' else (0,0,0)); o=C.object; o.name=name; o.data.materials.append(m); bpy.ops.object.shade_smooth(); return o
def camera(loc,aim,stop=6.3):
    cam=link(bpy.data.objects.new('cam',bpy.data.cameras.new('cam'))); S.camera=cam; cam.location=loc; cam.data.lens=85; d=Vector(aim)-cam.location; cam.rotation_euler=d.to_track_quat('-Z','Y').to_euler(); cam.data.sensor_width=36; cam.data.dof.use_dof=True; cam.data.dof.focus_distance=d.length-1.0; cam.data.dof.aperture_fstop=stop; return cam
def area(name,loc,size,power,color=(1,1,1),aim=(0,0,.3),soft=True):
    l=bpy.data.lights.new(name,'AREA'); l.shape='RECTANGLE'; l.size,l.size_y=size; l.energy=power; l.color=color; o=link(bpy.data.objects.new(name,l)); o.location=loc; o.rotation_euler=(Vector(aim)-Vector(loc)).to_track_quat('-Z','Y').to_euler()
    if soft:   # a real softbox is bright in the middle and falls off to its edges
        l.use_nodes=True; t=l.node_tree; e=next(n for n in t.nodes if n.type=='EMISSION'); g=t.nodes.new('ShaderNodeNewGeometry'); sx=t.nodes.new('ShaderNodeSeparateXYZ'); t.links.new(g.outputs['Parametric'],sx.inputs['Vector']); f=1.0
        for k in(0,1): u=math_(t,'SUBTRACT',sx.outputs[k],.5); u=math_(t,'MULTIPLY',math_(t,'MULTIPLY',u,u),4.0); u=math_(t,'SUBTRACT',1.0,math_(t,'MULTIPLY',u,.86)); f=math_(t,'MULTIPLY',f,u)
        t.links.new(math_(t,'MULTIPLY',f,1.75),e.inputs['Strength'])
    return o
def room():
    """The workshop the metal mirrors: windows with frames, strip lamps, shelves, a warm desk lamp."""
    H,W=512,1024; el=np.linspace(90,-90,H)[:,None]; az=np.linspace(-180,180,W)[None,:]; a=np.zeros((H,W,3),np.float32); a[:]=np.array([.030,.034,.042])
    a+=np.clip(el/90,0,1)[...,None]*np.array([.05,.055,.065]); a[el[:,0]<-8]=np.array([.022,.018,.015])
    def rect(a0,a1,e0,e1,c,edge=1.2):
        m=1/(1+np.exp(-(az-a0)/edge*3))*1/(1+np.exp((az-a1)/edge*3))*1/(1+np.exp(-(el-e0)/edge*3))*1/(1+np.exp((el-e1)/edge*3)); a[:]=a*(1-m[...,None])+m[...,None]*np.array(c)
    for i in range(46): c=rng.uniform(.01,.16)*np.array([1,rng.uniform(.75,1),rng.uniform(.55,1.05)]); s=rng.uniform(-180,170); e=rng.uniform(-14,16); rect(s,s+rng.uniform(2,13),e,e+rng.uniform(3,12),c,.8)
    for s in(-128,-108): rect(s,s+17,4,44,[3.4,3.9,4.6]); rect(s+8,s+9,3,45,[.03]*3,.5); rect(s-1,s+18,23,24.2,[.03]*3,.5)      # window, left behind the camera's shoulder
    for s in(52,96): rect(s,s+34,52,58,[7.5,7.2,6.6],.8)                                                                       # strip lamps
    rect(-40,-6,64,78,[2.2,2.2,2.1],3); rect(128,136,6,13,[14,8.5,4.2],2)
    im=bpy.data.images.new('room',W,H,float_buffer=True); o=np.ones((H,W,4),np.float32); o[...,:3]=a[::-1]; im.pixels.foreach_set(o.ravel()); im.pack(); return im
def studio(top=(0,-1.5,8),tops=260,under=110,uloc=(0,-7,-6),roomlight=1.0):
    global L,WS
    L={'k0':[area('top',top,(5,3.5),tops),area('rimL',(-5.5,4.5,2),(1,7),300,(1,.93,.86)),area('rimR',(5.5,4.5,2),(1,7),300,(.86,.93,1)),area('under',uloc,(8,2.8),under)]}
    for i,az in enumerate((-72,-36,0,36,72)):
        a=math.radians(az); L[f'k{i+1}']=[area(f'strip{i}',(9.5*math.sin(a),-9.5*math.cos(a),2.2),(1.0,7.5),420)]
    w=bpy.data.worlds.new('w'); S.world=w; w.use_nodes=True; t=w.node_tree; WS=t.nodes['Background']; e=t.nodes.new('ShaderNodeTexEnvironment'); e.image=room(); t.links.new(e.outputs['Color'],WS.inputs['Color']); WS.inputs['Strength'].default_value=0; studio.r=roomlight
    try: v=w.cycles_visibility; v.camera=False; v.transmission=False; v.scatter=False
    except Exception as x: print('visibility',x)
    S.render.engine='CYCLES'; cy=S.cycles; cy.device='CPU'; cy.samples=SPP; cy.use_adaptive_sampling=True; cy.adaptive_threshold=.02; cy.use_denoising=True; cy.denoiser='OPENIMAGEDENOISE'; cy.max_bounces=14; cy.transmission_bounces=12; cy.glossy_bounces=8; cy.caustics_refractive=False; cy.caustics_reflective=False; cy.sample_clamp_indirect=6; cy.blur_glossy=.4
    R=S.render; R.resolution_x=R.resolution_y=RES; R.film_transparent=True; S.view_settings.view_transform='Standard'; R.image_settings.file_format='OPEN_EXR'; R.image_settings.color_mode='RGBA'; R.image_settings.color_depth='16'; R.threads_mode='AUTO'
def emit(m,color,strength): b=m.node_tree.nodes['Principled BSDF']; b.inputs['Emission Color'].default_value=(*color,1); b.inputs['Emission Strength'].default_value=strength
def shoot(states,glow,crop=None,skip=()):
    """states: name → function that puts the parts there. glow(p): what lights up in pass p."""
    dm=bpy.data.materials.new('depth'); dm.use_nodes=True; t=dm.node_tree; t.nodes.clear(); cd=t.nodes.new('ShaderNodeCameraData'); em=t.nodes.new('ShaderNodeEmission'); o=t.nodes.new('ShaderNodeOutputMaterial'); t.links.new(cd.outputs['View Z Depth'],em.inputs['Strength']); t.links.new(em.outputs[0],o.inputs['Surface'])
    for st,put in states.items():
        if st not in STATES: continue
        S.render.use_motion_blur=False; S.frame_set(1); put(); c=crop if st!='down' else (tuple(float(v) for v in os.environ['CROP'].split(',')) if os.environ.get('CROP') else None); S.render.use_border=bool(c); S.render.use_crop_to_border=False
        if c: S.render.border_min_x,S.render.border_max_x,S.render.border_min_y,S.render.border_max_y=c
        for p in WANT:
            if p in skip or (p=='depth' and st!='down'): continue
            t0=time.time(); dep=p=='depth'; S.view_layers[0].material_override=dm if dep else None; S.cycles.use_denoising=not dep; S.cycles.samples=12 if dep else max(12,int(SPP*{'k0':1,'glow':.7,'flow':.4}.get(p,.7)*(.5 if st=='mid' else 1))); S.camera.data.dof.use_dof=not dep
            for k,v in L.items():
                for ob in v: ob.hide_render=(k!=p)
            WS.inputs['Strength'].default_value=studio.r if p=='k0' else 0; glow(p)
            S.render.filepath=f'{OUT}/{st}_{p}.exr'; bpy.ops.render.render(write_still=True); print('DONE',st,p,'%.0fs'%(time.time()-t0),flush=True)
