// CHART-01 성도 만들기 · ANNUAL-01 계절이 지워진 성도: 화면과 상관없는 계산 (tests/star-chart.test.ts)
//
// 별·선·눈금은 모두 J2000 적도 단위벡터 하나에서 출발한다. 지평 성도와 적도 지도의 자리는 같은 벡터를
// 각각의 투영으로 옮긴 것이다(개발 계획서 3.2의 수용 기준). 세차·광행차·대기 굴절은 앱의 다른 화면처럼 넣지 않는다.
//
// 투영 (개발 계획서 5.6)
//   지평 성도: 방위정거. 천정이 가운데, 지평선이 반지름 1인 원. r = (90° − h)/90°, x = −r sin A, y = r cos A.
//             하늘을 올려다보는 성도라서 북이 위, 동이 왼쪽이다. 지평선 아래는 그리지 않는다.
//   적도 지도: 등거리 원통(적경-적위 직사각형). x는 가운데 적경에서 ±180°가 ±1, 적경이 커지는 쪽(동)이 왼쪽.
//             y는 적위 ±90°가 ±1. 지도 양 끝(가운데 적경 + 180°)에서 선을 끊는다.
// 좌표는 모두 수학 방향(y가 위로 +)이다. 그림으로 옮길 때 y를 뒤집는다.
import { CONSTELLATION_LINES, CONSTELLATION_NAMES, STARS, STAR_NAMES } from './catalog';
import {
  DEG, RAD, add, altAzToHorVec, angleBetween, eclToEqj, eqToHorVec, horToEqVec, scale, sphToVec, unit, vecToSph, wrap180, wrap360,
  type Vec3,
} from './coords';

export const CHART_MODEL_VERSION = 'CHART-01 v1';
export const ANNUAL_MODEL_VERSION = 'ANNUAL-01 v1';

export type ChartKind = 'horizon' | 'equatorial';
/** 그림 위의 한 점. 지평 성도는 지평선 원의 반지름이 1, 적도 지도는 가로·세로 −1~1 */
export type XY = [number, number];

/** 성도 한 장을 그리는 관측 조건 */
export interface ChartConditions {
  latDeg: number;
  /** 지방항성시 (도). 자오선(남중)에 걸린 적경과 같다 */
  lstDeg: number;
  /** 태양 방향 (J2000 적도 단위벡터). 위도·항성시만 정한 조건이면 null */
  sun: Vec3 | null;
}

export interface ChartLayers {
  /** 별자리 선 */
  lines: boolean;
  /** 별자리 이름 */
  conNames: boolean;
  /** 밝은 별 이름 */
  starNames: boolean;
  /** 고도 원과 방위각 눈금 (지평 성도) */
  altaz: boolean;
  /** 적경·적위 눈금 */
  radec: boolean;
  /** 천구의 적도 */
  equator: boolean;
  ecliptic: boolean;
  /** 자오선: 지평 성도는 북-천정-남, 적도 지도는 지방항성시의 적경선 */
  meridian: boolean;
  /** 태양의 자리 (지평선 위에 있거나 적도 지도일 때) */
  sun: boolean;
  /** 적도 지도에서 지평선 아래를 어둡게 */
  below: boolean;
  /** 달과 행성 (날짜를 정한 조건) */
  bodies: boolean;
}

export const DEFAULT_LAYERS: ChartLayers = {
  lines: true, conNames: false, starNames: false, altaz: true, radec: true, equator: true, ecliptic: false, meridian: true,
  sun: true, below: true, bodies: true,
};

/** 성도에 함께 그리는 태양계 천체 */
export interface ChartBody {
  id: string;
  label: string;
  v: Vec3;
}

export interface ChartOptions {
  kind: ChartKind;
  /** 이 등급까지 그린다 */
  magLimit: number;
  layers: ChartLayers;
  /** 적도 지도의 가운데 적경 (도). 기본 180°(12h) */
  centerRaDeg?: number;
  bodies?: ChartBody[];
}

