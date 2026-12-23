// MOUNT-01 그래프: 0~12시간 동안의 고도와 시차각 q(풀어서 이은 값).
// 결과는 순수 문자열이라 테스트에서도 만들 수 있다. 지금 시각·노출 구간은 mountCursorSvg로 따로 그린다.
import { SIDEREAL_DAY_S } from '../engine/constants';
import { mountState, type MountParams } from '../engine/mount';
import { el, pathD, svgDoc, text } from './svg';

// 가로 폭은 화면에 맞춰 바꾸고(글자 크기 유지), 높이는 고정한다.
// 화면에 1:1로 그리도록 폭과 높이를 받아 칸을 나눈다(글자 크기 유지).
export const MOUNT_CHART = { left: 48, rightPad: 18 };
const COLORS = { alt: '#99d7dd', q: '#d4acff', grid: '#293849', axis: '#66778b', horizon: '#8bddab', transit: '#eef3fc', text: '#abc0cd' };

export interface MountChartScale {
  hours: number;
  x(tSec: number): number;
  /** 화면 x → 경과 시간 [s] */
  tAt(px: number): number;
  top: number;
  bottom: number;
}

/** 선 위에 글자가 놓여도 읽히게 배경색 테두리를 두른다 */
const HALO = { 'paint-order': 'stroke', stroke: '#06121f', 'stroke-width': 3, 'stroke-linejoin': 'round' };

const wrap180 = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;

