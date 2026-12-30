// 천구 모형: 관찰자를 가운데 둔 천구를 밖에서 본 그림 (정사영).
// 앞쪽 반구의 선은 실선, 뒤쪽 반구의 선은 흐린 점선으로 그린다.
// 모든 위치는 지평 좌표 벡터(x = 동, y = 북, z = 천정)로 받는다.
import { bvToColor, CONSTELLATION_LINES, STARS } from '../engine/catalog';
import { altAzToHorVec, cross, dot, eqToHorVec, horVecToAltAz, scale, sphToVec, sub, unit, vecToSph, wrap180, type Vec3 } from '../engine/coords';
import { BODY_INFO, type BodyId } from '../engine/ephemeris';
import { selectionInfo, type AppState, type Selection } from '../state';
import { drawMissionUnder, hatchSide, type SphereMissionView } from './mission-overlay';
import { INK, PAPER, haloText, mapFont } from './palette';

export interface ScreenPt {
  x: number;
  y: number;
  /** 카메라 쪽(앞쪽) 반구에 있으면 true */
  front: boolean;
}

export interface SphereTarget {
  x: number;
  y: number;
  label: string;
  hor: Vec3;
  sel: Selection;
}

/** 밝은 별부터. 어두운 별이 밝은 별 둘레의 바탕색에 지워지지 않고, 이름 자리도 밝은 별이 먼저 잡는다 */
export const BY_BRIGHTNESS = [...STARS].sort((a, b) => a.mag - b.mag);
/** 천구 모형에 찍는 별의 반지름 (px). 범례의 밝기 눈금도 이 값을 쓴다 */
export const sphereDot = (mag: number) => Math.max(0.7, 3 - 0.6 * mag);

/** 천구 모형에 그리는 태양·달·행성의 반지름 (px) */
export const bodyDot = (id: BodyId) => (id === 'Sun' ? 7 : id === 'Moon' ? 6 : 3.5);

/** 화면 점과, 거기서 글자나 눈금을 낼 방향 */
export interface Side {
  p: ScreenPt;
  nx: number;
  ny: number;
}

const CARDINALS: [number, string][] = [
  [0, '북'],
  [90, '동'],
  [180, '남'],
  [270, '서'],
];

const BODY_ORDER: BodyId[] = ['Saturn', 'Jupiter', 'Mars', 'Mercury', 'Venus', 'Moon', 'Sun'];

/** 지평 좌표를 밖에서 본 천구에 정사영한다. 실제 하늘과 일주권 실습이 공유한다. */
export class SphereCanvas {
  private r: Vec3 = [1, 0, 0];
  private u: Vec3 = [0, 0, 1];
  private c: Vec3 = [0, -1, 0];
  R = 100;
  cx = 0;
  cy = 0;

  constructor(protected ctx: CanvasRenderingContext2D) {}

  setView(cx: number, cy: number, radius: number, [az, alt]: [number, number]): void {
    const c = altAzToHorVec(az, alt);
    let up = sub([0, 0, 1], scale(c, c[2]));
    if (Math.hypot(...up) < 1e-6) up = [0, 1, 0];
    this.c = c;
    this.u = unit(up);
    this.r = unit(cross(scale(c, -1), this.u));
    this.R = radius;
    this.cx = cx;
    this.cy = cy;
  }

  project(v: Vec3, radius = 1): ScreenPt {
    return {
      x: this.cx + this.R * radius * dot(v, this.r),
      y: this.cy - this.R * radius * dot(v, this.u),
      front: dot(v, this.c) >= 0,
    };
  }

  /** 보는 이 쪽으로 얼마나 가까운지 (앞쪽 끝 1, 뒤쪽 끝 -1) */
  protected depth(v: Vec3): number {
    return dot(v, this.c);
  }

  /** 화면 점 (x, y)에 보이는 앞쪽 반구의 천구 위 점 (지평 벡터). 천구 원 밖이면 null */
  unproject(x: number, y: number): Vec3 | null {
    const a = (x - this.cx) / this.R;
    const b = -(y - this.cy) / this.R;
    const d = 1 - a * a - b * b;
    if (d < 0) return null;
    const z = Math.sqrt(d);
    return [0, 1, 2].map((i) => a * this.r[i] + b * this.u[i] + z * this.c[i]) as Vec3;
  }

