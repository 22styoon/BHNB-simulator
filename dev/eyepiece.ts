// 개발용: 여러 대상·장비 조합의 접안 시야와 확대 창을 격자로 그려 본다(앱에는 포함되지 않음).
// 주소: /dev/eyepiece.html  ?page=N(6개씩) · ?case=id(하나 크게) · ?animate=1(대기 흔들림 20 fps) · ?bench=1(그리기 시간)
import * as Astronomy from 'astronomy-engine';
import { computeSky, PARALLAX_STARS, type BodyId } from '../src/engine/ephemeris';
import { observingTarget, PLEIADES_HIP, type Practice, type Target } from '../src/engine/observation';
import { defaultTelescope, optics, type Telescope } from '../src/engine/optics';
import { seeingMotion } from '../src/engine/psf';
import type { AppState, Selection } from '../src/state';
import { drawEyepiece, drawProfile, type EyepieceOptions, type EyepieceReport } from '../src/views/eyepiece';

const T2027 = Date.UTC(2027, 0, 15, 12);
const T2032 = Date.UTC(2032, 0, 15, 12);
const firstQuarter = Astronomy.SearchMoonPhase(90, new Date(Date.UTC(2027, 0, 1)), 40)!.date.getTime();

function state(time: number, selection: Selection, practice: Practice | null = null, separation = 2.5): AppState {
  const snapshot = computeSky(time, 127, PARALLAX_STARS[0], 1);
  return {
    snapshot, selection,
    instrument: { scope: defaultTelescope(), practice, separation, magnitude: 14 },
  } as unknown as AppState;
}
const pair = (sep: number) => () => observingTarget(state(T2027, null, 'pair', sep));
const star = (hip: number) => () => observingTarget(state(T2027, { kind: 'star', hip }));
const body = (id: BodyId, time: number) => () => observingTarget(state(time, { kind: 'body', id }));

interface Case {
  id: string; title: string; scope: Partial<Telescope>; target: () => Target;
  time?: number; focus?: number; motion?: boolean;
}
const VEGA = 91262, SIRIUS = 32349;
const CASES: Case[] = [
  { id: 'pair60', title: '모의 이중성 2.5″ · 60 mm', scope: { aperture: 60 }, target: pair(2.5) },
  { id: 'pair200', title: '모의 이중성 2.5″ · 200 mm', scope: { aperture: 200 }, target: pair(2.5) },
  { id: 'see0', title: '베가 · 아포 200 mm · 320× · 시상 0″', scope: { aperture: 200, focal: 1600, eyepiece: 5, objective: 'apo', seeing: 0 }, target: star(VEGA) },
  { id: 'see2', title: '베가 · 아포 200 mm · 320× · 시상 2″', scope: { aperture: 200, focal: 1600, eyepiece: 5, objective: 'apo', seeing: 2 }, target: star(VEGA) },
  { id: 'see4', title: '베가 · 아포 200 mm · 320× · 시상 4″ (흔들림)', scope: { aperture: 200, focal: 1600, eyepiece: 5, objective: 'apo', seeing: 4 }, target: star(VEGA), motion: true },
  { id: 'singlet', title: '베가 · 단렌즈 100 mm f/8 · 100×', scope: { objective: 'singlet' }, target: star(VEGA) },
  { id: 'achromat', title: '베가 · 색지움 100 mm f/8 · 100×', scope: { objective: 'achromat' }, target: star(VEGA) },
  { id: 'apo', title: '베가 · 아포 100 mm f/8 · 100×', scope: { objective: 'apo' }, target: star(VEGA) },
  { id: 'sirius', title: '시리우스 · 뉴턴식 200 mm · 120×', scope: { design: 'newton', aperture: 200, focal: 1200, eyepiece: 10 }, target: star(SIRIUS) },
  { id: 'albireo', title: '알비레오 · 100 mm · 32×', scope: { eyepiece: 25 }, target: star(95947) },
  { id: 'epslow', title: '엡실론 리라 · 100 mm · 32×', scope: { eyepiece: 25 }, target: star(91919) },
  { id: 'epshigh', title: '엡실론 리라 · 뉴턴식 200 mm · 300× · 시상 1″', scope: { design: 'newton', aperture: 200, focal: 1200, eyepiece: 4, seeing: 1 }, target: star(91919) },
  { id: 'pleiades', title: '플레이아데스 · 100 mm · 32 mm(25×)', scope: { eyepiece: 32 }, target: star(PLEIADES_HIP) },
  { id: 'jupiter', title: '목성 · 뉴턴식 200 mm · 120× · 2027-01-15', scope: { design: 'newton', aperture: 200, focal: 1200, eyepiece: 10 }, target: body('Jupiter', T2027), time: T2027 },
  { id: 'saturn27', title: '토성 · 200 mm · 200× · 2027-01-15', scope: { design: 'newton', aperture: 200, focal: 1200, eyepiece: 6 }, target: body('Saturn', T2027), time: T2027 },
  { id: 'saturn32', title: '토성 · 200 mm · 200× · 2032-01-15', scope: { design: 'newton', aperture: 200, focal: 1200, eyepiece: 6 }, target: body('Saturn', T2032), time: T2032 },
  { id: 'moon', title: '달(상현) · 100 mm · 32 mm(25×)', scope: { eyepiece: 32 }, target: body('Moon', firstQuarter), time: firstQuarter },
  { id: 'moonhigh', title: '달(상현) · 100 mm · 15 mm(53×)', scope: { eyepiece: 15 }, target: body('Moon', firstQuarter), time: firstQuarter },
  { id: 'defocus', title: '베가 · 색지움 100 mm · 초점 +1 mm(바깥)', scope: {}, target: star(VEGA), focus: 1 },
  { id: 'defocusin', title: '베가 · 색지움 100 mm · 초점 −1 mm(안쪽)', scope: {}, target: star(VEGA), focus: -1 },
  { id: 'galileo', title: '목성 · 갈릴레이식 50 mm · 30× (정립상)', scope: { design: 'galileo', aperture: 50, focal: 600, eyepiece: 20 }, target: body('Jupiter', T2027), time: T2027 },
  { id: 'venus', title: '금성(반달 모양) · 100 mm · 100× · 2027-01-15', scope: {}, target: body('Venus', T2027), time: T2027 },
  { id: 'mars', title: '화성 · 200 mm · 200× · 2027-02-19', scope: { design: 'newton', aperture: 200, focal: 1200, eyepiece: 6 }, target: body('Mars', Date.UTC(2027, 1, 19, 12)), time: Date.UTC(2027, 1, 19, 12) },
  { id: 'castor', title: '카스토르 · 100 mm · 100×', scope: {}, target: star(36850) },
  { id: 'dense', title: '알비레오 둘레 · 뉴턴식 300 mm · 32 mm(47×) · 별 많음', scope: { design: 'newton', aperture: 300, focal: 1500, eyepiece: 32 }, target: star(95947) },
];

