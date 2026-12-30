// 모듈 C · 천체 사진
import { CENTER, FULL, HEIGHT, RAW, WIDTH, capture, changedSettings, defaultCamera, exposureModel, stack, suggestedExposure, type Capture, type Exposure } from '../engine/camera';
import { newLabId, reportLab } from '../education/lab-report';
import { observingTarget, skyConditions } from '../engine/observation';
import { DESIGNS } from '../engine/optics';
import { measure, prediction } from '../engine/photometry';
import type { AppState } from '../state';
import { altitudePlot, amount, sensorPanel, sensorPosition, showFrame, snrPlot } from '../views/camera-view';
import { calibrationControls, changeCamera, exposeControls, gearControls, planControls } from './camera-controls';
import { button, buttons, section, labLayout, metrics, range, rows, updateInstrument } from './lab-ui';
import type { ModuleController, Navigate } from './types';

const tabs = [
  { id: 'plan', label: '계획' }, { id: 'gear', label: '장비' }, { id: 'expose', label: '노출' },
  { id: 'calibrate', label: '보정' }, { id: 'stack', label: '스태킹' }, { id: 'measure', label: '측정' },
];
const fmt = (n: number | null, digits = 1) => n === null ? '—' : n.toFixed(digits);
const degree = (v: number) => amount(v) + '°';
const headings = ['대상','노출(s)','장수','반지름(px)','신호(e-/장)','SNR','기기등급','등급오차','필터','구경(mm)','초점거리(mm)','x','y','보정','시각(UTC)','난수 시드',
  '관측 조건','광학계','시상(각초)','화소(µm)','양자효율(%)','게인(e-/ADU)','읽기잡음(e-)','다크(e-/px/s)','비트','초점오차(px)','추적오차(px)','하늘(mag/arcsec²)','구름(%)','대상등급','이중성 간격(각초)','촬영 구분'];

