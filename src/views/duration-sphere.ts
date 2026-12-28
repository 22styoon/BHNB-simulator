import { DEG, altAzToHorVec, scale, type Vec3 } from '../engine/coords';
import { fmtSigned } from '../engine/coord-arcs';
import { diurnalPoint, type DiurnalPoint, type DiurnalProfile } from '../engine/duration';
import type { DurationState } from '../state';
import { ACCENT, EQUATORIAL, HORIZONTAL, INK, MUTED, PAPER, haloText, mapFont } from './palette';
import { SphereCanvas } from './sphere-renderer';

const circle = (at: (degrees: number) => Vec3) => Array.from({ length: 181 }, (_, i) => at(i * 2));
const horizon = circle(az => altAzToHorVec(az, 0));
const meridianAt = (deg: number): Vec3 => [0, Math.cos(deg * DEG), Math.sin(deg * DEG)];
const zenith: Vec3 = [0, 0, 1];
const nadir: Vec3 = [0, 0, -1];
const origin: Vec3 = [0, 0, 0];
/** 지금 있는 자리를 두르는 고리의 반지름 */
const RING = 9;

/** gap: 점에서 띄우는 거리, far: 천구 테두리를 넘으려고 더 밀 수 있는 거리, near: 곁이 막혔으면 적지 않는다, must: 막혔어도 적는다 */
interface LabelStyle { size?: number; bold?: boolean; gap?: number; far?: number; near?: boolean; must?: boolean }

export class DurationSphere extends SphereCanvas {
  private width = 0;
  private height = 0;
  /** 이름과 표시가 차지한 자리 [가운데 x, y, 가로 절반, 세로 절반] */
  private taken: [number, number, number, number][] = [];
  /** 앞쪽에 보이는 기준선 위의 점. 이름은 되도록 비켜 놓는다 */
  private lines: { x: number; y: number }[] = [];

  constructor(canvas: HTMLCanvasElement) {
    super(canvas.getContext('2d')!);
  }

