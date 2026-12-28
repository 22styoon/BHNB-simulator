// CHART-01 성도 만들기 · ANNUAL-01 계절이 지워진 성도 (개발 계획서 3.2·3.3, 10.1의 T-A·T-P)
import { describe, expect, it } from 'vitest';
import * as Astronomy from 'astronomy-engine';
import { STARS } from '../src/engine/catalog';
import { PARALLAX_STARS, computeSky } from '../src/engine/ephemeris';
import { OBLIQUITY, altAzToHorVec, eqToHorVec, horVecToAltAz, horToEqVec, sphToVec, wrap180, wrap360 } from '../src/engine/coords';
import {
  DEFAULT_LAYERS, LETTERS, SEASONS, SHUFFLES, altitudeOf, arcPoints, belowPolygon, chartCounts, chartScene, equatorialPaths, equatorialXY,
  fmtHours, horizonDec, horizonPaths, horizonXY, idealSun, lstFromSolarTime, orderly, seasonConditions, seasonSet, shuffleFor, solarTimeText,
  type ChartConditions, type XY,
} from '../src/engine/star-chart';
import { WHY_ANSWER, WHY_CHOICES, answerKey, chartDocument, drawOrbit, studentSheet, teacherSheet, wrapLines, type SheetOptions } from '../src/charts/star-chart';
import { EQUATORIAL, HORIZONTAL, INK, SOLAR } from '../src/views/palette';

const SEOUL: ChartConditions = { latDeg: 37.5, lstDeg: 270, sun: null };
const close = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps;
const jumps = (paths: XY[][]) => paths.flatMap((p) => p.slice(1).map((q, i) => Math.abs(q[0] - p[i][0])));
/** 활동지에서 성도 A~D 묶음을 잘라 낸다 (공전 그림 앞까지) */
function chartParts(svg: string): string[] {
  const starts = [...svg.matchAll(/<g data-chart="[A-D]">/g)].map((m) => m.index!);
  const end = svg.lastIndexOf('<g', svg.indexOf('data-part="orbit"'));
  return starts.map((s, i) => svg.slice(s, i + 1 < starts.length ? starts[i + 1] : end));
}

describe('이상화한 계절 (T-A01~A04)', () => {
  it('T-A01 태양 황경 0·90·180·270° → 적경 0·6·12·18h, 적위 0·+ε·0·−ε', () => {
    const want = [[0, 0], [90, OBLIQUITY], [180, 0], [270, -OBLIQUITY]];
    SEASONS.forEach((s, i) => {
      const sun = idealSun(s.sunLonDeg);
      expect(Math.abs(wrap180(sun.raDeg - want[i][0]))).toBeLessThan(1e-9);
      expect(sun.decDeg).toBeCloseTo(want[i][1], 9);
    });
  });
  it('T-A02 한밤중의 지방항성시는 12·18·0·6h (자오선에 걸린 적경)', () => {
    expect(SEASONS.map((s) => Math.round(seasonConditions(37.5, s.sunLonDeg, 0).lstDeg / 15) % 24)).toEqual([12, 18, 0, 6]);
    // 지방 태양시 21시(한밤중 3시간 전)는 45° 앞선다
    expect(seasonConditions(37.5, 90, -3).lstDeg).toBeCloseTo(225, 9);
    expect(lstFromSolarTime(30, 12)).toBe(30);
  });
  it('T-A03 황경 45°인 태양의 적경은 45°가 아니다', () => {
    const sun = idealSun(45);
    expect(sun.raDeg).toBeCloseTo(42.52, 1);
    expect(Math.abs(sun.raDeg - 45)).toBeGreaterThan(2);
  });
  it('T-A04 한밤중의 자오선은 태양의 정반대 방향이고, 태양은 지평선 아래 가장 낮은 곳에 있다', () => {
    for (const s of SEASONS) {
      const c = seasonConditions(37.5, s.sunLonDeg, 0);
      const sun = idealSun(s.sunLonDeg);
      expect(Math.abs(wrap180(c.lstDeg - (sun.raDeg + 180)))).toBeLessThan(1e-9);
      // 태양의 방위각은 북(0°), 고도는 −(90° − φ − δ)보다 높지 않다 (하중천)
      const h = horVecToAltAz(eqToHorVec(sun.v, c.lstDeg, c.latDeg));
      expect(Math.abs(wrap180(h.az))).toBeLessThan(1e-6);
      expect(h.alt).toBeCloseTo(-(90 - 37.5 - sun.decDeg), 6);
    }
  });
  it('관측 시각을 사람이 읽는 말로', () => {
    expect(solarTimeText(0)).toContain('한밤중');
    expect(solarTimeText(0)).not.toMatch(/북쪽|남쪽/); // 남반구에서도 맞는 말
    expect(solarTimeText(-3)).toBe('지방 태양시 21시(태양이 남중하고 9시간 뒤)');
    expect(solarTimeText(1.5)).toBe('지방 태양시 1시 30분(태양이 남중하고 13시간 30분 뒤)');
    expect(fmtHours(270)).toBe('18h 00m');
    expect(fmtHours(359.999)).toBe('0h 00m');
  });
});

