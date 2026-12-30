// 미션 중 천구 모형에 덧그리는 것과 표시 계약.
// 화면(src/views)은 학습 계층(src/education)을 모른다. 컨트롤러가 이 형식으로 넘겨준다.
//
// 색과 모양의 뜻 (미션 글이 이 이름으로 부른다)
//   진분홍 = 학생이 놓거나 움직이는 것: 예측 마름모, 놓은 곳, 옮기는 고리, 시험 별, 시각을 움직여 그린 별의 길
//   먹 = 문제가 묻는 별(검은 고리를 두른 점과 굵은 이름), 동–천정–서 선(굵은 선), 자오선(가는 선)
//   주황·파랑 = 무엇을 기준으로 잰 선인가: 지평좌표 눈금, 적도좌표 눈금과 원
// 선은 SphereRenderer.stroke로 그려 앞쪽은 실선, 뒤쪽은 흐린 점선이 된다. 표시의 테두리도 같은 규칙을 따른다
// (화면 아래 "점선은 천구 뒤쪽" 안내. 앞쪽 반구에는 점선을 쓰지 않는다).
import { altAzToHorVec, angleBetween, add, cross, scale, unit, DEG, type Vec3 } from '../engine/coords';
import { ACCENT, EQUATORIAL, HORIZONTAL, INK, PAPER, fade } from './palette';
import type { ScreenPt, SphereRenderer } from './sphere-renderer';

/** 진분홍은 pending(움직이는 중), prediction(낸 예측), draft(옮기는 고리), probe(시험 별). guide는 기준점, star는 미션 별 */
export type MissionMarkerKind = 'prediction-pending' | 'prediction' | 'guide' | 'draft' | 'probe' | 'star';

export interface MissionMarker {
  hor: Vec3;
  kind: MissionMarkerKind;
  label?: string;
}

