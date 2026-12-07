// Sapientia viewer: core. Two views: SHELL (build/shell/, the walkable building, phase 1 onward) and PLAN (the 3D
// plan's blockout). Cameras: walk, fly, orbit. Navigation: start at the west gate, levels and landmarks, room search,
// click for a label, a section cut, the About panel (round 23). Local tools (the checks layer, slots, Ben's marks, the
// 3D plan) only with ?dev=1 (viewer/serve.py's "/" opens that). Capture and benchmark API for capture.mjs.
import * as THREE from 'three';
import { CameraRig, isTyping } from './controls.js';
import { Look, shared } from './look.js';
import { Shell } from './shell.js';
import { Doors } from './doors.js';
import { Walker, BODY } from './walker.js';
import { SpaceIndex, kindColor } from './spaces.js';
import { Checks } from './checks.js';
import { loadPlan, spaceFocus } from './plan.js';
import { Glass } from './glass.js';
import { loadTextures } from './textures.js';
import { Assets } from './assets.js';
import { Slots } from './slots.js';
import { Occlusion } from './occlusion.js';
import { Loading } from './loading.js';

THREE.Object3D.DEFAULT_UP.set(0, 0, 1);
const Q = new URLSearchParams(location.search);
const $ = id => document.getElementById(id);
const DEV = Q.get('dev') === '1';   // round 23: the local tools (marks post to serve.py; none of them is in the public site)
if (DEV) document.body.classList.add('dev');
const loading = new Loading();   // round 13: the splash (index.html) and its stages
// every stage registered at once, in order, so the bar only moves forward
const ST = { setup: loading.stage('Plan and settings', 1).start(), tex: loading.stage('Stone, tile and paint textures', 2),
  shell: loading.stage('The building', 12), lod: loading.stage('Distant detail', 2), glass: loading.stage('Stained glass', 3),
  assets: loading.stage('Statues and fittings', 2),
  shaders: loading.stage('Shaders', 2), first: loading.stage('First light', 1) };
const stSetup = ST.setup;
const C = await (await fetch('../build/constants.json')).json();

// ---------------------------------------------------------------- renderer, camera, look
const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: Q.has('capture') });
// Ben 2026-12-07 "It is very blurry": draw at the screen's own pixel density (up to 2, Retina), not 1
renderer.setPixelRatio(Math.min(devicePixelRatio, Q.has('dpr') ? +Q.get('dpr') : 2));
renderer.setSize(innerWidth, innerHeight, false);
renderer.outputColorSpace = THREE.SRGBColorSpace;
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.08, 6000);
camera.position.set(-420, -330, 260); camera.lookAt(0, 0, 40);
const rig = new CameraRig(camera, canvas);
const app = { THREE, C, Q, renderer, camera, rig, look: null, view: null, status: s => { $('status').textContent = s; } };
const occlusion = new Occlusion(renderer); app.occlusion = occlusion;   // round 13
const look = new Look(app); app.look = look;
window.viewer = app;
if (Q.get('ui') === '0') document.body.classList.add('noui');

// ---------------------------------------------------------------- spaces (plan + shell rooms)
const spacesJson = await fetch('../build/plan/spaces.json').then(r => r.ok ? r.json() : null).catch(() => null);
const spaces = new SpaceIndex(spacesJson?.spaces || []);
app.spaces = spaces;
app.loading = loading; stSetup.done();

