// DEPTH-01 그림: 우주에서 본 오리온자리(원근 투영 3차원)와 지구에서 본 하늘(평면).
// WebGL 없이 캔버스에 그린다. 좌표 규약은 engine/orion.ts (지구 = 원점, 오리온 = −z, 북쪽 = +y, 서쪽 = +x).
import { FONT_STACK } from '../charts/svg';
import { STARS, bvToColor } from '../engine/catalog';
import { DEG, scale, type Vec3 } from '../engine/coords';
import {
  ORION_LINES, ORION_STARS, distanceLy, fmtLy, magnitudeAt, measuredLy, rangeLy, skyPoint, slideToSphere, sphereRadius, starPosition, toModel,
  type DistanceOverrides, type DistanceSource, type OrionId,
} from '../engine/orion';
import { fitCanvas, type FixedSize } from './day-views';
import { OrbitCamera, earthAmount, type ScreenPoint, type View } from './orion-camera';

export const ORION_COLORS = {
  bg: '#06121f',
  real: '#f3c27a',
  flat: '#78bdff',
  sight: '#dfe8f2',
  earth: '#5aa7d8',
  floor: '#6d8ea3',
  pair: '#90d4cb',
  text: '#eef3fc',
  muted: '#abc0cd',
};

export interface OrionScene {
  source: DistanceSource;
  moved: DistanceOverrides;
  /** 0 지구 → 1 바깥 → 2 시선 → 3 천구에 비추기 → 4 다시 지구 */
  step: number;
  view: View;
  selected: OrionId;
  compare: OrionId;
  showReal: boolean;
  showFloor: boolean;
  showError: boolean;
  showNames: boolean;
  /** 거리 수치를 이름 옆에 적는다 (지구를 떠나기 전이나 교사용 숨기기에서는 false) */
  showDistance: boolean;
  size?: FixedSize;
}

export interface StarHit {
  id: OrionId;
  x: number;
  y: number;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
/** 단계에 따라 나타나는 요소: 시선이 별까지 자란 정도, 천구로 옮겨 간 정도, 천구의 짙기 */
export const stepParts = (step: number) => ({
  sight: clamp01(step - 1),
  slide: clamp01(step - 2),
  sphere: clamp01((step - 1.75) / 0.5),
});

const BODY = new Set(ORION_STARS.map((s) => s.hip));
/** 지구에서 볼 때만 그리는 배경별 (거리를 모르므로 바깥에서는 그리지 않는다) */
const BACKGROUND = STARS.filter((s) => !BODY.has(s.hip)).map((s) => ({ dir: toModel(s.v), mag: s.mag, color: bvToColor(s.bv) })).filter((s) => s.dir[2] < -0.6);

const starSize = (mag: number) => Math.max(1.3, Math.min(6.6, 5.3 - 1.02 * mag));
const unitScale = (w: number, h: number) => Math.max(0.78, Math.min(1.3, Math.min(w, h) / 500));

function glow(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r * 3.4);
  const rgb = color.slice(4, -1);
  g.addColorStop(0, `rgba(${rgb},.6)`);
  g.addColorStop(0.35, `rgba(${rgb},.2)`);
  g.addColorStop(1, `rgba(${rgb},0)`);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r * 3.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

/** 이름표: 자리를 먼저 잡은 것부터 놓고, 겹치면 둘레의 다른 자리를 찾는다 */
class Labels {
  private taken: [number, number, number, number][] = [];
  constructor(private ctx: CanvasRenderingContext2D, private w: number, private h: number) {}

  block(x: number, y: number, r: number) {
    this.taken.push([x - r, y - r, x + r, y + r]);
  }

