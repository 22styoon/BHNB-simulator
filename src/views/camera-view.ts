import { el, esc, num, pathD, text } from '../charts/svg';
import { CENTER, HEIGHT, WIDTH, type Capture, type stack } from '../engine/camera';
import type { Vec3 } from '../engine/coords';
import { altitude, type Target } from '../engine/observation';
import { prediction, type Aperture } from '../engine/photometry';
import { localParts, type AppState } from '../state';
import { ACCENT, HORIZONTAL, INK, MAP_FONT, MUTED, ON_PHOTO, PAPER_BG, SOLAR } from './palette';

/** 그래프는 화면에 1:1로 그려 글자 크기를 지킨다. 그래서 크기가 바뀌면 다시 그려야 한다 */
const graphic = (width: number, height: number, title: string, body: string) =>
  `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${esc(MAP_FONT)}" font-size="13"
    role="img" aria-label="${title}">${body}</svg>`;
const label = (x: number, y: number, value: string, anchor = 'middle', color: string = MUTED, bold = false) =>
  text(x, y, value, { 'text-anchor': anchor, fill: color, 'font-weight': bold && 700 });
const line = (x1: number, y1: number, x2: number, y2: number, stroke: string, width = 1) =>
  el('path', { d: `M${num(x1)} ${num(y1)}L${num(x2)} ${num(y2)}`, stroke, 'stroke-width': width });
const curve = (points: [number, number][], stroke: string, width: number) =>
  el('path', { d: pathD(points), fill: 'none', stroke, 'stroke-width': width, 'stroke-linejoin': 'round' });
const GRID = 'rgba(21,23,26,0.13)';
/** 13px 글자의 어림 폭 */
const textWidth = (value: string) => [...value].reduce((w, c) => w + (c.charCodeAt(0) > 0x2ff ? 13 : 8), 0);

/** 화면에 적는 값. 천이 넘으면 소수를 버리고 세 자리마다 쉼표를 찍는다 */
export const amount = (n: number | null, digits = 1) =>
  n === null ? '—' : (Math.abs(n) >= 1000 ? Math.round(n).toLocaleString('en-US') : n.toFixed(digits)).replace('-', '−');

type Box = [left: number, top: number, right: number, bottom: number];
const overlap = (a: Box, b: Box) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

/** 하늘의 밝기: 태양이 지평선 위면 낮, 지평선 아래 18°까지는 박명. 회색을 얹는 진하기를 함께 적는다 */
const SKY = [['밤', 0.14], ['박명', 0.06], ['낮', 0]] as const;
/** 종이에 먹을 묽게 얹은 색 */
const tint = (ink: number) => `rgb(${[[250, 21], [250, 23], [247, 26]].map(([paper, dark]) => Math.round(paper + (dark - paper) * ink))})`;
const skyOf = (sunAlt: number) => SKY[sunAlt < -18 ? 0 : sunAlt < 0 ? 1 : 2];

