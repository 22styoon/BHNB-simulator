// MOUNT-01 그래프: 0~12시간 동안의 고도와 시차각 q(풀어서 이은 값).
// 결과는 순수 문자열이라 테스트에서도 만들 수 있다. 지금 시각·노출 구간은 mountCursorSvg로 따로 그린다.
import { SIDEREAL_DAY_S } from '../engine/constants';
import { mountState, type MountParams } from '../engine/mount';
import { ACCENT, BORDER, HORIZONTAL, INK, LINE, MUTED, PAPER_BG, SURFACE } from '../views/palette';
import { el, pathD, svgDoc, text } from './svg';

// 화면에 1:1로 그리도록 폭과 높이를 받아 칸을 나눈다(글자 크기 유지).
// 색의 뜻: 주황 = 고도(지평좌표), 먹 = 시차각, 진분홍 = 지금 시각과 노출 구간.
const LEFT = 44, RIGHT_PAD = 18;
/** 고도 칸 위(남중), 두 칸 사이(기준), 시차각 칸 아래(시간 축)의 글자 자리 */
const HEAD = 20, MID = 20, FOOT = 22;

export interface MountChartScale {
  hours: number;
  x(tSec: number): number;
  /** 화면 x → 경과 시간 [s] */
  tAt(px: number): number;
  top: number;
  /** 두 칸 사이 글자의 밑줄 */
  mid: number;
  bottom: number;
}

/** 선 위에 글자가 놓여도 읽히게 배경색 테두리를 두른다 */
const halo = (stroke = PAPER_BG) => ({ 'paint-order': 'stroke', stroke, 'stroke-width': 4, 'stroke-linejoin': 'round' });

/** 글자가 차지하는 자리: 가운데와 폭·높이의 절반 */
interface Box { x: number; y: number; hw: number; hh: number }
const HH = 8;

/** 곡선의 이름을 놓을 가운데 자리: 칸 안에서 곡선 바로 위나 아래, 곡선이 평평하고 다른 글자나 선과 겹치지 않는 곳 */
function besideCurve(points: [number, number][], hw: number, top: number, bottom: number, right: number, avoid: Box[]): Box {
  let best: Box = { x: LEFT + 6 + hw, y: top + HH, hw, hh: HH }, score = Infinity;
  for (let x = LEFT + 26 + hw; x <= right - hw - 4; x += 10) {
    const near = points.filter(([px]) => Math.abs(px - x) <= hw + 4).map(([, y]) => y);
    if (!near.length) continue;
    const hi = Math.min(...near), lo = Math.max(...near);
    for (const y of [hi - HH - 4, lo + HH + 4]) {
      if (y - HH < top - 2 || y + HH > bottom + 2) continue;
      const hits = avoid.filter((b) => Math.abs(b.x - x) < b.hw + hw + 4 && Math.abs(b.y - y) < b.hh + HH).length;
      const s = lo - hi + 40 * hits + (y > lo ? 3 : 0);
      if (s < score - 0.5) [best, score] = [{ x, y, hw, hh: HH }, s];
    }
  }
  return best;
}

const wrap180 = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;

