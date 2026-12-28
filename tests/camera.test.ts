import { describe, it, expect } from 'vitest';
import { capture, CENTER, changedSettings, defaultCamera, expectedImage, exposureModel, FULL, photonSample, RAW, stack, suggestedExposure, WIDTH, type Exposure } from '../src/engine/camera';
import { observingTarget, randomSequence } from '../src/engine/observation';
import { aperturePixels, ccdSnr, measure, prediction } from '../src/engine/photometry';
import { createState } from '../src/state';
import { altitudePlot, snrPlot } from '../src/views/camera-view';

const state = createState();
state.instrument.practice = 'field';
function setup(): Exposure {
  return {
    scope: { ...state.instrument.scope }, camera: defaultCamera(), target: observingTarget(state),
    sky: { targetAlt:60, sunAlt:-25, moonAlt:-12, moonLight:0.2 }, time:state.clock.time, place:'서울',
  };
}
const ap = { ...CENTER, radius:4 };
const sum = (a: Float64Array) => a.reduce((s,v) => s+v,0);

describe('천체 촬영과 잡음', () => {
  it('화소 스케일은 주초점과 화소 크기, 검출 전자 수는 집광 면적과 양자 효율을 따른다', () => {
    const e = setup();
    const first = exposureModel(e);
    expect(first.scale).toBeCloseTo(1.0313,4);
    e.scope.eyepiece *= 2;
    expect(exposureModel(e).scale).toEqual(first.scale);
    e.scope.focal *= 2;
    expect(exposureModel(e).scale).toEqual(first.scale/2);
    e.scope.aperture *= 2;
    expect(exposureModel(e).targetRate).toBeCloseTo(first.targetRate * 4);
    e.camera.qe /= 2;
    expect(exposureModel(e).targetRate).toBeCloseTo(first.targetRate * 2);
    e.camera.clouds = 50;
    expect(exposureModel(e).targetRate).toBeCloseTo(first.targetRate);
  });
  it('관측 조건, 대기 소광, 달빛, 필터가 신호와 배경에 반영된다', () => {
    const e = setup();
    const first = exposureModel(e);
    e.sky.targetAlt = 12;
    e.sky.moonAlt = 45;
    expect(exposureModel(e).targetRate).toBeLessThan(first.targetRate);
    expect(exposureModel(e).skyRate).toBeGreaterThan(first.skyRate);
    e.camera.filter = 'Hα';
    expect(exposureModel(e).targetRate).toBeLessThan(first.targetRate*0.1);
    e.sky.targetAlt = -1;
    expect(() => capture(e,2)).toThrow(RangeError);
    e.sky.targetAlt = 45;
    e.sky.sunAlt = 10;
    expect(exposureModel(e).observable).toBe(false);
    e.camera.practiceSky = true;
    expect(exposureModel(e).observable).toBe(true);
  });
  it('초점과 추적이 틀어져도 별빛의 총량은 보존되고 중심은 어두워진다', () => {
    const e = setup();
    const sharp = expectedImage(e);
    e.camera.focus = 5;
    const ring = expectedImage(e);
    const peak = (x: Float64Array) => Math.max(...x);
    expect(sum(ring.source)).toBeCloseTo(sharp.model.targetRate,8);
    expect(ring.source[72*WIDTH+96]).toBeLessThan(peak(ring.source)/10);
    e.camera.trail = 10;
    const trailed = expectedImage(e);
    expect(sum(trailed.source)).toBeCloseTo(sharp.model.targetRate,8);
    expect(peak(trailed.source)).toBeLessThan(peak(sharp.source));
  });
  it('이중성은 두 점광원의 합이고, 큰 천체는 화소 여러 개를 덮는다', () => {
    const e = setup();
    e.target.separation = 15;
    const pair = expectedImage(e);
    expect(sum(pair.source)).toBeCloseTo(2*pair.model.targetRate,8);
    e.target = { ...e.target, separation:0, body:'Jupiter', diameter:40 };
    const body = expectedImage(e);
    expect(sum(body.source)).toBeCloseTo(body.model.targetRate,-1);
    expect(body.source[72*WIDTH+96]).toBeCloseTo(body.source[72*WIDTH+90],5);
  });
  it.each([3,100])('평균 %d인 광자 표본의 평균과 분산은 기대값에 가깝다', (mean) => {
    const rnd = randomSequence(800);
    const v = Float64Array.from({length:20000}, () => photonSample(mean,rnd));
    const avg = sum(v) / v.length;
    expect(Math.abs(avg / mean - 1)).toBeLessThan(0.02);
    expect(Math.abs(sum(v.map((x) => (x-avg)**2))/v.length/mean-1)).toBeLessThan(0.04);
  });
  it('같은 시드로 재현되며 각 노출의 잡음은 독립적이고 촬영 설정은 고정된다', () => {
    const e = setup();
    const s = capture(e, 12);
    expect(s.raw[0].every((v,i) => v === s.raw[1][i])).toBe(false);
    const repeat = capture(e,12);
    expect(s.raw[0].every((v,i) => v === repeat.raw[0][i])).toBe(true);
    e.camera.seconds = 100;
    e.scope.focal = 2000;
    expect(s.exposure.camera.seconds).toBe(10);
    expect(s.exposure.scope.focal).toBe(800);
  });
  it('사진에 영향을 주는 설정이 바뀐 것만 알린다', () => {
    const e = setup();
    const s = capture(e, 12);
    e.time += 3600_000;
    e.sky = { ...e.sky, targetAlt: 40 };
    e.scope.eyepiece = 25;
    expect(changedSettings(s.exposure, e)).toEqual([]);
    e.camera.frames = 20;
    expect(changedSettings(s.exposure, e)).toEqual(['장수 8장 → 20장']);
    e.camera.seconds = 1;
    e.camera.gain = 2;
    e.camera.clouds = 30;
    e.camera.trail = 3;
    e.scope.aperture = 200;
    e.target = { ...e.target, mag: 10 };
    expect(changedSettings(s.exposure, e)).toEqual(['대상', '노출 10초 → 1초', '장수 8장 → 20장', '망원경', '카메라', '초점·추적', '하늘 조건']);
  });
  it('보정은 바이어스와 다크를 각각 한 번 빼고 플랫으로 나누며 원본을 보존한다', () => {
    const s = capture(setup(),72);
    const j = 50 * WIDTH + 52;
    const v = s.raw[0][j];
    expect(stack(s,1,RAW).image[j]).toBe(v);
    expect(stack(s,1,FULL).image[j]).toBeCloseTo((v - s.bias[j] - s.dark[j]) / s.flat[j],6);
    expect(stack(s,2,RAW).image[j]).toBe((v+s.raw[1][j])/2);
    expect(s.raw[0][j]).toBe(v);
    expect(() => stack(s,0,FULL)).toThrow(RangeError);
    expect(() => stack(s,9,FULL)).toThrow(RangeError);
  });
});

