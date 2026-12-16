import { describe, it, expect } from 'vitest';
import * as Astronomy from 'astronomy-engine';
import {
  brightLimbPA, jupiterMoons, moonOrientation, oblateDisk, polePA, positionAngle, saturnRings,
  type MoonOrientation,
} from '../src/engine/planet-detail';
import { MOON_FEATURES, moonFeatureOffset, type MoonFeature } from '../src/engine/moon-map';
import { tangentPlane } from '../src/engine/observation';
import { add, dot, norm, scale, sub, unit, type Vec3 } from '../src/engine/coords';

const DAY = 86400000;
// Meeus 예제는 역학시(TD) 0시. 1992년 ΔT ≈ 59초를 빼서 UTC로 바꾼다
const TD1992 = (m: number, d: number) => Date.UTC(1992, m - 1, d) - 59000;
const angDiff = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
const vec = (v: { x: number; y: number; z: number }): Vec3 => [v.x, v.y, v.z];

describe('목성의 갈릴레이 위성', () => {
  const t0 = Date.UTC(2027, 1, 10, 12); // 2027년 2월(목성 충 무렵)

  it('광행시를 고려한 astronomy-engine 위치를 §3 접평면 규약(tangentPlane)으로 투영한다', () => {
    const moons = jupiterMoons(t0);
    expect(moons.map((m) => m.id)).toEqual(['io', 'europa', 'ganymede', 'callisto']);
    expect(moons.map((m) => m.ko)).toEqual(['이오', '유로파', '가니메데', '칼리스토']);
    // 독립 계산: 빛이 목성을 떠난 시각의 위성 위치 + 목성의 겉보기 위치
    const back = Astronomy.BackdatePosition(new Date(t0), Astronomy.Body.Earth, Astronomy.Body.Jupiter, false);
    const J = vec(Astronomy.GeoVector(Astronomy.Body.Jupiter, new Date(t0), false));
    expect(norm(J)).toBeCloseTo(norm(vec(back)), 9);
    expect((t0 - back.t.date.getTime()) / 60000).toBeGreaterThan(30); // 광행시 30분 이상
    const info = Astronomy.JupiterMoons(back.t);
    const project = tangentPlane(unit(J));
    for (const m of moons) {
      const p = project(unit(add(J, vec(info[m.id]))))!;
      expect(m.x).toBeCloseTo(p.x, 3);
      expect(m.y).toBeCloseTo(p.y, 3);
    }
    // 광행시를 무시하면 이오 위치가 눈에 띄게(0.5″ 이상) 달라진다
    const naive = Astronomy.JupiterMoons(new Date(t0)).io;
    const q = project(unit(add(J, vec(naive))))!;
    expect(Math.hypot(q.x - moons[0].x, q.y - moons[0].y)).toBeGreaterThan(0.5);
  });

  it('이오의 위치는 약 1.769일 주기로 되풀이된다', () => {
    // 서→동 방향으로 목성 중심선을 지나는 시각(x 부호 변화)을 찾아 간격을 잰다
    const crossings: number[] = [];
    let prev = jupiterMoons(t0)[0].x;
    const step = 10 * 60000;
    for (let t = t0 + step; t < t0 + 11 * DAY; t += step) {
      const x = jupiterMoons(t)[0].x;
      if (prev > 0 && x <= 0) crossings.push(t - step * x / (x - prev));
      prev = x;
    }
    expect(crossings.length).toBeGreaterThanOrEqual(5);
    const period = (crossings[crossings.length - 1] - crossings[0]) / (crossings.length - 1) / DAY;
    expect(period).toBeGreaterThan(1.764);
    expect(period).toBeLessThan(1.774);
  });

  it('칼리스토의 최대 이각은 목성 반지름의 약 26배다', () => {
    let maxRatio = 0;
    for (let t = t0; t < t0 + 17 * DAY; t += 2 * 3600000) {
      const c = jupiterMoons(t)[3];
      const a = oblateDisk('Jupiter', t).equatorialArcsec;
      maxRatio = Math.max(maxRatio, Math.hypot(c.x, c.y) / a);
    }
    // 궤도 긴반지름 1 882 700 km / 71 492 km ≈ 26.3
    expect(maxRatio).toBeGreaterThan(25.5);
    expect(maxRatio).toBeLessThan(27.0);
  });

  it('가려짐과 통과는 동시에 일어나지 않고, 이오는 며칠 안에 둘 다 겪는다', () => {
    let behind = 0, transit = 0;
    for (let t = t0; t < t0 + 4 * DAY; t += 5 * 60000) {
      for (const m of jupiterMoons(t)) {
        expect(m.behind && m.transit).toBe(false);
        if (m.behind || m.transit) {
          const disk = oblateDisk('Jupiter', t);
          expect(Math.hypot(m.x, m.y)).toBeLessThan(disk.equatorialArcsec * 1.001);
        }
        if (m.id === 'io') { behind += +m.behind; transit += +m.transit; }
      }
    }
    expect(behind).toBeGreaterThan(0);
    expect(transit).toBeGreaterThan(0);
  });

  it('충 무렵에는 그림자에 들어간 위성이 목성 원반 바로 곁에 있다(위성식)', () => {
    let eclipsed = 0;
    for (let t = t0; t < t0 + 4 * DAY; t += 10 * 60000) {
      const disk = oblateDisk('Jupiter', t).equatorialArcsec;
      for (const m of jupiterMoons(t)) {
        if (!m.eclipsed || m.id !== 'io') continue;
        eclipsed++;
        expect(Math.hypot(m.x, m.y)).toBeLessThan(disk * 1.6);
      }
    }
    expect(eclipsed).toBeGreaterThan(0);
  });

  it('등급은 가니메데가 가장 밝고 칼리스토가 가장 어둡다(4.5~6등급)', () => {
    const moons = jupiterMoons(t0);
    for (const m of moons) {
      expect(m.mag).toBeGreaterThan(4.3);
      expect(m.mag).toBeLessThan(6.3);
    }
    const byId = Object.fromEntries(moons.map((m) => [m.id, m.mag]));
    expect(byId.ganymede).toBeLessThan(byId.io);
    expect(byId.callisto).toBeGreaterThan(byId.europa);
    // 합 무렵(멀 때)은 충 무렵보다 어둡다
    const far = jupiterMoons(Date.UTC(2027, 7, 20))[2].mag;
    expect(far).toBeGreaterThan(byId.ganymede + 0.5);
  });
});

