// 지상 관찰자 시점: 관찰자가 올려다본 하늘 (2D 캔버스, 평사도법)
import {
  CONSTELLATION_LINES,
  CONSTELLATION_NAMES,
  STARS,
  ZODIAC,
  bvToColor,
} from '../engine/catalog';
import {
  DEG,
  RAD,
  altAzToHorVec,
  angleBetween,
  cross,
  dot,
  eclToEqj,
  eqToHorVec,
  eqjToEcl,
  fmtAngle,
  fmtSmallAngle,
  horToEqVec,
  horVecToAltAz,
  scale,
  add,
  sphToVec,
  unit,
  vecToSph,
  wrap180,
  type Vec3,
} from '../engine/coords';
import { BODY_INFO, PLANETS, type BodyId } from '../engine/ephemeris';
import { coordArcs, fmtAz, fmtRA, fmtSigned } from '../engine/coord-arcs';
import { notify, selectionInfo, subscribe, type AppState, type Selection } from '../state';
import { Projector } from './projector';
import { SphereRenderer, type ScreenPt } from './sphere-renderer';
import { drawCurveLabels, drawMissionLabels, drawMissionOver, type SphereMissionView } from './mission-overlay';
import { TrailSet } from './trails';

const CARDINALS: [number, string][] = [
  [0, '북'],
  [45, '북동'],
  [90, '동'],
  [135, '남동'],
  [180, '남'],
  [225, '남서'],
  [270, '서'],
  [315, '북서'],
];

const RETRO_COLOR = '#4dd2ff';

/** 좌표 호 색 (천구 모형과 관찰자 하늘에서 같은 색) */
export const ARC_COLORS = { az: '#ffa94d', alt: '#ff6b6b', ra: '#66d9e8', dec: '#a9e34b', sel: '#ffe066' };

interface HoverTarget {
  x: number;
  y: number;
  label: string;
  v: Vec3; // 화면 좌표계 벡터
  sel?: Selection;
}

export class SkyView {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private proj = new Projector();
  private sphere: SphereRenderer;
  private trails = new TrailSet();
  private hoverTargets: HoverTarget[] = [];
  private mouse: { x: number; y: number } | null = null;
  private drag: { x: number; y: number; moved: boolean } | null = null;
  private measurePts: Vec3[] = [];
  /** 이번 프레임에 놓은 강조 글자 상자 (겹치지 않게 비켜 놓기) */
  private placed: { x: number; y: number; w: number; h: number }[] = [];
  private lastTrailTime = NaN;
  private dpr = 1;
  private w = 0;
  private h = 0;
  /** 대표 주변 밝은 별 (일주운동 궤적용) */
  private brightStars = STARS.filter((s) => s.mag < 1.6);
  /** [미션] 미션 중 천구 표시 제어와 누르기 처리 */
  private mission: SphereMissionView | null = null;
  private onPoint: ((x: number, y: number) => void) | null = null;

