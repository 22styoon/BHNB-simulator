// 두 화면이 함께 쓰는 three.js 부품: 별 점, 굵은 선, 격자.

import * as THREE from 'three';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { toThree, unitFromLonLat } from '../core/frames.js';
import { bvToRGB } from '../core/catalog.js';

export const FONT = '"Pretendard", "Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif';

// ------------------------------------------------------------------ 별 점

const STAR_VERT = /* glsl */ `
  attribute float mag;
  attribute vec3 color;
  uniform float magLimit;
  uniform float sizeScale;
  uniform float pixelRatio;
  uniform float fade;
  uniform float minSize;
  uniform float belowFade;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float rel = magLimit - mag;
    vAlpha = clamp(0.3 + rel * 0.45, 0.0, 1.0) * fade;
    if ((modelMatrix * vec4(position, 1.0)).y < 0.0) vAlpha *= belowFade;
    float s = minSize + max(0.0, 5.2 - mag) * 1.2;
    gl_PointSize = (rel < 0.0 || vAlpha < 0.01) ? 0.0 : s * sizeScale * pixelRatio;
    vColor = color;
  }
`;

const STAR_FRAG = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float r = length(d) * 2.0;
    if (r > 1.0) discard;
    float a = pow(smoothstep(1.0, 0.0, r), 1.7) + 0.35 * smoothstep(0.45, 0.0, r);
    gl_FragColor = vec4(vColor, clamp(a, 0.0, 1.0) * vAlpha);
  }
`;

export function makeStarMaterial({ magLimit = 6, sizeScale = 1, minSize = 1.6 } = {}) {
  return new THREE.ShaderMaterial({
    uniforms: {
      magLimit: { value: magLimit },
      sizeScale: { value: sizeScale },
      pixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      fade: { value: 1 },
      minSize: { value: minSize },
      belowFade: { value: 1 }, // 장면 y<0(지평선 아래)에 있는 별의 밝기 배율
    },
    vertexShader: STAR_VERT,
    fragmentShader: STAR_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

/** 별 목록 전체를 반지름 radius 구면 위의 점으로 (EQJ 좌표, three 축) */
export function makeStarPoints(catalog, radius, material) {
  const n = catalog.count;
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const mag = new Float32Array(n);
  const t = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    toThree(catalog.starVec(i), t).multiplyScalar(radius);
    pos.set([t.x, t.y, t.z], i * 3);
    col.set(bvToRGB(catalog.bv[i]), i * 3);
    mag[i] = catalog.mag[i];
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('mag', new THREE.BufferAttribute(mag, 1));
  const pts = new THREE.Points(geo, material);
  pts.frustumCulled = false;
  return pts;
}

/** 위치를 매 프레임 바꾸는 작은 점 집합 (행성, 시차 별 등) */
export function makeDynamicPoints(count, material) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('mag', new THREE.BufferAttribute(new Float32Array(count).fill(99), 1).setUsage(THREE.DynamicDrawUsage));
  const pts = new THREE.Points(geo, material);
  pts.frustumCulled = false;
  return pts;
}

// ------------------------------------------------------------------ 굵은 선

/** positions: [x0,y0,z0, x1,y1,z1, ...] (선분 끝점 쌍, three 좌표) */
export function fatSegments(positions, { color = 0xffffff, width = 1.5, opacity = 1, dashed = false, depthTest = true } = {}) {
  const geo = new LineSegmentsGeometry();
  geo.setPositions(positions.length ? positions : [0, 0, 0, 0, 0, 0]);
  const mat = new LineMaterial({
    color, linewidth: width, transparent: opacity < 1 || dashed, opacity, dashed,
    dashSize: 2, gapSize: 1.5, depthWrite: false, depthTest,
  });
  const line = new LineSegments2(geo, mat);
  if (dashed) line.computeLineDistances();
  line.frustumCulled = false;
  return line;
}

export function setFatPositions(line, positions) {
  line.geometry.dispose();
  const geo = new LineSegmentsGeometry();
  geo.setPositions(positions.length ? positions : [0, 0, 0, 0, 0, 0]);
  line.geometry = geo;
  if (line.material.dashed) line.computeLineDistances();
}

/** 장면 안의 모든 굵은 선 재질에 화면 해상도를 알려 준다 */
export function setLineResolution(root, w, h) {
  root.traverse((o) => {
    if (o.material && o.material.isLineMaterial) o.material.resolution.set(w, h);
  });
}

// ------------------------------------------------------------------ 격자와 원

/** 경도형·위도형 격자 선분 (천문 좌표 → three, 반지름 r) */
export function gridPositions(r, { latStep = 15, lonStep = 15, latMax = 90, skipLat0 = false, seg = 2 } = {}) {
  const out = [];
  const t0 = new THREE.Vector3();
  const t1 = new THREE.Vector3();
  const push = (a, b) => {
    toThree(a, t0).multiplyScalar(r);
    toThree(b, t1).multiplyScalar(r);
    out.push(t0.x, t0.y, t0.z, t1.x, t1.y, t1.z);
  };
  for (let lat = -90 + latStep; lat < 90; lat += latStep) {
    if (skipLat0 && Math.abs(lat) < 1e-9) continue;
    for (let lon = 0; lon < 360; lon += seg) push(unitFromLonLat(lon, lat), unitFromLonLat(lon + seg, lat));
  }
  for (let lon = 0; lon < 360; lon += lonStep) {
    for (let lat = -latMax; lat < latMax; lat += seg) {
      push(unitFromLonLat(lon, lat), unitFromLonLat(lon, Math.min(lat + seg, latMax)));
    }
  }
  return out;
}

/** 대원·소원: fn(t) → 천문 단위벡터, t는 0..1 */
export function curvePositions(r, fn, n = 180, closed = true) {
  const out = [];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const steps = closed ? n : n - 1; // 선분 수
  for (let k = 0; k < steps; k++) {
    const ta = k / steps;
    const tb = closed ? ((k + 1) % n) / n : (k + 1) / steps;
    toThree(fn(ta), a).multiplyScalar(r);
    toThree(fn(tb), b).multiplyScalar(r);
    out.push(a.x, a.y, a.z, b.x, b.y, b.z);
  }
  return out;
}

export function latCircle(r, lat, n = 180) {
  return curvePositions(r, (t) => unitFromLonLat(t * 360, lat), n, true);
}

// ------------------------------------------------------------------ 텍스처

export function radialTexture(stops, size = 128) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, col] of stops) grd.addColorStop(o, col);
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 시드 고정 난수 (배경 별 생성용) */
export function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
