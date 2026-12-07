// The look of the bare shell: a sky, the real sun (sun.js) with cascaded shadow maps that stay sharp near the camera
// anywhere in a 600 m building, image-based light from the same sky, screen-space ambient occlusion, and filmic tone
// mapping with an exposure that adapts between inside and outside.
//
// Shadows: four cascades over the view depth. The building is static, so a cascade's map is re-rendered only when the
// camera has left the slack round the sphere the map was fitted to, when the sun or the section cut changes, when
// tiles arrive, or (near cascades) while a door leaf near the camera swings. Most frames re-render no shadow map.
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { CSMShader } from 'three/addons/csm/CSMShader.js';
import { sunVector, sunLight } from './sun.js';
import { LAYER_SHADOW } from './occlusion.js';

const SPLITS = [0, 14, 50, 170, 1400];         // cascade depth ranges along the view, metres
const MAPS = [2048, 2048, 2048, 4096];          // texels per side
const SLACK = [0.25, 0.25, 0.2, 0.15];          // re-fit when the slice centre moved this fraction of the radius
const CASTER_MARGIN = 900;                      // metres of casters kept toward the sun beyond each cascade

const quadVert = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

// AO from the depth buffer (normals reconstructed from depth, so no second geometry pass). Round 13: computed at half
// resolution each way (a quarter of the pixels; it was 5 ms of a 21 ms frame [meas]) and brought back up in the
// compose pass by a depth-aware filter, so it does not bleed across edges.
const AOPASS = /* glsl */`
uniform sampler2D tDepth; uniform mat4 uProj, uProjInv; uniform vec2 uRes; uniform float uAO;
varying vec2 vUv;
vec3 vpos(vec2 uv) { float d = texture2D(tDepth, uv).r; vec4 v = uProjInv * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0); return v.xyz / v.w; }
void main() {
  // the full-resolution texel under this half-resolution pixel (sampling between texels gave the normals a grid of errors)
  vec2 uv0 = (floor(vUv * uRes) + 0.5) / uRes;
  float d = texture2D(tDepth, uv0).r;
  float ao = 1.0, zv = 6.0e4;
  if (uAO > 0.0 && d < 1.0) {
    vec3 p = vpos(uv0); zv = -p.z;
    vec3 dx1 = vpos(uv0 + vec2(1.0 / uRes.x, 0.0)) - p, dx0 = p - vpos(uv0 - vec2(1.0 / uRes.x, 0.0));
    vec3 dy1 = vpos(uv0 + vec2(0.0, 1.0 / uRes.y)) - p, dy0 = p - vpos(uv0 - vec2(0.0, 1.0 / uRes.y));
    vec3 n = normalize(cross(abs(dx1.z) < abs(dx0.z) ? dx1 : dx0, abs(dy1.z) < abs(dy0.z) ? dy1 : dy0));
    float R = clamp(-p.z * 0.08, 0.3, 4.0), occ = 0.0;
    float rpx = R * uProj[1][1] / -p.z * 0.5;
    float a0 = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) * 6.283;
    for (int i = 0; i < 12; i++) {
      float a = a0 + float(i) * 2.399, r = (float(i) + 0.5) / 12.0;
      vec2 uv = uv0 + vec2(cos(a), sin(a) * uRes.x / uRes.y) * rpx * sqrt(r);
      uv = (floor(uv * uRes) + 0.5) / uRes;
      vec3 q = vpos(uv) - p; float l = length(q);
      occ += max(dot(n, q / max(l, 1e-4)) - 0.1, 0.0) * smoothstep(R * 1.6, R * 0.3, l);
    }
    ao = clamp(1.0 - uAO * occ / 12.0 * 2.6, 0.0, 1.0);
  }
  gl_FragColor = vec4(ao, zv, 0.0, 1.0);   // the view depth it used, for the upsample
}`;

