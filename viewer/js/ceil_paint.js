// The atrium ceiling (Ben, 2026-12-03; brief docs/briefs/ceiling_agent.md): painted geometry on the three sloped skirts
// of the tower well and on the flat square at its top, drawn exactly in the fragment shader (no images, no UVs):
// analytic shapes, antialiased by their true coverage of each pixel, so they stay sharp at any distance.
//
// The four arts of number, one to a surface, bottom to top (Dante, Convivio II.13; ELEMENTS.md section 7):
//   ring 1 (32 to 16 sides, +83.8 to +93.5)   arithmetic: counting made visible. Trapezoids: the lazo of eight, its
//            stars holding 1, 2, 3 ... gilt dots row by row up the slope. Triangles: a triangular number (the
//            tetractys grown to 12 rows: 78 roundels on a triangular net). Borders: beads, unit by unit.
//   ring 2 (16 to 8, +131.8 to +141.5)          music: the consonances. Trapezoids: circles of 2, 3 and 4 (octave 2:4,
//            fifth 2:3, fourth 3:4) round the circle of fifths drawn as the star {12/5}. Triangles: a psaltery, strings
//            at 1/4, 1/3, 1/2, 2/3 and 3/4 of the way from the apex, so their lengths sound the ratios, each with its
//            vibrating spindle. Borders: two strands in 1:2 (bottom) and 2:3 (top).
//   ring 3 (8 to 4, +203.8 to +213.5)           geometry: ruler and compass. Trapezoids: the seven circles of the
//            compass's first construction with the hexagram, flanked by pentagrams in circles. Triangles: the medial
//            triangle construction taken four steps down. Borders: a chain of circles and their vesicas.
//   the square (+251.2, 20.8 m across)         astronomy: one great gilt star at the centre (32, 16, 8 and 4 points
//            nested round a single boss: the halving of the tiers returning to one), the nine heavens round it in
//            Dante's order as seen from the point (Paradiso 28: Primum Mobile nearest, the Moon outermost), stars
//            in the corners, a border of stars.
// Everything else is the lazo of eight (star-and-polygon interlace: 8-pointed stars in octagons, 4-pointed in the
// squares between) at one real size everywhere, cream ground, gilt straps, deep blue and red fields. Running
// borders along the top and bottom of each ring, and a gilt line on every facet crease, draw out the 32-, 16-, 8-
// and 4-sided shapes. The gold is real gilt (textures.js GILT_GLSL): metal leaf per pixel.

// tools/geometry.py TOWER_TIERS (sides, radius to the flats, foot, top); the open well inside each tier, radius to the
// flats [der: shell/part_tower.py wells = r - TS - GAP - TA, tier 4 r - T4_WALL; meas from the mesh: 41.8, 29.8, 17.8, 10.4]
const TIERS = [[32, 48, 72, 96], [16, 36, 96, 144], [8, 24, 144, 216], [4, 12, 216, 252]];
const WELL = [41.8, 29.8, 17.8, 10.4];
const SKIRT = 12.2, LIP = 2.5;   // shell/part_tower.py: each skirt starts 12.2 m below the tier's top, meets the next well 2.5 m below it
const BAND = 1.2;                // the running borders: 1.2 m across, measured on the trapezoids
const f6 = x => x.toFixed(6);

// each skirt is the hull of the lower n-gon and the upper n/2-gon: n trapezoids (on the lower flats at 0, 360/n, ...)
// and n triangles between them, apex up at the upper polygon's corners [meas]
export const RINGS = TIERS.slice(0, 3).map(([n, , , z1], i) => {
  const nHi = TIERS[i + 1][0], Rlo = WELL[i], Rhi = WELL[i + 1], zLo = z1 - SKIRT, H = SKIRT - LIP;
  const aT = Math.atan2(H, Rlo - Rhi), cHi = Rhi / Math.cos(Math.PI / nHi), aR = Math.atan2(H, Rlo - cHi);
  return { n, Rlo, zLo, H, aT, aR, hwLo: Rlo * Math.tan(Math.PI / n), hwHi: Rhi * Math.tan(Math.PI / nHi),
    LT: (Rlo - Rhi) / Math.cos(aT), LR: (Rlo - cHi) / Math.cos(aR), hb: BAND * Math.sin(aT) };
});

const params = RINGS.map((r, i) => `${i ? 'else ' : ''}if (i == ${i}) { n = ${f6(r.n)}; Rlo = ${f6(r.Rlo)}; zLo = ${f6(r.zLo)}; H = ${f6(r.H)};
    cs = vec4(${f6(Math.cos(r.aT))}, ${f6(Math.sin(r.aT))}, ${f6(Math.cos(r.aR))}, ${f6(Math.sin(r.aR))});
    hw = vec2(${f6(r.hwLo)}, ${f6(r.hwHi)}); L = vec2(${f6(r.LT)}, ${f6(r.LR)}); hb = ${f6(r.hb)}; }`).join('\n  ');

