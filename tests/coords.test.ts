// 개발 계획서(docs/development_plan.md) 10.1절의 좌표 변환 테스트 T-C01~T-C09
import { describe, expect, it } from 'vitest';
import { angleBetween, DEG, eqToHorVec, horToEqVec, horVecToAltAz, sphToVec, vecToSph, type Vec3 } from '../src/engine/coords';
import { coordArcs, coordValues, fmtAz, fmtHA, fmtRA } from '../src/engine/coord-arcs';

/** 적경 0°인 별을 시간각 H에 두려면 지방항성시 = H */
const altAz = (lat: number, dec: number, ha: number) => horVecToAltAz(eqToHorVec(sphToVec(0, dec), ha, lat));
const angDiff = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

describe('적도 → 지평 변환 (T-C01 ~ T-C07)', () => {
  it('T-C01 위도 0°, δ=0°, H=−90° → 고도 0°, 방위각 90°', () => {
    const r = altAz(0, 0, -90);
    expect(r.alt).toBeCloseTo(0, 9);
    expect(angDiff(r.az, 90)).toBeLessThan(1e-9);
  });
  it('T-C02 위도 0°, δ=0°, H=+90° → 고도 0°, 방위각 270°', () => {
    const r = altAz(0, 0, 90);
    expect(r.alt).toBeCloseTo(0, 9);
    expect(angDiff(r.az, 270)).toBeLessThan(1e-9);
  });
  it('T-C03 φ=37.5°, δ=0°, H=0° → 고도 52.5°, 방위각 180°', () => {
    const r = altAz(37.5, 0, 0);
    expect(r.alt).toBeCloseTo(52.5, 9);
    expect(angDiff(r.az, 180)).toBeLessThan(1e-9);
  });
  it('T-C04 φ=37.5°, δ=+20°, H=0° → 고도 72.5°, 방위각 180° (적위가 양수여도 남쪽 하늘)', () => {
    const r = altAz(37.5, 20, 0);
    expect(r.alt).toBeCloseTo(72.5, 9);
    expect(angDiff(r.az, 180)).toBeLessThan(1e-9);
  });
  it('T-C05 φ=37.5°, δ=90° → 고도 37.5°, 방위각 0°, 적경은 정의되지 않음', () => {
    for (const ha of [0, 77, 200]) {
      const c = coordValues([0, 0, 1], ha, 37.5);
      expect(c.alt).toBeCloseTo(37.5, 9);
      expect(angDiff(c.az, 0)).toBeLessThan(1e-9);
      expect(Number.isNaN(c.ra)).toBe(true);
    }
  });
  it('T-C06 φ=δ, H=0° → 천정, 방위각은 정의되지 않음', () => {
    const c = coordValues(sphToVec(0, 37.5), 0, 37.5);
    expect(c.alt).toBeCloseTo(90, 6);
    expect(Number.isNaN(c.az)).toBe(true);
  });
  it('T-C07 δ=−φ, H=180° → 천저, 방위각은 정의되지 않음', () => {
    const c = coordValues(sphToVec(0, -37.5), 180, 37.5);
    expect(c.alt).toBeCloseTo(-90, 6);
    expect(Number.isNaN(c.az)).toBe(true);
  });
});

describe('왕복과 경계 (T-C08, T-C09)', () => {
  it('T-C08 무작위 10,000개: 단위벡터 유지, 왕복 오차 < 1e-10', () => {
    // 32비트 정수 연산 선형 합동 생성기 (주기 2^32: 10,000개 표본이 모두 다름)
    let seed = 12345;
    const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32;
    const seen = new Set<string>();
    let maxNorm = 0;
    let maxTrip = 0;
    for (let i = 0; i < 10000; i++) {
      const v = sphToVec(rnd() * 360, Math.asin(2 * rnd() - 1) * (180 / Math.PI));
      const lst = rnd() * 360;
      const lat = rnd() * 180 - 90;
      seen.add(`${v.join()},${lst},${lat}`);
      const h = eqToHorVec(v, lst, lat);
      maxNorm = Math.max(maxNorm, Math.abs(Math.hypot(...h) - 1));
      const back = horToEqVec(h, lst, lat);
      maxTrip = Math.max(maxTrip, Math.hypot(back[0] - v[0], back[1] - v[1], back[2] - v[2]));
    }
    expect(seen.size).toBe(10000);
    expect(maxNorm).toBeLessThan(1e-12);
    expect(maxTrip).toBeLessThan(1e-10);
  });
  it('T-C09 적경 0°와 360°는 같은 위치, 경계 양쪽은 끊김 없이 이어짐', () => {
    const hor = (ra: number, dec: number) => eqToHorVec(sphToVec(ra, dec), 100, 37.5);
    expect(angleBetween(hor(0, 30), hor(360, 30))).toBeLessThan(1e-9);
    // 359.999°와 0.001°는 적경 0.002° 차이 = 하늘에서 0.002° × cos(적위)
    expect(Math.abs(angleBetween(hor(359.999, 0), hor(0.001, 0)) - 0.002)).toBeLessThan(1e-9);
    expect(Math.abs(angleBetween(hor(359.999, 30), hor(0.001, 30)) - 0.002 * Math.cos(30 * DEG))).toBeLessThan(1e-9);
    // 적경이 아주 조금 음수인 방향도 0 이상 360 미만으로
    for (const e of [1e-15, 1e-13, 1e-9]) {
      const [ra] = vecToSph([1, -e, 0]);
      expect(ra).toBeGreaterThanOrEqual(0);
      expect(ra).toBeLessThan(360);
    }
  });
});

