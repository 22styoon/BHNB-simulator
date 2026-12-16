// DEPTH-01 오리온자리의 깊이: 거리 자료, 좌표 규약, 천구 투영, 카메라
import { describe, expect, it } from 'vitest';
import { CONSTELLATION_LINES } from '../src/engine/catalog';
import { angleBetween, dot, norm, sphToVec, sub, type Vec3 } from '../src/engine/coords';
import {
  LY_PER_PC, ORION_LINES, ORION_STARS, distanceLy, magnitudeAt, measuredLy, orionStar, pairView, parallaxDistance, projectToSphere,
  rangeLy, skyPoint, slideToSphere, sphereRadius, starPosition, toModel, type DistanceSource,
} from '../src/engine/orion';
import { EARTH_VIEW, OrbitCamera, VIEWS, earthAmount, fitDistance, mixView, pathView } from '../src/views/orion-camera';

const SOURCES: DistanceSource[] = ['modern', 'hipparcos'];

describe('거리 자료', () => {
  it('히파르코스 시차(밀리각초)를 거리로 바꾼다', () => {
    const d = parallaxDistance(10, 1);
    expect(d.pc).toBeCloseTo(100, 9);
    expect(d.minPc).toBeCloseTo(1000 / 11, 9);
    expect(d.maxPc).toBeCloseTo(1000 / 9, 9);
    const ly = Object.fromEntries(ORION_STARS.map((s) => [s.id, Math.round(measuredLy(s, 'hipparcos'))]));
    expect(ly).toEqual({ betelgeuse: 498, bellatrix: 252, meissa: 1098, alnitak: 736, alnilam: 1977, mintaka: 692, saiph: 647, rigel: 863 });
  });
  it('최근 연구값: 삼태성은 거의 같은 거리, 벨라트릭스가 가장 가깝고 메이사가 가장 멀다', () => {
    const ly = ORION_STARS.map((s) => [s.id, measuredLy(s, 'modern')] as const).sort((a, b) => a[1] - b[1]);
    expect(ly.map(([id]) => id)).toEqual(['bellatrix', 'betelgeuse', 'saiph', 'rigel', 'mintaka', 'alnilam', 'alnitak', 'meissa']);
    expect(ly[0][1]).toBeCloseTo(252.4, 1);
    expect(ly[7][1]).toBeCloseTo(400 * LY_PER_PC, 6);
    const belt = ['mintaka', 'alnilam', 'alnitak'].map((id) => measuredLy(orionStar(id as 'mintaka'), 'modern'));
    expect(Math.max(...belt) - Math.min(...belt)).toBeLessThan(25);
  });
  it('오차 범위는 값을 품고, 별은 모두 그림의 천구 안에 있다', () => {
    for (const source of SOURCES) for (const s of ORION_STARS) {
      const [near, far] = rangeLy(s, source);
      const ly = measuredLy(s, source);
      expect(near).toBeLessThan(ly);
      expect(far).toBeGreaterThan(ly);
      expect(ly).toBeLessThan(sphereRadius(source));
      expect(s.distance[source].source).not.toBe('');
    }
  });
  it('별자리 선은 앱의 오리온자리 선과 같다 (여덟 별 사이의 작은 별은 건너뜀)', () => {
    const ori = CONSTELLATION_LINES.find((c) => c.id === 'Ori')!;
    const key = (a: string, b: string) => [a, b].sort().join('-');
    const want = new Set<string>();
    for (const line of ori.lines) {
      const ids = line.map((v) => ORION_STARS.find((s) => angleBetween(v, s.eq) < 0.05)?.id).filter((id) => !!id) as string[];
      for (let i = 1; i < ids.length; i++) want.add(key(ids[i - 1], ids[i]));
    }
    expect(new Set(ORION_LINES.map(([a, b]) => key(a, b)))).toEqual(want);
  });
});

