// See IxCore.h. The method, step by step:
//  1. Short-time Fourier transform of the four channels (21 ms windows, 5 ms steps).
//  2. For every frequency: the acoustic intensity vector Re{W* . (X, Y, Z)}, which points at the source.
//  3. Keep only the time-frequency spots that come straight from one source: the direction must hold
//     steady over neighbouring frequencies and instants, attacks count more (the direct sound arrives
//     before its echoes), dying tails count less (they are only echoes).
//  4. Each spot votes on a map of the whole sphere, fixed in the room.
//  5. The peaks of the map are the sources; they are followed over time with their uncertainty.

#include "IxCore.h"

#include <math.h>
#include <stdlib.h>
#include <string.h>

#define NMAX 4096
#define HALF (NMAX / 2 + 1)
#define GRID 1002        // points on the sphere, about 6 degrees apart
#define LUT_Z 96
#define LUT_A 192
#define NEIGH 90
#define PI_F 3.14159265358979f
#define SLOTS (IX_MAX_SOURCES + 3)

// Numbers chosen by trying them on simulated rooms (app/research/simulate.py).
enum { T_CLEAN, T_POW, T_TAIL, T_KERNEL, T_KEEP, T_SHORT, T_SHORTMS, T_AVG, T_CLEANPOW, T_CENTRE, T_FREQ, T_COUNT };
#ifdef IX_TUNING
#define TUNE static float
void ix_tune(int i, float v);
#else
#define TUNE static const float
#endif
TUNE T[T_COUNT] = {
  0.75f,   // how steady a direction must be to count (0..1)
  0.05f,   // louder spots count more: power to this exponent
  0.40f,   // weight of a dying tail (echoes)
  8.0f,    // sharpness of a vote on the sphere (echoes blur directions, so votes are wide)
  4.0f,    // seconds to forget
  25.0f,   // weight of the very first instants of an attack
  2.5f,    // how long those first instants last, ms
  0.012f,  // direction averaging, s
  4.0f,    // steadier directions count more: exponent
  0.77f,   // cosine of the radius around a peak used for its centre (40 degrees)
  1.0f,    // lower frequencies count more: (1 kHz / f) to this exponent
};
#ifdef IX_TUNING
void ix_tune(int i, float v) { T[i] = v; }
#endif

typedef struct {
  int used, id, hits;
  float v[3];
  float spread, strength;
  float age;     // seconds since last heard
} source_t;

/// One time-frequency analysis. Two run side by side: a long window for detail,
/// a short one that catches the first instants of an attack, before the echoes arrive.
typedef struct {
  int n, hop, k0, k1, since, primed;
  float win[NMAX], twr[NMAX / 2], twi[NMAX / 2];
  int rev[NMAX];
  float iv[HALF][3], ew[HALF], ed[HALF];
  float trail[HALF], peak[HALF], open[HALF];
} stage_t;

struct ix_core {
  double fs, low, high;
  stage_t lng, sht;
  float ring[4][NMAX];
  int rpos, fill;

  // sphere map
  float g[GRID][3];
  unsigned short lut[LUT_Z][LUT_A];
  unsigned short nb[GRID][NEIGH];
  float nw[GRID][NEIGH];
  float map[GRID], smooth[GRID];

  float axes[9], pose[9];
  int havePose;

  // sums over one result (~40 ms)
  float blkT, blkE; int blkN;
  float blkMass, blkAll, blkMic[3];
  float level, clarity, mic[3], micW;

  // is it one endless tone? (its direction can't be trusted from one spot)
  float fm[HALF], attack, steady, tonal;

  source_t src[SLOTS];
  int nextId;
};

// ---------- FFT ----------