  /**
   * 앞/뒤 반구를 나누어 선 그리기 (구간마다 두 끝점 깊이의 합으로 앞뒤 판단).
   * core를 주면 가운데를 그 색으로 파내어 겹줄로 그린다
   */
  stroke(pts: Vec3[], color: string, width = 1.5, backAlpha = 0.35, dashedBack = true, core?: string): void {
    if (pts.length < 2) return;
    const ctx = this.ctx;
    const sp = pts.map((v) => this.project(v));
    const depth = pts.map((v) => dot(v, this.c));
    const segFront = (k: number) => depth[k] + depth[k + 1] >= 0;
    let start = 0;
    while (start < pts.length - 1) {
      const front = segFront(start);
      let end = start + 1;
      while (end < pts.length - 1 && segFront(end) === front) end++;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = front ? width : Math.max(1, width * 0.7);
      ctx.globalAlpha = front ? 1 : backAlpha;
      if (!front && dashedBack) ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(sp[start].x, sp[start].y);
      for (let k = start + 1; k <= end; k++) ctx.lineTo(sp[k].x, sp[k].y);
      ctx.stroke();
      if (core) {
        ctx.strokeStyle = core;
        ctx.lineWidth *= 0.44;
        ctx.globalAlpha = 1;
        ctx.stroke();
      }
      ctx.restore();
      start = end;
    }
  }
}

export class SphereRenderer extends SphereCanvas {
  mission: SphereMissionView | null = null;
  private names: { x: number; y: number; text: string; alpha: number; dx?: number }[] = [];
  /** 자리를 잡은 글자. 선과 별을 다 그린 뒤에 얹는다 */
  private notes: { x: number; y: number; text: string; color: string; font: string }[] = [];
  /** 기준선의 이름과 눈금 숫자. 고른 천체의 이름표가 자리를 잡은 뒤에 남은 자리에 넣는다 */
  private lineNotes: (() => void)[] = [];
  /** 고른 천체와 그 이름의 자리. 기준선의 이름이 바로 곁에 놓여 둘째 이름처럼 읽히지 않게 한다 */
  chosen: { x: number; y: number }[] = [];

  constructor(
    private state: AppState,
    ctx: CanvasRenderingContext2D,
    private reserve: (x: number, y: number, width: number) => boolean,
    /** 이미 자리를 잡은 글자에 가리는 어두운 별인지 */
    private hidden: (mag: number, x: number, y: number) => boolean,
  ) {
    super(ctx);
  }

  setup(w: number, h: number): void {
    this.setView(w / 2, h / 2 + 8, Math.min(w, h) * 0.41 * this.state.sky.sphereZoom, this.state.sky.sphereView);
  }

  /** 천구 위 점의 이름. 천구 가운데에서 멀어지는 쪽부터 빈자리를 찾고, 없으면 붙이지 않는다 (false) */
  label(v: Vec3, text: string, color: string, size = 12, bold = false): boolean {
    const p = this.project(v);
    const d = Math.hypot(p.x - this.cx, p.y - this.cy);
    const [nx, ny] = d > 1 ? [(p.x - this.cx) / d, (p.y - this.cy) / d] : [0, -1];
    return this.note({ p, nx, ny }, text, color, 10, size, bold);
  }

