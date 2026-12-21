// 미션 중 천구 모형에 덧그리는 것과 표시 계약.
// 화면(src/views)은 학습 계층(src/education)을 모른다. 컨트롤러가 이 형식으로 넘겨준다.
// 선은 SphereRenderer.stroke로 그려 앞쪽은 실선, 뒤쪽은 흐린 점선이 된다
// (화면 아래 "점선은 천구 뒤쪽" 안내와 같은 규칙. 앞쪽 반구에는 점선을 쓰지 않는다).
import { altAzToHorVec, angleBetween, add, cross, scale, unit, DEG, type Vec3 } from '../engine/coords';
import type { ScreenPt, SphereRenderer } from './sphere-renderer';

export type MissionMarkerKind = 'prediction-pending' | 'prediction' | 'guide' | 'draft' | 'probe' | 'actual';

export interface MissionMarker {
  hor: Vec3;
  kind: MissionMarkerKind;
  label?: string;
}

/** 덧그리는 곡선: 눈금, 같은 적위·고도의 원, 별이 하루 동안 그리는 길 */
export interface MissionCurve {
  pts: Vec3[];
  color: string;
  width?: number;
  /** 흐리게 (지평선 아래의 길) */
  faint?: boolean;
  label?: string;
  /** 이름표를 붙일 점의 번호 */
  labelAt?: number;
  /** 그 점이 천구 뒤쪽이면 앞쪽에 보이는 가장 가까운 점으로 이름표를 옮긴다 */
  labelMoves?: boolean;
}

export interface SphereMissionView {
  /** 배경 별: 'none'이면 showHips만 보인다 */
  stars: 'none' | 'all';
  showHips: number[];
  /** stars가 'all'이어도 숨기는 별 (아직 예측하지 않은 미션 별) */
  hideHips: number[];
  /** 별 이름을 바꿔 보이기 ('별 A', '별 A (알데바란)') */
  names: Record<number, string>;
  /** 미션 별이 아닌 별의 이름 */
  starNames: boolean;
  /** 이름을 표시(marker)가 대신 붙이는 별 (렌더러가 이름을 또 그리지 않게) */
  namedByMarker: number[];
  bodies: boolean;
  hover: 'none' | 'name' | 'full';
  /** 천구를 눌렀을 때: 자오선 위에 붙이기, 별 고르기, 천구 아무 곳(앞쪽 반구)에 놓기 */
  pointer: 'none' | 'meridian' | 'pick' | 'sphere';
  primeVertical: boolean;
  meridianEmphasis: boolean;
  tint: 'north' | 'south' | null;
  markers: MissionMarker[];
  curves: MissionCurve[];
  /** 가상 별을 골랐을 때 좌표 호를 그릴 적도 벡터와 이름 (카탈로그 별은 AppState.selection으로) */
  virtual: { v: Vec3; name: string } | null;
  connector: [Vec3, Vec3] | null;
  pulse: Vec3 | null;
  rotate: boolean;
  zoom: boolean;
  /** 캔버스 aria-label. 제출 전에는 정답 정보를 넣지 않는다 */
  ariaLabel: string;
}

const PV_COLOR = '#ffffff';
const PRED_COLOR = '#c77dff';
const GUIDE_COLOR = '#78c8ff';
const ACTUAL_COLOR = '#ffe066';

/** 자오선 위 점: m 0 = 남점, 90 = 천정, 180 = 북점 */
export function meridianHor(m: number): Vec3 {
  return [0, -Math.cos(m * DEG), Math.sin(m * DEG)];
}

/**
 * 화면 좌표 (x, y)에서 가장 가까운 자오선 위치 m (0~180).
 * 앞쪽 반구의 선을 먼저 고르고, 앞쪽이 멀면 뒤쪽(점선)도 받는다. 둘 다 snapPx보다 멀면 null.
 * 화면 거리로 붙이므로 천구를 어느 쪽으로 돌려 보아도 누른 선 위의 점이 골라진다.
 */
