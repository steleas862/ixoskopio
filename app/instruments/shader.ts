/**
 * The instrument: a solenoid valve or a contactor inside a ring that heats up with the coil's field.
 *
 * The object is not drawn here: it is a path-traced render (Blender, research/instruments), one picture per light.
 * The shader adds the lights up with weights that follow the tilt of the phone, so highlights travel over the metal,
 * and lays the coil's own glow, the moving part, the flow and the field lines over them.
 */
const HEAD = `
const float PI = 3.14159265;
const float RING = 0.455;

float sq(float x) { return x * x; }
float hash(float2 p) { p = fract(p * float2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(float2 p) {
  float2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + float2(1, 0)), f.x), mix(hash(i + float2(0, 1)), hash(i + float2(1, 1)), f.x), f.y);
}
float3 heat(float t) {
  float3 a = mix(float3(0.0), float3(0.42, 0.028, 0.004), smoothstep(0.0, 0.34, t));
  a = mix(a, float3(1.0, 0.20, 0.022), smoothstep(0.26, 0.58, t));
  a = mix(a, float3(1.0, 0.50, 0.12), smoothstep(0.52, 0.80, t));
  return mix(a, float3(1.0, 0.86, 0.62), smoothstep(0.78, 1.0, t));
}
float3 aces(float3 x) { return clamp(x * (2.51 * x + 0.03) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
float3 dec(half4 v) { float3 c = float3(v.rgb); return c * c * 4.0; }
`;

/** The ring: heat, cold light on top, 120 marks, zeroing. Needs q (from the centre, in units), px and adds to col. */
const RING = `
  float r = length(q);
  float up = r > 0.0 ? -q.y / r : 0.0;             // 1 at the top of the ring, -1 at the bottom
  float side = r > 0.0 ? q.x / r : 0.0;
  float ang = atan(q.x, -q.y);                      // 0 at the top, clockwise
  float3 col = float3(0.0);

  float lv = clamp(uLevel, 0.0, 1.0);
  float3 cool = float3(0.36, 0.62, 1.0);
  float breathe = 1.0 + uAC * lv * 0.035 * sin(uT * 18.0);

  // ---- heat inside and outside the ring, from the bottom up
  float low = clamp(0.5 - 0.5 * up, 0.0, 1.0);
  float reach = 0.030 + 0.105 * lv * SOAK;
  float inner = exp(-max(RING - r, 0.0) / reach) * step(r, RING);
  float outer = exp(-max(r - RING, 0.0) / (0.018 + 0.05 * lv)) * step(RING, r);
  float climb = smoothstep(1.02 - lv * 1.15, 1.06 - lv * 0.28, low);
  float hot = lv * climb * breathe;
  float3 warm = heat(clamp(inner * (0.30 + 0.70 * lv) * climb, 0.0, 1.0)) * (0.25 + 0.95 * lv) + heat(0.62) * outer * hot * 0.55;
  float3 chill = cool * (inner * inner * 0.9 + outer * 0.4) * hot;
  float3 alarm = float3(1.0, 0.045, 0.02) * (inner * inner * 1.1 + outer * 0.7) * smoothstep(0.35, 1.0, low) * (0.75 + 0.25 * sin(uT * 5.0));
  col += mix(warm, chill, uDC * (1.0 - uAC)) * (1.0 - uWarn) + alarm * uWarn;

  // cold light on the upper edge: a dome of glass over the instrument
  float2 sky = normalize(float2(uTilt.x * 0.9, -1.0));
  float facing = max(dot(float2(side, -up) , sky), 0.0);
  float dome = pow(facing, 3.0) * (exp(-max(RING - r, 0.0) / 0.03) * step(r, RING) + 0.6 * exp(-max(r - RING, 0.0) / 0.022) * step(RING, r));
  col += float3(0.78, 0.86, 1.0) * dome * 0.13 * uWake;
  float rim = smoothstep(1.2 * px, -0.2 * px, abs(r - RING) - 0.0013);
  col += rim * (float3(0.9, 0.95, 1.0) * (0.05 + 0.75 * pow(facing, 2.5)) * uWake + mix(heat(0.86), cool * 1.5, uDC * (1.0 - uAC)) * hot * 1.3 * (1.0 - uWarn) + float3(1.0, 0.12, 0.06) * uWarn * low);

  // ---- 120 marks; the lit ones climb from the bottom on both sides
  float n = 120.0, a = ang / (2.0 * PI) * n, k = floor(a + 0.5);
  float off = abs(a - k) / n * 2.0 * PI * r;
  float b = abs(fract(k / n + 1.0) - 0.5) * 2.0;    // 0 at the bottom, 1 at the top
  float major = step(abs(fract(k / 10.0 + 0.5) - 0.5), 0.01);
  float len = 0.017 + 0.011 * major;
  float headed = exp(-sq((b - lv) / 0.035)) * step(0.02, lv);
  len += 0.012 * headed;
  float mark = smoothstep(1.1 * px, -0.1 * px, off - 0.0014) * smoothstep(0.0, 1.5 * px, r - (RING - 0.018 - len)) * smoothstep(0.0, 1.5 * px, (RING - 0.018) - r);
  float lit = smoothstep(lv + 0.02, lv - 0.02, b) * step(0.02, lv);
  float3 on = mix(heat(0.94 - 0.42 * b), cool * (1.3 - 0.6 * b), uDC * (1.0 - uAC));
  float3 dark = float3(0.105, 0.11, 0.12) * (1.0 + 1.2 * major) * (0.6 + 0.9 * pow(facing, 1.5)) * uWake;
  float3 tick = mix(dark, on * 1.25, lit * (1.0 - uWarn)) + on * headed * 1.4 * (1.0 - uWarn);
  if (uZero >= 0.0) {
    float z = fract(k / n + 1.0);
    tick = mix(dark * 0.8, float3(1.0, 0.97, 0.92), smoothstep(uZero + 0.004, uZero - 0.004, z)) + float3(1.0, 0.7, 0.4) * exp(-sq((z - uZero) / 0.012)) * 1.6;
  }
  col += mark * tick;
`;

