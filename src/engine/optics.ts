export type ElementType = 'convexLens' | 'concaveLens' | 'concaveMirror' | 'convexMirror';
export const ELEMENTS: Record<ElementType, string> = {
  convexLens: '볼록 렌즈', concaveLens: '오목 렌즈', concaveMirror: '오목 거울', convexMirror: '볼록 거울',
};

// 물체는 왼쪽. 상 거리는 빛이 나가는 쪽이 양수이고, 그림의 x축은 항상 오른쪽이 양수다.
export function benchImage(type: ElementType, objectCm: number, focalCm: number) {
  if (!(objectCm > 0 && focalCm > 0)) throw new RangeError('거리와 초점거리의 크기는 양수여야 합니다.');
  const mirror = type === 'concaveMirror' || type === 'convexMirror';
  const f = type === 'convexLens' || type === 'concaveMirror' ? focalCm : -focalCm;
  const direction = mirror ? -1 : 1;
  const distance = objectCm === f ? null : f * objectCm / (objectCm - f);
  return {
    f, mirror, direction, distance,
    x: distance === null ? null : direction * distance,
    magnification: distance === null ? null : -distance / objectCm,
    // 근축 광선의 출사 기울기. y는 광축에서 위로 잰 높이.
    slope: (objectY: number, hitY: number) => (hitY - objectY) / objectCm - hitY / f,
  };
}

export const DESIGNS = {
  kepler: '케플러식 굴절', galileo: '갈릴레이식 굴절',
  newton: '뉴턴식 반사', cassegrain: '카세그레인식 반사',
};

/** 굴절 망원경 대물렌즈의 색 보정 수준. 반사식에는 쓰지 않는다(거울은 색수차가 없다). */
export type Objective = 'singlet' | 'achromat' | 'apo';
export const OBJECTIVES: Record<Objective, string> = {
  singlet: '단렌즈', achromat: '색지움 렌즈', apo: '아포크로매트',
};

export interface Telescope {
  design: keyof typeof DESIGNS;
  aperture: number; // mm
  focal: number; // 대물렌즈·주경 쪽 유효 초점거리, mm (바로 렌즈 제외. 카메라 C는 이 값을 쓴다)
  eyepiece: number; // 초점거리의 절댓값, mm
  apparent: number; // 겉보기 시야각, 도
  seeing: number; // 대기 FWHM, 각초
  /** 굴절식 대물렌즈 종류. 없으면 'achromat'. 반사식에서는 무시 */
  objective?: Objective;
  /** 바로 렌즈 배율(1, 2, 3). 없으면 1. 안시(B)에만 적용하고 C의 직초점 촬영에는 적용하지 않는다 */
  barlow?: number;
}

export function defaultTelescope(): Telescope {
  return { design: 'kepler', aperture: 100, focal: 800, eyepiece: 8, apparent: 50, seeing: 1.5, objective: 'achromat', barlow: 1 };
}

export const ARCSEC = 180 * 3600 / Math.PI;

/**
 * 대물렌즈 종류별 색 초점의 위치(초점거리 f에 대한 비율). 대물렌즈에서 더 멀리 모이면 양수. 거울에는 색수차가 없다.
 * 접안 시야의 청(b)·녹·적(r) 화면 채널이 각각 받는 빛의 평균 초점 위치를, 눈이 초점을 맞추는 녹색 채널 평균 초점을 0으로 두고 잰 값이다.
 * 계산 방법(2026-12-13, INTEGRATE):
 *   1) 굴절률: SCHOTT 광학 유리 자료표의 셀마이어 계수(N-BK7, F2). 같은 계수로 아베수가 N-BK7 64.17, F2 36.37로 나와 자료표 값과 맞는다.
 *   2) 얇은 렌즈의 파장별 초점: 단렌즈(N-BK7 한 장)는 초점거리 ∝ 1/(n−1). 색지움 렌즈는 N-BK7 볼록 + F2 오목 두 장으로
 *      C선(656 nm)·F선(486 nm) 초점을 맞춘 것(보통의 프라운호퍼형). 이 렌즈는 초점이 파장에 따라 U자로 변해 556 nm 근처가
 *      가장 가깝고, C·F선은 그보다 약 f/1800 뒤(이차 스펙트럼, 보통 유리 두 장이면 약 f/2000: telescope-optics.net
 *      "Secondary spectrum and spherochromatism"), 청·보라 쪽은 훨씬 더 멀어진다(460 nm f/803, 436 nm f/436).
 *   3) 화면 채널의 파장 가중치: 눈의 등색 함수 CIE 1931 2° 시야(Wyman·Sloan·Shirley 2013, JCGT 2(2)의 해석적 근사식).
 *      적 = x̄의 붉은 봉우리(약 600 nm), 녹 = ȳ(밝기 감도, 555 nm), 청 = z̄(445 nm). 채널마다 가중 평균 초점을 구했다.
 *   결과: 색지움 렌즈는 적색 채널이 녹색과 거의 같은 곳(+f/61500)에, 청색 채널만 +f/657 뒤에 모인다. 그래서 색지움 렌즈로
 *   밝은 별을 보면 흰 별 둘레에 청·보라색 번짐이 생긴다. 단렌즈는 청색 −f/76(앞), 적색 +f/325(뒤).
 * - 아포크로매트: 이차 스펙트럼이 표준 색지움 렌즈의 1/10 이하인 대물렌즈(telescope-optics.net
 *   "Semiapo and apo examples"의 분류 기준). 색지움 렌즈 값을 그 경계값 1/10로 줄여 둔다(단순화).
 * 단순화: 각 채널 안에서 파장마다 초점이 다른 것(채널 자체의 번짐)은 평균 하나로 줄였다. 별상의 회절 크기는 psf.ts의
 * 대표 파장(630·550·460 nm)으로 계산한다(위 채널 봉우리와 5% 안쪽 차이).
 */
