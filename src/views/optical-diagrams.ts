import { ELEMENTS, OBJECTIVES, benchImage, optics, type ElementType, type Objective, type Telescope } from '../engine/optics';

const mint = '#74f0ca', blue = '#73c7ff', amber = '#ffcd70', rose = '#fb91a1', gray = '#99acd4', white = '#eef4ff';
// 색수차 확대 그림의 표시색. psf.ts의 세 파장(R 630, G 550, B 460 nm)에 대응한다.
const HUE = { red: '#ff6b6b', green: '#6fe08a', blue: '#5b8cff' } as const;

/** SVG에 쓰는 좌표를 0.1 단위로 줄인다(-0은 "0"으로 찍힌다). */
const n = (v: number) => Math.round(v * 10) / 10;
const line = (x: number, y: number, x2: number, y2: number, color: string, w = 2, dash = '', extra = '') =>
  `<line x1="${n(x)}" y1="${n(y)}" x2="${n(x2)}" y2="${n(y2)}" stroke="${color}" stroke-width="${w}"${dash ? ` stroke-dasharray="${dash}"` : ''}${extra}/>`;
const label = (x: number, y: number, name: string, color = gray, size = 17, anchor: 'start' | 'middle' | 'end' = 'middle') =>
  `<text x="${n(x)}" y="${n(y)}" fill="${color}" text-anchor="${anchor}" font-size="${size}" font-weight="600">${name}</text>`;
const dot = (x: number, y: number, color: string, r = 5, extra = '') => `<circle cx="${n(x)}" cy="${n(y)}" r="${r}" fill="${color}"${extra}/>`;

function ray(x: number, y: number, x2: number, y2: number, color: string) {
  const a = Math.atan2(y2 - y, x2 - x) * 180 / Math.PI;
  const arrow = Math.hypot(x2 - x, y2 - y) > 60 ? `<path d="M-6 -4L6 0L-6 4Z" fill="${color}"
    transform="translate(${n((x + x2) / 2)} ${n((y + y2) / 2)}) rotate(${n(a)})"/>` : '';
  return line(x, y, x2, y2, color) + arrow;
}

/** 렌즈 단면. ghost이면 채우지 않은 점선(정초점일 때의 접안렌즈 자리). */
function glass(x: number, y: number, h: number, convex: boolean, ghost = false) {
  const w = convex ? 2 : 13;
  const k = convex ? 29 : -6;
  const paint = ghost ? `fill="none" stroke="${gray}" stroke-width="1.5" stroke-dasharray="4 4" opacity=".75"`
    : `fill="#51bffa" fill-opacity=".28" stroke="#92dbff" stroke-width="2.5"`;
  return `<path d="M${n(x-w)} ${n(y-h)} Q${n(x-k)} ${n(y)} ${n(x-w)} ${n(y+h)} H${n(x+w)} Q${n(x+k)} ${n(y)} ${n(x+w)} ${n(y-h)}Z" ${paint}/>`;
}

function mirror(x: number, y: number, h: number, convex: boolean, hole = 0) {
  const bend = convex ? 0.15 : -0.15;
  const edge = x + bend * h;
  const inner = x + bend * hole * hole / h;
  return [-1, 1].map((d) => `<path d="M${n(edge)} ${n(y + d*h)} Q${n(x+bend*hole)} ${n(y+d*(h+hole)/2)} ${n(inner)} ${n(y+d*hole)}"
    fill="none" stroke="#b1cae6" stroke-width="8"/>`).join('');
}

// 물체를 끄는 동안 눈금과 렌즈는 제자리에 둔다.
export const BENCH_SCALE = 8;
export const OBJECT_HEIGHT = 6;

