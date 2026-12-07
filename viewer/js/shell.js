// The shell (docs/CONTRACT.md section 12): index.json, tiles (glb), doors, windows, rooms, spawn, checks.
// Tiles load nearest first. Their triangles are merged ACROSS tiles into cells of CELL metres: one mesh per material
// and draw class per cell (split when over CHUNK_TRIS), built as soon as every tile touching the cell has arrived.
// That keeps draw calls to a few hundred for the whole building, lets frustum culling (camera and each shadow
// cascade) work per chunk, and gives small elements (steps, parapets, columns, pinnacles) a draw distance. Every
// chunk keeps, per triangle, the glTF node it came from, so a click can name the element. Collision BVHs are built
// per chunk, near you first.
import * as THREE from 'three';
import { purposeOf, applyTriplanar } from './textures.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { computeBoundsTree, disposeBoundsTree, acceleratedRaycast } from 'three-mesh-bvh';
import { setupLit } from './look.js';
import { LAYER_SHADOW } from './occlusion.js';
import { Batch } from './batch.js';

THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

const _cq = +new URLSearchParams(location.search).get('cell');
const CELL = _cq ? [_cq, _cq, _cq] : [32, 32, 32];      // merge cells, metres (round 13: 32 m, small enough for occlusion culling; was 96 x 96 x 64)
const CHUNK_TRIS = 150000;      // larger merged groups split (octree) so a collision tree builds in a blink
const MIN_CELL = 4;
// draw distance by element (metres); the rest are always drawn
// level of detail (round 13): each chunk also gets simplified copies (lod_worker.js) at these errors, metres; the
// coarsest one whose error shows smaller than LOD_PX pixels is drawn
const LOD_ERR = [0.02, 0.06, 0.18, 0.5, 1.5];
const LOD_PX = +(new URLSearchParams(location.search).get('lodpx') || 1.0);
const LOD_MIN_TRIS = 400;
export const DRAW_DIST = { stair: 3000, small: 900 };   // round 8: stairs drawn from any distance (the west stair vanished past 160 m)   // draw classes: stair (stairs, ramps), small (parapets, columns, pinnacles), main
const Y_UP = new THREE.Matrix4().makeRotationX(Math.PI / 2);  // glTF (X, Y, Z) = project (x, z, -y)

// how each material slug looks in phase 1: one warm limestone, lead roofs, clear slightly tinted glass
const SLUG = {
  stone: { color: 0xd9ccb0, roughness: 0.88 },
  lead: { color: 0x6d737b, roughness: 0.55, metalness: 0.25 },
  glass_clear: { color: 0xdfeee8, roughness: 0.04, transparent: true, opacity: 0.16 },
  turf: { color: 0x5f7d45, roughness: 0.95 },
  soil: { color: 0x6e5a44, roughness: 0.97 },
  water: { color: 0x2f5560, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.82 },
  oak: { color: 0x6b4a2c, roughness: 0.7 },
  iron_wrought: { color: 0x2b2b2d, roughness: 0.5, metalness: 0.6 },
  planting_leaf: { color: 0x4f6f3a, roughness: 0.9 },
  // round 12: metals (the Corona, finials) and enamel, with the sky's full reflection
  bronze_gilded: { color: 0xd4a94f, roughness: 0.28, metalness: 1 },
  gold_polished: { color: 0xffd27a, roughness: 0.07, metalness: 1 },
  copper_red: { color: 0xc4603f, roughness: 0.32, metalness: 1 },
  silver: { color: 0xe2e5e9, roughness: 0.2, metalness: 1 },
  bronze_dark: { color: 0x5c4630, roughness: 0.42, metalness: 1 },
  enamel_bluegreen: { color: 0x1f7a73, roughness: 0.16, metalness: 0 },
};
const METAL = new Set(['bronze_gilded', 'gold_polished', 'copper_red', 'silver', 'bronze_dark', 'enamel_bluegreen', 'iron_wrought']);
const GLASS = new Set(['glass_clear', 'glass_potmetal', 'glass_grisaille', 'glass_clear_yellow', 'rock_crystal']);
const NOWALK = new Set(['water']);   // you fall through these to what is below (glass and everything else blocks)

