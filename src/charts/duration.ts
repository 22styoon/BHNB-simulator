import { durationCurve, type DiurnalProfile, type Period } from '../engine/duration';
import { fmtSigned } from '../engine/coord-arcs';
import { ACCENT, BORDER, HORIZONTAL, INK, LINE, MUTED, PAPER_BG } from '../views/palette';
import { el, num, pathD, svgDoc, text } from './svg';

/** 비교할 위도. 위도가 높을수록 짙은 회색이고, 이름은 곡선 위에 적는다 */
export const COMPARISONS = [
  { lat: 0, color: '#888989' }, { lat: 30, color: '#76787a' }, { lat: 45, color: '#646668' },
  { lat: 60, color: '#525457' }, { lat: 90, color: '#404245' },
];
type Point = [number, number];
const line = (x1: number, y1: number, x2: number, y2: number, stroke: string, width = 1) =>
  el('line', { x1, y1, x2, y2, stroke, 'stroke-width': width });
const point = (cx: number, cy: number, stroke: string, fill = PAPER_BG, r = 3.5) =>
  el('circle', { cx, cy, r, stroke, fill, 'stroke-width': 1.6 });
const angle = (deg: number) => (deg < 0 ? '−' : deg > 0 ? '+' : '') + Math.abs(deg) + '°';

function axes(width: number, height: number, duration: boolean) {
  const left = 42, right = width - 20, top = duration ? 24 : 10, bottom = height - 42;
  const extent = duration ? 90 : 180;
  const x = (v: number) => left + (v + extent) / (2 * extent) * (right - left);
  const y = (v: number) => bottom - (duration ? v / 24 : (v + 90) / 180) * (bottom - top);
  const fromX = (px: number) => Math.max(-extent, Math.min(extent, ((px - left) * 2 / (right - left) - 1) * extent));
  const body: string[] = [];
  const yt = duration ? [0, 6, 12, 18, 24] : [-90, -45, 0, 45, 90];
  for (const v of yt) {
    body.push(line(left, y(v), right, y(v), LINE), line(left - 5, y(v), left, y(v), INK),
      text(left - 9, y(v) + 4, duration ? v + ' h' : angle(v), { 'text-anchor': 'end' }));
  }
  const divs = width < 350 ? 2 : 3;
  for (let i = -divs; i <= divs; i++) {
    const v = i * extent / divs;
    body.push(line(x(v), top, x(v), bottom, i ? LINE : BORDER), line(x(v), bottom, x(v), bottom + 5, INK),
      text(x(v), bottom + 18, angle(v)));
  }
  body.push(line(left, top, left, bottom, INK), line(left, bottom, right, bottom, INK),
    text(x(0), height - 5, duration ? '적위 δ' : '시간각 H', { fill: INK, class: duration ? 'plot-name dec-label' : 'plot-name' }));
  function finish(title: string) {
    body.push(el('path', { class: 'plot-guides', fill: 'none', stroke: ACCENT, 'stroke-width': 1.2 }),
      el('circle', { class: 'plot-current', r: 5, fill: ACCENT, stroke: PAPER_BG, 'stroke-width': 2 }));
    return { svg: svgDoc({ width, height, title, body }), x, y, left, bottom, fromX };
  }
  return { x, y, left, right, top, bottom, body, finish };
}

