// MOUNT-01 · 적도의식·경위대식 가대의 카메라 영상과 시야 회전. 렌더링과 분리한 순수 계산.
//
// 단위: 함수 경계의 각도는 도(°), 시간은 초(s). 삼각함수 안에서만 라디안.
// 좌표: 관측자 지평 벡터 x = 동, y = 북, z = 천정 (coords.ts와 같음). 시간각 H = LST − RA, 서쪽 +.
//   H(t) = H₀ + 360°·t / T   (T = 항성일, constants.ts)
//
// 시차각 (지시서 식, 서쪽에서 +)
//   q = atan2(cos φ sin H, sin φ cos δ − cos φ sin δ cos H)
//
// 화면 회전은 위 식을 그대로 그리지 않고 3차원 기준축으로 따로 구한다.
//   s  = 목표 방향(시선)
//   n  = 하늘의 북쪽 = ∂s/∂δ (적위가 커지는 방향). |δ| < 90°이면 천구 북극 방향을 시선에 수직인 면에 투영한 것과 같다.
//        천구 극(|δ| = 90°)에서도 시간권 방향으로 정의되므로 적도의 카메라 자세가 끊기지 않는다.
//   e  = 하늘의 동쪽 = n × s
//   zt = 천정 방향을 시선에 수직인 면에 투영해 정규화한 것 (천정·천저에서는 정의되지 않음)
//   ψ  = n에서 zt까지 e 쪽으로 잰 각 = atan2(zt·e, zt·n). |δ| < 90°이면 ψ = q (테스트로 확인).
//
// 카메라 (광학 반전 없음, 하늘을 안에서 본 그대로: 북쪽이 위면 동쪽이 왼쪽)
//   센서 위쪽 u = cos A · n + sin A · e   (A = 센서 위쪽의 방향각, n에서 e 쪽으로)
//   센서 오른쪽 r = s × u
//   접평면 좌표 X = (d·r)/(d·s), Y = (d·u)/(d·s)   (d = 별 방향, 정확한 gnomonic 투영)
//   화소: x = W/2 + X·k, y = H/2 − Y·k, k = (W/2)/tan(가로 시야/2)   (화소 y는 아래로 +)
//   적도의: A = ψ(기준 시각)로 고정 → 별 배열이 시간에 따라 변하지 않는다.
//   경위대: A = ψ(t) (센서 위쪽이 늘 천정 쪽) → 기준 시각 이후 Δψ만큼 하늘이 센서 위에서 돈다.
//   디로테이터: 경위대 센서를 −Δψ만큼 돌려 A = ψ(기준)으로 되돌린다.
import { SIDEREAL_DAY_S } from './constants';
import { DEG, RAD, cross, dot, eqToHorVec, sphToVec, wrap180, type Vec3 } from './coords';

export interface MountParams {
  latDeg: number;
  decDeg: number;
  /** t = 0일 때의 시간각 [°] */
  h0Deg: number;
}

export interface MountInstant {
  t: number;
  haDeg: number;
  altDeg: number;
  azDeg: number;
  s: Vec3;
  n: Vec3;
  e: Vec3;
  /** 천정 방향 투영. 시선이 천정·천저면 null */
  zt: Vec3 | null;
  /** 지시서 식의 시차각 [°]. 천정이거나 천구 극이라 정의되지 않으면 null */
  q: number | null;
  /** 기준축으로 잰 n→zt 각 [°]. zt가 없으면 null */
  psi: number | null;
  /** 천정까지의 각거리 [°] */
  zenithDistDeg: number;
}

/** 경위대가 천정 가까이에서 따라가지 못한다고 보는 기본 한계 [°]. 수학적 특이점(0°)과 따로 둔다. */
export const ALTAZ_ZENITH_LIMIT_DEG = 0.25;

/** 내보낸 그림·설정에 적는 계산 규약 판 */
export const MOUNT_MODEL_VERSION = 'MOUNT-01 v1';

const EPS = 1e-12;
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const len = (v: Vec3) => Math.hypot(v[0], v[1], v[2]);

export const hourAngleAt = (p: MountParams, t: number) => p.h0Deg + (360 * t) / SIDEREAL_DAY_S;

/** 목표의 시선 방향 (지평 벡터) */
export function sightVec(latDeg: number, decDeg: number, haDeg: number): Vec3 {
  return eqToHorVec(sphToVec(0, decDeg), haDeg, latDeg);
}

