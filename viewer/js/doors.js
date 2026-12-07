// Door leaves (CONTRACT.md section 11): drawn from build/shell/doors.json, oak, in the standard sizes; they swing open
// as you walk up and close behind you. A leaf's frame: origin at the bottom of the hinge edge, closed along +x, up +z,
// swinging toward the door's normal by up to OPEN degrees. Leaves sit at the face of the wall on the swing side when
// the record gives the wall's `depth`, else in the middle of the opening. Pairs are two half-width leaves.
// Closed (or barely open) leaves block the walker; open ones do not.
import * as THREE from 'three';
import { setupLit } from './look.js';

const THICK = { D1: 0.08, D2: 0.08, D3: 0.12, D4: 0.12, portal: 0.16 };
const OPEN = THREE.MathUtils.degToRad(92);
const TRIGGER = 2.6;           // metres from the opening (plan) at which a door starts to open
const SPEED = OPEN / 1.3;      // radians per second
const BLOCK_BELOW = THREE.MathUtils.degToRad(60);

// leaf outline in its own frame (x from the hinge edge, y up): the opening's head is a two-centred pointed arch above
// ground and a round arch below; `half` = one leaf of a pair, running from the jamb (x = 0) to the middle (x = w)
function leafShape(w, h, { half, round }) {
  const W = half ? 2 * w : w;              // the whole opening's width
  const rise = round ? W / 2 : W * Math.sqrt(3) / 2;
  const spring = Math.max(0.3, h - rise);
  const s = new THREE.Shape(); s.moveTo(0, 0); s.lineTo(w, 0);
  const N = 14, pts = [];
  // arch over the whole opening, from the left springer (x = 0) to the right (x = W)
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    let x, y;
    if (round) { const a = Math.PI * (1 - t); x = W / 2 + (W / 2) * Math.cos(a); y = spring + (W / 2) * Math.sin(a); }
    else if (t <= 0.5) { const a = (Math.PI / 3) * (t / 0.5); x = W - W * Math.cos(a); y = spring + W * Math.sin(a); }
    else { const a = (Math.PI / 3) * ((1 - t) / 0.5); x = W * Math.cos(a); y = spring + W * Math.sin(a); }
    pts.push([x, y]);
  }
  // our leaf covers x in [0, w]; walk the arch from x = w back to x = 0
  const inLeaf = pts.filter(([x]) => x <= w + 1e-6);
  if (half) inLeaf.push([w, spring + (round ? W / 2 : W * Math.sqrt(3) / 2)]);
  inLeaf.sort((a, b) => b[0] - a[0]);
  s.lineTo(w, inLeaf.length ? inLeaf[0][1] : h);
  for (const [x, y] of inLeaf) s.lineTo(x, y);
  s.lineTo(0, spring);
  s.closePath();
  return s;
}

function leafGeometry(w, h, tk, opts) {
  const g = new THREE.ExtrudeGeometry(leafShape(w, h, opts), { depth: tk, bevelEnabled: false, curveSegments: 1 });
  g.translate(0, 0, -tk / 2); g.rotateX(Math.PI / 2);   // shape y -> z (up), extrusion -> -y, centred on y = 0
  g.deleteAttribute('uv');
  return g;
}