  resize() {
    const { canvas } = this.ctx;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    if (this.width === canvas.clientWidth && this.height === canvas.clientHeight &&
        canvas.width === Math.round(this.width * dpr)) return;
    this.width = canvas.clientWidth;
    this.height = canvas.clientHeight;
    canvas.width = Math.round(this.width * dpr);
    canvas.height = Math.round(this.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  draw(state: DurationState, profile: DiurnalProfile, current: DiurnalPoint) {
    const ctx = this.ctx, w = this.width, h = this.height;
    if (!w || !h) return;
    const { latDeg: lat, decDeg: dec, limitDeg: limit } = state;
    const at = (hour: number) => diurnalPoint(lat, dec, hour).enu;
    this.setView(w / 2, h / 2, Math.min(w, h) * 0.41, state.view);
    this.taken = [];
    this.lines = [];
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = PAPER.shell;
    ctx.strokeStyle = PAPER.shellEdge;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(this.cx, this.cy, this.R, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = PAPER.plane[0];
    ctx.beginPath();
    for (const v of horizon) {
      const p = this.project(v);
      ctx.lineTo(p.x, p.y);
    }
    ctx.fill();

    const pole = altAzToHorVec(0, lat);
    const equatorAt = (hour: number) => diurnalPoint(lat, 0, hour).enu;
    const limitAt = (az: number) => altAzToHorVec(az, limit);
    this.guide(circle(equatorAt), EQUATORIAL, 1.8);
    this.guide(Array.from({ length: 21 }, (_, i) => scale(pole, i / 10 - 1)), EQUATORIAL, 1.2, 0.4);
    this.guide(circle(meridianAt), INK, 1.4);
    this.guide(horizon, HORIZONTAL, 1.8);
    if (limit > 0 && limit < 90) this.guide(circle(limitAt), HORIZONTAL, 1.2, 0.5);
    // 기준 고도 이상과 미만은 굵기로, 앞뒤는 점선으로 구분한다.
    for (const { above, points } of profile.segments) {
      this.stroke(points.map(pt => pt.enu), above ? INK : MUTED, above ? 3.6 : 1.6, 0.55);
      points.forEach(({ enu }, i) => {
        const p = this.project(enu);
        if (i % 4 === 0 && p.front) this.taken.push([p.x, p.y, 4, 4]);
      });
    }
    this.cross(pole, EQUATORIAL);
    this.cross(scale(pole, -1), EQUATORIAL);
    this.cross(zenith, HORIZONTAL);
    this.cross(nadir, HORIZONTAL);

    // 접점에서 생기는 아주 작은 음수를 −0.0으로 적지 않는다.
    const altDeg = Number(current.altDeg.toFixed(1));
    // 고도는 지평선에서 천체까지 겹줄로, 시선은 가는 선으로. 천극에 고정된 천체도 고도는 있다.
    const [east, north] = current.enu;
    const az = Math.hypot(east, north) > 1e-8 ? Math.atan2(east, north) / DEG : 180;
    const altitudeAt = (f: number) => altAzToHorVec(az, current.altDeg * f);
    this.stroke(Array.from({ length: 31 }, (_, i) => altitudeAt(i / 30)), HORIZONTAL, 6, 0.55, true, PAPER.shell);
    this.stroke([origin, current.enu], ACCENT, 1.2, 0.6);

    const { crossingDeg, touchDeg } = profile.horizon;
    const events: [Vec3, string, boolean][] = [];
    if (crossingDeg !== null) events.push([at(-crossingDeg), '출', true], [at(crossingDeg), '몰', true]);
    if (!profile.fixedAltitude) {
      events.push([at(0), touchDeg === 0 ? '상중천 · 접점' : '상중천', false],
        [at(180), touchDeg === 180 ? '하중천 · 접점' : '하중천', false]);
    }
    for (const [v] of events) this.dot(v, INK, 4);
    if (limit > 0) {
      const { crossingDeg: cross, touchDeg: touch } = profile.limit;
      for (const hour of cross !== null ? [-cross, cross] : touch !== null ? [touch] : []) this.dot(at(hour), HORIZONTAL, 3.4);
      if (limit === 90) this.dot(zenith, HORIZONTAL, 6);
    }

    // 관찰자와 지금 있는 자리는 선 위에 얹는다.
    const now = this.project(current.enu);
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.arc(this.cx, this.cy, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = this.paperAt(now.x, now.y);
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(now.x, now.y, RING, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = ACCENT;
    ctx.beginPath();
    ctx.arc(now.x, now.y, 4, 0, Math.PI * 2);
    ctx.fill();

    // 제자리에 있는 이름을 먼저 놓는다. 재생하는 동안 움직이는 것은 고도 이름 하나뿐이다.
    this.taken.push([this.cx, this.cy, 6, 6]);
    this.label({ x: this.cx, y: this.cy + 1, front: true }, '관찰자', INK, { bold: true, must: true });
    for (const [v, name, bold] of events) this.label(this.project(v), name, INK, { bold, far: 24 });
    if (lat !== 90) {
      for (const [deg, name] of [[0, '북'], [90, '동'], [180, '남'], [270, '서']] as const) {
        this.label(this.project(altAzToHorVec(deg, 0)), name, INK, { size: 16, bold: true, far: 36 });
      }
      this.label(this.project(zenith), '천정', HORIZONTAL, { bold: true });
      this.label(this.project(nadir), '천저', HORIZONTAL);
    }
    // 일주권에 둘러싸여 곁에 자리가 없으면 천구 밖에 적는다.
    const nameAxis = (v: Vec3, name: string, bold: boolean) => this.label(this.project(v), name, EQUATORIAL, { bold }) || this.label(this.project(v), name, EQUATORIAL, { bold, far: 60 });
    nameAxis(pole, lat === 90 ? '천구 북극 · 천정' : '천구 북극', true);
    nameAxis(scale(pole, -1), lat === 90 ? '천구 남극 · 천저' : '천구 남극', false);
    if (limit > 0 && limit < 90) this.name(limitAt, `기준 고도 ${limit}°`, HORIZONTAL);
    this.name(az => altAzToHorVec(az, 0), lat === 90 ? '지평선 · 천구 적도' : '지평선', HORIZONTAL);
    if (lat !== 90) this.name(equatorAt, '천구 적도', EQUATORIAL);
    this.name(meridianAt, '자오선', INK);

    this.taken.push([now.x, now.y, RING + 2, RING + 2]);
    const text = '고도 ' + fmtSigned(altDeg);
    for (const [f, must] of [[0.5, false], [0.35, false], [0.7, false], [0.15, false], [0.5, true]] as const) {
      if (this.label(this.project(altitudeAt(f)), text, HORIZONTAL, { bold: true, must })) break;
    }
  }

  /** 화면 점의 바탕색. 글자 둘레와 표시 속을 이 색으로 비운다 */
  private paperAt(x: number, y: number): string {
    const a = (x - this.cx) / this.R, b = (this.cy - y) / this.R;
    if (a * a + b * b > 1) return PAPER.bg;
    return a * a + (b / this.depth(zenith)) ** 2 < 1 ? PAPER.plane[0] : PAPER.shell;
  }

  private guide(points: Vec3[], color: string, width: number, backAlpha?: number) {
    this.stroke(points, color, width, backAlpha);
    this.lines.push(...points.map(v => this.project(v)).filter(p => p.front));
  }

  private cross(v: Vec3, color: string) {
    const ctx = this.ctx, p = this.project(v);
    ctx.globalAlpha = p.front ? 1 : 0.75;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(p.x - 6, p.y);
    ctx.lineTo(p.x + 6, p.y);
    ctx.moveTo(p.x, p.y - 6);
    ctx.lineTo(p.x, p.y + 6);
    ctx.stroke();
    ctx.globalAlpha = 1;
    this.taken.push([p.x, p.y, 7, 7]);
  }

  private dot(v: Vec3, color: string, r: number) {
    const ctx = this.ctx, p = this.project(v);
    ctx.fillStyle = PAPER.shell;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = p.front ? 1 : 0.6;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.globalAlpha = 1;
    this.taken.push([p.x, p.y, r + 2, r + 2]);
  }

  /** 원 위에서 앞쪽에 보이는 자리부터 빈 곳을 찾아 선의 이름을 적는다 */
  private name(at: (deg: number) => Vec3, text: string, color: string) {
    const spots = Array.from({ length: 12 }, (_, i) => i * 30 + 15).filter(deg => this.project(at(deg)).front)
      .sort((a, b) => this.depth(at(b)) - this.depth(at(a)));
    for (const deg of spots) if (this.label(this.project(at(deg)), text, color, { gap: 7, near: true })) return;
  }

  /** 점에서 천구 바깥쪽으로 이름을 붙인다. 막혀 있으면 점 둘레를 돌아가며 찾고, 없으면 적지 않는다 */
  private label(p: { x: number; y: number; front: boolean }, text: string, color: string, { size = 13, bold = false, gap = 10, far = 12, near = false, must = false }: LabelStyle = {}): boolean {
    const ctx = this.ctx;
    ctx.font = mapFont(size, bold && p.front);
    const rx = ctx.measureText(text).width / 2, ry = size * 0.55;
    const dx = p.x - this.cx, dy = p.y - this.cy;
    const out = Math.hypot(dx, dy) > 2 ? Math.atan2(dy, dx) : Math.PI / 2;
    const spots: [number, number][] = [];
    for (const extra of near ? [0] : [0, 16, 32]) {
      for (const turn of [0, 45, -45, 90, -90, 135, -135, 180]) {
        const nx = Math.cos(out + turn * DEG), ny = Math.sin(out + turn * DEG);
        const reach = gap + extra + Math.abs(nx) * rx + Math.abs(ny) * ry;
        // 천구의 테두리에 걸치면 걸치지 않을 때까지 더 민다
        for (let push = 0; push <= far; push += 4) {
          const x = p.x + nx * (reach + push), y = p.y + ny * (reach + push);
          const ex = Math.abs(x - this.cx), ey = Math.abs(y - this.cy), d = Math.hypot(ex, ey) || 1;
          if (Math.abs(d - this.R) < (ex / d) * rx + (ey / d) * ry + 2) continue;
          if (x > rx + 4 && x < this.width - rx - 4 && y > ry + 4 && y < this.height - ry - 4) spots.push([x, y]);
          break;
        }
      }
    }
    const free = spots.filter(([x, y]) => !this.taken.some(([tx, ty, tw, th]) => Math.abs(x - tx) < rx + tw + 5 && Math.abs(y - ty) < ry + th + 2));
    const spot = free.find(([x, y]) => !this.lines.some(q => Math.abs(x - q.x) < rx && Math.abs(y - q.y) < ry)) ?? free[0] ?? (must ? spots[0] : undefined);
    if (spot) this.write(...spot, rx, ry, text, color);
    return !!spot;
  }

  private write(x: number, y: number, rx: number, ry: number, text: string, color: string) {
    const ctx = this.ctx;
    this.taken.push([x, y, rx, ry]);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    haloText(ctx, text, x, y, this.paperAt(x, y));
  }
}
