// 평평한 지도의 좌표 눈금 (인쇄한 성도의 테두리 눈금과, 그 눈금에서 그림을 가로지르는 가는 선).
// 좌우 변에는 고도(황위), 위아래 변에는 방위각(황경)을 매긴다. 이 도법에서는 고도가 같은 곳이 휜 선이라서
// 별에서 옆으로 곧게 가면 다른 값을 읽는다. 그래서 숫자가 붙은 눈금마다 선을 옅게 그어 따라가며 읽게 한다.
import { DEG, RAD, dot, wrap180, wrap360, type Vec3 } from '../engine/coords';
import type { Projector } from './projector';
import { INK, MUTED, PAPER, haloText, mapFont } from './palette';

interface Tick {
  x: number;
  y: number;
  major: boolean;
  value: number;
  /** 눈금 자리의 위도형 좌표 */
  lat: number;
  /** 모서리의 큰 눈금과 작은 눈금은 '' */
  label: string;
}

interface Edge {
  /** 위아래 변이면 true: 경도형 좌표를 매긴다 */
  across: boolean;
  /** 변이 놓인 자리 (위아래 변은 y, 좌우 변은 x) */
  at: number;
  len: number;
  /** 그림 안쪽 방향 */
  nx: number;
  ny: number;
  /** 변을 N칸으로 나눈 점의 [경도형, 위도형] 좌표. 경도형은 360°를 넘어가도 이어진다 */
  lon: number[];
  lat: number[];
  /** 큰 눈금의 간격. 눈금이 없는 변은 0 */
  step: number;
  ticks: Tick[];
}

/** 천구 위의 원 {v·n = s}이 지도에 비친 원 k(X² + Y²) + bX + cY + d = 0 (그림 가운데가 원점, 위가 +Y, 길이는 1/scale 단위) */
interface Circle {
  k: number;
  b: number;
  c: number;
  d: number;
}

type Reserve = (x: number, y: number, width: number) => boolean;

/** [큰 눈금, 작은 눈금] (도) */
const STEPS: [number, number][] = [
  [0.05, 0.01], [0.1, 0.02], [0.2, 0.05], [0.5, 0.1], [1, 0.2], [2, 0.5], [5, 1], [10, 2], [20, 5], [30, 10],
];
/** 방위각은 지평선에 15°마다 적은 숫자와 같은 자리를 쓴다 */
const AZ_STEPS: [number, number][] = [...STEPS.filter(([s]) => s <= 5), [15, 5], [30, 5], [45, 15]];
/** 변을 나누어 재는 구간 수 */
const N = 36;
/** 위아래 변에 붙이는 숫자의 최대 개수 */
const MAX_LABELS = 9;

export class FrameScale {
  private edges: Edge[] = [];
  private labels: { x: number; y: number; text: string }[] = [];
  private proj!: Projector;
  private horizon = false;
  private skipGround = false;
  /** 고도(황위) 눈금의 간격. 확대한 정도에만 달려 있어 하늘을 끌 때는 바뀌지 않는다 */
  private latStep = 10;
  /** 그림에 보이는 위도형 좌표의 범위 */
  private latMin = 0;
  private latMax = 0;

  /** 눈금 자리를 찾는다. ground면 땅에 가리는 곳은 비운다 (지평선에 방위각 눈금이 따로 있다) */
  update(proj: Projector, w: number, h: number, coords: (v: Vec3) => [number, number], horizon: boolean, ground: boolean): void {
    this.proj = proj;
    this.horizon = horizon;
    this.skipGround = horizon && ground;
    const edge = (across: boolean, at: number, len: number, nx: number, ny: number): Edge => ({ across, at, len, nx, ny, lon: [], lat: [], step: 0, ticks: [] });
    this.edges = [edge(true, 0, w, 0, 1), edge(true, h, w, 0, -1), edge(false, 0, h, 1, 0), edge(false, w, h, -1, 0)];
    this.latMin = 90;
    this.latMax = -90;
    for (const e of this.edges) {
      for (let i = 0; i <= N; i++) {
        const t = (e.len * i) / N;
        const [a, b] = coords(e.across ? proj.unproject(t, e.at) : proj.unproject(e.at, t));
        e.lon.push(i ? e.lon[i - 1] + wrap180(a - e.lon[i - 1]) : a);
        e.lat.push(b);
        this.latMin = Math.min(this.latMin, b);
        this.latMax = Math.max(this.latMax, b);
      }
    }
    for (const z of [1, -1]) {
      const p = proj.project([0, 0, z]);
      if (!p || p.x < 0 || p.x > w || p.y < 0 || p.y > h) continue;
      if (z > 0) this.latMax = 90;
      else this.latMin = -90;
    }
    if (this.skipGround) this.latMin = Math.max(0, this.latMin);

    // 이웃한 선의 간격은 그림 가운데에서 가장 좁다. 거기서도 넉넉하고, 그림 높이에 열세 줄을 넘지 않는 가장 촘촘한 간격
    const px = proj.scale * DEG;
    const high = 4 * Math.atan(h / 4 / proj.scale) * RAD;
    const [major, minor] = STEPS.find(([s]) => s * px >= 28 && high / s <= 13) ?? STEPS[STEPS.length - 1];
    this.latStep = major;
    for (const e of this.edges) {
      if (!e.across) this.mark(e, major, minor, Math.min(...e.lat) - minor, Math.max(...e.lat) + minor);
      else {
        const found = this.lonStep(e);
        if (found) this.mark(e, found[0], found[1], Math.min(...e.lon), Math.max(...e.lon));
      }
    }
  }