/** 고도·시차각 그래프 (배경과 곡선). 반환한 scale로 지금 시각 표시를 맞춘다 */
export function mountChartSvg(p: MountParams, o: { hours?: number; width?: number; height?: number; title?: string } = {}): { svg: string; scale: MountChartScale } {
  const hours = o.hours ?? 12, width = Math.round(o.width ?? 900), height = Math.round(o.height ?? 200), title = o.title ?? '고도와 시차각';
  const { left } = MOUNT_CHART;
  const ALT = { top: 22, bottom: Math.round(22 + (height - 58) * 0.54) };
  const Q = { top: ALT.bottom + 26, bottom: height - 34 };
  const right = width - MOUNT_CHART.rightPad;
  const span = hours * 3600;
  const x = (t: number) => left + (t / span) * (right - left);
  const scale: MountChartScale = {
    hours, x, top: ALT.top, bottom: Q.bottom,
    tAt: (px) => Math.max(0, Math.min(span, ((px - left) / (right - left)) * span)),
  };
  const n = hours * 30; // 2분 간격
  const alt: [number, number][] = [];
  // 시차각은 이웃한 값과의 차이를 ±180° 안으로 줄여 이어 붙인다. 천정을 지나 뒤집히면(>90°) 선을 끊는다.
  const qVals: (number | null)[] = [];
  const breaks: boolean[] = [];
  let prevRaw: number | null = null, prevUn = 0;
  let qMin = Infinity, qMax = -Infinity, altMin = 0;
  for (let i = 0; i <= n; i++) {
    const m = mountState(p, (span * i) / n);
    alt.push([(span * i) / n, m.altDeg]);
    altMin = Math.min(altMin, m.altDeg);
    if (m.q === null) {
      prevRaw = null;
      qVals.push(null);
      breaks.push(true);
      continue;
    }
    const step = prevRaw === null ? NaN : wrap180(m.q - prevRaw);
    const jump = !(Math.abs(step) <= 90);
    prevUn = jump ? m.q : prevUn + step;
    prevRaw = m.q;
    qVals.push(prevUn);
    breaks.push(jump);
    qMin = Math.min(qMin, prevUn);
    qMax = Math.max(qMax, prevUn);
  }
  // 시차각 축: 45° 단위로 넉넉하게
  if (!Number.isFinite(qMin)) { qMin = -45; qMax = 45; }
  let q0 = Math.floor(qMin / 45) * 45, q1 = Math.ceil(qMax / 45) * 45;
  if (q1 - q0 < 90) { const c = (q0 + q1) / 2; q0 = Math.floor((c - 45) / 45) * 45; q1 = q0 + 90; }
  const qy = (v: number) => Q.bottom - ((v - q0) / (q1 - q0)) * (Q.bottom - Q.top);
  const a0 = Math.max(-90, Math.min(-10, Math.floor(altMin / 30) * 30));
  const ay = (v: number) => ALT.bottom - ((Math.max(a0, v) - a0) / (90 - a0)) * (ALT.bottom - ALT.top);
  const qSegs: [number, number][][] = [];
  let seg: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const v = qVals[i];
    if (breaks[i] || v === null) {
      if (seg.length > 1) qSegs.push(seg);
      seg = [];
    }
    if (v !== null) seg.push([x((span * i) / n), qy(v)]);
  }
  if (seg.length > 1) qSegs.push(seg);

  const body: string[] = [];
  const hline = (y: number, stroke: string, dash?: string) => el('line', { x1: left, y1: y, x2: right, y2: y, stroke, 'stroke-dasharray': dash });
  // 고도 칸
  for (const v of [a0, 0, 30, 60, 90].filter((v, i, a) => v >= a0 && a.indexOf(v) === i)) {
    body.push(hline(ay(v), v === 0 ? COLORS.horizon : COLORS.grid, v === 0 ? '4 3' : undefined));
    // 바닥 눈금(−10° 등)이 0°에 너무 붙으면 글자를 빼서 겹치지 않게 한다
    if (v < 0 && ay(v) - ay(0) < 14) continue;
    body.push(text(left - 7, ay(v) + 4, (v < 0 ? '−' : '') + Math.abs(v) + '°', { 'text-anchor': 'end', fill: COLORS.text, 'font-size': 12 }));
  }
  body.push(el('rect', { x: left, y: ay(0), width: right - left, height: Math.max(0, ALT.bottom - ay(0)), fill: 'rgba(139,221,171,.07)' }));
  body.push(text(left + 4, ALT.top - 8, '고도', { fill: COLORS.alt, 'font-size': 13, 'font-weight': 700 }));
  body.push(el('path', { d: pathD(alt.map(([t, a]) => [x(t), ay(a)])), fill: 'none', stroke: COLORS.alt, 'stroke-width': 2 }));
  if (a0 < 0) {
    // 고도 곡선과 가장 덜 겹치는 자리. 같으면 오른쪽을 고른다 (왼쪽 끝에는 시차각 이름이 있다)
    const half = 36, y = ay(0) + 13;
    let at = right - 4 - half, room = -1;
    for (let cx = at; cx >= left + 150 + half && room < 14; cx -= 12) {
      const near = Math.min(...alt.filter(([t]) => Math.abs(x(t) - cx) <= half + 4).map(([, a]) => Math.abs(ay(a) - (y - 4))));
      if (near > room) [at, room] = [cx, near];
    }
    body.push(text(at, y, '지평선 아래', { 'text-anchor': 'middle', fill: COLORS.horizon, 'font-size': 12, ...HALO }));
  }
  // 시차각 칸
  for (let v = q0; v <= q1; v += (q1 - q0) / 2) {
    body.push(hline(qy(v), COLORS.grid), text(left - 7, qy(v) + 4, (v < 0 ? '−' : v > 0 ? '+' : '') + Math.abs(Math.round(v)) + '°', { 'text-anchor': 'end', fill: COLORS.text, 'font-size': 12 }));
  }
  body.push(text(left + 4, Q.top - 8, '시차각 q (풀어서 이음)', { fill: COLORS.q, 'font-size': 13, 'font-weight': 700 }));
  for (const s of qSegs) body.push(el('path', { d: pathD(s), fill: 'none', stroke: COLORS.q, 'stroke-width': 2 }));
  // 남중 (H = 0, 360°, …)
  for (let k = Math.ceil(p.h0Deg / 360); ; k++) {
    const t = ((360 * k - p.h0Deg) / 360) * SIDEREAL_DAY_S;
    if (t > span) break;
    body.push(el('line', { x1: x(t), y1: ALT.top, x2: x(t), y2: Q.bottom, stroke: COLORS.transit, 'stroke-dasharray': '1 4', opacity: 0.7 }),
      // 곡선이 가장 높은 때라 그림 안에 쓰면 곡선과 겹친다. 위쪽 바깥, '고도'의 오른쪽에 쓴다
      text(Math.max(left + 48, Math.min(right - 12, x(t))), ALT.top - 8, '남중', { 'text-anchor': 'middle', fill: COLORS.transit, 'font-size': 12 }));
  }
  // 시간 축
  const every = width < 600 ? 4 : 2;
  for (let h = 0; h <= hours; h += every) {
    body.push(el('line', { x1: x(h * 3600), y1: Q.bottom, x2: x(h * 3600), y2: Q.bottom + 4, stroke: COLORS.axis }),
      text(x(h * 3600), Q.bottom + 17, h + ' h', { 'text-anchor': 'middle', fill: COLORS.text, 'font-size': 12 }));
  }
  body.push(text(right, height - 4, '경과 시간 →', { 'text-anchor': 'end', fill: COLORS.text, 'font-size': 12 }));
  body.push(el('g', { class: 'mount-cursor' }));
  return { svg: svgDoc({ width, height, title, body }), scale };
}

/** 지금 시각, 노출 구간, 기준 시각 표시 */
export function mountCursorSvg(sc: MountChartScale, t: number, exposureSec: number, refT: number): string {
  const end = Math.min(sc.hours * 3600, t + exposureSec);
  const out: string[] = [];
  if (exposureSec > 0) out.push(el('rect', { x: sc.x(t), y: sc.top, width: Math.max(1.5, sc.x(end) - sc.x(t)), height: sc.bottom - sc.top, fill: 'rgba(239,194,127,.22)' }));
  out.push(el('line', { x1: sc.x(refT), y1: sc.top, x2: sc.x(refT), y2: sc.bottom, stroke: '#90d4cb', 'stroke-dasharray': '5 3' }),
    text(sc.x(refT) + 4, sc.bottom - 5, '기준', { fill: '#90d4cb', 'font-size': 12, ...HALO }));
  out.push(el('line', { x1: sc.x(t), y1: sc.top - 4, x2: sc.x(t), y2: sc.bottom, stroke: '#efc27f', 'stroke-width': 2 }));
  return out.join('');
}