  /** gap = 점에서 띄우는 거리. must면 자리가 없어도 첫 자리에 적는다 */
  put(x: number, y: number, text: string, color: string, o: { size?: number; bold?: boolean; gap?: number; must?: boolean; at?: ('r' | 'l' | 't' | 'b')[] } = {}) {
    const ctx = this.ctx;
    const size = o.size ?? 12, gap = o.gap ?? 9;
    ctx.font = `${o.bold ? '600 ' : ''}${size}px ${FONT_STACK}`;
    const tw = ctx.measureText(text).width, th = size * 1.25;
    const spots: Record<string, [number, number]> = {
      r: [x + gap + tw / 2, y], l: [x - gap - tw / 2, y], t: [x, y - gap - th / 2], b: [x, y + gap + th / 2],
      tr: [x + gap + tw / 2, y - th], br: [x + gap + tw / 2, y + th], tl: [x - gap - tw / 2, y - th], bl: [x - gap - tw / 2, y + th],
    };
    let first: [number, number] | null = null;
    for (const key of [...(o.at ?? ['r', 'l', 't', 'b']), 'tr', 'br', 'tl', 'bl']) {
      const [cx, cy] = spots[key];
      const box: [number, number, number, number] = [cx - tw / 2 - 2, cy - th / 2, cx + tw / 2 + 2, cy + th / 2];
      if (box[0] < 2 || box[1] < 2 || box[2] > this.w - 2 || box[3] > this.h - 2) continue;
      first ??= [cx, cy];
      if (this.taken.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
      return this.draw(cx, cy, text, color, box);
    }
    if (o.must && first) this.draw(first[0], first[1], text, color, [first[0] - tw / 2, first[1] - th / 2, first[0] + tw / 2, first[1] + th / 2]);
  }

  private draw(cx: number, cy: number, text: string, color: string, box: [number, number, number, number]) {
    const ctx = this.ctx;
    this.taken.push(box);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = ORION_COLORS.bg;
    ctx.strokeText(text, cx, cy);
    ctx.fillStyle = color;
    ctx.fillText(text, cx, cy);
  }
}

/** 천구 위의 점: 오리온 가운데에서 서쪽으로 lon°, 북쪽으로 lat° */
const onSphere = (lon: number, lat: number, r: number): Vec3 =>
  [r * Math.cos(lat * DEG) * Math.sin(lon * DEG), r * Math.sin(lat * DEG), -r * Math.cos(lat * DEG) * Math.cos(lon * DEG)];
const steps = (from: number, to: number, n: number) => Array.from({ length: n + 1 }, (_, i) => from + ((to - from) * i) / n);

const PATCH = { lon: 12, lat: 12 };
/** 바닥 눈금을 그리는 폭 [°] */
const FLOOR_HALF = 20;

/** 우주에서 본 그림. 누를 수 있는 별의 화면 위치를 돌려준다 */
export function drawSpace(canvas: HTMLCanvasElement, sc: OrionScene): StarHit[] {
  const { ctx, w, h } = fitCanvas(canvas, sc.size);
  ctx.fillStyle = ORION_COLORS.bg;
  ctx.fillRect(0, 0, w, h);
  const R = sphereRadius(sc.source);
  const cam = new OrbitCamera();
  cam.set(sc.view, R, w, h);
  const near = earthAmount(sc.view, R);
  const away = 1 - near;
  const k = unitScale(w, h);
  const small = w < 460;
  const { sight, slide, sphere } = stepParts(sc.step);
  const labels = new Labels(ctx, w, h);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const line = (a: Vec3, b: Vec3, color: string, width: number, alpha = 1, dash: number[] = []) => {
    const s = cam.segment(a, b);
    if (!s || alpha <= 0.004) return;
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(s[0].x, s[0].y);
    ctx.lineTo(s[1].x, s[1].y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  };
  const curve = (pts: Vec3[], color: string, width: number, alpha: number) => {
    if (alpha <= 0.004) return;
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    let pen = false;
    for (let i = 1; i < pts.length; i++) {
      const s = cam.segment(pts[i - 1], pts[i]);
      if (!s) { pen = false; continue; }
      if (!pen) ctx.moveTo(s[0].x, s[0].y);
      ctx.lineTo(s[1].x, s[1].y);
      pen = true;
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  };

  // 지구 시점의 배경별
  if (near > 0.01) {
    for (const s of BACKGROUND) {
      const p = cam.projectDirection(s.dir);
      if (!p || p.x < -4 || p.y < -4 || p.x > w + 4 || p.y > h + 4) continue;
      ctx.globalAlpha = near * Math.max(0.16, Math.min(0.75, 0.95 - s.mag * 0.14));
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(0.6, 2.5 - s.mag * 0.32) * k, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // 천구 조각
  if (sphere > 0) {
    const edge: ScreenPoint[] = [];
    let whole = true;
    const border: Vec3[] = [
      ...steps(-PATCH.lon, PATCH.lon, 16).map((x) => onSphere(x, PATCH.lat, R)),
      ...steps(PATCH.lat, -PATCH.lat, 16).map((y) => onSphere(PATCH.lon, y, R)),
      ...steps(PATCH.lon, -PATCH.lon, 16).map((x) => onSphere(x, -PATCH.lat, R)),
      ...steps(-PATCH.lat, PATCH.lat, 16).map((y) => onSphere(-PATCH.lon, y, R)),
    ];
    for (const v of border) {
      const p = cam.project(v);
      if (p) edge.push(p);
      else whole = false;
    }
    if (whole) {
      ctx.globalAlpha = sphere * (0.16 * away + 0.05 * near);
      ctx.fillStyle = '#4c86c4';
      ctx.beginPath();
      edge.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    const grid = sphere * (0.34 * away + 0.16 * near);
    for (let x = -PATCH.lon; x <= PATCH.lon; x += 4) curve(steps(-PATCH.lat, PATCH.lat, 20).map((y) => onSphere(x, y, R)), ORION_COLORS.flat, 0.8, grid);
    for (let y = -PATCH.lat; y <= PATCH.lat; y += 4) curve(steps(-PATCH.lon, PATCH.lon, 20).map((x) => onSphere(x, y, R)), ORION_COLORS.flat, 0.8, grid);
    // 공 모양임을 알 수 있게 가운데 두 원을 조각 밖까지 길게
    for (const at of [(a: number) => onSphere(a, 0, R), (a: number) => onSphere(0, a, R)]) curve(steps(-34, 34, 60).map(at), ORION_COLORS.flat, 1.2, sphere * 0.5 * away);
  }

  // 바닥 눈금: 천구 적도면 위의 거리
  const rings = [500, 1000, 1500, 2000].filter((d) => d < R);
  if (sc.showFloor) {
    const ring = (d: number) => steps(-FLOOR_HALF, FLOOR_HALF, 32).map((a) => onSphere(a, 0, d));
    for (const d of rings) curve(ring(d), ORION_COLORS.floor, 1, 0.6 * away);
    for (const a of [-FLOOR_HALF, 0, FLOOR_HALF]) line([0, 0, 0], onSphere(a, 0, R), ORION_COLORS.floor, a ? 0.8 : 1, (a ? 0.4 : 0.5) * away);
  }

  const stars = ORION_STARS.map((s) => {
    const ly = distanceLy(s, sc.source, sc.moved);
    const pos = starPosition(s, ly);
    const mag = magnitudeAt(s, measuredLy(s, sc.source), ly);
    const flat = slideToSphere(pos, R, slide);
    return { s, ly, pos, flat, r: starSize(mag) * k, color: bvToColor(s.bv), at: cam.project(pos), flatAt: cam.project(flat) };
  });
  const byId = new Map(stars.map((x) => [x.s.id, x]));

  // 별에서 바닥까지 내린 수선
  if (sc.showFloor) {
    for (const x of stars) {
      const foot: Vec3 = [x.pos[0], 0, x.pos[2]];
      line(x.pos, foot, ORION_COLORS.floor, 1, 0.65 * away, [2, 3]);
      const p = cam.project(foot);
      if (p && away > 0.01) {
        ctx.globalAlpha = 0.7 * away;
        ctx.fillStyle = ORION_COLORS.floor;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 1.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }
  }

  // 시선: 지구에서 별까지, 이어서 천구까지
  if (sight > 0) {
    for (const x of stars) {
      const on = x.s.id === sc.selected;
      line([0, 0, 0], scale(x.pos, sight), ORION_COLORS.sight, on ? 1.8 : 1.1, (on ? 0.95 : 0.5) * away);
      if (slide > 0) line(x.pos, x.flat, ORION_COLORS.flat, on ? 1.8 : 1.1, (on ? 0.95 : 0.6) * away, [4, 4]);
    }
  }

  // 거리의 오차 범위 (1σ)
  if (sc.showError) {
    for (const x of stars) {
      if (sc.moved[x.s.id] !== undefined) continue;
      const [a, b] = rangeLy(x.s, sc.source);
      line(starPosition(x.s, a), starPosition(x.s, b), ORION_COLORS.real, 6 * k, 0.4 * away);
    }
  }

  // 별자리 선. 천구에 비친 쪽을 굵게 먼저 그려서, 지구에서 겹쳐 보일 때도 두 색이 모두 보이게 한다.
  if (slide > 0) {
    const a = Math.min(1, slide * 5);
    for (const [p, q] of ORION_LINES) line(byId.get(p)!.flat, byId.get(q)!.flat, ORION_COLORS.flat, 2.2 + 4.8 * near, a * 0.9);
  }
  if (sc.showReal) for (const [p, q] of ORION_LINES) line(byId.get(p)!.pos, byId.get(q)!.pos, ORION_COLORS.real, 1.6 + 0.6 * near, 0.85 + 0.15 * near);

  // 비교하는 두 별 사이의 실제 간격
  const A = byId.get(sc.selected)!, B = byId.get(sc.compare)!;
  if (A !== B) line(A.pos, B.pos, ORION_COLORS.pair, 1.6, 0.9 * away, [1, 5]);

  // 천구에 비친 별
  if (slide > 0) {
    for (const x of stars) {
      if (!x.flatAt) continue;
      ctx.globalAlpha = Math.min(1, slide * 5);
      ctx.strokeStyle = ORION_COLORS.flat;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(x.flatAt.x, x.flatAt.y, x.r + 2.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = ORION_COLORS.flat;
      ctx.globalAlpha *= 0.35;
      ctx.fill();
      ctx.globalAlpha = 1;
      labels.block(x.flatAt.x, x.flatAt.y, x.r + 2);
    }
  }

  // 실제 별 (먼 것부터)
  const hits: StarHit[] = [];
  for (const x of [...stars].sort((a, b) => (b.at?.depth ?? 0) - (a.at?.depth ?? 0))) {
    if (!x.at) continue;
    glow(ctx, x.at.x, x.at.y, x.r, x.color);
    labels.block(x.at.x, x.at.y, x.r + 1);
    hits.push({ id: x.s.id, x: x.at.x, y: x.at.y });
  }
  for (const [x, color] of [[B, ORION_COLORS.pair], [A, ORION_COLORS.real]] as const) {
    if (!x.at) continue;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(x.at.x, x.at.y, x.r + 6, 0, Math.PI * 2);
    ctx.stroke();
  }

  // 지구
  const earth = cam.project([0, 0, 0]);
  if (earth && away > 0.02) {
    const r = 7 * k;
    ctx.globalAlpha = away;
    const g = ctx.createRadialGradient(earth.x - r * 0.35, earth.y - r * 0.35, r * 0.2, earth.x, earth.y, r);
    g.addColorStop(0, '#bfe3fa');
    g.addColorStop(0.5, ORION_COLORS.earth);
    g.addColorStop(1, '#1d4c70');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(earth.x, earth.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    labels.block(earth.x, earth.y, r);
    if (away > 0.5) labels.put(earth.x, earth.y, '지구 (관찰자)', '#a9d6f2', { bold: true, gap: r + 6, must: true, at: ['b', 't', 'r', 'l'] });
  }

  // 이름표: 고른 별 → 비교할 별 → 밝은 순서
  const order = [A, ...(A === B ? [] : [B]), ...stars.filter((x) => x !== A && x !== B).sort((a, b) => a.s.mag - b.s.mag)];
  for (const x of order) {
    const main = x === A || x === B;
    if (!x.at || (!sc.showNames && !main)) continue;
    const text = sc.showDistance && away > 0.5 && (!small || main) ? `${x.s.ko} ${fmtLy(x.ly)}광년` : x.s.ko;
    const color = x === A ? ORION_COLORS.real : x === B ? ORION_COLORS.pair : ORION_COLORS.text;
    labels.put(x.at.x, x.at.y, text, color, { bold: main, size: main ? 13 : 12, gap: x.r + (main ? 10 : 6), must: main });
  }
  if (slide > 0.97 && away > 0.5) {
    const p = cam.project(onSphere(0, PATCH.lat, R));
    if (p) labels.put(p.x, p.y, '천구에 비친 오리온자리', ORION_COLORS.flat, { bold: true, gap: 8, at: ['t', 'b', 'l', 'r'] });
  } else if (sphere > 0.6 && away > 0.5) {
    const p = cam.project(onSphere(0, PATCH.lat, R));
    if (p) labels.put(p.x, p.y, '천구', ORION_COLORS.flat, { bold: true, gap: 8, at: ['t', 'b', 'l', 'r'] });
  }
  if (sc.showFloor && sc.showDistance && away > 0.5) {
    for (const d of rings) {
      const p = cam.project(onSphere(FLOOR_HALF, 0, d));
      if (p) labels.put(p.x, p.y, `${fmtLy(d)}광년`, ORION_COLORS.muted, { size: 11, gap: 5, at: ['b', 'r'] });
    }
  }
  return hits;
}

/** 하늘 그림의 세로 반쪽 시야 [°] */
const SKY_HALF = 12.6;

/** 지구에서 본 하늘. 단계와 거리를 바꿔도 별의 자리는 늘 같다 (거리를 바꾼 별은 밝기만 달라진다) */
export function drawSky(canvas: HTMLCanvasElement, sc: OrionScene): StarHit[] {
  const { ctx, w, h } = fitCanvas(canvas, sc.size);
  ctx.fillStyle = '#081627';
  ctx.fillRect(0, 0, w, h);
  const f = Math.min(h, w * 1.25) / 2 / SKY_HALF;
  const k = unitScale(w, h) * 0.95;
  const at = (dir: Vec3): [number, number] | null => {
    const p = skyPoint(dir);
    return p && [w / 2 + p[0] * f, h / 2 - p[1] * f];
  };
  for (const s of BACKGROUND) {
    const p = at(s.dir);
    if (!p || p[0] < 0 || p[1] < 0 || p[0] > w || p[1] > h) continue;
    ctx.globalAlpha = Math.max(0.16, Math.min(0.7, 0.9 - s.mag * 0.14));
    ctx.fillStyle = s.color;
    ctx.beginPath();
    ctx.arc(p[0], p[1], Math.max(0.5, 2.2 - s.mag * 0.3) * k, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  const pts = new Map(ORION_STARS.map((s) => [s.id, at(s.dir)!]));
  ctx.strokeStyle = ORION_COLORS.flat;
  ctx.globalAlpha = 0.6;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  for (const [a, b] of ORION_LINES) {
    ctx.moveTo(...pts.get(a)!);
    ctx.lineTo(...pts.get(b)!);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
  const labels = new Labels(ctx, w, h);
  const hits: StarHit[] = [];
  for (const s of ORION_STARS) {
    const [x, y] = pts.get(s.id)!;
    const r = starSize(magnitudeAt(s, measuredLy(s, sc.source), distanceLy(s, sc.source, sc.moved))) * k;
    glow(ctx, x, y, r, bvToColor(s.bv));
    labels.block(x, y, r + 1);
    hits.push({ id: s.id, x, y });
    const color = s.id === sc.selected ? ORION_COLORS.real : s.id === sc.compare ? ORION_COLORS.pair : null;
    if (color) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(x, y, r + 5, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  for (const [id, color] of [[sc.selected, ORION_COLORS.real], [sc.compare, ORION_COLORS.pair]] as const) {
    const s = ORION_STARS.find((x) => x.id === id)!;
    if (id === sc.compare && sc.compare === sc.selected) continue;
    labels.put(...pts.get(id)!, s.ko, color, { bold: true, gap: 12, must: true });
  }
  labels.put(6, h / 2, '동', ORION_COLORS.muted, { gap: 4, at: ['r'] });
  labels.put(w - 6, h / 2, '서', ORION_COLORS.muted, { gap: 4, at: ['l'] });
  labels.put(w / 2, 4, '북', ORION_COLORS.muted, { gap: 2, at: ['b'] });
  return hits;
}

/** 누른 자리에서 가장 가까운 별 */
export function pickStar(hits: StarHit[], x: number, y: number, reach = 22): OrionId | null {
  let best: OrionId | null = null, min = reach;
  for (const p of hits) {
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < min) { min = d; best = p.id; }
  }
  return best;
}
