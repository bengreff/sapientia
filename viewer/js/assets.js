// Assets: statues, carvings, fittings and plants from the library, placed many times (round 12 groundwork; round 13,
// Ben 2026-12-04: "60fps ... when we have added thousands of statues and details each with thousands of triangles").
//
// Placements come from build/scene/assets.json (tools/asset_place.py: part, pos, yaw, uniform scale per slot), or
// from ?statues=N, a stress test that puts N library statues in the shell's slots. The parts are the library's LOD
// glbs (assets/library/, docs/CONTRACT.md 4: z up in project axes, origin at the base, front facing -y).
//
// How it stays fast with thousands of them:
// - each part's level of detail is one BatchedMesh per material (batch.js), holding one instance per placement, so a
//   part costs one draw call per level in view however many times it is placed;
// - every placement picks its own level each frame from its size on screen (no triangle edge over EDGE_PX pixels);
// - the finest level (LOD0, about 100 k triangles, 440 MB for the statues) loads only when a placement asks for it;
// - placements are grouped into OCC_CELL boxes, and each box is one occlusion test (occlusion.js): a box hidden
//   behind a wall hides every statue in it from the camera (their shadows stay);
// - a level with no placement in view is not drawn at all.
// Statues are white marble (Ben, 2026-12-02: "or I guess marble for statues"); each scan keeps its baked normal and
// occlusion maps. Key U toggles.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { setupLit } from './look.js';
import { Batch } from './batch.js';
import { LAYER_SHADOW } from './occlusion.js';

const Y_UP = new THREE.Matrix4().makeRotationX(Math.PI / 2);   // glTF (X, Y, Z) = project (x, z, -y)
const STATUE = /^(statue_|angel|relief|tomb|gargoyle|grotesque|boss|corbel|capital|finial|font|foliage_panel)/;
// a level is drawn while its triangles' edges stay under EDGE_PX pixels on screen; edge length is estimated from the
// level's triangle count, taking the surface of a figure as about its height squared
const EDGE_PX = +(new URLSearchParams(location.search).get('edgepx') || 5);
const OCC_CELL = 16;        // metres: placements in one cell share an occlusion test
const TINY_PX = +(new URLSearchParams(location.search).get('tinypx') || 2.5);   // round 15: smaller than this on screen: not drawn
// round 20 (Ben 2026-12-05: "Just make the statues into blobs"): a figure scan's coarsest level is a smooth blob
// (tools/figure_blobs.py); it is drawn only while the figure is under BLOB_PX tall on screen, the scan's LOD2 above that
const BLOB_PX = +(new URLSearchParams(location.search).get('blobpx') || 32);
const BLOB_TINT = new THREE.Color(0.80, 0.79, 0.76);   // round 20b: matches the blob to LOD2's brightness (see loadLevel)

export class Assets {
  constructor(base = '../', { occlusion = null } = {}) {
    this.base = base; this.occ = occlusion; this.group = new THREE.Group(); this.group.name = 'assets';
    this.parts = new Map(); this.places = []; this.info = null; this.loader = new GLTFLoader();
    this.stats = { placed: 0, parts: 0, drawnTris: 0, lod: [0, 0, 0, 0], lod0Loaded: 0 };
    this.pxPerM = 800; this._v = new THREE.Vector3();
  }

