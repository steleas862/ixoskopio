/**
 * The main screen's lens: light that leans towards the sound.
 *
 * A bright point in the middle sends an arm of light to where the sound comes from: to the spot on the picture when it is
 * inside the ring, to the rim when it is outside. Straight ahead, everything gathers in the middle. With nothing to hear,
 * the light hangs in the ring like a curtain and waits.
 */
export const ORB = (glass: string) => `
uniform float2 uSize; uniform float uUnit; uniform float uPx; uniform float uCy; uniform float uT; uniform float uWake; uniform float2 uTilt;
uniform float2 uAim;      // the sound, in units from the middle (y down)
uniform float uStrength;  // how sure
uniform float uEnergy;    // how loud right now
uniform float uAhead;     // straight ahead
uniform float uListen;    // nothing heard yet
uniform float uWarm;      // colour: 0 cold (high sounds), 1 warm (low)
uniform float uSpread;    // how wide the arm is, radians
uniform float uGo;        // the arrows are lit
uniform float uSure;      // 0 cool: only a guess … 1 amber: it is there

const float PI = 3.14159265;
const float RING = 0.455;
float sq(float x) { return x * x; }
float hash(float2 p) { p = fract(p * float2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(float2 p) {
  float2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + float2(1, 0)), f.x), mix(hash(i + float2(0, 1)), hash(i + float2(1, 1)), f.x), f.y);
}
float3 aces(float3 x) { return clamp(x * (2.51 * x + 0.03) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
float turn(float a) { return a - 2.0 * PI * floor(a / (2.0 * PI) + 0.5); }

${glass}
half4 main(float2 xy) {
  float2 q = (xy - float2(uSize.x * 0.5, uCy)) / uUnit;
  float px = uPx / uUnit, r = length(q), ang = atan(q.y, q.x), rn = r / RING;
  float in1 = smoothstep(px, -px, r - RING);
  float3 cool = mix(float3(0.42, 0.62, 1.0), float3(0.60, 0.52, 1.0), uWarm), warm = mix(float3(1.0, 0.50, 0.62), float3(1.0, 0.56, 0.24), uWarm);
  float3 film = mix(float3(0.62, 0.93, 1.0), float3(1.0, 0.90, 0.74), uWarm * 0.8);
  float heard = 1.0 - uListen, aimA = atan(uAim.y, uAim.x), aimR = length(uAim) / RING;
  float gather = uAhead * heard;
  float3 col = float3(0.0);
  float rim = 0.0; float3 rimc = float3(0.0);

  // ---- arms of light
  float pulse = 0.75 + 0.6 * uEnergy;
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    float main1 = i == 0 ? 1.0 : 0.0;
    // the first arm is the sound; the others wander, fainter the surer it is
    float roam = fi * 1.73 + 0.55 * sin(uT * (0.21 + 0.07 * fi) + fi * 2.1) + uT * 0.06 * (fi - 1.5);
    float a0 = mix(aimA + PI * 0.5 * (fi - 0.0) + roam * 0.4, aimA, main1);
    float bend = (noise(float2(rn * 2.1 - uT * 0.55, fi * 9.0 + uT * 0.13)) - 0.5) * mix(1.7, 0.75, main1) * rn;
    float d = turn(ang - a0 - bend);
    float reach = mix(0.55 + 0.45 * noise(float2(uT * 0.33, fi * 5.0)), min(aimR, 1.05), main1) * (1.0 - 0.80 * gather);
    float w = (mix(0.10, 0.17, main1) + mix(0.12, uSpread * 0.8, main1) * smoothstep(0.10, 1.0, rn)) * (0.85 + 0.3 * noise(float2(uT * 0.7 + fi, 3.0)));
    float body = exp(-sq(d / w)), shell = exp(-sq((abs(d) - w * 1.15) / (w * 0.42)));
    float along = smoothstep(reach + 0.10, reach - 0.12, rn) * (0.30 + 0.85 * pow(rn / max(reach, 0.15), 2.4) + 0.8 * exp(-rn / 0.14));
    float amt = mix(0.24 * (1.0 - 0.75 * uStrength), 0.35 + 0.95 * uStrength, main1) * pulse * heard * (1.0 - mix(0.45, 0.68, main1) * uGo);
    float3 tint = i == 2 ? warm : mix(film, cool, 0.35 * fi);
    float silk = 0.72 + 0.55 * noise(float2(d * 9.0 + fi, rn * 2.2 - uT * 1.1));
    col += (tint * body * silk * 0.80 + mix(warm, cool, smoothstep(-w, w, d * (i == 1 ? -1.0 : 1.0))) * shell * 0.62) * along * amt * in1;
    float land = smoothstep(0.80, 1.0, reach) * amt;
    rim += land * exp(-sq(d / (w * 1.5 + 0.22))); rimc += tint * land * exp(-sq(d / (w * 1.5 + 0.22)));
  }

  // ---- the sound itself, when it is on the picture
  float2 to = q - uAim;
  float spot = (1.0 - smoothstep(0.92, 1.0, aimR)) * heard * uStrength;
  col += film * (exp(-length(to) / 0.012) * 1.6 + exp(-length(to) / 0.045) * 0.55) * spot * (0.8 + 0.5 * uEnergy);

  // ---- the star in the middle
  float tips = 0.72 + 0.28 * cos(ang * 5.0 + uT * 0.5) * smoothstep(0.0, 0.03, r);
  float core = exp(-r / (0.010 * tips + 0.014 * gather)) * 1.5 + exp(-r / (0.040 - 0.006 * gather)) * (0.20 + 0.34 * gather) * pulse;
  col += mix(film, float3(1.0), 0.4) * core * heard * (0.45 + 0.55 * uStrength) * (1.0 - 0.50 * gather);

  // ---- curtain: threads of light hung in a globe
  if (uListen > 0.002) {
    float gr = RING * 0.74, x = q.x / gr, h = sqrt(max(1.0 - x * x, 0.0));
    float sway = (noise(float2(q.y * 4.0 + uT * 0.25, uT * 0.4)) - 0.5) * 0.10 * (0.4 + abs(q.y) / gr);
    float t1 = noise(float2((x + sway) * 5.0 + uT * 0.16, uT * 0.30)), t2 = noise(float2((x - sway) * 15.0 - uT * 0.30, uT * 0.5 + 9.0)), t3 = noise(float2((x + sway * 0.5) * 44.0, uT * 0.8 + 4.0));
    float thread = (0.10 + 0.90 * t1 * t1) * (0.45 + 0.75 * t2) * (0.80 + 0.40 * t3);
    float edge = max(h, 0.05), yn = abs(q.y) / (gr * edge), lean = 0.90 + 0.16 * (t2 - 0.5);
    // bright where the globe turns away, top and bottom; hanging light in between
    float ends = exp(-sq((yn - lean) / (0.13 + 0.12 * t1))) * (0.35 + 0.65 * h), fall = smoothstep(1.10, 0.35, yn) * 0.36, drip = exp(-max(lean - yn, 0.0) / 0.30) * smoothstep(lean + 0.10, lean - 0.12, yn) * 0.30;
    float globe = smoothstep(1.0, 0.72, abs(x));
    float breath = 0.82 + 0.18 * sin(uT * 1.1);
    col += (mix(float3(0.46, 0.60, 0.92), float3(0.92, 0.97, 1.0), clamp(ends + drip, 0.0, 1.0)) * (ends * 1.05 + fall + drip) * thread * 1.75) * globe * breath * uListen * in1;
    col += float3(0.42, 0.56, 0.90) * exp(-sq(length(float2(q.x, q.y * 0.9)) / (gr * 0.85))) * 0.055 * uListen;
  }

  // ---- arrows: turn this way. Outside the ring they stand wide, towards a spot on the picture they draw together
  float shade = 0.0;
  float3 amber = mix(float3(0.34, 0.60, 1.0), float3(1.0, 0.27, 0.045), uSure), hot = mix(float3(0.42, 0.68, 1.0), float3(1.0, 0.46, 0.11), uSure);
  if (uGo > 0.004) {
    float wide = smoothstep(0.42, 1.0, aimR); float2 a = uAim / max(length(uAim), 1e-4);
    float3 arrows = chevrons(q, a, mix(0.080, 0.170, wide), mix(0.044, 0.080, wide), mix(0.60, 1.0, wide), amber, hot, fract(uT * mix(0.70, 1.15, uSure)), uGo, px, shade);
    // they lie on top of the light, not in it
    col = col * (1.0 - min(shade * 1.30, 0.94)) + arrows;
    float beacon = exp(-sq(turn(ang - aimA) / 0.20));
    col += hot * beacon * (exp(-sq((r - RING) / 0.0036)) * 1.3 + exp(-abs(r - RING) / 0.020) * 0.40) * uGo * wide * (0.65 + 0.35 * sin(uT * 6.0));
  }
  if (gather > 0.004) col += corners(q, gather, float3(1.0, 0.62, 0.30), 0.62, px, shade);

  // ---- the ring and its air
  float side = 0.5 + 0.5 * cos(ang - aimA + 0.9 * sin(uT * 0.17));
  float3 ringc = mix(warm, cool, side) * (0.16 + 0.25 * side) + rimc * 1.1 + film * gather * 0.42;
  ringc = mix(ringc, float3(0.55, 0.68, 0.90) * 0.20, uListen);
  float2 up = normalize(float2(uTilt.x * 0.9, -1.0));
  ringc += float3(0.8, 0.88, 1.0) * pow(max(dot(q / max(r, 1e-4), up), 0.0), 3.0) * 0.16;
  float dr = r - RING;
  float line = smoothstep(0.0040 + px, 0.0, abs(dr)) * 1.5 + exp(-abs(dr) / 0.010) * 0.55;
  float air = exp(-max(dr, 0.0) / 0.055) * step(0.0, dr) * 0.40 + exp(-max(-dr, 0.0) / 0.040) * step(dr, 0.0) * 0.30 + exp(-max(dr, 0.0) / 0.20) * step(0.0, dr) * 0.10;
  col += ringc * (line + air) * (0.75 + 0.45 * uEnergy);

  col *= uWake * smoothstep(0.0, 70.0, xy.y) * smoothstep(0.0, 70.0, uSize.y - xy.y);
  col = pow(aces(col), float3(1.0 / 2.2)) + (hash(xy + fract(uT) * 61.0) - 0.5) / 180.0;
  col = clamp(col, 0.0, 1.0);
  // the room outside the ring steps back; far up and down it goes black, for the words
  float around = smoothstep(RING - px, RING + px, r) * mix(0.70, 1.0, smoothstep(0.48, 0.80, abs(q.y)));
  float sink = smoothstep(RING - 0.16, RING, r) * 0.34 * in1 + mix(0.36, 0.66, uListen);
  float cover = max(max(max(around, sink), shade * uWake) * mix(1.0, uWake, 0.5), max(col.r, max(col.g, col.b)) * 0.92);
  return half4(half3(min(col, float3(1.0))), half(cover));
}`;
