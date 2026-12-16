import { describe, it, expect } from 'vitest';
import { STARS } from '../src/engine/catalog';
import { angleBetween, sphToVec, unit, vecToSph, type Vec3 } from '../src/engine/coords';
import { defaultCamera, expectedImage, type Exposure } from '../src/engine/camera';
import { closestPair, componentSepPa, DOUBLE_BY_HIP, DOUBLE_STARS, offsetToSepPa, sepPaToOffset } from '../src/engine/doubles';
import { galacticCoords, galacticLatitude, starCountPerSqDeg, syntheticFieldStars } from '../src/engine/faint-stars';
import { fieldStars, observingTarget, PLEIADES_HIP, randomSequence, tangentPlane, type FieldStar, type Target } from '../src/engine/observation';
import { ARCSEC } from '../src/engine/optics';
import { targetControl } from '../src/modules/lab-ui';
import { createState } from '../src/state';

const catalog = new Map(STARS.map((s) => [s.hip, s]));
const starTarget = (hip: number): Target => {
  const state = createState();
  state.selection = { kind: 'star', hip };
  return observingTarget(state);
};

// 접평면 (x, y) → 하늘 방향. tangentPlane의 역변환(그노몬 투영)
function deproject(center: Vec3, x: number, y: number): Vec3 {
  const [ra, dec] = vecToSph(center);
  const e = sphToVec(ra + 90, 0), n = sphToVec(ra, dec + 90);
  const xi = -x / ARCSEC, eta = -y / ARCSEC;
  return unit([0, 1, 2].map((k) => center[k] + xi * e[k] + eta * n[k]) as Vec3);
}

// 이번 단계 전의 fieldStars(옵션 없음). 기본 호출 결과가 그대로인지 비교한다.
function legacyFieldStars(target: Target, radiusArcsec: number): FieldStar[] {
  if (target.practice) {
    const practiceStars: FieldStar[] = [];
    const random = randomSequence(284);
    for (let i = 0; i < 900; i++) {
      const span = i < 100 ? 130 : 2800;
      const x = (random() * 2 - 1) * span;
      const y = (random() * 2 - 1) * span;
      const mag = (i < 100 ? 11 : 7) + 5 * random();
      if (Math.hypot(x, y) > 24) practiceStars.push({ x, y, mag, bv: 2 * random() - 0.3 });
    }
    return practiceStars.filter((s) => Math.hypot(s.x, s.y) < radiusArcsec);
  }
  const project = tangentPlane(target.direction);
  const field: FieldStar[] = [];
  for (const s of STARS) {
    if (target.hip === s.hip) continue;
    const p = project(s.v);
    if (p && Math.hypot(p.x, p.y) < radiusArcsec) field.push({ ...p, mag: s.mag, bv: s.bv });
  }
  return field;
}