  // placements from build/scene/assets.json
  // round 15: `scene` (?scene=) names another assets.json (relative to the viewer page); the shell's crockets.json (the
  // instanced crocket leaves, shell/crocket.py) is added to it
  async init(progress = null, { scene = null, shellBase = null } = {}) {
    const get = u => fetch(u, { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null);
    const [idx, cr] = await Promise.all([get(scene || this.base + 'build/scene/assets.json'), shellBase ? get(shellBase + 'crockets.json') : null]);
    const placements = [...(idx?.placements || []), ...(cr?.placements || [])], parts = { ...(idx?.parts || {}), ...(cr?.parts || {}) };
    if (!placements.length) return false;
    this.info = { ...(idx || {}), crockets: cr?.placements?.length || 0 };
    await this.place(placements, parts, progress);
    return true;
  }

  // the stress test: n statues from the approved library, in the shell's slots (cycled, jittered when n is larger)
  async initStress(n, slots, progress = null, { crowd = false } = {}) {
    const [lib, dec] = await Promise.all([fetch(this.base + 'assets/library.json').then(r => r.json()), fetch(this.base + 'assets/review_decisions.json').then(r => r.json())]);
    const ok = lib.filter(r => dec.items['asset:' + r.id]?.decision === 'approve' && /^statue_|^angel/.test(r.class) && r.lods?.length >= 2);
    if (!ok.length || !slots?.length) return false;
    let seed = 12345; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const parts = {}, placements = [];
    if (crowd) {   // the worst case: a crowd on the floor of the nave and crossing, 2.5 m apart, all facing west
      const cols = Math.ceil(Math.sqrt(n * 6)), rows = Math.ceil(n / cols);
      slots = []; for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) slots.push({ id: `crowd.${r}.${c}`, pos: [-170 + c * 2.5, -((rows - 1) * 2.5) / 2 + r * 2.5, 0.02], size: [1, 1, 2.1], facing: [-1, 0, 0] });
    }
    for (let i = 0; i < n; i++) {
      const s = slots[i % slots.length], r = ok[Math.floor(rnd() * ok.length)];
      const lap = Math.floor(i / slots.length), j = lap ? 1.4 * lap : 0, a = rnd() * 6.283;
      const h = THREE.MathUtils.clamp((s.size?.[2] || 2) * 0.9, 0.9, 3.0);
      const f = s.facing || [0, -1, 0];
      placements.push({ part: r.id, pos: [s.pos[0] + Math.cos(a) * j, s.pos[1] + Math.sin(a) * j, s.pos[2]], yaw: Math.atan2(f[0], -f[1]) * 180 / Math.PI,
        scale: h / Math.max(0.05, r.bbox_m[2]), slot: s.id, kind: 'statue' });
      parts[r.id] = { lods: r.lods.map(l => l.file), cls: r.class, bbox_m: r.bbox_m, attach: r.attach, tris: r.lods.map(l => l.tris) };
    }
    this.info = { stress: n, parts: Object.keys(parts).length };
    await this.place(placements, parts, progress);
    return true;
  }

