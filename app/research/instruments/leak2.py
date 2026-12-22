exec(open('kit.py').read())
crack=bpy.data.materials.new('crack'); crack.use_nodes=True; q=crack.node_tree.nodes['Principled BSDF']; q.inputs['Base Color'].default_value=(.02,.03,.04,1); q.inputs['Roughness'].default_value=.4
W=.44
cyl(W,-6,-1.55,copper,bev=.01,name='tubeB'); torus(.475,.060,braze,z=-1.735); cyl(.60,-1.72,-1.50,brass,bev=.05,name='sockB'); cyl(.74,-1.52,-1.36,brass,bev=.05,name='sockB2')
cyl(1.16,-1.36,-.52,brassf,n=6,bev=.08,name='union',rot=math.radians(30)); cyl(.80,-.52,-.42,brass,bev=.03,name='shoulder')
fy=-1.16*math.cos(math.radians(30)); word('3/8',0,fy,-.945,.34,brassf,.034)
cyl(.655,-.44,.02,brass,bev=.02,name='stem'); helix(.645,-.42,.0,6.5,.040,brass,'thread'); cyl(.60,-.02,.16,crack,bev=0,name='crack')
cyl(1.24,.10,1.18,brassf,n=6,bev=.09,name='nut',rot=math.radians(18)); lathe([(1.02,1.16),(1.00,1.22),(.96,1.29),(.80,1.47),(.70,1.62),(.655,1.74),(.625,1.92),(.605,1.955),(.585,1.968),(.50,1.97),(.445,1.93)],brass,name='cone'); cyl(1.03,.045,.11,brass,bev=.025,name='lip')
cyl(W,1.7,7,copper,bev=.01,name='tubeT')
camera((0,-14.6,3.0),(0,0,.10)); studio()
def glow(p): emit(crack,(.35,.75,1.),60 if p=='glow' else 0)
shoot({'down':lambda:None},glow,None,skip=('flow',))
