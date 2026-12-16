// 여러 실습이 함께 쓰는 시간 상수. 내부 시간 단위는 초(s)이다.
// 화면에 보이는 시·분과 각도(°)는 UI에서 바꾸어 쓴다.

/** 평균 태양일 [s]. 정의값 (1일 = 86 400 s). */
export const MEAN_SOLAR_DAY_S = 86_400;

/**
 * 공전 주기(회귀년) [평균 태양일]. 교육용 평균 근사 365.2422일.
 * 근거: 회귀년 ≈ 365.24219일 (Astronomical Almanac). 이 앱은 평균 운동 모형만 쓰므로 소수 넷째 자리까지 둔다.
 */
export const TROPICAL_YEAR_DAYS = 365.2422;

/**
 * 같은 방향으로 자전·공전할 때의 항성일 [s].
 * 1/T = 1/S + 1/Y  →  T = S·Y / (S + Y)   (S = 태양일, Y = 공전 주기, 모두 초)
 */
export function siderealFromSolar(solarDaySeconds: number, orbitPeriodSeconds: number): number {
  return (solarDaySeconds * orbitPeriodSeconds) / (solarDaySeconds + orbitPeriodSeconds);
}

/**
 * 항성일 [s] ≈ 86 164.0905 s (23시간 56분 4.09초).
 * 엄밀히는 먼 항성 기준의 자전 주기(stellar day)와 춘분점 기준의 항성일(sidereal day)이 약 0.008 s 다르지만,
 * 이 앱의 수업용 평균 모형에서는 구분하지 않는다.
 */
export const SIDEREAL_DAY_S = siderealFromSolar(MEAN_SOLAR_DAY_S, TROPICAL_YEAR_DAYS * MEAN_SOLAR_DAY_S);
