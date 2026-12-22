import OpenEXR,numpy as np
def rd(p):
    with OpenEXR.File(p) as f:
        ch=f.channels(); k=next(iter(ch)); a=ch[k].pixels if len(ch)==1 or k in('RGBA','RGB') else np.stack([ch[c].pixels for c in 'RGBA'],-1)
    return np.nan_to_num(a.astype(np.float32))