describe('실제 이중성 자료', () => {
  it('위치각 규약: 북쪽(0°)은 위(y<0), 동쪽(90°)은 왼쪽(x<0)', () => {
    const north = sepPaToOffset(10, 0), east = sepPaToOffset(10, 90), south = sepPaToOffset(10, 180), west = sepPaToOffset(10, 270);
    expect(north.x).toBeCloseTo(0, 12); expect(north.y).toBeCloseTo(-10, 12);
    expect(east.x).toBeCloseTo(-10, 12); expect(east.y).toBeCloseTo(0, 12);
    expect(south.y).toBeCloseTo(10, 12);
    expect(west.x).toBeCloseTo(10, 12);
    for (const [sep, pa] of [[2.1, 342], [34.3, 54], [708.5, 71.3], [5.4, 0.5], [9.4, 204]]) {
      const back = offsetToSepPa(sepPaToOffset(sep, pa).x, sepPaToOffset(sep, pa).y);
      expect(back.sep).toBeCloseTo(sep, 10);
      expect(back.pa).toBeCloseTo(pa, 10);
    }
  });

  it('모든 이중성은 출처·연도가 있고, 측정값(각거리·위치각)이 구성 별 위치와 맞는다', () => {
    expect(DOUBLE_STARS.map((d) => d.id)).toEqual(['albireo', 'eps-lyr', 'mizar', 'castor', 'rigel', 'almach', 'polaris']);
    for (const d of DOUBLE_STARS) {
      expect(catalog.has(d.hip)).toBe(true);
      expect(DOUBLE_BY_HIP.get(d.hip)).toBe(d);
      expect(d.source.length).toBeGreaterThan(5);
      expect(d.epoch).toBeGreaterThanOrEqual(2015);
      expect(d.components[0]).toMatchObject({ label: 'A', x: 0, y: 0 });
      expect(new Set(d.components.map((c) => c.label)).size).toBe(d.components.length);
      for (const c of d.components) {
        expect(c.bv).toBeGreaterThan(-0.4);
        expect(c.bv).toBeLessThan(2);
        expect(c.mag).toBeGreaterThan(-1.5);
        expect(c.mag).toBeLessThan(10);
      }
      for (const m of d.measures) {
        const a = d.components.find((c) => c.label === m.from)!, b = d.components.find((c) => c.label === m.to)!;
        const got = componentSepPa(a, b);
        expect(got.sep).toBeCloseTo(m.sep, 9);
        expect(got.pa).toBeCloseTo(m.pa, 9);
      }
    }
  });

  it('엡실론 리라의 ε¹–ε² 거리(약 208″)가 별 목록의 HIP 91919·91926 위치와 몇 각초 안에서 맞는다', () => {
    const eps = DOUBLE_BY_HIP.get(91919)!;
    const c = eps.components.find((s) => s.label === 'C')!, d = eps.components.find((s) => s.label === 'D')!;
    const ac = componentSepPa(eps.components[0], c);
    expect(ac.sep).toBeGreaterThan(207);
    expect(ac.sep).toBeLessThan(210);
    const catalogSep = angleBetween(catalog.get(91919)!.v, catalog.get(91926)!.v) * 3600;
    expect(Math.abs(ac.sep - catalogSep)).toBeLessThan(3);
    expect(componentSepPa(c, d).sep).toBeCloseTo(2.4, 9);
    expect(closestPair(eps.components)!.map((s) => s.label)).toEqual(['A', 'B']);
  });

  it('별 목록에 따로 있는 구성 별(excludeHips)은 실제로 그 구성 별 자리에 있다', () => {
    for (const d of DOUBLE_STARS) {
      const project = tangentPlane(catalog.get(d.hip)!.v);
      for (const hip of d.excludeHips) {
        const p = project(catalog.get(hip)!.v)!;
        const nearest = Math.min(...d.components.map((c) => Math.hypot(c.x - p.x, c.y - p.y)));
        expect(nearest).toBeLessThan(4); // 별 목록 좌표는 0.001° 단위로 반올림되어 있다
      }
    }
  });

  it('A·목록에서 고른 이중성은 구성 별과 doubleId를 가진 대상이 된다', () => {
    for (const d of DOUBLE_STARS) {
      const t = starTarget(d.hip);
      expect(t.doubleId).toBe(d.id);
      expect(t.name).toBe(d.ko);
      expect(t.separation).toBe(0);
      expect(t.mag).toBe(d.components[0].mag);
      expect(t.components).toEqual(d.components);
      expect(t.components).not.toBe(d.components);
    }
    expect(starTarget(24436).name).toBe('리겔');
    expect(starTarget(11767).name).toBe('북극성');
    const pleiades = starTarget(PLEIADES_HIP);
    expect(pleiades.name).toBe('플레이아데스 성단');
    expect(pleiades.components).toBeUndefined();
  });

  it('이중성 대상의 배경별에서는 구성 별로 그리는 별 목록 별을 뺀다', () => {
    const albireo = starTarget(95947);
    const near = (list: FieldStar[]) => list.some((s) => Math.hypot(s.x + 28, s.y + 19) < 5);
    expect(near(fieldStars(albireo, 120))).toBe(false);
    const plain: Target = { ...albireo, components: undefined, doubleId: undefined };
    expect(near(fieldStars(plain, 120))).toBe(true);
    const eps = fieldStars(starTarget(91919), 600);
    expect(eps.some((s) => Math.hypot(s.x + 27.7, s.y - 205.2) < 5)).toBe(false);
  });
});

