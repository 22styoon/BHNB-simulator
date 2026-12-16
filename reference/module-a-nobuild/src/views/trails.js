// 시간에 따른 자취(궤적). 선분과 점을 고리 버퍼에 쌓는다.
// 같은 key의 이전 위치와 이어 선분을 만들고, 너무 멀리 떨어지면(maxGap) 잇지 않는다.

import * as THREE from 'three';

export class TrailBuffer {
  constructor(capacity = 200000, { opacity = 0.85, dotSize = 3.5 } = {}) {
    this.cap = capacity;
    this.dotCap = Math.max(1000, Math.floor(capacity / 8));

    this.pos = new Float32Array(this.cap * 6);
    this.col = new Float32Array(this.cap * 6);
    const geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.colAttr = new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.posAttr);
    geo.setAttribute('color', this.colAttr);
    geo.setDrawRange(0, 0);
    this.lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({
      vertexColors: true, transparent: true, opacity, depthWrite: false,
    }));
    this.lines.frustumCulled = false;

    this.dpos = new Float32Array(this.dotCap * 3);
    this.dcol = new Float32Array(this.dotCap * 3);
    const dgeo = new THREE.BufferGeometry();
    this.dposAttr = new THREE.BufferAttribute(this.dpos, 3).setUsage(THREE.DynamicDrawUsage);
    this.dcolAttr = new THREE.BufferAttribute(this.dcol, 3).setUsage(THREE.DynamicDrawUsage);
    dgeo.setAttribute('position', this.dposAttr);
    dgeo.setAttribute('color', this.dcolAttr);
    dgeo.setDrawRange(0, 0);
    this.dots = new THREE.Points(dgeo, new THREE.PointsMaterial({
      size: dotSize, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0.95, depthWrite: false,
    }));
    this.dots.frustumCulled = false;

    this.object = new THREE.Group();
    this.object.add(this.lines, this.dots);
    this.clear();
  }

  clear() {
    this.head = 0;
    this.n = 0;
    this.dhead = 0;
    this.dn = 0;
    this.last = new Map();
    this.extra = new Map(); // key별 보조 값 (예: 이전 황경)
    this.dirty = true;
    this.lo = this.dlo = Infinity;
    this.hi = this.dhi = -1;
    this.lines.geometry.setDrawRange(0, 0);
    this.dots.geometry.setDrawRange(0, 0);
  }

  /** p: THREE.Vector3, color: THREE.Color */
  push(key, p, color, { maxGap = Infinity, dot = false, line = true } = {}) {
    const prev = this.last.get(key);
    if (prev && line) {
      const d = prev.distanceTo(p);
      if (d > 1e-6 && d <= maxGap) {
        const o = this.head * 6;
        this.pos[o] = prev.x; this.pos[o + 1] = prev.y; this.pos[o + 2] = prev.z;
        this.pos[o + 3] = p.x; this.pos[o + 4] = p.y; this.pos[o + 5] = p.z;
        this.col[o] = this.col[o + 3] = color.r;
        this.col[o + 1] = this.col[o + 4] = color.g;
        this.col[o + 2] = this.col[o + 5] = color.b;
        this.lo = Math.min(this.lo, this.head);
        this.hi = Math.max(this.hi, this.head);
        this.head = (this.head + 1) % this.cap;
        this.n = Math.min(this.n + 1, this.cap);
      }
    }
    if (prev) prev.copy(p);
    else this.last.set(key, p.clone());
    if (dot) {
      const o = this.dhead * 3;
      this.dpos[o] = p.x; this.dpos[o + 1] = p.y; this.dpos[o + 2] = p.z;
      this.dcol[o] = color.r; this.dcol[o + 1] = color.g; this.dcol[o + 2] = color.b;
      this.dlo = Math.min(this.dlo, this.dhead);
      this.dhi = Math.max(this.dhi, this.dhead);
      this.dhead = (this.dhead + 1) % this.dotCap;
      this.dn = Math.min(this.dn + 1, this.dotCap);
    }
    this.dirty = true;
  }

  /** 바뀐 구간만 GPU로 올린다 */
  commit() {
    if (!this.dirty) return;
    const upload = (attr, lo, hi, stride) => {
      if (hi < lo) return;
      attr.clearUpdateRanges();
      attr.addUpdateRange(lo * stride, (hi - lo + 1) * stride);
      attr.needsUpdate = true;
    };
    upload(this.posAttr, this.lo, this.hi, 6);
    upload(this.colAttr, this.lo, this.hi, 6);
    upload(this.dposAttr, this.dlo, this.dhi, 3);
    upload(this.dcolAttr, this.dlo, this.dhi, 3);
    this.lo = this.dlo = Infinity;
    this.hi = this.dhi = -1;
    this.lines.geometry.setDrawRange(0, this.n * 2);
    this.dots.geometry.setDrawRange(0, this.dn);
    this.dirty = false;
  }

  get empty() {
    return this.n === 0 && this.dn === 0;
  }
}