export class Doors {
  constructor(list = [], { where = null } = {}) {
    this.group = new THREE.Group(); this.group.name = 'doors';
    this.leaves = []; this.records = list;
    this.material = setupLit(new THREE.MeshStandardMaterial({ color: 0x6b4a2c, roughness: 0.72, side: THREE.DoubleSide }), { cut: false, spec: 0.3 });
    this.material.name = 'oak';
    const byKey = new Map();
    const up = new THREE.Vector3(0, 0, 1);
    for (const d of list) {
      if (d.leaf === false || !d.centre || !d.normal) continue;
      if (where && !where(d.centre)) continue;   // only where the shell has been built
      const n = new THREE.Vector3(d.normal[0], d.normal[1], 0); if (n.lengthSq() < 1e-6) continue; n.normalize();
      const c = new THREE.Vector3(...d.centre);
      const right = new THREE.Vector3().crossVectors(n, up);     // looking along n
      const tk = d.thickness || THICK[d.std] || 0.1, W = d.width || 1, H = d.height || 2.2;
      const off = d.depth ? Math.max(0, d.depth / 2 - tk / 2 - 0.03) : 0;
      const base = c.clone().addScaledVector(n, off);
      const round = c.z < -0.5;
      const pair = d.hinge === 'both' || ['D3', 'D4', 'portal'].includes(d.std) && d.hinge !== 'left' && d.hinge !== 'right';
      const specs = pair
        ? [{ H0: base.clone().addScaledVector(right, -W / 2), d0: right.clone(), w: W / 2 - 0.005, half: true },
          { H0: base.clone().addScaledVector(right, W / 2), d0: right.clone().negate(), w: W / 2 - 0.005, half: true }]
        : d.hinge === 'right'
          ? [{ H0: base.clone().addScaledVector(right, W / 2), d0: right.clone().negate(), w: W - 0.01, half: false }]
          : [{ H0: base.clone().addScaledVector(right, -W / 2), d0: right.clone(), w: W - 0.01, half: false }];
      for (const sp of specs) {
        const key = `${sp.w.toFixed(3)}|${H.toFixed(3)}|${tk}|${sp.half ? 1 : 0}|${round ? 1 : 0}`;
        let e = byKey.get(key); if (!e) byKey.set(key, e = { w: sp.w, h: H, tk, half: sp.half, round, leaves: [] });
        const leaf = { door: d, H: sp.H0, d0: sp.d0, n, w: sp.w, h: H, tk, z0: c.z, angle: 0, target: 0, key, slot: e.leaves.length, centre: c };
        e.leaves.push(leaf); this.leaves.push(leaf);
      }
    }
    this.meshes = [];
    for (const e of byKey.values()) {
      const im = new THREE.InstancedMesh(leafGeometry(e.w, e.h, e.tk, { half: e.half, round: e.round }), this.material, e.leaves.length);
      im.castShadow = true; im.receiveShadow = true; im.name = 'leaves ' + e.leaves.length;
      for (const l of e.leaves) { l.mesh = im; this.setMatrix(l); }
      im.instanceMatrix.needsUpdate = true; im.computeBoundingSphere(); im.computeBoundingBox();
      this.group.add(im); this.meshes.push(im);
    }
    // grid for nearby lookups
    this.grid = new Map();
    for (const l of this.leaves) { const k = this.cell(l.centre.x, l.centre.y); (this.grid.get(k) || this.grid.set(k, []).get(k)).push(l); }
    this.moving = new Set();
  }
  cell(x, y) { return Math.floor(x / 16) * 100003 + Math.floor(y / 16); }
  around(p, r = 16) {
    const out = [];
    for (let i = Math.floor((p.x - r) / 16); i <= Math.floor((p.x + r) / 16); i++)
      for (let j = Math.floor((p.y - r) / 16); j <= Math.floor((p.y + r) / 16); j++) { const c = this.grid.get(i * 100003 + j); if (c) out.push(...c); }
    return out;
  }
  dir(l, a = l.angle) { return l.d0.clone().multiplyScalar(Math.cos(a)).addScaledVector(l.n, Math.sin(a)); }
  setMatrix(l) {
    const X = this.dir(l), Z = new THREE.Vector3(0, 0, 1), Y = new THREE.Vector3().crossVectors(Z, X);
    const m = new THREE.Matrix4().makeBasis(X, Y, Z).setPosition(l.H);
    l.mesh.setMatrixAt(l.slot, m);
  }

  // open what is near `p` (feet or eye), close what is not; returns true if a leaf moved near p (for shadows)
  update(dt, p, { openAll = null } = {}) {
    for (const l of this.around(p, 20)) {
      const dz = p.z - l.z0;
      const near = dz > -1.5 && dz < l.h + 1.5 && distToOpening(l, p) < Math.max(TRIGGER, l.w * 0.9);
      const t = openAll === null ? (near ? OPEN : 0) : (openAll ? OPEN : 0);
      if (t !== l.target) { l.target = t; this.moving.add(l); }
    }
    let moved = false;
    for (const l of this.moving) {
      const da = l.target - l.angle, step = SPEED * dt;
      l.angle = Math.abs(da) <= step ? l.target : l.angle + Math.sign(da) * step;
      this.setMatrix(l); l.mesh.instanceMatrix.needsUpdate = true;
      if (l.angle === l.target) this.moving.delete(l);
      moved = true;
    }
    return moved;
  }

  setAll(open) { for (const l of this.leaves) { l.target = l.angle = open ? OPEN : 0; this.setMatrix(l); l.mesh.instanceMatrix.needsUpdate = true; } this.moving.clear(); }

  // push a vertical capsule (segment seg, radius R) out of leaves that are still closed enough to block
  collide(seg, R) {
    let moved = false;
    const p = seg.start;
    for (const l of this.around(p, 4)) {
      if (l.angle > BLOCK_BELOW) continue;
      if (seg.end.z < l.z0 || seg.start.z > l.z0 + l.h) continue;
      const a = l.H, X = this.dir(l), b = a.clone().addScaledVector(X, l.w);
      const ax = b.x - a.x, ay = b.y - a.y, L2 = ax * ax + ay * ay;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * ax + (p.y - a.y) * ay) / L2));
      const qx = a.x + ax * t, qy = a.y + ay * t, dx = p.x - qx, dy = p.y - qy, d = Math.hypot(dx, dy);
      const need = R + l.tk / 2;
      if (d < need) {
        let nx = dx / (d || 1), ny = dy / (d || 1);
        if (d < 1e-6) { nx = l.n.x; ny = l.n.y; }
        const push = need - d;
        seg.start.x += nx * push; seg.start.y += ny * push; seg.end.x += nx * push; seg.end.y += ny * push;
        moved = true;
      }
    }
    return moved;
  }
}

function distToOpening(l, p) {
  const c = l.door.centre, dx = p.x - c[0], dy = p.y - c[1];
  return Math.hypot(dx, dy);
}
