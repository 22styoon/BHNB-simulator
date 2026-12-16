// TIME-01 그림: 태양계 바깥 시점(북쪽에서 내려다봄)과 지구 중심 확대 시점.
// 각도는 day-periods.ts의 규약(반시계 +, 먼 별 = 0°)을 따르고, 캔버스는 y가 아래로 +이므로 sin에 −를 붙인다.
import { DEG } from '../engine/coords';
import type { DayPeriods, DayState } from '../engine/day-periods';

export const DAY_COLORS = {
  sun: '#f3c27a',
  star: '#eef3fc',
  meridian: '#78bdff',
  orbit: '#526b77',
  muted: '#abc0cd',
  earthDay: '#4f8fbf',
  earthNight: '#1d3446',
  chart: '#06121f',
};

export interface DayDrawOptions {
  hideNumbers: boolean;
  /** 끝부분 확대 삽입 (하루 보기에서만) */
  inset?: boolean;
  /** 화면 대신 정한 크기로 그린다 (내보내기용) */
  size?: FixedSize;
}

export interface FixedSize {
  w: number;
  h: number;
  scale: number;
}

/** 화면 크기에 맞춰 캔버스 해상도를 정한다. size를 주면 그 크기(× scale)로 그린다. */
export function fitCanvas(c: HTMLCanvasElement, size?: FixedSize): { ctx: CanvasRenderingContext2D; w: number; h: number } {
  const dpr = size ? size.scale : Math.min(3, window.devicePixelRatio || 1);
  const w = size ? size.w : Math.max(1, c.clientWidth), h = size ? size.h : Math.max(1, c.clientHeight);
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
  }
  const ctx = c.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

const pt = (cx: number, cy: number, r: number, deg: number): [number, number] => [cx + r * Math.cos(deg * DEG), cy - r * Math.sin(deg * DEG)];

