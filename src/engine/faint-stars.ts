// 별 목록(약 5.8등급)보다 어두운 "모의 배경별".
// 실제 별의 위치가 아니라, 은하 위도에 따른 평균 별 개수 모형을 따라 무작위로 뿌린 가상의 별이다.
// 화면에서는 반드시 "모의"로 표시한다(FieldStar.synthetic = true).

import { dot, sphToVec, vecToSph, type Vec3 } from './coords';
import type { FieldStar } from './observation';

const DEG = Math.PI / 180;
const ARCSEC = 180 * 3600 / Math.PI;
const SQDEG = (180 / Math.PI) ** 2; // 1 sr = 3282.8 제곱도

// 적도 좌표(J2000/ICRS) → 은하 좌표 회전 행렬. ESA(1997) 히파르코스 목록 1권 §1.5.3 식 1.5.11.
// 셋째 행이 은하 북극(적경 192.85948°, 적위 +27.12825°), 첫째 행이 은하 중심 방향이다.
const GALACTIC: [Vec3, Vec3, Vec3] = [
  [-0.0548755604, -0.8734370902, -0.4838350155],
  [0.4941094279, -0.4448296300, 0.7469822445],
  [-0.8676661490, -0.1980763734, 0.4559837762],
];

/** 은하 경도 l(0~360°), 위도 b(도) */
export function galacticCoords(v: Vec3): { l: number; b: number } {
  const [l, b] = vecToSph([dot(GALACTIC[0], v), dot(GALACTIC[1], v), dot(GALACTIC[2], v)]);
  return { l, b };
}

export function galacticLatitude(v: Vec3): number {
  return Math.asin(Math.max(-1, Math.min(1, dot(GALACTIC[2], v)))) / DEG;
}

// ── 별 개수 모형 ──────────────────────────────────────────────────────────────
// Bahcall & Soneira (1980, ApJS 44, 73) 표준 은하 모형.
// 표 6: V 등급보다 밝은 별의 제곱도당 개수 N(<V). 은하 경도 l = 90° 열(b = 90°는 경도 무관)을 대표값으로 쓴다.
// (b = 20°, 30° 값에는 원문대로 성간 소광 A_V = 0.15 cosec b가 들어 있다.)
const TABLE_MAG = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 22];
const TABLE_LAT = [20, 30, 50, 90];
const TABLE_N: number[][] = [
  [5.54, 13.1, 30.4, 71.1, 167, 385, 848, 1740, 3260, 5500, 8420, 16100], // b = 20°
  [3.84, 9.09, 21.6, 51.3, 120, 269, 564, 1080, 1880, 2970, 4340, 8030], // b = 30°
  [3.01, 7.13, 17.2, 40.8, 92.0, 193, 372, 654, 1060, 1610, 2330, 4390], // b = 50°
  [2.30, 5.46, 13.1, 30.3, 66.4, 135, 253, 437, 709, 1100, 1640, 3260], // b = 90°
];
const TABLE_LOG = TABLE_N.map((row) => row.map(Math.log10));

// 같은 논문 부록 B의 근사식(B1)과 적분 개수 N_V의 상수(B2). l = 90°이면 cos l = 0이라
// 원반 항의 분모가 (sin b)^(3−5γ), 헤일로 항의 분모가 1이 된다. 유효 범위 b ≥ 20°, 4 ≤ m ≤ 30.
// 표가 시작하는 V = 10보다 밝은 쪽의 모양에만 쓰고, V = 10에서 표 값에 맞춘다.
function bs80Formula(m: number, bDeg: number): number {
  const gamma = m <= 12 ? 0.36 : m < 20 ? 0.04 * (12 - m) + 0.36 : 0.04;
  const disk = 925 * 10 ** (0.035 * (m - 15.75)) / (1 + 10 ** (-0.132 * (m - 15.75))) ** 3.0;
  const halo = 1050 * 10 ** (0.087 * (m - 17.5)) / (1 + 10 ** (-0.180 * (m - 17.5))) ** 2.5;
  return disk / Math.sin(bDeg * DEG) ** (3 - 5 * gamma) + halo;
}

function interpolate(xs: number[], ys: number[], x: number): number {
  if (x <= xs[0]) return ys[0];
  for (let i = 1; i < xs.length; i++) {
    if (x <= xs[i]) return ys[i - 1] + (ys[i] - ys[i - 1]) * (x - xs[i - 1]) / (xs[i] - xs[i - 1]);
  }
  return ys[ys.length - 1];
}

