// 달의 단순화한 지도: 주요 지형(바다와 크레이터)의 중심 위치와 크기만 담는다. 표면 질감 사진은 넣지 않는다.
// 화면에는 "단순화한 지도: 주요 지형의 위치만"이라고 밝힌다.
//
// 좌표 출처: IAU/USGS Gazetteer of Planetary Nomenclature (planetarynames.wr.usgs.gov), 2026-12-13 조회.
//   중심 위도·경도(도, 월면 좌표, 동경 +, −180~180)와 지름(km)을 소수 둘째 자리까지 그대로 옮겼다.
// 월면 경도의 동쪽(+)은 IAU(1961년 이후) 규약으로 위기의 바다 쪽이다. 지구에서 북쪽을 위로 두고 보면
// 이 쪽은 하늘의 서쪽(오른쪽, §3 접평면의 x > 0)에 있다. 저녁 서쪽 하늘의 초승달에서 먼저 밝아지는 가장자리다.
import { DEG } from './coords';
import type { MoonOrientation } from './planet-detail';

export interface MoonFeature {
  id: string; ko: string;
  /** 라틴어 공식 이름(IAU) */
  en: string;
  kind: 'mare' | 'crater';
  lat: number; lon: number; diameterKm: number;
}

/** 달 평균 반지름(km). 출처: IAU WGCCRE 2015 보고서(Archinal et al. 2018) */
export const MOON_RADIUS_KM = 1737.4;

export const MOON_FEATURES: MoonFeature[] = [
  // 바다(Mare)와 대양(Oceanus). 한국어 이름은 흔히 쓰는 번역(라틴어 뜻)
  { id: 'tranquillitatis', ko: '고요의 바다', en: 'Mare Tranquillitatis', kind: 'mare', lat: 8.35, lon: 30.83, diameterKm: 875.75 },
  { id: 'serenitatis', ko: '맑음의 바다', en: 'Mare Serenitatis', kind: 'mare', lat: 27.29, lon: 18.36, diameterKm: 674.28 },
  { id: 'crisium', ko: '위기의 바다', en: 'Mare Crisium', kind: 'mare', lat: 16.18, lon: 59.10, diameterKm: 555.92 },
  { id: 'fecunditatis', ko: '풍요의 바다', en: 'Mare Fecunditatis', kind: 'mare', lat: -7.83, lon: 53.67, diameterKm: 840.35 },
  { id: 'nectaris', ko: '신주의 바다', en: 'Mare Nectaris', kind: 'mare', lat: -15.19, lon: 34.60, diameterKm: 339.39 },
  { id: 'vaporum', ko: '증기의 바다', en: 'Mare Vaporum', kind: 'mare', lat: 13.20, lon: 4.09, diameterKm: 242.46 },
  { id: 'imbrium', ko: '비의 바다', en: 'Mare Imbrium', kind: 'mare', lat: 34.72, lon: -14.91, diameterKm: 1145.53 },
  { id: 'frigoris', ko: '추위의 바다', en: 'Mare Frigoris', kind: 'mare', lat: 57.59, lon: -0.01, diameterKm: 1446.41 },
  { id: 'nubium', ko: '구름의 바다', en: 'Mare Nubium', kind: 'mare', lat: -20.59, lon: -17.29, diameterKm: 714.50 },
  { id: 'humorum', ko: '습기의 바다', en: 'Mare Humorum', kind: 'mare', lat: -24.48, lon: -38.57, diameterKm: 419.67 },
  { id: 'procellarum', ko: '폭풍의 대양', en: 'Oceanus Procellarum', kind: 'mare', lat: 20.67, lon: -56.68, diameterKm: 2592.24 },
  // 크레이터
  { id: 'tycho', ko: '티코', en: 'Tycho', kind: 'crater', lat: -43.30, lon: -11.22, diameterKm: 85.29 },
  { id: 'copernicus', ko: '코페르니쿠스', en: 'Copernicus', kind: 'crater', lat: 9.62, lon: -20.08, diameterKm: 96.07 },
  { id: 'kepler', ko: '케플러', en: 'Kepler', kind: 'crater', lat: 8.12, lon: -38.01, diameterKm: 29.49 },
  { id: 'aristarchus', ko: '아리스타르코스', en: 'Aristarchus', kind: 'crater', lat: 23.73, lon: -47.49, diameterKm: 39.99 },
  { id: 'plato', ko: '플라톤', en: 'Plato', kind: 'crater', lat: 51.62, lon: -9.38, diameterKm: 100.68 },
  { id: 'clavius', ko: '클라비우스', en: 'Clavius', kind: 'crater', lat: -58.62, lon: -14.73, diameterKm: 230.77 },
  { id: 'grimaldi', ko: '그리말디', en: 'Grimaldi', kind: 'crater', lat: -5.38, lon: -68.36, diameterKm: 235.00 },
  { id: 'theophilus', ko: '테오필루스', en: 'Theophilus', kind: 'crater', lat: -11.45, lon: 26.28, diameterKm: 98.59 },
];

