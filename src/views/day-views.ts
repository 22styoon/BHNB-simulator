// TIME-01 그림: 태양계 바깥 시점(북쪽에서 내려다봄)과 지구 중심 확대 시점.
// 각도는 day-periods.ts의 규약(반시계 +, 먼 별 = 0°)을 따르고, 캔버스는 y가 아래로 +이므로 sin에 −를 붙인다.
// 색의 뜻: 먹 = 먼 별 방향(변하지 않는 기준), 황토색 = 태양 방향과 공전각, 진분홍 = 지구와 함께 도는 관찰자 자오선.
import { DEG } from '../engine/coords';
import type { DayPeriods, DayState } from '../engine/day-periods';
import { ACCENT, BORDER, INK, MAP_FONT, MUTED, PAPER, PAPER_BG, SOLAR, fade, haloText } from './palette';

export interface DayDrawOptions {
  hideNumbers: boolean;
  /** 끝부분 확대 삽입 (하루 보기에서만) */
  inset?: boolean;
  /** 이 보기에서 가장 멀리 간 공전각 [°]. 지구가 아래로 내려갈 자리를 미리 비운다 */
  reachDeg?: number;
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

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
/** 반지름 r인 호를 따라 len만큼 간 각도 [°] */
const arcDeg = (len: number, r: number) => len / r / DEG;
const pt = (cx: number, cy: number, r: number, deg: number): [number, number] => [cx + r * Math.cos(deg * DEG), cy - r * Math.sin(deg * DEG)];
/** 두 방향의 차이 (−180°~180°) */
const apart = (a: number, b: number) => ((((a - b + 180) % 360) + 360) % 360) - 180;

function line(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, color: string, width: number) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
}

function circle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, stroke: string | null, width = 1, fill: string | null = null) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.stroke();
  }
}

/** 화살촉: (x, y)가 끝, 캔버스 각도 a로 향한다 */
function head(ctx: CanvasRenderingContext2D, x: number, y: number, a: number, color: string, size: number) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x - size * Math.cos(a - 0.4), y - size * Math.sin(a - 0.4));
  ctx.lineTo(x - size * Math.cos(a + 0.4), y - size * Math.sin(a + 0.4));
  ctx.closePath();
  ctx.fill();
}

function arrow(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, color: string, width: number, size: number) {
  const a = Math.atan2(y1 - y0, x1 - x0);
  // 굵은 선이 화살촉 끝으로 삐져나오지 않게 조금 짧게 긋는다
  line(ctx, x0, y0, x1 - size * 0.7 * Math.cos(a), y1 - size * 0.7 * Math.sin(a), color, width);
  head(ctx, x1, y1, a, color, size);
}

/** 반시계 방향 화살 호 */
function turnArrow(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, fromDeg: number, toDeg: number, color: string, width = 1.3) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.arc(x, y, r, -fromDeg * DEG, -toDeg * DEG, true);
  ctx.stroke();
  // 끝에서 접선 방향으로 화살촉만큼 더 나간다
  const [ex, ey] = pt(x, y, r, toDeg);
  const a = -(toDeg + 90) * DEG;
  head(ctx, ex + 6 * Math.cos(a), ey + 6 * Math.sin(a), a, color, 9);
}

const font = (bold: boolean) => `${bold ? 700 : 400} 13px ${MAP_FONT}`;

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, align: CanvasTextAlign = 'center', bold = false) {
  ctx.font = font(bold);
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  haloText(ctx, text, x, y, PAPER_BG, 4);
}

/** (x, y)에서 deg 쪽으로 그은 선의 옆, dist만큼 간 곳에 이름을 쓴다. side = 1이면 선의 반시계 쪽 */
function sideLabel(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, deg: number, dist: number, side: 1 | -1, color: string, w: number, h: number) {
  ctx.font = font(true);
  const hw = ctx.measureText(text).width / 2;
  const dx = Math.cos(deg * DEG), dy = -Math.sin(deg * DEG);
  const nx = dy * side, ny = -dx * side; // 화면에서 선의 왼쪽(반시계)으로 가는 단위 벡터
  const off = 6 + Math.abs(nx) * hw + Math.abs(ny) * 8;
  label(ctx, text, clamp(x + dx * dist + nx * off, hw + 6, w - hw - 6), clamp(y + dy * dist + ny * off, 14, h - 14), color, 'center', true);
}

