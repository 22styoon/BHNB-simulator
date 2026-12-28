import { EXPOSURES, filters, type Camera, type Corrections } from '../engine/camera';
import type { AppState } from '../state';
import { button, buttons, section, range, scopeControls, select, targetControl } from './lab-ui';

const options = (items: (string | number)[], unit = '') =>
  Object.fromEntries(items.map((item, i) => ['v' + i, item + unit]));

export function planControls(state: AppState, c: Camera) {
  return section('대상과 시각', targetControl(state)
    + select('practiceSky', '관측 조건', String(c.practiceSky), { false: '현재 장소와 시각', true: '연습용 밤하늘' })
    + '<div class="sky-report"></div>'
    + '<p class="hint">그래프는 대상의 적경과 적위가 지금 그대로라고 가정해요.</p>')
    + section('하늘 상태', range('sky', '배경 밝기', c.sky, 16, 22, 0.5, ' mag/arcsec²')
    + range('clouds', '구름에 막힌 빛', c.clouds, 0, 95, 5, '%')
    + range('seeing', '시상', state.instrument.scope.seeing, 0, 5, 0.1, '″')
    + '<p class="hint">배경 등급이 작을수록 하늘이 밝아요. 달빛과 박명은 따로 더해요.</p>');
}

export function gearControls(state: AppState, c: Camera) {
  const names = Object.keys(filters);
  return section('망원경 설정', scopeControls(state.instrument.scope, false)
    + '<p class="hint">접안렌즈만 빼고 망원경 실습과 같은 장비를 써요.</p>')
    + section('단색 카메라', select('filter', '필터', 'v'+names.indexOf(c.filter), options(names))
      + range('pixel', '화소 크기', c.pixel, 2, 9, 0.5, ' µm')
      + range('qe', '양자 효율', c.qe, 20, 95, 5, '%')
      + range('gain', '게인', c.gain, 0.5, 5, 0.1, ' e⁻/ADU')
      + range('readNoise', '읽기 잡음', c.readNoise, 1, 15, 0.5, ' e⁻')
      + range('dark', '다크 전류', c.dark, 0, 2, 0.05, ' e⁻/px/s')
      + select('bits', '비트 심도', String(c.bits), { 12:'12 bit', 14:'14 bit', 16:'16 bit' }));
}

export function exposeControls(state: AppState, c: Camera) {
  return section('촬영 설정', targetControl(state)
    + select('seconds', '한 장의 노출', 'v'+EXPOSURES.indexOf(c.seconds), options(EXPOSURES, '초'))
    + buttons(...[1, 10, 100].map((s) => `<button data-action="time${s}" class="${s === c.seconds ? 'on' : ''}" aria-pressed="${s === c.seconds}">${s}초</button>`))
    + range('frames', '촬영 장수', c.frames, 1, 32, 1, ' 장')
    + '<div class="capture-feedback" role="status"></div>')
    + section('초점과 추적', range('focus', '초점 이탈', c.focus, 0, 7, 0.5, ' px')
      + range('trail', '노출 중 이동', c.trail, 0, 24, 1, ' px')
      + buttons(button('focus', '초점·추적 초기화')))
    + section('노출 비교', '<p>같은 별을 1초, 10초, 100초로 찍고 측정값을 기록하세요. 포화된 화소는 밝기를 잴 수 없어요.</p>');
}

export function calibrationControls(mask: Corrections) {
  return section('마스터 보정 적용', (['bias','dark','flat'] as const).map((key, j) =>
    `<label class="lab-check"><input data-key="${key}" type="checkbox" ${mask[key] ? 'checked' : ''}/>
    ${['바이어스 빼기','다크 빼기','플랫으로 나누기'][j]}</label>`).join('')
    + buttons(button('raw','모두 끄기'),button('full','모두 적용')))
    + section('전처리 순서', '<p>바이어스는 센서가 더한 기본값이에요. 다크는 노출 중 쌓인 열 신호예요. 둘을 뺀 뒤 플랫으로 나눠 가장자리와 먼지 그림자를 보정해요.</p>'
      + '<p class="hint">잡음이 없는 이상적인 마스터를 써요. 원본의 무작위 잡음은 남아요.</p>');
}

export function changeCamera(c: Camera, key: string, value: string) {
  if (key === 'seconds') c.seconds = EXPOSURES[+value.slice(1)];
  else if (key === 'filter') c.filter = Object.keys(filters)[+value.slice(1)] as Camera['filter'];
  else if (key === 'practiceSky') c.practiceSky = value === 'true';
  else if (key === 'frames' || key === 'focus' || key === 'trail' || key === 'gain' || key === 'pixel' || key === 'readNoise'
    || key === 'bits' || key === 'qe' || key === 'dark' || key === 'sky' || key === 'clouds') c[key] = +value;
}