describe('스태킹과 구경 측광', () => {
  it('CCD 방정식에서 노출 증가, 읽기 잡음, 장수의 효과를 재현한다', () => {
    expect(ccdSnr(100,10,5,1,2)).toBeCloseTo(100/Math.sqrt(200),8);
    const p = prediction(capture(setup(),5),4);
    expect(p.snr(100,1)).toBeGreaterThan(p.snr(10,1));
    expect(p.snr(10,1)).toBeGreaterThan(p.snr(1,1));
    expect(p.snr(10,16)).toBeCloseTo(4*p.snr(10,1),9);
  });
  it('평균 영상의 배경 잡음은 줄고 측광량은 유지된다', () => {
    const e = setup();
    e.camera.frames = 16;
    const s = capture(e,81);
    const first = measure(s,stack(s,1,FULL),ap);
    const avg = measure(s,stack(s,16,FULL),ap);
    expect(avg.warning).toBe('');
    expect(avg.skyStd).toBeLessThan(first.skyStd/2);
    expect(avg.snr!).toBeGreaterThan(first.snr! * 2);
    expect(avg.signal).toBeCloseTo(prediction(s,4).rate*10,-2);
    expect(avg.error).toBeCloseTo(1.0857 / avg.snr!,9);
    expect(avg.magnitude).toBeCloseTo(-2.5*Math.log10(avg.signal/10),9);
  });
  it('포화, 잘린 고리, 신호가 없는 화소에 유효한 등급을 붙이지 않는다', () => {
    const e = setup();
    e.camera.bits = 12;
    e.target.mag = 0;
    const s = capture(e,1);
    const image = stack(s,2,FULL);
    expect(Math.max(...s.raw[0])).toBe(4095);
    expect(measure(s,image,ap).snr).toBeNull();
    expect(measure(s,image,{ ...ap,x:0 }).warning).toContain('잘려요');
    image.image.fill(0);
    image.saturated.fill(0);
    expect(measure(s,image,ap).magnitude).toBeNull();
    const { star, sky } = aperturePixels(ap);
    expect(star.some((j) => sky.includes(j))).toBe(false);
  });
  it('밝은 별의 포화를 피할 수 있는 노출 시간을 제안한다', () => {
    const e = setup();
    e.target.mag = 2;
    const s = capture(e, 5);
    expect(measure(s,stack(s,1,FULL),ap).warning).toContain('포화');
    e.camera.seconds = suggestedExposure(s)!;
    expect(e.camera.seconds).toBeGreaterThan(0);
    const shorter = capture(e,5);
    expect(measure(shorter,stack(shorter,1,FULL),ap).warning).toBe('');
  });
});

describe('계획과 노출의 그래프', () => {
  const names = (svg: string) => [...svg.matchAll(/<text[^>]*>([^<]*)</g)].map((m) => m[1]);
  it('곡선마다 이름을 한 번씩 적고, 대상이 태양이면 태양의 곡선을 두 번 그리지 않는다', () => {
    const svg = altitudePlot(state, observingTarget(state), 900, 600);
    expect(svg).not.toMatch(/NaN|undefined|Infinity/);
    for (const name of ['측광용 모의 별', '태양', '달', '지평선']) expect(names(svg).filter((n) => n === name)).toHaveLength(1);
    const sun = altitudePlot(state, { ...observingTarget(state), name: '태양', body: 'Sun', direction: state.snapshot.bodies.Sun.dirEq }, 900, 600);
    expect(names(sun).filter((n) => n === '태양')).toHaveLength(1);
  });
  it('좁은 자리에서도 SNR 눈금의 숫자가 서로 겹치지 않고, 장수의 눈금은 정수다', () => {
    const e = setup();
    e.camera.frames = 5;
    const frames = names(snrPlot(capture(e, 3), 4, true, 5, 480, 200));
    for (const n of ['0', '1', '2', '3', '4', '5']) expect(frames).toContain(n);
    e.camera.seconds = 0.00001;
    const svg = snrPlot(capture(e, 3), 4, false, 5, 212, 220);
    expect(svg).not.toMatch(/NaN|undefined|Infinity/);
    const bottom = [...svg.matchAll(/<text x="([\d.]+)" y="198" text-anchor="middle"[^>]*>([^<]*)</g)].map((m) => ({ x: +m[1], width: m[2].length * 7.6 }));
    expect(bottom.length).toBeGreaterThan(1);
    bottom.slice(1).forEach((b, i) => expect(b.x - bottom[i].x).toBeGreaterThan((b.width + bottom[i].width) / 2));
  });
});
