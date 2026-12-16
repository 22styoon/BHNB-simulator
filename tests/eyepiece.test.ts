// 접안 시야(src/views/eyepiece.ts)의 순수 계산 부분 검사. 캔버스 그리기는 개발 페이지(dev/eyepiece.html)에서 눈으로 확인한다.
import { describe, expect, it } from 'vitest';
import * as Astronomy from 'astronomy-engine';
import { closestPair } from '../src/engine/doubles';
import { observingTarget, type Target } from '../src/engine/observation';
import { ARCSEC, defaultTelescope, defocusBlurArcsec, optics, type Telescope } from '../src/engine/optics';
import { OBLATE_RADII_KM, saturnRings } from '../src/engine/planet-detail';
import { firstDarkRingArcsec, type PsfOptions } from '../src/engine/psf';
import { createState } from '../src/state';
import {
  CATALOG_LIMIT, chromaticDisplayWeight, compassVectors, jupiterShadows, niceSpan, paToAngle, PROFILE_ASPECT, profileSpan, profileStars,
  psfExtentArcsec, ringGeometry, shortExposureSeeing, starGain, targetStars, tone, viewOptics,
} from '../src/views/eyepiece';

const scope = (over: Partial<Telescope> = {}): Telescope => ({ ...defaultTelescope(), ...over });

const starTarget = (hip: number): Target => {
  const state = createState();
  state.selection = { kind: 'star', hip };
  return observingTarget(state);
};
const pairTarget = (sep: number): Target => {
  const state = createState();
  state.instrument.practice = 'pair';
  state.instrument.separation = sep;
  return observingTarget(state);
};
const VEGA = 91262, EPS_LYR = 91919, ALBIREO = 95947;

describe('viewOptics: 망원경 설정 → 접안 시야 광학 값', () => {
  it('반사식은 거미발 4개와 가운데 가림, 굴절식은 둘 다 없다', () => {
    const newton = viewOptics(scope({ design: 'newton', aperture: 200, focal: 1200, eyepiece: 10 }));
    expect(newton.psf.spider).toBe(4);
    expect(newton.reflector).toBe(true);
    expect(newton.psf.obstruction).toBeGreaterThan(0);
    const kepler = viewOptics(scope());
    expect(kepler.psf.spider).toBe(0);
    expect(kepler.reflector).toBe(false);
  });

  it('색수차는 optics().chromaticRB 값을 그대로 쓴다(사출동공 7 mm 이하)', () => {
    for (const objective of ['singlet', 'achromat', 'apo'] as const) {
      const s = scope({ objective });
      const o = optics(s);
      expect(o.pupil).toBeLessThanOrEqual(7);
      const v = viewOptics(s);
      expect(v.psf.chromaticArcsec).toEqual({ r: o.chromaticRB.r, b: o.chromaticRB.b });
      expect(v.chromaticArcsec).toBeCloseTo(o.chromaticBlur, 12);
    }
    // 단렌즈 > 색지움 > 아포
    const blur = (objective: 'singlet' | 'achromat' | 'apo') => viewOptics(scope({ objective })).chromaticArcsec;
    expect(blur('singlet')).toBeGreaterThan(blur('achromat'));
    expect(blur('achromat')).toBeGreaterThan(blur('apo'));
  });

  it('초점 어긋남: 접안렌즈를 빼면(+) psf 규약의 음수(초점 바깥), 크기는 defocusBlurArcsec', () => {
    const s = scope();
    const out = viewOptics(s, { focusOffsetMm: 1 });
    const inside = viewOptics(s, { focusOffsetMm: -1 });
    expect(out.defocusArcsec).toBeLessThan(0);
    expect(inside.defocusArcsec).toBeGreaterThan(0);
    expect(Math.abs(out.defocusArcsec)).toBeCloseTo(defocusBlurArcsec(s, 1), 9);
    expect(out.psf.defocusArcsec).toBe(out.defocusArcsec);
    expect(viewOptics(s).defocusArcsec).toBe(0);
    expect(viewOptics(s, { focusOffsetMm: Number.NaN }).defocusArcsec).toBe(0);
  });

  it('사출동공이 7 mm를 넘으면 별상은 줄어든 유효 구경으로 계산한다', () => {
    const s = scope({ aperture: 100, focal: 400, eyepiece: 40 }); // 10×, 사출동공 10 mm
    const o = optics(s);
    expect(o.pupil).toBeGreaterThan(7);
    const v = viewOptics(s);
    expect(v.apertureMm).toBeCloseTo(o.effective, 9);
    expect(v.psf.apertureMm).toBeLessThan(100);
  });

  it('흔들림을 켜면 상 이동만큼 시상 흐림을 줄인다(정지 시상의 절반 아래로는 줄이지 않음)', () => {
    const s = scope({ seeing: 2 });
    expect(viewOptics(s).psf.seeingArcsec).toBe(2);
    const moving = viewOptics(s, { motion: { dx: 0.3, dy: -0.2, twinkle: 1.1 } }).psf.seeingArcsec;
    expect(moving).toBeLessThan(2);
    expect(moving).toBeGreaterThanOrEqual(1);
    expect(shortExposureSeeing(0, 100)).toBe(0);
    for (const see of [0.5, 1, 2, 4]) {
      for (const d of [60, 100, 300]) {
        const v = shortExposureSeeing(see, d);
        expect(v).toBeLessThan(see);
        expect(v).toBeGreaterThanOrEqual(0.5 * see - 1e-12);
      }
    }
  });

  it('갈릴레이식만 정립상', () => {
    expect(viewOptics(scope({ design: 'galileo', aperture: 50, focal: 600, eyepiece: 20 })).galileo).toBe(true);
    expect(viewOptics(scope()).galileo).toBe(false);
  });
});