// ---------------------------------------------------------------- SHELL view
async function shellView() {
  const bases = Q.has('shell') ? [Q.get('shell')] : ['../build/shell/', '../viewer/test_shell/'];
  let shell = null;
  const stTex = ST.tex, stShell = ST.shell, stLod = ST.lod, stGlass = ST.glass;
  app.stLod = stLod;
  let texOn = false;
  if (Q.get('tex') === '0') stTex.skip('off (?tex=0)');
  else { stTex.start(); texOn = await loadTextures(renderer).catch(e => { console.warn('textures', e); return false; }); texOn ? stTex.done() : stTex.skip('not found'); }   // round 12
  for (const b of bases) { const s = new Shell(app, b); s.textured = !!texOn; if (await s.init()) { shell = s; break; } }
  if (!shell) throw new Error('no shell found (build/shell/index.json)');
  app.shell = shell;
  const scene = look.scene;
  scene.add(shell.group);
  for (const r of shell.rooms) spaces.add({ ...r, z0: r.z0 ?? r.floor, z1: r.z1 });
  // leaves only where a tile stands (the builder lists doors for spaces it has not built yet)
  const tileBoxes = shell.tiles.filter(t => t.box).map(t => t.box.clone().expandByScalar(0.5));
  const doors = new Doors(shell.doors, { where: c => { const p = new THREE.Vector3(c[0], c[1], c[2] + 1); return tileBoxes.some(b => b.containsPoint(p)); } });
  scene.add(doors.group); app.doors = doors;
  // stained glass (Ben 2026-12-02): loads after the shell, key J or ?glass=0 shows the clear glass only
  // assets in their slots (round 12 groundwork): build/scene/assets.json from tools/asset_place.py; key U, ?assets=0
  // (round 13: ?statues=N puts N library statues in the slots, a stress test of the asset path)
  app.pending = [];
  if (Q.get('assets') !== '0') {
    const crowd = +Q.get('crowd') || 0, as = new Assets('../', { occlusion: app.occlusion }), n = crowd || +Q.get('statues') || 0, prog = (p, d) => ST.assets.progress(p, d);
    ST.assets.start(n ? `${n} statues (stress test)` : 'build/scene/assets.json');
    // round 15: ?scene=<path to an assets.json> (default build/scene/assets.json); the shell's own crockets.json is added
    const pr = n ? fetch(shell.base + 'slots.json').then(r => r.json()).then(S => as.initStress(n, Array.isArray(S) ? S : S.slots, prog, { crowd: crowd > 0 })) : as.init(prog, { scene: Q.get('scene'), shellBase: shell.base });
    app.pending.push(pr.then(ok => { if (ok) { scene.add(as.group); app.assets = as; look.invalidateShadows(); rig.poke(); ST.assets.done(`${as.stats.placed} placed, ${as.stats.parts} parts`); } else ST.assets.skip('none placed yet'); },
      e => { console.warn('assets', e); ST.assets.fail(e); }));
  } else ST.assets.skip('off (?assets=0)');
  // slots (round 12, the detail agent): build/shell/slots.json drawn as labelled boxes; key B toggles, ?slots=1 at load
  if (DEV) { const sl = new Slots(shell.base); sl.camera = camera; sl.onChange = () => rig.poke();
    sl.init().then(ok => { if (ok) { scene.add(sl.group); app.slots = sl; if (Q.get('slots') === '1') sl.visible = true; rig.poke(); } }).catch(e => console.warn('slots', e)); }
  if (Q.get('glass') !== '0') { const gl = new Glass(); stGlass.start('atlas pages');
    app.pending.push(gl.init(renderer).then(ok => { if (ok) { scene.add(gl.group); app.glass = gl; rig.poke(); stGlass.done(`${gl.group.children.length} pages`); } else stGlass.skip('not found'); }, e => { console.warn('glass', e); stGlass.fail(e); })); }
  else stGlass.skip('off (?glass=0)');
  const walker = new Walker(shell, doors); rig.walker = walker; app.walker = walker;
  const checks = new Checks(shell.checks, { onPick: goToCheck }); look.overlay.add(checks.group); app.checks = checks;
  const testShell = shell.base.includes('test_shell');
  app.status(`${testShell ? 'TEST SHELL (build/shell/ not written yet)\n' : ''}${shell.tiles.length} tiles, ${(shell.totalTris / 1e6).toFixed(1)} M triangles, ${shell.doors.length} doors`);
  buildNav(shell);
  checks.fillList($('checklist'), $('checksN'));
  // start where the URL says, else at the west gate
  const start = shell.spawn.start;
  const startCam = Q.has('cam') ? null : start;
  if (startCam) placeAt(startCam, { mode: Q.get('control') || 'walk' });
  // load: nearest tiles first
  const t0 = performance.now();
  stShell.start(`${shell.tiles.length} tiles`);
  app.loaded = shell.loadAll(() => camera.position, { parallel: 2, onTile: () => {
    const done = shell.tiles.filter(t => t.state === 'done').length, failed = shell.tiles.filter(t => t.state === 'failed').length;
    stShell.progress(shell.loaded / shell.tiles.length, `${shell.loaded} of ${shell.tiles.length} tiles, ${(shell.loadedTris / 1e6).toFixed(1)} of ${(shell.totalTris / 1e6).toFixed(1)} M triangles`);
    if (shell.lodOn) stLod.progress(0.9 * shell.lodDone / Math.max(1, shell.lodDone + shell.lodPending), `${shell.lodDone} pieces simplified`);
    $('loadbar').firstElementChild.style.width = `${100 * shell.loaded / shell.tiles.length}%`;
    $('loadtxt').textContent = `tiles ${done}/${shell.tiles.length}${failed ? `, ${failed} failed` : ''}  ${(shell.loadedTris / 1e6).toFixed(2)} M triangles`;
    if (rig.mode === 'walk' && !walker.grounded) { const f = walker.feet.clone(); if (!walker.place(f.clone().setZ(f.z + 1), { search: 3 })) walker.feet.copy(f); }
  } }).then(() => {
    app.loadSeconds = (performance.now() - t0) / 1000;
    stShell.done(`${(shell.loadedTris / 1e6).toFixed(2)} M triangles in ${shell.chunks.length} pieces, ${app.loadSeconds.toFixed(1)} s`);
    $('load').classList.add('done');
    $('loadtxt').textContent = `${shell.tiles.length} tiles, ${(shell.loadedTris / 1e6).toFixed(2)} M triangles, ${shell.chunks.length} chunks, loaded in ${app.loadSeconds.toFixed(1)} s`;
    if (rig.mode === 'walk' && !walker.grounded) { const f = walker.feet.clone(); if (!walker.place(f.clone().setZ(f.z + 1), { search: 3 })) walker.feet.copy(f); }
    if (Q.has('stress')) stress(shell, +Q.get('stress'));
  });
  const pickables = { raycast: (rc) => shell.raycast(rc) };
  return {
    name: 'shell', scene, shell, doors, walker, checks, pickables,
    update(dt) {
      shell.updateVisibility(camera, look.size.y);
      app.assets?.update(camera, dt, look.size.y);
      const p = rig.mode === 'walk' ? walker.feet : camera.position.clone().setZ(camera.position.z - BODY.eye);
      const moved = doors.update(dt, p, { openAll: app.doorsOpen ? true : null });
      if (moved) look.invalidateShadows([0, 1]);
      shell.buildNear(camera.position, rig.mode === 'walk' ? 25 : 70, rig.mode === 'walk' ? 5 : 3);
      tintStep();
      insideStep();
      checks.update(camera);
    },
    render(dt) { look.render(scene, camera, dt); },
  };
}

// stress test (?stress=N): N copies of the loaded shell on a grid, drawn and shadowed like the real thing (no
// collision), to measure frame times at the triangle counts of the whole building before it exists
function stress(shell, n) {
  // round 13: the copies are more instances in the same batches (as statues and kit parts will be), each with its own
  // occlusion box
  const orig = shell.chunks.filter(ch => ch.batch), b = new THREE.Box3(); for (const ch of orig) b.union(ch.box);
  for (const B of shell.batches.values()) { B.material.defines = { ...B.material.defines, BATCH_XFORM: 1 }; B.material.needsUpdate = true; }   // moved copies need the matrices
  const size = b.getSize(new THREE.Vector3()), cols = Math.ceil(Math.sqrt(n));
  const dx = Math.max(20, size.x), dy = Math.max(20, size.y / 2);
  let added = 0;
  for (let k = 1; k < n; k++) {
    const i = k % cols - Math.floor(cols / 2), j = Math.floor(k / cols) - Math.floor(cols / 2);
    const off = new THREE.Vector3(i * dx, j * dy, 0);
    if (i === 0 && j === 0) continue;
    const M = new THREE.Matrix4().makeTranslation(off.x, off.y, off.z);
    for (const ch of orig) {
      const B = ch.batch, id = B.addInstanceOf(ch.gid, M, ch.tris);
      const box = ch.box.clone().translate(off), sphere = ch.sphere.clone().translate(off);
      const c2 = { ...ch, src: ch, lod: 0, mesh: ch.mesh, id, box, sphere, walk: false, copy: true, distOK: true, occVis: true };
      c2.occ = app.occlusion.add(box, v => { c2.occVis = v; B.cam[id] = v && c2.distOK ? 1 : 0; }, c2);
      shell.chunks.push(c2); added += ch.tris;
    }
  }
  shell.loadedTris += added; look.invalidateShadows();
  $('loadtxt').textContent += `  STRESS x${n}: ${(shell.loadedTris / 1e6).toFixed(1)} M triangles`;
}