describe('지평 성도 투영 (T-P01)', () => {
  it('천정은 가운데, 지평선은 반지름 1, 북 위·동 왼쪽', () => {
    const at = (az: number, alt: number) => horizonXY(altAzToHorVec(az, alt));
    expect(at(0, 90)).toEqual([0, 0]);
    const cases: [number, XY][] = [[0, [0, 1]], [90, [-1, 0]], [180, [0, -1]], [270, [1, 0]]];
    for (const [az, [x, y]] of cases) {
      const p = at(az, 0);
      expect(p[0]).toBeCloseTo(x, 12);
      expect(p[1]).toBeCloseTo(y, 12);
    }
    // 반지름은 천정거리에 비례
    for (const alt of [0, 15, 45, 72.5, 89]) {
      const [x, y] = at(123, alt);
      expect(Math.hypot(x, y)).toBeCloseTo((90 - alt) / 90, 12);
    }
  });
  it('T-C04와 같은 별: 위도 37.5°, 적위 +20°, 시간각 0° → 남쪽 고도 72.5°', () => {
    const v = sphToVec(SEOUL.lstDeg, 20);
    const [x, y] = horizonXY(eqToHorVec(v, SEOUL.lstDeg, SEOUL.latDeg));
    expect(x).toBeCloseTo(0, 12);
    expect(y).toBeCloseTo(-(90 - 72.5) / 90, 12);
  });
  it('지평선 아래로 가는 선은 지평선 위에서 끝난다', () => {
    const paths = horizonPaths(Array.from({ length: 181 }, (_, i) => sphToVec(i * 2, -20)), SEOUL);
    expect(paths.length).toBeGreaterThan(0);
    for (const p of paths) {
      for (const q of p) expect(Math.hypot(...q)).toBeLessThanOrEqual(1 + 1e-12);
      // 닫힌 원이 아니면 끝점은 지평선 위
      for (const end of [p[0], p[p.length - 1]]) expect(Math.hypot(...end)).toBeCloseTo(1, 9);
    }
  });
});

