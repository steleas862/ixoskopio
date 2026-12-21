"""Ηχοσκόπιο: MK-4 vs MK-5 direction finding in simulated rooms.

Runs the very same C code as the iPhone app (modules/stereo-direction/ios/IxCore.c).
Rooms: image-source method, exact first-order ambisonics. Phone flaws are modelled too:
noisy low frequencies in the directional channels (worst through the thin side of the phone),
distorted directions at high frequencies, a few degrees of leftover calibration error.

  python3 research/simulate.py [seed] [positions]
"""
import ctypes, os, subprocess, sys, tempfile
import numpy as np
from scipy.signal import butter, sosfilt, fftconvolve

FS, C = 48000, 343.0
HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, '..', 'modules', 'stereo-direction', 'ios', 'IxCore.c')

def load_core():
    so = os.path.join(tempfile.mkdtemp(), 'ixcore.so')
    subprocess.check_call(['gcc', '-O2', '-Wall', '-Wextra', '-shared', '-fPIC', '-o', so, SRC, '-lm'])
    L = ctypes.CDLL(so)
    fp = ctypes.POINTER(ctypes.c_float)
    L.ix_create.restype = ctypes.c_void_p; L.ix_create.argtypes = [ctypes.c_double]
    L.ix_destroy.argtypes = [ctypes.c_void_p]
    L.ix_set_band.argtypes = [ctypes.c_void_p, ctypes.c_double, ctypes.c_double]
    L.ix_set_axes.argtypes = [ctypes.c_void_p, fp]
    L.ix_feed.argtypes = [ctypes.c_void_p, fp, fp, fp, fp, ctypes.c_int, fp]
    L.ix_sources.argtypes = [ctypes.c_void_p, fp]
    L.ix_mic_direction.argtypes = [ctypes.c_void_p, fp]; L.ix_mic_direction.restype = ctypes.c_float
    L.ix_clarity.argtypes = [ctypes.c_void_p]; L.ix_clarity.restype = ctypes.c_float
    L.ix_level.argtypes = [ctypes.c_void_p]; L.ix_level.restype = ctypes.c_float
    return L

ptr = lambda a: a.ctypes.data_as(ctypes.POINTER(ctypes.c_float))

# ---------- room ----------
def room_foa_ir(dim, t60, src, mic, rng):
    """W, X, Y, Z impulse responses in room axes (SN3D)."""
    dim = np.array(dim); V = dim.prod(); S = 2 * (dim[0]*dim[1] + dim[1]*dim[2] + dim[0]*dim[2])
    alpha = 1 - np.exp(-0.161 * V / (S * t60)); beta = np.sqrt(1 - alpha)
    tmax = min(t60 * 0.8, 0.6); R = tmax * C
    n = [int(np.ceil(R / (2 * d))) for d in dim]
    m = [np.arange(-k, k + 1) for k in n]
    out = np.zeros((4, int(tmax * FS) + 64))
    M = np.stack(np.meshgrid(*m, indexing='ij'), -1).reshape(-1, 3)
    for p in np.ndindex(2, 2, 2):
        p = np.array(p)
        pos = (1 - 2 * p) * src + 2 * M * dim
        d = pos - mic; r = np.linalg.norm(d, axis=1)
        refl = np.abs(M - p).sum(1) + np.abs(M).sum(1)
        ok = r < R - 1; d, r, refl = d[ok], r[ok], refl[ok]
        jit = np.where(refl > 0, rng.normal(0, 0.04, len(r)), 0)  # real walls are not perfect mirrors
        t = np.maximum(r + jit, 0.05) / C * FS; a = beta ** refl / (4 * np.pi * r)
        u = d / r[:, None]; i0 = np.floor(t).astype(int); fr = t - i0
        for k in range(-7, 9):
            x = k - fr
            w = a * np.sinc(x) * np.cos(np.pi * x / 18) ** 2
            idx = i0 + k + 8
            out[0] += np.bincount(idx, w, out.shape[1])[:out.shape[1]]
            for c in range(3): out[c + 1] += np.bincount(idx, w * u[:, c], out.shape[1])[:out.shape[1]]
    return out