export function benchDiagram(type: ElementType, distance: number, focal: number) {
  const result = benchImage(type, distance, focal);
  const { f, direction, x, magnification } = result;
  const scale = BENCH_SCALE;
  const X = (v: number) => 460 + v * scale;
  const Y = (v: number) => 240 - v * scale;
  const h = OBJECT_HEIGHT;
  const endpoint = 434 / scale;
  const inside = x !== null && Math.abs(x) <= endpoint && Math.abs(magnification! * h * scale) <= 170;
  const object = X(-distance);
  function arrow(at: number, height: number, name: string, color: string, dotted = false) {
    const tip = Y(height);
    const end = tip + Math.sign(height) * Math.min(14, Math.abs(240 - tip));
    return line(at, 240, at, tip, color, 5, dotted ? '6 4' : '')
      + `<path d="M${n(at-8)} ${n(end)}L${n(at)} ${n(tip)}L${n(at+8)} ${n(end)}Z" fill="${color}"/>`
      + label(at, height > 0 ? tip - 16 : tip + 30, name, color, 20);
  }
  let body = line(14, 240, 906, 240, '#6b7da6', 1.5, '8 6');
  // 1 cm 간격의 광학대 눈금
  for (let cm = Math.ceil(-endpoint); cm <= endpoint; cm++) {
    body += line(X(cm), 456, X(cm), cm % 5 ? 461 : 468, gray, 1);
    if (cm % (scale < 10 ? 10 : 5) === 0) body += label(X(cm), 487, String(cm), gray, 14);
  }
  body += label(898, 487, 'cm', gray, 13);
  // 중학교 교과서처럼 렌즈 양쪽의 초점을 모두 F로 적는다. 거울의 초점은 거울 앞 하나다.
  for (const sign of result.mirror ? [1] : [1, -1]) {
    const fx = X(sign * direction * f);
    body += dot(fx, 240, amber) + label(fx, 266, 'F', amber);
  }
  body += '<g clip-path="url(#ray-area)">';
  for (const [hit, color] of [[h, amber], [0, blue], [-h * 0.6, mint]] as const) {
    const slope = result.slope(h, hit);
    body += ray(object, Y(h), 460, Y(hit), color);
    const end = Math.min(endpoint, (184 / scale - Math.sign(slope) * hit) / Math.abs(slope));
    body += ray(460, Y(hit), X(direction * end), Y(hit + slope * end), color);
    if (result.distance !== null && result.distance < 0) {
      body += line(460, Y(hit), X(x!), Y(h * magnification!), color, 1.8, '6 6');
    }
  }
  body += '</g>' + (result.mirror ? mirror(460, 240, 135, f < 0) : glass(460, 240, 135, f > 0));
  body += label(460, 82, ELEMENTS[type], blue, 19);
  if (inside) body += arrow(X(x), magnification! * h, magnification! > 0 ? '허상' : '실상', rose, magnification! > 0);
  else body += label(460, 420, x === null ? '나가는 빛이 평행합니다' : '상이 그림 범위를 벗어났습니다', rose);
  body += `<g class="object-handle">${arrow(object, h, '물체', mint)}${dot(object, Y(h), mint, 6)}
    <rect x="${n(object-22)}" y="${n(Y(h)-34)}" width="44" height="${h*scale+42}" fill="transparent"/></g>`;
  return {
    result,
    svg: `<svg viewBox="0 0 920 510" role="img" aria-label="${ELEMENTS[type]}의 광선 경로">
      <defs><clipPath id="ray-area"><rect x="12" y="50" width="896" height="380"/></clipPath></defs>${body}</svg>`,
  };
}

// ───────────────────────────── 망원경 조립 ─────────────────────────────
//
// 광선의 진행과 초점 전후의 순서를 보이는 단면 모형이다. 길이와 지름은 서로 다른 축척이고,
// 대물렌즈 쪽 길이도 초점거리에 비례하지 않는다(로그 눈금). 다만 접안렌즈 부근은 한 축척
// kx(px/mm)로 그려서, 접안렌즈에서 사출동공까지의 거리(아이 릴리프)는 실제 비율을 따른다.
// 광선은 그림 좌표에서 얇은 렌즈 근축 추적(기울기 m' = m − y/f)으로 계산한다.

export interface AssemblyOptions {
  /** 접안렌즈를 정초점 위치에서 옮긴 거리(mm). 양수는 바깥(눈 쪽)으로 뺌, 음수는 안쪽으로 밀어 넣음. */
  focusOffsetMm?: number;
  /** 초점 부근의 색수차 확대 그림을 넣는다. */
  showChromatic?: boolean;
}