describe('적도 지도 투영 (T-P02)', () => {
  it('가운데 적경에서 동쪽(적경이 큰 쪽)이 왼쪽, 적위 ±90°가 위아래 끝', () => {
    expect(equatorialXY(sphToVec(180, 0), 180)).toEqual([-0, 0]);
    expect(equatorialXY(sphToVec(270, 45), 180)[0]).toBeCloseTo(-0.5, 12);
    const p = equatorialXY(sphToVec(90, -45), 180);
    expect(p[0]).toBeCloseTo(0.5, 12);
    expect(p[1]).toBeCloseTo(-0.5, 12);
    expect(equatorialXY([0, 0, 1], 180)[1]).toBe(1);
  });
  it('0h 경계를 넘는 선은 지도를 가로지르지 않고 양 끝에서 끊긴다', () => {
    const paths = equatorialPaths(arcPoints(sphToVec(350, 10), sphToVec(10, 30)), 180);
    expect(paths.length).toBe(2);
    expect(Math.max(...jumps(paths))).toBeLessThan(0.05);
    const end = paths[0][paths[0].length - 1], start = paths[1][0];
    expect(Math.abs(end[0])).toBe(1);
    expect(start[0]).toBe(-end[0]);
    expect(start[1]).toBeCloseTo(end[1], 12);
  });
  it('별자리 선과 기준선에 가짜 가로선이 없다 (가운데가 12h일 때와 자오선일 때)', () => {
    for (const center of [180, 37]) {
      const scene = chartScene(SEOUL, { kind: 'equatorial', magLimit: 5, layers: { ...DEFAULT_LAYERS, ecliptic: true }, centerRaDeg: center });
      for (const paths of [scene.lines, scene.equator, scene.ecliptic, scene.horizon]) {
        // 지도를 가로지르는 선은 하나도 없다. 극 가까이(적위 ±72° 밖)에서는 적경이 빨리 바뀌어 점 사이가 벌어질 수 있다
        expect(Math.max(0, ...jumps(paths))).toBeLessThan(1);
        const low = paths.flatMap((p) => p.slice(1).filter((q, i) => Math.abs(q[1]) < 0.8 && Math.abs(p[i][1]) < 0.8).map((q) => Math.abs(q[0] - p[p.indexOf(q) - 1][0])));
        expect(Math.max(0, ...low)).toBeLessThan(0.05);
      }
    }
  });
});

describe('지평선과 가려진 곳', () => {
  it('지평선의 적위에서는 고도가 0', () => {
    for (const lat of [-60, -1, 0.5, 37.5, 80]) for (const ra of [0, 33, 150, 271]) {
      const c = { latDeg: lat, lstDeg: 100, sun: null };
      const dec = horizonDec(ra, c);
      if (Math.abs(dec) < 89.9) expect(altitudeOf(sphToVec(ra, dec), c)).toBeCloseTo(0, 9);
    }
  });
  it('가린 다각형 안 ⇔ 지평선 아래 (적도·극·남반구 포함)', () => {
    const inside = (poly: XY[], [x, y]: XY) => {
      let c = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, yi] = poly[i], [xj, yj] = poly[j];
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
      }
      return c;
    };
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (const lat of [37.5, -33.9, 0, 90, -90, 5]) {
      const c = { latDeg: lat, lstDeg: 75, sun: null };
      const poly = belowPolygon(c, 180, 0.25);
      for (let n = 0; n < 400; n++) {
        const v = sphToVec(rnd() * 360, Math.asin(2 * rnd() - 1) * (180 / Math.PI));
        const alt = altitudeOf(v, c);
        if (Math.abs(alt) < 1.5) continue; // 경계 가까이는 다각형의 꺾은선 근사 오차
        expect(inside(poly, equatorialXY(v, 180))).toBe(alt < 0);
      }
    }
  });
  it('적도 지도의 지평선은 실제로 고도 0인 곳을 지난다', () => {
    const scene = chartScene(SEOUL, { kind: 'equatorial', magLimit: 3, layers: DEFAULT_LAYERS, centerRaDeg: 180 });
    expect(scene.horizon.length).toBeGreaterThan(0);
    const pts = horizonPaths([horToEqVec(altAzToHorVec(200, 0), SEOUL.lstDeg, SEOUL.latDeg)], SEOUL);
    expect(pts.flat().every(([x, y]) => close(Math.hypot(x, y), 1))).toBe(true);
  });
});

