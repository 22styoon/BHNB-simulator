import { DAY_MS, RATE_OPTIONS } from '../engine/clock';
import { solarDay } from '../engine/ephemeris';
import { pathD } from '../charts/svg';
import { localParts, localToUtc, notify, type AppState } from '../state';

const pad = (n: number) => String(n).padStart(2, '0');

/** A~C에서 같은 관측지의 현지 시각을 표시한다. */
export function setupTimeline(state: AppState) {
  const { clock } = state;
  const root = document.getElementById('timeline')!;
  const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
  const rate = get<HTMLSelectElement>('rate');
  const date = get<HTMLInputElement>('date-input');
  const time = get<HTMLInputElement>('time-input');
  const scrub = get<HTMLInputElement>('scrub');
  const play = get('play');
  const reverse = get('reverse');
  const stamp = get<HTMLButtonElement>('clock-text');
  const ticks = root.querySelector('.ticks')!;
  const sunPath = document.getElementById('sun-path')!;
  const scale = root.querySelector<HTMLElement>('.day-scale')!;
  let plottedDay = '';
  function plotDay(p: ReturnType<typeof localParts>) {
    const { lat, lon } = state.location;
    const midnight = localToUtc(state, p.y, p.mo, p.d, 0, 0);
    const key = [midnight, lat, lon].join('/');
    if (key === plottedDay || !scale.clientWidth) return;
    plottedDay = key;
    const samples = solarDay(midnight, lat, lon);
    const curve = pathD(samples.map((alt, i) => [720 * i / (samples.length - 1), 24 - 23 * alt / 90]));
    sunPath.innerHTML = `
      <defs>
        <clipPath id="day-above"><rect width="720" height="24"/></clipPath>
        <clipPath id="day-below"><rect y="24" width="720" height="24"/></clipPath>
      </defs>
      ${['above','below'].map(side => `
        <g class="sun-${side}" clip-path="url(#day-${side})">
          ${side === 'above' ? `<path fill="currentColor" fill-opacity=".16" d="${curve}L720 24H0Z"/>` : ''}
          <path fill="none" stroke="currentColor" stroke-width="${side === 'above' ? 2.4 : 1.2}" vector-effect="non-scaling-stroke" d="${curve}"/>
        </g>`).join('')}
      <path d="M0 24H720" stroke="var(--text)" vector-effect="non-scaling-stroke"/>`;
  }
  new ResizeObserver(() => plotDay(localParts(state))).observe(scale);
  for (let hour = 0; hour <= 24; hour++) {
    const tick = document.createElement('span');
    if (hour % 3 === 0) tick.textContent = pad(hour);
    ticks.append(tick);
  }
  for (const r of RATE_OPTIONS) rate.add(new Option(r.label, r.id));
  rate.addEventListener('change', () => clock.setRate(rate.value));
  play.addEventListener('click', () => clock.setPlaying(!clock.playing));
  const stepMs = () => clock.rate.stepDays ? clock.rate.stepDays * DAY_MS : Math.max(60, clock.rate.simSecondsPerSecond) * 1000;
  get('step-fwd').addEventListener('click', () => clock.setTime(clock.time + stepMs()));
  get('step-back').addEventListener('click', () => clock.setTime(clock.time - stepMs()));
  reverse.addEventListener('click', () => {
    clock.direction = clock.direction === 1 ? -1 : 1;
    sync();
  });
  get('lock').addEventListener('click', () => {
    clock.setLocked(true);
    sync();
    get('unlock').focus();
  });
  get('unlock').addEventListener('click', () => {
    clock.setLocked(false);
    sync();
    play.focus();
  });
  function jumpTo(t: number) {
    if (clock.locked) return;
    clock.setTime(t);
    notify('trails');
    render();
  }
  get('now').addEventListener('click', () => jumpTo(Date.now()));
  scrub.addEventListener('input', () => {
    const p = localParts(state);
    const minutes = scrub.valueAsNumber;
    clock.setPlaying(false);
    jumpTo(localToUtc(state, p.y, p.mo, p.d, Math.floor(minutes / 60), minutes % 60));
  });
  stamp.addEventListener('click', () => clock.setPlaying(false));
  date.addEventListener('change', () => {
    const m = date.value.match(/(\d+)-(\d+)-(\d+)/);
    if (!m) return;
    const p = localParts(state);
    jumpTo(localToUtc(state, +m[1], +m[2], +m[3], p.h, p.mi));
  });
  time.addEventListener('change', () => {
    const m = time.value.match(/(\d+):(\d+)/);
    if (!m) return;
    const p = localParts(state);
    jumpTo(localToUtc(state, p.y, p.mo, p.d, +m[1], +m[2]));
  });
  window.addEventListener('keydown', (e) => {
    if (root.hidden || e.code !== 'Space' || e.repeat || document.querySelector('dialog[open]')) return;
    if ((e.target as Element)?.closest('input,select,button,summary,a,[contenteditable]')) return;
    e.preventDefault();
    clock.setPlaying(!clock.playing);
  });

  function sync() {
    const locked = clock.locked;
    root.classList.toggle('locked', locked);
    get('lockbar').hidden = !locked;
    get<HTMLButtonElement>('retro-go').disabled = locked;
    stamp.disabled = locked;
    scrub.disabled = locked;
    rate.value = clock.rate.id;
    reverse.classList.toggle('on', clock.direction === -1);
    reverse.setAttribute('aria-pressed', String(clock.direction === -1));
    const { name, tz } = state.location;
    get('zone').textContent = name + ' 현지 시각 · UTC' + (tz >= 0 ? '+' : '') + tz;
    lastMinute = NaN;
    render();
  }

  let lastMinute = NaN;
  let playing: boolean | undefined;
  function render() {
    if (playing !== clock.playing) {
      playing = clock.playing;
      play.classList.toggle('playing', playing);
      const action = playing ? '일시 정지' : '재생';
      play.setAttribute('aria-label', action);
      play.title = action + ' (스페이스 바)';
    }
    const minute = Math.floor(clock.time / 60000) + state.location.tz * 60;
    if (lastMinute === minute) return;
    lastMinute = minute;
    const p = localParts(state);
    const hhmm = pad(p.h) + ':' + pad(p.mi);
    plotDay(p);
    if (document.activeElement !== date) date.value = String(p.y).padStart(4, '0') + '-' + pad(p.mo) + '-' + pad(p.d);
    if (document.activeElement !== time) time.value = hhmm;
    get('clock-date').textContent = p.y + '. ' + pad(p.mo) + '. ' + pad(p.d) + ' (' + '일월화수목금토'[p.wd] + ')';
    get('clock-time').textContent = hhmm;
    scrub.valueAsNumber = p.h * 60 + p.mi;
    scrub.setAttribute('aria-valuetext', hhmm);
  }
  return { sync, render };
}
