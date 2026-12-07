// PLAN MODE (contract section 7): build/plan/blockout.glb + spaces.json, massing as a ghost, height clip, labels.
// Until build/plan/ exists it shows build/massing.json as solids so the tools can be tested.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as BGU from 'three/addons/utils/BufferGeometryUtils.js';

const MASS_COL = { plain: 0x6f7a5a, rock: 0x5b5650, terrace: 0x8d8576, garden: 0x5d7a45, paving: 0xb8ad98, stair: 0xa79c86,
  water: 0x3d6f9e, stone: 0xc9bfa8, stone_hi: 0xe2d9c3, lead: 0x6c7178, spire: 0x9aa0a6, tower: 0xeae4d6 };
const KIND_COL = { room: 0xd9b26f, alcove: 0xc78f5a, walkway: 0x6fb0d9, stair: 0xd96f6f, ramp: 0xd98f6f, bridge: 0x7fd9c0,
  terrace: 0x9fcf6f, garden: 0x5fae4f, tunnel: 0x9a7fd9, shaft: 0xb0b0b0, water: 0x3d7fd9, channel: 0x3d7fd9, door: 0xf0f0f0 };

export function hashColor(s) { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return new THREE.Color().setHSL((h % 360) / 360, 0.45, 0.6); }

// one massing record -> BufferGeometry in model axes (z up)
export function massingGeometry(m) {
  const P = m.p.map(([x, y]) => new THREE.Vector2(x, y));
  if (THREE.ShapeUtils.isClockWise(P)) P.reverse();
  const h = m.z1 - m.z0;
  if (m.apex) { // pyramid to a point
    const tris = THREE.ShapeUtils.triangulateShape(P, []);
    const pos = [];
    for (const t of tris) for (const i of [t[0], t[2], t[1]]) pos.push(P[i].x, P[i].y, m.z0);
    for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; pos.push(a.x, a.y, m.z0, b.x, b.y, m.z0, ...m.apex); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); return g;
  }
  if (m.ridge) { // gable roof over a box
    const xs = P.map(p => p.x), ys = P.map(p => p.y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const v = m.ridge === 'x'
      ? [[x0, y0, m.z0], [x1, y0, m.z0], [x1, y1, m.z0], [x0, y1, m.z0], [x0, (y0 + y1) / 2, m.z1], [x1, (y0 + y1) / 2, m.z1]]
      : [[x0, y0, m.z0], [x1, y0, m.z0], [x1, y1, m.z0], [x0, y1, m.z0], [(x0 + x1) / 2, y0, m.z1], [(x0 + x1) / 2, y1, m.z1]];
    const f = m.ridge === 'x' ? [[0, 2, 1], [0, 3, 2], [0, 1, 5], [0, 5, 4], [2, 3, 4], [2, 4, 5], [1, 2, 5], [3, 0, 4]]
      : [[0, 2, 1], [0, 3, 2], [1, 2, 5], [1, 5, 4], [3, 0, 4], [3, 4, 5], [0, 1, 4], [2, 3, 5]];
    const pos = []; for (const t of f) for (const i of t) pos.push(...v[i]);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); return g;
  }
  const g = new THREE.ExtrudeGeometry(new THREE.Shape(P), { depth: h, bevelEnabled: false });
  g.translate(0, 0, m.z0);
  if (m.ramp) { // sloping top along one axis
    const r = m.ramp, pos = g.attributes.position, ax = r.axis === 'x' ? 0 : 1;
    const vals = P.map(p => ax === 0 ? p.x : p.y), lo = Math.min(...vals), hi = Math.max(...vals);
    for (let i = 0; i < pos.count; i++) if (Math.abs(pos.getZ(i) - m.z1) < 1e-3) {
      const t = ((ax === 0 ? pos.getX(i) : pos.getY(i)) - lo) / (hi - lo);
      pos.setZ(i, r.z_at_min + t * (r.z_at_max - r.z_at_min));
    }
    g.computeVertexNormals();
  }
  return g;
}

