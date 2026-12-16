// TIME-01 · 항성일과 태양일. 렌더링과 분리한 순수 계산.
// 단위: 시간은 초(s), 각도는 도(°). 각도는 누적값(여러 바퀴)과 0~360 방향을 따로 준다.
//
// 모형 (평균 운동, 원궤도, 자전축 경사·균시차·세차 생략)
//   S = 평균 태양일, Y = 공전 주기, T = 항성일, t = 경과 시간
//   1/T = 1/S + 1/Y
//   자전각 θspin = 360°·t/T,  공전각 θorb = 360°·t/Y,  태양에 대한 자전각 θsolar = θspin − θorb
//
// 그림 규약 (북쪽에서 내려다봄, 화면에서 반시계 방향이 +)
//   t = 0에서 관찰자의 자오선, 먼 별, 태양이 모두 같은 방향(0°)을 향한다. 별의 실제 위치라는 뜻은 아니다.
//   먼 별 방향은 늘 0°, 태양 방향은 θorb, 관찰자 자오선 방향은 θspin이다.
//   지구는 태양에서 볼 때 180° + θorb 자리에 있다.
import { MEAN_SOLAR_DAY_S, TROPICAL_YEAR_DAYS, siderealFromSolar } from './constants';
import { wrap360 } from './coords';

/** 내보낸 그림·설정에 적는 계산 규약 판 */
export const DAY_MODEL_VERSION = 'TIME-01 v1';

export interface DayModel {
  /** 평균 태양일 [s] */
  solarDaySeconds: number;
  /** 공전 주기 [s] */
  orbitPeriodSeconds: number;
}

export interface DayPeriods extends DayModel {
  /** 항성일 [s] */
  siderealDaySeconds: number;
  /** 태양일 − 항성일 [s] */
  differenceSeconds: number;
}

export interface DayState {
  /** 경과 시간 [s] */
  t: number;
  /** 누적 자전각 [°] (먼 별 기준) */
  spinDeg: number;
  /** 누적 공전각 [°] */
  orbitDeg: number;
  /** 누적 태양 기준 자전각 [°] = spinDeg − orbitDeg */
  solarDeg: number;
  /** 0~360 방향 [°] (그림용) */
  meridianDir: number;
  sunDir: number;
  starDir: number;
  /** 태양에서 본 지구의 자리 [°] */
  earthPos: number;
  /** 다음 정오(자오선이 태양을 향함)까지 더 돌아야 하는 각도 [°], 0 이상 360 미만 */
  toNoonDeg: number;
  /** 다음에 자오선이 먼 별을 향할 때까지 더 돌아야 하는 각도 [°] */
  toStarDeg: number;
}

export interface DayEvent {
  id: 'start' | 'sidereal' | 'solar';
  label: string;
  t: number;
  state: DayState;
}

/** 실제 지구에 가까운 평균 모형: S = 86 400 s, Y = 365.2422 S */
export const EARTH_MODEL: DayModel = {
  solarDaySeconds: MEAN_SOLAR_DAY_S,
  orbitPeriodSeconds: TROPICAL_YEAR_DAYS * MEAN_SOLAR_DAY_S,
};

/** 차이를 크게 보이려는 가상 행성: 태양일은 24시간 그대로, 공전 주기 30일. 실제 지구가 아니다. */
export const VIRTUAL_MODEL: DayModel = {
  solarDaySeconds: MEAN_SOLAR_DAY_S,
  orbitPeriodSeconds: 30 * MEAN_SOLAR_DAY_S,
};

export function dayPeriods(model: DayModel): DayPeriods {
  const { solarDaySeconds: S, orbitPeriodSeconds: Y } = model;
  if (!(S > 0 && Y > 0 && Number.isFinite(S) && Number.isFinite(Y))) throw new RangeError('태양일과 공전 주기는 0보다 큰 유한한 값이어야 합니다.');
  const T = siderealFromSolar(S, Y);
  return { solarDaySeconds: S, orbitPeriodSeconds: Y, siderealDaySeconds: T, differenceSeconds: S - T };
}

/** 360°의 정수배에 아주 가까우면(반올림 오차) 그 배수로 본다 */
const snap = (deg: number) => {
  const k = Math.round(deg / 360);
  return Math.abs(deg - k * 360) < 1e-9 ? k * 360 : deg;
};
/** 다음 360° 배수까지 남은 각도 [0, 360) */
const toNextTurn = (deg: number) => {
  const r = wrap360(snap(deg));
  return r === 0 ? 0 : 360 - r;
};

/** 경과 시간 t[s]의 상태. 재생 프레임이 아니라 t만으로 정해지므로 앞뒤로 옮겨도 어긋나지 않는다. */
export function dayState(t: number, p: DayPeriods): DayState {
  const spinDeg = (360 * t) / p.siderealDaySeconds;
  const orbitDeg = (360 * t) / p.orbitPeriodSeconds;
  const solarDeg = spinDeg - orbitDeg;
  return {
    t,
    spinDeg,
    orbitDeg,
    solarDeg,
    meridianDir: wrap360(snap(spinDeg)),
    sunDir: wrap360(orbitDeg),
    starDir: 0,
    earthPos: wrap360(180 + orbitDeg),
    toNoonDeg: toNextTurn(solarDeg),
    toStarDeg: toNextTurn(spinDeg),
  };
}

/** 시작(정오), 한 항성일, 한 태양일 사건. 시각은 근사가 아니라 정의에서 바로 계산한다. */
export function dayEvents(p: DayPeriods): DayEvent[] {
  const ev = (id: DayEvent['id'], label: string, t: number): DayEvent => ({ id, label, t, state: dayState(t, p) });
  return [
    ev('start', '시작 (정오)', 0),
    ev('sidereal', '한 항성일', p.siderealDaySeconds),
    ev('solar', '한 태양일', p.solarDaySeconds),
  ];
}

/**
 * 여러 날 관측: 매일 같은 평균 태양시각(t = n·S)에 먼 별이 남중한 뒤 지난 각도(시간각) [°]와
 * 그날 별이 남중하는 시각이 정오 기준보다 얼마나 이른지 [s]. n = 0, 1, 2, …
 */
export function dailyStarDrift(n: number, p: DayPeriods): { hourAngleDeg: number; transitEarlierSeconds: number } {
  const st = dayState(n * p.solarDaySeconds, p);
  return { hourAngleDeg: wrap360(snap(st.spinDeg)), transitEarlierSeconds: n * p.differenceSeconds };
}

/** 사람이 읽는 시간: 23시간 56분 4.09초. 먼저 반올림한 뒤 나누므로 59.999초가 60초로 보이지 않는다. */
export function fmtDuration(seconds: number, digits = 0): string {
  const f = 10 ** digits;
  const total = Math.round(Math.abs(seconds) * f) / f;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total - h * 3600) / 60);
  const sec = total - h * 3600 - m * 60;
  const parts: string[] = [];
  if (h) parts.push(`${h}시간`);
  if (h || m) parts.push(`${m}분`);
  parts.push(`${sec.toFixed(digits)}초`);
  return (seconds < 0 && total > 0 ? '−' : '') + parts.join(' ');
}