export interface MoonFeaturePlacement {
  /** 달 원반 위 위치. 원반 반지름 1 기준, §3 접평면 규약(x 오른쪽=서쪽, y 아래쪽=남쪽) */
  x: number; y: number;
  /** 지형 중심이 지구 쪽 반구에 있음 */
  visible: boolean;
  /** 지형 중심이 햇빛을 받는 쪽에 있음(위상 반영). 계약 밖 추가 정보 */
  lit: boolean;
  /**
   * 원근으로 줄어든 지형 타원의 반지름(원반 반지름 1 기준).
   * rx는 원반 중심에서 바깥으로 향하는 방향에 수직(줄지 않음), ry는 그 방향(가장자리로 갈수록 줄어듦).
   */
  rx: number; ry: number;
  /**
   * rx 축의 회전각(라디안, x축에서 y축 쪽으로). 캔버스에서 그대로
   * ctx.ellipse(x·R, y·R, rx·R, ry·R, angle, 0, 2π) 로 그리면 된다(계약 밖 추가 정보).
   */
  angle: number;
}

/**
 * 월면 좌표 → 달 원반 위 위치. 지구 직하점(칭동 libLon, libLat)을 중심으로 한 정사영을 쓰고,
 * 달 북극의 위치각 polePA만큼 돌려 하늘 방향(§3)에 맞춘다.
 * 월면 북쪽은 PA = polePA, 월면 동쪽은 PA = polePA − 90°(하늘의 서쪽 쪽) 방향이다.
 */
export function moonFeatureOffset(f: MoonFeature, o: MoonOrientation): MoonFeaturePlacement {
  const phi = f.lat * DEG;
  const dl = (f.lon - o.libLon) * DEG;
  const b = o.libLat * DEG;
  // 달 기준 좌표: xi 월면 동쪽, eta 월면 북쪽, zeta 지구 쪽
  const xi = Math.cos(phi) * Math.sin(dl);
  const eta = Math.sin(phi) * Math.cos(b) - Math.cos(phi) * Math.sin(b) * Math.cos(dl);
  const zeta = Math.sin(phi) * Math.sin(b) + Math.cos(phi) * Math.cos(b) * Math.cos(dl);
  // 하늘 방향으로 회전: 월면 북쪽 단위 벡터 (−sin P, −cos P), 월면 동쪽 단위 벡터 (cos P, −sin P)
  const P = o.polePA * DEG;
  const x = xi * Math.cos(P) - eta * Math.sin(P);
  const y = -xi * Math.sin(P) - eta * Math.cos(P);
  // 크기: 구면 위 원(각반지름 psi)의 정사영. 바깥 방향으로 zeta배 줄어든다
  const psi = Math.min(Math.PI / 2, f.diameterKm / 2 / MOON_RADIUS_KM);
  const rx = Math.sin(psi);
  const ry = rx * Math.max(0, zeta);
  const angle = Math.hypot(x, y) > 1e-9 ? Math.atan2(y, x) + Math.PI / 2 : 0;
  // 햇빛 방향: 위상각 i(0 = 망)에서 지구 쪽 성분 cos i, 하늘면 성분 sin i(밝은 가장자리 쪽)
  const cosI = Math.max(-1, Math.min(1, 2 * o.phaseFraction - 1));
  const sinI = Math.sqrt(1 - cosI * cosI);
  const chi = o.brightLimbPA * DEG;
  const lit = sinI * (-x * Math.sin(chi) - y * Math.cos(chi)) + cosI * zeta > 0;
  return { x, y, visible: zeta > 0, lit, rx, ry, angle };
}
