#include "IxHiss.h"
#include <math.h>
#include <stdlib.h>
#include <string.h>

#define N 2048
#define HOP 1024
#define SMOOTH 13        // readings in the running median: about 0.3 s
#define MAXZERO 1024     // about 20 s of zeroing at most
#define ZONES IX_HISS_ZONES

struct ix_hiss {
  double rate;
  float ring[N], window[N], cosT[N / 2], sinT[N / 2];
  float re[N], im[N], mag[N / 2];
  int pos, since, filled;
  int k0[ZONES], k1[ZONES];
  float past[SMOOTH][ZONES];
  int count;                       // readings so far
  float now[ZONES];                // smoothed level per zone, dB
  float zeroRaw[MAXZERO][ZONES], zeroSm[MAXZERO][ZONES];
  int zeroWant, zeroHave;          // zeroWant > 0 while zeroing
  int zeroed;
  float base[ZONES], least;
};

static int cmpf(const void *a, const void *b) {
  float d = *(const float *)a - *(const float *)b;
  return (d > 0) - (d < 0);
}

static float median(float *v, int n) {
  if (n <= 0) return 0;
  qsort(v, (size_t)n, sizeof(float), cmpf);
  return n & 1 ? v[n / 2] : 0.5f * (v[n / 2 - 1] + v[n / 2]);
}

/// Mean of the three strongest zones: a leak may miss some, and noise in a single zone shouldn't decide.
static float score(const float *over) {
  float s[ZONES];
  memcpy(s, over, sizeof s);
  qsort(s, ZONES, sizeof(float), cmpf);
  return (s[ZONES - 1] + s[ZONES - 2] + s[ZONES - 3]) / 3;
}

ix_hiss *ix_hiss_create(double rate) {
  if (!(rate >= 36000)) return NULL;
  ix_hiss *h = (ix_hiss *)calloc(1, sizeof(ix_hiss));
  if (!h) return NULL;
  h->rate = rate;
  for (int i = 0; i < N; i++) h->window[i] = (float)(0.5 - 0.5 * cos(2 * M_PI * i / N));
  for (int i = 0; i < N / 2; i++) {
    h->cosT[i] = (float)cos(2 * M_PI * i / N);
    h->sinT[i] = (float)-sin(2 * M_PI * i / N);
  }
  for (int z = 0; z < ZONES; z++) {
    h->k0[z] = (int)ceil((7000 + 2000 * z) * N / rate);
    int k1 = (int)ceil((9000 + 2000 * z) * N / rate);
    h->k1[z] = k1 < N / 2 ? k1 : N / 2;
  }
  return h;
}

void ix_hiss_destroy(ix_hiss *h) { free(h); }

void ix_hiss_zero(ix_hiss *h, double seconds) {
  int want = (int)(seconds * h->rate / HOP);
  h->zeroWant = want < SMOOTH ? SMOOTH : want > MAXZERO ? MAXZERO : want;
  h->zeroHave = 0;
  h->zeroed = 0;
  h->count = 0;
}

float ix_hiss_zeroing(const ix_hiss *h) {
  if (h->zeroed) return 0;
  return h->zeroWant > 0 ? (float)((h->zeroWant - h->zeroHave) * HOP / h->rate) : -1;
}

static void spectrum(ix_hiss *h) {
  for (int i = 0, j = 0; i < N; i++) {
    h->re[j] = h->ring[(h->pos + i) & (N - 1)] * h->window[i];
    h->im[j] = 0;
    int m = N >> 1;
    while (m >= 1 && (j & m)) { j ^= m; m >>= 1; }
    j |= m;
  }
  for (int size = 2; size <= N; size <<= 1) {
    int half = size >> 1, step = N / size;
    for (int a = 0; a < N; a += size)
      for (int k = 0; k < half; k++) {
        float c = h->cosT[k * step], s = h->sinT[k * step];
        int p = a + k, q = p + half;
        float tr = h->re[q] * c - h->im[q] * s, ti = h->re[q] * s + h->im[q] * c;
        h->re[q] = h->re[p] - tr; h->im[q] = h->im[p] - ti;
        h->re[p] += tr; h->im[p] += ti;
      }
  }
  for (int k = 0; k < N / 2; k++) h->mag[k] = h->re[k] * h->re[k] + h->im[k] * h->im[k];
}

static void finish_zero(ix_hiss *h) {
  float col[MAXZERO], over[ZONES];
  int n = h->zeroHave;
  for (int z = 0; z < ZONES; z++) {
    for (int i = 0; i < n; i++) col[i] = h->zeroRaw[i][z];
    h->base[z] = median(col, n);
  }
  // how far the smoothed reading wanders with no leak: three times its 90 % point, never under 2 dB
  int m = 0;
  for (int i = SMOOTH - 1; i < n; i++) {
    for (int z = 0; z < ZONES; z++) over[z] = h->zeroSm[i][z] - h->base[z];
    col[m++] = fabsf(score(over));
  }
  qsort(col, (size_t)m, sizeof(float), cmpf);
  float wander = 3 * col[(int)(0.9f * (m - 1))];
  h->least = wander < 2 ? 2 : wander > 8 ? 8 : wander;
  h->zeroed = 1;
  h->zeroWant = 0;
}

static void step(ix_hiss *h) {
  spectrum(h);
  float tmp[N / 2], raw[ZONES];
  for (int z = 0; z < ZONES; z++) {
    int n = h->k1[z] - h->k0[z];
    memcpy(tmp, h->mag + h->k0[z], (size_t)n * sizeof(float));
    // the median of noise power is ln 2 of its mean; N² · 3/8 undoes window and FFT gain
    raw[z] = 10 * log10f(median(tmp, n) / 0.6931f / (0.375f * N * N) * 1.0f + 1e-20f);
  }
  memcpy(h->past[h->count % SMOOTH], raw, sizeof raw);
  h->count++;
  int have = h->count < SMOOTH ? h->count : SMOOTH;
  for (int z = 0; z < ZONES; z++) {
    float v[SMOOTH];
    for (int i = 0; i < have; i++) v[i] = h->past[i][z];
    h->now[z] = median(v, have);
  }
  if (h->zeroWant > 0) {
    memcpy(h->zeroRaw[h->zeroHave], raw, sizeof raw);
    memcpy(h->zeroSm[h->zeroHave], h->now, sizeof raw);
    if (++h->zeroHave >= h->zeroWant) finish_zero(h);
  }
}

int ix_hiss_feed(ix_hiss *h, const float *x, int n) {
  int fresh = 0;
  for (int i = 0; i < n; i++) {
    float v = x[i];
    h->ring[h->pos] = isfinite(v) ? v : 0;
    h->pos = (h->pos + 1) & (N - 1);
    if (h->filled < N) h->filled++;
    if (++h->since >= HOP && h->filled >= N) {
      h->since = 0;
      step(h);
      fresh = 1;
    }
  }
  return fresh;
}

int ix_hiss_read(const ix_hiss *h, float *out8) {
  if (!h->zeroed) return 0;
  float level = 0;
  for (int z = 0; z < ZONES; z++) {
    out8[2 + z] = h->now[z] - h->base[z];
    level += h->now[z] / ZONES;
  }
  out8[0] = score(out8 + 2);
  out8[1] = h->least;
  out8[7] = level;
  return 1;
}
