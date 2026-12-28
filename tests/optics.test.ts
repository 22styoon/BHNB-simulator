import { describe, it, expect } from 'vitest';
import { ARCSEC, BARLOWS, benchImage, defaultTelescope, defocusBlurArcsec, DESIGNS, ELEMENTS, EYEPIECE_KIT, OBJECTIVES, optics, TELESCOPE_PRESETS, type ElementType, type Telescope } from '../src/engine/optics';
import { observingTarget, tangentPlane } from '../src/engine/observation';
import { sphToVec } from '../src/engine/coords';
import { createState } from '../src/state';
import { assemblyDiagram, benchDiagram } from '../src/views/optical-diagrams';
import { BODIES } from '../src/engine/ephemeris';

describe('얇은 렌즈와 구면 거울', () => {
  it('볼록 렌즈의 초점 안과 밖, 초점 위를 구별한다', () => {
    expect(benchImage('convexLens', 20, 10)).toMatchObject({ x:20, magnification:-1 });
    expect(benchImage('convexLens', 5, 10)).toMatchObject({ x:-10, magnification:2 });
    expect(benchImage('convexLens', 10, 10)).toMatchObject({ x:null, magnification:null });
    expect(benchImage('concaveMirror', 20, 10)).toMatchObject({ x:-20, magnification:-1 });
    expect(benchImage('convexMirror', 10, 10)).toMatchObject({ x:5, magnification:0.5 });
    expect(benchImage('concaveLens', 10, 10)).toMatchObject({ x:-5, magnification:0.5 });
  });

  it.each(Object.keys(ELEMENTS) as ElementType[])('%s · 모든 광선 또는 연장선이 계산한 상을 지난다', (type) => {
    for (const d of [3,9,10,11,20,50]) {
      const { svg, result: b } = benchDiagram(type, d, 10);
      expect(svg).not.toMatch(/NaN|Infinity|undefined/);
      for (const y of [-2.4, 0, 4]) {
        if (b.distance === null) expect(b.slope(4,y)).toBeCloseTo(b.slope(4,0),10);
        else expect(y+b.slope(4,y)*b.distance).toBeCloseTo(4*b.magnification!,10);
      }
    }
  });
});

describe('망원경과 접안 시야', () => {
  const scope = defaultTelescope();
  it('배율, 실시야, 사출동공과 회절 한계를 계산한다', () => {
    const o = optics(scope);
    expect(o).toMatchObject({ magnification:100, field:0.5, pupil:1, limit:12 });
    expect(o.rayleigh).toBeCloseTo(1.384,2);
    expect(optics({ ...scope, aperture:200 }).lightGain).toBeCloseTo(4*o.lightGain);
    expect(optics({ ...scope, focal:300, eyepiece:40 }).effective).toBeCloseTo(52.5);
  });
  it('구경 60 mm와 200 mm에서 2.5″ 이중성의 판정이 다르고 시상이 나쁘면 분리하기 어렵다', () => {
    expect(optics({ ...scope, aperture:60 }).resolution).toBeGreaterThan(2.5);
    expect(optics({ ...scope, aperture:200 }).resolution).toBeLessThan(2.5);
    expect(optics({ ...scope, aperture:200, seeing:4 }).resolution).toBeGreaterThan(2.5);
  });
  it('네 광학계의 광선도를 만들고 갈릴레이식의 접안 초점거리 부호를 구분한다', () => {
    for (const design of Object.keys(DESIGNS) as Telescope['design'][]) {
      const s = { ...scope, design };
      expect(Object.values(assemblyDiagram(s)).join('')).not.toMatch(/NaN|Infinity|undefined/);
      expect(optics(s).eyeFocal < 0).toBe(design === 'galileo');
    }
  });
  it('적경 0h를 건너도 동쪽은 왼쪽이며 반대쪽 별은 제외한다', () => {
    const project = tangentPlane(sphToVec(359.99,0));
    expect(project(sphToVec(0,0))!.x).toBeCloseTo(-36,3);
    expect(project(sphToVec(180,0))).toBeNull();
  });
  it('A에서 고른 별과 태양계 천체를 같은 방향으로 전달한다', () => {
    const state = createState();
    state.selection = { kind:'star', hip:32349 };
    expect(observingTarget(state).name).toBe('시리우스');
    for (const id of BODIES) {
      state.selection = { kind:'body', id };
      const target = observingTarget(state);
      expect(target.direction).toEqual(state.snapshot.bodies[id].dirEq);
      expect(target.diameter).toBeGreaterThan(0);
      expect(Number.isFinite(target.mag)).toBe(true);
    }
  });
});

