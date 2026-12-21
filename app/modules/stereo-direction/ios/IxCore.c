// See IxCore.h. The method, step by step:
//  1. Short-time Fourier transform of the four channels (21 ms windows, 5 ms steps).
//  2. For every frequency: the acoustic intensity vector Re{W* . (X, Y, Z)}, which points at the source.
//  3. Keep only the time-frequency spots that come straight from one source: the direction must hold
//     steady over neighbouring frequencies and instants, attacks count more (the direct sound arrives
//     before its echoes), dying tails count less (they are only echoes).
//  4. Each spot votes on a map of the whole sphere, fixed in the room.
//  5. The peaks of the map are the sources; they are followed over time with their uncertainty.
//  6. When the phone's position is known too (ARKit), every place you listened from keeps its own
//     sphere of votes. The point of the room that agrees with all of them is where the sound is.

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
#define VIEWS 32          // places listened from
#define VIEW_STEP 0.25f   // metres between them
#define VOX 0.25f         // size of the cubes the room is searched with, metres
#define VX 41             // 10 x 10 x 4 metres
#define VZ 17
#define OCT 48

// Numbers chosen by trying them on simulated rooms (app/research/simulate.py).
enum { T_CLEAN, T_POW, T_TAIL, T_KERNEL, T_KEEP, T_SHORT, T_SHORTMS, T_AVG, T_CLEANPOW, T_CENTRE, T_FREQ, T_FLOOR, T_SHARP, T_VKERNEL, T_COUNT };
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
  1.0f,    // 3D: how wrong one place may be (echoes) before it stops mattering
  2.0f,    // 3D: how much to trust that places agree
  14.0f,   // 3D: sharpness of a vote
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

/// What was heard from one place in the room.
typedef struct {
  int used;
  float pos[3], n;       // mean position, readings behind it
  float heard;           // seconds of clear sound heard here
  float age;             // seconds since last listened from here
  float map[GRID], dens[GRID];
  int dirty;
} view_t;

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

  // 3D
  int havePos;
  float at[3];
  view_t view[VIEWS];
  int cur;
  float vw[GRID][NEIGH];
  unsigned short oct[OCT][OCT];
  float vox[VZ][VX][VX];
  float spotT, conflict;
  int spotOk, spotViews;
  float spot[3], cov[3][3], base;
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
  // a second table without trigonometry (octahedron), for the 3D search
  for (int a = 0; a < OCT; a++)
    for (int b = 0; b < OCT; b++) {
      float x = 2 * (a + 0.5f) / OCT - 1, y = 2 * (b + 0.5f) / OCT - 1, z = 1 - fabsf(x) - fabsf(y);
      if (z < 0) {
        float t = (1 - fabsf(y)) * (x < 0 ? -1.f : 1.f);
        y = (1 - fabsf(x)) * (y < 0 ? -1.f : 1.f);
        x = t;
      }
      float l = sqrtf(x * x + y * y + z * z), best = -2;
      int bi = 0;
      for (int i = 0; i < GRID; i++) {
        float d = (x * c->g[i][0] + y * c->g[i][1] + z * c->g[i][2]) / l;
        if (d > best) { best = d; bi = i; }
      }
      c->oct[a][b] = (unsigned short)bi;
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
    for (int p = 0; p < NEIGH; p++) { c->nw[i][p] = expf(T[T_KERNEL] * (bd[p] - 1)); c->vw[i][p] = expf(T[T_VKERNEL] * (bd[p] - 1)); }
  }
}

// ---------- set-up ----------

static void forget_places(ix_core *c) {
  memset(c->view, 0, sizeof c->view);
  c->cur = -1;
  c->spotOk = c->spotViews = 0;
  c->spotT = c->conflict = c->base = 0;
}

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
  forget_places(c);
  c->blkT = c->blkE = c->blkMass = c->blkAll = 0;
  c->blkN = 0;
  c->blkMic[0] = c->blkMic[1] = c->blkMic[2] = 0;
  c->level = -120; c->clarity = 0; c->micW = 0;
}

