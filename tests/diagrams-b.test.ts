import { describe, it, expect } from 'vitest';
import { DESIGNS, ELEMENTS, OBJECTIVES, defaultTelescope, optics, type ElementType, type Objective, type Telescope } from '../src/engine/optics';
import { assemblyDiagram as drawAssembly, assemblyGeometry, benchDiagram, type AssemblyOptions } from '../src/views/optical-diagrams';

const designs = Object.keys(DESIGNS) as Telescope['design'][];
const objectives = Object.keys(OBJECTIVES) as Objective[];
const offsets = [-5, -1, -0.1, 0, 0.1, 1, 5];
const barlows = [1, 2, 3];
// 기본값이 바뀌어도 글자 검사가 깨지지 않도록 F 800 mm, 접안 8 mm를 고정한다.
const scope = (p: Partial<Telescope> = {}): Telescope => ({ ...defaultTelescope(), focal: 800, eyepiece: 8, ...p });
// 슬라이더 범위의 양 끝(구경 40~300, 초점거리 300~2400, 접안 3~40 mm)
const extremes: Partial<Telescope>[] = [
  {}, { aperture: 40, focal: 300, eyepiece: 3 }, { aperture: 300, focal: 300, eyepiece: 40 },
  { aperture: 300, focal: 2400, eyepiece: 40 }, { aperture: 40, focal: 2400, eyepiece: 3 },
];

/** 그림과 그 아래에 적는 글을 이은 것 */
const assemblyDiagram = (s: Telescope, opts?: AssemblyOptions) => {
  const { svg, notes } = drawAssembly(s, opts);
  return svg + notes;
};

/** 여는 태그와 닫는 태그가 짝을 이루는지(간단한 검사) */
function balanced(svg: string) {
  const stack: string[] = [];
  for (const [, close, tag, self] of svg.matchAll(/<(\/?)([a-zA-Z]+)\b[^>]*?(\/?)>/g)) {
    if (self) continue;
    if (close) { if (stack.pop() !== tag) return false; } else stack.push(tag);
  }
  return stack.length === 0;
}
function attr(svg: string, role: string, name: string): number {
  const tag = svg.match(new RegExp(`<[^>]*data-role="${role}"[^>]*>`))?.[0] ?? '';
  return Number(tag.match(new RegExp(`\\s${name}="(-?[\\d.]+)"`))?.[1]);
}

describe('망원경 조립 그림 · 값 검사', () => {
  it('모든 광학계 × 대물렌즈 × 바로 렌즈 × 초점 이동 × 장비 끝값에서 NaN·Infinity·undefined가 없다', () => {
    for (const design of designs) for (const objective of objectives) for (const barlow of barlows)
      for (const ext of extremes) for (const focusOffsetMm of offsets) for (const showChromatic of [false, true]) {
        const s = scope({ design, objective, barlow, ...ext });
        const svg = assemblyDiagram(s, { focusOffsetMm, showChromatic });
        expect(svg).not.toMatch(/NaN|Infinity|undefined/);
        expect(balanced(svg)).toBe(true);
        expect(svg).toContain('viewBox="0 0 920 520"');
        expect(svg).toContain('aria-label="망원경 내부 광선 경로"');
      }
  });

  it('옵션 없이 부르던 예전 방식도 그대로 그린다', () => {
    for (const design of designs) expect(assemblyDiagram(scope({ design }))).toContain('초점이 맞았을 때');
  });
});

