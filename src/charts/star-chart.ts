// CHART-01 성도와 ANNUAL-01 활동지를 SVG 글로 그린다. 순수 문자열이라 테스트에서도 만들 수 있다.
// 장면(src/engine/star-chart.ts)의 좌표는 수학 방향(y 위로 +)이므로 여기서 y를 뒤집는다.
// 색의 뜻은 src/views/palette.ts와 같다: 먹 = 별과 자오선, 주황 = 지평좌표, 파랑 = 적도좌표, 황토색 = 태양과 황도.
// 흑백으로 인쇄해도 구분되게 기준선은 굵기를 달리하고 이름을 선 옆에 쓰며, 천구의 적도에는 적경 눈금을 단다(개발 계획서 8.3).
import { bvToColor } from '../engine/catalog';
import type { BodyId } from '../engine/ephemeris';
import {
  ANNUAL_MODEL_VERSION, SEASONS, chartScene, equatorMeridianText, fmtHours, horizonDec, idealSun, solarTimeText, type ChartKind, type ChartLayers,
  type ChartOptions, type ChartScene, type Letter, type SeasonChart, type SeasonId, type XY,
} from '../engine/star-chart';
import { PRINTED } from '../views/palette';
import { el, esc, num, pathD, svgDoc, text, FONT_STACK } from './svg';

export type ChartStyle = 'print' | 'dark';

// 인쇄용과 발표용은 이 실습의 [바탕]에서 고른다. 화면의 [색 반전]은 성도와 활동지를 바꾸지 않는다
const { ACCENT, BORDER, EQUATORIAL, HORIZONTAL, INK, MUTED, PAPER_BG, SOLAR, SURFACE } = PRINTED;

interface Palette {
  /** 저장하는 파일의 바탕. 화면에서는 종이가 곧 바탕이라 칠하지 않는다 */
  bg: string;
  /** 하늘 안쪽과, 그 위에 놓인 글자의 둘레 */
  sky: string;
  /** 지평선 아래 */
  below: string;
  ink: string;
  muted: string;
  /** null이면 별 색(B−V) */
  star: string | null;
  /** 별자리 선 */
  line: string;
  /** 지평좌표: 지평선·방위각·고도와 그 눈금선 */
  horizontal: string;
  horizontalGrid: string;
  /** 적도좌표: 천구의 적도·적경·적위와 그 눈금선 */
  equatorial: string;
  equatorialGrid: string;
  ecliptic: string;
  /** 태양과 행성의 테두리 */
  edge: string;
}

const PALETTES: Record<ChartStyle, Palette> = {
  // 바탕을 흰색으로 두어야 프린터가 옅은 회색을 깔지 않는다
  print: {
    bg: '#ffffff', sky: '#ffffff', below: SURFACE, ink: INK, muted: MUTED, star: INK, line: BORDER,
    horizontal: HORIZONTAL, horizontalGrid: '#e6bd9f', equatorial: EQUATORIAL, equatorialGrid: '#a6c8e6', ecliptic: SOLAR, edge: INK,
  },
  // 종이와 먹을 뒤집고, 주황·파랑·황토색은 같은 색을 밝게 한 것
  dark: {
    bg: INK, sky: '#202327', below: '#0b0c0d', ink: PAPER_BG, muted: '#b9bab7', star: null, line: '#808284',
    horizontal: '#ff9d57', horizontalGrid: '#6d4c36', equatorial: '#7cbcf5', equatorialGrid: '#3b546b', ecliptic: '#e3b54f', edge: INK,
  },
};

/** 선의 굵기 (그림의 가로 크기 1000에 대한 값) */
const WIDTH = { grid: 0.9, line: 1, ecliptic: 1.6, meridian: 1.4, equator: 2, horizon: 2.4 } as const;