// round 13: the shell's pieces are already in world space, so its batched materials skip the per-instance matrix; the
// matrix and index textures then compile away, which keeps the floor material (tiles, text, four shadow maps, sky
// light) within the GPU's 16 texture units. BATCH_XFORM brings the matrices back (the stress test's moved copies).
const STATIC_BATCH = `#ifdef USE_BATCHING
#ifdef BATCH_XFORM
  mat4 batchingMatrix = getBatchingMatrix( getIndirectIndex( gl_DrawID ) );
#else
  mat4 batchingMatrix = mat4( 1.0 );
#endif
#endif`;
export function staticBatching(m) {
  const prev = m.onBeforeCompile, k0 = m.customProgramCacheKey;
  m.onBeforeCompile = (sh, r) => { prev?.(sh, r); sh.vertexShader = sh.vertexShader.replace('#include <batching_vertex>', STATIC_BATCH); };
  m.customProgramCacheKey = () => k0.call(m) + 'sb';
  return m;
}

export function makeMaterials() {
  const cache = new Map();
  return (slug, pid) => {
    const key = SLUG[slug] ? slug : GLASS.has(slug) ? 'glass_clear' : slug.startsWith('limestone') || !SLUG[slug] ? 'stone' : slug;
    const ck = pid ? key + '#' + pid : key;
    if (cache.has(ck)) return cache.get(ck);
    const p = SLUG[key] || SLUG.stone;
    const m = new THREE.MeshStandardMaterial({ color: p.color, roughness: p.roughness, metalness: p.metalness || 0,
      transparent: !!p.transparent, opacity: p.opacity ?? 1, depthWrite: !p.transparent, side: THREE.FrontSide });
    if (GLASS.has(key) || key === 'glass_clear') { m.side = THREE.DoubleSide; m.envMapIntensity = 1.6; }
    m.name = key;
    if (pid) applyTriplanar(m, pid);   // textures (round 12): world-space photo textures, see textures.js
    setupLit(m, { cut: !p.transparent, spec: GLASS.has(key) || key === 'glass_clear' || key === 'water' || METAL.has(key) ? 1 : key === 'lead' ? 0.5 : 0.15 });
    if (pid) { const k0 = m.customProgramCacheKey; m.customProgramCacheKey = () => k0() + 'tri' + pid; }
    staticBatching(m);
    cache.set(ck, m);
    return m;
  };
}

export class Shell {
  constructor(app, base) {
    this.app = app; this.base = base.endsWith('/') ? base : base + '/';
    this.group = new THREE.Group(); this.group.name = 'shell';
    this.chunks = []; this.tiles = []; this.loaded = 0; this.loadedTris = 0; this.totalTris = 0;
    this.material = makeMaterials();
    this.tintMaterial = new Map();
    this.loader = new GLTFLoader();
    this.listeners = [];
    this.bvhQueue = []; this.nodes = []; this.drawnTris = 0;
    this.textured = false;   // set by app.js once textures.js has loaded the photo textures (round 12)
    this.batches = new Map(); this.tintMode = false;   // round 13: one BatchedMesh per material draws every chunk of it
    this.lodOn = new URLSearchParams(location.search).get('lod') !== '0';
    this.lodQueue = []; this.lodBusy = new Map(); this.lodWorkers = []; this.lodDone = 0; this.lodTris = 0; this.pxPerM = 800;
  }

  async json(name, fallback = null) {
    try { const r = await fetch(this.base + name, { cache: 'no-store' }); if (!r.ok) return fallback; return await r.json(); }
    catch (e) { return fallback; }
  }

