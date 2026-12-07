// One BatchedMesh per material (round 13): every piece of that material (a chunk of the shell, later a statue LOD or
// a kit part) is one instance, and all of them are drawn by one multi-draw call. So the building can be cut into
// small pieces for occlusion culling and level of detail without paying a draw call per piece.
//
// Each instance has two visibilities: the camera's (occlusion, draw distance, LOD) and the shadows' (draw distance and
// LOD only: a piece hidden behind a wall still casts its shadow). The batch grows as pieces arrive.
import * as THREE from 'three';

export class Batch extends THREE.BatchedMesh {
  constructor(material, { name = '', instances = 64, verts = 1 << 16, indices = 3 << 16 } = {}) {
    super(instances, verts, indices, material);
    this.name = name; this.frustumCulled = false;   // each instance is culled on its own (perObjectFrustumCulled)
    this.cam = new Uint8Array(instances); this.sh = new Uint8Array(instances);
    this.tris = 0;
  }

  // add a piece (indexed BufferGeometry with the batch's attributes); returns its instance id
  addPiece(geometry, matrix = null) {
    const gid = this.addGeom(geometry);
    return this.addInstanceOf(gid, matrix, (geometry.index ? geometry.index.count : geometry.attributes.position.count) / 3);
  }

  // add a geometry (a piece, or a level of detail of one), growing the buffers when needed; returns its geometry id
  addGeom(geometry) {
    const nv = geometry.attributes.position.count, ni = geometry.index ? geometry.index.count : nv;
    const needV = this._nextVertexStart + nv, needI = this._nextIndexStart + ni;
    if (needV > this._maxVertexCount || needI > this._maxIndexCount)
      this.setGeometrySize(Math.max(needV, Math.ceil(this._maxVertexCount * 1.6)), Math.max(needI, Math.ceil(this._maxIndexCount * 1.6)));
    return this.addGeometry(geometry);
  }

  // another instance of a geometry already in the batch (instanced statues, kit parts)
  addInstanceOf(gid, matrix = null, tris = 0) {
    if (this._instanceInfo.length >= this._maxInstanceCount) {
      const n = Math.ceil(this._maxInstanceCount * 1.6) + 16;
      this.setInstanceCount(n);
      const c = new Uint8Array(n); c.set(this.cam); this.cam = c;
      const s = new Uint8Array(n); s.set(this.sh); this.sh = s;
    }
    const id = this.addInstance(gid);
    if (matrix) this.setMatrixAt(id, matrix);
    this.cam[id] = 1; this.sh[id] = 1; this.tris += tris;
    return id;
  }

  _apply(v) { const I = this._instanceInfo; for (let i = 0, n = I.length; i < n; i++) I[i].visible = v[i] === 1; }
  onBeforeRender(r, s, c, g, m, gr) { this._apply(this.cam); super.onBeforeRender(r, s, c, g, m, gr); }
  onBeforeShadow(r, o, c, sc, g, dm, gr) { this._apply(this.sh); super.onBeforeShadow(r, o, c, sc, g, dm, gr); }
}