const params = new URLSearchParams(location.search);
const single = params.get('case');
const page = Number(params.get('page') ?? 0);
const animate = params.get('animate') === '1';
const bench = params.get('bench') === '1';
const PER_PAGE = 6;
const pages = Math.ceil(CASES.length / PER_PAGE);
const shown = single ? CASES.filter((c) => c.id === single) : page ? CASES.slice((page - 1) * PER_PAGE, page * PER_PAGE) : CASES;
if (single) document.body.classList.add('single');
document.getElementById('nav')!.innerHTML = Array.from({ length: pages }, (_, i) => `<a href="?page=${i + 1}">${i + 1}쪽</a>`).join('')
  + CASES.map((c) => `<a href="?case=${c.id}">${c.id}</a>`).join('');

interface Cell { c: Case; scope: Telescope; target: Target; ep: HTMLCanvasElement; pf: HTMLCanvasElement; info: HTMLElement }
const grid = document.getElementById('grid')!;
const cells: Cell[] = shown.map((c) => {
  const el = document.createElement('div');
  el.className = 'cell';
  el.innerHTML = `<h2>${c.id} · ${c.title}</h2><div class="row"><canvas class="ep" width="900" height="900"></canvas>
    <div><canvas class="pf" width="460" height="360"></canvas><div class="info"></div></div></div>`;
  grid.appendChild(el);
  return {
    c, scope: { ...defaultTelescope(), ...c.scope }, target: c.target(),
    ep: el.querySelector('.ep') as HTMLCanvasElement, pf: el.querySelector('.pf') as HTMLCanvasElement,
    info: el.querySelector('.info') as HTMLElement,
  };
});

function optsFor(cell: Cell, t: number, moving: boolean): EyepieceOptions {
  const motion = moving ? seeingMotion(cell.scope.seeing, cell.scope.aperture, t) : null;
  return { timeMs: cell.c.time ?? T2027, focusOffsetMm: cell.c.focus, motion, labels: true };
}