// ---------------------------------------------------------------- PLAN view (the 3D plan's blockout)
async function planView() {
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x1d2026);
  scene.add(new THREE.HemisphereLight(0xdfe8f5, 0x3a352c, 1.6));
  const sun = new THREE.DirectionalLight(0xfff4e0, 1.8); sun.position.set(-300, -400, 600); scene.add(sun);
  const plan = await loadPlan(C); scene.add(plan.group);
  app.status(plan.hasPlan ? `plan: ${plan.spaces.length} spaces from build/plan/` : `build/plan/ not found: showing build/massing.json`);
  const meshes = []; plan.group.traverse(o => { if (o.isMesh && !o.userData.noPick) meshes.push(o); });
  return {
    name: 'plan', scene, plan,
    pickables: { raycast: rc => { const h = rc.intersectObjects(meshes, false).find(h => !rc.clip?.(h.point)); if (!h) return null;
      const rec = h.object.userData.pick ? h.object.userData.pick(h.faceIndex) : {}; return { ...h, record: rec }; } },
    render() { const tm = renderer.toneMapping; renderer.toneMapping = THREE.NoToneMapping; renderer.setRenderTarget(null); renderer.render(scene, camera); renderer.toneMapping = tm; },
  };
}

const VIEWS = { shell: shellView, plan: planView };
const viewCache = new Map();   // each view is built once; switching back reuses it
async function setView(name) {
  if (app.view?.exit) app.view.exit();
  document.querySelectorAll('#views button').forEach(b => b.classList.toggle('on', b.dataset.view === name));
  document.body.dataset.view = name;
  app.status('loading ' + name + ' ...');
  try { app.view = viewCache.get(name) || await VIEWS[name](); viewCache.set(name, app.view); }
  catch (e) { console.warn(e); app.status(`could not load ${name}: ${e.message}`); app.view = null; return false; }
  if (name === 'plan' && !Q.has('cam')) { setCam('orbit'); rig.set([-420, -330, 260], [0, 0, 20]); }
  applyCut();
  rig.poke();
  return true;
}
app.setView = setView;

// ---------------------------------------------------------------- navigation
function placeAt(cam, { mode } = {}) {
  if (mode && mode !== rig.mode) setCam(mode, { silent: true });
  rig.set(cam.pos, cam.look);
}
app.placeAt = placeAt;

function buildNav(shell) {
  let levels = shell.spawn.cameras.filter(c => /level/i.test(c.group));
  if (!levels.length) levels = derivedLevels(shell);
  // round 23: the review cameras ("R9 ...", Ben's notes) only in ?dev=1; the public site's spawn.json has none
  const marks = shell.spawn.cameras.filter(c => !/level/i.test(c.group) && (DEV || c.group === 'landmark'));
  app.levels = levels; app.marks = marks;
  const chip = (box, c, i, key) => { const b = document.createElement('button'); b.textContent = c.name; b.title = key ? `key ${key}` : '';
    b.onclick = () => goCam(c); box.appendChild(b); return b; };
  const lv = $('levels'); lv.innerHTML = '';
  if (shell.spawn.start) chip(lv, { ...shell.spawn.start, name: 'West gate' }, -1, 'G');
  levels.forEach((c, i) => chip(lv, c, i, i < 9 ? String(i + 1) : ''));
  const mk = $('marks'); mk.innerHTML = '';
  marks.forEach((c, i) => chip(mk, c, i));
  if (!levels.length && !marks.length) mk.textContent = 'spawn.json has no cameras yet';
}

// levels from the walkable spaces' floor heights when spawn.json gives none: one camera per height with at least
// three walkways, terraces, bridges, vessels or halls built, standing in the largest of them, looking along it
function derivedLevels(shell) {
  const built = new Set(shell.rooms.filter(r => r.built !== false).map(r => r.id));
  const by = new Map();
  for (const s of spaces.list) {
    if (!['walkway', 'terrace', 'bridge', 'vessel', 'hall', 'garden', 'tunnel'].includes(s.kind) || !s.poly) continue;
    if (built.size && shell.rooms.length && !built.has(s.id) && !shell.tiles.some(t => t.box && t.box.containsPoint(new THREE.Vector3(...centroidOf(s.poly), (s.z0 ?? 0) + 1)))) continue;
    const z = Math.round((s.z0 ?? 0) * 2) / 2; let e = by.get(z); if (!e) by.set(z, e = []); e.push(s);
  }
  const out = [];
  for (const [z, list] of [...by].sort((a, b) => a[0] - b[0])) {
    if (list.length < 3) continue;
    const s = list.reduce((a, b) => ((b._area || 0) > (a._area || 0) ? b : a));
    const c = centroidOf(s.poly), xs = s.poly.map(p => p[0]), ys = s.poly.map(p => p[1]);
    const alongX = Math.max(...xs) - Math.min(...xs) >= Math.max(...ys) - Math.min(...ys);
    const p = [c[0], c[1], z + BODY.eye], look = alongX ? [c[0] + 20, c[1], z + BODY.eye] : [c[0], c[1] + 20, z + BODY.eye];
    out.push({ name: `${z >= 0 ? '+' : ''}${z} m`, group: 'level', pos: p, look, derived: true });
  }
  return out.slice(0, 20);
}
function centroidOf(P) { let x = 0, y = 0; for (const p of P) { x += p[0]; y += p[1]; } return [x / P.length, y / P.length]; }

function goCam(c) {
  // a camera at eye height on a floor is walked to; a camera in the air is flown to
  const mode = rig.mode === 'orbit' ? 'fly' : rig.mode;
  const groundBelow = app.walker?.groundAt(new THREE.Vector3(c.pos[0], c.pos[1], c.pos[2] - BODY.eye + 0.3), 1.0, 0.6);
  const onFoot = groundBelow !== null && groundBelow !== undefined && Math.abs(c.pos[2] - BODY.eye - groundBelow) < 0.6;
  placeAt(c, { mode: onFoot && mode === 'walk' ? 'walk' : (mode === 'walk' && !onFoot ? 'fly' : mode) });
  showLabel({ 'go to': c.name, group: c.group });
}
app.goCam = goCam;