export const CEIL_GLSL = `
#define CP_PI 3.14159265
#define CP_P 1.6
#define CP_CREAM vec3(0.70, 0.62, 0.455)
#define CP_BLUE vec3(0.017, 0.042, 0.20)
#define CP_RED vec3(0.36, 0.026, 0.016)
#define CP_DARK vec3(0.12, 0.034, 0.016)
float cpPix; vec3 cpCol; float cpGilt; vec2 cpTilt;
// coverage of a pixel (cpPix metres across) by a region (signed distance d, negative inside) and by a line of half-width w
float cpFill(float d) { return clamp(0.5 - d / cpPix, 0.0, 1.0); }
float cpLine(float s, float w) { float h = 0.5 * cpPix; return clamp((min(s + h, w) - max(s - h, -w)) / cpPix, 0.0, 1.0); }
void cpPaint(float c, vec3 col) { cpCol = mix(cpCol, col, c); cpGilt *= 1.0 - c; cpTilt *= 1.0 - c; }
void cpGild(float c) { cpGilt = mix(cpGilt, 1.0, c); cpTilt *= 1.0 - c; }
void cpGoldLine(float s, float w) { cpPaint(cpLine(s, w + 0.012), CP_DARK); cpGild(cpLine(s, w)); }
void cpGoldDisc(float d, float r) { cpPaint(cpFill(d - r - 0.012), CP_DARK); cpGild(cpFill(d - r)); }
float cpSeg(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a, ba = b - a; float t = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * t); }
float cpHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float cpNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(cpHash(i), cpHash(i + vec2(1.0, 0.0)), f.x), mix(cpHash(i + vec2(0.0, 1.0)), cpHash(i + vec2(1.0, 1.0)), f.x), f.y); }
// a cream field powdered with gilt: dots 2.8 cm across on a staggered 15 cm lattice, a red one at every fourth (mask 0..1)
void cpSeme(vec2 p, float mask) {
  if (mask <= 0.0) return;
  vec2 g = p / 0.15; float row = floor(g.y); g.x += 0.5 * mod(row, 2.0);
  vec2 cg = floor(g); float dd = length((fract(g) - 0.5) * 0.15);
  float red = step(1.5, mod(cg.x + row, 4.0)) * step(mod(cg.x + row, 4.0), 2.5) * step(0.5, mod(row, 2.0));
  float c = cpFill(dd - 0.014) * mask;
  if (red > 0.5) cpPaint(c, CP_RED); else cpGild(c);
}
// fold a point into the sector [0, pi/n] of an n-fold mirror figure whose first mirror is at angle ph
vec2 cpFold(vec2 l, float n, float ph) { float s = CP_PI / n, a = atan(l.y, l.x) - ph; a = abs(mod(a + s, 2.0 * s) - s); return length(l) * vec2(cos(a), sin(a)); }
// a raised gilt star (defined early for the lazo; cpRaisedStar below is the same)
float cpStarSD0(vec2 l, float n, float ph, float R, float Rv) {
  vec2 f = cpFold(l, n, ph); float s = CP_PI / n;
  vec2 A = vec2(R, 0.0), B = Rv * vec2(cos(s), sin(s)), e = B - A;
  float d = cpSeg(f, A, B);
  return dot(f - A, vec2(e.y, -e.x)) > 0.0 ? d : -d;
}
void cpRaisedStar0(vec2 l, float n, float ph, float R, float Rv, float lean) {
  float d = cpStarSD0(l, n, ph, R, Rv);
  cpPaint(cpFill(d - 0.016), CP_DARK); cpGild(cpFill(d));
  float a = atan(l.y, l.x) - ph, s = CP_PI / n, k = floor((a + s) / (2.0 * s)), ax = ph + k * 2.0 * s;
  cpTilt += cpFill(d) * lean * sign(sin(a - k * 2.0 * s)) * vec2(-sin(ax), cos(ax));
}
// polygons in contact: in a folded n-gon tile of inradius r, the strap from the edge's midpoint at contact angle th
// x: distance to the strap on this side of the midpoint, y: signed distance to the star it outlines (negative inside),
// z: distance to the other strap from the same midpoint (they cross there)
vec3 cpPic(vec2 f, float n, float r, float th) {
  float ts = tan(CP_PI / n); vec2 M = vec2(r, 0.0), dir = vec2(-sin(th), cos(th));
  vec2 V = M + dir * (r * ts / (cos(th) + ts * sin(th)));
  return vec3(cpSeg(f, M, V), dot(f - M, vec2(cos(th), sin(th))), cpSeg(f, M, vec2(V.x, -V.y)));
}
// the lazo of eight (4.8.8 tiling, contact angle 67.5 degrees): octagons of inradius P/2 on the lattice points, squares
// set on the diagonal between. Interlaced: where two straps cross (only at the tiles' edge midpoints) the one leaving
// the midpoint anticlockwise (in its tile's own turn) goes over, so along every strap the crossings alternate over and
// under, and the rule agrees from both tiles at each crossing (a half turn keeps the sense of rotation).
// x: distance to the strap that is over here, y: star distance, z: 1 in an octagon, w: distance to the strap under;
// c the tile's centre, f the folded point
vec4 cpLazo(vec2 q, float P, out vec2 c, out vec2 f) {
  vec2 cell = floor(q / P + 0.5), l = q - cell * P, al = abs(l); float a = 0.5 * P, n = 8.0, ph = 0.0, r = a, kind = 1.0;
  if (max(max(al.x, al.y), (al.x + al.y) * 0.70710678) <= a) c = cell * P;
  else { c = cell * P + sign(l) * 0.5 * P; l = q - c; n = 4.0; ph = CP_PI * 0.25; r = a * 0.41421356; kind = 0.0; }
  float s = CP_PI / n, an = mod(atan(l.y, l.x) - ph + s, 2.0 * s) - s;
  f = length(l) * vec2(cos(abs(an)), sin(abs(an)));
  vec3 pc = cpPic(f, n, r, 1.1780972);
  return an > 0.0 ? vec4(pc.x, pc.y, kind, pc.z) : vec4(pc.z, pc.y, kind, pc.x);
}
// paint the lazo; returns the tile kind (1 octagon) and its centre. ctr: a small gilt star in each eight-pointed star
float cpLazoPaint(vec2 q, out vec2 c, float ctr) {
  vec2 f; vec4 lz = cpLazo(q, CP_P, c, f);
  cpPaint(cpFill(lz.y), lz.z > 0.5 ? CP_BLUE : CP_RED);
  vec2 vx = lz.z > 0.5 ? vec2(0.5 * CP_P, 0.5 * CP_P * 0.41421356) : vec2(0.5 * CP_P * 0.41421356);   // octagon corner; square corner (b, b)
  cpPaint(cpFill(length(f - vx) - 0.05), CP_RED);                    // a red dot on every tile corner
  cpPaint(cpLine(lz.w, 0.048), CP_DARK); cpGild(cpLine(lz.w, 0.03));   // the strap that passes under, then the one over it
  cpPaint(cpLine(lz.x, 0.048), CP_DARK); cpGild(cpLine(lz.x, 0.03));
  float ds = min(lz.x, lz.w);                                        // a fine inner contour 8 cm in from the straps
  if (lz.y < 0.0) cpGild(cpLine(abs(ds - 0.08), 0.006)); else cpPaint(cpLine(abs(ds - 0.08), 0.007), CP_RED);
  if (ctr > 0.5) { float rc = length(q - c);
    if (lz.z > 0.5) { cpRaisedStar0(q - c, 8.0, 0.0, 0.17, 0.075, 0.25); cpPaint(cpFill(rc - 0.035), CP_RED); }
    else cpGoldDisc(rc, 0.035); }
  return lz.z;
}
// signed distance to an n-pointed star (points at radius R, valleys at Rv), first point at angle ph; and a raised gilt
// star: each ray's two halves lean away from its ridge, so the leaf catches the light half by half
float cpStarSD(vec2 l, float n, float ph, float R, float Rv) { return cpStarSD0(l, n, ph, R, Rv); }
void cpRaisedStar(vec2 l, float n, float ph, float R, float Rv, float lean) { cpRaisedStar0(l, n, ph, R, Rv, lean); }

// ---------------------------------------------------------------- ring 1: arithmetic
void cpCounting(float u, float v, float vF) {   // trapezoid: the lazo, each star holding its row's count of dots
  vec2 c; vec2 q = vec2(u, v - vF - 0.5 * CP_P);
  float oct = cpLazoPaint(q, c, 0.0);
  vec2 l = q - c;
  if (oct > 0.5) {
    float k = clamp(floor(c.y / CP_P + 0.5) + 1.0, 1.0, 12.0);   // row 0 holds one dot, row 1 two, ...
    if (k < 1.5) cpGoldDisc(length(l), 0.075);
    else { float st = 2.0 * CP_PI / k, a = atan(l.y, l.x) - 0.5 * CP_PI, i = floor(a / st + 0.5);
      float rr = k < 6.5 ? 0.2 : 0.24; vec2 dc = rr * vec2(cos(0.5 * CP_PI + i * st), sin(0.5 * CP_PI + i * st));
      cpGoldDisc(length(l - dc), k < 6.5 ? 0.055 : 0.045); }
  } else cpGoldDisc(length(l), 0.035);
}
void cpTetractys(float u, float v, float L, float hwLo, float vF) {   // triangle: a triangular number on its net
  float d = L - v, hr = 1.0, d0 = 2.0, s = 2.0 * hwLo * hr / L;
  float N = floor((L - vF - 0.35 - d0) / hr);                      // the last row
  float a = (d - d0) / hr, b1 = u / s + 0.5 * a, b2 = a - b1;        // row and the two slanted families (b1 + b2 = a)
  float g1 = 1.0 / length(vec2(1.0 / s, 0.5 / hr));                 // metres per unit of b1 or b2
  float m = 0.42;                                                    // the net's frame lies this far outside the outer roundels
  float sd = max(max(-(a * hr) - 2.0 * m, (a - N) * hr - m), max(-b1 * g1 - m, -b2 * g1 - m));
  if (sd > 0.05) return;
  cpPaint(cpFill(sd), CP_CREAM);
  float A = floor(a), up = floor(b1) + floor(b2) < A - 0.5 ? 1.0 : 0.0;
  if (a >= 0.0 && a <= N && b1 >= 0.0 && b2 >= 0.0) {
    cpPaint(up, CP_BLUE); cpSeme(vec2(u, d), 1.0 - up);
    float dl = min(abs(a - floor(a + 0.5)) * hr, min(abs(b1 - floor(b1 + 0.5)), abs(b2 - floor(b2 + 0.5))) * g1);
    cpGoldLine(dl, 0.018);
  }
  float k = clamp(floor(a + 0.5), 0.0, N), i = clamp(floor(u / s + 0.5 * k + 0.5), 0.0, k);
  vec2 nd = vec2((i - 0.5 * k) * s, d0 + k * hr);
  float dn = length(vec2(u, d) - nd);
  cpGoldDisc(dn, 0.15); cpPaint(cpFill(dn - 0.05), CP_RED); cpGild(cpFill(dn - 0.022));
  cpGoldLine(abs(sd + 0.12), 0.03);
}

// ---------------------------------------------------------------- ring 2: music
void cpHarmony(vec2 l) {   // circles of 2, 3 and 4: octave, fifth and fourth, round the circle of fifths
  float r = length(l); if (r > 4.4) return;
  cpPaint(cpFill(r - 4.3), CP_CREAM); cpPaint(cpFill(r - 4.0), CP_BLUE); cpPaint(cpFill(r - 3.0), CP_RED); cpPaint(cpFill(r - 2.0), CP_CREAM); cpSeme(l, cpFill(r - 1.95));
  float a = atan(l.y, l.x);
  if (r > 3.0) {   // the fourth's band: a string ringing round, with its octave
    for (int k = 0; k < 2; k++) { float m = k == 0 ? 24.0 : 48.0, A = 0.2;
      float rw = 3.5 + A * sin(m * a), sl = A * m * cos(m * a) / r;
      cpGoldLine(abs(r - rw) / sqrt(1.0 + sl * sl), k == 0 ? 0.022 : 0.012); }
  } else if (r > 2.0) {   // the fifth's band: 24 gilt dots and 24 small stars between
    float st = CP_PI / 12.0, i = floor(a / st + 0.5); vec2 dc = 2.5 * vec2(cos(i * st), sin(i * st));
    cpGoldDisc(length(l - dc), 0.09);
    float j = floor(a / st) + 0.5; vec2 sc = 2.5 * vec2(cos(j * st), sin(j * st));
    cpRaisedStar(l - sc, 8.0, j * st, 0.17, 0.07, 0.25);
  } else {   // the octave's disc: the circle of fifths, {12/5}
    float dmin = 10.0, inner = -10.0;
    for (int k = 0; k < 12; k++) { float ps = float(k) * CP_PI / 6.0 + 1.3089969; vec2 nr = vec2(cos(ps), sin(ps));
      float dn = dot(l, nr) - 1.85 * 0.25881905, dt = dot(l, vec2(-nr.y, nr.x));
      dmin = min(dmin, length(vec2(dn, max(abs(dt) - 1.85 * 0.96592583, 0.0)))); inner = max(inner, dn); }
    cpPaint(cpFill(inner), CP_BLUE);
    cpGoldLine(dmin, 0.035);
    cpRaisedStar(l, 12.0, 0.5 * CP_PI, 0.3, 0.17, 0.3);
    for (int k = 0; k < 12; k++) { float ps = float(k) * CP_PI / 6.0; cpGoldDisc(length(l - 1.85 * vec2(cos(ps), sin(ps))), 0.07); }
  }
  cpGoldLine(abs(r - 4.0), 0.05); cpGoldLine(abs(r - 3.0), 0.045); cpGoldLine(abs(r - 2.0), 0.045);
  cpPaint(cpLine(abs(r - 4.18), 0.03), CP_RED);
}
void cpPsaltery(float u, float v, float L, float hwLo, float vF, float vT) {   // strings at 1/4, 1/3, 1/2, 2/3, 3/4 of the way down
  float d = L - v;
  { // the ground: a diaper of fine gilt lines, lozenges 0.42 m on the diagonal, red and blue knots
    float p = 0.42, a = (u + d) / p, b = (d - u) / p;
    float dl = min(abs(a - floor(a + 0.5)), abs(b - floor(b + 0.5))) * p * 0.70710678;
    cpGild(cpLine(dl, 0.007));
    vec2 kn = vec2(a - floor(a + 0.5), b - floor(b + 0.5)) * p * 0.70710678;
    cpPaint(cpFill(length(kn) - 0.03), mod(floor(a + 0.5) + floor(b + 0.5), 2.0) < 0.5 ? CP_RED : CP_BLUE); }
  // the head of the instrument, above the shortest string: blue, powdered with gilt
  cpPaint(cpFill(d - 0.25 * L + 0.25), CP_BLUE);
  if (d < 0.25 * L) { vec2 g = vec2(u, d) / 0.3; g.x += 0.5 * mod(floor(g.y), 2.0); cpGoldDisc(length((fract(g) - 0.5) * 0.3), 0.028); }
  for (int k = 0; k < 5; k++) {
    float fr = k == 0 ? 0.25 : k == 1 ? 1.0 / 3.0 : k == 2 ? 0.5 : k == 3 ? 2.0 / 3.0 : 0.75;
    float ds = fr * L, U = hwLo * fr - 0.6;                          // the string's half-length, inside the creases
    if (U < 0.2) continue;
    float du = abs(u), x = clamp(du / U, 0.0, 1.0);
    float sp = 0.075 * U * cos(0.5 * CP_PI * x);                     // its vibrating spindle: a lens, wider on the longer strings
    if (du < U) { cpPaint(cpFill(abs(d - ds) - sp), CP_BLUE); cpGoldLine(abs(abs(d - ds) - sp), 0.012); }
    cpGoldLine(length(vec2(max(du - U, 0.0), d - ds)), 0.03);
    cpGoldDisc(length(vec2(du - U - 0.14, d - ds)), 0.12); cpPaint(cpFill(length(vec2(du - U - 0.14, d - ds)) - 0.04), CP_RED);   // the pegs
  }
}

// ---------------------------------------------------------------- ring 3: geometry
void cpSeed(vec2 l) {   // the compass's first construction: seven circles of 2 m, their flower, the hexagram, the circle of 4
  float r = length(l); if (r > 4.4) return;
  cpPaint(cpFill(r - 4.3), CP_CREAM); cpPaint(cpFill(r - 4.0), CP_BLUE);
  float R = 2.0, cnt = step(length(l), R), dl = abs(length(l) - R);
  for (int k = 0; k < 6; k++) { float ps = float(k) * CP_PI / 3.0 + 0.5 * CP_PI; vec2 ce = R * vec2(cos(ps), sin(ps));
    float dd = length(l - ce); cnt += step(dd, R); dl = min(dl, abs(dd - R)); }
  cpPaint(step(0.5, cnt) * cpFill(r - 4.0), CP_CREAM); cpSeme(l, step(0.5, cnt) * step(cnt, 1.5) * cpFill(r - 3.95));
  cpPaint(step(1.5, cnt), CP_BLUE); cpPaint(step(2.5, cnt), CP_RED);
  float hx = 10.0;   // the hexagram on the circle of 4
  for (int k = 0; k < 6; k++) { float ps = float(k) * CP_PI / 3.0 + CP_PI / 6.0; vec2 nr = vec2(cos(ps), sin(ps));
    hx = min(hx, length(vec2(dot(l, nr) - 2.0, max(abs(dot(l, vec2(-nr.y, nr.x))) - 3.4641016, 0.0)))); }
  cpGoldLine(dl, 0.03); cpGoldLine(hx, 0.022);
  cpGoldLine(abs(r - 4.0), 0.05); cpPaint(cpLine(abs(r - 4.18), 0.03), CP_RED);
  cpGoldDisc(r, 0.09);
  for (int k = 0; k < 6; k++) { float ps = float(k) * CP_PI / 3.0 + 0.5 * CP_PI; cpGoldDisc(length(l - 2.0 * vec2(cos(ps), sin(ps))), 0.06);
    cpGoldDisc(length(l - 4.0 * vec2(cos(ps), sin(ps))), 0.08); }
}
void cpPentagram(vec2 l) {   // a circle and the star of five drawn in it
  float r = length(l); if (r > 1.75) return;
  cpPaint(cpFill(r - 1.68), CP_CREAM); cpPaint(cpFill(r - 1.5), CP_RED);
  float dmin = 10.0, inner = -10.0, pent = -10.0;
  for (int k = 0; k < 5; k++) { float ps = float(k) * 2.0 * CP_PI / 5.0 + 0.5 * CP_PI; vec2 nr = vec2(cos(ps), sin(ps));   // a point up the slope
    float dn = dot(l, nr) - 1.42 * 0.30901699;                       // the chord whose normal points at this point
    dmin = min(dmin, length(vec2(dn, max(abs(dot(l, vec2(-nr.y, nr.x))) - 1.42 * 0.95105652, 0.0)))); inner = max(inner, dn);
    pent = max(pent, dot(l, -nr) - 1.42 * 0.80901699); }             // the pentagon through the points
  cpPaint(cpFill(pent), CP_CREAM); cpSeme(l, cpFill(pent + 0.05)); cpPaint(cpFill(inner), CP_BLUE);
  cpGoldLine(dmin, 0.035); cpGoldLine(abs(pent), 0.015);
  cpGoldLine(abs(r - 1.5), 0.04); cpGoldDisc(r, 0.06);
}
void cpMedial(float u, float v, float L, float hwLo, float vF, float vT) {   // the medial triangle, four steps down
  float vb = vF + 0.3, wb = min(hwLo * (1.0 - vb / L) - 0.5, (L - vT - 0.3 - vb) * hwLo / L), ht = wb * L / hwLo;
  float lc = (v - vb) / ht; vec3 lam = vec3(0.5 * (1.0 - lc - u / wb), 0.5 * (1.0 - lc + u / wb), lc);
  vec3 alt = vec3(vec2(2.0 * wb * ht / length(vec2(wb, ht))), ht);
  float sd = max(-min(lam.x * alt.x, lam.y * alt.y), -lam.z * alt.z);   // outside the field triangle when > 0
  if (sd > 0.3) return;
  cpPaint(cpFill(sd - 0.2), CP_CREAM); cpSeme(vec2(u, v), cpFill(sd));
  float sc = 1.0, dl = 10.0;
  for (int k = 0; k < 4; k++) {
    vec3 e = abs(lam - 0.5) * alt * sc; dl = min(dl, min(min(e.x, e.y), e.z));
    if (all(lessThan(lam, vec3(0.5)))) { cpPaint(cpFill(sd), mod(float(k), 2.0) < 0.5 ? CP_BLUE : CP_RED); break; }
    lam = lam.x >= 0.5 ? vec3(2.0 * lam.x - 1.0, 2.0 * lam.yz) : lam.y >= 0.5 ? vec3(2.0 * lam.x, 2.0 * lam.y - 1.0, 2.0 * lam.z) : vec3(2.0 * lam.xy, 2.0 * lam.z - 1.0);
    sc *= 0.5;
  }
  if (sd < 0.0) cpGoldLine(dl, 0.03);
  cpGoldLine(abs(sd), 0.045); cpPaint(cpLine(abs(sd - 0.14), 0.025), CP_RED);
}

// ---------------------------------------------------------------- the running borders
// t: metres from the edge (on this facet), bw: the band's width here, s: metres along, lam: the motif's period
void cpBand(int ri, float t, float bw, float s, float lam, float motif, float top) {
  if (t > bw + 0.03) return;
  float tc = t - 0.5 * bw, hw = 0.5 * bw - 0.2;                      // across, from the band's centre line; inner half-width
  cpPaint(cpFill(abs(tc) - 0.5 * bw), ri == 1 ? CP_RED : CP_BLUE);
  if (motif > 0.5) {
    float m = mod(s, lam) - 0.5 * lam, m2 = mod(s + 0.5 * lam, lam) - 0.5 * lam;
    if (ri == 0) {          // beads and reels: the units
      cpGoldDisc(length(vec2(m, tc)), 0.16); cpPaint(cpFill(length(vec2(m, tc)) - 0.06), CP_RED); cpGild(cpFill(length(vec2(m, tc)) - 0.025));
      float lz = abs(m2) / 0.09 + abs(tc) / 0.2 - 1.0; cpPaint(cpFill(lz * 0.08 - 0.012), CP_DARK); cpGild(cpFill(lz * 0.08));
    } else if (ri == 1) {   // two strands: 1:2 below, 2:3 above
      vec2 fq = top > 0.5 ? vec2(2.0, 3.0) : vec2(1.0, 2.0);
      for (int k = 0; k < 2; k++) { float w = 2.0 * CP_PI * (k == 0 ? fq.x : fq.y) / lam, A = hw * 0.8;
        float y = A * sin(w * s), sl = A * w * cos(w * s);
        cpGoldLine(abs(tc - y) / sqrt(1.0 + sl * sl), k == 0 ? 0.03 : 0.02); }
    } else if (ri == 2) {   // a chain of circles, each through its neighbours' centres
      float rc = 0.5 * lam, i0 = floor(s / rc); float dl = 10.0, cnt = 0.0;
      for (int k = -1; k <= 2; k++) { float dd = length(vec2(s - (i0 + float(k)) * rc, tc)); dl = min(dl, abs(dd - min(rc, hw))); cnt += step(dd, min(rc, hw)); }
      cpPaint(step(1.5, cnt), CP_RED); cpGoldLine(dl, 0.022);
    } else {                // stars
      cpRaisedStar(vec2(m, tc), 8.0, 0.0, 0.3, 0.12, 0.25);
      cpGoldDisc(length(vec2(m2, tc)), 0.05);
    }
  }
  cpGoldLine(abs(abs(tc) - (0.5 * bw - 0.11)), 0.055);
  cpPaint(cpLine(abs(tc) - 0.5 * bw + 0.015, 0.015), CP_DARK);
}
// the gilt line on a crease (d: metres from the crease, in this facet): 20 cm of gold across it, dark edges, a blue
// fillet and a gilt hairline
void cpCrease(float d) {
  if (d > 0.4) return;
  cpPaint(cpLine(abs(d - 0.22), 0.08), CP_BLUE);
  cpGoldLine(abs(d - 0.33), 0.012);
  cpPaint(cpLine(d, 0.13), CP_DARK); cpGild(cpLine(d, 0.10));
}

void cpParams(int i, out float n, out float Rlo, out float zLo, out float H, out vec4 cs, out vec2 hw, out vec2 L, out float hb) {
  ${params}
}

// a skirt: find the facet (the convex hull's face whose plane the point lies on), then its true-size coordinates
// u (horizontal, from its centre line) and v (up the slope, from the bottom edge). Returns 0 off the skirt.
float cpRing(int ri, vec3 P, out vec2 leaf, out vec3 ta, out vec3 tb, out vec3 nr) {
  float n, Rlo, zLo, H, hb; vec4 cs; vec2 hw, L;
  cpParams(ri, n, Rlo, zLo, H, cs, hw, L, hb);
  float D = 2.0 * CP_PI / n, j0 = floor(atan(P.y, P.x) / D + 0.5), best = -1e9, jb = j0;
  for (int k = -1; k <= 1; k++) { float j = j0 + float(k), tr = mod(j, 2.0); float ph = j * D;
    float fp = (P.z - zLo) * (tr > 0.5 ? cs.z : cs.x) - (Rlo - dot(P.xy, vec2(cos(ph), sin(ph)))) * (tr > 0.5 ? cs.w : cs.y);
    if (fp > best) { best = fp; jb = j; } }
  if (abs(best) > 0.2) return 0.0;
  bool tri = mod(jb, 2.0) > 0.5;
  float ph = jb * D; vec2 er = vec2(cos(ph), sin(ph));
  float ca = tri ? cs.z : cs.x, sa = tri ? cs.w : cs.y, Lf = tri ? L.y : L.x, hwT = tri ? 0.0 : hw.y;
  float u = dot(P.xy, vec2(-er.y, er.x)), v = (Rlo - dot(P.xy, er)) / ca, h = P.z - zLo;
  if (v < -0.1 || v > Lf + 0.1) return 0.0;
  ta = vec3(-er.y, er.x, 0.0); tb = vec3(-er * ca, sa); nr = vec3(-er * sa, -ca);   // along, up the slope, and out of the face
  leaf = vec2(u, v);
  float hwv = mix(hw.x, hwT, clamp(v / Lf, 0.0, 1.0));
  float dC = (hwv - abs(u)) * Lf / length(vec2(Lf, hwT - hw.x));      // metres to the crease
  float bwB = hb / sa, bwT = hb / sa;                                  // the bands' width on this facet
  float vF = bwB + 0.15, vT = bwT + 0.15;                              // the field lies between them
  // cream plaster, faintly clouded
  cpCol *= 0.93 + 0.1 * cpNoise(vec2(u, v) / 0.9) + 0.05 * cpNoise(vec2(u, v) / 3.7);
  if (ri == 0) { if (tri) { cpTetractys(u, v, Lf, hw.x, vF); } else cpCounting(u, v, vF); }
  else if (ri == 1) { if (tri) cpPsaltery(u, v, Lf, hw.x, vF, vT); else { vec2 c; cpLazoPaint(vec2(u, v - vF - 0.5 * CP_P), c, 1.0); cpHarmony(vec2(u, v - 0.5 * Lf)); } }
  else { if (tri) cpMedial(u, v, Lf, hw.x, vF, vT); else { vec2 c; cpLazoPaint(vec2(u, v - vF - 0.5 * CP_P), c, 1.0); cpSeed(vec2(u, v - 0.5 * Lf));
    cpPentagram(vec2(abs(u) - 0.5 * Lf - 0.4, v - 0.5 * Lf)); } }
  // the running borders: lines at fixed heights, so they run on unbroken across the creases
  float lb = 2.0 * hw.x / max(1.0, floor(2.0 * hw.x / 0.75 + 0.5)), lt = 2.0 * hw.y / max(1.0, floor(2.0 * hw.y / 0.75 + 0.5));
  cpBand(ri, h / sa, bwB, u + hw.x, lb, 1.0, 0.0);
  cpBand(ri, (H - h) / sa, bwT, u + hw.y, lt, tri ? 0.0 : 1.0, 1.0);
  cpCrease(dC);
  return 1.0;
}

// ---------------------------------------------------------------- the square: astronomy
void cpSquare(vec2 p) {
  float hs = 10.4, e = hs - max(abs(p.x), abs(p.y)), r = length(p), a = atan(p.y, p.x);
  cpCol *= 0.93 + 0.1 * cpNoise(p / 0.9) + 0.05 * cpNoise(p / 3.7);
  // the corners: the lazo, an octagon on the centre, and a rosette in each corner
  if (r > 8.9) { vec2 c; cpLazoPaint(p, c, 1.0);
    vec2 cc = sign(p) * 7.75; float rc = length(p - cc);
    if (rc < 1.35) { cpPaint(cpFill(rc - 1.3), CP_CREAM); cpPaint(cpFill(rc - 1.15), CP_BLUE); cpGoldLine(abs(rc - 1.15), 0.035);
      cpRaisedStar(p - cc, 16.0, 0.25 * CP_PI, 1.05, 0.55, 0.3); cpPaint(cpFill(rc - 0.32), CP_RED); cpGoldDisc(rc, 0.12); }
  }
  // the nine heavens, from the point outward: Primum Mobile, the fixed stars, Saturn, Jupiter, Mars, the Sun, Venus,
  // Mercury, the Moon (Paradiso 28); 0.6 m apart from r 3.6 to 9.0
  if (r < 9.25) {
    cpPaint(cpFill(r - 9.15), CP_RED); cpPaint(cpFill(r - 9.0), CP_CREAM);
    float k = floor((r - 3.6) / 0.6), rm = 3.6 + (k + 0.5) * 0.6;
    if (k >= 0.0 && k < 9.0) {
      if (k < 0.5) {   // Primum Mobile: red, swept by 128 rays
        cpPaint(1.0, CP_RED); float st = CP_PI / 64.0; cpGoldLine(abs(mod(a + 0.5 * st, st) - 0.5 * st) * r, 0.01);
      } else if (k < 1.5) {   // the fixed stars: blue, sown with 48 small stars and 48 dots
        cpPaint(1.0, CP_BLUE); float st = CP_PI / 24.0, i = floor(a / st + 0.5);
        cpRaisedStar(p - rm * vec2(cos(i * st), sin(i * st)), 8.0, i * st, 0.2, 0.07, 0.25);
        float j = floor(a / st) + 0.5; cpGoldDisc(length(p - (rm + 0.12 * (mod(j, 2.0) - 0.5)) * vec2(cos(j * st), sin(j * st))), 0.03);
      } else {   // the seven planets: four of each round its circle, each heaven turned a little further
        vec3 g = k < 2.5 ? CP_CREAM : k < 3.5 ? CP_BLUE : k < 4.5 ? CP_RED : k < 5.5 ? CP_CREAM : k < 6.5 ? CP_BLUE : k < 7.5 ? CP_CREAM : CP_BLUE;
        cpPaint(1.0, g);
        { float sd = 0.24 / rm, m = abs(mod(a + 0.5 * sd, sd) - 0.5 * sd) * r;   // a running line of fine dots each side of the path
          cpGild(cpFill(length(vec2(m, abs(r - rm) - 0.19)) - 0.022)); }
        float ph = 0.25 * CP_PI + (k - 2.0) * 0.16, st = 0.5 * CP_PI, i = floor((a - ph) / st + 0.5); vec2 pc = rm * vec2(cos(ph + i * st), sin(ph + i * st));
        float dp = length(p - pc);
        if (k > 4.5 && k < 5.5) { cpRaisedStar(p - pc, 16.0, 0.0, 0.27, 0.15, 0.3); cpGoldDisc(dp, 0.13); }   // the Sun
        else { cpGoldDisc(dp, 0.17); cpPaint(cpFill(dp - 0.07), mod(k, 2.0) < 0.5 ? CP_BLUE : CP_RED); }
        // and its path: a fine dotted circle
        float sd = 0.15 / rm; float m = abs(mod(a + 0.5 * sd, sd) - 0.5 * sd) * r;
        cpGild(cpFill(length(vec2(m, r - rm)) - 0.018) * step(0.3, dp));
      }
    }
    for (int i = 0; i <= 9; i++) cpGoldLine(abs(r - 3.6 - 0.6 * float(i)), i == 9 ? 0.06 : 0.025);
  }
  // the great star: 32 rays round 16, 8 and 4, and the one
  if (r < 3.6) {
    cpPaint(cpFill(r - 3.6), CP_BLUE);
    float d32 = min(cpStarSD(p, 16.0, 0.0, 3.45, 2.2), cpStarSD(p, 16.0, CP_PI / 16.0, 2.85, 2.2));
    cpPaint(cpFill(d32 - 0.016), CP_DARK); cpGild(cpFill(d32));
    { float st = CP_PI / 16.0, k = floor(a / st + 0.5), side = sign(sin(a - k * st)), ax = k * st;
      cpTilt += cpFill(d32) * 0.28 * side * vec2(-sin(ax), cos(ax)); }
    float d16 = cpStarSD(p, 16.0, CP_PI / 32.0, 2.05, 1.45); cpPaint(cpFill(d16 + 0.05), CP_RED); cpGoldLine(abs(d16 + 0.05), 0.02);
    cpRaisedStar(p, 8.0, 0.0, 1.35, 0.8, 0.3);
    float d8 = cpStarSD(p, 8.0, 0.0, 1.35, 0.8); cpPaint(cpFill(d8 + 0.12), CP_BLUE); cpGoldLine(abs(d8 + 0.12), 0.015);
    cpRaisedStar(p, 4.0, 0.25 * CP_PI, 0.85, 0.42, 0.3);
    cpPaint(cpFill(r - 0.36), CP_RED); cpGoldDisc(r, 0.3);
  }
  // the border: stars on blue, 20 to a side
  float s = abs(p.x) > abs(p.y) ? p.y : p.x;
  cpBand(3, e, 1.2, s + hs, 2.0 * hs / 20.0, 1.0, 0.0);
  float ec = hs - min(abs(p.x), abs(p.y));                              // the corners: a gilt boss where the borders meet
  if (ec < 1.2) { vec2 cc = sign(p) * (hs - 0.6); cpGoldDisc(length(p - cc), 0.26); cpPaint(cpFill(length(p - cc) - 0.11), CP_BLUE); }
  cpPaint(cpLine(e, 0.03), CP_DARK);
}

// the entry point: 1 where the paint applies. col linear, gilt 0..1, leaf the gilding's leaf grid (metres), tilt a
// world-space lean for the normal (raised gilt)
// (and nrm: the face's exact normal: the mesh's vertex normals are smoothed across the creases)
float ceilPaint(vec3 P, vec3 N, out vec3 col, out float gilt, out vec2 leaf, out vec3 tilt, out vec3 nrm) {
  vec3 dx = dFdx(P), dy = dFdy(P), Ng = cross(dx, dy);
  cpPix = max(length(dx), length(dy));
  float lg = length(Ng); Ng = lg > 1e-12 ? Ng / lg * (dot(Ng, N) < 0.0 ? -1.0 : 1.0) : N;   // the face's own normal
  col = vec3(0.0); gilt = 0.0; leaf = vec2(0.0); tilt = vec3(0.0); nrm = N;
  if (Ng.z > -0.2 || dot(P.xy, P.xy) > 1790.0) return 0.0;
  cpCol = CP_CREAM; cpGilt = 0.0; cpTilt = vec2(0.0);
  vec3 ta = vec3(1.0, 0.0, 0.0), tb = vec3(0.0, 1.0, 0.0);
  if (P.z > 251.0 && P.z < 251.4 && max(abs(P.x), abs(P.y)) < 10.45) { cpSquare(P.xy); leaf = P.xy; nrm = vec3(0.0, 0.0, -1.0); }
  else {
    int ri = P.z > 203.6 && P.z < 213.7 ? 2 : (P.z > 131.6 && P.z < 141.7 ? 1 : (P.z > 83.6 && P.z < 93.7 ? 0 : -1));
    if (ri < 0) return 0.0;
    if (cpRing(ri, P, leaf, ta, tb, nrm) < 0.5) return 0.0;
  }
  col = cpCol; gilt = cpGilt; tilt = ta * cpTilt.x + tb * cpTilt.y;
  return 1.0;
}
`;