static void make_window(stage_t *c, int n) {
  int bits = 0;
  while ((1 << bits) < n) bits++;
  for (int i = 0; i < n; i++) {
    c->win[i] = 0.5f - 0.5f * cosf(2 * PI_F * i / n);
    int r = 0;
    for (int b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
    c->rev[i] = r;
  }
  for (int i = 0; i < n / 2; i++) {
    c->twr[i] = cosf(2 * PI_F * i / n);
    c->twi[i] = -sinf(2 * PI_F * i / n);
  }
}

static void fft(const stage_t *c, float *re, float *im) {
  int n = c->n;
  for (int i = 0; i < n; i++) {
    int j = c->rev[i];
    if (j > i) {
      float t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (int len = 2; len <= n; len <<= 1) {
    int half = len / 2, step = n / len;
    for (int s = 0; s < n; s += len)
      for (int k = 0; k < half; k++) {
        float wr = c->twr[k * step], wi = c->twi[k * step];
        int a = s + k, b = a + half;
        float xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
      }
  }
}

// ---------- sphere map ----------

static int lut_index(const ix_core *c, const float *v) {
  int iz = (int)((v[2] + 1) * 0.5f * LUT_Z);
  if (iz < 0) iz = 0;
  if (iz >= LUT_Z) iz = LUT_Z - 1;
  int ia = (int)((atan2f(v[1], v[0]) / (2 * PI_F) + 0.5f) * LUT_A);
  if (ia < 0) ia = 0;
  if (ia >= LUT_A) ia = LUT_A - 1;
  return c->lut[iz][ia];
}

static void build_sphere(ix_core *c) {
  const float ga = PI_F * (3 - sqrtf(5));
  for (int i = 0; i < GRID; i++) {
    float z = 1 - 2 * (i + 0.5f) / GRID, r = sqrtf(1 - z * z), a = fmodf(ga * i, 2 * PI_F);
    c->g[i][0] = r * cosf(a); c->g[i][1] = r * sinf(a); c->g[i][2] = z;
  }
  for (int iz = 0; iz < LUT_Z; iz++)
    for (int ia = 0; ia < LUT_A; ia++) {
      float z = 2 * (iz + 0.5f) / LUT_Z - 1, r = sqrtf(1 - z * z);
      float a = ((ia + 0.5f) / LUT_A - 0.5f) * 2 * PI_F;
      float v[3] = {r * cosf(a), r * sinf(a), z}, best = -2;
      int bi = 0;
      for (int i = 0; i < GRID; i++) {
        float d = v[0] * c->g[i][0] + v[1] * c->g[i][1] + v[2] * c->g[i][2];
        if (d > best) { best = d; bi = i; }
      }
      c->lut[iz][ia] = (unsigned short)bi;
    }
  // the closest points around each one, with a smooth weight
  for (int i = 0; i < GRID; i++) {
    float bd[NEIGH];
    int cnt = 0;
    for (int j = 0; j < GRID; j++) {
      float d = c->g[i][0] * c->g[j][0] + c->g[i][1] * c->g[j][1] + c->g[i][2] * c->g[j][2];
      if (cnt == NEIGH && d <= bd[cnt - 1]) continue;
      int p = cnt < NEIGH ? cnt++ : NEIGH - 1;
      while (p > 0 && bd[p - 1] < d) { bd[p] = bd[p - 1]; c->nb[i][p] = c->nb[i][p - 1]; p--; }
      bd[p] = d; c->nb[i][p] = (unsigned short)j;
    }
    for (int p = 0; p < NEIGH; p++) c->nw[i][p] = expf(T[T_KERNEL] * (bd[p] - 1));
  }
}

// ---------- set-up ----------

static void set_stage(stage_t *g, int n, int hop, double fs, double low, double high) {
  memset(g, 0, sizeof *g);
  g->n = n; g->hop = hop;
  make_window(g, n);
  double df = fs / n;
  g->k0 = (int)ceil(low / df);
  g->k1 = (int)floor(high / df);
  if (g->k1 < g->k0) g->k0 = g->k1 = (int)floor(0.5 * (low + high) / df + 0.5);
  if (g->k0 < 2) g->k0 = 2;
  if (g->k1 > n / 2 - 2) g->k1 = n / 2 - 2;
  if (g->k1 < g->k0) g->k1 = g->k0;
}

static void configure(ix_core *c) {
  // a single tone needs fine frequency resolution, everything else needs quick reactions
  int half = c->fs < 30000 ? 2 : 1;
  if (c->high / c->low < 1.6) set_stage(&c->lng, 4096 / half, 512 / half, c->fs, c->low, c->high);
  else set_stage(&c->lng, 1024 / half, 256 / half, c->fs, c->low, c->high);
  set_stage(&c->sht, 256 / half, 64 / half, c->fs, c->low, c->high);
  c->rpos = c->fill = 0;
  memset(c->ring, 0, sizeof c->ring);
}

void ix_reset(ix_core *c) {
  configure(c);
  memset(c->map, 0, sizeof c->map);
  memset(c->smooth, 0, sizeof c->smooth);
  memset(c->src, 0, sizeof c->src);
  memset(c->fm, 0, sizeof c->fm);
  c->attack = c->steady = c->tonal = 0;
  c->blkT = c->blkE = c->blkMass = c->blkAll = 0;
  c->blkN = 0;
  c->blkMic[0] = c->blkMic[1] = c->blkMic[2] = 0;
  c->level = -120; c->clarity = 0; c->micW = 0;
}

ix_core *ix_create(double sampleRate) {
  ix_core *c = (ix_core *)calloc(1, sizeof(ix_core));
  if (!c) return NULL;
  c->fs = sampleRate;
  c->low = 300; c->high = 6000;
  const float ax[9] = {0, -1, 0, 0, 0, 1, -1, 0, 0};
  memcpy(c->axes, ax, sizeof ax);
  c->nextId = 1;
  build_sphere(c);
  ix_reset(c);
  return c;
}

void ix_destroy(ix_core *c) { free(c); }

void ix_set_band(ix_core *c, double low, double high) {
  c->low = low < 30 ? 30 : low;
  c->high = high > c->fs * 0.48 ? c->fs * 0.48 : high;
  ix_reset(c);
}

void ix_set_axes(ix_core *c, const float *m9) {
  memcpy(c->axes, m9, 9 * sizeof(float));
  memset(c->map, 0, sizeof c->map);
  memset(c->src, 0, sizeof c->src);
}

static void mul(const float *m, const float *v, float *o) {
  float a = m[0] * v[0] + m[1] * v[1] + m[2] * v[2];
  float b = m[3] * v[0] + m[4] * v[1] + m[5] * v[2];
  float d = m[6] * v[0] + m[7] * v[1] + m[8] * v[2];
  o[0] = a; o[1] = b; o[2] = d;
}

// ---------- one window ----------

static void analyse(ix_core *c, stage_t *g, int isShort) {
  int n = g->n;
  float ar[NMAX], ai[NMAX], br[NMAX], bi[NMAX];
  int from = (c->rpos - n + NMAX) % NMAX;
  for (int i = 0; i < n; i++) {
    int j = (from + i) % NMAX;
    float w = g->win[i];
    ar[i] = c->ring[0][j] * w; ai[i] = c->ring[1][j] * w;  // W, Y
    br[i] = c->ring[2][j] * w; bi[i] = c->ring[3][j] * w;  // Z, X
  }
  fft(g, ar, ai);
  fft(g, br, bi);

  float dt = (float)(g->hop / c->fs);
  float window = (float)(n / c->fs);
  float aS = expf(-dt / (isShort ? 0.0025f : window > 0.05f ? 0.045f : T[T_AVG]));
  float aT = expf(-dt / (isShort ? 0.050f : window > 0.05f ? 0.2f : 0.1f));  // "just before"
  float aP = expf(-dt / (window > 0.05f ? 0.3f : 0.15f));                    // recent maximum
  float first = T[T_SHORTMS] * 0.001f;
  float scale = 4.0f / ((float)n * (float)n);
  float eBand = 0;

  for (int k = g->k0 - 1; k <= g->k1 + 1; k++) {
    int m = n - k;
    // two real signals per transform
    float Wr = 0.5f * (ar[k] + ar[m]), Wi = 0.5f * (ai[k] - ai[m]);
    float Yr = 0.5f * (ai[k] + ai[m]), Yi = 0.5f * (ar[m] - ar[k]);
    float Zr = 0.5f * (br[k] + br[m]), Zi = 0.5f * (bi[k] - bi[m]);
    float Xr = 0.5f * (bi[k] + bi[m]), Xi = 0.5f * (br[m] - br[k]);
    float p = (Wr * Wr + Wi * Wi) * scale;
    float q = (Xr * Xr + Xi * Xi + Yr * Yr + Yi * Yi + Zr * Zr + Zi * Zi) * scale;
    g->iv[k][0] = aS * g->iv[k][0] + (1 - aS) * (Wr * Xr + Wi * Xi) * scale;
    g->iv[k][1] = aS * g->iv[k][1] + (1 - aS) * (Wr * Yr + Wi * Yi) * scale;
    g->iv[k][2] = aS * g->iv[k][2] + (1 - aS) * (Wr * Zr + Wi * Zi) * scale;
    g->ew[k] = aS * g->ew[k] + (1 - aS) * p;
    g->ed[k] = aS * g->ed[k] + (1 - aS) * q;

    if (!g->primed) { g->trail[k] = p; g->peak[k] = p; }
    float P = g->ew[k];
    // attack: much louder than just before -> the direct sound is arriving
    if (isShort) {
      if (p > 8 * g->trail[k] + 1e-13f && g->open[k] < -0.050f) g->open[k] = first;
      else g->open[k] -= dt;
    }
    g->trail[k] = aT * g->trail[k] + (1 - aT) * p;
    g->peak[k] = P > g->peak[k] ? P : aP * g->peak[k] + (1 - aP) * P;
    if (k >= g->k0 && k <= g->k1) eBand += p;
  }
  g->primed = 1;

  float hz = (float)(c->fs / n);
  for (int k = g->k0; k <= g->k1; k++) {
    if (isShort && g->open[k] <= 0) continue;
    // average with the two neighbouring frequencies
    float I[3], ew = g->ew[k - 1] + g->ew[k] + g->ew[k + 1], ed = g->ed[k - 1] + g->ed[k] + g->ed[k + 1];
    for (int j = 0; j < 3; j++) I[j] = g->iv[k - 1][j] + g->iv[k][j] + g->iv[k + 1][j];
    float l = sqrtf(I[0] * I[0] + I[1] * I[1] + I[2] * I[2]);
    if (l <= 0) continue;
    // 1 = one plane wave, 0 = sound from everywhere (does not depend on channel gains)
    float clean = fminf(1, l / (sqrtf(ew * ed) + 1e-20f));
    float P = g->ew[k];
    float base = powf(P + 1e-16f, T[T_POW]) * powf(1000.f / (k * hz), T[T_FREQ]);
    if (!isShort) c->blkAll += base;
    if (clean < T[T_CLEAN]) continue;
    float w = powf((clean - T[T_CLEAN]) / (1 - T[T_CLEAN]), T[T_CLEANPOW]) * base;
    if (isShort) w *= T[T_SHORT];
    else if (P < 0.5f * g->peak[k]) w *= T[T_TAIL];
    if (w <= 0) continue;
    float mic[3] = {I[0] / l, I[1] / l, I[2] / l};
    c->blkMass += w;
    if (isShort) c->attack += w; else { c->steady += w; c->fm[k] += w * k; }
    for (int j = 0; j < 3; j++) c->blkMic[j] += w * mic[j];
    if (c->havePose) {
      float d[3], r[3];
      mul(c->axes, mic, d);
      mul(c->pose, d, r);
      c->map[lut_index(c, r)] += w;
    }
  }
  if (!isShort) { c->blkE += eBand; c->blkN++; c->blkT += dt; }
}

// ---------- sources ----------

static float dot3(const float *a, const float *b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

static void follow(ix_core *c, float dt, float mass) {
  // forget faster while something new is heard, hold when it is quiet
  float keep = expf(-dt / (mass > 0 ? T[T_KEEP] : 25.f));
  float total = 0;
  for (int i = 0; i < GRID; i++) { c->map[i] *= keep; total += c->map[i]; }
  for (int s = 0; s < SLOTS; s++) if (c->src[s].used) c->src[s].age += dt;
  if (total <= 0) return;
  float s1 = 0, s2 = 0;
  for (int k = c->lng.k0; k <= c->lng.k1; k++) { c->fm[k] *= keep; s1 += c->fm[k]; s2 += c->fm[k] * c->fm[k]; }
  c->attack *= keep; c->steady *= keep;
  // few frequencies and no attacks = a steady tone: echoes and direct sound can't be told apart
  float kinds = s2 > 0 ? s1 * s1 / s2 : 0, att = c->attack / (c->steady + c->attack + 1e-20f);
  float tonal = fmaxf(0, fminf(1, (7 - kinds) / 3)) * fmaxf(0, 1 - att / 0.25f);
  c->tonal += 0.1f * (tonal - c->tonal);

  for (int i = 0; i < GRID; i++) {
    float a = 0;
    for (int p = 0; p < NEIGH; p++) a += c->nw[i][p] * c->map[c->nb[i][p]];
    c->smooth[i] = a;
  }

  float first = 0;
  float found[IX_MAX_SOURCES][3];
  int nf = 0;
  for (int t = 0; t < IX_MAX_SOURCES; t++) {
    int bi = -1;
    float best = 0;
    for (int i = 0; i < GRID; i++) {
      if (c->smooth[i] <= best) continue;
      int near = 0;
      for (int u = 0; u < nf; u++) if (dot3(c->g[i], found[u]) > 0.82f) near = 1;  // 35 degrees
      if (!near) { best = c->smooth[i]; bi = i; }
    }
    if (bi < 0) break;
    if (t == 0) first = best;
    else if (best < 0.45f * first) break;

    // centre and width of the peak
    float m[3] = {0, 0, 0}, mw = 0;
    for (int i = 0; i < GRID; i++) {
      float d = dot3(c->g[i], c->g[bi]);
      if (d < T[T_CENTRE] || c->map[i] <= 0) continue;
      float w = c->map[i];
      for (int j = 0; j < 3; j++) m[j] += w * c->g[i][j];
      mw += w;
    }
    float l = sqrtf(dot3(m, m));
    if (l <= 0 || mw <= 0) break;
    for (int j = 0; j < 3; j++) { m[j] /= l; found[nf][j] = m[j]; }
    nf++;
    float share = mw / total;

    // which known source is it?
    int si = -1;
    float bd = 0.90f;  // 25 degrees
    for (int s = 0; s < SLOTS; s++)
      if (c->src[s].used && dot3(c->src[s].v, m) > bd) { bd = dot3(c->src[s].v, m); si = s; }
    if (si < 0) {
      float worst = -1;
      for (int s = 0; s < SLOTS; s++) {
        if (!c->src[s].used) { si = s; break; }
        float bad = c->src[s].age + (1 - c->src[s].strength);
        if (bad > worst) { worst = bad; si = s; }
      }
      memset(&c->src[si], 0, sizeof(source_t));
      c->src[si].used = 1;
      c->src[si].id = c->nextId++;
      memcpy(c->src[si].v, m, sizeof m);
      c->src[si].spread = 25;
    }
    source_t *s = &c->src[si];
    float g = 0.35f;
    for (int j = 0; j < 3; j++) s->v[j] += g * (m[j] - s->v[j]);
    float sl = sqrtf(dot3(s->v, s->v));
    for (int j = 0; j < 3; j++) s->v[j] /= sl;
    float spread = fmaxf(12 + 60 * (1 - share), 50 * c->tonal);
    s->spread += 0.2f * (spread - s->spread);
    s->strength += 0.2f * (share * (t == 0 ? 1 : best / first) - s->strength);
    if (mass > 0) { s->hits++; s->age = 0; }
  }

  for (int s = 0; s < SLOTS; s++) {
    source_t *q = &c->src[s];
    if (!q->used) continue;
    // a never-confirmed blip goes away quickly, a real source is kept for two minutes
    if ((q->hits < 5 && q->age > 1.0f) || q->age > 120) q->used = 0;
    else if (q->age > 0.5f) q->strength *= expf(-dt / 8.f);
  }
}

int ix_feed(ix_core *c, const float *w, const float *y, const float *z, const float *x, int n, const float *pose9) {
  int ready = 0;
  if (pose9) { memcpy(c->pose, pose9, sizeof c->pose); c->havePose = 1; }
  const float *in[4] = {w, y, z, x};
  for (int i = 0; i < n; i++) {
    for (int ch = 0; ch < 4; ch++) c->ring[ch][c->rpos] = in[ch][i];
    c->rpos = (c->rpos + 1) % NMAX;
    if (c->fill < NMAX) c->fill++;
    if (++c->sht.since >= c->sht.hop && c->fill >= c->sht.n) { c->sht.since = 0; analyse(c, &c->sht, 1); }
    if (++c->lng.since < c->lng.hop || c->fill < c->lng.n) continue;
    c->lng.since = 0;
    analyse(c, &c->lng, 0);
    if (c->blkT < 0.038f) continue;
    c->level = 10 * log10f(c->blkE / c->blkN + 1e-12f);
    c->clarity = c->blkAll > 0 ? fminf(1, c->blkMass / c->blkAll) : 0;
    float l = sqrtf(dot3(c->blkMic, c->blkMic));
    c->micW = l;
    for (int j = 0; j < 3; j++) c->mic[j] = l > 0 ? c->blkMic[j] / l : 0;
    follow(c, c->blkT, c->blkMass);
    c->blkT = c->blkE = c->blkMass = c->blkAll = 0;
    c->blkN = 0;
    c->blkMic[0] = c->blkMic[1] = c->blkMic[2] = 0;
    ready = 1;
  }
  return ready;
}

int ix_sources(const ix_core *c, float *out) {
  int order[SLOTS], n = 0;
  for (int s = 0; s < SLOTS; s++)
    if (c->src[s].used && c->src[s].hits >= 5) {
      int p = n++;
      while (p > 0 && c->src[order[p - 1]].strength < c->src[s].strength) { order[p] = order[p - 1]; p--; }
      order[p] = s;
    }
  if (n > IX_MAX_SOURCES) n = IX_MAX_SOURCES;
  for (int i = 0; i < n; i++) {
    const source_t *s = &c->src[order[i]];
    float *o = out + i * IX_SOURCE_FLOATS;
    o[0] = s->v[0]; o[1] = s->v[1]; o[2] = s->v[2];
    o[3] = s->spread; o[4] = s->strength; o[5] = s->age; o[6] = (float)s->id; o[7] = 1;
  }
  return n;
}

float ix_level(const ix_core *c) { return c->level; }
float ix_clarity(const ix_core *c) { return c->clarity; }
float ix_tonal(const ix_core *c) { return c->tonal; }
float ix_mic_direction(const ix_core *c, float *o) {
  o[0] = c->mic[0]; o[1] = c->mic[1]; o[2] = c->mic[2];
  return c->micW;
}
