// 접안 시야(모듈 B): 망원경으로 본 원형 시야와 중심부 확대 창을 캔버스에 그린다. docs/module-b2-design.md §3·§5.1.
//
// 그리는 방법
// - 시야: 실제 각도 축척(시야 반지름 = 실시야 ÷ 2). 별·위성·행성의 위치와 크기는 실제 각도 그대로다.
// - 별 모양: psf.ts의 별상(에어리 무늬·중앙 차폐·거미발 스파이크·시상·초점 흐림·색수차)을 실제 축척으로 계산한 뒤,
//   알아보기 쉽도록 화면용 작은 가우스(σ ≈ 1화소)를 더해 점을 키운다. 밝기는 로그 곡선으로 눌러서 밝은 별일수록
//   희미한 날개(색수차의 보라색 테두리, 회절 스파이크, 시상 번짐)까지 보이게 한다. 눈으로 볼 때 밝은 별이
//   더 커 보이는 것과 같은 효과다. 밝기 곡선은 휘도(BT.709 가중치)에 쓰고 색은 채널 비율로만 입힌다(눈이 둔감한
//   청색 번짐은 밝은 별에서만 보인다). 색수차로 별 가운데에서 빠진 청·적 빛은 별 색을 바꾸지 않게 그린다(chromaticDisplay,
//   표시용 근사). 같은 망원경 설정이면 별상은 한 번만 계산하고, 밝기·색 단계별 작은 그림
//   (스프라이트)을 저장해 다시 쓴다(20 fps 애니메이션용).
// - 방향(§3): 케플러식·뉴턴식·카세그레인식은 상이 180° 돌아간 도립상(천정 프리즘 없음 가정), 갈릴레이식은 정립상.
//   시야 안에 "북·동" 방향 표시를 그린다(도립이면 북쪽이 아래, 동쪽이 오른쪽).
// - 대기 흔들림(motion): 시야 전체를 (dx, dy)각초 옮기고(도립이면 화면에서도 반대로) 밝기에 반짝임 계수를 곱한다.
//   흔들림을 따로 그리므로 이때 별상의 시상 폭은 흔들림 몫을 뺀 값(짧은 노출 시상)을 쓴다.
// - 행성: 실제 시지름·위상·밝은 쪽 방향·자전축 방향(planet-detail.ts), 토성 고리의 실제 기울기, 목성 위성의 실제 위치.
//   목성·토성의 띠, 화성의 극관 같은 표면 무늬는 설명용으로 단순화한 모양이다. 달은 moon-map.ts의 단순화한 지도.
// - 모의 배경별(faint-stars.ts)은 실제 별과 같은 모양으로 그리고, 그린 수를 EyepieceReport로 알린다(UI가 "모의" 표시).
import * as Astronomy from 'astronomy-engine';
import { bvToColor, STARS } from '../engine/catalog';
import { add, DEG, dot, norm, scale, sub, unit, type Vec3 } from '../engine/coords';
import { closestPair } from '../engine/doubles';
import { BODY_INFO, type BodyId } from '../engine/ephemeris';
import { MOON_FEATURES, moonFeatureOffset } from '../engine/moon-map';
import { fieldStars, tangentPlane, type FieldStarList, type Target } from '../engine/observation';
import { ARCSEC, defocusBlurArcsec, optics, type Telescope } from '../engine/optics';
import {
  brightLimbPA, jupiterMoons, moonOrientation, oblateDisk, OBLATE_RADII_KM, polePA, saturnRings,
  type GalileanId, type GalileanMoon, type MoonOrientation,
} from '../engine/planet-detail';
import { firstDarkRingArcsec, psfImageRGB, PSF_WAVELENGTHS, SPIDER_VANE_WIDTH, type PsfImage, type PsfOptions } from '../engine/psf';
import { LIGHT } from './optical-diagrams';
import { INK, MAP_FONT, MUTED, ON_PHOTO, PAPER_BG } from './palette';

// ───────────────────────── 계약(§5.1) ─────────────────────────

export interface EyepieceOptions {
  timeMs: number;
  /** 망원경 조립의 초점 조절 값(mm). 양수 = 접안렌즈를 바깥(눈 쪽)으로 뺌(optical-diagrams.ts와 같은 규약) */
  focusOffsetMm?: number;
  /** seeingMotion 결과(각초). null이면 정지 */
  motion?: { dx: number; dy: number; twinkle: number } | null;
  /** 위성·이중성·달 지형 이름과 방위 표시. 지정하지 않으면 켬(false일 때만 끈다) */
  labels?: boolean;
}

/** 목성 위성 하나의 상태. visible = 가려지지 않았고(behind 아님) 그림자에 들지 않았으며(eclipsed 아님) 시야 안 */
export interface MoonReport {
  id: string; ko: string; visible: boolean;
  behind: boolean; transit: boolean; eclipsed: boolean; inField: boolean;
}

export interface EyepieceReport {
  /** 시야 안에 그린 별의 수(실제 별 + 모의 배경별 + 대상 별). 모의 배경별은 syntheticDrawn에 따로 센다 */
  starsDrawn: number;
  /** starsDrawn 가운데 모의 별 수(모의 배경별, 연습용 가상 시야의 별) */
  syntheticDrawn: number;
  /** 한계등급이 별 목록 한계(약 5.8등급)보다 깊어 모의 배경별로 채웠는지 */
  catalogLimitNote: boolean;
  moons?: MoonReport[];
  /** 토성 고리 기울기(도, saturnRings().tiltDeg 그대로, 부호 포함. 양수면 고리 남쪽 면이 보임) */
  ringTiltDeg?: number;
  /** 초점 흐림 원 지름(각초, 크기) */
  defocusArcsec: number;
  /** 색수차 흐림 원 지름(각초, 청·적 중 큰 값) */
  chromaticArcsec: number;
  /** 아래는 계약 밖 추가 정보 */
  limitMag: number;
  /** 모의 배경별이 너무 많아 잘라낸 수 */
  syntheticDropped: number;
  /** 이 그림을 그리는 데 걸린 시간(ms) */
  frameMs: number;
}

// ───────────────────────── 순수 도우미(시험 가능) ─────────────────────────

/** 별 목록(sky-data.json)의 가장 어두운 등급. 이보다 깊은 한계등급은 모의 배경별로 채운다 */
export const CATALOG_LIMIT = STARS.reduce((m, s) => Math.max(m, s.mag), 0);
const FWHM_TO_SIGMA = 1 / (2 * Math.sqrt(2 * Math.LN2));

export interface ViewOptics {
  /** 별상 계산 옵션(psf.ts) */
  psf: PsfOptions;
  /** 녹색 채널 초점 흐림 원 지름(각초). +는 초점 안쪽, −는 바깥쪽(psf.ts 규약) */
  defocusArcsec: number;
  /** 청·적 채널 색수차 흐림 원 지름 중 큰 값(각초, 크기) */
  chromaticArcsec: number;
  galileo: boolean;
  reflector: boolean;
  magnification: number;
  fieldRadiusArcsec: number;
  limit: number;
  exitPupil: number;
  /** 별상 계산에 쓴 유효 구경(mm). 사출동공이 7 mm를 넘으면 눈동자가 구경을 줄인다(optics().effective) */
  apertureMm: number;
}

/**
 * 흔들림 애니메이션 중에 쓰는 시상 FWHM(각초). psf.seeingMotion의 한 축 RMS(0.35·seeing·(D/100 mm)^(−1/6),
 * 수업용 근사)만큼의 상 이동을 따로 그리므로, 오래 본 평균 모습이 정지 화면과 비슷하도록 그만큼을 뺀다.
 * 지나치게 날카로워지지 않게 정지 시상의 절반 아래로는 줄이지 않는다.
 */
export function shortExposureSeeing(seeingArcsec: number, apertureMm: number): number {
  if (!(seeingArcsec > 0)) return 0;
  const rms = 0.35 * seeingArcsec * (apertureMm / 100) ** (-1 / 6);
  const motionFwhm = rms / FWHM_TO_SIGMA;
  return Math.sqrt(Math.max(0.25 * seeingArcsec ** 2, seeingArcsec ** 2 - motionFwhm ** 2));
}

/** 망원경 설정 → 접안 시야에 쓰는 광학 값과 별상 옵션 */
export function viewOptics(scope: Telescope, opts: Pick<EyepieceOptions, 'focusOffsetMm' | 'motion'> = {}): ViewOptics {
  const o = optics(scope);
  // 사출동공이 눈동자보다 크면 유효 구경이 줄고, 같은 초점 어긋남의 흐림 원도 같은 비율로 준다.
  const k = o.effective / scope.aperture;
  const off = Number.isFinite(opts.focusOffsetMm) ? (opts.focusOffsetMm as number) : 0;
  // 양수(접안렌즈를 바깥으로 뺌) = 초점 바깥쪽 → psf.ts에서는 음수
  const defocus = off ? -Math.sign(off) * defocusBlurArcsec(scope, off) * k : 0;
  const chromatic = { r: o.chromaticRB.r * k, b: o.chromaticRB.b * k };
  const seeing = opts.motion ? shortExposureSeeing(scope.seeing, scope.aperture) : Math.max(0, scope.seeing);
  return {
    psf: {
      apertureMm: o.effective, obstruction: o.obstruction, seeingArcsec: seeing,
      defocusArcsec: defocus, chromaticArcsec: chromatic, spider: o.reflector ? 4 : 0,
    },
    defocusArcsec: defocus,
    chromaticArcsec: o.chromaticBlur * k,
    galileo: o.galileo,
    reflector: o.reflector,
    magnification: o.magnification,
    fieldRadiusArcsec: o.field * 1800,
    limit: o.limit,
    exitPupil: o.pupil,
    apertureMm: o.effective,
  };
}

/** 별상이 눈에 띄게 퍼지는 반지름(각초). 흐림 원 + 시상 + 회절 날개(거미발 스파이크 포함) */
export function psfExtentArcsec(psf: PsfOptions): number {
  const ld = 630e-6 / psf.apertureMm * ARCSEC; // 적색 λ/D
  const d = psf.defocusArcsec ?? 0;
  const c = psf.chromaticArcsec ?? 0;
  const cr = typeof c === 'number' ? c : c.r;
  const cb = typeof c === 'number' ? c : c.b;
  const blur = Math.max(Math.abs(d), Math.abs(d + cr), Math.abs(d + cb)) / 2;
  // 회절 날개는 psf.ts가 계산하는 범위(30 λ/D)까지, 스파이크는 날개 폭으로 정해지는 첫 영점(λ/w ≈ 67 λ/D)까지.
  const spike = psf.spider && blur < 4 * ld ? 1 / SPIDER_VANE_WIDTH * ld : 0;
  return Math.max(blur + 2 * psf.seeingArcsec + 4 * ld, 2.5 * psf.seeingArcsec, 30 * ld, spike);
}

