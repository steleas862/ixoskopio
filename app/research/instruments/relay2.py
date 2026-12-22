exec(open('kit.py').read())
# a contactor, opened up
lam=surface('lam',(.56,.57,.59),rough=.30,lines=('Y',10,1.1),scratch=.5,vary=.12,vscale=1.6,smudge=.2)
face=surface('lamface',(.60,.61,.63),rough=.30,lines=('X',26,.5),scratch=.6,vary=.14,vscale=1.4,smudge=.22)
bar=surface('bar',(.94,.49,.30),rough=.20,lines=('Y',40,.4),scratch=.6,vary=.2,vscale=1.8,smudge=.2); core=surface('core',(.30,.09,.035),rough=.4,dust=0)
def steelblock(x0,x1,z0,z1,y=.55,name='st'):
    o=box(x0,x1,-y,y,z0,z1,lam,.022,name); f=box(x0+.012,x1-.012,-y-.012,-y+.02,z0+.012,z1-.012,face,.012,name+'f'); return [o,f]
box(-1.95,1.95,-1.15,1.15,-2.15,-1.62,black,.12,'base'); word('230V~ 50Hz',0,-1.155,-1.90,.20,paint,.002)
for x in(-1.6,1.6):
    cyl(.20,-1.64,-1.52,chrome,x=x,y=-.78,bev=.035,name='screw'); box(x-.15,x+.15,-.80,-.76,-1.535,-1.512,rubber,.004,'slot'); box(x-.02,x+.02,-.93,-.63,-1.535,-1.512,rubber,.004,'slot'); cyl(.29,-1.655,-1.625,steel,x=x,y=-.78,bev=.01,name='washer')
word('A1',-1.05,-.86,-1.612,.17,paint,.002,rx=0); word('A2',1.05,-.86,-1.612,.17,paint,.002,rx=0)
steelblock(-1.55,1.55,-1.62,-1.12)
for x in(-1.3,1.3): steelblock(x-.25,x+.25,-1.14,.30)
steelblock(-.3,.3,-1.14,.30,.5)
for x in(-1.3,0,1.3): cyl(.075,-.60,-.53,steel,axis='y',x=x,z=-1.37,bev=.018,n=48,name='rivet')
for z0 in(-1.08,.02): lathe([(.45,z0),(.90,z0),(.93,z0+.03),(.93,z0+.09),(.90,z0+.12),(.45,z0+.12)],black,name='flange')
cyl(.70,-.96,.02,core,bev=0,name='core'); w=.05; helix(.78,-.96+w*.6,.02-w*.6,(.98-1.2*w)/(2*w*1.09),w,wire,'coil',jitter=.013)
moving=steelblock(-1.55,1.55,0,.44)+[box(-.42,.42,-.5,.5,.42,1.06,black,.06,'carrier'),box(-1.32,1.32,-.24,.24,1.10,1.24,bar,.03,'bridge'),cyl(.13,1.22,1.34,steel,n=6,bev=.02,name='bolt'),cyl(.19,1.235,1.262,steel,bev=.008,name='washer')]
for x in(-1.2,1.2): moving.append(cyl(.075,-.60,-.53,steel,axis='y',x=x,z=.22,bev=.018,n=48,name='rivet'))
for x in(-1.08,1.08): moving.append(cyl(.17,1.02,1.11,silver,x=x,bev=.03,name='tip')); moving.append(cyl(.09,1.235,1.265,bar,x=x,bev=.012,n=48,name='head'))
moving.append(box(-.62,.62,-.42,.42,1.04,1.10,black,.02,'pad'))
CL=.32
for sx in(-1,1):
    a,b=(.88,6) if sx>0 else(-6,-.88); box(a,b,-.24,.24,CL+.80,CL+.93,bar,.03,'busbar'); cyl(.17,CL+.92,CL+1.02,silver,x=sx*1.08,bev=.03,name='fixed')
    a,b=(1.62,2.02) if sx>0 else(-2.02,-1.62); box(a,b,-.42,.42,-1.7,CL+.80,black,.05,'post'); cyl(.15,CL+.945,CL+1.05,brassf,n=6,x=sx*1.82,bev=.02,name='nut'); cyl(.22,CL+.925,CL+.952,steel,x=sx*1.82,bev=.008,name='washer'); word('L1' if sx<0 else 'T1',sx*1.82,-.425,CL+.52,.20,paint,.002)
pl=link(bpy.data.objects.new('mv',None))
for o in moving: o.parent=pl
springs=[helix(.135,0,1,9.5,.019,chrome,'sp',ends=1.2) for _ in range(2)]
for q,x in zip(springs,(-.80,.80)): q.location=(x,-.64,0)
Z={'down':.80,'up':.315}
def setp(z,frame=None):
    pl.location.z=z
    for q in springs: q.location.z=-1.6; q.scale=(1,1,z+1.62)
    if frame is not None:
        for o in[pl,*springs]: o.keyframe_insert('location',frame=frame); o.keyframe_insert('scale',frame=frame)
def still(z):
    def f(): [o.animation_data_clear() for o in[pl,*springs]]; setp(z)
    return f
def going(): [o.animation_data_clear() for o in[pl,*springs]]; setp(Z['down']-.04,0); setp(Z['up']+.02,2); S.render.use_motion_blur=True; S.render.motion_blur_shutter=1.7; S.frame_set(1)
camera((0,-13.6,5.6),(0,0,-.18)); studio((0,-3.5,8),480,150,(0,-9,-3))
def glow(p): emit(wire,(1,.20,.03),.34 if p=='glow' else 0); emit(core,(1,.27,.05),30 if p=='glow' else 0); emit(bar,(1.,.50,.18),.30 if p=='flow' else 0)
shoot({'down':still(Z['down']),'up':still(Z['up']),'mid':going},glow,(.17,.83,.14,.92))
