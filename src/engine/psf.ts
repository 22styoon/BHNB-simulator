/**
 * 별상(점광원 퍼짐 함수, PSF) 모형. 모듈 B의 접안 시야와 확대 창에 쓴다.
 *
 * 방법(푸리에 광학)
 * 1. 구경을 격자에 그린다: 원형 구경, 중앙 차폐(부경), 선택하면 거미발 날개 4개(x·y축 방향, "+" 모양).
 *    가장자리 화소는 덮인 넓이만큼 회색으로 둔다.
 * 2. 초점 흐림은 파면 위상 W(ρ) = W020·ρ²로 넣는다. 기하광학 흐림 원 지름 β(라디안)와는 W020 = β·D/8 관계다
 *    (가장자리 광선의 기울기 ∂W/∂y = 4·W020/D, 흐림 원 지름 = 2·4·W020/D).
 * 3. 프라운호퍼 회절: 별상 = |구경 함수의 푸리에 변환|². 구경 함수가 x, y 모두에 대해 대칭이므로 1/4 격자의
 *    코사인 변환(행렬 푸리에 변환)으로 원하는 각초/화소 격자에서 바로 계산한다(보간 없음).
 *    화소가 회절 무늬보다 크면 화소 안을 여러 점으로 나눠 계산한 뒤 더한다(화소 적분).
 * 4. 파장 R 630, G 550, B 460 nm를 따로 계산한다.
 * 5. 초점 흐림이 커서 위상이 4파장을 넘으면 격자가 위상을 따라가지 못하므로 기하광학 원판(차폐가 있으면 고리)에
 *    회절 중심부(가우스 근사)와 시상을 합친 모형으로 바꾼다. 3~4파장 사이는 두 결과를 섞어 갑자기 변하지 않게 한다.
 * 6. 시상(대기 흐림)은 FWHM = seeing인 가우스로 분리 가능한 컨볼루션을 한다. 0이면 생략한다.
 * 구면수차·코마 같은 다른 수차와 대기 분산은 넣지 않는다(설계 범위 밖).
 *
 * 좌표: 영상의 가로(x)와 세로(y)는 화면 방향 그대로이고, 별의 중심은 화소 (⌊size/2⌋, ⌊size/2⌋)의 중심이다.
 */
import { ARCSEC } from './optics';

/** 채널별 대표 파장(nm) */
export const PSF_WAVELENGTHS = { r: 630, g: 550, b: 460 } as const;
/** 거미발 날개 한 개의 폭 / 구경. 회절 스파이크가 잘 보이도록 정한 수업용 가정 */
export const SPIDER_VANE_WIDTH = 0.015;

const NM = 1e-6; // nm → mm
const FWHM_TO_SIGMA = 1 / (2 * Math.sqrt(2 * Math.LN2));
/** 에어리 중심부의 FWHM 1.029 λ/D를 가우스 σ로 바꾼 값(λ/D 단위). 기하광학 모형에서만 쓴다 */
const CORE_SIGMA = 1.029 * FWHM_TO_SIGMA;
/** λ/D마다 계산할 점의 수. 화소가 이보다 크면 화소를 나눠 계산한다 */
const SAMPLES_PER_LD = 2.5;
/** 화소 하나를 나누는 최대 수. 이를 넘을 만큼 화소가 크면(약 19 λ/D 이상) 회절 무늬를 한 화소에 모은다 */
const K_MAX = 48;
/** 회절 무늬를 계산하는 반지름(흐림 원 반지름 + R_WING·λ/D). 그 밖의 아주 희미한 날개는 버린다 */
const R_WING = 30;
/** 1/2 구경 격자의 최소 화소 수(구경 지름 방향) */
const NP_MIN = 48;
/** 초점 흐림 위상(파장 수)이 W_LO 이하면 푸리에 계산, W_HI 이상이면 기하광학 모형 */
const W_LO = 3;
const W_HI = 4;
/** 시상 가우스 σ가 이 화소 수 이상이면 화소를 묶은 성긴 줄에서 컨볼루션한다(묶음 단위 σ가 2 이상 되게) */
const BLOCK_SIGMA = 8;

// ───────────────────────── 베셀 함수와 에어리 무늬 ─────────────────────────

/** J1(x)/x, |x| ≤ 3. y = (x/3)². Abramowitz & Stegun 9.4.4(|오차| < 1.3e-8) */
function j1OverX(y: number): number {
  return 0.5 + y * (-0.56249985 + y * (0.21093573 + y * (-0.03954289 + y * (0.00443319 + y * (-0.00031761 + y * 0.00001109)))));
}

/**
 * 1종 베셀 함수 J1. |x| ≤ 3은 A&S 9.4.4, |x| > 3은 A&S 9.4.6(진폭 오차 < 4e-8, 위상 오차 < 9e-8)을 쓴다.
 * 전체 |오차| < 1e-7.
 */
