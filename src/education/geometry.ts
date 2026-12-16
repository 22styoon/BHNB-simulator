// 엔진 어댑터: 미션 조건에서 별의 지평 좌표와 하늘의 남북을 계산한다.
// 화면과 같은 함수(eqToHorVec, coordValues)를 써서 그림과 채점이 어긋나지 않게 한다.
// 화면 글자나 DOM은 읽지 않는다.
import { STARS } from '../engine/catalog';
import { coordValues } from '../engine/coord-arcs';
import * as Astronomy from 'astronomy-engine';
import { DEG, angleBetween, eqToHorVec, sphToVec, wrap360, type Vec3 } from '../engine/coords';
import type { Mission, Reading, Side, TargetKey } from './mission-types';

export interface Condition {
  utcMs: number;
  timeUtc: string;
  latDeg: number;
  lonDeg: number;
  tz: number;
  /** 지방항성시 (도) */
  lstDeg: number;
}

/** 미션의 고정 관측 조건. 같은 미션이면 언제 불러도 같은 값 */
export function resolveCondition(mission: Mission): Condition {
  const c = mission.conditions;
  const utcMs = Date.parse(c.timeUtc);
  if (!Number.isFinite(utcMs)) throw new Error(`미션 ${mission.id}: 관측 시각을 읽을 수 없음 (${c.timeUtc})`);
  // ephemeris.computeSky와 같은 식 (화면의 항성시와 같은 값)
  const lstDeg = wrap360(wrap360(Astronomy.SiderealTime(new Date(utcMs)) * 15) + c.location.lon);
  return { utcMs, timeUtc: c.timeUtc, latDeg: c.location.lat, lonDeg: c.location.lon, tz: c.location.tz, lstDeg };
}

const STAR_BY_HIP = new Map(STARS.map((s) => [s.hip, s]));

export function starVec(hip: number): Vec3 {
  const s = STAR_BY_HIP.get(hip);
  if (!s) throw new Error(`카탈로그에 없는 별: HIP ${hip}`);
  return s.v;
}

export function starName(hip: number): string {
  return STAR_BY_HIP.get(hip)?.name ?? `HIP ${hip}`;
}

/** 지평 벡터(x = 동, y = 북, z = 천정)의 하늘 쪽. 동–천정–서 선(y = 0)으로 나눈다 */
export function sideOf(hor: Vec3): Side {
  return hor[1] > 0 ? 'north' : 'south';
}

export const SIDE_KO: Record<Side, string> = { north: '북', south: '남' };

export interface TargetInfo {
  hip: number;
  name: string;
  hor: Vec3;
  altDeg: number;
  /** 천정·천저에서는 NaN */
  azDeg: number;
  raDeg: number;
  decDeg: number;
  haDeg: number;
  side: Side;
  /** 동–천정–서 선(대원)과 떨어진 각 */
  primeVerticalSepDeg: number;
}

export function targetInfo(cond: Condition, hip: number): TargetInfo {
  const v = starVec(hip);
  const c = coordValues(v, cond.lstDeg, cond.latDeg);
  const hor = eqToHorVec(v, cond.lstDeg, cond.latDeg);
  return {
    hip,
    name: starName(hip),
    hor,
    altDeg: c.alt,
    azDeg: c.az,
    raDeg: c.ra,
    decDeg: c.dec,
    haDeg: c.ha,
    side: sideOf(hor),
    primeVerticalSepDeg: Math.asin(Math.min(1, Math.abs(hor[1]))) / DEG,
  };
}

export function missionTarget(mission: Mission, cond: Condition, key: TargetKey): TargetInfo {
  return targetInfo(cond, mission.targets[key].hip);
}

/** 자오선 위 한 점. m: 0 = 남점, 90 = 천정, 180 = 북점 */
export function meridianPoint(m: number): Vec3 {
  return [0, -Math.cos(m * DEG), Math.sin(m * DEG)];
}

/** 자오선 위 표시의 읽기 (m = 90이면 하늘 쪽이 정해지지 않으므로 남쪽으로 둔다. 제출은 막는다) */
export function meridianReading(m: number): Reading {
  return {
    side: m > 90 ? 'north' : 'south',
    altDeg: 90 - Math.abs(90 - m),
    azDeg: m > 90 ? 0 : 180,
  };
}

/** 천구 적도가 남쪽 자오선과 만나는 점의 고도 (= 90° − 위도) */
export function equatorMeridianAlt(cond: Condition): number {
  return 90 - Math.abs(cond.latDeg);
}

/** 천구 적도와 자오선의 지평선 위 교점 (북반구에서는 남쪽) */
export function equatorOnMeridian(cond: Condition): { m: number; hor: Vec3 } {
  const alt = equatorMeridianAlt(cond);
  const m = cond.latDeg >= 0 ? alt : 180 - alt;
  return { m, hor: meridianPoint(m) };
}

/** 천정의 적위 (= 위도) */
export function zenithDec(cond: Condition): number {
  return cond.latDeg;
}

/** 자오선 위(시간각 0°)에 있는 적위 dec 별의 지평 벡터 */
export function meridianStarHor(cond: Condition, decDeg: number): Vec3 {
  return eqToHorVec(sphToVec(cond.lstDeg, decDeg), cond.lstDeg, cond.latDeg);
}

/** 지평 벡터를 자오선 위치 m으로 (자오선 위의 점일 때만 뜻이 있음) */
export function meridianParam(hor: Vec3): number {
  // hor = [0, −cos m, sin m]
  const m = Math.atan2(hor[2], -hor[1]) / DEG;
  return m < 0 ? m + 360 : m;
}

export function separationDeg(a: Vec3, b: Vec3): number {
  return angleBetween(a, b);
}