// all massing solids merged per colour key; each merged mesh keeps the record list for picking via face ranges
export function buildMassing(list, { ghost }) {
  const group = new THREE.Group(); group.name = 'massing';
  const byKey = {};
  list.forEach((m, i) => { (byKey[m.c] ||= []).push(i); });
  for (const [key, idx] of Object.entries(byKey)) {
    const geos = [], ranges = []; let tri = 0;
    for (const i of idx) {
      let g = massingGeometry(list[i]); if (g.index) g = g.toNonIndexed();
      g.deleteAttribute('uv'); const n = g.attributes.position.count / 3;
      ranges.push([tri, tri + n, i]); tri += n; geos.push(g);
    }
    const geo = BGU.mergeGeometries(geos);
    const mat = ghost
      ? new THREE.MeshLambertMaterial({ color: MASS_COL[key] ?? 0xcccccc, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide })
      : new THREE.MeshLambertMaterial({ color: MASS_COL[key] ?? 0xcccccc, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geo, mat); mesh.name = 'massing:' + key;
    mesh.userData.pick = faceIndex => { const r = ranges.find(r => faceIndex >= r[0] && faceIndex < r[1]); if (!r) return null;
      const m = list[r[2]]; return { name: m.n, element: 'massing solid', colour_key: m.c, z0: m.z0, z1: m.z1, source: 'build/massing.json' }; };
    if (ghost) { mesh.renderOrder = 10; mesh.userData.noPick = true; }
    group.add(mesh);
  }
  return group;
}

export async function loadPlan(C) {
  const out = { group: new THREE.Group(), spaces: [], byId: new Map(), hasPlan: false, ghost: null, solid: null };
  out.group.name = 'plan';
  const massing = await (await fetch('../build/massing.json')).json();
  let spaces = null;
  try { const r = await fetch('../build/plan/spaces.json'); if (r.ok) spaces = await r.json(); } catch (e) { /* none yet */ }
  let gltf = null;
  try { const r = await fetch('../build/plan/blockout.glb', { method: 'HEAD' }); if (r.ok) gltf = await new GLTFLoader().loadAsync('../build/plan/blockout.glb'); } catch (e) { console.warn('blockout', e); }
  out.ghost = buildMassing(massing, { ghost: true }); out.group.add(out.ghost);
  if (spaces) { out.spaces = spaces.spaces || []; for (const s of out.spaces) out.byId.set(s.id, s); }
  if (gltf) {
    out.hasPlan = true;
    // merge the blockout per kind (thousands of nodes -> a few draw calls); picking maps faces back to records
    const yup = new THREE.Group(); yup.rotation.x = Math.PI / 2; yup.add(gltf.scene); yup.updateMatrixWorld(true);
    const byKind = new Map();
    gltf.scene.traverse(o => {
      if (!o.isMesh) return;
      const id = o.userData?.id || o.name || o.parent?.name;
      const rec = out.byId.get(o.name) || out.byId.get(o.parent?.name) || o.userData || {};
      const kind = rec.kind || o.userData.kind || o.parent?.userData?.kind || 'other';
      let g = o.geometry.clone().applyMatrix4(o.matrixWorld); if (g.index) g = g.toNonIndexed();
      for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
      if (!g.attributes.normal) g.computeVertexNormals();
      const e = byKind.get(kind) || byKind.set(kind, { geos: [], ranges: [], tri: 0 }).get(kind);
      const n = g.attributes.position.count / 3;
      e.ranges.push([e.tri, e.tri + n, o.name, rec]); e.tri += n; e.geos.push(g);
    });
    for (const [kind, e] of byKind) {
      const col = KIND_COL[kind] ?? hashColor(kind).getHex();
      const mesh = new THREE.Mesh(BGU.mergeGeometries(e.geos), new THREE.MeshLambertMaterial({ color: col, side: THREE.DoubleSide }));
      mesh.name = 'plan:' + kind;
      mesh.userData.pick = face => { const r = e.ranges.find(r => face >= r[0] && face < r[1]); if (!r) return null;
        return { ...(out.byId.get(r[2]) || r[3] || {}), node: r[2] }; };
      out.group.add(mesh);
    }
  } else {
    out.solid = buildMassing(massing, { ghost: false }); out.group.add(out.solid);
    if (!spaces) out.spaces = massing.map((m, i) => ({ id: `${m.n}#${i}`, name: m.n, kind: m.c, z0: m.z0, z1: m.z1, poly: m.p }));
  }
  for (const s of out.spaces) if (!out.byId.has(s.id)) out.byId.set(s.id, s);
  return out;
}

// centre and size of a space record, for "go to"
export function spaceFocus(s) {
  let pts = s.poly ? s.poly.map(p => [p[0], p[1], ((s.z0 ?? 0) + (s.z1 ?? 0)) / 2]) : (s.path || []);
  if (!pts.length) return null;
  const c = [0, 0, 0]; for (const p of pts) for (let k = 0; k < 3; k++) c[k] += (p[k] ?? 0) / pts.length;
  let r = 4; for (const p of pts) r = Math.max(r, Math.hypot(p[0] - c[0], p[1] - c[1]));
  return { c, r: Math.max(r, ((s.z1 ?? 0) - (s.z0 ?? 0)) / 2) };
}
