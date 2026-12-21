// 엔진 어댑터: 미션 조건에서 별의 지평 좌표와 하늘의 남북을 계산한다.
// 화면과 같은 함수(eqToHorVec, coordValues)를 써서 그림과 채점이 어긋나지 않게 한다.
// 화면 글자나 DOM은 읽지 않는다.
import { STARS } from '../engine/catalog';
import { coordValues } from '../engine/coord-arcs';
import * as Astronomy from 'astronomy-engine';
import { DEG, altAzToHorVec, angleBetween, eqToHorVec, horToEqVec, sphToVec, wrap360, type Vec3 } from '../engine/coords';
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
  return { ...conditionAt(mission, utcMs), timeUtc: c.timeUtc };
}

/** 미션 장소에서 utcMs 시각의 조건 */
export function conditionAt(mission: Mission, utcMs: number): Condition {
  const loc = mission.conditions.location;
  // ephemeris.computeSky와 같은 식 (화면의 항성시와 같은 값)
  const lstDeg = wrap360(wrap360(Astronomy.SiderealTime(new Date(utcMs)) * 15) + loc.lon);
  return { utcMs, timeUtc: new Date(utcMs).toISOString(), latDeg: loc.lat, lonDeg: loc.lon, tz: loc.tz, lstDeg };
}

/** 미션 시각에서 minutes분 뒤의 조건 (시각을 움직이는 문항) */
export function shiftCondition(mission: Mission, cond: Condition, minutes: number): Condition {
  return minutes ? conditionAt(mission, cond.utcMs + minutes * 60_000) : cond;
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
  /** 가상 별이면 0 */
  hip: number;
  /** 적도 좌표 단위 벡터 */
  v: Vec3;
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
  return infoOf(cond, starVec(hip), hip, starName(hip));
}

function infoOf(cond: Condition, v: Vec3, hip: number, name: string): TargetInfo {
  const c = coordValues(v, cond.lstDeg, cond.latDeg);
  const hor = eqToHorVec(v, cond.lstDeg, cond.latDeg);
  return {
    hip,
    v,
    name,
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

/** 미션 별의 적도 좌표 벡터. 가상 별의 지평 좌표는 미션 시각의 것으로 본다 */
export function targetVec(mission: Mission, key: TargetKey): Vec3 {
  const t = mission.targets[key];
  if (!t) throw new Error(`미션 ${mission.id}: 없는 미션 별 ${key}`);
  if (t.kind === 'catalog') return starVec(t.hip);
  if (t.raDeg !== undefined && t.decDeg !== undefined) return sphToVec(t.raDeg, t.decDeg);
  if (t.azDeg !== undefined && t.altDeg !== undefined) {
    const c = resolveCondition(mission);
    return horToEqVec(altAzToHorVec(t.azDeg, t.altDeg), c.lstDeg, c.latDeg);
  }
  throw new Error(`미션 ${mission.id}: 가상 별 ${key}의 좌표가 없음`);
}

export function missionTarget(mission: Mission, cond: Condition, key: TargetKey): TargetInfo {
  const t = mission.targets[key];
  const hip = t?.kind === 'catalog' ? t.hip : 0;
  return infoOf(cond, targetVec(mission, key), hip, t?.name ?? (hip ? starName(hip) : (t?.alias ?? key)));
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

// ---------- 덧그림에 쓰는 곡선 (모두 지평 벡터) ----------

/** 별이 하루 동안 그리는 길: 항성시를 3°씩 */
export function dailyPath(v: Vec3, cond: Condition): Vec3[] {
  return Array.from({ length: 121 }, (_, i) => eqToHorVec(v, cond.lstDeg + i * 3, cond.latDeg));
}

/** 같은 적위의 원 */
export function decCircle(decDeg: number, cond: Condition): Vec3[] {
  return Array.from({ length: 121 }, (_, i) => eqToHorVec(sphToVec(i * 3, decDeg), cond.lstDeg, cond.latDeg));
}

/** 같은 고도의 원 */
export function altCircle(altDeg: number): Vec3[] {
  return Array.from({ length: 121 }, (_, i) => altAzToHorVec(i * 3, altDeg));
}

/** 같은 적경의 반원: 천구 북극에서 남극까지 */
export function raLine(raDeg: number, cond: Condition): Vec3[] {
  return Array.from({ length: 61 }, (_, i) => eqToHorVec(sphToVec(raDeg, 90 - i * 3), cond.lstDeg, cond.latDeg));
}

/** 같은 방위각의 반원: 천정에서 천저까지 */
export function azLine(azDeg: number): Vec3[] {
  return Array.from({ length: 61 }, (_, i) => altAzToHorVec(azDeg, 90 - i * 3));
}

/** 8방위 이름 (북 = 0°) */
export function compassKo(azDeg: number): string {
  return ['북', '북동', '동', '남동', '남', '남서', '서', '북서'][Math.round(wrap360(azDeg) / 45) % 8];
}