export function besselJ1(x: number): number {
  const ax = Math.abs(x);
  if (ax <= 3) return x * j1OverX((x / 3) ** 2);
  const z = 3 / ax;
  const f = 0.79788456 + z * (0.00000156 + z * (0.01659667 + z * (0.00017105 + z * (-0.00249511 + z * (0.00113653 - z * 0.00020033)))));
  const theta = ax - 2.35619449 + z * (0.12499612 + z * (0.0000565 + z * (-0.00637879 + z * (0.00074348 + z * (0.00079824 - z * 0.00029166)))));
  const v = f * Math.cos(theta) / Math.sqrt(ax);
  return x < 0 ? -v : v;
}

/** 2·J1(x)/x. x = 0에서 1 */
function jinc(x: number): number {
  const ax = Math.abs(x);
  return ax <= 3 ? 2 * j1OverX((ax / 3) ** 2) : 2 * besselJ1(ax) / ax;
}

function checkObstruction(eps: number) {
  if (!(eps >= 0 && eps < 0.95)) throw new RangeError('중앙 차폐 비율은 0 이상 0.95 미만이어야 합니다.');
}

function checkAperture(apertureMm: number) {
  if (!(apertureMm > 0 && Number.isFinite(apertureMm))) throw new RangeError('구경은 양수여야 합니다.');
}

/** λ/D(각초) */
function lambdaOverD(apertureMm: number, wavelengthNm: number): number {
  return wavelengthNm * NM / apertureMm * ARCSEC;
}

/**
 * 중앙 차폐 비율 eps인 원형 구경의 회절 세기. 중심 1로 정규화. theta 각초.
 * I = [2J1(x)/x − ε²·2J1(εx)/(εx)]² / (1−ε²)², x = π D θ / λ
 */
export function airyIntensity(thetaArcsec: number, apertureMm: number, wavelengthNm = 550, eps = 0): number {
  checkAperture(apertureMm);
  checkObstruction(eps);
  const x = Math.PI * thetaArcsec / lambdaOverD(apertureMm, wavelengthNm);
  const amplitude = (jinc(x) - eps * eps * jinc(eps * x)) / (1 - eps * eps);
  return amplitude * amplitude;
}

const zeroCache = new Map<number, number>();
/** 진폭 2J1(x)/x − ε²·2J1(εx)/(εx)의 첫 영점 x. ε = 0이면 3.8317… */
function firstZero(eps: number): number {
  const cached = zeroCache.get(eps);
  if (cached !== undefined) return cached;
  const f = (x: number) => jinc(x) - eps * eps * jinc(eps * x);
  let lo = 0.5;
  while (f(lo + 0.01) > 0) lo += 0.01;
  let hi = lo + 0.01;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) > 0) lo = mid; else hi = mid;
  }
  const zero = (lo + hi) / 2;
  zeroCache.set(eps, zero);
  return zero;
}

/** 첫 번째 어두운 고리의 반지름(각초). eps = 0이면 1.22 λ/D(정확히는 1.2197 λ/D). 차폐가 있으면 안쪽으로 줄어든다 */
export function firstDarkRingArcsec(apertureMm: number, wavelengthNm = 550, eps = 0): number {
  checkAperture(apertureMm);
  checkObstruction(eps);
  return firstZero(eps) / Math.PI * lambdaOverD(apertureMm, wavelengthNm);
}

// ───────────────────────── 별상 영상 ─────────────────────────

export interface PsfOptions {
  apertureMm: number;
  /** 중앙 차폐 비율(부경 지름 / 구경). 0 이상 0.95 미만 */
  obstruction: number;
  /** 시상 FWHM(각초). 0이면 대기 흐림 없음 */
  seeingArcsec: number;
  /**
   * 초점 흐림 원 지름(각초). 크기가 흐림의 정도다.
   * 부호는 색수차와 함께 쓸 때만 의미가 있다: +는 초점 안쪽(접안렌즈를 대물렌즈 쪽으로 넣음), −는 초점 바깥쪽.
   */
  defocusArcsec?: number;
  /**
   * 청·적 채널에만 더하는 흐림 원 지름(각초). 녹색은 0.
   * 숫자: 청·적 초점이 모두 녹색 초점보다 뒤에 있는 경우(색지움 렌즈의 이차 스펙트럼). 초점 안쪽 흐림과는 더해진다.
   * { r, b }: 채널별로 부호를 붙인 값(녹색 초점보다 뒤에 모이면 +). optics()의 chromaticRB를 그대로 넣으면 된다.
   */
  chromaticArcsec?: number | { r: number; b: number };
  /** 부경 지지대(거미발) 날개 수. 4면 x·y축 방향("+")의 회절 스파이크가 생긴다 */
  spider?: 0 | 4;
}

export interface PsfImage {
  /** 채널별 영상(행 우선, size×size). 각 값은 그 화소에 들어온 빛의 비율 */
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
  size: number;
  /** 세 채널을 통틀어 가장 밝은 화소의 값 */
  peak: number;
}

interface Optic { D: number; eps: number; spider: boolean; seeing: number }

