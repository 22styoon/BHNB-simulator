// 모듈 D · 모형 실험 ① 위도와 적위에 따른 체류 시간
import { COMPARISONS, altitudePlot, durationPlot, mountPlot } from '../charts/duration';
import { wrap360 } from '../engine/coords';
import { altitudeWindow, diurnalPoint, diurnalProfile, type AltitudeWindow, type DiurnalProfile, type Passage } from '../engine/duration';
import { fmtSigned } from '../engine/coord-arcs';
import { defaultDuration, type AppState } from '../state';
import { angleInput, setupDurationTimeline, syncAngle } from '../ui/duration-timeline';
import { DurationSphere } from '../views/duration-sphere';
import { button, labLayout, metrics, rows, section, select } from './lab-ui';
import { EQUATORIAL, HORIZONTAL, INK, MUTED } from '../views/palette';
import type { LabPage } from './types';

const hours = (seconds: number) => (seconds / 3600).toFixed(2) + '시간';
const percent = (fraction: number) => (fraction * 100).toFixed(1) + '%';
const category: Record<Passage, string> = {
  crosses: '출몰성', above: '주극성', below: '뜨지 않음',
  'touch-lower': '주극성 · 하중천에서 접함', 'touch-upper': '뜨지 않음 · 상중천에서 접함',
  coincident: '항상 지평선에 위치',
};
function angles(window: AltitudeWindow) {
  const { crossingDeg, touchDeg, kind } = window;
  if (crossingDeg !== null) return fmtSigned(-crossingDeg, 2) + ' / ' + fmtSigned(crossingDeg, 2);
  if (touchDeg !== null) return touchDeg + '°에서 접함';
  return kind === 'coincident' ? '항상 일치' : kind === 'above' ? '항상 위' : '항상 아래';
}

const key = (name: string, color: string, style = '') => `<span><i class="key ${style}" style="--key:${color}"></i>${name}</span>`;

