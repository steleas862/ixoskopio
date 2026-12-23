/** Machined parts: keys, lamps and the tool dial. Same room, same lights, same tilt as the instrument. */
const STUDIO = `
uniform float uPx; uniform float2 uTilt;
float sq(float x) { return x * x; }
float hash(float2 p) { p = fract(p * float2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(float2 p) {
  float2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + float2(1, 0)), f.x), mix(hash(i + float2(0, 1)), hash(i + float2(1, 1)), f.x), f.y);
}
float3 aces(float3 x) { return clamp(x * (2.51 * x + 0.03) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
float3 finish(float3 c, float2 xy) { return pow(aces(c), float3(1.0 / 2.2)) + (hash(xy) - 0.5) / 200.0; }
/** What a polished surface with this normal reflects (y up): a wide lamp overhead, two strips at the sides. */
float studio(float3 n, float blur, float2 from) {
  float3 r = float3(2.0 * n.z * n.x, 2.0 * n.z * n.y, 2.0 * n.z * n.z - 1.0);
  r.xy += uTilt * float2(0.55, 0.30) + from;
  float top = smoothstep(0.30 - blur, 0.62 + blur, r.y) * (1.0 - smoothstep(0.90, 1.0 + blur, r.y) * 0.6);
  float s1 = exp(-sq((r.x - 0.62) / (0.10 + blur))), s2 = exp(-sq((r.x + 0.70) / (0.08 + blur)));
  float s3 = exp(-sq((r.x - 0.05) / (0.06 + 0.7 * blur))) * 0.10;
  return top * 1.05 + s1 * 0.75 + s2 * 0.55 + s3 + smoothstep(-0.55, -0.95, r.y) * 0.10;
}
float box(float2 p, float2 b, float r) { float2 q = abs(p) - b + r; return min(max(q.x, q.y), 0.0) + length(max(q, float2(0.0))) - r; }
float2 slope(float2 p, float2 b, float r) {
  float2 e = float2(0.4, 0.0);
  return normalize(float2(box(p + e.xy, b, r) - box(p - e.xy, b, r), box(p + e.yx, b, r) - box(p - e.yx, b, r)) + 1e-6);
}
`;