function opticOf(o: PsfOptions): Optic {
  checkAperture(o.apertureMm);
  checkObstruction(o.obstruction);
  if (!(o.seeingArcsec >= 0 && Number.isFinite(o.seeingArcsec))) throw new RangeError('시상은 0 이상이어야 합니다.');
  if (o.spider !== undefined && o.spider !== 0 && o.spider !== 4) throw new RangeError('거미발 날개 수는 0 또는 4입니다.');
  return { D: o.apertureMm, eps: o.obstruction, spider: o.spider === 4, seeing: o.seeingArcsec };
}

/** 채널별 흐림 원 지름(각초, 크기만). 녹색 = |초점 흐림|, 청·적 = |초점 흐림 + 색 흐림| */
function channelBlurs(o: PsfOptions): { r: number; g: number; b: number } {
  const d = o.defocusArcsec ?? 0;
  const c = o.chromaticArcsec ?? 0;
  const cr = typeof c === 'number' ? c : c.r;
  const cb = typeof c === 'number' ? c : c.b;
  if (![d, cr, cb].every(Number.isFinite)) throw new RangeError('흐림 값은 유한한 수여야 합니다.');
  return { r: Math.abs(d + cr), g: Math.abs(d), b: Math.abs(d + cb) };
}

/** 대칭인 1/4 격자(음이 아닌 거리 0..h−1)의 값을 전체 평면에서 더한 값 */
function symmetricSum(v: Float64Array, hx: number, hy: number): number {
  let sum = 0;
  for (let y = 0; y < hy; y++) {
    const wy = y ? 2 : 1;
    for (let x = 0; x < hx; x++) sum += v[y * hx + x] * wy * (x ? 2 : 1);
  }
  return sum;
}

interface Pupil { npq: number; re: Float64Array; im: Float64Array | null; sum: number; start: Int32Array; end: Int32Array }
const pupilCache = new Map<string, Pupil>();

/**
 * 구경 함수의 1/4(x > 0, y > 0). 지름 np 화소, 화소 중심은 (m + ½)·D/np.
 * 값 = 덮인 넓이 비율 × e^{i·2π·waves·ρ²}. 넓이 비율은 가장자리에서 거리에 비례하는 선형 근사다.
 */
function pupil(np: number, eps: number, spider: boolean, waves: number): Pupil {
  const key = `${np}|${eps}|${spider}|${waves}`;
  const cached = pupilCache.get(key);
  if (cached) return cached;
  const npq = np / 2;
  const d = 1 / npq; // 구경 반지름을 1로 둔 화소 크기
  const half = spider ? SPIDER_VANE_WIDTH : 0; // 날개 반폭(반지름 단위) = 폭(지름 단위)
  const ramp = (t: number) => Math.min(1, Math.max(0, 0.5 + t / d));
  // 축 방향 날개가 i번째 화소 줄을 가리는 비율
  const strip = (i: number) => half > 0 ? Math.min(1, Math.max(0, (Math.min((i + 1) * d, half) - i * d) / d)) : 0;
  const re = new Float64Array(npq * npq);
  const im = waves > 0 ? new Float64Array(npq * npq) : null;
  const start = new Int32Array(npq), end = new Int32Array(npq);
  let sum = 0;
  for (let n = 0; n < npq; n++) {
    const y = (n + 0.5) * d;
    const fy = strip(n);
    let first = npq, last = 0;
    for (let m = 0; m < npq; m++) {
      const x = (m + 0.5) * d;
      const r = Math.hypot(x, y);
      let cover = ramp(1 - r) - (eps > 0 ? ramp(eps - r) : 0);
      cover *= (1 - strip(m)) * (1 - fy);
      if (cover <= 0) continue;
      first = Math.min(first, m);
      last = m + 1;
      sum += cover;
      const i = n * npq + m;
      if (im) {
        const phase = 2 * Math.PI * waves * r * r;
        re[i] = cover * Math.cos(phase);
        im[i] = cover * Math.sin(phase);
      } else re[i] = cover;
    }
    start[n] = first;
    end[n] = Math.max(first, last);
  }
  const result = { npq, re, im, sum, start, end };
  remember(pupilCache, key, result, 16);
  return result;
}

/**
 * 코사인 변환 행렬 C[p][m] = cos(2π·x_m·u_p/λ)·sinc(π·u_p·dx/λ).
 * sinc는 구경 화소를 점이 아니라 네모난 칸으로 볼 때의 인자다.
 */
function cosineMatrix(positions: Float64Array, npq: number, dx: number, lambda: number): Float64Array {
  const C = new Float64Array(positions.length * npq);
  for (let p = 0; p < positions.length; p++) {
    const u = positions[p] / ARCSEC;
    const arg = Math.PI * u * dx / lambda;
    const box = arg === 0 ? 1 : Math.sin(arg) / arg;
    const w = 2 * arg;
    for (let m = 0; m < npq; m++) C[p * npq + m] = Math.cos(w * (m + 0.5)) * box;
  }
  return C;
}

