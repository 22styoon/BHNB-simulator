// 적도의의 두 축과 하늘의 방향. 화면과 상관없는 계산만 둔다 (tests/kinematics.test.ts)
// 극축 좌표: z = 하늘의 북극, -y = 자오선과 천구 적도가 만나는 쪽, +x = 동. 각은 모두 도.
//   적경축 회전 ra = 0: 추가 바로 아래, 경통이 위.  적위축 회전 dec = 0: 경통이 북극을 향한다.
export const D2R = Math.PI / 180;
const sin = (d: number) => Math.sin(d * D2R);
const cos = (d: number) => Math.cos(d * D2R);
export const wrap180 = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;

export type Vec3 = [number, number, number];
export interface Axes {
  ra: number;
  dec: number;
}
export interface Sky {
  /** 시간각(도, 서쪽이 +) */
  ha: number;
  /** 적위(도) */
  decl: number;
}

/** 경통이 향하는 방향 (극축 좌표의 단위벡터) */
export function tubeDirection({ ra, dec }: Axes): Vec3 {
  return [-sin(dec) * cos(ra), -sin(dec) * sin(ra), cos(dec)];
}
/** 두 축의 각 → 시간각과 적위 */
export function axesToSky(a: Axes): Sky {
  const [x, y, z] = tubeDirection(a);
  const decl = Math.asin(Math.max(-1, Math.min(1, z))) / D2R;
  const ha = Math.hypot(x, y) < 1e-9 ? wrap180(90 - a.ra) : Math.atan2(-x, -y) / D2R;
  return { ha, decl };
}
/**
 * 시간각과 적위 → 두 축의 각. 자오선 서쪽 하늘은 경통이 가대 동쪽에, 동쪽 하늘은 서쪽에 온다.
 * 그래야 추가 경통보다 늘 아래(또는 수평)에 있다.
 */
export function skyToAxes({ ha, decl }: Sky): Axes {
  const h = wrap180(ha);
  return h >= 0 ? { ra: 90 - h, dec: 90 - decl } : { ra: -90 - h, dec: decl - 90 };
}
/** 극축 좌표 → 지평 좌표 (동, 북, 위). alt = 극축 고도, az = 극축 방위(북에서 동으로) */
export function polarToHorizon([x, y, z]: Vec3, alt: number, az = 0): Vec3 {
  const n = y * sin(alt) + z * cos(alt);
  const u = -y * cos(alt) + z * sin(alt);
  return [x * cos(az) + n * sin(az), n * cos(az) - x * sin(az), u];
}
export function altAz([e, n, u]: Vec3): { alt: number; az: number } {
  return { alt: Math.asin(Math.max(-1, Math.min(1, u))) / D2R, az: (Math.atan2(e, n) / D2R + 360) % 360 };
}
/** 극축이 하늘의 북극에서 벗어난 각 */
export function polarError(alt: number, az: number, siteLat: number): number {
  const c = sin(alt) * sin(siteLat) + cos(alt) * cos(siteLat) * cos(az);
  return Math.acos(Math.max(-1, Math.min(1, c))) / D2R;
}
/** 시간각을 시·분으로 (서쪽이 +) */
export function haText(ha: number): string {
  const m = Math.round(Math.abs(ha) * 4);
  return `${ha < -0.125 ? '−' : ''}${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}
export function signed(v: number, digits = 1): string {
  const s = Math.abs(v).toFixed(digits);
  return `${v < 0 && +s !== 0 ? '−' : '+'}${s}`;
}

/** 두 선분 사이의 가장 짧은 거리 (경통과 삼각대가 닿는지 볼 때) */
export function segmentDistance(p1: Vec3, q1: Vec3, p2: Vec3, q2: Vec3): number {
  const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  const d1 = sub(q1, p1);
  const d2 = sub(q2, p2);
  const r = sub(p1, p2);
  const a = dot(d1, d1);
  const e = dot(d2, d2);
  const f = dot(d2, r);
  const c = dot(d1, r);
  const b = dot(d1, d2);
  const den = a * e - b * b;
  let s = den > 1e-12 ? clamp((b * f - c * e) / den) : 0;
  let t = (b * s + f) / e;
  if (t < 0) {
    t = 0;
    s = clamp(-c / a);
  } else if (t > 1) {
    t = 1;
    s = clamp((b - c) / a);
  }
  return Math.hypot(...([0, 1, 2].map((i) => r[i] + d1[i] * s - d2[i] * t) as Vec3));
}
