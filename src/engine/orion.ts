// DEPTH-01 오리온자리의 깊이: 거리가 다른 별이 천구에서 한 평면 그림으로 보이는 까닭.
// 방향은 앱의 별 목록(J2000), 거리는 아래 두 자료에서 고른다. 거리 단위는 광년(ly).
//
// 좌표 규약: 지구(관찰자)가 원점이고, 지구에서 오리온자리 가운데를 똑바로 볼 때를 기준으로
//   x = 하늘의 서쪽(화면 오른쪽), y = 북쪽(위), z = 보는 사람 쪽(오리온은 −z 방향).
// 오리온 가운데의 적위를 0°로 잡았으므로 y = 0 평면은 천구 적도면과 같다.
import { STARS } from './catalog';
import { RAD, angleBetween, cross, dot, norm, scale, sphToVec, sub, unit, type Vec3 } from './coords';

export const ORION_MODEL_VERSION = 'DEPTH-01 v1';

/** 1 파섹 = 3.26156 광년 */
export const LY_PER_PC = 3.261563777;

export type OrionId = 'betelgeuse' | 'rigel' | 'bellatrix' | 'mintaka' | 'alnilam' | 'alnitak' | 'saiph' | 'meissa';

/** modern: 별마다 최근 연구값, hipparcos: 히파르코스 시차 하나로 통일 */
export type DistanceSource = 'modern' | 'hipparcos';

/** 거리와 1σ 범위 [pc] */
export interface Distance {
  pc: number;
  minPc: number;
  maxPc: number;
  source: string;
}

export interface OrionStar {
  id: OrionId;
  hip: number;
  ko: string;
  bayer: string;
  /** 지구에서 본 겉보기 등급 */
  mag: number;
  bv: number;
  /** J2000 적도 단위 벡터 */
  eq: Vec3;
  /** 위 좌표 규약의 단위 벡터 */
  dir: Vec3;
  /** 히파르코스 연주시차와 오차 [밀리각초] (van Leeuwen 2007, CDS I/311) */
  plx: number;
  ePlx: number;
  distance: Record<DistanceSource, Distance>;
}

/** 연주시차(밀리각초) → 거리. 오차 범위는 시차의 1σ를 그대로 옮긴 것이라 먼 쪽이 더 넓다 */
export function parallaxDistance(plx: number, ePlx: number): Distance {
  return { pc: 1000 / plx, minPc: 1000 / (plx + ePlx), maxPc: 1000 / (plx - ePlx), source: '히파르코스 시차 (van Leeuwen 2007)' };
}

const pc = (value: number, minus: number, plus: number, source: string): Distance => ({ pc: value, minPc: value - minus, maxPc: value + plus, source });

// 보이는 차례는 왼쪽 위(베텔게우스)부터.
// 히파르코스로 믿을 만하게 잴 수 있는 별(시차 오차 10% 안팎)은 두 자료가 같은 값이다.
const TABLE: { id: OrionId; hip: number; ko: string; bayer: string; plx: number; ePlx: number; modern?: Distance }[] = [
  { id: 'betelgeuse', hip: 27989, ko: '베텔게우스', bayer: 'α', plx: 6.55, ePlx: 0.83, modern: pc(168, 15, 27, '맥동 모형 (Joyce 등 2020)') },
  { id: 'bellatrix', hip: 25336, ko: '벨라트릭스', bayer: 'γ', plx: 12.92, ePlx: 0.52 },
  { id: 'meissa', hip: 26207, ko: '메이사', bayer: 'λ', plx: 2.97, ePlx: 0.55, modern: pc(400, 4, 4, '람다 오리온 성단의 가이아 거리 (Kounkel 등 2018)') },
  { id: 'alnitak', hip: 26727, ko: '알니탁', bayer: 'ζ', plx: 4.43, ePlx: 0.64, modern: pc(387, 54, 54, '분광 측광 거리 (Hummel 등 2013)') },
  { id: 'alnilam', hip: 26311, ko: '알닐람', bayer: 'ε', plx: 1.65, ePlx: 0.45, modern: pc(384, 8, 8, '간섭계 모형 (Oplištilová 등 2025)') },
  { id: 'mintaka', hip: 25930, ko: '민타카', bayer: 'δ', plx: 4.71, ePlx: 0.58, modern: pc(381, 8, 8, '동반성의 가이아 시차 (Oplištilová 등 2023)') },
  { id: 'saiph', hip: 27366, ko: '사이프', bayer: 'κ', plx: 5.04, ePlx: 0.22 },
  { id: 'rigel', hip: 24436, ko: '리겔', bayer: 'β', plx: 3.78, ePlx: 0.34 },
];

/** 오리온자리 가운데 방향 [적경, 적위]. 적위 0°라서 북쪽과 정확히 수직이다 */
export const ORION_CENTER: [number, number] = [83.7, 0];
const forward = sphToVec(...ORION_CENTER);
const north: Vec3 = [0, 0, 1];
const west = cross(forward, north);