function goToSpace(s) {
  const p = spaces.standPoint(s); if (!p) return;
  const f = spaceFocus(s);
  const lookAt = f ? new THREE.Vector3(f.c[0], f.c[1], p.z + BODY.eye) : p.clone().add(new THREE.Vector3(5, 0, BODY.eye));
  if (lookAt.distanceTo(p.clone().setZ(lookAt.z)) < 1) lookAt.x += 5;
  if (rig.mode === 'orbit') {
    const r = Math.max(8, f?.r || 8);
    rig.set([p.x - r * 1.4, p.y - r * 1.6, p.z + r * 1.3], [p.x, p.y, p.z + 1]);
  } else {
    rig.set([p.x, p.y, p.z + BODY.eye], lookAt.toArray());
  }
  showLabel(describeSpace(s));
}
app.goToSpace = goToSpace;

function goToCheck(c) {
  const p = new THREE.Vector3(...c.pos);
  if (rig.mode === 'walk') setCam('fly', { silent: true });
  if (rig.mode === 'orbit') rig.set([p.x - 14, p.y - 18, p.z + 14], c.pos);
  else rig.set([p.x - 4, p.y - 5, p.z + 3], c.pos);
  showLabel({ check: c.check, severity: c.severity, space: c.space, name: spaces.byId.get(c.space)?.name, msg: c.msg, pos: c.pos });
}

function describeSpace(s) { return s ? { space: s.id, name: s.name, kind: s.kind, type: s.type, zone: s.zone, floor: s.floor ?? s.z0 } : {}; }

// search
$('find').addEventListener('input', () => {
  const hits = $('hits'); hits.innerHTML = '';
  for (const s of spaces.search($('find').value, 80)) {
    const d = document.createElement('div'); d.innerHTML = `<b>${esc(s.name || s.id)}</b> <span>${esc(s.id)} · ${esc(s.kind || '')}</span>`;
    d.onclick = () => goToSpace(s); hits.appendChild(d);
  }
});
$('find').addEventListener('keydown', e => { if (e.key === 'Enter') { const s = spaces.search($('find').value, 1)[0]; if (s) { goToSpace(s); $('find').blur(); } } if (e.key === 'Escape') $('find').blur(); });
function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

// ---------------------------------------------------------------- picking and labels
const ray = new THREE.Raycaster();
function pickAt(cx, cy) {
  if (!app.view?.pickables) return null;
  ray.setFromCamera(new THREE.Vector2(cx / innerWidth * 2 - 1, -(cy / innerHeight) * 2 + 1), camera);
  ray.clip = cutPlane.constant < CUT_MAX ? (p => p.z > cutPlane.constant) : null;
  const h = app.view.pickables.raycast(ray);
  const hd = app.doors ? ray.intersectObjects(app.doors.meshes, false)[0] : null;
  if (hd && (!h || hd.distance < h.distance)) {
    const l = app.doors.leaves.find(l => l.mesh === hd.object && l.slot === hd.instanceId), d = l?.door || {};
    return { element: 'door leaf', material: 'oak', door: d.id, std: d.std, between: (d.between || []).map(id => `${id} (${spaces.byId.get(id)?.name || '?'})`).join('  |  '),
      open: l ? `${Math.round(THREE.MathUtils.radToDeg(l.angle))} deg` : undefined, at: hd.point.toArray().map(v => +v.toFixed(2)) };
  }
  if (!h) return null;
  if (h.record) return { ...h.record, at: h.point.toArray().map(v => +v.toFixed(2)) };
  const n = h.face ? h.face.normal.clone() : new THREE.Vector3(0, 0, 1);
  if (n.dot(ray.ray.direction) > 0) n.negate();
  const air = h.point.clone().addScaledVector(n, 0.15);
  const s = spaces.at(air, h.node?.spaces);
  return { element: h.node?.element, material: h.chunk?.slug, ...describeSpace(s), node: h.node?.name, tile: h.node?.tile,
    at: h.point.toArray().map(v => +v.toFixed(2)) };
}
app.pickAt = pickAt;
function showLabel(rec) {
  const el = $('label');
  if (!rec) { el.hidden = true; return; }
  el.hidden = false;
  el.innerHTML = Object.entries(rec).filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `<div><span>${esc(k)}</span> ${esc(typeof v === 'object' ? JSON.stringify(v) : v)}</div>`).join('');
}
app.showLabel = showLabel;
canvas.addEventListener('click', e => {
  if (rig.moved > 4 || about.open) return;
  if (rig.mode !== 'orbit' && !rig.locked && !Q.has('capture')) { rig.lock(); return; }
  const at = rig.locked ? [innerWidth / 2, innerHeight / 2] : [e.clientX, e.clientY];
  showLabel(pickAt(...at));
});
canvas.addEventListener('dblclick', e => {
  if (rig.mode !== 'orbit') return;
  ray.setFromCamera(new THREE.Vector2(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1), camera);
  const h = app.view?.pickables?.raycast(ray); if (h) { rig.orbit.target.copy(h.point); rig.orbit.update(); }
});
rig.onLock = locked => { $('cross').hidden = !locked; document.body.classList.toggle('locked', locked); };

// ---------------------------------------------------------------- section cut
const CUT_MAX = 300;
const cutPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), CUT_MAX);
function applyCut() {
  const on = cutPlane.constant < CUT_MAX;
  renderer.clippingPlanes = on ? [cutPlane] : [];
  shared.uCutOn.value = on ? 1 : 0;
  if (app.shell) {
    const mats = new Set(app.shell.chunks.map(c => c.mesh.material));
    for (const m of mats) { const side = on && !m.transparent ? THREE.DoubleSide : (m.name === 'glass_clear' ? THREE.DoubleSide : THREE.FrontSide); if (m.side !== side) { m.side = side; m.needsUpdate = true; } }
  }
  look.invalidateShadows();
  $('cutv').textContent = on ? `${cutPlane.constant.toFixed(1)} m` : 'off';
  rig.poke();
}
$('cut').addEventListener('input', e => { cutPlane.constant = +e.target.value; applyCut(); });
app.setCut = z => { cutPlane.constant = z ?? CUT_MAX; $('cut').value = cutPlane.constant; applyCut(); };

