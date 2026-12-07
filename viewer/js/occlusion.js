// Occlusion culling (round 13, Ben 2026-12-04: "Must be 60fps not only now, but when we have added thousands of
// statues and details ... It must be very versatile").
//
// Anything drawn can register an ITEM: a world box and a show(visible) callback. Every frame each item in the view
// is tested on the GPU against the depth of what was really drawn: its box is rasterised into a small copy of the
// depth buffer (1/DS of the frame each way, each texel the FARTHEST depth of its block, so the test never hides
// something that shows) inside a hardware occlusion query. Hidden items are not drawn the next frame. Nothing is
// precomputed, so new content (statues, details, kit parts) only has to register its boxes.
//
// Query results arrive a frame or two later, so the rules keep that lag invisible:
// - an item never tested, or just come into the view, is drawn until a test says it is hidden;
// - a drawn item is hidden only after two tests in a row say so; a hidden item is shown on the first test that sees it;
// - hidden items in the view are re-tested every frame, drawn ones every RECHECK frames (staggered);
// - boxes are tested a little larger than they are (PAD), and items the camera is in or next to are always drawn;
// - items too small on screen to test reliably are always drawn;
// - after a jump of the camera (go to, teleport, fast turn) every item in the view is drawn again until re-tested.
// Shadows are not affected: an item hidden from the camera still casts its shadow (layers, see LAYER_*).
import * as THREE from 'three';

export const LAYER_CAMERA = 0;          // what the camera draws (three's default layer)
export const LAYER_SHADOW = 2;          // what the sun's shadow maps draw (every caster, hidden from the camera or not)
const DS = 4;                           // the test depth buffer is 1/DS of the frame each way
const MAX_Q = 900;                      // tests issued per frame at most
const RECHECK = 5;                      // a drawn item is re-tested every RECHECK frames
const PAD = 0.25;                       // metres added round every box
const MIN_PX = 3;                       // items smaller than this (test texels) are always drawn
const JUMP_M = 6, JUMP_DEG = 35;        // a camera move bigger than this in one frame resets every item to drawn

const VS = `#version 300 es
in vec3 p; uniform mat4 uVP; void main() { gl_Position = uVP * vec4(p, 1.0); }`;
const FS = `#version 300 es
precision mediump float; out vec4 c; void main() { c = vec4(1.0); }`;
// the farthest depth of each DS x DS block of the frame's depth
const DOWN = `
uniform sampler2D tDepth; uniform vec2 uSrc;
void main() {
  ivec2 o = ivec2(gl_FragCoord.xy) * ${DS}, lim = ivec2(uSrc) - 1;
  float m = 0.0;
  for (int j = 0; j < ${DS}; j++) for (int i = 0; i < ${DS}; i++) m = max(m, texelFetch(tDepth, min(o + ivec2(i, j), lim), 0).r);
  gl_FragDepth = m; gl_FragColor = vec4(0.0);
}`;

const S_UNKNOWN = 0, S_SHOWN = 1, S_HIDDEN = 2;

