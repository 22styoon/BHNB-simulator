// 망원경으로 본 행성의 세부 모습: 목성의 갈릴레이 위성, 토성 고리 기울기, 자전축과 밝은 쪽 방향, 달의 칭동.
// 모든 값은 astronomy-engine(MIT)의 실제 천체력으로 계산한다(설명용 고정값 없음).
//
// 방향 규약(docs/module-b2-design.md §3, observation.tangentPlane과 같음)
// - 접평면 각초: 북쪽이 위, 동쪽이 왼쪽인 영상에서 x는 오른쪽(서쪽), y는 아래쪽(남쪽)이 양수.
// - 위치각 PA: 북쪽에서 동쪽으로 잰 각(도, 0~360). 접평면 단위 벡터 = (−sin PA, −cos PA).
// - 기준 좌표계는 J2000 적도 좌표(EQJ). 앱의 별 목록과 tangentPlane이 J2000 방향을 쓰므로 PA도 J2000 북쪽 기준이다.
//   (그 시각의 적도 기준 PA와는 2027년 무렵 0.2° 안쪽으로 차이가 난다.)
// - 지구 중심에서 본 값이다(관측 지점 시차 무시). 달은 지구 위 위치에 따라 칭동·PA가 1° 안팎 달라질 수 있다.
import * as Astronomy from 'astronomy-engine';
import { DEG, RAD, add, dot, norm, scale, sub, unit, wrap360, type Vec3 } from './coords';
import type { BodyId } from './ephemeris';

const ARCSEC = 180 * 3600 / Math.PI;

export interface SkyOffset { x: number; y: number } // 각초, §3 접평면 규약
export type GalileanId = 'io' | 'europa' | 'ganymede' | 'callisto';
export interface GalileanMoon extends SkyOffset {
  id: GalileanId; ko: string;  // 이오, 유로파, 가니메데, 칼리스토
  behind: boolean;             // 목성 원반 뒤에 가려짐(엄폐)
  transit: boolean;            // 목성 원반 앞을 지남(통과). behind와 동시에 참이 되지 않는다
  mag: number;                 // 대략적 겉보기 등급(평균 충 등급을 거리로 보정, 위상 효과 무시)
  /** 목성 그림자 속에 들어가 어두워짐(위성식). 원기둥 그림자 근사, 반그림자 무시. 계약 밖 추가 정보 */
  eclipsed: boolean;
}

/**
 * 적도·극 반지름(km). 출처: IAU WGCCRE 2015 보고서(Archinal et al. 2018, Celest. Mech. Dyn. Astron. 130:22).
 * 목성·토성은 납작해서(편평도 약 1/15, 1/10) 극 방향 원반이 짧다.
 */
export const OBLATE_RADII_KM = {
  Jupiter: { equatorial: 71492, polar: 66854 },
  Saturn: { equatorial: 60268, polar: 54364 },
} as const;

/**
 * 갈릴레이 위성. v0: 평균 충(목성이 태양에서 MEAN_R, 지구에서 MEAN_DELTA AU)일 때의 겉보기 V 등급.
 * 출처: Morrison et al. (1974), SAI(모스크바 대학 천문연구소) Natural Satellites Service 위성 물리 상수 표
 * (www.sai.msu.ru/neb/nss/parcoe.htm, 2026-12 확인)에서 재인용. 이오 5.02, 유로파 5.29, 가니메데 4.61, 칼리스토 5.65.
 */
const GALILEAN: { id: GalileanId; ko: string; v0: number }[] = [
  { id: 'io', ko: '이오', v0: 5.02 },
  { id: 'europa', ko: '유로파', v0: 5.29 },
  { id: 'ganymede', ko: '가니메데', v0: 4.61 },
  { id: 'callisto', ko: '칼리스토', v0: 5.65 },
];
// 평균 충 거리: 목성 궤도 긴반지름 5.203 AU(JPL "Approximate Positions of the Planets", J2000 평균 궤도 요소 5.20289 AU)와 그보다 1 AU 가까운 거리
const MEAN_R = 5.203;
const MEAN_DELTA = MEAN_R - 1;