type Design = Telescope['design'];
type Pt = [number, number];

/** 그림의 좌표계. u는 빛이 지나는 길을 따라 잰 거리, v는 광축에서 잰 높이(px)다. */
export interface AssemblyFrame {
  /** 광축의 SVG y(뉴턴식은 경통 축) */
  y0: number;
  /** 빛이 그림 끝에 닿는 u */
  end: number;
  /** 뉴턴식: 평면 부경에서 접히는 u(광축 위). 다른 광학계는 없음 */
  fold?: number;
  map(u: number, v: number): Pt;
}

export interface TracedRay {
  /** 지나는 점(u, v): 마지막 원뿔의 시작점 → (평면 부경) → (바로 렌즈) → 접안렌즈 → 그림 끝 */
  path: Pt[];
  barlowV: number | null;
  /** 접안렌즈에 닿는 높이 */
  eyeV: number;
  /** 접안렌즈를 지난 뒤의 기울기 dv/du. eyeV와 부호가 반대이면 모이는 빛, 같으면 퍼지는 빛 */
  outSlope: number;
}

export interface AssemblyGeometry {
  design: Design;
  frame: AssemblyFrame;
  /** 광선 높이 배율(그림의 구경 반 높이, px) */
  aperturePx: number;
  /** 마지막 원뿔이 시작하는 곳의 광선 높이(굴절식은 대물렌즈, 뉴턴식은 주경, 카세그레인식은 부경) */
  startHeights: number[];
  /** 바로 렌즈가 없을 때의 초점(u)과 실제 초점(u) */
  apex0: number; apex: number;
  barlow: number; barlowU: number | null; barlowFocalPx: number | null; barlowHalf: number;
  /** 그림 축척의 접안 초점거리(부호 포함, px)와 접안렌즈 부근 축척(px/mm) */
  eyeFocalPx: number; kx: number;
  /** 정초점 위치, 실제 그린 위치, 그림에 그린 이동(과장, px) */
  eyeU0: number; eyeU: number; shiftPx: number; focusOffsetMm: number;
  /** 사출동공 위치(u)와 정초점일 때 빛줄기의 반 높이(px). eyeRelief는 optics()의 값(mm) */
  pupilU: number; pupilHalf: number; eyeRelief: number;
  rays: TracedRay[];
  /** 녹색 초점을 0으로 한 청·녹·적 초점의 상대 위치(px, 대물렌즈에서 멀어지는 쪽 +). 축척 과장 */
  chromatic: { objective: Objective | null; shiftMm: number; spreadPx: number; blue: number; green: number; red: number };
}

const RAY_HEIGHTS = [-1, -0.62, 0.62, 1];
/** 초점 이동 과장: 그린 이동 = 0.45·(접안 초점거리 px)·(1 − e^(−|δ|/τ)). 정초점에서 조금만 옮겨도 보이게 한다. */
const FOCUS_TAU_MM = 1;
const FOCUS_MAX = 0.45;
/** 접안렌즈 뒤로 필요한 공간 ≈ 접안 초점거리 × (1 + 과장 이동 0.45 + 아이 릴리프 최대 1.15) */
const EYE_ROOM = 2.6;

const finite = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** 대물렌즈 초점거리(mm)를 그림 길이(px)로. 300 mm → 240 px, 두 배마다 65 px. */
const focalPx = (F: number) => 240 + 65 * Math.log2(Math.max(100, F) / 300);

function frameFor(design: Design): AssemblyFrame {
  if (design === 'newton') {
    // 주경 x=640에서 왼쪽으로 모이던 빛을 x=260의 평면 부경(45°)이 위로 접는다.
    const primary = 640, side = 260, y0 = 310, fold = primary - side;
    return {
      y0, fold, end: fold + y0 - 10,
      map: (u, v) => (u + v <= fold ? [primary - u, y0 + v] : [side + v, y0 - (u - fold)]),
    };
  }
  // 굴절식은 대물렌즈(x=150), 카세그레인식은 부경(x=250)에서 시작한다.
  const x0 = design === 'cassegrain' ? 250 : 150, y0 = 255;
  return { y0, end: 905 - x0, map: (u, v) => [x0 + u, y0 + v] };
}

