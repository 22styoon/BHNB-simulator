import { describe, expect, it } from 'vitest';
import { MEAN_SOLAR_DAY_S, SIDEREAL_DAY_S } from '../src/engine/constants';
import { SIDEREAL_DAY_MS } from '../src/engine/clock';
import { PERIOD_SECONDS } from '../src/engine/duration';
import {
  EARTH_MODEL, VIRTUAL_MODEL, dailyStarDrift, dayEvents, dayPeriods, dayState, fmtDuration,
} from '../src/engine/day-periods';
import vectors from './vectors/time-mount.json';

const V = vectors.time01;
const tolS = V.tolerance.seconds;
const tolD = V.tolerance.degrees;

describe('TIME-01 공통 상수', () => {
  it('항성일 상수를 한 곳에서 계산하고 시계·체류 시간이 같은 값을 쓴다', () => {
    expect(Math.abs(SIDEREAL_DAY_S - V.earth.siderealDaySeconds)).toBeLessThan(tolS);
    expect(SIDEREAL_DAY_MS).toBe(SIDEREAL_DAY_S * 1000);
    expect(PERIOD_SECONDS.sidereal).toBe(SIDEREAL_DAY_S);
    expect(PERIOD_SECONDS.day).toBe(MEAN_SOLAR_DAY_S);
  });
});

describe('TIME-01 실제 지구 평균 모형', () => {
  const p = dayPeriods(EARTH_MODEL);
  const [start, sid, sol] = dayEvents(p);

  it('항성일과 차이', () => {
    expect(Math.abs(p.siderealDaySeconds - V.earth.siderealDaySeconds)).toBeLessThan(tolS);
    expect(Math.abs(p.differenceSeconds - V.earth.differenceSeconds)).toBeLessThan(tolS);
    expect(fmtDuration(p.siderealDaySeconds)).toBe('23시간 56분 4초');
    expect(fmtDuration(p.differenceSeconds)).toBe('3분 56초');
  });

  it('한 항성일: 자전 360°, 자오선은 먼 별과 일치하고 태양과는 약 1° 어긋남', () => {
    const s = sid.state;
    expect(Math.abs(s.spinDeg - V.earth.atSiderealDay.spinDeg)).toBeLessThan(tolD);
    expect(Math.abs(s.orbitDeg - V.earth.atSiderealDay.orbitDeg)).toBeLessThan(tolD);
    expect(Math.abs(s.solarDeg - V.earth.atSiderealDay.solarDeg)).toBeLessThan(tolD);
    expect(s.meridianDir).toBe(s.starDir);
    expect(s.toStarDeg).toBe(0);
    expect(Math.abs(s.toNoonDeg - V.earth.atSiderealDay.orbitDeg)).toBeLessThan(tolD);
    expect(s.meridianDir).not.toBeCloseTo(s.sunDir, 2);
  });

  it('한 태양일: 자전 약 360.9856°, 자오선은 태양과 일치', () => {
    const s = sol.state;
    expect(Math.abs(s.spinDeg - V.earth.atSolarDay.spinDeg)).toBeLessThan(tolD);
    expect(Math.abs(s.orbitDeg - V.earth.atSolarDay.orbitDeg)).toBeLessThan(tolD);
    expect(Math.abs(s.solarDeg - V.earth.atSolarDay.solarDeg)).toBeLessThan(tolD);
    expect(s.toNoonDeg).toBe(0);
    expect(Math.abs(s.meridianDir - s.sunDir)).toBeLessThan(1e-9);
  });

  it('시작: 자오선, 먼 별, 태양이 같은 방향', () => {
    expect(start.state.meridianDir).toBe(0);
    expect(start.state.sunDir).toBe(0);
    expect(start.state.toNoonDeg).toBe(0);
  });

  it('상태는 경과 시간만으로 정해진다 (슬라이더 왕복·재생 반복에도 어긋나지 않음)', () => {
    const direct = dayState(50_000, p);
    let t = 0;
    for (let i = 0; i < 1000; i++) t += 50; // 재생 프레임처럼 조금씩
    for (let i = 0; i < 300; i++) t += i % 2 ? 1234.5 : -1234.5; // 앞뒤로 흔들기
    expect(dayState(t, p)).toEqual(direct);
    // 누적 회전과 0~360 방향을 따로 유지
    const two = dayState(2.5 * p.siderealDaySeconds, p);
    expect(two.spinDeg).toBeCloseTo(900, 9);
    expect(two.meridianDir).toBeCloseTo(180, 9);
  });

  it('같은 평균 태양시각에 별은 날마다 약 0.9856° 더 돌아가 있고 약 3분 56초 일찍 남중한다', () => {
    const d1 = dailyStarDrift(1, p);
    expect(d1.hourAngleDeg).toBeCloseTo(V.earth.atSolarDay.spinDeg - 360, 4);
    expect(fmtDuration(dailyStarDrift(7, p).transitEarlierSeconds)).toBe('27분 31초');
  });
});

describe('TIME-01 가상 행성 (공전 30일)', () => {
  const p = dayPeriods(VIRTUAL_MODEL);
  it('T = 86400×30/31 s, 태양일 끝 공전각 12°', () => {
    expect(Math.abs(p.siderealDaySeconds - 86400 * 30 / 31)).toBeLessThan(1e-6);
    expect(Math.abs(p.siderealDaySeconds - V.virtual.siderealDaySeconds)).toBeLessThan(tolS);
    const sol = dayEvents(p)[2].state;
    expect(Math.abs(sol.orbitDeg - V.virtual.orbitDegAtSolarDay)).toBeLessThan(tolD);
    expect(sol.toNoonDeg).toBe(0);
  });
  it('태양일은 그대로 24시간 (공전 주기만 바꾸고 항성일을 다시 계산)', () => {
    expect(p.solarDaySeconds).toBe(86400);
  });
  it('잘못된 모형은 거부', () => {
    expect(() => dayPeriods({ solarDaySeconds: 0, orbitPeriodSeconds: 1 })).toThrow();
    expect(() => dayPeriods({ solarDaySeconds: 86400, orbitPeriodSeconds: Infinity })).toThrow();
  });
});

describe('시간 글자', () => {
  it('반올림한 뒤 나눈다', () => {
    expect(fmtDuration(59.9999)).toBe('1분 0초');
    expect(fmtDuration(3599.6)).toBe('1시간 0분 0초');
    expect(fmtDuration(235.909461, 2)).toBe('3분 55.91초');
    expect(fmtDuration(-30)).toBe('−30초');
  });
});