describe('fieldStars 호환과 옵션', () => {
  it('옵션 없는 호출은 예전과 같다(연습용 대상, 시리우스)', () => {
    const state = createState();
    for (const practice of ['pair', 'field'] as const) {
      state.instrument.practice = practice;
      const t = observingTarget(state);
      for (const r of [60, 900, 5000]) expect(fieldStars(t, r)).toEqual(legacyFieldStars(t, r));
    }
    const sirius = starTarget(32349);
    for (const r of [600, 3600, 4 * 3600]) {
      const list = fieldStars(sirius, r);
      expect(list).toEqual(legacyFieldStars(sirius, r));
      expect(list.some((s) => s.synthetic)).toBe(false);
    }
  });

  it('limit는 어두운 별을 빼고, synthetic은 모의 배경별을 표시해 더한다', () => {
    const sirius = starTarget(32349);
    const r = 3 * 3600;
    const all = fieldStars(sirius, r);
    const bright = fieldStars(sirius, r, { limit: 4.5 });
    expect(bright.length).toBeLessThan(all.length);
    expect(bright.every((s) => s.mag <= 4.5)).toBe(true);
    const deep = fieldStars(sirius, 3600, { synthetic: true, limit: 11 });
    const synthetic = deep.filter((s) => s.synthetic);
    expect(synthetic.length).toBeGreaterThan(20);
    expect(deep.filter((s) => !s.synthetic)).toEqual(fieldStars(sirius, 3600));
    expect(synthetic.every((s) => s.mag > 5.8 && s.mag <= 11 && Math.hypot(s.x, s.y) < 3600)).toBe(true);
    expect(deep.syntheticDropped).toBe(0);
    const state = createState();
    state.instrument.practice = 'pair';
    const practice = observingTarget(state);
    expect(fieldStars(practice, 900, { synthetic: true, limit: 12 }))
      .toEqual(legacyFieldStars(practice, 900).filter((s) => s.mag <= 12));
  });
});

describe('모의 배경별', () => {
  it('은하 좌표: 은하 북극·중심, 시리우스와 북극성', () => {
    expect(galacticLatitude(sphToVec(192.85948, 27.12825))).toBeCloseTo(90, 3);
    const center = galacticCoords(sphToVec(266.40499, -28.93617));
    expect(center.b).toBeCloseTo(0, 3);
    expect(Math.min(center.l, 360 - center.l)).toBeLessThan(0.01);
    const sirius = galacticCoords(catalog.get(32349)!.v);
    expect(sirius.l).toBeCloseTo(227.23, 1);
    expect(sirius.b).toBeCloseTo(-8.89, 1);
    expect(galacticLatitude(catalog.get(11767)!.v)).toBeCloseTo(26.46, 1);
  });

  it('별 개수는 표 값을 따르고, 은하면에 가까울수록·어두운 등급일수록 많다', () => {
    expect(starCountPerSqDeg(15, 90)).toBeCloseTo(135, 6);
    expect(starCountPerSqDeg(12, -30)).toBeCloseTo(21.6, 6);
    for (const m of [6, 8, 10, 12.5, 16]) {
      const n = [90, 50, 30, 20].map((b) => starCountPerSqDeg(m, b));
      for (let i = 1; i < n.length; i++) expect(n[i]).toBeGreaterThan(n[i - 1]);
      expect(starCountPerSqDeg(m, 5)).toBe(starCountPerSqDeg(m, 20));
    }
    let last = 0;
    for (let m = 4; m <= 22; m += 0.25) {
      const n = starCountPerSqDeg(m, 40);
      expect(n).toBeGreaterThan(last);
      last = n;
    }
    // 10등급에서 근사식과 표가 끊김 없이 이어진다
    expect(starCountPerSqDeg(9.9999, 60) / starCountPerSqDeg(10, 60)).toBeCloseTo(1, 3);
    // 하늘 평균 5.8등급까지 약 0.1개/제곱도(실제 별 목록 4086개 ÷ 41253제곱도)와 같은 크기
    expect(starCountPerSqDeg(5.8, 90)).toBeGreaterThan(0.03);
    expect(starCountPerSqDeg(5.8, 20)).toBeLessThan(0.3);
  });

  it('같은 하늘 위치에는 대상·시야·한계등급과 상관없이 같은 모의 별이 생긴다', () => {
    const c1 = sphToVec(83.8, -5.4);
    const c2 = sphToVec(83.95, -5.3);
    const wide = syntheticFieldStars(c1, 2400, 13);
    expect(syntheticFieldStars(c1, 2400, 13)).toEqual(wide);
    expect(wide.every((s) => s.synthetic === true)).toBe(true);
    const narrow = syntheticFieldStars(c2, 900, 13);
    expect(narrow.length).toBeGreaterThan(5);
    const project2 = tangentPlane(c2);
    for (const s of narrow) {
      const match = wide.find((w) => w.mag === s.mag && w.bv === s.bv);
      expect(match).toBeDefined();
      const v1 = deproject(c1, match!.x, match!.y);
      expect(angleBetween(v1, deproject(c2, s.x, s.y)) * 3600).toBeLessThan(0.01);
      const p = project2(v1)!;
      expect(Math.hypot(p.x - s.x, p.y - s.y)).toBeLessThan(0.01);
    }
    // 한계등급을 낮추면 어두운 별만 빠진다
    const shallow = syntheticFieldStars(c1, 2400, 10);
    expect([...shallow]).toEqual(wide.filter((s) => s.mag <= 10));
  });

  it('개수는 모형과 맞고, 은하면 쪽·깊은 한계등급에서 많아진다', () => {
    const radius = 3600;
    const area = 2 * Math.PI * (1 - Math.cos(Math.PI / 180)) * (180 / Math.PI) ** 2;
    const count = (ra: number, dec: number, limit: number) => syntheticFieldStars(sphToVec(ra, dec), radius, limit).length;
    const pole = sphToVec(192.85948, 27.12825);
    const expected = area * (starCountPerSqDeg(13, 90) - starCountPerSqDeg(5.8, 90));
    const got = syntheticFieldStars(pole, radius, 13).length;
    expect(Math.abs(got - expected)).toBeLessThan(5 * Math.sqrt(expected));
    // 데네브 근처(b ≈ +2°) > 은하 북극
    expect(count(310.36, 45.28, 13)).toBeGreaterThan(1.5 * got);
    expect(count(192.86, 27.13, 14)).toBeGreaterThan(got);
  });

  it('최대 개수를 넘으면 밝은 별부터 남기고 잘라낸 수를 알린다', () => {
    const c = sphToVec(310.36, 45.28);
    const full = syntheticFieldStars(c, 1800, 13);
    const capped = syntheticFieldStars(c, 1800, 13, { maxStars: 50 });
    expect(full.dropped).toBe(0);
    expect(capped.length).toBe(50);
    expect(capped.dropped).toBe(full.length - 50);
    expect(capped.estimated).toBe(false);
    const faintestKept = Math.max(...capped.map((s) => s.mag));
    expect(full.filter((s) => s.mag <= faintestKept).length).toBe(50);
    // 아주 넓은 시야는 만들기 전에 깊이를 줄이고 잘라낸 수를 어림한다
    const huge = syntheticFieldStars(c, 10 * 3600, 16, { maxStars: 100 });
    expect(huge.length).toBe(100);
    expect(huge.estimated).toBe(true);
    expect(huge.dropped).toBeGreaterThan(10000);
  });
});