export function snapToMeridian(project: (v: Vec3) => ScreenPt, x: number, y: number, snapPx: number): { m: number; distPx: number; front: boolean } | null {
  let bestF = { m: -1, d: Infinity };
  let bestB = { m: -1, d: Infinity };
  for (let m = 0; m <= 180; m++) {
    const p = project(meridianHor(m));
    const d = Math.hypot(p.x - x, p.y - y);
    const b = p.front ? bestF : bestB;
    if (d < b.d) {
      b.m = m;
      b.d = d;
    }
  }
  const pick = bestF.d <= snapPx ? bestF : bestB.d <= snapPx ? bestB : null;
  if (!pick) return null;
  let best = pick;
  for (let m = Math.max(0, pick.m - 1); m <= Math.min(180, pick.m + 1); m += 0.1) {
    const p = project(meridianHor(m));
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < best.d) best = { m, d };
  }
  const m = Math.round(best.m * 10) / 10;
  return { m, distPx: best.d, front: project(meridianHor(m)).front };
}

function greatCircle(a: Vec3, b: Vec3, n = 48): Vec3[] {
  const ang = angleBetween(a, b) * DEG;
  if (ang < 1e-6) return [a, b];
  const axis = unit(cross(a, b));
  const perp = cross(axis, a);
  return Array.from({ length: n + 1 }, (_, i) => add(scale(a, Math.cos((ang * i) / n)), scale(perp, Math.sin((ang * i) / n))));
}