/**
 * 행렬 푸리에 변환으로 구한 별상. 위치 px(가로), py(세로)의 각 점에서 한 칸(step×step 각초)에 들어오는 빛의 비율.
 * 정규화: 전체 평면의 합 = 1(구경 넓이 Σ덮인 비율로 나눔). 반환은 행 우선 [py][px].
 */
function mft(pup: Pupil, px: Float64Array, py: Float64Array, dx: number, lambda: number, stepArcsec: number): Float64Array {
  const { npq, re, im, sum, start, end } = pup;
  const nx = px.length, ny = py.length;
  const Cx = cosineMatrix(px, npq, dx, lambda);
  const Cy = py === px ? Cx : cosineMatrix(py, npq, dx, lambda);
  // T[n][i] = Σ_m P[n][m]·Cx[i][m]
  const Tr = new Float64Array(npq * nx);
  const Ti = im ? new Float64Array(npq * nx) : null;
  for (let n = 0; n < npq; n++) {
    const row = n * npq, a = start[n], b = end[n];
    if (a >= b) continue;
    for (let i = 0; i < nx; i++) {
      const c = i * npq;
      let sr = 0;
      for (let m = a; m < b; m++) sr += re[row + m] * Cx[c + m];
      Tr[n * nx + i] = sr;
      if (im && Ti) {
        let si = 0;
        for (let m = a; m < b; m++) si += im[row + m] * Cx[c + m];
        Ti[n * nx + i] = si;
      }
    }
  }
  // A[j][i] = Σ_n Cy[j][n]·T[n][i],  칸 하나의 빛 = 4κ²|A|² / Σ덮인 비율, κ = dx·step/λ
  const kappa = dx * (stepArcsec / ARCSEC) / lambda;
  const scale = 4 * kappa * kappa / sum;
  const out = new Float64Array(ny * nx);
  const Ar = new Float64Array(nx);
  const Ai = new Float64Array(nx);
  for (let j = 0; j < ny; j++) {
    Ar.fill(0);
    if (Ti) Ai.fill(0);
    for (let n = 0; n < npq; n++) {
      const w = Cy[j * npq + n];
      const t = n * nx;
      for (let i = 0; i < nx; i++) Ar[i] += w * Tr[t + i];
      if (Ti) for (let i = 0; i < nx; i++) Ai[i] += w * Ti[t + i];
    }
    const o = j * nx;
    if (Ti) for (let i = 0; i < nx; i++) out[o + i] = scale * (Ar[i] * Ar[i] + Ai[i] * Ai[i]);
    else for (let i = 0; i < nx; i++) out[o + i] = scale * Ar[i] * Ar[i];
  }
  return out;
}

/** 출력 화소 0..count−1을 각각 k개로 나눈 계산점의 위치(각초) */
function finePositions(count: number, k: number, fineStep: number): Float64Array {
  const pos = new Float64Array(count * k);
  for (let i = 0; i < count; i++) for (let q = 0; q < k; q++) pos[i * k + q] = (i * k + q - (k - 1) / 2) * fineStep;
  return pos;
}

interface Stamp { ld: number; k: number; point: boolean; px: number }
/** 회절 무늬 계산 범위. ld = λ/D(각초), k = 화소 나눔 수, px = 계산 반지름(화소) */
function stampOf(o: Optic, wavelengthNm: number, blur: number, s: number): Stamp {
  const ld = lambdaOverD(o.D, wavelengthNm);
  const k = Math.max(1, Math.ceil(s * SAMPLES_PER_LD / ld - 1e-9));
  return { ld, k, point: k > K_MAX, px: Math.ceil((blur / 2 + R_WING * ld) / s) };
}

/**
 * 회절(초점 흐림 위상 포함) 별상의 1/4 격자. normalize면 계산 반지름 안의 빛이 1이 되도록 맞춘다
 * (창이 계산 범위보다 작으면 창 밖으로 나간 몫만큼 합이 1보다 작다).
 */
function diffraction(o: Optic, wavelengthNm: number, waves: number, st: Stamp, hx: number, hy: number, s: number, normalize: boolean): Float64Array {
  const out = new Float64Array(hx * hy);
  if (st.point) {
    out[0] = 1;
    return out;
  }
  const { k, ld } = st;
  const fineStep = s / k;
  const cx = Math.min(hx - 1, st.px) + 1, cy = Math.min(hy - 1, st.px) + 1;
  // 구경 격자: 위상을 화소당 π/4 이내로 따라가고, 회절 무늬의 주기(np·λ/D)가 계산 범위의 2.5배 이상이 되게 한다.
  const np = 4 * Math.ceil(Math.max(NP_MIN, 32 * waves, 2.5 * (st.px + 0.5) * s / ld) / 4);
  const pup = pupil(np, o.eps, o.spider, waves);
  const lambda = wavelengthNm * NM, dx = o.D / np;
  const px = finePositions(cx, k, fineStep);
  const py = cy === cx ? px : finePositions(cy, k, fineStep);
  const fine = mft(pup, px, py, dx, lambda, fineStep);
  const nx = cx * k;
  for (let y = 0; y < cy * k; y++) {
    const row = Math.floor(y / k) * hx;
    for (let x = 0; x < nx; x++) out[row + Math.floor(x / k)] += fine[y * nx + x];
  }
  if (normalize) {
    let total: number;
    if (st.px <= hx - 1 && st.px <= hy - 1) total = symmetricSum(out, hx, hy);
    else {
      // 창보다 넓은 계산 범위 전체의 빛을 성긴 격자(λ/D당 2.5점)로 따로 구한다.
      const step = ld / SAMPLES_PER_LD;
      const count = Math.ceil((st.px + 0.5) * s / step) + 1;
      const pos = Float64Array.from({ length: count }, (_, j) => j * step);
      total = symmetricSum(mft(pup, pos, pos, dx, lambda, step), count, count);
    }
    if (total > 0) for (let i = 0; i < out.length; i++) out[i] /= total;
  }
  return out;
}

