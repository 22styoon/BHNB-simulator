import { Body, DefineStar, Equator, Horizon, Observer, SiderealTime } from 'astronomy-engine';
import { describe, expect, it } from 'vitest';
import { STARS } from '../src/engine/catalog';
import { RIM, SCREWS } from '../src/telescope3d/polar-scope';
import { ALIGNED, FIELD, kst, POLARIS, polarSky, tooBright } from '../src/telescope3d/polar-sky';

const SEOUL = { name: '서울', lat: 37.6, lon: 127 };
const NIGHT = kst('2027-01-05', 21 * 60);
const on = { alt: SEOUL.lat, az: 0 };
const D = Math.PI / 180;
const gap = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

describe('극축 망원경으로 본 하늘', () => {
  it('한국 표준시: 1440분을 넘기면 다음 날이다', () => {
    expect(NIGHT.toISOString()).toBe('2027-01-05T12:00:00.000Z');
    expect(kst('2027-01-05', 26 * 60 + 30).toISOString()).toBe('2027-01-05T17:30:00.000Z');
  });
  it('극축이 맞으면 하늘의 북극이 한가운데, 북극성은 제자리에 온다', () => {
    const s = polarSky(SEOUL, NIGHT, on);
    expect(gap(s.pole, { x: 0, y: 0 })).toBeLessThan(1e-9);
    expect(gap(s.polaris, s.target)).toBeLessThan(1e-9);
    expect(Math.hypot(s.polaris.x, s.polaris.y)).toBeCloseTo(s.radius, 3);
    expect(s.error).toBeLessThan(1e-5);
  });
  it('세차 운동을 넣은 북극성의 극거리: 2000년 0.74°, 2027년 0.62° 안팎', () => {
    expect(polarSky(SEOUL, kst('2000-01-01', 0), on).radius).toBeCloseTo(0.736, 2);
    expect(polarSky(SEOUL, NIGHT, on).radius).toBeCloseTo(0.62, 1);
  });
  it('북극성의 자리가 천문 계산 라이브러리의 고도, 방위와 같다 (뒤집힌 상)', () => {
    const star = STARS.find((s) => s.hip === POLARIS)!;
    DefineStar(Body.Star1, star.ra / 15, star.dec, 1000);
    const here = new Observer(SEOUL.lat, SEOUL.lon, 0);
    for (let h = 18; h <= 30; h += 2) {
      const t = kst('2027-01-05', h * 60);
      const eq = Equator(Body.Star1, t, here, true, false); // 광행차는 별 목록과 같이 넣지 않는다
      const hor = Horizon(t, here, eq.ra, eq.dec);
      const s = polarSky(SEOUL, t, on);
      const az = hor.azimuth > 180 ? hor.azimuth - 360 : hor.azimuth;
      // 북극성이 북극보다 높으면 뒤집힌 시야에서는 아래(+y)에, 동쪽이면 왼쪽(-x)에 온다
      expect(Math.abs(s.polaris.y - (hor.altitude - SEOUL.lat))).toBeLessThan(0.01);
      expect(Math.abs(s.polaris.x + az * Math.cos(SEOUL.lat * D))).toBeLessThan(0.01);
    }
  });
  it('극축을 올리면 별이 시야에서 올라가고, 동쪽으로 돌리면 오른쪽으로 간다', () => {
    const a = polarSky(SEOUL, NIGHT, on);
    const up = polarSky(SEOUL, NIGHT, { alt: SEOUL.lat + 0.5, az: 0 });
    expect(up.polaris.y - a.polaris.y).toBeCloseTo(-0.5, 2); // 화면의 y는 아래가 +
    expect(up.polaris.x).toBeCloseTo(a.polaris.x, 2);
    const east = polarSky(SEOUL, NIGHT, { alt: SEOUL.lat, az: 0.5 });
    expect(Math.abs(east.polaris.x - a.polaris.x - 0.5 * Math.cos(SEOUL.lat * D))).toBeLessThan(0.02);
    expect(east.error).toBeCloseTo(0.5 * Math.cos(SEOUL.lat * D), 2);
  });
  it('북극성은 북극 둘레를 시계 반대 방향으로, 6항성시에 90도 돈다', () => {
    const angle = (t: Date) => {
      const { target } = polarSky(SEOUL, t, on);
      return Math.atan2(-target.y, target.x) / D; // 화면의 위를 +로
    };
    const later = new Date(NIGHT.getTime() + (6 * 3600_000 * 23.9344696) / 24);
    expect(SiderealTime(later) - SiderealTime(NIGHT) + (SiderealTime(later) < SiderealTime(NIGHT) ? 24 : 0)).toBeCloseTo(6, 3);
    expect((((angle(later) - angle(NIGHT)) % 360) + 360) % 360).toBeCloseTo(90, 1);
  });
  it('북극성이 작은 동그라미 안에 있는 것과 극축이 맞은 것은 같은 말이다', () => {
    for (const site of [SEOUL, { name: '제주', lat: 33.5, lon: 126.5 }]) {
      for (let k = 0; k < 24; k++) {
        for (const r of [ALIGNED * 0.97, ALIGNED * 1.03]) {
          const alt = site.lat + r * Math.sin(k * 15 * D);
          const az = (r * Math.cos(k * 15 * D)) / Math.cos(alt * D);
          const s = polarSky(site, kst('2027-01-05', 1080 + 30 * k), { alt, az });
          expect(gap(s.polaris, s.target) < ALIGNED).toBe(s.error < ALIGNED);
        }
      }
    }
  });
  it('단추의 화살표는 그 단추를 눌렀을 때 별이 움직이는 쪽이다', () => {
    const arrows: Record<string, [number, number]> = { '▲': [0, -1], '▼': [0, 1], '◀': [-1, 0], '▶': [1, 0] };
    const a = polarSky(SEOUL, NIGHT, on).polaris;
    for (const { text, label, alt, az } of SCREWS) {
      const b = polarSky(SEOUL, NIGHT, { alt: SEOUL.lat + alt, az }).polaris;
      const [x, y] = arrows[[...text].find((c) => arrows[c])!];
      expect((b.x - a.x) * x + (b.y - a.y) * y, text).toBeGreaterThan(0.7);
      expect(label).toContain(alt > 0 ? '위로' : alt < 0 ? '아래로' : az > 0 ? '동쪽' : '서쪽');
    }
  });
  it('시야 둘레에 적은 방향이 맞다: 극축이 북극보다 낮으면 북극은 천정 쪽에, 서쪽으로 치우치면 북극은 동쪽에 보인다', () => {
    const side = (text: string) => RIM.find((r) => r.text === text)!;
    const toward = (p: { x: number; y: number }, text: string) => p.x * side(text).x + p.y * side(text).y;
    expect(toward(polarSky(SEOUL, NIGHT, { alt: SEOUL.lat - 1, az: 0 }).pole, '천정 쪽')).toBeCloseTo(1, 2);
    expect(toward(polarSky(SEOUL, NIGHT, { alt: SEOUL.lat + 1, az: 0 }).pole, '지평선 쪽')).toBeCloseTo(1, 2);
    expect(toward(polarSky(SEOUL, NIGHT, { alt: SEOUL.lat, az: -1 }).pole, '동')).toBeGreaterThan(0.7);
    expect(toward(polarSky(SEOUL, NIGHT, { alt: SEOUL.lat, az: 1 }).pole, '서')).toBeGreaterThan(0.7);
  });
  it('하늘이 밝은 시각을 가려낸다: 겨울밤 9시는 어둡고, 여름 저녁 6시는 해가 떠 있다', () => {
    expect(tooBright(SEOUL, NIGHT)).toBe(false);
    expect(tooBright(SEOUL, kst('2027-06-21', 18 * 60))).toBe(true);
    expect(tooBright(SEOUL, kst('2027-06-21', 30 * 60))).toBe(true);
    expect(tooBright(SEOUL, kst('2027-06-21', 21 * 60 + 30))).toBe(false);
  });
  it('시야에는 북극성 말고 다른 별도 있고, 크게 어긋나면 북극성이 시야를 벗어난다', () => {
    const s = polarSky(SEOUL, NIGHT, on);
    expect(s.stars.length).toBeGreaterThan(3);
    expect(Math.min(...s.stars.map((d) => d.mag))).toBe(s.stars.find((d) => d.hip === POLARIS)!.mag);
    const far = polarSky(SEOUL, NIGHT, { alt: 50, az: 5 });
    expect(Math.hypot(far.polaris.x, far.polaris.y)).toBeGreaterThan(FIELD);
    expect(far.stars.some((d) => d.hip === POLARIS)).toBe(false);
  });
});