export function createDurationLab(state: AppState, root: HTMLElement): LabPage {
  const s = state.duration;
  const ui = labLayout(root, change, click);
  ui.find('.lab-head').hidden = true;
  ui.stage.innerHTML = `<section class="duration-sky">
    <div class="duration-head"><h3>천구 모형</h3><span class="star-class"></span>
      <button class="plain" data-action="view" title="천구 모형을 처음 방향으로">처음 방향으로</button></div>
    <div class="sheet"><canvas tabindex="0" title="끌거나 방향키로 천구 회전" aria-label="천구의 일주권과 출몰 지점. 끌거나 방향키로 돌려요."></canvas></div>
    <div class="legend">
      <span><b>일주권</b>${key('<span class="above-name"></span>', INK, 'thick')}${key('<span class="below-name"></span>', MUTED)}</span>
      <span class="hint">점선은 천구 뒤쪽</span>
      <span><b>지평좌표</b>${key('지평선', HORIZONTAL)}${key('고도', HORIZONTAL, 'double')}${key('자오선', INK)}</span>
      <span><b>적도좌표</b>${key('천구 적도', EQUATORIAL)}</span>
    </div>
  </section>
  <section class="duration-curve">
    <div class="duration-head"><h3>적위와 체류 시간</h3><span class="curve-value"></span></div>
    <div class="duration-plot" role="slider" tabindex="0" aria-valuemin="-90" aria-valuemax="90" aria-label="적위별 체류 시간" title="끌거나 방향키로 적위 변경"></div>
    <div class="compare-lat" role="group" aria-label="위도별 체류 시간 비교">
      <span>위도 비교</span>
      ${COMPARISONS.map(({ lat }) => `<button data-action="compare-${lat}" aria-pressed="false">${lat}°</button>`).join('')}
    </div>
  </section>
  <section class="duration-altitude">
    <div class="duration-head"><h3>시간각과 고도</h3><span class="current-alt"></span></div>
    <div class="duration-plot" role="slider" tabindex="0" aria-valuemin="-180" aria-valuemax="180" aria-label="시간각별 고도" title="끌거나 방향키로 시간각 변경"></div>
  </section>`;
  ui.panel.innerHTML = section('관측 조건',
    angleInput('latDeg', '관찰자 위도 φ', 0, 90)
    + angleInput('decDeg', '천체 적위 δ', -90, 90)
    + angleInput('limitDeg', '기준 고도 h₀', 0, 90)
    + `<div class="seg" role="group" aria-label="기준 고도 선택">${[0, 15, 30, 45].map(d => button('limit-' + d, d + '°')).join('')}</div>`
    + select('period', '일주운동 주기', s.period, { sidereal: '1항성일 · 23시간 56분 4초', day: '24시간 근사' }))
    + section('출몰과 고도', '<div class="duration-results"></div><p class="hint duration-note"></p>');

  const canvas = ui.find('canvas') as HTMLCanvasElement;
  const sphere = new DurationSphere(canvas);
  const curve = ui.find('.duration-curve .duration-plot');
  const altitude = ui.find('.duration-altitude .duration-plot');
  const currentAlt = ui.find('.current-alt');
  const timeline = setupDurationTimeline(s, drawCurrent, reset);
  let profile: DiurnalProfile;
  let markCurve: ReturnType<typeof mountPlot> | undefined;
  let markAltitude: ReturnType<typeof mountPlot> | undefined;

  function change(key: string, value: string) {
    if (key === 'period') s.period = value === 'day' ? 'day' : 'sidereal';
    else if (key === 'latDeg' || key === 'decDeg' || key === 'limitDeg') {
      if (!value || !Number.isFinite(+value)) return;
      s[key] = Math.max(key === 'decDeg' ? -90 : 0, Math.min(90, Math.round(+value * 10) / 10));
    } else return;
    refresh(key !== 'decDeg');
  }

  for (const input of ui.panel.querySelectorAll<HTMLInputElement>('input[type=number]')) {
    input.onblur = () => {
      const key = input.dataset.key as 'latDeg' | 'decDeg' | 'limitDeg';
      input.value = s[key].toFixed(1);
    };
  }

  function click(action: string) {
    const [kind, value] = action.split('-');
    if (kind === 'limit') change('limitDeg', value);
    if (kind === 'compare') {
      const lat = Number(value);
      s.comparisons = s.comparisons.includes(lat) ? s.comparisons.filter(v => v !== lat) : [...s.comparisons, lat];
      drawCurve();
    }
    if (kind === 'view') {
      s.view = defaultDuration().view;
      drawCurrent();
    }
  }

  function rotate(dx: number, dy: number) {
    s.view[0] = wrap360(s.view[0] + dx * 0.4);
    s.view[1] = Math.max(-85, Math.min(85, s.view[1] + dy * 0.4));
    drawCurrent();
  }
  let lastX = 0, lastY = 0;
  canvas.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    lastX = e.clientX;
    lastY = e.clientY;
  };
  canvas.onpointermove = e => {
    if (!canvas.hasPointerCapture(e.pointerId)) return;
    rotate(e.clientX - lastX, e.clientY - lastY);
    lastX = e.clientX;
    lastY = e.clientY;
  };
  canvas.onkeydown = e => {
    const directions: Record<string, [number, number]> = { ArrowLeft: [-15, 0], ArrowRight: [15, 0], ArrowUp: [0, -15], ArrowDown: [0, 15] };
    if (!directions[e.key]) return;
    e.preventDefault();
    rotate(...directions[e.key]);
  };

  function reset() {
    Object.assign(s, defaultDuration());
    timeline.sync();
    refresh(true);
  }

  function drawCurrent() {
    const current = diurnalPoint(s.latDeg, s.decDeg, s.hourDeg);
    currentAlt.textContent = '현재 고도 ' + fmtSigned(Number(current.altDeg.toFixed(1)));
    markAltitude?.(s.hourDeg, current.altDeg);
    sphere.draw(s, profile, current);
  }

  function drawCurve() {
    for (const { lat } of COMPARISONS) ui.find(`[data-action="compare-${lat}"]`).setAttribute('aria-pressed', String(s.comparisons.includes(lat)));
    const plot = durationPlot(curve.clientWidth, curve.clientHeight, s.latDeg, s.limitDeg, s.period, s.comparisons);
    markCurve = mountPlot(curve, plot, deg => change('decDeg', String(deg)));
    markCurve(s.decDeg, profile.limit.seconds / 3600);
  }

  function results() {
    const { horizon, limit, aboveSeconds, belowSeconds, fixedAltitude } = profile;
    for (const { lat } of COMPARISONS) {
      const b = ui.find(`[data-action="compare-${lat}"]`);
      const duration = altitudeWindow(lat, s.decDeg, s.limitDeg, s.period);
      b.title = `북위 ${lat}° · ${hours(duration.seconds)}` + (lat === s.latDeg ? ' (현재 위도)' : '');
      b.setAttribute('aria-label', b.title);
    }
    ui.find('.star-class').textContent = category[horizon.kind];
    ui.find('.curve-value').textContent = `북위 ${s.latDeg}° · ${hours(limit.seconds)}`;
    ui.find('.above-name').textContent = s.limitDeg ? '기준 고도 이상' : '지평선 위';
    ui.find('.below-name').textContent = s.limitDeg ? '기준 고도 미만' : '지평선 아래';
    const readings: [string, string][] = [
      ['지평선 기준', category[horizon.kind]],
      ['출몰 시간각', angles(horizon)],
      ['최대 고도', fmtSigned(horizon.maxAltDeg)],
      ['최소 고도', fmtSigned(horizon.minAltDeg)],
    ];
    if (s.limitDeg > 0) readings.push(['기준 통과 시간각', angles(limit)]);
    ui.find('.duration-results').innerHTML = rows(readings);
    const note = horizon.kind === 'coincident' ? '천체가 항상 지평선에 있어 위·아래 시간은 모두 0이에요. 0° 이상에는 한 주기 전체가 들어가요.'
      : fixedAltitude ? (Math.abs(s.decDeg) === 90 ? '천극에서는 천체가 고정돼 있어 시간각을 바꿔도 위치가 같아요.' : '북극에서는 천체가 지평선과 평행하게 움직여 고도가 일정해요.')
      : limit.touchDeg !== null ? `기준 고도에 한 번 접해요. ${limit.touchDeg === 0 ? '그 순간만 기준에 닿아 체류 시간은 0이에요.' : '한 주기 내내 기준 고도 이상이에요.'}`
      : s.limitDeg > 0 ? `그래프 배경은 지평선 기준이에요. 한 주기 가운데 지평선 위는 ${percent(horizon.fraction)}, ${s.limitDeg}° 이상은 ${percent(limit.fraction)}예요.`
      : '그래프를 누르거나 끌어도 적위와 시간각이 바뀌어요.';
    ui.find('.duration-note').textContent = note;
    ui.stats.innerHTML = metrics([
      ['지평선 위', hours(aboveSeconds)], ['지평선 아래', hours(belowSeconds)],
      [`기준 고도 ${s.limitDeg}° 이상`, hours(limit.seconds)], ['주기 대비 체류 비율', percent(limit.fraction)],
    ]);
  }

  function refresh(rebuildCurve: boolean) {
    profile = diurnalProfile(s.latDeg, s.decDeg, s.limitDeg, s.period);
    for (const key of ['latDeg', 'decDeg', 'limitDeg'] as const) syncAngle(ui.panel, key, s[key]);
    (ui.find('[data-key="period"]') as HTMLSelectElement).value = s.period;
    for (const b of root.querySelectorAll<HTMLButtonElement>('[data-action^="limit-"]')) {
      const on = b.dataset.action === 'limit-' + s.limitDeg;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    }
    results();
    sphere.resize();
    if (rebuildCurve) drawCurve();
    else markCurve?.(s.decDeg, profile.limit.seconds / 3600);
    const plot = altitudePlot(altitude.clientWidth, altitude.clientHeight, profile, s.limitDeg);
    markAltitude = mountPlot(altitude, plot, timeline.seek);
    drawCurrent();
  }

  function resize() {
    if (root.hidden) return;
    refresh(true);
  }

  return {
    show() { timeline.sync(); resize(); },
    hide() { s.playing = false; },
    resize,
    render: timeline.tick,
  };
}