describe('초점 조절(접안렌즈 위치)', () => {
  it('정초점이면 나가는 빛이 모두 평행하다(기울기가 같다)', () => {
    for (const design of designs) for (const barlow of barlows) for (const ext of extremes) {
      const g = assemblyGeometry(scope({ design, barlow, ...ext }), { focusOffsetMm: 0 });
      expect(g.shiftPx).toBe(0);
      for (const r of g.rays) expect(Math.abs(r.outSlope)).toBeLessThan(1e-9);
    }
  });

  it('바깥으로 빼면(+) 모이고, 안으로 넣으면(−) 퍼진다 · 갈릴레이식과 반사식도 같다', () => {
    for (const design of designs) for (const barlow of barlows) for (const delta of [0.1, 1, 5]) {
      const out = assemblyGeometry(scope({ design, barlow }), { focusOffsetMm: delta });
      const inn = assemblyGeometry(scope({ design, barlow }), { focusOffsetMm: -delta });
      expect(out.eyeU).toBeGreaterThan(out.eyeU0); // 바깥 = 빛이 나가는 쪽
      expect(inn.eyeU).toBeLessThan(inn.eyeU0);
      for (const r of out.rays) expect(r.eyeV * r.outSlope).toBeLessThan(0); // 광축 쪽으로 기움 = 모임
      for (const r of inn.rays) expect(r.eyeV * r.outSlope).toBeGreaterThan(0); // 광축에서 멀어짐 = 퍼짐
    }
  });

  it('근축 추적: 초점이 어긋나도 나가는 광선은 한 점(실상 또는 허상)에서 만나고, 얇은 렌즈 식과 맞는다', () => {
    for (const design of designs) for (const delta of [-5, -1, 1, 5]) {
      const g = assemblyGeometry(scope({ design }), { focusOffsetMm: delta });
      const cross = g.rays.map((r) => g.eyeU - r.eyeV / r.outSlope);
      for (const c of cross) expect(c).toBeCloseTo(cross[0], 6);
      // 접안렌즈에서 본 물체(중간상) 거리 s, 상 거리 s' = s·f/(s − f). f는 그림 축척의 접안 초점거리
      const f = g.eyeFocalPx;
      const sObj = g.apex - g.eyeU; // 볼록: 음수(렌즈 앞의 실물체), 오목: 양수(렌즈 뒤의 허물체)
      const image = 1 / (1 / f + 1 / sObj);
      expect(cross[0] - g.eyeU).toBeCloseTo(image, 6);
      // 실제 접안렌즈의 출사 버전스 부호: 볼록 δ/(fe(fe+δ)), 오목 δ/(fe(fe−δ)) → δ와 같은 부호(+ 모임)
      const fe = 8;
      const real = g.eyeFocalPx > 0 ? delta / (fe * (fe + delta)) : delta / (fe * (fe - delta));
      if (Math.abs(delta) < fe) expect(Math.sign(real)).toBe(Math.sign(delta));
      expect(Math.sign(1 / image)).toBe(Math.sign(delta));
    }
  });

  it('그림에는 상태와 과장 표시를 적는다', () => {
    const at = (d: number) => assemblyDiagram(scope(), { focusOffsetMm: d });
    expect(at(0)).toContain('나가는 빛이 평행해요');
    expect(at(0)).not.toContain('과장해 그림');
    expect(at(1.2)).toMatch(/바깥으로 1\.2 mm 뺐을 때: 나가는 빛이 모여요/);
    expect(at(-0.5)).toMatch(/안으로 0\.5 mm 넣었을 때: 나가는 빛이 퍼져요/);
    expect(at(1.2)).toContain('초점 이동은 과장해 그림');
    expect(at(1.2)).toContain('렌즈 사이 거리 809.2 mm');
  });
});

describe('사출동공', () => {
  it('접안렌즈에서 아이 릴리프 × 접안 축척만큼 떨어진 곳에 그린다', () => {
    for (const design of designs) for (const barlow of barlows) for (const ext of extremes) for (const focusOffsetMm of [0, 2]) {
      const s = scope({ design, barlow, ...ext });
      const o = optics(s);
      const g = assemblyGeometry(s, { focusOffsetMm });
      expect(g.kx * s.eyepiece).toBeCloseTo(Math.abs(g.eyeFocalPx), 9);
      expect(g.pupilU - g.eyeU).toBeCloseTo(o.eyeRelief * g.kx, 9);
      const svg = assemblyDiagram(s, { focusOffsetMm });
      const [x, y] = g.frame.map(g.pupilU, 0);
      if (design === 'newton') expect(attr(svg, 'exit-pupil', 'cy')).toBeCloseTo(y, 1);
      else expect(attr(svg, 'exit-pupil', 'cx')).toBeCloseTo(x, 1);
      expect(attr(svg, 'exit-pupil', 'data-u') - attr(svg, 'eyepiece', 'data-u')).toBeCloseTo(o.eyeRelief * g.kx, 0);
    }
  });

  it('케플러·반사식은 접안렌즈 뒤의 실제 동공, 갈릴레이식은 경통 안쪽의 허상(점선)이다', () => {
    for (const design of designs) {
      const s = scope({ design });
      const g = assemblyGeometry(s);
      const svg = assemblyDiagram(s);
      const tag = svg.match(/<ellipse[^>]*data-role="exit-pupil"[^>]*>/)![0];
      if (design === 'galileo') {
        expect(g.pupilU).toBeLessThan(g.eyeU);
        expect(tag).toContain('stroke-dasharray');
        expect(svg).toContain('허상');
      } else {
        expect(g.pupilU).toBeGreaterThan(g.eyeU);
        expect(tag).not.toContain('stroke-dasharray');
      }
      expect(svg).toContain(`사출동공 ${optics(s).pupil.toFixed(2)} mm`);
      expect(attr(svg, 'eye-pupil', 'r')).toBe(21); // 지름 7 mm 눈동자
      // 점선은 실제 빛이 없는 곳에만 쓴다
      expect(svg.includes('stroke-dasharray')).toBe(design === 'galileo');
    }
  });
});

