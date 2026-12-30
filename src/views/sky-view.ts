// 지상 관찰자 시점: 관찰자가 올려다본 하늘 (2D 캔버스, 평사도법)
import {
  bvToColor,
  CONSTELLATION_LINES,
  CONSTELLATION_NAMES,
  STARS,
  ZODIAC,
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
import { FrameScale } from './frame-scale';
import { INK, MUTED, PAPER, PAPER_BG, fade, haloText, mapFont } from './palette';
import { Projector } from './projector';
import { BY_BRIGHTNESS, SphereRenderer, bodyDot, type ScreenPt } from './sphere-renderer';
import { MARK_R, drawMark, drawMissionOver, markColor, nameMissionLines, type SphereMissionView } from './mission-overlay';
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

/** 좌표 호 색 (천구 모형과 관찰자 하늘에서 같은 색) */
/** 평면 하늘 지도에 찍는 별의 반지름 (px). 확대하면(boost) 조금 커진다. 범례의 밝기 눈금도 이 값을 쓴다 */
export const mapDot = (mag: number, boost = 0) => Math.max(0.6, 3.6 - 0.55 * mag + boost * 0.5);

/** 이 등급까지의 별은 글자가 비켜 가고, 더 어두운 별은 글자에 자리를 내준다 */
const NAMEABLE = 2.5;

/** 태양·달·행성을 그리는 차례 (뒤의 것이 위에 놓인다) */
const BODY_ORDER: BodyId[] = ['Saturn', 'Jupiter', 'Mars', 'Mercury', 'Venus', 'Moon', 'Sun'];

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
  private frameScale = new FrameScale();
  private trails = new TrailSet();
  private hoverTargets: HoverTarget[] = [];
  private mouse: { x: number; y: number } | null = null;
  private drag: { x: number; y: number; moved: boolean } | null = null;
  private measurePts: Vec3[] = [];
  /** 이번 프레임에 놓은 강조 글자 상자 (겹치지 않게 비켜 놓기) */
  private placed: { x: number; y: number; w: number; h: number; line?: boolean }[] = [];
  /** 이번 프레임에 자리를 잡은 글자. 어두운 별은 이 안에 찍지 않는다 */
  private texts: { x: number; y: number; w: number; h: number }[] = [];
  /** 별, 천구 적도, 황도의 이름. 별과 행성을 다 그린 뒤에 얹는다 (글자 위에 다른 별이 찍히지 않게) */
  private lineNames: { x: number; y: number; text: string; color: string }[] = [];
  /** 자리를 잡은 이름표. 선을 다 그린 뒤에 얹는다 */
  private tags: { pos: { x: number; y: number }; text: string; color: string; big: boolean }[] = [];
  private lastTrailTime = NaN;
  /** 이번 프레임의 하늘색. 별 둘레에 쓴다. 글자 둘레는 낮에도 또렷하게 종이색으로 한다 */
  private sky: string = PAPER.bg;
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
    // 캔버스 글자는 캔버스 요소의 자간을 물려받는다
    this.canvas.style.letterSpacing = '0';
    container.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
    this.sphere = new SphereRenderer(state, this.ctx, (x, y, width) => this.reserveLabel(x, y, width), (mag, x, y) => this.hidden(mag, x, y));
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
    this.texts = [];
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
    this.sky = skyColor(daylight);
    ctx.fillStyle = this.sky;
    ctx.fillRect(0, 0, this.w, this.h);
    this.frameScale.update(this.proj, this.w, this.h, (v) => this.frameCoords(v), this.horizon, sky.ground);
    this.frameScale.place(ctx, (x, y, width) => this.reserveLabel(x, y, width));
    this.reserveDiscs(daylight);
    const drawChosen = this.planSelection();
    this.frameScale.placeInner(ctx, (x, y, width) => this.reserveLabel(x, y, width));
    this.frameScale.drawLines(ctx, sky.grid);

    if (sky.equator) this.drawGreatCircle((t) => sphToVec(t, 0), PAPER.equator, '천구 적도');
    if (sky.eclipticLine) this.drawGreatCircle((t) => eclToEqj(sphToVec(t, 0)), PAPER.ecliptic, '황도');
    if (sky.equator && this.horizon) this.drawPoles();
    if (sky.meridian && this.horizon) {
      ctx.strokeStyle = PAPER.meridian;
      ctx.lineWidth = 1.2;
      this.strokePath(Array.from({ length: 181 }, (_, i) => [0, Math.cos(i * DEG), Math.sin(i * DEG)] as Vec3));
    }

    // 별자리 선은 별과 함께 사라진다 (박명에 별 없이 선만 남지 않게)
    const starAlpha = Math.max(0, 1 - daylight * 2.2);
    if (sky.constLines) this.drawConstellationLines(starAlpha);
    // 지나간 길은 별과 별 이름 아래에 깔린다
    this.drawTrails();
    this.drawStars(daylight);
    this.drawBodies();
    if (st.phenomenon === 'parallax' || st.phenomenon === 'free') this.drawParallaxStar(daylight);
    if (sky.constNames) this.drawConstellationNames(starAlpha);
    if (this.lineNames.length) {
      ctx.font = mapFont(12);
      for (const n of this.lineNames) {
        ctx.fillStyle = n.color;
        haloText(ctx, n.text, n.x, n.y, PAPER_BG);
      }
      this.lineNames = [];
    }
    if (this.horizon) {
      this.drawGround();
      if (sky.ground) this.hoverTargets = this.hoverTargets.filter(target => target.v[2] >= 0);
    }
    drawChosen();
    this.frameScale.draw(ctx, PAPER_BG);
    this.drawMeasure();
    this.drawHover();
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
    ctx.lineWidth = 1.2;
    this.strokePath(pts);
    this.nameCurve(pts, label, color);
  }

  /** 선의 이름을 되도록 왼쪽 끝에 붙인다. 세로줄과 만나는 자리라서 하늘이 돌아도 이름은 가만히 있다 */
  private nameCurve(pts: Vec3[], label: string, color: string): void {
    const ctx = this.ctx;
    ctx.font = mapFont(12);
    const width = ctx.measureText(label).width;
    const sp = pts.map((v) => this.proj.project(v));
    for (const x of [48, this.w * 0.3, this.w * 0.5, this.w * 0.7, this.w - 48 - width]) {
      for (let i = 1; i < sp.length; i++) {
        const [a, b] = [sp[i - 1], sp[i]];
        if (!a || !b || (a.x - x) * (b.x - x) > 0 || a.x === b.x || Math.abs(a.x - b.x) > this.w / 2) continue;
        // 땅에 가려지는 자리는 건너뛴다
        if (this.horizon && this.state.sky.ground && pts[i][2] < 0.05) continue;
        const y = a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x) - 8;
        if (y < 40 || y > this.h - 30 || !this.reserveLabel(x, y, width)) continue;
        this.lineNames.push({ x, y, text: label, color });
        return;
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
      ctx.strokeStyle = PAPER.equator;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(p.x - 7, p.y);
      ctx.lineTo(p.x + 7, p.y);
      ctx.moveTo(p.x, p.y - 7);
      ctx.lineTo(p.x, p.y + 7);
      ctx.stroke();
      ctx.font = mapFont(12);
      const w = ctx.measureText(name).width;
      const spot = [[p.x + 11, p.y + 19], [p.x + 11, p.y - 9], [p.x - 11 - w, p.y + 19], [p.x - 11 - w, p.y - 9]].find(([x, y]) => this.reserveLabel(x, y, w));
      if (spot && !this.underground(this.toFrame([0, 0, z]))) this.lineNames.push({ x: spot[0], y: spot[1], text: name, color: PAPER.equator });
    }
  }

  private drawConstellationLines(alpha: number): void {
    if (alpha < 0.05) return;
    const ctx = this.ctx;
    ctx.lineWidth = 1;
    for (const c of CONSTELLATION_LINES) {
      // 별 배경 고정(황도를 보는 화면)에서는 황도 12궁을 도드라지게 한다
      const { ink, plain, zodiac } = PAPER.constLine;
      ctx.strokeStyle = fade(ink, (ZODIAC.includes(c.id) && !this.horizon ? zodiac : plain) * alpha);
      for (const line of c.lines) this.strokePath(line.map((v) => this.toFrame(v)));
    }
  }

  private drawConstellationNames(alpha: number): void {
    // 읽을 수 없을 만큼 옅은 글자를 찍지 않는다. 박명에 별이 보일 만하면 이름도 또렷하게
    if (alpha < 0.45) return;
    const ctx = this.ctx;
    for (const n of CONSTELLATION_NAMES) {
      if (n.rank > 2 && this.state.sky.fov > 90) continue;
      const p = this.proj.project(this.toFrame(n.v));
      if (!p) continue;
      const isZ = ZODIAC.includes(n.id) && !this.horizon;
      ctx.fillStyle = isZ ? INK : fade(MUTED, 0.94);
      ctx.font = mapFont(isZ ? 14 : 13, isZ);
      const width = ctx.measureText(n.ko).width;
      const x = p.x - width / 2;
      const y = [0, -17, 17].map((dy) => p.y + dy).find((yy) => !this.buried(x, yy, width) && this.reserveLabel(x, yy, width));
      if (y !== undefined) haloText(ctx, n.ko, x, y, PAPER_BG);
    }
  }

  // 별과 행성 이름을 먼저 표시한다. 별자리 이름은 가까운 빈자리에만 놓는다.
  private reserveLabel(x: number, y: number, w: number) {
    if (x < 5 || x + w > this.w - 5 || y < 15 || y > this.h - 5) return false;
    const b = { x: x - 3, y: y - 13, w: w + 6, h: 17 };
    if (this.placed.some((q) => b.x < q.x + q.w && q.x < b.x + b.w && b.y < q.y + q.h && q.y < b.y + b.h)) return false;
    this.placed.push(b);
    this.texts.push(b);
    return true;
  }

  /** 글자에 가리는 어두운 별인지. 반쯤 가린 점이 글자 끝에 남으면 쉼표나 분(′) 기호로 읽히므로 아예 찍지 않는다 */
  private hidden(mag: number, x: number, y: number): boolean {
    return mag > NAMEABLE && this.texts.some((q) => x > q.x - 1 && x < q.x + q.w + 1 && y > q.y - 1 && y < q.y + q.h + 1);
  }

  /** 땅에 가려 잘릴 자리인지. 이름이 반쯤 묻히느니 붙이지 않는다 */
  private buried(x: number, y: number, width: number): boolean {
    if (!this.horizon || !this.state.sky.ground) return false;
    return [x, x + width].some((px) => this.proj.unproject(px, y + 4)[2] < 0);
  }

  /** 별 하나의 [반지름, 진하기]. 낮이거나 어두워서 보이지 않으면 반지름 0 */
  private starDot(mag: number, daylight: number): [number, number] {
    const zoomBoost = Math.max(0, Math.log2(60 / this.state.sky.fov)) * 0.35;
    const magLimit = 6 - daylight * 7.5;
    if (mag > magLimit + zoomBoost) return [0, 0];
    return [mapDot(mag, zoomBoost), Math.max(0.15, Math.min(1, (magLimit + zoomBoost - mag) / 2))];
  }

  /** 밝은 별과 태양·달·행성의 자리를 먼저 잡아, 글자가 그 위에 놓이지 않게 한다 */
  private reserveDiscs(daylight: number): void {
    const st = this.state;
    const disc = (vEq: Vec3, r: number) => {
      const v = this.toFrame(vEq);
      const p = this.proj.project(v);
      if (this.onCanvas(p) && !this.underground(v)) this.placed.push({ x: p.x - r, y: p.y - r, w: 2 * r, h: 2 * r });
    };
    // 넓게 볼 때는 밝은 별만, 확대하면 별이 성기므로 어두운 별까지
    const faintest = st.sky.fov < 40 ? 4.5 : NAMEABLE;
    for (const s of BY_BRIGHTNESS) {
      if (s.mag > faintest) break;
      const [r, a] = this.starDot(s.mag, daylight);
      if (r && a > 0.3) disc(s.v, r + 0.5);
    }
    for (const id of BODY_ORDER) disc(st.snapshot.bodies[id].dirEq, this.bodyRadius(id));
    if (st.phenomenon === 'parallax') {
      disc(st.snapshot.parallax.dirEq, 7);
      disc(st.snapshot.parallax.baseDirEq, 6);
    }
  }

  /** 땅에 가려 보이지 않는 방향인지 */
  private underground(v: Vec3): boolean {
    return this.horizon && this.state.sky.ground && v[2] < 0;
  }

  private drawStars(daylight: number): void {
    const ctx = this.ctx;
    const skipHip = this.state.phenomenon === 'parallax' || this.state.phenomenon === 'free' ? this.state.snapshot.parallax.def.hip : -1;
    for (const s of BY_BRIGHTNESS) {
      const [r, a] = this.starDot(s.mag, daylight);
      if (!r || s.hip === skipHip) continue;
      const v = this.toFrame(s.v);
      const p = this.proj.project(v);
      if (!p || p.x < -5 || p.y < -5 || p.x > this.w + 5 || p.y > this.h + 5) continue;
      if (this.hidden(s.mag, p.x, p.y)) continue;
      if (r > 1.3 && a > 0.5) {
        // 별자리 선이나 옆의 별과 붙지 않게 바탕색을 얇게 두른다
        ctx.globalAlpha = 1;
        ctx.fillStyle = this.sky;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r + (r > 2.2 ? 1.4 : 0.7), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = a;
      ctx.fillStyle = PAPER.starHues ? bvToColor(s.bv) : INK;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
      if (s.mag < 3) this.hoverTargets.push({ x: p.x, y: p.y, label: s.name ?? `별 (${s.mag.toFixed(1)}등급)`, v, sel: { kind: 'star', hip: s.hip } });
      const selected = this.state.selection?.kind === 'star' && this.state.selection.hip === s.hip;
      if (s.name && this.state.sky.starNames && a > 0.45 && !selected) {
        ctx.font = mapFont(12);
        const width = ctx.measureText(s.name).width;
        const [up, down] = [p.y - r - 7, p.y + r + 15];
        // 옆의 밝은 별도 비켜 가므로 위아래와 대각선까지 찾아본다
        const spot = [
          [p.x + r + 4, p.y + 4], [p.x - r - width - 4, p.y + 4], [p.x - width / 2, up], [p.x - width / 2, down],
          [p.x + r, down], [p.x + r, up], [p.x - r - width, down], [p.x - r - width, up],
        ].find(([x, y]) => !this.buried(x, y, width) && this.reserveLabel(x, y, width));
        if (spot) this.lineNames.push({ x: spot[0], y: spot[1], text: s.name, color: INK });
      }
    }
    ctx.globalAlpha = 1;
  }

  private drawTrails(): void {
    const ctx = this.ctx;
    for (const [id, tr] of this.trails.entries()) {
      // 일주운동에서는 달도 별과 함께 도는 천체 가운데 하나이므로 별의 궤적과 똑같이 그린다
      const star = id.startsWith('hip') || (id === 'Moon' && this.state.phenomenon === 'diurnal');
      const base = star ? PAPER.starTrail : id === 'parallax' ? PAPER.parallax : id === 'Sun' ? PAPER.ecliptic : PAPER.prograde;
      ctx.lineWidth = star ? 1.8 : 2.5;
      // 색이 같은 구간은 한 붓으로 긋는다 (반투명한 선의 마디가 진해지지 않게)
      if (!star) this.reservePath(tr.pts.map((v) => this.proj.project(v)));
      let color = '';
      const flush = () => {
        if (color) ctx.stroke();
        color = '';
      };
      let prev: { x: number; y: number } | null = null;
      for (let i = 0; i < tr.pts.length; i++) {
        const p = this.proj.project(tr.pts[i]);
        if (p && prev && !tr.breaks[i] && Math.hypot(p.x - prev.x, p.y - prev.y) < this.w / 2) {
          const c = tr.retro[i] ? PAPER.retro : base;
          if (c !== color) {
            flush();
            color = c;
            ctx.strokeStyle = c;
            ctx.beginPath();
            ctx.moveTo(prev.x, prev.y);
          }
          ctx.lineTo(p.x, p.y);
        } else flush();
        prev = p;
      }
      flush();
    }
  }

  /** 평평한 지도에 그리는 태양·달·행성의 반지름 (px). 태양과 달은 확대하면 실제 크기로 커진다 */
  private bodyRadius(id: BodyId): number {
    const pxPerDeg = this.proj.scale * DEG;
    if (id === 'Sun') return Math.max(7, 0.267 * pxPerDeg);
    if (id === 'Moon') return Math.max(8, 0.259 * pxPerDeg);
    return id === 'Venus' || id === 'Jupiter' ? 4 : 3.2;
  }

  private drawBodies(): void {
    const ctx = this.ctx;
    const snap = this.state.snapshot;
    const names: { x: number; y: number; r: number; label: string }[] = [];
    // 별과 헷갈리지 않게 먹 테두리를 두른다
    const disc = (x: number, y: number, r: number, fill: string) => {
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.2;
      ctx.stroke();
    };
    for (const id of BODY_ORDER) {
      const b = snap.bodies[id];
      const v = this.toFrame(b.dirEq);
      const p = this.proj.project(v);
      if (!p) continue;
      const info = BODY_INFO[id];
      const r = this.bodyRadius(id);
      if (id === 'Moon') {
        const sunP = this.proj.project(this.toFrame(unit(add(b.dirEq, scale(snap.bodies.Sun.dirEq, 0.02)))));
        const ang = sunP ? Math.atan2(sunP.y - p.y, sunP.x - p.x) : 0;
        drawMoon(ctx, p.x, p.y, r, snap.moonPhaseDeg, ang);
      } else disc(p.x, p.y, r, PAPER.body[id].fill);
      const label = info.ko + (!this.horizon && id !== 'Sun' && id !== 'Moon' && b.lonRate < 0 ? ' (역행 중)' : '');
      // 이름이 뒤에 그리는 원판에 덮이지 않게 모두 그린 뒤에 붙인다.
      // 자리는 태양과 달이 먼저 고르고, 땅에 가린 천체에는 이름도 없다
      const chosen = this.state.selection?.kind === 'body' && this.state.selection.id === id;
      if (this.onCanvas(p) && !chosen && !this.underground(v)) names.unshift({ x: p.x, y: p.y, r, label });
      this.hoverTargets.push({ x: p.x, y: p.y, label: info.ko, v, sel: { kind: 'body', id } });
    }
    for (const n of names) {
      // 원판 둘레의 빈자리에 놓되, 다른 천체에 더 가까우면 그 천체의 이름으로 읽히므로 벌점을 준다
      const near = (q: { x: number; y: number; r: number }, x: number, y: number, w: number) => Math.hypot(Math.max(0, Math.abs(q.x - x) - w / 2), Math.max(0, Math.abs(q.y - y) - 9)) - q.r;
      this.note(n.label, INK, false, (w) => [1, 2.2].flatMap((far) => {
        const dx = n.r + 4 + w / 2;
        const dy = (n.r + 9) * far;
        return [[dx, -dy], [dx, dy], [-dx, -dy], [-dx, dy], [0, -dy - 4], [0, dy + 4], [dx + 2, 0], [-dx - 2, 0]].map(([x, y]) => [n.x + x, n.y + y] as [number, number]);
      }), (x, y, w) => {
        const own = near(n, x, y, w);
        return Math.max(0, own - 6) * 4 + (names.some((q) => q !== n && near(q, x, y, w) < own) ? 1000 : 0);
      });
    }
  }

  private drawParallaxStar(daylight: number): void {
    const ctx = this.ctx;
    const par = this.state.snapshot.parallax;
    const v = this.toFrame(par.dirEq);
    const p = this.proj.project(v);
    const isPh = this.state.phenomenon === 'parallax';
    if (isPh) {
      // 태양에서 본 기준 위치
      const b = this.proj.project(this.toFrame(par.baseDirEq));
      if (b) {
        ctx.strokeStyle = PAPER.parallax;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(b.x - 5, b.y - 5);
        ctx.lineTo(b.x + 5, b.y + 5);
        ctx.moveTo(b.x + 5, b.y - 5);
        ctx.lineTo(b.x - 5, b.y + 5);
        ctx.stroke();
        if (this.state.sky.fov < 40 && this.onCanvas(b)) {
          // 별이 그린 길 안에 들어가면 × 바로 곁에, 아니면 길 바깥에
          this.note('태양에서 본 위치', PAPER.parallax, false, (w) => [[b.x, b.y - 16], [b.x, b.y + 16], [b.x + 12 + w / 2, b.y], [b.x - 12 - w / 2, b.y], ...[45, 65, 85, 105].flatMap((dy) => [[b.x, b.y - dy], [b.x, b.y + dy]])] as [number, number][],
            (x, y) => Math.max(0, Math.hypot(x - b.x, y - b.y) - 20));
        }
      }
    }
    if (!p) return;
    // 점의 크기가 밝기를 뜻한다. 이 별이 주인공인 화면이 아니면 다른 별과 같은 규칙으로 그린다
    const [r, alpha] = !isPh ? this.starDot(STARS.find((s) => s.hip === par.def.hip)?.mag ?? 5, daylight) : [3.2, 1];
    if (!r) return;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    if (isPh && this.onCanvas(p)) {
      ctx.strokeStyle = PAPER.parallax;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = PAPER.parallax;
      const pos = this.placeTag(p.x + 11, p.y - 12, par.def.name);
      haloText(ctx, par.def.name, pos.x, pos.y, PAPER_BG);
    }
    this.hoverTargets.push({ x: p.x, y: p.y, label: par.def.name, v });
  }

  private drawGround(): void {
    const ctx = this.ctx;
    const sky = this.state.sky;
    const [caz] = sky.center;
    const a = this.proj.project(altAzToHorVec(caz, 0));
    const b = this.proj.project(altAzToHorVec(caz + 90, 0));
    const c = this.proj.project(altAzToHorVec(caz - 90, 0));
    const nadir = this.proj.project([0, 0, -1]);
    if (a && b && c) {
      const circ = circleFrom3(a, b, c);
      ctx.fillStyle = sky.ground ? PAPER.ground : PAPER.groundOff;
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
    ctx.strokeStyle = PAPER.horizon;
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
    // 방위. 지평선에 걸친 천체의 이름과 값이 먼저다
    const taken = (x: number, y: number, width: number) => this.texts.some((q) => x - width / 2 < q.x + q.w && q.x < x + width / 2 && y - 11 < q.y + q.h && q.y < y + 3);
    ctx.textAlign = 'center';
    ctx.font = mapFont(12);
    ctx.fillStyle = PAPER.horizon;
    if (this.w / sky.fov > 3) {
      for (let az = 0; az < 360; az += 15) {
        if (az % 45 === 0) continue;
        const p = this.proj.project(altAzToHorVec(az, 0));
        if (p && p.x > 18 && p.x < this.w - 18 && p.y > 0 && p.y < this.h - 25 && !taken(p.x, p.y + 21, 26)) haloText(ctx, az + '°', p.x, p.y + 21, PAPER_BG);
      }
    }
    for (const [az, name] of CARDINALS) {
      const p = this.proj.project(altAzToHorVec(az, 0));
      if (!p) continue;
      const main = az % 90 === 0;
      ctx.fillStyle = main ? INK : MUTED;
      ctx.font = mapFont(main ? 16 : 12, main);
      const margin = ctx.measureText(name).width / 2 + 3;
      if (p.x < margin || p.x > this.w - margin || p.y < 0 || p.y >= this.h) continue;
      const y = p.y + (main ? 22 : 18);
      const baseline = y <= this.h - 4 ? y : p.y - 8;
      if (!main && taken(p.x, baseline, margin * 2)) continue;
      ctx.strokeStyle = PAPER.ground;
      ctx.lineWidth = 3;
      ctx.strokeText(name, p.x, baseline);
      ctx.fillText(name, p.x, baseline);
    }
    ctx.textAlign = 'left';
  }

  /** 천구 모형 그리기. 좌표 호와 고른 천체의 이름표가 먼저 자리를 잡고, 나머지 글자는 비켜 놓는다 */
  private renderSphere(): void {
    const st = this.state;
    const sph = this.sphere;
    const mission = this.mission;
    const arc = PAPER.arcs;
    const mode = st.sky.coordArcs;
    const altaz = mode === 'altaz' || mode === 'both';
    const radec = mode === 'radec' || mode === 'both';
    sph.setup(this.w, this.h);
    sph.chosen = [];
    // [미션] 가상 별은 AppState에 없으므로 미션이 준 벡터로 좌표 호를 그린다. 미션 별은 별칭('별 A')으로 부른다
    const picked = mission?.virtual ?? selectionInfo(st);
    const alias = st.selection?.kind === 'star' ? mission?.names[st.selection.hip] : undefined;
    const info = picked && alias ? { ...picked, name: alias } : picked;
    const arcs = info && coordArcs(info.v, st.snapshot.lstDeg, st.location.lat);
    const star = arcs && sph.project(arcs.hor);
    const az = !arcs || Number.isNaN(arcs.az) ? 0 : arcs.az;
    const ra = !arcs || Number.isNaN(arcs.ra) ? 0 : arcs.ra;
    // 호는 고른 천체의 고리에서 끝난다 (별이 선에 덮이지 않게)
    const end = (pts: Vec3[]) => endAtRing(pts, (v) => sph.project(v), star!);
    const lines = !arcs ? [] : [
      ...(altaz ? [{ pts: end(arcs.azArc), color: arc.az }, { pts: end(arcs.altArc), color: arc.alt, double: true }] : []),
      ...(radec ? [{ pts: end(arcs.raArc), color: arc.ra }, { pts: end(arcs.decArc), color: arc.dec, double: true }] : []),
    ];
    // [미션] 문제가 묻는 별은 먹으로 나타낸다. 진분홍은 학생이 놓은 표시와 스스로 고른 별에만 쓴다
    const asked = !!mission && mission.pointer !== 'pick';
    const chosenColor = asked ? INK : arc.sel;
    // [미션] 좌표 값은 패널과 같은 소수 한 자리로
    const digits = mission ? 1 : 0;
    // [미션] 고른 별은 아래에서 따로 그린다
    const marks = (mission?.markers ?? []).filter((mk) => !arcs || dot(mk.hor, arcs.hor) < 1 - 1e-9 || mk.kind !== 'star');
    // 천구 뒤쪽의 흐린 선은 덮여도 된다 (고른 천체가 뒤쪽에 있을 때는 그 호를 피한다)
    this.placed.push({ x: this.w / 2 - 20, y: sph.cy - 5, w: 40, h: 28 }); // 관찰자
    for (const l of lines) this.reservePath(l.pts.map((v) => sph.project(v)).filter((p) => p.front || !star?.front));
    // 이름표가 아주 밝은 별을 덮지 않게
    for (const s of BY_BRIGHTNESS) {
      if (s.mag > 1.3) break;
      const hor = this.toFrame(s.v);
      const p = sph.project(hor);
      if (p.front && hor[2] > 0) this.placed.push({ x: p.x - 4, y: p.y - 4, w: 8, h: 8 });
    }
    // 방위 글자와 이름이 태양·달·행성 위에 놓이지 않게
    for (const id of mission && !mission.bodies ? [] : BODY_ORDER) {
      const p = sph.project(this.toFrame(st.snapshot.bodies[id].dirEq));
      const r = bodyDot(id) + 1.5;
      this.placed.push({ x: p.x - r, y: p.y - r, w: 2 * r, h: 2 * r });
    }
    // 각을 재기 시작하는 점(춘분점, 북점)을 덮지 않게
    for (const v of [...(radec || st.sky.equator ? [this.toFrame([1, 0, 0])] : []), ...(altaz ? [altAzToHorVec(0, 0)] : [])]) {
      const p = sph.project(v);
      this.placed.push({ x: p.x - 5, y: p.y - 5, w: 10, h: 10 });
    }
    for (const mk of marks) this.reserveRing(sph.project(mk.hor), MARK_R);
    sph.nameAnchors();

    if (info && arcs && star) {
      const nameAt = this.onCanvas(star) ? this.noteChosen(info.name, star, 9, chosenColor) : null;
      sph.chosen = nameAt ? [star, nameAt] : [star];
      // 값 이름표: 큰 원(at) 위 deg 자리의 바깥쪽에, 자리가 없으면 안쪽이나 더 먼 곳에
      const paths = lines.map((l) => ({ line: l, pts: l.pts.filter((_, i) => i % 3 === 0).map((v) => sph.project(v)) }));
      const beside = (at: (deg: number) => Vec3, spots: number[], text: string, color: string, double = false) => {
        const cost = arcCost(paths, paths.find(({ line }) => line.color === color && !!line.double === double), nameAt, star.front);
        this.note(text, color, false, (w) => [
          ...[11, 24, 40].flatMap((gap) => spots.flatMap((deg) => {
            const side = sph.outward(at, deg);
            if (!side) return [];
            return [side, { ...side, nx: -side.nx, ny: -side.ny }].map((d) => sph.beside(d, w, gap, 18))
              .map((q) => [q.x, q.y] as [number, number]);
          })),
          ...(double ? underName(nameAt, w) : []),
        ], cost);
      };
      // 기준선을 따라 잰 각은 눈금 숫자(step마다) 사이에 놓는다. 앞쪽을 먼저, 그다음 별에 가까운 쪽
      const along = (at: (deg: number) => Vec3, to: number, step: number, text: string, color: string) => {
        const score = (d: number) => (sph.project(at(d)).front ? 0 : 1000) + Math.abs(d - to * 0.6);
        const every = (first: number, gap: number) => Array.from({ length: Math.max(0, Math.ceil((to - first) / gap)) }, (_, i) => first + i * gap).sort((a, b) => score(a) - score(b));
        // 사이가 모두 막혔으면 호 위의 다른 자리도 찾아본다
        beside(at, [...every(step / 2, step), to / 2, ...every(step / 6, step / 3)], text, color);
      };
      const up = (at: (deg: number) => Vec3, to: number, text: string, color: string) => beside(at, [0.5, 0.35, 0.65, 0.2, 0.8, 0.1].map((f) => f * to), text, color, true);
      const labels: [number, () => void][] = [];
      if (altaz) {
        labels.push([Math.abs(arcs.alt), () => up((d) => altAzToHorVec(az, d), arcs.alt, `고도 ${arcs.alt.toFixed(digits)}°`, arc.alt)]);
        if (az) labels.push([az, () => along((d) => altAzToHorVec(d, 0), az, 30, `방위각 ${fmtAz(arcs.az, digits)}`, arc.az)]);
      }
      if (radec) {
        labels.push([Math.abs(arcs.dec), () => up((d) => this.toFrame(sphToVec(ra, d)), arcs.dec, `적위 ${fmtSigned(arcs.dec, digits)}`, arc.dec)]);
        if (ra) labels.push([ra, () => along((d) => this.toFrame(sphToVec(d, 0)), ra, 45, `적경 ${fmtRA(arcs.ra)}`, arc.ra)]);
      }
      // 짧은 호일수록 옆자리가 적으므로 먼저 놓는다
      for (const [, place] of labels.sort((a, b) => a[0] - b[0])) place();
    }
    for (const mk of marks) {
      const p = sph.project(mk.hor);
      if (mk.label && this.onCanvas(p)) this.noteChosen(mk.label, p, MARK_R, markColor(mk.kind), mk.kind === 'star');
    }
    if (mission) nameMissionLines(sph, mission);

    const targets = sph.render(this.w, this.h);
    this.hoverTargets = targets.map((t) => ({ x: t.x, y: t.y, label: t.label, v: t.hor, sel: t.sel }));
    if (arcs && star) {
      sph.radius(arcs.hor, chosenColor);
      // 천체를 지나는 시간권(천구 북극-천체-천구 남극). 고리 안은 비워 별이 선에 꿰이지 않게 한다
      if (radec) {
        for (const pole of [90, -90]) {
          sph.stroke(end(Array.from({ length: 41 }, (_, i) => this.toFrame(sphToVec(ra, pole + ((arcs.dec - pole) * i) / 40)))), PAPER.hourCircle, 1, 0.3);
        }
      }
      // 기준선을 따라 잰 각은 굵은 한 줄, 기준선에서 위아래로 잰 각은 겹줄
      for (const l of lines) sph.stroke(l.pts, l.color, l.double ? 6 : 3.8, 0.55, true, l.double ? PAPER.shell : undefined);
      if (asked) drawMark(this.ctx, 'star', star);
      else if (this.onCanvas(star)) this.ring(star.x, star.y);
    }
    if (mission) drawMissionOver(sph, this.ctx, mission, marks, performance.now());
    sph.drawNotes();
    sph.drawNames();
    this.drawTags();
    this.drawHover();
  }

  /**
   * 고른 천체 표시와 관찰자 하늘의 좌표 호. 이름표와 호의 자리를 먼저 잡아 별 이름이 비켜 가게 하고,
   * 그리는 함수는 돌려준다 (호는 땅 위에도 보이게 맨 나중에 그린다)
   */
  private planSelection(): () => void {
    const st = this.state;
    const info = selectionInfo(st);
    if (!info) return () => this.drawTags();
    const ctx = this.ctx;
    const arc = PAPER.arcs;
    const projected = this.proj.project(this.toFrame(info.v));
    // 그림 밖에 있는 천체에는 이름표를 붙이지 않음
    // (가장자리로 밀린 이름표를 옆의 다른 별 이름으로 착각하지 않게)
    const p = this.onCanvas(projected) ? projected : null;
    const at = (v: Vec3) => this.proj.project(v);
    // 확대해서 태양과 달이 커지면 고리도 따라 커진다
    const big = st.selection?.kind === 'body' && (st.selection.id === 'Sun' || st.selection.id === 'Moon');
    const rr = big ? Math.max(12, 0.267 * this.proj.scale * DEG + 5) : 9;
    const lines: { pts: Vec3[]; color: string; text: string; double?: boolean }[] = [];
    let equinox: { x: number; y: number } | null = null;
    if (this.horizon) {
      const arcs = coordArcs(info.v, st.snapshot.lstDeg, st.location.lat);
      const mode = st.sky.coordArcs;
      if (mode === 'altaz' || mode === 'both') {
        lines.push({ pts: arcs.azArc, color: arc.az, text: `방위각 ${fmtAz(arcs.az)}` });
        lines.push({ pts: arcs.altArc, color: arc.alt, text: `고도 ${arcs.alt.toFixed(0)}°`, double: true });
      }
      if (mode === 'radec' || mode === 'both') {
        lines.push({ pts: arcs.raArc, color: arc.ra, text: `적경 ${fmtRA(arcs.ra)}` });
        lines.push({ pts: arcs.decArc, color: arc.dec, text: `적위 ${fmtSigned(arcs.dec, 0)}`, double: true });
        equinox = at(this.toFrame([1, 0, 0]));
      }
    }
    // 호는 고른 천체의 고리에서 끝난다 (별이 선에 덮이지 않게)
    if (p) for (const l of lines) l.pts = endAtRing(l.pts, at, p, rr);
    for (const l of lines) this.reservePath(l.pts.map(at));
    const nameAt = p ? this.noteChosen(info.name, p, rr) : null;
    const paths = lines.map((line) => ({ line, pts: line.pts.map(at).filter((q) => this.onCanvas(q)) }));
    for (const l of lines) {
      // 그림 안에 보이는 구간의 가운데부터 선 옆자리를 찾는다
      const path = paths.find(({ line }) => line === l)!;
      const seen = path.pts;
      if (seen.length < 2) continue;
      const near = [0.5, 0.35, 0.65, 0.2, 0.8].map((f) => seen[Math.floor(f * (seen.length - 1))]);
      this.note(l.text, l.color, false, (w) => [
        ...near.flatMap((q) => (l.color === arc.az && !l.double
          ? [[q.x, q.y - 18]] // 지평선 아래에는 방위각 눈금의 숫자가 있다
          : [[q.x + w / 2 + 14, q.y], [q.x - w / 2 - 14, q.y], [q.x + w / 2 + 14, q.y + 18], [q.x - w / 2 - 14, q.y + 18], [q.x, q.y - 18], [q.x, q.y + 18]]) as [number, number][]),
        ...(l.double ? underName(nameAt, w) : []),
      ], arcCost(paths, path, nameAt));
    }
    if (equinox && this.onCanvas(equinox)) {
      const q = equinox;
      this.note('춘분점', PAPER.equator, false, (w) => [[q.x, q.y + 18], [q.x, q.y - 18], [q.x + w / 2 + 12, q.y]]);
    }
    return () => {
      for (const l of lines) {
        ctx.strokeStyle = l.color;
        ctx.lineWidth = l.double ? 6 : 3.8;
        this.strokePath(l.pts);
        if (!l.double) continue;
        ctx.strokeStyle = this.sky;
        ctx.lineWidth = 2.6;
        this.strokePath(l.pts);
      }
      if (equinox && this.onCanvas(equinox)) {
        ctx.fillStyle = PAPER.equator;
        ctx.beginPath();
        ctx.arc(equinox.x, equinox.y, 4, 0, Math.PI * 2);
        ctx.fill();
      }
      if (p) this.ring(p.x, p.y, rr);
      this.drawTags();
    };
  }

  /** 점이 그림 안에 있는지. 밖에 있는 점에 이름표를 붙이면 가장자리로 밀려 엉뚱한 곳에 붙는다 */
  private onCanvas<T extends { x: number; y: number }>(p: T | null | undefined): p is T {
    return !!p && p.x > 0 && p.x < this.w && p.y > 0 && p.y < this.h;
  }

  private ring(x: number, y: number, r = 9): void {
    const ctx = this.ctx;
    ctx.strokeStyle = PAPER.arcs.sel;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  private tagFont(big: boolean): string {
    return mapFont(big ? 15 : 13, true);
  }

  /** 글자 상자 자리를 잡음. 먼저 놓인 글자와 겹치면 아래로 비켜 놓는다 */
  private placeTag(x: number, y: number, text: string, big = false): { x: number; y: number } {
    const ctx = this.ctx;
    ctx.font = this.tagFont(big);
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

  /** 이름표 그리기. 글자 둘레만 바탕색으로 비운다 (흰 상자가 별과 선을 지우지 않게) */
  private paintTag(pos: { x: number; y: number }, text: string, color: string, big = false): void {
    const ctx = this.ctx;
    ctx.font = this.tagFont(big);
    ctx.fillStyle = color;
    const middle = pos.x + ctx.measureText(text).width / 2;
    haloText(ctx, text, pos.x, pos.y, this.isSphere ? this.sphere.paperAt(middle, pos.y - 5) : PAPER_BG, 5);
  }

  /** 선이 지나가는 자리를 잡아 둔다. 글자가 좌표 호를 덮지 않게 */
  private reservePath(pts: ({ x: number; y: number } | null)[]): void {
    let last: { x: number; y: number } | null = null;
    for (const p of pts) {
      if (!this.onCanvas(p) || (last && Math.hypot(p.x - last.x, p.y - last.y) < 7)) continue;
      this.placed.push({ x: p.x - 4, y: p.y - 4, w: 8, h: 8, line: true });
      last = p;
    }
  }

  /**
   * 이름표 자리를 잡는다. spots(글자 너비)는 글자 가운데가 올 후보를 좋은 차례로 준다.
   * cost는 후보의 벌점으로, 벌점이 있는 자리는 나은 자리가 없을 때만 쓴다.
   * 빈 후보가 없으면 가장 덜 겹치는 자리에 놓는다 (글자끼리 겹치기보다 선을 덮는 쪽). 모두 그림 밖이면 붙이지 않는다.
   * 놓은 자리의 가운데와 글자 너비를 돌려준다
   */
  private note(text: string, color: string, big: boolean, spots: (width: number) => [number, number][], cost?: (x: number, y: number, width: number) => number): { x: number; y: number; w: number } | null {
    const ctx = this.ctx;
    ctx.font = this.tagFont(big);
    const tw = ctx.measureText(text).width;
    const boxes = spots(tw).map(([x, y]) => {
      const cx = Math.max(10 + tw / 2, Math.min(x, this.w - 10 - tw / 2));
      return { x: cx - tw / 2 - 4, y: y - 9, w: tw + 8, h: 18, x0: x, far: Math.abs(cx - x) > 24 };
    }).filter((b) => !b.far && b.y > 4 && b.y + b.h < this.h - 4);
    const cover = (b: { x: number; y: number; w: number; h: number }) => this.placed.reduce((sum, q) => {
      const x = Math.min(b.x + b.w, q.x + q.w) - Math.max(b.x, q.x);
      const y = Math.min(b.y + b.h, q.y + q.h) - Math.max(b.y, q.y);
      return x > 0 && y > 0 ? sum + x * y * (q.line ? 1 : 8) : sum;
    }, 0);
    let box: (typeof boxes)[number] | undefined;
    let least = Infinity;
    for (const b of boxes) {
      let c = cover(b);
      if (cost && c < least) c += cost(b.x0, b.y + 9, tw);
      if (c < least) [box, least] = [b, c];
      if (!c) break;
    }
    if (!box) return null;
    this.placed.push(box);
    this.texts.push(box);
    this.tags.push({ pos: { x: box.x + 4, y: box.y + 13.5 }, text, color, big });
    return { x: box.x + box.w / 2, y: box.y + 9, w: tw };
  }

  /** 고리(반지름 r)를 두르는 자리를 글자가 덮지 않게 잡아 둔다 */
  private reserveRing(p: { x: number; y: number }, r: number): void {
    this.placed.push({ x: p.x - r - 1, y: p.y - r - 1, w: 2 * r + 2, h: 2 * r + 2 });
  }

  /** 고른 천체의 고리와 이름 자리 */
  private noteChosen(name: string, p: { x: number; y: number }, r: number, color: string = PAPER.arcs.sel, big = true): { x: number; y: number; w: number } | null {
    this.reserveRing(p, r);
    return this.note(name, color, big, (w) => {
      const dx = r + 6 + w / 2;
      const dy = r + 8;
      return [[p.x + dx, p.y - dy], [p.x - dx, p.y - dy], [p.x + dx, p.y + dy], [p.x - dx, p.y + dy], [p.x, p.y - dy - 5], [p.x, p.y + dy + 5]];
    });
  }

  /** 자리를 잡은 이름표(고른 천체, 좌표 값, 태양·달·행성)를 선 위에 얹는다 */
  private drawTags(): void {
    for (const t of this.tags) this.paintTag(t.pos, t.text, t.color, t.big);
    this.tags = [];
  }

  private drawMeasure(): void {
    if (!this.state.sky.measure || this.measurePts.length === 0) return;
    const ctx = this.ctx;
    const pts = this.measurePts;
    ctx.fillStyle = ctx.strokeStyle = INK;
    ctx.lineWidth = 1.6;
    for (const v of pts) {
      const p = this.proj.project(v);
      if (!p) continue;
      ctx.beginPath();
      // 별과 헷갈리지 않게 빈 동그라미로
      ctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
      ctx.stroke();
    }
    let end = pts[1];
    if (!end && this.mouse) end = this.proj.unproject(this.mouse.x, this.mouse.y);
    if (!end) return;
    const a = pts[0];
    const ang = angleBetween(a, end);
    // 대원 호
    const n = 60;
    let arc: Vec3[] = [];
    const axis = unit(cross(a, end));
    const perp = cross(axis, a);
    for (let i = 0; i <= n; i++) {
      const t = (ang * DEG * i) / n;
      arc.push(add(scale(a, Math.cos(t)), scale(perp, Math.sin(t))));
    }
    const mid = this.proj.project(arc[n >> 1]);
    // 선은 두 동그라미 사이에만
    const [p, q] = [pts[0], end].map((v) => this.proj.project(v));
    if (p) arc = endAtRing([...arc].reverse(), (v) => this.proj.project(v), p, 7);
    if (q && pts[1]) arc = endAtRing([...arc].reverse(), (v) => this.proj.project(v), q, 7);
    // 아직 재는 중인 선은 가늘게
    ctx.lineWidth = pts[1] ? 2 : 1.2;
    this.strokePath(arc);
    if (!mid) return;
    ctx.font = mapFont(15, true);
    const text = `${fmtSmallAngle(ang)} (${fmtAngle(ang, ang < 1)})`;
    haloText(ctx, text, mid.x - ctx.measureText(text).width / 2, mid.y - 9, PAPER_BG);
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
    ctx.font = mapFont(12);
    const tw = ctx.measureText(text).width;
    const x = Math.max(8, Math.min(this.mouse.x + 14, this.w - tw - 14));
    const y = Math.max(this.mouse.y - 10, 22);
    ctx.fillStyle = INK;
    ctx.fillRect(x - 5, y - 15, tw + 10, 21);
    ctx.fillStyle = PAPER_BG;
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
  const { night, dusk, noon } = PAPER;
  // 밤 → 박명 → 낮
  const mix = (p: number[], q: number[], f: number) => p.map((x, i) => Math.round(x + (q[i] - x) * f));
  const c = day < 0.5 ? mix(night, dusk, day * 2) : mix(dusk, noon, (day - 0.5) * 2);
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

/** 선의 끝을 고른 천체의 고리(반지름 r)에서 멈춘 점 목록. 선이 별을 덮지 않게 한다 */
function endAtRing(pts: Vec3[], project: (v: Vec3) => { x: number; y: number } | null, star: { x: number; y: number }, r = 9): Vec3[] {
  const gap = (v: Vec3) => {
    const p = project(v);
    return p ? Math.hypot(p.x - star.x, p.y - star.y) : Infinity;
  };
  let k = pts.length - 1;
  while (k >= 0 && gap(pts[k]) < r) k--;
  if (k < 0) return [];
  if (k === pts.length - 1) return pts;
  // 두 점 사이에서 고리와 만나는 자리
  const [a, b] = [pts[k], pts[k + 1]];
  let lo = 0;
  let hi = 1;
  const at = (t: number) => unit(add(scale(a, 1 - t), scale(b, t)));
  for (let i = 0; i < 12; i++) {
    const t = (lo + hi) / 2;
    if (gap(at(t)) < r) hi = t;
    else lo = t;
  }
  return [...pts.slice(0, k + 1), at(lo)];
}

interface ArcPath {
  pts: { x: number; y: number; front?: boolean }[];
}

/** 좌표 값 이름표가 (x, y)를 가운데로 놓일 때의 벌점. 어느 호의 값인지 헷갈릴수록 크다 */
function arcCost(paths: ArcPath[], mine: ArcPath | undefined, nameAt: { x: number; y: number; w: number } | null, starFront = false): (x: number, y: number, w: number) => number {
  return (x, y, w) => {
    // 별 이름과 한 덩어리가 되는 자리는 호에서 멀어도 뜻이 분명하다
    if (nameAt && Math.abs(Math.abs(y - nameAt.y) - 19) < 0.01 && Math.abs(x - nameAt.x) < 0.01 + Math.abs(nameAt.w - w) / 2) return 60;
    let own = Infinity;
    let other = Infinity;
    let behind = false;
    for (const path of paths) {
      for (const p of path.pts) {
        const gap = Math.hypot(Math.max(0, Math.abs(p.x - x) - w / 2), Math.max(0, Math.abs(p.y - y) - 9));
        if (path !== mine) other = Math.min(other, gap);
        else if (gap < own) [own, behind] = [gap, p.front === false];
      }
    }
    // 다른 호에 더 가까우면 그 호의 값으로 읽히고, 제 호에서 멀면 무엇의 값인지 알 수 없다.
    // 호가 천구 앞뒤에 걸쳐 있으면 굵고 또렷한 앞쪽 곁이 낫다
    return (other < own - 1 ? 5000 : 0) + Math.max(0, own - 22) * 12 + (behind && starFront ? 250 : 0);
  };
}

/** 겹줄이 짧아 옆자리가 없을 때 쓰는, 별 이름 바로 아래와 위의 자리 (너비 w인 글자의 가운데). 이름과 한 덩어리로 읽힌다 */
function underName(nameAt: { x: number; y: number; w: number } | null, w: number): [number, number][] {
  return nameAt ? [0, 0.5, -0.5].flatMap((f) => [19, -19].map((dy) => [nameAt.x + f * (nameAt.w - w), nameAt.y + dy] as [number, number])) : [];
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
  ctx.fillStyle = PAPER.moon[0];
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
  const k = Math.cos(phaseDeg * DEG); // 1 = 삭, -1 = 망
  ctx.fillStyle = PAPER.moon[1];
  ctx.beginPath();
  ctx.arc(0, 0, r, -Math.PI / 2, Math.PI / 2);
  if (k < 0) ctx.ellipse(0, 0, r * -k, r, 0, Math.PI / 2, (3 * Math.PI) / 2, false);
  else ctx.ellipse(0, 0, r * k, r, 0, Math.PI / 2, -Math.PI / 2, true);
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  // 가는 그믐달과 초승달이 테두리에 묻히지 않게 바깥쪽에
  ctx.arc(0, 0, r + 0.6, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