/** A key in its well. The canvas leaves KEY_ROOM pt around it. */
export const KEY_ROOM = 9;
export const KEY = STUDIO + `
uniform float2 uSize; uniform float uR; uniform float uPress; uniform float3 uBody; uniform float uMetal; uniform float3 uLed; uniform float uLit; uniform float uWell;
half4 main(float2 xy) {
  float2 p = xy - uSize * 0.5, b = uSize * 0.5 - 9.0;
  float3 col = float3(0.0); float a = 0.0;
  // the well: a chamfer that catches light on its lower lip, black inside
  float w = box(p, b + 3.6, uR + 3.6);
  float2 wg = slope(p, b + 3.6, uR + 3.6);
  float lip = smoothstep(1.3 + uPx, 0.2, abs(w - 0.2));
  col += lip * (0.035 + 0.26 * sq(max(wg.y, 0.0)) + 0.05 * sq(max(-wg.y, 0.0))) * float3(0.86, 0.92, 1.0) * uWell;
  float inside = smoothstep(uPx, -uPx, w);
  a = max(inside, lip * uWell);
  col = mix(col, float3(0.0025) + lip * col, inside * 0.9);
  // light of the LED leaking into the gap
  col += uLed * max(uLit, 0.0) * inside * exp(-max(p.y + b.y, 0.0) / 10.0) * 0.10;
  // the key
  float2 k = p - float2(0.0, 0.7 * uPress), kb = b - 0.7 * uPress;
  float d = box(k, kb, uR);
  float cover = smoothstep(uPx * 0.7, -uPx * 0.7, d);
  if (cover > 0.0) {
    float bw = mix(5.2, 3.8, uPress), t = clamp(-d / bw, 0.0, 1.0);
    float2 g = slope(k, kb, uR);
    float th = 1.25 * pow(1.0 - t, 1.4);
    float2 dish = -k / kb * float2(0.05, 0.13) * t;
    float3 n = normalize(float3(g.x * sin(th) + dish.x, -g.y * sin(th) - dish.y, cos(th)));
    float grain = hash(floor(xy / uPx)) - 0.5;
    n.xy += grain * 0.035 * (1.0 - uMetal * 0.5);
    // seen from in front, each part of the key mirrors a different part of the room
    float2 from = float2(k.x / 230.0 * (1.0 + uMetal), -k.y / kb.y * mix(0.10, 0.34, uMetal) + 0.12 * uMetal);
    float brushed = (hash(float2(floor(xy.y / uPx), 5.0)) - 0.5) * uMetal;
    float s = studio(n, mix(0.20, 0.16, uMetal), from + float2(0.0, brushed * 0.05));
    float fres = 0.05 + 0.95 * pow(1.0 - clamp(n.z, 0.0, 1.0), 4.0);
    float3 spec = mix(float3(0.055 + 0.5 * fres), uBody * 1.15, uMetal) * s;
    float3 diff = uBody * (1.0 - uMetal) * (0.24 + 0.60 * max(dot(n, normalize(float3(0.1 + uTilt.x * 0.4, 0.75, 0.75))), 0.0));
    // it has been used: fingers leave it a little duller here and there, the edge has rubbed bright
    float2 at = xy + uSize.x * 7.3;
    spec *= 0.90 + 0.20 * (noise(at / 21.0) * 0.6 + noise(at / 8.0) * 0.4);
    float rub = smoothstep(0.34, 0.10, t) * smoothstep(0.40, 0.90, noise(at / 6.0) * 0.45 + noise(at / 19.0) * 0.55);
    spec += mix(float3(0.42, 0.43, 0.45), uBody * 0.5, uMetal) * rub * 0.40 * s;
    float3 kc = diff + spec + uBody * uMetal * (0.20 + 0.05 * brushed);
    kc *= mix(1.0, 0.66, uPress);
    kc *= 0.86 + 0.14 * smoothstep(0.0, 0.25, t);
    // indicator: a slit of light
    float led = box(k - float2(0.0, -kb.y + 9.5), float2(8.0, 1.15), 1.15);
    if (uLit >= 0.0) {
      float slit = smoothstep(uPx, -uPx, led);
      kc = mix(kc, float3(0.004) + uLed * uLit * 2.6 + uLed * 0.03, slit);
      kc += uLed * uLit * (exp(-max(led, 0.0) / 3.0) * 0.55 + exp(-max(led, 0.0) / 12.0) * 0.16) * (1.0 - slit);
    }
    col = mix(col, kc, cover);
  }
  float3 o = finish(col, xy) * a;
  return half4(half3(clamp(o, 0.0, 1.0)), half(a));
}`;