  /** 위아래 변의 간격. 숫자가 너무 많지 않고 서로 붙지 않는 가장 촘촘한 것. 천정 가까이처럼 값이 급히 바뀌는 변은 비운다 */
  private lonStep(e: Edge): [number, number] | undefined {
    let total = 0;
    let fastest = 0;
    for (let i = 1; i <= N; i++) {
      if (this.skipGround && e.lat[i] < 0 && e.lat[i - 1] < 0) continue;
      const d = Math.abs(e.lon[i] - e.lon[i - 1]);
      total += d;
      fastest = Math.max(fastest, d);
    }
    if (!total) return undefined;
    return (this.horizon ? AZ_STEPS : STEPS).find(([s]) => total / s <= MAX_LABELS && (s * e.len) / N >= 46 * fastest);
  }

  /** 변에 눈금을 매긴다. 선이 변과 만나는 자리를 식으로 풀어 눈금과 선이 어긋나지 않게 한다 */
  private mark(e: Edge, major: number, minor: number, from: number, to: number): void {
    const { proj } = this;
    e.step = major;
    const per = Math.round(major / minor);
    const first = Math.ceil(from / minor);
    const last = Math.min(Math.floor(to / minor), first + Math.round(360 / minor) - 1);
    for (let k = first; k <= last; k++) {
      const value = Number((k * minor).toFixed(3));
      if (!e.across && (Math.abs(value) >= 90 || (this.skipGround && value < 0))) continue;
      const main = k % per === 0;
      for (const t of this.crossings(e.across ? this.meridian(value) : this.parallel(value), e.across, e.at)) {
        if (t < 0 || t > e.len) continue;
        const [x, y] = e.across ? [t, e.at] : [e.at, t];
        let lat = value;
        if (e.across) {
          const v = proj.unproject(x, y);
          lat = Math.asin(v[2]) * RAD;
          if (dot(v, this.base(value)) <= 0 || (this.skipGround && v[2] < -1e-4)) continue;
        }
        // 모서리에서는 두 변의 숫자가 겹치므로 눈금만 둔다
        const room = t > (e.across ? 30 : 26) && t < e.len - (e.across ? 30 : 16);
        e.ticks.push({ x, y, major: main, value, lat, label: main && room ? degrees(e.across ? wrap360(value) : value, major) : '' });
      }
    }
  }

  /** 경도형 좌표가 a이고 위도형 좌표가 0인 방향 (방위각은 북에서 동으로, 황경은 춘분점에서) */
  private base(a: number): Vec3 {
    const c = Math.cos(a * DEG);
    const s = Math.sin(a * DEG);
    return this.horizon ? [s, c, 0] : [c, s, 0];
  }

  /** 고도(황위)가 b인 원 */
  private parallel(b: number): Circle {
    return this.circle([0, 0, 1], Math.sin(b * DEG));
  }

  /** 방위각(황경)이 a인 반원을 품은 원 */
  private meridian(a: number): Circle {
    const [x, y] = this.base(a);
    return this.circle([-y, x, 0], 0);
  }

  private circle(n: Vec3, s: number): Circle {
    const f = dot(n, this.proj.f);
    return { k: s + f, b: -4 * dot(n, this.proj.r), c: -4 * dot(n, this.proj.u), d: 4 * (s - f) };
  }