/** 지시서 식의 시차각 [°]. 분자·분모가 모두 0에 가까우면(천정, 또는 극에서 극을 볼 때) null. */
export function parallacticAngle(latDeg: number, decDeg: number, haDeg: number): number | null {
  if (Math.abs(decDeg) >= 90 - 1e-9) return null; // 천구 극: 하늘의 북쪽이 정의되지 않는다
  const f = latDeg * DEG, d = decDeg * DEG, h = haDeg * DEG;
  const y = Math.cos(f) * Math.sin(h);
  const x = Math.sin(f) * Math.cos(d) - Math.cos(f) * Math.sin(d) * Math.cos(h);
  if (Math.hypot(x, y) < 1e-10) return null;
  return Math.atan2(y, x) * RAD;
}

/** 시각 t의 목표 상태와 기준축 */
export function mountState(p: MountParams, t: number): MountInstant {
  const haDeg = hourAngleAt(p, t);
  const s = sightVec(p.latDeg, p.decDeg, haDeg);
  const d = p.decDeg * DEG;
  // ∂s/∂δ: 적도 좌표(적경 0)에서 (−sin δ, 0, cos δ)를 같은 회전으로 옮긴다. 회전이므로 길이는 1.
  const n = eqToHorVec([-Math.sin(d), 0, Math.cos(d)], haDeg, p.latDeg);
  const e = cross(n, s);
  const z: Vec3 = [0, 0, 1];
  const zs = dot(z, s);
  const ztRaw: Vec3 = [z[0] - zs * s[0], z[1] - zs * s[1], z[2] - zs * s[2]];
  const zl = len(ztRaw);
  const zt: Vec3 | null = zl < 1e-9 ? null : [ztRaw[0] / zl, ztRaw[1] / zl, ztRaw[2] / zl];
  const altDeg = Math.asin(clamp(s[2], -1, 1)) * RAD;
  const azDeg = ((Math.atan2(s[0], s[1]) * RAD) % 360 + 360) % 360;
  return {
    t, haDeg, altDeg, azDeg, s, n, e, zt,
    q: parallacticAngle(p.latDeg, p.decDeg, haDeg),
    psi: zt ? Math.atan2(dot(zt, e), dot(zt, n)) * RAD : null,
    zenithDistDeg: 90 - altDeg,
  };
}

// ---------- 구간 판정 ----------

export interface IntervalStatus {
  minAltDeg: number;
  maxAltDeg: number;
  /** 구간 안에서 지평선 아래로 내려가는가 (고도 < 0) */
  belowHorizon: boolean;
  /** 구간 안에서 경위대 천정 한계 안으로 들어가는가 */
  altazLimited: boolean;
  /** 구간 안에 상중천(H = 0°)이 있는가 */
  passesTransit: boolean;
}

/**
 * [tA, tB] 동안 목표 고도의 최소·최대. 고도는 cos H만의 함수이므로
 * 양 끝과 구간 안의 상중천(H ≡ 0°)·하중천(H ≡ 180°)만 보면 된다.
 */
export function intervalStatus(p: MountParams, tA: number, tB: number, limitDeg = ALTAZ_ZENITH_LIMIT_DEG): IntervalStatus {
  const [a, b] = [hourAngleAt(p, Math.min(tA, tB)), hourAngleAt(p, Math.max(tA, tB))];
  const cosA = Math.cos(a * DEG), cosB = Math.cos(b * DEG);
  const has = (k: number) => Math.ceil((a - k) / 360 - 1e-12) <= Math.floor((b - k) / 360 + 1e-12);
  const passesTransit = has(0);
  const maxCos = passesTransit ? 1 : Math.max(cosA, cosB);
  const minCos = has(180) ? -1 : Math.min(cosA, cosB);
  const f = p.latDeg * DEG, d = p.decDeg * DEG;
  const alt = (c: number) => Math.asin(clamp(Math.sin(f) * Math.sin(d) + Math.cos(f) * Math.cos(d) * c, -1, 1)) * RAD;
  const minAltDeg = alt(minCos), maxAltDeg = alt(maxCos);
  return {
    minAltDeg, maxAltDeg, passesTransit,
    belowHorizon: minAltDeg < 0,
    altazLimited: 90 - maxAltDeg < limitDeg,
  };
}

// ---------- 연속 회전각 (unwrap) ----------