# ---------- sounds ----------
def make_sound(kind, T, rng):
    n = int(T * FS); t = np.arange(n) / FS; x = np.zeros(n)
    ramp = lambda L: np.minimum(1, np.minimum(np.arange(L), np.arange(L)[::-1]) / (0.004 * FS))
    if kind == 'beep':
        f = rng.choice([2000, 2800, 3100, 4000]); L = int(0.2 * FS)
        for s in np.arange(0.3, T - 0.3, 1.5): i = int(s * FS); x[i:i+L] += np.sin(2*np.pi*f*t[:L]) * ramp(L)
    elif kind == 'bursts':
        L = int(0.3 * FS)
        for s in np.arange(0.2, T - 0.4, 0.9): i = int(s * FS); x[i:i+L] += rng.normal(size=L) * ramp(L) * 0.5
    elif kind == 'voice':
        x = sosfilt(butter(2, [250, 3500], 'band', fs=FS, output='sos'), rng.normal(size=n))
        env = np.interp(t, np.arange(0, T + 1, 0.12), rng.gamma(0.7, 1.0, len(np.arange(0, T + 1, 0.12)))); x *= env
    elif kind == 'knocks':
        s = 0.2
        while s < T - 0.2:
            i = int(s * FS); L = int(0.05 * FS); x[i:i+L] += rng.normal(size=L) * np.exp(-np.arange(L) / (0.006 * FS)) * 2
            s += rng.uniform(0.3, 1.0)
    elif kind == 'hiss':
        x = sosfilt(butter(4, 3500, 'high', fs=FS, output='sos'), rng.normal(size=n))
    elif kind == 'motor':
        for h in range(2, 30): x += np.sin(2*np.pi*50*h*t*(1 + 0.0005*rng.normal()) + rng.uniform(0, 6.28)) / h ** 0.7
        x += 0.3 * sosfilt(butter(2, [200, 3000], 'band', fs=FS, output='sos'), rng.normal(size=n))
    elif kind == 'tone':
        x = np.sin(2 * np.pi * rng.uniform(700, 2500) * t)
    return x

def rot(axis, a):
    axis = np.asarray(axis, float) / np.linalg.norm(axis); K = np.cross(np.eye(3), axis) * -1
    return np.eye(3) + np.sin(a) * K + (1 - np.cos(a)) * K @ K

# phone axes (x right, y up, z towards you) -> room, camera at heading/pitch
def pose(h, p):
    f = np.array([np.sin(h)*np.cos(p), np.cos(h)*np.cos(p), np.sin(p)]); r = np.array([np.cos(h), -np.sin(h), 0]); u = np.cross(r, f)
    return np.stack([r, u, -f], 1)
AX = np.array([[0, -1, 0], [0, 0, 1], [-1, 0, 0]], float)  # mic (front, left, up) -> phone

def record(dim, t60, dist, kind, snr, rng, T=6.0, tilt=0.15):
    dim = np.array(dim, float)
    while True:
        mic = np.array([rng.uniform(0.6, dim[0]-0.6), rng.uniform(0.6, dim[1]-0.6), rng.uniform(1.2, 1.6)])
        v = rng.normal(size=3) * [1, 1, 0.5]; v /= np.linalg.norm(v); src = mic + v * dist
        if np.all(src > 0.15) and np.all(src < dim - 0.15): break
    s = make_sound(kind, T, rng); ir = room_foa_ir(dim, t60, src, mic, rng)
    foa = np.stack([fftconvolve(s, h)[:len(s)] for h in ir])
    foa /= np.sqrt(np.mean(foa[0] ** 2)) + 1e-12
    n = len(s)
    # room noise from everywhere, pinkish
    amb = np.zeros((4, n)); sos = butter(1, 500, 'low', fs=FS, output='sos')
    for _ in range(16):
        u = rng.normal(size=3); u /= np.linalg.norm(u); z = rng.normal(size=n); z = sosfilt(sos, z) * 3 + z
        amb += np.r_[1, u][:, None] * z
    amb *= 10 ** (-snr / 20) / np.sqrt(np.mean(amb[0] ** 2)); foa += amb
    # phone movement: slow look around
    h0, a1, ph = rng.uniform(0, 6.28), np.radians(35), rng.uniform(0, 6.28)
    tb = np.arange(0, n - 1023, 1024)
    P = [pose(h0 + a1*np.sin(2*np.pi*b/FS/5 + ph), tilt*np.sin(2*np.pi*b/FS/3.7)) for b in tb]
    err = rot(rng.normal(size=3), np.radians(rng.uniform(0, 6)))
    mics = np.zeros((4, n), np.float32); mics[0] = foa[0]
    for b, p in zip(tb, P): mics[1:, b:b+1024] = AX.T @ err @ p.T @ foa[1:, b:b+1024]   # front, left, up
    # phone flaws in the directional channels
    F = np.fft.rfft(mics[1:].astype(float), axis=1); f = np.fft.rfftfreq(n, 1 / FS); knots = np.geomspace(100, 20000, 24)
    E = np.zeros((3, 3, len(f)))
    for i in range(3):
        for j in range(3): E[i, j] = np.interp(f, knots, rng.normal(size=24) * np.interp(np.log2(knots), np.log2([100, 2500, 6000, 20000]), [0.05, 0.10, 0.35, 0.6]))
    F = F + np.einsum('ijk,jk->ik', E, F)
    d = np.fft.irfft(F, n, axis=1); self_noise = 10 ** (-(snr + 12) / 20)
    fl = np.maximum(f, 40)
    for c, corner in enumerate([2500, 900, 700]):
        N = np.fft.rfft(rng.normal(size=n)) * np.maximum(1, corner / fl); d[c] += self_noise * np.fft.irfft(N, n)
    mics[1:] = d; mics[0] += self_noise * rng.normal(size=n)
    return (mics * 0.02).astype(np.float32), [p for p in P], v, tb

