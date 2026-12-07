// Cameras (round 7): game-style walk and fly (WASD and mouse look with pointer lock), and an orbit view for the whole
// building. Fly passes through walls; walk uses the walker (gravity, collision, steps). Project axes: z up.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { BODY } from './walker.js';

const LOOK = 0.0022;   // radians per pixel of mouse movement

export class CameraRig {
  constructor(camera, dom) {
    this.camera = camera; this.dom = dom; this.mode = 'orbit'; this.walker = null;
    this.orbit = new OrbitControls(camera, dom);
    this.orbit.enableDamping = true; this.orbit.dampingFactor = 0.12; this.orbit.screenSpacePanning = false;
    this.orbit.maxDistance = 4000; this.orbit.zoomToCursor = true;
    this.keys = new Set(); this.yaw = 0; this.pitch = 0; this.flySpeed = 12;
    this.dragging = false; this.moved = 0; this.lastMove = performance.now();
    this.locked = false; this.paused = false;   // round 23: paused while the About panel is open (no keys, no mouse look)
    addEventListener('keydown', e => { if (!isTyping(e) && !this.paused) this.keys.add(e.code); });
    addEventListener('keyup', e => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    dom.addEventListener('pointerdown', e => { if (this.paused) return; this.dragging = true; this.px = e.clientX; this.py = e.clientY; this.moved = 0; });
    addEventListener('pointerup', () => { this.dragging = false; });
    addEventListener('pointermove', e => {
      if (this.paused) return;
      if (this.mode === 'orbit') { if (this.dragging) this.moved += Math.abs(e.movementX) + Math.abs(e.movementY); return; }
      let dx, dy;
      if (this.locked) { dx = e.movementX; dy = e.movementY; }
      else if (this.dragging) { dx = e.clientX - this.px; dy = e.clientY - this.py; this.px = e.clientX; this.py = e.clientY; this.moved += Math.abs(dx) + Math.abs(dy); }
      else return;
      this.yaw -= dx * LOOK; this.pitch = THREE.MathUtils.clamp(this.pitch - dy * LOOK, -1.5, 1.5); this.poke();
    });
    dom.addEventListener('wheel', e => {
      if (this.paused) return;
      if (this.mode === 'fly') { this.flySpeed = THREE.MathUtils.clamp(this.flySpeed * (e.deltaY > 0 ? 0.85 : 1.18), 0.5, 400); this.onSpeed?.(this.flySpeed); }
      this.poke();
    }, { passive: true });
    document.addEventListener('pointerlockchange', () => { this.locked = document.pointerLockElement === dom; this.onLock?.(this.locked); });
    this.orbit.addEventListener('change', () => this.poke());
  }
  poke() { this.lastMove = performance.now(); }
  lock() { if (this.mode !== 'orbit' && !this.locked && !this.paused) this.dom.requestPointerLock?.()?.catch?.(() => {}); }
  unlock() { if (this.locked) document.exitPointerLock(); }
  // round 23: hold all input (the About panel): keys released, mouse freed, orbit off
  pause(on) {
    this.paused = on; this.keys.clear(); this.dragging = false;
    if (on) this.unlock();
    this.orbit.enabled = !on && this.mode === 'orbit';
    this.poke();
  }

  setMode(mode, { target } = {}) {
    const prev = this.mode; this.mode = mode; this.orbit.enabled = mode === 'orbit' && !this.paused;
    const d = new THREE.Vector3(); this.camera.getWorldDirection(d);
    if (mode !== 'orbit') {
      this.yaw = Math.atan2(d.y, d.x); this.pitch = Math.asin(THREE.MathUtils.clamp(d.z, -1, 1));
      if (mode === 'walk' && this.walker) {
        const feet = this.camera.position.clone(); feet.z -= prev === 'walk' ? BODY.eye : 0.2;
        this.walker.place(feet);
      }
    } else {
      this.unlock();
      this.orbit.target.copy(target || this.camera.position.clone().addScaledVector(d, 40));
      this.orbit.update();
    }
    this.poke();
  }

  // position + look-at target (URLs, capture, "go to")
  set(pos, target, { feet = false } = {}) {
    const p = new THREE.Vector3(...pos), t = new THREE.Vector3(...target);
    if (this.mode === 'walk' && this.walker) {
      this.walker.place(feet ? p : p.clone().setZ(p.z - BODY.eye), { search: 6 });
      p.copy(this.walker.feet).setZ(this.walker.feet.z + BODY.eye);
    }
    this.camera.position.copy(p); this.orbit.target.copy(t); this.camera.lookAt(t);
    const d = t.clone().sub(p).normalize();
    this.yaw = Math.atan2(d.y, d.x); this.pitch = Math.asin(THREE.MathUtils.clamp(d.z, -1, 1));
    this.orbit.update(); this.poke();
  }

  update(dt) {
    if (this.mode === 'orbit') { this.orbit.update(); return; }
    const k = this.keys, run = k.has('ShiftLeft') || k.has('ShiftRight');
    const fwd = new THREE.Vector3(Math.cos(this.yaw), Math.sin(this.yaw), 0);
    const right = new THREE.Vector3(Math.sin(this.yaw), -Math.cos(this.yaw), 0);
    const v = new THREE.Vector3();
    if (k.has('KeyW') || k.has('ArrowUp')) v.add(fwd);
    if (k.has('KeyS') || k.has('ArrowDown')) v.sub(fwd);
    if (k.has('KeyD') || k.has('ArrowRight')) v.add(right);
    if (k.has('KeyA') || k.has('ArrowLeft')) v.sub(right);
    if (this.mode === 'fly') {
      // fly along the view (pitch included), Space or E up, C or Q down
      const look = new THREE.Vector3(Math.cos(this.yaw) * Math.cos(this.pitch), Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch));
      const f = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
      const m = look.multiplyScalar(f).add(right.clone().multiplyScalar((k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0)));
      if (k.has('Space') || k.has('KeyE')) m.z += 1;
      if (k.has('KeyC') || k.has('KeyQ')) m.z -= 1;
      if (m.lengthSq() > 0) { this.camera.position.addScaledVector(m.normalize(), this.flySpeed * (run ? 4 : 1) * dt); this.poke(); }
    } else if (this.walker) {
      const sp = run ? BODY.run : BODY.walk;
      if (v.lengthSq() > 0) { v.normalize().multiplyScalar(sp); this.poke(); }
      const jump = k.has('Space');
      const before = this.walker.feet.clone();
      this.walker.update(dt, v, jump);
      if (before.distanceToSquared(this.walker.feet) > 1e-8) this.poke();
      this.camera.position.set(this.walker.feet.x, this.walker.feet.y, this.walker.feet.z + BODY.eye);
    }
    const look = new THREE.Vector3(Math.cos(this.yaw) * Math.cos(this.pitch), Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch));
    this.camera.lookAt(this.camera.position.clone().add(look));
  }
}

export function isTyping(e) { const t = e.target; return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable); }