/** Arrows and corners of lit glass, for the screens with the camera behind. Needs sq(). */
export const GLASS = `
float seg(float2 p, float2 a, float2 b) { float2 pa = p - a, ba = b - a; return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)); }
/** A bar of glass with light inside: d from its spine, w its half width; lamp overhead. */
float3 bar(float d, float w, float lift, float3 dye, float power, float px) {
  float in1 = smoothstep(px, -px, d - w), h = sqrt(max(1.0 - sq(min(d / w, 1.0)), 0.0));
  float3 body = dye * (0.16 + 1.15 * power * (0.35 + 0.65 * h)) + float3(1.0, 0.86, 0.70) * power * pow(h, 5.0) * 0.55;
  float edge = smoothstep(0.55, 1.0, d / w) * lift;
  body += float3(0.95, 0.97, 1.0) * edge * 0.55 + float3(1.0) * smoothstep(0.75, 0.98, h) * max(lift, 0.0) * 0.14;
  return body * in1 + dye * power * (exp(-max(d - w, 0.0) / 0.007) * 0.55 + exp(-max(d - w, 0.0) / 0.026) * 0.20) * (1.0 - in1);
}
/**
 * Three chevrons of lit glass pointing along a; the light runs through them, outwards. base: where the first one stands,
 * scale: their size. shade gets the shadow they throw on the picture behind.
 */
float3 chevrons(float2 q, float2 a, float base, float gap, float scale, float3 dye, float3 hot, float beat, float on, float px, inout float shade) {
  float2 side2 = float2(-a.y, a.x), leg = float2(-0.044, 0.074); float3 sum = float3(0.0);
  float u = dot(q, a), v = dot(q, side2);
  float2 sh = q - float2(0.0, 0.010); float us = dot(sh, a), vs = abs(dot(sh, side2));
  for (int i = 0; i < 3; i++) {
    float fi = float(i), size = (1.0 - 0.13 * (2.0 - fi)) * scale, at = base + gap * fi, w = 0.0125 * size;
    float2 p = float2(u - at, abs(v)) / size;
    float d = seg(p, float2(0.0), leg) * size;
    // the pulse passes from the inner one to the outer one, then rests
    float pass = beat * 1.75 - 0.22 - fi * 0.30, power = (0.16 + 1.0 * exp(-sq(pass / 0.20)) + 0.35 * exp(-max(pass, 0.0) / 0.22) * step(0.0, pass)) * on;
    // which face looks up at the lamp
    float2 off = p - leg * clamp(dot(p, leg) / dot(leg, leg), 0.0, 1.0); off.y *= sign(v);
    float2 n = off.x * a + off.y * side2; float lift = clamp(-n.y / max(length(n), 1e-4), -0.2, 1.0);
    sum += bar(d, w, lift, mix(dye, hot, clamp(power, 0.0, 1.0)), power, px) * on;
    shade = max(shade, smoothstep(w + 0.016, w - 0.004, seg(float2(us - at, vs) / size, float2(0.0), leg) * size) * 0.72 * on);
  }
  return sum;
}
/** Four corners closing in on the middle: found. how 0…1. */
float3 corners(float2 q, float how, float3 dye, float power, float px, inout float shade) {
  float ease = 1.0 - sq(1.0 - how), R2 = mix(0.235, 0.102, ease), arm = 0.036;
  float2 c = abs(q) - R2; float d = min(seg(c, float2(0.0), float2(-arm, 0.0)), seg(c, float2(0.0), float2(0.0, -arm)));
  shade = max(shade, smoothstep(0.022, 0.004, d) * 0.5 * how);
  return bar(d, 0.0085, q.y < 0.0 ? 0.8 : 0.1, dye, power * how, px) * smoothstep(0.0, 0.25, how);
}
`;

