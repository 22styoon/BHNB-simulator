// 연주시차를 보여 줄 가까운 별들.
// plx: 연주시차(″). Gaia DR3 또는 Hipparcos(2007) 값을 반올림했다.
// ra/dec: J2000 (도). 고유운동과 광행차는 다루지 않는다.

import * as A from 'astronomy-engine';
import { unitFromLonLat } from './frames.js';

export const PARALLAX_STARS = [
  { id: 'barnard', ko: '바너드별', hip: 87937, ra: 269.4521, dec: 4.6934, plx: 0.5470, mag: 9.5,
    note: '뱀주인자리. 맨눈으로는 보이지 않는 어두운 적색왜성' },
  { id: 'sirius', ko: '시리우스', hip: 32349, ra: 101.2872, dec: -16.7161, plx: 0.3792, mag: -1.44,
    note: '큰개자리. 밤하늘에서 가장 밝은 별' },
  { id: 'epseri', ko: '에리다누스자리 ε', hip: 16537, ra: 53.2327, dec: -9.4583, plx: 0.3110, mag: 3.73,
    note: '황도에서 가까워 시차 타원이 납작하다' },
  { id: '61cyg', ko: '백조자리 61', hip: 104214, ra: 316.7248, dec: 38.7494, plx: 0.2860, mag: 5.2,
    note: '1838년 베셀이 처음으로 연주시차를 잰 별' },
  { id: 'procyon', ko: '프로키온', hip: 37279, ra: 114.8255, dec: 5.2250, plx: 0.2846, mag: 0.40,
    note: '작은개자리' },
  { id: 'altair', ko: '알타이르', hip: 97649, ra: 297.6958, dec: 8.8683, plx: 0.1950, mag: 0.76,
    note: '독수리자리, 여름철 대삼각형' },
  { id: 'vega', ko: '베가', hip: 91262, ra: 279.2347, dec: 38.7837, plx: 0.1302, mag: 0.03,
    note: '거문고자리, 여름철 대삼각형' },
  { id: 'acen', ko: '알파 센타우리', hip: 71683, ra: 219.9021, dec: -60.8340, plx: 0.7471, mag: -0.01,
    note: '태양에서 가장 가까운 항성계. 한국에서는 보이지 않는다' },
];

const AU_PER_PC = 206264.806;
const ROT_ECL_EQJ = A.Rotation_ECL_EQJ();

export function parallaxStar(id) {
  return PARALLAX_STARS.find((s) => s.id === id) || PARALLAX_STARS[0];
}

export function distancePc(star) {
  return 1 / star.plx;
}

export function distanceLy(star) {
  return 3.26156 / star.plx;
}

/**
 * 지구에서 본 별의 겉보기 방향 (EQJ 단위벡터).
 * earthEcl: 태양 중심 지구 위치 (J2000 황도좌표, AU). k: 과장 배율 (1이면 실제).
 * 별까지 거리를 1/k로 줄이면 시차각이 k배가 된다.
 */
export function apparentDirection(star, earthEcl, k = 1) {
  return apparentDirectionEqj(star, A.RotateVector(ROT_ECL_EQJ, earthEcl), k);
}

/** 위와 같되 지구 위치를 J2000 적도좌표(EQJ, AU)로 받는다 (A.HelioVector 결과 그대로) */
export function apparentDirectionEqj(star, e, k = 1) {
  const u = unitFromLonLat(star.ra, star.dec);
  const d = (AU_PER_PC / star.plx) / k;
  const x = u.x * d - e.x;
  const y = u.y * d - e.y;
  const z = u.z * d - e.z;
  const r = Math.hypot(x, y, z);
  return { x: x / r, y: y / r, z: z / r };
}