/**
 * tA에서 tB까지 ψ의 연속 변화 [°]와 지나간 회전 경로 길이 [°].
 * 이웃한 표본의 차가 45°를 넘으면 구간을 나누어, ±180° 경계에서 가짜 360° 점프가 생기지 않게 한다.
 * 도중에 ψ가 정의되지 않으면(천정 통과) null.
 */
export function unwrapPsi(p: MountParams, tA: number, tB: number): { deltaDeg: number; pathDeg: number } | null {
  if (tA === tB) {
    return mountState(p, tA).psi === null ? null : { deltaDeg: 0, pathDeg: 0 };
  }
  const span = Math.abs(hourAngleAt(p, tB) - hourAngleAt(p, tA));
  const n0 = Math.max(8, Math.ceil(span / 1)); // 시간각 1°마다 (약 4분)
  let delta = 0, path = 0;
  const psiAt = (t: number) => mountState(p, t).psi;
  function seg(t0: number, a0: number, t1: number, a1: number, depth: number): boolean {
    const step = wrap180(a1 - a0);
    if (Math.abs(step) <= 45 || depth >= 40) {
      if (Math.abs(step) > 90) return false; // 나눠도 줄지 않으면 특이점을 지난 것
      delta += step;
      path += Math.abs(step);
      return true;
    }
    const tm = (t0 + t1) / 2;
    const am = psiAt(tm);
    if (am === null) return false;
    return seg(t0, a0, tm, am, depth + 1) && seg(tm, am, t1, a1, depth + 1);
  }
  let t0 = tA;
  let a0 = psiAt(tA);
  if (a0 === null) return null;
  for (let i = 1; i <= n0; i++) {
    const t1 = tA + ((tB - tA) * i) / n0;
    const a1 = psiAt(t1);
    if (a1 === null || !seg(t0, a0, t1, a1, 0)) return null;
    t0 = t1;
    a0 = a1;
  }
  return { deltaDeg: delta, pathDeg: path };
}

export type RotationInvalid = 'below-horizon' | 'altaz-limit' | 'undefined';

/**
 * 기준 시각 tRef 이후 경위대 센서 위에서 하늘이 돈 각 Δψ [°].
 * 기준부터 지금까지 한 번이라도 지평선 아래였거나 경위대 한계 안이었으면 이어진 추적이 아니므로 값을 만들지 않는다.
 */
export function rotationSince(p: MountParams, tRef: number, t: number, limitDeg = ALTAZ_ZENITH_LIMIT_DEG):
  { ok: true; deltaDeg: number; pathDeg: number } | { ok: false; reason: RotationInvalid } {
  const st = intervalStatus(p, tRef, t, limitDeg);
  if (st.belowHorizon) return { ok: false, reason: 'below-horizon' };
  if (st.altazLimited) return { ok: false, reason: 'altaz-limit' };
  const u = unwrapPsi(p, tRef, t);
  return u ? { ok: true, ...u } : { ok: false, reason: 'undefined' };
}

/** 그래프용 표본: 시각별 고도, 시차각(−180~180, 정의되지 않으면 null) */
export function fieldRotationSeries(p: MountParams, t0: number, t1: number, samples: number) {
  const out: { t: number; altDeg: number; q: number | null; psi: number | null }[] = [];
  for (let i = 0; i <= samples; i++) {
    const t = t0 + ((t1 - t0) * i) / samples;
    const m = mountState(p, t);
    out.push({ t, altDeg: m.altDeg, q: m.q, psi: m.psi });
  }
  return out;
}

// ---------- 카메라와 별 ----------

export type MountKind = 'eq' | 'altaz';

export interface CameraFrame {
  s: Vec3;
  up: Vec3;
  right: Vec3;
  /** 센서 위쪽의 방향각 A [°] (하늘의 북쪽에서 동쪽으로) */
  angleDeg: number;
}

/** 센서 위쪽 방향각 A로 카메라 기준축을 만든다 */
export function frameAt(m: MountInstant, angleDeg: number): CameraFrame {
  const a = angleDeg * DEG;
  const c = Math.cos(a), sn = Math.sin(a);
  const up: Vec3 = [c * m.n[0] + sn * m.e[0], c * m.n[1] + sn * m.e[1], c * m.n[2] + sn * m.e[2]];
  return { s: m.s, up, right: cross(m.s, up), angleDeg };
}

