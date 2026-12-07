// Textures (Ben, 2026-12-02 night): real CC0 photo sets (tools/texture_viewer.py bakes them into build/textures/viewer/),
// projected in world space on three planes (triplanar), so nothing needs UVs: courses run level, joints are at true scale.
// Proper UVs for arches, ribs and tracery come later. Pristine stone, bare inside, lead sheet roofs with standing rolls
// drawn here down each slope. ?tex=0 turns them off (the flat colours of the layout rounds).
import * as THREE from 'three';
import { CEIL_GLSL, VAULT_GLSL } from './ceil_paint.js';

const BASE = '../build/textures/viewer/';
let INDEX = null;
const TEX = new Map();     // purpose -> { c, n, rec }
let FT = null;             // the floor text
let FM = null;             // round 22: the base level's indoor floors (tools/floor_mask.py)

// roughness range each purpose maps its roughness map into (polished floors and marble lower)
const ROUGH = { floor_main: [0.3, 0.8], floor_sacred: [0.3, 0.8], marble_white: [0.2, 0.6], lawn: [0.75, 1.0], beds: [0.8, 1.0],
  roof_lead: [0.35, 0.7], rock: [0.7, 1.0], ug_walls: [0.75, 1.0], ug_floors: [0.6, 1.0] };

export async function loadTextures(renderer) {
  INDEX = await fetch(BASE + 'index.json', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null);
  if (!INDEX) return false;
  const loader = new THREE.TextureLoader();
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const prep = (t, srgb) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = aniso; return t; };
  // the Vulgate on the rotunda floor (tools/floor_text.py): one byte per letter cell and an atlas of the letters
  try {
    const fi = await fetch('../build/floortext/index.json', { cache: 'no-store' }).then(r => r.ok ? r.json() : null);
    if (fi) {
      const buf = new Uint8Array(await fetch('../build/floortext/grid.bin').then(r => r.arrayBuffer()));
      const grid = new THREE.DataTexture(buf, fi.cols, fi.rows, THREE.RedFormat, THREE.UnsignedByteType);
      grid.minFilter = grid.magFilter = THREE.NearestFilter; grid.generateMipmaps = false; grid.unpackAlignment = 1; grid.needsUpdate = true;
      const bin = n => fetch('../build/floortext/' + n).then(r => r.arrayBuffer());
      const [sb, tb, ib] = await Promise.all([bin('slices.bin'), bin('titles.bin'), bin('slices_info.bin')]);
      const dt = (arr, w, h, fmt, type) => { const t = new THREE.DataTexture(arr, w, h, fmt, type); t.minFilter = t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; t.unpackAlignment = 1; t.needsUpdate = true; return t; };
      var slices = dt(new Uint8Array(sb), fi.slice_bins, 1, THREE.RedFormat, THREE.UnsignedByteType);
      var titles = dt(new Uint8Array(tb), fi.title_w, fi.books, THREE.RedFormat, THREE.UnsignedByteType);
      var info = dt(new Float32Array(ib), fi.books, 1, THREE.RGBAFormat, THREE.FloatType);
      const atlas = await loader.loadAsync('../build/floortext/atlas.png');
      atlas.flipY = false; atlas.colorSpace = THREE.NoColorSpace; atlas.anisotropy = aniso; atlas.needsUpdate = true;
      FT = { fi, grid, atlas, slices, titles, info, gridBytes: buf };
    }
  } catch (e) { console.warn('floor text', e); }
  // round 22 (Ben: "ONE consistent texture everywhere indoors on the base level that is not in the central circle"):
  // the plan of the roofed floors at level 0 (tools/floor_mask.py), one byte a 0.2 m cell
  try {
    const mi = await fetch('../build/floormask/index.json', { cache: 'no-store' }).then(r => r.ok ? r.json() : null);
    if (mi) {
      const mb = new Uint8Array(await fetch('../build/floormask/mask.bin', { cache: 'no-store' }).then(r => r.arrayBuffer()));
      // the fragment shader of the floors is at the GPU's 16 samplers: the mask rides in the floor text's letter grid
      // (one R8 texture, the mask's rows after the grid's, read by texelFetch), so it takes no sampler of its own
      if (FT && FT.gridBytes) {
        const W = Math.max(FT.fi.cols, mi.w), H = FT.fi.rows + mi.h;
        const all = new Uint8Array(W * H);
        for (let r = 0; r < FT.fi.rows; r++) all.set(FT.gridBytes.subarray(r * FT.fi.cols, (r + 1) * FT.fi.cols), r * W);
        for (let r = 0; r < mi.h; r++) all.set(mb.subarray(r * mi.w, (r + 1) * mi.w), (FT.fi.rows + r) * W);
        const gt = new THREE.DataTexture(all, W, H, THREE.RedFormat, THREE.UnsignedByteType);
        gt.minFilter = gt.magFilter = THREE.NearestFilter; gt.generateMipmaps = false; gt.unpackAlignment = 1; gt.needsUpdate = true;
        FT.grid = gt;
        FM = { v: new THREE.Vector4(mi.x0, mi.y0, mi.res, FT.fi.rows), wh: new THREE.Vector2(mi.w, mi.h) };
      }
    }
  } catch (e) { console.warn('floor mask', e); }
  await Promise.all(Object.entries(INDEX.purposes).map(async ([pid, rec]) => {
    const [c, n] = await Promise.all([loader.loadAsync(BASE + pid + '_c.webp'), rec.normal ? loader.loadAsync(BASE + pid + '_n.webp') : null]);
    TEX.set(pid, { c: prep(c, true), n: n ? prep(n, false) : null, rec });
  }));
  return true;
}

