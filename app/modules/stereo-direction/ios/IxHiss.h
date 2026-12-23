// Ηχοσκόπιο MK-13: hiss meter for leaks. Plain C, the same code runs on the iPhone and in the PC tests.
//
// It answers one question: how much more steady high-frequency noise is there now than when the meter was zeroed?
// Gas from a small hole makes noise that grows with frequency: recorded with a real lighter at 5 cm, +0 dB at 10 kHz,
// +4 at 13 and +12 at 16.5 over the microphone's own noise. So the high zones count most (6th power of frequency).
// Beeps are narrow and knocks are short: over frequency and over time the loudest fifth is left out and the rest averaged.
// (Medians did the same job until MK-12, but their reading wandered 1.4 times as much.)

#ifndef IXHISS_H
#define IXHISS_H

#ifdef __cplusplus
extern "C" {
#endif

typedef struct ix_hiss ix_hiss;

/// Floats written by ix_hiss_read.
#define IX_HISS_FLOATS 8

/// From 9 kHz up to half the sample rate, in zones of 1 kHz (wider at 96 kHz).
ix_hiss *ix_hiss_create(double sampleRate);
void ix_hiss_destroy(ix_hiss *h);

/// Feeds samples of one channel. Returns 1 when there is a new reading (about 47 times a second at 48 kHz).
int ix_hiss_feed(ix_hiss *h, const float *x, int n);

/// Starts zeroing: listens for `seconds` and calls that "no leak".
void ix_hiss_zero(ix_hiss *h, double seconds);

/// Seconds of zeroing left; 0 = zeroed; -1 = never zeroed.
float ix_hiss_zeroing(const ix_hiss *h);

/// Writes: [0] dB above zero over the last 0.3 s, [1] how far [0] wanders here with no leak (90 % of the time less),
/// [2] the same as [0] over the last 1.4 s, [3] how far [2] wanders, [4] Hz of the zone that rose most,
/// [5] how much it rose (dB), [6] level (dBFS), [7] number of zones. Returns 0 until zeroed.
int ix_hiss_read(const ix_hiss *h, float *out8);

#ifdef __cplusplus
}
#endif

#endif