  constructor(
    private state: AppState,
    container: HTMLElement,
  ) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'sky-canvas';
    container.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
    this.sphere = new SphereRenderer(state, this.ctx, (x, y, width) => this.reserveLabel(x, y, width));
    this.bindEvents();
    subscribe((reason) => {
      if (reason === 'trails' || reason === 'preset' || reason === 'location' || reason === 'frame') {
        this.trails.clear();
        this.lastTrailTime = NaN;
      }
      if (reason === 'preset' || reason === 'frame' || reason === 'measure') this.measurePts = [];
    });
  }

  clearTrails(): void {
    this.trails.clear();
    this.lastTrailTime = NaN;
  }

  /** [미션] 미션 표시를 켜고 끔. null이면 평소와 똑같이 동작한다 */
  setMission(view: SphereMissionView | null, onPoint: ((x: number, y: number) => void) | null): void {
    this.mission = view;
    this.onPoint = onPoint;
    this.sphere.mission = view;
    const c = this.canvas;
    c.tabIndex = !view || view.pointer === 'meridian' || view.pointer === 'sphere' ? 0 : -1;
    c.classList.toggle('point-mode', view?.pointer === 'meridian' || view?.pointer === 'sphere');
    if (view) {
      c.setAttribute('role', 'img');
      c.setAttribute('aria-label', view.ariaLabel);
    } else {
      c.removeAttribute('role');
      c.setAttribute('aria-label', '하늘 시점. 방향키로 이동, 더하기와 빼기로 확대·축소, Enter로 가운데 천체 선택');
    }
  }

  /** [미션] 지평 벡터를 천구 모형 화면 좌표로 (마지막으로 그린 시점 기준) */
  projectSphere = (v: Vec3): ScreenPt => this.sphere.project(v);
  /** [미션] 화면 점에 보이는 천구 앞쪽의 점 (지평 벡터) */
  unprojectSphere = (x: number, y: number): Vec3 | null => this.sphere.unproject(x, y);

  clearMeasure(): void {
    this.measurePts = [];
  }

  resize(): void {
    const r = this.canvas.parentElement!.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = Math.max(10, r.width);
    this.h = Math.max(10, r.height);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.canvas.style.width = `${this.w}px`;
    this.canvas.style.height = `${this.h}px`;
    // 캔버스 크기를 바꾸면 그림이 지워지므로 바로 다시 그림 (다음 프레임까지 빈 화면 방지)
    this.render();
  }

  // ---------- 좌표계 ----------

  private get horizon(): boolean {
    return this.state.sky.frame === 'horizon';
  }

  private get isSphere(): boolean {
    return this.state.sky.frame === 'sphere';
  }

  /** J2000 적도 벡터 → 현재 화면 좌표계 벡터 (천구 모형도 지평 좌표) */
  toFrame(vEq: Vec3): Vec3 {
    if (this.state.sky.frame !== 'ecliptic') return eqToHorVec(vEq, this.state.snapshot.lstDeg, this.state.location.lat);
    return eqjToEcl(vEq);
  }

  private centerVec(): Vec3 {
    const [a, b] = this.state.sky.center;
    return this.horizon ? altAzToHorVec(a, b) : sphToVec(a, b);
  }

  private frameCoords(v: Vec3): [number, number] {
    if (this.horizon) {
      const { az, alt } = horVecToAltAz(v);
      return [az, alt];
    }
    return vecToSph(v);
  }

  private coordText(v: Vec3): string {
    if (this.state.sky.frame === 'ecliptic') {
      const [a, b] = vecToSph(v);
      return `황경 ${a.toFixed(1)}° · 황위 ${b.toFixed(1)}°`;
    }
    const { az, alt } = horVecToAltAz(v);
    const [ra, dec] = vecToSph(horToEqVec(v, this.state.snapshot.lstDeg, this.state.location.lat));
    return `방위각 ${az.toFixed(1)}° · 고도 ${alt.toFixed(1)}° | 적경 ${fmtRA(ra)} · 적위 ${fmtSigned(dec)}`;
  }

  // ---------- 입력 ----------

  private bindEvents(): void {
    const c = this.canvas;
    this.setMission(null, null);
    c.addEventListener('keydown', e => {
      // 미션에서는 미션 패널이 방향키로 자오선 위의 예측 위치를 옮긴다.
      if (this.mission || e.altKey || e.ctrlKey || e.metaKey) return;
      const step = e.shiftKey ? 64 : 16;
      const x = e.key === 'ArrowLeft' ? step : e.key === 'ArrowRight' ? -step : 0;
      const y = e.key === 'ArrowUp' ? step : e.key === 'ArrowDown' ? -step : 0;
      if (x || y) {
        if (this.isSphere) this.rotateSphere(x, y);
        else this.pan(x, y);
      } else if (e.key === '+' || e.key === '=') this.zoom(0.8);
      else if (e.key === '-') this.zoom(1.25);
      else if (e.key === 'Enter') this.pick(this.w / 2, this.h / 2);
      else if (e.key === 'Escape') {
        this.state.selection = null;
        notify('selection');
      } else return;
      e.preventDefault();
    });
    c.addEventListener('pointercancel', () => { this.drag = this.mouse = null; });
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      this.drag = { x: e.offsetX, y: e.offsetY, moved: false };
    });
    c.addEventListener('pointermove', (e) => {
      this.mouse = { x: e.offsetX, y: e.offsetY };
      if (!this.drag) return;
      const dx = e.offsetX - this.drag.x;
      const dy = e.offsetY - this.drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) this.drag.moved = true;
      if (!this.drag.moved) return;
      if (this.isSphere) {
        if (!this.mission || this.mission.rotate) this.rotateSphere(dx, dy);
      }
      else this.pan(dx, dy);
      this.drag.x = e.offsetX;
      this.drag.y = e.offsetY;
    });
    c.addEventListener('pointerup', (e) => {
      if (this.drag && !this.drag.moved) {
        // [미션] 미션 중에는 미션이 정한 대로만 반응한다
        if (this.mission) {
          if (this.mission.pointer === 'meridian' || this.mission.pointer === 'sphere') this.onPoint?.(e.offsetX, e.offsetY);
          else if (this.mission.pointer === 'pick') this.pick(e.offsetX, e.offsetY);
        } else if (this.state.sky.measure && !this.isSphere) this.addMeasurePoint(e.offsetX, e.offsetY);
        else this.pick(e.offsetX, e.offsetY);
      }
      this.drag = null;
    });
    c.addEventListener('pointerleave', () => {
      this.mouse = null;
    });
    c.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (this.mission && !this.mission.zoom) return;
        this.zoom(Math.exp(e.deltaY * 0.0012));
      },
      { passive: false },
    );
  }

  zoom(factor: number): void {
    const s = this.state.sky;
    if (this.isSphere) {
      s.sphereZoom = Math.max(0.5, Math.min(2.6, s.sphereZoom / factor));
      return;
    }
    s.fov = Math.max(0.5, Math.min(180, s.fov * factor));
  }

  private pan(dx: number, dy: number): void {
    const s = this.state.sky;
    const degPerPx = 1 / (this.proj.scale * DEG);
    const cosB = Math.max(0.15, Math.cos(s.center[1] * DEG));
    // 지평 좌표: 화면 오른쪽 = 방위각 증가 / 황도 좌표: 화면 오른쪽 = 황경 감소
    const sign = this.horizon ? -1 : 1;
    s.center[0] = ((s.center[0] + (sign * dx * degPerPx) / cosB) % 360 + 360) % 360;
    s.center[1] = Math.max(-89, Math.min(89, s.center[1] + dy * degPerPx));
  }

  private rotateSphere(dx: number, dy: number): void {
    const v = this.state.sky.sphereView;
    // 가로·세로 모두 끄는 방향으로 돎 (관찰자 하늘·우주 화면과 같게)
    v[0] = (((v[0] + dx * 0.4) % 360) + 360) % 360;
    v[1] = Math.max(-80, Math.min(88, v[1] + dy * 0.4));
  }

  /** 클릭한 곳 가까이의 별·천체를 고름 */
  private pick(x: number, y: number): void {
    let best = 14;
    let sel: Selection | undefined;
    for (const t of this.hoverTargets) {
      if (!t.sel) continue;
      const d = Math.hypot(t.x - x, t.y - y);
      if (d < best) {
        best = d;
        sel = t.sel;
      }
    }
    if (sel === undefined) return;
    this.state.selection = sel;
    notify('selection');
  }

  private addMeasurePoint(x: number, y: number): void {
    // 가까운 천체에 맞춰 붙이기
    let v = this.proj.unproject(x, y);
    let best = 12;
    for (const t of this.hoverTargets) {
      const d = Math.hypot(t.x - x, t.y - y);
      if (d < best) {
        best = d;
        v = t.v;
      }
    }
    if (this.measurePts.length >= 2) this.measurePts = [];
    this.measurePts.push(v);
  }

  // ---------- 궤적 ----------

  private recordTrails(): void {
    const st = this.state;
    if (!st.sky.trails) return;
    const t = st.clock.time;
    if (t === this.lastTrailTime) return;
    // 시간이 크게 뒤로 가거나 건너뛰면 선을 끊는다
    const jump = Math.abs(t - this.lastTrailTime) > 40 * 86400_000;
    this.lastTrailTime = t;
    const snap = st.snapshot;
    const minSep = Math.max(0.0005, st.sky.fov / 1500);
    const ph = st.phenomenon;
    const ids: BodyId[] = [];
    if (ph === 'sun') ids.push('Sun');
    else if (ph === 'retro') ids.push(st.retro.planet);
    else if (ph === 'diurnal') ids.push('Sun', 'Moon');
    else if (ph === 'free') ids.push('Sun', ...(this.horizon ? (['Moon'] as BodyId[]) : []), ...PLANETS);
    for (const id of ids) {
      const b = snap.bodies[id];
      const retro = !this.horizon && b.lonRate < 0;
      this.trails.add(id, this.toFrame(b.dirEq), minSep, retro, jump);
    }
    if (ph === 'parallax') {
      this.trails.add('parallax', this.toFrame(snap.parallax.dirEq), minSep / 4, false, jump);
    }
    if (this.horizon && (ph === 'diurnal' || ph === 'free')) {
      for (const s of this.brightStars) this.trails.add(`hip${s.hip}`, this.toFrame(s.v), minSep, false, jump);
    }
  }

  // ---------- 그리기 ----------

  render(): void {
    const st = this.state;
    const ctx = this.ctx;
    const snap = st.snapshot;
    const sky = st.sky;
    if (this.horizon) sky.center[1] = Math.max(-89, Math.min(89, sky.center[1]));
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.placed = [];
    if (this.isSphere) {
      this.renderSphere();
      return;
    }
    const up: Vec3 = [0, 0, 1];
    this.proj.setup(this.centerVec(), up, sky.fov, this.w, this.h);
    this.recordTrails();
    this.hoverTargets = [];

    // 낮 정도 (0 = 밤, 1 = 낮)
    const sunHor = eqToHorVec(snap.bodies.Sun.dirEq, snap.lstDeg, st.location.lat);
    const sunAlt = horVecToAltAz(sunHor).alt;
    const daylight = this.horizon && sky.atmosphere ? Math.max(0, Math.min(1, (sunAlt + 12) / 14)) : 0;

    // 배경
    ctx.fillStyle = skyColor(daylight);
    ctx.fillRect(0, 0, this.w, this.h);

    if (sky.grid) this.drawGrid();
    if (sky.equator) this.drawGreatCircle((t) => sphToVec(t, 0), 'rgba(120,200,255,0.55)', '천구 적도');
    if (sky.eclipticLine) this.drawGreatCircle((t) => eclToEqj(sphToVec(t, 0)), 'rgba(255,210,90,0.65)', '황도');
    if (sky.equator && this.horizon) this.drawPoles();
    if (sky.meridian && this.horizon) {
      ctx.strokeStyle = 'rgba(255,170,220,0.7)';
      ctx.lineWidth = 1.2;
      this.strokePath(Array.from({ length: 181 }, (_, i) => [0, Math.cos(i * DEG), Math.sin(i * DEG)] as Vec3));
    }

    const starAlpha = 1 - daylight * 0.97;
    if (sky.constLines) this.drawConstellationLines(starAlpha);
    this.drawStars(daylight);
    this.drawTrails();
    this.drawBodies(daylight);
    if (st.phenomenon === 'parallax' || st.phenomenon === 'free') this.drawParallaxStar();
    if (sky.constNames) this.drawConstellationNames(starAlpha);
    if (this.horizon) {
      this.drawGround(daylight);
      if (sky.ground) this.hoverTargets = this.hoverTargets.filter(target => target.v[2] >= 0);
    }
    this.drawSelection();
    this.drawMeasure();
    this.drawHover();
  }

  private drawGrid(): void {
    const ctx = this.ctx;
    ctx.strokeStyle = 'rgba(160,190,255,0.18)';
    ctx.lineWidth = 1;
    const toV = (a: number, b: number): Vec3 => (this.horizon ? altAzToHorVec(a, b) : sphToVec(a, b));
    for (let b = -60; b <= 80; b += 20) {
      this.strokePath(Array.from({ length: 181 }, (_, i) => toV(i * 2, b)));
    }
    for (let a = 0; a < 360; a += 30) {
      this.strokePath(Array.from({ length: 91 }, (_, i) => toV(a, -90 + i * 2)));
    }
    // 고도/황위 눈금 글자
    ctx.fillStyle = 'rgba(180,200,255,0.55)';
    ctx.font = '11px sans-serif';
    for (let b = -60; b <= 80; b += 20) {
      const p = this.proj.project(toV(this.state.sky.center[0], b));
      if (p) ctx.fillText(`${b}°`, p.x + 3, p.y - 3);
    }
  }

  /** 프레임 좌표계 벡터 목록을 선으로 (화면 뒤로 넘어가면 끊음) */
  private strokePath(pts: Vec3[]): void {
    const ctx = this.ctx;
    ctx.beginPath();
    let pen = false;
    let prev: { x: number; y: number } | null = null;
    for (const v of pts) {
      const p = this.proj.project(v);
      if (!p || (prev && Math.hypot(p.x - prev.x, p.y - prev.y) > this.w)) {
        pen = false;
        prev = p;
        if (!p) continue;
      }
      if (!pen) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
      pen = true;
      prev = p;
    }
    ctx.stroke();
  }

  private drawGreatCircle(eqAt: (t: number) => Vec3, color: string, label: string): void {
    const ctx = this.ctx;
    const pts = Array.from({ length: 361 }, (_, i) => this.toFrame(eqAt(i)));
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    this.strokePath(pts);
    ctx.setLineDash([]);
    // 화면 안에 있는 한 점에 이름
    for (let i = 0; i < 360; i += 15) {
      const p = this.proj.project(pts[i]);
      if (p && p.x > 40 && p.x < this.w - 80 && p.y > 40 && p.y < this.h - 40) {
        ctx.fillStyle = color;
        ctx.font = '12px sans-serif';
        ctx.fillText(label, p.x + 4, p.y - 6);
        break;
      }
    }
  }

  private drawPoles(): void {
    const ctx = this.ctx;
    for (const [z, name] of [
      [1, '천구 북극'],
      [-1, '천구 남극'],
    ] as const) {
      const p = this.proj.project(this.toFrame([0, 0, z]));
      if (!p) continue;
      ctx.strokeStyle = 'rgba(120,200,255,0.9)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(p.x - 7, p.y);
      ctx.lineTo(p.x + 7, p.y);
      ctx.moveTo(p.x, p.y - 7);
      ctx.lineTo(p.x, p.y + 7);
      ctx.stroke();
      ctx.fillStyle = 'rgba(120,200,255,0.9)';
      ctx.font = '12px sans-serif';
      ctx.fillText(name, p.x + 9, p.y + 14);
    }
  }

  private drawConstellationLines(alpha: number): void {
    if (alpha < 0.05) return;
    const ctx = this.ctx;
    ctx.lineWidth = 1;
    const zodiacOnly = !this.horizon;
    for (const c of CONSTELLATION_LINES) {
      const isZ = ZODIAC.includes(c.id);
      ctx.strokeStyle = isZ && zodiacOnly ? `rgba(160,205,247,${0.68 * alpha})` : `rgba(131,189,219,${0.53 * alpha})`;
      for (const line of c.lines) this.strokePath(line.map((v) => this.toFrame(v)));
    }
  }

  private drawConstellationNames(alpha: number): void {
    if (alpha < 0.05) return;
    const ctx = this.ctx;
    for (const n of CONSTELLATION_NAMES) {
      if (n.rank > 2 && this.state.sky.fov > 90) continue;
      const p = this.proj.project(this.toFrame(n.v));
      if (!p) continue;
      const isZ = ZODIAC.includes(n.id);
      ctx.fillStyle = isZ ? `rgba(202,227,245,${alpha})` : `rgba(165,201,223,${0.94 * alpha})`;
      ctx.font = `${isZ ? 'bold 14' : '13'}px "Noto Serif KR", "AppleMyungjo", Batang, serif`;
      const width = ctx.measureText(n.ko).width;
      const x = p.x - width / 2;
      const y = [0, -17, 17].map((dy) => p.y + dy).find((yy) => this.reserveLabel(x, yy, width));
      if (y !== undefined) {
        ctx.strokeStyle = '#050d19';
        ctx.lineWidth = 3;
        ctx.strokeText(n.ko, x, y);
        ctx.fillText(n.ko, x, y);
      }
    }
  }

  // 별과 행성 이름을 먼저 표시한다. 별자리 이름은 가까운 빈자리에만 놓는다.
  private reserveLabel(x: number, y: number, w: number) {
    if (x < 5 || x + w > this.w - 5 || y < 15 || y > this.h - 5) return false;
    const b = { x: x - 3, y: y - 13, w: w + 6, h: 17 };
    if (this.placed.some((q) => b.x < q.x + q.w && q.x < b.x + b.w && b.y < q.y + q.h && q.y < b.y + b.h)) return false;
    this.placed.push(b);
    return true;
  }

  private drawStars(daylight: number): void {
    const ctx = this.ctx;
    const magLimit = 6 - daylight * 7.5;
    const skipHip = this.state.phenomenon === 'parallax' || this.state.phenomenon === 'free' ? this.state.snapshot.parallax.def.hip : -1;
    const zoomBoost = Math.max(0, Math.log2(60 / this.state.sky.fov)) * 0.35;
    for (const s of STARS) {
      if (s.mag > magLimit + zoomBoost || s.hip === skipHip) continue;
      const v = this.toFrame(s.v);
      const p = this.proj.project(v);
      if (!p || p.x < -5 || p.y < -5 || p.x > this.w + 5 || p.y > this.h + 5) continue;
      const r = Math.max(0.6, 3.6 - 0.55 * s.mag + zoomBoost * 0.5);
      const a = Math.max(0.15, Math.min(1, (magLimit + zoomBoost - s.mag) / 2));
      ctx.globalAlpha = a;
      ctx.fillStyle = bvToColor(s.bv);
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
      if (s.mag < 3) this.hoverTargets.push({ x: p.x, y: p.y, label: s.name ?? `별 (${s.mag.toFixed(1)}등급)`, v, sel: { kind: 'star', hip: s.hip } });
      const selected = this.state.selection?.kind === 'star' && this.state.selection.hip === s.hip;
      if (s.name && this.state.sky.starNames && a > 0.3 && !selected) {
        ctx.fillStyle = 'rgba(255,255,255,0.8)';
        ctx.font = '12px sans-serif';
        const width = ctx.measureText(s.name).width;
        for (const x of [p.x + r + 4, p.x - r - width - 4]) {
          if (!this.reserveLabel(x, p.y + 4, width)) continue;
          ctx.fillText(s.name, x, p.y + 4);
          break;
        }
      }
    }
    ctx.globalAlpha = 1;
  }

  private drawTrails(): void {
    const ctx = this.ctx;
    ctx.lineWidth = 2;
    for (const [id, tr] of this.trails.entries()) {
      const base = id.startsWith('hip') ? 'rgba(200,220,255,0.6)' : id === 'parallax' ? '#ff9de2' : BODY_INFO[id as BodyId].color;
      let prev: { x: number; y: number } | null = null;
      for (let i = 0; i < tr.pts.length; i++) {
        const p = this.proj.project(tr.pts[i]);
        if (p && prev && !tr.breaks[i] && Math.hypot(p.x - prev.x, p.y - prev.y) < this.w / 2) {
          ctx.strokeStyle = tr.retro[i] ? RETRO_COLOR : base;
          ctx.beginPath();
          ctx.moveTo(prev.x, prev.y);
          ctx.lineTo(p.x, p.y);
          ctx.stroke();
        }
        prev = p;
      }
    }
  }

  private drawBodies(daylight: number): void {
    const ctx = this.ctx;
    const snap = this.state.snapshot;
    const pxPerDeg = this.proj.scale * DEG;
    const order: BodyId[] = ['Saturn', 'Jupiter', 'Mars', 'Mercury', 'Venus', 'Moon', 'Sun'];
    for (const id of order) {
      const b = snap.bodies[id];
      const v = this.toFrame(b.dirEq);
      const p = this.proj.project(v);
      if (!p) continue;
      const info = BODY_INFO[id];
      let r: number;
      if (id === 'Sun') {
        r = Math.max(7, 0.267 * pxPerDeg);
        const g = ctx.createRadialGradient(p.x, p.y, r * 0.5, p.x, p.y, r * 4);
        g.addColorStop(0, 'rgba(255,230,120,0.7)');
        g.addColorStop(1, 'rgba(255,230,120,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fff3b0';
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fill();
      } else if (id === 'Moon') {
        r = Math.max(6, 0.259 * pxPerDeg);
        const sunP = this.proj.project(this.toFrame(unit(add(b.dirEq, scale(snap.bodies.Sun.dirEq, 0.02)))));
        const ang = sunP ? Math.atan2(sunP.y - p.y, sunP.x - p.x) : 0;
        drawMoon(ctx, p.x, p.y, r, snap.moonPhaseDeg, ang);
      } else {
        r = id === 'Venus' || id === 'Jupiter' ? 4 : 3.2;
        ctx.fillStyle = info.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      const label = info.ko + (!this.horizon && id !== 'Sun' && id !== 'Moon' && b.lonRate < 0 ? ' (역행 중)' : '');
      ctx.fillStyle = daylight > 0.6 ? '#10203a' : info.color;
      if (this.onCanvas(p) && !(this.state.selection?.kind === 'body' && this.state.selection.id === id)) {
        const pos = this.placeTag(p.x + r + 4, p.y - r - 2, label, true);
        ctx.fillText(label, pos.x, pos.y);
      }
      this.hoverTargets.push({ x: p.x, y: p.y, label: info.ko, v, sel: { kind: 'body', id } });
    }
  }

  private drawParallaxStar(): void {
    const ctx = this.ctx;
    const par = this.state.snapshot.parallax;
    const v = this.toFrame(par.dirEq);
    const p = this.proj.project(v);
    const isPh = this.state.phenomenon === 'parallax';
    if (isPh) {
      // 태양에서 본 기준 위치
      const b = this.proj.project(this.toFrame(par.baseDirEq));
      if (b) {
        ctx.strokeStyle = 'rgba(255,157,226,0.6)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(b.x - 5, b.y - 5);
        ctx.lineTo(b.x + 5, b.y + 5);
        ctx.moveTo(b.x + 5, b.y - 5);
        ctx.lineTo(b.x - 5, b.y + 5);
        ctx.stroke();
        if (this.state.sky.fov < 40 && this.onCanvas(b)) {
          ctx.font = 'bold 12px sans-serif';
          const label = '태양에서 본 위치';
          const pos = this.placeTag(b.x - 6 - ctx.measureText(label).width, b.y + 24, label);
          ctx.fillStyle = 'rgba(255,157,226,0.85)';
          ctx.fillText(label, pos.x, pos.y);
        }
      }
    }
    if (!p) return;
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3.2, 0, Math.PI * 2);
    ctx.fill();
    if (isPh && this.onCanvas(p)) {
      ctx.strokeStyle = '#ff9de2';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#ff9de2';
      const pos = this.placeTag(p.x + 11, p.y - 12, par.def.name);
      ctx.fillText(par.def.name, pos.x, pos.y);
    }
    this.hoverTargets.push({ x: p.x, y: p.y, label: par.def.name, v });
  }

  private drawGround(daylight: number): void {
    const ctx = this.ctx;
    const sky = this.state.sky;
    const [caz] = sky.center;
    const a = this.proj.project(altAzToHorVec(caz, 0));
    const b = this.proj.project(altAzToHorVec(caz + 90, 0));
    const c = this.proj.project(altAzToHorVec(caz - 90, 0));
    const nadir = this.proj.project([0, 0, -1]);
    const groundColor = sky.ground ? `rgb(${15 + daylight * 40},${43 + daylight * 54},${49 + daylight * 26})` : 'rgba(30,80,40,0.25)';
    if (a && b && c) {
      const circ = circleFrom3(a, b, c);
      ctx.fillStyle = groundColor;
      ctx.beginPath();
      if (!circ || circ.r > 1e5) {
        // 지평선이 거의 직선: 반평면
        const dx = c.x - b.x;
        const dy = c.y - b.y;
        const len = Math.hypot(dx, dy) || 1;
        const ux = dx / len;
        const uy = dy / len;
        let nx = -uy;
        let ny = ux;
        const ref = nadir ?? { x: a.x, y: a.y + 10 };
        if ((ref.x - a.x) * nx + (ref.y - a.y) * ny < 0) {
          nx = -nx;
          ny = -ny;
        }
        const L = 1e4;
        ctx.moveTo(a.x - ux * L, a.y - uy * L);
        ctx.lineTo(a.x + ux * L, a.y + uy * L);
        ctx.lineTo(a.x + ux * L + nx * L, a.y + uy * L + ny * L);
        ctx.lineTo(a.x - ux * L + nx * L, a.y - uy * L + ny * L);
        ctx.closePath();
        ctx.fill();
      } else {
        const inside = nadir ? Math.hypot(nadir.x - circ.x, nadir.y - circ.y) < circ.r : false;
        if (inside) {
          ctx.arc(circ.x, circ.y, circ.r, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.rect(-10, -10, this.w + 20, this.h + 20);
          ctx.arc(circ.x, circ.y, circ.r, 0, Math.PI * 2, true);
          ctx.fill('evenodd');
        }
      }
    }
    // 지평선
    ctx.strokeStyle = 'rgba(128,207,186,0.85)';
    ctx.lineWidth = 1.5;
    this.strokePath(Array.from({ length: 361 }, (_, i) => altAzToHorVec(i, 0)));
    // 지평선을 따라 방위각을 5°마다 눈금으로 표시한다.
    ctx.beginPath();
    for (let az = 0; az < 360; az += 5) {
      const p = this.proj.project(altAzToHorVec(az, 0));
      const q = this.proj.project(altAzToHorVec(az, -1));
      if (!p || !q) continue;
      const scale = (az % 15 ? 3 : 6) / Math.max(0.1, Math.hypot(p.x - q.x, p.y - q.y));
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x + scale * (q.x - p.x), p.y + scale * (q.y - p.y));
    }
    ctx.lineWidth = 1;
    ctx.stroke();
    // 방위
    ctx.textAlign = 'center';
    ctx.font = '12px Consolas, monospace';
    ctx.fillStyle = '#a0ccc8';
    if (this.w / sky.fov > 3) {
      for (let az = 0; az < 360; az += 15) {
        if (az % 45 === 0) continue;
        const p = this.proj.project(altAzToHorVec(az, 0));
        if (p && p.x > 18 && p.x < this.w - 18 && p.y > 0 && p.y < this.h - 25) ctx.fillText(az + '°', p.x, p.y + 21);
      }
    }
    for (const [az, name] of CARDINALS) {
      const p = this.proj.project(altAzToHorVec(az, 0));
      if (!p) continue;
      const main = az % 90 === 0;
      ctx.fillStyle = main ? '#ffe082' : 'rgba(255,224,130,0.7)';
      ctx.font = main ? 'bold 16px sans-serif' : '12px sans-serif';
      const margin = ctx.measureText(name).width / 2 + 3;
      if (p.x < margin || p.x > this.w - margin || p.y < 0 || p.y >= this.h) continue;
      const y = p.y + (main ? 22 : 18);
      const baseline = y <= this.h - 4 ? y : p.y - 8;
      ctx.strokeStyle = '#0b222d';
      ctx.lineWidth = 3;
      ctx.strokeText(name, p.x, baseline);
      ctx.fillText(name, p.x, baseline);
    }
    ctx.textAlign = 'left';
  }

  /** 천구 모형 그리기 */
  private renderSphere(): void {
    const st = this.state;
    const sph = this.sphere;
    const targets = sph.render(this.w, this.h);
    this.hoverTargets = targets.map((t) => ({ x: t.x, y: t.y, label: t.label, v: t.hor, sel: t.sel }));

    const mission = this.mission;
    // [미션] 기준선 이름표가 먼저 자리를 잡는다
    if (mission) drawMissionLabels(sph, mission, (p) => this.onCanvas(p), (x, y, t, c, big) => this.tag(x, y, t, c, big));
    if (mission) drawCurveLabels(sph, mission, (p) => this.onCanvas(p), (x, y, t, c) => this.tag(x, y, t, c));
    // [미션] 가상 별은 AppState에 없으므로 미션이 준 벡터로 좌표 호를 그린다
    const sel = mission?.virtual ?? selectionInfo(st);
    // [미션] 미션 별은 별칭('별 A')으로, 미션 중 호 이름표는 패널과 같은 소수 한 자리로
    const alias = mission && st.selection?.kind === 'star' ? mission.names[st.selection.hip] : undefined;
    const info = sel && (alias ? { ...sel, name: alias } : sel);
    const dg = mission ? 1 : 0;
    if (info) {
      const arcs = coordArcs(info.v, st.snapshot.lstDeg, st.location.lat);
      const mode = st.sky.coordArcs;
      const star = sph.project(arcs.hor);
      // 천체 이름 자리를 먼저 잡아 두고, 호 이름표가 비켜 가게 함
      // (확대해서 천체가 그림 밖으로 나가면 이름표를 붙이지 않음)
      const namePos = this.onCanvas(star) ? this.placeTag(star.x + 12, star.y - 12, info.name, true) : null;
      sph.radius(arcs.hor, ARC_COLORS.sel);
      const lbl = (pts: Vec3[], text: string, color: string) => {
        if (pts.length < 2) return;
        // 호 바깥쪽에 붙이되, 그림 밖이면 호 위에, 그것도 밖이면 붙이지 않음
        const mid = pts[pts.length >> 1];
        const p = [sph.project(mid, 1.13), sph.project(mid)].find((q) => this.onCanvas(q));
        if (p) this.tag(p.x, p.y, text, color);
      };
      if (mode === 'altaz' || mode === 'both') {
        sph.stroke(arcs.azArc, ARC_COLORS.az, 3.2, 0.55);
        sph.stroke(arcs.altArc, ARC_COLORS.alt, 3.2, 0.55);
        lbl(arcs.azArc, `방위각 ${Number.isNaN(arcs.az) ? '—' : fmtAz(arcs.az, dg)}`, ARC_COLORS.az);
        lbl(arcs.altArc, `고도 ${arcs.alt.toFixed(dg)}°`, ARC_COLORS.alt);
      }
      if (mode === 'radec' || mode === 'both') {
        // 천체를 지나는 시간권(천구 북극-천체-천구 남극)
        const ra = Number.isNaN(arcs.ra) ? 0 : arcs.ra;
        sph.stroke(Array.from({ length: 61 }, (_, i) => this.toFrame(sphToVec(ra, -90 + i * 3))), 'rgba(102,217,232,0.45)', 1, 0.3);
        sph.stroke(arcs.raArc, ARC_COLORS.ra, 3.2, 0.55);
        sph.stroke(arcs.decArc, ARC_COLORS.dec, 3.2, 0.55);
        lbl(arcs.raArc, `적경 ${fmtRA(arcs.ra)}`, ARC_COLORS.ra);
        lbl(arcs.decArc, `적위 ${fmtSigned(arcs.dec, dg)}`, ARC_COLORS.dec);
      }
      if (namePos) {
        this.ring(star.x, star.y);
        this.paintTag(namePos, info.name, ARC_COLORS.sel, true);
      }
    }

    // [미션] 예측 표시·시험 별·안내 고리
    if (mission) drawMissionOver(sph, this.ctx, mission, (p) => this.onCanvas(p), (x, y, t, c, big) => this.tag(x, y, t, c, big), performance.now());

    // 좌표와 선택한 천체에 먼저 공간을 할당하고 남은 자리에 이름을 넣는다.
    sph.drawNames();
    this.drawHover();
  }

  /** 고른 천체 표시와 관찰자 하늘의 좌표 호 */
  private drawSelection(): void {
    const st = this.state;
    const info = selectionInfo(st);
    if (!info) return;
    const ctx = this.ctx;
    const projected = this.proj.project(this.toFrame(info.v));
    // 그림 밖에 있는 천체에는 이름표를 붙이지 않음
    // (가장자리로 밀린 이름표를 옆의 다른 별 이름으로 착각하지 않게)
    const p = this.onCanvas(projected) ? projected : null;
    const namePos = p ? this.placeTag(p.x + 12, p.y - 12, info.name, true) : null;
    if (this.horizon) {
      const arcs = coordArcs(info.v, st.snapshot.lstDeg, st.location.lat);
      const mode = st.sky.coordArcs;
      const draw = (pts: Vec3[], color: string, text: string) => {
        if (pts.length < 2) return;
        ctx.strokeStyle = color;
        ctx.lineWidth = 3;
        this.strokePath(pts);
        const m = this.proj.project(pts[pts.length >> 1]);
        if (this.onCanvas(m)) this.tag(m.x + 6, m.y - 6, text, color);
      };
      if (mode === 'altaz' || mode === 'both') {
        draw(arcs.azArc, ARC_COLORS.az, `방위각 ${Number.isNaN(arcs.az) ? '—' : fmtAz(arcs.az)}`);
        draw(arcs.altArc, ARC_COLORS.alt, `고도 ${arcs.alt.toFixed(0)}°`);
      }
      if (mode === 'radec' || mode === 'both') {
        draw(arcs.raArc, ARC_COLORS.ra, `적경 ${fmtRA(arcs.ra)}`);
        draw(arcs.decArc, ARC_COLORS.dec, `적위 ${fmtSigned(arcs.dec, 0)}`);
        const ve = this.proj.project(this.toFrame([1, 0, 0]));
        if (this.onCanvas(ve)) this.tag(ve.x + 6, ve.y + 16, '춘분점', '#ffd43b');
      }
    }
    if (!p || !namePos) return;
    this.ring(p.x, p.y);
    this.paintTag(namePos, info.name, ARC_COLORS.sel, true);
  }

  /** 점이 그림 안에 있는지. 밖에 있는 점에 이름표를 붙이면 가장자리로 밀려 엉뚱한 곳에 붙는다 */
  private onCanvas<T extends { x: number; y: number }>(p: T | null | undefined): p is T {
    return !!p && p.x > 0 && p.x < this.w && p.y > 0 && p.y < this.h;
  }

  private ring(x: number, y: number): void {
    const ctx = this.ctx;
    ctx.strokeStyle = ARC_COLORS.sel;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, 9, 0, Math.PI * 2);
    ctx.stroke();
  }

  /** 글자 상자 자리를 잡음. 먼저 놓인 글자와 겹치면 아래로 비켜 놓는다 */
  private placeTag(x: number, y: number, text: string, big = false): { x: number; y: number } {
    const ctx = this.ctx;
    ctx.font = `bold ${big ? 13 : 12}px sans-serif`;
    const tw = ctx.measureText(text).width;
    // 화면 밖으로 나가지 않게
    x = Math.max(6, Math.min(x, this.w - tw - 8));
    y = Math.max(16, Math.min(y, this.h - 6));
    const box = (yy: number) => ({ x: x - 4, y: yy - 13, w: tw + 8, h: 18 });
    const hit = (b: { x: number; y: number; w: number; h: number }) =>
      this.placed.some((q) => b.x < q.x + q.w && q.x < b.x + b.w && b.y < q.y + q.h && q.y < b.y + b.h);
    const fit = [0, 20, -20, 40, -40, 60, -60].map((dy) => y + dy)
      .find((yy) => yy >= 16 && yy < this.h - 5 && !hit(box(yy)));
    if (fit !== undefined) y = fit;
    this.placed.push(box(y));
    return { x, y };
  }

  /** 반투명 바탕 위 글자 그리기 */
  private paintTag(pos: { x: number; y: number }, text: string, color: string, big = false): void {
    const ctx = this.ctx;
    ctx.font = `bold ${big ? 13 : 12}px sans-serif`;
    const tw = ctx.measureText(text).width;
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(pos.x - 4, pos.y - 13, tw + 8, 18);
    ctx.fillStyle = color;
    ctx.fillText(text, pos.x, pos.y);
  }

  private tag(x: number, y: number, text: string, color: string, big = false): void {
    this.paintTag(this.placeTag(x, y, text, big), text, color, big);
  }

  private drawMeasure(): void {
    if (!this.state.sky.measure || this.measurePts.length === 0) return;
    const ctx = this.ctx;
    const pts = this.measurePts;
    ctx.fillStyle = '#7CFFB2';
    for (const v of pts) {
      const p = this.proj.project(v);
      if (!p) continue;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
      ctx.fill();
    }
    let end = pts[1];
    if (!end && this.mouse) end = this.proj.unproject(this.mouse.x, this.mouse.y);
    if (!end) return;
    const a = pts[0];
    const ang = angleBetween(a, end);
    // 대원 호
    const n = 60;
    const arc: Vec3[] = [];
    const axis = unit(cross(a, end));
    const perp = cross(axis, a);
    for (let i = 0; i <= n; i++) {
      const t = (ang * DEG * i) / n;
      arc.push(add(scale(a, Math.cos(t)), scale(perp, Math.sin(t))));
    }
    ctx.strokeStyle = '#7CFFB2';
    ctx.lineWidth = 2;
    ctx.setLineDash(pts[1] ? [] : [5, 4]);
    this.strokePath(arc);
    ctx.setLineDash([]);
    const mid = this.proj.project(arc[n >> 1]);
    if (mid) {
      const text = `${fmtSmallAngle(ang)}  (${fmtAngle(ang, ang < 1)})`;
      ctx.font = 'bold 13px sans-serif';
      const tw = ctx.measureText(text).width;
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      ctx.fillRect(mid.x + 8, mid.y - 18, tw + 10, 22);
      ctx.fillStyle = '#7CFFB2';
      ctx.fillText(text, mid.x + 13, mid.y - 2);
    }
  }

  /** 마우스 위치 정보 (천구 모형에서는 천체 위에서만) */
  private drawHover(): void {
    const ctx = this.ctx;
    if (!this.mouse || this.drag?.moved) return;
    // [미션] 제출 전에는 마우스 말풍선을 숨기고, 검증 뒤에는 이름만 보인다
    const hover = this.mission?.hover ?? 'full';
    if (hover === 'none') return;
    let label = '';
    let v: Vec3 | null = this.isSphere ? null : this.proj.unproject(this.mouse.x, this.mouse.y);
    let near = 10;
    for (const t of this.hoverTargets) {
      const d = Math.hypot(t.x - this.mouse.x, t.y - this.mouse.y);
      if (d < near) {
        near = d;
        label = t.label;
        v = t.v;
      }
    }
    if (!v) return;
    if (hover === 'name' && !label) return;
    const text = hover === 'name' ? label : `${label ? `${label} · ` : ''}${this.coordText(v)}`;
    ctx.font = '12px sans-serif';
    const tw = ctx.measureText(text).width;
    const x = Math.max(8, Math.min(this.mouse.x + 14, this.w - tw - 14));
    const y = Math.max(this.mouse.y - 10, 22);
    ctx.fillStyle = 'rgba(0,0,0,0.7)';
    ctx.fillRect(x - 5, y - 15, tw + 10, 21);
    ctx.fillStyle = '#fff';
    ctx.fillText(text, x, y, this.w - 16);
  }

  /** 화면 중심을 어떤 J2000 적도 방향으로 맞춤 */
  lookAt(vEq: Vec3): void {
    const v = this.toFrame(vEq);
    const [a, b] = this.frameCoords(v);
    this.state.sky.center = [a, b];
  }
}