function arrow(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, color: string, width = 2, head = 8) {
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
  const a = Math.atan2(y1 - y0, x1 - x0);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x1 - head * Math.cos(a - 0.4), y1 - head * Math.sin(a - 0.4));
  ctx.lineTo(x1 - head * Math.cos(a + 0.4), y1 - head * Math.sin(a + 0.4));
  ctx.closePath();
  ctx.fill();
}

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, align: CanvasTextAlign = 'center', size = 12) {
  ctx.font = `${size}px 'Segoe UI', Pretendard, 'Noto Sans KR', 'Malgun Gothic', sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 4;
  ctx.strokeStyle = DAY_COLORS.chart;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

/** 지구: 태양 쪽 반은 낮, 반대쪽은 밤 */
function earth(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, sunDeg: number) {
  ctx.fillStyle = DAY_COLORS.earthNight;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  const a = -sunDeg * DEG; // 캔버스 각도
  ctx.fillStyle = DAY_COLORS.earthDay;
  ctx.beginPath();
  ctx.arc(x, y, r, a - Math.PI / 2, a + Math.PI / 2);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#8fb7d4';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.stroke();
}

/** 반시계 방향 화살 호 */
function turnArrow(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, fromDeg: number, toDeg: number, color: string) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(x, y, r, -fromDeg * DEG, -toDeg * DEG, true);
  ctx.stroke();
  const [ex, ey] = pt(x, y, r, toDeg);
  const tangent = (toDeg + 90) * DEG; // 반시계 접선
  const tx = Math.cos(tangent), ty = -Math.sin(tangent);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(ex + tx * 6, ey + ty * 6);
  ctx.lineTo(ex - ty * 4, ey + tx * 4);
  ctx.lineTo(ex + ty * 4, ey - tx * 4);
  ctx.closePath();
  ctx.fill();
}

const turns = (deg: number) => {
  const k = Math.floor(deg / 360 + 1e-9);
  return { k, rest: deg - 360 * k };
};

/** 태양계 바깥 시점 */
export function drawOrbitView(c: HTMLCanvasElement, st: DayState, p: DayPeriods, o: DayDrawOptions) {
  const { ctx, w, h } = fitCanvas(c, o.size);
  const cx = w / 2, cy = h / 2 + 4;
  const R = Math.max(40, Math.min(w * 0.36, h * 0.38));
  const rs = Math.max(9, R * 0.09);
  const re = Math.max(8, R * 0.085);

  // 궤도
  ctx.setLineDash([3, 5]);
  ctx.strokeStyle = DAY_COLORS.orbit;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  turnArrow(ctx, cx, cy, R, 215, 240, DAY_COLORS.orbit);
  label(ctx, '공전', ...pt(cx, cy, R + 14, 228), DAY_COLORS.muted, 'center', 11);

  // 태양
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rs * 2.2);
  g.addColorStop(0, '#fff3cf');
  g.addColorStop(0.45, DAY_COLORS.sun);
  g.addColorStop(1, 'rgba(243,194,122,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, rs * 2.2, 0, Math.PI * 2);
  ctx.fill();
  label(ctx, '태양', cx, cy + rs * 2.2 + 6, DAY_COLORS.sun, 'center', 12);

  // 처음 자리와 지금 자리, 그 사이 공전각
  const [x0, y0] = pt(cx, cy, R, 180);
  const [ex, ey] = pt(cx, cy, R, st.earthPos);
  ctx.strokeStyle = 'rgba(171,192,205,.45)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(x0, y0);
  ctx.moveTo(cx, cy);
  ctx.lineTo(ex, ey);
  ctx.stroke();
  if (st.orbitDeg > 0) {
    ctx.strokeStyle = DAY_COLORS.sun;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(cx, cy, R, -180 * DEG, -(180 + st.orbitDeg) * DEG, true);
    ctx.stroke();
    const txt = o.hideNumbers ? '공전한 각' : `공전 ${st.orbitDeg.toFixed(2)}°`;
    label(ctx, txt, ...pt(cx, cy, R * 0.55, 180 + st.orbitDeg / 2 + 9), DAY_COLORS.sun, 'center', 12);
  }
  ctx.strokeStyle = 'rgba(171,192,205,.55)';
  ctx.setLineDash([2, 3]);
  ctx.beginPath();
  ctx.arc(x0, y0, re, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  if (st.orbitDeg > 18) label(ctx, '처음 자리', x0, y0 + re + 12, DAY_COLORS.muted, 'center', 11);

  // 먼 별 방향: 어디서나 평행한 화살표 (아주 멀어서 방향이 바뀌지 않음)
  arrow(ctx, x0 + re + 4, y0 - re - 10, x0 + re + 40, y0 - re - 10, 'rgba(238,243,252,.45)', 1.5, 6);
  arrow(ctx, ex + re + 4, ey - re - 18, ex + re + 52, ey - re - 18, DAY_COLORS.star, 2, 7);
  label(ctx, '먼 별 쪽', ex + re + 28, ey - re - 31, DAY_COLORS.star, 'center', 11);
  // 오른쪽 끝의 먼 별
  const sx = w - 16, sy = 26;
  ctx.fillStyle = DAY_COLORS.star;
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? 3 : 8;
    const a = (i * 36 - 90) * DEG;
    ctx[i ? 'lineTo' : 'moveTo'](sx + r * Math.cos(a), sy + r * Math.sin(a));
  }
  ctx.closePath();
  ctx.fill();
  label(ctx, '먼 별 (실제로는 훨씬 멀어요) →', sx - 14, sy, DAY_COLORS.star, 'right', 11);

  // 지구, 태양 방향, 관찰자 자오선
  ctx.strokeStyle = 'rgba(243,194,122,.7)';
  ctx.setLineDash([4, 4]);
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(ex, ey);
  ctx.lineTo(cx, cy);
  ctx.stroke();
  ctx.setLineDash([]);
  earth(ctx, ex, ey, re, st.sunDir);
  const [mx, my] = pt(ex, ey, re + 22, st.meridianDir);
  arrow(ctx, ex, ey, mx, my, DAY_COLORS.meridian, 2.5, 7);
  const [ox, oy] = pt(ex, ey, re, st.meridianDir);
  ctx.fillStyle = DAY_COLORS.meridian;
  ctx.beginPath();
  ctx.arc(ox, oy, 3, 0, Math.PI * 2);
  ctx.fill();
  turnArrow(ctx, ex, ey, re + 9, 110, 160, DAY_COLORS.muted);
  label(ctx, '자전', ...pt(ex, ey, re + 22, 140), DAY_COLORS.muted, 'center', 11);

  label(ctx, '크기와 거리는 실제 비율이 아니에요', 10, h - 12, DAY_COLORS.muted, 'left', 11);
}

/** 지구 중심 확대 시점 (+ 끝부분 확대 삽입 그림) */
export function drawEarthView(c: HTMLCanvasElement, st: DayState, p: DayPeriods, o: DayDrawOptions) {
  const { ctx, w, h } = fitCanvas(c, o.size);
  const m = Math.min(w, h);
  const cx = w * 0.4, cy = h * 0.55;
  const rE = m * 0.17;
  const L = Math.min(w - cx - 14, m * 0.44);

  // 지구와 자전하는 경선(북극에서 본 모습)
  earth(ctx, cx, cy, rE, st.sunDir);
  ctx.strokeStyle = 'rgba(220,235,245,.25)';
  ctx.lineWidth = 1;
  for (let k = 1; k < 12; k++) {
    const [x, y] = pt(cx, cy, rE, st.meridianDir + k * 30);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(x, y);
    ctx.stroke();
  }
  turnArrow(ctx, cx, cy, rE + 10, 200, 250, DAY_COLORS.muted);
  label(ctx, '자전 (반시계)', ...pt(cx, cy, rE + 26, 225), DAY_COLORS.muted, 'center', 11);

  const ray = (deg: number, color: string, width: number, len = L) => {
    const [x, y] = pt(cx, cy, len, deg);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(x, y);
    ctx.stroke();
    return [x, y] as [number, number];
  };
  // 자오선을 굵게 먼저 그리고 먼 별을 가늘게 위에 그려, 겹쳐도 흰 선이 파란 띠 가운데에 보이게 한다.
  ray(st.meridianDir, DAY_COLORS.meridian, 5);
  ray(st.sunDir, DAY_COLORS.sun, 2);
  ray(st.starDir, DAY_COLORS.star, 1.6);
  const [ox, oy] = pt(cx, cy, rE, st.meridianDir);
  ctx.fillStyle = DAY_COLORS.meridian;
  ctx.beginPath();
  ctx.arc(ox, oy, 4, 0, Math.PI * 2);
  ctx.fill();
  // 세 광선이 겹칠 때(정오 둘레) 이름표가 겹치지 않게 자오선은 위쪽, 태양은 아래쪽에 단다.
  const near = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180) < 12;
  const crowded = near(st.meridianDir, st.starDir) || near(st.meridianDir, st.sunDir);
  const [lx, ly] = pt(cx, cy, L * 0.86, st.meridianDir);
  label(ctx, '관찰자 자오선', lx, ly - (crowded ? 16 : 12), DAY_COLORS.meridian, 'center', 12);
  label(ctx, '먼 별', cx + L - 4, cy + 14, DAY_COLORS.star, 'right', 12);
  const [sx, sy] = pt(cx, cy, L * 0.6, st.sunDir);
  label(ctx, '태양', sx, sy + (near(st.sunDir, st.starDir) ? 28 : 14), DAY_COLORS.sun, 'center', 12);

  // 정오까지 남은 각 (가까울 때만)
  if (st.toNoonDeg > 0 && st.toNoonDeg < 45) {
    ctx.strokeStyle = DAY_COLORS.sun;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, L * 0.78, -st.meridianDir * DEG, -(st.meridianDir + st.toNoonDeg) * DEG, true);
    ctx.stroke();
  }

  // 누적 자전
  const { k, rest } = turns(st.spinDeg);
  const spinText = o.hideNumbers ? (k ? `자전 ${k}바퀴 넘게` : '자전 중') : `자전 ${k}바퀴 + ${rest.toFixed(2)}°`;
  label(ctx, spinText, 12, 18, DAY_COLORS.meridian, 'left', 13);
  if (!o.hideNumbers && st.toNoonDeg > 0) label(ctx, `태양을 다시 향할 때까지 ${st.toNoonDeg.toFixed(3)}°`, 12, 38, DAY_COLORS.sun, 'left', 12);

  // 끝부분 확대: 먼 별 광선 끝 둘레를 크게 (그림만 확대, 각도는 그대로).
  // 오른쪽 위에 두고, 자오선이 먼 별 방향 가까이 있을 때(한 바퀴의 시작과 끝)만 보인다.
  const gapDeg = Math.max(0.3, (p.orbitPeriodSeconds > 0 ? (360 * p.solarDaySeconds) / p.orbitPeriodSeconds : 1) * 1.6);
  const box = Math.min(m * 0.4, 170);
  const bx = w - box - 10, by = 10;
  const nearStart = o.inset !== false && (rest <= 12 || rest >= 300);
  const tipX = cx + L * 0.96, tipY = cy;
  const half = Math.max(3, L * gapDeg * DEG); // 확대 창의 반쪽 크기(원래 그림 좌표)
  const zoom = box / (2 * half);
  if (zoom >= 2 && nearStart) {
    ctx.save();
    ctx.fillStyle = 'rgba(6,18,31,.92)';
    ctx.fillRect(bx, by, box, box);
    ctx.strokeStyle = '#526b77';
    ctx.lineWidth = 1;
    ctx.strokeRect(bx + 0.5, by + 0.5, box - 1, box - 1);
    ctx.beginPath();
    ctx.rect(bx, by, box, box);
    ctx.clip();
    ctx.translate(bx + box / 2, by + box / 2);
    ctx.scale(zoom, zoom);
    ctx.translate(-tipX, -tipY);
    const thin = (deg: number, color: string, width: number) => {
      const [x, y] = pt(cx, cy, L * 1.2, deg);
      ctx.strokeStyle = color;
      ctx.lineWidth = width / zoom;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(x, y);
      ctx.stroke();
    };
    thin(st.meridianDir, DAY_COLORS.meridian, 6);
    thin(st.sunDir, DAY_COLORS.sun, 2.2);
    thin(st.starDir, DAY_COLORS.star, 1.6);
    ctx.restore();
    label(ctx, `끝부분 확대 ×${Math.round(zoom)}`, bx + 8, by + 13, DAY_COLORS.muted, 'left', 11);
    label(ctx, '그림만 확대 · 각도는 그대로', bx + 8, by + box - 11, DAY_COLORS.muted, 'left', 10);
    // 확대한 곳 표시
    ctx.strokeStyle = 'rgba(171,192,205,.6)';
    ctx.strokeRect(tipX - half, tipY - half, half * 2, half * 2);
  }
}