describe('망원경 2단계: 바로 렌즈, 아이 릴리프, 초점 흐림, 색수차, 장비 상자', () => {
  const scope = defaultTelescope(); // 굴절 100 mm, F 800 mm, 접안 8 mm, 색지움 렌즈

  it('사출동공 위치(아이 릴리프)는 대물렌즈의 상을 접안렌즈가 만드는 곳이다(얇은 렌즈)', () => {
    const o = optics(scope);
    expect(o.eyeRelief).toBeCloseTo(8 * 808 / 800, 10);
    // 같은 식을 광학대의 얇은 렌즈 계산으로 확인한다: 물체(대물렌즈)는 F + fe 앞
    expect(o.eyeRelief).toBeCloseTo(benchImage('convexLens', 808, 8).distance!, 10);
    const galileo = optics({ ...scope, design: 'galileo' });
    expect(galileo.eyeRelief).toBeCloseTo(-8 * 792 / 800, 10);
    expect(galileo.eyeRelief).toBeCloseTo(benchImage('concaveLens', 792, 8).distance!, 10);
    expect(galileo.eyeRelief).toBeLessThan(0); // 경통 안쪽의 허상
  });

  it('바로 렌즈는 안시 배율만 키우고 초점비와 직초점(F)은 그대로 둔다', () => {
    const o = optics({ ...scope, barlow: 2 });
    expect(o).toMatchObject({ barlow: 2, focalEff: 1600, magnification: 200, pupil: 0.5, field: 0.25 });
    expect(o.ratio).toBe(optics(scope).ratio);
    expect(optics({ ...scope, barlow: undefined }).magnification).toBe(100);
  });

  it('도스 한계는 116″/D이고 레일리 한계보다 조금 작다', () => {
    const o = optics(scope);
    expect(o.dawes).toBeCloseTo(1.16, 10);
    expect(o.dawes).toBeLessThan(o.rayleigh);
    expect(optics({ ...scope, aperture: 200, eyepiece: 4 }).dawes).toBeCloseTo(0.58, 10);
  });

  it('초점 흐림 원의 각지름은 |δ|·D/F²이다', () => {
    // 1 mm 어긋남: 초점면 흐림 원 지름 1·100/800 mm → 하늘에서 (0.125/800) 라디안
    expect(defocusBlurArcsec(scope, 1)).toBeCloseTo(0.125 / 800 * ARCSEC, 10);
    expect(defocusBlurArcsec(scope, -1)).toBe(defocusBlurArcsec(scope, 1));
    expect(defocusBlurArcsec(scope, 0)).toBe(0);
    // 바로 렌즈 뒤에서 같은 거리를 옮기면 원뿔이 가늘어 흐림이 1/4
    expect(defocusBlurArcsec({ ...scope, barlow: 2 }, 1)).toBeCloseTo(defocusBlurArcsec(scope, 1) / 4, 10);
  });

  it('대물렌즈 종류에 따른 색 초점: 화면 청·적 채널(셀마이어 + 등색 함수 계산), 조립 그림용 F~C 간격, 거울은 0', () => {
    const singlet = optics({ ...scope, objective: 'singlet' });
    expect(singlet.objective).toBe('singlet');
    expect(singlet.chromaticShift).toBeCloseTo(800 / 64, 10); // 조립 그림: F~C선 간격 f/V
    expect(singlet.chromaticFocus.b).toBeCloseTo(-800 / 76.2, 10); // 청색은 녹색보다 앞
    expect(singlet.chromaticFocus.r).toBeCloseTo(800 / 324.5, 10); // 적색은 뒤
    expect(singlet.chromaticRB.b).toBeLessThan(0);
    expect(singlet.chromaticRB.r).toBeGreaterThan(0);
    expect(singlet.chromaticBlur).toBeCloseTo(defocusBlurArcsec(scope, 800 / 76.2), 10);

    const achromat = optics(scope); // 기본값은 색지움 렌즈
    expect(achromat.objective).toBe('achromat');
    expect(achromat.chromaticShift).toBeCloseTo(0.4, 10); // 조립 그림: 녹색 ~ 청·적(C·F선) 공통 초점 f/2000
    // 이차 스펙트럼: 적색 채널은 녹색과 거의 같은 곳, 청색 채널만 멀리 뒤에 모인다(청·보라색 번짐)
    expect(achromat.chromaticFocus.b).toBeCloseTo(800 / 657, 10);
    expect(achromat.chromaticFocus.r).toBeCloseTo(800 / 61500, 10);
    expect(achromat.chromaticRB.b).toBeGreaterThan(50 * achromat.chromaticRB.r);
    expect(achromat.chromaticRB.r).toBeGreaterThan(0);
    expect(achromat.chromaticBlur).toBeCloseTo(defocusBlurArcsec(scope, 800 / 657), 10);
    expect(achromat.chromaticBlur).toBeCloseTo(39.2, 1);

    const apo = optics({ ...scope, objective: 'apo' });
    expect(apo.chromaticBlur).toBeLessThanOrEqual(achromat.chromaticBlur / 10 + 1e-9); // 아포: 이차 스펙트럼 1/10 이하
    expect(singlet.chromaticBlur).toBeGreaterThan(5 * achromat.chromaticBlur);

    for (const design of ['newton', 'cassegrain'] as const) {
      const mirror = optics({ ...scope, design, objective: 'singlet' });
      expect(mirror.objective).toBeNull();
      expect(mirror).toMatchObject({ chromaticShift: 0, chromaticBlur: 0, chromaticRB: { b: 0, r: 0 } });
    }
    // 바로 렌즈는 하늘에서 본 색 흐림 각을 바꾸지 않는다.
    expect(optics({ ...scope, barlow: 3 }).chromaticBlur).toBeCloseTo(achromat.chromaticBlur, 10);
  });

  it('접안렌즈 상자, 바로 렌즈, 대표 망원경 구성', () => {
    expect(EYEPIECE_KIT.map((e) => e.focal)).toEqual([32, 25, 15, 10, 6, 4]);
    expect(new Set(EYEPIECE_KIT.map((e) => e.id)).size).toBe(EYEPIECE_KIT.length);
    expect([...BARLOWS]).toEqual([1, 2, 3]);
    expect(TELESCOPE_PRESETS.map((p) => p.scope.aperture)).toEqual(expect.arrayContaining([114, 203]));
    for (const p of TELESCOPE_PRESETS) {
      const o = optics({ ...scope, ...p.scope });
      for (const v of [o.magnification, o.pupil, o.field, o.limit, o.dawes, o.eyeRelief, o.chromaticBlur]) expect(Number.isFinite(v)).toBe(true);
      expect(o.reflector).toBe(p.scope.design === 'newton' || p.scope.design === 'cassegrain');
      expect(Object.keys(OBJECTIVES)).toContain(o.objective ?? 'achromat');
    }
  });
});