/** 지금부터 24시간 동안의 고도 */
export function altitudePlot(state: AppState, target: Target, width: number, height: number) {
  const snap = state.snapshot;
  const left = 46, right = width - 1, top = 26, bottom = height - 23;
  const STEPS = 480;
  const X = (hours: number) => left + hours / 24 * (right - left);
  const Y = (alt: number) => (top + bottom) / 2 - alt / 180 * (bottom - top);
  const altitudes = (v: Vec3) => Array.from({ length: STEPS + 1 }, (_, i) =>
    altitude(v, snap.lstDeg + i * 24 / STEPS * 15.04107, state.location.lat));
  const sun = altitudes(snap.bodies.Sun.dirEq);

  let body = '';
  for (let i = 1, from = 0; i <= STEPS; i++) {
    const [name, shade] = skyOf(sun[i - 1]);
    if (i < STEPS && skyOf(sun[i])[0] === name) continue;
    const x = X(from * 24 / STEPS), w = X(i * 24 / STEPS) - x;
    if (shade) body += el('rect', { x, y: top, width: w, height: bottom - top, fill: INK, 'fill-opacity': shade });
    if (w > textWidth(name)) body += label(x + w / 2, 16, name);
    from = i;
  }
  body += label(0, 13, '고도', 'start');
  for (let alt = -90; alt <= 90; alt += 30) {
    if (alt) body += line(left, Y(alt), right, Y(alt), GRID) + label(left - 8, Y(alt) + 5, `${alt < 0 ? '−' : ''}${Math.abs(alt)}°`, 'end');
  }
  // 시각 눈금은 정각에 둔다. 왼쪽 끝은 지금이라 바로 옆의 눈금과 글자가 겹치면 눈금의 글자를 뺀다
  const now = localParts(state);
  const start = now.h + now.mi / 60;
  const every = X(3) - X(0) > 36 ? 3 : 6;
  body += label(left, bottom + 17, '지금', 'middle', INK);
  for (let hour = Math.ceil(start / every) * every; hour <= start + 24; hour += every) {
    const x = X(hour - start);
    body += line(x, top, x, bottom, GRID) + line(x, bottom, x, bottom + 5, INK);
    if (x - left > 34) body += label(Math.min(x, right - 14), bottom + 17, `${hour % 24}시`);
  }

  // 대상이 태양이나 달이면 대상의 곡선만 그린다
  const curves = [
    { name: target.name, values: altitudes(target.direction), color: ACCENT, width: 3.5 },
    { name: '태양', values: sun, color: SOLAR, width: 2, id: 'Sun' },
    { name: '달', values: altitudes(snap.bodies.Moon.dirEq), color: INK, width: 1.2, id: 'Moon' },
  ].filter((c) => !c.id || c.id !== target.body)
    .map((c) => ({ ...c, points: c.values.map((v, i): [number, number] => [X(i * 24 / STEPS), Y(v)]) }));
  for (const c of [...curves].reverse()) body += curve(c.points, c.color, c.width);
  // 지평선 아래는 종이색을 얹어 옅게 한다
  body += el('rect', { x: left, y: Y(0), width: right - left, height: bottom - Y(0), fill: PAPER_BG, 'fill-opacity': 0.4 })
    + line(left, Y(0), right, Y(0), HORIZONTAL, 1.5)
    + label(left - 8, Y(0) + 5, '0°', 'end', HORIZONTAL, true) + label(left - 8, Y(0) + 21, '지평선', 'end', HORIZONTAL)
    + line(left, top, left, bottom, INK) + line(left, bottom, right, bottom, INK);

  // 이름은 곡선이 가장 높은 곳 가까이에, 다른 곡선과 이름을 피해서 적는다
  const skyAt = (x: number) => skyOf(sun[Math.round(Math.max(0, Math.min(1, (x - left) / (right - left))) * STEPS)]);
  const taken: Box[] = [[left, Y(0) - 3, right, Y(0) + 3]];
  for (const c of curves) {
    const w = textWidth(c.name), peak = c.values.indexOf(Math.max(...c.values));
    let best: { cost: number; box: Box; at: number } | undefined;
    for (let i = 0; i <= STEPS; i += 5) {
      const [x, y] = c.points[i];
      for (const [dx, dy] of [[-w / 2, -22], [9, -17], [-w - 9, -17], [-w / 2, 7], [9, 2], [-w - 9, 2]]) {
        const box: Box = [x + dx, y + dy, x + dx + w, y + dy + 15];
        const cost = Math.abs(i - peak) + (dy < 0 ? 0 : 12) + (c.values[i] < 0 ? STEPS : 0) + (skyAt(box[0]) === skyAt(box[2]) ? 0 : 60);
        if (best && cost >= best.cost) continue;
        if (box[0] < left + 4 || box[2] > right || box[1] < top || box[3] > bottom || taken.some((t) => overlap(t, box))) continue;
        const near: Box = [box[0] - 3, box[1] - 3, box[2] + 3, box[3] + 3];
        if (curves.some((other) => other.points.some(([px, py]) => overlap([px, py, px, py], near)))) continue;
        best = { cost, box, at: i };
      }
    }
    if (!best) continue;
    taken.push(best.box);
    // 눈금 선이 글자를 뚫지 않게 그 자리의 바탕색을 두른다. 두 바탕에 걸치면 얼룩으로 보이므로 두르지 않는다
    const sky = skyAt(best.box[0]);
    const shade = sky[1] * (c.values[best.at] < 0 ? 0.6 : 1);
    body += text((best.box[0] + best.box[2]) / 2, best.box[1] + 12, c.name, { 'text-anchor': 'middle', fill: c.color, 'font-weight': c === curves[0] && 700,
      stroke: skyAt(best.box[2]) === sky && tint(shade), 'stroke-width': 3, 'stroke-linejoin': 'round', 'paint-order': 'stroke' });
  }
  return graphic(width, height, '지금부터 24시간 동안의 예상 고도', body);
}