describe('성도 한 장', () => {
  it('같은 별은 같은 방향벡터에서 두 투영으로 간다 (3.2 수용 기준)', () => {
    const hor = chartScene(SEOUL, { kind: 'horizon', magLimit: 2, layers: DEFAULT_LAYERS });
    const eq = chartScene(SEOUL, { kind: 'equatorial', magLimit: 2, layers: DEFAULT_LAYERS, centerRaDeg: 180 });
    const byHip = new Map(STARS.map((s) => [s.hip, s]));
    for (const s of hor.stars) {
      const v = byHip.get(s.hip)!.v;
      const want = horizonXY(eqToHorVec(v, SEOUL.lstDeg, SEOUL.latDeg));
      expect(s.xy[0]).toBeCloseTo(want[0], 12);
      expect(s.xy[1]).toBeCloseTo(want[1], 12);
      const { alt } = horVecToAltAz(eqToHorVec(v, SEOUL.lstDeg, SEOUL.latDeg));
      expect(Math.hypot(...s.xy)).toBeCloseTo((90 - alt) / 90, 9);
    }
    expect(eq.stars.length).toBe(STARS.filter((s) => s.mag <= 2).length);
    expect(hor.stars.length).toBe(chartCounts(SEOUL, 2).up);
    // 밝은 별이 나중에(위에) 그려진다
    expect(hor.stars[hor.stars.length - 1].mag).toBe(Math.min(...hor.stars.map((s) => s.mag)));
  });
  it('지평 성도에는 지평선 아래 별·선이 없다', () => {
    const scene = chartScene(SEOUL, { kind: 'horizon', magLimit: 5, layers: { ...DEFAULT_LAYERS, ecliptic: true } });
    for (const s of scene.stars) expect(Math.hypot(...s.xy)).toBeLessThanOrEqual(1 + 1e-12);
    for (const paths of [scene.lines, scene.radecGrid, scene.equator, scene.ecliptic]) {
      for (const q of paths.flat()) expect(Math.hypot(...q)).toBeLessThanOrEqual(1 + 1e-9);
    }
    // 서울에서 천구 북극은 북쪽 고도 37.5°
    expect(scene.pole![0]).toBeCloseTo(0, 12);
    expect(scene.pole![1]).toBeCloseTo((90 - 37.5) / 90, 12);
  });
  it('적경 눈금은 천구의 적도 위에 있고, 지평선 위에서 한 시간마다 하나씩이다', () => {
    const { raTicks } = chartScene(SEOUL, { kind: 'horizon', magLimit: 1, layers: DEFAULT_LAYERS });
    expect(raTicks.map((t) => t.h)).toEqual(Array.from({ length: 24 }, (_, h) => h).filter((h) => altitudeOf(sphToVec(h * 15, 0), SEOUL) >= 4));
    // 서울에서 남중한 적경 18h의 눈금은 자오선 위, 고도 52.5°에서 남쪽(아래)을 향한다
    const t = raTicks.find((x) => x.h === 18)!;
    expect(t.xy[0]).toBeCloseTo(0, 12);
    expect(t.xy[1]).toBeCloseTo(-37.5 / 90, 12);
    expect(t.dir[0]).toBeCloseTo(0, 9);
    expect(t.dir[1]).toBeCloseTo(-1, 9);
  });
  it('기준선의 색은 앱의 다른 그림과 같고, 점선은 쓰지 않는다 (점선은 천구 뒤쪽이라는 뜻)', () => {
    for (const kind of ['horizon', 'equatorial'] as const) {
      const svg = chartDocument(chartScene(SEOUL, { kind, magLimit: 4, layers: { ...DEFAULT_LAYERS, ecliptic: true } }), { style: 'print', size: 1000 });
      for (const color of [INK, HORIZONTAL, EQUATORIAL, SOLAR]) expect(svg).toContain(`stroke="${color}"`);
      expect(svg).not.toContain('stroke-dasharray');
      expect(svg).toContain('별의 밝기');
    }
  });
  it('층을 끄면 그리지 않는다', () => {
    const off = Object.fromEntries(Object.keys(DEFAULT_LAYERS).map((k) => [k, false])) as unknown as typeof DEFAULT_LAYERS;
    const scene = chartScene({ ...SEOUL, sun: idealSun(90).v }, { kind: 'horizon', magLimit: 4, layers: off });
    expect([scene.lines, scene.altGrid, scene.radecGrid, scene.equator, scene.ecliptic, scene.meridian].every((p) => !p.length)).toBe(true);
    expect(scene.labels).toEqual([]);
    expect(scene.sun).toBeNull();
    expect(scene.pole).toBeNull();
  });
  it('태양은 지평선 위에 있을 때만 지평 성도에 그린다', () => {
    const noon = seasonConditions(37.5, 90, 12);
    const night = seasonConditions(37.5, 90, 0);
    expect(chartScene(noon, { kind: 'horizon', magLimit: 1, layers: DEFAULT_LAYERS }).sun).not.toBeNull();
    expect(chartScene(night, { kind: 'horizon', magLimit: 1, layers: DEFAULT_LAYERS }).sun).toBeNull();
    expect(chartScene(night, { kind: 'equatorial', magLimit: 1, layers: DEFAULT_LAYERS }).sun).not.toBeNull();
  });
  it('SVG 문서에 NaN이나 undefined가 없다 (천정·적도·극에서도)', () => {
    for (const lat of [37.5, 0, 90, -90, -33.9]) for (const kind of ['horizon', 'equatorial'] as const) for (const style of ['print', 'dark'] as const) {
      const c = { latDeg: lat, lstDeg: 123, sun: idealSun(200).v };
      const svg = chartDocument(chartScene(c, { kind, magLimit: 4, layers: { ...DEFAULT_LAYERS, conNames: true, starNames: true, ecliptic: true } }), { style, size: 1000, title: '시험', notes: ['한 줄'] });
      expect(svg).not.toMatch(/NaN|undefined|Infinity/);
      expect(svg.startsWith('<svg')).toBe(true);
    }
  });
});