/** A jewel lamp in a turned bezel. */
export const LAMP = STUDIO + `
uniform float2 uSize; uniform float uRad; uniform float3 uCol; uniform float uOn;
half4 main(float2 xy) {
  float2 p = xy - uSize * 0.5; float r = length(p); float2 g = p / max(r, 1e-3);
  float bez = uRad + 2.6;
  float3 col = uCol * uOn * (exp(-max(r - bez, 0.0) / 4.5) * 0.34 + exp(-max(r - bez, 0.0) / 11.0) * 0.12) * step(bez, r) * smoothstep(uSize.x * 0.5, uSize.x * 0.28, r);
  float a = clamp(max(col.r, max(col.g, col.b)) * 1.6, 0.0, 1.0);
  float ring = smoothstep(uPx, -uPx, r - bez);
  float t = (r - uRad) / 2.6, th = (t - 0.35) * 2.0;
  float3 nb = normalize(float3(g.x * sin(th), -g.y * sin(th), cos(th)));
  float3 metal = float3(0.50, 0.51, 0.54) * (0.10 + 1.1 * studio(nb, 0.05, float2(0.0))) + uCol * uOn * 0.35 * smoothstep(0.6, 0.0, t);
  col = mix(col, metal, ring); a = max(a, ring);
  float in1 = smoothstep(uPx, -uPx, r - uRad);
  float z = sqrt(max(1.0 - r * r / (uRad * uRad), 0.0));
  float3 n = float3(p.x / uRad, -p.y / uRad, z);
  float3 deep = uCol * (0.022 + 0.05 * (1.0 - z));
  float core = exp(-sq(r / (uRad * 0.62)));
  float facet = 0.85 + 0.15 * cos(atan(p.y, p.x) * 8.0) * smoothstep(0.2, 0.9, r / uRad);
  float3 jewel = deep + (uCol * (0.55 + 1.7 * core) * facet + float3(1.0) * core * core * 1.0) * uOn;
  // the overhead lamp on the glass, and its light gathered at the bottom
  float2 hl = (p - float2(uTilt.x * 2.2, -uRad * 0.46 + uTilt.y * 1.5)) / float2(uRad * 0.50, uRad * 0.27);
  jewel += float3(0.95, 0.97, 1.0) * smoothstep(1.15, 0.3, length(hl)) * 0.34 * (1.0 - 0.5 * min(uOn, 1.0));
  jewel += uCol * smoothstep(0.35, 0.95, p.y / uRad) * smoothstep(1.0, 0.72, r / uRad) * 0.20;
  col = mix(col, jewel, in1);
  return half4(half3(clamp(finish(col, xy) * a, 0.0, 1.0)), half(a));
}`;

/** The tool dial: the top of a big turned disc, with marks that swell and light up under the needle. */
export const DIAL = STUDIO + `
uniform float2 uSize; uniform float uDisc; uniform float uTop; uniform float uTurn; uniform float uStep; uniform float uWake;
half4 main(float2 xy) {
  float2 c = float2(uSize.x * 0.5, uTop + uDisc), p = xy - c;
  float r = length(p), ang = atan(p.x, -p.y);
  float3 col = float3(0.0);
  float edge = r - uDisc;
  // disc: turned metal, light fans out from the centre and stays put while the disc turns
  float3 face = float3(0.030, 0.031, 0.034);
  float fan = exp(-sq((ang + uTilt.x * 0.30) / 0.10)) * 0.85 + exp(-sq((ang - 0.27 + uTilt.x * 0.30) / 0.05)) * 0.30 + exp(-sq((ang + 0.30 + uTilt.x * 0.30) / 0.045)) * 0.24;
  float turned = 0.90 + 0.10 * hash(float2(floor(r / uPx * 0.7), 3.0));
  float3 disc = face + float3(0.115, 0.117, 0.125) * fan * turned;
  // knurled rim
  float lip = 13.0, k = clamp((edge + lip) / lip, 0.0, 1.0);
  float knurl = 0.5 + 0.5 * cos((ang - uTurn) * uDisc / 2.5 * 6.2832 * 0.5);
  float3 nk = normalize(float3(sin((ang - uTurn) * uDisc / 2.5 * 3.1416) * 0.55, sin((k - 0.3) * 1.9), 1.0));
  float3 kn = float3(0.34, 0.345, 0.36) * (0.05 + 0.75 * studio(nk, 0.10, float2(0.0))) * (0.45 + 0.75 * knurl) * (0.35 + fan * 0.9);
  float isLip = smoothstep(-lip - uPx, -lip + uPx, edge);
  disc = mix(disc, kn, isLip);
  disc *= 1.0 - 0.75 * exp(-sq((edge + lip) / 1.3));
  disc += float3(0.9, 0.95, 1.0) * exp(-sq((edge + 0.8) / 0.8)) * (0.05 + 0.5 * fan);
  float on = smoothstep(uPx, -uPx, edge);
  // needle's light on the disc
  disc += float3(1.0, 0.42, 0.10) * exp(-sq(ang * uDisc / 26.0)) * exp(-sq((edge + 4.0) / 16.0)) * 0.34;
  col = disc * on;
  // marks outside
  float n = (ang - uTurn) / uStep, i = floor(n + 0.5), off = abs(n - i) * uStep * r;
  float near = exp(-sq((i * uStep + uTurn) * uDisc / 34.0));
  float major = step(abs(fract(i / 5.0 + 0.5) - 0.5), 0.01);
  float len = 8.0 + 6.0 * major + 17.0 * near;
  float mk = smoothstep(uPx, -uPx * 0.2, off - 0.62 - 0.25 * near) * smoothstep(0.0, uPx * 2.0, edge - 9.0) * smoothstep(0.0, uPx * 2.0, 9.0 + len - edge);
  float3 hotc = mix(float3(1.0, 0.36, 0.07), float3(1.0, 0.82, 0.58), smoothstep(0.55, 1.0, near));
  col += mk * mix(float3(0.13, 0.135, 0.145) * (1.0 + major), hotc * 1.6, smoothstep(0.03, 0.55, near));
  col += float3(1.0, 0.34, 0.06) * exp(-sq(ang * uDisc / 40.0)) * exp(-sq((edge - 18.0) / 18.0)) * 0.12;
  // it fades out at both ends, as if out of focus
  float side = abs(xy.x - uSize.x * 0.5) / (uSize.x * 0.5);
  col *= smoothstep(1.02, 0.55, side) * uWake * smoothstep(0.0, 14.0, xy.y);
  float3 o = finish(col, xy);
  float a = max(on * uWake, clamp(max(o.r, max(o.g, o.b)) * 1.4, 0.0, 1.0));
  return half4(half3(clamp(o, 0.0, 1.0)), 1.0);
}`;

