#include "IxMagnet.h"
#include <math.h>
#include <stdlib.h>
#include <string.h>

#define RING 512            // readings kept (about 5 s)
#define ENV 4096            // sound envelope kept, 2 ms each (8 s)
#define ENVMS 0.002
#define SHORTW 0.16         // s: AC measured over this
#define HOLD 1.2            // s: and the strongest of these kept, 50 Hz seen at ~100 Hz fades in and out

typedef struct { double t; double f[3]; double e2; double w; double a; } reading;

struct ix_magnet {
  reading r[RING];
  int count;
  double dt;                // average spacing
  double q[9];              // phone → frame at zeroing
  double bias[3]; int biasKnown;
  double zeroUntil, zeroLen; int zeroed, zeroWanted;
  double earth[3]; double acFloor;
  double sum[3], sumE; int sumN;
  double slow[3]; int slowSet;
  double ac, dc;
  int state;
  // switches
  int switches, last; double lastAt; double click, flow; int judged;
  double quietUntil;
  // sound
  float env[ENV]; double envT0; long envN; double accE; int accN; double hx[2], hy[2], hx2[2], hy2[2]; double rate; double b0, b1, b2, a1, a2;
};

ix_magnet *ix_magnet_create(void) {
  ix_magnet *m = (ix_magnet *)calloc(1, sizeof(ix_magnet));
  if (!m) return NULL;
  m->q[0] = m->q[4] = m->q[8] = 1;
  m->acFloor = 0.6;
  m->click = -1; m->flow = 999;
  m->zeroUntil = -1;
  return m;
}

void ix_magnet_destroy(ix_magnet *m) { free(m); }

void ix_magnet_zero(ix_magnet *m, double seconds) {
  m->zeroLen = seconds < 0.5 ? 0.5 : seconds > 20 ? 20 : seconds;
  m->zeroWanted = 1; m->zeroUntil = -1; m->zeroed = 0;
  memset(m->sum, 0, sizeof m->sum); m->sumE = 0; m->sumN = 0;
  m->switches = 0; m->last = 0; m->click = -1; m->flow = 999; m->judged = 1; m->state = 0; m->slowSet = 0;
  m->ac = m->dc = 0;
}

double ix_magnet_alias(double fs) {
  if (!(fs > 1)) return 0;
  double k = floor(50.0 / fs + 0.5);
  return fabs(50.0 - k * fs);
}

static double limitAC(const ix_magnet *m) { double l = 4 * m->acFloor; return l < 3 ? 3 : l > 400 ? 400 : l; }
static double limitDC(const ix_magnet *m) { return m->biasKnown ? 35 : 80; }

static void turn(double *q, const double *w, double dt) {
  double a = sqrt(w[0] * w[0] + w[1] * w[1] + w[2] * w[2]), ang = a * dt;
  if (ang < 1e-9) return;
  double x = w[0] / a, y = w[1] / a, z = w[2] / a, c = cos(ang), s = sin(ang), k = 1 - c;
  double d[9] = { c + x * x * k, x * y * k - z * s, x * z * k + y * s, y * x * k + z * s, c + y * y * k, y * z * k - x * s, z * x * k - y * s, z * y * k + x * s, c + z * z * k };
  double o[9];
  for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++) o[i * 3 + j] = q[i * 3] * d[j] + q[i * 3 + 1] * d[3 + j] + q[i * 3 + 2] * d[6 + j];
  // keep it a rotation: rows normalised, third from the other two
  double n0 = sqrt(o[0] * o[0] + o[1] * o[1] + o[2] * o[2]);
  for (int j = 0; j < 3; j++) o[j] /= n0;
  double p = o[0] * o[3] + o[1] * o[4] + o[2] * o[5];
  for (int j = 0; j < 3; j++) o[3 + j] -= p * o[j];
  double n1 = sqrt(o[3] * o[3] + o[4] * o[4] + o[5] * o[5]);
  for (int j = 0; j < 3; j++) o[3 + j] /= n1;
  o[6] = o[1] * o[5] - o[2] * o[4]; o[7] = o[2] * o[3] - o[0] * o[5]; o[8] = o[0] * o[4] - o[1] * o[3];
  memcpy(q, o, sizeof o);
}

static void note(ix_magnet *m, int dir, double t) {
  if (t < m->quietUntil) return;
  m->switches++; m->last = dir; m->lastAt = t; m->click = -1; m->flow = 999; m->judged = 0;
  m->quietUntil = t + 1.2;
}

static const reading *back(const ix_magnet *m, int i) { return &m->r[(m->count - i) & (RING - 1)]; }
static int have(const ix_magnet *m) { return m->count < RING ? m->count : RING; }

