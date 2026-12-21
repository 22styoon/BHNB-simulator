// 천구 모형: 관찰자를 가운데 둔 천구를 밖에서 본 그림 (정사영).
// 앞쪽 반구의 선은 실선, 뒤쪽 반구의 선은 흐린 점선으로 그린다.
// 모든 위치는 지평 좌표 벡터(x = 동, y = 북, z = 천정)로 받는다.
import { CONSTELLATION_LINES, STARS, bvToColor } from '../engine/catalog';
import { altAzToHorVec, cross, dot, eqToHorVec, scale, sphToVec, sub, unit, type Vec3 } from '../engine/coords';
import { BODY_INFO, type BodyId } from '../engine/ephemeris';
import type { AppState, Selection } from '../state';
import { drawMissionUnder, type SphereMissionView } from './mission-overlay';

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

  /** 화면 점 (x, y)에 보이는 앞쪽 반구의 천구 위 점 (지평 벡터). 천구 원 밖이면 null */
  unproject(x: number, y: number): Vec3 | null {
    const a = (x - this.cx) / this.R;
    const b = -(y - this.cy) / this.R;
    const d = 1 - a * a - b * b;
    if (d < 0) return null;
    const z = Math.sqrt(d);
    return [0, 1, 2].map((i) => a * this.r[i] + b * this.u[i] + z * this.c[i]) as Vec3;
  }

  /** 앞/뒤 반구를 나누어 선 그리기 (구간마다 두 끝점 깊이의 합으로 앞뒤 판단) */
  stroke(pts: Vec3[], color: string, width = 1.5, backAlpha = 0.35, dashedBack = true): void {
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
      ctx.restore();
      start = end;
    }
  }
}

export class SphereRenderer extends SphereCanvas {
  mission: SphereMissionView | null = null;
  private names: { x: number; y: number; text: string; alpha: number; color: string }[] = [];

  constructor(
    private state: AppState,
    ctx: CanvasRenderingContext2D,
    private reserve: (x: number, y: number, width: number) => boolean,
  ) {
    super(ctx);
  }

  setup(w: number, h: number): void {
    this.setView(w / 2, h / 2 + 8, Math.min(w, h) * 0.38 * this.state.sky.sphereZoom, this.state.sky.sphereView);
  }

  private label(v: Vec3, text: string, color: string, opts: { radius?: number; bold?: boolean; size?: number; dx?: number; dy?: number } = {}): void {
    const p = this.project(v, opts.radius ?? 1);
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = p.front ? 1 : 0.55;
    ctx.fillStyle = color;
    ctx.font = `${opts.bold ? 'bold ' : ''}${opts.size ?? 12}px sans-serif`;
    ctx.textAlign = 'center';
    const width = ctx.measureText(text).width;
    const x = Math.max(width / 2 + 4, Math.min(p.x + (opts.dx ?? 0), this.cx * 2 - width / 2 - 4));
    const y = p.y + (opts.dy ?? 0);
    if (p.x > 0 && p.x < this.cx * 2) {
      const baseline = [y, y - 18, y + 18].find((yy) => this.reserve(x - width / 2, yy, width));
      if (baseline !== undefined) ctx.fillText(text, x, baseline);
    }
    ctx.restore();
  }