/** e^{−z}·I0(z), z ≥ 0. A&S 9.8.1(|오차| < 1.6e-7), 9.8.2(< 1.9e-7) */
function besselI0e(z: number): number {
  if (z < 3.75) {
    const t = (z / 3.75) ** 2;
    return Math.exp(-z) * (1 + t * (3.5156229 + t * (3.0899424 + t * (1.2067492 + t * (0.2659732 + t * (0.0360768 + t * 0.0045813))))));
  }
  const t = 3.75 / z;
  return (0.39894228 + t * (0.01328592 + t * (0.00225319 + t * (-0.00157565 + t * (0.00916281
    + t * (-0.02057706 + t * (0.02635537 + t * (-0.01647633 + t * 0.00392377)))))))) / Math.sqrt(z);
}

/** 중심이 r만큼 떨어진 2차원 가우스(σ)가 반지름 R인 원 안에 들어가는 비율(라이스 분포의 누적값) */
function diskGauss(R: number, r: number, sigma: number): number {
  if (R <= 0) return 0;
  const reach = 8 * sigma;
  if (r + reach <= R) return 1;
  if (r - reach >= R) return 0;
  const lo = Math.max(0, r - reach), hi = Math.min(R, r + reach);
  const n = 64, h = (hi - lo) / n, s2 = sigma * sigma;
  const f = (rho: number) => rho / s2 * Math.exp(-((r - rho) ** 2) / (2 * s2)) * besselI0e(r * rho / s2);
  let sum = f(lo) + f(hi);
  for (let i = 1; i < n; i++) sum += f(lo + i * h) * (i % 2 ? 4 : 2);
  return Math.min(1, sum * h / 3);
}

/**
 * 크게 흐린 별상(기하광학): 지름 blur인 고른 원판(안쪽 지름 eps·blur는 부경 그림자)을 σ인 가우스로 흐린 모양.
 * σ에는 회절 중심부, 시상, 화소 크기가 들어간다. 전체 평면의 합 = 1. 거미발 그림자와 스파이크는 넣지 않는다.
 */
function geometric(blur: number, eps: number, sigma: number, hx: number, hy: number, s: number): Float64Array {
  const R = blur / 2, Ri = eps * R;
  const area = Math.PI * (R * R - Ri * Ri);
  const rEnd = Math.min(Math.hypot(hx, hy) * s, R + 8 * sigma);
  const dr = Math.max(Math.min(sigma, R) / 6, rEnd / 8000);
  const n = Math.ceil(rEnd / dr) + 2;
  const table = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const r = i * dr;
    table[i] = Math.max(0, diskGauss(R, r, sigma) - diskGauss(Ri, r, sigma)) * s * s / area;
  }
  const out = new Float64Array(hx * hy);
  for (let y = 0; y < hy; y++) for (let x = 0; x < hx; x++) {
    const f = Math.hypot(x, y) * s / dr;
    const i = Math.floor(f);
    if (i < n - 1) out[y * hx + x] = table[i] + (table[i + 1] - table[i]) * (f - i);
  }
  return out;
}

// 표준 정규 분포의 누적 확률. erf는 A&S 7.1.26(|오차| < 1.5e-7)
function normalCdf(x: number): number {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const erf = 1 - t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-z * z);
  return x >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

/** 화소 넓이로 적분한 가우스 핵의 절반 K[0..rk]. K[0] + 2ΣK[d] = 1 */
function gaussKernel(sigmaPx: number): Float64Array {
  const rk = Math.ceil(4 * sigmaPx + 1);
  const K = new Float64Array(rk + 1);
  for (let d = 0; d <= rk; d++) K[d] = normalCdf((d + 0.5) / sigmaPx) - normalCdf((d - 0.5) / sigmaPx);
  let total = K[0];
  for (let d = 1; d <= rk; d++) total += 2 * K[d];
  for (let d = 0; d <= rk; d++) K[d] /= total;
  return K;
}

/** σ가 클 때 묶는 화소 수(홀수, 약 σ/4). 1이면 묶지 않는다 */
function blockOf(sigmaPx: number): number {
  return 2 * Math.floor(sigmaPx / BLOCK_SIGMA) + 1;
}

