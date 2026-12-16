// 좌표 변환 도구. 모든 벡터는 단위가 AU이거나 단위 벡터이며,
// 기준 좌표계는 J2000 적도 좌표(EQJ)와 J2000 황도 좌표(ECL)입니다.
// 세차운동은 중학교 수준에서 무시합니다.

export type Vec3 = [number, number, number];

export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;
/** J2000 황도 경사각 (도) */
export const OBLIQUITY = 23.4392911;
const cosE = Math.cos(OBLIQUITY * DEG);
const sinE = Math.sin(OBLIQUITY * DEG);

export const norm = (v: Vec3): number => Math.hypot(v[0], v[1], v[2]);
export const scale = (v: Vec3, s: number): Vec3 => [v[0] * s, v[1] * s, v[2] * s];
export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const unit = (v: Vec3): Vec3 => {
  const n = norm(v);
  return n > 0 ? [v[0] / n, v[1] / n, v[2] / n] : [0, 0, 0];
};
export const wrap360 = (d: number): number => ((d % 360) + 360) % 360;
/** -180 ~ 180 범위로 */
export const wrap180 = (d: number): number => wrap360(d + 180) - 180;

/** 두 단위 벡터 사이 각 (도) */
export function angleBetween(a: Vec3, b: Vec3): number {
  // 작은 각에서도 정확하도록 atan2 사용
  return Math.atan2(norm(cross(a, b)), dot(a, b)) * RAD;
}

/** 구면 좌표(경도형, 위도형; 도) → 단위 벡터 */
export function sphToVec(lonDeg: number, latDeg: number): Vec3 {
  const l = lonDeg * DEG;
  const b = latDeg * DEG;
  return [Math.cos(b) * Math.cos(l), Math.cos(b) * Math.sin(l), Math.sin(b)];
}

/** 벡터 → [경도형 0~360, 위도형] (도) */
export function vecToSph(v: Vec3): [number, number] {
  const n = norm(v);
  return [wrap360(Math.atan2(v[1], v[0]) * RAD), Math.asin(Math.max(-1, Math.min(1, v[2] / n))) * RAD];
}

export function eqjToEcl(v: Vec3): Vec3 {
  return [v[0], cosE * v[1] + sinE * v[2], -sinE * v[1] + cosE * v[2]];
}

export function eclToEqj(v: Vec3): Vec3 {
  return [v[0], cosE * v[1] - sinE * v[2], sinE * v[1] + cosE * v[2]];
}

/** z축 회전 */
export function rotZ(v: Vec3, deg: number): Vec3 {
  const c = Math.cos(deg * DEG);
  const s = Math.sin(deg * DEG);
  return [c * v[0] - s * v[1], s * v[0] + c * v[1], v[2]];
}

/**
 * 적도 좌표 단위벡터 → 지평 좌표 벡터.
 * 지평 벡터 성분: x = 동쪽, y = 북쪽, z = 천정.
 * lstDeg: 지방항성시(도), latDeg: 관측지 위도(도)
 */
export function eqToHorVec(v: Vec3, lstDeg: number, latDeg: number): Vec3 {
  // 시간각 좌표계로 회전: 관측지 자오선을 x축으로
  const h = rotZ(v, -lstDeg); // x: 자오선(남중 방향의 적도면 성분), y: 동쪽
  const phi = latDeg * DEG;
  const sp = Math.sin(phi);
  const cp = Math.cos(phi);
  const east = h[1];
  const north = -sp * h[0] + cp * h[2];
  const up = cp * h[0] + sp * h[2];
  return [east, north, up];
}

/** 지평 벡터 → 적도 좌표 단위벡터 (eqToHorVec의 역변환) */
export function horToEqVec(hv: Vec3, lstDeg: number, latDeg: number): Vec3 {
  const phi = latDeg * DEG;
  const sp = Math.sin(phi);
  const cp = Math.cos(phi);
  const [east, north, up] = hv;
  const hx = -sp * north + cp * up;
  const hz = cp * north + sp * up;
  return rotZ([hx, east, hz], lstDeg);
}

/** 지평 벡터 → [방위각(북=0, 동=90), 고도] (도) */
export function horVecToAltAz(hv: Vec3): { az: number; alt: number } {
  const az = wrap360(Math.atan2(hv[0], hv[1]) * RAD);
  const alt = Math.asin(Math.max(-1, Math.min(1, hv[2] / norm(hv)))) * RAD;
  return { az, alt };
}

export function altAzToHorVec(az: number, alt: number): Vec3 {
  const a = az * DEG;
  const h = alt * DEG;
  return [Math.cos(h) * Math.sin(a), Math.cos(h) * Math.cos(a), Math.sin(h)];
}

/** 각도(도)를 "12° 34′ 56″" 형태로 */
export function fmtAngle(deg: number, withSec = false): string {
  const sign = deg < 0 ? '−' : '';
  let a = Math.abs(deg);
  let d = Math.floor(a);
  a = (a - d) * 60;
  let m = Math.floor(a);
  let s = (a - m) * 60;
  if (!withSec) {
    m = Math.round(a);
    if (m === 60) {
      d += 1;
      m = 0;
    }
    return `${sign}${d}° ${String(m).padStart(2, '0')}′`;
  }
  s = Math.round(s);
  if (s === 60) {
    m += 1;
    s = 0;
  }
  if (m === 60) {
    d += 1;
    m = 0;
  }
  return `${sign}${d}° ${String(m).padStart(2, '0')}′ ${String(s).padStart(2, '0')}″`;
}

/** 작은 각을 사람이 읽기 좋게 */
export function fmtSmallAngle(deg: number): string {
  const a = Math.abs(deg);
  if (a >= 1) return `${a.toFixed(2)}°`;
  if (a * 60 >= 1) return `${(a * 60).toFixed(2)}′`;
  return `${(a * 3600).toFixed(3)}″`;
}