/** 지구: 태양 쪽 반은 낮, 반대쪽은 밤 */
function earth(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, sunDeg: number, width: number) {
  circle(ctx, x, y, r, null, 0, PAPER.globe[0]);
  const a = -sunDeg * DEG; // 캔버스 각도
  ctx.fillStyle = PAPER.globe[1];
  ctx.beginPath();
  ctx.arc(x, y, r, a + Math.PI / 2, a + Math.PI * 1.5);
  ctx.closePath();
  ctx.fill();
  circle(ctx, x, y, r, INK, width);
}

/** 바퀴 수와 나머지 각. 나머지를 소수 둘째 자리로 적을 때 360.00°가 되지 않게 그만큼 먼저 올린다 */
const turns = (deg: number) => {
  const k = Math.floor((deg + 0.005) / 360);
  return { k, rest: Math.max(0, deg - 360 * k) };
};

/** 태양계 바깥 시점. 지구가 움직이는 왼쪽을 크게 보이도록 태양을 오른쪽에 두고, 궤도의 나머지는 테두리에서 잘린다 */
export function drawOrbitView(c: HTMLCanvasElement, st: DayState, o: DayDrawOptions) {
  const { ctx, w, h } = fitCanvas(c, o.size);
  const re = clamp(Math.min(w, h) * 0.075, 17, 44);
  const rs = re * 0.85;
  const left = re + 40, below = re + 30;
  const drop = Math.sin(Math.min(90, o.reachDeg ?? 0) * DEG);
  const R = Math.max(60, Math.min(w - left - Math.max(rs + 64, w * 0.2), h * 0.64, (h - below - rs - 34) / Math.max(drop, 0.01)));
  const cx = left + R + Math.max(0, w - left - R - w * 0.3) * 0.5;
  const cy = Math.min(h / 2, h - below - R * drop);

  // 궤도, 처음 자리, 지나온 길
  const [x0, y0] = pt(cx, cy, R, 180);
  const [ex, ey] = pt(cx, cy, R, st.earthPos);
  circle(ctx, cx, cy, R, BORDER);
  circle(ctx, x0, y0, re, BORDER);
  line(ctx, cx, cy, x0, y0, BORDER, 1);
  if (st.orbitDeg > 0) {
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(cx, cy, R, -180 * DEG, -(180 + st.orbitDeg) * DEG, true);
    ctx.stroke();
  }

  // 먼 별은 아주 멀어서 지구가 옮겨 가도 늘 같은 방향(오른쪽)이다. 정오에는 태양 뒤로 이어진다
  line(ctx, ex, ey, cx, cy, SOLAR, 3);
  arrow(ctx, ex, ey, w - 12, ey, INK, 1.2, 9);
  circle(ctx, cx, cy, rs, INK, 1.2, PAPER.body.Sun.fill);
  label(ctx, '태양', cx, cy - rs - 12, INK);
  // 지구가 내려가면 공전 화살이 선의 아래쪽을 지나고, 태양 밑에 이르면 선을 넘어 위로 올라간다
  const climbing = st.orbitDeg > 70;
  label(ctx, '먼 별 쪽', (cx + rs + Math.min(cx + R, w - 12)) / 2, ey + (ey - cy > rs + 34 && !climbing ? -15 : 15), INK);

  // 공전각: 처음 자리와 지금 자리가 태양에서 이루는 각
  if (st.orbitDeg > 0) {
    const ra = Math.min(R * 0.44, R - re - 84); // 이름이 자오선의 이름과 붙지 않게
    ctx.strokeStyle = SOLAR;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, ra, -180 * DEG, -(180 + st.orbitDeg) * DEG, true);
    ctx.stroke();
    label(ctx, o.hideNumbers ? '공전한 각' : `공전 ${st.orbitDeg.toFixed(2)}°`, cx - ra, cy - 14, SOLAR, 'center', true);
  }
  if (st.orbitDeg > 18) label(ctx, '처음 자리', x0, y0 - re - 12, MUTED);

  // 지구와 도는 방향, 관찰자 자오선
  earth(ctx, ex, ey, re, st.sunDir, 1.2);
  turnArrow(ctx, cx, cy, R, st.earthPos + arcDeg(re + 24, R), st.earthPos + arcDeg(re + 56, R), MUTED);
  label(ctx, '공전', ...pt(cx, cy, R + (climbing ? -21 : 21), st.earthPos + arcDeg(re + 50, R)), MUTED);
  // 자전 표시는 궤도 바깥쪽에 두고, 자오선과 그 이름이 지나가는 동안에는 반대쪽으로 비킨다
  const turn = apart(st.meridianDir, st.earthPos);
  const spin = st.earthPos + (turn > -15 && turn < 80 ? -42 : 42);
  turnArrow(ctx, ex, ey, re + 9, spin - 22, spin + 16, MUTED);
  label(ctx, '자전', ...pt(ex, ey, re + 27, spin), MUTED);
  const [mx, my] = pt(ex, ey, re + 28, st.meridianDir);
  arrow(ctx, ex, ey, mx, my, ACCENT, 3, 10);
  circle(ctx, ...pt(ex, ey, re, st.meridianDir), 3.5, null, 0, ACCENT);
  // 이름은 화살의 반시계 쪽에 쓰되, 그쪽에 공전 표시가 있으면 반대쪽에 쓴다
  sideLabel(ctx, '자오선', ex, ey, st.meridianDir, re + 28, turn > 20 && turn < 72 ? -1 : 1, ACCENT, w, h);
}

