// 망원경으로 나누어 보는 실제 이중성·다중성 (모듈 B 관측 과제, 모듈 C 촬영 공용).
//
// 좌표 규약은 observation.tangentPlane과 같다: 북쪽이 위, 동쪽이 왼쪽인 영상에서
// x는 오른쪽(서쪽), y는 아래쪽(남쪽)이 양수(각초). 위치각 PA는 북쪽에서 동쪽으로 잰 각.
//
// 자료 출처(값마다 아래에 다시 적는다):
// - 각거리·위치각: 워싱턴 이중성 목록 WDS(Mason+ 2001-, VizieR B/wds/wds, 2026-10-19판)의 마지막 측정값과 그 연도.
//   WDS는 각거리를 0.1″, 위치각을 1° 단위로 준다.
// - 구성 별의 V 등급과 B−V: 예일 밝은 별 목록 5판(Hoffleit & Warren 1991, VizieR V/50, 측정 연도 표시 없음)과
//   SIMBAD에 실린 Tycho-2(Høg+ 2000)·Tycho 이중성 목록 TDSC(Fabricius+ 2002, 관측 원기 약 1991.6) 값.
// - 따로 잰 B−V가 없는 별은 분광형에서 추정했다: Pecaut & Mamajek(2013) 표 5의 갱신판
//   (E. Mamajek, "A Modern Mean Dwarf Stellar Color and Effective Temperature Sequence", 2022.04.16판).

import type { StarComponent } from './observation';

export interface PairMeasure {
  from: string; to: string; // 구성 별 label
  sep: number; pa: number; // 각초, 도
  year: number;
  source: string;
}

export interface DoubleStar {
  id: string;
  ko: string;
  en: string;
  /** 별자리와 바이어 이름(목록 표시용) */
  constellation: string;
  /** 주성 HIP(별 목록에 있음) */
  hip: number;
  /** 별 목록(sky-data.json)에 따로 들어 있는 구성 별. 구성 별로 그리므로 배경별 목록에서 뺀다 */
  excludeHips: number[];
  season: string;
  /** A는 (0, 0) */
  components: StarComponent[];
  /** components를 만든 실제 측정값(시험·설명용) */
  measures: PairMeasure[];
  note: string;
  source: string;
  /** 각거리·위치각 측정 연도(가까운 쌍 기준) */
  epoch: number;
}

const RAD = Math.PI / 180;

/** 각거리 ρ(각초)와 위치각 θ(도) → 접평면 x, y(각초). PA 90°(동쪽)는 x가 음수(왼쪽) */
export function sepPaToOffset(sepArcsec: number, paDeg: number): { x: number; y: number } {
  return { x: -sepArcsec * Math.sin(paDeg * RAD), y: -sepArcsec * Math.cos(paDeg * RAD) };
}

/** sepPaToOffset의 역변환. pa는 0~360° */
export function offsetToSepPa(x: number, y: number): { sep: number; pa: number } {
  const pa = Math.atan2(-x, -y) / RAD;
  return { sep: Math.hypot(x, y), pa: ((pa % 360) + 360) % 360 };
}

/** 구성 별 a에서 본 b의 각거리·위치각 */
export function componentSepPa(a: StarComponent, b: StarComponent) {
  return offsetToSepPa(b.x - a.x, b.y - a.y);
}

/** 가장 가까운 두 구성 별(분해능 확대 창용). 구성 별이 둘보다 적으면 null */
export function closestPair(components: StarComponent[]): [StarComponent, StarComponent] | null {
  let best: [StarComponent, StarComponent] | null = null;
  let min = Infinity;
  for (let i = 0; i < components.length; i++) {
    for (let j = i + 1; j < components.length; j++) {
      const d = Math.hypot(components[i].x - components[j].x, components[i].y - components[j].y);
      if (d < min) { min = d; best = [components[i], components[j]]; }
    }
  }
  return best;
}

const star = (label: string, sep: number, pa: number, mag: number, bv: number): StarComponent =>
  ({ label, ...sepPaToOffset(sep, pa), mag, bv });
const primary = (mag: number, bv: number): StarComponent => ({ label: 'A', x: 0, y: 0, mag, bv });
const WDS = 'WDS(VizieR B/wds/wds)';

// 엡실론 리라: 주성 ε¹ A에서 ε² D까지는 WDS STFA 37 AD(2021) 208.2″·172°,
// ε² C→D는 WDS STF 2383 CD(2025) 2.4″·74°. C의 위치는 D에서 CD 벡터를 빼서 구한다(A→C ≈ 208.5″·172.7°).
// 확인: Tycho 이중성 목록(TDSC, 1991.6)의 A→C 208.48″·172.2°, 히파르코스 신판 위치로 잰 A→C 208.5″와 맞는다.
const epsD = star('D', 208.2, 172, 5.35, 0.23);
const epsCD = sepPaToOffset(2.4, 74);
const epsC: StarComponent = { label: 'C', x: epsD.x - epsCD.x, y: epsD.y - epsCD.y, mag: 5.23, bv: 0.17 };