/**
 * 가대별 카메라 기준축. refPsi = 기준 시각의 ψ (두 카메라를 같은 화면으로 맞춘 각),
 * rotation = 기준 이후 연속 Δψ (경위대·디로테이터 끔일 때만 씀).
 */
export function cameraBasis(kind: MountKind, m: MountInstant, refPsi: number, rotationDeg: number, derotator: boolean): CameraFrame {
  if (kind === 'eq' || derotator) return frameAt(m, refPsi);
  return frameAt(m, refPsi + rotationDeg);
}

/**
 * 가대 원리 그림의 두 회전축 (지평 벡터, 단위 길이).
 * 적도의: 주축 = 극축(지평선 위로 올라온 천구 극 쪽, 고도 |φ|), 보조축 = 적위축(극축과 시선에 모두 수직).
 *   극축 P는 시선 s와 하늘의 북쪽 n이 이루는 면에 있으므로 P × s ∥ n × s = e. 그래서 적위축은 하늘의 동쪽 e와 나란하고,
 *   천구 극을 볼 때도(e는 정의됨) 끊기지 않는다.
 * 경위대: 주축 = 방위축(천정), 보조축 = 고도축(수평, 시선에 수직) = z × s. 천정·천저에서는 정해지지 않으므로 e의 수평 성분을 쓴다.
 */
export function mountAxes(kind: MountKind, latDeg: number, m: MountInstant): { primary: Vec3; secondary: Vec3 } {
  if (kind === 'eq') {
    const f = latDeg * DEG, sg = latDeg < 0 ? -1 : 1;
    return { primary: [0, sg * Math.cos(f), sg * Math.sin(f)], secondary: m.e };
  }
  let a: Vec3 = [-m.s[1], m.s[0], 0];
  if (len(a) < 1e-9) a = [m.e[0], m.e[1], 0];
  const l = len(a) || 1;
  return { primary: [0, 0, 1], secondary: [a[0] / l, a[1] / l, 0] };
}

export interface FieldStar {
  id: string;
  /** 접평면 좌표 [°]: ξ는 동쪽 +, η는 북쪽 + (목표 별 기준) */
  xiDeg: number;
  etaDeg: number;
  /** 상대 등급 (작을수록 밝음) */
  mag: number;
  label?: string;
}

/** 하늘에 고정된 별의 적도 좌표 벡터 (목표의 적경을 0으로 둔 좌표계). 목표 적위 δ와 접평면 좌표에서 정확한 역 gnomonic. */
export function starEqVec(decDeg: number, star: FieldStar): Vec3 {
  const d = decDeg * DEG;
  const s: Vec3 = [Math.cos(d), 0, Math.sin(d)];
  const n: Vec3 = [-Math.sin(d), 0, Math.cos(d)];
  const e: Vec3 = [0, 1, 0];
  const x = Math.tan(star.xiDeg * DEG), y = Math.tan(star.etaDeg * DEG);
  const v: Vec3 = [s[0] + x * e[0] + y * n[0], s[1] + x * e[1] + y * n[1], s[2] + x * e[2] + y * n[2]];
  const l = len(v);
  return [v[0] / l, v[1] / l, v[2] / l];
}

export interface Sensor {
  width: number;
  height: number;
  /** 가로 시야 [°] */
  fovDeg: number;
}

export const verticalFov = (s: Sensor) => 2 * Math.atan(Math.tan((s.fovDeg / 2) * DEG) * (s.height / s.width)) * RAD;

/** 화소 위치. 시선 뒤쪽이면 null */
export function projectDir(d: Vec3, f: CameraFrame, sensor: Sensor): [number, number] | null {
  const w = dot(d, f.s);
  if (w <= EPS) return null;
  const k = sensor.width / 2 / Math.tan((sensor.fovDeg / 2) * DEG);
  return [sensor.width / 2 + (dot(d, f.right) / w) * k, sensor.height / 2 - (dot(d, f.up) / w) * k];
}

/** 모든 별의 화소 위치 (시각 t의 하늘). eqVecs는 starEqVec로 미리 구해 둔다. */
export function projectStars(eqVecs: Vec3[], p: MountParams, haDeg: number, f: CameraFrame, sensor: Sensor): ([number, number] | null)[] {
  return eqVecs.map((v) => projectDir(eqToHorVec(v, haDeg, p.latDeg), f, sensor));
}

