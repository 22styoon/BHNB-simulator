// DEPTH-01 그림: 우주에서 본 오리온자리(원근 투영 3차원)와 지구에서 본 하늘(평면).
// WebGL 없이 캔버스에 그린다. 좌표 규약은 engine/orion.ts (지구 = 원점, 오리온 = −z, 북쪽 = +y, 서쪽 = +x).
import { STARS } from '../engine/catalog';
import { DEG, norm, scale, sub, type Vec3 } from '../engine/coords';
import {
  ORION_LINES, ORION_STARS, distanceLy, fmtLy, magnitudeAt, measuredLy, rangeLy, skyPoint, slideToSphere, sphereRadius, starPosition, toModel,
  type DistanceOverrides, type DistanceSource, type OrionId,
} from '../engine/orion';
import { fitCanvas, type FixedSize } from './day-views';
import { OrbitCamera, earthAmount, type ScreenPoint, type View } from './orion-camera';
import { ACCENT, BORDER, EQUATORIAL, INK, LINE, MUTED, PAPER, PAPER_BG, haloText, mapFont } from './palette';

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
const BACKGROUND = STARS.filter((s) => !BODY.has(s.hip)).map((s) => ({ dir: toModel(s.v), mag: s.mag })).filter((s) => s.dir[2] < -0.6);

const starSize = (mag: number) => Math.max(1.3, Math.min(6.6, 5.3 - 1.02 * mag));
const unitScale = (w: number, h: number) => Math.max(0.78, Math.min(1.3, Math.min(w, h) / 500));

/** 별: 밝기만큼 큰 검은 점. 선과 붙지 않게 바탕색을 둘러 떼어 놓는다 */
function dot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  for (const [radius, color] of [[r + 1.6, PAPER_BG], [r, INK]] as const) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** 고른 별은 진분홍 고리, 비교할 별은 검은 겹고리 */
function ring(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, chosen: boolean) {
  ctx.strokeStyle = chosen ? ACCENT : INK;
  ctx.lineWidth = chosen ? 2 : 1.1;
  for (const radius of chosen ? [r + 5.5] : [r + 4, r + 7]) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.stroke();
  }
}

/** 배경별: 고를 수 없는 별이므로 아주 옅게 */
function backdrop(ctx: CanvasRenderingContext2D, x: number, y: number, mag: number, k: number, alpha: number) {
  ctx.globalAlpha = alpha * 0.26;
  ctx.fillStyle = INK;
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0.7, 2.5 - mag * 0.32) * k, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
}

type Box = [number, number, number, number];

/** 이름표: 자리를 먼저 잡은 것부터 놓고, 겹치면 둘레의 다른 자리를 찾는다. 선은 되도록 피한다 */
class Labels {
  private taken: Box[] = [];
  private lines: { x: number; y: number }[] = [];
  constructor(private ctx: CanvasRenderingContext2D, private w: number, private h: number) {}

  block(x: number, y: number, r: number) {
    this.taken.push([x - r, y - r, x + r, y + r]);
  }

