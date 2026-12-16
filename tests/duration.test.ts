import { describe, expect, it } from 'vitest';
import { altitudePlot, durationPlot } from '../src/charts/duration';
import {
  PERIOD_SECONDS, advanceHourAngle, altitudeWindow, diurnalPoint, diurnalProfile, durationCurve,
} from '../src/engine/duration';

describe('적위와 체류 시간', () => {
  it.each([
    [0, 30, 12], [30, 0, 12], [45, 30, 16.70], [45, -30, 7.30],
    [45, 60, 24], [45, -60, 0], [37.5, 52.5, 24], [37.5, -52.5, 0],
  ])('24시간 근사 · 위도 %d°, 적위 %d° → %d시간', (lat, dec, hours) => {
    expect(altitudeWindow(lat, dec, 0, 'day').seconds / 3600).toBeCloseTo(hours, 2);
  });

  it('기준 0°에서 적위의 부호를 뒤집은 두 시간의 합은 한 주기', () => {
    for (const lat of [0, 0.1, 30, 37.5, 45, 89.9, 90]) {
      for (const dec of [0, 0.1, 15, 30, 45, 52.5, 89.9, 90]) {
        const positive = altitudeWindow(lat, dec);
        if (positive.kind === 'coincident') continue;
        expect(positive.seconds + altitudeWindow(lat, -dec).seconds).toBeCloseTo(PERIOD_SECONDS.sidereal, 7);
      }
    }
  });

  it('접점과 통과를 구별하고 경계 양옆에서 역삼각함수 범위를 벗어나지 않는다', () => {
    for (const [lat, dec] of [[37.5, 52.5], [89.9, 0.1], [0.1, 89.9]]) {
      expect(altitudeWindow(lat, dec)).toMatchObject({ kind: 'touch-lower', touchDeg: 180, fraction: 1, crossingDeg: null });
      expect(altitudeWindow(lat, -dec)).toMatchObject({ kind: 'touch-upper', touchDeg: 0, fraction: 0, crossingDeg: null });
      expect(altitudeWindow(lat, dec - 1e-7).fraction).toBeLessThan(1);
      expect(altitudeWindow(lat, dec + 1e-7).kind).toBe('above');
      expect(altitudeWindow(lat, -dec + 1e-7).fraction).toBeGreaterThan(0);
      expect(altitudeWindow(lat, -dec - 1e-7).kind).toBe('below');
    }
    expect(altitudeWindow(30, 75, 15).kind).toBe('touch-lower');
    expect(altitudeWindow(30, 30, 90).kind).toBe('touch-upper');
  });

  it('천극과 지리적 극점의 고도는 일정하며 일주 내내 경계와 겹칠 수 있다', () => {
    for (const [lat, dec] of [[0, 90], [0, -90], [90, 0]]) {
      const p = diurnalProfile(lat, dec, 0, 'day');
      expect(p).toMatchObject({ aboveSeconds: 0, belowSeconds: 0, fixedAltitude: true });
      expect(p.limit).toMatchObject({ kind: 'coincident', crossingDeg: null, touchDeg: null, seconds: 86400 });
      expect(p.segments.every(s => s.above)).toBe(true);
    }
    expect(altitudeWindow(90, 30, 30).kind).toBe('coincident');
    expect(altitudeWindow(90, 90, 90).fraction).toBe(1);
    expect(altitudeWindow(90, -30).kind).toBe('below');
    expect(altitudeWindow(37.5, 90, 37.5).kind).toBe('coincident');
    expect(altitudeWindow(37.5, 90, 45).kind).toBe('below');
    for (const hour of [-180, -76, 0, 50, 180]) {
      expect(diurnalPoint(90, 30, hour).altDeg).toBeCloseTo(30, 9);
      expect(diurnalPoint(37.5, -90, hour).altDeg).toBeCloseTo(-37.5, 9);
    }
  });

  it('기준 고도만 바꾸면 출몰은 그대로이고 기준 이상의 체류 시간만 줄어든다', () => {
    const p = diurnalProfile(0, 0, 30, 'day');
    expect(p.horizon.crossingDeg).toBeCloseTo(90);
    expect(p.aboveSeconds).toBe(43200);
    expect(p.belowSeconds).toBe(43200);
    expect(p.limit.crossingDeg).toBeCloseTo(60);
    expect(p.limit.seconds).toBeCloseTo(28800);
    const circumpolar = diurnalProfile(45, 60, 30, 'sidereal');
    expect(circumpolar.horizon.kind).toBe('above');
    expect(circumpolar.limit.kind).toBe('crosses');
    expect(circumpolar.aboveSeconds).toBe(PERIOD_SECONDS.sidereal);
    expect(circumpolar.belowSeconds).toBe(0);
  });

  it('극점 근방에서도 일정 고도와 짧은 고도 변화를 구분한다', () => {
    const nearPole = 89.999999;
    // φ = δ = h₀ 이면 cos H₀ = sin φ / (1 + sin φ) → 1/2.
    const p = altitudeWindow(nearPole, nearPole, nearPole, 'day');
    expect(p.crossingDeg).toBeCloseTo(60, 5);
    expect(p.seconds / 3600).toBeCloseTo(8, 6);
    expect(altitudeWindow(90 - 1e-11, 0).fraction).toBeCloseTo(0.5, 8);
  });

  it('천구의 출몰, 상·하중천과 고도 그래프의 구간 길이가 해석값과 일치한다', () => {
    for (const lat of [0, 37.5, 60, 90]) for (const dec of [-90, -52.5, -30, 0, 30, 37.5, 52.5, 90]) {
      for (const limit of [0, 15, 30, 45, 89.9, 90]) {
        const p = diurnalProfile(lat, dec, limit, 'sidereal');
        if (p.horizon.crossingDeg !== null) {
          expect(diurnalPoint(lat, dec, -p.horizon.crossingDeg).altDeg).toBeCloseTo(0, 9);
          expect(diurnalPoint(lat, dec, p.horizon.crossingDeg).altDeg).toBeCloseTo(0, 9);
          expect(diurnalPoint(lat, dec, p.horizon.crossingDeg).enu[0]).toBeLessThan(0);
          expect(diurnalPoint(lat, dec, -p.horizon.crossingDeg).enu[0]).toBeGreaterThan(0);
        }
        expect(diurnalPoint(lat, dec, 0).altDeg).toBeCloseTo(p.limit.maxAltDeg, 9);
        expect(diurnalPoint(lat, dec, 180).altDeg).toBeCloseTo(p.limit.minAltDeg, 9);
        let width = 0;
        for (const { points, above } of p.segments) {
          if (above) width += points.at(-1)!.hourDeg - points[0].hourDeg;
          expect(points.every(pt => above ? pt.altDeg >= limit - 1e-9 : pt.altDeg <= limit + 1e-9)).toBe(true);
        }
        expect(width / 360 * PERIOD_SECONDS.sidereal).toBeCloseTo(p.limit.seconds, 7);
      }
    }
  });

  it('그래프는 0.1° 간격으로 양 끝을 포함하고 변경한 주기와 기준을 적용한다', () => {
    const c = durationCurve(45, 15, 'day');
    expect(c).toHaveLength(1801);
    expect(c[0]).toEqual({ decDeg: -90, seconds: 0 });
    expect(c.at(-1)).toEqual({ decDeg: 90, seconds: 86400 });
    expect(c[1201]).toEqual({ decDeg: 30.1, seconds: altitudeWindow(45, 30.1, 15, 'day').seconds });
    expect(c.every(({ seconds }) => seconds >= 0 && seconds <= 86400)).toBe(true);
  });

  it('재생은 설정한 주기를 따르고 하중천을 지나면 음의 시간각으로 이어진다', () => {
    expect(advanceHourAngle(0, 3600, 'day')).toBe(15);
    expect(advanceHourAngle(175, 3600, 'day')).toBe(-170);
    expect(advanceHourAngle(12, PERIOD_SECONDS.sidereal, 'sidereal')).toBeCloseTo(12, 10);
    expect(advanceHourAngle(0, 3600, 'sidereal')).toBeGreaterThan(15);
  });

  it('그래프의 선택 위치를 역변환하고 천극·접점의 SVG를 검사한다', () => {
    for (const [lat, dec, limit] of [[37.5, 52.5, 0], [0, 90, 0], [90, 0, 0], [45, 45, 90], [90, 90, 90]]) {
      const profile = diurnalProfile(lat, dec, limit, 'sidereal');
      const duration = durationPlot(380, 240, lat, limit, 'sidereal', [0, 45, 90]);
      const altitude = altitudePlot(380, 220, profile, limit);
      expect(duration.fromX(duration.x(dec))).toBeCloseTo(dec, 9);
      expect(altitude.fromX(altitude.x(-116.3))).toBeCloseTo(-116.3, 9);
      expect(duration.svg + altitude.svg).not.toMatch(/Infinity|NaN|undefined/);
      expect(altitude.svg.includes('접점')).toBe(profile.horizon.touchDeg !== null);
    }
  });

  it('입력 범위를 검증한다', () => {
    for (const [lat, dec, limit] of [[-1, 0, 0], [91, 0, 0], [0, NaN, 0], [15, -91, 0], [0, 0, 91]]) {
      expect(() => altitudeWindow(lat, dec, limit)).toThrow(RangeError);
    }
  });
});