export interface ChartStar {
  hip: number;
  xy: XY;
  mag: number;
  bv: number;
  name?: string;
}
export interface ChartLabel {
  text: string;
  xy: XY;
  /** 고도와 적위의 눈금 글자, 별자리·기준선·별의 이름 */
  kind: 'alt' | 'dec' | 'name' | 'line' | 'star';
}
export interface ChartScene {
  kind: ChartKind;
  cond: ChartConditions;
  centerRaDeg: number;
  magLimit: number;
  stars: ChartStar[];
  /** 별자리 선 */
  lines: XY[][];
  /** 눈금과 기준선. 없는 층은 빈 배열 */
  altGrid: XY[][];
  radecGrid: XY[][];
  equator: XY[][];
  ecliptic: XY[][];
  meridian: XY[][];
  /** 적도 지도의 지평선 */
  horizon: XY[][];
  /** 적도 지도에서 지평선 아래인 곳 (닫힌 다각형) */
  below: XY[] | null;
  /** 지평 성도의 방위각 눈금: [방위각, 바깥쪽 점] */
  azTicks: { az: number; xy: XY }[];
  /** 지평 성도의 적경 눈금: 천구의 적도 위의 점과 거기서 남쪽으로 가는 방향 */
  raTicks: { h: number; xy: XY; dir: XY }[];
  labels: ChartLabel[];
  sun: XY | null;
  bodies: { id: string; label: string; xy: XY }[];
  /** 천구 북극(남반구는 남극). 지평선 위일 때만 */
  pole: XY | null;
  zenith: XY | null;
  /** 춘분점 (적경 0h, 적위 0°). 천구의 적도를 그리고 지평선 위일 때만 */
  equinox: XY | null;
}

// ---------- 계절과 시각 (이상화 모형, 개발 계획서 5.5) ----------

export type SeasonId = 'spring' | 'summer' | 'autumn' | 'winter';
export interface Season {
  id: SeasonId;
  ko: string;
  /** 태양 황경 (도) */
  sunLonDeg: number;
  /** 그 무렵의 달 (안내용) */
  month: string;
}
export const SEASONS: Season[] = [
  { id: 'spring', ko: '춘분', sunLonDeg: 0, month: '3월' },
  { id: 'summer', ko: '하지', sunLonDeg: 90, month: '6월' },
  { id: 'autumn', ko: '추분', sunLonDeg: 180, month: '9월' },
  { id: 'winter', ko: '동지', sunLonDeg: 270, month: '12월' },
];

/** 황도 위 태양 (황위 0°): 황경 L → J2000 적도 단위벡터와 적경·적위 (도) */
export function idealSun(sunLonDeg: number): { v: Vec3; raDeg: number; decDeg: number } {
  const v = eclToEqj(sphToVec(sunLonDeg, 0));
  const [raDeg, decDeg] = vecToSph(v);
  return { v, raDeg, decDeg };
}

/**
 * 지방 겉보기 태양시 T(시, 0 = 한밤중, 12 = 정오)일 때의 지방항성시 (도).
 * 태양의 시간각이 15°·(T − 12)이므로 θ = α☉ + 15°·(T − 12). 한밤중이면 θ = α☉ + 180°.
 */
export function lstFromSolarTime(sunRaDeg: number, solarHours: number): number {
  return wrap360(sunRaDeg + 15 * (solarHours - 12));
}

/** 이상화한 계절 조건: 태양 황경과 지방 태양시(한밤중에서 몇 시간, −6~+6) */
export function seasonConditions(latDeg: number, sunLonDeg: number, hoursFromMidnight: number): ChartConditions {
  const sun = idealSun(sunLonDeg);
  return { latDeg, lstDeg: lstFromSolarTime(sun.raDeg, 24 + hoursFromMidnight), sun: sun.v };
}

/** 계절의 이름: 분점·지점이면 그 이름, 아니면 null */
export const seasonAt = (sunLonDeg: number): Season | null => SEASONS.find((s) => Math.abs(wrap180(s.sunLonDeg - sunLonDeg)) < 1e-9) ?? null;

// ---------- 투영 ----------

/** 지평 벡터(동, 북, 천정) → 지평 성도 (방위정거, 북 위·동 왼쪽). 천정은 (0, 0), 지평선은 반지름 1 */
export function horizonXY(h: Vec3): XY {
  const flat = Math.hypot(h[0], h[1]);
  if (flat < 1e-12) return h[2] >= 0 ? [0, 0] : [0, -2]; // 천정은 가운데, 천저는 그리지 않는다
  const r = Math.atan2(flat, h[2]) / (Math.PI / 2);
  return [(-r * h[0]) / flat, (r * h[1]) / flat];
}

