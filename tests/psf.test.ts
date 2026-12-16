import { describe, it, expect } from 'vitest';
import { airyIntensity, besselJ1, firstDarkRingArcsec, psfImageRGB, psfProfile, seeingMotion, type PsfOptions } from '../src/engine/psf';
import { ARCSEC } from '../src/engine/optics';

const ld = (apertureMm: number, nm = 550) => nm * 1e-6 / apertureMm * ARCSEC; // λ/D, 각초

// 베셀 적분 J1(x) = (1/2π)∫cos(τ − x sin τ)dτ. 주기 함수라 사다리꼴 규칙이 지수적으로 정확하다(참값용).
function besselJ1Reference(x: number) {
  const n = 512;
  let sum = 0;
  for (let k = 0; k < n; k++) {
    const t = -Math.PI + (k + 0.5) * 2 * Math.PI / n;
    sum += Math.cos(t - x * Math.sin(t));
  }
  return sum / n;
}

const sum = (a: Float32Array) => a.reduce((s, v) => s + v, 0);
const peakOf = (a: Float32Array) => a.reduce((s, v) => Math.max(s, v), 0);

describe('베셀 함수와 에어리 무늬', () => {
  it('J1의 값과 첫 영점, 전 구간 오차가 1e-7보다 작다', () => {
    expect(Math.abs(besselJ1(1) - 0.4400505857)).toBeLessThan(1e-8);
    expect(besselJ1(-1)).toBeCloseTo(-besselJ1(1), 12);
    expect(besselJ1(0)).toBe(0);
    expect(Math.abs(besselJ1(3.8317059702))).toBeLessThan(1e-7);
    expect(besselJ1(3.83) * besselJ1(3.834)).toBeLessThan(0);
    let worst = 0;
    for (let x = -40; x <= 40; x += 0.037) worst = Math.max(worst, Math.abs(besselJ1(x) - besselJ1Reference(x)));
    expect(worst).toBeLessThan(1e-7);
  });

  it('첫 어두운 고리는 1.22 λ/D(구경 100 mm에서 1.384″)이고 그 자리의 세기는 0이다', () => {
    expect(airyIntensity(0, 100)).toBeCloseTo(1, 12);
    const ring = firstDarkRingArcsec(100);
    expect(ring).toBeCloseTo(1.384, 2);
    expect(ring / ld(100)).toBeCloseTo(1.21967, 4);
    expect(airyIntensity(ring, 100)).toBeLessThan(1e-12);
    expect(airyIntensity(ring * 0.5, 100)).toBeGreaterThan(0.3);
  });

  it('중앙 차폐 0.34는 첫 어두운 고리를 안쪽으로 옮기고 고리로 가는 빛을 늘린다', () => {
    const clear = firstDarkRingArcsec(100, 550, 0);
    const obstructed = firstDarkRingArcsec(100, 550, 0.34);
    expect(obstructed).toBeLessThan(clear * 0.95);
    expect(airyIntensity(obstructed, 100, 550, 0.34)).toBeLessThan(1e-12);
    // 첫 어두운 고리 안에 들어오는 빛(나머지는 고리로 간다). 차폐가 없으면 약 83.8%
    const n = 257, c = 128, s = ld(100) / 16;
    const inside = (eps: number) => {
      const img = psfImageRGB({ apertureMm: 100, obstruction: eps, seeingArcsec: 0, size: n, arcsecPerPx: s });
      const r = firstDarkRingArcsec(100, 550, eps);
      let e = 0;
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (Math.hypot(x - c, y - c) * s <= r) e += img.g[y * n + x];
      return e;
    };
    const e0 = inside(0), e34 = inside(0.34);
    expect(e0).toBeGreaterThan(0.82);
    expect(e0).toBeLessThan(0.86);
    expect(e34).toBeLessThan(e0 - 0.1);
  });

  it('푸리에 계산한 별상의 단면이 에어리 공식과 맞는다', () => {
    for (const eps of [0, 0.34]) {
      const n = 161, c = 80, s = ld(100) / 16;
      const img = psfImageRGB({ apertureMm: 100, obstruction: eps, seeingArcsec: 0, size: n, arcsecPerPx: s });
      const center = img.g[c * n + c];
      for (let x = 0; x <= 80; x++) {
        expect(Math.abs(img.g[c * n + c + x] / center - airyIntensity(x * s, 100, 550, eps))).toBeLessThan(2e-3);
      }
    }
  });

  it('레일리 각거리의 같은 밝기 두 별은 가운데가 최대의 약 73.5%로 움푹하다', () => {
    const sep = firstDarkRingArcsec(100);
    const half = 60, step = sep / 2 / half, samples = 6 * half + 1, c = 3 * half;
    const p = psfProfile({ apertureMm: 100, obstruction: 0, seeingArcsec: 0 }, step * (samples - 1), samples);
    expect(p[c]).toBe(1);
    const pair = (i: number) => (p[i - half] ?? 0) + (p[i + half] ?? 0);
    let max = 0;
    for (let i = half; i < samples - half; i++) max = Math.max(max, pair(i));
    expect(pair(c) / max).toBeGreaterThan(0.725);
    expect(pair(c) / max).toBeLessThan(0.745);
  });
});

