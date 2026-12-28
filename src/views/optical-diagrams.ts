import { ELEMENTS, OBJECTIVES, benchImage, optics, type ElementType, type Objective, type Telescope } from '../engine/optics';
import { ACCENT, BORDER, INK, PAPER_BG, SURFACE } from './palette';

// 교과서 그림처럼 먹 한 색으로 그린다. 광선은 가는 실선, 광선의 연장선(실제 빛이 없는 곳)은 점선, 유리는 옅은 회색,
// 거울은 뒷면에 빗금. 진분홍은 학생이 끄는 물체 하나에만 쓴다.
// 그림은 놓일 자리의 크기(CSS 화소) 그대로 그린다. 그래서 글자는 어느 화면에서나 13px이다.

export interface FigureSize { width: number; height: number }

// 색수차를 보이는 곳(확대 그림, 접안 시야의 밝기 그래프)의 색은 빛의 색이다. psf.ts의 세 파장(R 630, G 550, B 460 nm)에 대응하고, 종이 위에서 4.5:1을 넘게 골랐다.
export const LIGHT = { red: '#cf2a1b', green: '#1b7a34', blue: '#2458d3' } as const;
const RAY = 1.5;

/** SVG에 쓰는 좌표를 0.1 단위로 줄인다(-0은 "0"으로 찍힌다). */
const n = (v: number) => Math.round(v * 10) / 10;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const line = (x: number, y: number, x2: number, y2: number, color: string = INK, w = RAY, dash = '') =>
  `<line x1="${n(x)}" y1="${n(y)}" x2="${n(x2)}" y2="${n(y2)}" stroke="${color}" stroke-width="${w}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
const dot = (x: number, y: number, color: string = INK, r = 3.5, extra = '') => `<circle cx="${n(x)}" cy="${n(y)}" r="${r}" fill="${color}"${extra}/>`;

type Pt = [number, number];
type Anchor = 'start' | 'middle' | 'end';
/** 이름표를 놓을 자리: x, 글자 아랫선 y, 맞춤 */
type Spot = [number, number, Anchor?];
type Box = [number, number, number, number];

/** 선분이 네모 안을 지나는 길이 */
function inside([x, y, x2, y2]: Box, [l, t, r, b]: Box): number {
  let from = 0, to = 1;
  const dx = x2 - x, dy = y2 - y;
  for (const [d, lo, hi] of [[dx, l - x, r - x], [dy, t - y, b - y]]) {
    if (Math.abs(d) < 1e-9) {
      if (lo > 0 || hi < 0) return 0;
      continue;
    }
    from = Math.max(from, Math.min(lo / d, hi / d));
    to = Math.min(to, Math.max(lo / d, hi / d));
  }
  return to > from ? (to - from) * Math.hypot(dx, dy) : 0;
}

/** 그림 하나. 그은 선과 놓은 글자의 자리를 기억해, 이름표를 선이나 다른 이름표를 가리지 않는 곳에 놓는다. */
class Figure {
  body = '';
  /** 화살촉의 자리 */
  heads: Pt[] = [];
  private lines: Box[] = [];
  private boxes: Box[] = [];
  constructor(readonly area: Box) {}

  add(svg: string) { this.body += svg; }
  /** 이름표가 피해 갈 자리 */
  block(...box: Box) { this.boxes.push(box); }
  line(x: number, y: number, x2: number, y2: number, color?: string, w?: number, dash?: string) {
    this.lines.push([x, y, x2, y2]);
    this.body += line(x, y, x2, y2, color, w, dash);
  }
  /** 가운데에 화살촉이 있는 광선. 빛줄기가 가늘어 화살촉이 겹치는 곳에서는 바깥 광선에만 붙인다(head) */
  ray(x: number, y: number, x2: number, y2: number, head = true) {
    this.line(x, y, x2, y2);
    if (!head || Math.hypot(x2 - x, y2 - y) < 44) return;
    const a = Math.atan2(y2 - y, x2 - x) * 180 / Math.PI, mx = (x + x2) / 2, my = (y + y2) / 2;
    this.heads.push([mx, my]);
    this.body += `<path d="M-6 -4L6 0L-6 4Z" fill="${INK}" transform="translate(${n(mx)} ${n(my)}) rotate(${n(a)})"/>`;
  }
  /** 후보 자리와 그 둘레를 차례로 보고, 가리는 것이 없는 첫 자리(없으면 가장 덜 가리는 자리)에 글을 놓는다 */
  text(name: string, spots: Spot[], { color = INK as string, size = 13, bold = false, rings = [12, 24, 36, 48] } = {}): Box {
    // 한글은 글자 크기의 0.92배, 숫자와 로마자는 0.6배쯤 되는 폭
    const w = [...name].reduce((sum, ch) => sum + (/[가-힣]/.test(ch) ? 0.92 : ch === ' ' ? 0.3 : 0.6), 0) * size;
    const around = rings.flatMap((r) => spots.flatMap(([x, y, anchor]) =>
      [[0, 1], [0, -1], [1, 0], [-1, 0], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]].map(([dx, dy]): Spot => [x + r * dx, y + r * dy, anchor])));
    let best = { cost: Infinity, spot: spots[0], box: [0, 0, 0, 0] as Box };
    for (const spot of [...spots, ...around]) {
      const [x, y, anchor = 'middle'] = spot;
      const l = anchor === 'start' ? x : anchor === 'end' ? x - w : x - w / 2;
      const box: Box = [l - 3, y - size * 0.85 - 2, l + w + 3, y + size * 0.2 + 2];
      const [al, at, ar, ab] = this.area;
      const out = Math.max(0, al - box[0], at - box[1], box[2] - ar, box[3] - ab);
      const cost = 1000 * out + this.lines.reduce((sum, s) => sum + inside(s, box), 0)
        + this.boxes.reduce((sum, b) => sum + 40 * Math.max(0, Math.min(b[2], box[2]) - Math.max(b[0], box[0])) * Math.max(0, Math.min(b[3], box[3]) - Math.max(b[1], box[1])), 0);
      if (cost < best.cost) best = { cost, spot, box };
      if (!cost) break;
    }
    const [x, y, anchor = 'middle'] = best.spot;
    this.boxes.push(best.box);
    this.body += `<text x="${n(x)}" y="${n(y)}" fill="${color}" text-anchor="${anchor}" font-size="${size}"${bold ? ' font-weight="700"' : ''}>${name}</text>`;
    return best.box;
  }
}

/** 렌즈 단면. h는 반 높이. ghost이면 채우지 않은 옅은 윤곽(정초점일 때의 접안렌즈 자리). */
function glass(x: number, y: number, h: number, convex: boolean, ghost = false) {
  const w = convex ? 1.5 : Math.min(13, 0.2 * h);
  const k = convex ? Math.min(30, 0.36 * h) : -0.45 * w;
  return `<path d="M${n(x - w)} ${n(y - h)}Q${n(x - k)} ${n(y)} ${n(x - w)} ${n(y + h)}H${n(x + w)}Q${n(x + k)} ${n(y)} ${n(x + w)} ${n(y - h)}Z"
    fill="${ghost ? 'none' : SURFACE}" stroke="${ghost ? BORDER : INK}" stroke-width="${ghost ? 1 : RAY}"/>`;
}

/** 거울 단면. back은 뒷면이 놓인 쪽(+1 오른쪽, −1 왼쪽)이고, 뒷면에 빗금을 긋는다. */
function mirror(x: number, y: number, h: number, bend: number, back: 1 | -1, hole = 0) {
  const at = (v: number): [number, number] => [x + bend * v * v / h, y + v];
  let d = '', hatch = '';
  for (const side of hole ? [-1, 1] : [0]) {
    const from = side ? hole * side : -h, to = side ? h * side : h;
    const steps = Math.max(6, Math.round(Math.abs(to - from) / 8));
    for (let i = 0; i <= steps; i++) {
      const [px, py] = at(from + (to - from) * i / steps);
      d += `${i ? 'L' : 'M'}${n(px)} ${n(py)}`;
      if (i) hatch += `M${n(px)} ${n(py)}l${6 * back} -6`;
    }
  }
  return `<path d="${hatch}" fill="none" stroke="${BORDER}" stroke-width="1"/><path d="${d}" fill="none" stroke="${INK}" stroke-width="2.5"/>`;
}

// ───────────────────────────── 광학대 ─────────────────────────────

export const OBJECT_HEIGHT = 6;
/** 눈금 0(렌즈 자리)에서 그림 좌우 끝과 위아래 끝까지 (cm) */
const REACH_X = 54, REACH_Y = 22;
/** 렌즈와 거울의 반 높이 (cm) */
const LENS_HALF = 13;

/** 물체와 상: 광축에서 끝까지 뻗은 화살표. 허상은 속이 비었다. */
function upright(x: number, y0: number, tip: number, color: string, hollow = false) {
  const up = tip < y0 ? -1 : 1;
  const head = Math.min(13, Math.abs(tip - y0) * 0.7), neck = tip - up * head;
  return `<path d="M${n(x - 2)} ${n(y0)}V${n(neck)}H${n(x - 7)}L${n(x)} ${n(tip)}L${n(x + 7)} ${n(neck)}H${n(x + 2)}V${n(y0)}Z"
    fill="${hollow ? PAPER_BG : color}" stroke="${color}" stroke-width="${hollow ? 1.5 : 1}" stroke-linejoin="round"/>`;
}

/** 광선의 번호. 광선 위에 얹어 어느 선의 것인지 헷갈리지 않게 한다 */
const badge = (x: number, y: number, no: number) => `<circle cx="${n(x)}" cy="${n(y)}" r="8.5" fill="${PAPER_BG}" stroke="${INK}"/>`
  + `<text x="${n(x)}" y="${n(y + 4.3)}" text-anchor="middle" font-size="12" font-weight="700" fill="${INK}">${no}</text>`;

const minus = (v: number) => String(v).replace('-', '−');

export function benchDiagram(type: ElementType, distance: number, focal: number, size: FigureSize = { width: 920, height: 510 }) {
  const result = benchImage(type, distance, focal);
  const { f, direction, x, magnification } = result;
  const h = OBJECT_HEIGHT;
  // 아래 변과 왼쪽 변에 자를 둔다. 나머지가 그림 자리다.
  const W = size.width, H = size.height, left = 32, bottom = 30;
  const right = W, floor = H - bottom;
  const sx = (right - left) / (2 * REACH_X), sy = floor / 2 / REACH_Y;
  const cx = (left + right) / 2, y0 = floor / 2;
  const X = (v: number) => cx + v * sx, Y = (v: number) => y0 - v * sy;
  const object = X(-distance);
  const shown = x !== null && Math.abs(x) <= REACH_X - 1.5 && Math.abs(magnification! * h) <= REACH_Y - 3;
  const virtual = shown && magnification! > 0;
  const fig = new Figure([left + 2, 2, right - 2, floor - 2]);

  // 자. 물체와 상의 자리를 세모로 짚는다
  fig.line(left, y0, right, y0, BORDER, 1);
  let ruler = line(left, floor, right, floor, INK, 1) + line(left, 0, left, floor, INK, 1);
  const tick = (cm: number, dense: boolean) => (cm % 10 === 0 ? 9 : cm % 5 === 0 ? 6 : dense ? 3 : 0);
  const number = (tx: number, ty: number, cm: number, anchor: Anchor) =>
    `<text x="${n(tx)}" y="${n(ty)}" fill="${INK}" text-anchor="${anchor}" font-size="12">${minus(cm)}</text>`;
  for (let cm = 1 - REACH_X; cm < REACH_X; cm++) {
    const t = tick(cm, sx >= 5);
    if (t) ruler += line(X(cm), floor, X(cm), floor + t, INK, 1);
    if (cm % (sx < 4 ? 20 : 10) === 0) ruler += number(X(cm), floor + 22, cm, 'middle');
  }
  for (let cm = 1 - REACH_Y; cm < REACH_Y; cm++) {
    const t = tick(cm, sy >= 5);
    if (t) ruler += line(left - t, Y(cm), left, Y(cm), INK, 1);
    if (cm % 10 === 0) ruler += number(left - 11, Y(cm) + 4, Math.abs(cm), 'end');
  }
  ruler += `<text x="${n(left - 4)}" y="${n(floor + 22)}" fill="${INK}" text-anchor="end" font-size="12">cm</text>`;
  const pointer = (px: number, color: string, hollow = false) =>
    `<path d="M${n(px - 5)} ${n(floor - 9)}h10l-5 9z" fill="${hollow ? PAPER_BG : color}" stroke="${color}" stroke-width="1"/>`;

  const lensHalf = LENS_HALF * sy;
  fig.add(result.mirror ? mirror(cx, y0, lensHalf, f < 0 ? 0.06 : -0.06, 1) : glass(cx, y0, lensHalf, f > 0));
  fig.block(cx - 14, y0 - lensHalf, cx + 14, y0 + lensHalf);

  // 물체 끝에서 나온 세 광선: 광축에 나란한 빛, 가운데로 가는 빛, 나갈 때 광축에 나란해지는 빛.
  // 셋째 광선이 닿는 높이는 상의 높이와 같다. 렌즈 밖이면 긋지 않는다.
  const third = magnification === null ? Infinity : magnification * h;
  const hits = [h, 0, ...(Math.abs(third) <= LENS_HALF - 0.5 ? [third] : [])];
  fig.add('<g clip-path="url(#ray-area)">');
  const badges: Pt[] = [];
  /** 물체와 상: [x, 끝의 y] */
  const arrows: Pt[] = [[object, Y(h)], ...(shown ? [[X(x!), Y(magnification! * h)] as Pt] : [])];
  const foci = (result.mirror ? [1] : [1, -1]).map((sign): Pt => [X(sign * direction * f), y0]);
  hits.forEach((hit, i) => {
    const slope = result.slope(h, hit);
    fig.ray(object, Y(h), cx, Y(hit));
    const end = Math.min(REACH_X, slope ? (REACH_Y - Math.sign(slope) * hit) / Math.abs(slope) : REACH_X);
    fig.ray(cx, Y(hit), X(direction * end), Y(hit + slope * end));
    if (result.distance !== null && result.distance < 0) fig.line(cx, Y(hit), X(x!), Y(h * magnification!), INK, 1.2, '5 4');
    // 번호는 광선이 가장 벌어지는 렌즈 가까이에 적는다. 자리가 없으면 물체 쪽으로, 그다음은 나가는 광선을 따라 옮긴다
    const gap = distance * sx, dy = -slope * sy / sx, long = Math.hypot(1, dy);
    const spots = [30, 50, 70, 90, 110].flatMap((d): Pt[] => (d < gap - 14 ? [[cx - d, Y(hit + (h - hit) * d / gap)]] : []))
      .concat([30, 44, 58, 72, 86, 100, 120, 140, 160].map((d): Pt => [cx + direction * d / long, Y(hit) + dy * d / long]));
    // 다른 번호, 초점, 화살촉, 물체, 상에서 가장 가까운 것까지의 거리. 19px이면 겹치지 않는다
    const room = ([bx, by]: Pt) => Math.min(19, ...[...badges, ...foci, ...fig.heads].map(([ax, ay]) => Math.hypot(bx - ax, by - ay)),
      ...arrows.map(([ax, tip]) => Math.hypot(bx - ax, by - clamp(by, Math.min(tip, y0), Math.max(tip, y0)))), 9 + by, 9 + floor - by, 9 + bx - left, 9 + right - bx);
    badges.push(spots.reduce((best, spot) => (room(spot) > room(best) ? spot : best)));
  });
  fig.add(badges.map(([bx, by], i) => badge(bx, by, i + 1)).join('') + '</g>');
  for (const [bx, by] of badges) fig.block(bx - 9, by - 9, bx + 9, by + 9);

  // 물체 자리와 그 아래의 ↔ 표시
  fig.block(object - 8, Y(h), object + 8, y0);
  fig.block(object - 15, y0 + 9, object + 15, y0 + 19);
  if (shown) fig.block(X(x!) - 7, Math.min(Y(third), y0), X(x!) + 7, Math.max(Y(third), y0));
  // 중학교 교과서처럼 렌즈 양쪽의 초점을 모두 F로 적는다. 거울의 초점은 거울 앞 하나다.
  // 글자가 초점에서 멀어지면 상의 이름처럼 읽히므로 가는 선으로 잇는다.
  for (const [fx] of foci) {
    const near: Spot[] = [[fx + 6, y0 - 7, 'start'], [fx - 6, y0 + 17, 'end'], [fx - 6, y0 - 7, 'end'], [fx + 6, y0 + 17, 'start']];
    const [l, t, r, b] = fig.text('F', fx > cx ? near : [near[1], near[0], ...near.slice(2)], { bold: true, rings: [5, 10, 16, 24] });
    const tx = clamp(fx, l, r), ty = clamp(y0, t, b);
    if (Math.hypot(tx - fx, ty - y0) > 12) fig.add(line(fx, y0, tx, ty, INK, 0.75));
    fig.add(dot(fx, y0));
  }
  if (shown) {
    const ix = X(x!), tip = Y(magnification! * h), up = magnification! > 0;
    fig.add(upright(ix, y0, tip, INK, virtual));
    fig.text(virtual ? '허상' : '실상', [[ix, up ? tip - 9 : tip + 19], [ix + 12, up ? tip : tip + 10, 'start'], [ix - 12, up ? tip : tip + 10, 'end'],
      [ix + 11, (tip + y0) / 2 + 5, 'start'], [ix - 11, (tip + y0) / 2 + 5, 'end'], [ix, up ? y0 + 20 : y0 - 9], [ix - 12, up ? y0 + 20 : y0 - 9, 'end']], { size: 15, bold: true });
    ruler += pointer(ix, INK, virtual);
  }
  ruler += pointer(object, ACCENT);
  fig.text('물체', [[object, Y(h) - 9], [object - 12, Y(h) + 6, 'end'], [object, y0 + 37], [object + 12, Y(h) - 9, 'start'],
    [object - 12, y0 - 6, 'end']], { color: ACCENT, size: 15, bold: true });
  fig.text(ELEMENTS[type], [[cx, y0 - lensHalf - 10], [cx, y0 + lensHalf + 20]], { size: 15, bold: true });
  if (!shown) {
    fig.text(x === null ? '나가는 빛이 평행해요' : '상이 그림 범위를 벗어났어요', [[cx, floor - 16], [cx, 22], [left + 14, 22, 'start'], [right - 14, 22, 'end'],
      [left + 14, floor - 16, 'start'], [right - 14, floor - 16, 'end']], { size: 15, bold: true });
  }
  // 물체 아래의 양쪽 화살표는 좌우로 끌 수 있다는 표시
  fig.add(`<g class="object-handle">${upright(object, y0, Y(h), ACCENT)}
    <path d="M${n(object - 15)} ${n(y0 + 14)}h30m-26 -4l-4 4l4 4m22 -8l4 4l-4 4" fill="none" stroke="${ACCENT}" stroke-width="1.5"/>
    <rect x="${n(object - 24)}" y="${n(Y(h) - 26)}" width="48" height="${n(h * sy + 56)}" fill="transparent"/></g>`);

  const centre = result.mirror ? '거울 한가운데에 닿는 빛' : '렌즈 한가운데를 지나는 빛';
  const focus = f > 0 ? (distance > f ? '초점을 지나서 온 빛' : '초점에서 나온 것처럼 가는 빛') : result.mirror ? '거울 뒤의 초점을 향하는 빛' : '렌즈 너머의 초점을 향하는 빛';
  const key = ['광축에 나란한 빛', centre, focus].slice(0, hits.length).map((name, i) => `<span><i class="ray-no">${i + 1}</i>${name}</span>`);
  if (virtual) key.push('<span><i class="key dash"></i>광선의 연장선</span>');
  return {
    result,
    /** 1 cm의 화면 폭(px) */
    pxPerCm: sx,
    svg: `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${ELEMENTS[type]}의 광선 경로">
      <defs><clipPath id="ray-area"><rect x="${left}" y="0" width="${n(right - left)}" height="${n(floor)}"/></clipPath></defs>${ruler}${fig.body}</svg>`,
    notes: key.join(''),
  };
}

// ───────────────────────────── 망원경 조립 ─────────────────────────────
//
// 광선의 진행과 초점 전후의 순서를 보이는 단면 모형이다. 길이와 지름은 서로 다른 축척이고,
// 대물렌즈 쪽 길이도 초점거리에 비례하지 않는다(로그 눈금). 다만 접안렌즈 부근은 한 축척
// kx(모형 단위/mm)로 그려서, 접안렌즈에서 사출동공까지의 거리(아이 릴리프)는 실제 비율을 따른다.
// 광선은 폭 920인 모형 좌표에서 얇은 렌즈 근축 추적(기울기 m' = m − y/f)으로 계산하고, AssemblyFrame이 화면 크기에 맞춘다.

const ASSEMBLY_SIZE: FigureSize = { width: 920, height: 520 };

export interface AssemblyOptions {
  /** 접안렌즈를 정초점 위치에서 옮긴 거리(mm). 양수는 바깥(눈 쪽)으로 뺌, 음수는 안쪽으로 밀어 넣음. */
  focusOffsetMm?: number;
  /** 초점 부근의 색수차 확대 그림을 넣는다. */
  showChromatic?: boolean;
  size?: FigureSize;
}

type Design = Telescope['design'];

/** 그림의 좌표계. u는 빛이 지나는 길을 따라 잰 거리, v는 광축에서 잰 높이(모형 단위)다. */
export interface AssemblyFrame {
  /** 화면에서 광축의 y(뉴턴식은 경통 축) */
  y0: number;
  /** 모형 1단위의 화면 길이(px): 광축을 따라, 광축에 수직으로. 뉴턴식은 빛이 꺾이므로 둘이 같다 */
  along: number; across: number;
  /** 빛이 그림 끝에 닿는 u */
  end: number;
  /** 접안렌즈와 눈 자리가 들어가야 하는 u */
  reach: number;
  /** 뉴턴식: 평면 부경에서 접히는 u(광축 위). 다른 광학계는 없음 */
  fold?: number;
  /** 화면 좌표 */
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
  /** 광선 높이 배율(그림의 구경 반 높이, 모형 단위) */
  aperturePx: number;
  /** 마지막 원뿔이 시작하는 곳의 광선 높이(굴절식은 대물렌즈, 뉴턴식은 주경, 카세그레인식은 부경) */
  startHeights: number[];
  /** 바로 렌즈가 없을 때의 초점(u)과 실제 초점(u) */
  apex0: number; apex: number;
  barlow: number; barlowU: number | null; barlowFocalPx: number | null; barlowHalf: number;
  /** 그림 축척의 접안 초점거리(부호 포함)와 접안렌즈 부근 축척(단위/mm) */
  eyeFocalPx: number; kx: number;
  /** 정초점 위치, 실제 그린 위치, 그림에 그린 이동(과장) */
  eyeU0: number; eyeU: number; shiftPx: number; focusOffsetMm: number;
  /** 사출동공 위치(u)와 정초점일 때 빛줄기의 반 높이. eyeRelief는 optics()의 값(mm) */
  pupilU: number; pupilHalf: number; eyeRelief: number;
  rays: TracedRay[];
  /** 녹색 초점을 0으로 한 청·녹·적 초점의 상대 위치(px, 대물렌즈에서 멀어지는 쪽 +). 축척 과장 */
  chromatic: { objective: Objective | null; shiftMm: number; spreadPx: number; blue: number; green: number; red: number };
}

const RAY_HEIGHTS = [-1, -0.62, 0.62, 1];
/** 초점 이동 과장: 그린 이동 = 0.45·(그린 접안 초점거리)·(1 − e^(−|δ|/τ)). 정초점에서 조금만 옮겨도 보이게 한다. */
const FOCUS_TAU_MM = 1;
const FOCUS_MAX = 0.45;
/** 접안렌즈 뒤로 필요한 공간 ≈ 접안 초점거리 × (1 + 과장 이동 0.45 + 아이 릴리프 최대 1.15) */
const EYE_ROOM = 2.6;

const finite = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
/** 대물렌즈 초점거리(mm)를 모형 길이로. 300 mm → 240, 두 배마다 65. */
const focalPx = (F: number) => 240 + 65 * Math.log2(Math.max(100, F) / 300);

/** 모형에서 뉴턴식의 주경과 평면 부경, 굴절식의 대물렌즈, 카세그레인식의 주경과 부경이 놓인 x */
const NEWTON = { primary: 640, side: 260, height: 470, axis: 310 };
const LENS_X = 150;
const CASSEGRAIN = { primary: 470, secondary: 250 };

function frameFor(design: Design, { width, height }: FigureSize): AssemblyFrame {
  if (design === 'newton') {
    // 주경에서 왼쪽으로 모이던 빛을 평면 부경(45°)이 위로 접는다.
    const a = Math.min(width / 740, height / NEWTON.height);
    const left = (width - 740 * a) / 2, y0 = (height - NEWTON.height * a) / 2 + NEWTON.axis * a;
    const fold = NEWTON.primary - NEWTON.side;
    return {
      y0, along: a, across: a, fold, end: fold + y0 / a, reach: fold + NEWTON.axis - 10,
      map: (u, v) => (u + v <= fold ? [left + (NEWTON.primary - u) * a, y0 + v * a] : [left + (NEWTON.side + v) * a, y0 - (u - fold) * a]),
    };
  }
  // 굴절식은 대물렌즈, 카세그레인식은 부경에서 시작한다. 높이는 가장 큰 구경(300 mm)이 이름표와 함께 들어가게 키운다.
  const x0 = design === 'cassegrain' ? CASSEGRAIN.secondary : LENS_X;
  const along = width / 920, across = Math.min(1.8 * along, (height / 2 - 30) / 150), y0 = height / 2;
  return { y0, along, across, end: 920 - x0, reach: 905 - x0, map: (u, v) => [(x0 + u) * along, y0 + v * across] };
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
  const frame = frameFor(design, opts.size ?? ASSEMBLY_SIZE);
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
  // 접안렌즈 축척: 그림 끝까지 들어가도록 줄인다.
  const room = frame.reach - apex;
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

/** 초점 부근 확대: 청·녹·적 광선이 모이는 점. */
function chromaticDetail(g: AssemblyGeometry) {
  const W = 220, H = 84, left = 0, right = W, axis = 31, spread = 28;
  const c = g.chromatic;
  const off = W / 2 - (Math.min(c.blue, c.green, c.red) + Math.max(c.blue, c.green, c.red)) / 2;
  const at = { red: off + c.red, green: off + c.green, blue: off + c.blue };
  // 겹치는 색은 굵기를 달리해 포갠다. 셋 다 보인다.
  const width = { red: 4.5, green: 2.8, blue: 1.2 };
  const same = (a: number, b: number) => Math.abs(a - b) < 1.5;
  let rays = '';
  for (const hue of ['red', 'green', 'blue'] as const) {
    const fx = at[hue];
    const alone = (['red', 'green', 'blue'] as const).every((other) => other === hue || !same(at[other], fx));
    // 색 이름이 있는 아래쪽까지 내려오지 않게 오른쪽 끝을 자른다
    const end = Math.min(right, fx + (fx - left) * 1.05);
    for (const side of [-1, 1]) {
      rays += line(left, axis + side * spread, end, axis - side * spread * (end - fx) / (fx - left), LIGHT[hue], alone ? RAY : width[hue]);
    }
  }
  const dots = (['red', 'green', 'blue'] as const).map((hue, i) => dot(at[hue], axis, LIGHT[hue], [6, 4.5, 2.5][i], ` data-role="focus-${hue}"`)).join('');
  // 초점마다 색 이름을 붙인다. 겹친 초점은 한 이름표로 묶고, 왼쪽 것은 왼쪽으로, 오른쪽 것은 오른쪽으로 비켜 적는다.
  const names: { x: number; name: string; color: string }[] = [];
  for (const [hue, name] of [['red', '빨강'], ['blue', '파랑'], ['green', '초록']] as const) {
    const twin = names.find((q) => same(q.x, at[hue]));
    if (twin) Object.assign(twin, { name: `${twin.name}·${name}`, color: INK });
    else names.push({ x: at[hue], name, color: LIGHT[hue] });
  }
  names.sort((a, b) => a.x - b.x);
  const labels = names.map((q, i) => {
    const anchor = names.length === 1 || (names.length === 3 && i === 1) ? 'middle' : i ? 'start' : 'end';
    const x = anchor === 'middle' ? q.x : q.x + (i ? -6 : 6);
    return `<text x="${n(x)}" y="${H - 5}" fill="${q.color}" text-anchor="${anchor}" font-size="13" font-weight="700">${q.name}</text>`;
  }).join('');
  const reflector = !c.objective;
  const caption = reflector ? '모든 색이 한 점에'
    : c.objective === 'singlet' ? '파랑은 앞, 빨강은 뒤에'
    : c.objective === 'achromat' ? '빨강·파랑 함께, 초록은 앞' : '세 색이 거의 한 점에';
  const note = reflector ? '반사식은 색수차가 없어요' : `간격 ${mm(c.shiftMm)} mm · 과장해 그림`;
  return `<figure class="optic-detail" data-role="chromatic-inset"><svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="초점 부근의 색수차">
    ${line(0, axis, W, axis, BORDER, 1)}${rays}${dots}${labels}</svg>
    <figcaption><b>색수차 확대 · ${reflector ? '반사 거울' : OBJECTIVES[c.objective!]}</b><span>${caption}</span><small>F 둘레의 네모 안 · ${note}</small></figcaption></figure>`;
}

/** 눈동자(검은 원, 지름 7 mm)와 거기에 닿는 빛(흰 원, 사출동공)을 같은 축척(지름 1 mm = 6 px)으로 비교. 12 mm까지 그린다. */
function pupilDetail(pupilMm: number, eyeRelief: number) {
  const r = Math.max(1.5, Math.min(36, 3 * Math.max(0, pupilMm)));
  const c = Math.max(21, r + 1);
  const eye = `<circle data-role="eye-pupil" cx="${n(c)}" cy="${n(c)}" r="21" fill="${INK}"/>`;
  const light = (extra = '') => `<circle cx="${n(c)}" cy="${n(c)}" r="${n(r)}" fill="${PAPER_BG}"${extra}/>`;
  return `<figure class="optic-detail"><svg width="${n(2 * c)}" height="${n(2 * c)}" viewBox="0 0 ${n(2 * c)} ${n(2 * c)}" role="img" aria-label="눈동자와 사출동공의 크기 비교">
    ${r > 21 ? light(` stroke="${INK}" stroke-width="${RAY}"`) + eye : eye + light()}</svg>
    <figcaption><b><i class="disc"></i>사출동공 ${pupilMm.toFixed(2)} mm</b><span><i class="disc eye"></i>눈동자 7 mm</span>
    <small>${eyeRelief < 0 ? `허상 · 접안렌즈 앞 ${mm(eyeRelief)} mm` : `눈 위치 · 접안렌즈 뒤 ${mm(eyeRelief)} mm`}</small></figcaption></figure>`;
}

/** 빛의 경로 그림(svg)과 그 아래에 적는 초점 상태, 눈동자 비교, 색수차 확대(notes) */
export function assemblyDiagram(s: Telescope, opts: AssemblyOptions = {}): { svg: string; notes: string } {
  const o = optics(s);
  const g = assemblyGeometry(s, opts);
  const { width: W, height: H } = opts.size ?? ASSEMBLY_SIZE;
  const { frame } = g;
  const { y0, along, across } = frame;
  const P = (u: number, v = 0) => frame.map(u, v);
  const newton = s.design === 'newton';
  const fig = new Figure([4, 4, W - 4, H - 4]);
  const h = g.aperturePx * across, rim = h + 12 * across;

  // 광축
  fig.line(0, y0, W, y0, BORDER, 1);
  if (newton) {
    const [sx] = P(frame.fold!);
    fig.line(sx, y0, sx, 0, BORDER, 1);
  }

  // 유리를 먼저 깔고 그 위에 광선을 긋는다
  const lensAt = (u: number, half: number, convex: boolean, ghost = false) => {
    const [x, y] = P(u);
    const [hx, hy] = newton ? [half, 12] : [12, half];
    if (!ghost) fig.block(x - hx, y - hy, x + hx, y + hy);
    return newton ? `<g transform="rotate(90 ${n(x)} ${n(y)})">${glass(x, y, half, convex, ghost)}</g>` : glass(x, y, half, convex, ghost);
  };
  const eyeHalf = (newton ? 40 : 42) * across, barlowHalf = g.barlowHalf * across;
  if (s.design === 'kepler' || s.design === 'galileo') fig.add(lensAt(0, rim, true));
  if (g.barlowU !== null) fig.add(lensAt(g.barlowU, barlowHalf, false));
  if (Math.abs(g.shiftPx) >= 0.5) fig.add(lensAt(g.eyeU0, eyeHalf, !o.galileo, true));
  fig.add(`<g data-role="eyepiece" data-u="${n(g.eyeU)}">${lensAt(g.eyeU, eyeHalf, !o.galileo)}</g>`);

  // 들어오는 평행광과 거울. 광선은 휜 거울 면에서 꺾인다
  const PRIMARY = -0.1;
  const surface = (x: number, v: number) => x + PRIMARY * v * v / rim;
  const incoming = (to: (v: number) => number) => { for (const k of RAY_HEIGHTS) fig.ray(0, y0 + k * h, to(k * h), y0 + k * h); };
  const place = (x: number, half: number, bend: number, back: 1 | -1, hole = 0) => {
    fig.add(mirror(x, y0, half, bend, back, hole));
    for (const side of [-1, 1]) fig.block(x - 12, y0 + Math.min(side * half, side * hole), x + 9, y0 + Math.max(side * half, side * hole));
  };
  if (s.design === 'cassegrain') {
    const primary = CASSEGRAIN.primary * along, secondary = CASSEGRAIN.secondary * along;
    incoming((v) => surface(primary, v));
    for (const k of RAY_HEIGHTS) fig.ray(surface(primary, k * h), y0 + k * h, secondary, y0 + k * h * 0.3);
    place(primary, rim, PRIMARY, 1, 15 * across);
    place(secondary, h * 0.34, -0.06, -1);
    fig.text('볼록 부경', [[secondary, y0 + h * 0.34 + 20], [secondary - 14, y0 - 8, 'end'], [secondary, y0 + rim + 18]], { bold: true });
    fig.text('구멍이 있는 주경', [[primary, y0 - rim - 10], [primary, y0 + rim + 18]], { bold: true });
  } else if (newton) {
    const [px] = P(0), [sx] = P(frame.fold!), m = 32 * along;
    incoming((v) => surface(px, v));
    place(px, rim, PRIMARY, 1);
    let back = '';
    for (let d = -m + 6; d <= m; d += 8) back += `M${n(sx + d)} ${n(y0 + d)}h-7`;
    fig.add(`<path d="${back}" fill="none" stroke="${BORDER}" stroke-width="1"/>` + line(sx - m, y0 - m, sx + m, y0 + m, INK, 2.5));
    fig.text('평면 부경', [[sx - m - 10, y0 + 18, 'end'], [sx - m - 10, y0 - 8, 'end'], [sx, y0 + rim + 16]], { bold: true });
    fig.text('오목 주경', [[px + 14, y0 - 8, 'start'], [px, y0 - rim - 10], [px, y0 + rim + 18]], { bold: true });
  } else {
    const [ox] = P(0);
    incoming(() => ox);
    fig.text('볼록 대물렌즈', [[ox, y0 - rim - 10], [ox, y0 + rim + 18]], { bold: true });
  }

  // 원뿔 → 바로 렌즈 → 접안렌즈 → 눈 쪽
  g.rays.forEach((r, k) => {
    const points = r.path.map(([u, v]) => P(u, v));
    if (newton) points[0][0] = surface(points[0][0], points[0][1] - y0);
    for (let i = 0; i + 1 < points.length; i++) fig.ray(...points[i], ...points[i + 1], r.path[i][0] < g.eyeU || k % 3 === 0);
    // 갈릴레이식: 오목 접안렌즈가 없었다면 모였을 점(연장선)
    if (o.galileo) fig.line(...P(g.eyeU, r.eyeV), ...P(g.apex), INK, 1.2, '5 4');
    // 바로 렌즈가 없었다면 모였을 원래 초점(연장선)
    if (g.barlowU !== null && r.barlowV !== null) fig.line(...P(g.barlowU, r.barlowV), ...P(g.apex0), INK, 1, '3 4');
  });

  // 초점과 사출동공. 사출동공은 접안렌즈에서 아이 릴리프만큼(접안렌즈 축척 kx) 떨어진 곳, 갈릴레이식은 경통 안쪽의 허상(점선)
  const [fx, fy] = P(g.apex), [ox, oy] = P(g.apex0), [ex, ey] = P(g.eyeU), [qx, qy] = P(g.pupilU);
  const near = Math.min(13, Math.abs(g.eyeFocalPx) * along * 0.6);
  if (opts.showChromatic) fig.add(`<rect x="${n(fx - near)}" y="${n(fy - near)}" width="${n(2 * near)}" height="${n(2 * near)}" fill="none" stroke="${INK}" stroke-width="1"/>`);
  fig.add(dot(fx, fy, INK, 4, ' data-role="focus"'));
  if (g.barlowU !== null) fig.add(`<circle cx="${n(ox)}" cy="${n(oy)}" r="3.5" fill="${PAPER_BG}" stroke="${INK}" stroke-width="1.2"/>`);
  const half = g.pupilHalf * across + 3;
  fig.add(`<ellipse data-role="exit-pupil" data-u="${n(g.pupilU)}" cx="${n(qx)}" cy="${n(qy)}" rx="${n(newton ? half : 4)}" ry="${n(newton ? 4 : half)}"
    fill="${PAPER_BG}" fill-opacity=".7" stroke="${INK}" stroke-width="2"${g.eyeRelief < 0 ? ' stroke-dasharray="4 3"' : ''}/>`);

  // 이름표는 그림을 다 그린 뒤 빈자리를 찾아 놓는다
  const beside = (x: number, y: number, gap: number): Spot[] => [[x - gap, y + 5, 'end'], [x + gap, y + 5, 'start']];
  const above = (x: number, y: number, gap: number): Spot[] => [[x, y - gap - 9], [x, y + gap + 18]];
  const around = newton ? beside : above;
  const mark = opts.showChromatic ? near + 3 : 6;
  fig.text('접안렌즈', around(ex, ey, eyeHalf + (newton ? 9 : 0)), { bold: true });
  if (g.barlowU !== null) fig.text(`바로 렌즈 ${whole(g.barlow)}×`, around(...P(g.barlowU), barlowHalf + (newton ? 9 : 0)), { bold: true });
  fig.text('F', newton ? beside(fx, fy, mark + 6) : [[fx, fy + mark + 15], [fx, fy - mark - 6], ...beside(fx, fy, mark + 4)], { size: 15, bold: true });
  if (g.barlowU !== null) fig.text('원래 초점', newton ? beside(ox, oy, barlowHalf + 6) : above(ox, oy, 14));
  fig.text('사출동공', around(qx, qy, half + 2));
  fig.text('평행광', [[10, y0 - h - 9, 'start'], [10, y0 + h + 18, 'start']]);

  // 아래 글: 초점 상태와 초점거리
  const delta = g.focusOffsetMm;
  const shown = Math.round(delta * 100) / 100;
  const moved = Math.abs(delta).toFixed(Math.abs(delta) >= 0.05 ? 1 : 2);
  const status = shown === 0 ? '초점이 맞았을 때: 나가는 빛이 평행해요'
    : shown > 0 ? `접안렌즈를 바깥으로 ${moved} mm 뺐을 때: 나가는 빛이 모여요`
    : `접안렌즈를 안으로 ${moved} mm 넣었을 때: 나가는 빛이 퍼져요`;
  const F = finite(s.focal, 0);
  const focalText = g.barlow > 1.001
    ? `유효 초점거리 ${whole(F)} × ${whole(g.barlow)} = ${whole(F * g.barlow)} mm`
    : o.reflector ? `유효 초점거리 ${whole(F)} mm` : `렌즈 사이 거리 ${whole(F + o.eyeFocal + delta)} mm`;
  return {
    svg: `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="망원경 내부 광선 경로">${fig.body}</svg>`,
    notes: `<div class="focus-state"><b>${status}</b><span>${focalText}</span>${shown === 0 ? '' : '<small>초점 이동은 과장해 그림</small>'}</div>`
      + pupilDetail(finite(o.pupil, 0), g.eyeRelief) + (opts.showChromatic ? chromaticDetail(g) : ''),
  };
}