  async place(placements, partsInfo, progress) {
    const by = new Map();
    for (const p of placements) (by.get(p.part) || by.set(p.part, []).get(p.part)).push(p);
    let done = 0;
    await Promise.all([...by].map(async ([id, list]) => {
      const rec = partsInfo[id]; if (!rec) return;
      const P = { id, rec, list, levels: rec.lods.map(() => null), tris: rec.tris || rec.lods.map(() => 0), loading: new Set(), statue: STATUE.test(rec.cls || ''), blob: !!rec.blob };
      P.mats = list.map(p => new THREE.Matrix4().compose(new THREE.Vector3(...p.pos),
        p.q ? new THREE.Quaternion(...p.q) : new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(p.yaw || 0)),
        new THREE.Vector3(p.scale, p.scale, p.scale)));    // round 15: a full rotation (q, project axes) for crockets on their arrises
      P.height = list.map(p => Math.max(0.3, (rec.bbox_m?.[2] || 1) * p.scale));
      P.lod = new Int8Array(list.length).fill(-1);
      P.edge = P.tris.map(t => Math.sqrt(1 / (0.43 * Math.max(t || 1, 1))));   // triangle edge per metre of height
      // every level but the finest now; the finest when a placement comes close enough to want it
      await Promise.all(rec.lods.map((f, L) => (L === 0 && rec.lods.length > 1 ? null : this.loadLevel(P, L))));
      // round 17: a part without triangle counts (an assets.json written before round 17) took every level's edge as
      // 1.5 m per metre, so anything over 3 px on screen was drawn at its finest level: the counts of the loaded levels
      // are taken from their meshes, and an unloaded finer level is taken as four times the next coarser one
      if (!(rec.tris || []).some(t => t > 0)) {
        for (let L = P.levels.length - 1; L >= 0; L--) {
          const lev = P.levels[L];
          P.tris[L] = lev && lev.tris ? lev.tris : (P.tris[L + 1] || 250) * 4;
          if (lev) lev.tris = P.tris[L];
        }
        P.edge = P.tris.map(t => Math.sqrt(1 / (0.43 * Math.max(t || 1, 1))));
      }
      this.parts.set(id, P);
      for (let i = 0; i < list.length; i++) this.places.push({ P, i, pos: new THREE.Vector3(...list[i].pos), vis: true });
      progress?.(++done / by.size, `${done} of ${by.size} parts`);
    }));
    this.groupForOcclusion();
    this.stats.placed = this.places.length; this.stats.parts = this.parts.size;
  }

  // one level of a part: its meshes merged per material into batches with an instance per placement
  async loadLevel(P, L) {
    if (P.levels[L] || P.loading.has(L)) return;
    P.loading.add(L);
    const g = await this.loader.loadAsync(this.base + P.rec.lods[L]).catch(() => null);
    P.loading.delete(L);
    if (!g) { P.levels[L] = { failed: true, batches: [] }; return; }
    g.scene.updateMatrixWorld(true);
    const byMat = new Map();
    g.scene.traverse(o => {
      if (!o.isMesh) return;
      const geo = floatGeo(o.geometry).applyMatrix4(new THREE.Matrix4().multiplyMatrices(Y_UP, o.matrixWorld));
      if (!geo.attributes.normal) geo.computeVertexNormals();
      if (!geo.index) geo.setIndex([...Array(geo.attributes.position.count).keys()]);
      const key = o.material.name || 'm';
      (byMat.get(key) || byMat.set(key, { mat: o.material, geos: [] }).get(key)).geos.push(geo);
    });
    const batches = [];
    for (const [key, { mat, geos }] of byMat) {
      const m = mat.clone();
      if (P.statue && /^limestone|^marble|^stone|^m$/i.test(key)) { m.color.setRGB(0.90, 0.88, 0.84); m.roughness = 0.45; m.name = 'marble_white'; }
      // round 20b: the blob has no baked AO or normal map, so in the same white it drew about 11% brighter than the LOD2
      // it replaces at BLOB_PX (mean RGB 194/192/185 against 175/173/164 [meas], build/frames/r20_blob_switch_sheet.png),
      // a pop as a figure crosses BLOB_PX: the blob's colour is darkened to match
      if (P.blob && L === P.rec.lods.length - 1 && m.name === 'marble_white') m.color.multiply(BLOB_TINT);
      setupLit(m, { cut: true, spec: 0.3 });
      // one geometry for the level (its meshes of this material together), one instance per placement
      const merged = geos.length === 1 ? geos[0] : mergeGeos(geos);
      if (!merged) continue;
      const B = new Batch(m, { name: `${P.id} lod${L} ${key}`, instances: P.list.length + 1, verts: merged.attributes.position.count + 1, indices: merged.index.count + 1 });
      const gid = B.addGeom(merged);
      for (let i = 0; i < P.list.length; i++) { const id = B.addInstanceOf(gid, P.mats[i], 0); B.cam[id] = 0; B.sh[id] = 0; }
      B.castShadow = true; B.receiveShadow = true; B.layers.enable(LAYER_SHADOW); B.visible = false;
      this.group.add(B); batches.push(B);
    }
    P.levels[L] = { batches, tris: P.tris[L] || batches.reduce((t, B) => t + (B._geometryInfo[0]?.indexCount || 0) / 3, 0) };
    if (L === 0) this.stats.lod0Loaded++;
    this._dirty = true;
    this.onLevel?.(P, L);
  }

  // placements grouped by cell, one occlusion test per group
  groupForOcclusion() {
    if (!this.occ) return;
    const cells = new Map();
    for (const pl of this.places) {
      const k = `${Math.floor(pl.pos.x / OCC_CELL)},${Math.floor(pl.pos.y / OCC_CELL)},${Math.floor(pl.pos.z / OCC_CELL)}`;
      let c = cells.get(k); if (!c) cells.set(k, c = { box: new THREE.Box3(), list: [], vis: true });
      const h = pl.P.height[pl.i], w = Math.max(h * 0.6, 0.5);
      c.box.expandByPoint(this._v.set(pl.pos.x - w, pl.pos.y - w, pl.pos.z - 0.1)); c.box.expandByPoint(this._v.set(pl.pos.x + w, pl.pos.y + w, pl.pos.z + h));
      c.list.push(pl); pl.cell = c;
    }
    for (const c of cells.values()) c.item = this.occ.add(c.box, v => { if (c.vis !== v) { c.vis = v; this._dirty = true; } }, c);
    this.cells = cells;
  }

  // every frame: each placement's level from its size on screen, and what is drawn
  update(camera, dt, heightPx = 1000) {
    if (!this.group.visible || !this.places.length) return;
    // round 17: nothing to redo while the camera stands still, no occlusion result changed and no level arrived (the
    // pass over 52,579 placements costs about 1 ms a frame [meas])
    const cp = camera.position, key = `${cp.x},${cp.y},${cp.z},${camera.fov},${heightPx}`;
    if (!this._dirty && key === this._key) return;
    this._dirty = false; this._key = key;
    this.pxPerM = heightPx / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    const c = camera.position, k = this.pxPerM, st = this.stats; st.lod.fill(0); st.drawnTris = 0;
    const want0 = new Set();
    for (const P of this.parts.values()) P.any = P.levels.map(() => [0, 0]);
    for (const pl of this.places) {
      const P = pl.P, i = pl.i, n = P.levels.length;
      const d = Math.max(0.3, pl.pos.distanceTo(c) - P.height[i] * 0.5);
      const pxPerM = P.height[i] * k / d;   // screen pixels per metre of the statue's height... times its height
      let L = n - 1; while (L > 0 && P.edge[L] * pxPerM > EDGE_PX) L--;
      if (P.blob && L === n - 1 && n > 1 && pxPerM > BLOB_PX) L = n - 2;
      if (L === 0 && !P.levels[0]) { want0.add(P); L = 1; }
      while (L < n - 1 && (!P.levels[L] || P.levels[L].failed)) L++;
      const prev = P.lod[i];
      if (prev !== L) {
        if (prev >= 0 && P.levels[prev]) for (const B of P.levels[prev].batches) { B.cam[i] = 0; B.sh[i] = 0; }
        P.lod[i] = L;
      }
      const lev = P.levels[L]; if (!lev) continue;
      // round 15: a placement under TINY_PX tall on screen (most of the crockets from afar) is not drawn, nor its shadow
      const tiny = pxPerM < TINY_PX;
      const cam = !tiny && (pl.cell ? pl.cell.vis : true);
      for (const B of lev.batches) { B.cam[i] = cam ? 1 : 0; B.sh[i] = tiny ? 0 : 1; }
      P.any[L][0] += cam ? 1 : 0; P.any[L][1]++;
      if (cam) { st.lod[L]++; st.drawnTris += lev.tris; }
    }
    // a level with nothing to draw is not drawn
    for (const P of this.parts.values()) P.levels.forEach((lev, L) => { if (lev) for (const B of lev.batches) B.visible = P.any[L][1] > 0; });
    for (const P of want0) this.loadLevel(P, 0);
  }

  set visible(v) { this.group.visible = v; }
  get visible() { return this.group.visible; }
}