describe('psfExtentArcsec: 별상 스프라이트 크기', () => {
  const base: PsfOptions = { apertureMm: 100, obstruction: 0, seeingArcsec: 1, defocusArcsec: 0, chromaticArcsec: 0, spider: 0 };
  const ld = 630e-6 / 100 * ARCSEC;
  it('회절 날개 30 λ/D 이상, 초점 흐림·시상·거미발에 따라 커진다', () => {
    // 100 mm에서 30 λ/D ≈ 39″. 그보다 큰 흐림에서 늘어나는지 본다
    expect(psfExtentArcsec(base)).toBeGreaterThanOrEqual(30 * ld - 1e-9);
    expect(psfExtentArcsec({ ...base, defocusArcsec: 100 })).toBeGreaterThan(psfExtentArcsec(base));
    expect(psfExtentArcsec({ ...base, defocusArcsec: -100 })).toBeCloseTo(psfExtentArcsec({ ...base, defocusArcsec: 100 }), 9);
    expect(psfExtentArcsec({ ...base, seeingArcsec: 20 })).toBeGreaterThan(psfExtentArcsec(base));
    expect(psfExtentArcsec({ ...base, spider: 4, obstruction: 0.25 })).toBeGreaterThan(psfExtentArcsec({ ...base, obstruction: 0.25 }));
    expect(psfExtentArcsec({ ...base, chromaticArcsec: { r: 30, b: 100 } })).toBeGreaterThan(psfExtentArcsec(base));
  });
});

describe('화면 방향(§3 규약)', () => {
  it('도립상은 북쪽이 아래·동쪽이 오른쪽, 갈릴레이식(정립상)은 북쪽 위·동쪽 왼쪽', () => {
    const inv = compassVectors(false), up = compassVectors(true);
    expect(inv.north).toEqual({ x: 0, y: 1 });
    expect(inv.east).toEqual({ x: 1, y: 0 });
    expect(up.north).toEqual({ x: 0, y: -1 });
    expect(up.east).toEqual({ x: -1, y: 0 });
  });

  it('paToAngle: 위치각 단위 벡터 (−sin PA, −cos PA)의 캔버스 각', () => {
    expect(paToAngle(0)).toBeCloseTo(-Math.PI / 2, 12);
    expect(Math.abs(paToAngle(90))).toBeCloseTo(Math.PI, 12);
    for (const pa of [0, 33, 90, 145, 200, 271, 359]) {
      const a = paToAngle(pa), r = pa * Math.PI / 180;
      expect(Math.cos(a)).toBeCloseTo(-Math.sin(r), 12);
      expect(Math.sin(a)).toBeCloseTo(-Math.cos(r), 12);
    }
  });
});

