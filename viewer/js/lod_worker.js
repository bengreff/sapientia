// Level of detail (round 13): simplified copies of a piece of geometry, made off the main thread with meshoptimizer.
// In: { id, pos: Float32Array, nrm: Float32Array, idx: Uint32Array, errs: [metres, ...] }
// Out: { id, lods: [{ pos, nrm, idx, err }] }: one compacted mesh per error asked for, coarsest last; a level that
// would not save at least a fifth of the triangles of the one before is left out.
import { MeshoptSimplifier as M } from '../vendor/meshoptimizer/meshopt_simplifier.js';

const ready = M.ready;
onmessage = async (e) => {
  await ready;
  const { id, pos, nrm, idx, errs } = e.data;
  const lods = [], transfer = [];
  let prevCount = idx.length;
  const scale = M.getScale(pos, 3) || 1;
  for (const err of errs) {
    let out, got;
    if (err >= 0.5) {                       // far: vertex clustering, which also merges and drops whole small parts
      [out, got] = M.simplifySloppy(idx, pos, 3, null, 0, err / scale); got *= scale;
    } else {
      [out, got] = M.simplify(idx, pos, 3, 0, err, ['LockBorder', 'ErrorAbsolute', 'Prune']);
    }
    if (out.length > prevCount * 0.8) continue;   // not worth a level
    prevCount = out.length;
    // compact: only the vertices this level uses
    const map = new Int32Array(pos.length / 3).fill(-1); let nv = 0;
    for (let i = 0; i < out.length; i++) { const v = out[i]; if (map[v] < 0) map[v] = nv++; }
    const P = new Float32Array(nv * 3), N = new Float32Array(nv * 3), I = new Uint32Array(out.length);
    for (let v = 0; v < map.length; v++) { const o = map[v]; if (o < 0) continue; P[o * 3] = pos[v * 3]; P[o * 3 + 1] = pos[v * 3 + 1]; P[o * 3 + 2] = pos[v * 3 + 2]; N[o * 3] = nrm[v * 3]; N[o * 3 + 1] = nrm[v * 3 + 1]; N[o * 3 + 2] = nrm[v * 3 + 2]; }
    for (let i = 0; i < out.length; i++) I[i] = map[out[i]];
    lods.push({ pos: P, nrm: N, idx: I, err, got });   // switched by the error asked for (the achieved one is an estimate)
    transfer.push(P.buffer, N.buffer, I.buffer);
    if (out.length === 0) break;
  }
  postMessage({ id, lods }, transfer);
};