describe('토성 고리', () => {
  it('2027년 1월 기울기는 약 6~7°, 2032년 초는 약 26°', () => {
    const jan2027 = saturnRings(Date.UTC(2027, 0, 15));
    expect(jan2027.tiltDeg).toBeGreaterThan(6);
    expect(jan2027.tiltDeg).toBeLessThan(7.5);
    const y2032 = saturnRings(Date.UTC(2032, 0, 15));
    expect(Math.abs(y2032.tiltDeg)).toBeGreaterThan(25.5);
    expect(Math.abs(y2032.tiltDeg)).toBeLessThan(27.5);
  });

  it('ring_tilt 부호 = −(토성 북극 기준 지구의 위도): 양수면 남쪽 면이 보인다', () => {
    for (const t of [Date.UTC(2017, 9, 16), Date.UTC(2024, 5, 1), Date.UTC(2027, 0, 15), Date.UTC(2032, 0, 15)]) {
      const { tiltDeg, polePA: pa, nearSidePA } = saturnRings(t);
      const north = vec(Astronomy.RotationAxis(Astronomy.Body.Saturn, new Date(t)).north);
      const g = unit(vec(Astronomy.GeoVector(Astronomy.Body.Saturn, new Date(t), false)));
      const earthLat = Math.asin(-dot(north, g)) * 180 / Math.PI;
      expect(tiltDeg).toBeCloseTo(-earthLat, 0);
      expect(angDiff(nearSidePA, tiltDeg > 0 ? pa : pa + 180)).toBeLessThan(1e-9);
      // 앞쪽 절반이 지구에 더 가깝다: nearSidePA 쪽 고리 점의 시선 성분이 음수(지구 쪽)
      const nearDir = sub(north, scale(g, dot(north, g))); // 하늘면에 투영한 북극 방향
      const toward = tiltDeg > 0 ? unit(nearDir) : scale(unit(nearDir), -1);
      // 고리면 위에서 toward 쪽으로 가장 치우친 점: 하늘면 성분을 고리면에 맞게 시선 방향으로 기울임
      const ringPoint = unit(sub(toward, scale(north, dot(toward, north))));
      expect(dot(ringPoint, g)).toBeLessThan(0);
    }
    // 2017년 10월은 북쪽 면이 가장 크게 열린 때(B ≈ +27°)
    expect(saturnRings(Date.UTC(2017, 9, 16)).tiltDeg).toBeLessThan(-26);
  });

  it('Meeus 예제 45.a(1992-12-16 0h TD): B = +16.442°, P = 6.741°', () => {
    const r = saturnRings(TD1992(12, 16));
    expect(r.tiltDeg).toBeCloseTo(-16.442, 1);
    expect(angDiff(r.polePA, 6.741)).toBeLessThan(0.2);
  });
});

