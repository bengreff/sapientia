// The checks layer: build/shell/checks.json as markers (fails red, warnings amber), seen through walls, with a list
// grouped by check that you can click to go and look.
import * as THREE from 'three';

function dotTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  g.beginPath(); g.arc(32, 32, 26, 0, Math.PI * 2); g.fillStyle = '#fff'; g.fill();
  g.lineWidth = 7; g.strokeStyle = 'rgba(0,0,0,0.85)'; g.stroke();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class Checks {
  constructor(list = [], { onPick } = {}) {
    this.list = list.filter(c => Array.isArray(c.pos) && c.pos.length >= 3);
    this.onPick = onPick;
    this.group = new THREE.Group(); this.group.name = 'checks'; this.group.visible = false;
    const tex = dotTexture();
    for (const [sev, col, size] of [['warn', 0xffb020, 11], ['fail', 0xff2a2a, 15]]) {
      const pts = this.list.filter(c => (c.severity || 'fail') === sev);
      if (!pts.length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pts.flatMap(c => c.pos.slice(0, 3)), 3));
      const m = new THREE.PointsMaterial({ color: col, size, sizeAttenuation: false, map: tex, transparent: true, depthTest: false, depthWrite: false, alphaTest: 0.3 });
      m.toneMapped = false;
      const p = new THREE.Points(g, m); p.renderOrder = 20; p.frustumCulled = false; p.name = 'checks ' + sev;
      this.group.add(p);
    }
  }
  setVisible(on) { this.group.visible = on; }
  update() {}
  fillList(box, countEl) {
    const fails = this.list.filter(c => (c.severity || 'fail') === 'fail'), warns = this.list.length - fails.length;
    countEl.textContent = this.list.length ? `${fails.length} fail${fails.length === 1 ? '' : 's'}, ${warns} warn` : '(none)';
    box.innerHTML = '';
    const by = new Map();
    for (const c of this.list) { const k = c.check || 'check'; (by.get(k) || by.set(k, []).get(k)).push(c); }
    for (const [k, items] of [...by].sort((a, b) => b[1].length - a[1].length)) {
      const d = document.createElement('details');
      const nf = items.filter(c => (c.severity || 'fail') === 'fail').length;
      d.innerHTML = `<summary>${k} <span>${nf} fail, ${items.length - nf} warn</span></summary>`;
      for (const c of items.slice(0, 400)) {
        const row = document.createElement('div'); row.className = (c.severity || 'fail');
        row.textContent = `${c.space || ''}  ${c.msg || ''}`;
        row.onclick = () => this.onPick?.(c);
        d.appendChild(row);
      }
      if (items.length > 400) { const more = document.createElement('div'); more.textContent = `... ${items.length - 400} more`; d.appendChild(more); }
      box.appendChild(d);
    }
  }
}
