import { Body, Illumination, KM_PER_AU } from 'astronomy-engine';
import { STARS } from './catalog';
import { DEG, dot, eqToHorVec, horVecToAltAz, sphToVec, vecToSph, type Vec3 } from './coords';
import { DOUBLE_BY_HIP, DOUBLE_BY_ID } from './doubles';
import { BODY_INFO, type BodyId } from './ephemeris';
import { syntheticFieldStars } from './faint-stars';
import { ARCSEC, defaultTelescope } from './optics';
import type { AppState } from '../state';

export type Practice = 'pair' | 'field';
export function createInstrument() {
  return { scope: defaultTelescope(), practice: null as Practice | null, separation: 2.5, magnitude: 14 };
}

/**
 * 실제 이중성·다중성의 구성 별. x, y는 주성(A)에서 잰 각초이며 tangentPlane과 같은 규약
 * (북쪽이 위, 동쪽이 왼쪽인 영상에서 x는 오른쪽=서쪽, y는 아래쪽=남쪽이 양수).
 */
export interface StarComponent { label: string; x: number; y: number; mag: number; bv: number }

export interface Target {
  name: string;
  direction: Vec3;
  mag: number;
  separation: number; // 각초. 모의 이중성(밝기가 같은 두 별)에만 쓴다. mag는 한 별의 등급
  diameter: number; // 시지름, 각초
  illuminated: number;
  body?: BodyId;
  hip?: number;
  practice?: Practice;
  /** 실제 이중성·다중성이면 구성 별 목록(주성 A 포함, A는 0,0). 있으면 separation은 0 */
  components?: StarComponent[];
  /** doubles.ts의 DOUBLE_STARS id */
  doubleId?: string;
}

// 반지름(km), 행성은 JPL의 적도 반지름을 반올림했다.
const radius: Record<BodyId, number> = {
  Sun: 695700, Moon: 1737, Mercury: 2441, Venus: 6052, Mars: 3396, Jupiter: 71492, Saturn: 60268,
};
const stars = new Map(STARS.map((s) => [s.hip, s]));

/** 플레이아데스 성단(M45). 시야 중심은 가장 밝은 별 알키오네(η Tau, HIP 17702) */
export const PLEIADES_HIP = 17702;

export function observingTarget(state: AppState): Target {
  const { practice, separation, magnitude } = state.instrument;
  const { selection, snapshot } = state;
  const point = { diameter: 0, illuminated: 1, separation: 0 };
  if (!practice && selection?.kind === 'body') {
    const id = selection.id;
    const b = snapshot.bodies[id];
    const info = Illumination(id as Body, new Date(snapshot.time));
    return {
      name: BODY_INFO[id].ko, body: id, direction: b.dirEq, mag: info.mag, illuminated: info.phase_fraction,
      diameter: 2 * ARCSEC * Math.asin(radius[id] / (b.distAU * KM_PER_AU)), separation: 0,
    };
  }
  if (!practice && selection?.kind === 'star') {
    const s = stars.get(selection.hip);
    const double = DOUBLE_BY_HIP.get(selection.hip);
    // 실제 이중성: 구성 별이 각자의 빛을 가지므로 mag는 주성 A만의 등급이다(별 목록 값은 A·B를 합친 빛일 수 있다).
    if (s && double) {
      return {
        ...point, name: double.ko, direction: s.v, mag: double.components[0].mag, hip: s.hip,
        components: double.components.map((c) => ({ ...c })), doubleId: double.id,
      };
    }
    if (s) {
      const name = s.hip === PLEIADES_HIP ? '플레이아데스 성단' : s.name ?? 'HIP ' + s.hip;
      return { ...point, name, direction: s.v, mag: s.mag, hip: s.hip };
    }
  }
  // 실습용 가상 시야의 중심은 적경 3h, 적위 +30°로 고정한다.
  const direction = sphToVec(45, 30);
  return practice === 'field'
    ? { ...point, direction, name: '측광용 모의 별', mag: magnitude, practice }
    : { ...point, direction, name: '모의 이중성', mag: 7, separation, practice: 'pair' };
}

export function altitude(v: Vec3, lst: number, lat: number): number {
  return horVecToAltAz(eqToHorVec(v, lst, lat)).alt;
}

