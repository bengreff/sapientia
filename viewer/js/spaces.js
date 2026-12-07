// Spaces of the 3D plan (build/plan/spaces.json) indexed for "which space is this point in?": used for the label of
// a clicked surface, the tint by kind, and the plan inset. Rooms of the shell (rooms.json) are merged in by id.
import * as THREE from 'three';

export const KIND_COL = { room: 0xd9b26f, alcove: 0xc78f5a, walkway: 0x6fb0d9, stair: 0xd96f6f, ramp: 0xd98f6f, bridge: 0x7fd9c0,
  terrace: 0x9fcf6f, garden: 0x5fae4f, tunnel: 0x9a7fd9, shaft: 0xb0b0b0, water: 0x3d7fd9, channel: 0x3d7fd9, door: 0xf0f0f0,
  vessel: 0xe6dcc6, chapel: 0xc9a0d9, hall: 0xe0c070, feature: 0xf09060 };
export function kindColor(kind) {
  if (KIND_COL[kind] !== undefined) return new THREE.Color(KIND_COL[kind]);
  let h = 0; for (const ch of String(kind)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return new THREE.Color().setHSL((h % 360) / 360, 0.45, 0.6);
}

const CELL = 8;

export class SpaceIndex {
  constructor(list = []) {
    this.list = []; this.byId = new Map(); this.grid = new Map();
    for (const s of list) this.add(s);
  }
  add(s) {
    if (!s || !s.id) return;
    const old = this.byId.get(s.id);
    if (old) { Object.assign(old, Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined))); return; }
    this.byId.set(s.id, s); this.list.push(s);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    if (s.poly?.length >= 3) {
      for (const [x, y] of s.poly) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      s._area = Math.abs(polyArea(s.poly));
      s._vol = s._area * Math.max(0.5, (s.z1 ?? 0) - (s.z0 ?? 0));
    } else if (s.path?.length >= 2) {
      const w = (s.width || 2) / 2;
      for (const [x, y] of s.path) { x0 = Math.min(x0, x - w); x1 = Math.max(x1, x + w); y0 = Math.min(y0, y - w); y1 = Math.max(y1, y + w); }
      let L = 0; for (let i = 1; i < s.path.length; i++) L += Math.hypot(s.path[i][0] - s.path[i - 1][0], s.path[i][1] - s.path[i - 1][1]);
      s._vol = L * (s.width || 2) * (s.height || 3);
      const zs = s.path.map(p => p[2] ?? 0); s.z0 ??= Math.min(...zs); s.z1 ??= Math.max(...zs) + (s.height || 3);
    } else return;
    s._bb = [x0, y0, x1, y1];
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++)
      for (let j = Math.floor(y0 / CELL); j <= Math.floor(y1 / CELL); j++) {
        const k = i * 100003 + j; let c = this.grid.get(k); if (!c) this.grid.set(k, c = []); c.push(s);
      }
  }
  // the smallest space containing p (project axes); `hint` = ids to prefer (for example a node's extras.spaces)
  at(p, hint = null) {
    const c = this.grid.get(Math.floor(p.x / CELL) * 100003 + Math.floor(p.y / CELL));
    if (!c) return null;
    let best = null, bestScore = Infinity;
    for (const s of c) {
      if (!contains(s, p)) continue;
      const score = (s._vol || 1) * (hint && hint.includes(s.id) ? 0.01 : 1) * (s.kind === 'door' ? 100 : 1);
      if (score < bestScore) { bestScore = score; best = s; }
    }
    return best;
  }
  // spaces whose height range holds z (for the inset)
  atLevel(z, box) {
    const out = [];
    for (const s of this.list) {
      if (!s._bb || !s.poly) continue;
      if (z < (s.z0 ?? 0) - 0.3 || z > (s.z1 ?? 0)) continue;
      if (box && (s._bb[2] < box[0] || s._bb[0] > box[2] || s._bb[3] < box[1] || s._bb[1] > box[3])) continue;
      out.push(s);
    }
    return out;
  }
  search(q, limit = 60) {
    q = q.trim().toLowerCase(); if (!q) return [];
    const words = q.split(/\s+/);
    const hits = [];
    for (const s of this.list) {
      const hay = (s.id + ' ' + (s.name || '') + ' ' + (s.kind || '') + ' ' + (s.type || '')).toLowerCase();
      if (!words.every(w => hay.includes(w))) continue;
      const score = (s.id.toLowerCase() === q ? 0 : hay.startsWith(q) ? 1 : 2) + (s.stand ? 0 : 0.5);
      hits.push([score, s]);
      if (hits.length > 4000) break;
    }
    hits.sort((a, b) => a[0] - b[0] || a[1].id.localeCompare(b[1].id));
    return hits.slice(0, limit).map(h => h[1]);
  }
  // a place to stand in a space and a point to look at
  standPoint(s) {
    if (s.stand) return new THREE.Vector3(...s.stand);
    if (s.poly) {
      const c = centroid(s.poly);
      return new THREE.Vector3(c[0], c[1], s.floor ?? s.z0 ?? 0);
    }
    if (s.path) { const p = s.path[Math.floor(s.path.length / 2)]; return new THREE.Vector3(p[0], p[1], p[2] ?? s.z0 ?? 0); }
    return null;
  }
}

function polyArea(P) { let a = 0; for (let i = 0; i < P.length; i++) { const [x0, y0] = P[i], [x1, y1] = P[(i + 1) % P.length]; a += x0 * y1 - x1 * y0; } return a / 2; }
function centroid(P) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < P.length; i++) { const [x0, y0] = P[i], [x1, y1] = P[(i + 1) % P.length]; const f = x0 * y1 - x1 * y0; a += f; cx += (x0 + x1) * f; cy += (y0 + y1) * f; }
  if (Math.abs(a) < 1e-9) return P[0];
  return [cx / (3 * a), cy / (3 * a)];
}
export function pointInPoly(x, y, P) {
  let inside = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const [xi, yi] = P[i], [xj, yj] = P[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function contains(s, p) {
  const b = s._bb; if (!b || p.x < b[0] || p.x > b[2] || p.y < b[1] || p.y > b[3]) return false;
  if (s.poly) return p.z >= (s.z0 ?? -1e9) - 0.05 && p.z <= (s.z1 ?? 1e9) + 0.05 && pointInPoly(p.x, p.y, s.poly);
  // path spaces: within width/2 of the line in plan, between the path's z there and z + height
  const w = (s.width || 2) / 2, H = s.height || 3;
  for (let i = 1; i < s.path.length; i++) {
    const a = s.path[i - 1], c = s.path[i], dx = c[0] - a[0], dy = c[1] - a[1], L2 = dx * dx + dy * dy;
    const t = L2 > 0 ? Math.max(0, Math.min(1, ((p.x - a[0]) * dx + (p.y - a[1]) * dy) / L2)) : 0;
    const qx = a[0] + t * dx, qy = a[1] + t * dy;
    if (Math.hypot(p.x - qx, p.y - qy) > w) continue;
    const z = (a[2] ?? 0) + t * ((c[2] ?? 0) - (a[2] ?? 0));
    if (p.z >= z - 0.3 && p.z <= z + H) return true;
  }
  return false;
}