describe('좌표 규약과 천구 투영', () => {
  it('오른쪽 = 서쪽, 위 = 북쪽, 오리온은 −z 방향', () => {
    expect(toModel(sphToVec(83.7, 0))[2]).toBeCloseTo(-1, 12);
    expect(toModel([0, 0, 1])).toEqual([0, 1, expect.closeTo(0, 12)]);
    // 적경이 작은(서쪽) 리겔은 오른쪽 아래, 베텔게우스는 왼쪽 위
    const [rx, ry] = skyPoint(orionStar('rigel').dir)!;
    const [bx, by] = skyPoint(orionStar('betelgeuse').dir)!;
    expect(rx).toBeGreaterThan(0);
    expect(ry).toBeLessThan(0);
    expect(bx).toBeLessThan(0);
    expect(by).toBeGreaterThan(0);
  });
  it('좌표를 바꿔도 별 사이의 각은 적도 좌표에서와 같다', () => {
    for (const a of ORION_STARS) for (const b of ORION_STARS) {
      if (a !== b) expect(angleBetween(a.dir, b.dir)).toBeCloseTo(angleBetween(a.eq, b.eq), 9);
    }
  });
  it('거리를 바꿔도, 천구까지 밀어도 지구에서 본 방향은 그대로다', () => {
    for (const source of SOURCES) for (const s of ORION_STARS) {
      const R = sphereRadius(source);
      const flat = projectToSphere(starPosition(s, measuredLy(s, source)), R);
      expect(norm(flat)).toBeCloseTo(R, 6);
      for (const ly of [50, 400, 2000]) {
        const p = starPosition(s, ly);
        expect(norm(sub(projectToSphere(p, R), flat))).toBeLessThan(1e-6);
        for (const t of [0, 0.3, 1]) expect(angleBetween(slideToSphere(p, R, t), s.dir)).toBeLessThan(1e-6);
      }
      expect(norm(sub(slideToSphere(flat, R, 1), flat))).toBeLessThan(1e-6);
    }
  });
  it('하늘에서 가까운 두 별이 실제로는 더 멀 수 있다 (탐구 질문의 수치)', () => {
    const at = (a: 'betelgeuse' | 'bellatrix', b: 'rigel' | 'mintaka') => {
      const A = orionStar(a), B = orionStar(b);
      return pairView(A, measuredLy(A, 'modern'), B, measuredLy(B, 'modern'));
    };
    const far = at('betelgeuse', 'rigel'), close = at('bellatrix', 'mintaka');
    expect(far.angleDeg).toBeCloseTo(18.6, 1);
    expect(close.angleDeg).toBeCloseTo(6.9, 1);
    expect(far.separationLy).toBeCloseTo(387, -1);
    expect(close.separationLy).toBeCloseTo(993, -1);
  });
  it('두 별의 실제 간격은 제2코사인법칙과 같다', () => {
    const a = orionStar('betelgeuse'), b = orionStar('rigel');
    const cos = dot(a.dir, b.dir);
    expect(pairView(a, 500, b, 800).separationLy).toBeCloseTo(Math.sqrt(500 ** 2 + 800 ** 2 - 2 * 500 * 800 * cos), 6);
    expect(pairView(a, 500, a, 500)).toEqual({ angleDeg: 0, separationLy: 0 });
  });
  it('거리를 10배로 하면 5등급 어두워진다', () => {
    const s = orionStar('betelgeuse');
    expect(magnitudeAt(s, 500, 500)).toBeCloseTo(s.mag, 12);
    expect(magnitudeAt(s, 500, 5000)).toBeCloseTo(s.mag + 5, 12);
    expect(distanceLy(s, 'modern', { betelgeuse: 1000 })).toBe(1000);
    expect(distanceLy(s, 'modern', { rigel: 1000 })).toBe(measuredLy(s, 'modern'));
  });
});

