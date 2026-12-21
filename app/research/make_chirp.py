"""The sound used for teaching the app an iPhone's microphones: a 60 ms sweep, 200 Hz to 20 kHz, five times a second.
Only the left channel plays, so the sound comes from a single loudspeaker."""
import numpy as np, sys, wave
FS = 48000
def sweep():
    n = int(0.060 * FS); t = np.arange(n) / FS; T = n / FS; f0, f1 = 200., 20000.; k = np.log(f1 / f0)
    x = np.sin(2 * np.pi * f0 * T / k * (np.exp(t / T * k) - 1)); r = int(0.002 * FS)
    x[:r] *= np.sin(np.linspace(0, np.pi / 2, r)) ** 2; x[-r:] *= np.cos(np.linspace(0, np.pi / 2, r)) ** 2; return x
if __name__ == '__main__':
    s = np.zeros(int(0.2 * FS)); s[:int(0.060 * FS)] = sweep(); left = np.tile(s, 5 * 90) * 0.8; out = np.zeros((len(left), 2)); out[:, 0] = left
    w = wave.open(sys.argv[1] if len(sys.argv) > 1 else 'ixoskopio-chirp.wav', 'wb'); w.setnchannels(2); w.setsampwidth(2); w.setframerate(FS); w.writeframes((out * 32767).astype('<i2').tobytes()); w.close()