export const INSTRUMENT = `
uniform shader iK0; uniform shader iK1; uniform shader iK2; uniform shader iK3; uniform shader iK4; uniform shader iK5;
uniform shader iGlow; uniform shader iMask; uniform shader iMoved; uniform shader iDepth;
uniform float2 uSize;
uniform float uUnit;     // the instrument's width, pt
uniform float uPx;       // one screen pixel, pt
uniform float uImg;       // picture size, px
uniform float4 uCrop;     // where the moving part is, px
uniform float2 uCoil;     // coil centre in the picture, 0..1
uniform float uObj;       // picture width on the canvas, share of its width
uniform float3 uFlowCol;
uniform float uT;
uniform float uLevel;     // 0..1 field
uniform float uAC; uniform float uDC;
uniform float uMove;      // 0 at rest, 1 pulled in
uniform float uFlow; uniform float uPhase;
uniform float uClick;     // 1 at the click, fades
uniform float uWarn;      // stuck
uniform float uZero;      // zeroing 0..1, below 0 = none
uniform float uWake;      // 0..1 lights coming up
uniform float2 uTilt;
uniform float uJet;      // gas escaping from a joint
uniform float uLines;    // field lines or not
uniform float uTall;     // the object runs out of the picture at the top and bottom instead of the sides

const float SOAK = 1.0;    // how far the heat reaches into the ring
${HEAD}
half4 main(float2 xy) {
  float2 q = (xy - uSize * 0.5) / uUnit;
  float px = uPx / uUnit;
  // nothing may end in a hard line at the edge of the canvas
  float shore = smoothstep(0.0, 0.17, uSize.y * 0.5 / uUnit - abs(q.y));
${RING}
  // ---- the object
  float2 uv = (q + uTilt * float2(0.004, 0.003)) / uObj + 0.5;
  float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
  float3 obj = float3(0.0); float alpha = 0.0; float3 mk = float3(0.0);
  if (inside > 0.5) {
    float2 p = uv * uImg;
    // Depth: what is nearer slides further when the phone tilts, so the flat pictures turn into a solid thing.
    // The depth under the shifted point is looked up a few times until both agree.
    float2 lean = uTilt * float2(-0.044, -0.026) * uImg, p0 = p;
    for (int i = 0; i < 4; i++) { p = p0 - lean * (float(iDepth.eval(p).r) - 0.45); }
    float az = -22.0 + 92.0 * clamp(uTilt.x, -1.0, 1.0);
    float w1 = 0.13 + 1.0 * exp(-sq((az + 72.0) / 27.0)), w2 = 0.10 + 0.85 * exp(-sq((az + 36.0) / 27.0)), w3 = 0.05 + 0.70 * exp(-sq(az / 27.0));
    float w4 = 0.10 + 0.85 * exp(-sq((az - 36.0) / 27.0)), w5 = 0.16 + 1.0 * exp(-sq((az - 72.0) / 27.0));
    float w0 = 0.80 + 0.25 * clamp(uTilt.y, -1.0, 1.0);
    float3 still = dec(iK0.eval(p)) * w0 + dec(iK1.eval(p)) * w1 + dec(iK2.eval(p)) * w2 + dec(iK3.eval(p)) * w3 + dec(iK4.eval(p)) * w4 + dec(iK5.eval(p)) * w5;
    float3 glow = dec(iGlow.eval(p));
    mk = float3(iMask.eval(p).rgb);
    if (uMove > 0.002 && p.x > uCrop.x && p.x < uCrop.z && p.y > uCrop.y && p.y < uCrop.w) {
      float2 t = uCrop.zw - uCrop.xy, o = p - uCrop.xy;
      o = clamp(o, float2(0.5), t - 0.5);
      // two pictures: on the way (blurred by its own speed) and pulled in
      float m = clamp(uMove, 0.0, 1.0), wm = 1.0 - abs(2.0 * m - 1.0), wu = max(2.0 * m - 1.0, 0.0), wd = max(1.0 - 2.0 * m, 0.0);
      float3 s2 = float3(0.0), g2 = float3(0.0), k2 = float3(0.0);
      if (wm > 0.002) {
        s2 += wm * (dec(iMoved.eval(o)) * w0 + dec(iMoved.eval(o + float2(t.x, 0.0))) * w1 + dec(iMoved.eval(o + float2(2.0 * t.x, 0.0))) * w2 + dec(iMoved.eval(o + float2(3.0 * t.x, 0.0))) * w3 + dec(iMoved.eval(o + float2(0.0, t.y))) * w4 + dec(iMoved.eval(o + t)) * w5);
        g2 += wm * dec(iMoved.eval(o + float2(2.0 * t.x, t.y))); k2 += wm * float3(iMoved.eval(o + float2(3.0 * t.x, t.y)).rgb);
      }
      if (wu > 0.002) {
        float2 u = o + float2(0.0, 2.0 * t.y);
        s2 += wu * (dec(iMoved.eval(u)) * w0 + dec(iMoved.eval(u + float2(t.x, 0.0))) * w1 + dec(iMoved.eval(u + float2(2.0 * t.x, 0.0))) * w2 + dec(iMoved.eval(u + float2(3.0 * t.x, 0.0))) * w3 + dec(iMoved.eval(u + float2(0.0, t.y))) * w4 + dec(iMoved.eval(u + t)) * w5);
        g2 += wu * dec(iMoved.eval(u + float2(2.0 * t.x, t.y))); k2 += wu * float3(iMoved.eval(u + float2(3.0 * t.x, t.y)).rgb);
      }
      still = still * wd + s2; glow = glow * wd + g2; mk = mk * wd + k2;
    }
    alpha = mk.r;
    float edge = smoothstep(0.5, 0.40, abs(mix(uv.x, uv.y, uTall) - 0.5));
    float live = lv * (uAC + 0.75 * uDC);
    obj = still * mix(1.0, 0.46, live) * mix(0.10, 1.0, uWake);
    obj += glow * pow(live, 1.2) * 1.35 * breathe;
    // flow: streaks carried along the pipe
    float f = mk.g * mk.g * 4.0;
    float s1 = noise(float2(uv.x * 11.0 - uPhase * 2.4, uv.y * 190.0)), s3 = noise(float2(uv.x * 34.0 - uPhase * 7.5, uv.y * 330.0 + 7.0));
    float tube = clamp((uv.y - 0.7755) / 0.036, -1.0, 1.0);
    float streak = 0.10 + 1.25 * pow(s1, 3.0) + 0.9 * pow(s3, 6.0);
    obj += uFlowCol * min(f, 1.2) * streak * uFlow * (0.35 + 0.65 * (1.0 - tube * tube)) * 1.1;
    obj *= edge;
    alpha *= edge;
    // light of the coil in the air around it
    col += float3(1.0, 0.34, 0.08) * mk.b * mk.b * 4.0 * live * 0.42 * (1.0 - 0.6 * alpha) * edge;
  }

  // ---- field lines: a dipole standing on the coil's axis
  float2 d = q - (uCoil - 0.5) * uObj;
  float x = max(abs(d.x), 1e-4), rr = dot(d, d) + 1e-6;
  float L = 1.5 * log(rr) - 2.0 * log(x);             // log of the line's size
  float2 grad = float2(3.0 * x / rr - 2.0 / x, 3.0 * d.y / rr);
  float dens = 2.6, line = abs(fract(L * dens) - 0.5) / (dens * length(grad));
  line = abs(0.5 / (dens * length(grad)) - line);
  float along = atan(d.y, x);
  float run = uAC * (0.55 + 0.45 * sin(L * 5.0 + uT * 7.0)) + uDC * (0.5 + 0.5 * sin(along * 26.0 - uT * 5.0));
  float fade = smoothstep(RING - 0.03, RING - 0.17, r) * smoothstep(0.02, 0.09, x) * smoothstep(0.9, -1.2, L);
  float fl = (exp(-sq(line / (0.0016 + 0.4 * px))) * 0.75 + exp(-line / 0.0055) * 0.20) * run * fade * lv;
  col += mix(float3(1.0, 0.40, 0.10), cool, uDC * (1.0 - uAC)) * fl * (1.0 - alpha) * 0.9 * uLines;

  // ---- gas out of a joint, both sides
  if (uJet > 0.0) {
    float2 j = float2(abs(d.x), d.y); float jr = length(j), ja = atan(j.y, j.x);
    float plume = 0.0;
    for (int i = 0; i < 3; i++) {
      float fi = float(i);
      plume += pow(noise(float2(ja * (9.0 + 8.0 * fi) + fi * 7.0 + sign(d.x) * 3.0, jr * (7.0 + 5.0 * fi) - uT * (5.0 + 3.0 * fi))), 2.2) / (1.0 + 0.5 * fi);
    }
    float cone = exp(-sq(ja / (0.20 + 0.10 * noise(float2(uT * 1.3, 2.0))))) * smoothstep(0.085, 0.13, jr) * exp(-max(jr - 0.10, 0.0) * 9.0);
    // always behind the metal: it comes out all round the joint, and the front is hidden by the nut's own shine
    col += float3(0.62, 0.86, 1.0) * plume * cone * uJet * 1.5 * sq(1.0 - alpha);
  }

  col = col * (1.0 - alpha * 0.88) + obj;

  // the click, travelling out
  float wave = (1.0 - uClick) * 0.52;
  col += float3(1.0, 0.82, 0.60) * exp(-sq((r - wave) / (0.006 + 0.02 * (1.0 - uClick)))) * uClick * uClick * 0.9;

  col = pow(aces(col), float3(1.0 / 2.2)) * shore;
  col += (hash(xy + fract(uT) * 61.0) - 0.5) / 160.0;
  return half4(half3(clamp(col, 0.0, 1.0)), 1.0);
}`;

