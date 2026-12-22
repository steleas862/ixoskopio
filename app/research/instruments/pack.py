"""Blender passes → the images the shader draws with. pack.py <exr folder> <x0,x1,y0,y1 of the moving part> <out folder> [size]"""
import sys,os,json,numpy as np,cv2; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__))); from exr import rd
D,crop,out=sys.argv[1],[float(v) for v in sys.argv[2].split(',')],sys.argv[3]; size=int(sys.argv[4]) if len(sys.argv)>4 else None
P=['k0','k1','k2','k3','k4','k5','glow','flow']; os.makedirs(out,exist_ok=True); SC=4.0
rs=lambda a: cv2.resize(a,(size,size),interpolation=cv2.INTER_AREA) if size and a.shape[0]!=size else a
R={(s,p):rs(rd(f'{D}/{s}_{p}.exr')) for s in('down','mid','up') for p in P if os.path.exists(f'{D}/{s}_{p}.exr')}
n=R['down','k0'].shape[0]; R.setdefault(('down','flow'),np.zeros_like(R['down','k0'])); x0,x1=int(np.ceil(crop[0]*n))+2,int(crop[1]*n)-2; y0,y1=int(np.ceil((1-crop[3])*n))+2,int((1-crop[2])*n)-2
enc=lambda a: np.clip(np.sqrt(np.clip(a,0,None)/SC),0,1)
blur=lambda a,s: cv2.GaussianBlur(a,(0,0),s*n)
def mask(s):
    base=R['down','glow'][...,:3].max(-1).copy(); al=R[s,'k0'][...,3]; fl=R[s,'flow'][...,:3].max(-1); g=R[s,'glow'][...,:3].max(-1)
    g=np.minimum(g,6); b=.5*blur(g,.012)+.5*blur(g,.05); return np.stack([np.clip(al,0,1),enc(fl),enc(b)],-1)
def save(name,a,q=91): cv2.imwrite(f'{out}/{name}.jpg',(np.clip(a[...,::-1],0,1)*255+.5).astype(np.uint8),[cv2.IMWRITE_JPEG_QUALITY,q,cv2.IMWRITE_JPEG_SAMPLING_FACTOR,cv2.IMWRITE_JPEG_SAMPLING_FACTOR_444])
for p in P[:7]: save(p,enc(R['down',p][...,:3]))
save('mask',mask('down'))
tw,th=x1-x0,y1-y0; A=np.zeros((th*4,tw*4,3),np.float32)
for si,s in enumerate(('mid','up')):
    if (s,'k0') not in R: continue
    # outside the rendered crop the still picture continues, so blurs don't see an edge
    for p in P:
        a=R['down',p].copy(); a[y0:y1,x0:x1]=R[s,p][y0:y1,x0:x1]; R[s,p]=a
    tiles=[enc(R[s,p][...,:3]) for p in P[:7]]+[mask(s)]
    for i,t in enumerate(tiles): r,c=si*2+i//4,i%4; A[r*th:(r+1)*th,c*tw:(c+1)*tw]=t[y0:y1,x0:x1]
save('moved',A if ('up','k0') in R else np.zeros((8,8,3),np.float32))
json.dump({'size':n,'crop':[x0,y0,x1,y1] if ('up','k0') in R else [0,0,1,1]},open(f'{out}/shape.json','w')); print(n,(x0,y0,x1,y1),{f:os.path.getsize(f'{out}/{f}')//1024 for f in sorted(os.listdir(out))})
# depth: 1 = nearest. The empty space around takes the depth of the edge next to it, so nothing tears there.
if os.path.exists(f'{D}/down_depth.exr'):
    z=rd(f'{D}/down_depth.exr'); al=z[...,3]; z=z[...,0]/np.maximum(al,1e-3); m=(al>.6).astype(np.uint8); m=cv2.erode(m,np.ones((3,3),np.uint8))
    near,far=np.percentile(z[m>0],[.5,99.5]); d=np.clip((far-z)/(far-near),0,1).astype(np.float32); d[m==0]=0
    w=m.astype(np.float32); o=d.copy()
    for s_ in (1.5,4,10,28,80): b=cv2.GaussianBlur(d*w,(0,0),s_); c=cv2.GaussianBlur(w,(0,0),s_); t=(c>.02)&(o==0)&(m==0); o[t]=(b/np.maximum(c,1e-6))[t]
    o[(o==0)&(m==0)]=.45; o=cv2.GaussianBlur(cv2.medianBlur((o*255).astype(np.uint8),5),(0,0),1.1); q=cv2.resize(o,(n,n)) if o.shape[0]!=n else o
    cv2.imwrite(f'{out}/depth.jpg',cv2.merge([q,q,q]),[cv2.IMWRITE_JPEG_QUALITY,95]); print('depth',round(float(near),2),round(float(far),2),os.path.getsize(f'{out}/depth.jpg')//1024)