/** 화면에서 하늘의 북쪽·동쪽 단위 벡터(캔버스 좌표, y 아래가 +). 도립상이면 180° 돌아간다 */
export function compassVectors(galileo: boolean): { north: { x: number; y: number }; east: { x: number; y: number } } {
  const s = galileo ? 1 : -1;
  return { north: { x: 0, y: -s }, east: { x: -s, y: 0 } };
}

/** 위치각 PA(도, 북→동) → 정립 화면(북쪽 위, 동쪽 왼쪽)에서의 캔버스 각(라디안, x축에서 y축 쪽) */
export function paToAngle(paDeg: number): number {
  return Math.atan2(-Math.cos(paDeg * DEG), -Math.sin(paDeg * DEG));
}

/**
 * 토성 고리 타원. minorRatio = 짧은 축 / 긴 축 = sin|tiltDeg|. rotation = 긴 축(적도 방향)의 캔버스 각(정립 화면).
 * frontSide: 타원 자체 좌표(긴 축 x, 짧은 축 y = rotation + 90°)에서 행성 앞을 지나는 절반이 y의 어느 쪽(±1)인지.
 */
export function ringGeometry(timeMs: number) {
  const r = saturnRings(timeMs);
  const rotation = paToAngle(r.polePA) + Math.PI / 2;
  const frontSide = Math.cos(paToAngle(r.nearSidePA) - (rotation + Math.PI / 2)) >= 0 ? 1 : -1;
  return { ...r, minorRatio: Math.abs(Math.sin(r.tiltDeg * DEG)), rotation, frontSide };
}

/**
 * 토성 고리 반지름(토성 적도 반지름 60268 km 단위).
 * 출처: NASA NSSDCA "Saturnian Rings Fact Sheet"(nssdc.gsfc.nasa.gov/planetary/factsheet/satringfact.html, 2026-12-13 확인)
 * C 고리 74,658–91,975 km, B 고리 91,975–117,507 km, A 고리 122,340–136,780 km(B와 A 사이가 카시니 간극).
 */
const SATURN_EQ_KM = OBLATE_RADII_KM.Saturn.equatorial;
const RINGS = [
  { inner: 74658 / SATURN_EQ_KM, outer: 91975 / SATURN_EQ_KM, color: 'rgba(150,138,112,0.45)' }, // C(희미함)
  { inner: 91975 / SATURN_EQ_KM, outer: 117507 / SATURN_EQ_KM, color: '#ddd0a8' },              // B(가장 밝음)
  { inner: 122340 / SATURN_EQ_KM, outer: 136780 / SATURN_EQ_KM, color: '#b9ab87' },             // A
];
export const RING_OUTER = RINGS[2].outer;

/**
 * 목성 원반에 떨어진 갈릴레이 위성 그림자의 위치(각초, 목성 중심 기준 §3 규약). 지구에서 보이는 반구에 있는 것만.
 * 목성을 적도 반지름의 구로 보고, 위성에서 태양 반대 방향으로 뻗은 직선이 목성 표면과 만나는 점이다(본그림자 중심).
 * 광행시는 planet-detail.jupiterMoons와 같이 빛이 목성을 떠난 시각으로 계산한다. 반그림자·편평도는 무시(단순화).
 */
export function jupiterShadows(timeMs: number): { id: GalileanId; x: number; y: number }[] {
  const back = Astronomy.BackdatePosition(new Date(timeMs), Astronomy.Body.Earth, Astronomy.Body.Jupiter, false);
  const J: Vec3 = [back.x, back.y, back.z];
  const h = Astronomy.HelioVector(Astronomy.Body.Jupiter, back.t);
  const anti = unit([h.x, h.y, h.z]); // 태양 → 목성
  const R = OBLATE_RADII_KM.Jupiter.equatorial / Astronomy.KM_PER_AU;
  const info = Astronomy.JupiterMoons(back.t);
  const project = tangentPlane(unit(J));
  const out: { id: GalileanId; x: number; y: number }[] = [];
  for (const id of ['io', 'europa', 'ganymede', 'callisto'] as GalileanId[]) {
    const s = info[id];
    const m: Vec3 = [s.x, s.y, s.z];
    const along = dot(m, anti);
    if (along >= 0) continue; // 위성이 목성보다 태양 쪽에 있어야 그림자가 목성에 떨어진다
    const perp = sub(m, scale(anti, along));
    const q = norm(perp);
    if (q >= R) continue;
    const spot = sub(perp, scale(anti, Math.sqrt(R * R - q * q))); // 태양을 향한 반구의 점
    if (dot(spot, J) >= 0) continue; // 지구 반대쪽 반구
    const p = project(add(J, spot));
    if (p) out.push({ id, x: p.x, y: p.y });
  }
  return out;
}

export interface ViewStar { x: number; y: number; mag: number; bv: number; label: string }

/** 모의 이중성 두 별의 표시 색(같은 밝기, 구별하기 쉽게 살짝 다른 색. 자료 아님) */
const PAIR_BV = [0.6, -0.05];

function starBv(target: Target): number {
  if (target.hip !== undefined) {
    const s = STARS.find((x) => x.hip === target.hip);
    if (s) return s.bv;
  }
  return 0.5;
}

/** 시야 가운데 대상 자신의 별들(배경별 제외). 실제 이중성은 주성 A를 포함한 구성 별을 한 번씩 */
export function targetStars(target: Target): ViewStar[] {
  if (target.body) return [];
  if (target.components?.length) return target.components.map((c) => ({ x: c.x, y: c.y, mag: c.mag, bv: c.bv, label: c.label }));
  if (target.separation > 0) {
    const h = target.separation / 2;
    return [
      { x: -h, y: 0, mag: target.mag, bv: PAIR_BV[0], label: '' },
      { x: h, y: 0, mag: target.mag, bv: PAIR_BV[1], label: '' },
    ];
  }
  return [{ x: 0, y: 0, mag: target.mag, bv: starBv(target), label: '' }];
}

export interface ProfileLayout {
  /** 확대 창 가운데 기준 위치(각초, §3 규약) */
  stars: ViewStar[];
  /** 단면을 자를 방향(가장 가까운 쌍을 잇는 방향, 하늘 기준 단위 벡터) */
  axis: { x: number; y: number };
  /** 가장 가까운 쌍의 각거리(각초). 별이 하나면 0 */
  sep: number;
}

/** 확대 창에 넣을 별: 모의 이중성은 두 별, 실제 이중성은 가장 가까운 쌍의 가운데를 중심으로, 그 밖에는 별 하나 */
export function profileStars(target: Target): ProfileLayout {
  const comps = target.components;
  if (comps && comps.length > 1) {
    const [a, b] = closestPair(comps)!;
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    const sep = Math.hypot(b.x - a.x, b.y - a.y);
    return {
      stars: comps.map((c) => ({ x: c.x - mx, y: c.y - my, mag: c.mag, bv: c.bv, label: c.label })),
      axis: sep > 0 ? { x: (b.x - a.x) / sep, y: (b.y - a.y) / sep } : { x: 1, y: 0 },
      sep,
    };
  }
  const stars = targetStars(target);
  if (!stars.length) stars.push({ x: 0, y: 0, mag: 0, bv: 0.6, label: '' }); // 행성·달: 점광원 하나의 별상
  return { stars, axis: { x: 1, y: 0 }, sep: target.separation > 0 && !target.body ? target.separation : 0 };
}

/** 1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8 × 10ⁿ 가운데 x 이상인 가장 작은 값 */
export function niceSpan(x: number): number {
  if (!(x > 0) || !Number.isFinite(x)) return 1;
  const p = 10 ** Math.floor(Math.log10(x));
  for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= x * (1 - 1e-9)) return m * p;
  return 10 * p;
}

/** 확대 창 영상 부분의 세로 / 가로 비 */
export const PROFILE_ASPECT = 0.58 * 360 / 460;

/**
 * 확대 창의 폭(각초). 첫 어두운 고리 반지름의 8배(고리 두세 개가 보이게) 이상, 가장 가까운 쌍 각거리의 2.2배 이상
 * (쌍이 세로로 놓이면 낮은 영상 높이(aspect)에도 들어가도록 더 넓힌다), 시상 FWHM의 4배 이상, 초점 흐림 원의 1.3배 이상.
 * 색수차 흐림 원으로도 넓히지만 위 값들의 2배(그리고 60″)까지만: 청색 번짐은 넓고 희미해서 창을 그만큼 넓히면
 * 정작 별 가운데와 두 별 사이가 너무 작아진다(번짐은 창 가장자리까지 색으로 보인다). 읽기 쉬운 값으로 올린다.
 * 흔들림 애니메이션을 켜고 끌 때 폭이 바뀌지 않도록 정지 시상으로 정한다.
 */
export function profileSpan(scope: Telescope, target: Target, opts: Pick<EyepieceOptions, 'focusOffsetMm'> = {}, aspect = PROFILE_ASPECT): number {
  const v = viewOptics(scope, { focusOffsetMm: opts.focusOffsetMm });
  const ring = firstDarkRingArcsec(v.apertureMm, 550, v.psf.obstruction);
  const { sep, axis } = profileStars(target);
  const fit = sep * Math.max(Math.abs(axis.x), Math.abs(axis.y) / Math.max(0.2, aspect));
  const base = Math.max(8 * ring, 2.2 * sep, 2.2 * fit, 4 * v.psf.seeingArcsec, 1.3 * Math.abs(v.defocusArcsec));
  return niceSpan(Math.max(base, Math.min(60, 2 * base, 1.2 * v.chromaticArcsec)));
}

/**
 * 캔버스 글자 크기(캔버스 화소). 캔버스는 CSS로 줄이거나 늘여 보이므로(object-fit: contain이면 가로·세로 중 작은 비율),
 * 화면에서 cssPx 크기로 보이게 비율을 곱한다. 화면에 붙지 않았거나 숨은 캔버스(clientWidth 0)는 캔버스 크기에
 * 비례한 값(fallback)을 쓴다. 캔버스 짧은 변의 1/maxFrac을 넘지 않는다.
 */
function canvasFontPx(canvas: HTMLCanvasElement, cssPx: number, fallback: number, maxFrac: number): number {
  const cw = canvas.clientWidth, ch = canvas.clientHeight;
  const shown = cw > 0 && ch > 0 ? Math.min(cw / canvas.width, ch / canvas.height) : 0; // CSS 화소 / 캔버스 화소
  const px = shown > 0 ? cssPx / shown : fallback;
  return Math.round(Math.max(8, Math.min(px, Math.min(canvas.width, canvas.height) / maxFrac)));
}

// ───────────────────────── 밝기 곡선과 별 스프라이트 ─────────────────────────