describe('토성 고리 기울기(실제 값)', () => {
  it('2027년 초에는 거의 옆모습, 2032년 초에는 크게 열린다', () => {
    const g27 = ringGeometry(Date.UTC(2027, 0, 15, 12));
    const g32 = ringGeometry(Date.UTC(2032, 0, 15, 12));
    expect(Math.abs(g27.tiltDeg)).toBeGreaterThan(3);
    expect(Math.abs(g27.tiltDeg)).toBeLessThan(10);
    expect(Math.abs(g32.tiltDeg)).toBeGreaterThan(24);
    expect(Math.abs(g32.tiltDeg)).toBeLessThan(28);
    for (const g of [g27, g32]) {
      expect(g.minorRatio).toBeCloseTo(Math.abs(Math.sin(g.tiltDeg * Math.PI / 180)), 12);
      // 고리의 긴 축은 자전축(극 방향)에 수직
      expect(Math.cos(g.rotation - paToAngle(g.polePA))).toBeCloseTo(0, 9);
      expect([1, -1]).toContain(g.frontSide);
    }
  });

  it('planet-detail.saturnRings 값을 그대로 쓴다(고정 18° 아님)', () => {
    const t = Date.UTC(2029, 5, 1);
    const r = saturnRings(t), g = ringGeometry(t);
    expect(g.tiltDeg).toBe(r.tiltDeg);
    expect(g.polePA).toBe(r.polePA);
  });
});

describe('목성 위성 그림자', () => {
  it('한 달 동안 그림자가 여러 번 생기고, 모두 목성 원반 안에 있다', () => {
    const start = Date.UTC(2027, 0, 1);
    let found = 0;
    const ids = new Set<string>();
    for (let h = 0; h < 31 * 24; h += 1) {
      const t = start + h * 3600e3;
      const shadows = jupiterShadows(t);
      if (!shadows.length) continue;
      const g = Astronomy.GeoVector(Astronomy.Body.Jupiter, new Date(t), true);
      const radiusArcsec = OBLATE_RADII_KM.Jupiter.equatorial / (g.Length() * Astronomy.KM_PER_AU) * ARCSEC;
      for (const s of shadows) {
        expect(Math.hypot(s.x, s.y)).toBeLessThan(radiusArcsec * 1.001);
        ids.add(s.id);
        found++;
      }
    }
    expect(found).toBeGreaterThan(10);
    expect(ids.has('io')).toBe(true);
  });
});

describe('대상 별과 확대 창', () => {
  it('모의 이중성: 같은 밝기 두 별이 ±각거리/2', () => {
    const t = pairTarget(2.5);
    const stars = targetStars(t);
    expect(stars).toHaveLength(2);
    expect(stars[0].x).toBeCloseTo(-1.25, 12);
    expect(stars[1].x).toBeCloseTo(1.25, 12);
    expect(stars[0].mag).toBe(stars[1].mag);
    const p = profileStars(t);
    expect(p.sep).toBe(2.5);
    expect(p.axis).toEqual({ x: 1, y: 0 });
  });

  it('홑별은 하나, 행성은 없음', () => {
    expect(targetStars(starTarget(VEGA))).toHaveLength(1);
    const state = createState();
    state.selection = { kind: 'body', id: 'Jupiter' };
    const jupiter = observingTarget(state);
    expect(targetStars(jupiter)).toHaveLength(0);
    expect(profileStars(jupiter).stars).toHaveLength(1); // 점광원 별상 하나
    expect(profileStars(jupiter).sep).toBe(0);
  });

  it('실제 다중성: 구성 별을 한 번씩, 확대 창은 가장 가까운 쌍의 가운데가 중심', () => {
    for (const hip of [EPS_LYR, ALBIREO]) {
      const t = starTarget(hip);
      const comps = t.components!;
      expect(comps.length).toBeGreaterThan(1);
      const stars = targetStars(t);
      expect(stars).toHaveLength(comps.length);
      expect(new Set(stars.map((s) => s.label)).size).toBe(comps.length);
      const p = profileStars(t);
      const [a, b] = closestPair(comps)!;
      expect(p.sep).toBeCloseTo(Math.hypot(b.x - a.x, b.y - a.y), 9);
      expect(Math.hypot(p.axis.x, p.axis.y)).toBeCloseTo(1, 12);
      const pa = p.stars.find((s) => s.label === a.label)!, pb = p.stars.find((s) => s.label === b.label)!;
      expect(pa.x + pb.x).toBeCloseTo(0, 9);
      expect(pa.y + pb.y).toBeCloseTo(0, 9);
    }
  });

  it('확대 창 폭: 첫 어두운 고리의 4배 이상, 쌍 각거리의 2배 이상, 쌍이 영상 높이에도 들어간다', () => {
    const cases: [Telescope, Target][] = [
      [scope({ aperture: 60 }), pairTarget(2.5)],
      [scope({ aperture: 200 }), pairTarget(2.5)],
      [scope({ aperture: 200, focal: 1600, eyepiece: 5, objective: 'apo', seeing: 0 }), starTarget(VEGA)],
      [scope({ design: 'newton', aperture: 200, focal: 1200, eyepiece: 6 }), starTarget(EPS_LYR)],
      [scope({ eyepiece: 32 }), starTarget(EPS_LYR)],
      [scope(), starTarget(ALBIREO)],
    ];
    for (const [s, t] of cases) {
      const span = profileSpan(s, t);
      const v = viewOptics(s);
      const ring = firstDarkRingArcsec(v.apertureMm, 550, v.psf.obstruction);
      const p = profileStars(t);
      expect(span).toBeGreaterThanOrEqual(4 * ring);
      expect(span).toBeGreaterThanOrEqual(2 * p.sep);
      // 영상 높이(span × aspect) 안에 쌍의 세로 거리가 여유 있게 들어간다
      expect(span * PROFILE_ASPECT).toBeGreaterThanOrEqual(p.sep * Math.abs(p.axis.y) * 2 - 1e-9);
    }
  });

  it('초점을 흐리면 확대 창 폭이 흐림 원을 담도록 넓어진다', () => {
    const s = scope({ aperture: 200, focal: 1600, eyepiece: 5, objective: 'apo', seeing: 0 });
    const t = starTarget(VEGA);
    const sharp = profileSpan(s, t);
    const blurred = profileSpan(s, t, { focusOffsetMm: 1 });
    expect(blurred).toBeGreaterThan(sharp);
    expect(blurred).toBeGreaterThanOrEqual(1.3 * defocusBlurArcsec(s, 1) - 1e-9);
  });

  it('niceSpan: 1·1.2·1.5·2·2.5·3·4·5·6·8 × 10ⁿ로 올림', () => {
    expect(niceSpan(1)).toBe(1);
    expect(niceSpan(7)).toBe(8);
    expect(niceSpan(8.5)).toBeCloseTo(10, 12);
    expect(niceSpan(0.013)).toBeCloseTo(0.015, 12);
    expect(niceSpan(81)).toBeCloseTo(100, 9);
    expect(niceSpan(0)).toBe(1);
    expect(niceSpan(Number.NaN)).toBe(1);
    let prev = 0;
    for (let x = 0.05; x < 500; x *= 1.07) {
      const n = niceSpan(x);
      expect(n).toBeGreaterThanOrEqual(x * (1 - 1e-9));
      expect(n).toBeLessThanOrEqual(x * 1.34); // 가장 넓은 간격은 6 → 8
      expect(n).toBeGreaterThanOrEqual(prev);
      prev = n;
    }
  });
});

