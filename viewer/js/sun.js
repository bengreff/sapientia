// Sun position from date and solar hour, at LATITUDE, turned into model axes by AXIS_AZIMUTH.
// Model +x points to compass bearing AXIS_AZIMUTH; +y is 90 degrees anticlockwise of +x (north-ish).
import * as THREE from 'three';

const R = Math.PI / 180;

export function dayOfYear(dateStr) {
  const d = new Date(dateStr + 'T12:00:00Z');
  return Math.round((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000) + 1;
}

// returns { alt, bearing } in degrees (bearing clockwise from north) for local solar time `hour`
export function solar(dateStr, hour, latitude) {
  const n = dayOfYear(dateStr);
  const decl = 23.44 * Math.sin(2 * Math.PI * (284 + n) / 365) * R;
  const H = 15 * (hour - 12) * R, phi = latitude * R;
  const sinAlt = Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.cos(H);
  const alt = Math.asin(sinAlt);
  const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(decl) * Math.cos(phi)) + Math.PI; // from north, clockwise
  return { alt: alt / R, bearing: ((az / R) % 360 + 360) % 360 };
}

// unit vector pointing at the sun, in model axes
export function sunVector(dateStr, hour, C) {
  const { alt, bearing } = solar(dateStr, hour, C.LATITUDE);
  const theta = (C.AXIS_AZIMUTH - bearing) * R; // model angle anticlockwise from +x
  const a = alt * R;
  return { v: new THREE.Vector3(Math.cos(a) * Math.cos(theta), Math.cos(a) * Math.sin(theta), Math.sin(a)), alt, bearing };
}

// direct sun colour and illuminance factor after the atmosphere (simple air-mass model, Kasten-Young)
export function sunLight(altDeg) {
  if (altDeg <= -1) return { color: new THREE.Color(0, 0, 0), k: 0 };
  const z = (90 - Math.max(altDeg, -0.9)) * R;
  const am = 1 / (Math.cos(z) + 0.50572 * Math.pow(96.07995 - z / R, -1.6364));
  // Rayleigh-ish extinction per channel (R, G, B), per air mass
  const tau = [0.10, 0.20, 0.42];
  const c = tau.map(t => Math.exp(-t * am));
  const k = Math.max(...c);
  return { color: new THREE.Color(c[0] / k, c[1] / k, c[2] / k), k: k * THREE.MathUtils.smoothstep(altDeg, -1, 3) };
}