describe('좌표 호', () => {
  const lat = 37.57;
  const lst = 80;
  const v = sphToVec(88.79, 7.41); // 베텔게우스 부근
  const arcs = coordArcs(v, lst, lat);
  const last = (a: Vec3[]) => a[a.length - 1];

  it('고도 호와 적위 호는 천체에서 끝난다', () => {
    expect(angleBetween(last(arcs.altArc), arcs.hor)).toBeLessThan(1e-9);
    expect(angleBetween(last(arcs.decArc), arcs.hor)).toBeLessThan(1e-9);
  });
  it('방위각 호는 북점에서 시작해 고도 호의 시작점에서 끝난다', () => {
    expect(angleBetween(arcs.azArc[0], [0, 1, 0])).toBeLessThan(1e-9);
    expect(angleBetween(last(arcs.azArc), arcs.altArc[0])).toBeLessThan(1e-9);
  });
  it('적경 호는 춘분점에서 시작해 적위 호의 시작점에서 끝난다', () => {
    expect(angleBetween(arcs.raArc[0], eqToHorVec([1, 0, 0], lst, lat))).toBeLessThan(1e-9);
    expect(angleBetween(last(arcs.raArc), arcs.decArc[0])).toBeLessThan(1e-9);
  });
  it('호의 길이는 좌표값과 같다', () => {
    const len = (a: Vec3[]) => a.slice(1).reduce((s, p, i) => s + angleBetween(a[i], p), 0);
    expect(len(arcs.altArc)).toBeCloseTo(Math.abs(arcs.alt), 6);
    expect(len(arcs.decArc)).toBeCloseTo(Math.abs(arcs.dec), 6);
    // 적도·지평선 위의 호는 대원이므로 길이 = 각
    expect(len(arcs.raArc)).toBeCloseTo(arcs.ra, 6);
    expect(len(arcs.azArc)).toBeCloseTo(arcs.az, 6);
  });
  it('시간각 = 지방항성시 − 적경', () => {
    expect(arcs.ha).toBeCloseTo(80 - 88.79, 9);
  });
  it('표기', () => {
    expect(fmtRA(88.79)).toBe('5h 55m');
    expect(fmtRA(0)).toBe('0h 00m');
    // 분 아래는 버림: 거의 한 바퀴인 적경 호에 "0h 00m"이 붙지 않게
    expect(fmtRA(359.9)).toBe('23h 59m');
    expect(fmtRA(359.999)).toBe('23h 59m');
    // 계산 오차로 정각보다 아주 조금 작아도 정각
    expect(fmtRA(90 - 1e-12)).toBe('6h 00m');
    expect(fmtAz(359.6)).toBe('359°');
    expect(fmtAz(359.96, 1)).toBe('359.9°');
    expect(fmtAz(90 - 1e-12)).toBe('90°');
    expect(fmtAz(103.39, 1)).toBe('103.3°');
    expect(fmtHA(-8.79)).toBe('−0h 35m');
  });
});

describe('좌표 호: 지평선 아래, 적위 음수, 적경·방위각 180° 너머, 남반구', () => {
  const len = (a: Vec3[]) => a.slice(1).reduce((s, p, i) => s + angleBetween(a[i], p), 0);
  const last = (a: Vec3[]) => a[a.length - 1];
  const cases: [number, number, number, number][] = [
    // 적경, 적위, 지방항성시, 위도
    [250, -30, 80, 37.57],
    [200, -60, 210, 37.57],
    [330, 45, 20, -33.9],
    [359.9, 10, 0, 37.5],
  ];
  for (const [ra, dec, lst, lat] of cases) {
    it(`적경 ${ra}°, 적위 ${dec}°, 항성시 ${lst}°, 위도 ${lat}°`, () => {
      const arcs = coordArcs(sphToVec(ra, dec), lst, lat);
      expect(arcs.ra).toBeCloseTo(ra, 9);
      expect(arcs.dec).toBeCloseTo(dec, 9);
      expect(angleBetween(last(arcs.altArc), arcs.hor)).toBeLessThan(1e-9);
      expect(angleBetween(last(arcs.decArc), arcs.hor)).toBeLessThan(1e-9);
      expect(angleBetween(last(arcs.azArc), arcs.altArc[0])).toBeLessThan(1e-9);
      expect(angleBetween(last(arcs.raArc), arcs.decArc[0])).toBeLessThan(1e-9);
      expect(len(arcs.altArc)).toBeCloseTo(Math.abs(arcs.alt), 6);
      expect(len(arcs.decArc)).toBeCloseTo(Math.abs(arcs.dec), 6);
      expect(len(arcs.raArc)).toBeCloseTo(arcs.ra, 6);
      expect(len(arcs.azArc)).toBeCloseTo(arcs.az, 6);
    });
  }
});