/** 한계등급 별 중심의 밝기 단위(u). 로그 곡선 tone(u)로 화면 밝기를 정한다 */
const GAIN = 6;
/** 이 밝기(u)보다 어두운 빛은 검게 둔다(밤하늘 바탕). 밝은 별의 아주 희미한 회절 날개가 넓게 번지지 않게 한다 */
const U_FLOOR = 0.3;
/** 이 밝기(u)에서 화면 밝기가 1(포화)이 된다 */
const U_SAT = 600;
const LOG_FLOOR = Math.log1p(U_FLOOR);
const LOG_RANGE = Math.log1p(U_SAT) - LOG_FLOOR;
/** 화면 밝기 0~1. 로그 곡선이라 밝은 별일수록 날개(색 테두리·스파이크)가 넓게 보인다 */
export function tone(u: number): number {
  return u > U_FLOOR ? Math.min(1, (Math.log1p(u) - LOG_FLOOR) / LOG_RANGE) : 0;
}
/** tone(u) = t가 되는 u(0 < t < 1) */
function toneInverse(t: number): number {
  return Math.expm1(LOG_FLOOR + t * LOG_RANGE);
}
/** 한계등급보다 KNEE_MAG 넘게 밝은 별은 밝기 차이를 KNEE_POWER 제곱으로 줄여 보여 준다(눈부심 표현의 한계, 표시용) */
const KNEE_MAG = 5;
const KNEE_POWER = 0.45;
/** 별의 화면 밝기 단위 u(이상적인 점의 중심값). 한계등급 별 = GAIN */
export function starGain(mag: number, limit: number): number {
  const d = limit - mag;
  return GAIN * 10 ** (0.4 * (d <= KNEE_MAG ? d : KNEE_MAG + (d - KNEE_MAG) * KNEE_POWER));
}
/**
 * 화면용 점 퍼짐(눈과 화면의 몫): 좁은 가우스(σ ≈ 1화소) + 넓은 가우스(σ × GLARE_SCALE, 빛의 GLARE_SHARE).
 * 넓은 쪽은 밝은 별에서만 보이는 눈부심 테두리라서, 밝을수록 별이 더 크게 보인다(표시용 근사).
 */
const GLARE_SHARE = 0.04;
const GLARE_SCALE = 3.5;
/** 별 밝기 단계(0.1등급) */
const LOG_STEP = 0.04 * Math.LN10;
/** 스프라이트 반지름 상한(화소). 이보다 큰 흐림(예: 단렌즈의 색 번짐)은 잘린다 */
const MAX_SPRITE_HALF = 127;

type Ctx = CanvasRenderingContext2D;

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}

const tintCache = new Map<number, [number, number, number]>();
/** B−V 색지수 → 0~1 색(bvToColor). 0.2 간격으로 묶는다 */
function colourBucket(bv: number): number {
  return Math.max(0, Math.min(12, Math.round((bv + 0.4) / 0.2)));
}
function tintOfBucket(b: number): [number, number, number] {
  let t = tintCache.get(b);
  if (!t) {
    const m = /rgb\((\d+),(\d+),(\d+)\)/.exec(bvToColor(-0.4 + 0.2 * b));
    t = m ? [+m[1] / 255, +m[2] / 255, +m[3] / 255] : [1, 1, 1];
    tintCache.set(b, t);
  }
  return t;
}
function tintOf(bv: number) {
  return tintOfBucket(colourBucket(bv));
}

/** 정규화한 가우스 핵의 절반 K[0..rk], K[0] + 2ΣK = 1 */
function gauss1d(sigma: number): Float64Array {
  const rk = Math.max(1, Math.ceil(3 * sigma));
  const k = new Float64Array(rk + 1);
  let sum = 0;
  for (let i = 0; i <= rk; i++) {
    k[i] = Math.exp(-(i * i) / (2 * sigma * sigma));
    sum += i ? 2 * k[i] : k[i];
  }
  for (let i = 0; i <= rk; i++) k[i] /= sum;
  return k;
}

/** n×n 영상에 가우스 핵을 가로·세로로 컨볼루션하고 factor를 곱한다(바깥은 0) */
function blur2d(src: Float32Array, n: number, k: Float64Array, factor: number): Float32Array {
  const rk = k.length - 1;
  const tmp = new Float32Array(n * n), out = new Float32Array(n * n);
  for (let y = 0; y < n; y++) {
    const row = y * n;
    for (let x = 0; x < n; x++) {
      let s = 0;
      const a = Math.max(0, x - rk), b = Math.min(n - 1, x + rk);
      for (let j = a; j <= b; j++) s += src[row + j] * k[Math.abs(x - j)];
      tmp[row + x] = s;
    }
  }
  for (let x = 0; x < n; x++) {
    for (let y = 0; y < n; y++) {
      let s = 0;
      const a = Math.max(0, y - rk), b = Math.min(n - 1, y + rk);
      for (let j = a; j <= b; j++) s += tmp[j * n + x] * k[Math.abs(y - j)];
      out[y * n + x] = s * factor;
    }
  }
  return out;
}

interface Sprite { canvas: HTMLCanvasElement | null; half: number; peakTone: number }
interface SpriteSet {
  key: string;
  n: number;
  c: number;
  /** 채널별 S = (별상 ⊗ 화면 가우스) ÷ (이상적인 점의 중심값). 완전히 날카로운 별의 중심이 1 */
  r: Float32Array; g: Float32Array; b: Float32Array;
  /** 중심에서 체비쇼프 거리 d인 화소들의 세 채널 최댓값 */
  ringMax: Float32Array;
  peak: number;
  sprites: Map<number, Sprite>;
}
const spriteSets: SpriteSet[] = [];

function spriteSetFor(psf: PsfOptions, arcsecPerPx: number, sigmaD: number): SpriteSet {
  const kernel = gauss1d(sigmaD);
  const glare = gauss1d(sigmaD * GLARE_SCALE);
  const half = Math.min(MAX_SPRITE_HALF, Math.ceil(psfExtentArcsec(psf) / arcsecPerPx) + glare.length + 1);
  const n = 2 * half + 1;
  const key = JSON.stringify([psf, arcsecPerPx, sigmaD, n]);
  const i = spriteSets.findIndex((s) => s.key === key);
  if (i >= 0) {
    const hit = spriteSets[i];
    if (i) { spriteSets.splice(i, 1); spriteSets.unshift(hit); }
    return hit;
  }
  const img = psfImageRGB({ ...psf, size: n, arcsecPerPx });
  // 이상적인 점(한 화소)의 중심값이 1이 되게 나눈다
  const center = (1 - GLARE_SHARE) * kernel[0] * kernel[0] + GLARE_SHARE * glare[0] * glare[0];
  const display = (src: Float32Array) => {
    const a = blur2d(src, n, kernel, (1 - GLARE_SHARE) / center);
    const w = blur2d(src, n, glare, GLARE_SHARE / center);
    for (let i = 0; i < a.length; i++) a[i] += w[i];
    return a;
  };
  const shown = chromaticDisplay(img.r, img.g, img.b, chromaticDisplayWeight(psf)); // 표시용 색 보정(근사)
  const r = display(shown.r), g = display(img.g), b = display(shown.b);
  if (psf.spider) {
    extendSpikes(r, n, psf, arcsecPerPx, PSF_WAVELENGTHS.r, kernel.length);
    extendSpikes(g, n, psf, arcsecPerPx, PSF_WAVELENGTHS.g, kernel.length);
    extendSpikes(b, n, psf, arcsecPerPx, PSF_WAVELENGTHS.b, kernel.length);
  }
  const ringMax = new Float32Array(half + 1);
  let peak = 0;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const j = y * n + x;
    // 네모난 영상의 가장자리가 보이지 않도록 바깥 35%를 원형으로 부드럽게 줄인다
    const t = Math.hypot(x - half, y - half) / (half + 0.5);
    const w = t <= 0.65 ? 1 : t >= 1 ? 0 : Math.cos(((t - 0.65) / 0.35) * Math.PI / 2) ** 2;
    if (w < 1) { r[j] *= w; g[j] *= w; b[j] *= w; }
    const v = Math.max(r[j], g[j], b[j]);
    const d = Math.max(Math.abs(x - half), Math.abs(y - half));
    if (v > ringMax[d]) ringMax[d] = v;
    if (v > peak) peak = v;
  }
  const set: SpriteSet = { key, n, c: half, r, g, b, ringMax, peak, sprites: new Map() };
  spriteSets.unshift(set);
  if (spriteSets.length > 4) spriteSets.pop();
  return set;
}

/**
 * 회절 스파이크 잇기. psf.ts는 별상을 30 λ/D까지만 계산하므로 스파이크가 그 자리에서 끊긴다.
 * 실제 스파이크는 거미발 날개(폭 w = SPIDER_VANE_WIDTH·D)의 회절 무늬라서 세기가 sinc²(π·w·θ/λ)를 따라
 * 첫 영점 θ = λ/w(약 67 λ/D)까지 서서히 줄어든다. 계산 범위 끝의 스파이크 단면(바탕을 뺀 값)을 이 비율로 이어 그린다.
 * 초점이 크게 어긋나 스파이크가 흐려진 경우(흐림 원 > 4 λ/D)는 잇지 않는다. 표시용 근사.
 */
function extendSpikes(v: Float32Array, n: number, psf: PsfOptions, s: number, nm: number, kernelLen: number) {
  const c = n >> 1;
  const ld = nm * 1e-6 / psf.apertureMm * ARCSEC; // λ/D(각초)
  const blur = Math.abs(psf.defocusArcsec ?? 0);
  if (blur > 4 * ld) return;
  // 이어 붙이는 자리: 계산 범위가 가장 짧은 청색(460 nm)의 30 λ/D 안쪽, 화면 가우스의 영향이 없는 곳.
  // 세 채널이 같은 자리에서 시작해야 스파이크 색이 한쪽으로 치우치지 않는다.
  const ldBlue = PSF_WAVELENGTHS.b * 1e-6 / psf.apertureMm * ARCSEC;
  const edge = Math.floor((30 * ldBlue + blur / 2) / s) - kernelLen;
  const end = Math.min(c, Math.ceil(ld / SPIDER_VANE_WIDTH / s));
  if (edge < 3 || edge >= end) return;
  // 스파이크 단면의 반폭(화소): 회절 폭(약 λ/D) · 시상 · 화면 가우스(σ ≈ (핵 길이 − 1)/3)를 합친 σ의 3배
  const sigma = Math.hypot(0.5 * ld / s, psf.seeingArcsec * FWHM_TO_SIGMA / s, (kernelLen - 1) / 3);
  const k = Math.max(1, Math.min(edge - 1, Math.ceil(3 * sigma)));
  const sinc2 = (x: number) => { const a = Math.PI * SPIDER_VANE_WIDTH * x * s / ld; return a ? (Math.sin(a) / a) ** 2 : 1; };
  const f0 = sinc2(edge);
  // 네 방향(+x, −x, +y, −y). (dx, dy) = 스파이크 방향, (tx, ty) = 가로 방향
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const tx = -dy, ty = dx;
    const at = (along: number, across: number) => (c + dy * along + ty * across) * n + (c + dx * along + tx * across);
    const prof: number[] = [];
    for (let q = -k; q <= k; q++) prof.push(v[at(edge, q)]);
    const base = Math.min(prof[0], prof[prof.length - 1]);
    const excess = prof.map((p) => Math.max(0, p - base));
    for (let x = edge + 1; x <= end; x++) {
      const f = sinc2(x) / f0;
      for (let q = -k; q <= k; q++) {
        const j = at(x, q);
        v[j] = Math.max(v[j], excess[q + k] * f);
      }
    }
  }
}

