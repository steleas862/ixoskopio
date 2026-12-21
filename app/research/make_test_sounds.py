"""Sounds for testing the app with a second phone as the loudspeaker. python3 make_test_sounds.py <folder>"""
import numpy as np, sys, wave, os
from scipy.signal import butter, sosfilt
FS = 48000; rng = np.random.default_rng(1); out = sys.argv[1] if len(sys.argv) > 1 else '.'
def save(name, x, peak=0.85):
    x = x / np.abs(x).max() * peak; w = wave.open(os.path.join(out, name), 'wb'); w.setnchannels(1); w.setsampwidth(2); w.setframerate(FS); w.writeframes((x * 32767).round().astype('<i2').tobytes()); w.close()
def edge(x, ms=5):
    n = int(ms * FS / 1000); r = np.sin(np.linspace(0, np.pi / 2, n)) ** 2; x = x.copy(); x[:n] *= r; x[-n:] *= r[::-1]; return x
t = np.arange(60 * FS) / FS
def beeps(f, every=1.5, length=0.2):
    x = np.zeros(60 * FS); b = edge(np.sin(2 * np.pi * f * np.arange(int(length * FS)) / FS))
    for s in np.arange(0.3, 59, every): i = int(s * FS); x[i:i+len(b)] = b
    return x
band = lambda n, lo, hi: sosfilt(butter(4, [lo, hi], 'band', fs=FS, output='sos'), rng.normal(size=n))
save('1-bip-xamilo.wav', beeps(1000)); save('2-bip-psilo.wav', beeps(3100))
k = np.zeros(60 * FS); s = 0.3
while s < 59:
    n = int(0.12 * FS); e = np.exp(-np.arange(n) / FS / 0.018); i = int(s * FS); k[i:i+n] += (rng.normal(size=n) * 0.5 + np.sin(2 * np.pi * rng.uniform(500, 1200) * np.arange(n) / FS)) * e; s += rng.uniform(0.45, 0.9)
save('3-xtypimata.wav', k)
m = sum(np.sin(2 * np.pi * 50 * h * t + rng.uniform(0, 6.28)) / h ** 0.5 for h in range(4, 34)); m = m / m.std() + 0.5 * band(len(t), 250, 2500) / band(len(t), 250, 2500).std()
save('4-moter.wav', edge(m, 50))
save('5-diarroi-statheri.wav', edge(band(60 * FS, 4000, 20000), 50))
# ladder: 8 hisses in 10 seconds, each 8 dB quieter than the one before; repeats six times
cyc = np.zeros(10 * FS); base = band(10 * FS, 4000, 20000); base /= np.abs(base).max()
for j in range(8): i = int((0.2 + 1.2 * j) * FS); n = int(0.8 * FS); cyc[i:i+n] = edge(base[i:i+n], 10) * 10 ** (-8 * j / 20)
save('6-diarroi-skala.wav', np.tile(cyc, 6), 0.95)