/** max를 most칸 이하로 나누는 1, 2, 5 단위의 눈금 간격 */
function tickStep(max: number, most: number) {
  const unit = 10 ** Math.floor(Math.log10(max / most));
  return [1, 2, 5, 10].map((k) => k * unit).find((s) => max / s <= most * 1.0001)!;
}

export function snrPlot(shot: Capture, radius: number, frames: boolean, n: number, width: number, height: number) {
  const { camera: c } = shot.exposure;
  const model = prediction(shot, radius);
  const maxX = frames ? Math.max(4, shot.raw.length) : c.seconds * 2;
  const value = (x: number) => frames ? model.snr(c.seconds, x) : model.snr(x, n);
  const maxY = Math.max(1, value(maxX) * 1.12);
  const right = width - 9, top = 20, bottom = height - 38;
  const rise = tickStep(maxY, Math.max(3, Math.min(5, Math.floor((bottom - top) / 26))));
  const levels = Array.from({ length: Math.floor(maxY / rise) + 1 }, (_, k) => ({ y: k * rise, name: (+(k * rise).toPrecision(3)).toLocaleString('en-US') }));
  const left = Math.max(34, textWidth(levels.at(-1)!.name) + 9);
  const X = (x: number) => left + x / maxX * (right - left);
  const Y = (y: number) => bottom - y / maxY * (bottom - top);
  const format = (v: number) => String(+v.toPrecision(3));
  let body = label(0, 12, 'SNR', 'start') + label(right + 9, height - 4, frames ? '합성 장수(장)' : '한 장의 노출(초)', 'end');
  // 짧은 노출은 숫자가 길다. 글자가 겹치지 않을 때까지 눈금을 줄인다. 장수는 셀 수 있는 값이라 눈금도 정수로 둔다
  let most = 6, step = 0;
  do step = Math.max(frames ? 1 : 0, tickStep(maxX, most)); while (most-- > 1 && X(step) - left < textWidth(format(step)) + 12);
  for (let k = 0; k * step <= maxX * 1.0001; k++) {
    body += line(X(k * step), top, X(k * step), bottom, GRID) + label(X(k * step), bottom + 16, format(k * step));
  }
  for (const { y, name } of levels) body += line(left, Y(y), right, Y(y), GRID) + label(left - 7, Y(y) + 5, name, 'end');
  // 장수가 적을 때 곡선이 가파르므로 왼쪽을 촘촘히 잰다
  const points = Array.from({ length: 65 }, (_, i): [number, number] => [X(maxX * (i / 64) ** 2), Y(value(maxX * (i / 64) ** 2))]);
  const now = frames ? n : c.seconds, name = amount(value(now));
  const x = X(now), y = Y(value(now)), room = x - left > textWidth(name) + 14;
  body += line(left, top, left, bottom, INK) + line(left, bottom, right, bottom, INK) + curve(points, INK, 2)
    + line(x, y, x, bottom, ACCENT, 1.5) + el('circle', { cx: x, cy: y, r: 5, fill: ACCENT })
    + label(room ? x - 9 : x + 10, room ? Math.max(12, y - 8) : Math.min(bottom - 5, y + 17),
      name, room ? 'end' : 'start', ACCENT, true);
  return graphic(width, height, '예상 신호 대 잡음비 그래프', body);
}