  async init() {
    this.index = await this.json('index.json');
    if (!this.index) return false;
    const [doors, windows, rooms, spawn, checks] = await Promise.all(['doors.json', 'windows.json', 'rooms.json', 'spawn.json', 'checks.json'].map(n => this.json(n)));
    this.doors = Array.isArray(doors) ? doors : doors?.doors || [];
    this.windows = Array.isArray(windows) ? windows : windows?.windows || [];
    this.rooms = normaliseRooms(rooms);
    this.spawn = normaliseSpawn(spawn);
    this.checks = Array.isArray(checks) ? checks : checks?.checks || [];
    this.tiles = (this.index.tiles || []).map((t, i) => ({ ...t, i, state: 'wait', box: t.bbox ? new THREE.Box3(new THREE.Vector3(...t.bbox[0]), new THREE.Vector3(...t.bbox[1])) : null }));
    this.totalTris = this.tiles.reduce((a, t) => a + (t.tris || 0), 0);
    this.planCells();
    return true;
  }

  // load tiles nearest to `focus()` first, `parallel` at a time; calls onTile after each
  async loadAll(focus, { parallel = 2, onTile } = {}) {
    const next = () => {
      const p = focus();
      let best = null, bd = Infinity;
      for (const t of this.tiles) {
        if (t.state !== 'wait') continue;
        const d = t.box ? t.box.distanceToPoint(p) : 1e6 + t.i;
        if (d < bd) { bd = d; best = t; }
      }
      return best;
    };
    const worker = async () => {
      for (let t = next(); t; t = next()) {
        t.state = 'loading';
        try { await this.loadTile(t); t.state = 'done'; }
        catch (e) { console.error('tile', t.file, e); t.state = 'failed'; t.error = e.message; }
        this.tileDone(t);
        this.loaded++; onTile?.(t);
      }
    };
    await Promise.all(Array.from({ length: parallel }, worker));
  }