const NOCEIL = typeof location !== 'undefined' && new URLSearchParams(location.search).has('noceil');   // ?noceil=1: the atrium unpainted (to measure its cost)
const NOVAULT = typeof location !== 'undefined' && new URLSearchParams(location.search).has('novault');   // round 21: ?novault=1: the arms' vaults as before (the cream texture with gilt stars)
const GEMS = new Set(['jasper', 'sapphire', 'chalcedony', 'emerald', 'sardonyx', 'sardius', 'chrysolite', 'beryl', 'topaz', 'chrysoprase', 'jacinth', 'amethyst']);
const FINE = new Set(['tracery', 'moulding', 'arch', 'column', 'spire', 'pinnacle', 'finial', 'trim', 'rib', 'shaft']);

// which texture a mesh gets, from its material slug, element and tile (zone, height band)
export function purposeOf(slug, el, tile) {
  if (!INDEX) return null;
  const under = tile && (tile.zone === 'crypt' || tile.z1 <= -30);
  let p = null;
  if (slug === 'lead') p = 'roof_lead';
  else if (slug === 'turf') p = 'lawn';
  else if (slug === 'soil') p = 'beds';
  else if (slug.startsWith('basalt')) p = 'rock';
  else if (slug === 'marble_white') p = 'dressed';        // Ben 2026-12-03: the white marble clashed with the cream stone
  else if (slug === 'oak') p = 'oak';
  else if (GEMS.has(slug)) p = null;                       // the foundation stones keep their colours for now
  else if (slug.startsWith('limestone')) {
    // Ben 2026-12-03: below ground the same as above (stone tile floors, ashlar walls), no brick, no muddy flagstones
    if (el === 'floor') p = 'floor_main';             // the shader switches to the sanctuary tiles east of the choir steps
    else if (el === 'stair' || el === 'terrace' || el === 'bridge' || el === 'walk') p = 'paving';
    else if (el === 'vault') p = 'vault_web';
    else if (FINE.has(el)) p = 'dressed';
    else p = 'ashlar';
  }
  return p && TEX.has(p) ? p : null;
}

// real gilt (Ben 2026-12-03, "real gilt, stars too"): metal leaf, per pixel. Gold's reflectance (linear F0) is about
// (1.00, 0.71, 0.29) [mem], taken here a little deeper, (1.00, 0.68, 0.22), and its reflection 1.4 times what the
// stone gets (GILT_ENV: the raster has no light bounced off the cream walls for it to mirror); loose gold leaf is laid in squares about 8 cm on a side [mem], each one a little askew
// (up to about 3.4 degrees [der: atan 0.06]) and a little rougher or smoother than the next, so it glitters as you move.
const GILT_GLSL = `
#define GILT_LEAF 0.08
#define GILT_TILT 0.06
#define GILT_ENV 1.4
float giltHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec3 giltColour(float shade) { return vec3(1.0, 0.68, 0.22) * mix(0.62, 1.0, shade); }
vec4 giltLeaf(vec2 q) {   // per leaf: a tilt (x, y in -1..1) and a roughness (w)
  vec2 c = floor(q);
  return vec4(giltHash(c) * 2.0 - 1.0, giltHash(c + 17.31) * 2.0 - 1.0, 0.0, 0.2 + 0.14 * giltHash(c + 41.7));
}
`;