/**
 * 표시용 색 보정의 세기(0~1). 초점이 맞았을 때 1, 초점 흐림 원이 별상 크기(시상 FWHM과 첫 어두운 고리 지름 중 큰 값)를
 * 넘으면 줄어들어 3배에서 0이 된다. 아래 chromaticDisplay 참고.
 */
export function chromaticDisplayWeight(psf: PsfOptions): number {
  const core = Math.max(psf.seeingArcsec, 2 * firstDarkRingArcsec(psf.apertureMm, 550, psf.obstruction));
  const d = Math.abs(psf.defocusArcsec ?? 0);
  return Math.max(0, Math.min(1, (3 * core - d) / (2 * core)));
}

/**
 * 표시용 색 보정(근사). 색수차가 있으면 청·적 채널의 빛이 별 가운데에서 빠져 둘레로 퍼진다. 화면에는
 * 채널 = max(녹색, 그 채널)로 그려서, 가운데에서 빠진 몫은 별의 색을 바꾸지 않은 것처럼 두고 둘레로 퍼진 몫만 색 번짐으로 보인다.
 * 까닭: 눈의 청색 감지 세포는 드문드문 있어 해상도가 낮고, 눈 자체의 색수차(450~550 nm 사이 약 1 디옵터)로 늘 흐린 청색 상을 본다.
 * 그래서 실제로 색지움 굴절 망원경을 볼 때도 별 가운데의 색(예: 알비레오의 금색·청색)은 거의 그대로 보이고,
 * 밝은 별 둘레의 청·보라색 번짐만 눈에 띈다. 초점을 크게 어긋나게 하면(weight → 0) 원래 채널 값을 그대로 써서
 * 초점 안·밖의 색 테두리가 보이게 한다. 단면 그래프는 보정하지 않은 이론값을 그린다.
 */
function chromaticDisplay(r: Float32Array, g: Float32Array, b: Float32Array, weight: number): { r: Float32Array; b: Float32Array } {
  if (weight <= 0) return { r, b };
  const r2 = new Float32Array(r.length), b2 = new Float32Array(b.length);
  for (let i = 0; i < r.length; i++) {
    r2[i] = r[i] + weight * Math.max(0, g[i] - r[i]);
    b2[i] = b[i] + weight * Math.max(0, g[i] - b[i]);
  }
  return { r: r2, b: b2 };
}

/**
 * 화면 밝기를 정하는 휘도 가중치(ITU-R BT.709: 0.2126 R + 0.7152 G + 0.0722 B). 흰 별(세 채널이 같음)은 휘도 = 채널 값이다.
 * 눈은 청색 빛에 둔감하므로, 색지움 렌즈처럼 청색 채널만 넓게 퍼진 번짐은 아주 밝은 별에서만 보이게 된다.
 */
const LUMA_R = 0.2126, LUMA_G = 0.7152, LUMA_B = 0.0722;

/**
 * 밝기 단위 u(중심값 1인 점의 밝기)와 색 단계의 스프라이트.
 * 화소 값 = 별의 색 × tone(u·휘도) × (채널 ÷ 가장 큰 채널). 세 채널이 같으면 색 × tone(u·S)와 같다.
 * 채널마다 따로 로그 곡선을 쓰면 희미한 청·적 번짐이 녹색 중심만큼 밝게 올라와 별 전체가 물들어 보이므로,
 * 보이는지와 밝기는 휘도로 정하고 색은 채널 비율로만 입힌다(밤눈은 희미한 빛의 색을 약하게 느끼므로 진한 색으로 키우지 않는다. 표시용 근사).
 */
function makeSprite(set: SpriteSet, u: number, bucket: number): Sprite {
  const tint = tintOfBucket(bucket);
  const tmax = Math.max(tint[0], tint[1], tint[2]);
  const thr = toneInverse(0.5 / 255 / tmax); // 화면 밝기 0.5/255가 되는 u·S
  let half = -1;
  for (let d = set.c; d >= 0; d--) if (u * set.ringMax[d] >= thr) { half = d; break; }
  const peakTone = tone(u * set.peak);
  if (half < 0) return { canvas: null, half: 0, peakTone };
  const w = 2 * half + 1;
  const canvas = makeCanvas(w, w);
  const ctx = canvas.getContext('2d');
  if (!ctx) return { canvas: null, half: 0, peakTone };
  const data = ctx.createImageData(w, w);
  const px = data.data;
  const n = set.n, o0 = set.c - half;
  for (let y = 0; y < w; y++) {
    const row = (o0 + y) * n + o0;
    for (let x = 0; x < w; x++) {
      const j = row + x, o = 4 * (y * w + x);
      const r = set.r[j], g = set.g[j], b = set.b[j];
      const Y = LUMA_R * r + LUMA_G * g + LUMA_B * b;
      const top = Math.max(r, g, b);
      const k = top > 0 ? tone(u * Y) / top : 0;
      px[o] = 255 * Math.min(1, tint[0] * r * k);
      px[o + 1] = 255 * Math.min(1, tint[1] * g * k);
      px[o + 2] = 255 * Math.min(1, tint[2] * b * k);
      px[o + 3] = 255;
    }
  }
  ctx.putImageData(data, 0, 0);
  return { canvas, half, peakTone };
}

/** 별 하나를 'lighter' 합성으로 그린다. 밝기 단계 사이는 globalAlpha로 이어 붙여 반짝임이 부드럽게 변한다 */
function drawSprite(c: Ctx, set: SpriteSet, x: number, y: number, mag: number, bv: number, limit: number, twinkle: number) {
  const u = starGain(mag, limit) * twinkle;
  if (!(u > 0)) return;
  const q = Math.ceil(Math.log(u) / LOG_STEP - 1e-9);
  const bucket = colourBucket(bv);
  const key = (q + 2000) * 16 + bucket;
  let sp = set.sprites.get(key);
  if (!sp) {
    if (set.sprites.size > 3000) set.sprites.clear();
    sp = makeSprite(set, Math.exp(q * LOG_STEP), bucket);
    set.sprites.set(key, sp);
  }
  if (!sp.canvas) return;
  const alpha = sp.peakTone > 0 ? Math.min(1, tone(u * set.peak) / sp.peakTone) : 1;
  c.globalAlpha = alpha;
  c.drawImage(sp.canvas, x - sp.half - 0.5, y - sp.half - 0.5);
}

// ───────────────────────── 배경별 목록(캐시) ─────────────────────────

const fieldCache: { key: string; list: FieldStarList }[] = [];
function cachedFieldStars(target: Target, radiusArcsec: number, limit: number): FieldStarList {
  const key = [target.direction.join(','), target.practice ?? '', target.hip ?? '', target.doubleId ?? '', target.body ?? '',
    radiusArcsec.toFixed(2), limit.toFixed(3)].join('|');
  const hit = fieldCache.find((f) => f.key === key);
  if (hit) return hit.list;
  const list = fieldStars(target, radiusArcsec, { synthetic: true, limit });
  fieldCache.unshift({ key, list });
  if (fieldCache.length > 4) fieldCache.pop();
  return list;
}

// ───────────────────────── 행성·달 ─────────────────────────

interface BodyGeometry {
  body: BodyId;
  /** 적도 반지름, 극 반지름(각초) */
  R: number; Rpol: number;
  /** 자전축 북극의 위치각(도). 없으면 null(태양·수성·금성) */
  polePA: number | null;
  /** 행성 중심에서 본 지구의 위도(도, 북 +). 띠·극관의 휘어짐에 쓴다 */
  earthLat: number;
  limbPA: number;
  phase: number;
  rings?: ReturnType<typeof ringGeometry>;
  moons?: GalileanMoon[];
  shadows?: { id: GalileanId; x: number; y: number }[];
  moon?: MoonOrientation;
}

function earthLatitude(body: Astronomy.Body, date: Date): number {
  const g = Astronomy.GeoVector(body, date, false);
  const d = unit([g.x, g.y, g.z]);
  const n = Astronomy.RotationAxis(body, date).north;
  return Math.asin(Math.max(-1, Math.min(1, -dot([n.x, n.y, n.z], d)))) / DEG;
}

function bodyGeometry(target: Target, timeMs: number): BodyGeometry {
  const body = target.body!;
  const R = target.diameter / 2;
  const base: BodyGeometry = { body, R, Rpol: R, polePA: null, earthLat: 0, limbPA: 0, phase: target.illuminated };
  if (body === 'Sun') return { ...base, phase: 1 };
  if (body === 'Moon') {
    const moon = moonOrientation(timeMs);
    return { ...base, polePA: moon.polePA, limbPA: moon.brightLimbPA, moon };
  }
  const limbPA = brightLimbPA(body, timeMs);
  if (body === 'Jupiter' || body === 'Saturn') {
    const d = oblateDisk(body, timeMs);
    const g: BodyGeometry = { ...base, R: d.equatorialArcsec, Rpol: d.polarArcsec, polePA: d.polePA, earthLat: d.earthLatDeg, limbPA };
    if (body === 'Saturn') g.rings = ringGeometry(timeMs);
    else { g.moons = jupiterMoons(timeMs); g.shadows = jupiterShadows(timeMs); }
    return g;
  }
  if (body === 'Mars') {
    return { ...base, polePA: polePA('Mars', timeMs), earthLat: earthLatitude(Astronomy.Body.Mars, new Date(timeMs)), limbPA };
  }
  return { ...base, limbPA };
}

/** 위상 모양(밝은 쪽이 +x). k = 밝게 보이는 비율 */
function litPath(s: Ctx, R: number, k: number) {
  const e = 2 * k - 1;
  s.moveTo(0, -R);
  s.arc(0, 0, R, -Math.PI / 2, Math.PI / 2);
  s.ellipse(0, 0, Math.max(1e-3, Math.abs(e) * R), R, 0, Math.PI / 2, -Math.PI / 2, e < 0);
  s.closePath();
}