/// AC amplitude over [a, b] seconds, from the jumps between readings.
static double acOver(const ix_magnet *m, double a, double b) {
  double s = 0; int n = 0, h = have(m);
  for (int i = 1; i <= h; i++) { const reading *r = back(m, i); if (r->t < a) break; if (r->t <= b) { s += r->e2; n++; } }
  return n ? sqrt(2 * s / n) : 0;
}

/// The strongest short stretch of the `len` seconds before `end`.
static double acHold(const ix_magnet *m, double end, double len) {
  double best = 0;
  for (double at = end; at > end - len + 1e-6; at -= SHORTW) { double v = acOver(m, at - SHORTW, at); if (v > best) best = v; }
  return best;
}

/// Was the phone at rest over [a, b]? Turning under 0.35 rad/s, moving under 0.03 g on average.
static int resting(const ix_magnet *m, double a, double b) {
  double w = 0, s = 0; int n = 0, h = have(m);
  for (int i = 1; i <= h; i++) { const reading *r = back(m, i); if (r->t < a) break; if (r->t <= b) { if (r->w > w) w = r->w; s += r->a; n++; } }
  return n > 2 && w < 0.35 && s / n < 0.03;
}

/// Mean field over [a, b] and how much it wandered.
static int meanOver(const ix_magnet *m, double a, double b, double *mean, double *spread) {
  double s[3] = {0}, q[3] = {0}; int n = 0, h = have(m);
  for (int i = 1; i <= h; i++) { const reading *r = back(m, i); if (r->t < a) break; if (r->t <= b) { for (int k = 0; k < 3; k++) { s[k] += r->f[k]; q[k] += r->f[k] * r->f[k]; } n++; } }
  if (n < 5) return 0;
  double v = 0; for (int k = 0; k < 3; k++) { mean[k] = s[k] / n; v += q[k] / n - mean[k] * mean[k]; }
  *spread = sqrt(v > 0 ? v : 0);
  return 1;
}

/// The moment around `mid` where the field changed most.
static double sharpest(const ix_magnet *m, double mid, int ac) {
  double best = -1, at = mid;
  for (double t = mid - 0.2; t <= mid + 0.2; t += 0.02) {
    double d = 0;
    if (ac) d = acOver(m, t, t + 0.08) - acOver(m, t - 0.1, t - 0.02);
    else { double p[3], n[3], s; if (meanOver(m, t - 0.1, t - 0.005, p, &s) && meanOver(m, t + 0.005, t + 0.1, n, &s)) for (int k = 0; k < 3; k++) d += (n[k] - p[k]) * (n[k] - p[k]); }
    if (d > best) { best = d; at = t; }
  }
  return at;
}

