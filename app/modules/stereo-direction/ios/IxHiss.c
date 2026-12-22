#include "IxHiss.h"
#include <math.h>
#include <stdlib.h>
#include <string.h>

#define N 2048
#define LOW 9000.0       // Hz
#define MAXZONES 24
#define FAST 0.28        // seconds in the quick reading: this one draws the map
#define SLOW 1.37        // seconds in the slow one: this one hears a faint leak from further away
#define PAST 192         // readings kept: enough for SLOW at 96 kHz
#define MAXZERO 2048

struct ix_hiss {
  double rate;
  int hop;
  float ring[N], window[N], cosT[N / 2], sinT[N / 2];
  float re[N], im[N], mag[N / 2];
  int pos, since, filled;
  int zones, k0[MAXZONES], k1[MAXZONES], firstTop;
  float mid[MAXZONES], weight[MAXZONES];
  float past[PAST][MAXZONES];
  int fast, slow, count;
  float now[MAXZONES], calm[MAXZONES];   // smoothed level per zone, dB: quick and slow
  float (*zeroRaw)[MAXZONES], (*zeroSm)[MAXZONES];
  int zeroWant, zeroHave;                // zeroWant > 0 while zeroing
  int zeroed;
  float base[MAXZONES], least;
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

/// Weighted mean of the extra power per zone, in dB. Where the microphone path stops (17 kHz for the 4-channel sound,
/// up to 24 for a single microphone) isn't known beforehand, and silent zones on top would dilute the reading, so
/// it is worked out for several upper ends and the strongest one counts.
static float score(const ix_hiss *h, const float *level) {
  float sum = 0, all = 0, best = -10;
  for (int z = 0; z < h->zones; z++) {
    float over = level[z] - h->base[z];
    sum += h->weight[z] * (powf(10, 0.1f * (over > 80 ? 80 : over)) - 1);
    all += h->weight[z];
    if (z >= h->firstTop) {
      float mean = 1 + sum / all, db = 10 * log10f(mean > 0.1f ? mean : 0.1f);
      if (db > best) best = db;
    }
  }
  return best;
}

ix_hiss *ix_hiss_create(double rate) {
  if (!(rate >= 36000) || rate > 200000) return NULL;
  ix_hiss *h = (ix_hiss *)calloc(1, sizeof(ix_hiss));
  if (!h) return NULL;
  h->zeroRaw = calloc(MAXZERO, sizeof *h->zeroRaw);
  h->zeroSm = calloc(MAXZERO, sizeof *h->zeroSm);
  if (!h->zeroRaw || !h->zeroSm) { ix_hiss_destroy(h); return NULL; }
  h->rate = rate;
  h->hop = N / 2;
  for (int i = 0; i < N; i++) h->window[i] = (float)(0.5 - 0.5 * cos(2 * M_PI * i / N));
  for (int i = 0; i < N / 2; i++) {
    h->cosT[i] = (float)cos(2 * M_PI * i / N);
    h->sinT[i] = (float)-sin(2 * M_PI * i / N);
  }
  double top = rate / 2, wide = (top - LOW) / MAXZONES;
  if (wide < 1000) wide = 1000;
  h->zones = (int)((top - LOW) / wide + 1e-6);
  if (h->zones > MAXZONES) h->zones = MAXZONES;
  h->firstTop = h->zones - 1;
  for (int z = 0; z < h->zones; z++) {
    double a = LOW + wide * z, b = a + wide;
    h->k0[z] = (int)ceil(a * N / rate);
    int k1 = (int)ceil(b * N / rate);
    h->k1[z] = k1 < N / 2 ? k1 : N / 2;
    h->mid[z] = (float)(0.5 * (a + b));
    h->weight[z] = (float)pow(0.5 * (a + b) / 17000, 6);
    if (b >= 16999 && z < h->firstTop) h->firstTop = z;
  }
  h->fast = (int)(FAST * rate / h->hop + 0.5);
  h->slow = (int)(SLOW * rate / h->hop + 0.5);
  if (h->slow > PAST) h->slow = PAST;
  if (h->fast > h->slow) h->fast = h->slow;
  return h;
}

void ix_hiss_destroy(ix_hiss *h) {
  if (!h) return;
  free(h->zeroRaw);
  free(h->zeroSm);
  free(h);
}

void ix_hiss_zero(ix_hiss *h, double seconds) {
  int want = (int)(seconds * h->rate / h->hop);
  h->zeroWant = want < h->fast + 8 ? h->fast + 8 : want > MAXZERO ? MAXZERO : want;
  h->zeroHave = 0;
  h->zeroed = 0;
  h->count = 0;
}

float ix_hiss_zeroing(const ix_hiss *h) {
  if (h->zeroed) return 0;
  return h->zeroWant > 0 ? (float)((h->zeroWant - h->zeroHave) * h->hop / h->rate) : -1;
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
  static const float quietest = 1.0f, loudest = 8.0f;
  int n = h->zeroHave, m = 0;
  float *col = malloc((size_t)(n > 0 ? n : 1) * sizeof(float));
  if (!col) { h->least = 2; h->zeroed = 1; h->zeroWant = 0; return; }
  for (int z = 0; z < h->zones; z++) {
    for (int i = 0; i < n; i++) col[i] = h->zeroRaw[i][z];
    h->base[z] = median(col, n);
  }
  // how far the smoothed reading wanders with no leak: three times its 90 % point, never under 1 dB
  for (int i = h->fast - 1; i < n; i++) col[m++] = fabsf(score(h, h->zeroSm[i]));
  qsort(col, (size_t)m, sizeof(float), cmpf);
  float wander = m > 0 ? 3 * col[(int)(0.9f * (m - 1))] : 2;
  h->least = wander < quietest ? quietest : wander > loudest ? loudest : wander;
  free(col);
  h->zeroed = 1;
  h->zeroWant = 0;
}

static void smooth(const ix_hiss *h, int want, float *out) {
  float v[PAST];
  int have = h->count < want ? h->count : want;
  for (int z = 0; z < h->zones; z++) {
    for (int i = 0; i < have; i++) v[i] = h->past[(h->count - 1 - i) % PAST][z];
    out[z] = median(v, have);
  }
}

static void step(ix_hiss *h) {
  spectrum(h);
  float tmp[N / 2], raw[MAXZONES] = {0};
  for (int z = 0; z < h->zones; z++) {
    int n = h->k1[z] - h->k0[z];
    memcpy(tmp, h->mag + h->k0[z], (size_t)n * sizeof(float));
    // the median of noise power is ln 2 of its mean; N² · 3/8 undoes window and FFT gain
    raw[z] = 10 * log10f(median(tmp, n) / 0.6931f / (0.375f * N * N) + 1e-20f);
  }
  memcpy(h->past[h->count % PAST], raw, sizeof raw);
  h->count++;
  if (h->count >= PAST * 1000000) h->count -= PAST * 500000;   // stays aligned with `past`
  smooth(h, h->fast, h->now);
  if (h->zeroWant > 0) {
    memcpy(h->zeroRaw[h->zeroHave], raw, sizeof raw);
    memcpy(h->zeroSm[h->zeroHave], h->now, sizeof raw);
    if (++h->zeroHave >= h->zeroWant) {
      finish_zero(h);
      memcpy(h->calm, h->base, sizeof h->calm);
    }
  } else if (h->count % 4 == 0) {
    smooth(h, h->slow, h->calm);
  }
}

int ix_hiss_feed(ix_hiss *h, const float *x, int n) {
  int fresh = 0;
  for (int i = 0; i < n; i++) {
    float v = x[i];
    h->ring[h->pos] = isfinite(v) ? v : 0;
    h->pos = (h->pos + 1) & (N - 1);
    if (h->filled < N) h->filled++;
    if (++h->since >= h->hop && h->filled >= N) {
      h->since = 0;
      step(h);
      fresh = 1;
    }
  }
  return fresh;
}

int ix_hiss_read(const ix_hiss *h, float *out8) {
  if (!h->zeroed) return 0;
  float level = 0, most = -1000;
  int at = 0;
  for (int z = 0; z < h->zones; z++) {
    float over = h->now[z] - h->base[z];
    if (over > most) { most = over; at = z; }
    level += h->now[z] / h->zones;
  }
  out8[0] = score(h, h->now);
  out8[1] = h->least;
  out8[2] = score(h, h->calm);
  out8[3] = 0.55f * h->least;
  out8[4] = h->mid[at];
  out8[5] = most;
  out8[6] = level;
  out8[7] = (float)h->zones;
  return 1;
}