describe('대상 연동', () => {
  it('모듈 C 영상에 실제 이중성의 반성을 함께 그린다', () => {
    const state = createState();
    state.selection = { kind: 'star', hip: 95947 };
    const target = observingTarget(state);
    const e: Exposure = {
      scope: { ...state.instrument.scope }, camera: defaultCamera(), target,
      sky: { targetAlt: 60, sunAlt: -25, moonAlt: -12, moonLight: 0.2 }, time: state.clock.time, place: '서울',
    };
    const image = expectedImage(e);
    const sum = image.source.reduce((s, v) => s + v, 0);
    expect(sum).toBeCloseTo(image.model.targetRate + image.model.starRate(5.11), 6);
    const single = expectedImage({ ...e, target: { ...target, components: undefined } });
    expect(single.source.reduce((s, v) => s + v, 0)).toBeCloseTo(single.model.targetRate, 6);
    // 화면 밖의 알코르(708″)는 그리지 않는다
    state.selection = { kind: 'star', hip: 65378 };
    const mizar = expectedImage({ ...e, target: observingTarget(state) });
    expect(mizar.source.reduce((s, v) => s + v, 0)).toBeCloseTo(mizar.model.targetRate + mizar.model.starRate(3.95), 6);
  });

  it('대상 목록은 연습용·이중성·성단·태양계·밝은 별로 묶이고 값은 한 번씩만 나온다', () => {
    const state = createState();
    state.selection = { kind: 'star', hip: 95947 };
    const html = targetControl(state);
    const groups = [...html.matchAll(/<optgroup label="([^"]+)">/g)].map((m) => m[1]);
    expect(groups).toEqual(['연습용', '이중성', '성단', '태양계', '밝은 별']);
    const values = [...html.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(values).size).toBe(values.length);
    expect(values).toContain('pair');
    expect(values).toContain('field');
    expect(values).toContain('hip17702');
    expect(values).toContain('Jupiter');
    expect(html.match(/selected/g)).toHaveLength(1);
    expect(html).toMatch(/<option value="hip95947" selected>알비레오/);
    state.selection = { kind: 'star', hip: 88 };
    expect(targetControl(state)).toMatch(/<optgroup label="고른 별"><option value="hip88" selected>HIP 88/);
    state.instrument.practice = 'pair';
    expect(targetControl(state)).toMatch(/<option value="pair" selected>/);
    expect(targetControl(state)).toContain('data-key="separation"');
  });
});
