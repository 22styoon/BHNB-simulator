import { DEG } from './coords';
import { fieldStars, randomSequence, type Target, type skyConditions } from './observation';
import { ARCSEC, imageFwhm, optics, type Telescope } from './optics';

export const WIDTH = 192, HEIGHT = 144;
export const CENTER = { x: (WIDTH - 1) / 2, y: (HEIGHT - 1) / 2 };
export const EXPOSURES = [0.00001, 0.0001, 0.001, 0.01, 0.1, 0.5, 1, 2, 5, 10, 20, 30, 60, 100, 180, 300];
const length = WIDTH * HEIGHT;

// 비교 실습용 단색 센서. 필터별 투과율은 동일한 별 스펙트럼을 가정한 상대값이다.
export const filters = {
  B: { nm: 440, transmission: 0.68 }, V: { nm: 550, transmission: 1 },
  R: { nm: 650, transmission: 0.84 }, 'Hα': { nm: 656, transmission: 0.06 },
};
export interface Camera {
  pixel: number; // µm
  qe: number; // %
  gain: number; // e⁻/ADU
  readNoise: number; // e⁻ RMS
  dark: number; // e⁻/px/s
  bits: number;
  filter: keyof typeof filters;
  seconds: number;
  frames: number;
  focus: number; // 흐림 고리 반지름, px
  trail: number; // 한 노출 동안의 총 추적 오차, px
  sky: number; // mag/arcsec²
  clouds: number; // %
  practiceSky: boolean;
}
export const defaultCamera = (): Camera => ({
  pixel: 4, qe: 70, gain: 1.5, readNoise: 4, dark: 0.15, bits: 14,
  filter: 'V', seconds: 10, frames: 8, focus: 0, trail: 0, sky: 19, clouds: 0, practiceSky: false,
});

export interface Exposure {
  camera: Camera;
  scope: Telescope;
  target: Target;
  sky: ReturnType<typeof skyConditions>;
  time: number;
  place: string;
}

export function exposureModel(exposure: Exposure) {
  const { camera: c, scope, target, sky } = exposure;
  const filter = filters[c.filter];
  const scale = ARCSEC * c.pixel / (1000 * scope.focal);
  const fwhm = imageFwhm(scope.aperture, scope.seeing, filter.nm) / scale;
  const area = Math.PI * (scope.aperture / 2000) ** 2 * (1 - optics(scope).obstruction ** 2);
  const altitude = c.practiceSky ? 60 : sky.targetAlt;
  // 평면 대기 근사를 저고도에서 제한. 낮 또는 지평선 아래에서는 실제 조건 노출을 막는다.
  const observable = c.practiceSky || (altitude > 0 && sky.sunAlt < 0);
  const airMass = 1 / Math.max(0.1, Math.sin(altitude * DEG));
  const moon = c.practiceSky ? 0 : Math.max(0, Math.sin(sky.moonAlt * DEG)) * sky.moonLight;
  const twilight = c.practiceSky ? 0 : Math.max(0, (18 + sky.sunAlt) / 18);
  // 단순화한 0등급 기준 광자율과 광학 투과율, 대기 소광 0.2등급/대기질량.
  const zeroPoint = 9e9 * area * 0.65 * filter.transmission * c.qe / 100;
  const transmission = zeroPoint * (1 - c.clouds / 100);
  const starRate = (mag: number) => transmission * 10 ** (-0.4 * (mag + 0.2 * airMass));
  const skyRate = zeroPoint * scale ** 2 * (10 ** (-0.4 * c.sky) + moon * 1e-7 + twilight ** 6 * 1e-4);
  return {
    scale, fwhm, airMass, observable, starRate, skyRate, targetRate: starRate(target.mag),
    maxADU: 2 ** c.bits - 1, sigma: Math.hypot(fwhm / 2.355, 1 / Math.sqrt(12)),
  };
}

// 별의 광량을 보존하며 가우스 점상 분포를 화소 격자에 놓는다. 초점 이탈은 고리, 추적은 직선으로 적분한다.
function stamp(out: Float64Array, x: number, y: number, flux: number, sigma: number, camera: Camera) {
  if (flux <= 0) return;
  const ring = Math.max(1, Math.ceil(camera.focus * 8));
  const steps = Math.ceil(camera.trail * 1.5) + 1;
  const radius = Math.ceil(4 * sigma);
  // x, y를 분리해서 합성한다. 센서 밖으로 나간 빛을 다시 안으로 더하지 않는다.
  const weights = (center: number, count: number, delta: number) => {
    const lo = Math.round(center) - radius;
    const a = new Float64Array(2 * radius + 1 + Math.ceil(delta));
    for (let t = 0; t < count; t++) {
      const at = center + (count === 1 ? 0 : delta * t / (count - 1));
      for (let j = Math.round(at)-radius; j <= Math.round(at)+radius; j++) {
        a[j-lo] += Math.exp(-0.5 * ((j-at)/sigma) ** 2);
      }
    }
    const sum = a.reduce((n, v) => n + v, 0);
    return { lo, a, sum };
  };
  for (let k = 0; k < ring; k++) {
    const theta = 2 * Math.PI * k / ring;
    const wx = weights(x + camera.focus * Math.cos(theta) - camera.trail / 2, steps, camera.trail);
    const wy = weights(y + camera.focus * Math.sin(theta), 1, 0);
    const norm = flux / (wx.sum * wy.sum * ring);
    for (let j = Math.max(0, -wy.lo); j < Math.min(wy.a.length, HEIGHT - wy.lo); j++) {
      const row = (j + wy.lo) * WIDTH;
      const s = norm * wy.a[j];
      for (let i = Math.max(0, -wx.lo); i < Math.min(wx.a.length, WIDTH - wx.lo); i++) {
        out[row + i + wx.lo] += s * wx.a[i];
      }
    }
  }
}

