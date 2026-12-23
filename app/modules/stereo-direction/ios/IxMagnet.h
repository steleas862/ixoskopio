// Ηχοσκόπιο MK-14: solenoid valve / contactor check. Plain C, the same code runs on the iPhone and in the PC tests.
//
// Three signs, put together:
//  • field: the coil's magnetic field. AC coils (50 Hz) make the magnetometer's readings jump from one to the
//    next; DC coils add a steady field to the Earth's. So do sheet metal and compressors: a steady field only counts
//    as a coil when it came or went while the phone was held still. Turning the phone changes the readings too, so the gyroscope
//    is used to take that out.
//  • click: a sharp sound at the moment the field appears or goes, the plunger moving.
//  • flow: the sound level after the switch compared with before it, refrigerant starting or stopping.
// When the microphone delivered nothing (digital silence) there is no click and no flow, only "not heard".
// It says "field" or "no field near the phone". It is not a voltage tester.

#ifndef IXMAGNET_H
#define IXMAGNET_H

#ifdef __cplusplus
extern "C" {
#endif

typedef struct ix_magnet ix_magnet;

/// Floats written by ix_magnet_read.
#define IX_MAGNET_FLOATS 14

ix_magnet *ix_magnet_create(void);
void ix_magnet_destroy(ix_magnet *m);

/// Zeroing: `seconds` of readings away from coils and iron.
void ix_magnet_zero(ix_magnet *m, double seconds);

/// One reading. t: seconds. raw: magnetometer, µT. bias: the phone's own field, µT, or NULL when not known yet.
/// gyro: rotation, rad/s. acc: movement without gravity, g. Same axes for all.
void ix_magnet_feed(ix_magnet *m, double t, const double *raw, const double *bias, const double *gyro, const double *acc);

/// One buffer of sound whose first sample was heard at t0 (same clock).
void ix_magnet_sound(ix_magnet *m, double t0, double rate, const float *x, int n);

/// Mains frequency 50 Hz seen through this sampling rate: how fast it appears to move, Hz.
double ix_magnet_alias(double samplingRate);

/// Writes:
///  0 AC field µT (peak)       1 steady field µT above zero    2, 3 the limits for the two
///  4 state: 0 none, 1 AC, 2 steady, could be iron, 3 steady and it came with a switch
///                                   5 number of switches seen
///  6 last switch: +1 on, -1 off, 0 none                       7 its click, dB over the noise (-1: not judged yet, -2: not heard)
///  8 change of level after it, dB (999: not judged yet, 998: not heard)       9 seconds since it
/// 10 readings per second     11 1 when the phone's own field is known     12 1 when held still
/// 13 seconds of zeroing left (-1 never zeroed)
void ix_magnet_read(const ix_magnet *m, float *out14);

#ifdef __cplusplus
}
#endif

#endif