  /** 원이 가로선 y = at(across) 또는 세로선 x = at과 만나는 자리의 x 또는 y (px). 그림 가운데에 가까운 쪽부터 */
  private crossings({ k, b, c, d }: Circle, across: boolean, at: number): number[] {
    const { cx, cy, scale } = this.proj;
    if (across) {
      const Y = (cy - at) / scale;
      return roots(k, b, k * Y * Y + c * Y + d).map((X) => cx + scale * X);
    }
    const X = (at - cx) / scale;
    return roots(k, c, k * X * X + b * X + d).map((Y) => cy - scale * Y);
  }

  /** 숫자 자리를 먼저 잡는다. 하늘이 움직여도 숫자가 깜박이지 않고, 별 이름이 비켜 간다 */
  place(ctx: CanvasRenderingContext2D, reserve: Reserve): void {
    this.labels = [];
    ctx.font = mapFont(11);
    for (const e of this.edges) {
      for (const t of e.ticks) {
        if (!t.label) continue;
        const w = ctx.measureText(t.label).width;
        const x = e.nx > 0 ? 10 : e.nx < 0 ? t.x - 10 - w : t.x - w / 2;
        const y = e.ny > 0 ? 20 : e.ny < 0 ? t.y - 11 : t.y + 4;
        if (reserve(x, y, w)) this.labels.push({ x, y, text: t.label });
        else t.label = '';
      }
    }
  }

  /** 천정 둘레처럼 좌우 변에 닿지 않아 숫자가 없는 고도(황위) 선에는 선 위에 숫자를 앉힌다 */
  placeInner(ctx: CanvasRenderingContext2D, reserve: Reserve): void {
    const { cx, cy } = this.proj;
    const done = new Set(this.edges.flatMap((e) => (e.across ? [] : e.ticks.filter((t) => t.label).map((t) => t.value))));
    ctx.font = mapFont(11);
    for (const b of this.parallels()) {
      if (done.has(b)) continue;
      const label = degrees(b, this.latStep);
      const w = ctx.measureText(label).width;
      const q = this.parallel(b);
      // 가운데 세로줄에서 시작해 좌우로 비켜 가며 찾는다
      const spots = [0, -0.2, 0.2, -0.4, 0.4, -0.6, 0.6].flatMap((f) => this.crossings(q, false, cx * (1 + f)).map((y) => ({ x: cx * (1 + f) - w / 2, y: y + 4 })));
      const spot = spots.find((s) => s.y > 34 && s.y < cy * 2 - 26 && reserve(s.x, s.y, w));
      if (spot) this.labels.push({ ...spot, text: label });
    }
  }

  /** 그림을 지나는 고도(황위) 선의 값. 지평선은 따로 그리므로 뺀다 */
  private parallels(): number[] {
    const out: number[] = [];
    for (let k = Math.ceil(this.latMin / this.latStep); k * this.latStep <= this.latMax; k++) {
      const b = Number((k * this.latStep).toFixed(3));
      if (Math.abs(b) < 90 && !(this.horizon && b === 0)) out.push(b);
    }
    return out;
  }

  /** 그림에 보이는 방위각(황경) 선의 값. 선은 극에서 극까지 이어지므로 보이는 선은 반드시 어느 변을 지난다 */
  private meridians(step: number): Set<number> {
    const out = new Set<number>();
    for (const e of this.edges) {
      for (let i = 1; i <= N; i++) {
        if (this.skipGround && e.lat[i] < 0 && e.lat[i - 1] < 0) continue;
        const [lo, hi] = [Math.min(e.lon[i], e.lon[i - 1]) / step, Math.max(e.lon[i], e.lon[i - 1]) / step];
        for (let k = Math.ceil(lo); k <= hi; k++) out.add(wrap360(Number((k * step).toFixed(3))));
      }
    }
    return out;
  }

