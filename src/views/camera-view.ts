import { CENTER, HEIGHT, WIDTH, type Capture, type stack } from '../engine/camera';
import { altitude, type Target } from '../engine/observation';
import { prediction, type Aperture } from '../engine/photometry';
import { localParts, type AppState } from '../state';

const green = '#70ebc4', orange = '#ffcb70', blue = '#87b8ff', muted = '#a6b7d8';
const text = (x: number, y: number, value: string, anchor = 'middle', color = muted) =>
  `<text x="${x}" y="${y}" font-size="16" text-anchor="${anchor}" fill="${color}">${value}</text>`;
const grid = (x: number, y: number, u: number, v: number, color = '#3a5067') =>
  `<path d="M${x},${y}L${u},${v}" stroke="${color}" stroke-width="1"/>`;

function plot(values: number[], color: string, X: (i:number) => number, Y: (v:number) => number) {
  return `<polyline fill="none" stroke="${color}" stroke-width="3.5" stroke-linejoin="round"
    points="${values.map((v, i) => X(i)+','+Y(v)).join(' ')}"/>`;
}

export function altitudePlot(state: AppState, target: Target) {
  const snap = state.snapshot;
  const X = (t: number) => 60 + t * 7.6;
  const Y = (v: number) => 217 - v * 1.9;
  const now = localParts(state);
  const series = [target.direction, snap.bodies.Sun.dirEq, snap.bodies.Moon.dirEq].map((v) =>
    Array.from({ length: 97 }, (_, t) => altitude(v, snap.lstDeg + t * 3.76027, state.location.lat)));
  let body = '<rect x="60" y="46" width="730" height="342" fill="#23394e"/>';
  for (let t = 0; t < 96; t++) {
    if (series[1][t] < -18) body += `<rect x="${X(t)}" y="46" width="7.7" height="342" fill="#102536"/>`;
  }
  for (let alt=-90; alt<=90; alt+=30) {
    body += text(50, Y(alt)+5, alt+'°','end') + grid(60,Y(alt),X(96),Y(alt),alt === 0 ? '#8399b9' : '#3a5067');
  }
  for (let t=0; t<=96; t+=12) {
    body += grid(X(t),46,X(t),388) + (t % 24 ? '<g class="minor-time">' : '<g>') + text(X(t),420,`${(now.h + t/4)%24}:${String(now.mi).padStart(2,'0')}`) + '</g>';
  }
  const colors = [green, orange, blue];
  series.forEach((values, i) => {
    body += plot(values, colors[i], X, Y) + text(60+i*175,22,'━  '+['관측 대상','태양','달'][i],'start',colors[i]);
  });
  return `<svg viewBox="0 0 846 448" role="img" aria-label="현재 시각부터 24시간 동안의 예상 고도">${body}</svg>`;
}

export function snrPlot(shot: Capture, radius: number, frames: boolean, n: number) {
  const { camera: c } = shot.exposure;
  const model = prediction(shot, radius);
  const maxX = frames ? Math.max(4, shot.raw.length) : c.seconds * 2;
  const value = (x: number) => frames ? model.snr(c.seconds, x) : model.snr(x, n);
  const maxY = Math.max(1, value(maxX) * 1.12);
  const X = (x: number) => 65 + x / maxX * 438;
  const Y = (y: number) => 172 - y/maxY*146;
  const mark = frames ? n : c.seconds;
  const steps = 64;
  // 장수는 셀 수 있는 값이라 눈금도 정수로 둔다 (5장일 때 1.25장이 나오지 않게)
  const tick = frames ? [1,2,5,10].find((s) => maxX/s <= 5) ?? 10 : maxX/4;
  let body = '';
  for (let x=0; x<=maxX*1.0001; x+=tick) body += text(X(x),197, String(+x.toPrecision(3))) + grid(X(x),26,X(x),172);
  for (let i=0; i<=4; i++) {
    const y = maxY * i / 4;
    body += text(56,Y(y)+5,String(+y.toPrecision(3)), 'end') + grid(65,Y(y),503,Y(y));
  }
  body += plot(Array.from({ length: steps+1 }, (_, i) => value(i*maxX/steps)),green,i=>X(i*maxX/steps),Y)
    + grid(X(mark),Y(value(mark)),X(mark),172,orange)
    + `<circle cx="${X(mark)}" cy="${Y(value(mark))}" r="6" fill="${orange}"/>`;
  return `<svg viewBox="0 0 536 210" role="img" aria-label="예상 신호 대 잡음비 그래프">${body}</svg>`;
}

export function sensorPanel(id: string, title: string, interactive = false) {
  return `<figure class="sensor"><figcaption>${title}</figcaption>
    <div class="sensor-image"><canvas data-image="${id}" width="${WIDTH}" height="${HEIGHT}"
    aria-label="${title}" ${interactive ? 'tabindex="0"' : ''}></canvas>
    <svg viewBox="0 0 ${WIDTH} ${HEIGHT}" aria-hidden="true"></svg></div>
    <output class="probe">영상에 포인터를 올려 화소값을 확인하세요.</output></figure>`;
}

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
    buffer.data[k] = result.saturated[j] ? 255 : level;
    buffer.data[k+1] = result.saturated[j] ? 104 : level;
    buffer.data[k+2] = result.saturated[j] ? 75 : level;
    buffer.data[k+3] = 255;
  }
  ctx.putImageData(buffer, 0, 0);
  const overlay = canvas.nextElementSibling!;
  overlay.innerHTML = ap ? [ap.radius, ap.radius+3, ap.radius+8].map((r,i) =>
    `<circle cx="${ap.x+0.5}" cy="${ap.y+0.5}" r="${r}" fill="none" stroke="${i ? green : orange}"
     stroke-width="1.5" vector-effect="non-scaling-stroke" stroke-dasharray="${i ? '4 3' : 'none'}"/>`).join('') : '';
  const probe = canvas.closest('figure')!.querySelector('output')!;
  function inspect(x: number, y: number) {
    const j = y*WIDTH+x;
    probe.textContent = `x ${x}  ·  y ${y}   /   ${result.image[j].toFixed(1)} ADU${result.saturated[j] ? '  ·  포화' : ''}`;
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