// ---------------------------------------------------------------- tint rooms by kind (vertex colours by space lookup)
app.tint = false;
const tintMats = new Map();
function tintMaterial(m) {
  if (!tintMats.has(m)) { const t = m.clone(); t.vertexColors = true; t.color.set(0xffffff); t.onBeforeCompile = m.onBeforeCompile; t.defines = { ...m.defines }; t.customProgramCacheKey = () => m.customProgramCacheKey() + 'vc'; tintMats.set(m, t); }
  return tintMats.get(m);
}
const _tp = new THREE.Vector3();
function tintChunk(ch) {
  // colour by triangle: its centroid, 0.25 m out along its face, looked up among the spaces; each vertex takes the
  // colour of its largest triangle, so faces come out flat rather than smeared between rooms
  const g = ch.mesh.geometry, pos = g.attributes.position.array, idx = g.index.array, n = pos.length / 3, nt = idx.length / 3;
  const col = new Uint8Array(n * 3), best = new Float32Array(n), base = ch.mesh.material.color.clone().convertLinearToSRGB();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), nrm = new THREE.Vector3(), cache = new Map();
  for (let t = 0; t < nt; t++) {
    const i0 = idx[t * 3], i1 = idx[t * 3 + 1], i2 = idx[t * 3 + 2];
    a.fromArray(pos, i0 * 3); b.fromArray(pos, i1 * 3); c.fromArray(pos, i2 * 3);
    nrm.subVectors(b, a).cross(_tp.subVectors(c, a)); const area = nrm.length(); if (area < 1e-9) continue; nrm.divideScalar(area);
    _tp.copy(a).add(b).add(c).divideScalar(3).addScaledVector(nrm, 0.25);
    const s = spaces.at(_tp, ch.nodes[ch.triNode[t]]?.spaces);
    let k = base; if (s) { k = cache.get(s.kind); if (!k) cache.set(s.kind, k = kindColor(s.kind)); }
    for (const v of [i0, i1, i2]) if (area > best[v]) { best[v] = area; col[v * 3] = k.r * 255; col[v * 3 + 1] = k.g * 255; col[v * 3 + 2] = k.b * 255; }
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3, true));
  ch.tinted = true;
}
function tintStep() {
  if (!app.shell) return;
  if (app.shell.tintMode !== app.tint) app.shell.setTintMode(app.tint);   // round 13: the batches do not tint
  if (!app.tint && !app.shell.chunks.some(ch => ch.baseMat && ch.mesh.material !== ch.baseMat)) return;
  const t0 = performance.now();
  const list = app.shell.chunks;
  for (const ch of list) {
    const want = app.tint && !ch.glass;
    if (want && !ch.tinted) {
      if (performance.now() - t0 > 10) continue;
      tintChunk(ch);
    }
    const target = want && ch.tinted ? tintMaterial(ch.baseMat ||= ch.mesh.material) : (ch.baseMat || ch.mesh.material);
    if (ch.mesh.material !== target) ch.mesh.material = target;
  }
}
function setTint(on) { app.tint = on; $('tintOn').checked = on; rig.poke(); }
app.setTint = setTint;
$('tintOn').onchange = e => setTint(e.target.checked);

// ---------------------------------------------------------------- inside or outside (for the ambient and the fill lamp)
let insideT = 0;
const _ir = new THREE.Raycaster();
function insideStep() {
  const now = performance.now(); if (now - insideT < 250 || !app.shell) return; insideT = now;
  const dirs = [[0, 0, 1]];
  for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; dirs.push([Math.cos(a) * 0.8, Math.sin(a) * 0.8, 0.6]); }
  let hit = 0;
  for (const d of dirs) {
    _ir.set(camera.position, new THREE.Vector3(...d).normalize());
    if (app.shell.rayFirst(_ir.ray, 120, { build: 1 })) hit++;
  }
  look.setInside(hit / dirs.length);
}

// ---------------------------------------------------------------- cameras and keys
let lastFP = Q.get('control') === 'fly' ? 'fly' : 'walk';
function setCam(m, { silent } = {}) {
  if (m !== 'orbit') lastFP = m;
  let target = null;
  if (m === 'orbit' && app.view?.pickables) {
    ray.setFromCamera(new THREE.Vector2(0, 0), camera);
    const h = app.view.pickables.raycast(ray); if (h && h.distance < 400) target = h.point;
  }
  rig.setMode(m, { target });
  document.querySelectorAll('#cams button').forEach(b => b.classList.toggle('on', b.dataset.cam === m));
  document.body.dataset.cam = m;
  if (!silent) showLabel({ camera: m, keys: m === 'orbit' ? 'drag to turn, right-drag to pan, wheel to zoom, double-click to centre' : 'click to look with the mouse, WASD to move, Shift to run' + (m === 'fly' ? ', Space/E up, C/Q down, wheel for speed' : ', Space to jump') });
}
app.setCam = setCam;
document.querySelectorAll('#cams button').forEach(b => b.onclick = () => setCam(b.dataset.cam));
// buttons and boxes give the keyboard back after a click (Space would press a focused button again)
document.getElementById('panel').addEventListener('click', e => { const t = e.target; if (t.tagName === 'BUTTON' || (t.tagName === 'INPUT' && t.type === 'checkbox')) t.blur(); });
document.querySelectorAll('#views button').forEach(b => b.onclick = () => setView(b.dataset.view));

