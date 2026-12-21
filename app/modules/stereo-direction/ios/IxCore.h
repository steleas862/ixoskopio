// Ηχοσκόπιο MK-5: direction-finding core. Plain C, so the exact same code runs on the
// iPhone and in the PC simulations (see app/research).
//
// In: 4-channel first-order ambisonics (W, Y, Z, X) + where the phone points.
// Out: up to three sound sources as directions in the room, each with its uncertainty.

#ifndef IXCORE_H
#define IXCORE_H

#ifdef __cplusplus
extern "C" {
#endif

typedef struct ix_core ix_core;

/// Floats per source written by ix_sources: x, y, z (room), spread in degrees, strength 0..1,
/// seconds since last heard, id, 1 = confirmed.
#define IX_SOURCE_FLOATS 8
#define IX_MAX_SOURCES 3

ix_core *ix_create(double sampleRate);
void ix_destroy(ix_core *c);
void ix_reset(ix_core *c);

/// Listen only between these frequencies (Hz). A narrow band uses a longer window.
void ix_set_band(ix_core *c, double low, double high);

/// Rotation from the microphones' own axes (x front, y left, z up) to the phone's axes
/// (x screen right, y screen up, z out of the screen). 9 floats, row by row.
void ix_set_axes(ix_core *c, const float *m9);

/// Feeds samples. pose9: phone axes -> room, 9 floats, row by row; NULL when unknown.
/// Returns 1 when new results are ready (about 25 times a second).
int ix_feed(ix_core *c, const float *w, const float *y, const float *z, const float *x, int n, const float *pose9);

/// Where the phone is in the room, 3 floats, metres (ARKit). NULL = unknown. Call before ix_feed.
void ix_set_position(ix_core *c, const float *xyz);

/// The point in the room the sound comes from, found by listening from several places.
/// Writes 8 floats: x, y, z (room, metres), uncertainty of the distance (m), uncertainty sideways (m),
/// places listened from, largest distance between them (m), distance from the phone (m).
/// Returns 0 while there is no answer.
int ix_spot(const ix_core *c, float *out8);

/// Sources, strongest first. Returns how many were written (0..3).
int ix_sources(const ix_core *c, float *out);

/// Level in the band, dBFS, for the last result.
float ix_level(const ix_core *c);
/// 0..1: how much of the last ~40 ms came straight from one place (not echoes).
float ix_clarity(const ix_core *c);
/// 0..1: a steady single tone. Its direction can't be trusted from one spot, walking around helps.
float ix_tonal(const ix_core *c);
/// Direction of the last ~40 ms in the microphones' own axes, for calibration. Returns its weight (0 = none).
float ix_mic_direction(const ix_core *c, float *out3);

#ifdef __cplusplus
}
#endif

#endif
