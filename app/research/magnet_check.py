"""IxMagnet.c with a simulated phone, coil and sound. Builds the C code by itself: python3 research/magnet_check.py
The first part is the fault of 23/12/2026 on a real valve: "click! 136 dB" after digital silence."""
import ctypes as C, numpy as np, subprocess, tempfile, os, sys
HERE = os.path.dirname(os.path.abspath(__file__)); SRC = os.path.join(HERE, '../modules/stereo-direction/ios/IxMagnet.c')
so = os.path.join(tempfile.mkdtemp(), 'm.so'); subprocess.check_call(['gcc', '-O2', '-shared', '-fPIC', '-o', so, os.environ.get('IXMAGNET', SRC), '-lm'])
L = C.CDLL(so); D = C.c_double; dp = C.POINTER(D); fp = C.POINTER(C.c_float); V = C.c_void_p
L.ix_magnet_create.restype = V; L.ix_magnet_destroy.argtypes = [V]; L.ix_magnet_zero.argtypes = [V, D]; L.ix_magnet_feed.argtypes = [V, D, dp, dp, dp, dp]
L.ix_magnet_sound.argtypes = [V, D, D, fp, C.c_int]; L.ix_magnet_read.argtypes = [V, fp]
AC, DC, LA, LD, STATE, N, LAST, CLICK, FLOW, SINCE = range(1, 11)


def rot(w, dt):
    a = np.linalg.norm(w)
    if a < 1e-12: return np.eye(3)
    x, y, z = w / a; K = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]]); t = a * dt
    return np.eye(3) + np.sin(t) * K + (1 - np.cos(t)) * K @ K


def sim(seed, fs=100.4, ac=0, dc=0, on=None, off=None, approach=None, shake=.06, click=0, flow=0, iron=0, noise=.08, T=14, mute=(), start=0.):
    """approach: when the phone reaches the coil; on, off: when it is switched; mute: stretches of digital silence; start: when the sound starts"""
    r = np.random.default_rng(seed); m = L.ix_magnet_create(); L.ix_magnet_zero(m, 3.); sr = 48000; out = []
    B = r.normal(size=3) * 150; E = np.array([0, 26, -39.]); R = np.eye(3); t = 0; u3 = lambda: (lambda v: v / np.linalg.norm(v))(r.normal(size=3)); da, dd, di = u3(), u3(), u3(); ph = r.uniform(0, 6.28)
    wp = r.uniform(0, 6.28, (3, 3)); wf = r.uniform(.3, 3, (3, 3)); n = int(T * sr); a = r.normal(size=n) * 1e-3
    for q, s in ((on, 1), (off, -1)):
        if q is None: continue
        i = int(q * sr)
        if flow: a[i:] *= 10 ** (s * flow / 20)
        if click: a[i:i + 1500] += np.exp(-np.arange(1500) / 150) * np.sin(2 * np.pi * 4000 * np.arange(1500) / sr) * click * 1e-3
    for x0, x1 in mute: a[int(x0 * sr):int(x1 * sr)] = 0
    a = a.astype(np.float32); pos = int(start * sr); f3 = D * 3
    while t < T - .1:
        dt = 1 / fs + r.normal() * 1e-4; t += dt; g = shake * np.sin(2 * np.pi * wf * t + wp).mean(1) * 1.7; R = R @ rot(g, dt)
        near = 1. if approach is None else float(np.clip((t - approach + 1.2) / 1.2, 0, 1)) ** 3; live = (on is None or t >= on) and (off is None or t < off)
        f = E + near * iron * di
        if live: f = f + near * (ac * np.sin(2 * np.pi * 50 * t + ph) * da + dc * dd)
        u = 0 if approach is None else (t - approach + 1.2) / 1.2; acc = r.normal(size=3) * .004 + (np.array([.089 * np.sin(2 * np.pi * u), 0, 0]) if 0 < u < 1 else 0)
        raw = R.T @ f + B + r.normal(size=3) * noise; L.ix_magnet_feed(m, t, f3(*raw), f3(*B), f3(*(g + r.normal(size=3) * .003)), f3(*acc))
        while (pos + 1104) / sr < t: s = a[pos:pos + 1104].copy(); L.ix_magnet_sound(m, pos / sr, sr, s.ctypes.data_as(fp), 1104); pos += 1104
        o = (C.c_float * 14)(); L.ix_magnet_read(m, o); out.append([t, *o])
    L.ix_magnet_destroy(m); return np.array(out)