export function skyConditions(state: AppState, target: Target) {
  const snap = state.snapshot;
  const alt = (v: Vec3) => altitude(v, snap.lstDeg, state.location.lat);
  const moonAlt = alt(snap.bodies.Moon.dirEq);
  const sunAlt = alt(snap.bodies.Sun.dirEq);
  const targetAlt = alt(target.direction);
  const moonLight = (1 - Math.cos(snap.moonPhaseDeg * DEG)) / 2;
  return { targetAlt, sunAlt, moonAlt, moonLight };
}

// 접평면. 천구의 북쪽이 위, 동쪽이 왼쪽인 영상의 오른쪽·아래쪽 거리(각초).
export function tangentPlane(center: Vec3) {
  const [ra, dec] = vecToSph(center);
  const east = sphToVec(ra + 90, 0);
  const north = sphToVec(ra, dec + 90);
  return (v: Vec3) => {
    const z = dot(v, center);
    if (z <= 0) return null;
    return { x: -ARCSEC * dot(v, east) / z, y: -ARCSEC * dot(v, north) / z };
  };
}

// 체험용 희미한 배경별. 각거리는 고정되어 장비나 시야를 바꿔도 같은 별을 추적할 수 있다.
export function randomSequence(seed: number) {
  let n = seed >>> 0;
  return () => {
    n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
    return (n + 0.5) / 4294967296;
  };
}

/** synthetic: 실제 목록에 없는 체험용 가상 별(모의 배경별). 화면에서 실제 관측 자료처럼 표시하지 않는다 */
export interface FieldStar { x: number; y: number; mag: number; bv: number; synthetic?: boolean }
/**
 * synthetic: 실제 대상 주변에 별 목록(약 5.8등급)보다 어두운 모의 배경별을 더한다(연습용 대상에는 더하지 않는다.
 *   연습용 시야는 원래 가상의 별이다). 모의 별의 깊이는 limit, limit가 없으면 SYNTHETIC_DEFAULT_LIMIT.
 * limit: 이보다 어두운 별 제외. maxStars: 모의 배경별 최대 개수(기본 2500, 밝은 쪽부터 남김)
 */
export interface FieldStarOptions { synthetic?: boolean; limit?: number; maxStars?: number }
/** syntheticDropped: 모의 배경별이 maxStars를 넘어 잘라낸 수(synthetic일 때만) */
export type FieldStarList = FieldStar[] & { syntheticDropped?: number };
export const SYNTHETIC_DEFAULT_LIMIT = 12;
const practiceStars: FieldStar[] = [];
const random = randomSequence(284);
for (let i = 0; i < 900; i++) {
  const span = i < 100 ? 130 : 2800;
  const x = (random() * 2 - 1) * span;
  const y = (random() * 2 - 1) * span;
  const mag = (i < 100 ? 11 : 7) + 5 * random();
  if (Math.hypot(x, y) > 24) practiceStars.push({ x, y, mag, bv: 2 * random() - 0.3 });
}
/**
 * 대상 둘레 radiusArcsec 안의 배경별(대상 자신 제외). 옵션이 없으면 예전과 같은 결과(모듈 C 호환)이고,
 * 실제 이중성이면 별 목록에 따로 있는 구성 별(excludeHips)을 뺀다 — 구성 별은 target.components로 그린다.
 */
export function fieldStars(target: Target, radiusArcsec: number, opts: FieldStarOptions = {}): FieldStarList {
  const limit = opts.limit ?? Infinity;
  if (target.practice) return practiceStars.filter((s) => Math.hypot(s.x, s.y) < radiusArcsec && s.mag <= limit);
  const project = tangentPlane(target.direction);
  const skip = new Set(target.components && target.doubleId ? DOUBLE_BY_ID.get(target.doubleId)?.excludeHips : []);
  const field: FieldStarList = [];
  for (const s of STARS) {
    if (target.hip === s.hip || skip.has(s.hip) || s.mag > limit) continue;
    const p = project(s.v);
    if (p && Math.hypot(p.x, p.y) < radiusArcsec) field.push({ ...p, mag: s.mag, bv: s.bv });
  }
  if (opts.synthetic) {
    const synthetic = syntheticFieldStars(target.direction, radiusArcsec, opts.limit ?? SYNTHETIC_DEFAULT_LIMIT,
      { maxStars: opts.maxStars });
    for (const s of synthetic) field.push(s);
    field.syntheticDropped = synthetic.dropped;
  }
  return field;
}