describe('자전축과 밝은 쪽 방향', () => {
  it('Meeus 예제 48.a(1992-04-12 0h TD): 달의 밝은 가장자리 χ ≈ 285.0°, k = 0.6786', () => {
    expect(angDiff(brightLimbPA('Moon', TD1992(4, 12)), 285.0)).toBeLessThan(1);
    expect(moonOrientation(TD1992(4, 12)).phaseFraction).toBeCloseTo(0.6786, 3);
  });

  it('Meeus 예제 53.a(같은 시각): 칭동 l = −1.206°, b = +4.194°, P = 15.08°', () => {
    const o = moonOrientation(TD1992(4, 12));
    expect(Math.abs(o.libLon + 1.206)).toBeLessThan(0.1);
    expect(Math.abs(o.libLat - 4.194)).toBeLessThan(0.05);
    expect(angDiff(o.polePA, 15.08)).toBeLessThan(0.15);
  });

  it('Meeus 예제 42.a·43.a: 화성 P = 347.64°(1992-11-09), 목성 P = 24.80°(1992-12-16)', () => {
    expect(angDiff(polePA('Mars', TD1992(11, 9)), 347.64)).toBeLessThan(0.2);
    expect(angDiff(polePA('Jupiter', TD1992(12, 16)), 24.80)).toBeLessThan(0.2);
  });

  it('초승달은 서쪽(x > 0)이, 그믐달은 동쪽이 밝다', () => {
    const newMoon = Astronomy.SearchMoonPhase(0, new Date(Date.UTC(2027, 0, 1)), 40)!.date.getTime();
    const waxing = brightLimbPA('Moon', newMoon + 3 * DAY);
    const waning = brightLimbPA('Moon', newMoon - 3 * DAY);
    expect(-Math.sin(waxing * Math.PI / 180)).toBeGreaterThan(0.7);
    expect(-Math.sin(waning * Math.PI / 180)).toBeLessThan(-0.7);
  });

  it('positionAngle은 북쪽 0°, 동쪽 90°', () => {
    const c: Vec3 = [1, 0, 0];
    expect(positionAngle(c, [0, 0, 1])).toBeCloseTo(0, 9);
    expect(positionAngle(c, [0, 1, 0])).toBeCloseTo(90, 9);
    expect(positionAngle(c, [0, -1, 0])).toBeCloseTo(270, 9);
  });

  it('목성 원반은 극 방향으로 약 6.5% 짧다', () => {
    const d = oblateDisk('Jupiter', Date.UTC(2027, 1, 10));
    expect(d.polarArcsec / d.equatorialArcsec).toBeGreaterThan(0.93);
    expect(d.polarArcsec / d.equatorialArcsec).toBeLessThan(0.94);
    expect(d.equatorialArcsec).toBeGreaterThan(21); // 충 무렵 시지름 약 44″
  });
});