/** 적도 단위벡터 → 적도 지도 (가운데 적경에서 동쪽이 왼쪽) */
export function equatorialXY(v: Vec3, centerRaDeg: number): XY {
  const [ra, dec] = vecToSph(v);
  return [-wrap180(ra - centerRaDeg) / 180, dec / 90];
}

/** 두 단위벡터 사이의 대원호를 step° 이하로 나눈 점 (양 끝 포함) */
export function arcPoints(a: Vec3, b: Vec3, stepDeg = 1): Vec3[] {
  const ang = angleBetween(a, b) * DEG;
  const n = Math.max(1, Math.ceil(ang / DEG / stepDeg));
  if (ang < 1e-9) return [a, b];
  const s = Math.sin(ang);
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    return add(scale(a, Math.sin((1 - t) * ang) / s), scale(b, Math.sin(t * ang) / s));
  });
}

/** 적도 벡터를 이은 선 → 지평 성도의 선들. 지평선 아래는 지평선에서 자른다 */
export function horizonPaths(points: Vec3[], cond: ChartConditions): XY[][] {
  const paths: XY[][] = [];
  let cur: XY[] = [];
  let prev: Vec3 | null = null;
  for (const v of points) {
    const h = eqToHorVec(v, cond.lstDeg, cond.latDeg);
    const up = h[2] >= 0;
    if (prev && (prev[2] >= 0) !== up) {
      // 지평선을 가로지르는 점 (두 점 사이에서 고도가 0)
      const t = prev[2] / (prev[2] - h[2]);
      const c = unit([prev[0] + (h[0] - prev[0]) * t, prev[1] + (h[1] - prev[1]) * t, 0]);
      const edge = horizonXY(c);
      if (up) cur = [edge];
      else {
        cur.push(edge);
        if (cur.length > 1) paths.push(cur);
        cur = [];
      }
    }
    if (up) cur.push(horizonXY(h));
    prev = h;
  }
  if (cur.length > 1) paths.push(cur);
  return paths;
}

/** 적도 벡터를 이은 선 → 적도 지도의 선들. 지도 양 끝을 넘는 곳에서 끊는다 (가로지르는 가짜 선 없음) */
export function equatorialPaths(points: Vec3[], centerRaDeg: number): XY[][] {
  const paths: XY[][] = [];
  let cur: XY[] = [];
  let prev: XY | null = null;
  for (const v of points) {
    const p = equatorialXY(v, centerRaDeg);
    if (prev && Math.abs(p[0] - prev[0]) > 1) {
      // 오른쪽 끝(+1)을 넘어 왼쪽 끝(−1)으로, 또는 그 반대
      const right = prev[0] > 0;
      const x1 = right ? p[0] + 2 : p[0] - 2;
      const edge = right ? 1 : -1;
      const t = (edge - prev[0]) / (x1 - prev[0]);
      const y = prev[1] + (p[1] - prev[1]) * t;
      cur.push([edge, y]);
      if (cur.length > 1) paths.push(cur);
      cur = [[-edge, y]];
    }
    cur.push(p);
    prev = p;
  }
  if (cur.length > 1) paths.push(cur);
  return paths;
}

/** 적위 δ인 적위선 (닫힌 원) */
const decCircle = (decDeg: number, step = 2): Vec3[] => Array.from({ length: 360 / step + 1 }, (_, i) => sphToVec(i * step, decDeg));
/** 적경 α인 시간권 (남극 → 북극) */
const raLine = (raDeg: number, step = 2): Vec3[] => Array.from({ length: 180 / step + 1 }, (_, i) => sphToVec(raDeg, -90 + i * step));
/** 황도 (닫힌 원) */
export const eclipticPoints = (step = 2): Vec3[] => Array.from({ length: 360 / step + 1 }, (_, i) => eclToEqj(sphToVec(i * step, 0)));

/** 고도 (도) */
export const altitudeOf = (v: Vec3, cond: ChartConditions): number => {
  const h = eqToHorVec(v, cond.lstDeg, cond.latDeg);
  return Math.asin(Math.max(-1, Math.min(1, h[2]))) * RAD;
};

/**
 * 지평선의 적위: 적경 α에서 지평선이 지나는 적위 (도). sin φ sin δ + cos φ cos δ cos H = 0 → tan δ = −cos φ cos H / sin φ.
 * 적도(φ = 0)에서는 cos H의 부호에 따라 ±90°가 되어 '그 적경은 모두 지평선 위/아래'를 뜻한다.
 */
