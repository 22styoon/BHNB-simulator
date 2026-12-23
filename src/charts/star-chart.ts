// CHART-01 성도와 ANNUAL-01 활동지를 SVG 글로 그린다. 순수 문자열이라 테스트에서도 만들 수 있다.
// 장면(src/engine/star-chart.ts)의 좌표는 수학 방향(y 위로 +)이므로 여기서 y를 뒤집는다.
// 흑백으로 인쇄해도 구분되도록 기준선마다 색과 함께 선 모양(실선·점선·긴 점선)을 다르게 쓴다(개발 계획서 8.3).
import { bvToColor } from '../engine/catalog';
import {
  ANNUAL_MODEL_VERSION, SEASONS, chartScene, equatorMeridianText, fmtHours, idealSun, solarTimeText, type ChartLayers, type ChartOptions,
  type ChartScene, type Letter, type SeasonChart, type SeasonId, type XY,
} from '../engine/star-chart';
import { el, esc, num, pathD, svgDoc, text, FONT_STACK } from './svg';

export type ChartStyle = 'print' | 'dark';

interface Palette {
  bg: string;
  disc: string;
  ink: string;
  muted: string;
  /** null이면 별 색(B−V) */
  star: string | null;
  halo: string;
  line: string;
  grid: string;
  equator: string;
  ecliptic: string;
  meridian: string;
  frame: string;
  below: string;
  belowOpacity: number;
  sun: string;
  body: string;
}

export const PALETTES: Record<ChartStyle, Palette> = {
  print: {
    bg: '#ffffff', disc: '#ffffff', ink: '#111111', muted: '#555555', star: '#000000', halo: '#ffffff', line: '#8c8c8c',
    grid: '#9aa3ad', equator: '#1f5fa8', ecliptic: '#b5651d', meridian: '#2a7a4b', frame: '#111111', below: '#000000', belowOpacity: 0.09,
    sun: '#c98a00', body: '#7a3fa0',
  },
  dark: {
    bg: '#06121f', disc: '#0b1b2d', ink: '#eef3fc', muted: '#abc0cd', star: null, halo: '#0b1b2d', line: '#5d7894',
    grid: '#3d5670', equator: '#66d9e8', ecliptic: '#f3c27a', meridian: '#78bdff', frame: '#abc0cd', below: '#000000', belowOpacity: 0.45,
    sun: '#ffd84a', body: '#ff9f80',
  },
};

/** 선 모양: [굵기, 점선] (굵기는 그림 크기 1000에 대한 값) */
const STROKES = {
  line: [1.1, ''],
  altGrid: [0.9, '7 6'],
  radecGrid: [0.9, '2 5'],
  equator: [1.8, ''],
  ecliptic: [1.6, '12 6'],
  meridian: [1.4, '14 5 3 5'],
  horizon: [1.6, ''],
} as const;

export interface DrawOptions {
  style: ChartStyle;
  /** 그림의 가로 크기 (사용자 단위) */
  size: number;
  /** 글자 크기 배율 (기본 1). 인쇄 활동지처럼 그림이 작게 찍힐 때 키운다 */
  fontScale?: number;
}