void ix_magnet_feed(ix_magnet *m, double t, const double *raw, const double *bias, const double *gyro, const double *acc) {
  for (int k = 0; k < 3; k++) if (!isfinite(raw[k]) || !isfinite(gyro[k]) || !isfinite(acc[k])) return;
  if (m->count) {
    double d = t - m->r[(m->count - 1) & (RING - 1)].t;
    if (d <= 1e-4) return;
    if (d > 0.5) { m->count = 0; m->slowSet = 0; }           // a break in the readings: start over
    if (d > 2) { m->zeroed = 0; m->zeroWanted = 0; m->state = 0; m->ac = m->dc = 0; }   // long enough to have lost which way the phone turned
    else m->dt = m->dt > 0 ? m->dt + 0.02 * (d - m->dt) : d;
  }
  // the phone's own field is taken once, at zeroing: next to a coil iOS would start to "correct" the coil away
  if (bias && isfinite(bias[0] + bias[1] + bias[2]) && !m->zeroed) { memcpy(m->bias, bias, sizeof m->bias); m->biasKnown = 1; }

  double w = sqrt(gyro[0] * gyro[0] + gyro[1] * gyro[1] + gyro[2] * gyro[2]);
  if (m->count) turn(m->q, gyro, t - m->r[(m->count - 1) & (RING - 1)].t);
  double b[3] = { raw[0] - m->bias[0], raw[1] - m->bias[1], raw[2] - m->bias[2] }, f[3];
  for (int i = 0; i < 3; i++) f[i] = m->q[i * 3] * b[0] + m->q[i * 3 + 1] * b[1] + m->q[i * 3 + 2] * b[2];

  // AC: second difference of the reading, in a frame that doesn't turn. What moves slowly (the hand) all but vanishes in it;
  // what flips from reading to reading comes out four times larger.
  double e2 = 0;
  if (m->count >= 2) {
    const reading *r1 = &m->r[(m->count - 1) & (RING - 1)], *r2 = &m->r[(m->count - 2) & (RING - 1)];
    double fs = m->dt > 0 ? 1 / m->dt : 100, sn = sin(M_PI * ix_magnet_alias(fs) / fs), gain = 4 * sn * sn;
    if (gain < 1.2) gain = 1.2;                               // too slow a rate: under-reads, never over-reads
    for (int k = 0; k < 3; k++) { double e = (f[k] - 2 * r1->f[k] + r2->f[k]) / gain; e2 += e * e; }
  }
  reading *r = &m->r[m->count & (RING - 1)];
  r->t = t; memcpy(r->f, f, sizeof f); r->e2 = e2; r->w = w; r->a = sqrt(acc[0] * acc[0] + acc[1] * acc[1] + acc[2] * acc[2]);
  m->count++;

  // steady field: half a second of average against the Earth's
  double a = 1 - exp(-(m->dt > 0 ? m->dt : 0.01) / 0.12);
  if (!m->slowSet) { memcpy(m->slow, f, sizeof f); m->slowSet = 1; }
  for (int k = 0; k < 3; k++) m->slow[k] += a * (f[k] - m->slow[k]);

  if (m->zeroWanted) {
    if (m->zeroUntil < 0) {
      m->zeroUntil = t + m->zeroLen;
      memset(m->q, 0, sizeof m->q); m->q[0] = m->q[4] = m->q[8] = 1; m->count = 0; m->slowSet = 0;
      return;
    }
    if (m->count > 3) { for (int k = 0; k < 3; k++) m->sum[k] += f[k]; m->sumE += e2; m->sumN++; }
    if (t >= m->zeroUntil && m->sumN > 10) {
      for (int k = 0; k < 3; k++) m->earth[k] = m->sum[k] / m->sumN;
      m->acFloor = sqrt(2 * m->sumE / m->sumN);
      m->zeroWanted = 0; m->zeroed = 1; m->state = 0; m->quietUntil = t + 0.5;
    }
    return;
  }
  if (!m->zeroed) return;

  m->ac = acHold(m, t, HOLD);        // 50 Hz seen at about 100 readings a second fades in and out: keep its crest
  double d2 = 0; for (int k = 0; k < 3; k++) { double d = m->slow[k] - m->earth[k]; d2 += d * d; }
  m->dc = sqrt(d2);

  double la = limitAC(m), ld = limitDC(m);
  int was = m->state;
  if (m->ac > la * (was == 1 ? 0.6 : 1)) m->state = 1;
  else if (m->dc > ld * (was == 2 ? 0.7 : 1)) m->state = 2;
  else m->state = 0;

  // a switch: the field jumps while the phone rests on the coil. Bringing the phone to a coil raises it too, but that
  // takes a movement, which the accelerometer and gyroscope show. (The plunger's own kick is short and is left out.)
  if (t <= m->quietUntil || m->count < 60) return;
  const double half = 0.12, mid = t - 2 * half;
  if (!resting(m, mid - 0.55, mid - 0.08) || !resting(m, mid + 0.12, t)) return;

  double after = acOver(m, mid + 0.02, t), before = acHold(m, mid - 0.04, HOLD);
  if (after > la && before < 0.6 * la && after > 3 * before) { note(m, 1, sharpest(m, mid, 1)); return; }

  // off: AC seen near its own frequency fades in and out by itself, so only after most of a HOLD without it
  double gone = acHold(m, t, HOLD * 0.8), edge = t - HOLD * 0.8;
  if (gone < 0.6 * la && resting(m, edge - 0.5, edge - 0.08) && resting(m, edge + 0.12, t)) {
    double then = acHold(m, edge - 0.05, 0.8), last = acOver(m, edge - 0.3, edge - 0.02);
    if (then > la && last > 0.3 * then && gone < 0.25 * then) { note(m, -1, edge); return; }
  }

  // DC: a step of the steady field
  if (before < la && after < la) {
    double p[3], n[3], sp, sn;
    if (meanOver(m, mid - 0.5, mid - 0.1, p, &sp) && meanOver(m, mid + 0.1, t, n, &sn)) {
      double s2 = 0, eb = 0, ea = 0;
      for (int k = 0; k < 3; k++) { s2 += (n[k] - p[k]) * (n[k] - p[k]); eb += (p[k] - m->earth[k]) * (p[k] - m->earth[k]); ea += (n[k] - m->earth[k]) * (n[k] - m->earth[k]); }
      if (sqrt(s2) > 12 && sqrt(s2) > 6 * sp && sqrt(s2) > 6 * sn) note(m, ea > eb ? 1 : -1, sharpest(m, mid, 0));
    }
  }
}