export function createModuleC(state: AppState, root: HTMLElement, go: Navigate): ModuleController {
  let tab = 'plan', initialized = false, visible = false, lastTime = NaN, lastPaint = 0;
  const camera = defaultCamera();
  let shot: Capture | undefined;
  let example = false, count = camera.frames;
  let mask = { ...FULL };
  const ap = { ...CENTER, radius: 4 };
  const records: string[][] = [];
  const labId = newLabId();
  let drawChart = () => {};
  const ui = labLayout(root, change, click);
  const canvas = (id: string) => ui.find(`[data-image="${id}"]`) as HTMLCanvasElement;
  const isSetup = () => ['plan','gear','expose'].includes(tab);
  const corrections = () => [mask.bias && '바이어스', mask.dark && '다크', mask.flat && '플랫'].filter(Boolean).join(' · ') || '보정 안 함';

  /** 그래프를 자리의 크기에 맞춰 그리고, 크기가 바뀌면 다시 그릴 수 있게 둔다 */
  function chart(selector: string, svg: (width: number, height: number) => string) {
    drawChart = () => {
      const box = root.querySelector<HTMLElement>(selector);
      if (box?.clientWidth) box.innerHTML = svg(box.clientWidth, box.clientHeight);
    };
    drawChart();
  }

  function setup(): Exposure {
    const target = observingTarget(state);
    return {
      time: state.snapshot.time, place: state.location.name, scope: state.instrument.scope,
      target, camera, sky: skyConditions(state, target),
    };
  }

  /** 예시 촬영에 쓰는 설정. 지금 찍을 수 없는 하늘이면 연습용 밤하늘로 바꾼다 */
  function sampleSetup(): Exposure {
    const config = setup();
    return exposureModel(config).observable ? config : { ...config, camera: { ...camera, practiceSky: true } };
  }

  function shoot(sample: boolean) {
    const config = sample ? sampleSetup() : setup();
    if (!exposureModel(config).observable) return;
    shot = capture(config, sample ? 42 : crypto.getRandomValues(new Uint32Array(1))[0]);
    count = camera.frames;
    example = sample;
    Object.assign(ap, CENTER);
  }

  function mount() {
    const next = (id: string, label: string) => button(id, label, 'next');
    ui.stage.className = 'lab-stage photo ' + tab;
    if (tab === 'plan') {
      ui.heading('관측 시간 고르기', '지금부터 24시간 동안의 예상 고도예요. 가장 어두운 곳은 태양 고도가 −18° 아래인 밤이에요.', next('gear','장비 설정'));
      ui.stage.innerHTML = '<div class="altitude-chart"></div>';
      ui.panel.innerHTML = planControls(state, camera);
    } else if (tab === 'gear' || tab === 'expose') {
      const gear = tab === 'gear';
      ui.heading(gear ? '초점면에 카메라 놓기' : '노출과 신호 대 잡음비', '192 × 144 px 단색 센서로 찍어요. 분홍색은 포화된 화소예요.',
        gear ? next('expose','노출 설정') : button('capture','촬영하기','primary'));
      ui.stage.innerHTML = sensorPanel('preview','예상 원본 · 1장') + '<div class="model-details"></div>';
      ui.find('.sensor-image').insertAdjacentHTML('beforeend', '<div class="blocked" hidden></div>');
      ui.panel.innerHTML = gear ? gearControls(state, camera) : exposeControls(state, camera);
    } else {
      // 예시 촬영은 지금 설정을 미리 보여 주는 것이라, 촬영 장수 같은 설정이 바뀌면 다시 만든다.
      // 직접 찍은 사진은 기록이므로 그대로 두고, 바뀐 설정을 알린다.
      if (!shot || (example && changedSettings(shot.exposure, sampleSetup()).length)) shoot(true);
      const now = setup();
      const changed = example ? [] : changedSettings(shot!.exposure, now);
      const stale = changed.length ? section('바뀐 설정', `<p class="lab-warn">촬영한 뒤에 바꾼 설정은 이 사진에 들어 있지 않아요: ${changed.join(', ')}</p>`
        + (exposureModel(now).observable ? button('capture','지금 설정으로 다시 찍기','wide') : '')) : '';
      const { target, camera: c, scope, place, time } = shot!.exposure;
      const instant = new Date(time).toISOString().slice(0,16).replace('T',' ');
      const note = `${example ? '예시 촬영' : '촬영 기록'} · ${target.name} · ${c.seconds}초 × ${c.frames}장 · ${c.filter} · ${c.practiceSky ? '연습용 밤하늘' : place + ' ' + instant + ' UTC'}`;
      const shotInfo = section('촬영 당시 설정', rows([['광학계', DESIGNS[scope.design]], ['구경 / 초점거리', `${scope.aperture} / ${scope.focal} mm`],
        ['화소 스케일', fmt(shot!.model.scale,2) + '″/px'], ['게인', c.gain + ' e⁻/ADU']]) + button('expose','노출 설정으로 돌아가기','wide'));
      if (tab === 'calibrate') {
        ui.heading('원본과 보정 결과', note, next('stack', '스태킹'));
        ui.stage.innerHTML = sensorPanel('single','첫 번째 원본') + sensorPanel('result','보정 결과');
        ui.panel.innerHTML = stale + calibrationControls(mask) + shotInfo;
      } else if (tab === 'stack') {
        ui.heading('한 장과 평균 영상 비교', note, next('measure', '구경 측광'));
        ui.stage.innerHTML = sensorPanel('single','1장') + sensorPanel('result','평균 영상') + '<div class="model-details"></div>';
        ui.panel.innerHTML = stale + section('평균 스태킹', countInput()
          + (shot!.raw.length > 1 ? buttons(button('one','한 장'),button('all','전체 합성')) : '') + `<p>적용한 보정 · ${corrections()}</p>`)
          + section('신호와 잡음', '<p>잡음이 서로 독립인 같은 노출의 사진 N장을 평균하면 신호는 그대로이고 잡음은 √N으로 나눈 만큼 줄어요.</p><p class="hint">고정된 얼룩과 포화는 평균을 내도 사라지지 않아요.</p>') + shotInfo;
      } else {
        ui.heading('구경 측광', note, buttons(button('record','측정값 기록','primary'), button('csv','CSV 저장')));
        ui.stage.innerHTML = sensorPanel('result','평균 영상', true)
          + '<div class="model-details"><p class="measure-note"></p><p>흰 원은 별, 점선 고리는 배경이에요. 분홍색은 포화된 화소예요.</p></div>';
        ui.panel.innerHTML = stale + section('측광 영역', countInput() + range('radius','측광 반지름',ap.radius,1,18,1,' px')
          + buttons(button('center','대상 중심으로'),button('save','영상 PNG 저장'))
          + '<p class="hint">측광 위치를 바꿔도 촬영 원본은 그대로예요.</p>')
          + section('측정 결과', '<div class="measurement"></div>')
          + section('비교 기록', '<div class="records" aria-live="polite"></div>') + shotInfo;
        const view = canvas('result');
        view.onclick = (event) => {
          Object.assign(ap, sensorPosition(view, event));
          paintResult();
        };
        view.onkeydown = (event) => {
          if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) return;
          event.preventDefault();
          const dx = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft');
          const dy = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp');
          ap.x = Math.min(WIDTH-1, Math.max(0, ap.x+dx));
          ap.y = Math.min(HEIGHT-1, Math.max(0, ap.y+dy));
          paintResult();
        };
        showRecords();
      }
    }
    paint();
  }

  function countInput() {
    const n = shot!.raw.length;
    return n === 1 ? '<p>한 장만 촬영했어요. 여러 장을 찍으면 평균을 비교할 수 있어요.</p>'
      : range('count','합성 장수',count,1,n,1,' 장');
  }

  function paintPlan(e: Exposure) {
    const { sky, target } = e;
    const p = exposureModel(e);
    chart('.altitude-chart', (width, height) => altitudePlot(state,target,width,height));
    ui.find('.sky-report').innerHTML = rows([
      ['관측지', e.place], ['대기질량 근사', sky.targetAlt > 0 ? fmt(1 / Math.max(0.1, Math.sin(sky.targetAlt*Math.PI/180)),2) : '—'],
      ['달의 밝은 면', fmt(sky.moonLight*100,0) + '%'],
    ]) + (camera.practiceSky ? '<p>촬영에는 고도 60°, 달과 박명이 없는 밤을 적용해요. 그래프는 현재 하늘이에요.</p>'
      : p.observable ? `<p>${sky.sunAlt > -18 ? '박명으로 하늘이 밝아요.' : '지금 촬영할 수 있어요.'}</p>`
      : `<p class="lab-warn">${sky.targetAlt <= 0 ? '대상이 지평선 아래에 있어요.' : '아직 낮이에요.'} 시간을 바꾸거나 연습용 밤하늘을 선택하세요.</p>` + button('practice','연습용 밤하늘로 전환','wide'));
    // 대상이 태양이나 달이면 같은 고도를 두 번 적지 않는다
    const altitudes = new Map([[target.name, sky.targetAlt], ['태양', sky.sunAlt], ['달', sky.moonAlt]]);
    ui.stats.innerHTML = metrics([...[...altitudes].map(([name, alt]): [string, string] => [name + ' 고도', degree(alt)]),
      ['촬영 시 배경', p.observable ? fmt(p.skyRate) + ' e⁻/px/s' : '—']]);
  }

  function graph(s: Capture, stacking: boolean) {
    const c = stacking ? s.exposure.camera : camera;
    const frames = stacking ? count : c.frames;
    ui.find('.model-details').innerHTML = `<div><strong>예상 SNR ${amount(prediction(s, ap.radius).snr(c.seconds, frames))}</strong>
      <p>${stacking ? '합성 장수' : '노출 시간'}에 따른 신호 대 잡음비</p>
      <p>대상 중심 반지름 ${ap.radius} px · ${frames}장 · 포화와 주변 별 제외</p></div><div class="snr-chart"></div>`;
    chart('.snr-chart', (width, height) => snrPlot(s, ap.radius, stacking, frames, width, height));
  }

  function preview(e: Exposure) {
    const p = exposureModel(e);
    const gear = tab === 'gear';
    const c = e.camera;
    const note = ui.find('.lab-notice');
    const details = ui.find('.model-details');
    const blocked = ui.find('.blocked');
    blocked.hidden = p.observable;
    if (!gear) ui.find('.capture-feedback').replaceChildren();
    root.querySelectorAll<HTMLButtonElement>('[data-action="capture"]').forEach((el) => el.disabled = !p.observable);
    if (!p.observable) {
      blocked.innerHTML = `<strong>${e.sky.targetAlt <= 0 ? '대상이 지평선 아래에 있어요.' : '태양이 지평선 위에 있어요.'}</strong>`
        + buttons(button('plan','관측 계획으로'),button('practice','연습용 밤하늘로 전환'));
      note.textContent = '';
      ui.find('.probe').textContent = '';
      details.innerHTML = '';
      ui.stats.innerHTML = metrics([['대상', e.target.name],['대상 고도',degree(e.sky.targetAlt)],['태양 고도',degree(e.sky.sunAlt)]]);
      return;
    }
    const previewShot = capture({ ...e, camera: { ...c, frames: 1 } }, 11);
    const raw = stack(previewShot,1,RAW);
    showFrame(canvas('preview'),previewShot,raw);
    const sat = raw.saturated.some((v) => v);
    note.textContent = `${e.target.name} · ${c.practiceSky ? '연습용 밤하늘' : e.place + ' 고도 ' + degree(e.sky.targetAlt)} · ${c.seconds}초`;
    if (sat) note.insertAdjacentHTML('beforeend', ' · <b>포화 있음</b>');
    if (gear) {
      const sampling = p.fwhm < 2 ? '과소 표본화' : p.fwhm > 4 ? '조밀한 표본화' : '적정 표본화';
      details.innerHTML = `<div><strong>${sampling}</strong><p>초점이 맞은 별의 반치폭이 ${fmt(p.fwhm,2)}화소예요.</p></div>`;
      ui.stats.innerHTML = metrics([['화소 스케일', fmt(p.scale,2)+'″/px'], ['가로 시야',fmt(WIDTH*p.scale/60,2)+'′'],
        ['회절과 시상',fmt(p.fwhm,2)+' px'],['포화값',p.maxADU+' ADU']]);
    } else {
      const suggested = suggestedExposure(previewShot);
      if (sat && suggested !== null && suggested < c.seconds) {
        ui.find('.capture-feedback').innerHTML = button('time'+suggested, '노출을 '+suggested+'초로 줄이기', 'wide');
      } else if (sat) {
        ui.find('.capture-feedback').innerHTML = '<p class="lab-warn">포화 위치를 확인하세요. 구경이나 노출 시간을 줄이면 포화가 줄어요.</p>';
      }
      graph(previewShot, false);
      ui.stats.innerHTML = metrics([['총 노출',fmt(c.seconds*c.frames, c.seconds < 1 ? 5 : 0)+'초'], ['중심 대상 · 1초',amount(p.targetRate*(e.target.separation ? 2 : 1),0)+' e⁻'],
        ['배경 · 한 장',fmt(p.skyRate*c.seconds)+' e⁻/px'], ['최대 화소값',Math.max(...previewShot.raw[0])+' ADU']]);
    }
  }

  function paintResult() {
    const s = shot!;
    const cal = tab === 'calibrate';
    const result = stack(s, cal ? 1 : count, mask);
    const m = measure(s, result, ap);
    const sat = result.saturated.reduce((sum,v) => sum+v,0);
    showFrame(canvas('result'), s, result, tab === 'measure' ? ap : undefined);
    if (tab === 'measure') {
      ui.find('.measurement').innerHTML = rows([
        ['화소 중심', `${ap.x}, ${ap.y}`], ['측광 원', m.pixels+' px'],['배경 평균',fmt(m.background,2)+' ADU'],
        ['배경 표준편차',fmt(m.skyStd,2)+' ADU'],['기기등급',amount(m.magnitude,3)],['등급 오차',fmt(m.error,3)],['적용한 보정',corrections()],
      ]) + `<p class="hint">기기등급은 측광 원에 담긴 초당 전자 수로 계산해요. ${s.exposure.target.body ? '원반 일부의 값은 천체 전체의 등급과 달라요.' : '같은 장비와 조건에서 상대적인 밝기를 비교하세요.'}</p>`;
      ui.find('.measure-note').classList.toggle('lab-warn', !!m.warning);
      ui.find('.measure-note').textContent = m.warning || (m.snr! < 5 ? '신호가 약해서 등급 오차 추정이 부정확할 수 있어요.' : '흰 원 안의 신호에서 배경을 뺀 결과예요.');
      (ui.find('[data-action="record"]') as HTMLButtonElement).disabled = !!m.warning;
      ui.stats.innerHTML = metrics([['평균 신호',amount(m.signal)+' e⁻'],['측정 SNR',amount(m.snr,2)],['기기등급',amount(m.magnitude,3)], ['등급 오차',fmt(m.error,3)]]);
      return;
    }
    const first = stack(s,1,cal ? RAW : mask);
    showFrame(canvas('single'),s,first);
    const before = measure(s,first,ap);
    if (cal) {
      ui.stats.innerHTML = metrics([['원본 배경',fmt(before.background)+' ADU'],['보정 후 배경',fmt(m.background)+' ADU'],
        ['중심 신호',amount(m.signal)+' e⁻'],['포화 화소',sat+' px']]);
    } else {
      graph(s,true);
      ui.stats.innerHTML = metrics([['합성 장수', count+'장'], ['이론적 향상',fmt(Math.sqrt(count),2)+'×'], ['1장 측정 SNR',amount(before.snr)],
        [sat && !m.snr ? '측정 불가' : '합성 측정 SNR',sat && !m.snr ? '포화 확인' : amount(m.snr)]]);
    }
  }

  function paint() {
    lastTime = state.snapshot.time;
    lastPaint = performance.now();
    if (tab === 'plan') paintPlan(setup());
    else if (isSetup()) preview(setup());
    else paintResult();
  }

  function change(key: string, v: string) {
    if (key === 'count') count = +v;
    else if (key === 'radius') ap.radius = +v;
    else if (key === 'bias' || key === 'dark' || key === 'flat')
      mask[key] = (ui.find(`[data-key="${key}"]`) as HTMLInputElement).checked;
    else {
      updateInstrument(state,key,v);
      changeCamera(camera,key,v);
    }
    if (key === 'target' || key === 'seconds') mount();
    else paint();
  }

  function showRecords() {
    (ui.find('[data-action="csv"]') as HTMLButtonElement).disabled = !records.length;
    ui.find('[data-action="csv"]').textContent = records.length ? `CSV 저장 (${records.length})` : 'CSV 저장';
    ui.find('.records').innerHTML = records.length === 0 ? '<p class="hint">측정값을 기록하면 노출별로 비교할 수 있어요.</p>'
      : `<table><thead><tr><th>대상과 노출</th><th>반지름</th><th>기기등급</th><th>SNR</th></tr></thead><tbody>${records.slice(-5).reverse().map((r) =>
        `<tr><td>${r[0]} <span>${r[1]}초 × ${r[2]}장</span></td><td>${r[3]} px</td><td>${amount(+r[6],3)}</td><td>${amount(+r[5])}</td></tr>`).join('')}</tbody></table>
        ${records.length > 5 ? `<p class="hint">기록 ${records.length}개 가운데 최근 5개예요.</p>` : ''}`;
  }

  function click(action: string) {
    if (tabs.some((t) => t.id === action)) return go('C',action);
    if (action === 'practice') camera.practiceSky = true;
    else if (action.startsWith('time')) camera.seconds = +action.slice(4);
    else if (action === 'focus') camera.focus = camera.trail = 0;
    else if (action === 'capture') {
      if (!exposureModel(setup()).observable) return paint();
      shoot(false);
      if (isSetup()) return go('C','calibrate');
      // 결과 화면에서 다시 찍으면 보던 탭에 머문다
    } else if (action === 'raw' || action === 'full') mask = { ...(action === 'raw' ? RAW : FULL) };
    else if (action === 'one' || action === 'all') count = action === 'one' ? 1 : shot!.raw.length;
    else if (action === 'center') {
      Object.assign(ap,CENTER);
      return paintResult();
    } else if (action === 'record') {
      const s = shot!;
      const { target, scope, camera: c, time } = s.exposure;
      const m = measure(s,stack(s,count,mask),ap);
      if (!m.warning) records.push([target.name,c.seconds,count,ap.radius,fmt(m.signal,3),fmt(m.snr,3),fmt(m.magnitude,4),
        fmt(m.error,4),c.filter,scope.aperture,scope.focal,ap.x,ap.y,corrections(),new Date(time).toISOString(),s.seed,
        c.practiceSky ? '연습용 밤하늘' : s.exposure.place,DESIGNS[scope.design],scope.seeing,c.pixel,c.qe,c.gain,c.readNoise,c.dark,c.bits,
        c.focus,c.trail,c.sky,c.clouds,target.mag,target.separation,example ? '예시 촬영' : '촬영 기록'].map(String));
      // [수업 모드] 최근 측정 세 개를 알린다. 수업 모드가 아니면 아무 일도 하지 않는다
      reportLab({ recordId: labId, lab: 'photometry', title: '구경 측광', status: 'in-progress', stage: `측정값 ${records.length}개 기록`,
        prediction: '', reason: '', match: null, revision: '',
        actual: records.slice(-3).reverse().map((r) => `${r[0]} · ${r[1]}초 × ${r[2]}장 · SNR ${fmt(Number(r[5]))}`).join(' / ') });
      return showRecords();
    } else if (action === 'csv' || action === 'save') {
      const a = document.createElement('a');
      a.download = action === 'csv' ? 'photometry.csv' : 'observation.png';
      if (action === 'save') a.href = canvas('result').toDataURL('image/png');
      else {
        const data = [headings,...records].map((r) => r.map((v) => `"${v.replaceAll('"','""')}"`).join(',')).join('\r\n');
        a.href = URL.createObjectURL(new Blob(['\uFEFF',data],{ type: 'text/csv;charset=utf-8' }));
      }
      a.click();
      if (action === 'csv') setTimeout(() => URL.revokeObjectURL(a.href),1000);
      return;
    }
    mount();
  }

  return {
    tabs, currentTab: () => tab,
    setTab(id) {
      if (tabs.some((t) => t.id === id)) tab = id;
      if (visible) mount();
    },
    show() {
      visible = true;
      if (!state.instrument.practice && !state.selection) state.instrument.practice = 'field';
      if (!initialized && state.instrument.practice && !exposureModel(setup()).observable) camera.practiceSky = true;
      initialized = true;
      mount();
    },
    hide() { visible = false; },
    resize() { if (visible) drawChart(); },
    // 찍은 뒤의 보정, 스태킹, 측정은 관측 시각과 관계가 없다
    usesClock: isSetup,
    render() {
      if (isSetup() && state.snapshot.time !== lastTime && performance.now()-lastPaint > 200) paint();
    },
  };
}