  private marker(v: Vec3, color: string, size = 6): ScreenPt {
    const p = this.project(v);
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = p.front ? 1 : 0.5;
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
    this.reserve(this.cx - 18, this.cy + 18, 36);

    ctx.fillStyle = '#06121f';
    ctx.fillRect(0, 0, w, h);

    // 천구 껍질
    ctx.fillStyle = '#0d1a2c';
    ctx.strokeStyle = 'rgba(150,180,255,0.45)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(this.cx, this.cy, this.R, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 지평면 (반투명 원판)
    const horizonPts = Array.from({ length: 121 }, (_, i) => altAzToHorVec(i * 3, 0));
    ctx.fillStyle = sky.ground ? 'rgba(52,133,123,0.28)' : 'rgba(52,133,123,0.10)';
    ctx.beginPath();
    horizonPts.forEach((v, i) => {
      const p = this.project(v);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.closePath();
    ctx.fill();

    // 좌표 격자 (고도 30°·60°, 방위각 30°마다)
    if (sky.grid) {
      const grid = 'rgba(160,190,255,0.35)';
      for (const alt of [-60, -30, 30, 60]) this.stroke(Array.from({ length: 121 }, (_, i) => altAzToHorVec(i * 3, alt)), grid, 0.8, 0.3);
      for (let az = 0; az < 360; az += 30) this.stroke(Array.from({ length: 61 }, (_, i) => altAzToHorVec(az, -90 + i * 3)), grid, 0.8, 0.3);
    }

    // 별자리 선 (흐리게)
    if (sky.constLines) {
      for (const c of CONSTELLATION_LINES) for (const line of c.lines) this.stroke(line.map(toHor), 'rgba(110,150,230,0.35)', 0.8, 0.25, false);
    }

    // 천구 적도와 극, 자전축
    const coordMode = sky.coordArcs;
    const showEq = sky.equator || coordMode === 'radec' || coordMode === 'both';
    if (showEq) {
      this.stroke(Array.from({ length: 121 }, (_, i) => toHor(sphToVec(i * 3, 0))), 'rgba(120,200,255,0.95)', 1.8);
      const ncp = toHor([0, 0, 1]);
      const scp = scale(ncp, -1);
      this.stroke(Array.from({ length: 21 }, (_, i) => scale(ncp, -1 + i / 10)), 'rgba(120,200,255,0.7)', 1.2, 0.4);
      this.marker(ncp, 'rgba(120,200,255,1)');
      this.marker(scp, 'rgba(120,200,255,1)');
      this.label(ncp, '천구 북극', 'rgba(150,215,255,1)', { radius: 1.1, bold: true });
      this.label(scp, '천구 남극', 'rgba(150,215,255,1)', { radius: 1.1 });
      this.label(toHor(sphToVec(60, 0)), '천구 적도', 'rgba(150,215,255,1)', { radius: 1.08 });
      const ve = toHor([1, 0, 0]);
      const p = this.project(ve);
      ctx.save();
      ctx.globalAlpha = p.front ? 1 : 0.55;
      ctx.fillStyle = '#ffd43b';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      this.label(ve, '춘분점 (적경 0h)', '#ffd43b', { radius: 1.12, bold: true });
    }

    // 자오선
    if (sky.meridian) {
      this.stroke(Array.from({ length: 121 }, (_, i) => [0, Math.cos(i * 3 * (Math.PI / 180)), Math.sin(i * 3 * (Math.PI / 180))] as Vec3), 'rgba(255,170,220,0.85)', 1.4);
      this.label([0, Math.cos(1.2), Math.sin(1.2)], '자오선', 'rgba(255,190,230,1)', { radius: 1.08 });
    }

    // 지평선, 방위, 천정·천저
    this.stroke(horizonPts, 'rgba(140,230,140,1)', 2);
    for (const [az, name] of CARDINALS) {
      this.label(altAzToHorVec(az, 0), name, '#ffe082', { radius: 1.12, bold: true, size: 16, dy: 6 });
    }
    this.marker([0, 0, 1], '#93d893');
    this.label([0, 0, 1], '천정', '#93d893', { radius: 1.1, bold: true });
    this.marker([0, 0, -1], 'rgba(147,216,147,0.7)');
    this.label([0, 0, -1], '천저', 'rgba(147,216,147,0.8)', { radius: 1.12 });

    // [미션] 지평면 반쪽 칠하기, 동–천정–서 선, 자오선 강조 (별 아래층)
    const mission = this.mission;
    if (mission) drawMissionUnder(this, ctx, mission);

    // 별
    for (const s of STARS) {
      if (s.mag > 4.2) continue;
      // [미션] 아직 보이면 안 되는 별은 그리지도, 고를 수도 없게 한다
      if (mission && (mission.hideHips.includes(s.hip) || (mission.stars === 'none' && !mission.showHips.includes(s.hip)))) continue;
      const hv = toHor(s.v);
      const p = this.project(hv);
      const below = hv[2] < 0;
      const rad = Math.max(0.8, 3.0 - 0.5 * s.mag);
      ctx.globalAlpha = (below ? 0.22 : 1) * (p.front ? 1 : 0.75);
      ctx.fillStyle = bvToColor(s.bv);
      ctx.beginPath();
      ctx.arc(p.x, p.y, rad, 0, Math.PI * 2);
      ctx.fill();
      const alias = mission?.names[s.hip];
      const label = alias ?? (mission && !mission.starNames ? `별 (${s.mag.toFixed(1)}등급)` : s.name ?? `별 (${s.mag.toFixed(1)}등급)`);
      if (s.mag < 2.6 || alias) targets.push({ x: p.x, y: p.y, label, hor: hv, sel: { kind: 'star', hip: s.hip } });
      const selected = st.selection?.kind === 'star' && st.selection.hip === s.hip;
      const showName = mission
        ? !mission.namedByMarker.includes(s.hip) && (alias !== undefined || (mission.starNames && !!s.name && s.mag < 1.6))
        : !!s.name && sky.starNames && s.mag < 1.6;
      if (showName && !below && !selected) {
        this.names.push({ x: p.x, y: p.y, text: alias ?? s.name!, alpha: p.front ? 0.9 : 0.65, color: alias ? '#ffe9a8' : '#e7eef5' });
      }
    }
    ctx.globalAlpha = 1;

    // 태양·달·행성
    for (const id of mission && !mission.bodies ? [] : BODY_ORDER) {
      const hv = toHor(snap.bodies[id].dirEq);
      const p = this.project(hv);
      const info = BODY_INFO[id];
      const below = hv[2] < 0;
      ctx.globalAlpha = below ? 0.35 : 1;
      ctx.fillStyle = id === 'Sun' ? '#fff3b0' : id === 'Moon' ? '#e8e6dc' : info.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, id === 'Sun' ? 7 : id === 'Moon' ? 6 : 3.5, 0, Math.PI * 2);
      ctx.fill();
      if (!(st.selection?.kind === 'body' && st.selection.id === id)) {
        this.names.unshift({ x: p.x, y: p.y, text: info.ko, alpha: ctx.globalAlpha, color: info.color });
      }
      ctx.globalAlpha = 1;
      targets.push({ x: p.x, y: p.y, label: info.ko, hor: hv, sel: { kind: 'body', id } });
    }

    // 관찰자
    ctx.fillStyle = '#ff3355';
    ctx.beginPath();
    ctx.arc(this.cx, this.cy, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('관찰자', this.cx, this.cy + 18);
    ctx.textAlign = 'left';

    return targets;
  }

  drawNames(): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.font = '12px sans-serif';
    for (const name of this.names) {
      if (name.x <= 0 || name.x >= this.cx * 2) continue;
      const width = ctx.measureText(name.text).width;
      for (const x of [name.x + 8, name.x - 8 - width]) {
        const y = name.y + 4;
        if (!this.reserve(x, y, width)) continue;
        ctx.globalAlpha = name.alpha;
        ctx.fillStyle = name.color;
        ctx.fillText(name.text, x, y);
        break;
      }
    }
    ctx.restore();
  }

  /** 관찰자에서 천체까지 반지름 선 */
  radius(hor: Vec3, color: string): void {
    const p = this.project(hor);
    const ctx = this.ctx;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.globalAlpha = p.front ? 0.9 : 0.5;
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(this.cx, this.cy);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    ctx.restore();
  }
}