describe('네 계절 성도 (ANNUAL-01)', () => {
  const opts: SheetOptions = { kind: 'horizon', magLimit: 4.5, layers: { ...DEFAULT_LAYERS, conNames: true, sun: true }, latDeg: 37.5, hoursFromMidnight: 0, sunTable: false };

  it('순서를 일러 주는 배열(계절 차례 그대로, 거꾸로, 돌린 것)은 쓰지 않는다', () => {
    expect(SHUFFLES).toHaveLength(16);
    expect(SHUFFLES.some(orderly)).toBe(false);
    expect(orderly([0, 1, 2, 3])).toBe(true);
    expect(orderly([2, 3, 0, 1])).toBe(true);
    expect(orderly([3, 2, 1, 0])).toBe(true);
    expect(orderly([1, 0, 3, 2])).toBe(true);
    expect(orderly([0, 2, 1, 3])).toBe(false);
    const used = new Set(Array.from({ length: 400 }, (_, i) => shuffleFor(i).join('')));
    expect(used.size).toBe(16);
  });
  it('같은 씨앗이면 같은 순서, 글자마다 다른 계절, 네 성도의 조건은 날짜만 다르다 (A-02)', () => {
    const a = seasonSet(37.5, 0, 2027), b = seasonSet(37.5, 0, 2027);
    expect(a).toEqual(b);
    expect(a.map((c) => c.letter)).toEqual(LETTERS);
    expect(new Set(a.map((c) => c.season.id)).size).toBe(4);
    for (const c of a) {
      expect(c.cond.latDeg).toBe(37.5);
      expect(wrap360(c.meridianRaDeg - c.sunRaDeg)).toBeCloseTo(180, 9);
    }
  });
  it('학생용 활동지는 계절·날짜·씨앗을 알려 주지 않는다', () => {
    const seed = 41;
    const set = seasonSet(37.5, 0, seed);
    const svg = studentSheet(set, opts);
    const meta = JSON.parse(/<!\[CDATA\[(.*)\]\]>/.exec(svg)![1]);
    expect(meta.sheet).toBe('student');
    expect(JSON.stringify(meta)).not.toMatch(/seed|spring|summer|autumn|winter|sunLon|answer|url/);
    expect(meta.inputs.layers.sun).toBe(false);
    expect(meta.inputs.layers.conNames).toBe(false);
    // 성도 묶음 안에는 계절 이름, 태양, 별자리 이름이 없다
    const parts = chartParts(svg);
    expect(parts).toHaveLength(4);
    for (const body of parts) expect(body).not.toMatch(/춘분|하지|추분|동지|태양|황경|자리</);
    // 성도 밖(머리글, 공전 그림, 할 일)은 순서와 상관없이 똑같다
    const outside = (s: string) => chartParts(s).reduce((rest, part) => rest.replace(part, ''), s);
    const otherSet = seasonSet(37.5, 0, 7);
    expect(otherSet.map((c) => c.season.id)).not.toEqual(set.map((c) => c.season.id));
    expect(outside(studentSheet(otherSet, opts))).toBe(outside(svg));
    // 성도 그림 자체는 같은 네 장 (순서만 다름)
    const strip = (part: string) => part.replace(/^.*?<g transform="translate\([^)]*\)">/, '');
    expect(chartParts(studentSheet(otherSet, opts)).map(strip).sort()).toEqual(parts.map(strip).sort());
  });
  it("학생용 성도에는 계절 이름으로 읽힐 '춘분점'을 쓰지 않는다 (교사용에는 있다)", () => {
    for (const kind of ['horizon', 'equatorial'] as const) {
      const set = seasonSet(37.5, 0, 41);
      for (const body of chartParts(studentSheet(set, { ...opts, kind }))) expect(body).not.toContain('춘분점');
      expect(chartParts(teacherSheet(set, { ...opts, kind }, 41, 'u')).join('')).toContain('춘분점');
    }
  });
  it('교사용 정답지와 정답표는 글자와 계절을 짝 짓는다', () => {
    const set = seasonSet(37.5, -3, 99);
    const key = answerKey(set);
    expect(key.map((k) => k.letter)).toEqual(LETTERS);
    for (const k of key) {
      const season = SEASONS.find((s) => s.id === k.season)!;
      expect(k.sunRaHours).toBeCloseTo(Math.round(season.sunLonDeg / 15), 6);
      expect(k.midnightRaHours).toBeCloseTo((k.sunRaHours + 12) % 24, 6);
      expect(k.meridianRaHours).toBeCloseTo((k.midnightRaHours - 3 + 24) % 24, 6);
      expect(k.why).toContain('남쪽 자오선');
    }
    // 남반구에서는 천구의 적도가 북쪽에서 자오선을 지난다
    expect(answerKey(seasonSet(-33.9, 0, 99)).every((k) => k.why.includes('북쪽 자오선'))).toBe(true);
    const svg = teacherSheet(set, opts, 99, 'https://example.test/#D/star-chart');
    const meta = JSON.parse(/<!\[CDATA\[(.*)\]\]>/.exec(svg)![1]);
    expect(meta.seed).toBe(99);
    expect(meta.answers).toHaveLength(4);
    for (const c of set) expect(svg).toContain(`${c.letter} → ${c.season.ko} 무렵`);
    expect(svg).toContain('학생에게 주지 마세요');
    expect(svg).not.toMatch(/NaN|undefined/);
  });
  it('3번 까닭은 글로 쓰지 않고 고르며, 할 일이 종이 아래 여백을 넘지 않는다', () => {
    const set = seasonSet(37.5, 0, 5);
    for (const kind of ['horizon', 'equatorial'] as const) {
      const o: SheetOptions = { ...opts, kind, sunTable: true };
      const svg = studentSheet(set, o);
      expect(svg).toContain('까닭에 ○ 하세요');
      expect(svg).not.toMatch(/설명해 보세요|써 보세요/);
      for (const c of WHY_CHOICES) expect(svg).toContain(c);
      const tasks = /data-part="tasks">(.*?)<\/g>/.exec(svg)![1];
      const ys = [...tasks.matchAll(/<text[^>]* y="([\d.]+)"/g)].map((m) => +m[1]);
      expect(Math.max(...ys)).toBeLessThanOrEqual(2970 - 90);
      expect(teacherSheet(set, o, 5, 'u')).toContain(`3번 까닭: ①`);
    }
    expect(WHY_CHOICES[WHY_ANSWER]).toContain('태양 반대쪽');
  });
  it('공전 그림: 학생용은 빈칸, 교사용은 글자와 밤 쪽 화살표', () => {
    const blank = drawOrbit({ width: 1180, height: 600, style: 'print', letters: null, night: false });
    const filled = drawOrbit({ width: 1180, height: 600, style: 'print', letters: { spring: 'C', summer: 'A', autumn: 'D', winter: 'B' }, night: true });
    for (const s of SEASONS) expect(blank.body).toContain(`${s.ko} (${s.month})`);
    expect(blank.body).not.toMatch(/>[A-D]</);
    expect((filled.body.match(/>[A-D]</g) ?? []).length).toBe(4);
    expect(filled.body.length).toBeGreaterThan(blank.body.length);
  });
  it('줄 나누기', () => {
    expect(wrapLines('가나다 라마바 사아자', 3.2 * 10, 10)).toEqual(['가나다', '라마바', '사아자']);
    expect(wrapLines('   들여 쓰기', 1000, 10)).toEqual(['   들여 쓰기']);
  });
});