function vec(v: { x: number; y: number; z: number }): Vec3 {
  return [v.x, v.y, v.z];
}

/** 단위 벡터 d 방향의 하늘에서 동쪽(적경 증가)·북쪽 단위 벡터. observation.tangentPlane의 east, north와 같다 */
function skyFrame(d: Vec3) {
  const ra = Math.atan2(d[1], d[0]);
  const dec = Math.asin(Math.max(-1, Math.min(1, d[2])));
  const east: Vec3 = [-Math.sin(ra), Math.cos(ra), 0];
  const north: Vec3 = [-Math.sin(dec) * Math.cos(ra), -Math.sin(dec) * Math.sin(ra), Math.cos(dec)];
  return { d, east, north };
}
type SkyFrame = ReturnType<typeof skyFrame>;

/** 시선 방향 center(단위 벡터)에서 본 방향 벡터 dir의 위치각(도, 북→동). dir의 시선 성분은 무시된다 */
export function positionAngle(center: Vec3, dir: Vec3): number {
  const f = skyFrame(unit(center));
  return wrap360(Math.atan2(dot(dir, f.east), dot(dir, f.north)) * RAD);
}

/** 위치 벡터 v(같은 원점)를 시선 중심 f.d의 접평면에 투영(각초). tangentPlane과 같은 식 */
function project(f: SkyFrame, v: Vec3): SkyOffset {
  const z = dot(v, f.d);
  return { x: -ARCSEC * dot(v, f.east) / z, y: -ARCSEC * dot(v, f.north) / z };
}

/** 위치각 PA 방향 단위 벡터(§3 접평면) */
function paVector(paDeg: number): SkyOffset {
  return { x: -Math.sin(paDeg * DEG), y: -Math.cos(paDeg * DEG) };
}

/** 납작한 행성을 비스듬히 볼 때 겉보기 극반지름 / 적도반지름. latDeg: 행성 중심에서 본 관측자(또는 태양)의 위도 */
function polarRatio(body: keyof typeof OBLATE_RADII_KM, latDeg: number): number {
  const { equatorial, polar } = OBLATE_RADII_KM[body];
  const s = Math.sin(latDeg * DEG);
  const k = polar / equatorial;
  return Math.sqrt(s * s + k * k * (1 - s * s));
}

/** 접평면 점 p가 중심 (0,0), 적도 반지름 a, 극 반지름 b, 극 위치각 pa인 타원 안에 있는가 */
function insideEllipse(p: SkyOffset, a: number, b: number, pa: number): boolean {
  const u = paVector(pa);
  const along = p.x * u.x + p.y * u.y;   // 극 방향 성분
  const across = p.x * -u.y + p.y * u.x; // 적도 방향 성분
  return (across / a) ** 2 + (along / b) ** 2 < 1;
}

function geocentric(body: BodyId, date: Date | Astronomy.AstroTime): Vec3 {
  // GeoVector는 광행시를 보정한다(행성이 빛을 낸 시각의 위치). 달은 GeoMoon(광행시 1.3초, 무시)
  return body === 'Moon' ? vec(Astronomy.GeoMoon(date)) : vec(Astronomy.GeoVector(body as Astronomy.Body, date, false));
}

/**
 * 납작한 원반의 겉보기 크기(각초)와 자전축 북극의 위치각. 그림 그릴 때 극 방향(polePA)으로 짧은 타원을 쓴다.
 * 계약 밖 추가 도우미.
 */