// ---------- sound: envelope of 1.5 kHz and up ----------

static void setRate(ix_magnet *m, double rate, double t0) {
  double w0 = 2 * M_PI * 1500 / rate, c = cos(w0), al = sin(w0) / (2 * 0.7071), a0 = 1 + al;
  m->b0 = (1 + c) / 2 / a0; m->b1 = -(1 + c) / a0; m->b2 = m->b0; m->a1 = -2 * c / a0; m->a2 = (1 - al) / a0;
  m->rate = rate; m->envN = 0; m->envT0 = t0; m->accE = 0; m->accN = 0;
  memset(m->hx, 0, sizeof m->hx); memset(m->hy, 0, sizeof m->hy); memset(m->hx2, 0, sizeof m->hx2); memset(m->hy2, 0, sizeof m->hy2);
}

static int cmpf(const void *a, const void *b) { float d = *(const float *)a - *(const float *)b; return (d > 0) - (d < 0); }

/// Median (or, with top, the maximum) of the envelope over [a, b] seconds; 0 when not all there.
static double envOver(const ix_magnet *m, double a, double b, int top) {
  long i0 = (long)ceil((a - m->envT0) / ENVMS), i1 = (long)floor((b - m->envT0) / ENVMS);
  if (i1 >= m->envN) return 0;
  if (i0 < 0) i0 = 0;
  if (i0 < m->envN - ENV) i0 = m->envN - ENV;
  int n = (int)(i1 - i0); if (n < 20) return 0; if (n > 2048) { i0 = i1 - 2048; n = 2048; }
  float v[2048]; double best = 0;
  for (int i = 0; i < n; i++) { v[i] = m->env[(i0 + i) & (ENV - 1)]; if (v[i] > best) best = v[i]; }
  if (top) return best;
  qsort(v, (size_t)n, sizeof(float), cmpf);
  return v[n / 2];
}

void ix_magnet_sound(ix_magnet *m, double t0, double rate, const float *x, int n) {
  if (!(rate > 8000)) return;
  double should = m->envT0 + (double)m->envN * ENVMS;
  if (m->rate != rate || fabs(should - t0) > 0.08) setRate(m, rate, t0);   // first buffer or a gap
  int per = (int)(rate * ENVMS + 0.5);
  for (int i = 0; i < n; i++) {
    double v = isfinite(x[i]) ? x[i] : 0;
    double y = m->b0 * v + m->b1 * m->hx[0] + m->b2 * m->hx[1] - m->a1 * m->hy[0] - m->a2 * m->hy[1];
    m->hx[1] = m->hx[0]; m->hx[0] = v; m->hy[1] = m->hy[0]; m->hy[0] = y;
    double z = m->b0 * y + m->b1 * m->hx2[0] + m->b2 * m->hx2[1] - m->a1 * m->hy2[0] - m->a2 * m->hy2[1];
    m->hx2[1] = m->hx2[0]; m->hx2[0] = y; m->hy2[1] = m->hy2[0]; m->hy2[0] = z;
    m->accE += z * z;
    if (++m->accN == per) { m->env[m->envN & (ENV - 1)] = (float)(m->accE / per + 1e-16); m->envN++; m->accE = 0; m->accN = 0; }
  }
  if (m->last && !m->judged) {
    double t = m->lastAt, base = envOver(m, t - 1.4, t - 0.35, 0);
    if (base > 0 && m->click < 0) { double peak = envOver(m, t - 0.3, t + 0.3, 1); if (peak > 0) { double c = 10 * log10(peak / base); m->click = c < 0 ? 0 : c; } }
    if (base > 0) { double later = envOver(m, t + 0.7, t + 2.5, 0); if (later > 0) { m->flow = 10 * log10(later / base); m->judged = 1; } }
  }
}

void ix_magnet_read(const ix_magnet *m, float *o) {
  double now = m->count ? back(m, 1)->t : 0;
  o[0] = (float)m->ac; o[1] = (float)m->dc; o[2] = (float)limitAC(m); o[3] = (float)limitDC(m);
  o[4] = (float)m->state; o[5] = (float)m->switches; o[6] = (float)m->last; o[7] = (float)m->click; o[8] = (float)m->flow;
  o[9] = m->last ? (float)(now - m->lastAt) : 0;
  o[10] = m->dt > 0 ? (float)(1 / m->dt) : 0; o[11] = (float)m->biasKnown; o[12] = resting(m, now - 0.4, now);
  o[13] = m->zeroed ? 0 : m->zeroWanted ? (float)(m->zeroUntil < 0 ? m->zeroLen : fmax(0, m->zeroUntil - now)) : -1;
}
