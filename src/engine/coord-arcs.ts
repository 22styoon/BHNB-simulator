// 선택한 천체의 좌표를 천구 위의 호로 나타내기 위한 계산.
// 화면 그리기와 분리된 순수 함수라서 테스트할 수 있다.
// 모든 호는 지평 좌표 벡터(x = 동, y = 북, z = 천정) 목록으로 돌려준다.
import { altAzToHorVec, eqToHorVec, horVecToAltAz, sphToVec, vecToSph, wrap180, wrap360, type Vec3 } from './coords';

export interface CoordValues {
  /** 방위각 (북 = 0°, 동 = 90°). 천정·천저에서는 NaN */
  az: number;
  /** 고도 (도) */
  alt: number;
  /** 적경 (도, 0~360). 천구의 극에서는 NaN */
  ra: number;
  /** 적위 (도) */
  dec: number;
  /** 시간각 (도, −180~180, 서쪽 = +) */
  ha: number;
  /** 지방항성시 (도) */
  lst: number;
}

export interface CoordArcs extends CoordValues {
  /** 천체의 지평 벡터 */
  hor: Vec3;
  /** 북점 → 천체 아래 지평선 위 점 (방위각) */
  azArc: Vec3[];
  /** 지평선 → 천체 (고도) */
  altArc: Vec3[];
  /** 춘분점 → 천체를 지나는 시간권과 천구 적도의 교점 (적경) */
  raArc: Vec3[];
  /** 천구 적도 → 천체 (적위) */
  decArc: Vec3[];
}

/** 방향이 정의되지 않는다고 보는 한계 (단위 벡터 수평 성분) */
export const SINGULAR_EPS = 1e-9;

function samples(from: number, to: number, stepDeg = 1): number[] {
  const n = Math.max(2, Math.ceil(Math.abs(to - from) / stepDeg) + 1);
  return Array.from({ length: n }, (_, i) => from + ((to - from) * i) / (n - 1));
}

/** 적도 단위벡터 → 좌표값 */
export function coordValues(vEq: Vec3, lstDeg: number, latDeg: number): CoordValues {
  const hor = eqToHorVec(vEq, lstDeg, latDeg);
  const { az, alt } = horVecToAltAz(hor);
  const [ra, dec] = vecToSph(vEq);
  const horizontalLen = Math.hypot(hor[0], hor[1]);
  const polarLen = Math.hypot(vEq[0], vEq[1]);
  return {
    az: horizontalLen < SINGULAR_EPS ? NaN : az,
    alt,
    ra: polarLen < SINGULAR_EPS ? NaN : ra,
    dec,
    ha: polarLen < SINGULAR_EPS ? NaN : wrap180(lstDeg - ra),
    lst: wrap360(lstDeg),
  };
}

/** 적도 단위벡터 → 좌표값과 네 개의 호 */
export function coordArcs(vEq: Vec3, lstDeg: number, latDeg: number): CoordArcs {
  const c = coordValues(vEq, lstDeg, latDeg);
  const toHor = (v: Vec3) => eqToHorVec(v, lstDeg, latDeg);
  const az = Number.isNaN(c.az) ? 0 : c.az;
  const ra = Number.isNaN(c.ra) ? 0 : c.ra;
  return {
    ...c,
    hor: toHor(vEq),
    azArc: Number.isNaN(c.az) ? [] : samples(0, az).map((a) => altAzToHorVec(a, 0)),
    altArc: samples(0, c.alt).map((h) => altAzToHorVec(az, h)),
    raArc: Number.isNaN(c.ra) ? [] : samples(0, ra).map((a) => toHor(sphToVec(a, 0))),
    decArc: samples(0, c.dec).map((d) => toHor(sphToVec(ra, d))),
  };
}

/**
 * 적경(도)을 "5h 55m" 형태로. 분 아래는 버림:
 * 23h 59m 40s를 반올림해 "0h 00m"으로 적으면 거의 한 바퀴인 적경 호와 어긋난다.
 * (계산 오차로 정각보다 아주 조금 작은 값은 정각으로 봄)
 */
export function fmtRA(raDeg: number): string {
  if (Number.isNaN(raDeg)) return '정의되지 않음';
  const totalMin = Math.min(Math.floor((wrap360(raDeg) / 15) * 60 + 1e-6), 24 * 60 - 1);
  return `${Math.floor(totalMin / 60)}h ${String(totalMin % 60).padStart(2, '0')}m`;
}

/** 방위각(도)을 "359°" 형태로. 적경과 같은 이유로 버림 (359.6°가 "360°"로 보이지 않게) */
export function fmtAz(azDeg: number, digits = 0): string {
  if (Number.isNaN(azDeg)) return '정의되지 않음';
  const f = 10 ** digits;
  const v = Math.min(Math.floor(wrap360(azDeg) * f + 1e-6), 360 * f - 1) / f;
  return `${v.toFixed(digits)}°`;
}

/** 시간각(도)을 "+1h 20m" 형태로 (+ = 남중 뒤, 서쪽) */
export function fmtHA(haDeg: number): string {
  if (Number.isNaN(haDeg)) return '정의되지 않음';
  const sign = haDeg < 0 ? '−' : '+';
  const totalMin = Math.round((Math.abs(haDeg) / 15) * 60);
  return `${sign}${Math.floor(totalMin / 60)}h ${String(totalMin % 60).padStart(2, '0')}m`;
}

/** 부호 있는 각을 "+7.4°" 형태로 */
export function fmtSigned(deg: number, digits = 1): string {
  return `${deg >= 0 ? '+' : '−'}${Math.abs(deg).toFixed(digits)}°`;
}