/** 지구 중심 확대 시점 (+ 끝부분 확대 삽입 그림) */
export function drawEarthView(c: HTMLCanvasElement, st: DayState, p: DayPeriods, o: DayDrawOptions) {
  const { ctx, w, h } = fitCanvas(c, o.size);
  const cx = w * 0.4, cy = h * 0.57;
  const rE = Math.min(w * 0.22, h * 0.27);
  const L = w - cx - 12;

  // 지구와 자전하는 경선(북극에서 본 모습)
  earth(ctx, cx, cy, rE, st.sunDir, 1.5);
  for (let k = 1; k < 12; k++) line(ctx, cx, cy, ...pt(cx, cy, rE, st.meridianDir + k * 30), fade(INK, 0.2), 1);
  // 자오선과 그 이름이 왼쪽 아래를 지나는 동안에는 왼쪽 위로 비킨다
  const spin = st.meridianDir > 165 && st.meridianDir < 290 ? 132 : 228;
  turnArrow(ctx, cx, cy, rE + 11, spin - 23, spin + 22, MUTED);
  label(ctx, '자전', ...pt(cx, cy, rE + 30, spin), MUTED);

  // 세 방향은 테두리까지 뻗는다. 겹쳐도 셋 다 보이게 굵은 자오선 위에 태양, 그 위에 가는 먼 별을 얹는다.
  const rays = (len: number, zoom: number) => {
    const ray = (deg: number, color: string, width: number) => line(ctx, cx, cy, ...pt(cx, cy, len, deg), color, width / zoom);
    ray(st.meridianDir, ACCENT, 7);
    const onMeridian = (deg: number) => Math.abs(apart(deg, st.meridianDir)) < 20;
    if (onMeridian(st.sunDir)) ray(st.sunDir, PAPER_BG, 4.4);
    if (onMeridian(st.starDir)) ray(st.starDir, PAPER_BG, 3.4);
    ray(st.sunDir, SOLAR, 2.6);
    ray(st.starDir, INK, 1.3);
  };
  rays(w + h, 1);
  circle(ctx, ...pt(cx, cy, rE, st.meridianDir), 5, PAPER_BG, 1.5, ACCENT);

  // 정오까지 남은 각 (가까울 때만)
  const tip = arcDeg(12, rE + 14);
  if (st.toNoonDeg > tip + 2 && st.toNoonDeg < 45) turnArrow(ctx, cx, cy, rE + 14, st.meridianDir, st.sunDir - tip, SOLAR, 1.8);

  /** 이 방향으로 그림 위아래의 빈자리까지 갈 수 있는 거리. 위쪽은 각도를 적은 두 줄을 비켜 간다 */
  const room = (deg: number) => {
    const dy = -Math.sin(deg * DEG);
    return Math.abs(dy) < 0.01 ? Infinity : (dy < 0 ? cy - 62 : h - cy - 14) / Math.abs(dy);
  };
  const name = (text: string, deg: number, dist: number, side: 1 | -1, color: string) =>
    sideLabel(ctx, text, cx, cy, deg, Math.min(dist, room(deg)), side, color, w, h);
  // 지구 가장자리에서 확대할 곳까지 자오선, 태양, 먼 별의 이름을 차례로 놓는다
  const full = L - rE > 160;
  const nameHalf = full ? 40 : 19, meridianAt = rE + 12 + nameHalf;
  const sunAt = meridianAt + nameHalf + 24;
  const ahead = apart(st.meridianDir, st.starDir);
  // 자오선은 태양과 같이 선의 위쪽에 쓰되, 먼 별 쪽으로 다가올 때와 위쪽 자리가 모자랄 때는 아래쪽에 쓴다
  const under = (ahead < -0.01 && ahead > -45) || (ahead > 0 && ahead < 90 && room(st.meridianDir) < sunAt);
  name(full ? '관찰자 자오선' : '자오선', st.meridianDir, meridianAt, under ? -1 : 1, ACCENT);
  name('태양', st.sunDir, sunAt, 1, SOLAR);

  // 누적 자전
  const { k, rest } = turns(st.spinDeg);
  label(ctx, o.hideNumbers ? (k ? `자전 ${k}바퀴 넘게` : '자전 중') : `자전 ${k}바퀴 + ${rest.toFixed(2)}°`, 14, 20, ACCENT, 'left', true);
  if (!o.hideNumbers && st.toNoonDeg > 0) label(ctx, `태양을 다시 향할 때까지 ${st.toNoonDeg.toFixed(3)}°`, 14, 41, SOLAR, 'left');

  // 끝부분 확대: 먼 별 방향선의 끝 둘레를 크게 (그림만 확대, 각도는 그대로).
  // 오른쪽 위에 두고, 자오선이 먼 별 방향 가까이 있을 때(한 바퀴의 시작과 끝)만 보인다.
  const gapDeg = Math.max(0.3, (p.orbitPeriodSeconds > 0 ? (360 * p.solarDaySeconds) / p.orbitPeriodSeconds : 1) * 1.6);
  const box = Math.round(clamp(Math.min(w, h) * 0.36, 104, 240));
  const bx = Math.round(w - box - 12), by = 12;
  const nearStart = o.inset !== false && (rest <= 12 || rest >= 300);
  const tipX = cx + L * 0.96, tipY = cy;
  const half = Math.max(3, L * gapDeg * DEG); // 확대 창의 반쪽 크기(원래 그림 좌표)
  const zoom = box / (2 * half);
  // 먼 별의 이름은 확대할 곳을 가리지 않게 그 앞에 쓴다
  name('먼 별', st.starDir, zoom < 2 ? L - 22 : tipX - cx - half - 26, -1, INK);
  if (zoom < 2 || !nearStart) return;
  // 태양은 늘 먼 별보다 위(반시계 쪽)에 있으므로 먼 별을 가운데보다 조금 아래에 둔다
  const starY = by + box * 0.56, top = tipY - (starY - by) / zoom;
  ctx.strokeStyle = MUTED;
  ctx.lineWidth = 1;
  ctx.strokeRect(tipX - half, top, half * 2, half * 2);
  line(ctx, tipX, top, tipX, by + box, MUTED, 1);
  ctx.save();
  ctx.beginPath();
  ctx.rect(bx, by, box, box);
  ctx.clip();
  ctx.fillStyle = PAPER_BG;
  ctx.fillRect(bx, by, box, box);
  ctx.translate(bx + box / 2, starY);
  ctx.scale(zoom, zoom);
  ctx.translate(-tipX, -tipY);
  rays(L * 1.2, zoom);
  ctx.restore();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1;
  ctx.strokeRect(bx + 0.5, by + 0.5, box - 1, box - 1);
  /** 확대 창 가운데에서 이 방향의 선이 지나는 높이 */
  const at = (deg: number) => starY - Math.tan(apart(deg, st.starDir) * DEG) * (tipX - cx) * zoom;
  const sunY = at(st.sunDir), meridianY = at(st.meridianDir);
  if (sunY > by + 20) label(ctx, '태양', bx + 10, sunY - 13, SOLAR, 'left', true);
  label(ctx, '먼 별', bx + 10, starY + 14, INK, 'left', true);
  if (meridianY > by && meridianY < by + box - 38) label(ctx, '자오선', bx + box - 10, meridianY + 14, ACCENT, 'right', true);
  label(ctx, `끝부분 확대 ×${Math.round(zoom)}`, bx + 10, by + box - 13, MUTED, 'left');
}
