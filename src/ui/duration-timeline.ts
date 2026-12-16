import { advanceHourAngle } from '../engine/duration';
import type { DurationState } from '../state';

export function angleInput(key: string, name: string, min: number, max: number) {
  return `<label class="angle-value">${name}
    <span><input type="number" data-key="${key}" min="${min}" max="${max}" step="0.1" />°</span></label>
    <input type="range" aria-label="${name}" data-key="${key}" min="${min}" max="${max}" step="0.1" />`;
}

/** 빈 칸·음수 부호 등 수치를 입력하는 도중에는 초점과 입력 내용을 유지한다. */
export function syncAngle(parent: HTMLElement, key: string, value: number) {
  for (const input of parent.querySelectorAll<HTMLInputElement>(`[data-key="${key}"]`)) {
    if (input.type === 'number' && input === document.activeElement) continue;
    input.value = value.toFixed(1);
  }
}

export function setupDurationTimeline(state: DurationState, draw: () => void, reset: () => void) {
  const root = document.getElementById('duration-timeline')!;
  const icon = (id: string) => document.getElementById(id)!.innerHTML;
  root.innerHTML = `<div class="hour-angle">${angleInput('hourDeg', '시간각 H', -180, 180)}
    <div class="hour-ticks" aria-hidden="true"><span>−180°</span><span>−90°</span><span>0°</span><span>+90°</span><span>+180°</span></div>
    </div>
    <div class="transport">
      <button class="plain" title="시간각 15° 뒤로" aria-label="시간각 15° 뒤로">${icon('step-back')}</button>
      <button class="play">${icon('play')}</button>
      <button class="plain" title="시간각 15° 앞으로" aria-label="시간각 15° 앞으로">${icon('step-fwd')}</button>
      <select aria-label="일주운동 재생 속도">
        <option value="600">1초에 10분</option><option value="3600">1초에 1시간</option>
        <option value="10800">1초에 3시간</option><option value="21600">1초에 6시간</option>
      </select>
    </div><button class="duration-reset">초기화</button>`;
  const [back, play, next, restore] = root.querySelectorAll('button');
  const speed = root.querySelector('select')!;
  const number = root.querySelector<HTMLInputElement>('input[type=number]')!;
  const slider = root.querySelector<HTMLInputElement>('input[type=range]')!;
  function setPlaying(on: boolean) {
    state.playing = on;
    play.classList.toggle('playing', on);
    const action = on ? '일시 정지' : '재생';
    play.title = action + ' (스페이스 바)';
    play.setAttribute('aria-label', action);
  }
  function move(hour: number) {
    state.hourDeg = hour;
    syncAngle(root, 'hourDeg', hour);
    draw();
  }
  function seek(hour: number) {
    setPlaying(false);
    move(hour);
  }
  function sync() {
    setPlaying(state.playing);
    speed.value = String(state.speed);
    syncAngle(root, 'hourDeg', state.hourDeg);
  }
  speed.onchange = () => { state.speed = Number(speed.value); };
  number.onfocus = () => setPlaying(false);
  number.oninput = () => {
    if (Number.isFinite(number.valueAsNumber)) seek(Math.max(-180, Math.min(180, number.valueAsNumber)));
  };
  number.onblur = () => { number.value = state.hourDeg.toFixed(1); };
  slider.oninput = () => seek(slider.valueAsNumber);
  back.onclick = () => seek(state.hourDeg < -165 ? state.hourDeg + 345 : state.hourDeg - 15);
  next.onclick = () => seek(state.hourDeg > 165 ? state.hourDeg - 345 : state.hourDeg + 15);
  play.onclick = () => setPlaying(!state.playing);
  restore.onclick = reset;
  window.addEventListener('keydown', e => {
    if (root.hidden || e.code !== 'Space' || e.repeat || document.querySelector('dialog[open]')) return;
    if ((e.target as Element)?.closest('input,select,button,summary,a,[contenteditable]')) return;
    e.preventDefault();
    setPlaying(!state.playing);
  });
  return {
    sync, seek,
    tick(dt: number) {
      if (state.playing) move(advanceHourAngle(state.hourDeg, Math.min(dt, 0.25) * state.speed, state.period));
    },
  };
}