describe('별상 영상', () => {
  const newton: PsfOptions = { apertureMm: 200, obstruction: 0.23, seeingArcsec: 1.5, spider: 4 };

  it('영상이 별상을 다 담으면 채널 합이 1이고, 흐림이 영상보다 크면 빠져나간 만큼 줄어든다', () => {
    for (const o of [newton, { apertureMm: 100, obstruction: 0, seeingArcsec: 0 }, { ...newton, chromaticArcsec: 3, defocusArcsec: 2 }]) {
      const img = psfImageRGB({ ...o, size: 256, arcsecPerPx: 0.32 });
      for (const ch of [img.r, img.g, img.b]) expect(Math.abs(sum(ch) - 1)).toBeLessThan(2e-3);
    }
    // 화소가 회절 무늬보다 큰 경우(화소 적분)
    const coarse = psfImageRGB({ ...newton, size: 33, arcsecPerPx: 2 });
    for (const ch of [coarse.r, coarse.g, coarse.b]) expect(Math.abs(sum(ch) - 1)).toBeLessThan(2e-3);
    const blurred = psfImageRGB({ ...newton, defocusArcsec: 60, size: 64, arcsecPerPx: 0.25 });
    expect(sum(blurred.g)).toBeLessThan(0.5);
    expect(sum(blurred.g)).toBeGreaterThan(0);
  });

  it('별의 중심은 가운데 화소이고 상하좌우 대칭이며 peak는 가장 밝은 화소다', () => {
    const n = 64, c = 32;
    const img = psfImageRGB({ ...newton, seeingArcsec: 0, size: n, arcsecPerPx: 0.1 });
    expect(img.size).toBe(n);
    expect(img.g.length).toBe(n * n);
    expect(peakOf(img.g)).toBe(img.g[c * n + c]);
    expect(img.peak).toBe(Math.max(peakOf(img.r), peakOf(img.g), peakOf(img.b)));
    for (const [dx, dy] of [[3, 0], [5, 7], [0, 11]]) {
      const v = img.g[(c + dy) * n + c + dx];
      expect(img.g[(c - dy) * n + c - dx]).toBe(v);
      expect(img.g[(c + dy) * n + c - dx]).toBe(v);
    }
  });

  it('색수차는 청·적 채널만 흐리게 하고 녹색은 그대로 둔다', () => {
    const base = { apertureMm: 100, obstruction: 0, seeingArcsec: 0.5, size: 128, arcsecPerPx: 0.15 };
    const sharp = psfImageRGB(base);
    const achromat = psfImageRGB({ ...base, chromaticArcsec: 12.9 });
    expect(Array.from(achromat.g)).toEqual(Array.from(sharp.g));
    expect(peakOf(achromat.r)).toBeLessThan(0.5 * peakOf(sharp.r));
    expect(peakOf(achromat.b)).toBeLessThan(0.5 * peakOf(sharp.b));
    // 단렌즈처럼 청·적 초점이 녹색 양쪽에 있으면 초점을 옮길 때 한쪽은 선명해지고 다른 쪽은 더 흐려진다.
    const singlet = { ...base, chromaticArcsec: { r: 10, b: -10 } };
    const outward = psfImageRGB({ ...singlet, defocusArcsec: -10 });
    expect(Array.from(outward.r)).toEqual(Array.from(sharp.r));
    expect(peakOf(outward.b)).toBeLessThan(peakOf(psfImageRGB(singlet).b));
    // 색수차가 없으면 초점 안쪽과 바깥쪽의 흐림이 같다.
    expect(Array.from(psfImageRGB({ ...base, defocusArcsec: 4 }).g)).toEqual(Array.from(psfImageRGB({ ...base, defocusArcsec: -4 }).g));
  });

  it('초점이 어긋나면 중심이 어두워지고, 크게 어긋나면 부경 그림자가 있는 고리가 된다', () => {
    const base = { apertureMm: 200, obstruction: 0.23, seeingArcsec: 0, size: 128, arcsecPerPx: 0.15 };
    const blurFor = (waves: number) => waves * 8 * ld(200);
    let previous = Infinity;
    for (const waves of [0, 0.25, 0.5, 0.75]) {
      const peak = peakOf(psfImageRGB({ ...base, defocusArcsec: blurFor(waves) }).g);
      expect(peak).toBeLessThan(previous);
      previous = peak;
    }
    const wide = { ...base, arcsecPerPx: 0.3 };
    const donut = psfImageRGB({ ...wide, defocusArcsec: blurFor(6) });
    const c = 64, ring = Math.round(blurFor(6) * 0.35 / wide.arcsecPerPx);
    expect(donut.g[c * 128 + c]).toBeLessThan(0.05 * donut.g[c * 128 + c + ring]);
    // 푸리에 계산과 기하광학 모형 사이(3~4파장)에서 밝기가 갑자기 뛰지 않는다.
    const peaks = [3, 3.25, 3.5, 3.75, 4, 4.25].map((w) => peakOf(psfImageRGB({ ...base, defocusArcsec: blurFor(w) }).g));
    for (let i = 1; i < peaks.length; i++) {
      expect(peaks[i]).toBeLessThan(peaks[i - 1]);
      expect(peaks[i] / peaks[i - 1]).toBeGreaterThan(0.5);
    }
  });

  it('거미발 4개는 날개 방향(가로·세로)으로 회절 스파이크를 만든다', () => {
    const n = 257, c = 128, perLd = 6, s = ld(200) / perLd;
    const sector = (img: Float32Array, angle: number) => {
      let e = 0;
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        const r = Math.hypot(x - c, y - c) / perLd;
        if (r < 6 || r > 18) continue;
        let d = Math.abs(Math.atan2(y - c, x - c) * 180 / Math.PI - angle);
        d = Math.min(d, 360 - d);
        if (d <= 4) e += img[y * n + x];
      }
      return e;
    };
    const spider = psfImageRGB({ apertureMm: 200, obstruction: 0.23, seeingArcsec: 0, spider: 4, size: n, arcsecPerPx: s }).g;
    const plain = psfImageRGB({ apertureMm: 200, obstruction: 0.23, seeingArcsec: 0, spider: 0, size: n, arcsecPerPx: s }).g;
    expect(sector(spider, 0) / sector(spider, 45)).toBeGreaterThan(2);
    expect(Math.abs(sector(spider, 90) / sector(spider, 0) - 1)).toBeLessThan(1e-4);
    expect(sector(spider, 0)).toBeGreaterThan(2 * sector(plain, 0));
    const ratio = sector(plain, 0) / sector(plain, 45);
    expect(ratio).toBeGreaterThan(0.8);
    expect(ratio).toBeLessThan(1.25);
  });

  it('시상은 둥근 가우스로 퍼뜨린다(FWHM ≈ seeing)', () => {
    const n = 255, c = 127;
    for (const [seeing, s] of [[2, 0.2], [2, 0.05]]) { // 가우스 핵을 그대로 쓰는 경우와 묶어서 쓰는 경우
      const img = psfImageRGB({ apertureMm: 1000, obstruction: 0, seeingArcsec: seeing, size: n, arcsecPerPx: s }).g;
      const g = (x: number, y: number) => img[(c + y) * n + c + x];
      let x = 0;
      while (g(x + 1, 0) > g(0, 0) / 2) x++;
      const fwhm = 2 * s * (x + (g(x, 0) - g(0, 0) / 2) / (g(x, 0) - g(x + 1, 0)));
      expect(fwhm / Math.hypot(seeing, 1.029 * ld(1000))).toBeGreaterThan(0.98);
      expect(fwhm / Math.hypot(seeing, 1.029 * ld(1000))).toBeLessThan(1.025);
      const r = Math.round(seeing / s / 5); // 같은 반지름: (5r, 0)과 (3r, 4r)
      expect(g(3 * r, 4 * r) / g(5 * r, 0)).toBeGreaterThan(0.97);
      expect(g(3 * r, 4 * r) / g(5 * r, 0)).toBeLessThan(1.03);
    }
    const profile = psfProfile({ apertureMm: 1000, obstruction: 0, seeingArcsec: 2 }, 8, 400);
    expect(profile.length).toBe(400);
    expect(profile[100]).toBeCloseTo(profile[299], 12);
  });

  it('같은 입력은 캐시하되 돌려준 배열을 고쳐도 다음 결과는 그대로다', () => {
    const o = { ...newton, size: 32, arcsecPerPx: 0.2 };
    const first = psfImageRGB(o);
    const value = first.g[16 * 32 + 16];
    first.g.fill(0);
    expect(psfImageRGB(o).g[16 * 32 + 16]).toBe(value);
  });

  it('잘못된 입력을 거부한다', () => {
    expect(() => psfImageRGB({ apertureMm: 100, obstruction: 1, seeingArcsec: 0, size: 32, arcsecPerPx: 0.1 })).toThrow(RangeError);
    expect(() => psfImageRGB({ apertureMm: 0, obstruction: 0, seeingArcsec: 0, size: 32, arcsecPerPx: 0.1 })).toThrow(RangeError);
    expect(() => psfImageRGB({ apertureMm: 100, obstruction: 0, seeingArcsec: 0, size: 0, arcsecPerPx: 0.1 })).toThrow(RangeError);
    expect(() => psfImageRGB({ apertureMm: 100, obstruction: 0, seeingArcsec: 0, spider: 3 as 4, size: 32, arcsecPerPx: 0.1 })).toThrow(RangeError);
    expect(() => psfProfile({ apertureMm: 100, obstruction: 0, seeingArcsec: 0 }, 10, 1)).toThrow(RangeError);
  });

  it('크기 256 영상을 수십 ms 안에 만든다', () => {
    const t0 = performance.now();
    psfImageRGB({ apertureMm: 203, obstruction: 0.34, seeingArcsec: 1.7, spider: 4, defocusArcsec: 3, chromaticArcsec: 0, size: 256, arcsecPerPx: 16 / 256 });
    psfImageRGB({ apertureMm: 101, obstruction: 0, seeingArcsec: 2.1, chromaticArcsec: 12.9, size: 256, arcsecPerPx: 16 / 256 });
    // 측정 환경의 차이를 감안해 넉넉히 잡는다(개발 PC에서 각각 약 15~35 ms)
    expect((performance.now() - t0) / 2).toBeLessThan(250);
  });
});