/** 묶은 줄에서 쓸 가우스 σ(묶음 단위). 묶기(상자 합)가 더하는 분산 f²/12를 뺀다 */
function coarseSigma(sigmaPx: number, f: number): number {
  return Math.sqrt(sigmaPx ** 2 - f * f / 12) / f;
}

/** 시상 컨볼루션이 영향을 미치는 거리(화소) */
function seeingSupport(sigmaPx: number): number {
  if (sigmaPx <= 0.02) return 0;
  const f = blockOf(sigmaPx);
  if (f === 1) return Math.ceil(4 * sigmaPx + 1);
  const rk = Math.ceil(4 * coarseSigma(sigmaPx, f) + 1);
  return (rk + 2) * f + (f - 1) / 2;
}

/** 한 줄 컨볼루션. src는 중심 center에 대해 대칭인 전체 줄, dst에는 center 이후(음이 아닌 쪽)만 채운다 */
type Blur1d = (src: Float64Array, center: number, dst: Float64Array) => void;

/**
 * 대칭 1/4 격자에 가우스(σ 화소)를 가로·세로로 컨볼루션한다. 격자 밖은 0(창 밖으로 나간 빛은 사라진다).
 * σ < 8화소: 화소 넓이로 적분한 가우스 핵을 그대로 쓴다.
 * σ ≥ 8화소: f(≈σ/4)화소씩 묶어 합한 성긴 줄에서 가우스를 컨볼루션하고 캣멀-롬 보간(분산을 더하지 않음)으로 되돌린다.
 *   묶기가 더하는 분산 f²/12만큼 성긴 가우스의 σ를 줄여 전체 σ를 맞춘다. 가로·세로 모두 가우스라 모양이 둥글다.
 */
function convolveSeeing(v: Float64Array, hx: number, hy: number, sigmaPx: number): Float64Array {
  if (sigmaPx <= 0.02) return v;
  let blur1d: Blur1d;
  const f = blockOf(sigmaPx);
  if (f === 1) {
    const K = gaussKernel(sigmaPx);
    const rk = K.length - 1;
    blur1d = (src, center, dst) => {
      const L = src.length;
      for (let i = center; i < L; i++) {
        let sum = 0;
        const a = Math.max(0, i - rk), b = Math.min(L - 1, i + rk);
        for (let j = a; j <= b; j++) sum += src[j] * K[Math.abs(i - j)];
        dst[i] = sum;
      }
    };
  } else {
    const K = gaussKernel(coarseSigma(sigmaPx, f));
    const rk = K.length - 1;
    blur1d = (src, center, dst) => {
      const L = src.length;
      const B = Math.ceil((center + (f - 1) / 2) / f);
      const nb = 2 * B + 1;
      const coarse = new Float64Array(nb);
      for (let j = 0; j < L; j++) coarse[Math.round((j - center) / f) + B] += src[j];
      const blurred = new Float64Array(nb);
      for (let b = B; b < nb; b++) {
        let sum = 0;
        const a0 = Math.max(0, b - rk), a1 = Math.min(nb - 1, b + rk);
        for (let a = a0; a <= a1; a++) sum += coarse[a] * K[Math.abs(a - b)];
        blurred[b] = sum;
      }
      // 묶음 번호 b의 값(가운데에 대해 대칭)
      const at = (b: number) => (B + Math.abs(b) < nb ? blurred[B + Math.abs(b)] : 0);
      for (let i = center; i < L; i++) {
        const p = (i - center) / f, b = Math.floor(p), t = p - b, t2 = t * t, t3 = t2 * t;
        const value = (-0.5 * t3 + t2 - 0.5 * t) * at(b - 1) + (1.5 * t3 - 2.5 * t2 + 1) * at(b)
          + (-1.5 * t3 + 2 * t2 + 0.5 * t) * at(b + 1) + (0.5 * t3 - 0.5 * t2) * at(b + 2);
        dst[i] = Math.max(0, value / f);
      }
    };
  }
  const out = new Float64Array(hx * hy);
  // 가로
  {
    const L = 2 * hx - 1, c = hx - 1;
    const src = new Float64Array(L), dst = new Float64Array(L);
    for (let y = 0; y < hy; y++) {
      for (let x = 0; x < hx; x++) src[c + x] = src[c - x] = v[y * hx + x];
      blur1d(src, c, dst);
      for (let x = 0; x < hx; x++) out[y * hx + x] = dst[c + x];
    }
  }
  // 세로
  {
    const L = 2 * hy - 1, c = hy - 1;
    const src = new Float64Array(L), dst = new Float64Array(L);
    for (let x = 0; x < hx; x++) {
      for (let y = 0; y < hy; y++) src[c + y] = src[c - y] = out[y * hx + x];
      blur1d(src, c, dst);
      for (let y = 0; y < hy; y++) out[y * hx + x] = dst[c + y];
    }
  }
  return out;
}