describe('달의 단순화한 지도', () => {
  const standard: MoonOrientation = { libLon: 0, libLat: 0, polePA: 0, brightLimbPA: 270, phaseFraction: 1 };
  const byId = new Map(MOON_FEATURES.map((f) => [f.id, f]));

  it('바다 10개 이상, 크레이터 6~8개, 좌표 범위가 올바르다', () => {
    expect(MOON_FEATURES.filter((f) => f.kind === 'mare').length).toBeGreaterThanOrEqual(10);
    const craters = MOON_FEATURES.filter((f) => f.kind === 'crater').length;
    expect(craters).toBeGreaterThanOrEqual(6);
    expect(craters).toBeLessThanOrEqual(8);
    expect(new Set(MOON_FEATURES.map((f) => f.id)).size).toBe(MOON_FEATURES.length);
    for (const f of MOON_FEATURES) {
      expect(Math.abs(f.lat)).toBeLessThanOrEqual(90);
      expect(Math.abs(f.lon)).toBeLessThanOrEqual(180);
      expect(f.diameterKm).toBeGreaterThan(0);
      expect(f.ko).not.toBe('');
      // 모두 앞면(지구 쪽) 지형
      expect(moonFeatureOffset(f, standard).visible).toBe(true);
    }
  });

  it('지구 직하점은 원반 중심, 가장자리 지형은 바깥 방향으로 줄어든다', () => {
    const o: MoonOrientation = { ...standard, libLon: 5, libLat: -4, polePA: 20 };
    const center: MoonFeature = { id: 't', ko: '시험', en: 'test', kind: 'crater', lat: -4, lon: 5, diameterKm: 100 };
    const c = moonFeatureOffset(center, o);
    expect(Math.hypot(c.x, c.y)).toBeLessThan(1e-12);
    expect(c.ry).toBeCloseTo(c.rx, 12);
    const crisium = moonFeatureOffset(byId.get('crisium')!, standard);
    expect(crisium.ry).toBeLessThan(crisium.rx * 0.7);
    expect(Math.hypot(crisium.x, crisium.y)).toBeLessThan(1);
    // ry 축(angle + 90°)이 원반 중심 → 지형 방향과 나란하다
    const ryDir = crisium.angle + Math.PI / 2;
    expect(Math.abs(Math.cos(ryDir) * crisium.y - Math.sin(ryDir) * crisium.x)).toBeLessThan(1e-9);
  });

  it('뒷면 지형은 보이지 않는다', () => {
    const far: MoonFeature = { id: 'far', ko: '뒷면 시험점', en: 'test', kind: 'crater', lat: 10, lon: 175, diameterKm: 50 };
    for (let t = Date.UTC(2027, 0, 1); t < Date.UTC(2027, 1, 1); t += DAY) {
      expect(moonFeatureOffset(far, moonOrientation(t)).visible).toBe(false);
    }
  });

  it('위기의 바다(월면 동쪽)는 하늘의 서쪽(x > 0), 그리말디·폭풍의 대양은 동쪽, 티코는 남쪽(y > 0)', () => {
    for (let t = Date.UTC(2027, 0, 1); t < Date.UTC(2027, 1, 1); t += DAY / 2) {
      const o = moonOrientation(t);
      expect(moonFeatureOffset(byId.get('crisium')!, o).x).toBeGreaterThan(0.4);
      expect(moonFeatureOffset(byId.get('grimaldi')!, o).x).toBeLessThan(-0.5);
      expect(moonFeatureOffset(byId.get('procellarum')!, o).x).toBeLessThan(-0.4);
      expect(moonFeatureOffset(byId.get('tycho')!, o).y).toBeGreaterThan(0.4);
      expect(moonFeatureOffset(byId.get('plato')!, o).y).toBeLessThan(-0.5);
    }
  });

  it('칭동: 동쪽 칭동(libLon > 0)이면 위기의 바다가 원반 중심 쪽으로 들어온다', () => {
    const east = moonFeatureOffset(byId.get('crisium')!, { ...standard, libLon: 7 });
    const west = moonFeatureOffset(byId.get('crisium')!, { ...standard, libLon: -7 });
    expect(Math.hypot(east.x, east.y)).toBeLessThan(Math.hypot(west.x, west.y));
    expect(east.ry).toBeGreaterThan(west.ry);
    // 북쪽 칭동이면 플라톤이 중심 쪽으로
    const north = moonFeatureOffset(byId.get('plato')!, { ...standard, libLat: 6 });
    const south = moonFeatureOffset(byId.get('plato')!, { ...standard, libLat: -6 });
    expect(Math.abs(north.y)).toBeLessThan(Math.abs(south.y));
  });

  it('북극 위치각만큼 돌아간다: polePA = 90°면 월면 북쪽이 하늘의 동쪽(왼쪽)', () => {
    const plato = moonFeatureOffset(byId.get('plato')!, { ...standard, polePA: 90 });
    expect(plato.x).toBeLessThan(-0.5);
    expect(Math.abs(plato.y)).toBeLessThan(0.3);
  });

  it('초승달 무렵에는 위기의 바다가 밝고 그리말디는 어둡다', () => {
    const newMoon = Astronomy.SearchMoonPhase(0, new Date(Date.UTC(2027, 0, 1)), 40)!.date.getTime();
    const o = moonOrientation(newMoon + 4 * DAY);
    expect(o.phaseFraction).toBeLessThan(0.3);
    expect(moonFeatureOffset(byId.get('crisium')!, o).lit).toBe(true);
    expect(moonFeatureOffset(byId.get('grimaldi')!, o).lit).toBe(false);
    // 보름달이면 앞면 지형이 모두 밝다
    for (const f of MOON_FEATURES) expect(moonFeatureOffset(f, standard).lit).toBe(true);
  });
});