  /** 큰 원(at) 위 deg 자리의 화면 점과, 거기서 원 바깥쪽을 가리키는 화면 방향 */
  outward(at: (deg: number) => Vec3, deg: number): Side | null {
    const p = this.project(at(deg));
    const a = this.project(at(deg - 0.5));
    const b = this.project(at(deg + 0.5));
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1e-6) return null;
    const nx = (a.y - b.y) / len;
    const ny = (b.x - a.x) / len;
    // 원을 옆에서 보아 선으로 보일 때는 앞쪽 눈금이 모두 한쪽을 향하게 한다
    const s = nx * (p.x - this.cx) + ny * (p.y - this.cy) < -1e-6 * this.R ? -1 : 1;
    return { p, nx: s * nx, ny: s * ny };
  }

  /** 점에서 바깥쪽으로 gap만큼 떨어진 글자의 가운데. 천구 테두리에 걸치면 걸치지 않을 때까지 더 민다 */
  beside({ p, nx, ny }: Side, width: number, gap: number, size = 12, push = 45): { x: number; y: number } {
    const near = gap + (Math.abs(nx) * width) / 2 + Math.abs(ny) * size * 0.45;
    const at = (s: number) => ({ x: p.x + nx * s, y: p.y + ny * s });
    for (let s = near; s <= near + push; s += 3) {
      const q = at(s);
      const dx = Math.abs(q.x - this.cx);
      const dy = Math.abs(q.y - this.cy);
      const d = Math.hypot(dx, dy) || 1;
      if (Math.abs(d - this.R) > ((dx / d) * width) / 2 + (dy / d) * size * 0.6) return q;
    }
    return at(near);
  }

  /**
   * 글자 한 줄의 자리를 잡는다. 빈자리가 없으면 false.
   * 정한 방향이 막혀 있으면 점 둘레를 돌아가며 찾는다. exact면 제자리(눈금 옆)에만 놓는다
   */
  private note({ p, nx, ny }: Side, text: string, color: string, gap: number, size = 12, bold = false, exact = false): boolean {
    if (p.x <= 0 || p.x >= this.cx * 2) return false;
    // 뒤쪽에 있는 점의 이름은 옅게 하지 않고 가는 글씨로 (옅은 글자는 멀리서 읽히지 않는다)
    const font = mapFont(size, bold && p.front);
    this.ctx.font = font;
    const width = this.ctx.measureText(text).width;
    for (const turn of exact ? [0] : [0, 45, -45, 90, -90, 135, -135, 180]) {
      const c = Math.cos((turn * Math.PI) / 180);
      const s = Math.sin((turn * Math.PI) / 180);
      const q = this.beside({ p, nx: nx * c - ny * s, ny: nx * s + ny * c }, width, gap, size, exact ? 9 : 45);
      const x = Math.max(5, Math.min(q.x - width / 2, this.cx * 2 - width - 5));
      const y = q.y + size * 0.36;
      if (!this.reserve(x, y, width)) continue;
      this.notes.push({ x, y, text, color, font });
      return true;
    }
    return false;
  }

  /** 기준선의 이름. 앞쪽에 보이는 자리부터 빈 곳을 찾는다. from보다 작은 각에는 좌표 호가 지나간다 */
  nameLine(at: (deg: number) => Vec3, spots: number[], from: number, text: string, color: string, bold = false): void {
    this.lineNotes.push(() => {
      const free = spots.filter((d) => d > from);
      const order = (free.length ? free : spots).sort((a, b) => this.depth(at(b)) - this.depth(at(a)));
      for (const d of order.slice(0, 5)) {
        const side = this.outward(at, d);
        if (this.chosen.some((c) => side && Math.hypot(side.p.x - c.x, side.p.y - c.y) < 45)) continue;
        if (side && this.note(side, text, color, 9, 12, bold)) return;
      }
    });
  }

  /**
   * 기준선(큰 원)에 매기는 눈금. 인쇄한 지구의처럼 원 바깥쪽으로 짧은 선을 낸다.
   * label: 숫자를 붙일 자리면 글자, 숫자 없는 큰 눈금이면 '', 작은 눈금이면 null.
   * skip 바로 곁의 눈금은 긋지 않는다 (거기서 시작하는 겹줄이 세 줄로 보이지 않게)
   */
  private ticks(at: (deg: number) => Vec3, step: number, color: string, label: (deg: number) => string | null, skip = NaN): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.2;
    for (let deg = 0; deg < 360; deg += step) {
      const side = this.outward(at, deg);
      if (!side || Math.abs(wrap180(deg - skip)) < 4) continue;
      const { p, nx, ny } = side;
      const text = label(deg);
      const l = text === null ? 6 : 10;
      ctx.globalAlpha = p.front ? 1 : 0.35;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x + nx * l, p.y + ny * l);
      ctx.stroke();
      if (text && p.front) this.lineNotes.push(() => this.note(side, text, color, 13, 12, false, true));
    }
    ctx.restore();
  }

  /** 모아 둔 글자와 관찰자를 맨 위에 얹는다 */
  drawNotes(): void {
    for (const f of this.lineNotes) f();
    this.drawObserver();
    const ctx = this.ctx;
    ctx.save();
    for (const n of this.notes) {
      ctx.font = n.font;
      ctx.fillStyle = n.color;
      haloText(ctx, n.text, n.x, n.y, this.paperAt(n.x + ctx.measureText(n.text).width / 2, n.y - 4));
    }
    ctx.restore();
  }

  private drawObserver(): void {
    const ctx = this.ctx;
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.arc(this.cx, this.cy, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = mapFont(12, true);
    ctx.textAlign = 'center';
    haloText(ctx, '관찰자', this.cx, this.cy + 18, this.paperAt(this.cx, this.cy + 14));
    ctx.textAlign = 'left';
  }

  private marker(v: Vec3, color: string, size = 6): ScreenPt {
    const p = this.project(v);
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = p.front ? 1 : 0.75;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(p.x - size, p.y);
    ctx.lineTo(p.x + size, p.y);
    ctx.moveTo(p.x, p.y - size);
    ctx.lineTo(p.x, p.y + size);
    ctx.stroke();
    ctx.restore();
    return p;
  }

  private nameCardinal([az, name]: [number, string]): void {
    this.label(altAzToHorVec(az, 0), name, INK, 16, true);
  }

  /** 북과 천정의 이름. 각을 재는 기준이므로 좌표 값과 별 이름보다 먼저 자리를 잡는다 */
  nameAnchors(): void {
    this.notes = [];
    this.lineNotes = [];
    this.nameCardinal(CARDINALS[0]);
    this.label([0, 0, 1], '천정', PAPER.horizon, 12, true);
  }

  /** 각을 재기 시작하는 점 (춘분점, 방위각의 북) */
  private origin(v: Vec3, color: string): void {
    const p = this.project(v);
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = p.front ? 1 : 0.55;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /** 좌표 호를 그릴 천체의 적도 벡터: 고른 천체, 또는 미션이 정한 가상 별 */
  private target(): Vec3 | undefined {
    return (this.mission?.virtual ?? selectionInfo(this.state))?.v;
  }

  /** 화면 점 (x, y)의 바탕색: 천구 밖, 천구 안, 지평면 위. 글자 둘레를 이 색으로 비운다 */
  paperAt(x: number, y: number): string {
    const a = (x - this.cx) / this.R;
    const b = (this.cy - y) / this.R;
    if (a * a + b * b > 1) return PAPER.bg;
    return a * a + (b / this.depth([0, 0, 1])) ** 2 < 1 ? PAPER.plane[this.state.sky.ground ? 0 : 1] : PAPER.shell;
  }

  /** 천구 모형 전체 그리기. 마우스로 고를 수 있는 대상 목록을 돌려준다 */
  render(w: number, h: number): SphereTarget[] {
    const st = this.state;
    const sky = st.sky;
    const snap = st.snapshot;
    const lat = st.location.lat;
    const toHor = (v: Vec3) => eqToHorVec(v, snap.lstDeg, lat);
    const ctx = this.ctx;
    const targets: SphereTarget[] = [];
    this.setup(w, h);
    this.names = [];

    ctx.fillStyle = PAPER.bg;
    ctx.fillRect(0, 0, w, h);

    // 천구 껍질
    ctx.fillStyle = PAPER.shell;
    ctx.strokeStyle = PAPER.shellEdge;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(this.cx, this.cy, this.R, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 지평면
    const horizonPts = Array.from({ length: 121 }, (_, i) => altAzToHorVec(i * 3, 0));
    ctx.fillStyle = PAPER.plane[sky.ground ? 0 : 1];
    ctx.beginPath();
    horizonPts.forEach((v, i) => {
      const p = this.project(v);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.closePath();
    ctx.fill();
    if (this.mission?.tint) hatchSide(this, this.mission.tint);

    // 좌표 격자 (고도 30°·60°, 방위각 30°마다)
    if (sky.grid) {
      const grid = PAPER.sphereGrid;
      for (const alt of [-60, -30, 30, 60]) this.stroke(Array.from({ length: 121 }, (_, i) => altAzToHorVec(i * 3, alt)), grid, 0.8, 0.3);
      for (let az = 0; az < 360; az += 30) this.stroke(Array.from({ length: 61 }, (_, i) => altAzToHorVec(az, -90 + i * 3)), grid, 0.8, 0.3);
    }

    // 별자리 선 (흐리게)
    if (sky.constLines) {
      for (const c of CONSTELLATION_LINES) for (const line of c.lines) this.stroke(line.map(toHor), PAPER.sphereConst, 0.8, 0.25, false);
    }

    // 천구 적도와 극, 자전축
    const coordMode = sky.coordArcs;
    const showEq = sky.equator || coordMode === 'radec' || coordMode === 'both';
    if (showEq) {
      const eqAt = (ra: number) => toHor(sphToVec(ra, 0));
      this.stroke(Array.from({ length: 121 }, (_, i) => eqAt(i * 3)), PAPER.equator, 1.8);
      const ncp = toHor([0, 0, 1]);
      const scp = scale(ncp, -1);
      this.stroke(Array.from({ length: 21 }, (_, i) => scale(ncp, -1 + i / 10)), PAPER.equator, 1.2, 0.4);
      this.marker(ncp, PAPER.equator);
      this.marker(scp, PAPER.equator);
      this.label(ncp, '천구 북극', PAPER.equator, 12, true);
      this.label(scp, '천구 남극', PAPER.equator);
      const arcs = coordMode === 'radec' || coordMode === 'both';
      const sel = arcs ? this.target() : null;
      this.nameLine(eqAt, [67.5, 112.5, 157.5, 202.5, 247.5, 292.5, 337.5, 22.5], sel ? vecToSph(sel)[0] + 10 : 0, '천구 적도', PAPER.equator);
      // 적경 눈금: 1h마다, 숫자는 3h마다. 0h는 춘분점 이름표에 적혀 있다
      if (arcs) this.ticks(eqAt, 15, PAPER.equator, (d) => (d % 45 ? null : d ? `${d / 15}h` : ''), sel ? vecToSph(sel)[0] : NaN);
      const ve = toHor([1, 0, 0]);
      this.origin(ve, PAPER.equator);
      this.label(ve, '춘분점 (적경 0h)', PAPER.equator, 12, true);
    }

    // 자오선
    if (sky.meridian) {
      this.stroke(Array.from({ length: 121 }, (_, i) => [0, Math.cos(i * 3 * (Math.PI / 180)), Math.sin(i * 3 * (Math.PI / 180))] as Vec3), PAPER.meridian, 1.4);
      this.label([0, Math.cos(1.2), Math.sin(1.2)], '자오선', PAPER.meridian);
    }

    // 지평선, 방위, 천정·천저
    this.stroke(horizonPts, PAPER.horizon, 1.8);
    // 방위각 눈금: 10°마다, 숫자는 30°마다. 동서남북 자리에는 방위 글자가 있다
    const azAt = (d: number) => altAzToHorVec(d, 0);
    const azArcs = coordMode === 'altaz' || coordMode === 'both';
    const azSel = azArcs ? this.target() : null;
    this.nameLine(azAt, [15, 45, 75, 105, 135, 165, 195, 225, 255, 285, 315, 345], azSel ? horVecToAltAz(toHor(azSel)).az + 8 : 0, '지평선', PAPER.horizon);
    if (azArcs) {
      this.ticks(azAt, 10, PAPER.horizon, (d) => (d % 30 ? (d % 90 ? null : '') : d % 90 ? `${d}°` : ''));
      if (azSel) this.origin(azAt(0), PAPER.horizon);
    }
    for (const c of CARDINALS) if (c[0]) this.nameCardinal(c);
    this.marker([0, 0, 1], PAPER.horizon);
    this.marker([0, 0, -1], PAPER.horizon);
    this.label([0, 0, -1], '천저', PAPER.horizon);

    // [미션] 눈금과 원, 별의 길, 동–천정–서 선 (별 아래층)
    const mission = this.mission;
    if (mission) drawMissionUnder(this, ctx, mission);

    // 별
    for (const s of BY_BRIGHTNESS) {
      if (s.mag > 4.2) continue;
      // [미션] 아직 보이면 안 되는 별은 그리지도, 고를 수도 없게 한다
      if (mission && (mission.hideHips.includes(s.hip) || (mission.stars === 'none' && !mission.showHips.includes(s.hip)))) continue;
      const hv = toHor(s.v);
      const p = this.project(hv);
      const below = hv[2] < 0;
      if (this.hidden(s.mag, p.x, p.y)) continue;
      // 성도처럼 점의 크기로 밝기를 나타낸다. 뒤쪽과 지평선 아래의 별은 옅게
      const rad = sphereDot(s.mag);
      if (s.mag < 2.5 && p.front && !below) {
        // 밝은 별은 선과 붙지 않게 바탕색을 둘러 떼어 놓는다
        ctx.globalAlpha = 1;
        ctx.fillStyle = PAPER.shell;
        ctx.beginPath();
        ctx.arc(p.x, p.y, rad + 1.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = below ? (p.front ? 0.2 : 0.13) : p.front ? (s.mag < 2.5 ? 1 : 0.75) : 0.34;
      ctx.fillStyle = PAPER.starHues ? bvToColor(s.bv) : INK;
      ctx.beginPath();
      ctx.arc(p.x, p.y, rad, 0, Math.PI * 2);
      ctx.fill();
      // [미션] 미션 별의 이름('별 A')은 표시(mission-overlay)가 붙인다
      const alias = mission?.names[s.hip];
      const starNames = mission ? mission.starNames && !alias : sky.starNames;
      const label = alias ?? ((!mission || mission.starNames) && s.name ? s.name : `별 (${s.mag.toFixed(1)}등급)`);
      if (s.mag < 2.6 || alias) targets.push({ x: p.x, y: p.y, label, hor: hv, sel: { kind: 'star', hip: s.hip } });
      const selected = st.selection?.kind === 'star' && st.selection.hip === s.hip;
      if (s.name && starNames && s.mag < 1.6 && !below && !selected) this.names.push({ x: p.x, y: p.y, text: s.name, alpha: p.front ? 0.9 : 0.65 });
    }
    ctx.globalAlpha = 1;

    // 태양·달·행성
    for (const id of mission && !mission.bodies ? [] : BODY_ORDER) {
      const hv = toHor(snap.bodies[id].dirEq);
      const p = this.project(hv);
      const info = BODY_INFO[id];
      const below = hv[2] < 0;
      ctx.globalAlpha = below ? 0.45 : 1;
      ctx.fillStyle = PAPER.body[id].fill;
      ctx.beginPath();
      ctx.arc(p.x, p.y, bodyDot(id), 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.globalAlpha = 1;
      if (!(st.selection?.kind === 'body' && st.selection.id === id)) {
        this.names.unshift({ x: p.x, y: p.y, text: info.ko, alpha: below ? 0.6 : 1, dx: id === 'Sun' || id === 'Moon' ? 12 : 8 });
      }
      targets.push({ x: p.x, y: p.y, label: info.ko, hor: hv, sel: { kind: 'body', id } });
    }
    return targets;
  }

  drawNames(): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.font = mapFont(12);
    ctx.fillStyle = INK;
    for (const name of this.names) {
      if (name.x <= 0 || name.x >= this.cx * 2) continue;
      const width = ctx.measureText(name.text).width;
      const dx = name.dx ?? 8;
      const spots = [
        [name.x + dx, name.y + 4], [name.x - dx - width, name.y + 4],
        [name.x - width / 2, name.y - dx - 3], [name.x - width / 2, name.y + dx + 12],
      ];
      const spot = spots.find(([x, y]) => this.reserve(x, y, width));
      if (!spot) continue;
      ctx.globalAlpha = name.alpha;
      haloText(ctx, name.text, spot[0], spot[1], this.paperAt(spot[0] + width / 2, spot[1] - 4));
    }
    ctx.restore();
  }

  /** 관찰자에서 천체까지 반지름 선 */
  radius(hor: Vec3, color: string): void {
    const p = this.project(hor);
    const ctx = this.ctx;
    // 고른 천체의 고리까지만 긋는다
    const len = Math.hypot(p.x - this.cx, p.y - this.cy);
    const f = Math.max(0, 1 - 9 / (len || 9));
    ctx.save();
    ctx.strokeStyle = color;
    ctx.globalAlpha = p.front ? 0.9 : 0.5;
    if (!p.front) ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(this.cx, this.cy);
    ctx.lineTo(this.cx + (p.x - this.cx) * f, this.cy + (p.y - this.cy) * f);
    ctx.stroke();
    ctx.restore();
  }
}