function trace(v0: number, apex0: number, barlowU: number | null, barlowF: number | null,
  eyeU: number, eyeF: number, end: number, fold?: number): TracedRay {
  const path: Pt[] = [[0, v0]];
  let u = 0, v = v0, m = -v0 / apex0, barlowV: number | null = null;
  if (barlowU !== null && barlowF !== null) {
    v += m * (barlowU - u); u = barlowU; barlowV = v;
    path.push([u, v]);
    m -= v / barlowF;
  }
  v += m * (eyeU - u); u = eyeU;
  path.push([u, v]);
  const eyeV = v;
  m -= v / eyeF;
  path.push([end, v + m * (end - u)]);
  if (fold !== undefined) {
    // 평면 부경(u + v = fold)에 닿는 점을 넣어 접힌 길을 그린다.
    for (let i = 0; i + 1 < path.length; i++) {
      const [ua, va] = path[i], [ub, vb] = path[i + 1];
      const sa = ua + va, sb = ub + vb;
      if (sa < fold && sb > fold) {
        const t = (fold - sa) / (sb - sa);
        path.splice(i + 1, 0, [ua + t * (ub - ua), va + t * (vb - va)]);
        break;
      }
    }
  }
  return { path, barlowV, eyeV, outSlope: m };
}

/** 망원경 조립 그림의 기하. 그림과 시험이 같은 값을 쓴다. */
export function assemblyGeometry(s: Telescope, opts: AssemblyOptions = {}): AssemblyGeometry {
  const o = optics(s);
  const design = s.design;
  const frame = frameFor(design);
  const fe = Math.max(0.5, finite(s.eyepiece, 10));
  const F = Math.max(1, finite(s.focal, 800));
  const barlow = Math.max(1, finite(o.barlow, 1));
  const h = 64 + 0.24 * clamp(finite(s.aperture, 100), 10, 400);
  let aperturePx = h, apex0: number, startHeights: number[], barlowScale: number;
  if (design === 'newton') {
    aperturePx = 0.75 * h;
    apex0 = frame.fold! + aperturePx + 34; // 초점은 들어오는 빛줄기 바깥(위)에 생긴다
    startHeights = RAY_HEIGHTS.map((k) => k * aperturePx);
    barlowScale = 0.32;
  } else if (design === 'cassegrain') {
    apex0 = 290; // 부경 x=250 → 초점 x=540(주경 x=470의 뒤)
    startHeights = RAY_HEIGHTS.map((k) => k * h * 0.3);
    barlowScale = 0.62;
  } else {
    apex0 = focalPx(F);
    startHeights = RAY_HEIGHTS.map((k) => k * h);
    barlowScale = 1;
  }
  // 바로 렌즈(오목): 원래 초점보다 dB 앞에 두면 초점이 (b−1)·dB 뒤로 물러나고 원뿔의 기울기가 1/b가 된다.
  // 굴절식은 새 초점이 focalPx(F·b)에 오도록 (b−1)·dB = 65·log2(b)로 잡는다.
  const hasBarlow = barlow > 1.001;
  const dB = hasBarlow ? barlowScale * 65 * Math.log2(barlow) / (barlow - 1) : 0;
  const apex = apex0 + (barlow - 1) * dB;
  const barlowU = hasBarlow ? apex0 - dB : null;
  const barlowFocalPx = hasBarlow ? -dB * barlow / (barlow - 1) : null;
  // 접안렌즈 축척: 그림 끝까지 들어가도록 줄인다(뉴턴식은 위쪽 공간).
  const room = design === 'newton' ? frame.y0 - 10 - (apex - frame.fold!) : frame.end - apex;
  const base = (design === 'cassegrain' ? 1.4 : 1) * (36 + 0.9 * Math.min(fe, 60));
  const eD = clamp(room / EYE_ROOM, 20, base);
  const kx = eD / fe;
  const eyeFocalPx = o.galileo ? -eD : eD;
  const eyeU0 = apex + eyeFocalPx; // 볼록 접안렌즈는 초점 뒤, 오목 접안렌즈는 초점 앞에 fe만큼
  const focusOffsetMm = clamp(finite(opts.focusOffsetMm, 0), -50, 50);
  const shiftPx = Math.sign(focusOffsetMm) * FOCUS_MAX * eD * (1 - Math.exp(-Math.abs(focusOffsetMm) / FOCUS_TAU_MM));
  const eyeU = eyeU0 + shiftPx;
  const eyeRelief = finite(o.eyeRelief, fe);
  const pupilU = eyeU + eyeRelief * kx;
  const rays = startHeights.map((v0) => trace(v0, apex0, barlowU, barlowFocalPx, eyeU, eyeFocalPx, frame.end, frame.fold));
  const outer = startHeights[startHeights.length - 1];
  const inFocus = trace(outer, apex0, barlowU, barlowFocalPx, eyeU0, eyeFocalPx, frame.end);
  const pupilHalf = Math.abs(inFocus.eyeV);
  const barlowHalf = hasBarlow ? Math.max(14, Math.abs(inFocus.barlowV ?? 0) + 9) : 0;

  // 색수차: 실제 간격은 수 mm 이하라 √ 눈금으로 과장한다. 단렌즈는 파랑이 앞·빨강이 뒤,
  // 색지움·아포는 빨강과 파랑을 한 점에 모으고 초록이 조금 앞에 모인다(이차 스펙트럼). 거울은 한 점.
  const objective = o.objective;
  const shiftMm = objective ? Math.max(0, finite(o.chromaticShift, 0)) : 0;
  const spreadPx = objective ? Math.min(120, 30 * Math.sqrt(shiftMm)) : 0;
  const chromatic = objective === 'singlet'
    ? { blue: -spreadPx / 2, green: 0, red: spreadPx / 2 }
    : { blue: spreadPx, green: 0, red: spreadPx };
  return {
    design, frame, aperturePx, startHeights, apex0, apex,
    barlow, barlowU, barlowFocalPx, barlowHalf,
    eyeFocalPx, kx, eyeU0, eyeU, shiftPx, focusOffsetMm,
    pupilU, pupilHalf, eyeRelief, rays,
    chromatic: { objective, shiftMm, spreadPx, ...chromatic },
  };
}