  async loadTile(t) {
    const gltf = await this.loader.loadAsync(this.base + t.file);
    gltf.scene.updateMatrixWorld(true);
    const bySlug = new Map();
    gltf.scene.traverse(o => {
      if (!o.isMesh) return;
      const ex = Object.keys(o.userData || {}).length ? o.userData : o.parent?.userData || {};
      const ni = this.nodes.length; this.nodes.push({ name: o.name || o.parent?.name, element: ex.element || 'wall', spaces: ex.spaces || [], tile: t.file });
      const slug = (o.material?.name || ex.material || 'limestone_cream').replace(/\.\d+$/, '');
      const g = o.geometry;
      const m = new THREE.Matrix4().multiplyMatrices(Y_UP, o.matrixWorld);
      if (t.offset) m.premultiply(new THREE.Matrix4().makeTranslation(...t.offset));   // test fixtures reuse tiles
      const pos = g.attributes.position.clone().applyMatrix4(m);
      let nrm = g.attributes.normal ? g.attributes.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(m)) : null;
      const idx = g.index ? g.index.array : null;
      if (!nrm) { const tmp = new THREE.BufferGeometry(); tmp.setAttribute('position', pos); if (idx) tmp.setIndex(new THREE.BufferAttribute(idx, 1)); tmp.computeVertexNormals(); nrm = tmp.attributes.normal; }
      const pid = this.textured ? purposeOf(slug, ex.element || 'wall', t) : null;
      const bk = pid ? slug + '#' + pid : slug;
      (bySlug.get(bk) || bySlug.set(bk, []).get(bk)).push({ pos: pos.array, nrm: nrm.array, idx, ni, cls: drawClass(ex.element) });
      g.dispose();
    });
    t.tris = 0;
    for (const [slug, parts] of bySlug) this.bucketize(t, slug, parts);
    this.loadedTris += t.tris;
  }

  // a tile is finished (loaded or failed): cells that no longer wait for any tile are built
  tileDone(t) {
    for (const key of t.cells || []) {
      const c = this.cells.get(key); if (!c) continue;
      if (--c.pending <= 0 && !c.built) this.buildCell(key, c);
    }
    if (!t.box) for (const [key, c] of this.cells) if (--c.pending <= 0 && !c.built) this.buildCell(key, c);
    this.app.look?.invalidateShadows();
    for (const f of this.listeners) f(t);
  }

  cellOf(x, y, z) { return `${Math.floor(x / CELL[0])},${Math.floor(y / CELL[1])},${Math.floor(z / CELL[2])}`; }
  cellsOverlapping(box) {
    const out = [];
    for (let i = Math.floor(box.min.x / CELL[0]); i <= Math.floor(box.max.x / CELL[0]); i++)
      for (let j = Math.floor(box.min.y / CELL[1]); j <= Math.floor(box.max.y / CELL[1]); j++)
        for (let k = Math.floor(box.min.z / CELL[2]); k <= Math.floor(box.max.z / CELL[2]); k++) out.push(`${i},${j},${k}`);
    return out;
  }
  planCells() {
    this.cells = new Map();
    const noBox = this.tiles.filter(t => !t.box).length;
    for (const t of this.tiles) {
      if (!t.box) continue;
      t.cells = this.cellsOverlapping(t.box.clone().expandByScalar(0.01));
      for (const key of t.cells) { let c = this.cells.get(key); if (!c) this.cells.set(key, c = { pending: noBox, groups: new Map(), built: false }); c.pending++; }
    }
  }

  // sort one tile's triangles of one material into the cells' groups (by draw class), copying what they use
  bucketize(t, slug, parts) {
    for (const P of parts) {
      const nt = P.idx ? P.idx.length / 3 : P.pos.length / 9;
      const lists = new Map();
      for (let i = 0; i < nt; i++) {
        let sx = 0, sy = 0, sz = 0;
        for (let c = 0; c < 3; c++) { const v = P.idx ? P.idx[i * 3 + c] : i * 3 + c; sx += P.pos[v * 3]; sy += P.pos[v * 3 + 1]; sz += P.pos[v * 3 + 2]; }
        const key = this.cellOf(sx / 3, sy / 3, sz / 3);
        let l = lists.get(key); if (!l) lists.set(key, l = []); l.push(i);
      }
      const scratch = lists.size > 1 ? makeScratch(P.pos.length / 3) : null;
      for (const [key, list] of lists) {
        let c = this.cells.get(key);
        if (!c) { c = { pending: 0, groups: new Map(), built: false, late: true }; this.cells.set(key, c); }
        const piece = subset(P.pos, P.nrm, P.idx, null, list, P.ni, scratch);
        if (c.built) { this.emit(slug, P.cls, piece); continue; }   // a cell already built takes late triangles as their own mesh
        const gk = slug + '|' + P.cls;
        let g = c.groups.get(gk); if (!g) c.groups.set(gk, g = { slug, cls: P.cls, pieces: [], tris: 0 });
        g.pieces.push(piece); g.tris += list.length;
      }
      t.tris += nt;
    }
  }

  buildCell(key, c) {
    c.built = true;
    for (const g of c.groups.values()) {
      const merged = concat(g.pieces);
      g.pieces = null;
      this.emit(g.slug, g.cls, merged);
    }
    c.groups.clear();
  }

  // one merged group -> meshes of at most CHUNK_TRIS triangles (octree split on triangle centroids)
  emit(slug, cls, A) {
    const nt = A.idx.length / 3;
    if (nt <= CHUNK_TRIS) return this.makeChunk(slug, cls, A);
    const cx = new Float32Array(nt), cy = new Float32Array(nt), cz = new Float32Array(nt);
    const bb = new THREE.Box3();
    for (let i = 0; i < nt; i++) {
      let sx = 0, sy = 0, sz = 0;
      for (let c = 0; c < 3; c++) { const v = A.idx[i * 3 + c]; sx += A.pos[v * 3]; sy += A.pos[v * 3 + 1]; sz += A.pos[v * 3 + 2]; }
      cx[i] = sx / 3; cy[i] = sy / 3; cz[i] = sz / 3; bb.expandByPoint(new THREE.Vector3(cx[i], cy[i], cz[i]));
    }
    const scratch = makeScratch(A.pos.length / 3);
    const split = (list, lo, hi) => {
      if (list.length <= CHUNK_TRIS || hi.distanceTo(lo) < MIN_CELL) { this.makeChunk(slug, cls, subset(A.pos, A.nrm, A.idx, A.triNode, list, 0, scratch)); return; }
      const m = lo.clone().add(hi).multiplyScalar(0.5), sub = Array.from({ length: 8 }, () => []);
      for (const i of list) sub[(cx[i] >= m.x ? 1 : 0) | (cy[i] >= m.y ? 2 : 0) | (cz[i] >= m.z ? 4 : 0)].push(i);
      sub.forEach((l, q) => { if (l.length) split(l, new THREE.Vector3(q & 1 ? m.x : lo.x, q & 2 ? m.y : lo.y, q & 4 ? m.z : lo.z), new THREE.Vector3(q & 1 ? hi.x : m.x, q & 2 ? hi.y : m.y, q & 4 ? hi.z : m.z)); });
    };
    split(Array.from({ length: nt }, (_, i) => i), bb.min, bb.max);
  }

  makeChunk(slugKey, cls, A) {
    const [slug, pid] = slugKey.split('#');
    const nv = A.pos.length / 3, nt = A.idx.length / 3;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(A.pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(A.nrm, 3));
    g.setIndex(new THREE.BufferAttribute(nv < 65536 ? new Uint16Array(A.idx) : A.idx, 1));
    g.computeBoundingBox(); g.computeBoundingSphere();
    const mat = this.material(slug, pid);
    // round 13: the chunk's own mesh is not drawn (its material's batch draws it); it serves raycasts, collision and
    // the tint view
    const mesh = new THREE.Mesh(g, mat);
    mesh.matrixAutoUpdate = false; mesh.updateMatrixWorld();
    const glass = GLASS.has(slug);
    mesh.castShadow = !glass && slug !== 'water'; mesh.receiveShadow = true;
    if (glass) mesh.renderOrder = 2;
    let B = this.batches.get(mat);
    if (!B) {
      B = new Batch(mat, { name: 'shell ' + mat.name + (pid ? ' ' + pid : '') });
      B.castShadow = mesh.castShadow; B.receiveShadow = true; B.renderOrder = mesh.renderOrder; B.visible = !this.tintMode;
      B.layers.enable(LAYER_SHADOW); this.batches.set(mat, B); this.group.add(B);
    }
    const id = B.addPiece(g);
    const ch = { mesh, batch: B, id, gid: B._instanceInfo[id].geometryIndex, slug, pid, cls, triNode: A.triNode, nodes: this.nodes, glass, walk: !NOWALK.has(slug),
      dist: DRAW_DIST[cls] || Infinity, box: g.boundingBox, sphere: g.boundingSphere, tris: nt, distOK: true, occVis: true };
    mesh.userData.chunk = ch;
    ch.occ = this.app.occlusion?.add(g.boundingBox, v => { ch.occVis = v; B.cam[id] = v && ch.distOK ? 1 : 0; }, ch);
    if (this.tintMode) this.group.add(mesh);
    this.chunks.push(ch); this.drawnTris += nt;
    ch.lods = null; ch.lod = 0;
    if (this.lodOn && nt >= LOD_MIN_TRIS) { this.lodQueue.push(ch); this.lodPump(); }
    return ch;
  }

  // ------------------------------------------------ level of detail: simplified copies made by workers
  lodPump() {
    if (!this.lodWorkers.length) {
      const n = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 2));
      for (let i = 0; i < n; i++) {
        const w = new Worker(new URL('./lod_worker.js', import.meta.url), { type: 'module' });
        w.busy = 0; w.onmessage = e => { w.busy--; this.lodResult(e.data); this.lodPump(); };
        w.onerror = e => { console.warn('lod worker', e.message); w.busy = 99; };
        this.lodWorkers.push(w);
      }
    }
    while (this.lodQueue.length) {
      const w = this.lodWorkers.reduce((a, b) => (b.busy < a.busy ? b : a));
      if (w.busy >= 2) break;
      const ch = this.lodQueue.shift(), g = ch.mesh.geometry;
      const idx = g.index.array instanceof Uint32Array ? g.index.array.slice() : Uint32Array.from(g.index.array);
      const key = this.lodBusy.size + this.lodDone + 1; this.lodBusy.set(key, ch); w.busy++;
      w.postMessage({ id: key, pos: g.attributes.position.array.slice(), nrm: g.attributes.normal.array.slice(), idx, errs: LOD_ERR });
    }
  }

  lodResult({ id, lods }) {
    const ch = this.lodBusy.get(id); this.lodBusy.delete(id); this.lodDone++;
    if (!ch) return;
    const B = ch.batch, out = [{ gid: ch.gid, err: 0, tris: ch.tris }];
    for (const L of lods) {
      if (!L.idx.length) { out.push({ gid: -1, err: L.err, tris: 0 }); break; }   // nothing left at this distance
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(L.pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(L.nrm, 3));
      g.setIndex(new THREE.BufferAttribute(L.idx, 1));
      out.push({ gid: B.addGeom(g), err: L.err, tris: L.idx.length / 3 });
      this.lodTris += L.idx.length / 3;
    }
    ch.lods = out;
  }

  get lodPending() { return this.lodQueue.length + this.lodBusy.size; }
  lodIdle() { return new Promise(res => { const t = () => (this.lodPending ? setTimeout(t, 50) : res()); t(); }); }

  // the tint view draws each chunk's own mesh (its own material and vertex colours) instead of the batches
  setTintMode(on) {
    this.tintMode = on;
    for (const B of this.batches.values()) B.visible = !on;
    for (const ch of this.chunks) if (ch.batch) { if (on) this.group.add(ch.mesh); else this.group.remove(ch.mesh); }
  }

  // per frame: draw distances; returns the chunks drawn
  updateVisibility(cam, heightPx = 1000) {
    const p = cam.position;
    // pixels per metre at 1 m: a level whose error, seen from the chunk's nearest point, is under LOD_PX may be drawn
    this.pxPerM = heightPx / (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2));
    const k = LOD_PX / this.pxPerM;
    for (const ch of this.chunks) {
      const d = ch.sphere.center.distanceTo(p) - ch.sphere.radius;
      let ok = ch.dist === Infinity || d < ch.dist;
      const B = ch.batch;
      const lods = (ch.src || ch).lods;
      if (B && lods) {
        const allowed = k * Math.max(d, 0.5);
        let L = 0; while (L + 1 < lods.length && lods[L + 1].err <= allowed) L++;
        if (L !== ch.lod) {
          // a little hysteresis: go finer at once, coarser only when well past the switch
          if (L < ch.lod || lods[L].err <= allowed * 0.85) { ch.lod = L; if (lods[L].gid >= 0) B.setGeometryIdAt(ch.id, lods[L].gid); }
        }
        if (lods[ch.lod].gid < 0) ok = false;
      }
      ch.distOK = ok; ch.mesh.visible = ok;
      if (B) { B.cam[ch.id] = ok && ch.occVis ? 1 : 0; B.sh[ch.id] = ok ? 1 : 0; }
    }
  }

  // chunks whose box overlaps `box` (Box3), for collision
  near(box, { walk = true } = {}) {
    const out = [];
    for (const ch of this.chunks) if (!ch.copy && (!walk || ch.walk) && ch.box.intersectsBox(box)) out.push(ch);
    return out;
  }

  bvh(ch) {
    if (!ch.mesh.geometry.boundsTree) ch.mesh.geometry.computeBoundsTree({ indirect: true, maxLeafSize: 12 });
    return ch.mesh.geometry.boundsTree;
  }

  // build collision trees for chunks near p, within a time budget (ms) per call
  buildNear(p, radius, budget = 6) {
    const t0 = performance.now(), box = new THREE.Box3(p.clone().subScalar(radius), p.clone().addScalar(radius));
    const todo = this.chunks.filter(ch => !ch.copy && !ch.mesh.geometry.boundsTree && ch.box.intersectsBox(box))
      .sort((a, b) => a.box.distanceToPoint(p) - b.box.distanceToPoint(p));
    for (const ch of todo) { this.bvh(ch); if (performance.now() - t0 > budget) break; }
    return todo.length;
  }

  // first hit within maxDist among chunks that already have a BVH (cheap; never builds one)
  rayFirst(ray, maxDist, { build = 0 } = {}) {
    let best = null;
    for (const ch of this.chunks) {
      let bt = ch.mesh.geometry.boundsTree; if (ch.glass || ch.copy) continue;
      if (!bt && build > 0 && ray.distanceSqToPoint(ch.sphere.center) <= ch.sphere.radius ** 2 && ray.origin.distanceTo(ch.sphere.center) - ch.sphere.radius <= maxDist) { bt = this.bvh(ch); build--; }
      if (!bt) continue;
      if (ray.distanceSqToPoint(ch.sphere.center) > ch.sphere.radius * ch.sphere.radius) continue;
      if (ray.origin.distanceTo(ch.sphere.center) - ch.sphere.radius > maxDist) continue;
      const h = bt.raycastFirst(ray, THREE.DoubleSide);
      if (h && h.distance <= maxDist && (!best || h.distance < best.distance)) best = h;
    }
    return best;
  }

  // what a ray hits first: chunk, point, face normal, triangle -> node -> element
  raycast(raycaster, { includeGlass = true } = {}) {
    const cands = [];
    const ray = raycaster.ray;
    for (const ch of this.chunks) {
      if (ch.copy || !ch.mesh.visible || (!includeGlass && ch.glass)) continue;
      const d = ray.intersectsSphere(ch.sphere) ? ray.distanceToPoint(ch.sphere.center) : null;
      if (d === null) continue;
      cands.push(ch);
    }
    raycaster.firstHitOnly = true;
    let best = null;
    for (const ch of cands) {
      this.bvh(ch);
      const hits = raycaster.intersectObject(ch.mesh, false);
      for (const h of hits) {
        if (raycaster.clip && raycaster.clip(h.point)) continue;
        if (!best || h.distance < best.distance) best = { ...h, chunk: ch };
        break;
      }
    }
    raycaster.firstHitOnly = false;
    if (best) { best.node = best.chunk.nodes[best.chunk.triNode[best.faceIndex]]; }
    return best;
  }

  get done() { return this.tiles.length > 0 && this.tiles.every(t => t.state === 'done' || t.state === 'failed'); }
}