/** 배경 분류는 항상 실제 지평선 기준, 곡선은 선택한 h₀ 기준이다. */
export function durationPlot(width: number, height: number, latDeg: number, limitDeg: number, period: Period, comparisons: number[]) {
  const { x, y, left, right, top, bottom, body, finish } = axes(width, height, true);
  const edge = 90 - latDeg;
  function band(from: number, to: number, label: string, shade: number) {
    const w = x(to) - x(from);
    if (w <= 0) return;
    body.unshift(el('rect', { x: x(from), width: w, y: top, height: bottom - top, fill: INK, opacity: shade }));
    // 칸이 좁아도 이름이 그림 밖으로 나가지 않게
    const mid = Math.max(left + 6, Math.min(right - 4, x((from + to) / 2)));
    body.push(text(mid, top - 9, label, { fill: INK, class: 'plot-name' }));
  }
  band(-90, -edge, '뜨지 않음', 0.13);
  band(edge, 90, '주극성', 0.05);
  if (edge > 0) body.push(text(x(0), top - 9, '출몰성', { fill: INK, class: 'plot-name' }));
  for (const v of [-edge, edge]) {
    if (edge > 0 && edge < 90) body.push(line(x(v), top, x(v), bottom, BORDER));
  }

  const drawn: { name: string; points: Point[]; selected: boolean }[] = [];
  function curve(lat: number, color: string, selected: boolean) {
    const values = durationCurve(lat, limitDeg, period);
    const style = { class: selected ? undefined : 'compare-curve', stroke: color, 'stroke-width': selected ? 2.8 : 1.6, fill: 'none' };
    const coords = values.map(({ decDeg, seconds }): Point => [x(decDeg), y(seconds / 3600)]);
    drawn.push({ name: lat + '°', points: coords.filter((_, i) => i % 5 === 0), selected });
    // 극점에서 생기는 불연속을 사선으로 잇지 않는다. 빈 점은 극한, 채운 점은 실제 값이다.
    if (lat === 90) {
      const end = coords.at(-1)!;
      body.push(el('path', { ...style, d: pathD([coords[0], [x(limitDeg), bottom]]) + pathD([[x(limitDeg), end[1]], end]) }),
        point(x(limitDeg), bottom, color), point(x(limitDeg), end[1], color, color));
      return;
    }
    if (limitDeg === lat) {
      const pole = coords.at(-1)!;
      const half = (pole[1] + bottom) / 2;
      coords[coords.length - 1] = [pole[0], half];
      body.push(point(pole[0], pole[1], color, color));
      if (lat === 0) {
        body.push(point(coords[0][0], coords[0][1], color, color));
        coords[0] = [coords[0][0], half];
      }
    }
    body.push(el('path', { ...style, d: pathD(coords) }));
    if (lat === limitDeg) {
      body.push(point(...coords.at(-1)!, color));
      if (lat === 0) body.push(point(...coords[0], color));
    }
  }
  for (const { lat, color } of COMPARISONS) {
    if (comparisons.includes(lat) && lat !== latDeg) curve(lat, color, false);
  }
  curve(latDeg, INK, true);
  if (drawn.length > 1) {
    for (const [i, [px, py]] of nameSpots(drawn, left, right, top, bottom).entries()) {
      body.push(text(px, py + 4, drawn[i].name, { fill: INK, class: drawn[i].selected ? 'plot-name plot-main' : 'plot-name' }));
    }
  }
  return finish('적위에 따른 기준 고도 이상 체류 시간');
}

/**
 * 곡선마다 이름을 적을 자리. 등고선의 숫자처럼 선 위에 적되 다른 곡선에서 가장 먼 곳을 고른다.
 * 지금 위도의 곡선은 현재점이 그 위를 지나가므로 이름을 선 옆에 둔다.
 */
function nameSpots(curves: { points: Point[]; selected: boolean }[], left: number, right: number, top: number, bottom: number): Point[] {
  const far = ([ax, ay]: Point, [bx, by]: Point) => Math.hypot((ax - bx) * 0.7, (ay - by) * 1.2);
  const spots: Point[] = [];
  for (const c of curves) {
    let best: Point = c.points[0], most = -1;
    for (let i = 0; i < c.points.length; i += 4) {
      const [px, py] = c.points[i];
      // 0시간과 24시간에서는 여러 곡선이 한 줄로 겹치므로 줄 안쪽에 적는다
      const flat = py < top + 2 ? 14 : py > bottom - 2 ? -14 : 0;
      const rise = (c.points[i - 1] ?? c.points[i])[1] - (c.points[i + 1] ?? c.points[i])[1];
      const beside = Math.abs(rise) < 0.5 ? 0 : Math.sign(rise) * 22;
      const at: Point = c.selected ? [px + beside, py + (flat || (beside ? 9 : 15))] : [px, py + flat];
      if (at[0] < left + 30 || at[0] > right - 30 || at[1] < top + 10 || at[1] > bottom - 10) continue;
      let room = 60;
      for (const other of curves) if (other !== c) for (const q of other.points) room = Math.min(room, far(at, q));
      for (const q of spots) room = Math.min(room, far(at, q) * 0.6);
      if (flat) room *= c.selected ? 0.3 : 0.6;
      if (room > most) [best, most] = [at, room];
    }
    spots.push(best);
  }
  return spots;
}