// Round 21 (Ben 2026-12-05: "add the star pattern to more of the roof (the section between the middle and the nave)
// and to the lower side roofs ... Be creative. Make it beautiful"): the vaults of the four arms, painted the same way as
// the atrium (exact shapes, antialiased by coverage, true size at every distance; the ribs stay stone, the gold is
// gilt). Each web is unrolled to true size: a vessel's barrel along the arm by its arc length from the crown, a
// lunette across it by its own arc length, so the pattern is never stretched; the groins where the two meet lie under
// the diagonal ribs. Each space has its own pattern [design]:
//   the high vaults (21.6 m)      the lazo of eight, 1.5 m: blue eight-pointed stars each holding a raised gilt star,
//                                 red four-pointed stars, gilt straps on cream (the atrium's, one bay = 8 repeats)
//   the inner aisles (13.9 m)     the lazo of six, 1.5 m: red hexagrams interlaced with gilt straps, a blue hexagon in
//                                 each with a raised gilt six-pointed star, cream triangles each with a gilt dot
//   the middle aisles (10.4 m)    the lazo of eight, 1.2 m, the colours turned: red eight-pointed stars, blue fours
//   the galleries (6.3 m)         the lazo of six, 1.0 m, blue hexagrams with a gilt dot
// Vessels across an arm (m from its axis; springing, crown): shell/church.py NAVE_V, IN_V0..IN_V1, MID_V0..MID_V1,
// OUT_V0..OUT_V1 and G.VAULT_SPRING, HEIGHTS (two-centred arches, geo.arch_pts); bays 12 m from the crossing (48).
export const VAULT_GLSL = `
#define VP_GREEN vec3(0.016, 0.075, 0.035)
// a two-centred arch of half span a, springing zs, rise h (geo.arch_pts): the arc length s from the crown to the point
// (v, z) (signed by side) and the point's distance from the arch
float vpArc(float v, float z, float a, float zs, float h, out float s) {
  float R = (a * a + h * h) / (2.0 * a), c = a - R, av = abs(v);
  s = (v < 0.0 ? -1.0 : 1.0) * R * (atan(h, -c) - atan(z - zs, av - c));
  return abs(length(vec2(av - c, z - zs)) - R);
}
// the lazo of eight at period P, octagon stars colA, square stars colB; a raised gilt star in each octagon (ctr)
float vpLazo8(vec2 q, float P, vec3 colA, vec3 colB, float ctr) {
  vec2 c, f; vec4 lz = cpLazo(q, P, c, f);
  float k = P / CP_P;                                                  // the strap and dot sizes follow the period
  cpPaint(cpFill(lz.y), lz.z > 0.5 ? colA : colB);
  vec2 vx = lz.z > 0.5 ? vec2(0.5 * P, 0.5 * P * 0.41421356) : vec2(0.5 * P * 0.41421356);
  cpPaint(cpFill(length(f - vx) - 0.05 * k), CP_RED);
  cpPaint(cpLine(lz.w, 0.048 * k), CP_DARK); cpGild(cpLine(lz.w, 0.03 * k));
  cpPaint(cpLine(lz.x, 0.048 * k), CP_DARK); cpGild(cpLine(lz.x, 0.03 * k));
  float ds = min(lz.x, lz.w);
  if (lz.y < 0.0) cpGild(cpLine(abs(ds - 0.08 * k), 0.006)); else cpPaint(cpLine(abs(ds - 0.08 * k), 0.007), CP_RED);
  float rc = length(q - c);
  if (ctr > 0.5 && lz.z > 0.5) { cpRaisedStar0(q - c, 8.0, 0.0, 0.17 * k, 0.075 * k, 0.25); cpPaint(cpFill(rc - 0.035 * k), CP_RED); }
  else cpGoldDisc(rc, 0.035 * k);
  return lz.z;
}
// the lazo of six: hexagons of inradius P/2 on a triangular lattice (flats facing 0, 60, ... degrees), straps from each
// edge's midpoint at 60 degrees to it, so each hexagon holds a hexagram and a small hexagon, and the triangles between
// meet at the lattice's corners; interlaced as the lazo of eight (over leaving the midpoint anticlockwise)
void vpLazo6(vec2 q, float P, vec3 colS, vec3 colH, float ctr) {
  vec2 rr = vec2(P, P * 1.7320508);
  vec2 ca = rr * floor(q / rr + 0.5), cb = rr * floor((q - 0.5 * rr) / rr + 0.5) + 0.5 * rr;
  vec2 c = dot(q - ca, q - ca) < dot(q - cb, q - cb) ? ca : cb;
  vec2 l = q - c; float r = 0.5 * P, s = CP_PI / 6.0, an = mod(atan(l.y, l.x) + s, 2.0 * s) - s;
  vec2 f = length(l) * vec2(cos(abs(an)), sin(abs(an)));
  vec3 pc = cpPic(f, 6.0, r, CP_PI / 3.0);
  vec4 lz = an > 0.0 ? vec4(pc.x, pc.y, 1.0, pc.z) : vec4(pc.z, pc.y, 1.0, pc.x);
  float k = P / CP_P, rl = length(l);
  cpPaint(cpFill(lz.y), colS);                                         // the hexagram
  float dh = dot(f, vec2(1.0, 0.0)) - 0.5 * r;                         // its inner hexagon (inradius r / 2)
  cpPaint(cpFill(dh), colH); cpGoldLine(abs(dh), 0.012 * k);
  cpPaint(cpLine(lz.w, 0.048 * k), CP_DARK); cpGild(cpLine(lz.w, 0.03 * k));
  cpPaint(cpLine(lz.x, 0.048 * k), CP_DARK); cpGild(cpLine(lz.x, 0.03 * k));
  float ds = min(lz.x, lz.w);
  if (lz.y < 0.0) cpGild(cpLine(abs(ds - 0.07 * k), 0.006)); else cpPaint(cpLine(abs(ds - 0.07 * k), 0.007), CP_RED);
  vec2 vt = vec2(r, r * 0.57735027);                                  // the hexagon's corner: the small hexagons' centres
  cpGoldDisc(length(f - vt), 0.07 * k); cpPaint(cpFill(length(f - vt) - 0.04 * k), colS == CP_RED ? CP_BLUE : CP_RED);
  if (ctr > 0.5) { cpRaisedStar0(l, 6.0, CP_PI / 6.0, 0.2 * k, 0.1 * k, 0.25); cpPaint(cpFill(rl - 0.04 * k), CP_RED); }
  else cpGoldDisc(rl, 0.05 * k);
}
// the entry point for the arms' vault webs (textures.js, vault_web): 1 where painted
// The four great arches through the rotunda's drum (u 41.8 to 48): their soffits are partly the first bay's air
// (vault faces) and partly the arch cut through the drum with the same profile (church.py, u 39 to 49: dressed "arch"
// faces, the shader calls this with arch = 1), so both carry the high vault's pattern on through the drum to the
// rotunda: "the section between the middle and the nave".
float vaultPaint(vec3 P, vec3 N, out vec3 col, out float gilt, out vec2 leaf, out vec3 tilt, out vec3 nrm, float arch) {
  vec3 dx = dFdx(P), dy = dFdy(P), Ng = cross(dx, dy);
  cpPix = max(length(dx), length(dy));
  float lg = length(Ng); Ng = lg > 1e-12 ? Ng / lg * (dot(Ng, N) < 0.0 ? -1.0 : 1.0) : N;
  col = vec3(0.0); gilt = 0.0; leaf = vec2(0.0); tilt = vec3(0.0); nrm = Ng;
  if (Ng.z > -0.25) return 0.0;
  // the apse's pointed half-dome over the High Altar (shell/part_east.py: the high vault's profile turned round the apse
  // centre x = 144): the heavens, gilt stars on deep blue in rows 0.9 m apart down the dome from its crown, each row as
  // many stars as fit its half circle at 0.9 m, so they keep their size and spacing all the way up
  float ra = length(vec2(P.x - 144.0, P.y));
  if (arch < 0.5 && P.x > 143.9 && ra < 11.0 && P.z > 58.5) {
    // round 22 (Ben: "no ugly blue background at the ends"): the apse's half-dome and its lunettes stay plain stone
    // (the lazo cannot be laid on a dome at one size without seams; the blue heavens are gone)
    return 0.0;
    float s;
    if (vpArc(ra, P.z, 10.8, 59.0, 13.0, s) > 0.2) {
      // not the dome: one of the seven lunettes over the clerestory windows (part_east: a pointed barrel 3.8 m wide,
      // rise 11.5, along the radial at each bay's centre, -90 + 180 / 7 (i + 0.5) degrees)
      float ang = degrees(atan(P.y, P.x - 144.0)), st = 180.0 / 7.0, ai = radians(-90.0 + st * (floor((ang + 90.0) / st) + 0.5));
      vec2 e = vec2(cos(ai), sin(ai)), pr = vec2(P.x - 144.0, P.y);
      float tl = dot(pr, vec2(-e.y, e.x)), rl = dot(pr, e), sl;
      if (abs(dot(Ng.xy, e)) > 0.03 || vpArc(tl, P.z, 1.9, 59.0, 11.5, sl) > 0.2) return 0.0;
      cpCol = CP_BLUE; cpGilt = 0.0; cpTilt = vec2(0.0);
      cpCol *= 0.9 + 0.15 * cpNoise(vec2(rl, sl) / 1.3);
      vec2 g = vec2(rl, sl) / 0.9; vec2 cg = floor(g + 0.5); vec2 l = (g - cg) * 0.9;
      float big = step(0.5, mod(cg.x + cg.y, 2.0));
      cpRaisedStar0(l, 8.0, 0.0, big > 0.5 ? 0.2 : 0.13, big > 0.5 ? 0.085 : 0.055, 0.25);
      col = cpCol; gilt = cpGilt; leaf = vec2(rl, sl); tilt = vec3(0.0);
      return 1.0;
    }
    cpCol = CP_BLUE; cpGilt = 0.0; cpTilt = vec2(0.0);
    cpCol *= 0.9 + 0.15 * cpNoise(vec2(s, ra * atan(P.y, P.x - 144.0)) / 1.3);
    float row = floor(s / 0.9), sr = (row + 0.5) * 0.9;
    float R_ = (10.8 * 10.8 + 169.0) / 21.6, c_ = 10.8 - R_;       // the arc (vpArc): the row's radius from the axis
    float rr = c_ + R_ * cos(atan(13.0, -c_) - sr / R_);
    float n = max(1.0, floor(CP_PI * rr / 0.9 + 0.5)), ph = atan(P.y, P.x - 144.0) + 0.5 * CP_PI;
    float k = clamp(floor(ph / CP_PI * n), 0.0, n - 1.0), phk = (k + 0.5) * CP_PI / n;
    vec2 l = vec2((ph - phk) * rr, s - sr);
    float big = step(0.5, mod(row + k, 2.0));
    cpRaisedStar0(l, 8.0, 0.0, big > 0.5 ? 0.2 : 0.13, big > 0.5 ? 0.085 : 0.055, 0.25);
    cpGoldDisc(length(l - vec2(0.0, 0.36)), 0.03);                       // a gilt dot between each star and the row above
    col = cpCol; gilt = cpGilt; leaf = vec2(ph * rr, s); tilt = vec3(0.0);
    return 1.0;
  }
  bool ew = abs(P.x) >= abs(P.y);
  float u = ew ? abs(P.x) : abs(P.y), v = ew ? P.y : P.x, nu = ew ? Ng.x : Ng.y;
  float uEnd = ew ? (P.x > 0.0 ? 144.0 : 168.0) : 120.0;              // 8 bays east, 10 west, 6 in each transept
  if (arch > 0.5) uEnd = 48.6;
  if (u < (arch > 0.5 ? 41.0 : 30.0) || u > uEnd) return 0.0;        // the aisles' first bays reach in to 30 (church.py)
  float av = abs(v), a, zs, h, lun, w, lIn = 1.0; int kind;
  if (arch > 0.5) { if (av > 10.9 || P.z < 58.5 || abs(nu) > 0.03) return 0.0; kind = 0; a = 10.8; zs = 59.0; h = 13.0; lun = 10.0; w = v; }
  // (the high vault from the drum's inner face: the great arch's soffit is the first bay's air)
  else if (av < 10.9 && P.z > 58.5 && u > 41.0) { kind = 0; a = 10.8; zs = 59.0; h = 13.0; lun = 10.0; w = v; }
  else if (av > 13.1 && av < 27.2 && P.z > 38.5 && P.z < 48.1) { kind = 1; a = 6.95; zs = 39.0; h = 9.0; lun = 10.0; w = av - 20.15; lIn = 0.0; }
  else if (av > 28.8 && av < 39.4 && P.z > 28.7 && P.z < 36.1) { kind = 2; a = 5.2; zs = 29.2; h = 6.8; lun = 10.0; w = av - 34.1; lIn = 0.0; }
  else if (av > 40.6 && av < 47.1 && P.z > 18.5 && P.z < 23.5) { kind = 3; a = 3.15; zs = 19.0; h = 4.4; lun = 8.0; w = av - 43.85; }
  else return 0.0;
  float du = u - 54.0 - 12.0 * floor((u - 48.0) / 12.0);             // from the bay's centre line
  float s; vec2 q;
  if (abs(nu) < 0.03) {                                                // the vessel's barrel
    if (vpArc(w, P.z, a, zs, h, s) > 0.2) return 0.0;
    q = vec2(du, s);
  } else {                                                             // a lunette (none on an aisle's arcade side)
    if (w < 0.0 && lIn < 0.5) return 0.0;
    if (vpArc(du, P.z, 0.5 * lun, zs, h - 0.02, s) > 0.2) return 0.0;
    q = vec2(s, abs(w));
  }
  cpCol = CP_CREAM; cpGilt = 0.0; cpTilt = vec2(0.0);
  cpCol *= 0.93 + 0.1 * cpNoise(q / 0.9) + 0.05 * cpNoise(q / 3.7);  // cream plaster, faintly clouded
  // round 22 (Ben 2026-12-06: "Make the nave ceilings one consistent wallpaper, no ugly blue background at the ends"):
  // every vault of the four arms (high vaults, the great arches' soffits, inner and middle aisles, galleries) takes
  // the high vaults' lazo of eight at its one size (1.5 m), in one colour scheme: cream ground, gilt straps, red
  // fields (both stars red, each eight-pointed star holding its raised gilt star). No blue anywhere
  vpLazo8(q, 1.5, CP_RED, CP_RED, 1.0);
  col = cpCol; gilt = cpGilt; leaf = q;
  return 1.0;
}
`;