  avoid(a: { x: number; y: number }, b: { x: number; y: number }) {
    const n = Math.max(1, Math.min(200, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 6)));
    for (let i = 0; i <= n; i++) this.lines.push({ x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n });
  }

  /**
   * gap = 점에서 띄우는 거리. must면 빈자리가 없어도 적고, spare면 선이 빽빽한 곳에는 적지 않는다.
   * lead면 곁이 선으로 빽빽할 때 이름을 멀리 떼어 놓고 가는 선으로 잇는다.
   * plate면 낱말 사이로 굵은 선이 비치지 않게 바탕을 깐다
   */
  put(x: number, y: number, text: string, color: string, o: { size?: number; bold?: boolean; gap?: number; must?: boolean; spare?: boolean; lead?: boolean; plate?: boolean; at?: ('c' | 'r' | 'l' | 't' | 'b')[] } = {}) {
    const ctx = this.ctx;
    const size = o.size ?? 13, gap = o.gap ?? 9;
    ctx.font = mapFont(size, o.bold);
    const tw = ctx.measureText(text).width, th = size * 1.25, side = tw / 2 - 6;
    const spots: Record<string, [number, number]> = {
      c: [x, y],
      r: [x + gap + tw / 2, y], l: [x - gap - tw / 2, y], t: [x, y - gap - th / 2], b: [x, y + gap + th / 2],
      tr: [x + gap + tw / 2, y - th], br: [x + gap + tw / 2, y + th], tl: [x - gap - tw / 2, y - th], bl: [x - gap - tw / 2, y + th],
      ta: [x - side, y - gap - th / 2], tb: [x + side, y - gap - th / 2], ba: [x - side, y + gap + th / 2], bb: [x + side, y + gap + th / 2],
    };
    /** [글자 가운데 x, y, 덜 좋은 정도, 떼어 놓은 자리면 점에서 잰 방향] */
    const tries: [number, number, number, number][] = [...(o.at ?? ['r', 'l', 't', 'b']), 'tr', 'br', 'tl', 'bl', 'ta', 'tb', 'ba', 'bb']
      .map((k) => [...spots[k], 0, 0]);
    if (o.lead) {
      for (const far of [22, 40, 58, 76]) for (const up of [-1, 1]) for (const dx of [0, -side, side]) {
        tries.push([x + dx, y + up * (gap + far + th / 2), 4 + far / 8, up]);
      }
    }
    let best: { cx: number; cy: number; up: number; box: Box } | null = null, least = o.spare ? 4 : Infinity;
    for (const [cx, cy, worse, up] of tries) {
      const box: Box = [cx - tw / 2 - 2, cy - th / 2, cx + tw / 2 + 2, cy + th / 2];
      if (box[0] < 2 || box[1] < 2 || box[2] > this.w - 2 || box[3] > this.h - 2) continue;
      const covered = this.taken.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1]);
      // 잇는 선이 다른 이름이나 별을 지나가지 않게
      if (up && this.taken.some((b) => x > b[0] && x < b[2] && (up < 0 ? b[1] < y - gap && b[3] > cy : b[3] > y + gap && b[1] < cy))) continue;
      if (covered && !o.must) continue;
      const cost = worse + (covered ? 1000 : 0) + this.lines.filter((q) => q.x > box[0] && q.x < box[2] && q.y > box[1] && q.y < box[3]).length;
      if (cost < least) [best, least] = [{ cx, cy, up, box }, cost];
    }
    if (!best) return;
    if (best.up) {
      const from = { x, y: y + best.up * (gap - 3) }, to = { x, y: best.cy - (best.up * th) / 2 };
      ctx.strokeStyle = MUTED;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.stroke();
      this.avoid(from, to);
    }
    if (o.plate) {
      ctx.fillStyle = PAPER_BG;
      ctx.fillRect(best.box[0], best.box[1], tw + 4, th);
    }
    this.draw(best.cx, best.cy, text, color, best.box);
  }

  private draw(cx: number, cy: number, text: string, color: string, box: Box) {
    const ctx = this.ctx;
    this.taken.push(box);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    haloText(ctx, text, cx, cy, PAPER_BG);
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
  ctx.fillStyle = PAPER_BG;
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

  /** clear면 이름표가 이 선을 피한다 */
  const line = (a: Vec3, b: Vec3, color: string, width: number, alpha = 1, clear = true) => {
    const s = cam.segment(a, b);
    if (!s || alpha <= 0.004) return;
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(s[0].x, s[0].y);
    ctx.lineTo(s[1].x, s[1].y);
    ctx.stroke();
    ctx.globalAlpha = 1;
    if (clear) labels.avoid(...s);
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
      backdrop(ctx, p.x, p.y, s.mag, k, near);
    }
  }

  // 천구 조각
  const edge: ScreenPoint[] = [];
  if (sphere > 0) {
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
      ctx.globalAlpha = sphere * away;
      ctx.fillStyle = PAPER.shell;
      ctx.beginPath();
      edge.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = EQUATORIAL;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.globalAlpha = 1;
      edge.forEach((p, i) => labels.avoid(p, edge[(i + 1) % edge.length]));
    }
    const grid = sphere * (0.3 * away + 0.12 * near);
    for (let x = -PATCH.lon; x <= PATCH.lon; x += 4) curve(steps(-PATCH.lat, PATCH.lat, 20).map((y) => onSphere(x, y, R)), EQUATORIAL, 0.8, grid);
    for (let y = -PATCH.lat; y <= PATCH.lat; y += 4) curve(steps(-PATCH.lon, PATCH.lon, 20).map((x) => onSphere(x, y, R)), EQUATORIAL, 0.8, grid);
    // 공 모양임을 알 수 있게 가운데 두 원을 조각 밖까지 길게
    for (const at of [(a: number) => onSphere(a, 0, R), (a: number) => onSphere(0, a, R)]) curve(steps(-34, 34, 60).map(at), EQUATORIAL, 1.2, sphere * 0.5 * away);
  }

  // 바닥 눈금: 천구 적도면 위의 거리
  const rings = [500, 1000, 1500, 2000].filter((d) => d < R);
  if (sc.showFloor) {
    const arc = (d: number) => steps(-FLOOR_HALF, FLOOR_HALF, 32).map((a) => onSphere(a, 0, d));
    for (const d of rings) curve(arc(d), LINE, 1, away);
    for (const a of [-FLOOR_HALF, 0, FLOOR_HALF]) line([0, 0, 0], onSphere(a, 0, R), LINE, 1, away, false);
  }

  const stars = ORION_STARS.map((s) => {
    const ly = distanceLy(s, sc.source, sc.moved);
    const pos = starPosition(s, ly);
    const mag = magnitudeAt(s, measuredLy(s, sc.source), ly);
    const flat = slideToSphere(pos, R, slide);
    return { s, ly, pos, flat, r: starSize(mag) * k, at: cam.project(pos), flatAt: cam.project(flat) };
  });
  const byId = new Map(stars.map((x) => [x.s.id, x]));

  // 별에서 바닥까지 내린 수선
  if (sc.showFloor) {
    for (const x of stars) {
      const foot: Vec3 = [x.pos[0], 0, x.pos[2]];
      line(x.pos, foot, LINE, 1, away, false);
      const p = cam.project(foot);
      if (p && away > 0.01) {
        ctx.globalAlpha = away;
        ctx.fillStyle = BORDER;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 1.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }
  }

  // 시선: 지구에서 별까지, 이어서 천구까지
  if (sight > 0) {
    for (const x of stars) {
      const on = x.s.id === sc.selected;
      line([0, 0, 0], scale(x.pos, sight), on ? MUTED : BORDER, on ? 1.6 : 1, away, false);
      if (slide > 0) line(x.pos, x.flat, EQUATORIAL, on ? 1.6 : 1, (on ? 0.9 : 0.6) * away, false);
    }
  }

  // 거리의 오차 범위 (1σ)
  if (sc.showError) {
    ctx.lineCap = 'butt';
    for (const x of stars) {
      if (sc.moved[x.s.id] !== undefined) continue;
      const [a, b] = rangeLy(x.s, sc.source);
      line(starPosition(x.s, a), starPosition(x.s, b), BORDER, 7 * k, 0.6 * away);
    }
    ctx.lineCap = 'round';
  }

  // 별자리 선. 천구에 비친 쪽을 굵게 먼저 그려서, 지구에서 겹쳐 보일 때도 두 색이 모두 보이게 한다.
  if (slide > 0) {
    const a = Math.min(1, slide * 5);
    for (const [p, q] of ORION_LINES) line(byId.get(p)!.flat, byId.get(q)!.flat, EQUATORIAL, 2.4 + 4.6 * near, a);
  }
  if (sc.showReal) for (const [p, q] of ORION_LINES) line(byId.get(p)!.pos, byId.get(q)!.pos, INK, 2.4);

  // 비교하는 두 별 사이의 실제 간격
  const A = byId.get(sc.selected)!, B = byId.get(sc.compare)!;
  if (A !== B) line(A.pos, B.pos, ACCENT, 2, away);

  // 천구에 비친 별
  if (slide > 0) {
    for (const x of stars) {
      if (!x.flatAt) continue;
      ctx.globalAlpha = Math.min(1, slide * 5);
      ctx.fillStyle = EQUATORIAL;
      ctx.beginPath();
      ctx.arc(x.flatAt.x, x.flatAt.y, x.r + 0.6 + 2.6 * near, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      labels.block(x.flatAt.x, x.flatAt.y, x.r + 2);
    }
  }

  // 실제 별 (먼 것부터)
  const hits: StarHit[] = [];
  for (const x of [...stars].sort((a, b) => (b.at?.depth ?? 0) - (a.at?.depth ?? 0))) {
    if (!x.at) continue;
    dot(ctx, x.at.x, x.at.y, x.r);
    labels.block(x.at.x, x.at.y, x.r + 1);
    hits.push({ id: x.s.id, x: x.at.x, y: x.at.y });
  }
  if (B.at && A !== B) ring(ctx, B.at.x, B.at.y, B.r, false);
  if (A.at) ring(ctx, A.at.x, A.at.y, A.r, true);

  // 지구
  const earth = cam.project([0, 0, 0]);
  if (earth && away > 0.02) {
    const r = 6 * k;
    ctx.globalAlpha = away;
    ctx.fillStyle = PAPER.shell;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(earth.x, earth.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.globalAlpha = 1;
    labels.block(earth.x, earth.y, r);
    if (away > 0.5) labels.put(earth.x, earth.y, '지구 (관찰자)', INK, { bold: true, gap: r + 6, must: true, at: ['b', 't', 'r', 'l'] });
  }

  // 이름표: 고른 별 → 비교할 별 → 밝은 순서
  const order = [A, ...(A === B ? [] : [B]), ...stars.filter((x) => x !== A && x !== B).sort((a, b) => a.s.mag - b.s.mag)];
  for (const x of order) {
    const main = x === A || x === B;
    if (!x.at || (!sc.showNames && !main)) continue;
    const text = sc.showDistance && away > 0.5 && (!small || main) ? `${x.s.ko} ${fmtLy(x.ly)}광년` : x.s.ko;
    labels.put(x.at.x, x.at.y, text, x === A ? ACCENT : INK, { bold: main, gap: x.r + (main ? 11 : 6), must: main, lead: true });
  }
  if (A !== B && A.at && B.at && sc.showDistance && away > 0.5) {
    labels.put((A.at.x + B.at.x) / 2, (A.at.y + B.at.y) / 2, `간격 ${fmtLy(norm(sub(A.pos, B.pos)))}광년`, ACCENT, { bold: true, gap: 6, plate: true, at: ['b', 't', 'r', 'l'] });
  }
  if (edge.length && sphere > 0.6 && away > 0.5) {
    const xs = edge.map((p) => p.x), top = Math.min(...edge.map((p) => p.y)), low = Math.max(...edge.map((p) => p.y));
    const over = top > 32;
    labels.put((Math.min(...xs) + Math.max(...xs)) / 2, over ? top : low, slide > 0.97 ? '천구에 비친 오리온자리' : '천구', EQUATORIAL, { bold: true, gap: 7, at: [over ? 't' : 'b'] });
  }
  if (sc.showFloor && sc.showDistance && away > 0.5) {
    for (const d of rings) {
      const p = cam.project(onSphere(FLOOR_HALF, 0, d));
      if (p) labels.put(p.x, p.y, `${fmtLy(d)}광년`, MUTED, { size: 12, gap: 5, spare: true, at: ['b', 'r'] });
    }
  }
  return hits;
}

/** 하늘 그림의 세로 반쪽 시야 [°] */
const SKY_HALF = 12.6;

/** 지구에서 본 하늘. 단계와 거리를 바꿔도 별의 자리는 늘 같다 (거리를 바꾼 별은 밝기만 달라진다) */
export function drawSky(canvas: HTMLCanvasElement, sc: OrionScene): StarHit[] {
  const { ctx, w, h } = fitCanvas(canvas, sc.size);
  ctx.fillStyle = PAPER_BG;
  ctx.fillRect(0, 0, w, h);
  const f = Math.min(h, w * 1.25) / 2 / SKY_HALF;
  const k = unitScale(w, h) * 0.95;
  const at = (dir: Vec3): [number, number] | null => {
    const p = skyPoint(dir);
    return p && [w / 2 + p[0] * f, h / 2 - p[1] * f];
  };
  const compass: [string, number, number][] = [['북', w / 2, 13], ['동', 17, h / 2], ['서', w - 17, h / 2]];
  for (const s of BACKGROUND) {
    const p = at(s.dir);
    if (!p || p[0] < 0 || p[1] < 0 || p[0] > w || p[1] > h) continue;
    // 방위 글자 곁의 점은 글자의 일부처럼 보인다
    if (compass.some(([, x, y]) => Math.hypot(p[0] - x, p[1] - y) < 14)) continue;
    backdrop(ctx, p[0], p[1], s.mag, k, 1);
  }
  const pts = new Map(ORION_STARS.map((s) => [s.id, at(s.dir)!]));
  const labels = new Labels(ctx, w, h);
  ctx.strokeStyle = EQUATORIAL;
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (const [a, b] of ORION_LINES) {
    const p = pts.get(a)!, q = pts.get(b)!;
    ctx.moveTo(...p);
    ctx.lineTo(...q);
    labels.avoid({ x: p[0], y: p[1] }, { x: q[0], y: q[1] });
  }
  ctx.stroke();
  const hits: StarHit[] = [];
  for (const s of ORION_STARS) {
    const [x, y] = pts.get(s.id)!;
    const r = starSize(magnitudeAt(s, measuredLy(s, sc.source), distanceLy(s, sc.source, sc.moved))) * k;
    dot(ctx, x, y, r);
    labels.block(x, y, r + 1);
    hits.push({ id: s.id, x, y });
    if (s.id === sc.selected || s.id === sc.compare) ring(ctx, x, y, r, s.id === sc.selected);
  }
  for (const [id, color] of [[sc.selected, ACCENT], [sc.compare, INK]] as const) {
    const s = ORION_STARS.find((x) => x.id === id)!;
    if (id === sc.compare && sc.compare === sc.selected) continue;
    labels.put(...pts.get(id)!, s.ko, color, { bold: true, gap: 12, must: true });
  }
  for (const [name, x, y] of compass) labels.put(x, y, name, INK, { at: ['c'], must: true });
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
