"""MK-6: finding the point in the room while walking (ARKit position + 4-channel sound).

Same rooms, sounds and phone flaws as simulate.py, but the phone moves: it stands still for 2 seconds and
then walks 1.2 to 2.5 metres, looking around. The position gets ARKit-like drift.

  python3 research/simulate_walk.py [seed] [recordings per case]
"""
import ctypes, sys
import numpy as np
from scipy.signal import butter, sosfilt, fftconvolve
import simulate as S

FS = S.FS

def walk(dim, t60, kind, snr, rng, T=12.0, still=2.0):
    dim = np.array(dim, float); pad = 0.45
    while True:
        a, b = [np.array([rng.uniform(pad, dim[0]-pad), rng.uniform(pad, dim[1]-pad), 1.4]) for _ in range(2)]
        src = np.array([rng.uniform(0.15, dim[0]-0.15), rng.uniform(0.15, dim[1]-0.15), rng.uniform(0.2, dim[2]-0.3)])
        L = np.linalg.norm(b - a); u = (b - a) / max(L, 1e-6)
        t = np.clip((src - a) @ u, 0, L)
        if L > 1.2 and np.linalg.norm(a + u*t - src) > 0.7 and np.linalg.norm(a - src) > 1.0: break
    L = min(L, 2.5); b = a + u * L
    n = int(T * FS); s = S.make_sound(kind, T, rng)
    where = lambda tt: a + u * L * np.clip((tt - still) / (T - still - 1), 0, 1) + np.array([0, 0, 0.03]) * np.sin(2*np.pi*tt/0.9) * (tt > still)
    K = int(np.ceil(L / 0.12)) + 1; pts = [a + u * L * k / (K - 1) for k in range(K)]
    irs = [S.room_foa_ir(dim, t60, src, p, np.random.default_rng(7)) for p in pts]
    tt = np.arange(n) / FS; pos = np.clip((tt - still) / (T - still - 1), 0, 1) * (K - 1)
    foa = np.zeros((4, n)); rate = None
    for k, ir in enumerate(irs):
        g = np.clip(1 - np.abs(pos - k), 0, 1)
        if g.max() <= 0: continue
        i0, i1 = np.nonzero(g)[0][[0, -1]]; j0 = max(0, i0 - ir.shape[1])
        for c in range(4): foa[c, i0:i1+1] += (fftconvolve(s[j0:i1+1], ir[c])[i0-j0:i1+1-j0]) * g[i0:i1+1]
    foa /= np.sqrt(np.mean(foa[0] ** 2)) + 1e-12
    amb = np.zeros((4, n)); sos = butter(1, 500, 'low', fs=FS, output='sos')
    for _ in range(16):
        w = rng.normal(size=3); w /= np.linalg.norm(w); z = rng.normal(size=n); amb += np.r_[1, w][:, None] * (sosfilt(sos, z) * 3 + z)
    foa += amb * 10 ** (-snr / 20) / np.sqrt(np.mean(amb[0] ** 2))
    tb = np.arange(0, n - 1023, 1024); d0 = src - a; h0 = np.arctan2(d0[0], d0[1]) + rng.normal() * 0.4; ph = rng.uniform(0, 6.28)
    P = [S.pose(h0 + np.radians(30)*np.sin(2*np.pi*x/FS/5 + ph), 0.2*np.sin(2*np.pi*x/FS/3.7)) for x in tb]
    drift = rng.normal(size=3) * 0.02
    X = [where(x/FS) + drift * max(0, x/FS - still) / 5 for x in tb]
    err = S.rot(rng.normal(size=3), np.radians(rng.uniform(0, 6)))
    m = np.zeros((4, n), np.float32); m[0] = foa[0]
    for x, p in zip(tb, P): m[1:, x:x+1024] = S.AX.T @ err @ p.T @ foa[1:, x:x+1024]
    F = np.fft.rfft(m[1:].astype(float), axis=1); f = np.fft.rfftfreq(n, 1/FS); knots = np.geomspace(100, 20000, 24); E = np.zeros((3, 3, len(f)))
    for i in range(3):
        for j in range(3): E[i, j] = np.interp(f, knots, rng.normal(size=24) * np.interp(np.log2(knots), np.log2([100, 2500, 6000, 20000]), [0.05, 0.10, 0.35, 0.6]))
    d = np.fft.irfft(F + np.einsum('ijk,jk->ik', E, F), n, axis=1); sn = 10 ** (-(snr + 12) / 20); fl = np.maximum(f, 40)
    for c, corner in enumerate([2500, 900, 700]): d[c] += sn * np.fft.irfft(np.fft.rfft(rng.normal(size=n)) * np.maximum(1, corner / fl), n)
    m[1:] = d; m[0] += sn * rng.normal(size=n)
    return dict(m=(m * 0.02).astype(np.float32), P=P, X=[np.array(x) for x in X], tb=tb, src=src, a=a, b=b)

def load():
    L = S.load_core(); fp = ctypes.POINTER(ctypes.c_float)
    L.ix_set_position.argtypes = [ctypes.c_void_p, fp]; L.ix_spot.argtypes = [ctypes.c_void_p, fp]
    return L

def run(L, d, band=(300, 6000)):
    """time, error of the point (m), distance of the source, its uncertainties, places, base; direction errors: 3D point / MK-5"""
    c = L.ix_create(FS); L.ix_set_band(c, *band); buf = np.zeros(24, np.float32); o = np.zeros(8, np.float32); out = []
    for b, p, x in zip(d['tb'], d['P'], d['X']):
        L.ix_set_position(c, S.ptr(np.ascontiguousarray(x, np.float32)))
        if L.ix_feed(c, *[S.ptr(np.ascontiguousarray(d['m'][k, b:b+1024])) for k in (0, 2, 3, 1)], 1024, S.ptr(np.ascontiguousarray(p, np.float32))):
            v = d['src'] - x; r = np.linalg.norm(v); v = v / r; ang = lambda q: np.degrees(np.arccos(np.clip(q @ v / np.linalg.norm(q), -1, 1)))
            k = L.ix_sources(c, S.ptr(buf)); e5 = ang(buf[:3]) if k else 180.
            if L.ix_spot(c, S.ptr(o)): out.append((b/FS, np.linalg.norm(o[:3] - d['src']), r, o[3], o[4], o[5], o[6], ang(o[:3] - x), e5, abs(o[7] - r)))
            else: out.append((b/FS, np.nan, r, np.nan, np.nan, 0, 0, np.nan, e5, np.nan))
    L.ix_destroy(c); return np.array(out)

if __name__ == '__main__':
    seed = int(sys.argv[1]) if len(sys.argv) > 1 else 1; N = int(sys.argv[2]) if len(sys.argv) > 2 else 1; L = load(); R = []
    for ri, (rn, dim, t60) in enumerate(S.ROOMS):
        for ki, kind in enumerate(S.KINDS):
            for i in range(N):
                r = run(L, walk(dim, t60, kind, 15, np.random.default_rng([seed, ri, ki, i]))); e = r[r[:, 0] > 10]
                R.append((rn, kind, np.nanmedian(e[:, 1]) if np.isfinite(e[:, 1]).any() else np.nan, np.nanmedian(e[:, 7]) if np.isfinite(e[:, 7]).any() else np.nan, np.median(e[:, 8]))); print(rn, kind, *np.round(R[-1][2:], 2), flush=True)
    q = np.array([x[2:] for x in R]); print('median: point %.2f m, direction from the point %.1f deg, MK-5 direction %.1f deg' % tuple(np.nanmedian(q, 0)))