/**
 * 위도 φ인 선의 지구 쪽에서 보이는 부분(정사영, 반지름 1). 북쪽 위, 관측자 위도 B.
 * 반환 점 (x, yUp). 보이는 부분이 없으면 빈 배열.
 */
function latitudeArc(phiDeg: number, bDeg: number, steps = 24): [number, number][] {
  const phi = phiDeg * DEG, b = bDeg * DEG;
  const t = Math.tan(phi) * Math.tan(b);
  let lim: number;
  if (t >= 1) lim = Math.PI; else if (t <= -1) return []; else lim = Math.acos(-t);
  const pts: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const l = -lim + (2 * lim * i) / steps;
    pts.push([Math.cos(phi) * Math.sin(l), Math.sin(phi) * Math.cos(b) - Math.cos(phi) * Math.sin(b) * Math.cos(l)]);
  }
  return pts;
}

/** 위도 φ1~φ2 띠를 칠한다. 국소 좌표: x 적도 방향, y 남극 쪽(+). R·Rp는 화소 */
function fillBand(s: Ctx, R: number, Rp: number, b: number, phi1: number, phi2: number, color: string) {
  const top = latitudeArc(phi2, b), bottom = latitudeArc(phi1, b);
  if (!top.length && !bottom.length) return;
  s.beginPath();
  const put = (p: [number, number], first: boolean) => (first ? s.moveTo(p[0] * R, -p[1] * Rp) : s.lineTo(p[0] * R, -p[1] * Rp));
  top.forEach((p, i) => put(p, i === 0));
  bottom.slice().reverse().forEach((p, i) => put(p, !top.length && i === 0));
  s.closePath();
  s.fillStyle = color;
  s.fill();
}

/** 극 지역(|위도| > φ) 칠하기: 위도선 타원 안쪽. 화면 뒤쪽 부분은 원반 테두리로 잘린다(단순화) */
function fillPolar(s: Ctx, R: number, Rp: number, b: number, phiDeg: number, color: string) {
  const phi = phiDeg * DEG, bb = b * DEG;
  const cyUp = Math.sin(phi) * Math.cos(bb);
  s.beginPath();
  s.ellipse(0, -cyUp * Rp, Math.cos(phi) * R, Math.max(1e-3, Math.cos(phi) * Math.abs(Math.sin(bb)) * Rp), 0, 0, 2 * Math.PI);
  // 극 쪽으로 원반 끝까지 채우기 위해 사각형을 더한다
  const sign = phiDeg > 0 ? -1 : 1;
  s.rect(-R, sign > 0 ? -cyUp * Rp : -Rp - 2, 2 * R, sign > 0 ? Rp + 2 + cyUp * Rp : Rp + 2 - cyUp * Rp);
  s.fillStyle = color;
  s.fill('nonzero');
}

function paintRings(s: Ctx, g: BodyGeometry, px: number, front: boolean) {
  const rg = g.rings!;
  const A = g.R * px;
  const k = Math.max(0.004, rg.minorRatio);
  s.save();
  s.rotate(rg.rotation);
  const side = front ? rg.frontSide : -rg.frontSide;
  const big = A * RING_OUTER + 4;
  s.beginPath();
  s.rect(-big, side > 0 ? 0 : -big, 2 * big, big);
  s.clip();
  for (const ring of RINGS) {
    const ro = ring.outer * A, ri = ring.inner * A;
    s.beginPath();
    s.ellipse(0, 0, ro, ro * k, 0, 0, 2 * Math.PI);
    s.moveTo(ri, 0);
    s.ellipse(0, 0, ri, ri * k, 0, 0, 2 * Math.PI);
    s.fillStyle = ring.color;
    s.fill('evenodd');
  }
  s.restore();
}

/** 행성·달 하나를 하늘 기준 좌표(정립 화면, 원점 = 중심, 단위 = 화소)에 날카롭게 그린다 */
function paintBody(s: Ctx, g: BodyGeometry, px: number) {
  const R = g.R * px, Rp = g.Rpol * px;
  if (g.body === 'Sun') {
    const grad = s.createRadialGradient(0, 0, 0, 0, 0, R);
    grad.addColorStop(0, '#fff8e2'); grad.addColorStop(0.7, '#fbe3a6'); grad.addColorStop(1, '#e9b45c');
    s.fillStyle = grad;
    s.beginPath(); s.arc(0, 0, R, 0, 2 * Math.PI); s.fill();
    return;
  }
  const rot = g.polePA === null ? 0 : paToAngle(g.polePA) + Math.PI / 2; // 적도(긴 축) 방향
  if (g.rings) paintRings(s, g, px, false);
  s.save();
  s.beginPath();
  s.ellipse(0, 0, R, Rp, rot, 0, 2 * Math.PI);
  s.clip();
  s.fillStyle = g.body === 'Moon' ? '#d9d5c9' : BODY_INFO[g.body].color;
  s.fillRect(-R - 2, -R - 2, 2 * R + 4, 2 * R + 4);
  // 표면 무늬(국소 좌표: x 적도 방향, y 남극 쪽)
  s.save();
  s.rotate(rot);
  if (g.body === 'Jupiter') {
    // 목성의 띠: 위도 범위는 흔히 보이는 모습을 단순화한 설명용 값(관측 자료 아님). 대적점은 넣지 않는다
    const brown = (a: number) => `rgba(150,88,62,${a})`;
    fillPolar(s, R, Rp, g.earthLat, 52, 'rgba(120,96,80,0.35)');
    fillPolar(s, R, Rp, g.earthLat, -52, 'rgba(120,96,80,0.35)');
    fillBand(s, R, Rp, g.earthLat, 24, 31, brown(0.28));
    fillBand(s, R, Rp, g.earthLat, 7, 18, brown(0.62));
    fillBand(s, R, Rp, g.earthLat, -20, -7, brown(0.55));
    fillBand(s, R, Rp, g.earthLat, -32, -26, brown(0.28));
  } else if (g.body === 'Saturn') {
    // 토성의 띠: 단순화한 설명용 무늬
    fillPolar(s, R, Rp, g.earthLat, 60, 'rgba(130,120,80,0.35)');
    fillPolar(s, R, Rp, g.earthLat, -60, 'rgba(130,120,80,0.35)');
    fillBand(s, R, Rp, g.earthLat, 14, 24, 'rgba(170,140,80,0.3)');
    fillBand(s, R, Rp, g.earthLat, -24, -14, 'rgba(170,140,80,0.3)');
  } else if (g.body === 'Mars') {
    // 화성 극관: 지구 쪽으로 기운 극 하나만, 크기는 단순화(계절 변화 무시). 짙은 무늬는 넣지 않는다
    fillPolar(s, R, Rp, g.earthLat, g.earthLat >= 0 ? 78 : -78, 'rgba(250,250,255,0.9)');
  }
  s.restore();
  if (g.moon) paintMoonFeatures(s, g.moon, R);
  if (g.shadows) {
    // 위성 그림자(검은 점). 크기는 알아보기 쉽게 정한 표시용 값
    const rs = Math.max(1.6, 0.035 * R);
    s.fillStyle = 'rgba(0,0,0,0.9)';
    for (const sh of g.shadows) { s.beginPath(); s.arc(sh.x * px, sh.y * px, rs, 0, 2 * Math.PI); s.fill(); }
  }
  if (g.moons) {
    // 목성 앞을 지나는 위성: 밝은 원반 위의 작은 점(표시용 크기)
    const rm = Math.max(1.6, 0.035 * R);
    for (const m of g.moons) if (m.transit) {
      s.beginPath(); s.arc(m.x * px, m.y * px, rm, 0, 2 * Math.PI);
      s.fillStyle = 'rgba(255,250,235,0.85)'; s.fill();
      s.lineWidth = Math.max(0.8, rm * 0.35); s.strokeStyle = 'rgba(90,60,40,0.6)'; s.stroke();
    }
  }
  // 가장자리 어두워짐
  const limb = s.createRadialGradient(0, 0, R * 0.35, 0, 0, R);
  limb.addColorStop(0, 'rgba(0,0,0,0)');
  limb.addColorStop(1, g.body === 'Moon' ? 'rgba(0,0,0,0.12)' : 'rgba(0,0,0,0.4)');
  s.fillStyle = limb;
  s.fillRect(-R - 2, -R - 2, 2 * R + 4, 2 * R + 4);
  // 밤 쪽: 밝은 가장자리 방향(limbPA)으로 위상 모양을 남기고 나머지를 어둡게(달은 지구조 빛을 조금 남긴다)
  s.save();
  s.rotate(paToAngle(g.limbPA));
  s.beginPath();
  s.rect(-R - 4, -R - 4, 2 * R + 8, 2 * R + 8);
  litPath(s, R + 0.5, Math.max(0, Math.min(1, g.phase)));
  s.fillStyle = g.body === 'Moon' ? 'rgba(2,4,10,0.965)' : 'rgba(2,4,10,0.985)';
  s.fill('evenodd');
  s.restore();
  s.restore();
  if (g.rings) paintRings(s, g, px, true);
}

/** 달의 단순화한 지도. 바다는 불규칙한 모양이라 지름(최대 폭) 원의 0.75배로 줄여 그린다(위치만 맞춘 단순화) */
const MARE_SCALE = 0.75;
function paintMoonFeatures(s: Ctx, o: MoonOrientation, R: number) {
  s.beginPath();
  for (const f of MOON_FEATURES) {
    if (f.kind !== 'mare') continue;
    const p = moonFeatureOffset(f, o);
    if (!p.visible) continue;
    const rx = p.rx * R * MARE_SCALE, ry = Math.max(0.5, p.ry * R * MARE_SCALE);
    s.moveTo(p.x * R + rx * Math.cos(p.angle), p.y * R + rx * Math.sin(p.angle));
    s.ellipse(p.x * R, p.y * R, rx, ry, p.angle, 0, 2 * Math.PI);
  }
  s.fillStyle = 'rgba(78,80,92,0.55)';
  s.fill('nonzero');
  for (const f of MOON_FEATURES) {
    if (f.kind !== 'crater') continue;
    const p = moonFeatureOffset(f, o);
    if (!p.visible) continue;
    const rx = Math.max(0.8, p.rx * R), ry = Math.max(0.5, p.ry * R);
    s.beginPath();
    s.ellipse(p.x * R, p.y * R, rx, ry, p.angle, 0, 2 * Math.PI);
    s.fillStyle = 'rgba(255,255,248,0.3)';
    s.fill();
    s.lineWidth = Math.max(0.7, 0.18 * rx);
    s.strokeStyle = 'rgba(60,60,72,0.6)';
    s.stroke();
  }
}

