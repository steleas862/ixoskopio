// Ηχοσκόπιο MK-7: hiss meter for leaks. Plain C, the same code runs on the iPhone and in the PC tests.
//
// It answers one question: how much more steady high-frequency noise (7–17 kHz) is there now than when the meter
// was zeroed? A leak is noise spread over all high frequencies, all the time. Beeps are narrow and knocks are
// short, so medians over frequency and over time leave both out.

#ifndef IXHISS_H
#define IXHISS_H

#ifdef __cplusplus
extern "C" {
#endif

typedef struct ix_hiss ix_hiss;

/// Frequency zones: 7–9, 9–11, 11–13, 13–15, 15–17 kHz.
#define IX_HISS_ZONES 5
/// Floats written by ix_hiss_read.
#define IX_HISS_FLOATS 8

ix_hiss *ix_hiss_create(double sampleRate);
void ix_hiss_destroy(ix_hiss *h);

/// Feeds samples of one channel. Returns 1 when there is a new reading (about 47 times a second).
int ix_hiss_feed(ix_hiss *h, const float *x, int n);

/// Starts zeroing: listens for `seconds` and calls that "no leak".
void ix_hiss_zero(ix_hiss *h, double seconds);

/// Seconds of zeroing left; 0 = zeroed; -1 = never zeroed.
float ix_hiss_zeroing(const ix_hiss *h);

/// Writes: dB above zero, smallest dB that means something here, dB above zero in each of the 5 zones, level (dBFS).
/// Returns 0 until zeroed.
int ix_hiss_read(const ix_hiss *h, float *out8);

#ifdef __cplusplus
}
#endif

#endif
