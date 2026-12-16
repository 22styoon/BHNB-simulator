import { CENTER, HEIGHT, WIDTH, type Capture, type stack } from './camera';

export interface Aperture { x: number; y: number; radius: number }

// 화소 중심을 기준으로 원 안의 별과 주변 고리의 하늘을 분리한다.
export function aperturePixels(ap: Aperture) {
  const { x, y, radius } = ap;
  const inner = radius + 3, outer = inner + 5;
  const star: number[] = [], sky: number[] = [];
  const clipped = x-outer < -0.5 || y-outer < -0.5 || x+outer > WIDTH-0.5 || y+outer > HEIGHT-0.5;
  for (let j = Math.max(0, Math.ceil(y-outer)); j <= Math.min(HEIGHT-1, y+outer); j++) {
    for (let i = Math.max(0, Math.ceil(x-outer)); i <= Math.min(WIDTH-1, x+outer); i++) {
      const r = Math.hypot(i-x, j-y);
      if (r <= radius) star.push(j*WIDTH+i);
      else if (r >= inner && r <= outer) sky.push(j*WIDTH+i);
    }
  }
  return { star, sky, inner, outer, clipped };
}

export function ccdSnr(signal: number, pixels: number, sky: number, dark: number, readNoise: number, count = 1) {
  const variance = signal + pixels * (sky + dark + readNoise ** 2);
  return variance > 0 ? Math.sqrt(count) * signal / Math.sqrt(variance) : 0;
}

export function prediction(shot: Capture, radius: number) {
  const { camera: c } = shot.exposure;
  const { star } = aperturePixels({ ...CENTER, radius });
  const rate = star.reduce((sum, j) => sum + shot.source[j], 0);
  const snr = (seconds: number, n: number) =>
    ccdSnr(rate * seconds, star.length, shot.model.skyRate * seconds, c.dark * seconds, c.readNoise, n);
  return { snr, rate, pixels: star.length };
}

export function measure(shot: Capture, result: ReturnType<typeof stack>, aperture: Aperture) {
  const { image, saturated, count } = result;
  const { camera: c } = shot.exposure;
  const { star, sky, clipped } = aperturePixels(aperture);
  const over = star.some((j) => saturated[j]);
  // 주변의 다른 별과 핫픽셀을 완화하기 위한 3σ 반복 제거.
  let samples = sky.filter((j) => !saturated[j]).map((j) => image[j]);
  let background = 0, variance = 0;
  for (let k = 0; k < 4; k++) {
    if (samples.length < 2) break;
    background = samples.reduce((s, v) => s+v, 0) / samples.length;
    variance = samples.reduce((s, v) => s+(v-background)**2, 0) / (samples.length-1);
    if (k === 3 || variance === 0) break;
    samples = samples.filter((v) => (v-background)**2 <= 9 * variance);
  }
  const signal = c.gain * star.reduce((s, j) => s + image[j] - background, 0);
  const np = star.length;
  // 평균 영상의 분산에 배경 평균 추정의 불확도도 포함한다.
  const noise = Math.sqrt(Math.max(0, signal) / count + np * (1 + np/Math.max(samples.length, 1)) * variance * c.gain**2);
  const warning = clipped ? '배경 고리가 잘립니다. 중심을 안쪽으로 옮기세요.'
    : over ? '측광 원 안에 포화 화소가 있습니다. 노출 시간을 줄여 보세요.'
    : samples.length < 10 ? '배경을 측정할 화소가 부족합니다.'
    : signal <= 0 ? '배경보다 밝은 신호를 찾지 못했습니다.' : '';
  const snr = warning ? null : signal / noise;
  return {
    signal, background, pixels: np, skyStd: Math.sqrt(variance), warning, snr,
    magnitude: snr === null ? null : -2.5 * Math.log10(signal / c.seconds),
    error: snr === null ? null : 1.0857 / snr,
  };
}