let filterOk: boolean | null = null;
function canFilter(): boolean {
  if (filterOk === null) {
    const t = makeCanvas(1, 1).getContext('2d');
    if (t && 'filter' in t) { t.filter = 'blur(2px)'; filterOk = t.filter === 'blur(2px)'; } else filterOk = false;
  }
  return filterOk;
}

/** src를 σ 화소로 흐려 dst에 그린다(현재 합성 방식 그대로). filter가 없는 브라우저는 줄였다 늘리는 근사 */
function blurDraw(dst: Ctx, src: HTMLCanvasElement, sigma: number) {
  if (!(sigma > 0.3)) { dst.drawImage(src, 0, 0); return; }
  if (canFilter()) {
    dst.filter = `blur(${sigma.toFixed(2)}px)`;
    dst.drawImage(src, 0, 0);
    dst.filter = 'none';
    return;
  }
  const f = Math.max(1, sigma * 1.5);
  const small = makeCanvas(src.width / f, src.height / f);
  const sc = small.getContext('2d')!;
  sc.drawImage(src, 0, 0, small.width, small.height);
  dst.drawImage(small, 0, 0, src.width, src.height);
}

/** 채널별 흐림 σ(화소): 시상 + 회절 중심부 + 흐림 원(고른 원판의 σ = 지름/4) */
function channelSigmas(v: ViewOptics, px: number) {
  const seeing = v.psf.seeingArcsec * FWHM_TO_SIGMA;
  const core = (nm: number) => 1.029 * nm * 1e-6 / v.apertureMm * ARCSEC * FWHM_TO_SIGMA;
  const c = v.psf.chromaticArcsec as { r: number; b: number };
  const d = v.defocusArcsec;
  const sig = (nm: number, blur: number) => px * Math.hypot(seeing, core(nm), blur / 4);
  return { r: sig(630, Math.abs(d + c.r)), g: sig(550, Math.abs(d)), b: sig(460, Math.abs(d + c.b)) };
}

const bodyCache: { key: string; canvas: HTMLCanvasElement; half: number }[] = [];

/** 행성 그림(흐림·색수차 반영, 검은 바탕). 같은 조건이면 저장해 둔 그림을 쓴다 */
function bodyImage(g: BodyGeometry, v: ViewOptics, px: number, sgn: number, fieldR: number) {
  const sig = channelSigmas(v, px);
  const smax = Math.max(sig.r, sig.g, sig.b);
  const extent = g.R * px * (g.rings ? RING_OUTER + 0.05 : 1.03) + 3 * smax + 3;
  const half = Math.ceil(Math.min(extent, fieldR + 16));
  const q = (x: number, k = 100) => Math.round(x * k) / k;
  const key = JSON.stringify([g.body, q(g.R * px), q(g.Rpol * px), g.polePA === null ? null : q(g.polePA, 5), q(g.earthLat, 5),
    q(g.limbPA, 5), q(g.phase, 500), g.rings ? [q(g.rings.tiltDeg, 10), q(g.rings.rotation, 50)] : 0,
    g.moon ? [q(g.moon.libLon, 10), q(g.moon.libLat, 10), q(g.moon.polePA, 5)] : 0,
    g.moons?.filter((m) => m.transit).map((m) => [q(m.x * px, 4), q(m.y * px, 4)]) ?? 0,
    g.shadows?.map((m) => [q(m.x * px, 4), q(m.y * px, 4)]) ?? 0,
    q(sig.r, 20), q(sig.g, 20), q(sig.b, 20), half, sgn]);
  const hit = bodyCache.find((b) => b.key === key);
  if (hit) return hit;
  const w = 2 * half;
  const sharp = makeCanvas(w, w);
  const s = sharp.getContext('2d')!;
  s.fillStyle = '#000';
  s.fillRect(0, 0, w, w);
  s.translate(half, half);
  s.scale(sgn, sgn); // 도립상 = 180° 회전
  paintBody(s, g, px);
  const out = makeCanvas(w, w);
  const o = out.getContext('2d')!;
  o.fillStyle = '#000';
  o.fillRect(0, 0, w, w);
  o.globalCompositeOperation = 'lighter';
  // 색수차: 가장 덜 흐린 채널의 흐림으로 원반을 그린 뒤, 더 흐린 채널(색지움 렌즈의 청·적 등)의 번진 빛을
  // 채널별 '밝은 쪽 고르기'(lighten)로 겹쳐 원반 둘레에 색 테두리를 만든다. 밝은 원반이 눈에 하얗게 보이고
  // 둘레에만 보라색(초점 바깥에서는 초록색) 테두리가 보이는 모습을 흉내 낸 표시용 근사다(빛의 양을 보존하지 않는다).
  const smin = Math.min(sig.r, sig.g, sig.b);
  blurDraw(o, sharp, smin);
  const tmp = makeCanvas(w, w);
  const t = tmp.getContext('2d')!;
  o.globalCompositeOperation = 'lighten';
  for (const [color, sigma] of [['#ff0000', sig.r], ['#00ff00', sig.g], ['#0000ff', sig.b]] as const) {
    if (sigma < smin + 0.15) continue;
    t.globalCompositeOperation = 'source-over';
    t.drawImage(sharp, 0, 0);
    t.globalCompositeOperation = 'multiply';
    t.fillStyle = color;
    t.fillRect(0, 0, w, w);
    blurDraw(o, tmp, sigma);
  }
  const entry = { key, canvas: out, half };
  bodyCache.unshift(entry);
  if (bodyCache.length > 4) bodyCache.pop();
  return entry;
}

// ───────────────────────── 글자 ─────────────────────────

/** 어두운 그림 위의 글자 */
function label(c: Ctx, text: string, x: number, y: number, fontPx: number, align: CanvasTextAlign = 'center', color: string = ON_PHOTO.ink, weight = 400) {
  c.font = `${weight} ${fontPx}px ${MAP_FONT}`;
  c.textAlign = align;
  c.textBaseline = 'middle';
  c.lineWidth = Math.max(2, fontPx / 3.4);
  c.lineJoin = 'round';
  c.strokeStyle = ON_PHOTO.halo;
  c.strokeText(text, x, y);
  c.fillStyle = color;
  c.fillText(text, x, y);
}

function drawCompass(c: Ctx, cx: number, cy: number, r: number, galileo: boolean, fontPx: number) {
  const { north, east } = compassVectors(galileo);
  const L = Math.min(1.7 * fontPx, 0.22 * r), reach = L + 0.95 * fontPx;
  // 왼쪽 아래에 두되, 시야가 작으면 글자가 잘리지 않을 때까지 가운데로 당긴다
  let k = 1;
  while (k > 0.1 && [north, east].some((v) => Math.hypot(-0.6 * r * k + v.x * reach, 0.5 * r * k + v.y * reach) > r - 0.8 * fontPx)) k -= 0.05;
  const ox = cx - 0.6 * r * k, oy = cy + 0.5 * r * k;
  for (const [vec, text] of [[north, '북'], [east, '동']] as const) {
    c.strokeStyle = c.fillStyle = ON_PHOTO.ink;
    c.lineWidth = fontPx / 10;
    const tx = ox + vec.x * L, ty = oy + vec.y * L;
    c.beginPath(); c.moveTo(ox, oy); c.lineTo(tx, ty); c.stroke();
    const head = fontPx * 0.5, px = -vec.y, py = vec.x;
    c.beginPath();
    c.moveTo(tx + vec.x * head * 0.6, ty + vec.y * head * 0.6);
    c.lineTo(tx - vec.x * head * 0.5 + px * head * 0.45, ty - vec.y * head * 0.5 + py * head * 0.45);
    c.lineTo(tx - vec.x * head * 0.5 - px * head * 0.45, ty - vec.y * head * 0.5 - py * head * 0.45);
    c.closePath(); c.fill();
    label(c, text, tx + vec.x * fontPx * 0.95, ty + vec.y * fontPx * 0.95, fontPx);
  }
}

/** 이름표가 서로 겹치지 않게 놓는다. 후보 위치를 차례로 시도하고, 모두 겹치면 그 이름표는 생략한다 */
class LabelPlacer {
  private boxes: { x0: number; y0: number; x1: number; y1: number }[] = [];
  constructor(private c: Ctx) {}
  /** 이미 차지한 영역(예: 행성 원반)을 더한다 */
  block(x0: number, y0: number, x1: number, y1: number) { this.boxes.push({ x0, y0, x1, y1 }); }
  place(text: string, candidates: [number, number][], fontPx: number, align: CanvasTextAlign = 'center'): boolean {
    this.c.font = `400 ${fontPx}px ${MAP_FONT}`;
    const w = this.c.measureText(text).width + 4, h = fontPx * 1.15;
    for (const [x, y] of candidates) {
      const x0 = align === 'left' ? x - 2 : x - w / 2, box = { x0, y0: y - h / 2, x1: x0 + w, y1: y + h / 2 };
      if (this.boxes.some((b) => box.x0 < b.x1 && box.x1 > b.x0 && box.y0 < b.y1 && box.y1 > b.y0)) continue;
      this.boxes.push(box);
      label(this.c, text, x, y, fontPx, align);
      return true;
    }
    return false;
  }
}

/** 화면 거리 gap보다 가까운 구성 별을 한 이름표로 묶는다(예: 엡실론 리라 저배율 "A·B") */
function clusterLabels(points: { x: number; y: number; mag: number; label: string }[], gap: number) {
  const groups: { x: number; y: number; mag: number; labels: string[] }[] = [];
  for (const p of [...points].sort((a, b) => a.mag - b.mag)) {
    if (!p.label) continue;
    const g = groups.find((q) => Math.hypot(q.x - p.x, q.y - p.y) < gap);
    if (g) g.labels.push(p.label);
    else groups.push({ x: p.x, y: p.y, mag: p.mag, labels: [p.label] });
  }
  return groups;
}

// ───────────────────────── 접안 시야 ─────────────────────────

/** 표시용 갈릴레이 위성 색(자료 아님) */
const MOON_BV = 0.8;