/** The same ring as a lens over the camera picture: clear inside, dark around. */
export const LENS = `
uniform float2 uSize; uniform float uUnit; uniform float uPx; uniform float uCy;
uniform float uT; uniform float uLevel; uniform float uAC; uniform float uDC; uniform float uWarn; uniform float uZero; uniform float uWake; uniform float2 uTilt;
uniform float uPeak;      // the strongest spot is right here
uniform float uClick;
uniform float2 uDir;      // which way to turn, on the screen (y down)
uniform float uGo;        // the arrows are lit
uniform float uScan;      // nothing heard yet: cool arrows both ways, "sweep"
uniform float uFar;       // 0 almost there … 1 far
uniform float uLock;      // found: the corners have closed
const float SOAK = 0.36;   // the picture behind must stay readable
${HEAD}
${GLASS}
half4 main(float2 xy) {
  float2 q = (xy - float2(uSize.x * 0.5, uCy)) / uUnit;
  float px = uPx / uUnit;
${RING}
  float shade = 0.0;
  // ---- arrows: three chevrons of lit glass, the light runs through them towards where to turn
  float lit2 = max(uGo, uScan);
  if (lit2 > 0.004) {
    float sweep = step(uGo, uScan);
    float2 a = mix(uDir / max(length(uDir), 1e-4), float2(q.x < 0.0 ? -1.0 : 1.0, 0.0), sweep);
    col += chevrons(q, a, mix(0.165, 0.182, uFar), mix(0.068, 0.082, uFar), 1.0, mix(float3(1.0, 0.27, 0.045), float3(0.30, 0.58, 1.0), sweep), mix(float3(1.0, 0.46, 0.11), float3(0.30, 0.58, 1.0), sweep),
      fract(uT * mix(mix(0.85, 1.25, uFar), 0.55, sweep)), lit2, px, shade);
    // the rim answers on that side
    float beacon = exp(-sq(acos(clamp(dot(q / max(r, 1e-4), a), -1.0, 1.0)) / 0.20));
    col += mix(float3(1.0, 0.44, 0.12), float3(0.32, 0.60, 1.0) * 0.7, sweep) * beacon * (exp(-sq((r - RING) / 0.0036)) * 1.5 + exp(-abs(r - RING) / 0.020) * 0.42) * lit2 * (0.65 + 0.35 * sin(uT * mix(6.0, 3.0, sweep)));
  }
  // ---- found: four corners close in on the spot
  if (uLock > 0.004) col += corners(q, uLock, mix(float3(1.0, 0.44, 0.10), float3(1.0, 0.16, 0.06), uPeak), 0.95 * (0.75 + 0.25 * sin(uT * 3.2)), px, shade);
  // the edge of the glass: a bright line inside, and the picture sinking into it
  float glass = exp(-max(RING - 0.004 - r, 0.0) / 0.006) * step(r, RING - 0.004);
  col += float3(0.75, 0.85, 1.0) * glass * (0.03 + 0.20 * sq(facing) + 0.10 * sq(max(-facing + 0.0, 0.0))) * uWake;
  // sights
  float2 s = abs(q); float arm = min(s.x, s.y), far = max(s.x, s.y);
  float cross = smoothstep(1.1 * px, 0.0, arm - 0.0011) * smoothstep(0.045, 0.047, far) * smoothstep(0.100, 0.098, far);
  float dotc = smoothstep(px, -px, r - 0.0062);
  float3 aim = mix(float3(0.95, 0.96, 1.0), float3(1.0, 0.16, 0.06), uPeak);
  col += (cross * 0.75 + dotc * (0.9 + uPeak)) * aim * uWake;
  col += aim * exp(-r / 0.02) * 0.55 * uPeak;
  float wave = (1.0 - uClick) * 0.52;
  col += float3(1.0, 0.82, 0.60) * exp(-sq((r - wave) / (0.006 + 0.02 * (1.0 - uClick)))) * uClick * uClick * 0.9;
  col = pow(aces(col), float3(1.0 / 2.2)) + (hash(xy + fract(uT) * 61.0) - 0.5) / 180.0;
  col = clamp(col, 0.0, 1.0);
  float around = smoothstep(RING - px, RING + px, r) * mix(0.80, 1.0, smoothstep(0.47, 0.72, abs(q.y)));
  float sink = smoothstep(RING - 0.12, RING, r) * 0.45;
  float cover = max(max(max(around, sink * step(r, RING)), max(shade, 0.20 * max(lit2, uLock))) * uWake, max(col.r, max(col.g, col.b)));
  return half4(half3(col), half(cover));
}`;
