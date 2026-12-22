exec(open('kit.py').read())
fluid=bpy.data.materials.new('fluid'); fluid.use_nodes=True; q=fluid.node_tree.nodes['Principled BSDF']; q.inputs['Base Color'].default_value=(.75,.88,.95,1); q.inputs['Roughness'].default_value=.02; q.inputs['IOR'].default_value=1.2; q.inputs['Transmission Weight'].default_value=1
core=surface('core',(.30,.09,.035),rough=.4,dust=0)
# body: forged hexagon with its size and flow arrow raised on the front
hx=cyl(1.02,-1.92,-1.02,brassf,n=6,bev=.07,name='body',rot=math.radians(30)); cyl(.80,-1.02,-.90,brass,name='neck'); cyl(.66,-2.06,-1.92,brass,name='foot'); cyl(.72,-.92,-.74,steel,n=6,bev=.04,name='nut')
fy=-1.02*math.cos(math.radians(30))+.004; word('DN10',0,fy,-1.33,.29,brassf,.034)
me=bpy.data.meshes.new('arrow'); P=[(-.30,.035),(.10,.035),(.10,.105),(.31,0),(.10,-.105),(.10,-.035),(-.30,-.035)]; k=len(P); me.from_pydata([(x,-.040,z) for x,z in P]+[(x,.02,z) for x,z in P],[],[tuple(range(k))]+[(i,(i+1)%k,k+(i+1)%k,k+i) for i in range(k)]); ar=link(bpy.data.objects.new('arrow',me)); ar.location=(0,fy,-1.63); me.materials.append(brassf); b=ar.modifiers.new('b','BEVEL'); b.width=.012; b.segments=3
for s in(-1,1):
    sp=lambda a,b:(a,b) if s>0 else(-b,-a)
    cyl(.50,*sp(.86,1.30),brass,axis='x',z=-1.47,bev=.05,name='sock'); torus(.385,.050,braze,'x',s*1.315,0,-1.47); cyl(.36,*sp(1.26,1.50),copperx,axis='x',z=-1.47,bev=.01)
    for q in(1.50,2.62): cyl(.45,*sp(q,q+.16),brass,axis='x',z=-1.47,bev=.035,name='ferrule'); torus(.40,.018,rubber,'x',s*(q+(.165 if q<2 else -.005)),0,-1.47)
    g=cyl(.37,*sp(1.6,2.68),glass,axis='x',z=-1.47,bev=0,name='sight'); so=g.modifiers.new('s','SOLIDIFY'); so.thickness=.045; so.offset=-1
    cyl(.30,*sp(1.6,2.68),fluid,axis='x',z=-1.47,bev=0,name='fluid'); cyl(.36,*sp(2.74,6),copperx,axis='x',z=-1.47,bev=.01,name='pipe')
# bobbin and winding
for z0 in(-.74,1.06): lathe([(.60,z0),(1.36,z0),(1.395,z0+.02),(1.40,z0+.05),(1.40,z0+.082),(1.385,z0+.090),(1.385,z0+.098),(1.40,z0+.106),(1.40,z0+.13),(1.395,z0+.16),(1.36,z0+.18),(.60,z0+.18)],black,name='flange')
cyl(1.02,-.56,1.06,core,bev=0,name='core')
w=.0575; helix(1.115,-.56+w*.6,1.06-w*.6,(1.62-1.2*w)/(2*w*1.09),w,wire,'coil',jitter=.016)
for a in(35,145,215,325): r=math.radians(a); x,y=1.12*math.cos(r),1.12*math.sin(r); cyl(.075,1.235,1.285,chrome,n=48,x=x,y=y,bev=.018,name='screw'); box(x-.055,x+.055,y-.009,y+.009,1.278,1.290,rubber,.002)
# collar, seal, dome
cyl(.78,1.24,1.35,chrome,bev=.035,name='collar'); cyl(.70,1.35,1.48,brassf,n=6,bev=.03,name='collar2'); torus(.565,.022,rubber,z=1.49)
R=.56; H0=2.58; dome=[(R,1.44)]+[(R,H0)]+[(R*math.cos(a),H0+R*math.sin(a)) for a in np.linspace(0,math.pi/2,24)[1:]]; dome[-1]=(1e-4,H0+R)
ri=R-.05; inner=[(ri*math.cos(a) if a<math.pi/2 else 1e-4,H0+ri*math.sin(a)) for a in np.linspace(math.pi/2,0,24)]+[(ri,1.44)]
g=lathe(dome+inner,glass,name='dome'); C.view_layer.objects.active=g; g.select_set(True); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.normals_make_consistent(inside=False); bpy.ops.object.mode_set(mode='OBJECT')
r=.40; pl=lathe([(1e-4,-.95),(r,-.95),(r,-.40),(r-.02,-.39),(r-.02,-.36),(r,-.35),(r,.02),(r-.035,.04),(r-.035,.10),(r,.12),(r,.40),(r-.05,.455),(r-.07,.47),(.17,.49),(.16,.43),(1e-4,.41)],satin,name='plunger')
band=lathe([(r+.004,.19),(r+.014,.20),(r+.014,.30),(r+.004,.31)],wire,name='band'); band.parent=pl
Z={'down':1.38,'up':2.06}; TOP=3.07; sprg=helix(.22,0,1,7.5,.022,chrome,'spring')
def setp(z,frame=None):
    pl.location.z=z; a=z+.45; sprg.location.z=a; sprg.scale=(1,1,(TOP-a))
    if frame is not None:
        for o in(pl,sprg): o.keyframe_insert('location',frame=frame); o.keyframe_insert('scale',frame=frame)
def still(z):
    def f(): pl.animation_data_clear(); sprg.animation_data_clear(); setp(z)
    return f
def going(): pl.animation_data_clear(); sprg.animation_data_clear(); setp(Z['down']+.06,0); setp(Z['up']-.02,2); S.render.use_motion_blur=True; S.render.motion_blur_shutter=1.7; S.frame_set(1)
camera((0,-14.6,3.0),(0,0,.52)); studio()
def glow(p): emit(wire,(1,.20,.03),.34 if p=='glow' else 0); emit(core,(1,.27,.05),30 if p=='glow' else 0); emit(fluid,(.40,.80,1.),1.1 if p=='flow' else 0)
shoot({'down':still(Z['down']),'up':still(Z['up']),'mid':going},glow,(.38,.62,.60,.99))