addEventListener('keydown', e => {
  if (about.open) { if (e.code === 'Escape') { e.preventDefault(); setAbout(false); } return; }
  if (isTyping(e)) return;
  const k = e.code;
  if (k === 'Tab') { e.preventDefault(); setCam(rig.mode === 'orbit' ? lastFP : 'orbit'); }
  else if (k === 'KeyF') setCam(rig.mode === 'fly' ? 'walk' : 'fly');
  else if (k === 'KeyG' && app.shell?.spawn.start) goCam({ ...app.shell.spawn.start, name: 'West gate' });
  else if (/^Digit[1-9]$/.test(k) && app.levels?.[+k.slice(5) - 1]) goCam(app.levels[+k.slice(5) - 1]);
  else if (k === 'PageUp' || k === 'PageDown') stepLevel(k === 'PageUp' ? 1 : -1);
  else if (k === 'KeyK' && DEV) setChecks(!app.checksOn);
  else if (k === 'KeyT') setTint(!app.tint);
  else if (k === 'KeyM' && DEV) { e.preventDefault(); markHere(); }
  else if (k === 'KeyO') setDoorsOpen(!app.doorsOpen);
  else if (k === 'KeyU' && app.assets) { app.assets.visible = !app.assets.visible; rig.poke(); }
  else if (k === 'KeyJ' && app.glass) { app.glass.visible = !app.glass.visible; rig.poke(); }
  else if (k === 'KeyB' && app.slots) { app.slots.visible = !app.slots.visible; rig.poke(); }
  else if (k === 'Slash') { e.preventDefault(); rig.unlock(); $('find').focus(); }
  else if (k === 'KeyH') document.body.classList.toggle('nopanel');
  else if (k === 'KeyL') showLabel(pickAt(innerWidth / 2, innerHeight / 2));
  else if (k === 'BracketLeft' || k === 'BracketRight') { const h = $('hour'); h.value = +h.value + (k === 'BracketRight' ? 0.25 : -0.25); h.dispatchEvent(new Event('input')); }
  else if (k === 'Escape') showLabel(null);
});
// ---------------------------------------------------------------- Ben's marks (round 8)
// M: type what is wrong here, Enter saves it (camera, view direction, the point and space under the cross) to
// build/marks.json through serve.py; a red pin shows every saved mark. The builder works through the file.
const marks = { group: new THREE.Group(), list: [] };
marks.group.name = 'marks';
const pinGeo = new THREE.SphereGeometry(0.3, 12, 8), pinMat = new THREE.MeshBasicMaterial({ color: 0xff2a2a, depthTest: false, transparent: true, opacity: 0.85 });
function addPin(m) {
  const p = new THREE.Mesh(pinGeo, pinMat); p.position.fromArray(m.at || m.cam); p.renderOrder = 30; p.frustumCulled = false;
  p.userData.mark = m; marks.group.add(p);
}
if (DEV) (function waitScene() {
  if (!app.view?.scene) return void setTimeout(waitScene, 500);
  app.view.scene.add(marks.group);
  fetch('/build/marks.json').then(r => r.ok ? r.json() : []).then(L => { marks.list = L; L.forEach(addPin); }).catch(() => {});
})();
function markHere() {
  rig.unlock();
  const hit = pickAt(innerWidth / 2, innerHeight / 2) || {};
  const dir = new THREE.Vector3(); camera.getWorldDirection(dir);
  let box = $('markbox');
  if (!box) {
    box = document.createElement('input'); box.id = 'markbox'; box.placeholder = "what's wrong here?  Enter saves, Esc cancels";
    Object.assign(box.style, { position: 'fixed', left: '50%', top: '16%', transform: 'translateX(-50%)', width: 'min(560px, 90vw)',
      font: '16px system-ui, sans-serif', padding: '10px 12px', zIndex: 50, border: '2px solid #ff2a2a', borderRadius: '6px' });
    document.body.appendChild(box);
  }
  box.value = ''; box.hidden = false; setTimeout(() => box.focus(), 0);
  box.onkeydown = ev => {
    ev.stopPropagation();
    if (ev.key === 'Escape') { box.hidden = true; box.blur(); return; }
    if (ev.key !== 'Enter') return;
    const r3 = v => v.toArray().map(c => +c.toFixed(2));
    const m = { note: box.value.trim(), t: new Date().toISOString(), cam: r3(camera.position), dir: dir.toArray().map(c => +c.toFixed(3)),
      at: hit.at, mode: rig.mode, what: hit };
    box.hidden = true; box.blur();
    fetch('/marks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(m) })
      .then(r => { if (!r.ok) throw new Error('server said ' + r.status); return r.json(); })
      .then(saved => { marks.list.push(saved); addPin(saved); showLabel({ mark: saved.id + ' saved', note: saved.note }); })
      .catch(err => showLabel({ mark: 'NOT saved', why: String(err) }));
  };
}
app.marks = marks;

function stepLevel(dir) {
  const L = app.levels || []; if (!L.length) return;
  const z = camera.position.z;
  const sorted = [...L].sort((a, b) => a.pos[2] - b.pos[2]);
  const next = dir > 0 ? sorted.find(c => c.pos[2] > z + 1) : [...sorted].reverse().find(c => c.pos[2] < z - 1);
  if (next) goCam(next);
}

// layers
function setChecks(on) { app.checksOn = on; $('checksOn').checked = on; if (app.checks) app.checks.setVisible(on); $('checklist').hidden = !on; rig.poke(); }
app.setChecks = setChecks;
$('checksOn').onchange = e => setChecks(e.target.checked);
function setDoorsOpen(on) { app.doorsOpen = on; $('doorsOpen').checked = on; if (!on && app.doors) for (const l of app.doors.leaves) { l.target = 0; app.doors.moving.add(l); } }
app.setDoorsOpen = setDoorsOpen;
$('doorsOpen').onchange = e => setDoorsOpen(e.target.checked);

// sun
const sunInputs = () => ({ date: $('date').value, hour: +$('hour').value });
function applySun() { $('hourv').textContent = fmtHour(+$('hour').value); look.setSun(sunInputs()); rig.poke(); }
for (const id of ['date', 'hour']) $(id).addEventListener('input', applySun);
$('ev').oninput = e => { look.evBias = +e.target.value; $('evv').textContent = (+e.target.value).toFixed(1); rig.poke(); };
if (Q.has('date')) $('date').value = Q.get('date');
if (Q.has('hour')) $('hour').value = Q.get('hour');
if (Q.has('ev')) { $('ev').value = Q.get('ev'); look.evBias = +Q.get('ev'); }
$('evv').textContent = (+$('ev').value).toFixed(1);
function fmtHour(h) { const m = Math.round((h % 1) * 60); return `${Math.floor(h)}:${String(m).padStart(2, '0')} solar`; }
applySun();

addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  look.resize(); rig.poke();
});