/** 하늘의 북쪽·동쪽이 센서에서 향하는 방향 (단위 화면 벡터, y는 아래로 +) */
export function skyAxesOnSensor(f: CameraFrame, m: MountInstant): { north: [number, number]; east: [number, number] } {
  const dir = (v: Vec3): [number, number] => {
    const x = dot(v, f.right), y = -dot(v, f.up);
    const l = Math.hypot(x, y) || 1;
    return [x / l, y / l];
  };
  return { north: dir(m.n), east: dir(m.e) };
}

// ---------- 노출 ----------

export interface ExposurePlan {
  times: number[];
  /** 표본 수를 상한에 맞추느라 0.5 px보다 성기게 나눴는가 */
  capped: boolean;
}

/**
 * [tA, tB] 동안 센서 위 회전 속도의 최댓값 [°/s]. 회전 속도는 노출 중에도 변하므로(천정 가까이에서 빨라짐)
 * 평균이 아니라 최댓값으로 표본 간격을 정한다. 작은 구간마다 연속 변화를 재고 10% 여유를 둔다.
 */
export function maxRotationRate(p: MountParams, tA: number, tB: number, pieces = 96): number | null {
  if (tB <= tA) return 0;
  let max = 0;
  for (let i = 0; i < pieces; i++) {
    const a = tA + ((tB - tA) * i) / pieces, b = tA + ((tB - tA) * (i + 1)) / pieces;
    const u = unwrapPsi(p, a, b);
    if (!u) return null;
    max = Math.max(max, u.pathDeg / (b - a));
  }
  return max * 1.1;
}

/**
 * 노출 [tStart, tStart + exposure] 표본 시각 (같은 시간 간격). 가장 먼 별이 표본 사이에 0.5 px 넘게 움직이지 않게 나눈다.
 * rateDegPerSec = 그 구간의 최대 회전 속도(maxRotationRate), rMaxPx = 센서 중심에서 가장 먼 별까지의 거리.
 */
export function exposureTimes(tStart: number, exposureSec: number, rateDegPerSec: number, rMaxPx: number, maxSamples = 2000): ExposurePlan {
  if (exposureSec <= 0) return { times: [tStart], capped: false };
  const need = Math.ceil((rMaxPx * rateDegPerSec * exposureSec * DEG) / 0.5);
  const count = Math.max(2, Math.min(maxSamples, need + 1));
  const times = Array.from({ length: count }, (_, i) => tStart + (exposureSec * i) / (count - 1));
  return { times, capped: need + 1 > maxSamples };
}

/**
 * 노출 동안 별빛을 센서에 쌓는다 (모의 합성). 각 표본은 같은 시간 간격을 대표하므로 별마다 flux/표본 수씩 더한다.
 * 화소 경계 사이에는 선형 보간으로 나누어(네 화소 가중치 합 = 1) 센서 안에서는 별빛 총량이 보존된다.
 */
export function integrateExposure(positions: ([number, number] | null)[][], flux: number[], width: number, height: number, out?: Float32Array): Float32Array {
  const img = out ?? new Float32Array(width * height);
  img.fill(0);
  const nT = positions.length;
  if (!nT) return img;
  for (let i = 0; i < nT; i++) {
    const row = positions[i];
    for (let j = 0; j < row.length; j++) {
      const pos = row[j];
      if (!pos) continue;
      const x = pos[0] - 0.5, y = pos[1] - 0.5; // 화소 중심 기준
      const x0 = Math.floor(x), y0 = Math.floor(y);
      const fx = x - x0, fy = y - y0;
      const w = flux[j] / nT;
      const put = (xx: number, yy: number, ww: number) => {
        if (xx >= 0 && yy >= 0 && xx < width && yy < height) img[yy * width + xx] += ww;
      };
      put(x0, y0, w * (1 - fx) * (1 - fy));
      put(x0 + 1, y0, w * fx * (1 - fy));
      put(x0, y0 + 1, w * (1 - fx) * fy);
      put(x0 + 1, y0 + 1, w * fx * fy);
    }
  }
  return img;
}

/** 중심에서 r [px] 떨어진 별의 원호 길이 (회전이 한 방향일 때) */
export const arcLengthPx = (rPx: number, rotationDeg: number) => rPx * Math.abs(rotationDeg) * DEG;
/** 시작·끝 사이 직선거리 */
export const chordPx = (rPx: number, rotationDeg: number) => 2 * rPx * Math.abs(Math.sin((rotationDeg * DEG) / 2));