// 면적이 있는 대상은 균일한 밝기의 위상 원반으로 근사한다. 고리나 표면 무늬는 측광에 사용하지 않는다.
function bodyImage(out: Float64Array, radius: number, phase: number, flux: number, sigma: number, camera: Camera) {
  if (radius < 1) return stamp(out, CENTER.x, CENTER.y, flux, sigma, camera);
  const surface = flux / (Math.PI * radius ** 2 * Math.max(phase, 0.001));
  // 원반의 각 행은 밝기가 일정한 구간 하나다. 점상 분포의 가로 누적합으로
  // 구간 양 끝만 계산하면 시상이 나쁘거나 추적 오차가 큰 경우에도 빠르다.
  const kernel = new Float64Array(length);
  const cx = WIDTH / 2, cy = HEIGHT / 2;
  stamp(kernel, cx, cy, 1, sigma, camera);
  const prefix = new Float64Array(WIDTH+1);
  const integral = (x: number) => {
    if (x <= 0) return 0;
    if (x >= WIDTH) return prefix[WIDTH];
    const i = Math.floor(x);
    return prefix[i] + (x-i)*(prefix[i+1]-prefix[i]);
  };
  for (let k = 0; k < HEIGHT; k++) {
    for (let x = 0; x < WIDTH; x++) prefix[x+1] = prefix[x] + kernel[k*WIDTH+x];
    if (!prefix[WIDTH]) continue;
    for (let y = 0; y < HEIGHT; y++) {
      const r2 = radius ** 2 - (y - CENTER.y - (k-cy)) ** 2;
      if (r2 <= 0) continue;
      const right = Math.sqrt(r2);
      const left = (1 - 2 * phase) * right;
      for (let x = 0; x < WIDTH; x++) {
        const p = x - CENTER.x + cx + 0.5;
        out[y*WIDTH+x] += surface * (integral(p-left) - integral(p-right));
      }
    }
  }
}

export function expectedImage(exposure: Exposure) {
  const { camera: c, target } = exposure;
  const model = exposureModel(exposure);
  const { scale, sigma, targetRate } = model;
  const source = new Float64Array(length);
  if (target.body) bodyImage(source, target.diameter / (2 * scale), target.illuminated, targetRate, sigma, c);
  else {
    const offset = target.separation / (2 * scale);
    stamp(source, CENTER.x-offset, CENTER.y, targetRate, sigma, c);
    if (offset) stamp(source, CENTER.x+offset, CENTER.y, targetRate, sigma, c);
    // 실제 이중성: 가운데의 주성 A에 더해 반성들을 실제 각거리·위치각 위치에 각자의 등급으로 그린다.
    for (const star of target.components ?? []) {
      if ((!star.x && !star.y) || Math.hypot(star.x, star.y) >= scale * 140) continue;
      stamp(source, CENTER.x + star.x/scale, CENTER.y + star.y/scale, model.starRate(star.mag), sigma, c);
    }
  }
  const field = source.slice();
  for (const star of fieldStars(target, scale * 140)) {
    stamp(field, CENTER.x + star.x/scale, CENTER.y + star.y/scale, model.starRate(star.mag), sigma, c);
  }
  return { model, source, field };
}

function gaussian(rnd: () => number) {
  return Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
}

export function photonSample(mean: number, rnd: () => number) {
  // 큰 평균에서는 포아송 분포를 같은 평균과 분산의 정규분포로 근사한다.
  if (mean >= 30) return Math.max(0, Math.round(mean + Math.sqrt(mean) * gaussian(rnd)));
  const limit = Math.exp(-mean);
  let p = 1, k = 0;
  do { k++; p *= rnd(); } while (p > limit);
  return k - 1;
}

export interface Corrections { bias: boolean; dark: boolean; flat: boolean }
export const FULL: Corrections = { bias: true, dark: true, flat: true };
export const RAW: Corrections = { bias: false, dark: false, flat: false };