// ---------------------------------------------------------------- About (round 23, Ben 2026-12-07)
// The button at the bottom right opens the themes and choices, how to move, and the credits (viewer/credits.json,
// written by tools/make_credits.py from the assets and glass the build uses). Input is paused while it is open; Esc,
// the close button or a click outside the card closes it.
const about = { el: $('about'), open: false, credits: null };
function setAbout(on) {
  if (about.open === on) return;
  about.open = on; about.el.hidden = !on;
  rig.pause(on);
  if (on) { showLabel(null); about.el.querySelector('.about-card').focus(); loadCredits(); }
  else document.activeElement?.blur?.();
}
app.setAbout = setAbout;
$('aboutBtn').onclick = () => setAbout(true);
about.el.querySelector('.about-close').onclick = () => setAbout(false);
about.el.addEventListener('click', e => { if (e.target === about.el) setAbout(false); });
function loadCredits() {
  if (about.credits) return about.credits;
  const box = $('credits');
  const link = (href, text) => /^https?:\/\//.test(href || '') ? `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(text)}</a>` : esc(text);
  about.credits = fetch('credits.json').then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(C => {
    box.innerHTML = C.groups.map(g => `<h3>${esc(g.title)} (${g.items.length})</h3>` + (g.note ? `<p class="about-note">${esc(g.note)}</p>` : '') +
      '<ol>' + g.items.map(it => `<li>${link(it.source, it.title)}${it.author ? ', ' + esc(it.author) : ''}. <span class="lic">${link(it.licence_url, it.licence)}${it.changes ? '. ' + esc(it.changes) : ''}.</span></li>`).join('') + '</ol>').join('');
    return true;
  }).catch(e => { box.innerHTML = '<p class="about-note">The credits list could not be loaded.</p>'; console.warn('credits', e); about.credits = null; return false; });
  return about.credits;
}
app.loadCredits = loadCredits;

// ---------------------------------------------------------------- HUD: where am I
let whereT = 0;
function whereStep() {
  const now = performance.now(); if (now - whereT < 300) return; whereT = now;
  const p = rig.mode === 'walk' && app.walker ? app.walker.feet.clone().setZ(app.walker.feet.z + 1) : camera.position;
  const s = spaces.at(p);
  $('where').textContent = (s ? `${s.name || s.id}  ·  ${s.kind}` : (rig.mode === 'orbit' ? '' : 'outside')) + (rig.mode !== 'orbit' ? `  ·  z ${(rig.mode === 'walk' && app.walker ? app.walker.feet.z : camera.position.z).toFixed(1)} m` : '');
}

// ---------------------------------------------------------------- loop
const clock = new THREE.Timer(); let frames = 0, fpsT = performance.now();
app.renderOnce = (dtOverride) => {
  clock.update(); const dt = dtOverride ?? Math.min(clock.getDelta(), 0.1);
  rig.update(dt);
  // near plane: tight on foot, looser high in the air
  const nearW = rig.mode === 'walk' ? 0.08 : rig.mode === 'fly' ? 0.1 : THREE.MathUtils.clamp(camera.position.distanceTo(rig.orbit.target) * 0.002, 0.1, 2);
  if (Math.abs(camera.near - nearW) > 1e-4) { camera.near = nearW; camera.updateProjectionMatrix(); }
  if (!app.view) return;
  app.view.update?.(dt);
  app.view.render(dt);
};
function loop(t) {
  app._raf = 0;
  try {
    if (t) look.noteFrame(t);   // round 13: dynamic resolution watches the real frame intervals
    app.renderOnce();
    whereStep();
    frames++; const now = performance.now();
    if (now - fpsT > 1000) {
      const fps = frames * 1000 / (now - fpsT); frames = 0; fpsT = now;
      const o = app.occlusion?.stats;
      $('hud').textContent = `${fps.toFixed(0)} fps  ${((look.lastTris ?? renderer.info.render.triangles) / 1e6).toFixed(2)} M tris  ${look.lastCalls ?? renderer.info.render.calls} calls  ${rig.mode}` +
        (o && app.occlusion.enabled ? `  ·  hidden ${o.hidden}/${o.inView}` : '') + (app.assets?.stats.placed ? `  ·  statues ${app.assets.stats.placed}, ${(app.assets.stats.drawnTris / 1e6).toFixed(2)} M` : '') + (look.renderScale && look.renderScale < 1 ? `  ·  res ${Math.round(look.renderScale * 100)}%` : '');
    }
  } finally {
    if (!app.paused && !app._raf) app._raf = requestAnimationFrame(loop);   // round 13: one bad frame never stops the loop
  }
}