const mm = (v: number) => {
  const a = Math.abs(v);
  return a >= 100 ? a.toFixed(0) : a >= 1 ? a.toFixed(1) : a >= 0.1 ? a.toFixed(2) : a.toFixed(3);
};
const whole = (v: number) => (Math.abs(v - Math.round(v)) < 0.05 ? String(Math.round(v)) : v.toFixed(1));

/** 초점 부근 확대: 청·녹·적 광선이 모이는 점. 오른쪽 위 고정 상자. */
function chromaticInset(g: AssemblyGeometry) {
  const X = 598, Y = 8, W = 310, H = 150;
  const left = X + 18, right = X + W - 14, axis = Y + 64, spread = 30, mid = X + 168;
  const c = g.chromatic;
  const lo = Math.min(c.blue, c.green, c.red), hi = Math.max(c.blue, c.green, c.red);
  const off = mid - (lo + hi) / 2;
  const at = { red: off + c.red, green: off + c.green, blue: off + c.blue };
  const same = (a: number, b: number) => Math.abs(a - b) < 1.5;
  // 겹치는 색은 점선을 엇갈려 셋 다 보이게 한다.
  const dash = {
    red: '',
    green: same(at.green, at.red) ? '6 12' : '',
    blue: same(at.blue, at.red) && same(at.green, at.red) ? '6 12' : same(at.blue, at.red) || same(at.blue, at.green) ? '7 7' : '',
  };
  const offset = { red: 0, green: 0, blue: dash.blue === '6 12' ? 12 : 0 };
  let rays = '';
  for (const hue of ['red', 'green', 'blue'] as const) {
    const fx = at[hue];
    for (const side of [-1, 1]) {
      const y1 = axis + side * spread;
      const y2 = y1 - side * spread * (right - left) / (fx - left);
      rays += line(left, y1, right, y2, HUE[hue], 2.2, dash[hue], offset[hue] ? ` stroke-dashoffset="${offset[hue]}"` : '');
    }
  }
  const dots = (['red', 'green', 'blue'] as const).map((hue, i) =>
    dot(at[hue], axis, HUE[hue], [6.5, 5, 3.5][i], ` data-role="focus-${hue}"`)).join('');
  const reflector = !c.objective;
  const title = `색수차 확대 · ${reflector ? '반사 거울' : OBJECTIVES[c.objective!]}`;
  // 좁은 화면에서는 글자가 커지므로(labs.css) 한 줄을 짧게 둔다.
  const caption = reflector ? '모든 색이 한 점에 모입니다'
    : c.objective === 'singlet' ? '파랑은 앞, 빨강은 뒤에'
    : c.objective === 'achromat' ? '빨강·파랑 함께, 초록은 앞' : '세 색이 거의 한 점에';
  const note = reflector ? '반사식은 색수차가 없습니다' : `간격 ${mm(c.shiftMm)} mm · 과장해 그림`;
  return `<g data-role="chromatic-inset">
    <rect x="${X}" y="${Y}" width="${W}" height="${H}" rx="8" fill="#0b1626" stroke="#3a4f73" stroke-width="1.5"/>
    <defs><clipPath id="asm-chroma"><rect x="${X + 2}" y="${axis - 34}" width="${W - 4}" height="68"/></clipPath></defs>
    ${label(X + 16, Y + 24, title, white, 14, 'start')}
    ${line(left - 6, axis, right, axis, gray, 1, '4 4')}
    <g clip-path="url(#asm-chroma)">${rays}</g>${dots}
    ${label(X + 16, Y + 122, caption, white, 14, 'start')}
    ${label(X + 16, Y + 141, note, gray, 13, 'start')}
  </g>`;
}