export const DOUBLE_STARS: DoubleStar[] = [
  {
    id: 'albireo', ko: '알비레오', en: 'Albireo', constellation: '백조자리 β', hip: 95947, excludeHips: [95951],
    season: '여름·가을 저녁',
    // A: BSC HR 7417 V 3.08, B−V 1.13 (A는 0.3″ 떨어진 Aa·Ac를 합친 빛. 작은 망원경으로는 나뉘지 않는다)
    // B: BSC HR 7418 V 5.11, B−V −0.10. WDS의 B 등급 4.68은 Tycho VT 값이라 쓰지 않았다.
    // AB: WDS STFA 43 AB, 2025년 34.3″·54°.
    components: [primary(3.08, 1.13), star('B', 34.3, 54, 5.11, -0.10)],
    measures: [{ from: 'A', to: 'B', sep: 34.3, pa: 54, year: 2025, source: WDS + ' STFA 43 AB' }],
    note: '주황빛 주성과 푸른빛 반성의 색 대비가 뚜렷합니다. 낮은 배율에서도 두 별로 나뉩니다.',
    source: 'WDS STFA 43 AB(2025), 등급·색지수는 예일 밝은 별 목록(BSC5)', epoch: 2025,
  },
  {
    id: 'eps-lyr', ko: '엡실론 리라', en: 'Epsilon Lyrae', constellation: '거문고자리 ε', hip: 91919, excludeHips: [91926],
    season: '여름 저녁',
    // ε¹ A·B: WDS STF 2382 AB, 2025년 2.1″·342°. ε² C·D: WDS STF 2383 CD, 2025년 2.4″·74°.
    // V 등급과 B−V(SIMBAD): ε¹ A 4.99/0.12, ε¹ B 6.06/0.30 (Tycho-2, Høg+ 2000),
    // ε² C 5.23/0.17, ε² D 5.35/0.23 (TDSC, Fabricius+ 2002).
    components: [primary(4.99, 0.12), star('B', 2.1, 342, 6.06, 0.30), epsC, epsD],
    measures: [
      { from: 'A', to: 'B', sep: 2.1, pa: 342, year: 2025, source: WDS + ' STF 2382 AB' },
      { from: 'C', to: 'D', sep: 2.4, pa: 74, year: 2025, source: WDS + ' STF 2383 CD' },
      { from: 'A', to: 'D', sep: 208.2, pa: 172, year: 2021, source: WDS + ' STFA 37 AD' },
    ],
    note: '맨눈·쌍안경으로는 ε¹과 ε² 두 별(약 3.5′)로 보이고, 구경이 크고 배율이 높으면 각각이 다시 둘로 나뉘어 네 별이 됩니다(이중의 이중성).',
    source: 'WDS STF 2382 AB·STF 2383 CD(2025), STFA 37 AD(2021), 등급·색지수는 Tycho-2·TDSC', epoch: 2025,
  },
  {
    id: 'mizar', ko: '미자르와 알코르', en: 'Mizar and Alcor', constellation: '큰곰자리 ζ', hip: 65378, excludeHips: [65477],
    season: '봄 저녁(한국에서는 1년 내내 지평선 위)',
    // A: BSC HR 5054 V 2.27, B−V 0.02. B: BSC HR 5055 V 3.95, B−V 0.13. 알코르: BSC HR 5062 V 4.01, B−V 0.16.
    // AB: WDS STF 1744 AB, 2022년 14.4″·153°.
    // 알코르: WDS의 마지막 측정(2020년 715.5″·73°)은 별 위치와 맞지 않아, 히파르코스 신판(van Leeuwen 2007,
    // VizieR I/311, 원기 1991.25) 위치로 잰 708.5″·71.3°를 쓴다(두 별의 고유운동이 거의 같아 지금도 0.4″ 안쪽으로 같다).
    components: [primary(2.27, 0.02), star('B', 14.4, 153, 3.95, 0.13), star('알코르', 708.5, 71.3, 4.01, 0.16)],
    measures: [
      { from: 'A', to: 'B', sep: 14.4, pa: 153, year: 2022, source: WDS + ' STF 1744 AB' },
      { from: 'A', to: '알코르', sep: 708.5, pa: 71.3, year: 1991.25, source: '히파르코스 신판 위치(van Leeuwen 2007)' },
    ],
    note: '맨눈으로 미자르와 알코르(약 12′)가 나뉘고, 망원경으로 보면 미자르가 다시 A·B 두 별(14″)로 나뉩니다.',
    source: 'WDS STF 1744 AB(2022), 알코르는 히파르코스 신판 위치, 등급·색지수는 BSC5', epoch: 2022,
  },
  {
    id: 'castor', ko: '카스토르', en: 'Castor', constellation: '쌍둥이자리 α', hip: 36850, excludeHips: [],
    season: '겨울 저녁',
    // A: BSC HR 2891 V 1.98, B−V 0.03. B: BSC HR 2890 V 2.88, B−V 0.04.
    // AB: WDS STF 1110 AB, 2023년 5.4″·51°. 궤도 운동으로 해마다 조금씩 바뀐다.
    // 별 목록의 등급 1.58은 A와 B를 합친 빛이다.
    components: [primary(1.98, 0.03), star('B', 5.4, 51, 2.88, 0.04)],
    measures: [{ from: 'A', to: 'B', sep: 5.4, pa: 51, year: 2023, source: WDS + ' STF 1110 AB' }],
    note: '밝기가 비슷한 흰 별 두 개가 약 5″ 떨어져 있습니다. 두 별이 서로 돌고 있어 위치각이 해마다 조금씩 바뀝니다.',
    source: 'WDS STF 1110 AB(2023), 등급·색지수는 BSC5', epoch: 2023,
  },
  {
    id: 'rigel', ko: '리겔', en: 'Rigel', constellation: '오리온자리 β', hip: 24436, excludeHips: [],
    season: '겨울 저녁',
    // A: BSC HR 1713 V 0.12, B−V −0.03. B: WDS 등급 6.8(B 자체가 0.1″ 쌍 BC라 합친 빛).
    // B의 B−V는 따로 잰 값이 없어 분광형 B9V(WDS·SIMBAD "B9+B9")에서 추정: −0.07(Mamajek 표 B9V).
    // A–BC: WDS STF 668 A,BC, 2023년 9.4″·204°.
    components: [primary(0.12, -0.03), star('B', 9.4, 204, 6.8, -0.07)],
    measures: [{ from: 'A', to: 'B', sep: 9.4, pa: 204, year: 2023, source: WDS + ' STF 668 A,BC' }],
    note: '두 별의 밝기 차이가 약 6.7등급(약 470배)이라 반성이 주성 빛에 묻히기 쉽습니다. 시상이 좋은 밤에 중간 배율 이상으로 찾아보세요.',
    source: 'WDS STF 668 A,BC(2023), A 등급·색지수는 BSC5, B 색지수는 분광형으로 추정', epoch: 2023,
  },
  {
    id: 'almach', ko: '알마크', en: 'Almach', constellation: '안드로메다자리 γ', hip: 9640, excludeHips: [],
    season: '가을·겨울 저녁',
    // A: BSC HR 603 V 2.26, B−V 1.37. B: BSC HR 604 V 4.84, B−V 0.03(B·C가 0.4″ 쌍이라 합친 값).
    // A–BC: WDS STF 205 A,BC, 2024년 9.5″·63°.
    components: [primary(2.26, 1.37), star('B', 9.5, 63, 4.84, 0.03)],
    measures: [{ from: 'A', to: 'B', sep: 9.5, pa: 63, year: 2024, source: WDS + ' STF 205 A,BC' }],
    note: '금빛 주성과 푸른빛 반성이 대비를 이룹니다. 알비레오보다 가까워 배율을 조금 더 높여야 나뉩니다.',
    source: 'WDS STF 205 A,BC(2024), 등급·색지수는 BSC5', epoch: 2024,
  },
  {
    id: 'polaris', ko: '북극성', en: 'Polaris', constellation: '작은곰자리 α', hip: 11767, excludeHips: [],
    season: '사계절',
    // A: BSC HR 424 V 2.02, B−V 0.60.
    // B: Gaia DR3 G 8.63, BP−RP 0.49 → Riello+ 2021의 G−V 변환식으로 V ≈ 8.7.
    //    B−V는 따로 잰 값이 없어 분광형 F3V(WDS)에서 추정: 0.39(Mamajek 표 F3V).
    // AB: WDS STF 93 AB, 2016년 18.4″·236°.
    components: [primary(2.02, 0.60), star('B', 18.4, 236, 8.7, 0.39)],
    measures: [{ from: 'A', to: 'B', sep: 18.4, pa: 236, year: 2016, source: WDS + ' STF 93 AB' }],
    note: '밝은 주성에서 약 18″ 떨어진 곳에 9등급에 가까운 어두운 반성이 있습니다. 두 별의 밝기 차이(약 6.7등급)가 커서 반성을 찾기 어렵습니다.',
    source: 'WDS STF 93 AB(2016), A 등급·색지수는 BSC5, B 등급은 Gaia DR3에서 환산, B 색지수는 분광형으로 추정', epoch: 2016,
  },
];

export const DOUBLE_BY_HIP = new Map(DOUBLE_STARS.map((d) => [d.hip, d]));
export const DOUBLE_BY_ID = new Map(DOUBLE_STARS.map((d) => [d.id, d]));