/** 덧그리는 곡선 */
export interface MissionCurve {
  pts: Vec3[];
  /** grid: 좌표 눈금, circle: 좌표 하나가 같은 점을 이은 선, path: 별이 하루 동안 그리는 길, path-below: 그 가운데 지평선 아래 */
  kind: 'grid' | 'circle' | 'path' | 'path-below';
  /** 무엇을 기준으로 잰 선인가 (눈금과 원의 색) */
  frame?: 'altaz' | 'radec';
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

/** 표시의 반지름 (px) */
export const MARK_R = 9;
const FAMILY = { altaz: () => HORIZONTAL, radec: () => EQUATORIAL };
/** 눈금 선: 종이 위 대비 3:1이 되는 옅기 */
const GRID = { altaz: () => fade(HORIZONTAL, 0.74), radec: () => fade(EQUATORIAL, 0.68) };

export const markColor = (kind: MissionMarkerKind): string => (kind === 'star' ? INK : kind === 'guide' ? EQUATORIAL : ACCENT);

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

/** 지평면 반쪽(북쪽 하늘 또는 남쪽 하늘의 아래)에 빗금을 친다. 동서 지름과 나란한 선이라 반쪽의 경계도 드러난다 */
export function hatchSide(sph: SphereRenderer, side: 'north' | 'south'): void {
  const s = side === 'north' ? 1 : -1;
  for (let y = 0; y < 1; y += 0.055) {
    const x = Math.sqrt(1 - y * y);
    sph.stroke([[-x, s * y, 0], [x, s * y, 0]], PAPER.hatch, 1, 1, false);
  }
}

/** 동–천정–서 선의 deg 자리: 0 = 동점, 90 = 천정, 180 = 서점 */
const primeVertical = (deg: number): Vec3 => [Math.cos(deg * DEG), 0, Math.sin(deg * DEG)];

/** 별 아래층: 눈금·원·별의 길, 동–천정–서 선, 자오선 위쪽 반원의 눈금 */
export function drawMissionUnder(sph: SphereRenderer, ctx: CanvasRenderingContext2D, view: SphereMissionView): void {
  for (const c of view.curves) {
    if (c.kind === 'grid') sph.stroke(c.pts, GRID[c.frame!](), 1, 0.5);
    else if (c.kind === 'circle') sph.stroke(c.pts, FAMILY[c.frame!](), 3.4, 0.5);
    else sph.stroke(c.pts, ACCENT, c.kind === 'path' ? 2.6 : 1.2, 0.5);
  }
  if (view.primeVertical) sph.stroke(Array.from({ length: 121 }, (_, i) => primeVertical(i * 3)), INK, 3.4, 0.4);
  if (view.meridianEmphasis) {
    // 여기에 표시를 놓는다: 패널의 막대와 같은 눈금자를 자오선에 새긴다
    ctx.save();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.2;
    for (let m = 0; m <= 180; m += 10) {
      const side = sph.outward(meridianHor, m);
      if (!side) continue;
      const l = m % 90 ? 6 : 10;
      ctx.globalAlpha = side.p.front ? 1 : 0.4;
      ctx.beginPath();
      ctx.moveTo(side.p.x - side.nx * l, side.p.y - side.ny * l);
      ctx.lineTo(side.p.x + side.nx * l, side.p.y + side.ny * l);
      ctx.stroke();
    }
    ctx.restore();
  }
}

/** 하늘 반쪽의 이름을 놓을 자리 [방위각, 고도]. 천구를 돌려도 앞쪽에 보이는 자리를 고른다 */
const SKY_SPOTS: [string, [number, number][]][] = [
  ['남쪽 하늘', [[160, 22], [200, 22], [135, 40], [225, 40], [180, 45], [180, 68]]],
  ['북쪽 하늘', [[30, 40], [330, 40], [20, 20], [340, 20], [0, 45], [0, 68]]],
];

/** 기준선과 곡선의 이름 (별 이름보다 먼저 자리를 잡는다) */
export function nameMissionLines(sph: SphereRenderer, view: SphereMissionView): void {
  if (view.primeVertical) {
    for (const [text, spots] of SKY_SPOTS) {
      const front = spots.map(([az, alt]) => altAzToHorVec(az, alt)).filter((v) => sph.project(v).front);
      front.some((v) => sph.label(v, text, INK, 14, true));
    }
    sph.nameLine(primeVertical, [35, 55, 70, 110, 125, 145], 0, '동–천정–서 선', INK, true);
  }
  for (const c of view.curves) {
    const at = c.label ? labelPoint(sph, c) : null;
    if (at) sph.label(at, c.label!, FAMILY[c.frame!](), c.kind === 'grid' ? 12 : 13, c.kind !== 'grid');
  }
}

/**
 * 곡선의 이름표 자리. labelMoves면 정해 둔 점이 천구 뒤쪽일 때 가장 가까운, 앞쪽에 보이는 점으로 옮긴다
 * (지평선 위를 먼저). 아니면 그 자리에서만
 */
function labelPoint(sph: SphereRenderer, c: MissionCurve): Vec3 | null {
  const at = Math.max(0, Math.min(c.pts.length - 1, c.labelAt ?? 0));
  const front = c.pts.map((v, i) => ({ v, d: Math.abs(i - at) })).filter(({ v }) => sph.project(v).front);
  if (!c.labelMoves) return front.find(({ d }) => d === 0)?.v ?? null;
  const up = front.filter(({ v }) => v[2] >= 0.02);
  return (up.length ? up : front).reduce<{ v: Vec3; d: number } | null>((best, q) => (!best || q.d < best.d ? q : best), null)?.v ?? null;
}

/** 표시 하나. 천구 뒤쪽이면 테두리를 점선으로 */
export function drawMark(ctx: CanvasRenderingContext2D, kind: MissionMarkerKind, p: ScreenPt): void {
  const color = markColor(kind);
  const disc = (r: number) => {
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  };
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2;
  if (!p.front) ctx.setLineDash([3, 3]);
  if (kind === 'prediction' || kind === 'prediction-pending') {
    ctx.beginPath();
    for (const [dx, dy] of [[0, -MARK_R], [MARK_R, 0], [0, MARK_R], [-MARK_R, 0]]) ctx.lineTo(p.x + dx, p.y + dy);
    ctx.closePath();
    // 움직이는 중이면 채우고, 낸 뒤에는 자리만 남긴다
    if (kind === 'prediction-pending' && p.front) ctx.fill();
    ctx.stroke();
  } else {
    disc(MARK_R);
    ctx.stroke();
    if (kind === 'star' || kind === 'probe') {
      disc(3.4);
      ctx.fill();
    }
  }
  ctx.restore();
}

/** 별 위층: 예측과 실제를 잇는 호, 깜박임, 표시 */
export function drawMissionOver(sph: SphereRenderer, ctx: CanvasRenderingContext2D, view: SphereMissionView, markers: MissionMarker[], now: number): void {
  if (view.connector) sph.stroke(greatCircle(view.connector[0], view.connector[1]), ACCENT, 2, 0.6);
  if (view.pulse) {
    const p = sph.project(view.pulse);
    const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    ctx.save();
    ctx.strokeStyle = EQUATORIAL;
    ctx.lineWidth = 2;
    for (const r of still ? [9, 14] : [10 + 4 * Math.sin((2 * Math.PI * now) / 1200)]) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }
  for (const mk of markers) drawMark(ctx, mk.kind, sph.project(mk.hor));
}