describe('카메라', () => {
  const size = { w: 900, h: 560 };
  const screen = (view: typeof EARTH_VIEW, R: number, p: Vec3) => {
    const cam = new OrbitCamera();
    cam.set(view, R, size.w, size.h);
    return cam.project(p)!;
  };
  it('지구 시점의 카메라는 정확히 원점에 있다', () => {
    const cam = new OrbitCamera();
    cam.set(EARTH_VIEW, 1700, size.w, size.h);
    expect(norm(cam.position)).toBeLessThan(1e-9);
    expect(earthAmount(EARTH_VIEW, 1700)).toBe(1);
  });
  it('지구에서는 실제 별과 천구에 비친 별이 한 점에 겹치고, 옆에서는 떨어진다', () => {
    const R = sphereRadius('modern');
    for (const s of ORION_STARS) {
      const real = starPosition(s, measuredLy(s, 'modern')), flat = projectToSphere(real, R);
      const a = screen(EARTH_VIEW, R, real), b = screen(EARTH_VIEW, R, flat);
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(1e-6);
      const c = screen({ ...VIEWS.oblique, dist: 3 }, R, real), d = screen({ ...VIEWS.oblique, dist: 3 }, R, flat);
      expect(Math.hypot(c.x - d.x, c.y - d.y)).toBeGreaterThan(20);
    }
  });
  it('지구 시점의 화면 배치는 하늘 그림과 닮은꼴이다', () => {
    const a = orionStar('betelgeuse'), b = orionStar('rigel');
    const pa = screen(EARTH_VIEW, 1700, a.dir), pb = screen(EARTH_VIEW, 1700, b.dir);
    const [ax, ay] = skyPoint(a.dir)!, [bx, by] = skyPoint(b.dir)!;
    expect((pa.x - pb.x) / (pa.y - pb.y)).toBeCloseTo((ax - bx) / -(ay - by), 6);
  });
  it('어느 화면 비율에서도 지구와 천구 조각이 모두 들어온다', () => {
    for (const [w, h] of [[900, 560], [340, 300], [1200, 420], [320, 480]]) {
      for (const view of [VIEWS.oblique, VIEWS.side, VIEWS.top]) {
        const R = 1700;
        const fitted = { ...view, dist: fitDistance(view, R, w, h) };
        const cam = new OrbitCamera();
        cam.set(fitted, R, w, h);
        const points: Vec3[] = [[0, 0, 0], ...ORION_STARS.map((s) => starPosition(s, R))];
        for (const p of points) {
          const q = cam.project(p);
          expect(q).not.toBeNull();
          expect(q!.x).toBeGreaterThan(0);
          expect(q!.x).toBeLessThan(w);
          expect(q!.y).toBeGreaterThan(0);
          expect(q!.y).toBeLessThan(h);
        }
      }
    }
  });
  it('단계 경로: 0과 4는 지구, 1~3은 바깥', () => {
    const out = { yaw: 60, pitch: 15, dist: 3 };
    expect(pathView(0, out)).toEqual(EARTH_VIEW);
    expect(pathView(4, out)).toEqual(EARTH_VIEW);
    for (const p of [1, 2, 2.5, 3]) expect(pathView(p, out)).toEqual(out);
    const mid = pathView(0.5, out);
    expect(mid.yaw).toBeCloseTo(30, 9);
    expect(pathView(3.5, out).yaw).toBeCloseTo(mid.yaw, 9);
    expect(mixView(EARTH_VIEW, out, 1)).toEqual(out);
  });
  it('카메라 뒤로 넘어가는 선은 앞쪽만 남긴다', () => {
    const cam = new OrbitCamera();
    cam.set(EARTH_VIEW, 1700, size.w, size.h);
    expect(cam.project([0, 0, 100])).toBeNull();
    const seg = cam.segment([0, 0, 500], [100, 0, -500])!;
    expect(seg.every((q) => Number.isFinite(q.x) && Number.isFinite(q.y))).toBe(true);
    expect(cam.segment([0, 0, 500], [0, 0, 100])).toBeNull();
  });
});
