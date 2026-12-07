// Slots (round 12, the detail agent): every place an ornament or asset will go, from build/shell/slots.json (shell/slots.py).
// Each slot is drawn as a small box in its kind's colour (its envelope: size [w, d, h] in its own frame of facing and up),
// with a short line along its facing; the 100 nearest within 70 m carry a label (kind and id), hidden behind stone. Key B toggles; ?slots=1 shows at load.
// A slot that failed the build's check (envelope in stone, or not held) is drawn red.
import * as THREE from 'three';

const COL = { statue: 0xf2f2ff, gargoyle: 0x7fd36b, finial: 0xffc640, pinnacle: 0xff8a3d, boss: 0xff5fd2, corbel_head: 0x5fc8ff,
  bell: 0xc8a050, lamp: 0xfff27a, furnishing: 0xa0703c, font: 0x46b4ff };
const BAD = 0xff2020;
const P = (x, y, z) => new THREE.Vector3(x, z, -y);       // project axes (z up) to the viewer's (y up), as in the tiles

export class Slots {
  constructor(base = '../build/shell/') { this.base = base; this.group = new THREE.Group(); this.group.name = 'slots'; this.group.visible = false;
    this.labels = []; this.texCache = new Map(); this.list = []; this.timer = null; this.onChange = null; }

  async init() {
    const d = await fetch(this.base + 'slots.json', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null);
    if (!d || !d.slots?.length) return false;
    this.info = d.summary; this.list = d.slots;
    const pos = [], col = [], c = new THREE.Color();
    for (const s of d.slots) {
      const f = new THREE.Vector3(...s.facing), u = new THREE.Vector3(...s.up);
      const a = new THREE.Vector3().crossVectors(u, f); if (a.lengthSq() < 1e-6) a.set(1, 0, 0); a.normalize();
      const fd = new THREE.Vector3().crossVectors(a, u).normalize();
      const [w, dd, h] = s.size;
      const off = s.mount === 'wall' ? dd / 2 : 0, up0 = s.mount === 'hang' ? -h : 0;
      const o = new THREE.Vector3(...s.pos).addScaledVector(fd, off).addScaledVector(u, up0);
      const corner = (i, j, k) => o.clone().addScaledVector(a, (i - 0.5) * w).addScaledVector(fd, (j - 0.5) * dd).addScaledVector(u, k * h);
      const E = [[0,0,0,1,0,0],[0,1,0,1,1,0],[0,0,1,1,0,1],[0,1,1,1,1,1],[0,0,0,0,1,0],[1,0,0,1,1,0],[0,0,1,0,1,1],[1,0,1,1,1,1],
        [0,0,0,0,0,1],[1,0,0,1,0,1],[0,1,0,0,1,1],[1,1,0,1,1,1]];
      c.setHex((s.clear === false || s.held === false) ? BAD : (COL[s.kind] ?? 0xffffff));
      for (const e of E) { for (const q of [corner(e[0], e[1], e[2]), corner(e[3], e[4], e[5])]) { const v = P(q.x, q.y, q.z); pos.push(v.x, v.y, v.z); col.push(c.r, c.g, c.b); } }
      // the facing: a short line out of the box's front, at half height
      const m = o.clone().addScaledVector(fd, dd / 2).addScaledVector(u, h / 2), m2 = m.clone().addScaledVector(fd, Math.max(0.4, dd));
      for (const q of [m, m2]) { const v = P(q.x, q.y, q.z); pos.push(v.x, v.y, v.z); col.push(c.r, c.g, c.b); }
      s._c = P(o.x + u.x * h, o.y + u.y * h, o.z + u.z * h);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, depthTest: true, transparent: true, opacity: 0.95 }));
    lines.frustumCulled = false; lines.renderOrder = 10;
    this.group.add(lines);
    for (let i = 0; i < 100; i++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ depthTest: true, transparent: true }));
      sp.visible = false; sp.renderOrder = 11; this.labels.push(sp); this.group.add(sp);
    }
    return true;
  }

  tex(text, hex) {
    const k = text + hex; if (this.texCache.has(k)) return this.texCache.get(k);
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 48;
    const x = cv.getContext('2d'); x.fillStyle = 'rgba(0,0,0,0.55)'; x.fillRect(0, 0, 256, 48);
    x.font = '26px sans-serif'; x.fillStyle = '#' + hex.toString(16).padStart(6, '0'); x.fillText(text, 8, 33);
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; this.texCache.set(k, t); return t;
  }

  // the labels follow the camera: the nearest slots get them
  update(camera) {
    if (!this.group.visible || !this.list.length) return;
    const cp = camera.position;
    const near = this.list.map((s, i) => [s._c.distanceToSquared(cp), i]).filter(q => q[0] < 70 * 70).sort((a, b) => a[0] - b[0]).slice(0, this.labels.length);
    this.labels.forEach((sp, j) => {
      const q = near[j]; if (!q) { sp.visible = false; return; }
      const s = this.list[q[1]], d = Math.sqrt(q[0]);
      sp.material.map = this.tex(s.id, (s.clear === false || s.held === false) ? BAD : (COL[s.kind] ?? 0xffffff)); sp.material.needsUpdate = true;
      sp.position.copy(s._c).y += 0.3; const k = Math.max(0.35, d * 0.028); sp.scale.set(k * 5.3, k, 1); sp.visible = true;
    });
  }

  get visible() { return this.group.visible; }
  set visible(v) {
    this.group.visible = v;
    clearInterval(this.timer); this.timer = null;
    if (v && this.camera) { this.update(this.camera); this.timer = setInterval(() => { this.update(this.camera); this.onChange?.(); }, 500); }
  }
}