export function capture(exposure: Exposure, seed: number) {
  const { camera: c } = exposure;
  if (!Number.isInteger(c.frames) || c.frames < 1 || c.frames > 32 || !(c.seconds > 0)) throw new RangeError('노출 설정 오류');
  if (!exposureModel(exposure).observable) throw new RangeError('지평선과 일몰 시각을 확인하세요.');
  const { model, source, field } = expectedImage(exposure);
  const bias = new Float32Array(length), dark = new Float32Array(length), flat = new Float32Array(length);
  const sensor = randomSequence(521);
  const mean = new Float64Array(length);
  for (let j = 0; j < length; j++) {
    const x = j % WIDTH, y = Math.floor(j / WIDTH);
    const edge = ((x-CENTER.x)/WIDTH) ** 2 + ((y-CENTER.y)/HEIGHT) ** 2;
    const dust = 0.25 * Math.exp(-((x-52)**2 + (y-50)**2) / 120);
    flat[j] = (1 - 0.95 * edge - dust) * (0.97 + sensor() * 0.06);
    bias[j] = 128 + (x === 135 ? 64 : 0) + (y % 4);
    const hot = sensor() < 0.0015 && Math.hypot(x-CENTER.x, y-CENTER.y) > 18;
    dark[j] = (c.dark + (hot ? 45 : 0)) * c.seconds / c.gain;
    mean[j] = (field[j] + model.skyRate) * c.seconds * flat[j] + dark[j] * c.gain;
  }
  const rnd = randomSequence(seed);
  const raw = Array.from({ length: c.frames }, () => {
    const frame = new Uint16Array(length);
    for (let j = 0; j < length; j++) {
      const e = photonSample(mean[j], rnd) + c.readNoise * gaussian(rnd);
      frame[j] = Math.max(0, Math.min(model.maxADU, Math.round(bias[j] + e/c.gain)));
    }
    return frame;
  });
  // 이후의 장비 설정이나 시계 변화와 무관한 촬영 당시 기록.
  return { exposure: structuredClone(exposure), seed, model, source, bias, dark, flat, raw };
}

export type Capture = ReturnType<typeof capture>;

/**
 * 사진에 영향을 주는 설정 가운데 달라진 것을 글로 돌려준다.
 * 시계가 흘러 바뀌는 고도와 달빛, 사진과 관계없는 접안렌즈·바로 렌즈는 세지 않는다.
 */
export function changedSettings(a: Exposure, b: Exposure): string[] {
  const p = a.camera, q = b.camera;
  const differs = <T>(x: T, y: T, ...keys: (keyof T)[]) => keys.some((k) => x[k] !== y[k]);
  const out: string[] = [];
  // 태양계 천체의 등급과 시지름은 시각에 따라 저절로 변하므로 모의 별의 값만 비교한다
  if (a.target.name !== b.target.name || (!!a.target.practice && differs(a.target, b.target, 'mag', 'separation'))) out.push('대상');
  if (p.seconds !== q.seconds) out.push(`노출 ${p.seconds}초 → ${q.seconds}초`);
  if (p.frames !== q.frames) out.push(`장수 ${p.frames}장 → ${q.frames}장`);
  if (p.filter !== q.filter) out.push(`필터 ${p.filter} → ${q.filter}`);
  if (differs(a.scope, b.scope, 'design', 'aperture', 'focal')) out.push('망원경');
  if (differs(p, q, 'pixel', 'qe', 'gain', 'readNoise', 'dark', 'bits')) out.push('카메라');
  if (differs(p, q, 'focus', 'trail')) out.push('초점·추적');
  if (differs(p, q, 'sky', 'clouds', 'practiceSky') || a.scope.seeing !== b.scope.seeing || (!q.practiceSky && a.place !== b.place)) out.push('하늘 조건');
  return out;
}

// 대상의 가장 밝은 화소가 최대값의 약 70%를 넘지 않도록 한다. 주변 별과 무작위 잡음은 제외한다.
export function suggestedExposure(shot: Capture): number | null {
  const { camera: c } = shot.exposure;
  const peak = shot.source.reduce((max, rate) => Math.max(max, rate), 0);
  const limit = (0.7 * shot.model.maxADU - 128) * c.gain / (peak + shot.model.skyRate + c.dark);
  return EXPOSURES.filter((seconds) => seconds <= limit).pop() ?? null;
}

// 한 장당 ADU 단위의 평균. 보정은 이상적인 마스터를 사용하며 노출 잡음과 포화는 남는다.
export function stack(shot: Capture, count: number, corrections: Corrections) {
  if (!Number.isInteger(count) || count < 1 || count > shot.raw.length) throw new RangeError('합성 장수 오류');
  const image = new Float64Array(length);
  const saturated = new Uint8Array(length);
  for (let k = 0; k < count; k++) {
    const frame = shot.raw[k];
    for (let j = 0; j < length; j++) {
      image[j] += frame[j];
      if (frame[j] === shot.model.maxADU) saturated[j] = 1;
    }
  }
  for (let j = 0; j < length; j++) {
    let v = image[j] / count;
    if (corrections.bias) v -= shot.bias[j];
    if (corrections.dark) v -= shot.dark[j];
    image[j] = corrections.flat ? v / shot.flat[j] : v;
  }
  return { image, count, saturated };
}