// absB는 20~90°. 위도 방향은 log N을 b에 대해 직선 보간한다.
function tableLog(m: number, absB: number): number {
  let j = 1;
  while (j < TABLE_LAT.length - 1 && absB > TABLE_LAT[j]) j++;
  const f = (absB - TABLE_LAT[j - 1]) / (TABLE_LAT[j] - TABLE_LAT[j - 1]);
  const a = interpolate(TABLE_MAG, TABLE_LOG[j - 1], m), b = interpolate(TABLE_MAG, TABLE_LOG[j], m);
  return a + (b - a) * f;
}

/**
 * 제곱도당 mag 등급보다 밝은 별의 평균 개수 N(<mag). 근거: Bahcall & Soneira(1980) 표 6(l = 90°)과 부록 B 식.
 * 모형이 b ≥ 20°만 다루므로 |b| < 20°는 20° 값을 쓴다(은하면 바로 위에서는 실제보다 적을 수 있다 — 단순화).
 * 22등급보다 어두운 쪽은 22등급 값으로 둔다.
 */
export function starCountPerSqDeg(mag: number, galacticLatDeg: number): number {
  const absB = Math.max(20, Math.min(90, Math.abs(galacticLatDeg)));
  if (mag >= 10) return 10 ** tableLog(Math.min(mag, 22), absB);
  const m = Math.max(4, mag);
  return 10 ** tableLog(10, absB) * bs80Formula(m, absB) / bs80Formula(10, absB);
}

// ── 모의 배경별 만들기 ─────────────────────────────────────────────────────────
// 하늘을 적위 0.5° 띠로 나누고, 띠마다 적경 방향으로 거의 정사각형이 되도록 칸을 나눈다.
// 칸 번호로 난수 씨앗을 정하므로 같은 하늘 위치에는 늘 같은 모의 별이 생긴다(대상·장비·시야와 무관).
// 칸 안에서는 밝은 별부터 차례로 만든다(등급에 대한 포아송 과정). 그래서 한계등급을 바꾸면
// 어두운 별만 더해지거나 빠지고, 이미 보이던 별은 그대로다.
const CELL = 0.5; // 도
const BANDS = Math.round(180 / CELL);

function bandCells(band: number): number {
  const mid = -90 + (band + 0.5) * CELL;
  return Math.max(1, Math.round(360 * Math.cos(mid * DEG) / CELL));
}

function cellSeed(band: number, index: number): number {
  let h = Math.imul(band + 0x632be5ab, 0x85ebca6b) ^ Math.imul(index + 0x1b873593, 0xc2b2ae35);
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  return (h ^ (h >>> 16)) >>> 0;
}

// 0과 1을 내지 않는 32비트 난수(mulberry32).
function generator(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) + 0.5) / 4294967296;
  };
}

// 단순화한 색 분포(실제 통계가 아니라 그럴듯한 값): 어두운 들별은 주로 F·G·K형이라 B−V 0.4~1.2가 많다.
function syntheticColor(rnd: () => number): number {
  const u = rnd(), g = Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
  const [mean, sd] = u < 0.12 ? [0.15, 0.15] : u < 0.72 ? [0.65, 0.2] : [1.15, 0.2];
  return Math.max(-0.3, Math.min(1.9, mean + sd * g));
}

