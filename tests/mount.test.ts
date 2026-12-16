import { describe, expect, it } from 'vitest';
import { SIDEREAL_DAY_S } from '../src/engine/constants';
import { cross, dot, eqToHorVec, wrap180, type Vec3 } from '../src/engine/coords';
import {
  ALTAZ_ZENITH_LIMIT_DEG, arcLengthPx, cameraBasis, chordPx, exposureTimes, frameAt, integrateExposure, intervalStatus, maxRotationRate,
  mountAxes, mountState, parallacticAngle, projectDir, projectStars, rotationSince, skyAxesOnSensor, starEqVec, unwrapPsi,
  type FieldStar, type MountParams, type Sensor,
} from '../src/engine/mount';
import field from '../src/data/mount-starfield.json';
import vectors from './vectors/time-mount.json';

const V = vectors.mount01;
const tolDeg = V.tolerance.degrees;
const stars = field.stars as FieldStar[];
const sensor: Sensor = { width: 480, height: 320, fovDeg: 2 };
/** 시간각 [°]이 되는 경과 시간 [s] */
const tAt = (p: MountParams, haDeg: number) => ((haDeg - p.h0Deg) / 360) * SIDEREAL_DAY_S;

/** 제품 코드와 따로 만든 경위대 카메라: 센서 위쪽 = 천정 방향의 접평면 투영 */
function independentAltAz(s: Vec3): { up: Vec3; right: Vec3 } {
  const zs = s[2];
  const raw: Vec3 = [-zs * s[0], -zs * s[1], 1 - zs * s[2]];
  const l = Math.hypot(...raw);
  const up: Vec3 = [raw[0] / l, raw[1] / l, raw[2] / l];
  return { up, right: cross(s, up) };
}
function independentProject(d: Vec3, s: Vec3, up: Vec3, right: Vec3): [number, number] {
  const k = sensor.width / 2 / Math.tan((sensor.fovDeg / 2) * Math.PI / 180);
  const w = dot(d, s);
  return [sensor.width / 2 + (dot(d, right) / w) * k, sensor.height / 2 - (dot(d, up) / w) * k];
}