// give a MeshStandardMaterial the world-space textures of a purpose (call before setupLit, which chains onBeforeCompile)
export function applyTriplanar(m, pid) {
  const T = TEX.get(pid); if (!T) return m;
  const rolls = pid === 'roof_lead';
  const S2 = ['floor_main', 'paving', 'dressed', 'ashlar'].includes(pid) ? TEX.get('floor_bw') : null;   // any level face at the floor   // Ben 2026-12-03: the main floor black and white
  const S4 = S2 ? TEX.get('dressed') : null;                          // the rotunda's 32-gon: plain plaster (the floor carvings go there)
  const P2 = pid === 'vault_web' ? TEX.get('vault_painted') : null;   // the four arms' high vaults (the shader picks them out)
  const [r0, r1] = ROUGH[pid] || [0.5, 1.0];
  m.color.setRGB(1, 1, 1); m.roughness = 1;
  const ceil = (pid === 'dressed' || pid === 'floor_main') && !NOCEIL;           // the atrium ceiling (ceil_paint.js): the skirts are arches, the square a floor slab
  m.defines = { ...(m.defines || {}), TRI: 1, ...(ceil ? { TRI_CEIL: 1, ...(NOVAULT ? { TRI_NOVAULT: 1 } : {}) } : {}), ...(T.n ? { TRI_N: 1 } : {}), ...(rolls ? { TRI_ROLLS: 1 } : {}), ...(S2 ? { TRI_FLOOR: 1 } : {}), ...(P2 ? { TRI_PAINT: 1, ...(NOVAULT ? { TRI_NOVAULT: 1 } : {}) } : {}), ...(S2 && FT ? { TRI_TEXT: 1 } : {}), ...(S2 && FT && FM ? { TRI_MASK: 1 } : {}) };   // every level face at the floor inside the circle carries the text (arch footings and walks lie there too)
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    prev?.(sh, r);
    sh.uniforms.tC = { value: T.c }; sh.uniforms.tN = { value: T.n || T.c };
    sh.uniforms.tC3 = { value: P2 ? P2.c : T.c }; sh.uniforms.uTile3 = { value: P2 ? P2.rec.tile : 1 };
    if (FT) { sh.uniforms.tGrid = { value: FT.grid }; sh.uniforms.tAtlas = { value: FT.atlas };
      sh.uniforms.uFT = { value: new THREE.Vector4(FT.fi.r0, FT.fi.pitch, FT.fi.advance, FT.fi.rows) };
      sh.uniforms.uFT2 = { value: new THREE.Vector4(FT.fi.cols, FT.fi.atlas_per_row, FT.fi.atlas_rows, FT.fi.pitch / FT.fi.letter_h) };
      sh.uniforms.tSlice = { value: FT.slices }; sh.uniforms.tTitle = { value: FT.titles }; sh.uniforms.tInfo = { value: FT.info };
      sh.uniforms.uHead = { value: new THREE.Vector4(FT.fi.head_rows, FT.fi.head_h, FT.fi.head_adv, FT.fi.head_rc) }; }
    if (S2 && FT && FM) { sh.uniforms.uMask = { value: FM.v }; sh.uniforms.uMaskWH = { value: FM.wh }; }
    sh.uniforms.tC4 = { value: S4 ? S4.c : T.c }; sh.uniforms.uTile4 = { value: S4 ? S4.rec.tile : 1 }; sh.uniforms.uPave = { value: pid === 'floor_main' ? 0 : pid === 'paving' ? 1 : 2 };
    sh.uniforms.tC2 = { value: S2 ? S2.c : T.c }; sh.uniforms.tN2 = { value: S2 && S2.n ? S2.n : T.c }; sh.uniforms.uTile2 = { value: S2 ? S2.rec.tile : 1 };
    sh.uniforms.uTile = { value: T.rec.tile }; sh.uniforms.uNStr = { value: T.rec.nstr }; sh.uniforms.uRough = { value: new THREE.Vector2(r0, r1) };
    sh.vertexShader = 'varying vec3 vTriP; varying vec3 vTriN;\n' + sh.vertexShader.replace('#include <worldpos_vertex>',
      '#include <worldpos_vertex>\n vTriP = (modelMatrix * vec4(transformed, 1.0)).xyz; vTriN = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = 'uniform sampler2D tC; uniform sampler2D tN; uniform float uTile; uniform float uNStr; uniform vec2 uRough; uniform sampler2D tC2; uniform sampler2D tN2; uniform float uTile2; uniform sampler2D tC3; uniform float uTile3; uniform sampler2D tC4; uniform float uTile4; uniform float uPave;\n#ifdef TRI_MASK\nuniform vec4 uMask; uniform vec2 uMaskWH;\n#endif\n#ifdef TRI_TEXT\nuniform sampler2D tGrid; uniform sampler2D tAtlas; uniform vec4 uFT; uniform vec4 uFT2; uniform sampler2D tSlice; uniform sampler2D tTitle; uniform sampler2D tInfo; uniform vec4 uHead;\n#endif\nvarying vec3 vTriP; varying vec3 vTriN;\n#ifdef TRI_MASK\nfloat triIndoor(vec2 p) { float sq = uTile2 * 0.25; p = (floor(p / sq) + 0.5) * sq; vec2 c = floor((p - uMask.xy) / uMask.z); if (c.x < 0.0 || c.y < 0.0 || c.x >= uMaskWH.x || c.y >= uMaskWH.y) return 0.0; return step(0.5, texelFetch(tGrid, ivec2(int(c.x), int(c.y + uMask.w)), 0).r); }\n#endif\n' + GILT_GLSL + (ceil || P2 ? CEIL_GLSL : '') + ((P2 || ceil) && !NOVAULT ? VAULT_GLSL : '') + sh.fragmentShader
      .replace('#include <map_fragment>', `#include <map_fragment>
  vec3 triW = normalize(vTriN);
  vec3 triB = pow(abs(triW), vec3(4.0)); triB /= (triB.x + triB.y + triB.z);
  vec2 triUX = vTriP.yz / uTile, triUY = vTriP.xz / uTile, triUZ = vTriP.xy / uTile;
  vec4 triC = texture2D(tC, triUX) * triB.x + texture2D(tC, triUY) * triB.y + texture2D(tC, triUZ) * triB.z;
  #ifdef TRI_ROLLS
  // round 18 (Ben, mark 81: "roof texture is seriously warped"): on a sloped roof the triplanar blend mixed two
  // projections, each stretched along the slope. A lead face now takes one projection in its own plane: along the
  // eaves and straight down the slope, unstretched (the standing rolls already run on the same axes)
  { float lh0 = length(triW.xy);
    if (lh0 > 0.12) { vec2 hD = triW.xy / lh0; vec3 e1 = vec3(-hD.y, hD.x, 0.0); vec3 e2 = normalize(cross(triW, e1));
      triC = texture2D(tC, vec2(dot(vTriP, e1), dot(vTriP, e2)) / uTile); } }
  #endif
  float triSac = 0.0;
  float triGilt = 0.0; vec2 triLeaf = vec2(0.0); vec3 triGold = vec3(0.0);   // real gilt: how much, the leaf grid, its colour
  #ifdef TRI_FLOOR
  // floors are level: one projection. Ben 2026-12-03: the church's main floor at nave level is a black and white
  // chequer; raised floors keep the standard stone (the patterned tiles clashed with the white stone beside them)
  // (the walks marked on that floor between the columns, paving, take the same chequer: only their level faces at the floor)
  float zTop = uPave < 0.5 ? 1.5 : (uPave < 1.5 ? 0.4 : 0.05);   // floors; walks and steps at the floor; any other level face at the floor
  triSac = step(-1.0, vTriP.z) * step(vTriP.z, zTop) * step(uPave < 0.5 ? -1.0 : 0.9, triW.z)
  #ifdef TRI_MASK
  // round 22 (marks 83, 85): indoors at the base level by the plan (it was two boxes, which stopped the chequer half
  // way across a tower room at |x| = 175 and ran it out onto an open terrace at |y| < 60)
         * triIndoor(vTriP.xy) * step(vTriP.z, 0.6);
  #else
         * max(step(abs(vTriP.y), 60.0) * step(abs(vTriP.x), 175.0), step(abs(vTriP.x), 60.0) * step(abs(vTriP.y), 175.0));
  #endif
  // Ben: PRECISELY the rotunda's 32-gon (corners on r = 48 m at 5.625 + 11.25k degrees) is plain plaster
  float triAng = atan(vTriP.y, vTriP.x), triSec = 0.19634954;
  float triPh = mod(triAng + triSec * 0.5, triSec) - triSec * 0.5;
  // round 16 (Ben, mark 72 "fix"): the plaster stops on the drum's own line, the 32-gon of its inner flats (41.8 m, flats
  // centred every 11.25 degrees), straight across the four great arches and flush with every arch's jambs; it was a
  // circle of 41.9 m, which curved across the great arches' floors and left slivers in the drum arches
  float triRot = step(length(vTriP.xy) * cos(triPh), 41.82) * triSac;
  if (uPave < 0.5 || triSac > 0.5) triC = mix(mix(uPave > 0.5 ? texture2D(tC2, vTriP.xy / uTile2) : texture2D(tC, triUZ), texture2D(tC2, vTriP.xy / uTile2), triSac), texture2D(tC4, vTriP.xy / uTile4), triRot);
  #ifdef TRI_TEXT
  { // the Vulgate (Ben 2026-12-03): a pie slice a book, gaps between, the book's title large across the slice's top
    // (its inner edge: the letters' tops face the centre); body lines counter-clockwise from due west
    float rr = length(vTriP.xy);
    float th = mod(atan(vTriP.y, vTriP.x) - 3.14159265, 6.28318531);
    float lf = (rr - uFT.x) / uFT.y, li = floor(lf);
    float rl = uFT.x + (li + 0.5) * uFT.y;
    float s = th * rl / uFT.z;
    vec2 cg = vec2(s, lf * uFT2.w);
    vec2 gdx = dFdx(cg) / vec2(uFT2.y, uFT2.z), gdy = dFdy(cg) / vec2(uFT2.y, uFT2.z);
    float sbig = th * uHead.w / uHead.z, vbig = (rr - uFT.x) / (uHead.x * uFT.y);
    vec2 hdx = dFdx(vec2(sbig, vbig / 0.78)) / vec2(uFT2.y, uFT2.z), hdy = dFdy(vec2(sbig, vbig / 0.78)) / vec2(uFT2.y, uFT2.z);
    float ink = 0.0;
    if (triRot > 0.5 && li >= 0.0 && li < uFT.w) {
      if (li < uHead.x) {
        float bk = floor(texture2D(tSlice, vec2(th / 6.28318531, 0.5)).r * 255.0 + 0.5);
        if (bk > 0.5) {
          vec4 inf = texelFetch(tInfo, ivec2(int(bk) - 1, 0), 0);
          float sb = (th - inf.x) * uHead.w / uHead.z;
          float nc = (inf.y - inf.x) * uHead.w / uHead.z;
          float ci = floor(sb) - floor((nc - inf.z) * 0.5);
          float gv = (vbig - 0.5) / 0.78 + 0.5;
          if (ci >= 0.0 && ci < inf.z && gv > 0.0 && gv < 1.0) {
            float g = floor(texelFetch(tTitle, ivec2(int(ci), int(bk) - 1), 0).r * 255.0 + 0.5);
            if (g > 0.5) ink = textureGrad(tAtlas, (vec2(mod(g, uFT2.y), floor(g / uFT2.y)) + vec2(fract(sb), gv)) / vec2(uFT2.y, uFT2.z), hdx, hdy).r;
          }
        }
      } else if (floor(s) < uFT2.x) {
        float g = floor(texelFetch(tGrid, ivec2(int(floor(s)), int(li)), 0).r * 255.0 + 0.5);
        float gv = (fract(lf) - 0.5) * uFT2.w + 0.5;
        if (g > 0.5 && gv > 0.0 && gv < 1.0)
          ink = textureGrad(tAtlas, (vec2(mod(g, uFT2.y), floor(g / uFT2.y)) + vec2(fract(s), gv)) / vec2(uFT2.y, uFT2.z), gdx, gdy).r;
      }
    }
    triC.rgb = mix(triC.rgb, vec3(0.17, 0.13, 0.10), ink * 0.94);
  }
  #endif
  triSac = max(triSac - triRot, 0.0);
  #endif
  #ifdef TRI_PAINT
  // Ben 2026-12-03: the high vaults of all four arms ("four high vaults, same"), painted down to the springing ledge at
  // +59.0 m: the webs and the wall faces between the ribs, facing into the vessel, from the rotunda's edge (48 m from the
  // axis) out to each arm's end; vault surfaces only (vault_web), never the walls or the arches and ribs laid over it.
  // Each arm's vessel is 24 m wide: the box is 14.5 m either side of its axis [meas: vault faces reach 14.45 m]
  { float pa = max(abs(vTriP.x), abs(vTriP.y)), pc = min(abs(vTriP.x), abs(vTriP.y));
    triSac = step(48.0, pa) * step(pa, 175.0) * step(59.0, vTriP.z) * step(vTriP.z, 80.0) * step(pc, 14.5);
    // round 22: the apse's half-dome (radius 11 m round x = 144) stays plain stone, no painted texture either
    triSac *= 1.0 - step(143.9, vTriP.x) * step(length(vec2(vTriP.x - 144.0, vTriP.y)), 11.5); }
  if (triSac > 0.5) {   // one projection, the dominant one (blending three doubled the stars on curved webs)
    vec2 pu = triB.x >= max(triB.y, triB.z) ? vTriP.yz : (triB.y >= triB.z ? vTriP.xz : vTriP.xy);
    triC = texture2D(tC3, pu / uTile3);
    // Ben: "real gilt, stars too": the stars' gold (and only the gold: not the red-brown outline or the red boss) is
    // metal leaf, told from the painted colours by hue (linear: gold has blue/red < 0.4 and green/red > 0.45)
    float br = triC.b / max(triC.r, 1e-3), gr = triC.g / max(triC.r, 1e-3);
    triGilt = smoothstep(0.5, 0.36, br) * smoothstep(0.33, 0.45, gr) * step(0.12, triC.r);
    triGold = giltColour(smoothstep(0.2, 0.55, triC.g));
    triLeaf = pu / GILT_LEAF; }
  #endif
  float triCeil = 0.0; vec3 triTilt = vec3(0.0), triCN = vec3(0.0);
  #ifdef TRI_CEIL
  { vec3 cc; float cg; vec2 cl; triCeil = ceilPaint(vTriP, triW, cc, cg, cl, triTilt, triCN);   // the atrium's painted ceiling
    if (triCeil > 0.5) { triC.rgb = cc; triGilt = cg; triGold = giltColour(1.0); triLeaf = cl / GILT_LEAF; } }
  #endif
  #if defined(TRI_PAINT) && !defined(TRI_NOVAULT)
  // round 21 (Ben: "add the star pattern to more of the roof ... and to the lower side roofs"): the arms' vault webs,
  // painted exactly (ceil_paint.js VAULT_GLSL): the high vaults, the inner and middle aisles, the galleries
  { vec3 vc_; float vg_; vec2 vl_; triCeil = vaultPaint(vTriP, triW, vc_, vg_, vl_, triTilt, triCN, 0.0);
    if (triCeil > 0.5) { triC.rgb = vc_; triGilt = vg_; triGold = giltColour(1.0); triLeaf = vl_ / GILT_LEAF; } }
  #endif
  #if defined(TRI_CEIL) && !defined(TRI_NOVAULT)
  // round 21: the four great arches' soffits (dressed "arch" faces: church.py cuts the arch through the drum with the
  // nave's own profile) carry the high vaults' pattern through the drum to the rotunda; called outside any branch,
  // since it takes derivatives
  { vec3 vc_, vt_, vn_; float vg_; vec2 vl_; float ga_ = vaultPaint(vTriP, triW, vc_, vg_, vl_, vt_, vn_, 1.0);
    if (ga_ > 0.5 && triCeil < 0.5) { triCeil = 1.0; triC.rgb = vc_; triGilt = vg_; triGold = giltColour(1.0); triLeaf = vl_ / GILT_LEAF; triTilt = vt_; triCN = vn_; } }
  #endif

  diffuseColor.rgb *= triC.rgb;
  diffuseColor.rgb = mix(diffuseColor.rgb, triGold, triGilt);
  float triRoll = 0.0, triRollS = 0.0; vec2 triD = vec2(0.0);
  #ifdef TRI_ROLLS
  { float lh = length(triW.xy);                       // standing rolls 0.75 m apart, running down the slope
    if (lh > 0.12) { triD = triW.xy / lh; float s = dot(vTriP.xy, vec2(-triD.y, triD.x)) / 0.75; triRollS = fract(s + 0.5) - 0.5;
      triRoll = 1.0 - smoothstep(0.025, 0.055, abs(triRollS) * 0.75);
      // round 18 (mark 81): the rolls fade out where a roll is under about a pixel wide (their moire
      // drew curved bands across every roof seen from afar)
      triRoll *= 1.0 - smoothstep(0.025, 0.07, fwidth(s));
      diffuseColor.rgb *= 1.0 + 0.22 * triRoll; } }
  #endif`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = mix(uRough.x, uRough.y, triC.a);\n if (triCeil > 0.5) roughnessFactor = 0.82;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n if (triGilt > 0.0) { vec4 lf = giltLeaf(triLeaf); roughnessFactor = mix(roughnessFactor, lf.w, triGilt); metalnessFactor = mix(metalnessFactor, 1.0, triGilt); }')
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n vec3 triISp = reflectedLight.indirectSpecular;')
      // gilt keeps its whole reflection of the surroundings (matte stone keeps a little: setupLit scales it after this line)
      .replace('#include <aomap_fragment>', '#include <aomap_fragment>\n reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, triISp * GILT_ENV, triGilt);')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  {
    vec3 wn = triW * faceDirection;
    vec3 wN = wn;
    #ifdef TRI_N
    vec3 tnX = texture2D(tN, triUX).xyz * 2.0 - 1.0; tnX.xy *= uNStr;
    vec3 tnY = texture2D(tN, triUY).xyz * 2.0 - 1.0; tnY.xy *= uNStr;
    vec3 tnZ = texture2D(tN, triUZ).xyz * 2.0 - 1.0; tnZ.xy *= uNStr;
    vec3 nX = vec3(abs(tnX.z) * wn.x, tnX.x + wn.y, tnX.y + wn.z);
    vec3 nY = vec3(tnY.x + wn.x, abs(tnY.z) * wn.y, tnY.y + wn.z);
    vec3 nZ = vec3(tnZ.x + wn.x, tnZ.y + wn.y, abs(tnZ.z) * wn.z);
    wN = normalize(nX * triB.x + nY * triB.y + nZ * triB.z);
    #ifdef TRI_PAINT
    if (triSac > 0.5) wN = wn;
    #endif
    #ifdef TRI_FLOOR
    if (triSac > 0.5) { vec3 tn2 = texture2D(tN2, vTriP.xy / uTile2).xyz * 2.0 - 1.0; tn2.xy *= uNStr;
      wN = normalize(vec3(tn2.x + wn.x, tn2.y + wn.y, abs(tn2.z) * wn.z)); }
    #endif
    #endif
    if (triCeil > 0.5) wN = normalize(triCN + triTilt);   // painted plaster is smooth and flat on each face; raised gilt leans
    if (triGilt > 0.0) {   // each leaf of gold lies a little askew, so the gilding glitters leaf by leaf as you move
      vec3 ta = normalize(cross(wn, abs(wn.z) < 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0))), tb = cross(wn, ta);
      vec4 lf = giltLeaf(triLeaf);
      wN = normalize(mix(wN, normalize(wn + (ta * lf.x + tb * lf.y) * GILT_TILT), triGilt)); }
    #ifdef TRI_ROLLS
    if (triRoll > 0.0) wN = normalize(wN + vec3(-triD.y, triD.x, 0.0) * sign(triRollS) * triRoll * 0.8);
    #endif
    normal = normalize((viewMatrix * vec4(wN, 0.0)).xyz);
  }`);
  };
  return m;
}