ix_core *ix_create(double sampleRate) {
  ix_core *c = (ix_core *)calloc(1, sizeof(ix_core));
  if (!c) return NULL;
  c->fs = sampleRate;
  c->low = 300; c->high = 1700;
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
  forget_places(c);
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
      int cell = lut_index(c, r);
      c->map[cell] += w;
      if (c->cur >= 0) { c->view[c->cur].map[cell] += w; c->view[c->cur].dirty = 1; }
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

// ---------- 3D: the point that agrees with every place ----------

/// Which place are we at? The nearest known one, or a new one.
static void choose_place(ix_core *c) {
  int best = -1, oldest = 0;
  float bd = VIEW_STEP * VIEW_STEP, worst = -1;
  for (int i = 0; i < VIEWS; i++) {
    view_t *v = &c->view[i];
    if (!v->used) { if (worst < 1e9f) { worst = 1e9f; oldest = i; } continue; }
    float d = 0;
    for (int j = 0; j < 3; j++) d += (v->pos[j] - c->at[j]) * (v->pos[j] - c->at[j]);
    if (d < bd) { bd = d; best = i; }
    if (v->age > worst) { worst = v->age; oldest = i; }
  }
  if (best < 0) {
    best = oldest;
    memset(&c->view[best], 0, sizeof(view_t));
    c->view[best].used = 1;
    memcpy(c->view[best].pos, c->at, sizeof c->at);
  }
  c->cur = best;
}

static float place_weight(const view_t *v) {
  return v->used ? fminf(1, v->heard / 0.3f) * expf(-v->age / 60.f) : 0;
}

static void search_room(ix_core *c) {
  int list[VIEWS], n = 0;
  float mid[3] = {0, 0, 0}, sw = 0, wt[VIEWS];
  for (int i = 0; i < VIEWS; i++) {
    view_t *v = &c->view[i];
    float w = place_weight(v);
    if (w < 0.15f) continue;
    if (v->dirty) {
      // votes -> smooth density, 1 = the same from everywhere
      float sum = 0;
      for (int g = 0; g < GRID; g++) {
        float a = 0;
        for (int p = 0; p < NEIGH; p++) a += c->vw[g][p] * v->map[c->nb[g][p]];
        v->dens[g] = a; sum += a;
      }
      float k = sum > 0 ? GRID / sum : 0;
      for (int g = 0; g < GRID; g++) v->dens[g] = logf(T[T_FLOOR] + v->dens[g] * k);
      v->dirty = 0;
    }
    wt[n] = w; list[n++] = i;
    for (int j = 0; j < 3; j++) mid[j] += w * v->pos[j];
    sw += w;
  }
  c->spotViews = n;
  if (n < 2) { c->spotOk = 0; return; }
  for (int j = 0; j < 3; j++) mid[j] /= sw;
  c->base = 0;
  for (int a = 0; a < n; a++) for (int b = a + 1; b < n; b++) {
    float d = 0;
    for (int j = 0; j < 3; j++) { float t = c->view[list[a]].pos[j] - c->view[list[b]].pos[j]; d += t * t; }
    if (d > c->base * c->base) c->base = sqrtf(d);
  }

  float org[3] = {mid[0] - VOX * (VX / 2), mid[1] - VOX * (VX / 2), mid[2] - VOX * (VZ / 2)}, top = -1e9f;
  for (int iz = 0; iz < VZ; iz++) for (int iy = 0; iy < VX; iy++) for (int ix = 0; ix < VX; ix++) {
    float q[3] = {org[0] + VOX * ix, org[1] + VOX * iy, org[2] + VOX * iz}, s = 0;
    for (int a = 0; a < n; a++) {
      const view_t *v = &c->view[list[a]];
      float x = q[0] - v->pos[0], y = q[1] - v->pos[1], z = q[2] - v->pos[2];
      float l1 = fabsf(x) + fabsf(y) + fabsf(z) + 1e-6f;
      x /= l1; y /= l1;
      if (z < 0) {
        float t = (1 - fabsf(y)) * (x < 0 ? -1.f : 1.f);
        y = (1 - fabsf(x)) * (y < 0 ? -1.f : 1.f);
        x = t;
      }
      int ia = (int)((x + 1) * 0.5f * OCT), ib = (int)((y + 1) * 0.5f * OCT);
      if (ia < 0) ia = 0;
      if (ia >= OCT) ia = OCT - 1;
      if (ib < 0) ib = 0;
      if (ib >= OCT) ib = OCT - 1;
      s += wt[a] * v->dens[c->oct[ia][ib]];
    }
    // far cubes are more numerous along a line of sight: give every distance the same chance
    float dx = q[0] - mid[0], dy = q[1] - mid[1], dz = q[2] - mid[2];
    s = T[T_SHARP] * s - logf(dx * dx + dy * dy + dz * dz + 0.1f);
    c->vox[iz][iy][ix] = s;
    if (s > top) top = s;
  }
  // centre and spread of everything that fits nearly as well as the best cube
  double m[3] = {0, 0, 0}, cc[3][3] = {{0}}, tot = 0;
  for (int iz = 0; iz < VZ; iz++) for (int iy = 0; iy < VX; iy++) for (int ix = 0; ix < VX; ix++) {
    float d = c->vox[iz][iy][ix] - top;
    if (d < -8) continue;
    double p = exp(d);
    tot += p;
    m[0] += p * (org[0] + VOX * ix); m[1] += p * (org[1] + VOX * iy); m[2] += p * (org[2] + VOX * iz);
  }
  if (tot <= 0) { c->spotOk = 0; return; }
  for (int j = 0; j < 3; j++) m[j] /= tot;
  for (int iz = 0; iz < VZ; iz++) for (int iy = 0; iy < VX; iy++) for (int ix = 0; ix < VX; ix++) {
    float d = c->vox[iz][iy][ix] - top;
    if (d < -8) continue;
    double p = exp(d) / tot, q[3] = {org[0] + VOX * ix, org[1] + VOX * iy, org[2] + VOX * iz};
    for (int j = 0; j < 3; j++) for (int k = 0; k < 3; k++) cc[j][k] += p * (q[j] - m[j]) * (q[k] - m[k]);
  }
  for (int j = 0; j < 3; j++) {
    c->spot[j] = (float)m[j];
    for (int k = 0; k < 3; k++) c->cov[j][k] = (float)cc[j][k];
  }
  c->spotOk = 1;
}

/// After every result (~40 ms).
static void place_step(ix_core *c, float dt, float mass) {
  if (!c->havePos) return;
  for (int i = 0; i < VIEWS; i++) if (c->view[i].used) c->view[i].age += dt;
  if (c->cur >= 0) {
    view_t *v = &c->view[c->cur];
    v->age = 0;
    if (mass > 0) {
      v->heard += dt;
      v->n += 1;
      for (int j = 0; j < 3; j++) v->pos[j] += (c->at[j] - v->pos[j]) / v->n;
      // staying long: newer sound slowly replaces older
      float keep = expf(-dt / 12.f);
      for (int g = 0; g < GRID; g++) v->map[g] *= keep;
    }
  }
  choose_place(c);

  // The sound clearly comes from somewhere else now: start over.
  if (c->spotOk && mass > 0) {
    const source_t *best = NULL;
    for (int s = 0; s < SLOTS; s++) if (c->src[s].used && c->src[s].age < 0.2f && (!best || c->src[s].strength > best->strength)) best = &c->src[s];
    if (best && best->strength > 0.6f && c->tonal < 0.4f) {
      float d[3], l = 1e-6f, dotp = 0;
      for (int j = 0; j < 3; j++) { d[j] = c->spot[j] - c->at[j]; l += d[j] * d[j]; }
      for (int j = 0; j < 3; j++) dotp += d[j] / sqrtf(l) * best->v[j];
      c->conflict = l > 0.25f && dotp < 0.77f ? c->conflict + dt : fmaxf(0, c->conflict - 2 * dt);
      if (c->conflict > 3) forget_places(c);
    }
  }
  c->spotT += dt;
  if (c->spotT > 0.4f) { c->spotT = 0; search_room(c); }
}

void ix_set_position(ix_core *c, const float *xyz) {
  c->havePos = xyz != NULL;
  if (!xyz) { forget_places(c); return; }
  memcpy(c->at, xyz, sizeof c->at);
  if (c->cur < 0) choose_place(c);
}

int ix_spot(const ix_core *c, float *o) {
  if (!c->havePos || !c->spotOk) return 0;
  float d[3], l = 0;
  for (int j = 0; j < 3; j++) { d[j] = c->spot[j] - c->at[j]; l += d[j] * d[j]; }
  l = sqrtf(l) + 1e-6f;
  float along = 0, all = 0;
  for (int j = 0; j < 3; j++) { all += c->cov[j][j]; for (int k = 0; k < 3; k++) along += d[j] / l * c->cov[j][k] * d[k] / l; }
  o[0] = c->spot[0]; o[1] = c->spot[1]; o[2] = c->spot[2];
  o[3] = sqrtf(fmaxf(0, along));                 // uncertainty of the distance
  o[4] = sqrtf(fmaxf(0, (all - along) / 2));     // uncertainty sideways
  o[5] = (float)c->spotViews;
  o[6] = c->base;
  o[7] = l;
  return 1;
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
    place_step(c, c->blkT, c->blkMass);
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