export function horizonDec(raDeg: number, cond: ChartConditions): number {
  const phi = cond.latDeg * DEG;
  const H = (cond.lstDeg - raDeg) * DEG;
  const sign = cond.latDeg < 0 ? -1 : 1;
  return sign * Math.atan2(-Math.cos(phi) * Math.cos(H), Math.abs(Math.sin(phi))) * RAD;
}

/** 적도 지도에서 지평선 아래인 곳. 북반구(적도 포함)는 지평선 적위보다 남쪽, 남반구는 북쪽 */
export function belowPolygon(cond: ChartConditions, centerRaDeg: number, step = 1): XY[] {
  const north = cond.latDeg >= 0;
  const curve: XY[] = [];
  for (let d = 180; d >= -180; d -= step) curve.push([-d / 180, horizonDec(centerRaDeg + d, cond) / 90]);
  const edge = north ? -1 : 1;
  return [[-1, edge], ...curve, [1, edge]];
}

// ---------- 성도 한 장 ----------

/** 별자리 이름은 이 순위까지 (1: 널리 알려진 별자리, 2: 그다음, 3: 어둡거나 남쪽) */
const NAME_RANK = 2;
/** 지평선에 너무 붙은 이름은 쓰지 않는다 (도) */
const NAME_MIN_ALT = 6;

const STAR_BY_HIP = new Map(STARS.map((s) => [s.hip, s]));

