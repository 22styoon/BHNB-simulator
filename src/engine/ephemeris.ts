// 천체 위치 계산: astronomy-engine(MIT)을 사용하고,
// 결과를 J2000 적도/황도 벡터로 통일합니다.
import * as Astronomy from 'astronomy-engine';
import { STARS } from './catalog';
import {
  DEG,
  RAD,
  add,
  angleBetween,
  eqToHorVec,
  horVecToAltAz,
  eqjToEcl,
  norm,
  scale,
  sphToVec,
  sub,
  unit,
  vecToSph,
  wrap180,
  wrap360,
  type Vec3,
} from './coords';
import { DAY_MS } from './clock';

export type BodyId = 'Sun' | 'Moon' | 'Mercury' | 'Venus' | 'Mars' | 'Jupiter' | 'Saturn';
export type PlanetId = 'Mercury' | 'Venus' | 'Mars' | 'Jupiter' | 'Saturn';

export const BODY_INFO: Record<BodyId, { ko: string; color: string }> = {
  Sun: { ko: '태양', color: '#ffd84a' },
  Moon: { ko: '달', color: '#e8e8e0' },
  Mercury: { ko: '수성', color: '#c9b8a6' },
  Venus: { ko: '금성', color: '#fff2c4' },
  Mars: { ko: '화성', color: '#ff7a4d' },
  Jupiter: { ko: '목성', color: '#f0d2a8' },
  Saturn: { ko: '토성', color: '#e8d27a' },
};

export const PLANETS: PlanetId[] = ['Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn'];
export const BODIES: BodyId[] = ['Sun', 'Moon', ...PLANETS];

export interface BodyState {
  id: BodyId;
  /** 지구 중심에서 본 방향 (J2000 적도 단위 벡터) */
  dirEq: Vec3;
  /** 지구로부터 거리 (AU) */
  distAU: number;
  /** 태양 중심 위치 (J2000 황도, AU). 달은 지구 위치 + 지심 벡터 */
  helioEcl: Vec3;
  /** 지심 황경 변화율 (도/일). 음수면 역행 */
  lonRate: number;
  /** 지심 황경, 황위 (도) */
  eclLon: number;
  eclLat: number;
}

export interface ParallaxStarDef {
  id: string;
  name: string;
  hip: number;
  /** 실제 연주시차 (각초) */
  parallaxArcsec: number;
}

export const PARALLAX_STARS: ParallaxStarDef[] = [
  { id: '61cyg', name: '백조자리 61', hip: 104214, parallaxArcsec: 0.286 },
  { id: 'sirius', name: '시리우스', hip: 32349, parallaxArcsec: 0.379 },
  { id: 'vega', name: '베가(직녀성)', hip: 91262, parallaxArcsec: 0.13 },
  { id: 'acen', name: '알파 센타우리', hip: 71683, parallaxArcsec: 0.747 },
  { id: 'altair', name: '알타이르(견우성)', hip: 97649, parallaxArcsec: 0.195 },
];

export interface ParallaxState {
  def: ParallaxStarDef;
  /** 과장 배율 */
  exaggeration: number;
  /** 별의 "기준" 방향 (태양에서 본 방향, J2000 적도) */
  baseDirEq: Vec3;
  /** 지구에서 본 겉보기 방향 (과장 반영) */
  dirEq: Vec3;
  /** 과장 반영 후 실효 거리 (AU) */
  effDistAU: number;
  /** 별의 태양 중심 위치 (과장 반영, J2000 황도, AU) */
  helioEcl: Vec3;
  /** 기준 방향과 현재 방향 사이 각 (도) */
  offsetDeg: number;
}

export interface SkySnapshot {
  time: number;
  /** 그리니치 겉보기 항성시 (도) */
  gstDeg: number;
  /** 지방 항성시 (도) */
  lstDeg: number;
  earthHelioEcl: Vec3;
  bodies: Record<BodyId, BodyState>;
  parallax: ParallaxState;
  /** 달 위상각 (0 = 삭, 180 = 망) */
  moonPhaseDeg: number;
}

const AU_PER_PC = 206264.806;

function vecOf(v: Astronomy.Vector): Vec3 {
  return [v.x, v.y, v.z];
}