  /**
   * 눈금에서 그림을 가로지르는 선. 별과 별자리 선보다 먼저 깐다.
   * 평소에는 숫자가 붙은 눈금의 선만 옅게 긋고, 좌표 격자를 켜면(full) 같은 간격으로 방위각(황경) 선까지 채워 조금 진하게 긋는다
   */
  drawLines(ctx: CanvasRenderingContext2D, full: boolean): void {
    ctx.strokeStyle = full ? PAPER.grid : PAPER.scaleLine;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const b of this.parallels()) this.traceParallel(ctx, b);
    const marked = this.edges.filter((e) => e.across && e.step);
    const step = marked.length ? Math.min(...marked.map((e) => e.step)) : 15;
    // 선마다 숫자가 붙은 눈금의 자리까지는 반드시 닿게 한다
    const reach = new Map<number, number>();
    for (const e of marked) for (const t of e.ticks) if (t.major) reach.set(wrap360(t.value), Math.max(Math.abs(t.lat), reach.get(wrap360(t.value)) ?? 0));
    for (const a of full ? this.meridians(step) : reach.keys()) {
      // 위아래 변의 간격이 다르면 넓은 쪽 간격에도 드는 선이 극에 더 가까이 간다
      this.traceMeridian(ctx, a, Math.max(step, ...marked.map((e) => e.step).filter((s) => Math.abs(a / s - Math.round(a / s)) < 1e-6)), reach.get(a) ?? 0);
    }
    ctx.stroke();
  }

  private traceParallel(ctx: CanvasRenderingContext2D, lat: number): void {
    const { cx, cy, scale } = this.proj;
    const q = this.parallel(lat);
    const r = (2 * Math.cos(lat * DEG) * scale) / Math.abs(q.k);
    if (r < 2e4) {
      const x = cx - (scale * q.b) / (2 * q.k);
      const y = cy + (scale * q.c) / (2 * q.k);
      if (Math.abs(Math.hypot(x - cx, y - cy) - r) > Math.hypot(cx, cy)) return;
      ctx.moveTo(x + r, y);
      ctx.arc(x, y, r, 0, Math.PI * 2);
      return;
    }
    // 거의 곧은 선은 원으로 그리면 자릿수가 모자란다. 세로줄마다 만나는 자리를 잇는다
    let pen = false;
    for (let i = 0; i <= 16; i++) {
      const x = (cx * i) / 8;
      const y = this.crossings(q, false, x)[0];
      if (y === undefined) continue;
      if (pen) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
      pen = true;
    }
  }

  private traceMeridian(ctx: CanvasRenderingContext2D, a: number, step: number, reach: number): void {
    const { proj } = this;
    // 극 가까이에서는 선이 한데 몰리므로 90°마다 하나씩만 극까지 가고, 나머지는 그 앞의 고도(황위) 선에서 멈춘다
    const crowd = Math.asin(Math.min(1, 14 / (proj.scale * step * DEG))) * RAD;
    const cap = a % 90 ? Math.max(Math.floor((90 - crowd) / this.latStep), Math.ceil(reach / this.latStep)) * this.latStep : 90;
    const from = Math.max(this.latMin, -cap);
    const to = Math.min(this.latMax, cap, 90);
    if (from >= to) return;
    const [x, y] = this.base(a);
    const n = Math.max(2, Math.min(90, Math.ceil(((to - from) * DEG * proj.scale) / 6)));
    let pen = false;
    for (let i = 0; i <= n; i++) {
      const b = (from + ((to - from) * i) / n) * DEG;
      const p = proj.project([x * Math.cos(b), y * Math.cos(b), Math.sin(b)]);
      if (p && pen) ctx.lineTo(p.x, p.y);
      else if (p) ctx.moveTo(p.x, p.y);
      pen = !!p;
    }
  }

  draw(ctx: CanvasRenderingContext2D, halo: string): void {
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const e of this.edges) {
      for (const t of e.ticks) {
        const l = t.major ? 7 : 4;
        ctx.moveTo(t.x, t.y);
        ctx.lineTo(t.x + e.nx * l, t.y + e.ny * l);
      }
    }
    ctx.stroke();
    ctx.font = mapFont(11);
    ctx.fillStyle = MUTED;
    for (const l of this.labels) haloText(ctx, l.text, l.x, l.y, halo);
  }
}

/** 눈금 간격(step)에 맞는 자릿수로 적은 각도 */
const degrees = (value: number, step: number) => `${value < 0 ? '−' : ''}${Math.abs(value).toFixed(step >= 1 ? 0 : step >= 0.1 ? 1 : 2)}°`;

/** ax² + bx + c = 0의 실근을 0에 가까운 것부터. a가 0에 가까워도 자릿수를 잃지 않는다 */
function roots(a: number, b: number, c: number): number[] {
  const disc = b * b - 4 * a * c;
  if (disc < 0) return [];
  const q = -(b + (b < 0 ? -1 : 1) * Math.sqrt(disc)) / 2;
  return [c / q, q / a].filter(Number.isFinite);
}