/** 사진 한 장: 왼쪽 위에 제목, 겹선 테두리 안에 사진, 아래 여백에 화소값 */
export function sensorPanel(id: string, title: string, interactive = false) {
  const hint = interactive ? '별을 누르거나 방향키로 흰 원을 옮겨요' : '';
  return `<figure class="sensor"><figcaption><b>${title}</b><span class="lab-notice">${hint}</span></figcaption>
    <div class="sensor-image sheet"><canvas data-image="${id}" width="${WIDTH}" height="${HEIGHT}"
    aria-label="${title}${hint && '. ' + hint}" ${interactive ? 'tabindex="0"' : ''}></canvas>
    <svg viewBox="0 0 ${WIDTH} ${HEIGHT}" aria-hidden="true"></svg></div>
    <output class="probe"></output></figure>`;
}

/** 포화된 화소의 색 (r, g, b) */
const SATURATED = [1, 3, 5].map((i) => parseInt(ON_PHOTO.accent.slice(i, i + 2), 16));

export function showFrame(canvas: HTMLCanvasElement, shot: Capture, result: ReturnType<typeof stack>, ap?: Aperture) {
  const ctx = canvas.getContext('2d')!;
  const buffer = ctx.createImageData(WIDTH, HEIGHT);
  // 배경 중앙값은 각 영상에서 빼되, 합성 전후의 대비는 한 장의 잡음 척도로 고정한다.
  const { camera: c } = shot.exposure;
  const sample = result.image.filter((_, k) => k%17 === 0).sort();
  const median = sample[Math.floor(sample.length/2)];
  const sigma = Math.max(0.5, Math.sqrt((shot.model.skyRate+c.dark)*c.seconds + c.readNoise**2) / c.gain);
  for (let j=0; j<result.image.length; j++) {
    const delta = (result.image[j]-median) / sigma;
    const level = 36 + 37 * Math.asinh(delta * 0.44);
    const k = j*4;
    for (let i=0; i<3; i++) buffer.data[k+i] = result.saturated[j] ? SATURATED[i] : level;
    buffer.data[k+3] = 255;
  }
  ctx.putImageData(buffer, 0, 0);
  const overlay = canvas.nextElementSibling!;
  // 실선은 별을 재는 원, 점선 둘은 배경을 재는 고리. 밝은 별 위에서도 보이게 어두운 둘레를 깐다
  overlay.innerHTML = ap ? [ap.radius, ap.radius+3, ap.radius+8].map((r,i) =>
    [[ON_PHOTO.halo, i ? 3.5 : 5], [ON_PHOTO.ink, i ? 1.5 : 2]].map(([stroke, width]) =>
      el('circle', { cx: ap.x+0.5, cy: ap.y+0.5, r, fill: 'none', stroke, 'stroke-width': width,
        'vector-effect': 'non-scaling-stroke', 'stroke-dasharray': i > 0 && '5 4' })).join('')).join('') : '';
  const probe = canvas.closest('figure')!.querySelector('output')!;
  function inspect(x: number, y: number) {
    const j = y*WIDTH+x;
    probe.textContent = `x ${x} · y ${y} · ${result.image[j].toFixed(1)} ADU${result.saturated[j] ? ' · 포화' : ''}`;
  }
  inspect(Math.round(ap?.x ?? CENTER.x), Math.round(ap?.y ?? CENTER.y));
  canvas.onpointermove = (e) => {
    const { x, y } = sensorPosition(canvas, e);
    inspect(x,y);
  };
}

export function sensorPosition(canvas: HTMLCanvasElement, e: MouseEvent) {
  const r = canvas.getBoundingClientRect();
  const x = Math.max(0, Math.min(WIDTH-1, Math.floor((e.clientX-r.left) / r.width * WIDTH)));
  const y = Math.max(0, Math.min(HEIGHT-1, Math.floor((e.clientY-r.top) / r.height * HEIGHT)));
  return { x,y };
}