/** 눈동자(점선, 지름 7 mm)와 사출동공(채운 원)을 같은 축척(지름 1 mm = 6 px)으로 비교. 12 mm까지 그린다. */
function pupilDisc(cx: number, cy: number, pupilMm: number) {
  const r = Math.min(36, 3 * Math.max(0, pupilMm));
  return { r, svg: `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(Math.max(r, 1.5))}" fill="${white}" fill-opacity=".85"/>`
    + `<circle cx="${n(cx)}" cy="${n(cy)}" r="21" fill="none" stroke="${gray}" stroke-width="1.6" stroke-dasharray="4 3"/>` };
}

export function assemblyDiagram(s: Telescope, opts: AssemblyOptions = {}): string {
  const o = optics(s);
  const g = assemblyGeometry(s, opts);
  const { frame } = g;
  const y0 = frame.y0;
  const P = (u: number, v = 0) => frame.map(u, v);
  const newton = s.design === 'newton';
  const pupil = finite(o.pupil, 0);
  let body = '';

  // 광축
  if (newton) {
    body += line(30, y0, 700, y0, gray, 1, '6 6') + line(260, y0, 260, 12, gray, 1, '6 6');
  } else body += line(30, y0, 900, y0, gray, 1, '6 6');
  // 색수차 확대 상자가 가리키는 초점 부근(점선 네모)
  const [fx, fy] = P(g.apex);
  if (opts.showChromatic) {
    body += `<rect x="${n(fx - 15)}" y="${n(fy - 13)}" width="30" height="26" fill="none" stroke="${gray}" stroke-width="1" stroke-dasharray="3 3"/>`
      + (newton ? '' : line(fx + 15, fy - 13, 598, 158, gray, 1, '3 4', ' opacity=".55"'));
  }

  // 들어오는 평행광과 앞쪽 광학 소자
  const h = g.aperturePx;
  let front = '';
  if (s.design === 'cassegrain') {
    const primary = 470, secondary = 250;
    for (const k of RAY_HEIGHTS) {
      body += ray(30, y0 + k * h, primary, y0 + k * h, amber) + ray(primary, y0 + k * h, secondary, y0 + k * h * 0.3, mint);
    }
    front += mirror(primary, y0, h + 12, false, 15) + mirror(secondary, y0, h * 0.34, false)
      + label(secondary, y0 + h + 28, '볼록 부경', blue) + label(primary, y0 - h - 32, '구멍이 있는 주경', blue);
  } else if (newton) {
    const [px] = P(0, 0);
    for (const k of RAY_HEIGHTS) body += ray(30, y0 + k * h, px, y0 + k * h, amber);
    front += mirror(px, y0, h + 12, false) + line(228, y0 - 32, 292, y0 + 32, '#c7d9ff', 8)
      + label(260, y0 + h + 26, '평면 부경', blue) + label(px + 26, y0 + 6, '오목 주경', blue, 17, 'start');
  } else {
    const [ox] = P(0, 0);
    for (const k of RAY_HEIGHTS) body += ray(36, y0 + k * h, ox, y0 + k * h, amber);
    front += glass(ox, y0, h + 12, true) + label(ox, y0 - h - 32, '볼록 대물렌즈', blue);
  }

  // 원뿔 → 바로 렌즈 → 접안렌즈 → 눈 쪽. 접안렌즈 전은 초록, 뒤는 파랑.
  body += '<g clip-path="url(#asm-area)">';
  for (const r of g.rays) {
    for (let i = 0; i + 1 < r.path.length; i++) {
      const [ua, va] = r.path[i], [ub, vb] = r.path[i + 1];
      const [x1, y1] = P(ua, va), [x2, y2] = P(ub, vb);
      body += ray(x1, y1, x2, y2, ub > g.eyeU ? blue : mint);
    }
    const eyeHit = P(g.eyeU, r.eyeV);
    // 갈릴레이식: 오목 접안렌즈가 없었다면 모였을 점(점선)
    if (o.galileo) body += line(eyeHit[0], eyeHit[1], ...P(g.apex), gray, 1.5, '4 4');
    // 바로 렌즈가 없었다면 모였을 원래 초점(점선)
    if (g.barlowU !== null && r.barlowV !== null) {
      const hit = P(g.barlowU, r.barlowV);
      body += line(hit[0], hit[1], ...P(g.apex0), gray, 1.2, '3 5', ' opacity=".8"');
    }
  }
  body += '</g>' + front;

  // 바로 렌즈, 초점, 접안렌즈
  const lensAt = (u: number, half: number, convex: boolean, ghost = false) => {
    const [x, y] = P(u);
    return newton ? `<g transform="rotate(90 ${n(x)} ${n(y)})">${glass(x, y, half, convex, ghost)}</g>` : glass(x, y, half, convex, ghost);
  };
  if (g.barlowU !== null) {
    const [bx, by] = P(g.barlowU);
    body += lensAt(g.barlowU, g.barlowHalf, false)
      + (newton ? label(bx - 32, by + 5, `바로 렌즈 ${whole(g.barlow)}×`, blue, 14, 'end')
        // 카세그레인식은 바로 렌즈가 주경 바로 뒤에 있어 글을 오른쪽으로 민다.
        : s.design === 'cassegrain' ? label(bx - 8, by - g.barlowHalf - 12, `바로 렌즈 ${whole(g.barlow)}×`, blue, 14, 'start')
        : label(bx, by - g.barlowHalf - 12, `바로 렌즈 ${whole(g.barlow)}×`, blue, 14));
    const [ox, oy] = P(g.apex0);
    body += `<circle cx="${n(ox)}" cy="${n(oy)}" r="4.5" fill="none" stroke="${rose}" stroke-width="1.6"/>`
      + (newton ? '' : label(ox, oy + 52, '원래 초점', gray, 13));
  }
  body += dot(fx, fy, rose, 5, ' data-role="focus"') + (newton ? label(fx + 24, fy + 6, 'F', rose, 17, 'start') : label(fx, fy + 31, 'F', rose));
  const eyeHalf = newton ? 40 : 42;
  if (Math.abs(g.shiftPx) >= 0.5) body += lensAt(g.eyeU0, eyeHalf, !o.galileo, true);
  const [ex, ey] = P(g.eyeU);
  body += `<g data-role="eyepiece" data-u="${n(g.eyeU)}">${lensAt(g.eyeU, eyeHalf, !o.galileo)}</g>`
    + (newton ? label(ex - 50, ey + 6, '접안렌즈', blue, 17, 'end') : label(ex, ey - eyeHalf - 14, '접안렌즈', blue));

  // 사출동공: 접안렌즈에서 아이 릴리프만큼(접안렌즈 축척 kx) 떨어진 곳. 갈릴레이식은 경통 안쪽의 허상(점선).
  const virtual = g.eyeRelief < 0;
  const [qx, qy] = P(g.pupilU);
  const half = g.pupilHalf + 3;
  body += `<ellipse data-role="exit-pupil" data-u="${n(g.pupilU)}" cx="${n(qx)}" cy="${n(qy)}" rx="${n(newton ? half : 4)}" ry="${n(newton ? 4 : half)}"
    fill="${white}" fill-opacity=".18" stroke="${white}" stroke-width="2.2"${virtual ? ' stroke-dasharray="4 3"' : ''}/>`;
  const where = virtual ? `허상 · 접안렌즈 앞 ${mm(g.eyeRelief)} mm` : `눈 위치 · 접안렌즈 뒤 ${mm(g.eyeRelief)} mm`;
  if (newton) {
    const cy = clamp(qy, 48, 214), cx = 345;
    const disc = pupilDisc(cx, cy, pupil);
    const R = Math.max(21, disc.r);
    body += line(qx + half + 4, qy, cx - R - 4, cy, white, 1.2, '3 4', ' opacity=".7"') + disc.svg
      + label(cx, cy + R + 17, '눈동자 7 mm', gray, 13)
      + label(cx + R + 12, cy - 3, `사출동공 ${pupil.toFixed(2)} mm`, white, 17, 'start')
      + label(cx + R + 12, cy + 20, where, gray, 14, 'start');
  } else {
    const cy = y0 + 95;
    const disc = pupilDisc(qx, cy, pupil);
    const R = Math.max(21, disc.r);
    const tx = clamp(qx, 110, 800);
    const right = qx < 700;
    body += line(qx, qy + half + 4, qx, cy - R - 4, white, 1.2, '3 4', ' opacity=".7"') + disc.svg
      + label(right ? qx + R + 8 : qx - R - 8, cy + 5, '눈동자 7 mm', gray, 13, right ? 'start' : 'end')
      + label(tx, cy + R + 24, `사출동공 ${pupil.toFixed(2)} mm`, white, 17)
      + label(tx, cy + R + 50, where, gray, 14);
  }

  // 아래 글: 초점 상태와 초점거리
  const delta = g.focusOffsetMm;
  const shown = Math.round(delta * 100) / 100;
  const moved = Math.abs(delta).toFixed(Math.abs(delta) >= 0.05 ? 1 : 2);
  const status = shown === 0 ? '초점이 맞았을 때: 나가는 빛이 평행합니다'
    : shown > 0 ? `접안렌즈를 바깥으로 ${moved} mm 뺐을 때: 나가는 빛이 모입니다`
    : `접안렌즈를 안으로 ${moved} mm 넣었을 때: 나가는 빛이 퍼집니다`;
  body += label(30, 462, status, shown === 0 ? mint : rose, 18, 'start');
  const F = finite(s.focal, 0);
  const focalText = g.barlow > 1.001
    ? `유효 초점거리 ${whole(F)} × ${whole(g.barlow)} = ${whole(F * g.barlow)} mm`
    : o.reflector ? `유효 초점거리 ${whole(F)} mm` : `렌즈 사이 거리 ${whole(F + o.eyeFocal + delta)} mm`;
  // 접안렌즈 부근은 실제 비율보다 크게 옮겨 그린다(작은 이동도 보이도록).
  body += `<text x="30" y="496" fill="${mint}" text-anchor="start" font-size="17" font-weight="600">${focalText}${shown === 0 ? ''
    : `<tspan fill="${gray}" font-size=".82em"> · 초점 이동은 과장해 그림</tspan>`}</text>`;

  // 색수차 확대(맨 위에 겹쳐 그림)
  if (opts.showChromatic) body += chromaticInset(g);

  body += label(30, 44, '평행광 →', amber, 17, 'start');
  return `<svg viewBox="0 0 920 520" role="img" aria-label="망원경 내부 광선 경로">
    <defs><clipPath id="asm-area"><rect x="8" y="8" width="904" height="434"/></clipPath></defs>${body}</svg>`;
}