/** 같은 조건과 선택이면 늘 같은 장면을 만든다 */
export function chartScene(cond: ChartConditions, o: ChartOptions): ChartScene {
  const L = o.layers;
  const horizon = o.kind === 'horizon';
  const center = o.centerRaDeg ?? 180;
  const toHor = (v: Vec3) => eqToHorVec(v, cond.lstDeg, cond.latDeg);
  const visible = (v: Vec3, minAlt = 0) => !horizon || toHor(v)[2] >= Math.sin(minAlt * DEG);
  const place = (v: Vec3): XY => (horizon ? horizonXY(toHor(v)) : equatorialXY(v, center));
  const paths = (pts: Vec3[]) => (horizon ? horizonPaths(pts, cond) : equatorialPaths(pts, center));
  const labels: ChartLabel[] = [];

  const stars: ChartStar[] = [];
  for (const s of STARS) {
    if (s.mag > o.magLimit || !visible(s.v)) continue;
    stars.push({ hip: s.hip, xy: place(s.v), mag: s.mag, bv: s.bv, name: s.name });
  }
  // 밝은 별이 나중에 그려져 위에 오도록
  stars.sort((a, b) => b.mag - a.mag);

  const lines: XY[][] = [];
  if (L.lines) {
    for (const c of CONSTELLATION_LINES) {
      for (const line of c.lines) {
        const pts: Vec3[] = [];
        for (let i = 1; i < line.length; i++) pts.push(...arcPoints(line[i - 1], line[i]).slice(i > 1 ? 1 : 0));
        lines.push(...paths(pts));
      }
    }
  }

  const altGrid: XY[][] = [];
  const azTicks: { az: number; xy: XY }[] = [];
  if (horizon && L.altaz) {
    for (const alt of [30, 60]) {
      const r = (90 - alt) / 90;
      altGrid.push(Array.from({ length: 121 }, (_, i) => [r * Math.cos((i * 3) * DEG), r * Math.sin((i * 3) * DEG)] as XY));
      // 고도 글자는 남쪽 자오선 조금 동쪽(왼쪽 아래)에
      labels.push({ text: `${alt}°`, xy: horizonXY(altAzToHorVec(166, alt)), kind: 'alt' });
    }
    for (let az = 0; az < 360; az += 10) azTicks.push({ az, xy: horizonXY(altAzToHorVec(az, 0)) });
  }

  const radecGrid: XY[][] = [];
  const raTicks: ChartScene['raTicks'] = [];
  if (L.radec) {
    if (horizon) {
      for (const dec of [-60, -30, 0, 30, 60]) if (dec || !L.equator) radecGrid.push(...paths(decCircle(dec)));
      for (let h = 0; h < 24; h += 2) radecGrid.push(...paths(raLine(h * 15)));
      // 적경 눈금은 천구의 적도에, 적위 글자는 자오선에
      for (let h = 0; h < 24; h++) {
        const v = sphToVec(h * 15, 0);
        if (!visible(v, 4)) continue;
        const [x, y] = place(v), [sx, sy] = place(sphToVec(h * 15, -1));
        const d = Math.hypot(sx - x, sy - y);
        raTicks.push({ h, xy: [x, y], dir: [(sx - x) / d, (sy - y) / d] });
      }
      for (const dec of [-60, -30, 30, 60]) {
        const v = sphToVec(cond.lstDeg, dec);
        if (visible(v, 4)) labels.push({ text: `${dec > 0 ? '+' : '−'}${Math.abs(dec)}°`, xy: place(v), kind: 'dec' });
      }
    } else {
      for (const dec of [-60, -30, 30, 60]) radecGrid.push([[-1, dec / 90], [1, dec / 90]]);
      if (!L.equator) radecGrid.push([[-1, 0], [1, 0]]);
      for (let h = 0; h < 24; h += 2) {
        const x = -wrap180(h * 15 - center) / 180;
        if (Math.abs(Math.abs(x) - 1) > 1e-9) radecGrid.push([[x, -1], [x, 1]]);
      }
    }
  }

  const equator = L.equator ? paths(decCircle(0)) : [];
  const ecliptic = L.ecliptic ? paths(eclipticPoints()) : [];

  const meridian: XY[][] = [];
  if (L.meridian) {
    if (horizon) meridian.push([[0, 1], [0, -1]]);
    else {
      const x = -wrap180(cond.lstDeg - center) / 180;
      meridian.push([[x, -1], [x, 1]]);
    }
  }

  const horizonLine: XY[][] = [];
  let below: XY[] | null = null;
  if (!horizon && L.below) {
    below = belowPolygon(cond, center);
    horizonLine.push(...paths(Array.from({ length: 361 }, (_, i) => horToEqVec(altAzToHorVec(i, 0), cond.lstDeg, cond.latDeg))));
  }

  const sun = L.sun && cond.sun && visible(cond.sun) ? place(cond.sun) : null;
  const bodies = L.bodies ? (o.bodies ?? []).filter((b) => visible(b.v)).map((b) => ({ id: b.id, label: b.label, xy: place(b.v) })) : [];

  if (L.conNames) {
    for (const n of CONSTELLATION_NAMES) {
      if (n.rank <= NAME_RANK && visible(n.v, NAME_MIN_ALT)) labels.push({ text: n.ko, xy: place(n.v), kind: 'name' });
    }
  }
  if (L.starNames) {
    for (const [hip, name] of Object.entries(STAR_NAMES)) {
      const s = STAR_BY_HIP.get(+hip);
      if (s && s.mag <= o.magLimit && visible(s.v)) labels.push({ text: name, xy: place(s.v), kind: 'star' });
    }
  }
  // 기준선 이름: 지평 성도는 보이는 곳 가운데 오른쪽(서쪽)부터, 적도 지도는 정해진 자리에
  const lineLabel = (text: string, pts: Vec3[]) => {
    if (horizon) {
      const seen = pts.filter((v) => visible(v, 10)).map(place);
      if (!seen.length) return;
      seen.sort((a, b) => b[0] - a[0]);
      labels.push({ text, xy: seen[0], kind: 'line' });
    } else {
      const xy = equatorialXY(pts[Math.round(pts.length * 0.62)], center);
      labels.push({ text, xy, kind: 'line' });
    }
  };
  if (L.equator) lineLabel('천구의 적도', decCircle(0, 1));
  if (L.ecliptic) lineLabel('황도', eclipticPoints(1));

  const poleV: Vec3 = cond.latDeg >= 0 ? [0, 0, 1] : [0, 0, -1];
  const pole = horizon && (L.radec || L.meridian) && visible(poleV, 1) ? place(poleV) : null;
  const equinoxV: Vec3 = [1, 0, 0];
  const equinox = L.equator && visible(equinoxV, 2) ? place(equinoxV) : null;
  return {
    kind: o.kind, cond, centerRaDeg: center, magLimit: o.magLimit, stars, lines, altGrid, radecGrid, equator, ecliptic, meridian, horizon: horizonLine, below,
    azTicks, raTicks, labels, sun, bodies, pole, zenith: horizon ? [0, 0] : null, equinox,
  };
}