function normaliseRooms(r) {
  const out = [];
  if (!r) return out;
  const list = Array.isArray(r) ? r : Array.isArray(r.rooms) ? r.rooms : Object.entries(r.rooms || r).map(([id, v]) => ({ id, ...v }));
  for (const v of list) {
    if (!v || !v.id) continue;
    const z = v.z ?? v.floor_z ?? v.floor;
    const stand = v.stand ?? v.point ?? v.pos ?? v.stand_point;
    out.push({ id: v.id, name: v.name, kind: v.kind, floor: z, tiles: v.tiles || (v.tile ? [v.tile] : []), stand: stand && stand.length === 2 ? [stand[0], stand[1], z ?? 0] : stand, fromShell: true });
  }
  return out;
}

function normCam(c, name) {
  if (!c) return null;
  const pos = c.pos ?? c.eye ?? c.position ?? c.stand;
  if (!pos) return null;
  let look = c.look ?? c.target ?? c.look_at;
  if (!look && (c.yaw !== undefined)) {
    const y = THREE.MathUtils.degToRad(c.yaw), p = THREE.MathUtils.degToRad(c.pitch || 0);
    look = [pos[0] + Math.cos(y) * Math.cos(p) * 10, pos[1] + Math.sin(y) * Math.cos(p) * 10, pos[2] + Math.sin(p) * 10];
  }
  if (!look && c.dir) look = [pos[0] + c.dir[0] * 10, pos[1] + c.dir[1] * 10, pos[2] + (c.dir[2] || 0) * 10];
  return { name: c.name || name, group: c.group || c.kind || c.type || 'landmark', pos, look: look || [pos[0] + 10, pos[1], pos[2]],
    eye: c.eye_is_feet ? false : true, level: c.level ?? c.z };
}