/** 고도·시차각 그래프 (배경과 곡선). 반환한 scale로 지금 시각 표시를 맞춘다 */
export function mountChartSvg(p: MountParams, o: { hours?: number; width?: number; height?: number; title?: string } = {}): { svg: string; scale: MountChartScale } {
  const hours = o.hours ?? 12, width = Math.round(o.width ?? 900), height = Math.round(o.height ?? 200), title = o.title ?? '고도와 시차각';
  const left = LEFT, right = width - RIGHT_PAD;
  const ALT = { top: HEAD, bottom: Math.round(HEAD + (height - HEAD - MID - FOOT) * 0.52) };
  const Q = { top: ALT.bottom + MID, bottom: height - FOOT };
  const span = hours * 3600;
  const x = (t: number) => left + (t / span) * (right - left);
  const scale: MountChartScale = {
    hours, x, top: ALT.top, mid: Q.top - 6, bottom: Q.bottom,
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
  const hline = (y: number, stroke: string, w = 1) => el('line', { x1: left, y1: y, x2: right, y2: y, stroke, 'stroke-width': w });
  const tick = (y: number, v: number, plus = '') => text(left - 7, y + 4, (v < 0 ? '−' : v > 0 ? plus : '') + Math.abs(v) + '°', { 'text-anchor': 'end', fill: MUTED, 'font-size': 12 });
  /** 눈금 글자가 서로 붙지 않는 가장 촘촘한 간격 */
  const spacing = (pxPerDeg: number, steps: number[]) => steps.find((v) => v * pxPerDeg >= 17) ?? steps[steps.length - 1];
  const name = (b: Box, s: string, fill: string) => text(b.x, b.y + 4.5, s, { 'text-anchor': 'middle', fill, 'font-size': 13, 'font-weight': 700, ...halo() });

  // 고도 칸. 지평선 아래는 회색
  body.push(el('rect', { x: left, y: ay(0), width: right - left, height: Math.max(0, ALT.bottom - ay(0)), fill: SURFACE }));
  const altStep = spacing((ALT.bottom - ALT.top) / (90 - a0), [30, 45, 90]);
  for (let v = altStep; v <= 90; v += altStep) body.push(hline(ay(v), LINE), tick(ay(v), v));
  body.push(hline(ay(0), HORIZONTAL), tick(ay(0), 0));
  if (a0 <= -30 && ay(a0) - ay(0) >= 17) body.push(tick(ay(a0), a0));
  // 시차각 칸
  const qStep = spacing((Q.bottom - Q.top) / (q1 - q0), [45, 90, 180, 360]);
  for (let v = Math.ceil(q0 / qStep) * qStep; v <= q1; v += qStep) body.push(hline(qy(v), v === 0 ? BORDER : LINE), tick(qy(v), v, '+'));

  // 남중 (H = 0, 360°, …). 곡선이 가장 높은 때라 이름은 칸 위에, 지금 시각 표시와 겹치지 않게 선 옆에 쓴다
  const lines: Box[] = [];
  for (let k = Math.ceil(p.h0Deg / 360); ; k++) {
    const t = ((360 * k - p.h0Deg) / 360) * SIDEREAL_DAY_S;
    if (t > span) break;
    const end = x(t) > right - 40;
    lines.push({ x: x(t), y: 0, hw: 0, hh: height });
    body.push(el('line', { x1: x(t), y1: 5, x2: x(t), y2: Q.bottom, stroke: BORDER }),
      text(x(t) + (end ? -8 : 8), ALT.top - 7, '남중', { 'text-anchor': end ? 'end' : 'start', fill: INK, 'font-size': 12 }));
  }
  const altPts = alt.map(([t, a]): [number, number] => [x(t), ay(a)]);
  body.push(el('path', { d: pathD(altPts), fill: 'none', stroke: HORIZONTAL, 'stroke-width': 2.5 }));
  for (const s of qSegs) body.push(el('path', { d: pathD(s), fill: 'none', stroke: INK, 'stroke-width': 2.5 }));

  // 이름은 곡선 옆에 바로 쓴다
  const taken: Box[] = [...lines, { x: 0, y: ay(0), hw: width, hh: 0 }];
  const band = ALT.bottom - ay(0);
  if (altMin < 0 && band >= 12) {
    // 고도 곡선과 가장 덜 겹치는 자리. 같으면 오른쪽을 고른다
    const hw = 34, y = ay(0) + Math.min(band / 2, 12);
    let at = right - 6 - hw, room = -1;
    for (let cx = at; cx >= left + 6 + hw && room < 14; cx -= 12) {
      const near = Math.min(...altPts.filter(([px]) => Math.abs(px - cx) <= hw + 4).map(([, py]) => Math.abs(py - y)));
      if (near > room) [at, room] = [cx, near];
    }
    taken.push({ x: at, y, hw, hh: HH });
    body.push(text(at, y + 4, '지평선 아래', { 'text-anchor': 'middle', fill: MUTED, 'font-size': 12, ...halo(SURFACE) }));
  }
  body.push(name(besideCurve(altPts, 14, ALT.top, ALT.bottom, right, taken), '고도', HORIZONTAL));
  const wide = q0 < -180 || q1 > 180;
  const qName = !qSegs.length ? '시차각 q (정할 수 없음)' : wide ? '시차각 q (풀어서 이음)' : '시차각 q';
  body.push(name(besideCurve(qSegs.flat(), qName.length > 5 ? 70 : 28, Q.top, Q.bottom, right, lines), qName, INK));

  // 시간 축
  const every = width < 400 ? 6 : width < 600 ? 4 : 2;
  body.push(hline(Q.bottom, INK));
  for (let h = 0; h <= hours; h += every) {
    body.push(el('line', { x1: x(h * 3600), y1: Q.bottom, x2: x(h * 3600), y2: Q.bottom + 5, stroke: INK }),
      text(x(h * 3600), Q.bottom + 18, h + ' h', { 'text-anchor': 'middle', fill: MUTED, 'font-size': 12 }));
  }
  body.push(text(left + 16, Q.bottom + 18, '경과 시간', { fill: MUTED, 'font-size': 12 }));
  body.push(el('g', { class: 'mount-cursor' }));
  return { svg: svgDoc({ width, height, title, body }), scale };
}

/** 지금 시각, 노출 구간, 기준 시각 표시 */
export function mountCursorSvg(sc: MountChartScale, t: number, exposureSec: number, refT: number): string {
  const out: string[] = [];
  const now = sc.x(t), ref = sc.x(refT);
  if (exposureSec > 0) {
    const end = sc.x(Math.min(sc.hours * 3600, t + exposureSec));
    out.push(el('rect', { x: now, y: sc.top, width: Math.max(1.5, end - now), height: sc.bottom - sc.top, fill: ACCENT, 'fill-opacity': 0.16 }));
  }
  const flip = ref > sc.x(sc.hours * 3600) - 36;
  out.push(el('line', { x1: ref, y1: sc.top, x2: ref, y2: sc.bottom, stroke: INK }),
    el('line', { x1: now, y1: sc.top - 6, x2: now, y2: sc.bottom, stroke: ACCENT, 'stroke-width': 2 }),
    el('path', { d: pathD([[now - 5.5, sc.top - 15], [now + 5.5, sc.top - 15], [now, sc.top - 4]], true), fill: ACCENT }),
    text(ref + (flip ? -6 : 6), sc.mid, '기준', { 'text-anchor': flip ? 'end' : 'start', fill: INK, 'font-size': 12, ...halo() }));
  return out.join('');
}