const COMPOSE = /* glsl */`
uniform sampler2D tColor, tDepth, tAO; uniform mat4 uProjInv; uniform vec2 uAORes; uniform float uAO;
varying vec2 vUv;
float vz(vec2 uv) { float d = texture2D(tDepth, uv).r; vec4 v = uProjInv * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0); return -v.z / v.w; }
void main() {
  vec3 col = texture2D(tColor, vUv).rgb;
  float ao = 1.0;
  if (uAO > 0.0 && texture2D(tDepth, vUv).r < 1.0) {
    // the four half-resolution AO texels round this pixel, each weighted by how close its depth is to this pixel's
    vec2 st = vUv * uAORes - 0.5, i0 = floor(st), f = st - i0;
    float z = vz(vUv), s = 0.0, w = 0.0;
    for (int k = 0; k < 4; k++) {
      vec2 o = vec2(float(k - (k / 2) * 2), float(k / 2));
      vec2 uv = (i0 + o + 0.5) / uAORes;
      float wb = (o.x > 0.5 ? f.x : 1.0 - f.x) * (o.y > 0.5 ? f.y : 1.0 - f.y) + 1e-3;
      vec2 a = texture2D(tAO, uv).rg;
      float wz = 1.0 / (1e-3 + abs(a.y - z) / z * 60.0);
      s += a.x * wb * wz; w += wb * wz;
    }
    ao = s / w;
  }
  col *= ao;
  if (any(isnan(col)) || any(isinf(col))) col = vec3(0.0);
  gl_FragColor = vec4(min(col, vec3(6.0e4)), 1.0);
}`;

// exposure meter: log luminance, sky pixels weighted lightly so the building, not the sky, sets the exposure
const LUM = /* glsl */`
uniform sampler2D tColor, tDepth; varying vec2 vUv;
void main() { vec3 c = texture2D(tColor, vUv).rgb; float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float w = texture2D(tDepth, vUv).r < 1.0 ? 1.0 : 0.12;
  vec2 q = vUv - 0.5; w *= 1.0 - 0.6 * dot(q, q) * 2.0;
  gl_FragColor = vec4(log(max(l, 1e-5)) * w, w, 0.0, 1.0); }`;

// shared uniforms for every material that receives cascaded shadows or shows the section cut
export const shared = {
  CSM_cascades: { value: SPLITS.slice(0, -1).map(() => new THREE.Vector2()) },
  cameraNear: { value: 0.1 },
  shadowFar: { value: SPLITS[SPLITS.length - 1] },
  uCutOn: { value: 0 },
  uCutCol: { value: new THREE.Color(0.32, 0.12, 0.10) },
};

// once, before any lit material compiles: the cascade selection replaces three's directional light loop
ShaderChunk_inject();
function ShaderChunk_inject() {
  THREE.ShaderChunk.lights_fragment_begin = CSMShader.lights_fragment_begin;
  THREE.ShaderChunk.lights_pars_begin = CSMShader.lights_pars_begin;
}

// make a lit material use the cascades and the section cut colour (back faces seen through the cut are drawn flat)
export function setupLit(material, { cut = true, spec = 0.15 } = {}) {
  material.defines = { ...(material.defines || {}), USE_CSM: 1, CSM_CASCADES: SPLITS.length - 1 };
  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (shader, r) => {
    prev?.(shader, r);
    shader.uniforms.CSM_cascades = shared.CSM_cascades;
    shader.uniforms.cameraNear = shared.cameraNear;
    shader.uniforms.shadowFar = shared.shadowFar;
    // matte stone: keep only a little of the sky's reflection (at grazing angles it turned shaded walls sky blue)
    if (spec < 1) shader.fragmentShader = shader.fragmentShader.replace('#include <aomap_fragment>', `reflectedLight.indirectSpecular *= ${spec.toFixed(3)};\n#include <aomap_fragment>`);
    if (cut) {
      shader.uniforms.uCutOn = shared.uCutOn; shader.uniforms.uCutCol = shared.uCutCol;
      shader.fragmentShader = 'uniform float uCutOn; uniform vec3 uCutCol;\n' + shader.fragmentShader.replace('#include <clipping_planes_fragment>',
        '#include <clipping_planes_fragment>\n if (uCutOn > 0.5 && !gl_FrontFacing) { gl_FragColor = vec4(uCutCol, 1.0); return; }');
    }
  };
  material.customProgramCacheKey = () => 'lit' + (cut ? 'cut' : '') + spec + material.type;
  return material;
}

