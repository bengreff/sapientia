// Stained glass (Ben, 2026-12-02: "apply the stained glass images to every window"). Real photographs of medieval
// glass, one per light, cropped to the light and never stretched (tools/glass_place.py), packed into atlas pages by
// tools/glass_viewer.py. Each pane lies just inside the clear glass and faces the room: from inside it shows the
// picture as the photograph shows it, lit from behind (not tone mapped, so the exposure of a dark interior does not
// grey it out); from outside it is dark, as real stained glass is by day. Key J toggles it (the clear glass stays
// underneath for the walker and for layout views).
import * as THREE from 'three';

const OUTSIDE = 0.85;   // Ben 2026-12-03: stained all the way through, visible from outside too
const ALPHA = 0.25;     // the pane's own glow; the light behind it passes through multiplied by the glass colour

export class Glass {
  constructor(base = '../build/glass/viewer/') { this.base = base; this.group = new THREE.Group(); this.group.name = 'stained glass'; this.info = null; }

  async init(renderer) {
    const idx = await fetch(this.base + 'index.json', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null);
    if (!idx) return false;
    this.info = idx;
    const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const loader = new THREE.TextureLoader();
    await Promise.all(idx.pages.map(async pg => {
      const [buf, tex] = await Promise.all([
        fetch(this.base + pg.bin, { cache: 'no-store' }).then(r => r.arrayBuffer()),
        loader.loadAsync(this.base + pg.img),
      ]);
      tex.colorSpace = THREE.SRGBColorSpace; tex.flipY = false; tex.anisotropy = aniso;
      const n = pg.verts, t = pg.tris;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(buf, 0, n * 3), 3));
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(buf, n * 12, n * 2), 2));
      g.setIndex(new THREE.BufferAttribute(new Uint32Array(buf, n * 20, t * 3), 1));
      g.computeBoundingSphere();
      const m = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, toneMapped: false, transparent: true, opacity: ALPHA, depthWrite: false });
      // Ben 2026-12-03: transparent and stained all the way through. Real glass filters what is behind it, so: result =
      // glass x glow + behind x glass (sky through it from inside: coloured light; from outside: the stained colour)
      m.blending = THREE.CustomBlending; m.blendEquation = THREE.AddEquation; m.blendSrc = THREE.SrcAlphaFactor; m.blendDst = THREE.SrcColorFactor;
      m.onBeforeCompile = sh => {
        sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>',
          `#include <map_fragment>\n  diffuseColor.rgb = min(pow(diffuseColor.rgb, vec3(0.75)) * 1.15, vec3(1.0));   // light streaming through: lift the darks\n  if (!gl_FrontFacing) diffuseColor.rgb *= ${OUTSIDE.toFixed(3)};`);
      };
      const mesh = new THREE.Mesh(g, m);
      mesh.name = 'stained glass ' + pg.img; mesh.renderOrder = 3; mesh.matrixAutoUpdate = false;   // after the clear glass (2), so its sky sheen never greys the colour
      this.group.add(mesh);
    }));
    return true;
  }

  set visible(v) { this.group.visible = v; }
  get visible() { return this.group.visible; }
}
