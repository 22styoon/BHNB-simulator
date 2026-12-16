// 두 시점이 함께 쓰는 하나의 시계
import { MEAN_SOLAR_DAY_S, SIDEREAL_DAY_S } from './constants';

export type ClockListener = (clock: SimClock) => void;

export const DAY_MS = MEAN_SOLAR_DAY_S * 1000;
/** 항성일 (밀리초). 공통 상수 constants.ts에서 계산 */
export const SIDEREAL_DAY_MS = SIDEREAL_DAY_S * 1000;

export interface RateOption {
  id: string;
  label: string;
  /** 실제 1초당 흐르는 시뮬레이션 초. stepDays가 있으면 무시 */
  simSecondsPerSecond: number;
  /** "같은 시각 하루씩 건너뛰기" 모드: 실제 0.4초마다 이만큼(일) 이동 */
  stepDays?: number;
}

export const RATE_OPTIONS: RateOption[] = [
  { id: 'real', label: '실제 속도', simSecondsPerSecond: 1 },
  { id: '1m', label: '1초에 1분', simSecondsPerSecond: 60 },
  { id: '10m', label: '1초에 10분', simSecondsPerSecond: 600 },
  { id: '1h', label: '1초에 1시간', simSecondsPerSecond: 3600 },
  { id: '6h', label: '1초에 6시간', simSecondsPerSecond: 6 * 3600 },
  { id: '1d', label: '1초에 1일', simSecondsPerSecond: 86400 },
  { id: '3d', label: '1초에 3일', simSecondsPerSecond: 3 * 86400 },
  { id: '1w', label: '1초에 1주', simSecondsPerSecond: 7 * 86400 },
  { id: '1mo', label: '1초에 1달', simSecondsPerSecond: 30 * 86400 },
  { id: 'step1d', label: '같은 시각, 하루씩', simSecondsPerSecond: 0, stepDays: 1 },
  { id: 'step1sd', label: '항성일(23시간 56분)씩', simSecondsPerSecond: 0, stepDays: SIDEREAL_DAY_MS / DAY_MS },
];

const STEP_INTERVAL_S = 0.4;

export class SimClock {
  /** 현재 시각 (UTC 밀리초) */
  time: number;
  playing = false;
  direction: 1 | -1 = 1;
  rate: RateOption = RATE_OPTIONS[3];
  /** 좌표계 수업처럼 시각을 고정할 때 true: 재생과 tick이 멈춤 (setTime은 프로그램에서만 호출) */
  locked = false;
  private stepAccum = 0;
  private listeners = new Set<ClockListener>();

  constructor(time = Date.now()) {
    this.time = time;
  }

  get date(): Date {
    return new Date(this.time);
  }

  onChange(fn: ClockListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn(this);
  }

  setTime(t: number): void {
    this.time = t;
    this.emit();
  }

  setLocked(on: boolean): void {
    this.locked = on;
    if (on) this.playing = false;
    this.stepAccum = 0;
    this.emit();
  }

  setRate(id: string): void {
    const r = RATE_OPTIONS.find((o) => o.id === id);
    if (r) this.rate = r;
    this.stepAccum = 0;
    this.emit();
  }

  setPlaying(p: boolean): void {
    this.playing = p && !this.locked;
    this.stepAccum = 0;
    this.emit();
  }

  stepDays(days: number): void {
    this.setTime(this.time + days * DAY_MS);
  }

  /** 매 프레임 호출. dt: 실제 경과 초 */
  tick(dt: number): void {
    if (!this.playing || this.locked) return;
    const dtc = Math.min(dt, 0.1);
    if (this.rate.stepDays) {
      this.stepAccum += dtc;
      if (this.stepAccum >= STEP_INTERVAL_S) {
        this.stepAccum -= STEP_INTERVAL_S;
        this.time += this.direction * this.rate.stepDays * DAY_MS;
        this.emit();
      }
      return;
    }
    this.time += this.direction * dtc * this.rate.simSecondsPerSecond * 1000;
    this.emit();
  }
}