export class Occlusion {
  constructor(renderer) {
    this.r = renderer; const gl = this.gl = renderer.getContext();
    this.items = []; this.frame = 0; this.enabled = true; this.dirty = true;
    this.stats = { items: 0, inView: 0, hidden: 0, queries: 0, pending: 0 };
    this.frustum = new THREE.Frustum(); this.vp = new THREE.Matrix4();
    this.lastPos = new THREE.Vector3(1e9, 0, 0); this.lastDir = new THREE.Vector3(1, 0, 0);
    this._v = new THREE.Vector3(); this._b = new THREE.Box3();
    // the box program (raw WebGL: three has no occlusion queries)
    const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); return o; };
    this.prog = gl.createProgram();
    gl.attachShader(this.prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(this.prog, sh(gl.FRAGMENT_SHADER, FS));
    gl.bindAttribLocation(this.prog, 0, 'p'); gl.linkProgram(this.prog);
    if (!gl.getProgramParameter(this.prog, gl.LINK_STATUS)) { console.warn('occlusion: program', gl.getProgramInfoLog(this.prog)); this.enabled = false; }
    this.uVP = gl.getUniformLocation(this.prog, 'uVP');
    this.vao = gl.createVertexArray(); this.vbo = gl.createBuffer();
    this.rt = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: true, type: THREE.UnsignedByteType });
    this.down = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: DOWN,
      uniforms: { tDepth: { value: null }, uSrc: { value: new THREE.Vector2() } }, depthTest: true, depthWrite: true, depthFunc: THREE.AlwaysDepth }));
    this.down.frustumCulled = false; this.downScene = new THREE.Scene(); this.downScene.add(this.down);
    this.downCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    if (new URLSearchParams(location.search).get('occ') === '0') this.enabled = false;
  }

  // register something drawn: box (THREE.Box3, world), show(visible) is called when its state changes
  add(box, show, tag = null) {
    const it = { box, show, tag, s: S_UNKNOWN, hide1: false, q: null, pending: false, last: -1e9, drawn: true, k: this.items.length };
    this.items.push(it); this.dirty = true; return it;
  }
  remove(it) { const i = this.items.indexOf(it); if (i >= 0) { this.items.splice(i, 1); if (it.q) this.gl.deleteQuery(it.q); if (!it.drawn) it.show(true); this.dirty = true; } }

  // the boxes, 36 vertices each, in one buffer: a test is then begin, draw, end
  upload() {
    const n = this.items.length, a = new Float32Array(n * 36 * 3);
    const F = [[0, 2, 3, 0, 3, 1], [4, 5, 7, 4, 7, 6], [0, 1, 5, 0, 5, 4], [2, 6, 7, 2, 7, 3], [0, 4, 6, 0, 6, 2], [1, 3, 7, 1, 7, 5]];
    for (let i = 0; i < n; i++) {
      const b = this.items[i].box, lo = b.min, hi = b.max; this.items[i].k = i;
      const c = k => [(k & 1 ? hi.x : lo.x) + (k & 1 ? PAD : -PAD), (k & 2 ? hi.y : lo.y) + (k & 2 ? PAD : -PAD), (k & 4 ? hi.z : lo.z) + (k & 4 ? PAD : -PAD)];
      let o = i * 108;
      for (const f of F) for (const k of f) { const v = c(k); a[o++] = v[0]; a[o++] = v[1]; a[o++] = v[2]; }
    }
    const gl = this.gl;
    gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo); gl.bufferData(gl.ARRAY_BUFFER, a, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null);
    this.dirty = false;
  }

  set(it, v) { if (it.drawn !== v) { it.drawn = v; it.show(v); } }

  // before the frame is drawn: read the results that have arrived, decide what is drawn
  beforeRender(camera) {
    const gl = this.gl, st = this.stats, t0 = performance.now();
    if (!this.enabled) { if (this._wasOn) { for (const it of this.items) this.set(it, true); this._wasOn = false; } return; }
    this._wasOn = true;
    camera.updateMatrixWorld();
    this.vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.vp);
    const dir = camera.getWorldDirection(this._v);
    const jump = camera.position.distanceTo(this.lastPos) > JUMP_M || dir.angleTo(this.lastDir) > THREE.MathUtils.degToRad(JUMP_DEG);
    this.lastPos.copy(camera.position); this.lastDir.copy(dir);
    let pending = 0, hidden = 0, inView = 0;
    for (const it of this.items) {
      if (it.pending) {
        if (gl.getQueryParameter(it.q, gl.QUERY_RESULT_AVAILABLE)) {
          it.pending = false;
          const seen = gl.getQueryParameter(it.q, gl.QUERY_RESULT) > 0;
          if (seen) { it.s = S_SHOWN; it.hide1 = false; }
          else if (it.s === S_HIDDEN || it.hide1) it.s = S_HIDDEN;
          else it.hide1 = true;          // the first "hidden": wait for a second one before hiding a drawn item
        } else pending++;
      }
      it.inView = this.frustum.intersectsBox(it.box);
      if (!it.inView || jump) { it.s = S_UNKNOWN; it.hide1 = false; }
      if (it.inView) inView++;
      const v = it.s !== S_HIDDEN;
      this.set(it, v);
      if (!v) hidden++;
    }
    st.items = this.items.length; st.inView = inView; st.hidden = hidden; st.pending = pending; st.msBefore = +(performance.now() - t0).toFixed(2);
  }

  // after the scene is drawn into `target` (its depthTexture holds the frame's depth): test the boxes
  afterRender(camera, target) {
    if (!this.enabled || !target?.depthTexture || !this.items.length) return;
    const r = this.r, gl = this.gl, f = ++this.frame, t0 = performance.now();
    const W = Math.max(1, Math.floor(target.width / DS)), H = Math.max(1, Math.floor(target.height / DS));
    if (this.rt.width !== W || this.rt.height !== H) this.rt.setSize(W, H);
    if (this.dirty) this.upload();
    // what to test: hidden or untested items in the view every frame, drawn ones every RECHECK frames
    const cam = camera.position, pxPerRad = H / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    const near = camera.near + PAD + 0.3;
    const urgent = [], routine = [];
    for (const it of this.items) {
      if (!it.inView || it.pending) continue;
      const b = it.box, d = b.distanceToPoint(cam);
      if (d < near) { it.s = S_SHOWN; it.hide1 = false; continue; }                    // the camera is in it, or next to it
      // too thin on screen to be sure the box covers a texel centre: drawn without a test
      const size = Math.min(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z) + 2 * PAD;
      if (size / d * pxPerRad < MIN_PX) { it.s = S_SHOWN; it.hide1 = false; continue; }
      if (it.s !== S_SHOWN) urgent.push(it);
      else if ((f + it.k) % RECHECK === 0) routine.push(it);
    }
    const list = urgent.length >= MAX_Q ? urgent.slice(0, MAX_Q) : urgent.concat(routine.slice(0, MAX_Q - urgent.length));
    this.stats.queries = list.length;
    if (!list.length) return;
    // the far depth of each block
    const dm = this.down.material.uniforms; dm.tDepth.value = target.depthTexture; dm.uSrc.value.set(target.width, target.height);
    const prevTarget = r.getRenderTarget(), ac = r.autoClear;
    r.setRenderTarget(this.rt); r.autoClear = false; r.render(this.downScene, this.downCam); r.autoClear = ac;
    // the tests (three's state is reset afterwards)
    gl.useProgram(this.prog); gl.bindVertexArray(this.vao);
    gl.uniformMatrix4fv(this.uVP, false, this.vp.elements);
    gl.viewport(0, 0, W, H);
    gl.colorMask(false, false, false, false); gl.depthMask(false);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND); gl.disable(gl.SCISSOR_TEST);
    const Q = gl.ANY_SAMPLES_PASSED_CONSERVATIVE;
    for (const it of list) {
      if (!it.q) it.q = gl.createQuery();
      gl.beginQuery(Q, it.q); gl.drawArrays(gl.TRIANGLES, it.k * 36, 36); gl.endQuery(Q);
      it.pending = true; it.last = f;
    }
    gl.bindVertexArray(null); gl.colorMask(true, true, true, true); gl.depthMask(true);
    r.resetState();
    r.setRenderTarget(prevTarget);
    this.stats.msAfter = +(performance.now() - t0).toFixed(2);
  }
}