describe('이상화 모형과 실제 천문력 (날짜와 시각 모드 검증)', () => {
  it('2026년 동지 무렵 서울의 겉보기 한밤중: 자오선 적경·태양·별 고도가 이상화 모형과 1° 안에서 같다', () => {
    const DAY = 86_400_000, lat = 37.57, lon = 126.98;
    const raOf = (v: readonly number[]) => wrap360((Math.atan2(v[1], v[0]) * 180) / Math.PI);
    // 동지 순간에서 시작해 태양의 시간각이 180°가 되는 때(지방 겉보기 한밤중)를 찾는다
    let t = Astronomy.Seasons(2026).dec_solstice.date.getTime();
    for (let i = 0; i < 4; i++) {
      const k = computeSky(t, lon, PARALLAX_STARS[0], 1);
      t -= (wrap180(k.lstDeg - raOf(k.bodies.Sun.dirEq) - 180) / 360.9856) * DAY;
    }
    const real = computeSky(t, lon, PARALLAX_STARS[0], 1);
    const ideal = seasonConditions(lat, 270, 0);
    expect(Math.abs(wrap180(real.lstDeg - ideal.lstDeg))).toBeLessThan(1);
    const sun = ideal.sun!;
    const dot = sun[0] * real.bodies.Sun.dirEq[0] + sun[1] * real.bodies.Sun.dirEq[1] + sun[2] * real.bodies.Sun.dirEq[2];
    expect((Math.acos(Math.min(1, dot)) * 180) / Math.PI).toBeLessThan(1);
    // 같은 별(밝은 별 몇 개)의 고도도 1° 안
    const cond: ChartConditions = { latDeg: lat, lstDeg: real.lstDeg, sun: real.bodies.Sun.dirEq };
    for (const s of STARS.filter((x) => x.mag < 1).slice(0, 8)) {
      expect(Math.abs(altitudeOf(s.v, cond) - altitudeOf(s.v, ideal))).toBeLessThan(1);
    }
  });
});
