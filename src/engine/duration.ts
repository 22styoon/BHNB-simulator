// 북반구의 이상화한 일주운동. 각도 입출력은 도, 시간은 초, 삼각함수는 라디안.
import { MEAN_SOLAR_DAY_S, SIDEREAL_DAY_S } from './constants';
import { DEG, RAD, eqToHorVec, sphToVec, wrap180, type Vec3 } from './coords';

export const PERIOD_SECONDS = { sidereal: SIDEREAL_DAY_S, day: MEAN_SOLAR_DAY_S } as const;
export type Period = keyof typeof PERIOD_SECONDS;
export type Passage = 'crosses' | 'above' | 'below' | 'touch-upper' | 'touch-lower' | 'coincident';

export interface AltitudeWindow {
  kind: Passage;
  /** 실제로 통과하면 −H₀에서 올라가고 +H₀에서 내려간다. 접점은 한 시각뿐이다. */
  crossingDeg: number | null;
  touchDeg: number | null;
  minAltDeg: number;
  maxAltDeg: number;
  /** 기준 고도와 같은 동안도 포함한다. */
  fraction: number;
  seconds: number;
}

const EPS = 1e-10; // 도. 경계 판정에만 사용한다.

/** 기준 고도 이상의 구간. 상중천을 중심으로 대칭이고, 양 끝의 한 순간은 길이가 0이다. */
export function altitudeWindow(latDeg: number, decDeg: number, limitDeg = 0, period: Period = 'sidereal'): AltitudeWindow {
  if (!(latDeg >= 0 && latDeg <= 90 && Math.abs(decDeg) <= 90 && limitDeg >= 0 && limitDeg <= 90)) {
    throw new RangeError('위도와 기준 고도는 0°~90°, 적위는 −90°~90°로 입력하세요.');
  }
  const maxAltDeg = 90 - Math.abs(latDeg - decDeg);
  const minAltDeg = Math.abs(latDeg + decDeg) - 90;
  function result(kind: Passage, fraction: number, crossingDeg: number | null = null): AltitudeWindow {
    return {
      kind, minAltDeg, maxAltDeg, fraction, seconds: fraction * PERIOD_SECONDS[period], crossingDeg,
      touchDeg: kind === 'touch-upper' ? 0 : kind === 'touch-lower' ? 180 : null,
    };
  }

  // 극점에서는 고도가 일정하고 천극에서는 방향까지 고정된다. cos φ cos δ 로 나누지 않는다.
  if (latDeg === 90 || Math.abs(decDeg) === 90) {
    if (Math.abs(maxAltDeg - limitDeg) <= EPS) return result('coincident', 1);
    return maxAltDeg > limitDeg ? result('above', 1) : result('below', 0);
  }
  const tolerance = Math.min(EPS, (maxAltDeg - minAltDeg) / 4);
  if (minAltDeg > limitDeg + tolerance) return result('above', 1);
  if (maxAltDeg < limitDeg - tolerance) return result('below', 0);
  if (Math.abs(minAltDeg - limitDeg) <= tolerance) return result('touch-lower', 1);
  if (Math.abs(maxAltDeg - limitDeg) <= tolerance) return result('touch-upper', 0);

  const phi = latDeg * DEG, delta = decDeg * DEG;
  const amplitude = Math.cos(phi) * Math.cos(delta);
  if (amplitude < 1e-6) {
    // 극에 매우 가까울 때 거의 같은 사인값을 직접 빼면 자릿수가 사라진다.
    // tan²(H₀/2) = (sin h_max − sin h₀) / (sin h₀ − sin h_min). 사인의 차는 곱으로 계산한다.
    const diff = (a: number, b: number) => Math.sin((a - b) * DEG / 2) * Math.cos((a + b) * DEG / 2);
    const h0 = 2 * Math.atan2(Math.sqrt(diff(maxAltDeg, limitDeg)), Math.sqrt(diff(limitDeg, minAltDeg)));
    return result('crosses', h0 / Math.PI, h0 * RAD);
  }
  const cosH = limitDeg === 0 ? -Math.tan(phi) * Math.tan(delta)
    : (Math.sin(limitDeg * DEG) - Math.sin(phi) * Math.sin(delta)) / amplitude;
  const h0 = Math.acos(Math.max(-1, Math.min(1, cosH)));
  return result('crosses', h0 / Math.PI, h0 * RAD);
}

/** δ = −90.0°, −89.9°, …, +90.0°. 정수 인덱스로 경계와 양 끝점을 보존한다. */
export function durationCurve(latDeg: number, limitDeg: number, period: Period) {
  return Array.from({ length: 1801 }, (_, i) => {
    const decDeg = (i - 900) / 10;
    return { decDeg, seconds: altitudeWindow(latDeg, decDeg, limitDeg, period).seconds };
  });
}

export interface DiurnalPoint {
  hourDeg: number;
  enu: Vec3;
  altDeg: number;
}

/** α = 0, LST = H로 두면 천정 성분이 sin φ sin δ + cos φ cos δ cos H가 된다. */
export function diurnalPoint(latDeg: number, decDeg: number, hourDeg: number): DiurnalPoint {
  const enu = eqToHorVec(sphToVec(0, decDeg), hourDeg, latDeg);
  const altDeg = Math.atan2(enu[2], Math.hypot(enu[0], enu[1])) * RAD;
  return { hourDeg, enu, altDeg };
}

/** 천구와 고도 그래프에서 같은 경로를 쓴다. 출몰·기준 통과·접점은 표본 간격과 무관하게 삽입한다. */
export function diurnalProfile(latDeg: number, decDeg: number, limitDeg: number, period: Period) {
  const horizon = altitudeWindow(latDeg, decDeg, 0, period);
  const limit = limitDeg === 0 ? horizon : altitudeWindow(latDeg, decDeg, limitDeg, period);
  const at = (hour: number) => diurnalPoint(latDeg, decDeg, hour);
  const cuts = new Set(Array.from({ length: 361 }, (_, i) => i - 180));
  for (const { crossingDeg } of [horizon, limit]) {
    if (crossingDeg !== null) {
      cuts.add(-crossingDeg);
      cuts.add(crossingDeg);
    }
  }
  const points = [...cuts].sort((a, b) => a - b).map(at);
  const segments: { above: boolean; points: DiurnalPoint[] }[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const above = limit.crossingDeg === null ? limit.fraction === 1 : Math.abs((a.hourDeg + b.hourDeg) / 2) < limit.crossingDeg;
    const last = segments.at(-1);
    if (last?.above === above) last.points.push(b);
    else segments.push({ above, points: [a, b] });
  }
  return {
    horizon, limit, segments,
    aboveSeconds: horizon.kind === 'coincident' ? 0 : horizon.seconds,
    belowSeconds: PERIOD_SECONDS[period] - horizon.seconds,
    fixedAltitude: latDeg === 90 || Math.abs(decDeg) === 90,
  };
}

export type DiurnalProfile = ReturnType<typeof diurnalProfile>;

export function advanceHourAngle(hourDeg: number, elapsedSeconds: number, period: Period) {
  return wrap180(hourDeg + 360 * elapsedSeconds / PERIOD_SECONDS[period]);
}