/** J2000 적도 벡터 → 이 모형의 벡터 */
export const toModel = (v: Vec3): Vec3 => [dot(v, west), dot(v, north), -dot(v, forward)];

export const ORION_STARS: OrionStar[] = TABLE.map((t) => {
  const s = STARS.find((x) => x.hip === t.hip)!;
  const hipparcos = parallaxDistance(t.plx, t.ePlx);
  return {
    id: t.id, hip: t.hip, ko: t.ko, bayer: t.bayer, plx: t.plx, ePlx: t.ePlx,
    mag: s.mag, bv: s.bv, eq: s.v, dir: unit(toModel(s.v)),
    distance: { modern: t.modern ?? hipparcos, hipparcos },
  };
});

export const orionStar = (id: OrionId): OrionStar => ORION_STARS.find((s) => s.id === id)!;
export const isOrionId = (id: string | null): id is OrionId => ORION_STARS.some((s) => s.id === id);

/** 별자리 선 (앱의 별자리 선 자료에서 몸통 여덟 별을 잇는 부분) */
export const ORION_LINES: [OrionId, OrionId][] = [
  ['betelgeuse', 'meissa'], ['meissa', 'bellatrix'], ['betelgeuse', 'bellatrix'],
  ['betelgeuse', 'alnitak'], ['bellatrix', 'mintaka'],
  ['alnitak', 'alnilam'], ['alnilam', 'mintaka'],
  ['alnitak', 'saiph'], ['mintaka', 'rigel'],
];

/** 사용자가 바꾼 거리 [광년]. 없으면 자료의 값 */
export type DistanceOverrides = Partial<Record<OrionId, number>>;

export const measuredLy = (s: OrionStar, source: DistanceSource): number => s.distance[source].pc * LY_PER_PC;
export const rangeLy = (s: OrionStar, source: DistanceSource): [number, number] =>
  [s.distance[source].minPc * LY_PER_PC, s.distance[source].maxPc * LY_PER_PC];
export const distanceLy = (s: OrionStar, source: DistanceSource, moved: DistanceOverrides = {}): number => moved[s.id] ?? measuredLy(s, source);

/** 공간에서의 실제 위치 [광년] */
export const starPosition = (s: OrionStar, ly: number): Vec3 => scale(s.dir, ly);

/**
 * 그림에 쓰는 천구의 반지름 [광년]. 천구는 방향만 나타내는 상상의 구라서 반지름에 뜻은 없다.
 * 별이 모두 안에 들어오도록 자료마다 크기를 정했다.
 */
export const sphereRadius = (source: DistanceSource): number => (source === 'modern' ? 1700 : 2300);

/** 관찰자(원점)에서 본 방향을 반지름 radius인 천구에 옮긴 점 */
export const projectToSphere = (p: Vec3, radius: number): Vec3 => scale(unit(p), radius);

/**
 * 별(progress 0)에서 천구(progress 1)까지 시선을 따라 옮겨 가는 점.
 * 언제나 원점에서 본 방향이 같으므로, 지구에서는 progress와 상관없이 같은 자리에 보인다.
 */
export function slideToSphere(p: Vec3, radius: number, progress: number): Vec3 {
  const d = norm(p);
  return scale(p, (d + (radius - d) * progress) / d);
}

export interface PairView {
  /** 하늘에서 벌어진 각 [°] */
  angleDeg: number;
  /** 공간에서 떨어진 거리 [광년] */
  separationLy: number;
}

export function pairView(a: OrionStar, aLy: number, b: OrionStar, bLy: number): PairView {
  return {
    angleDeg: a.id === b.id ? 0 : angleBetween(a.dir, b.dir),
    separationLy: norm(sub(starPosition(a, aLy), starPosition(b, bLy))),
  };
}

/** 같은 별(같은 광도)을 다른 거리에 두었을 때의 겉보기 등급. 성간 소광은 넣지 않는다 */
export const magnitudeAt = (s: OrionStar, measured: number, ly: number): number => s.mag + 5 * Math.log10(ly / measured);

/** 지구에서 본 하늘 그림: 오리온 가운데를 중심으로 한 심사도법. x = 서쪽(오른쪽), y = 북쪽(위) [°] */
export function skyPoint(dir: Vec3): [number, number] | null {
  if (dir[2] >= -1e-6) return null;
  return [(dir[0] / -dir[2]) * RAD, (dir[1] / -dir[2]) * RAD];
}

/** 광년을 읽기 쉽게: 1,252 */
export const fmtLy = (ly: number): string => Math.round(ly).toLocaleString('ko-KR');

/** "약 550년 전"처럼 유효 숫자 두 자리로 */
export const roundTwo = (v: number): number => Number(v.toPrecision(2));