// round 23: position, normal and uv as plain float attributes. The site bundle's levels are quantized
// (KHR_mesh_quantization, tools/glb_quantize.py: 16-bit positions with the dequantizing scale in the node's matrix,
// 8-bit normals, 16-bit uvs, some interleaved); getX/Y/Z undo the normalization, and applyMatrix4 and mergeGeos need
// floats. The repo's own float levels pass through as before.
function floatGeo(src) {
  const g = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'uv']) {
    const a = src.attributes[k]; if (!a) continue;
    if (!a.isInterleavedBufferAttribute && a.array instanceof Float32Array && !a.normalized) { g.setAttribute(k, a.clone()); continue; }
    const n = a.count, s = a.itemSize, f = new Float32Array(n * s);
    for (let i = 0; i < n; i++) { f[i * s] = a.getX(i); if (s > 1) f[i * s + 1] = a.getY(i); if (s > 2) f[i * s + 2] = a.getZ(i); }
    g.setAttribute(k, new THREE.BufferAttribute(f, s));
  }
  if (src.index) g.setIndex(src.index.clone());
  return g;
}

function mergeGeos(geos) {
  let nv = 0, ni = 0; for (const g of geos) { nv += g.attributes.position.count; ni += g.index.count; }
  const hasUv = geos.every(g => g.attributes.uv);
  const P = new Float32Array(nv * 3), N = new Float32Array(nv * 3), U = hasUv ? new Float32Array(nv * 2) : null, I = new Uint32Array(ni);
  let ov = 0, oi = 0;
  for (const g of geos) {
    const n = g.attributes.position.count;
    P.set(g.attributes.position.array.subarray(0, n * 3), ov * 3); N.set(g.attributes.normal.array.subarray(0, n * 3), ov * 3);
    if (U) U.set(g.attributes.uv.array.subarray(0, n * 2), ov * 2);
    const ix = g.index.array; for (let k = 0; k < ix.length; k++) I[oi + k] = ix[k] + ov;
    ov += n; oi += ix.length;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(P, 3)); out.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  if (U) out.setAttribute('uv', new THREE.BufferAttribute(U, 2));
  out.setIndex(new THREE.BufferAttribute(I, 1));
  return out;
}