export function drawEyepiece(canvas: HTMLCanvasElement, scope: Telescope, target: Target, opts: EyepieceOptions = { timeMs: Date.now() }): EyepieceReport {
  const start = performance.now();
  const v = viewOptics(scope, opts);
  const report: EyepieceReport = {
    starsDrawn: 0, syntheticDrawn: 0, catalogLimitNote: false,
    defocusArcsec: Math.abs(v.defocusArcsec), chromaticArcsec: v.chromaticArcsec,
    limitMag: v.limit, syntheticDropped: 0, frameMs: 0,
  };
  const c = canvas.getContext('2d');
  if (!c) return report;
  const W = canvas.width, H = canvas.height, size = Math.min(W, H);
  const cx = W / 2, cy = H / 2;
  const r = size / 2 - 1; // 둘레의 겹선은 optics.css가 그린다
  const px = r / v.fieldRadiusArcsec; // 화소 / 각초
  const sgn = v.galileo ? 1 : -1;
  const motion = opts.motion ?? null;
  const twinkle = motion && Number.isFinite(motion.twinkle) ? Math.max(0.2, Math.min(2, motion.twinkle)) : 1;
  const ox = cx + sgn * (motion?.dx || 0) * px, oy = cy + sgn * (motion?.dy || 0) * px; // 하늘 원점(대상)의 화면 위치
  const sx = (x: number) => ox + sgn * x * px, sy = (y: number) => oy + sgn * y * px;
  const labels = opts.labels !== false;
  // 화면에서 13 px로 보이게. 캔버스(900 px)는 보통 그보다 작게 줄여 보인다
  const fontPx = canvasFontPx(canvas, 13, Math.max(11, Math.round(size / 50)), 15);

  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
  c.globalCompositeOperation = 'source-over';
  c.clearRect(0, 0, W, H);
  c.beginPath();
  c.arc(cx, cy, r, 0, 2 * Math.PI);
  c.fillStyle = '#020511';
  c.fill();
  c.save();
  c.clip();

  const body = target.body ? bodyGeometry(target, opts.timeMs) : null;
  const set = spriteSetFor(v.psf, 1 / px, Math.max(0.8, size / 900));
  const fieldR = v.fieldRadiusArcsec;
  const reach = fieldR + (set.c + 2) / px;
  c.globalCompositeOperation = 'lighter';
  const drawStar = (x: number, y: number, mag: number, bv: number): boolean => {
    if (!(mag <= v.limit) || Math.hypot(x, y) > reach) return false;
    drawSprite(c, set, sx(x), sy(y), mag, bv, v.limit, twinkle);
    return Math.hypot(x, y) <= fieldR;
  };

  // 배경별(태양을 볼 때는 그리지 않는다). 행성·달 원반 뒤의 별은 가린다
  if (target.body !== 'Sun') {
    const list = cachedFieldStars(target, reach, v.limit);
    report.syntheticDropped = list.syntheticDropped ?? 0;
    report.catalogLimitNote = !target.practice && v.limit > CATALOG_LIMIT;
    const hide = body ? body.R : 0;
    for (const s of list) {
      if (hide && Math.hypot(s.x, s.y) < hide) continue;
      if (drawStar(s.x, s.y, s.mag, s.bv)) {
        report.starsDrawn++;
        if (s.synthetic || target.practice) report.syntheticDrawn++;
      }
    }
  }

  // 대상 별(이중성은 구성 별 각자의 등급·색으로)
  const tStars = targetStars(target);
  for (const s of tStars) {
    if (drawStar(s.x, s.y, s.mag, s.bv)) {
      report.starsDrawn++;
      if (target.practice) report.syntheticDrawn++;
    }
  }

  // 행성·달
  if (body) {
    const img = bodyImage(body, v, px, sgn, r);
    // 표면 밝기: 사출동공이 작을수록 어둡다(수업용 곡선). 행성은 별보다 덜 반짝인다
    const surface = Math.min(1, 0.12 + Math.max(0, v.exitPupil) ** 0.7 * 0.65);
    c.globalAlpha = Math.max(0, Math.min(1, surface * (1 + 0.3 * (twinkle - 1))));
    c.drawImage(img.canvas, ox - img.half, oy - img.half);
    if (body.moons) {
      report.moons = body.moons.map((m) => {
        const inField = Math.hypot(m.x, m.y) <= fieldR;
        const shown = !m.behind && !m.eclipsed;
        if (shown && !m.transit) drawStar(m.x, m.y, m.mag, MOON_BV);
        return { id: m.id, ko: m.ko, visible: shown && inField, behind: m.behind, transit: m.transit, eclipsed: m.eclipsed, inField };
      });
    }
    if (body.rings) report.ringTiltDeg = body.rings.tiltDeg;
  }
  c.globalAlpha = 1;
  c.globalCompositeOperation = 'source-over';

  // 이름표(서로 겹치지 않게)
  if (labels) {
    const placer = new LabelPlacer(c);
    placer.block(cx - 0.6 * r - 3.4 * fontPx, cy + 0.5 * r - 3.4 * fontPx, cx - 0.6 * r + 3.4 * fontPx, cy + 0.5 * r + 3.4 * fontPx); // 방위 표시 자리
    placer.block(cx - 0.3 * r, cy + 0.8 * r, cx + 0.3 * r, cy + 0.92 * r);   // 아래쪽 알림 자리
    if (body?.moons) {
      const Rpx = body.R * px;
      if (Rpx > 4) placer.block(ox - Rpx, oy - Rpx, ox + Rpx, oy + Rpx);
      for (const m of body.moons) {
        if (m.behind || Math.hypot(m.x, m.y) > fieldR) continue;
        const text = m.eclipsed ? `${m.ko}(그림자 속)` : m.transit ? `${m.ko}(앞을 지남)` : m.ko;
        const X = sx(m.x), Y = sy(m.y), d = fontPx * 1.1;
        placer.place(text, [[X, Y + d], [X, Y - d], [X, Y + 2 * d], [X, Y - 2 * d]], fontPx);
      }
    }
    if (tStars.length > 1 && target.components) {
      const pts = tStars.filter((s) => Math.hypot(s.x, s.y) <= fieldR).map((s) => ({ x: sx(s.x), y: sy(s.y), mag: s.mag, label: s.label }));
      const d = fontPx * 0.9;
      for (const g of clusterLabels(pts, fontPx * 1.6)) {
        placer.place(g.labels.join('·'), [[g.x + d, g.y - d], [g.x + d, g.y + d], [g.x - d * 3, g.y - d]], fontPx, 'left');
      }
    }
    if (body?.moon) {
      const Rpx = body.R * px;
      const showCraters = Rpx > 200;
      // 큰 지형부터 이름을 붙이고, 겹치는 이름은 뺀다
      const feats = MOON_FEATURES.filter((f) => f.kind === 'mare' || showCraters).sort((a, b) => b.diameterKm - a.diameterKm);
      if (Rpx > 70) for (const f of feats) {
        const p = moonFeatureOffset(f, body.moon);
        if (!p.visible || !p.lit) continue;
        const X = sx(p.x * body.R), Y = sy(p.y * body.R);
        if (Math.hypot(X - cx, Y - cy) > r * 0.92) continue;
        placer.place(f.ko, [[X, Y], [X, Y - fontPx * 1.2], [X, Y + fontPx * 1.2]], fontPx);
      }
    }
  }
  c.restore(); // 시야 원 클립 해제

  if (labels) drawCompass(c, cx, cy, r, v.galileo, fontPx);

  // 화면 안 알림(모의·단순화 표시)
  const note = (text: string, weight = 400) => label(c, text, cx, cy + 0.86 * r, fontPx, 'center', ON_PHOTO.ink, weight);
  if (body?.body === 'Moon') note('단순화한 지도: 주요 지형의 위치만');
  else if (body?.body === 'Sun') note('실제 태양은 전용 필터 없이 절대 보면 안 돼요', 700);
  else if (body && (body.body === 'Jupiter' || body.body === 'Saturn' || body.body === 'Mars')) note('표면 무늬는 단순화한 모습');
  c.restore();
  report.frameMs = performance.now() - start;
  return report;
}

// ───────────────────────── 확대 창 ─────────────────────────

const insetPsfCache: { key: string; img: PsfImage }[] = [];
function insetPsf(o: PsfOptions & { size: number; arcsecPerPx: number }): PsfImage {
  const key = JSON.stringify(o);
  const hit = insetPsfCache.find((p) => p.key === key);
  if (hit) return hit.img;
  const img = psfImageRGB(o);
  insetPsfCache.unshift({ key, img });
  if (insetPsfCache.length > 4) insetPsfCache.pop();
  return img;
}

/** 확대 창용 표시 채널(chromaticDisplay). 같은 별상·세기면 다시 계산하지 않는다 */
const insetDisplayCache = new WeakMap<PsfImage, { weight: number; r: Float32Array; b: Float32Array }>();
function insetDisplay(img: PsfImage, weight: number): { r: Float32Array; b: Float32Array } {
  const hit = insetDisplayCache.get(img);
  if (hit && hit.weight === weight) return hit;
  const out = { weight, ...chromaticDisplay(img.r, img.g, img.b, weight) };
  insetDisplayCache.set(img, out);
  return out;
}

function bilinear(img: Float32Array, n: number, c: number, X: number, Y: number): number {
  const fx = X + c, fy = Y + c;
  const x0 = Math.floor(fx), y0 = Math.floor(fy);
  if (x0 < 0 || y0 < 0 || x0 >= n - 1 || y0 >= n - 1) return 0;
  const tx = fx - x0, ty = fy - y0, i = y0 * n + x0;
  return (img[i] * (1 - tx) + img[i + 1] * tx) * (1 - ty) + (img[i + n] * (1 - tx) + img[i + n + 1] * tx) * ty;
}

/** 확대 창 밝기 곡선(asinh). 첫 밝은 고리(중심의 약 1.7%)가 잘 보이도록 어두운 쪽을 늘인다 */
const ASINH_A = 0.01;
const ASINH_NORM = Math.asinh(1 / ASINH_A);
const peakCache: { key: string; peak: number; peakG: number }[] = [];

/** 확대 창의 자리(화면 화소): 사진 둘레의 겹선, 사진과 그래프 사이, 그래프 위쪽 글자리, 곡선, 눈금 숫자 */
const PROFILE = { frame: 4, gap: 12, notes: 36, curve: 64, axis: 20 };
/** 폭이 width(화면 화소)인 확대 창의 높이 */
export const profileHeight = (width: number) =>
  Math.round((width - 2 * PROFILE.frame) * PROFILE_ASPECT + 2 * PROFILE.frame + PROFILE.gap + PROFILE.notes + PROFILE.curve + PROFILE.axis);

/**
 * 중심부 확대(실제 축척의 별상 영상, 에어리 무늬가 보이는 축척)와 단면 그래프. 반환: 그린 폭(각초).
 * 위는 어두운 사진 한 장, 아래는 종이 위의 그래프(가장 가까운 쌍을 잇는 흰 선을 따라 잰 상대 밝기)이고 가로 축척이 같다.
 */