function describe(cell: Cell, rep: EyepieceReport, span: number, ms: number, pfMs: number, extra = '') {
  const o = optics(cell.scope);
  const moons = rep.moons ? '\n위성: ' + rep.moons.map((m) => `${m.ko}${m.visible ? '' : m.behind ? '(뒤)' : m.eclipsed ? '(그림자)' : '(밖)'}${m.transit ? '(통과)' : ''}`).join(' ') : '';
  cell.info.textContent = `${o.magnification.toFixed(0)}× · 실시야 ${o.field.toFixed(2)}° · 한계 ${o.limit.toFixed(1)}등급
별 ${rep.starsDrawn}개(모의 ${rep.syntheticDrawn}${rep.syntheticDropped ? `, 잘림 ${rep.syntheticDropped}` : ''})${rep.catalogLimitNote ? ' · 모의로 채움' : ''}
흐림 ${rep.defocusArcsec.toFixed(1)}″ · 색수차 ${rep.chromaticArcsec.toFixed(1)}″${rep.ringTiltDeg !== undefined ? ` · 고리 ${rep.ringTiltDeg.toFixed(1)}°` : ''}
확대 폭 ${span}″ · 시야 ${ms.toFixed(1)} ms · 확대 ${pfMs.toFixed(1)} ms${moons}${extra}`;
}

function drawAll(t: number, moving: boolean) {
  for (const cell of cells) {
    const opts = optsFor(cell, t, moving || !!cell.c.motion);
    const t0 = performance.now();
    const rep = drawEyepiece(cell.ep, cell.scope, cell.target, opts);
    const t1 = performance.now();
    const span = drawProfile(cell.pf, cell.scope, cell.target, opts);
    const t2 = performance.now();
    describe(cell, rep, span, t1 - t0, t2 - t1);
  }
}

const cold = performance.now();
drawAll(3, false);
if (bench) console.log(`[eyepiece bench] 첫 그림(별상 계산 포함) ${cells.length}개 ${(performance.now() - cold).toFixed(0)} ms`);

if (bench) {
  // 흔들림을 켠 상태로 프레임 40개를 그려 평균 시간을 잰다(첫 그림의 별상 계산은 위에서 이미 끝남)
  const lines: string[] = [];
  for (const cell of cells) {
    const N = 40;
    let ep = 0, pf = 0;
    let rep: EyepieceReport | null = null;
    let span = 0;
    // 시간 측정용 캔버스: CPU로 그리게(willReadFrequently) 해서 미뤄 둔 그리기를 getImageData로 끝까지 실행시킨다.
    // GPU 캔버스는 읽어 오기 자체가 느려(헤드리스 소프트웨어 GL에서 약 35 ms) 그리기 시간을 잴 수 없다.
    const cpu = (w: number, h: number) => {
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d', { willReadFrequently: true });
      return c;
    };
    const epc = cpu(900, 900), pfc = cpu(460, 360);
    // 흔들림을 켜면 짧은 노출 시상으로 별상을 새로 계산하므로 한 번 미리 그린다
    const warm = optsFor(cell, 0, true);
    drawEyepiece(epc, cell.scope, cell.target, warm);
    drawProfile(pfc, cell.scope, cell.target, warm);
    const flush = (c: HTMLCanvasElement) => c.getContext('2d')!.getImageData(0, 0, 1, 1);
    for (let k = 0; k < N; k++) {
      const opts = optsFor(cell, k * 0.05, true);
      const t0 = performance.now();
      rep = drawEyepiece(epc, cell.scope, cell.target, opts);
      flush(epc);
      const t1 = performance.now();
      span = drawProfile(pfc, cell.scope, cell.target, opts);
      flush(pfc);
      ep += t1 - t0;
      pf += performance.now() - t1;
    }
    const line = `${cell.c.id}: 시야 ${(ep / N).toFixed(2)} ms/프레임, 확대 ${(pf / N).toFixed(2)} ms/프레임, 별 ${rep!.starsDrawn}`;
    lines.push(line);
    describe(cell, rep!, span, ep / N, pf / N, '\n[bench] 흔들림 켬 평균');
  }
  for (const line of lines) console.log('[eyepiece bench] ' + line);
}

if (animate) {
  let last = 0;
  const loop = (now: number) => {
    if (now - last >= 50) { last = now; drawAll(now / 1000, true); }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