describe('대기 흔들림', () => {
  const rmsOf = (seeing: number, aperture: number, seed: number) => {
    let sx = 0, sy = 0, n = 0;
    for (let t = 0; t < 3000; t += 0.1) {
      const m = seeingMotion(seeing, aperture, t, seed);
      sx += m.dx * m.dx; sy += m.dy * m.dy; n++;
    }
    return [Math.sqrt(sx / n), Math.sqrt(sy / n)];
  };

  it('같은 seed와 시각이면 같은 값이고 seed가 다르면 다른 흔들림이다', () => {
    expect(seeingMotion(2, 100, 12.34, 5)).toEqual(seeingMotion(2, 100, 12.34, 5));
    expect(seeingMotion(2, 100, 12.34, 5)).not.toEqual(seeingMotion(2, 100, 12.34, 6));
    expect(seeingMotion(0, 100, 3)).toEqual({ dx: 0, dy: 0, twinkle: 1 });
  });

  it('한 축 RMS ≈ 0.35·seeing·(D/100 mm)^(−1/6)이고 부드럽게 변한다', () => {
    for (const [seeing, aperture, seed] of [[2, 100, 1], [3, 200, 9], [1, 60, 4]]) {
      const expected = 0.35 * seeing * (aperture / 100) ** (-1 / 6);
      for (const rms of rmsOf(seeing, aperture, seed)) {
        expect(rms / expected).toBeGreaterThan(0.95);
        expect(rms / expected).toBeLessThan(1.05);
      }
      let jump = 0;
      for (let t = 0; t < 300; t += 0.05) {
        const a = seeingMotion(seeing, aperture, t, seed), b = seeingMotion(seeing, aperture, t + 0.05, seed);
        jump = Math.max(jump, Math.abs(b.dx - a.dx), Math.abs(b.dy - a.dy));
      }
      expect(jump).toBeLessThan(0.7 * expected); // 20 fps 한 장면 사이의 이동
    }
  });

  it('반짝임 계수는 0.6~1.4 안에 있고 구경이 크면 작아진다', () => {
    const spread = (aperture: number) => {
      let lo = Infinity, hi = -Infinity;
      for (let t = 0; t < 600; t += 0.05) {
        const { twinkle } = seeingMotion(3, aperture, t, 2);
        lo = Math.min(lo, twinkle); hi = Math.max(hi, twinkle);
      }
      expect(lo).toBeGreaterThanOrEqual(0.6);
      expect(hi).toBeLessThanOrEqual(1.4);
      return hi - lo;
    };
    expect(spread(200)).toBeLessThan(spread(60));
  });
});