export function drawProfile(canvas: HTMLCanvasElement, scope: Telescope, target: Target, opts: EyepieceOptions = { timeMs: Date.now() }): number {
  const css = canvas.width / (canvas.clientWidth || 288); // 캔버스 화소 / 화면 화소
  const edge = Math.round(PROFILE.frame * css);
  const W = canvas.width - 2 * edge, hImg = Math.round(W * PROFILE_ASPECT);
  const span = profileSpan(scope, target, opts);
  const c = canvas.getContext('2d');
  if (!c) return span;
  const v = viewOptics(scope, opts);
  const layout = profileStars(target);
  const gw = Math.max(16, Math.min(W, 230)), gh = Math.max(8, Math.round(gw * PROFILE_ASPECT)); // 계산 격자
  const s = span / gw;
  const sgn = v.galileo ? 1 : -1;
  const m = opts.motion ?? null;
  const twinkle = m && Number.isFinite(m.twinkle) ? Math.max(0.2, Math.min(2, m.twinkle)) : 1;
  const mx = sgn * (m?.dx || 0), my = sgn * (m?.dy || 0);
  const windowR = 0.5 * span * Math.hypot(1, gh / gw);
  const motionMax = 4 * 0.35 * scope.seeing * (scope.aperture / 100) ** (-1 / 6);
  const brightest = Math.min(...layout.stars.map((st) => st.mag));
  let near = layout.stars.map((st) => ({
    X: sgn * st.x, Y: sgn * st.y, f: 10 ** (-0.4 * (st.mag - brightest)), tint: tintOf(st.bv), label: st.label, mag: st.mag,
  }));
  const maxOff = Math.max(0, ...near.filter((p) => Math.hypot(p.X, p.Y) < windowR * 2).map((p) => Math.hypot(p.X, p.Y)));
  const half = Math.min(300, Math.ceil((windowR + maxOff + motionMax) / s) + 2);
  near = near.filter((p) => Math.hypot(p.X, p.Y) - windowR - motionMax < half * s);
  const img = insetPsf({ ...v.psf, size: 2 * half + 1, arcsecPerPx: s });
  const n = img.size;
  // 영상에는 표시용 색 보정(chromaticDisplay)을 한 채널을, 단면 그래프에는 이론값을 쓴다
  const shown = insetDisplay(img, chromaticDisplayWeight(v.psf));

  // 화면 기준 각초 위치 (X, Y)의 채널 값. dx, dy = 흔들림. display = 표시용 색 보정 채널
  const value = (X: number, Y: number, dx: number, dy: number, out: Float64Array, display = false) => {
    out[0] = out[1] = out[2] = 0;
    const R = display ? shown.r : img.r, B = display ? shown.b : img.b;
    for (const p of near) {
      const u = (X - p.X - dx) / s, w = (Y - p.Y - dy) / s;
      out[0] += p.f * p.tint[0] * bilinear(R, n, half, u, w);
      out[1] += p.f * p.tint[1] * bilinear(img.g, n, half, u, w);
      out[2] += p.f * p.tint[2] * bilinear(B, n, half, u, w);
    }
  };
  // 단면 방향(화면 기준, 왼쪽 → 오른쪽)
  let ax = sgn * layout.axis.x, ay = sgn * layout.axis.y;
  if (ax < 0 || (ax === 0 && ay < 0)) { ax = -ax; ay = -ay; }
  const samples = Math.max(32, Math.min(W, 480));
  const tmp = new Float64Array(3);

  // 정지 상태의 최댓값(밝기 기준). 같은 조건이면 저장해 둔 값을 쓴다
  const pkey = JSON.stringify([v.psf, span, gw, gh, sgn, near.map((p) => [p.X, p.Y, p.f, p.tint])]);
  let pk = peakCache.find((p) => p.key === pkey);
  if (!pk) {
    let peak = 0, peakG = 0;
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
      value((i + 0.5 - gw / 2) * s, (j + 0.5 - gh / 2) * s, 0, 0, tmp, true);
      peak = Math.max(peak, tmp[0], tmp[1], tmp[2]);
    }
    for (let k = 0; k < samples; k++) {
      const t = (k / (samples - 1) - 0.5) * span;
      value(t * ax, t * ay, 0, 0, tmp);
      peakG = Math.max(peakG, tmp[1]);
    }
    pk = { key: pkey, peak: peak || 1, peakG: peakG || 1 };
    peakCache.unshift(pk);
    if (peakCache.length > 4) peakCache.pop();
  }

  // 영상
  const grid = makeCanvas(gw, gh);
  const gctx = grid.getContext('2d')!;
  const data = gctx.createImageData(gw, gh);
  const bg = [3, 8, 21];
  const scaleV = twinkle / (pk.peak * ASINH_A);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
    value((i + 0.5 - gw / 2) * s, (j + 0.5 - gh / 2) * s, mx, my, tmp, true);
    const o = 4 * (j * gw + i);
    for (let ch = 0; ch < 3; ch++) {
      const t = Math.min(1, Math.asinh(tmp[ch] * scaleV) / ASINH_NORM);
      data.data[o + ch] = bg[ch] + t * (255 - bg[ch]);
    }
    data.data[o + 3] = 255;
  }
  gctx.putImageData(data, 0, 0);
  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
  c.globalCompositeOperation = 'source-over';
  c.fillStyle = PAPER_BG;
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.strokeStyle = INK;
  c.lineWidth = css;
  c.strokeRect(css / 2, css / 2, W + 2 * edge - css, hImg + 2 * edge - css);
  c.translate(edge, edge);
  const pxPerArcsec = W / span;
  const fontPx = Math.round(12 * css);
  // 사진
  c.save();
  c.beginPath(); c.rect(0, 0, W, hImg); c.clip();
  c.imageSmoothingEnabled = true;
  c.imageSmoothingQuality = 'high';
  c.drawImage(grid, 0, 0, gw, gh, 0, 0, W, hImg);
  // 단면을 자른 선
  c.strokeStyle = ON_PHOTO.faint;
  c.lineWidth = css;
  c.beginPath();
  c.moveTo(W / 2 - ax * W, hImg / 2 - ay * W);
  c.lineTo(W / 2 + ax * W, hImg / 2 + ay * W);
  c.stroke();
  // 축척 막대
  const bar = niceSpan(span / 6) > span / 3 ? span / 5 : niceSpan(span / 6);
  const barPx = bar * pxPerArcsec;
  /** 양 끝을 세운 가로 막대 */
  const measure = (x: number, y: number, w: number, color: string) => {
    c.strokeStyle = color;
    c.lineWidth = 1.5 * css;
    c.beginPath();
    c.moveTo(x, y); c.lineTo(x + w, y);
    for (const end of [x, x + w]) { c.moveTo(end, y - 4 * css); c.lineTo(end, y + 4 * css); }
    c.stroke();
  };
  measure(8 * css, hImg - 11 * css, barPx, ON_PHOTO.ink);
  label(c, `${+bar.toPrecision(3)}″`, 14 * css + barPx, hImg - 11 * css, fontPx, 'left');
  if (opts.labels !== false && target.components) {
    for (const p of near) {
      if (!p.label) continue;
      const X = W / 2 + (p.X + mx) * pxPerArcsec, Y = hImg / 2 + (p.Y + my) * pxPerArcsec;
      if (X < 0 || X > W || Y < 0 || Y > hImg) continue;
      label(c, p.label, X + fontPx * 0.9, Y - fontPx * 0.9, fontPx, 'left');
    }
  }
  c.restore();

  // 단면 그래프. 사진과 같은 축척의 눈금을 단다
  const top = hImg + edge + PROFILE.gap * css, peakY = top + PROFILE.notes * css, bottom = peakY + PROFILE.curve * css;
  const write = (text: string, x: number, y: number, align: CanvasTextAlign, color: string = INK) => {
    c.font = `400 ${fontPx}px ${MAP_FONT}`;
    c.textAlign = align;
    c.textBaseline = 'middle';
    c.fillStyle = color;
    c.fillText(text, x, y);
  };
  write('밝기', 0, top + 6 * css, 'left');
  c.strokeStyle = INK;
  c.lineWidth = css;
  c.beginPath();
  c.moveTo(0, bottom); c.lineTo(W, bottom);
  for (let i = -Math.floor(span / 2 / bar); i <= span / 2 / bar; i++) {
    const x = W / 2 + i * barPx;
    c.moveTo(x, bottom); c.lineTo(x, bottom + 5 * css);
    const text = `${+Math.abs(i * bar).toPrecision(3)}${i ? '' : '″'}`;
    // 맨 끝 눈금의 숫자는 잘리면 적지 않는다
    if (Math.abs(i) * barPx + c.measureText(text).width / 2 <= W / 2 + edge) write(text, x, bottom + 13 * css, 'center', MUTED);
  }
  c.stroke();
  const curves: number[][] = [[], [], []];
  for (let k = 0; k < samples; k++) {
    const t = (k / (samples - 1) - 0.5) * span;
    value(t * ax, t * ay, mx, my, tmp);
    for (let ch = 0; ch < 3; ch++) curves[ch].push(tmp[ch] * twinkle);
  }
  const yOf = (val: number) => Math.max(top, bottom - (bottom - peakY) * val / pk!.peakG);
  const plot = (vals: number[], color: string, width: number) => {
    c.strokeStyle = color;
    c.lineWidth = width * css;
    c.beginPath();
    vals.forEach((val, k) => {
      const x = (k / (samples - 1)) * W, y = yOf(val);
      if (k) c.lineTo(x, y); else c.moveTo(x, y);
    });
    c.stroke();
  };
  const ring = firstDarkRingArcsec(v.apertureMm, 550, v.psf.obstruction);
  if (v.chromaticArcsec > 0.3 * ring) {
    // 색수차가 크면 빨간빛과 파란빛의 밝기도 그 빛의 색으로 겹쳐 그린다
    plot(curves[0], LIGHT.red, 1.2);
    plot(curves[2], LIGHT.blue, 1.2);
    write('빨간빛', 0, top + 22 * css, 'left', LIGHT.red);
    write('파란빛', 0, top + 38 * css, 'left', LIGHT.blue);
  }
  plot(curves[1], INK, 2);
  // 눈의 분해능(겉보기 약 1′ = 실제 60″/배율). 이보다 가까운 두 별은 망원경이 나눠도 눈으로는 하나로 보인다
  const eye = 60 / v.magnification;
  if (eye < span * 0.9) {
    const wEye = eye * pxPerArcsec;
    write(`눈의 한계 ${eye.toFixed(1)}″`, W, top + 6 * css, 'right');
    measure(W - wEye - css, top + 22 * css, wEye, INK);
  }
  // 별 위치 표시(정지 위치)
  for (const p of near) {
    const t = p.X * ax + p.Y * ay, d = Math.abs(p.X * ay - p.Y * ax);
    if (Math.abs(t) > span / 2 || d > span * 0.08) continue;
    const x = W / 2 + t * pxPerArcsec;
    c.fillStyle = INK;
    c.beginPath(); c.moveTo(x, bottom - 7 * css); c.lineTo(x - 4 * css, bottom); c.lineTo(x + 4 * css, bottom); c.closePath(); c.fill();
  }
  c.restore();
  return span;
}