describe('바로 렌즈', () => {
  it('초점 앞의 오목 렌즈가 원뿔을 1/b로 늦추고 초점을 뒤로 민다', () => {
    for (const design of designs) for (const barlow of [2, 3]) {
      const g = assemblyGeometry(scope({ design, barlow }));
      expect(g.barlowU).not.toBeNull();
      expect(g.barlowFocalPx!).toBeLessThan(0);
      expect(g.barlowU!).toBeLessThan(g.apex0);
      expect(g.apex - g.apex0).toBeCloseTo((barlow - 1) * (g.apex0 - g.barlowU!), 9);
      for (const r of g.rays) {
        const before = -r.path[0][1] / g.apex0;
        const at = r.path.findIndex(([u]) => u === g.barlowU);
        const [[u1, v1], [u2, v2]] = [r.path[at], r.path[at + 1]];
        expect((v2 - v1) / (u2 - u1)).toBeCloseTo(before / barlow, 9);
      }
      const svg = assemblyDiagram(scope({ design, barlow }));
      expect(svg).toContain(`바로 렌즈 ${barlow}×`);
      expect(svg).toContain(`유효 초점거리 800 × ${barlow} = ${800 * barlow} mm`);
    }
    expect(assemblyGeometry(scope()).barlowU).toBeNull();
    expect(assemblyDiagram(scope())).not.toContain('바로 렌즈');
  });
});

describe('색수차 확대 그림', () => {
  it('단렌즈는 파랑이 대물렌즈에 가장 가깝고 빨강이 가장 멀다', () => {
    const g = assemblyGeometry(scope({ objective: 'singlet' }));
    expect(g.chromatic.blue).toBeLessThan(g.chromatic.green);
    expect(g.chromatic.green).toBeLessThan(g.chromatic.red);
    const svg = assemblyDiagram(scope({ objective: 'singlet' }), { showChromatic: true });
    expect(attr(svg, 'focus-blue', 'cx')).toBeLessThan(attr(svg, 'focus-green', 'cx'));
    expect(attr(svg, 'focus-green', 'cx')).toBeLessThan(attr(svg, 'focus-red', 'cx'));
    expect(svg).toContain('과장해 그림');
  });

  it('색지움·아포는 빨강·파랑이 함께, 초록이 조금 앞에 모이고, 간격은 단렌즈 ≫ 색지움 > 아포', () => {
    for (const design of ['kepler', 'galileo'] as const) for (const focal of [300, 800, 2400]) {
      const spread = (objective: Objective) => assemblyGeometry(scope({ design, focal, objective })).chromatic.spreadPx;
      expect(spread('singlet')).toBeGreaterThan(2 * spread('achromat'));
      expect(spread('achromat')).toBeGreaterThan(spread('apo'));
      expect(spread('apo')).toBeGreaterThan(0);
      for (const objective of ['achromat', 'apo'] as const) {
        const c = assemblyGeometry(scope({ design, focal, objective })).chromatic;
        expect(c.blue).toBe(c.red);
        expect(c.green).toBeLessThan(c.red);
      }
    }
  });

  it('거울(반사식)은 모든 색이 한 점에 모인다', () => {
    for (const design of ['newton', 'cassegrain'] as const) {
      const c = assemblyGeometry(scope({ design, objective: 'singlet' })).chromatic;
      expect(c).toMatchObject({ objective: null, shiftMm: 0, spreadPx: 0, blue: 0, green: 0, red: 0 });
      const svg = assemblyDiagram(scope({ design }), { showChromatic: true });
      expect(svg).toContain('모든 색이 한 점에');
      expect(attr(svg, 'focus-blue', 'cx')).toBe(attr(svg, 'focus-red', 'cx'));
    }
  });

  it('끄면 그리지 않는다', () => {
    const svg = assemblyDiagram(scope({ objective: 'singlet' }));
    expect(svg).not.toContain('chromatic-inset');
    expect(svg).not.toContain('focus-blue');
  });
});