/** 한 채널의 1/4 격자(음이 아닌 거리 0..hx−1, 0..hy−1). 별의 중심은 (0, 0) 화소 */
function channel(o: Optic, wavelengthNm: number, blur: number, hx: number, hy: number, s: number, normalize: boolean): Float64Array {
  const st = stampOf(o, wavelengthNm, blur, s);
  const sigmaSeeing = o.seeing * FWHM_TO_SIGMA;
  const sigmaPx = sigmaSeeing / s;
  const waves = (blur / ARCSEC) * o.D / 8 / (wavelengthNm * NM);
  const sigmaGeo = Math.sqrt(sigmaSeeing ** 2 + (CORE_SIGMA * st.ld) ** 2 + s * s / 12);
  const mix = st.point ? (blur / 2 > 0.05 * sigmaGeo ? 1 : 0) : Math.min(1, Math.max(0, (waves - W_LO) / (W_HI - W_LO)));
  let out: Float64Array | null = null;
  if (mix < 1) {
    // 창 밖의 회절 무늬도 시상으로 창 안에 번져 들어오므로, 그 몫이 있을 때만 계산 격자를 조금 넓힌다.
    const support = seeingSupport(sigmaPx);
    const grow = (h: number) => st.point ? h : Math.max(h, Math.min(h + support, st.px + 1, h + Math.max(h >> 1, 128)));
    const gx = grow(hx), gy = grow(hy);
    const d = convolveSeeing(diffraction(o, wavelengthNm, waves, st, gx, gy, s, normalize), gx, gy, sigmaPx);
    out = new Float64Array(hx * hy);
    for (let y = 0; y < hy; y++) for (let x = 0; x < hx; x++) out[y * hx + x] = d[y * gx + x];
  }
  if (mix > 0) {
    const g = geometric(blur, o.eps, sigmaGeo, hx, hy, s);
    if (!out) out = g;
    else for (let i = 0; i < out.length; i++) out[i] = (1 - mix) * out[i] + mix * g[i];
  }
  return out!;
}

function remember<T>(map: Map<string, T>, key: string, value: T, max = 24) {
  map.set(key, value);
  if (map.size > max) map.delete(map.keys().next().value as string);
}

const imageCache = new Map<string, PsfImage>();

/**
 * 중심이 가운데인 size×size 별상 영상. 파장 R 630, G 550, B 460 nm.
 * 각 채널의 값은 그 화소에 들어온 빛의 비율이다(에너지 보존). 별상이 영상 안에 다 들어오면 채널 합 = 1이고,
 * 초점 흐림·시상이 영상보다 커서 밖으로 나간 빛은 빠지므로 그때는 합이 1보다 작다.
 * 별의 중심은 화소 (⌊size/2⌋, ⌊size/2⌋). 같은 입력은 캐시하고, 돌려줄 때는 복사본을 준다.
 * size 256 이하에서 채널 셋을 합쳐 수십 ms 안에 계산한다.
 */
export function psfImageRGB(o: PsfOptions & { size: number; arcsecPerPx: number }): PsfImage {
  const optic = opticOf(o);
  const n = o.size, s = o.arcsecPerPx;
  if (!(Number.isInteger(n) && n >= 1 && n <= 1024)) throw new RangeError('영상 크기는 1~1024 화소인 정수여야 합니다.');
  if (!(s > 0 && Number.isFinite(s))) throw new RangeError('화소 크기(각초)는 양수여야 합니다.');
  const blur = channelBlurs(o);
  const key = [n, s, optic.D, optic.eps, optic.spider, optic.seeing, blur.r, blur.g, blur.b].join('|');
  let hit = imageCache.get(key);
  if (!hit) {
    const h = (n >> 1) + 1, c = n >> 1;
    let peak = 0;
    const image = (wavelength: number, channelBlur: number) => {
      const q = channel(optic, wavelength, channelBlur, h, h, s, true);
      const img = new Float32Array(n * n);
      for (let y = 0; y < n; y++) {
        const row = Math.abs(y - c) * h;
        for (let x = 0; x < n; x++) img[y * n + x] = q[row + Math.abs(x - c)];
      }
      for (const v of img) peak = Math.max(peak, v);
      return img;
    };
    const r = image(PSF_WAVELENGTHS.r, blur.r);
    const g = image(PSF_WAVELENGTHS.g, blur.g);
    const b = image(PSF_WAVELENGTHS.b, blur.b);
    hit = { r, g, b, size: n, peak };
    remember(imageCache, key, hit);
  }
  return { r: hit.r.slice(), g: hit.g.slice(), b: hit.b.slice(), size: n, peak: hit.peak };
}

const profileCache = new Map<string, number[]>();

/**
 * 중심을 지나는 가로 단면(녹색 채널, 최대 1로 정규화). −span/2부터 +span/2까지 samples개의 점.
 * 두 점광원 단면을 합칠 때 쓴다(예: 각거리 d인 이중성 = 단면(x − d/2) + 단면(x + d/2)).
 */