// N(<m) = n가 되는 m(이분법). N은 m에 대해 늘어나기만 한다. 위쪽 끝을 한계등급과 무관한 값으로 고정해
// 한계등급이 달라도 같은 별의 등급이 비트 단위까지 같게 한다.
const MAG_CEILING = 22;
function magnitudeAt(n: number, lo: number, absB: number): number {
  let hi = MAG_CEILING;
  for (let k = 0; k < 28; k++) {
    const mid = (lo + hi) / 2;
    if (starCountPerSqDeg(mid, absB) < n) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/** dropped: maxStars를 넘어 잘라낸(가장 어두운 쪽) 별 수. estimated가 true이면 dropped는 모형으로 어림한 값 */
export type SyntheticStars = FieldStar[] & { dropped: number; estimated: boolean };

const cache: { key: string; stars: FieldStar[]; dropped: number; estimated: boolean }[] = [];

/**
 * center 둘레 radiusArcsec 안의 모의 배경별(brightest보다 어둡고 limitMag까지). x, y는 tangentPlane 규약(각초).
 * 너무 많으면 밝은 별부터 maxStars개만 남기고, 잘라낸 수를 반환 배열의 dropped에 적는다.
 */
export function syntheticFieldStars(center: Vec3, radiusArcsec: number, limitMag: number,
  opts: { brightest?: number; maxStars?: number } = {}): SyntheticStars {
  const brightest = opts.brightest ?? 5.8;
  const maxStars = Math.max(0, Math.floor(opts.maxStars ?? 2500));
  const key = [center.join(','), radiusArcsec, limitMag, brightest, maxStars].join('|');
  let hit = cache.find((c) => c.key === key);
  if (!hit) {
    hit = { key, ...generate(center, radiusArcsec, limitMag, brightest, maxStars) };
    cache.unshift(hit);
    cache.length = Math.min(cache.length, 6);
  }
  return Object.assign(hit.stars.map((s) => ({ ...s })), { dropped: hit.dropped, estimated: hit.estimated });
}

function generate(center: Vec3, radiusArcsec: number, limitMag: number, brightest: number, maxStars: number) {
  const empty = { stars: [] as FieldStar[], dropped: 0, estimated: false };
  if (!(radiusArcsec > 0) || !(limitMag > brightest)) return empty;
  const radius = Math.min(radiusArcsec / 3600, 45);
  const [ra0, dec0] = vecToSph(center);
  // 별이 지나치게 많은 경우(아주 넓은 시야·깊은 한계등급) 만들기 전에 한계를 낮추고, 줄인 수는 모형으로 어림한다.
  const area = 2 * Math.PI * (1 - Math.cos(radius * DEG)) * SQDEG;
  const b0 = galacticLatitude(center);
  const expected = (m: number) => area * (starCountPerSqDeg(m, b0) - starCountPerSqDeg(brightest, b0));
  let depth = Math.min(limitMag, MAG_CEILING);
  let estimatedDrop = 0;
  if (expected(limitMag) > 4 * maxStars) {
    let lo = brightest, hi = limitMag;
    for (let k = 0; k < 30; k++) {
      const mid = (lo + hi) / 2;
      if (expected(mid) < 4 * maxStars) lo = mid; else hi = mid;
    }
    depth = lo;
    estimatedDrop = Math.round(expected(limitMag) - expected(depth));
  }
  // 접평면 투영(observation.tangentPlane과 같은 식)
  const east = sphToVec(ra0 + 90, 0), north = sphToVec(ra0, dec0 + 90);
  const stars: FieldStar[] = [];
  const firstBand = Math.max(0, Math.floor((dec0 - radius + 90) / CELL));
  const lastBand = Math.min(BANDS - 1, Math.floor((dec0 + radius + 90) / CELL));
  const allRa = Math.abs(dec0) + radius >= 89.5;
  const halfRa = allRa ? 180 : Math.asin(Math.min(1, Math.sin(radius * DEG) / Math.cos(dec0 * DEG))) / DEG;
  for (let band = firstBand; band <= lastBand; band++) {
    const cells = bandCells(band);
    const width = 360 / cells;
    const sin1 = Math.sin((-90 + band * CELL) * DEG), sin2 = Math.sin((-90 + (band + 1) * CELL) * DEG);
    const cellArea = width * DEG * (sin2 - sin1) * SQDEG;
    let from = Math.floor((ra0 - halfRa) / width) - 1, to = Math.floor((ra0 + halfRa) / width) + 1;
    if (to - from + 1 >= cells) { from = 0; to = cells - 1; }
    for (let k = from; k <= to; k++) {
      const index = ((k % cells) + cells) % cells;
      const rnd = generator(cellSeed(band, index));
      const ra1 = index * width;
      const absB = Math.abs(galacticLatitude(sphToVec(ra1 + width / 2, -90 + (band + 0.5) * CELL)));
      const n0 = starCountPerSqDeg(brightest, absB);
      const nMax = starCountPerSqDeg(depth, absB);
      let t = 0, lo = brightest;
      for (;;) {
        t += -Math.log(rnd()) / cellArea;
        const n = n0 + t;
        if (n > nMax) break;
        // 난수 사용 순서를 고정한다(등급 → 적경 → 적위 → 색). 같은 칸의 k번째 별은 늘 같다.
        const mag = magnitudeAt(n, lo, absB);
        lo = mag;
        const ra = ra1 + rnd() * width;
        const dec = Math.asin(sin1 + rnd() * (sin2 - sin1)) / DEG;
        const bv = syntheticColor(rnd);
        const v = sphToVec(ra, dec);
        const z = dot(v, center);
        if (z <= 0) continue;
        const x = -ARCSEC * dot(v, east) / z, y = -ARCSEC * dot(v, north) / z;
        if (Math.hypot(x, y) < radiusArcsec) stars.push({ x, y, mag, bv, synthetic: true });
      }
    }
  }
  let dropped = estimatedDrop;
  if (stars.length > maxStars) {
    stars.sort((a, b) => a.mag - b.mag);
    dropped += stars.length - maxStars;
    stars.length = maxStars;
  }
  return { stars, dropped, estimated: estimatedDrop > 0 };
}