describe('밝기 곡선', () => {
  it('tone: 바닥 아래는 0, 포화에서 1, 그 사이는 증가', () => {
    expect(tone(0)).toBe(0);
    expect(tone(0.2)).toBe(0);
    expect(tone(600)).toBeCloseTo(1, 12);
    expect(tone(1e6)).toBe(1);
    let prev = -1;
    for (let u = 0.31; u < 600; u *= 1.3) {
      const t = tone(u);
      expect(t).toBeGreaterThan(prev);
      expect(t).toBeGreaterThan(0);
      expect(t).toBeLessThanOrEqual(1);
      prev = t;
    }
  });

  it('starGain: 한계등급 별이 기준, 밝을수록 커지되 5등급보다 밝은 쪽은 차이를 줄인다', () => {
    const lim = 12;
    expect(starGain(lim - 5, lim) / starGain(lim, lim)).toBeCloseTo(100, 9);
    const ratio = starGain(lim - 10, lim) / starGain(lim - 5, lim);
    expect(ratio).toBeGreaterThan(1);
    expect(ratio).toBeLessThan(100);
    expect(starGain(lim + 1, lim)).toBeLessThan(starGain(lim, lim));
    expect(CATALOG_LIMIT).toBeGreaterThan(5);
  });
});

describe('표시용 색 보정 세기(chromaticDisplayWeight)', () => {
  it('초점이 맞으면 1, 초점 흐림 원이 별상 크기의 3배를 넘으면 0(초점 안·밖 색 테두리는 그대로)', () => {
    const at = (focusOffsetMm: number) => chromaticDisplayWeight(viewOptics(scope(), { focusOffsetMm }).psf);
    expect(at(0)).toBe(1);
    expect(at(0.05)).toBe(1); // 흐림 원이 시상보다 작다
    expect(at(1)).toBe(0);    // 100 mm f/8에서 1 mm = 약 32″ 흐림
    expect(at(-1)).toBe(0);
    const mid = at(0.15);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
  });
});