# ---------- MK-4, as shipped ----------
def mk4(m, P, tb):
    f = np.stack([sosfilt(np.vstack([butter(2, 150, 'high', fs=FS, output='sos'), butter(2, 10000, 'low', fs=FS, output='sos')]), c) for c in m.astype(float)])
    tgt = None; noise = -60.; last = 0.; out = []; blk = 2048
    for i in range(0, f.shape[1] - blk + 1, blk):
        w, fr, lf, up = f[:, i:i+blk]; I = np.array([w@fr, w@lf, w@up]); l = np.linalg.norm(I); ew = w@w; ed = fr@fr + lf@lf + up@up
        lev = 10*np.log10(ew/blk + 1e-12); direct = min(1, l/(np.sqrt(ew*ed) + 1e-12))
        noise = noise + (lev - noise)*0.3 if lev < noise else noise + 0.02
        wt = np.clip((lev - noise - 3)/12, 0, 1)*direct; t = (i + blk)/FS
        if wt < 0.12:
            if t - last > 4: tgt = None
        else:
            last = t; v = P[min(len(P)-1, (i + blk - 1)//1024)] @ AX @ (I/l)
            if tgt is None: tgt = v
            else: a = min(0.45, 0.35*wt); tgt = tgt*(1-a) + v*a; tgt /= np.linalg.norm(tgt)
        out.append((t, None if tgt is None else tgt.copy(), None))
    return out

def mk5(L, m, P, tb, band=(300, 6000), axes=None):
    c = L.ix_create(FS); L.ix_set_band(c, *band)
    if axes is not None: L.ix_set_axes(c, ptr(np.ascontiguousarray(axes, np.float32)))
    out = []; buf = np.zeros(24, np.float32)
    for b, p in zip(tb, P):
        ch = [np.ascontiguousarray(m[k, b:b+1024]) for k in (0, 2, 3, 1)]  # W, Y(left), Z(up), X(front)
        if L.ix_feed(c, *[ptr(x) for x in ch], 1024, ptr(np.ascontiguousarray(p, np.float32))):
            k = L.ix_sources(c, ptr(buf))
            out.append(((b + 1024)/FS, buf[:3].copy() if k else None, buf[3] if k else None))
    L.ix_destroy(c); return out

ROOMS = [('ΣΑΛΟΝΙ', (5, 4, 2.7), 0.45), ('ΚΟΥΖΙΝΑ', (4, 3, 2.7), 0.55), ('ΜΠΑΝΙΟ', (2.6, 2.2, 2.5), 0.8), ('ΧΩΛ', (8, 6, 3), 0.9)]
KINDS = ['beep', 'bursts', 'voice', 'knocks', 'hiss', 'motor', 'tone']

def score(out, truth):
    e = [np.degrees(np.arccos(np.clip(v @ truth, -1, 1))) if v is not None else 180. for t, v, s in out if t > 2.5]
    return np.array(e)

if __name__ == '__main__':
    seed = int(sys.argv[1]) if len(sys.argv) > 1 else 1; N = int(sys.argv[2]) if len(sys.argv) > 2 else 3
    L = load_core(); rows = []; cover = []
    for rn, dim, t60 in ROOMS:
        for kind in KINDS:
            for snr in (20, 6):
                for i in range(N):
                    rng = np.random.default_rng([seed, hash((dim, KINDS.index(kind), snr, i)) & 0xffff])
                    dist = rng.uniform(1.0, min(3.0, min(dim[:2]) * 0.6))
                    m, P, v, tb = record(dim, t60, dist, kind, snr, rng)
                    o5 = mk5(L, m, P, tb); a, b = score(mk4(m, P, tb), v), score(o5, v)
                    rows.append((rn, kind, snr, np.median(a), np.median(b), np.mean(a < 20), np.mean(b < 20)))
                    cover += [(np.degrees(np.arccos(np.clip(x @ v, -1, 1))), s) for t, x, s in o5 if t > 2.5 and x is not None][::10]
    r = np.array([x[3:] for x in rows])
    def show(name, sel): q = r[sel]; print(f'{name:12s} n={len(q):3d}  MK-4 {np.median(q[:,0]):5.1f}°  {100*q[:,2].mean():3.0f}%   MK-5 {np.median(q[:,1]):5.1f}°  {100*q[:,3].mean():3.0f}%')
    print('median error, share of time within 20°'); show('ALL', slice(None))
    for k in KINDS: show(k, [x[1] == k for x in rows])
    for n, *_ in ROOMS: show(n, [x[0] == n for x in rows])
    for q in (20, 6): show(f'SNR {q} dB', [x[2] == q for x in rows])
    e, s = np.array(cover).T; print(f'truth inside shown circle: {100*np.mean(e < s):.0f}%  (circle median {np.median(s):.0f}°)')