/** 그림 속 이름표와 광선. 이름표의 자리는 넉넉하게 어림한다 */
const texts = (svg: string) => [...svg.matchAll(/<text x="([-\d.]+)" y="([-\d.]+)"[^>]*?text-anchor="(\w+)" font-size="(\d+)"[^>]*>([^<]+)</g)]
  .map(([, x, y, anchor, size, name]) => {
    const w = [...name].reduce((sum, ch) => sum + (/[가-힣]/.test(ch) ? 0.92 : ch === ' ' ? 0.3 : 0.6), 0) * +size;
    const left = anchor === 'start' ? +x : anchor === 'end' ? +x - w : +x - w / 2;
    return { name, left, right: left + w, top: +y - 0.75 * +size, bottom: +y + 0.1 * +size };
  });

describe('그림을 놓일 자리에 맞춘다', () => {
  const sizes = [{ width: 985, height: 600 }, { width: 932, height: 330 }, { width: 754, height: 420 }, { width: 350, height: 270 }];
  it('이름표가 그림 밖으로 나가지 않고 서로 겹치지 않는다', () => {
    for (const size of sizes) {
      const figures = [
        ...designs.flatMap((design) => barlows.flatMap((barlow) => [70, 100, 200, 300].flatMap((aperture) => [false, true].map((showChromatic) =>
          ({ what: `${design} ${barlow}× ${aperture} mm`, svg: drawAssembly(scope({ design, barlow, aperture }), { size, showChromatic }).svg }))))),
        ...(Object.keys(ELEMENTS) as ElementType[]).flatMap((type) => [5, 12, 25].flatMap((f) => [3, 7, 12, 14, 24, 30, 50].map((d) =>
          ({ what: `${type} ${f} cm, 물체 ${d} cm`, svg: benchDiagram(type, d, f, size).svg })))),
      ];
      for (const { what, svg } of figures) {
        const all = texts(svg);
        for (const [i, a] of all.entries()) {
          const at = `${size.width}×${size.height} ${what}: ${a.name}`;
          expect(a.left, at).toBeGreaterThanOrEqual(0);
          expect(a.right, at).toBeLessThanOrEqual(size.width);
          expect(a.top, at).toBeGreaterThanOrEqual(0);
          expect(a.bottom, at).toBeLessThanOrEqual(size.height);
          for (const b of all.slice(i + 1)) {
            expect(a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom, `${at} / ${b.name}`).toBe(false);
          }
        }
      }
    }
  });

  it('광학대의 셋째 광선은 상의 끝 높이로 나란히 나가고, 렌즈를 벗어나면 긋지 않는다', () => {
    expect(benchDiagram('convexLens', 30, 12).notes).toContain('초점을 지나서 온 빛');
    expect(benchDiagram('concaveLens', 30, 12).notes).toContain('렌즈 너머의 초점을 향하는 빛');
    expect(benchDiagram('convexMirror', 30, 12).notes).toContain('거울 뒤의 초점을 향하는 빛');
    expect(benchDiagram('convexLens', 12, 12).notes).not.toContain('초점을 지나서 온 빛'); // 초점 위: 상이 없다
    expect(benchDiagram('convexLens', 30, 12).svg).not.toContain('stroke-dasharray'); // 실상에는 연장선이 없다
    expect(benchDiagram('convexLens', 7, 12).svg).toContain('stroke-dasharray');
  });
});

describe('광학대 초점 표시', () => {
  it('렌즈는 양쪽 초점을 모두 F로, 거울은 F 하나만 적는다', () => {
    for (const type of Object.keys(ELEMENTS) as ElementType[]) {
      const { svg, result } = benchDiagram(type, 20, 10);
      const count = svg.match(/>F</g)?.length ?? 0;
      expect(svg).not.toContain('F′');
      expect(count).toBe(result.mirror ? 1 : 2);
    }
  });
});
