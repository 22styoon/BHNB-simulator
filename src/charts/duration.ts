import { durationCurve, type DiurnalProfile, type Period } from '../engine/duration';
import { fmtSigned } from '../engine/coord-arcs';
import { el, num, pathD, svgDoc, text } from './svg';

export const TRACK = {
  above: '#99d7dd', below: '#9aa9c5', current: '#f3c27a', horizon: '#8bddab',
  limit: '#d4acff', equator: '#78bdff', transit: '#eef3fc',
};
export const COMPARISONS = [
  { lat: 0, color: '#b2c2d6' }, { lat: 30, color: '#87b4ff' }, { lat: 45, color: '#f5a8cf' },
  { lat: 60, color: '#b8d980' }, { lat: 90, color: '#d2b0ff' },
];
const line = (x1: number, y1: number, x2: number, y2: number, stroke: string, dash?: string) =>
  el('line', { x1, y1, x2, y2, stroke, 'stroke-dasharray': dash });
const point = (cx: number, cy: number, stroke: string, fill = 'var(--chart)', r = 3.5) =>
  el('circle', { cx, cy, r, stroke, fill, 'stroke-width': 1.7 });
const angle = (deg: number) => (deg < 0 ? '−' : deg > 0 ? '+' : '') + Math.abs(deg) + '°';

function axes(width: number, height: number, duration: boolean) {
  const left = 40, right = width - 23, top = duration ? 28 : 14, bottom = height - 43;
  const extent = duration ? 90 : 180;
  const x = (v: number) => left + (v + extent) / (2 * extent) * (right - left);
  const y = (v: number) => bottom - (duration ? v / 24 : (v + 90) / 180) * (bottom - top);
  const fromX = (px: number) => Math.max(-extent, Math.min(extent, ((px - left) * 2 / (right - left) - 1) * extent));
  const body: string[] = [];
  const yt = duration ? [0, 6, 12, 18, 24] : [-90, -45, 0, 45, 90];
  for (const v of yt) {
    const major = v === (duration ? 12 : 0);
    body.push(line(left, y(v), right, y(v), major ? '#66778b' : '#293849', major ? '4 3' : undefined),
      text(left - 8, y(v) + 4, duration ? v + ' h' : angle(v), { 'text-anchor': 'end' }));
  }
  const divs = width < 350 ? 2 : 3;
  for (let i = -divs; i <= divs; i++) {
    const v = i * extent / divs;
    body.push(line(x(v), top, x(v), bottom, i ? '#293849' : '#66778b', i ? undefined : '4 3'),
      text(x(v), bottom + 17, angle(v)));
  }
  body.push(text(x(0), height - 5, duration ? '적위 δ' : '시간각 H', {
    fill: 'var(--text)', class: duration ? 'dec-label' : undefined,
  }));
  function finish(title: string) {
    body.push(el('path', { class: 'plot-guides', fill: 'none', stroke: TRACK.current, 'stroke-dasharray': '4 3' }),
      el('circle', { class: 'plot-current', r: 5, fill: TRACK.current, stroke: 'var(--chart)', 'stroke-width': 2 }));
    return { svg: svgDoc({ width, height, title, body }), x, y, left, bottom, fromX };
  }
  return { x, y, left, right, top, bottom, body, finish };
}

/** 배경 분류는 항상 실제 지평선 기준, 곡선은 선택한 h₀ 기준이다. */
export function durationPlot(width: number, height: number, latDeg: number, limitDeg: number, period: Period, comparisons: number[]) {
  const { x, y, top, bottom, body, finish } = axes(width, height, true);
  const edge = 90 - latDeg;
  function band(from: number, to: number, label: string, color: string) {
    const w = x(to) - x(from);
    if (w <= 0) return;
    body.unshift(el('rect', { x: x(from), width: w, y: top, height: bottom - top, fill: color, opacity: 0.09 }));
    const center = x((from + to) / 2);
    const mid = from === -90 ? Math.max(x(-90) + 14, center) : Math.min(x(90) - 8, center);
    body.push(text(mid, top - 10, label, { fill: color }));
  }
  band(-90, -edge, '뜨지 않음', '#e7a9c7');
  band(edge, 90, '주극성', '#8bddab');
  if (edge > 0) body.push(text(x(0), top - 10, '출몰성'));
  for (const v of [-edge, edge]) {
    if (edge > 0 && edge < 90) body.push(line(x(v), top, x(v), bottom, '#637589', '2 4'));
  }

  function curve(lat: number, color: string, selected: boolean) {
    const values = durationCurve(lat, limitDeg, period);
    const stroke = { stroke: color, 'stroke-width': selected ? 2.6 : 1.7, fill: 'none', 'stroke-dasharray': selected ? undefined : '6 4' };
    const coords = values.map(({ decDeg, seconds }): [number, number] => [x(decDeg), y(seconds / 3600)]);
    // 극점에서 생기는 불연속을 사선으로 잇지 않는다. 빈 점은 극한, 채운 점은 실제 값이다.
    if (lat === 90) {
      const end = coords.at(-1)!;
      body.push(el('path', { ...stroke, d: pathD([coords[0], [x(limitDeg), bottom]]) + pathD([[x(limitDeg), end[1]], end]) }),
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
    body.push(el('path', { ...stroke, d: pathD(coords) }));
    if (lat === limitDeg) {
      body.push(point(...coords.at(-1)!, color));
      if (lat === 0) body.push(point(...coords[0], color));
    }
  }
  for (const { lat, color } of COMPARISONS) {
    if (comparisons.includes(lat) && lat !== latDeg) curve(lat, color, false);
  }
  curve(latDeg, TRACK.above, true);
  return finish('적위에 따른 기준 고도 이상 체류 시간');
}

export function altitudePlot(width: number, height: number, profile: DiurnalProfile, limitDeg: number) {
  const { x, y, left, right, body, finish } = axes(width, height, false);
  body.push(line(left, y(0), right, y(0), TRACK.horizon));
  if (limitDeg > 0) {
    body.push(line(left, y(limitDeg), right, y(limitDeg), TRACK.limit, '5 4'),
      text(right - 2, y(limitDeg) + (limitDeg > 70 ? 16 : -7), 'h₀ ' + limitDeg + '°',
        { fill: TRACK.limit, 'text-anchor': 'end', class: 'plot-caption' }));
  }
  for (const { above, points } of profile.segments) {
    const coords = points.map((pt): [number, number] => [x(pt.hourDeg), y(pt.altDeg)]);
    if (above) {
      body.push(el('path', {
        d: pathD([...coords, [coords.at(-1)![0], y(limitDeg)], [coords[0][0], y(limitDeg)]], true),
        fill: TRACK.above, opacity: 0.13,
      }));
    }
    body.push(el('path', {
      d: pathD(coords), fill: 'none', stroke: above ? TRACK.above : TRACK.below,
      'stroke-width': above ? 2.6 : 2, 'stroke-dasharray': above ? undefined : '6 4',
    }));
  }
  const { crossingDeg, touchDeg } = profile.horizon;
  function event(h: number, name: string) {
    const shift = h === 0 ? 0 : Math.sign(h) * (Math.abs(h) > 145 ? -9 : 9);
    body.push(point(x(h), y(0), TRACK.horizon),
      text(x(h) + shift, y(0) + (touchDeg === 0 ? -10 : 18), name,
        { fill: TRACK.horizon, class: 'plot-caption', 'text-anchor': shift < 0 ? 'end' : shift > 0 ? 'start' : 'middle' }));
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
    for (const h of events) body.push(point(x(h), y(limitDeg), TRACK.limit));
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