export interface Drawn {
  body: string;
  width: number;
  height: number;
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 글자 폭 어림 (한글 1em, 그 밖 0.6em) */
export function textWidth(s: string, size: number): number {
  let w = 0;
  for (const ch of s) w += /[ᄀ-ᇿ㄰-㆏가-힣]/.test(ch) ? 1 : 0.6;
  return w * size;
}

/** 별의 반지름: 등급에만 달려 있어 같은 묶음의 성도끼리 크기가 같다 (A-02) */
export const starRadius = (mag: number, k: number) => Math.max(0.5, 0.62 * (6.3 - mag)) * k;

/** 성도 한 장을 (0, 0)–(width, height)에 그린다 */
export function drawChart(scene: ChartScene, o: DrawOptions): Drawn {
  const P = PALETTES[o.style];
  const k = o.size / 1000;
  const f = 25 * k * (o.fontScale ?? 1); // 기본 글자 크기
  const horizon = scene.kind === 'horizon';
  let width = o.size, height: number, toXY: (p: XY) => [number, number], inside: (x: number, y: number) => boolean;
  let R = 0, cx = 0, cy = 0, mapW = 0, mapH = 0, left = 0, top = 0;
  if (horizon) {
    R = o.size / 2 - f * 2.3;
    cx = o.size / 2;
    cy = o.size / 2;
    height = o.size;
    toXY = ([x, y]) => [cx + x * R, cy - y * R];
    inside = (x, y) => Math.hypot(x - cx, y - cy) < R - 2 * k;
  } else {
    left = f * 3.4;
    top = f * 1.2;
    mapW = o.size - left - f * 1.2;
    mapH = mapW / 2;
    height = top + mapH + f * 3.6;
    toXY = ([x, y]) => [left + ((x + 1) / 2) * mapW, top + ((1 - y) / 2) * mapH];
    inside = (x, y) => x > left + 2 * k && x < left + mapW - 2 * k && y > top + 2 * k && y < top + mapH - 2 * k;
  }
  const d = (paths: XY[][]) => paths.map((p) => pathD(p.map(toXY))).join('');
  const stroke = (key: keyof typeof STROKES, color: string, paths: XY[][]) => {
    if (!paths.length) return '';
    const [w, dash] = STROKES[key];
    return el('path', { d: d(paths), fill: 'none', stroke: color, 'stroke-width': w * k, 'stroke-dasharray': dash ? dash.split(' ').map((v) => num(+v * k)).join(' ') : null, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
  };
  const halo = { 'paint-order': 'stroke', stroke: P.halo, 'stroke-width': num(f * 0.28), 'stroke-linejoin': 'round' };
  const out: string[] = [];

  // 바탕
  if (horizon) out.push(el('circle', { cx, cy, r: R, fill: P.disc }));
  else out.push(el('rect', { x: left, y: top, width: mapW, height: mapH, fill: P.disc }));
  if (scene.below) {
    out.push(el('path', { d: pathD(scene.below.map(toXY), true), fill: P.below, 'fill-opacity': P.belowOpacity }));
  }
  out.push(stroke('altGrid', P.grid, scene.altGrid));
  out.push(stroke('radecGrid', P.grid, scene.radecGrid));
  out.push(stroke('line', P.line, scene.lines));
  out.push(stroke('ecliptic', P.ecliptic, scene.ecliptic));
  out.push(stroke('equator', P.equator, scene.equator));
  out.push(stroke('meridian', P.meridian, scene.meridian));
  out.push(stroke('horizon', P.frame, scene.horizon));

  // 테두리와 방위
  const placed: Box[] = [];
  const reserve = (b: Box) => placed.push(b);
  if (horizon) {
    out.push(el('circle', { cx, cy, r: R, fill: 'none', stroke: P.frame, 'stroke-width': 2 * k }));
    const ticks = scene.azTicks.map(({ az, xy }) => {
      const [x, y] = toXY(xy);
      const ux = (x - cx) / R, uy = (y - cy) / R;
      const len = az % 30 === 0 ? f * 0.55 : f * 0.3;
      return `M${num(x)} ${num(y)}L${num(x + ux * len)} ${num(y + uy * len)}`;
    }).join('');
    if (ticks) out.push(el('path', { d: ticks, stroke: P.frame, 'stroke-width': 1.2 * k }));
    const cardinal: [string, number, number][] = [['북', cx, cy - R - f * 0.75], ['남', cx, cy + R + f * 1.55], ['동', cx - R - f * 1.25, cy + f * 0.4], ['서', cx + R + f * 1.25, cy + f * 0.4]];
    for (const [t, x, y] of cardinal) {
      out.push(text(x, y, t, { 'text-anchor': 'middle', 'font-size': num(f * 1.15), 'font-weight': 700, fill: P.ink }));
    }
    if (scene.azTicks.length) {
      for (const az of [30, 60, 120, 150, 210, 240, 300, 330]) {
        const a = (az * Math.PI) / 180, r = R + f * 1.15;
        out.push(text(cx - r * Math.sin(a), cy - r * Math.cos(a) + f * 0.3, `${az}°`, { 'text-anchor': 'middle', 'font-size': num(f * 0.72), fill: P.muted }));
      }
    }
  } else {
    out.push(el('rect', { x: left, y: top, width: mapW, height: mapH, fill: 'none', stroke: P.frame, 'stroke-width': 1.6 * k }));
    // 적경 글자 (아래), 적위 글자 (왼쪽)
    const c = scene.centerRaDeg;
    // 글자가 커서 겹치면 4h나 6h마다 쓴다
    const step = [2, 4, 6].find((h) => (mapW * h) / 24 >= textWidth('24h', f * 0.8) * 1.5) ?? 6;
    for (let h = 0; h < 24; h += step) {
      const off = ((((h * 15 - c) % 360) + 540) % 360) - 180; // −180 ~ 180
      const xs = off === -180 ? [-1, 1] : [-off / 180];
      for (const x of xs) {
        const label = x === -1 && h === 0 ? '24h' : `${h}h`;
        const [px] = toXY([x, 0]);
        out.push(text(px, top + mapH + f * 1.1, label, { 'text-anchor': 'middle', 'font-size': num(f * 0.8), fill: P.muted }));
      }
    }
    for (let dec = -90; dec <= 90; dec += 30) {
      const [, py] = toXY([0, dec / 90]);
      out.push(text(left - f * 0.4, py + f * 0.3, `${dec > 0 ? '+' : dec < 0 ? '−' : ''}${Math.abs(dec)}°`, { 'text-anchor': 'end', 'font-size': num(f * 0.8), fill: P.muted }));
    }
    const edgeRa = fmtHours(c + 180).replace(/ 00m$/, '').replace(' ', '');
    const edge = edgeRa === '0h' ? '0h=24h' : edgeRa;
    // 지도 폭에 들어가는 가장 긴 설명 (작은 그림에서는 줄여 쓴다)
    const notes = [
      `적경 ← 동쪽으로 커짐 · 지도 양 끝(${edge})에서 자름 · 극에 가까울수록 동서로 늘어남`,
      `적경 ← 동쪽으로 커짐 · 지도 양 끝(${edge})에서 자름`,
      `적경 ← 동쪽으로 커짐 · 양 끝 ${edge}`,
    ];
    const note = notes.find((n) => textWidth(n, f * 0.72) <= mapW) ?? notes[2];
    const noteSize = Math.min(f * 0.72, mapW / textWidth(note, 1));
    out.push(text(left, top + mapH + f * 2.5, note, { 'font-size': num(noteSize), fill: P.muted }));
  }

  // 별
  const stars = scene.stars.map((s) => {
    const [x, y] = toXY(s.xy);
    return el('circle', { cx: x, cy: y, r: starRadius(s.mag, k), fill: P.star ?? bvToColor(s.bv), stroke: P.halo, 'stroke-width': num(0.7 * k) });
  });
  out.push(el('g', { class: 'stars' }, stars));

  // 천정, 천구 북극, 춘분점, 태양, 행성
  const labels: { text: string; x: number; y: number; kind: string; color?: string }[] = [];
  const mark = (xy: XY, shape: (x: number, y: number) => string, label: string, color: string, kind: 'line' | 'star') => {
    const [x, y] = toXY(xy);
    out.push(shape(x, y));
    labels.push({ text: label, x, y, kind, color });
  };
  const u = f * 0.32;
  if (scene.zenith && scene.altGrid.length) {
    mark(scene.zenith, (x, y) => el('path', { d: `M${num(x - u)} ${num(y)}h${num(2 * u)}M${num(x)} ${num(y - u)}v${num(2 * u)}`, stroke: P.frame, 'stroke-width': 1.4 * k }), '천정', P.ink, 'line');
  }
  if (scene.pole) {
    mark(scene.pole, (x, y) => el('circle', { cx: x, cy: y, r: f * 0.22, fill: 'none', stroke: P.equator, 'stroke-width': 1.4 * k }), scene.cond.latDeg >= 0 ? '천구 북극' : '천구 남극', P.equator, 'line');
  }
  if (scene.equinox) {
    mark(scene.equinox, (x, y) => el('path', { d: `M${num(x)} ${num(y - u)}l${num(u)} ${num(u)}l${num(-u)} ${num(u)}l${num(-u)} ${num(-u)}z`, fill: P.equator }), '춘분점', P.equator, 'line');
  }
  if (scene.sun) mark(scene.sun, (x, y) => el('circle', { cx: x, cy: y, r: f * 0.42, fill: P.sun, stroke: P.halo, 'stroke-width': 1.2 * k }), '태양', P.sun, 'star');
  for (const b of scene.bodies) mark(b.xy, (x, y) => el('circle', { cx: x, cy: y, r: f * 0.3, fill: P.body, stroke: P.halo, 'stroke-width': k }), b.label, P.body, 'star');

  // 자오선 이름
  if (scene.meridian.length) {
    if (horizon) labels.push({ text: '자오선', x: cx, y: cy + R * 0.62, kind: 'line', color: P.meridian });
    else {
      const [x] = toXY(scene.meridian[0][0]);
      labels.push({ text: '자오선', x, y: top + f * 0.9, kind: 'line', color: P.meridian });
    }
  }
  if (scene.below) {
    // 가장 깊은 곳 가운데쯤에 '지평선 아래'
    const pts = scene.below.slice(1, -1);
    const north = scene.cond.latDeg >= 0;
    const deep = pts.reduce((a, b) => (north ? (b[1] > a[1] ? b : a) : (b[1] < a[1] ? b : a)));
    const [x, y] = toXY([deep[0], (deep[1] + (north ? -1 : 1)) / 2]);
    labels.push({ text: '지평선 아래', x, y, kind: 'line', color: P.muted });
  }
  for (const l of scene.labels) {
    const [x, y] = toXY(l.xy);
    const color = l.kind === 'tick' ? P.muted : l.text === '천구의 적도' ? P.equator : l.text === '황도' ? P.ecliptic : P.ink;
    labels.push({ text: l.text, x, y, kind: l.kind, color });
  }

  // 글자: 겹치거나 그림 밖으로 나가는 것은 빼고 놓는다 (눈금 → 기준선 → 별 → 별자리 차례)
  const order = ['tick', 'line', 'star', 'name'];
  labels.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  const overlaps = (b: Box) => placed.some((p) => b.x < p.x + p.w && p.x < b.x + b.w && b.y < p.y + p.h && p.y < b.y + b.h);
  const texts: string[] = [];
  for (const l of labels) {
    const size = l.kind === 'tick' ? f * 0.78 : l.kind === 'name' ? f * 0.86 : f * 0.84;
    const w = textWidth(l.text, size), h = size * 1.05;
    // 놓아 볼 자리: 글자 가운데를 점 오른쪽 위·왼쪽 위·바로 위·아래 등에
    const gap = l.kind === 'tick' ? 0 : size * 0.45;
    const tries: [number, number][] = l.kind === 'tick' || l.kind === 'name'
      ? [[0, 0], [0, -size], [0, size]]
      : [[gap + w / 2, -gap], [-gap - w / 2, -gap], [0, -size], [gap + w / 2, size * 0.9], [-gap - w / 2, size * 0.9]];
    for (const [dx, dy] of tries) {
      const bx = l.x + dx - w / 2, by = l.y + dy - h / 2;
      const box = { x: bx, y: by, w, h };
      if (!inside(bx, by) || !inside(bx + w, by + h) || overlaps(box)) continue;
      reserve(box);
      texts.push(text(l.x + dx, by + h * 0.8, l.text, {
        'text-anchor': 'middle', 'font-size': num(size), fill: l.color ?? P.ink, 'font-weight': l.kind === 'name' ? 600 : null, ...halo,
      }));
      break;
    }
  }
  out.push(el('g', { class: 'labels' }, texts));
  return { body: out.join(''), width, height };
}

export interface ChartDocOptions extends DrawOptions {
  /** 위에 쓰는 제목 (교사용 조건 글) */
  title?: string;
  notes?: string[];
}

/** 성도 한 장의 SVG 문서 */
export function chartDocument(scene: ChartScene, o: ChartDocOptions): string {
  const P = PALETTES[o.style];
  const chart = drawChart(scene, o);
  const f = 25 * (o.size / 1000);
  const pad = f;
  let y = 0;
  const head: string[] = [];
  if (o.title) {
    y += f * 1.6;
    head.push(text(pad, y, o.title, { 'font-size': num(f * 1.15), 'font-weight': 700, fill: P.ink }));
  }
  for (const n of o.notes ?? []) {
    y += f * 1.25;
    head.push(text(pad, y, n, { 'font-size': num(f * 0.78), fill: P.muted }));
  }
  if (y) y += f * 0.6;
  return svgDoc({
    width: chart.width, height: chart.height + y, background: P.bg,
    title: o.title ?? (scene.kind === 'horizon' ? '지평 성도' : '적도 지도'),
    body: [...head, el('g', { transform: `translate(0 ${num(y)})` }, chart.body)],
  });
}

// ---------- 공전 그림 (A-05) ----------

export interface OrbitOptions {
  width: number;
  height: number;
  style: ChartStyle;
  /** 계절마다 써 넣을 성도 글자. null이면 빈칸 (학생용) */
  letters: Partial<Record<SeasonId, Letter>> | null;
  /** 지구에서 밤 쪽으로 화살표와 자정의 남중 적경 (교사용) */
  night: boolean;
}

/**
 * 북쪽(황도 북극)에서 내려다본 지구의 공전. 춘분점 방향(적경 0h)을 오른쪽에 둔다.
 * 태양 황경이 L일 때 지구는 태양에서 황경 L + 180° 쪽에 있고, 공전은 시계 반대 방향이다.
 * 밤(자정) 쪽은 태양 반대쪽이라 지구의 태양 중심 황경과 같은 방향이다.
 */
export function drawOrbit(o: OrbitOptions): Drawn {
  const P = PALETTES[o.style];
  const f = Math.min(o.width, o.height) * 0.045;
  const cx = o.width * 0.46, cy = o.height * 0.47;
  const rho = Math.min(o.width * 0.15, o.height * 0.27);
  const re = f * 0.55;
  const at = (a: number, r = rho): [number, number] => [cx + r * Math.cos(a), cy - r * Math.sin(a)];
  const head = (x: number, y: number, ux: number, uy: number, s: number) =>
    `M${num(x)} ${num(y)}L${num(x - ux * s - uy * s * 0.5)} ${num(y - uy * s + ux * s * 0.5)}L${num(x - ux * s + uy * s * 0.5)} ${num(y - uy * s - ux * s * 0.5)}Z`;
  const out: string[] = [];
  out.push(el('circle', { cx, cy, r: rho, fill: 'none', stroke: P.line, 'stroke-width': f * 0.08 }));
  // 공전 방향 (시계 반대 방향): 오른쪽 위 궤도 위의 화살표
  const a0 = (30 * Math.PI) / 180, a1 = (58 * Math.PI) / 180;
  const [x0, y0] = at(a0), [x1, y1] = at(a1);
  out.push(el('path', { d: `M${num(x0)} ${num(y0)}A${num(rho)} ${num(rho)} 0 0 0 ${num(x1)} ${num(y1)}`, fill: 'none', stroke: P.ink, 'stroke-width': f * 0.12 }));
  out.push(el('path', { d: head(x1, y1, -Math.sin(a1), -Math.cos(a1), f * 0.5), fill: P.ink }));
  const [lx, ly] = at((44 * Math.PI) / 180, rho + f * 0.9);
  out.push(text(lx, ly, '공전 방향', { 'font-size': num(f * 0.8), fill: P.ink }));
  // 태양
  out.push(el('circle', { cx, cy, r: f * 0.75, fill: P.sun }));
  out.push(text(cx, cy + f * 1.8, '태양', { 'text-anchor': 'middle', 'font-size': num(f * 0.85), fill: P.ink }));
  // 춘분점 방향 (아주 먼 곳이라 어느 지구에서나 같은 방향)
  const ey = o.height - f * 0.5;
  out.push(el('path', { d: `M${num(o.width * 0.6)} ${num(ey)}H${num(o.width - f * 0.9)}`, stroke: P.equator, 'stroke-width': f * 0.12 }));
  out.push(el('path', { d: head(o.width - f * 0.3, ey, 1, 0, f * 0.6), fill: P.equator }));
  out.push(text(o.width - f * 0.3, ey - f * 0.6, '춘분점 쪽 (적경 0h, 아주 멀리)', { 'text-anchor': 'end', 'font-size': num(f * 0.75), fill: P.equator }));
  // 지구 네 자리와 빈칸: 궤도 바깥쪽, 밤 쪽 화살표 너머에 한 줄로
  for (const s of SEASONS) {
    const lam = ((s.sunLonDeg + 180) * Math.PI) / 180;
    const [x, y] = at(lam);
    const ux = Math.round(Math.cos(lam)), uy = -Math.round(Math.sin(lam));
    // 낮(태양 쪽) 반은 희게, 밤 반은 어둡게
    const nx = -uy * re, ny = ux * re;
    out.push(el('circle', { cx: x, cy: y, r: re, fill: '#ffffff', stroke: P.ink, 'stroke-width': f * 0.08 }));
    out.push(el('path', { d: `M${num(x + nx)} ${num(y + ny)}A${num(re)} ${num(re)} 0 0 1 ${num(x - nx)} ${num(y - ny)}Z`, fill: '#34495e' }));
    if (o.night) {
      const L = f * 1.1;
      out.push(el('path', { d: `M${num(x + ux * re)} ${num(y + uy * re)}L${num(x + ux * (re + L))} ${num(y + uy * (re + L))}`, stroke: P.meridian, 'stroke-width': f * 0.1 }));
      out.push(el('path', { d: head(x + ux * (re + L + f * 0.4), y + uy * (re + L + f * 0.4), ux, uy, f * 0.45), fill: P.meridian }));
    }
    const name = `${s.ko} (${s.month})`, fs = f * 0.8, bw = f * 2.2, bh = f * 1.5;
    const w = textWidth(name, fs) + f * 0.5 + textWidth('성도', f * 0.75) + f * 0.3 + bw;
    const gap = re + f * 1.9;
    // 덩어리의 왼쪽 끝과 가운데 높이
    const bx = ux > 0 ? x + gap : ux < 0 ? x - gap - w : x - w / 2;
    const bmid = uy > 0 ? y + gap + bh / 2 : uy < 0 ? y - gap - bh / 2 : y;
    out.push(text(bx, bmid + fs * 0.35, name, { 'font-size': num(fs), fill: P.ink }));
    const tx = bx + textWidth(name, fs) + f * 0.5;
    out.push(text(tx, bmid + fs * 0.35, '성도', { 'font-size': num(f * 0.75), fill: P.muted }));
    const rx = tx + textWidth('성도', f * 0.75) + f * 0.3;
    out.push(el('rect', { x: rx, y: bmid - bh / 2, width: bw, height: bh, fill: 'none', stroke: P.ink, 'stroke-width': f * 0.07 }));
    const letter = o.letters?.[s.id];
    if (letter) out.push(text(rx + bw / 2, bmid + f * 0.4, letter, { 'text-anchor': 'middle', 'font-size': num(f * 1.1), 'font-weight': 700, fill: P.meridian }));
  }
  return { body: out.join(''), width: o.width, height: o.height };
}

// ---------- 네 계절 활동지 (A4) ----------

export interface SheetOptions {
  kind: ChartOptions['kind'];
  magLimit: number;
  layers: ChartLayers;
  latDeg: number;
  hoursFromMidnight: number;
  /** 학생용 활동지에 태양 적경 표를 넣는다 */
  sunTable: boolean;
}

const A4 = { w: 2100, h: 2970, m: 90 };

/** 학생용에서는 계절을 알려 주는 층을 끈다: 태양, 행성, 별자리 이름 (A-03) */
export function studentLayers(layers: ChartLayers): ChartLayers {
  return { ...layers, sun: false, bodies: false, conNames: false };
}

const latText = (lat: number) => (lat === 0 ? '적도' : `${lat > 0 ? '북위' : '남위'} ${Math.abs(lat)}°`);

function sheetCharts(set: SeasonChart[], o: SheetOptions, teacher: boolean): { body: string; bottom: number } {
  const P = PALETTES.print;
  const colW = (A4.w - 2 * A4.m - 40) / 2;
  const size = o.kind === 'horizon' ? colW * 0.95 : colW;
  const layers = teacher ? o.layers : studentLayers(o.layers);
  const out: string[] = [];
  let y = 300, rowH = 0;
  set.forEach((c, i) => {
    const col = i % 2;
    if (col === 0 && i) y += rowH;
    const x = A4.m + col * (colW + 40);
    const scene = chartScene(c.cond, { kind: o.kind, magLimit: o.magLimit, layers: { ...layers, sun: teacher && layers.sun } });
    const chart = drawChart(scene, { style: 'print', size, fontScale: 1.22 });
    const headH = 64;
    const head = [
      el('circle', { cx: x + 30, cy: y + 30, r: 28, fill: 'none', stroke: P.ink, 'stroke-width': 3 }),
      text(x + 30, y + 44, c.letter, { 'text-anchor': 'middle', 'font-size': 40, 'font-weight': 700, fill: P.ink }),
    ];
    if (teacher) {
      head.push(text(x + 76, y + 30, `${c.season.ko} 무렵 · 태양 황경 ${c.season.sunLonDeg}°`, { 'font-size': 30, 'font-weight': 700, fill: P.meridian }));
      head.push(text(x + 76, y + 64, `태양 적경 ${fmtHours(c.sunRaDeg)} · 자오선(남중) 적경 ${fmtHours(c.meridianRaDeg)}`, { 'font-size': 24, fill: P.muted }));
    }
    out.push(el('g', { 'data-chart': c.letter }, [
      ...head,
      el('g', { transform: `translate(${num(x + (colW - size) / 2)} ${num(y + headH + 10)})` }, chart.body),
    ]));
    rowH = Math.max(col ? rowH : 0, headH + 10 + chart.height + 24);
  });
  return { body: out.join(''), bottom: y + rowH };
}

function sheetHeader(o: SheetOptions, title: string, teacher: boolean): string[] {
  const P = PALETTES.print;
  const map = o.kind === 'horizon' ? '지평 성도(하늘을 올려다본 모양: 북이 위, 동이 왼쪽)' : '적도 지도(어두운 곳은 지평선 아래)';
  return [
    text(A4.m, 150, title, { 'font-size': 56, 'font-weight': 700, fill: P.ink }),
    text(A4.w - A4.m, 150, teacher ? '교사용 · 학생에게 주지 마세요' : '이름 ______________', { 'text-anchor': 'end', 'font-size': 30, fill: teacher ? '#b00020' : P.ink, 'font-weight': teacher ? 700 : null }),
    text(A4.m, 212, `네 성도는 같은 곳(${latText(o.latDeg)})에서 같은 시각, ${solarTimeText(o.hoursFromMidnight)}에 본 하늘${teacher ? '입니다. 본 날만 다릅니다.' : '이에요. 본 날만 달라요.'}`, { 'font-size': 30, fill: P.ink }),
    text(A4.m, 256, `${map} · ${o.magLimit}등급까지의 별${teacher ? '' : ' · 별자리 이름 지움'}`, { 'font-size': 26, fill: P.muted }),
  ];
}

/** 활동지 3번: 까닭을 글로 쓰지 않고 고른다 (○ 하기). 정답은 WHY_ANSWER번째 */
export const WHY_CHOICES = ['밤에는 태양 반대쪽 하늘이 보인다', '밤에는 태양이 있는 쪽 하늘이 보인다', '별이 계절마다 스스로 자리를 옮긴다'];
export const WHY_ANSWER = 0;
const CIRCLED = '①②③④⑤';

/** 학생용 활동지: 순서를 섞은 성도 A~D와 빈 공전 그림. 날짜·계절·씨앗은 넣지 않는다 */
export function studentSheet(set: SeasonChart[], o: SheetOptions): string {
  const P = PALETTES.print;
  const charts = sheetCharts(set, o, false);
  const top = charts.bottom + 10;
  const orbitW = 1180, orbitH = Math.min(A4.h - A4.m - top, 640);
  const orbit = drawOrbit({ width: orbitW, height: orbitH, style: 'print', letters: null, night: false });
  const rx = A4.m + orbitW + 40, rw = A4.w - A4.m - rx;
  const tasks = [
    '1. 성도마다 자오선(북-천정-남)에 걸린 적경을 읽어 보세요.',
    '2. 그날 밤 지구는 공전 궤도의 어디에 있었을까요?',
    '   공전 그림의 빈칸에 성도의 글자를 쓰세요.',
    '3. 그렇게 정한 까닭에 ○ 하세요.',
    ...WHY_CHOICES.map((c, i) => `   ${CIRCLED[i]} ${c}`),
  ];
  const right: string[] = [];
  let ty = top + 50;
  for (const t of tasks) {
    const lines = wrapLines(t, rw, 28);
    right.push(...lines.map((line, i) => text(rx, ty + i * 38, line, { 'font-size': 28, fill: P.ink, 'xml:space': 'preserve' })));
    ty += 38 * lines.length + 8;
  }
  if (o.sunTable) {
    ty += 20;
    right.push(text(rx, ty, '태양의 적경 (단서)', { 'font-size': 28, 'font-weight': 700, fill: P.ink }));
    for (const s of SEASONS) {
      ty += 38;
      right.push(text(rx + 10, ty, `${s.ko} 무렵 (${s.month})`, { 'font-size': 26, fill: P.ink }));
      right.push(text(rx + rw - 10, ty, fmtHours(idealSun(s.sunLonDeg).raDeg).replace(' 00m', '').replace(' ', ''), { 'font-size': 26, fill: P.ink, 'text-anchor': 'end' }));
    }
  }
  const meta = {
    app: 'BHNB-simulator', experiment: 'ANNUAL-01', modelVersion: ANNUAL_MODEL_VERSION, sheet: 'student',
    inputs: { latDeg: o.latDeg, hoursFromMidnight: o.hoursFromMidnight, kind: o.kind, magLimit: o.magLimit, layers: studentLayers(o.layers) },
  };
  return a4Doc('성도 A~D', meta, [
    ...sheetHeader(o, '성도 A~D', false),
    charts.body,
    el('g', { transform: `translate(${A4.m} ${num(top)})`, 'data-part': 'orbit' }, orbit.body),
    el('g', { 'data-part': 'tasks' }, right),
  ]);
}

export interface AnswerKey {
  letter: Letter;
  season: SeasonId;
  seasonKo: string;
  sunLonDeg: number;
  sunRaHours: number;
  sunDecDeg: number;
  /** 그 시각 자오선에 걸린 적경 = 지방항성시 (시) */
  meridianRaHours: number;
  /** 한밤중이면 자오선에 걸릴 적경 (시) */
  midnightRaHours: number;
  why: string;
}

const hours = (deg: number) => Number(((((deg % 360) + 360) % 360) / 15).toFixed(4));

export function answerKey(set: SeasonChart[]): AnswerKey[] {
  return set.map((c) => {
    const sunH = hours(c.sunRaDeg), mid = hours(c.sunRaDeg + 180);
    return {
      letter: c.letter, season: c.season.id, seasonKo: c.season.ko, sunLonDeg: c.season.sunLonDeg,
      sunRaHours: sunH, sunDecDeg: Number(c.sunDecDeg.toFixed(4)), meridianRaHours: hours(c.meridianRaDeg), midnightRaHours: mid,
      why: `${c.season.ko} 무렵 태양은 적경 ${Math.round(sunH)}h 쪽에 있습니다. 한밤중에는 태양 반대쪽인 적경 ${Math.round(mid)}h 부근이 ${equatorMeridianText(c.cond.latDeg)}에 옵니다.`,
    };
  });
}

/** 교사용 정답지: 같은 성도에 계절·태양 적경·자오선 적경을 적고, 공전 그림을 채운다 */
export function teacherSheet(set: SeasonChart[], o: SheetOptions, seed: number, url: string): string {
  const P = PALETTES.print;
  const charts = sheetCharts(set, o, true);
  const top = charts.bottom + 10;
  const orbitW = 1180, orbitH = Math.min(A4.h - A4.m - top, 640);
  const letters = Object.fromEntries(set.map((c) => [c.season.id, c.letter])) as Record<SeasonId, Letter>;
  const orbit = drawOrbit({ width: orbitW, height: orbitH, style: 'print', letters, night: true });
  const rx = A4.m + orbitW + 40, rw = A4.w - A4.m - rx;
  const key = answerKey(set);
  const right: string[] = [text(rx, top + 50, '정답', { 'font-size': 28, 'font-weight': 700, fill: P.ink })];
  let ty = top + 50;
  for (const a of key) {
    ty += 40;
    right.push(text(rx, ty, `${a.letter} → ${a.seasonKo} 무렵`, { 'font-size': 25, 'font-weight': 700, fill: P.meridian }));
    right.push(text(rx + rw, ty, `자오선 ${fmtHours(a.meridianRaHours * 15)}`, { 'font-size': 22, fill: P.ink, 'text-anchor': 'end' }));
  }
  ty += 44;
  right.push(text(rx, ty, `3번 까닭: ${CIRCLED[WHY_ANSWER]} ${WHY_CHOICES[WHY_ANSWER]}`, { 'font-size': 23, 'font-weight': 700, fill: P.meridian }));
  ty += 52;
  for (const line of wrapLines(`순서 씨앗 ${seed} · 태양은 황도 위(이상화), 원 궤도, 지방 태양시 기준. 실제 날짜의 자정(KST)과 다를 수 있습니다.`, rw, 21)) {
    right.push(text(rx, ty, line, { 'font-size': 21, fill: P.muted }));
    ty += 30;
  }
  const meta = {
    app: 'BHNB-simulator', experiment: 'ANNUAL-01', modelVersion: ANNUAL_MODEL_VERSION, sheet: 'teacher', seed,
    inputs: { latDeg: o.latDeg, hoursFromMidnight: o.hoursFromMidnight, kind: o.kind, magLimit: o.magLimit, layers: o.layers },
    answers: key, url,
  };
  return a4Doc('성도 A~D 정답', meta, [
    ...sheetHeader(o, '성도 A~D 정답', true),
    charts.body,
    el('g', { transform: `translate(${A4.m} ${num(top)})`, 'data-part': 'orbit' }, orbit.body),
    el('g', { 'data-part': 'answers' }, right),
  ]);
}

function a4Doc(title: string, meta: unknown, body: string[]): string {
  const json = JSON.stringify(meta).replace(/]]>/g, ']]]]><![CDATA[>');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="297mm" viewBox="0 0 ${A4.w} ${A4.h}" font-family="${esc(FONT_STACK)}">`
    + el('title', {}, esc(title))
    + `<metadata><![CDATA[${json}]]></metadata>`
    + el('rect', { x: 0, y: 0, width: '100%', height: '100%', fill: '#ffffff' })
    + body.join('') + '</svg>';
}

/** 너비에 맞춰 줄을 나눈다 (띄어쓰기 단위) */
export function wrapLines(s: string, width: number, size: number): string[] {
  const lead = /^\s*/.exec(s)![0];
  const words = s.trim().split(' ');
  const lines: string[] = [];
  let cur = lead;
  for (const w of words) {
    const next = cur.trim() ? `${cur} ${w}` : lead + w;
    if (textWidth(next, size) > width && cur.trim()) {
      lines.push(cur);
      cur = lead + w;
    } else cur = next;
  }
  if (cur.trim()) lines.push(cur);
  return lines;
}