export function oblateDisk(body: keyof typeof OBLATE_RADII_KM, timeMs: number) {
  const date = new Date(timeMs);
  const g = geocentric(body, date);
  const dist = norm(g);
  const d = scale(g, 1 / dist);
  const north = vec(Astronomy.RotationAxis(body as Astronomy.Body, date).north);
  const earthLat = Math.asin(Math.max(-1, Math.min(1, -dot(north, d)))) * RAD; // 행성 중심에서 본 지구의 위도
  const equatorialArcsec = ARCSEC * Math.asin(OBLATE_RADII_KM[body].equatorial / (dist * Astronomy.KM_PER_AU));
  return {
    equatorialArcsec,
    polarArcsec: equatorialArcsec * polarRatio(body, earthLat),
    polePA: positionAngle(d, north),
    earthLatDeg: earthLat,
  };
}

/**
 * 지구에서 본 갈릴레이 위성 위치. x, y는 목성 중심에서 잰 각초(§3 규약).
 * 광행시: 목성의 겉보기 위치(빛이 목성을 떠난 시각 t − τ의 위치)와 맞추려고 위성도 t − τ에서 계산한다
 * (위성과 목성의 거리 차이로 생기는 몇 초의 광행시 차는 무시, 위치 오차 수십 km).
 * 가려짐(behind)과 통과(transit)는 위성 중심이 납작한 목성 원반 안에 있는지와 목성보다 먼지/가까운지로 판단한다.
 */
export function jupiterMoons(timeMs: number): GalileanMoon[] {
  const back = Astronomy.BackdatePosition(new Date(timeMs), Astronomy.Body.Earth, Astronomy.Body.Jupiter, false);
  const emitted = back.t; // 빛이 목성을 떠난 시각
  const J = vec(back);    // 지구(t) → 목성(t − τ), AU. GeoVector(Jupiter)와 같다
  const dist = norm(J);
  const f = skyFrame(scale(J, 1 / dist));
  const north = vec(Astronomy.RotationAxis(Astronomy.Body.Jupiter, emitted).north);
  const pa = positionAngle(f.d, north);
  const earthLat = Math.asin(Math.max(-1, Math.min(1, -dot(north, f.d)))) * RAD;
  const { equatorial } = OBLATE_RADII_KM.Jupiter;
  const a = ARCSEC * Math.asin(equatorial / (dist * Astronomy.KM_PER_AU));
  const b = a * polarRatio('Jupiter', earthLat);

  // 그림자: 태양 → 목성 방향으로 뻗는 원기둥(그림자 원뿔 길이 약 9천만 km ≫ 위성 궤도라 근사 가능)
  const helio = vec(Astronomy.HelioVector(Astronomy.Body.Jupiter, emitted));
  const r = norm(helio);
  const anti = scale(helio, 1 / r);
  const sunLat = Math.asin(Math.max(-1, Math.min(1, dot(north, anti)))) * RAD;
  const poleInShadow = unit(sub(north, scale(anti, dot(north, anti))));
  const aAu = equatorial / Astronomy.KM_PER_AU;
  const bAu = aAu * polarRatio('Jupiter', sunLat);
  const inShadow = (m: Vec3) => {
    const along = dot(m, anti);
    if (along <= 0) return false;
    const perp = sub(m, scale(anti, along));
    const cp = dot(perp, poleInShadow);
    const ce = norm(sub(perp, scale(poleInShadow, cp)));
    return (ce / aAu) ** 2 + (cp / bAu) ** 2 < 1;
  };

  const magShift = 5 * Math.log10((r * dist) / (MEAN_R * MEAN_DELTA));
  const info = Astronomy.JupiterMoons(emitted);
  return GALILEAN.map(({ id, ko, v0 }) => {
    const s = info[id];
    const m: Vec3 = [s.x, s.y, s.z]; // 목성 중심 기준 위성 위치(EQJ, AU)
    const p = project(f, add(J, m));
    const inside = insideEllipse(p, a, b, pa);
    const far = dot(m, f.d) > 0; // 목성보다 지구에서 멀다
    return {
      id, ko, x: p.x, y: p.y,
      behind: inside && far,
      transit: inside && !far,
      mag: v0 + magShift,
      eclipsed: inShadow(m),
    };
  });
}

