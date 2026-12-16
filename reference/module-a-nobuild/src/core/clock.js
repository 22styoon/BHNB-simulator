// 두 화면이 함께 쓰는 시계.
// 연속 재생(rate: 실제 1초에 흐르는 시뮬레이션 초)과
// 단계 재생(step: 한 번에 건너뛰는 시간, stepsPerSec: 1초에 몇 번)을 지원한다.

export const SIDEREAL_DAY = 86164.0905; // 초
export const SOLAR_DAY = 86400;

export const SPEEDS = [
  { id: 'x1', label: '실제 속도', mode: 'rate', rate: 1 },
  { id: 'min', label: '1초에 1분', mode: 'rate', rate: 60 },
  { id: '10min', label: '1초에 10분', mode: 'rate', rate: 600 },
  { id: 'hour', label: '1초에 1시간', mode: 'rate', rate: 3600 },
  { id: '4hour', label: '1초에 4시간', mode: 'rate', rate: 4 * 3600 },
  { id: 'day', label: '1초에 1일', mode: 'rate', rate: SOLAR_DAY },
  { id: 'week', label: '1초에 1주', mode: 'rate', rate: 7 * SOLAR_DAY },
  { id: 'month', label: '1초에 1달', mode: 'rate', rate: 30 * SOLAR_DAY },
  { id: 'step-day', label: '하루씩 (같은 시각)', mode: 'step', step: SOLAR_DAY, stepsPerSec: 8 },
  { id: 'step-sday', label: '항성일씩 (별 고정)', mode: 'step', step: SIDEREAL_DAY, stepsPerSec: 8 },
  { id: 'step-2day', label: '이틀씩', mode: 'step', step: 2 * SOLAR_DAY, stepsPerSec: 10 },
  { id: 'step-week', label: '1주씩', mode: 'step', step: 7 * SOLAR_DAY, stepsPerSec: 6 },
];

export const STEP_BUTTONS = [
  { label: '1시간', sec: 3600 },
  { label: '1일', sec: SOLAR_DAY },
  { label: '1항성일', sec: SIDEREAL_DAY },
  { label: '1달', sec: 30 * SOLAR_DAY },
];

export class Clock {
  constructor(utcMs = Date.now()) {
    this.t = utcMs;
    this.playing = false;
    this.direction = 1;
    this.speed = SPEEDS.find((s) => s.id === '10min');
    this._acc = 0;
    this.revision = 0; // 시각이 바뀔 때마다 증가
    this.jumpRevision = 0; // 사용자가 시각을 직접 바꿀 때 증가 (궤적 지우기용)
  }

  setSpeed(id) {
    const s = SPEEDS.find((x) => x.id === id);
    if (s) {
      this.speed = s;
      this._acc = 0;
    }
  }

  setTime(utcMs, { jump = true } = {}) {
    if (!Number.isFinite(utcMs)) return;
    this.t = utcMs;
    this.revision++;
    if (jump) this.jumpRevision++;
  }

  /** 단추로 한 번 건너뛰기 (궤적은 유지) */
  stepBy(seconds) {
    this.setTime(this.t + seconds * 1000, { jump: false });
  }

  /** 실제 경과 시간(초)만큼 진행. 시각이 바뀌었으면 true */
  tick(realDt) {
    if (!this.playing) return false;
    const s = this.speed;
    if (s.mode === 'rate') {
      this.t += s.rate * realDt * 1000 * this.direction;
    } else {
      this._acc += realDt * s.stepsPerSec;
      const n = Math.min(Math.floor(this._acc), 3);
      if (n <= 0) return false;
      this._acc -= Math.floor(this._acc);
      this.t += n * s.step * 1000 * this.direction;
    }
    this.revision++;
    return true;
  }
}