describe('MOUNT-01 시차각', () => {
  it('M01 위도 37.5°, 적위 20°, 시간각 −45°·0°·+45°', () => {
    for (const c of V.M01) expect(Math.abs(parallacticAngle(c.latDeg, c.decDeg, c.haDeg)! - c.qDeg)).toBeLessThan(tolDeg);
  });

  it('기준축으로 잰 ψ가 지시서 식의 q와 같다 (독립 계산, atan2 부호·단위 확인)', () => {
    let checked = 0;
    for (const lat of [-60, -20, 0, 10, 37.5, 52, 75]) {
      for (const dec of [-70, -30, 0, 20, 45, 80]) {
        for (const ha of [-150, -90, -45, -10, 10, 45, 90, 150]) {
          const m = mountState({ latDeg: lat, decDeg: dec, h0Deg: ha }, 0);
          if (m.q === null || m.psi === null) continue;
          expect(Math.abs(wrap180(m.psi - m.q))).toBeLessThan(1e-9);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(300);
  });

  it('M03 −45°에서 +45°까지 연속 변화 약 +111.748960°', () => {
    const p = { latDeg: V.M03.latDeg, decDeg: V.M03.decDeg, h0Deg: V.M03.fromHaDeg };
    const r = rotationSince(p, 0, tAt(p, V.M03.toHaDeg));
    expect(r.ok).toBe(true);
    if (r.ok) expect(Math.abs(r.deltaDeg - V.M03.deltaQDeg)).toBeLessThan(tolDeg);
  });

  it('M03 화면 부호: 경위대 센서에서 하늘의 북쪽 화살표가 시계 방향으로 111.75° 돈다 (독립 3차원 투영과 일치)', () => {
    const p = { latDeg: 37.5, decDeg: 20, h0Deg: -45 };
    const t1 = tAt(p, 45);
    const m0 = mountState(p, 0), m1 = mountState(p, t1);
    const rot = rotationSince(p, 0, t1);
    if (!rot.ok) throw new Error('rotation');
    const f0 = cameraBasis('altaz', m0, m0.psi!, 0, false);
    const f1 = cameraBasis('altaz', m1, m0.psi!, rot.deltaDeg, false);
    // 제품 기준축 = 독립 기준축
    for (const [m, f] of [[m0, f0], [m1, f1]] as const) {
      const ind = independentAltAz(m.s);
      for (let i = 0; i < 3; i++) {
        expect(f.up[i]).toBeCloseTo(ind.up[i], 9);
        expect(f.right[i]).toBeCloseTo(ind.right[i], 9);
      }
    }
    // 화면 각도(y 아래로 +)로 atan2가 커지면 눈으로는 시계 방향
    const ang = (v: [number, number]) => Math.atan2(v[1], v[0]) * 180 / Math.PI;
    const turn = wrap180(ang(skyAxesOnSensor(f1, m1).north) - ang(skyAxesOnSensor(f0, m0).north));
    expect(turn).toBeCloseTo(111.74896, 4);
    // 별 하나를 독립 투영으로도 확인
    const vR1 = starEqVec(p.decDeg, stars[1]);
    for (const [m, f] of [[m0, f0], [m1, f1]] as const) {
      const ind = independentAltAz(m.s);
      const d = eqToHorVec(vR1, m.haDeg, p.latDeg);
      const a = projectDir(d, f, sensor)!, b = independentProject(d, m.s, ind.up, ind.right);
      expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(1e-6);
    }
  });

  it('M04 북극 (위도 90°, 적위 40°): 시차각과 시야 회전 ≈ 0', () => {
    const p = { latDeg: 90, decDeg: 40, h0Deg: -90 };
    for (const ha of [-90, -30, 0, 60, 170]) expect(Math.abs(parallacticAngle(90, 40, ha)!)).toBeLessThan(1e-9);
    const r = rotationSince(p, 0, 6 * 3600);
    expect(r.ok && Math.abs(r.deltaDeg)).toBeLessThan(1e-9);
  });

  it('M05 천정 통과 (위도 = 적위 = 37.5°, H = 0°): q 미정, 경위대 한계, 적도의는 계속 유효', () => {
    const m = mountState({ latDeg: 37.5, decDeg: 37.5, h0Deg: 0 }, 0);
    expect(m.q).toBeNull();
    expect(m.zt).toBeNull();
    expect(m.psi).toBeNull();
    const p = { latDeg: 37.5, decDeg: 37.5, h0Deg: -15 };
    const st = intervalStatus(p, 0, 2 * 3600);
    expect(st.passesTransit).toBe(true);
    expect(st.altazLimited).toBe(true);
    expect(st.belowHorizon).toBe(false);
    const r = rotationSince(p, 0, 2 * 3600);
    expect(r).toEqual({ ok: false, reason: 'altaz-limit' });
    // 적도의 카메라는 정의된다
    const f = cameraBasis('eq', m, 0, 0, false);
    expect(f.up.every(Number.isFinite)).toBe(true);
  });

  it('M05 근처: 천정 한계 바로 밖을 지나면 유효하고 180°에 가까운 빠른 회전', () => {
    const p = { latDeg: 37.5, decDeg: 37.5 - 2 * ALTAZ_ZENITH_LIMIT_DEG, h0Deg: -5 };
    const r = rotationSince(p, 0, tAt(p, 5));
    expect(r.ok).toBe(true);
    if (r.ok) expect(Math.abs(r.deltaDeg)).toBeGreaterThan(150);
  });

  it('M06 지평선 아래이거나 노출 중 지평선을 지나면 관측 불가', () => {
    const p = { latDeg: 37.5, decDeg: -30, h0Deg: -70 }; // 뜨기 전 (뜨는 시간각 약 −63.7°)
    expect(mountState(p, 0).altDeg).toBeLessThan(0);
    expect(intervalStatus(p, 0, 600).belowHorizon).toBe(true);
    // 고도 0을 지나는 구간
    const rise = { latDeg: 37.5, decDeg: -30, h0Deg: -66 };
    const st = intervalStatus(rise, 0, 3600);
    expect(st.minAltDeg).toBeLessThan(0);
    expect(st.maxAltDeg).toBeGreaterThan(0);
    expect(rotationSince(rise, 0, 3600)).toEqual({ ok: false, reason: 'below-horizon' });
  });

  it('M07 q가 ±180°를 넘는 유효한 경로에서 가짜 360° 점프가 없다', () => {
    const p = { latDeg: 37.5, decDeg: 60, h0Deg: -20 }; // 천정 북쪽으로 남중
    const t1 = tAt(p, 20);
    const q0 = mountState(p, 0).q!, q1 = mountState(p, t1).q!;
    expect(Math.abs(q0)).toBeGreaterThan(90);
    expect(Math.sign(q0)).not.toBe(Math.sign(q1)); // ±180 경계를 넘음
    const r = unwrapPsi(p, 0, t1)!;
    expect(Math.abs(r.deltaDeg)).toBeLessThan(180);
    // 아주 촘촘한 표본으로 구한 값과 같다
    let sum = 0, prev = q0;
    for (let i = 1; i <= 4000; i++) {
      const q = mountState(p, (t1 * i) / 4000).q!;
      sum += wrap180(q - prev);
      prev = q;
    }
    expect(r.deltaDeg).toBeCloseTo(sum, 6);
  });
});

describe('MOUNT-01 카메라 영상', () => {
  const p = { latDeg: 37.5, decDeg: 20, h0Deg: -45 };
  const eqVecs = stars.map((s) => starEqVec(p.decDeg, s));
  const at = (t: number, kind: 'eq' | 'altaz', derot = false, tRef = 0) => {
    const ref = mountState(p, tRef);
    const m = mountState(p, t);
    const rot = rotationSince(p, tRef, t);
    if (!rot.ok) throw new Error('invalid');
    return projectStars(eqVecs, p, m.haDeg, cameraBasis(kind, m, ref.psi!, rot.deltaDeg, derot), sensor);
  };

  it('M02 시간을 옮겨도 목표 별은 두 영상의 중심 화소에 있고, 적도의 별 배열은 그대로', () => {
    const start = at(0, 'eq');
    for (const t of [600, 3600, 3 * 3600, 5.5 * 3600]) {
      for (const kind of ['eq', 'altaz'] as const) {
        const c = at(t, kind)[0]!;
        expect(Math.hypot(c[0] - 240, c[1] - 160)).toBeLessThan(1e-6);
      }
      const now = at(t, 'eq');
      now.forEach((q, i) => {
        if (q && start[i]) expect(Math.hypot(q[0] - start[i]![0], q[1] - start[i]![1])).toBeLessThan(1e-6);
      });
    }
  });

  it('기준 시각에는 두 카메라 영상이 같다', () => {
    const a = at(0, 'eq'), b = at(0, 'altaz');
    a.forEach((q, i) => q && expect(Math.hypot(q[0] - b[i]![0], q[1] - b[i]![1])).toBeLessThan(1e-6));
  });

  it('M08 디로테이터를 켜면 경위대 별 위치가 적도의와 0.5 px 안에서 같다', () => {
    for (const t of [1800, 3 * 3600, 6 * 3600]) {
      const a = at(t, 'eq'), b = at(t, 'altaz', true);
      a.forEach((q, i) => q && expect(Math.hypot(q[0] - b[i]![0], q[1] - b[i]![1])).toBeLessThan(V.tolerance.pixels));
    }
  });

  it('경위대 별은 중심을 기준으로 회전만 한다 (반경 유지, 회전각 = Δψ)', () => {
    const t = 3 * 3600;
    const a = at(0, 'altaz'), b = at(t, 'altaz');
    const rot = rotationSince(p, 0, t);
    if (!rot.ok) throw new Error();
    const i = 1; // 기준 별 1
    const r0 = Math.hypot(a[i]![0] - 240, a[i]![1] - 160), r1 = Math.hypot(b[i]![0] - 240, b[i]![1] - 160);
    expect(r1).toBeCloseTo(r0, 6);
    const ang = (q: [number, number]) => Math.atan2(q[1] - 160, q[0] - 240) * 180 / Math.PI;
    expect(wrap180(ang(b[i]!) - ang(a[i]!))).toBeCloseTo(rot.deltaDeg, 6);
  });

  it('M09 노출 0초(순간 영상)는 표본이 하나라 궤적이 없다', () => {
    expect(exposureTimes(100, 0, 0.01, 200).times).toEqual([100]);
  });

  it('M10 회전하는 장노출: 중심 별은 고정, 먼 별일수록 긴 원호', () => {
    const t0 = 2 * 3600, exp = 1800;
    const rot = rotationSince(p, t0, t0 + exp);
    if (!rot.ok) throw new Error();
    const plan = exposureTimes(t0, exp, maxRotationRate(p, t0, t0 + exp)!, 300);
    expect(plan.capped).toBe(false);
    const ref = mountState(p, t0);
    const frames = plan.times.map((t) => {
      const m = mountState(p, t);
      const r = rotationSince(p, t0, t);
      if (!r.ok) throw new Error();
      return projectStars(eqVecs, p, m.haDeg, cameraBasis('altaz', m, ref.psi!, r.deltaDeg, false), sensor);
    });
    // 표본 사이 이동 ≤ 0.5 px (가장 먼 별 기준)
    for (let k = 1; k < frames.length; k++) {
      frames[k].forEach((q, i) => {
        const prev = frames[k - 1][i];
        if (q && prev && Math.hypot(q[0] - 240, q[1] - 160) <= 300) expect(Math.hypot(q[0] - prev[0], q[1] - prev[1])).toBeLessThanOrEqual(0.5 + 1e-9);
      });
    }
    const travel = (i: number) => {
      let s = 0;
      for (let k = 1; k < frames.length; k++) s += Math.hypot(frames[k][i]![0] - frames[k - 1][i]![0], frames[k][i]![1] - frames[k - 1][i]![1]);
      return s;
    };
    expect(travel(0)).toBeLessThan(1e-6);
    const r1 = Math.hypot(frames[0][1]![0] - 240, frames[0][1]![1] - 160);
    const r2 = Math.hypot(frames[0][2]![0] - 240, frames[0][2]![1] - 160);
    expect(travel(1)).toBeCloseTo(arcLengthPx(r1, rot.deltaDeg), 1);
    expect(travel(2)).toBeCloseTo(arcLengthPx(r2, rot.deltaDeg), 1);
    expect(r1 > r2 ? travel(1) > travel(2) : travel(2) > travel(1)).toBe(true);
    expect(chordPx(r1, rot.deltaDeg)).toBeLessThanOrEqual(arcLengthPx(r1, rot.deltaDeg));
  });

  it('장노출 합성은 센서 안에서 별빛 총량을 보존한다', () => {
    const pos: [number, number][][] = [[[100.3, 50.7], [200.9, 100.2]], [[101.2, 51.1], [201.5, 99.6]]];
    const img = integrateExposure(pos, [2, 5], 480, 320);
    const sum = img.reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(7, 5); // Float32 누적 반올림만큼
  });

  it('M11 같은 입력이면 같은 화면 (시각 왕복·FOV 변경 뒤에도 재현)', () => {
    const a = at(4 * 3600, 'altaz');
    at(1000, 'altaz');
    at(7 * 3600, 'altaz');
    expect(at(4 * 3600, 'altaz')).toEqual(a);
    // 시야를 바꾸면 화소 거리가 시야에 반비례
    const wide = { ...sensor, fovDeg: 4 };
    const m = mountState(p, 0);
    const f = frameAt(m, m.psi!);
    const d = eqToHorVec(eqVecs[1], m.haDeg, p.latDeg);
    const n2 = projectDir(d, f, sensor)!, n4 = projectDir(d, f, wide)!;
    expect(Math.hypot(n2[0] - 240, n2[1] - 160) / Math.hypot(n4[0] - 240, n4[1] - 160)).toBeCloseTo(Math.tan(2 * Math.PI / 180) / Math.tan(Math.PI / 180), 6);
  });
});

describe('MOUNT-01 경계와 특이점', () => {
  it('M12 적위 ±90°, 남극·적도·북극 관측자에서 NaN/Infinity가 나오지 않는다', () => {
    const cases: MountParams[] = [
      { latDeg: 37.5, decDeg: 90, h0Deg: 0 }, { latDeg: 37.5, decDeg: -90, h0Deg: 0 },
      { latDeg: -90, decDeg: -40, h0Deg: 30 }, { latDeg: 0, decDeg: 0, h0Deg: 0 },
      { latDeg: 0, decDeg: 0, h0Deg: 89.999 }, { latDeg: 90, decDeg: 90, h0Deg: 0 },
      { latDeg: -37.5, decDeg: -37.5, h0Deg: 0 },
    ];
    for (const p of cases) {
      const m = mountState(p, 1234);
      for (const v of [m.haDeg, m.altDeg, m.azDeg, m.zenithDistDeg, ...m.s, ...m.n, ...m.e]) expect(Number.isFinite(v)).toBe(true);
      if (m.q !== null) expect(Number.isFinite(m.q)).toBe(true);
      if (m.psi !== null) expect(Number.isFinite(m.psi)).toBe(true);
      const f = frameAt(m, 0);
      for (const v of [...f.up, ...f.right]) expect(Number.isFinite(v)).toBe(true);
    }
    // 천구 극에서는 하늘의 북쪽이 정의되지 않아 q를 내지 않는다
    expect(parallacticAngle(37.5, 90, 10)).toBeNull();
    expect(parallacticAngle(37.5, -90, 10)).toBeNull();
    // 적도의 영상은 천구 극에서도 고정 (시간권 방향 기준축)
    const p = { latDeg: 37.5, decDeg: 90, h0Deg: 0 };
    const vecs = stars.slice(0, 5).map((s) => starEqVec(90, s));
    const img = (t: number) => {
      const m = mountState(p, t);
      return projectStars(vecs, p, m.haDeg, frameAt(m, 0), sensor);
    };
    const a = img(0), b = img(3 * 3600);
    a.forEach((q, i) => expect(Math.hypot(q![0] - b[i]![0], q![1] - b[i]![1])).toBeLessThan(1e-6));
  });

  it('남반구에서는 시차각 부호 규약이 그대로 (서쪽 +)', () => {
    expect(parallacticAngle(-33.9, -20, 30)!).toBeGreaterThan(0);
    expect(parallacticAngle(-33.9, -20, -30)!).toBeLessThan(0);
  });
});

describe('MOUNT-01 가대 원리 그림의 회전축', () => {
  const unit = (v: Vec3) => Math.hypot(...v);
  const cases: [number, number, number][] = [[37.5, 20, -45], [37.5, 20, 60], [37.5, 37.5, 0], [-33.9, -60, 20], [0, 10, -80], [37.5, 90, 30], [60, -10, 150]];

  it('적도의: 극축은 올라온 천구 극 쪽(고도 |φ|), 적위축은 극축과 시선에 모두 수직', () => {
    for (const [lat, dec, ha] of cases) {
      const m = mountState({ latDeg: lat, decDeg: dec, h0Deg: ha }, 0);
      const { primary, secondary } = mountAxes('eq', lat, m);
      expect(unit(primary)).toBeCloseTo(1, 12);
      expect(unit(secondary)).toBeCloseTo(1, 12);
      expect(Math.asin(primary[2]) * 180 / Math.PI).toBeCloseTo(Math.abs(lat), 9);
      expect(primary[0]).toBeCloseTo(0, 12);
      // 극축은 자전축과 나란하다: 적도 좌표의 천구 북극을 지평 좌표로 옮긴 것과 같은 직선
      const pole = eqToHorVec([0, 0, 1], 0, lat);
      expect(Math.abs(dot(primary, pole))).toBeCloseTo(1, 12);
      expect(dot(primary, secondary)).toBeCloseTo(0, 12);
      expect(dot(m.s, secondary)).toBeCloseTo(0, 12);
    }
  });

  it('경위대: 방위축은 천정, 고도축은 수평이고 시선에 수직 (천정에서도 유한한 단위 벡터)', () => {
    for (const [lat, dec, ha] of cases) {
      const m = mountState({ latDeg: lat, decDeg: dec, h0Deg: ha }, 0);
      const { primary, secondary } = mountAxes('altaz', lat, m);
      expect(primary).toEqual([0, 0, 1]);
      expect(secondary[2]).toBe(0);
      expect(unit(secondary)).toBeCloseTo(1, 12);
      expect(dot(m.s, secondary)).toBeCloseTo(0, 9);
    }
  });

  it('북극에서는 두 가대의 주축이 같다 (시야가 돌지 않는 까닭)', () => {
    const m = mountState({ latDeg: 90, decDeg: 40, h0Deg: -45 }, 0);
    const eq = mountAxes('eq', 90, m).primary, az = mountAxes('altaz', 90, m).primary;
    eq.forEach((v, i) => expect(v).toBeCloseTo(az[i], 12));
  });
});