/** A target of light: behind this point of the screen the coil should be. Rings close in on it. */
export const TARGET = STUDIO + `
uniform float2 uSize; uniform float uR; uniform float uOn; uniform float uTime;
float line1(float r, float at, float w) { return exp(-sq((r - at) / w)); }
half4 main(float2 xy) {
  float2 p = xy - uSize * 0.5; float r = length(p) + uTilt.x * 0.0;
  float a = atan(p.y, p.x), beat = 0.80 + 0.20 * sin(uTime * 3.4);
  float3 amber = float3(1.0, 0.42, 0.09), hot = float3(1.0, 0.82, 0.58);
  float3 col = amber * (line1(r, uR, 1.5) * 1.7 + exp(-abs(r - uR) / 7.0) * 0.42) + hot * line1(r, uR, 1.0) * 0.8;
  for (int i = 0; i < 2; i++) {
    float k = fract(uTime * 0.55 + float(i) * 0.5), at = mix(uR * 2.3, uR, 1.0 - (1.0 - k) * (1.0 - k));
    col += amber * line1(r, at, 1.5 + 1.5 * (1.0 - k)) * k * 0.8;
  }
  // cross hairs outside the ring, a point in the middle
  float arm = smoothstep(0.045, 0.02, abs(fract(a / 1.5707963 + 0.5) - 0.5) * r / uR) * smoothstep(uR + 3.0, uR + 6.0, r) * smoothstep(uR + 17.0, uR + 13.0, r);
  col += hot * arm * 0.9 + hot * smoothstep(4.6, 3.2, r) * 1.3 + amber * exp(-r / 8.0) * 0.5;
  col *= uOn * beat;
  // dims what is behind it, so that it reads on bright copper too
  float shade = 0.52 * uOn * smoothstep(uR * 1.5, uR * 0.9, r);
  float light = clamp(max(col.r, max(col.g, col.b)) * 1.3, 0.0, 1.0);
  return half4(half3(clamp(finish(col, xy) * light, 0.0, 1.0)), half(max(light, shade) + uPx * 0.0));
}`;