// capture and benchmark API (viewer/tools/capture.mjs)
app.bench = async (n = 60) => {
  // round 13: frames are separated by a return to the browser (occlusion results only arrive then) and the rAF loop is
  // held meanwhile; only the frame's own work is timed (render, then a 1-pixel read that waits for the GPU)
  const gl = renderer.getContext(), px = new Uint8Array(4), held = app.hold(true);
  const yieldNow = () => new Promise(r => setTimeout(r, 0));
  for (let i = 0; i < 4; i++) { await yieldNow(); rig.poke(); app.renderOnce(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
  const s0 = look.stats.shadowRenders;
  let worst = 0, sum = 0, tris = 0, calls = 0;
  for (let i = 0; i < n; i++) {
    await yieldNow();
    const a = performance.now(); rig.poke(); app.renderOnce(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const t = performance.now() - a; sum += t; worst = Math.max(worst, t); tris += look.lastTris; calls += look.lastCalls;
  }
  app.hold(held);
  const ms = sum / n;
  return { ms_per_frame: +ms.toFixed(2), fps: +(1000 / ms).toFixed(1), worst_ms: +worst.toFixed(1), triangles: Math.round(tris / n), calls: Math.round(calls / n),
    shadow_renders: look.stats.shadowRenders - s0, width: renderer.domElement.width, height: renderer.domElement.height,
    occ: { ...occlusion.stats }, scale: look.renderScale ?? 1, gpu: look.stats.gpuMs,
    assets: app.assets ? { placed: app.assets.stats.placed, drawnTris: app.assets.stats.drawnTris, lod: app.assets.stats.lod.slice(), lod0: app.assets.stats.lod0Loaded } : null };
};
// hold the rAF loop (benchmarks); returns the previous state
app.hold = (on) => { const was = !!app.paused; app.paused = on; if (!on && !app._raf) app._raf = requestAnimationFrame(loop); return was; };
// a walk benchmark: hold W for n frames (collision, steps, doors, shadow refits all included)
app.benchWalk = async (n = 120, dt = 1 / 30) => {
  const gl = renderer.getContext(), px = new Uint8Array(4), held = app.hold(true);
  rig.keys.add('KeyW'); const p0 = camera.position.clone(); let worst = 0, sum = 0;
  for (let i = 0; i < n; i++) {
    await new Promise(r => setTimeout(r, 0));
    const a = performance.now(); app.renderOnce(dt); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const t = performance.now() - a; sum += t; worst = Math.max(worst, t);
  }
  rig.keys.delete('KeyW'); app.hold(held);
  const ms = sum / n;
  return { ms_per_frame: +ms.toFixed(2), fps: +(1000 / ms).toFixed(1), worst_ms: +worst.toFixed(1), moved_m: +camera.position.distanceTo(p0).toFixed(2), z: +camera.position.z.toFixed(2) };
};
// a scripted walk through plan waypoints [[x, y], ...] holding W (walk mode): tests steps, doors and collision
app.walkTo = async (path, { maxFrames = 3000, dt = 1 / 30, run = false } = {}) => {
  if (rig.mode !== 'walk') setCam('walk', { silent: true });
  let i = 0, f = 0, stuck = 0, last = app.walker.feet.clone(); const trace = [];
  rig.keys.add('KeyW'); if (run) rig.keys.add('ShiftLeft');
  for (; f < maxFrames && i < path.length; f++) {
    const p = app.walker.feet, [tx, ty] = path[i];
    if (Math.hypot(tx - p.x, ty - p.y) < 0.35) { i++; continue; }
    rig.yaw = Math.atan2(ty - p.y, tx - p.x); rig.pitch = 0;
    app.renderOnce(dt);
    if (f % 15 === 0) { if (p.distanceTo(last) < 0.05) stuck++; else stuck = 0; last.copy(p); trace.push(p.toArray().map(v => +v.toFixed(2))); }
    if (stuck > 6) break;
    if (f % 10 === 0) await new Promise(r => setTimeout(r, 0));
  }
  rig.keys.delete('KeyW'); rig.keys.delete('ShiftLeft');
  return { reached: i, of: path.length, frames: f, feet: app.walker.feet.toArray().map(v => +v.toFixed(2)), stuck: stuck > 6, trace: trace.filter((_, k) => k % 4 === 0) };
};
app.glInfo = () => { const gl = renderer.getContext(), e = gl.getExtension('WEBGL_debug_renderer_info');
  return { renderer: e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) }; };
app.settle = async (frames = 30) => { for (let i = 0; i < frames; i++) { app.renderOnce(1 / 30); await new Promise(r => setTimeout(r, 0)); } };

// ---------------------------------------------------------------- start
setCam(Q.get('control') || (Q.get('view') === 'plan' ? 'orbit' : 'walk'), { silent: true });
const startView = Q.get('view') || 'shell';
app.hold(true);   // round 13: no frames drawn under the splash until the first light (loading goes faster)
app.ready = (async () => {
  let ok = await setView(startView);
  if (!ok && startView !== 'plan') { ok = await setView('plan'); }
  if (Q.has('cam')) { const v = Q.get('cam').split(',').map(Number); rig.set(v.slice(0, 3), v.slice(3, 6)); }
  if (app.loaded) await app.loaded;
  const sh = app.shell, stLod = app.stLod;
  if (sh && stLod) {   // round 13: the simplified copies for distance (lod_worker.js)
    const t = performance.now();
    if (!sh.lodOn) stLod.skip('off (?lod=0)');
    const tick = setInterval(() => stLod.progress(sh.lodDone / Math.max(1, sh.lodDone + sh.lodPending), `${sh.lodDone} pieces simplified`), 200);
    await sh.lodIdle(); clearInterval(tick);
    app.lodSeconds = (performance.now() - t) / 1000;
    if (sh.lodOn) stLod.done(`${(sh.lodTris / 1e6).toFixed(1)} M triangles of simpler copies`);
  }
  if (app.pending) await Promise.allSettled(app.pending);
  if (Q.has('cam')) { const v = Q.get('cam').split(',').map(Number); rig.set(v.slice(0, 3), v.slice(3, 6)); }
  if (Q.has('goto')) { const s = spaces.byId.get(Q.get('goto')); if (s) goToSpace(s); }
  if (Q.has('level') && app.levels) { const c = app.levels.find(c => c.name === Q.get('level')) || app.marks.find(c => c.name === Q.get('level')); if (c) goCam(c); }
  if (Q.get('checks') === '1') setChecks(true);
  if (Q.get('tint') === '1') setTint(true);
  if (Q.has('cut')) app.setCut(+Q.get('cut'));
  if (Q.get('doors') === 'open') setDoorsOpen(true);
  // every shader compiled before the first frame is seen (no stalls the first time something comes into view)
  if (!app.shell) for (const k of ['tex', 'shell', 'lod', 'glass']) if (!['done', 'skip'].includes(ST[k].rec.state)) ST[k].skip('plan view');
  const stSh = ST.shaders.start('compiling');
  // (compiled for the HDR target the frames are drawn into: tone mapping and colour space are part of a program)
  try {
    if (app.view?.scene && renderer.compileAsync) {
      const rt = renderer.getRenderTarget(); renderer.setRenderTarget(app.view.name === 'shell' ? look.hdr : null);
      const pr = renderer.compileAsync(app.view.scene, camera); renderer.setRenderTarget(rt); await pr;
      app.programs = renderer.info.programs.length;
    }
    stSh.done();
  }
  catch (e) { console.warn('compile', e); stSh.done('compiled on first use'); }
  // the first light: a few frames under the splash (shadow maps, occlusion, exposure settle)
  const stFirst = ST.first.start('the GPU takes the geometry and builds its pipelines');
  app.firstFrames = [];
  for (let i = 0; i < 8; i++) { const a = performance.now(); app.renderOnce(1 / 30); renderer.getContext().finish(); app.firstFrames.push(+(performance.now() - a).toFixed(0)); stFirst.progress((i + 1) / 8); await new Promise(r => setTimeout(r, 0)); }
  stFirst.done();
  app.hold(false);
  app.loadReport = loading.report();
  loading.finish({ instant: Q.has('capture') });
  return true;
})().catch(e => { console.error(e); loading.fail(e); app.hold(false); throw e; });
loop();