/**
 * 토성 고리의 기울기와 방향.
 * - tiltDeg: Illumination(Saturn).ring_tilt 그대로(부호 포함). 크기는 고리면과 시선 사이 각 |B|.
 *   부호 규약(RotationAxis 북극 벡터와 지구–토성 방향으로 확인, tests/planet-detail.test.ts):
 *   tiltDeg = −B(Meeus 45장, 토성 중심에서 본 지구의 고리면 위도, 북쪽 +).
 *   즉 tiltDeg > 0 이면 지구가 고리면 남쪽에 있어 고리 남쪽 면이 보이고(2025년 3월 이후 ~ 2039년), tiltDeg < 0 이면 북쪽 면이 보인다.
 *   예: 2027년 1월 약 +6.7°, 2032년 초 약 +26.5°, Meeus 예제 45.a(1992-12-16) −16.4°(B = +16.442°).
 * - polePA: 토성 자전축 북극의 위치각(RotationAxis, IAU 2015). 고리 타원의 짧은 축이 이 방향이다.
 * - nearSidePA: 고리 중 행성 원반 앞을 가리는(지구에 가까운) 절반이 치우친 쪽의 위치각.
 *   tiltDeg > 0이면 polePA 쪽, < 0이면 반대쪽. 계약 밖 추가 정보.
 * 고리 겉보기 타원: 긴반지름 = 고리 반지름의 각크기, 짧은반지름 = 긴반지름 × sin|tiltDeg|.
 */
export function saturnRings(timeMs: number): { tiltDeg: number; polePA: number; nearSidePA: number } {
  const tiltDeg = Astronomy.Illumination(Astronomy.Body.Saturn, new Date(timeMs)).ring_tilt ?? 0;
  const pa = polePA('Saturn', timeMs);
  return { tiltDeg, polePA: pa, nearSidePA: wrap360(tiltDeg >= 0 ? pa : pa + 180) };
}

/** 자전축 북극(IAU 정의: 태양계 불변면의 북쪽에 있는 극)의 위치각(도). Meeus의 P와 같은 양 */
export function polePA(body: 'Moon' | 'Mars' | 'Jupiter' | 'Saturn', timeMs: number): number {
  const date = new Date(timeMs);
  const north = vec(Astronomy.RotationAxis(body as Astronomy.Body, date).north);
  return positionAngle(geocentric(body, date), north);
}

/**
 * 밝은 가장자리(태양 쪽)의 위치각 χ(도). Meeus 48.5
 * χ = atan2(cosδ☉ sin(α☉−α), sinδ☉ cosδ − cosδ☉ sinδ cos(α☉−α)) 와 같은 값을 벡터로 계산한다
 * (천체 방향에서 지구 중심 태양 방향으로 가는 대원의 위치각). 태양 자신은 0을 돌려준다.
 */
export function brightLimbPA(body: BodyId, timeMs: number): number {
  if (body === 'Sun') return 0;
  const date = new Date(timeMs);
  return positionAngle(geocentric(body, date), geocentric('Sun', date));
}

export interface MoonOrientation {
  /** 칭동(도): 지구 쪽을 향한 달 표면 점(지구 직하점)의 월면 경도(동경 +, 위기의 바다 쪽)와 위도(북 +). Libration().elon, elat */
  libLon: number; libLat: number;
  /** 달 자전축 북극의 위치각(도) */
  polePA: number;
  /** 밝은 가장자리의 위치각(도) */
  brightLimbPA: number;
  /** 밝게 보이는 비율 0(삭) ~ 1(망) */
  phaseFraction: number;
}

export function moonOrientation(timeMs: number): MoonOrientation {
  const date = new Date(timeMs);
  const lib = Astronomy.Libration(date);
  return {
    libLon: lib.elon,
    libLat: lib.elat,
    polePA: polePA('Moon', timeMs),
    brightLimbPA: brightLimbPA('Moon', timeMs),
    phaseFraction: Astronomy.Illumination(Astronomy.Body.Moon, date).phase_fraction,
  };
}