function normaliseSpawn(s) {
  if (!s) return { start: null, cameras: [] };
  const start = normCam(s.start || s.spawn || s.west_gate || (s.pos ? s : null), 'West gate');
  let cams = s.cameras || s.views || [];
  if (!Array.isArray(cams)) cams = Object.entries(cams).map(([name, v]) => ({ name, ...v }));
  return { start, cameras: cams.map(c => normCam(c)).filter(Boolean) };
}

function drawClass(el) { return el === 'stair' || el === 'ramp' ? 'stair' : el === 'parapet' || el === 'column' || el === 'pinnacle' ? 'small' : 'main'; }

// the triangles `list` of an indexed (or plain) mesh, with only the vertices they use; triNode per triangle from
// `triNode` or the constant `ni`
function subset(pos, nrm, idx, triNode, list, ni = 0, scratch = null) {
  const nverts = pos.length / 3;
  const S = scratch || { stamp: new Int32Array(nverts).fill(-1), map: new Uint32Array(nverts), id: 0 };
  const id = ++S.id, stamp = S.stamp, map = S.map;
  const nt = list.length, outIdx = new Uint32Array(nt * 3), outNode = new Uint32Array(nt), vs = new Uint32Array(nt * 3);
  let nv = 0;
  for (let q = 0; q < nt; q++) {
    const i = list[q];
    for (let c = 0; c < 3; c++) {
      const v = idx ? idx[i * 3 + c] : i * 3 + c;
      if (stamp[v] !== id) { stamp[v] = id; map[v] = nv; vs[nv++] = v; }
      outIdx[q * 3 + c] = map[v];
    }
    outNode[q] = triNode ? triNode[i] : ni;
  }
  const P = new Float32Array(nv * 3), N = new Float32Array(nv * 3);
  for (let o = 0; o < nv; o++) { const v = vs[o] * 3, w = o * 3; P[w] = pos[v]; P[w + 1] = pos[v + 1]; P[w + 2] = pos[v + 2]; N[w] = nrm[v]; N[w + 1] = nrm[v + 1]; N[w + 2] = nrm[v + 2]; }
  return { pos: P, nrm: N, idx: outIdx, triNode: outNode };
}
export function makeScratch(nverts) { return { stamp: new Int32Array(nverts).fill(-1), map: new Uint32Array(nverts), id: 0 }; }

function concat(pieces) {
  let nv = 0, ni = 0; for (const p of pieces) { nv += p.pos.length / 3; ni += p.idx.length; }
  const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), idx = new Uint32Array(ni), triNode = new Uint32Array(ni / 3);
  let ov = 0, oi = 0;
  for (const p of pieces) {
    pos.set(p.pos, ov * 3); nrm.set(p.nrm, ov * 3);
    for (let k = 0; k < p.idx.length; k++) idx[oi + k] = p.idx[k] + ov;
    triNode.set(p.triNode, oi / 3);
    ov += p.pos.length / 3; oi += p.idx.length;
  }
  return { pos, nrm, idx, triNode };
}