export function psfProfile(o: PsfOptions, spanArcsec: number, samples: number): number[] {
  const optic = opticOf(o);
  if (!(spanArcsec > 0 && Number.isFinite(spanArcsec))) throw new RangeError('단면 폭은 양수여야 합니다.');
  if (!(Number.isInteger(samples) && samples >= 2 && samples <= 4096)) throw new RangeError('단면 점 수는 2~4096인 정수여야 합니다.');
  const blur = channelBlurs(o).g;
  const key = [spanArcsec, samples, optic.D, optic.eps, optic.spider, optic.seeing, blur].join('|');
  let hit = profileCache.get(key);
  if (!hit) {
    // 점 수가 짝수면 점이 중심에서 반 칸씩 비켜 있으므로 간격을 반으로 나눈 격자에서 계산한다.
    const odd = samples % 2 === 1;
    const step = spanArcsec / (samples - 1);
    const s = odd ? step : step / 2;
    const hx = odd ? (samples - 1) / 2 + 1 : samples;
    const q = channel(optic, PSF_WAVELENGTHS.g, blur, hx, 1, s, false);
    const values = Array.from({ length: samples }, (_, i) => q[odd ? Math.abs(i - (samples - 1) / 2) : Math.abs(2 * i - (samples - 1))]);
    const max = values.reduce((a, v) => Math.max(a, v), 0);
    hit = values.map((v) => (max > 0 ? v / max : 0));
    remember(profileCache, key, hit);
  }
  return hit.slice();
}

// ───────────────────────── 대기 흔들림 ─────────────────────────

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Waves { f: number[]; p: number[]; a: number[] }
interface MotionTerms { x: Waves; y: Waves; twinkle: Waves }
const motionCache = new Map<string, MotionTerms>();

/** 서로 맞물리지 않는 진동수의 사인파 묶음. rms면 Σa²/2 = 1(장시간 RMS 1), 아니면 Σ|a| = 1(|합| ≤ 1) */
function waveSet(random: () => number, f0: number, ratio: number, count: number, slope: number, rms: boolean): Waves {
  const f: number[] = [], p: number[] = [], a: number[] = [];
  for (let k = 0; k < count; k++) {
    const freq = f0 * ratio ** k * (0.85 + 0.3 * random());
    f.push(freq);
    p.push(2 * Math.PI * random());
    a.push(freq ** -slope);
  }
  const norm = rms ? Math.sqrt(a.reduce((s, v) => s + v * v / 2, 0)) : a.reduce((s, v) => s + v, 0);
  return { f, p, a: a.map((v) => v / norm) };
}

function motionTerms(seed: number): MotionTerms {
  const key = String(seed);
  let terms = motionCache.get(key);
  if (!terms) {
    const random = mulberry32(Math.imul(seed | 0, 0x9e3779b1) ^ 0x5bd1e995);
    terms = {
      x: waveSet(random, 0.11, 1.6, 7, 0.5, true),
      y: waveSet(random, 0.11, 1.6, 7, 0.5, true),
      twinkle: waveSet(random, 0.6, 1.45, 6, 0.3, false),
    };
    remember(motionCache, key, terms, 16);
  }
  return terms;
}

function evaluate(w: Waves, t: number): number {
  let sum = 0;
  for (let k = 0; k < w.f.length; k++) sum += w.a[k] * Math.sin(2 * Math.PI * w.f[k] * t + w.p[k]);
  return sum;
}

/**
 * 대기 흔들림. t초에서 부드럽게 변하는 상 이동(각초, dx·dy)과 반짝임 계수(0.6~1.4). 같은 seed·t면 같은 값.
 * - 상 이동: 서로 맞물리지 않는 진동수(약 0.1~2 Hz) 사인파의 합. 한 축의 장시간 RMS = 0.35·seeing·(D/100 mm)^(−1/6).
 *   수업용 근사: 상 흔들림의 분산은 D^(−1/3)에 비례한다(구경이 크면 흔들림이 평균되어 줄어든다). 계수 0.35는 수업용 값.
 * - 반짝임: 1 + A·S(t), |S| ≤ 1. A = 0.4·min(1, seeing/2″)·min(1, (D/60 mm)^(−2/3)) — 구경이 크면 반짝임이
 *   줄어드는 D^(−2/3) 경향(Young 1967의 섬광 공식과 같은 지수)을 따른 수업용 근사. seeing 0이면 흔들림도 반짝임도 없다.
 */
export function seeingMotion(seeingArcsec: number, apertureMm: number, tSeconds: number, seed = 1): { dx: number; dy: number; twinkle: number } {
  if (!(seeingArcsec > 0) || !(apertureMm > 0) || !Number.isFinite(tSeconds)) return { dx: 0, dy: 0, twinkle: 1 };
  const terms = motionTerms(seed);
  const rms = 0.35 * seeingArcsec * (apertureMm / 100) ** (-1 / 6);
  const amplitude = 0.4 * Math.min(1, seeingArcsec / 2) * Math.min(1, (apertureMm / 60) ** (-2 / 3));
  return {
    dx: rms * evaluate(terms.x, tSeconds),
    dy: rms * evaluate(terms.y, tSeconds),
    twinkle: 1 + amplitude * evaluate(terms.twinkle, tSeconds),
  };
}