function makeSky(scale) {
  const sky = new Sky(); sky.scale.setScalar(scale); sky.frustumCulled = false;
  const u = sky.material.uniforms;
  u.turbidity.value = 3.0; u.rayleigh.value = 1.2; u.mieCoefficient.value = 0.004; u.mieDirectionalG.value = 0.8;
  if (u.cloudCoverage) u.cloudCoverage.value = 0.22;
  sky.material.fragmentShader = sky.material.fragmentShader.replace('vec3 direction = normalize( vWorldPosition - cameraPosition );',
    'vec3 dW = normalize( vWorldPosition - cameraPosition ); vec3 direction = vec3( dW.x, dW.z, -dW.y );');
  return sky;
}

export class Look {
  constructor(app) {
    this.app = app; const r = this.r = app.renderer;
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.shadowMap.autoUpdate = true;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    this.scene = new THREE.Scene();
    this.overlay = new THREE.Scene();   // drawn after tone mapping, unaffected by exposure (markers)
    // sky (Sky.js is written Y-up: its view direction is swizzled to our z-up axes, and the sun is passed Y-up)
    this.sky = makeSky(5000); this.scene.add(this.sky);
    this.envScene = new THREE.Scene(); this.envSky = makeSky(1000); this.envScene.add(this.envSky);
    if (this.envSky.material.uniforms.showSunDisc) this.envSky.material.uniforms.showSunDisc.value = 0;
    // the sky's light on the building is much less blue than the sky looks: stone in shade should read as warm grey
    // (it also stands in for light bounced off sunlit stone and ground, which raster lighting lacks)
    if (this.envSky.material.uniforms.cloudCoverage) this.envSky.material.uniforms.cloudCoverage.value = 0;
    this.envSky.material.fragmentShader = this.envSky.material.fragmentShader.replace('gl_FragColor = vec4( texColor, 1.0 );',
      'texColor = mix(vec3(dot(texColor, vec3(0.2126, 0.7152, 0.0722))), texColor, 0.25) * vec3(1.04, 1.0, 0.94); gl_FragColor = vec4( texColor, 1.0 );');
    this.pmrem = new THREE.PMREMGenerator(r);
    // the sun: one directional light per cascade (the shader lights each fragment with its own cascade only)
    this.cascades = [];
    for (let i = 0; i < SPLITS.length - 1; i++) {
      const L = new THREE.DirectionalLight(0xffffff, 3); L.castShadow = true;
      L.shadow.mapSize.set(MAPS[i], MAPS[i]); L.shadow.autoUpdate = false; L.shadow.radius = 2.5; L.shadow.blurSamples = 8;
      L.shadow.camera.near = 0.5;
      L.shadow.camera.layers.enable(LAYER_SHADOW);   // round 13: casters hidden from the camera by occlusion still cast
      this.scene.add(L, L.target);
      this.cascades.push({ L, centre: new THREE.Vector3(1e9, 0, 0), R: 1, dirty: true });
    }
    // fill: a soft lamp carried with the camera, strongest inside (raster has no bounce light)
    this.fill = new THREE.PointLight(0xfff0dc, 0, 40, 1.6); this.scene.add(this.fill);
    // inside, the sky's blue is replaced in part by warm light bounced off sunlit stone (raster has no bounce)
    this.bounce = new THREE.HemisphereLight(0xf2e6d2, 0xd9c4a0, 0); this.scene.add(this.bounce);
    this.inside = 0; this.insideTarget = 0;
    // post
    this.size = new THREE.Vector2(); r.getDrawingBufferSize(this.size);
    this.hdr = new THREE.WebGLRenderTarget(this.size.x, this.size.y, { type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(this.size.x, this.size.y) });
    this.comp = new THREE.WebGLRenderTarget(this.size.x, this.size.y, { type: THREE.HalfFloatType });
    this.lumRT = new THREE.WebGLRenderTarget(32, 32, { type: THREE.FloatType });
    this.aoRT = new THREE.WebGLRenderTarget(Math.ceil(this.size.x / 2), Math.ceil(this.size.y / 2), { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.aoQ = new FullScreenQuad(new THREE.ShaderMaterial({ vertexShader: quadVert, fragmentShader: AOPASS, uniforms: {
      tDepth: { value: this.hdr.depthTexture }, uProj: { value: new THREE.Matrix4() }, uProjInv: { value: new THREE.Matrix4() },
      uRes: { value: this.size.clone() }, uAO: { value: 1.0 } } }));
    this.compQ = new FullScreenQuad(new THREE.ShaderMaterial({ vertexShader: quadVert, fragmentShader: COMPOSE, uniforms: {
      tColor: { value: this.hdr.texture }, tDepth: { value: this.hdr.depthTexture }, tAO: { value: this.aoRT.texture },
      uProjInv: { value: new THREE.Matrix4() }, uAORes: { value: new THREE.Vector2(this.aoRT.width, this.aoRT.height) }, uAO: { value: 1.0 } } }));
    this.lumQ = new FullScreenQuad(new THREE.ShaderMaterial({ vertexShader: quadVert, fragmentShader: LUM, uniforms: { tColor: { value: this.comp.texture }, tDepth: { value: this.hdr.depthTexture } } }));
    this.out = new OutputPass();
    this.exposure = 1; this.lumBusy = false; this.frame = 0; this.key = 0.24; this.evBias = 0; this.fixedExposure = null;
    this.stats = { shadowRenders: 0 };
    // round 13: dynamic resolution, kept by the GPU's own frame times (EXT_disjoint_timer_query_webgl2)
    const Qs = new URLSearchParams(location.search);
    this.renderScale = 1; this.scaleFixed = Qs.has('scale');
    if (this.scaleFixed) { this.renderScale = THREE.MathUtils.clamp(+Qs.get('scale') || 1, 0.25, 2); this.resize(); }
    this.maxScale = +(Qs.get('maxscale') || 1);
    // the dynamic resolution never drops below one drawn pixel per CSS pixel on a Retina screen, or 0.75 on a 1x screen
    // (Ben 2026-12-07: "It is very blurry"; it used to go down to half of a 1x canvas)
    this.minScale = Math.max(0.5, 0.75 / r.getPixelRatio());
    this.targetMs = 1000 / +(Qs.get('fps') || 60); this.frameIv = [];   // the frame time to hold (60 fps unless ?fps=)
    this.gpu = { ext: r.getContext().getExtension('EXT_disjoint_timer_query_webgl2'), free: [], busy: [], ms: [], last: 0, t: 0, calm: 0 };
    this._v = new THREE.Vector3(); this._m = new THREE.Matrix4(); this._mi = new THREE.Matrix4();
  }

  resize() {
    // round 13: the frame is drawn at renderScale of the canvas (dynamic resolution) and stretched to it at the end
    this.r.getDrawingBufferSize(this.size);
    this.size.set(Math.max(64, Math.round(this.size.x * this.renderScale)), Math.max(64, Math.round(this.size.y * this.renderScale)));
    this.hdr.setSize(this.size.x, this.size.y); this.comp.setSize(this.size.x, this.size.y);
    this.aoRT.setSize(Math.ceil(this.size.x / 2), Math.ceil(this.size.y / 2));
    this.aoQ.material.uniforms.uRes.value.copy(this.size);
    this.compQ.material.uniforms.uAORes.value.set(this.aoRT.width, this.aoRT.height);
  }

  setSun({ date, hour }) {
    const { v, alt, bearing } = sunVector(date, hour, this.app.C);
    this.sunDir = v.clone(); this.sunAlt = alt; this.sunBearing = bearing;
    const sl = sunLight(alt);
    for (const s of [this.sky, this.envSky]) s.material.uniforms.sunPosition.value.set(v.x, v.z, -v.y);
    if (this.envRT) this.envRT.dispose();
    this.envRT = this.pmrem.fromScene(this.envScene, 0, 0.1, 3000);
    this.scene.environment = this.envRT.texture;
    // the sun's illuminance is set from the sky's measured irradiance on a level floor, so that diffuse sky light is
    // a fraction of the direct sun there (clear day: about a quarter at high sun, more when the sun is low)
    const Eup = this.skyIrradiance();
    const sinA = Math.sin(THREE.MathUtils.degToRad(Math.max(alt, 0.5)));
    const ratio = 0.25 + 0.35 * (1 - sinA);
    this.sunIntensity = Eup / (ratio * Math.max(0.12, sinA)) * sl.k;
    for (const c of this.cascades) { c.L.color.copy(sl.color); c.L.intensity = this.sunIntensity; c.dirty = true; }
    this.skyLevel = 1;
    this.skyEup = Eup;
    this.invalidateShadows();
  }

  // irradiance of the sky (sun disc off) on an upward-facing surface, from six 16 x 16 renders read back once
  skyIrradiance() {
    const N = 16, r = this.r;
    const rt = this._skyRT ||= new THREE.WebGLRenderTarget(N, N, { type: THREE.FloatType });
    const cam = this._skyCam ||= new THREE.PerspectiveCamera(90, 1, 0.1, 3000);
    const buf = new Float32Array(N * N * 4);
    const faces = [[[1, 0, 0], [0, 0, 1]], [[-1, 0, 0], [0, 0, 1]], [[0, 1, 0], [0, 0, 1]], [[0, -1, 0], [0, 0, 1]], [[0, 0, 1], [0, 1, 0]], [[0, 0, -1], [0, 1, 0]]];
    let E = 0;
    const prevTarget = r.getRenderTarget(), tm = r.toneMapping; r.toneMapping = THREE.NoToneMapping;
    for (const [F, U] of faces) {
      const f = new THREE.Vector3(...F), u = new THREE.Vector3(...U), rt_ = new THREE.Vector3().crossVectors(f, u);
      cam.position.set(0, 0, 0); cam.up.copy(u); cam.lookAt(f); cam.updateMatrixWorld();
      r.setRenderTarget(rt); r.render(this.envScene, cam);
      r.readRenderTargetPixels(rt, 0, 0, N, N, buf);
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        const x = (i + 0.5) / N * 2 - 1, y = (j + 0.5) / N * 2 - 1;
        const d = f.clone().addScaledVector(rt_, x).addScaledVector(u, y); const l2 = d.lengthSq(); d.normalize();
        if (d.z <= 0) continue;
        const k = (j * N + i) * 4, L = 0.2126 * buf[k] + 0.7152 * buf[k + 1] + 0.0722 * buf[k + 2];
        E += L * d.z * (4 / (N * N)) / Math.pow(l2, 1.5);
      }
    }
    r.setRenderTarget(prevTarget); r.toneMapping = tm;
    return E;
  }

  invalidateShadows(which = null) { this.cascades.forEach((c, i) => { if (which === null || which.includes(i)) c.dirty = true; }); }

  // `inside` 0..1 from the caller (how enclosed the camera is); eases the ambient and the fill lamp
  setInside(f) { this.insideTarget = f; }

  // fit cascade i to the current view slice (stable bounding sphere, snapped to texels)
  fit(i, camera, force) {
    const c = this.cascades[i], n = Math.max(SPLITS[i], camera.near), f = SPLITS[i + 1];
    const k = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * Math.hypot(1, camera.aspect);
    let d = (f + n) * (1 + k * k) / 2, R;
    if (d > f) { d = f; R = f * k; } else R = Math.hypot(f - d, f * k);
    const dir = camera.getWorldDirection(this._v.set(0, 0, 0));
    const centre = camera.position.clone().addScaledVector(dir, d);
    const Rs = R * (1 + SLACK[i]);
    if (!force && !c.dirty && Math.abs(c.R - Rs) < 1e-6 && centre.distanceTo(c.centre) < R * SLACK[i]) return false;
    // snap the centre to whole texels in light space so a re-fit does not make edges crawl
    const sd = this.sunDir, up = Math.abs(sd.z) > 0.99 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
    this._m.lookAt(new THREE.Vector3(), sd.clone().negate(), up); this._mi.copy(this._m).invert();
    const texel = 2 * Rs / MAPS[i], lc = centre.clone().applyMatrix4(this._mi);
    lc.x = Math.round(lc.x / texel) * texel; lc.y = Math.round(lc.y / texel) * texel;
    centre.copy(lc.applyMatrix4(this._m));
    const L = c.L, sc = L.shadow.camera;
    L.position.copy(centre).addScaledVector(sd, Rs + CASTER_MARGIN); L.target.position.copy(centre);
    L.updateMatrixWorld(); L.target.updateMatrixWorld();
    sc.left = -Rs; sc.right = Rs; sc.bottom = -Rs; sc.top = Rs; sc.near = 1; sc.far = 2 * Rs + CASTER_MARGIN; sc.updateProjectionMatrix();
    L.shadow.normalBias = texel * 1.2; L.shadow.bias = -0.00002;
    c.centre.copy(centre); c.R = Rs; c.dirty = false;
    L.shadow.needsUpdate = true; this.stats.shadowRenders++;
    return true;
  }

  updateShadows(camera) {
    if (!this.sunDir) return;
    // the nearest cascade is always kept valid; of the rest at most one is re-rendered per frame
    let budget = 1;
    for (let i = 0; i < this.cascades.length; i++) {
      const need = this.cascades[i].dirty || this.wouldRefit(i, camera);
      if (!need) continue;
      if (i === 0 || budget > 0 || this.cascades[i].dirty && this.frame < 3) { this.fit(i, camera, true); if (i > 0) budget--; }
    }
    const far = SPLITS[SPLITS.length - 1];
    shared.cameraNear.value = camera.near; shared.shadowFar.value = far;
    shared.CSM_cascades.value.forEach((v, i) => v.set(SPLITS[i] / (far - camera.near), SPLITS[i + 1] / (far - camera.near)));
  }

  wouldRefit(i, camera) {
    const c = this.cascades[i], n = Math.max(SPLITS[i], camera.near), f = SPLITS[i + 1];
    const k = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * Math.hypot(1, camera.aspect);
    let d = (f + n) * (1 + k * k) / 2, R;
    if (d > f) { d = f; R = f * k; } else R = Math.hypot(f - d, f * k);
    if (Math.abs(c.R - R * (1 + SLACK[i])) > 1e-6) return true;
    const dir = camera.getWorldDirection(this._v.set(0, 0, 0));
    return camera.position.clone().addScaledVector(dir, d).distanceTo(c.centre) >= R * SLACK[i];
  }

  // GPU timing of whole frames and the resolution that follows it
  gpuBegin() {
    const G = this.gpu, gl = this.r.getContext(); if (!G.ext || G.active) return;
    const q = G.free.pop() || gl.createQuery(); gl.beginQuery(G.ext.TIME_ELAPSED_EXT, q); G.active = q;
  }
  gpuEnd() {
    const G = this.gpu, gl = this.r.getContext(); if (!G.ext || !G.active) return;
    gl.endQuery(G.ext.TIME_ELAPSED_EXT); G.busy.push(G.active); G.active = null;
    const disjoint = gl.getParameter(G.ext.GPU_DISJOINT_EXT);
    while (G.busy.length && gl.getQueryParameter(G.busy[0], gl.QUERY_RESULT_AVAILABLE)) {
      const q = G.busy.shift(), ns = gl.getQueryParameter(q, gl.QUERY_RESULT); G.free.push(q);
      if (!disjoint) G.ms.push(ns / 1e6);
    }
    if (G.busy.length > 6) G.free.push(G.busy.shift());   // results that never came: drop the oldest
    const now = performance.now();
    if (now - G.t < 500 || G.ms.length < 8) return;
    G.t = now;
    const ms = G.ms.slice().sort((a, b) => a - b), med = ms[Math.floor(ms.length / 2)]; G.ms.length = 0; G.last = med;
    this.stats.gpuMs = +med.toFixed(2);
    // the browser's own frame intervals (noteFrame, from the rAF loop) say whether frames are being missed; the GPU
    // timer (which counts idle gaps too, so it reads high) only says whether there is room to go sharper again
    const iv = this.frameIv.length >= 10 ? this.frameIv.slice().sort((a, b) => a - b)[Math.floor(this.frameIv.length / 2)] : 0;
    this.frameIv.length = 0; this.stats.frameMs = +iv.toFixed(2);
    if (this.scaleFixed || !iv) return;
    const target = this.targetMs;
    let s = this.renderScale;
    if (iv > target * 1.12) { s = Math.max(this.minScale, s * Math.sqrt(target / iv) * 0.97); G.calm = 0; }
    else if (iv < target * 1.05 && med < target * 0.7 && ++G.calm >= 3) { s = Math.min(this.maxScale, s * 1.1); G.calm = 0; }
    s = Math.round(s * 20) / 20;
    if (Math.abs(s - this.renderScale) >= 0.05) { this.renderScale = s; this.resize(); }
  }

  // the rAF loop reports each frame's start; intervals over 100 ms (a stall, a hidden tab) are left out
  noteFrame(t) { if (this._lastT && t - this._lastT < 100) this.frameIv.push(t - this._lastT); this._lastT = t; if (this.frameIv.length > 240) this.frameIv.shift(); }

  render(scene, camera, dt) {
    const r = this.r;
    this.gpuBegin();
    // ambient and fill follow how enclosed the camera is
    this.inside += (this.insideTarget - this.inside) * Math.min(1, dt * 2.5);
    scene.environmentIntensity = this.skyLevel * (1 - 0.75 * this.inside);
    this.bounce.intensity = (0.1 + 0.25 * this.inside) * (this.skyEup || 1) * Math.max(0.15, Math.sin(THREE.MathUtils.degToRad(Math.max(this.sunAlt, 0))));
    this.fill.position.copy(camera.position);
    this.fill.intensity = 0.8 * (this.skyEup || 1) * this.inside;
    this.updateShadows(camera);
    this.app.occlusion?.beforeRender(camera);
    r.setRenderTarget(this.hdr); r.clear(); r.render(scene, camera);
    this.lastTris = r.info.render.triangles; this.lastCalls = r.info.render.calls;
    this.app.occlusion?.afterRender(camera, this.hdr);   // round 13: test what the next frame needs to draw
    const au = this.aoQ.material.uniforms, cu = this.compQ.material.uniforms;
    au.uProj.value.copy(camera.projectionMatrix); au.uProjInv.value.copy(camera.projectionMatrixInverse); cu.uProjInv.value.copy(camera.projectionMatrixInverse);
    cu.uAO.value = au.uAO.value;
    if (au.uAO.value > 0) { r.setRenderTarget(this.aoRT); this.aoQ.render(r); }
    r.setRenderTarget(this.comp); this.compQ.render(r);
    this.adapt(dt);
    r.toneMappingExposure = (this.fixedExposure ?? this.exposure) * Math.pow(2, this.evBias);
    this.out.renderToScreen = true; this.out.render(r, null, this.comp);
    r.setRenderTarget(null);
    if (this.overlay.children.some(o => o.visible)) {
      const ac = r.autoClear, tm = r.toneMapping; r.autoClear = false; r.toneMapping = THREE.NoToneMapping;
      r.clearDepth(); r.render(this.overlay, camera); r.autoClear = ac; r.toneMapping = tm;
    }
    this.gpuEnd();
    this.frame++;
  }

  // exposure that adapts: log-average luminance of the frame, read back asynchronously every few frames
  adapt(dt) {
    // Ben 2026-12-03: no exposure swings from where you look. The exposure follows where you STAND: one value in the open,
    // one inside (insideTarget: rays in fixed directions, app.js insideStep), eased over about a second across a threshold.
    // ?adapt=1 brings back the old meter (and logs what it finds, to set these two values).
    if (!new URLSearchParams(location.search).has('adapt')) {
      const ins = this.insideTarget ?? 0, E_OUT = 0.13, E_IN = 0.42;   // the old meter's values [meas 2026-12-03]
      const t = E_OUT * Math.pow(E_IN / E_OUT, ins);
      this.exposure += (t - this.exposure) * Math.min(1, (dt || 0.016) * 2.5);
      return;
    }
    if (this.frame % 60 === 0) console.error('EXPO', this.exposure.toFixed(3), 'inside', (this.insideTarget ?? -1).toFixed(2));
    if (this.target) this.exposure *= Math.pow(this.target / this.exposure, Math.min(1, (dt || 0.016) * 1.8));
    if (this.frame % 5 || this.lumBusy) return;
    // Ben 2026-12-03: no brightness swings when the view turns toward a window or the sky: the exposure is set where
    // you stand and only re-metered after you move 2 m
    const cp = this.app.camera?.position;
    if (cp && this.adapted && this._meterAt && this._meterAt.distanceTo(cp) < 2.0) return;
    if (cp) (this._meterAt ||= cp.clone()).copy(cp);
    const r = this.r; r.setRenderTarget(this.lumRT); this.lumQ.render(r); r.setRenderTarget(null);
    this.lumBusy = true;
    const buf = new Float32Array(32 * 32 * 4);
    r.readRenderTargetPixelsAsync(this.lumRT, 0, 0, 32, 32, buf).then(() => {
      let s = 0, w = 0; for (let i = 0; i < 32 * 32; i++) { s += buf[i * 4]; w += buf[i * 4 + 1]; }
      const avg = Math.exp(s / Math.max(w, 1e-3));
      this.target = THREE.MathUtils.clamp(this.key / avg, 0.02, 400);
      if (!this.adapted) { this.exposure = this.target; this.adapted = true; }
      this.lumBusy = false;
    }).catch(() => { this.lumBusy = false; });
  }
}