export function altitudePlot(width: number, height: number, profile: DiurnalProfile, limitDeg: number) {
  const { x, y, left, right, body, finish } = axes(width, height, false);
  const { crossingDeg, touchDeg } = profile.horizon;
  // 이름은 곡선이 지나지 않는 쪽에 적는다
  const clear = (deg: number) => (profile.horizon.minAltDeg < deg && deg < 75 ? -7 : 17);
  const level = (deg: number, name: string, weight: number, end: boolean) => body.push(
    line(left, y(deg), right, y(deg), HORIZONTAL, weight),
    // 하중천에서 접하면 왼쪽 끝에 접점의 이름이 있다
    text(end ? right - 2 : left + (touchDeg === 180 ? 48 : 6), y(deg) + clear(deg), name,
      { fill: HORIZONTAL, class: 'plot-name', 'text-anchor': end ? 'end' : 'start' }));
  for (const { above, points } of profile.segments) {
    const coords = points.map((pt): Point => [x(pt.hourDeg), y(pt.altDeg)]);
    if (above) {
      body.push(el('path', {
        d: pathD([...coords, [coords.at(-1)![0], y(limitDeg)], [coords[0][0], y(limitDeg)]], true),
        fill: INK, opacity: 0.07,
      }));
    }
  }
  level(0, '지평선', 1.8, false);
  if (limitDeg > 0) level(limitDeg, `기준 고도 ${limitDeg}°`, 1.2, true);
  for (const { above, points } of profile.segments) {
    body.push(el('path', {
      d: pathD(points.map((pt): Point => [x(pt.hourDeg), y(pt.altDeg)])), fill: 'none',
      stroke: above ? INK : MUTED, 'stroke-width': above ? 2.8 : 1.6,
    }));
  }
  function event(h: number, name: string) {
    const shift = h === 0 ? 0 : Math.sign(h) * (Math.abs(h) > 145 ? -9 : 9);
    body.push(point(x(h), y(0), INK),
      text(x(h) + shift, y(0) + (touchDeg === 0 ? -10 : 18), name,
        { fill: INK, class: 'plot-name plot-main', 'text-anchor': shift < 0 ? 'end' : shift > 0 ? 'start' : 'middle' }));
  }
  if (crossingDeg !== null) {
    event(-crossingDeg, '출');
    event(crossingDeg, '몰');
  } else if (touchDeg !== null) {
    event(touchDeg, '접점');
    if (touchDeg === 180) event(-180, '접점');
  }
  if (limitDeg > 0) {
    const { crossingDeg: cross, touchDeg: touch } = profile.limit;
    const events = cross !== null ? [-cross, cross] : touch === null ? [] : touch === 0 ? [0] : [-180, 180];
    for (const h of events) body.push(point(x(h), y(limitDeg), HORIZONTAL));
  }
  return finish('시간각에 따른 고도와 출몰 시점');
}

/** 재생 중에는 그래프 전체를 만들지 않고 점과 보조선만 이동한다. */
export function mountPlot(container: HTMLElement, plot: ReturnType<typeof durationPlot>, select: (angle: number) => void) {
  container.innerHTML = plot.svg;
  const dot = container.querySelector('.plot-current')!;
  const guides = container.querySelector('.plot-guides')!;
  const decLabel = container.querySelector('.dec-label');
  const max = Number(container.getAttribute('aria-valuemax'));
  container.onkeydown = e => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const angle = Number(container.getAttribute('aria-valuenow'));
    const step = e.shiftKey ? 10 : 0.1;
    const options: Record<string, number> = {
      ArrowLeft: angle - step, ArrowDown: angle - step,
      ArrowRight: angle + step, ArrowUp: angle + step,
      Home: -max, End: max, PageUp: angle + 10, PageDown: angle - 10,
    };
    if (!Object.hasOwn(options, e.key)) return;
    e.preventDefault();
    select(Math.max(-max, Math.min(max, Math.round(options[e.key] * 10) / 10)));
  };
  function seek(e: PointerEvent) {
    const v = plot.fromX(e.clientX - container.getBoundingClientRect().left);
    select(Math.round(v * 10) / 10);
  }
  // 터치로 아래 그래프까지 스크롤하는 동안에는 천체를 이동시키지 않는다.
  let touch: { x: number; y: number } | null = null;
  container.onpointerdown = e => {
    if (e.button !== 0 || !e.isPrimary) return;
    container.setPointerCapture(e.pointerId);
    if (e.pointerType === 'touch') touch = { x: e.clientX, y: e.clientY };
    else seek(e);
  };
  container.onpointermove = e => {
    if (!container.hasPointerCapture(e.pointerId)) return;
    if (touch) {
      if (Math.abs(e.clientX - touch.x) < Math.max(6, Math.abs(e.clientY - touch.y))) return;
      touch = null;
    }
    seek(e);
  };
  container.onpointerup = e => {
    if (touch && Math.hypot(e.clientX - touch.x, e.clientY - touch.y) < 6) seek(e);
    touch = null;
  };
  container.onpointercancel = () => { touch = null; };
  return (angle: number, value: number) => {
    const x = num(plot.x(angle)), y = num(plot.y(value));
    container.setAttribute('aria-valuenow', angle.toFixed(1));
    container.setAttribute('aria-valuetext', decLabel
      ? `적위 ${fmtSigned(angle)}, 체류 시간 ${value.toFixed(2)}시간`
      : `시간각 ${fmtSigned(angle)}, 고도 ${fmtSigned(value)}`);
    dot.setAttribute('cx', x);
    dot.setAttribute('cy', y);
    if (decLabel) decLabel.textContent = '적위 δ ' + fmtSigned(angle);
    guides.setAttribute('d', `M${plot.left} ${y}H${x}V${plot.bottom}`);
  };
}