export interface DrawOptions {
  style: ChartStyle;
  /** 그림의 가로 크기 (사용자 단위) */
  size: number;
  /** 기본 글자 크기. 없으면 가로 크기의 2.5% */
  font?: number;
  /** 선 굵기와 별 크기의 배율. 없으면 가로 크기 1000에 1 */
  dot?: number;
  /** 적도 지도 아래에 읽는 법을 쓴다 (기본 true) */
  note?: boolean;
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

/** 적도 지도 둘레의 자리: 왼쪽은 적위, 아래는 적경 글자와 읽는 법 */
const mapMargin = (f: number, note: boolean) => ({ left: f * 3.2, right: f * 1.2, top: f * 0.8, bottom: f * (note ? 3.3 : 2) });

/** 가로 W, 세로 H인 자리에 들어가는 가장 큰 그림의 가로 크기 */
export function fitWidth(kind: ChartKind, W: number, H: number, font: number, note = true): number {
  if (kind === 'horizon') return Math.min(W, H);
  const m = mapMargin(font, note);
  return Math.min(W, 2 * (H - m.top - m.bottom) + m.left + m.right);
}

/** 글자 폭 어림 (한글 1em, 그 밖 0.6em) */
export function textWidth(s: string, size: number): number {
  let w = 0;
  for (const ch of s) w += /[ᄀ-ᇿ㄰-㆏가-힣]/.test(ch) ? 1 : 0.6;
  return w * size;
}

/** 별의 반지름: 등급에만 달려 있어 같은 묶음의 성도끼리 크기가 같다 (A-02) */
export const starRadius = (mag: number, k: number) => Math.max(0.5, 0.62 * (6.3 - mag)) * k;

/** 별의 밝기 눈금: 0등급부터 그린 등급까지. 성도와 같은 크기의 점으로 */
export function magScale(magLimit: number, o: { style: ChartStyle; font: number; dot: number }): Drawn {
  const P = PALETTES[o.style], f = o.font, step = f * 1.5;
  const name = '별의 밝기', left = textWidth(name, f) + f * 0.4;
  const out = [text(0, f * 1.85, name, { 'font-size': num(f), 'font-weight': 700, fill: P.ink })];
  const n = Math.floor(magLimit);
  for (let m = 0; m <= n; m++) {
    const x = left + step * (m + 0.5);
    // 성도의 별은 둘레를 바탕색으로 두르므로 그만큼 작게 보인다
    out.push(el('circle', { cx: x, cy: f * 0.45, r: starRadius(m, o.dot) - 0.35 * o.dot, fill: P.ink }));
    out.push(text(x, f * 1.85, String(m), { 'text-anchor': 'middle', 'font-size': num(f * 0.92), fill: P.muted }));
  }
  const end = left + step * (n + 1) + f * 0.2;
  out.push(text(end, f * 1.85, '등급', { 'font-size': num(f), fill: P.ink }));
  return { body: out.join(''), width: end + textWidth('등급', f), height: f * 2.2 };
}

interface Label {
  text: string;
  x: number;
  y: number;
  /** 먼저 자리를 잡는 차례 */
  rank: number;
  size: number;
  color: string;
  bold?: boolean;
  /** 놓아 볼 자리: (x, y)에서 글자 가운데까지 */
  tries: (w: number, h: number) => [number, number][];
  /** 자오선이 글자를 뚫고 지나가지 않게 비킨다 */
  offMeridian?: boolean;
}

/** 점의 오른쪽 위·왼쪽 위·바로 위·오른쪽 아래·왼쪽 아래 */
const beside = (w: number, h: number): [number, number][] => {
  const dx = w / 2 + h * 0.5, dy = h * 0.65;
  return [[dx, -dy], [-dx, -dy], [0, -h], [dx, dy * 1.4], [-dx, dy * 1.4]];
};
const centered = (_: number, h: number): [number, number][] => [[0, 0], [0, -h], [0, h]];

/** 성도 한 장을 (0, 0)–(width, height)에 그린다 */
export function drawChart(scene: ChartScene, o: DrawOptions): Drawn {
  const P = PALETTES[o.style];
  const k = o.dot ?? o.size / 1000;
  const f = o.font ?? o.size * 0.025;
  const small = f * 0.92; // 눈금 숫자와 별 이름
  const horizon = scene.kind === 'horizon';
  /** 글자에 견주어 그림이 작으면 방위각·고도·적위 숫자를 빼고 그만큼 크게 그린다 */
  const tight = horizon && f > o.size * 0.038;
  const width = o.size;
  let height: number, toXY: (p: XY) => [number, number], inside: (x: number, y: number) => boolean;
  let R = 0, cx = 0, cy = 0, mapW = 0, mapH = 0, left = 0, top = 0;
  if (horizon) {
    R = o.size / 2 - f * (tight ? 1.85 : 2);
    cx = o.size / 2;
    cy = o.size / 2;
    height = o.size;
    toXY = ([x, y]) => [cx + x * R, cy - y * R];
    inside = (x, y) => Math.hypot(x - cx, y - cy) < R - 2 * k;
  } else {
    const m = mapMargin(f, o.note !== false);
    left = m.left;
    top = m.top;
    mapW = o.size - left - m.right;
    mapH = mapW / 2;
    height = top + mapH + m.bottom;
    toXY = ([x, y]) => [left + ((x + 1) / 2) * mapW, top + ((1 - y) / 2) * mapH];
    inside = (x, y) => x > left + 2 * k && x < left + mapW - 2 * k && y > top + 2 * k && y < top + mapH - 2 * k;
  }
  const stroke = (key: keyof typeof WIDTH, color: string, paths: XY[][]) => (paths.length
    ? el('path', { d: paths.map((p) => pathD(p.map(toXY))).join(''), fill: 'none', stroke: color, 'stroke-width': WIDTH[key] * k, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }) : '');
  const ticks = (d: string, color: string) => (d ? el('path', { d, fill: 'none', stroke: color, 'stroke-width': 1.2 * k }) : '');
  const out: string[] = [];

  // 바탕
  if (horizon) out.push(el('circle', { cx, cy, r: R, fill: P.sky }));
  else out.push(el('rect', { x: left, y: top, width: mapW, height: mapH, fill: P.sky }));
  if (scene.below) out.push(el('path', { d: pathD(scene.below.map(toXY), true), fill: P.below }));
  out.push(stroke('grid', P.horizontalGrid, scene.altGrid));
  out.push(stroke('grid', P.equatorialGrid, scene.radecGrid));
  out.push(stroke('line', P.line, scene.lines));
  out.push(stroke('ecliptic', P.ecliptic, scene.ecliptic));
  out.push(stroke('equator', P.equatorial, scene.equator));
  out.push(stroke('meridian', P.ink, scene.meridian));
  out.push(stroke('horizon', P.horizontal, scene.horizon));

  // 테두리, 눈금, 방위
  const labels: Label[] = [];
  if (horizon) {
    out.push(ticks(scene.azTicks.map(({ az, xy }) => {
      const [x, y] = toXY(xy);
      const len = f * (az % 30 === 0 ? 0.55 : 0.3);
      return `M${num(x)} ${num(y)}l${num(((x - cx) / R) * len)} ${num(((y - cy) / R) * len)}`;
    }).join(''), P.horizontal));
    out.push(el('circle', { cx, cy, r: R, fill: 'none', stroke: P.horizontal, 'stroke-width': WIDTH.horizon * k }));
    const cardinal: [string, number, number][] = [['북', cx, cy - R - f * 0.65], ['남', cx, cy + R + f * 1.5], ['동', cx - R - f * 1.15, cy + f * 0.42], ['서', cx + R + f * 1.15, cy + f * 0.42]];
    for (const [t, x, y] of cardinal) {
      out.push(text(x, y, t, { 'text-anchor': 'middle', 'font-size': num(f * 1.15), 'font-weight': 700, fill: P.ink }));
    }
    if (scene.azTicks.length && !tight) {
      for (const az of [30, 60, 120, 150, 210, 240, 300, 330]) {
        const a = (az * Math.PI) / 180, name = `${az}°`;
        const r = R + f * 0.7 + (Math.abs(Math.sin(a)) * textWidth(name, small) + Math.abs(Math.cos(a)) * small) / 2;
        out.push(text(cx - r * Math.sin(a), cy - r * Math.cos(a) + f * 0.33, name, { 'text-anchor': 'middle', 'font-size': num(small), fill: P.horizontal }));
      }
    }
    // 적경 눈금: 천구의 적도에서 남쪽으로 짧게, 숫자는 두 시간마다 그 끝에
    const mark = f * 0.38;
    out.push(ticks(scene.raTicks.map(({ xy, dir }) => {
      const [x, y] = toXY(xy);
      return `M${num(x)} ${num(y)}l${num(dir[0] * mark)} ${num(-dir[1] * mark)}`;
    }).join(''), P.equatorial));
    for (const { h, xy, dir } of scene.raTicks) {
      if (h % 2) continue;
      const [x, y] = toXY(xy);
      labels.push({
        text: `${h}h`, x: x + dir[0] * (mark + small * 0.62), y: y - dir[1] * (mark + small * 0.62), rank: 0, size: small, color: P.equatorial, offMeridian: true,
        tries: (w) => [[0, 0], [w * 0.75, 0], [-w * 0.75, 0]],
      });
    }
  } else {
    out.push(el('rect', { x: left, y: top, width: mapW, height: mapH, fill: 'none', stroke: P.ink, 'stroke-width': 1.4 * k }));
    // 적경은 아래, 적위는 왼쪽. 글자가 커서 겹치면 4h나 6h마다 쓴다
    const c = scene.centerRaDeg, bottom = top + mapH;
    const step = [2, 4, 6].find((h) => (mapW * h) / 24 >= textWidth('24h', small) * 1.5) ?? 6;
    let marks = '';
    for (let h = 0; h < 24; h++) {
      const off = ((((h * 15 - c) % 360) + 540) % 360) - 180; // −180 ~ 180
      for (const x of off === -180 ? [-1, 1] : [-off / 180]) {
        const [px] = toXY([x, 0]);
        marks += `M${num(px)} ${num(bottom)}v${num(f * (h % step ? 0.25 : 0.45))}`;
        if (h % step) continue;
        out.push(text(px, bottom + f * 1.5, x === -1 && h === 0 ? '24h' : `${h}h`, { 'text-anchor': 'middle', 'font-size': num(small), fill: P.equatorial }));
      }
    }
    for (let dec = -90; dec <= 90; dec += 10) {
      const [, py] = toXY([0, dec / 90]);
      marks += `M${num(left)} ${num(py)}h${num(-f * (dec % 30 ? 0.25 : 0.45))}`;
      if (dec % 30) continue;
      out.push(text(left - f * 0.65, py + f * 0.33, `${dec > 0 ? '+' : dec < 0 ? '−' : ''}${Math.abs(dec)}°`, { 'text-anchor': 'end', 'font-size': num(small), fill: P.equatorial }));
    }
    out.push(ticks(marks, P.ink));
    if (o.note !== false) {
      const edgeRa = fmtHours(c + 180).replace(/ 00m$/, '').replace(' ', '');
      const edge = edgeRa === '0h' ? '0h=24h' : edgeRa;
      // 지도 폭에 들어가는 가장 긴 설명 (작은 그림에서는 줄여 쓴다)
      const notes = [
        `적경 ← 동쪽으로 커짐 · 지도 양 끝(${edge})에서 자름 · 극에 가까울수록 동서로 늘어남`,
        `적경 ← 동쪽으로 커짐 · 지도 양 끝(${edge})에서 자름`,
        `적경 ← 동쪽으로 커짐 · 양 끝 ${edge}`,
      ];
      const note = notes.find((n) => textWidth(n, small) <= mapW) ?? notes[2];
      out.push(text(left, bottom + f * 3, note, { 'font-size': num(Math.min(small, mapW / textWidth(note, 1))), fill: P.muted }));
    }
  }

  // 별
  out.push(el('g', { class: 'stars' }, scene.stars.map((s) => {
    const [x, y] = toXY(s.xy);
    return el('circle', { cx: x, cy: y, r: starRadius(s.mag, k), fill: P.star ?? bvToColor(s.bv), stroke: P.sky, 'stroke-width': num(0.7 * k) });
  })));

  // 천정, 천구 북극, 춘분점, 태양, 달과 행성
  const point = (xy: XY, shape: (x: number, y: number) => string, name: string, color: string, rank: number, bold = false) => {
    const [x, y] = toXY(xy);
    out.push(shape(x, y));
    labels.push({ text: name, x, y, rank, size: f, color, bold, tries: beside });
  };
  const u = f * 0.42;
  const cross = (color: string) => (x: number, y: number) => ticks(`M${num(x - u)} ${num(y)}h${num(2 * u)}M${num(x)} ${num(y - u)}v${num(2 * u)}`, color);
  const disc = (r: number, fill: string) => (x: number, y: number) => el('circle', { cx: x, cy: y, r, fill, stroke: P.edge, 'stroke-width': 1.2 * k });
  if (scene.zenith && scene.altGrid.length) point(scene.zenith, cross(P.horizontal), '천정', P.horizontal, 1, true);
  if (scene.pole) point(scene.pole, cross(P.equatorial), scene.cond.latDeg >= 0 ? '천구 북극' : '천구 남극', P.equatorial, 1);
  if (scene.equinox) point(scene.equinox, (x, y) => el('circle', { cx: x, cy: y, r: f * 0.28, fill: P.equatorial }), '춘분점', P.equatorial, 1);
  if (scene.sun) point(scene.sun, disc(f * 0.5, PRINTED.body.Sun.fill), '태양', P.ink, 1, true);
  for (const b of scene.bodies) point(b.xy, disc(f * 0.32, PRINTED.body[b.id as BodyId].fill), b.label, P.ink, 2);

  // 자오선과 지평선 아래의 이름
  if (scene.meridian.length) {
    const [x, y] = horizon ? [cx, cy + R * 0.66] : [toXY(scene.meridian[0][0])[0], top + f * 1.4];
    labels.push({ text: '자오선', x, y, rank: 1, size: f, color: P.ink, tries: beside });
  }
  if (scene.below) {
    // 가장 깊은 곳 가운데쯤에
    const pts = scene.below.slice(1, -1);
    const north = scene.cond.latDeg >= 0;
    const deep = pts.reduce((a, b) => (north ? (b[1] > a[1] ? b : a) : (b[1] < a[1] ? b : a)));
    const [x, y] = toXY([deep[0], (deep[1] + (north ? -1 : 1)) / 2]);
    labels.push({ text: '지평선 아래', x, y, rank: 1, size: f, color: P.muted, tries: beside });
  }
  for (const l of scene.labels) {
    const [x, y] = toXY(l.xy);
    if (l.kind === 'alt' || l.kind === 'dec') {
      if (!tight) labels.push({ text: l.text, x, y, rank: 2, size: small, color: l.kind === 'alt' ? P.horizontal : P.equatorial, offMeridian: true, tries: l.kind === 'alt' ? centered : beside });
    } else if (l.kind === 'line') labels.push({ text: l.text, x, y, rank: 1, size: f, color: l.text === '황도' ? P.ecliptic : P.equatorial, tries: beside });
    else if (l.kind === 'star') labels.push({ text: l.text, x, y, rank: 3, size: small, color: P.ink, tries: beside });
    else labels.push({ text: l.text, x, y, rank: 4, size: f, color: P.muted, tries: centered });
  }

  // 글자: 겹치거나 그림 밖으로 나가는 것은 빼고 놓는다. 별과 별자리의 이름은 밝은 별도 가리지 않는다
  labels.sort((a, b) => a.rank - b.rank);
  const placed: Box[] = [];
  const bright: Box[] = scene.stars.filter((s) => s.mag < 2).map((s) => {
    const [x, y] = toXY(s.xy), r = starRadius(s.mag, k);
    return { x: x - r, y: y - r, w: 2 * r, h: 2 * r };
  });
  const hits = (b: Box, list: Box[]) => list.some((p) => b.x < p.x + p.w && p.x < b.x + b.w && b.y < p.y + p.h && p.y < b.y + b.h);
  const meridianX = scene.meridian.length ? toXY(scene.meridian[0][0])[0] : null;
  /** 글자 둘레를 칠할 바탕색 */
  const ground = (x: number, y: number) => {
    if (!scene.below) return P.sky;
    const dec = 90 - ((y - top) / mapH) * 180, limit = horizonDec(scene.centerRaDeg - (((x - left) / mapW) * 2 - 1) * 180, scene.cond);
    return (scene.cond.latDeg >= 0 ? dec < limit : dec > limit) ? P.below : P.sky;
  };
  const texts: string[] = [];
  for (const l of labels) {
    const w = textWidth(l.text, l.size), h = l.size * 1.05;
    for (const [dx, dy] of l.tries(w, h)) {
      const x = l.x + dx, y = l.y + dy;
      const box = { x: x - w / 2, y: y - h / 2, w, h };
      if (!inside(box.x, box.y) || !inside(box.x + w, box.y + h) || !inside(box.x + w, box.y) || !inside(box.x, box.y + h) || hits(box, placed)) continue;
      if (l.rank >= 3 && hits(box, bright)) continue;
      if (l.offMeridian && meridianX !== null && Math.abs(x - meridianX) < w / 2 + k) continue;
      placed.push(box);
      texts.push(text(x, y + h * 0.3, l.text, {
        'text-anchor': 'middle', 'font-size': num(l.size), fill: l.color, 'font-weight': l.bold ? 700 : null,
        'paint-order': 'stroke', stroke: ground(x, y), 'stroke-width': num(f * 0.28), 'stroke-linejoin': 'round',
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

/** 저장하는 성도 한 장: 제목과 조건, 성도, 별의 밝기 눈금 */
export function chartDocument(scene: ChartScene, o: ChartDocOptions): string {
  const P = PALETTES[o.style];
  const chart = drawChart(scene, o);
  const f = o.font ?? o.size * 0.025;
  const scale = magScale(scene.magLimit, { style: o.style, font: f * 0.8, dot: o.dot ?? o.size / 1000 });
  const pad = f * 0.8;
  let y = 0;
  const head: string[] = [];
  if (o.title) {
    y += f * 1.7;
    head.push(text(pad, y, o.title, { 'font-size': num(f * 1.15), 'font-weight': 700, fill: P.ink }));
  }
  for (const n of o.notes ?? []) {
    y += f * 1.25;
    head.push(text(pad, y, n, { 'font-size': num(f * 0.78), fill: P.muted }));
  }
  if (y) y += f * 0.8;
  // 지평 성도는 둥글어서 왼쪽 아래 구석이 비고, 적도 지도는 아래에 한 줄을 더 둔다
  const round = scene.kind === 'horizon';
  const height = y + chart.height + (round ? 0 : scale.height + pad);
  return svgDoc({
    width: chart.width, height, background: P.bg,
    title: o.title ?? (round ? '지평 성도' : '적도 지도'),
    body: [
      ...head,
      el('g', { transform: `translate(0 ${num(y)})` }, chart.body),
      el('g', { transform: `translate(${num(round ? pad : mapMargin(f, true).left)} ${num(height - scale.height - pad * 0.4)})` }, scale.body),
    ],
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
  const re = f * 0.7;
  const at = (a: number, r = rho): [number, number] => [cx + r * Math.cos(a), cy - r * Math.sin(a)];
  const head = (x: number, y: number, ux: number, uy: number, s: number) =>
    `M${num(x)} ${num(y)}L${num(x - ux * s - uy * s * 0.4)} ${num(y - uy * s + ux * s * 0.4)}L${num(x - ux * s + uy * s * 0.4)} ${num(y - uy * s - ux * s * 0.4)}Z`;
  const out: string[] = [];
  out.push(el('circle', { cx, cy, r: rho, fill: 'none', stroke: P.line, 'stroke-width': f * 0.06 }));
  // 공전 방향 (시계 반대 방향): 오른쪽 위 궤도 위의 화살표
  const a0 = (30 * Math.PI) / 180, a1 = (58 * Math.PI) / 180;
  const [x0, y0] = at(a0), [x1, y1] = at(a1);
  out.push(el('path', { d: `M${num(x0)} ${num(y0)}A${num(rho)} ${num(rho)} 0 0 0 ${num(x1)} ${num(y1)}`, fill: 'none', stroke: P.ink, 'stroke-width': f * 0.1 }));
  out.push(el('path', { d: head(x1, y1, -Math.sin(a1), -Math.cos(a1), f * 0.55), fill: P.ink }));
  const [lx, ly] = at((44 * Math.PI) / 180, rho + f * 0.9);
  out.push(text(lx, ly, '공전 방향', { 'font-size': num(f * 0.8), fill: P.ink }));
  // 태양
  out.push(el('circle', { cx, cy, r: f * 0.85, fill: PRINTED.body.Sun.fill, stroke: P.edge, 'stroke-width': f * 0.06 }));
  out.push(text(cx, cy + f * 1.95, '태양', { 'text-anchor': 'middle', 'font-size': num(f * 0.85), 'font-weight': 700, fill: P.ink }));
  // 춘분점 방향 (아주 먼 곳이라 어느 지구에서나 같은 방향)
  const ey = o.height - f * 0.5;
  out.push(el('path', { d: `M${num(o.width * 0.6)} ${num(ey)}H${num(o.width - f * 0.9)}`, stroke: P.equatorial, 'stroke-width': f * 0.1 }));
  out.push(el('path', { d: head(o.width - f * 0.3, ey, 1, 0, f * 0.6), fill: P.equatorial }));
  out.push(text(o.width - f * 0.3, ey - f * 0.6, '춘분점 쪽 (적경 0h, 아주 멀리)', { 'text-anchor': 'end', 'font-size': num(f * 0.75), fill: P.equatorial }));
  // 지구 네 자리와 빈칸: 궤도 바깥쪽, 밤 쪽 화살표 너머에 한 줄로
  for (const s of SEASONS) {
    const lam = ((s.sunLonDeg + 180) * Math.PI) / 180;
    const [x, y] = at(lam);
    const ux = Math.round(Math.cos(lam)), uy = -Math.round(Math.sin(lam));
    // 낮(태양 쪽) 반은 희게, 밤 반은 어둡게
    const nx = -uy * re, ny = ux * re;
    out.push(el('circle', { cx: x, cy: y, r: re, fill: PRINTED.shell }));
    out.push(el('path', { d: `M${num(x + nx)} ${num(y + ny)}A${num(re)} ${num(re)} 0 0 1 ${num(x - nx)} ${num(y - ny)}Z`, fill: BORDER }));
    out.push(el('circle', { cx: x, cy: y, r: re, fill: 'none', stroke: P.ink, 'stroke-width': f * 0.07 }));
    if (o.night) {
      const L = f * 1.1;
      out.push(el('path', { d: `M${num(x + ux * re)} ${num(y + uy * re)}l${num(ux * L)} ${num(uy * L)}`, stroke: P.ink, 'stroke-width': f * 0.09 }));
      out.push(el('path', { d: head(x + ux * (re + L + f * 0.4), y + uy * (re + L + f * 0.4), ux, uy, f * 0.5), fill: P.ink }));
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
    out.push(el('rect', { x: rx, y: bmid - bh / 2, width: bw, height: bh, fill: 'none', stroke: P.ink, 'stroke-width': f * 0.06 }));
    const letter = o.letters?.[s.id];
    if (letter) out.push(text(rx + bw / 2, bmid + f * 0.4, letter, { 'text-anchor': 'middle', 'font-size': num(f * 1.1), 'font-weight': 700, fill: ACCENT }));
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

/** 네 성도를 겹선 테두리 하나에 넣고 가는 선으로 칸을 나눈다. 칸의 왼쪽 위에 글자 */
function sheetCharts(set: SeasonChart[], o: SheetOptions, teacher: boolean): { body: string; bottom: number } {
  const P = PALETTES.print;
  const top = 300, colW = (A4.w - 2 * A4.m) / 2, headH = 80, font = 27;
  const size = o.kind === 'horizon' ? 880 : colW - 40;
  const layers = teacher ? o.layers : studentLayers(o.layers);
  const out: string[] = [];
  let rowH = 0;
  set.forEach((c, i) => {
    const scene = chartScene(c.cond, { kind: o.kind, magLimit: o.magLimit, layers: { ...layers, sun: teacher && layers.sun } });
    if (!teacher) scene.equinox = null; // '춘분점'이 계절의 답처럼 읽히지 않게 적경 0h만 남긴다
    const chart = drawChart(scene, { style: 'print', size, font, dot: 1.1, note: false });
    rowH = headH + chart.height + 14;
    const x = A4.m + (i % 2) * colW, y = top + Math.floor(i / 2) * rowH;
    const head = [text(x + 24, y + 66, c.letter, { 'font-size': 60, 'font-weight': 700, fill: P.ink })];
    if (teacher) {
      head.push(text(x + 84, y + 40, `${c.season.ko} 무렵 · 태양 황경 ${c.season.sunLonDeg}°`, { 'font-size': 28, 'font-weight': 700, fill: ACCENT }));
      head.push(text(x + 84, y + 72, `태양 적경 ${fmtHours(c.sunRaDeg)} · 자오선(남중) 적경 ${fmtHours(c.meridianRaDeg)}`, { 'font-size': 24, fill: P.ink }));
    }
    out.push(el('g', { 'data-chart': c.letter }, [
      ...head,
      el('g', { transform: `translate(${num(x + (colW - size) / 2)} ${num(y + headH)})` }, chart.body),
    ]));
  });
  const w = A4.w - 2 * A4.m, bottom = top + 2 * rowH;
  const frame = [
    el('path', { d: `M${A4.m + colW} ${top}V${num(bottom)}M${A4.m} ${num(top + rowH)}h${w}`, stroke: BORDER, 'stroke-width': 1.5 }),
    el('path', { d: `M${A4.m} ${top}h${w}V${num(bottom)}h${-w}zM${A4.m - 8} ${top - 8}h${w + 16}V${num(bottom + 8)}h${-w - 16}z`, fill: 'none', stroke: P.ink, 'stroke-width': 2.5 }),
  ];
  return { body: frame.join('') + out.join(''), bottom: bottom + 8 };
}

function sheetHeader(o: SheetOptions, title: string, teacher: boolean): string[] {
  const P = PALETTES.print, right = A4.w - A4.m;
  const map = o.kind === 'horizon' ? '지평 성도(하늘을 올려다본 모양: 북이 위, 동이 왼쪽)' : '적도 지도(어두운 곳은 지평선 아래, 적경은 왼쪽으로 커짐)';
  const scale = magScale(o.magLimit, { style: 'print', font: 26, dot: 1.1 });
  return [
    text(A4.m, 140, title, { 'font-size': 56, 'font-weight': 700, fill: P.ink }),
    teacher
      ? text(right, 140, '교사용 · 학생에게 주지 마세요', { 'text-anchor': 'end', 'font-size': 30, 'font-weight': 700, fill: P.ink })
      : text(right - 440, 140, '이름', { 'text-anchor': 'end', 'font-size': 30, fill: P.ink }) + el('path', { d: `M${right - 420} 144H${right}`, stroke: P.ink, 'stroke-width': 2 }),
    text(A4.m, 206, `네 성도는 같은 곳(${latText(o.latDeg)})에서 같은 시각, ${solarTimeText(o.hoursFromMidnight)}에 본 하늘${teacher ? '입니다. 본 날만 다릅니다.' : '이에요. 본 날만 달라요.'}`, { 'font-size': 30, fill: P.ink }),
    text(A4.m, 256, `${map} · ${o.magLimit}등급까지의 별${teacher ? '' : ' · 별자리 이름 지움'}`, { 'font-size': 26, fill: P.muted }),
    el('g', { transform: `translate(${num(right - scale.width)} ${num(256 - 26 * 1.85)})` }, scale.body),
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
  const top = charts.bottom + 24;
  const orbitW = 1180, orbitH = Math.min(A4.h - A4.m - top, 640);
  const orbit = drawOrbit({ width: orbitW, height: orbitH, style: 'print', letters: null, night: false });
  const rx = A4.m + orbitW + 40, rw = A4.w - A4.m - rx;
  const tasks: [string, string][] = [
    ['1', '성도마다 자오선(북-천정-남)에 걸린 적경을 읽어 보세요.'],
    ['2', '그날 밤 지구는 공전 궤도의 어디에 있었을까요? 공전 그림의 빈칸에 성도의 글자를 쓰세요.'],
    ['3', '그렇게 정한 까닭에 ○ 하세요.'],
    ...WHY_CHOICES.map((c, i): [string, string] => ['', `${CIRCLED[i]} ${c}`]),
  ];
  const right: string[] = [];
  let ty = top + 50;
  for (const [n, t] of tasks) {
    const lines = wrapLines(t, rw - 36, 28);
    if (n) right.push(text(rx, ty, n, { 'font-size': 28, 'font-weight': 700, fill: P.ink }));
    right.push(...lines.map((line, i) => text(rx + 36, ty + i * 38, line, { 'font-size': 28, fill: P.ink })));
    ty += 38 * lines.length + 10;
  }
  if (o.sunTable) {
    ty += 20;
    right.push(text(rx, ty, '태양의 적경 (단서)', { 'font-size': 28, 'font-weight': 700, fill: P.ink }));
    for (const s of SEASONS) {
      ty += 38;
      right.push(text(rx, ty, `${s.ko} 무렵 (${s.month})`, { 'font-size': 26, fill: P.ink }));
      right.push(text(rx + rw, ty, fmtHours(idealSun(s.sunLonDeg).raDeg).replace(' 00m', '').replace(' ', ''), { 'font-size': 26, fill: P.ink, 'text-anchor': 'end' }));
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
  const top = charts.bottom + 24;
  const orbitW = 1180, orbitH = Math.min(A4.h - A4.m - top, 640);
  const letters = Object.fromEntries(set.map((c) => [c.season.id, c.letter])) as Record<SeasonId, Letter>;
  const orbit = drawOrbit({ width: orbitW, height: orbitH, style: 'print', letters, night: true });
  const rx = A4.m + orbitW + 40, rw = A4.w - A4.m - rx;
  const key = answerKey(set);
  const right: string[] = [text(rx, top + 50, '정답', { 'font-size': 28, 'font-weight': 700, fill: P.ink })];
  let ty = top + 50;
  for (const a of key) {
    ty += 40;
    right.push(text(rx, ty, `${a.letter} → ${a.seasonKo} 무렵`, { 'font-size': 26, 'font-weight': 700, fill: ACCENT }));
    right.push(text(rx + rw, ty, `자오선 ${fmtHours(a.meridianRaHours * 15)}`, { 'font-size': 22, fill: P.ink, 'text-anchor': 'end' }));
  }
  ty += 44;
  right.push(text(rx, ty, `3번 까닭: ${CIRCLED[WHY_ANSWER]} ${WHY_CHOICES[WHY_ANSWER]}`, { 'font-size': 23, 'font-weight': 700, fill: ACCENT }));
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