function geoEq(id: BodyId, date: Date): Vec3 {
  if (id === 'Moon') return vecOf(Astronomy.GeoMoon(date));
  return vecOf(Astronomy.GeoVector(id as Astronomy.Body, date, false));
}

/** 관측지 자정부터 다음 자정까지 15분 간격. 성도와 같은 태양 벡터와 항성시를 사용한다. */
export function solarDay(midnightUtc: number, lat: number, lon: number): number[] {
  return Array.from({ length: 97 }, (_, i) => {
    const date = new Date(midnightUtc + i * DAY_MS / 96);
    const lst = wrap360(Astronomy.SiderealTime(date) * 15 + lon);
    return horVecToAltAz(eqToHorVec(geoEq('Sun', date), lst, lat)).alt;
  });
}

export function computeSky(
  time: number,
  lonDeg: number,
  parallaxDef: ParallaxStarDef,
  exaggeration: number,
): SkySnapshot {
  const date = new Date(time);
  const later = new Date(time + DAY_MS / 2);
  const gstDeg = wrap360(Astronomy.SiderealTime(date) * 15);
  const lstDeg = wrap360(gstDeg + lonDeg);
  const earthHelioEcl = eqjToEcl(vecOf(Astronomy.HelioVector(Astronomy.Body.Earth, date)));

  const bodies = {} as Record<BodyId, BodyState>;
  for (const id of BODIES) {
    const g = geoEq(id, date);
    const gEcl = eqjToEcl(g);
    const [lon, lat] = vecToSph(gEcl);
    const [lon2] = vecToSph(eqjToEcl(geoEq(id, later)));
    const helioEcl =
      id === 'Sun'
        ? ([0, 0, 0] as Vec3)
        : id === 'Moon'
          ? add(earthHelioEcl, gEcl)
          : eqjToEcl(vecOf(Astronomy.HelioVector(id as Astronomy.Body, date)));
    bodies[id] = {
      id,
      dirEq: unit(g),
      distAU: norm(g),
      helioEcl,
      lonRate: wrap180(lon2 - lon) * 2,
      eclLon: lon,
      eclLat: lat,
    };
  }

  const moonPhaseDeg = angleBetween(scale(bodies.Sun.dirEq, -1), bodies.Moon.dirEq);

  return {
    time,
    gstDeg,
    lstDeg,
    earthHelioEcl,
    bodies,
    parallax: computeParallax(parallaxDef, exaggeration, earthHelioEcl),
    moonPhaseDeg: 180 - moonPhaseDeg,
  };
}

export function computeParallax(def: ParallaxStarDef, exaggeration: number, earthHelioEcl: Vec3): ParallaxState {
  const star = STARS.find((s) => s.hip === def.hip);
  const baseDirEq = star ? star.v : sphToVec(0, 0);
  const effDistAU = AU_PER_PC / def.parallaxArcsec / exaggeration;
  const baseEcl = eqjToEcl(baseDirEq);
  const helioEcl = scale(baseEcl, effDistAU);
  const geoEcl = sub(helioEcl, earthHelioEcl);
  // 황도 → 적도 (역회전)
  const e = 23.4392911 * DEG;
  const dirEcl = unit(geoEcl);
  const dirEq: Vec3 = [
    dirEcl[0],
    Math.cos(e) * dirEcl[1] - Math.sin(e) * dirEcl[2],
    Math.sin(e) * dirEcl[1] + Math.cos(e) * dirEcl[2],
  ];
  return {
    def,
    exaggeration,
    baseDirEq,
    dirEq,
    effDistAU,
    helioEcl,
    offsetDeg: angleBetween(baseDirEq, dirEq),
  };
}

/** 행성의 다음 충(외행성) 또는 내합(내행성) 시각 */
export function nextOppositionOrConjunction(planet: PlanetId, from: number): number {
  const t = Astronomy.SearchRelativeLongitude(planet as Astronomy.Body, 0, new Date(from));
  return t.date.getTime();
}

/** 역행 구간을 넉넉히 담는 관찰 기간 (일, 사건 전후 각각) */
export const RETRO_WINDOW_DAYS: Record<PlanetId, number> = {
  Mercury: 45,
  Venus: 70,
  Mars: 150,
  Jupiter: 160,
  Saturn: 170,
};

export const isInner = (p: PlanetId) => p === 'Mercury' || p === 'Venus';

export { RAD };