export const CHROMATIC_FOCUS: Record<Objective, { b: number; r: number }> = {
  singlet: { b: -1 / 76.2, r: 1 / 324.5 },
  achromat: { b: 1 / 657, r: 1 / 61500 },
  apo: { b: 1 / 6570, r: 1 / 615000 },
};

/**
 * 망원경 조립 그림(optical-diagrams.ts)의 색수차 확대 그림에 쓰는 교과서식 간격 / 초점거리.
 * 단렌즈는 F선~C선 간격 f/V(N-BK7 V = 64.17 → 약 f/64), 색지움 렌즈는 녹색과 청·적(C·F선) 공통 초점 사이 약 f/2000,
 * 아포는 그 1/10. 접안 시야의 청·적 채널 흐림은 위 CHROMATIC_FOCUS(460·630 nm)로 따로 계산한다.
 */
export const CHROMATIC_FRACTION: Record<Objective, number> = { singlet: 1 / 64, achromat: 1 / 2000, apo: 1 / 20000 };

export function optics(t: Telescope) {
  const barlow = t.barlow ?? 1;
  const focalEff = t.focal * barlow; // 안시용 유효 초점거리
  const magnification = focalEff / t.eyepiece;
  const pupil = t.aperture / magnification;
  const galileo = t.design === 'galileo';
  const reflector = t.design === 'newton' || t.design === 'cassegrain';
  const objective: Objective | null = reflector ? null : t.objective ?? 'achromat';
  // 수업용 가정. 반사식 부경의 지름 비율과 눈동자의 최대 지름을 고정한다.
  const obstruction = t.design === 'newton' ? 0.23 : t.design === 'cassegrain' ? 0.34 : 0;
  const effective = Math.min(t.aperture, 7 * magnification);
  const rayleigh = 1.22 * 0.00055 * ARCSEC / effective;
  const blur = imageFwhm(effective, t.seeing);
  const lightGain = (effective / 7) ** 2 * (1 - obstruction ** 2);
  // 사출동공의 위치: 대물렌즈(입사동공)의 상을 접안렌즈가 만드는 곳. 얇은 렌즈 근사.
  // 대물렌즈는 접안렌즈 앞 F+fe(갈릴레이식 F−fe)에 있으므로 1/s′ = 1/f − 1/s에서
  // 케플러식 s′ = fe(F+fe)/F, 갈릴레이식(f = −fe) s′ = −fe(F−fe)/F.
  // 양수는 접안렌즈 뒤(눈 쪽)의 실제 동공, 음수는 경통 안쪽의 허상(갈릴레이식).
  // 바로 렌즈는 대물렌즈와 합친 초점거리 F·바로 배율의 얇은 렌즈로 본다(바로 렌즈 자체가 동공을 옮기는 효과는 무시).
  const fe = t.eyepiece;
  const eyeRelief = galileo ? -fe * (focalEff - fe) / focalEff : fe * (focalEff + fe) / focalEff;
  // 색 초점 위치(mm, 녹색 초점 기준, 대물렌즈에서 멀면 +). 바로 렌즈는 하늘에서 본 흐림 각을 바꾸지 않으므로 직초점 값을 쓴다.
  const focus = objective ? CHROMATIC_FOCUS[objective] : { b: 0, r: 0 };
  const chromaticFocus = { b: t.focal * focus.b, r: t.focal * focus.r };
  const chromaticShift = objective ? t.focal * CHROMATIC_FRACTION[objective] : 0; // mm, 교과서식 색 초점 간격(조립 그림용)
  // 녹색에 초점을 맞췄을 때 청·적 빛이 퍼지는 원의 지름(각초). 부호는 chromaticFocus와 같다(psf.ts의 chromaticArcsec 형식)
  const prime = { ...t, barlow: 1 };
  const chromaticRB = {
    b: Math.sign(chromaticFocus.b) * defocusBlurArcsec(prime, chromaticFocus.b),
    r: Math.sign(chromaticFocus.r) * defocusBlurArcsec(prime, chromaticFocus.r),
  };
  return {
    magnification, pupil, galileo, reflector, obstruction, effective, lightGain, rayleigh, blur,
    barlow, focalEff, objective, eyeRelief, chromaticShift, chromaticFocus, chromaticRB,
    eyeFocal: galileo ? -t.eyepiece : t.eyepiece,
    field: t.apparent / magnification,
    ratio: t.focal / t.aperture,
    limit: 2 + 5 * Math.log10(7 * Math.sqrt(lightGain)),
    /**
     * 도스 한계(각초): 116 / D[mm]. 같은 밝기의 이중성을 겨우 나눠 볼 수 있는 경험식.
     * rayleigh와 같이 D는 effective(사출동공이 7 mm를 넘으면 눈동자가 가려 줄어든 유효 구경)
     */
    dawes: 116 / effective,
    /**
     * 녹색에 초점을 맞췄을 때 청색·적색 채널의 빛이 퍼지는 원의 지름(각초, 둘 중 큰 값).
     * 단렌즈와 색지움 렌즈 모두 청색 쪽이 더 크다(CHROMATIC_FOCUS).
     */
    chromaticBlur: Math.max(Math.abs(chromaticRB.b), Math.abs(chromaticRB.r)),
    // 안시 분리의 대략적 기준. 육안 해상도 1각분, 대기와 회절 폭의 제곱합 근사.
    resolution: Math.max(60 / magnification, Math.hypot(rayleigh, t.seeing)),
  };
}

