// 극축 망원경으로 본 북쪽 하늘. 화면과 상관없는 계산만 둔다 (tests/telescope3d-polar.test.ts)
// 극축 망원경은 극축과 나란하므로 시야의 한가운데가 곧 극축이 향하는 곳이다.
// 북극성은 하늘의 북극에서 조금 떨어져 하루에 한 바퀴 돈다. 그래서 날짜와 시각마다 북극성이 와야 할 자리가 다르다.
import { Body, Equator, Horizon, MakeTime, Observer, Rotation_EQJ_EQD, RotateVector, SiderealTime, Vector } from 'astronomy-engine';
import { STARS, type Star } from '../engine/catalog';
import { eqToHorVec, wrap360, type Vec3 } from '../engine/coords';
import { D2R, polarError, polarToHorizon } from './kinematics';

export interface Site {
  name: string;
  lat: number;
  lon: number;
}
/** 시야에서의 자리 (도). x는 오른쪽, y는 아래쪽이 +다. 상의 상하좌우가 뒤집혀, 오른쪽이 서쪽이고 아래쪽이 천정 쪽이다 */
export interface Spot {
  x: number;
  y: number;
}
export interface Dot extends Spot {
  hip: number;
  mag: number;
  bv: number;
}
export interface PolarSky {
  /** 시야 안팎의 별. 북극성도 들어 있다 */
  stars: Dot[];
  polaris: Spot;
  /** 극축이 하늘의 북극을 향할 때 북극성이 보일 자리 */
  target: Spot;
  /** 하늘의 북극 */
  pole: Spot;
  /** 하늘의 북극에서 북극성까지의 각 (도) */
  radius: number;
  /** 극축이 하늘의 북극에서 벗어난 각 (도) */
  error: number;
}

/** 극축 망원경의 시야 반지름 (도). 모형 값이다 */
export const FIELD = 3.5;
export const POLARIS = 11767;
/** 극축이 맞은 것으로 보는 오차 (도). 시야에 그리는 작은 동그라미의 반지름이기도 하다 */
export const ALIGNED = 0.15;

/** 하늘의 북극 둘레 별. 극축이 가장 크게 어긋나도 시야에 들 수 있는 것까지 */
const NEAR: Star[] = STARS.filter((s) => s.dec > 60);
const CENTER = STARS.find((s) => s.hip === POLARIS)!;

/** 한국 표준시의 날짜('2027-01-05')와 그날 0시부터 센 분. 1440을 넘으면 다음 날 */
export function kst(day: string, minutes: number): Date {
  return new Date(Date.parse(`${day}T00:00:00+09:00`) + minutes * 60_000);
}

/** 하늘이 밝아 북극성을 보기 어려운 때인지: 태양이 지평선 아래 6도보다 높다 */
export function tooBright(site: Site, time: Date): boolean {
  const here = new Observer(site.lat, site.lon, 0);
  const sun = Equator(Body.Sun, time, here, true, true);
  return Horizon(time, here, sun.ra, sun.dec).altitude > -6;
}

/** 지평 방향(동, 북, 위) → 극축 망원경의 시야. 등 뒤에 있으면 null */
function project([e, n, u]: Vec3, alt: number, az: number): Spot | null {
  const f = polarToHorizon([0, 0, 1], alt, az);
  const right: Vec3 = [Math.cos(az * D2R), -Math.sin(az * D2R), 0]; // 극축을 따라 북쪽을 볼 때 오른쪽(동)
  const up: Vec3 = [right[1] * f[2] - right[2] * f[1], right[2] * f[0] - right[0] * f[2], right[0] * f[1] - right[1] * f[0]];
  const dot = (v: Vec3) => v[0] * e + v[1] * n + v[2] * u;
  const depth = dot(f);
  if (depth <= 0.2) return null;
  return { x: -dot(right) / depth / D2R, y: dot(up) / depth / D2R };
}

/** axis = 극축의 고도와 방위 (방위는 북에서 동으로) */
export function polarSky(site: Site, time: Date, axis: { alt: number; az: number }): PolarSky {
  const t = MakeTime(time);
  const lst = wrap360(SiderealTime(t) * 15 + site.lon);
  // 별 목록은 2000년의 북극을 기준으로 한다. 북극은 세차 운동으로 옮겨 가므로 그날의 북극으로 고친다
  const ofDate = Rotation_EQJ_EQD(t);
  const sky = (s: Star): Vec3 => {
    const v = RotateVector(ofDate, new Vector(...s.v, t));
    return [v.x, v.y, v.z];
  };
  const see = (v: Vec3, alt = axis.alt, az = axis.az) => project(eqToHorVec(v, lst, site.lat), alt, az);
  const polaris = sky(CENTER);
  return {
    stars: NEAR.flatMap((s) => {
      const p = see(sky(s));
      return p && Math.hypot(p.x, p.y) < FIELD + 0.3 ? [{ ...p, hip: s.hip, mag: s.mag, bv: s.bv }] : [];
    }),
    polaris: see(polaris)!,
    target: see(polaris, site.lat, 0)!,
    pole: see([0, 0, 1])!,
    radius: Math.acos(polaris[2]) / D2R,
    error: polarError(axis.alt, axis.az, site.lat),
  };
}