bad = []
def check(name, runs, ok, show):
    good = [bool(ok(q)) for q in runs]; print(('PASS' if all(good) or np.mean(good) >= .95 else 'FAIL'), name.ljust(58), '%d/%d' % (sum(good), len(good)), show(runs))
    if np.mean(good) < .95: bad.append(name)


K = range(20); end = lambda q: q[-1]; clicks = lambda R: 'click %s flow %s' % tuple('/'.join(sorted({'%.0f' % end(q)[c] for q in R}, key=float)[:1] + sorted({'%.0f' % end(q)[c] for q in R}, key=float)[-1:]) for c in (CLICK, FLOW))
deaf = lambda q: end(q)[N] == 1 and end(q)[CLICK] == -2 and end(q)[FLOW] == 998
print('--- digital silence')
check('silent until the switch, then a real click', [sim(s, ac=40, on=7, click=20, mute=[(0, 6.95)]) for s in K], deaf, clicks)
check('silent for the second before the switch', [sim(s, ac=40, on=7, click=20, mute=[(5.6, 6.9)]) for s in K], deaf, clicks)
check('silent all the time', [sim(s, ac=40, on=7, mute=[(0, 14)]) for s in K], deaf, clicks)
check('the sound starts 0.2 s before the switch', [sim(s, ac=40, on=7, click=20, start=6.8) for s in K], deaf, clicks)
check('no sound at all arrives', [sim(s, ac=40, on=7, start=99) for s in K], deaf, clicks)
check('a dropout of 50 ms inside the click: no click claimed', [sim(s, ac=40, on=7, mute=[(6.9, 6.95)]) for s in K], lambda q: end(q)[CLICK] == -2 and abs(end(q)[FLOW]) < 2, clicks)
check('silent after the click: click yes, flow not heard', [sim(s, ac=40, on=7, click=20, mute=[(7.6, 14)]) for s in K], lambda q: end(q)[CLICK] > 15 and end(q)[FLOW] == 998, clicks)
print('--- normal sound')
check('click and flow', [sim(s, ac=40, on=7, click=20, flow=6) for s in K], lambda q: 15 < end(q)[CLICK] < 45 and 4 < end(q)[FLOW] < 8, clicks)
check('stuck: no click, no flow', [sim(s, ac=40, on=7) for s in K], lambda q: 0 <= end(q)[CLICK] < 10 and abs(end(q)[FLOW]) < 1, clicks)
print('--- steady field')
st = lambda R: 'states ' + ' '.join(sorted({'%d' % q[-1][STATE] for q in R})) + ' field %.0f' % np.median([q[-1][DC] for q in R])
for v in (34, 42, 51, 90): check(f'sheet metal {v} uT brought near: never a coil', [sim(s, iron=v, approach=6) for s in K], lambda q: set(q[:, STATE]) <= {0, 2} and end(q)[N] == 0, st)
check('DC coil 60 uT switched on', [sim(s, dc=60, on=7, click=20) for s in K], lambda q: end(q)[STATE] == 3 and end(q)[LAST] == 1, st)
check('DC coil 25 uT next to 45 uT of iron, switched on', [sim(s, dc=25, iron=45, on=7) for s in K], lambda q: end(q)[STATE] == 3, st)
check('DC coil on, then off', [sim(s, dc=60, on=5, off=9) for s in K], lambda q: end(q)[STATE] == 0 and end(q)[N] == 2 and end(q)[LAST] == -1, st)
print('--- 50 Hz: how much of the true strength is shown, at rates seen on the phone')
for fs in (100.25, 100.34, 100.4, 100.6, 99.3):
    for v in (5, 40):
        R = [sim(s, fs=fs, ac=v, approach=5, T=12) for s in range(10)]; q = np.concatenate([x[x[:, 0] > 7.5] for x in R]); frac = q[:, AC] / v
        check(f'{fs} readings a second, {v} uT', R, lambda x: (x[x[:, 0] > 7.5][:, STATE] == 1).mean() > .97, lambda _: 'shows %.0f%% (10%% of the time under %.0f%%, over %.0f%%)' % (100 * np.median(frac), 100 * np.percentile(frac, 10), 100 * np.percentile(frac, 90)))
check('nothing around, hand moving', [sim(s, shake=.3) for s in K], lambda q: set(q[:, STATE]) == {0} and end(q)[N] == 0, lambda R: 'AC reads %.1f' % np.median([q[-1][AC] for q in R]))
print('magnet_check:', 'ok' if not bad else 'FAILED ' + '; '.join(bad)); sys.exit(bool(bad))