/**
 * 초점면이 offsetMm만큼 어긋났을 때 하늘에서 본 흐림 원의 지름(각초). 크기만 돌려준다(부호 없음).
 * 초점 근처에서 빛은 꼭짓점 각이 D/F인 원뿔이므로 초점에서 δ 떨어진 면의 흐림 원 지름 = |δ|·D/F.
 * 초점면의 길이 x는 하늘에서 x/F 라디안이므로 흐림 각 = |δ|·D/F² 라디안. 눈의 조절력은 무시한다.
 * 바로 렌즈를 쓰면 F = 초점거리·바로 배율이고 δ는 바로 렌즈 뒤 초점면(접안렌즈 자리)에서 잰 값이다.
 */
export function defocusBlurArcsec(t: Telescope, offsetMm: number): number {
  const F = t.focal * (t.barlow ?? 1);
  return Math.abs(offsetMm) * t.aperture / (F * F) * ARCSEC;
}

/** 접안렌즈 상자. 겉보기 시야는 일반적인 제품의 값이다. */
export interface EyepieceSpec { id: string; focal: number; apparent: number }
export const EYEPIECE_KIT: EyepieceSpec[] = [
  { id: 'e32', focal: 32, apparent: 50 },
  { id: 'e25', focal: 25, apparent: 50 },
  { id: 'e15', focal: 15, apparent: 50 },
  { id: 'e10', focal: 10, apparent: 50 },
  { id: 'e6', focal: 6, apparent: 68 },
  { id: 'e4', focal: 4, apparent: 68 },
];
export const BARLOWS = [1, 2, 3] as const;

/** 학교와 동아리에서 흔히 쓰는 망원경 구성(수업용 대표값). */
export interface TelescopePreset { id: string; label: string; scope: Pick<Telescope, 'design' | 'aperture' | 'focal'> & Partial<Telescope> }
export const TELESCOPE_PRESETS: TelescopePreset[] = [
  { id: 'refractor70', label: '굴절 70 mm', scope: { design: 'kepler', aperture: 70, focal: 700, objective: 'achromat' } },
  { id: 'refractor100', label: '굴절 100 mm', scope: { design: 'kepler', aperture: 100, focal: 800, objective: 'achromat' } },
  { id: 'newton114', label: '뉴턴식 114 mm', scope: { design: 'newton', aperture: 114, focal: 900 } },
  { id: 'dob200', label: '돕소니안 200 mm', scope: { design: 'newton', aperture: 200, focal: 1200 } },
  { id: 'cass203', label: '카세그레인식 203 mm', scope: { design: 'cassegrain', aperture: 203, focal: 2030 } },
];

// 회절 중심부와 시상의 폭을 가우스로 근사한다. 카메라는 눈동자 제한을 받지 않는다.
export function imageFwhm(apertureMm: number, seeing: number, wavelengthNm = 550): number {
  return Math.hypot(1.03 * wavelengthNm * 1e-6 * ARCSEC / apertureMm, seeing);
}
