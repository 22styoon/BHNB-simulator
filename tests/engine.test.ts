import { describe, expect, it } from 'vitest';
import { computeSky, nextOppositionOrConjunction, PARALLAX_STARS, solarDay } from '../src/engine/ephemeris';
import { STARS } from '../src/engine/catalog';
import { eqToHorVec, horToEqVec, horVecToAltAz, angleBetween, sphToVec } from '../src/engine/coords';

const seoul = { lat: 37.57, lon: 126.98 };
const cyg = PARALLAX_STARS[0];

describe('관측일의 태양 고도 눈금', () => {
  const midnight = Date.UTC(2027, 5, 20, 15);
  it('현지 자정부터 다음 자정까지 성도의 고도와 일치한다', () => {
    const samples = solarDay(midnight, seoul.lat, seoul.lon);
    expect(samples).toHaveLength(97);
    for (const i of [0, 27, 49, 72, 96]) {
      const sky = computeSky(midnight + i * 900000, seoul.lon, cyg, 1);
      const h = horVecToAltAz(eqToHorVec(sky.bodies.Sun.dirEq, sky.lstDeg, seoul.lat)).alt;
      expect(samples[i]).toBeCloseTo(h, 9);
    }
  });
  it('하지 무렵 북극의 백야와 남극의 극야를 구분한다', () => {
    expect(Math.min(...solarDay(midnight, 90, 0))).toBeGreaterThan(23);
    expect(Math.max(...solarDay(midnight, -90, 0))).toBeLessThan(-23);
  });
});

describe('천체 위치', () => {
  it('춘분 무렵 태양 황경은 0°에 가깝다', () => {
    const s = computeSky(Date.UTC(2027, 2, 20, 15), seoul.lon, cyg, 1);
    const lon = s.bodies.Sun.eclLon;
    expect(Math.min(lon, 360 - lon)).toBeLessThan(1);
  });

  it('하지 무렵 서울의 태양 남중고도는 약 76°', () => {
    // 한국 시각 12시 30분 무렵 남중
    let best = -90;
    for (let m = 0; m < 180; m += 2) {
      const t = Date.UTC(2027, 5, 21, 2, 30) + (m - 90) * 60000;
      const s = computeSky(t, seoul.lon, cyg, 1);
      const alt = horVecToAltAz(eqToHorVec(s.bodies.Sun.dirEq, s.lstDeg, seoul.lat)).alt;
      best = Math.max(best, alt);
    }
    expect(best).toBeGreaterThan(75);
    expect(best).toBeLessThan(77);
  });

  it('북극성 고도는 관측지 위도와 비슷하다', () => {
    const polaris = STARS.find((s) => s.hip === 11767)!;
    const s = computeSky(Date.UTC(2026, 11, 13, 12), seoul.lon, cyg, 1);
    const alt = horVecToAltAz(eqToHorVec(polaris.v, s.lstDeg, seoul.lat)).alt;
    expect(Math.abs(alt - seoul.lat)).toBeLessThan(1);
  });

  it('지평 ↔ 적도 변환은 서로 역변환이다', () => {
    const v = sphToVec(83.6, -5.4);
    const back = horToEqVec(eqToHorVec(v, 123.4, 37.5), 123.4, 37.5);
    expect(angleBetween(v, back)).toBeLessThan(1e-9);
  });

  it('2027년 화성 충은 2월 19일 무렵이고, 그때 역행 중이다', () => {
    const t = nextOppositionOrConjunction('Mars', Date.UTC(2026, 11, 13));
    const d = new Date(t);
    expect(d.getUTCFullYear()).toBe(2027);
    expect(d.getUTCMonth()).toBe(1);
    expect(Math.abs(d.getUTCDate() - 19)).toBeLessThanOrEqual(1);
    const s = computeSky(t, seoul.lon, cyg, 1);
    expect(s.bodies.Mars.lonRate).toBeLessThan(0);
    const before = computeSky(t - 120 * 86400000, seoul.lon, cyg, 1);
    expect(before.bodies.Mars.lonRate).toBeGreaterThan(0);
  });

  it('연주시차: 과장 없이 반년 간격 위치 차이는 약 2p 이하이다', () => {
    let max = 0;
    for (let d = 0; d < 365; d += 5) {
      const s = computeSky(Date.UTC(2027, 0, 1) + d * 86400000, seoul.lon, cyg, 1);
      max = Math.max(max, s.parallax.offsetDeg * 3600);
    }
    expect(max).toBeGreaterThan(0.25);
    expect(max).toBeLessThan(0.3);
  });
});