/** 성도에 그린 별의 수와 지평선 위 비율 (설명과 검사용) */
export function chartCounts(cond: ChartConditions, magLimit: number): { all: number; up: number } {
  let all = 0, up = 0;
  for (const s of STARS) {
    if (s.mag > magLimit) continue;
    all++;
    if (eqToHorVec(s.v, cond.lstDeg, cond.latDeg)[2] >= 0) up++;
  }
  return { all, up };
}

/** 지방항성시(도) → "18h 00m" */
export function fmtHours(deg: number): string {
  let m = Math.round((wrap360(deg) / 15) * 60);
  if (m >= 24 * 60) m -= 24 * 60;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

// ---------- ANNUAL-01 계절이 지워진 성도 ----------

export type Letter = 'A' | 'B' | 'C' | 'D';
export const LETTERS: Letter[] = ['A', 'B', 'C', 'D'];

export interface SeasonChart {
  letter: Letter;
  season: Season;
  cond: ChartConditions;
  sunRaDeg: number;
  sunDecDeg: number;
  /** 자오선에 걸린 적경 = 지방항성시 (도) */
  meridianRaDeg: number;
}

/** 0 이상 2³² 미만 정수 씨앗 → 0~1 난수 (mulberry32) */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 계절 차례(앞으로든 뒤로든 한 칸씩)를 그대로 따르는 순서인가: 글자 순서가 계절 순서의 힌트가 된다 */
export function orderly(order: number[]): boolean {
  const n = order.length;
  const step = (k: number) => order.every((s, i) => i === 0 || (s - order[i - 1] + n) % n === (k + n) % n);
  return step(1) || step(-1);
}

/** 순서를 일러 주지 않는 네 계절 배열 16가지 */
export const SHUFFLES: number[][] = (() => {
  const out: number[][] = [];
  const perm = (rest: number[], acc: number[]) => {
    if (!rest.length) {
      if (!orderly(acc)) out.push(acc);
      return;
    }
    rest.forEach((x, i) => perm([...rest.slice(0, i), ...rest.slice(i + 1)], [...acc, x]));
  };
  perm([0, 1, 2, 3], []);
  return out;
})();

/** 씨앗으로 정한 순서: 글자 A~D마다 계절 번호 (SEASONS의 번호) */
export const shuffleFor = (seed: number): number[] => SHUFFLES[Math.floor(random(seed)() * SHUFFLES.length)];

/** 같은 위도, 같은 지방 태양시, 같은 투영·등급 한계로 네 계절 성도를 만든다 (A-01~A-03) */
export function seasonSet(latDeg: number, hoursFromMidnight: number, seed: number): SeasonChart[] {
  return shuffleFor(seed).map((k, i) => {
    const season = SEASONS[k];
    const sun = idealSun(season.sunLonDeg);
    const cond = seasonConditions(latDeg, season.sunLonDeg, hoursFromMidnight);
    return { letter: LETTERS[i], season, cond, sunRaDeg: sun.raDeg, sunDecDeg: sun.decDeg, meridianRaDeg: cond.lstDeg };
  });
}

/** 천구의 적도가 자오선을 지나는 곳 (한밤중에 태양 반대쪽 적경이 오는 곳). 남반구에서는 북쪽 */
export const equatorMeridianText = (latDeg: number): string =>
  latDeg > 0 ? '남쪽 자오선' : latDeg < 0 ? '북쪽 자오선' : '천정을 지나는 자오선';

/** 지방 태양시를 사람이 읽는 말로. 0이면 한밤중 (남반구에서도 맞게 방위를 쓰지 않는다) */
export function solarTimeText(hoursFromMidnight: number): string {
  if (hoursFromMidnight === 0) return '한밤중(태양이 지평선 아래 가장 낮은 곳에 있을 때)';
  const clock = (24 + hoursFromMidnight) % 24;
  const hh = Math.floor(clock), mm = Math.round((clock - hh) * 60);
  return `지방 태양시 ${hh}시${mm ? ` ${mm}분` : ''}(태양이 남중하고 ${fmtSpan(12 + hoursFromMidnight)} 뒤)`;
}
const fmtSpan = (h: number) => {
  const hh = Math.floor(h), mm = Math.round((h - hh) * 60);
  return `${hh}시간${mm ? ` ${mm}분` : ''}`;
};