function skyColor(day: number): string {
  // 밤 → 박명 → 낮
  const night = [6, 18, 31];
  const dusk = [40, 52, 100];
  const noon = [86, 150, 220];
  const mix = (p: number[], q: number[], f: number) => p.map((x, i) => Math.round(x + (q[i] - x) * f));
  const c = day < 0.5 ? mix(night, dusk, day * 2) : mix(dusk, noon, (day - 0.5) * 2);
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

function circleFrom3(a: { x: number; y: number }, b: { x: number; y: number }, c: { x: number; y: number }) {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-9) return null;
  const a2 = a.x * a.x + a.y * a.y;
  const b2 = b.x * b.x + b.y * b.y;
  const c2 = c.x * c.x + c.y * c.y;
  const x = (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d;
  const y = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d;
  return { x, y, r: Math.hypot(a.x - x, a.y - y) };
}

/** 위상을 반영한 달. phaseDeg: 0 = 삭, 180 = 망. ang: 태양 쪽 화면 방향 */
function drawMoon(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, phaseDeg: number, ang: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  ctx.fillStyle = '#2b2b30';
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
  const k = Math.cos(phaseDeg * DEG); // 1 = 삭, -1 = 망
  ctx.fillStyle = '#f2f0e6';
  ctx.beginPath();
  ctx.arc(0, 0, r, -Math.PI / 2, Math.PI / 2);
  if (k < 0) ctx.ellipse(0, 0, r * -k, r, 0, Math.PI / 2, (3 * Math.PI) / 2, false);
  else ctx.ellipse(0, 0, r * k, r, 0, Math.PI / 2, -Math.PI / 2, true);
  ctx.fill();
  ctx.restore();
}

