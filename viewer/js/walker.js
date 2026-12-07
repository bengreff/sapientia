// The walker (round 7): a body 0.5 m wide and 1.8 m tall, eye at 1.7 m, that collides with walls and glass, falls
// under gravity and steps up to 0.22 m, so stairs climb. Collision runs against the BVHs of the shell's chunks and the
// closed door leaves (doors.js).
//
// The body is a vertical capsule whose bottom floats STEP above the feet, so risers up to STEP pass under it; walls
// push it sideways only. The feet then follow the highest floor found by rays cast down inside the footprint.
import * as THREE from 'three';

export const BODY = { radius: 0.25, height: 1.8, eye: 1.7, step: 0.22, walk: 1.5, run: 5.0, gravity: 9.81, jump: 4.2 };

const _box = new THREE.Box3(), _seg = new THREE.Line3(), _tri = new THREE.Vector3(), _cap = new THREE.Vector3(), _dir = new THREE.Vector3();
const _ray = new THREE.Ray(), _down = new THREE.Vector3(0, 0, -1);

export class Walker {
  constructor(shell, doors) {
    this.shell = shell; this.doors = doors;
    this.feet = new THREE.Vector3(); this.vz = 0; this.grounded = false; this.active = false;
    this.lastGround = null;
  }

  // place the feet on the floor under p (searching down from a little above p)
  // (when nothing is found, for example before the tiles there have loaded, the feet stay at p and wait)
  place(p, { search = 400 } = {}) {
    const g = this.groundAt(p, search, 0.6);
    this.feet.copy(p); this.vz = 0;
    if (g !== null) { this.feet.z = g; this.grounded = true; } else this.grounded = false;
    return g !== null;
  }

  chunksAround(p, r, up = 2.2, down = 2) {
    _box.min.set(p.x - r, p.y - r, p.z - down); _box.max.set(p.x + r, p.y + r, p.z + up);
    return this.shell.near(_box);
  }

  // highest walkable surface under p within [p.z - depth, p.z + above]
  groundAt(p, depth, above = BODY.step + 0.05) {
    const chunks = this.chunksAround(p, BODY.radius + 0.1, above + 0.1, depth);
    let best = null;
    const r = BODY.radius * 0.7;
    const offs = [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]];
    for (const [ox, oy] of offs) {
      _ray.origin.set(p.x + ox, p.y + oy, p.z + above); _ray.direction.copy(_down);
      for (const ch of chunks) {
        const bvh = this.shell.bvh(ch);
        const h = bvh.raycastFirst(_ray, THREE.DoubleSide);
        if (!h || h.distance > above + depth) continue;
        if (h.face && h.face.normal && Math.abs(h.face.normal.z) < 0.35) continue;  // too steep to stand on
        const z = h.point.z;
        if (best === null || z > best) best = z;
      }
    }
    return best;
  }

  // push the capsule out of the shell and the closed leaves; horizontal pushes only
  collide(p) {
    const R = BODY.radius;
    const z0 = p.z + BODY.step + R, z1 = p.z + BODY.height - R;
    for (let iter = 0; iter < 3; iter++) {
      _seg.start.set(p.x, p.y, z0); _seg.end.set(p.x, p.y, Math.max(z0, z1));
      _box.makeEmpty(); _box.expandByPoint(_seg.start); _box.expandByPoint(_seg.end); _box.expandByScalar(R);
      let moved = false;
      for (const ch of this.shell.near(_box)) {
        const bvh = this.shell.bvh(ch);
        bvh.shapecast({
          intersectsBounds: b => b.intersectsBox(_box),
          intersectsTriangle: tri => {
            const d = tri.closestPointToSegment(_seg, _tri, _cap);
            if (d < R) {
              _dir.subVectors(_cap, _tri); _dir.z = 0;
              const l = _dir.length();
              if (l < 1e-6) { // segment touches the triangle: push along the face normal in plan
                tri.getNormal(_dir); _dir.z = 0; if (_dir.lengthSq() < 1e-6) return false; _dir.normalize();
                // floor or ceiling triangles never push sideways
              } else _dir.divideScalar(l);
              const n = tri.getNormal(_tri);
              if (Math.abs(n.z) > 0.7) return false;
              const depth = R - d;
              _seg.start.addScaledVector(_dir, depth); _seg.end.addScaledVector(_dir, depth);
              _box.translate(_dir.clone().multiplyScalar(depth));
              moved = true;
            }
            return false;
          },
        });
      }
      if (this.doors) moved = this.doors.collide(_seg, R) || moved;
      p.x = _seg.start.x; p.y = _seg.start.y;
      if (!moved) break;
    }
  }

  // advance by a wished horizontal velocity (m/s) for dt seconds
  update(dt, wish, jump = false) {
    // nothing built around you yet (tiles still loading): hold still rather than fall
    if (!this.grounded) {
      _box.min.set(this.feet.x - 2, this.feet.y - 2, this.feet.z - 60); _box.max.set(this.feet.x + 2, this.feet.y + 2, this.feet.z + 3);
      if (!this.shell.near(_box).length) { this.vz = 0; return; }
    }
    const steps = Math.max(1, Math.ceil(wish.length() * dt / 0.12));
    const h = dt / steps;
    for (let s = 0; s < steps; s++) {
      const p = this.feet;
      p.x += wish.x * h; p.y += wish.y * h;
      this.collide(p);
      const g = this.groundAt(p, this.grounded ? 0.45 : Math.max(0.5, -this.vz * h + 0.3));
      if (this.grounded && g !== null && this.vz <= 0) {
        // on the ground: follow it up a step (eased) or down a step
        p.z = g > p.z ? p.z + Math.min(g - p.z, Math.max(0.02, (g - p.z) * Math.min(1, h * 25))) : g;
        if (jump) { this.vz = BODY.jump; this.grounded = false; }
      } else {
        this.vz -= BODY.gravity * h;
        p.z += this.vz * h;
        if (g !== null && p.z <= g) { p.z = g; this.vz = 0; this.grounded = true; }
        else this.grounded = false;
        if (this.vz > 0) { // head against a ceiling
          const up = this.ceilingAbove(p);
          if (up !== null && up < p.z + BODY.height) { this.vz = 0; }
        }
      }
      if (p.z < -400) { p.z = -400; this.vz = 0; }
    }
  }

  ceilingAbove(p) {
    _ray.origin.set(p.x, p.y, p.z + 1.0); _ray.direction.set(0, 0, 1);
    let best = null;
    for (const ch of this.chunksAround(p, BODY.radius, 3, 0)) {
      const h = this.shell.bvh(ch).raycastFirst(_ray, THREE.DoubleSide);
      if (h && (best === null || h.point.z < best)) best = h.point.z;
    }
    return best;
  }
}