/** 별 아래층: 지평면 반쪽 칠하기, 동–천정–서 선, 자오선 위쪽 반원 강조 */
export function drawMissionUnder(sph: SphereRenderer, ctx: CanvasRenderingContext2D, view: SphereMissionView): void {
  if (view.tint) {
    // 지평선 반원 + 동서 지름으로 닫은 지평면 반쪽
    const from = view.tint === 'north' ? 270 : 90;
    const pts = Array.from({ length: 61 }, (_, i) => altAzToHorVec(from + i * 3, 0));
    ctx.save();
    ctx.fillStyle = view.tint === 'north' ? 'rgba(120,170,255,0.20)' : 'rgba(255,170,90,0.20)';
    ctx.beginPath();
    pts.forEach((v, i) => {
      const p = sph.project(v);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  if (view.primeVertical) {
    sph.stroke(Array.from({ length: 121 }, (_, i) => [Math.cos(i * 3 * DEG), 0, Math.sin(i * 3 * DEG)] as Vec3), PV_COLOR, 2.6, 0.4);
  }
  if (view.meridianEmphasis) {
    sph.stroke(Array.from({ length: 91 }, (_, i) => meridianHor(i * 2)), 'rgba(255,170,220,1)', 3.4, 0.55);
  }
  drawMissionCurves(sph, ctx, view);
}

type Tagger = (x: number, y: number, text: string, color: string, big?: boolean) => void;

/** 기준선 이름표 (별 이름보다 먼저 자리를 잡는다) */
export function drawMissionLabels(sph: SphereRenderer, view: SphereMissionView, onCanvas: (p: ScreenPt) => boolean, tag: Tagger): void {
  if (!view.primeVertical) return;
  const put = (v: Vec3, text: string, color: string, big = false, dx = -20) => {
    const p = sph.project(v);
    if (onCanvas(p)) tag(p.x + dx, p.y, text, color, big);
  };
  // 선 이름은 천정 가까이, 하늘 이름은 각 반쪽 가운데쯤 (서로 붙어 한 문구로 읽히지 않게)
  put(altAzToHorVec(90, 35), '동–천정–서 선', PV_COLOR, false, -112);
  put(altAzToHorVec(160, 22), '남쪽 하늘', PV_COLOR, true);
  put(altAzToHorVec(30, 40), '북쪽 하늘', PV_COLOR, true);
  put(altAzToHorVec(135, 0), '지평선', 'rgba(140,230,140,1)');
}

/** 곡선 (별 아래층에 깐다): 눈금·원·일주권 */
export function drawMissionCurves(sph: SphereRenderer, ctx: CanvasRenderingContext2D, view: SphereMissionView): void {
  for (const c of view.curves) {
    ctx.save();
    if (c.faint) {
      ctx.globalAlpha = 0.45;
      ctx.setLineDash([3, 5]);
    }
    sph.stroke(c.pts, c.color, c.width ?? 1.5, c.faint ? 0.6 : 0.4);
    ctx.restore();
  }
}

/** 곡선 이름표 (별 이름보다 먼저 자리를 잡는다) */
export function drawCurveLabels(sph: SphereRenderer, view: SphereMissionView, onCanvas: (p: ScreenPt) => boolean, tag: Tagger): void {
  for (const c of view.curves) {
    if (!c.label || !c.pts.length) continue;
    // labelMoves: 정해 둔 자리가 천구 뒤쪽이면 가장 가까운, 앞쪽에 보이는 점으로 옮긴다 (지평선 위를 먼저). 아니면 그 자리에서만
    const at = Math.max(0, Math.min(c.pts.length - 1, c.labelAt ?? 0));
    let p: ScreenPt | null = null;
    for (const needUp of c.labelMoves ? [true, false] : [false]) {
      for (let d = 0; d < (c.labelMoves ? c.pts.length : 1) && !p; d++) {
        for (const i of d ? [at - d, at + d] : [at]) {
          if (i < 0 || i >= c.pts.length || (needUp && c.pts[i][2] < 0.02)) continue;
          const q = sph.project(c.pts[i]);
          if (q.front && onCanvas(q)) {
            p = q;
            break;
          }
        }
      }
      if (p) break;
    }
    if (p) tag(p.x + 6, p.y - 4, c.label, c.color.startsWith('rgba') ? '#d8e2ff' : c.color);
  }
}

/** 별 위층: 예측 표시·안내 고리·시험 별·연결 호·깜박임 */
export function drawMissionOver(sph: SphereRenderer, ctx: CanvasRenderingContext2D, view: SphereMissionView, onCanvas: (p: ScreenPt) => boolean, tag: Tagger, now: number): void {
  if (view.connector) sph.stroke(greatCircle(view.connector[0], view.connector[1]), PRED_COLOR, 2.5, 0.45);
  if (view.pulse) {
    const p = sph.project(view.pulse);
    const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    ctx.save();
    ctx.strokeStyle = GUIDE_COLOR;
    ctx.lineWidth = 2.5;
    ctx.globalAlpha = p.front ? 1 : 0.55;
    for (const r of still ? [9, 14] : [10 + 4 * Math.sin((2 * Math.PI * now) / 1200)]) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }
  for (const mk of view.markers) {
    const p = sph.project(mk.hor);
    ctx.save();
    ctx.globalAlpha = p.front ? 1 : 0.5;
    ctx.lineWidth = 2.6;
    switch (mk.kind) {
      case 'prediction':
      case 'prediction-pending': {
        const s = 9;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y - s);
        ctx.lineTo(p.x + s, p.y);
        ctx.lineTo(p.x, p.y + s);
        ctx.lineTo(p.x - s, p.y);
        ctx.closePath();
        if (mk.kind === 'prediction') {
          ctx.fillStyle = PRED_COLOR;
          ctx.fill();
          ctx.strokeStyle = '#2a1340';
          ctx.lineWidth = 1.5;
        } else ctx.strokeStyle = PRED_COLOR;
        ctx.stroke();
        break;
      }
      case 'guide':
        ctx.strokeStyle = GUIDE_COLOR;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 8, 0, Math.PI * 2);
        ctx.stroke();
        break;
      case 'draft':
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
        ctx.stroke();
        break;
      case 'probe':
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#1b2a6b';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        break;
      case 'actual': {
        ctx.fillStyle = ACTUAL_COLOR;
        ctx.beginPath();
        for (let i = 0; i < 10; i++) {
          const r = i % 2 ? 3.5 : 8;
          const a = -Math.PI / 2 + (i * Math.PI) / 5;
          if (i === 0) ctx.moveTo(p.x + r * Math.cos(a), p.y + r * Math.sin(a));
          else ctx.lineTo(p.x + r * Math.cos(a), p.y + r * Math.sin(a));
        }
        ctx.closePath();
        ctx.fill();
        break;
      }
    }
    ctx.restore();
    if (mk.label && onCanvas(p)) {
      const color = mk.kind.startsWith('prediction') ? '#dcb6ff' : mk.kind === 'guide' ? GUIDE_COLOR : mk.kind === 'actual' ? ACTUAL_COLOR : '#ffffff';
      tag(p.x + 13, p.y + 18, mk.label, color);
    }
  }
}
