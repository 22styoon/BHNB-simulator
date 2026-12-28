// 모듈 B · 망원경 광학
import { notify, type AppState } from '../state';
import { STARS } from '../engine/catalog';
import { DOUBLE_BY_ID } from '../engine/doubles';
import { BODIES } from '../engine/ephemeris';
import { DESIGNS, ELEMENTS, OBJECTIVES, defaultTelescope, optics, type ElementType, type Objective, type Telescope } from '../engine/optics';
import { PLEIADES_HIP, observingTarget, skyConditions, type Target } from '../engine/observation';
import { seeingMotion } from '../engine/psf';
import { drawEyepiece, drawProfile, profileHeight, type EyepieceReport } from '../views/eyepiece';
import { assemblyDiagram, benchDiagram, OBJECT_HEIGHT, type FigureSize } from '../views/optical-diagrams';
import { newLabId, reportLab } from '../education/lab-report';
import { createLogEntry, escapeHtml, logCsv, logTable, missionLogEntry, splitState, type LogEntry } from './b-log';
import {
  MISSIONS, MISSION_BY_ID, advanceMission, canPredict, choiceLabel, currentStep, reasonLabel, revisionText, setPrediction, setRevision, startMission,
  type MissionDef, type MissionId, type MissionInitial, type MissionProgress, type MissionResult,
} from './b-missions';
import {
  applyEyepiece, applyScopePreset, button, buttons, equipmentAction, equipmentControls, equipmentOn, eyepieceNote, kitMagnification,
  labLayout, metrics, range, rows, section, seeingControl, select, targetControl, updateInstrument,
} from './lab-ui';
import { createTelescopeLab, type TelescopeLab } from '../telescope3d';
import type { ModuleController, Navigate } from './types';

export const EYEPIECE_TAB = 'eyepiece';
const BUILD_TAB = 'build';
const tabs = [
  { id: 'bench', label: '광학대' },
  { id: 'assembly', label: '빛의 경로' },
  { id: BUILD_TAB, label: '망원경 조립' },
  { id: EYEPIECE_TAB, label: '접안 시야' },
];
const principles = {
  kepler: '볼록 대물렌즈가 만든 실상을 볼록 접안렌즈로 확대해요. 두 렌즈 사이에서 빛이 교차해요.',
  galileo: '빛이 초점에 모이기 전에 오목 접안렌즈가 빛을 평행하게 만들어요. 사출동공은 경통 안에 생기는 허상이에요.',
  newton: '오목 주경이 모은 빛을 평면 부경이 옆으로 꺾어요. 경통 옆의 접안렌즈로 관찰해요.',
  cassegrain: '볼록 부경이 빛을 다시 주경 쪽으로 보내요. 빛은 주경 가운데 구멍을 지나 뒤에서 초점을 맺어요.',
};

// 비교 보기: 한 항목만 다른 값으로 바꾼 두 번째 망원경
type CompareItem = 'none' | 'aperture' | 'seeing' | 'objective' | 'design';
const COMPARE_ITEMS: Record<CompareItem, string> = { none: '끄기', aperture: '구경', seeing: '시상', objective: '대물렌즈', design: '광학계' };
const isRefractor = (s: Telescope) => s.design === 'kepler' || s.design === 'galileo';
function compareOptions(item: CompareItem): Record<string, string> {
  if (item === 'aperture') return Object.fromEntries([60, 80, 100, 150, 200, 250, 300].map((d) => [String(d), d + ' mm']));
  if (item === 'seeing') return Object.fromEntries([0, 0.5, 1, 1.5, 2, 3, 4, 5].map((v) => [String(v), v + '″']));
  if (item === 'objective') return OBJECTIVES;
  if (item === 'design') return DESIGNS;
  return {};
}
function defaultCompareValue(item: CompareItem, s: Telescope): string {
  if (item === 'aperture') return s.aperture <= 100 ? '200' : '60';
  if (item === 'seeing') return s.seeing >= 2 ? '0.5' : '4';
  if (item === 'objective') return (s.objective ?? 'achromat') === 'singlet' ? 'apo' : 'singlet';
  if (item === 'design') return isRefractor(s) ? 'newton' : 'kepler';
  return '';
}
const describeScope = (s: Telescope, item: CompareItem) =>
  item === 'aperture' ? `구경 ${s.aperture} mm` : item === 'seeing' ? `시상 ${s.seeing}″`
  : item === 'objective' ? OBJECTIVES[s.objective ?? 'achromat'] : DESIGNS[s.design];

const minus = (s: string) => s.replace('-', '−');
const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

interface SavedSetup { scope: Telescope; practice: AppState['instrument']['practice']; selection: AppState['selection']; separation: number; focusOffset: number }

export function createModuleB(state: AppState, root: HTMLElement, go: Navigate): ModuleController {
  let tab = 'bench';
  let element: ElementType = 'convexLens';
  let distance = 30, focal = 12;
  let lastTime = NaN, lastPaint = 0, visible = false;
  /** 접안렌즈 위치(mm). +는 정초점에서 눈 쪽으로 뺌, −는 대물렌즈 쪽으로 넣음. 조립 그림과 접안 시야가 같이 쓴다 */
  let focusOffset = 0;
  let showChromatic = false;
  // 대기 흔들림 애니메이션(약 20 fps, 접안 시야 탭이 보일 때만)
  let motionOn = !reducedMotion, motionT = 0, lastMotion = 0, motionCost = 0;
  let manualOpen = false;
  let compare: { item: CompareItem; value: string } = { item: 'none', value: '' };
  let target: Target | null = null;
  let report: EyepieceReport | null = null;
  const log: LogEntry[] = [];
  // 관측 과제(메모리에만 둔다)
  let missionPick: MissionId = 'b1';
  let progress: MissionProgress | null = null;
  let missionEntry: LogEntry | null = null;
  let missionRecordId = '';
  let saved: SavedSetup | null = null;
  let draftChoice = '', draftReason = '', draftRevision = '';
  let missionOpen = true;
  const finished = new Set<MissionId>();
  let paramsApplied = false;

  const i = state.instrument;
  const ui = labLayout(root, change, click);
  let pxPerCm = 1; // 광학대 그림에서 1 cm의 화면 폭
  let drag: { pointer: number; startX: number; startCm: number } | null = null;
  ui.stage.onpointerdown = (event) => {
    if (tab !== 'bench' || !(event.target as Element).closest('.object-handle')) return;
    ui.stage.setPointerCapture(event.pointerId);
    drag = { pointer: event.pointerId, startX: event.clientX, startCm: distance };
  };
  ui.stage.onpointermove = (event) => {
    if (!drag || drag.pointer !== event.pointerId) return;
    const next = Math.round(drag.startCm - (event.clientX - drag.startX) / pxPerCm);
    distance = Math.max(3, Math.min(50, next));
    const slider = ui.find('[data-key="distance"]') as HTMLInputElement;
    slider.value = String(distance);
    slider.closest('label')!.querySelector('output')!.textContent = distance + ' cm';
    paint();
  };
  ui.stage.onlostpointercapture = () => { drag = null; };
  // <details>의 toggle은 버블링되지 않으므로 캡처 단계에서 받는다. 다시 그려도 열림 상태를 유지한다.
  root.addEventListener('toggle', (event) => {
    const el = event.target as HTMLDetailsElement;
    if (el.classList?.contains('manual')) manualOpen = el.open;
    if (el.classList?.contains('mission-card')) missionOpen = el.open;
  }, true);

  const compareOn = () => compare.item !== 'none' && !(compare.item === 'objective' && !isRefractor(i.scope));
  function altScope(s: Telescope): Telescope {
    const v = compare.value;
    if (compare.item === 'aperture') return { ...s, aperture: +v };
    if (compare.item === 'seeing') return { ...s, seeing: +v };
    if (compare.item === 'objective') return { ...s, objective: v as Objective };
    if (compare.item === 'design') return { ...s, design: v as Telescope['design'] };
    return s;
  }

  const focusControl = (label: string) => range('focusOffset', label, focusOffset, -5, 5, 0.1, ' mm')
    + '<p class="range-ends"><span>− 안으로 넣기</span><span>+ 바깥으로 빼기</span></p>'
    + buttons(button('refocus', '초점 맞추기'));
  const quickButtons = () => buttons(button('small', '구경 60 mm'), button('large', '200 mm'), button('reset', '초기화'));

  // ── 망원경 조립(3D): 자기 화면이 따로 있다. 처음 열 때 만든다 ──
  const buildPage = document.createElement('div');
  buildPage.className = 'd-page';
  buildPage.id = 'b-build';
  buildPage.hidden = true;
  root.append(buildPage);
  let build: TelescopeLab | null = null;
  const buildRecordId = newLabId();
  function showPage() {
    const on = visible && tab === BUILD_TAB;
    buildPage.hidden = tab !== BUILD_TAB;
    for (const el of [ui.find('.lab-main'), ui.panel]) el.hidden = tab === BUILD_TAB;
    if (on) {
      build ??= createTelescopeLab(buildPage, (p) => reportLab({
        recordId: buildRecordId, lab: 'telescope', title: '망원경 조립', status: p.done ? 'completed' : 'in-progress',
        stage: `부품 ${p.placed}/${p.total} · ${p.guided ? '차례대로' : '스스로'}`, prediction: '', reason: '', match: null, revision: '',
        actual: p.guided ? '' : `순서가 어긋난 횟수 ${p.mistakes}번`,
      }));
      build.show();
    } else build?.hide();
  }

  function mount() {
    showPage();
    if (tab === BUILD_TAB) return;
    const bench = tab === 'bench';
    const eye = tab === EYEPIECE_TAB;
    const s = i.scope;
    if (compare.item === 'objective' && !isRefractor(s)) compare = { item: 'none', value: '' };
    ui.stage.className = 'lab-stage ' + (eye ? 'ocular' + (compareOn() ? ' compare' : '') : 'optical ' + tab);
    ui.stage.innerHTML = !eye ? '<div class="sheet"></div><div class="optic-notes"></div>' : compareOn()
      ? `<figure><div class="ocular-field"><canvas data-view="main" width="640" height="640" aria-label="지금 장비의 접안 시야"></canvas></div><figcaption data-caption="main"></figcaption></figure>
        <figure><div class="ocular-field"><canvas data-view="alt" width="640" height="640" aria-label="비교할 장비의 접안 시야"></canvas></div><figcaption data-caption="alt"></figcaption></figure>`
      : `<div class="ocular-field"><canvas data-view="main" width="900" height="900" aria-label="원형 접안 시야"></canvas></div>
        <div class="ocular-detail"><strong></strong><p class="ocular-info"></p><canvas width="460" height="360" aria-label="중심부 확대와 밝기 분포"></canvas>
        <p class="profile-scale"></p><div class="ocular-read"><dl class="readouts ocular-facts"></dl><p class="synthetic-note" hidden></p></div></div>`;
    if (bench) {
      ui.heading('물체와 상의 위치', `물체 높이는 ${OBJECT_HEIGHT} cm예요. 가로와 세로는 서로 다른 축척으로 그렸어요.`, button('assembly', '빛의 경로', 'next'));
      ui.panel.innerHTML = section('렌즈와 거울', select('element', '광학 소자', element, ELEMENTS)
        + range('distance', '물체 거리', distance, 3, 50, 1, ' cm')
        + range('benchFocal', '초점거리의 크기', focal, 5, 25, 1, ' cm')
        + buttons(button('inside', '초점 안쪽'), button('focus', '초점 위'), button('outside', '초점의 2배')))
        + section('상이 맺히는 원리', '<div class="lab-results"></div>')
        + section('탐구 질문', '<p>물체를 초점 가까이 옮기면 상의 크기와 방향이 어떻게 변하나요?</p>');
    } else {
      const gear = section('망원경', `<div class="equipment">${equipmentControls(s, manualOpen, quickButtons())}</div>`);
      if (eye) {
        ui.heading('접안 시야', '실제 각도에 맞춘 시야예요. 별은 알아보기 쉽게 키웠어요.',
          buttons(button('record', '관측 기록'), button('camera', '촬영 계획', 'next')));
        const compareControls = select('compareItem', '비교 보기', compare.item,
          Object.fromEntries(Object.entries(COMPARE_ITEMS).filter(([id]) => id !== 'objective' || isRefractor(s))))
          + (compareOn() ? select('compareValue', '비교할 값', compare.value, compareOptions(compare.item)) : '');
        ui.panel.innerHTML = `<section class="mission"><details class="mission-card"${missionOpen ? ' open' : ''}>
            <summary><h3>관측 과제</h3><span class="mission-status"></span></summary><div class="mission-body"></div></details></section>`
          + section('관측 대상', targetControl(state) + '<p class="hint target-info"></p>')
          + gear
          + section('하늘과 보기', seeingControl(s)
            + `<label class="lab-check"><input type="checkbox" data-key="motion"${motionOn ? ' checked' : ''}>대기 흔들림 보기</label>`
            + compareControls + focusControl('초점 조절'))
          + section('광학 성능', '<div class="lab-results"></div>')
          + section('관측 기록', '<div class="b-log-view" aria-live="polite"></div>' + buttons(button('logcsv', 'CSV 저장')));
        renderMission();
        renderLog();
      } else {
        ui.heading('빛의 경로', '길이와 지름은 서로 다른 축척으로 그렸어요.', button('build', '망원경 조립', 'next'));
        ui.panel.innerHTML = section('초점 조절', focusControl('접안렌즈 위치')
            + `<label class="lab-check"><input type="checkbox" data-key="chromatic"${showChromatic ? ' checked' : ''}>색수차 확대 보기</label>`
            + '<p class="hint focus-note"></p>')
          + gear
          + section('광학계 원리', '<p class="principle"></p>')
          + section('광학 성능', '<div class="lab-results"></div>');
      }
    }
    paint();
  }

  /** 장비 버튼의 켜짐 표시와 접안렌즈 배율만 고친다(슬라이더를 끄는 중에 창을 다시 만들지 않도록) */
  function syncEquipment() {
    const s = i.scope;
    root.querySelectorAll<HTMLButtonElement>('.equipment [data-action]').forEach((b) => {
      const on = equipmentOn(s, b.dataset.action!);
      b.classList.toggle('on', on);
      if (b.classList.contains('chip')) b.setAttribute('aria-pressed', String(on));
    });
    root.querySelectorAll<HTMLElement>('.equipment [data-mag]').forEach((el) => { el.textContent = kitMagnification(s, +el.dataset.mag!); });
    ui.find('.kit-note').textContent = eyepieceNote(s);
  }

  /** 그림을 놓일 자리의 크기에 맞춰 그린다. 아래 글(notes)이 늘거나 줄어 자리가 바뀌면 한 번 더 그린다 */
  function drawFigure<T extends { svg: string; notes: string }>(draw: (size: FigureSize) => T): T {
    const sheet = ui.find('.lab-stage > .sheet'), notes = ui.find('.optic-notes');
    for (let again = false; ; again = true) {
      const width = sheet.clientWidth || 920, height = sheet.clientHeight || 520;
      const figure = draw({ width, height });
      sheet.innerHTML = figure.svg;
      notes.innerHTML = figure.notes;
      if (again || (sheet.clientWidth || 920) === width && (sheet.clientHeight || 520) === height) return figure;
    }
  }

  function paint() {
    lastTime = state.snapshot.time;
    lastPaint = performance.now();
    const results = ui.find('.lab-results');
    if (tab === 'bench') {
      const { result: b, pxPerCm: scale } = drawFigure((size) => benchDiagram(element, distance, focal, size));
      const m = b.magnification;
      pxPerCm = scale;
      ui.stats.innerHTML = metrics([
        ['초점거리', minus(b.f + ' cm')], ['상 거리', b.distance === null ? '∞' : minus(b.distance.toFixed(1) + ' cm')],
        ['가로 배율', m === null ? '—' : minus(m.toFixed(2) + '×')], ['상의 종류', m === null ? '평행광' : m > 0 ? '정립 허상' : '도립 실상'],
      ]);
      results.innerHTML = rows([['상 높이', m === null ? '—' : (OBJECT_HEIGHT*Math.abs(m)).toFixed(1) + ' cm'],
        ['스크린에 맺힘', m !== null && m < 0 ? '가능' : '불가능']])
        + `<p>${m === null ? '광선이 평행하게 나가 유한한 거리에 상이 맺히지 않아요.' : m > 0
          ? '퍼져 나가는 광선을 거꾸로 연장한 곳에서 물체와 같은 방향의 상이 보여요.'
          : '빛이 실제로 모여 물체의 위아래가 뒤집힌 상이 생겨요.'}</p><p class="hint">1/f = 1/물체 거리 + 1/상 거리</p>`;
      return;
    }
    const s = i.scope;
    const o = optics(s);
    syncEquipment();
    const warnings = [
      o.magnification > 2 * s.aperture ? '구경의 두 배를 넘는 빈 배율이에요.' : '',
      o.pupil > 7 ? '사출동공이 7 mm보다 커서 빛의 일부가 눈에 들어오지 않아요.' : '',
      o.pupil < 0.5 ? '사출동공이 작아 넓은 천체가 어둡게 보여요.' : '',
    ].filter(Boolean);
    results.innerHTML = rows([
      ...(o.barlow > 1 ? [['유효 초점거리', `${s.focal} × ${o.barlow} = ${o.focalEff} mm`] as [string, string]] : []),
      ['초점비', 'f/' + o.ratio.toFixed(1)], ['집광력 · 눈 대비', o.lightGain.toFixed(0) + '배'],
      ['한계등급 추정', o.limit.toFixed(1) + ' 등급'], ['회절 한계 · 550 nm', o.rayleigh.toFixed(2) + '″'],
      ['도스 한계 · 116″/D', o.dawes.toFixed(2) + '″'],
      ['시상 포함 분리 기준', '약 ' + o.resolution.toFixed(2) + '″'],
      ...(o.objective ? [['색수차 흐림 · 청·적', o.chromaticBlur.toFixed(1) + '″'] as [string, string]] : []),
    ]) + (warnings.length ? `<p class="lab-warn">${warnings.join(' ')}</p>` : '')
      + '<p class="hint">배율 = F ÷ |f| · 실시야 ≈ 겉보기 시야 ÷ 배율</p>';
    ui.stats.innerHTML = metrics([['배율', o.magnification.toFixed(1)+'×'], ['실시야', o.field.toFixed(2)+'°'],
      ['사출동공', o.pupil.toFixed(2)+' mm'], ['별의 폭 · FWHM', o.blur.toFixed(2)+'″']]);
    if (tab === 'assembly') {
      drawFigure((size) => assemblyDiagram(s, { focusOffsetMm: focusOffset, showChromatic, size }));
      ui.find('.principle').textContent = principles[s.design];
      ui.find('.focus-note').textContent = focusOffset === 0 ? '초점이 어긋나면 접안 시야의 별도 흐려져요.'
        : `접안렌즈를 ${focusOffset > 0 ? '바깥으로' : '안으로'} ${Math.abs(focusOffset).toFixed(1)} mm 옮겼어요. 접안 시야에서도 별이 흐려져요.`;
      return;
    }
    target = observingTarget(state);
    const { targetAlt, sunAlt } = skyConditions(state, target);
    ui.find('.target-info').textContent = `${state.location.name} · 고도 ${minus(targetAlt.toFixed(1))}° · ${targetAlt < 0 ? '지평선 아래' : sunAlt > 0 ? '낮 하늘' : '지평선 위'} · 대기 밝기 제외`;
    drawFields();
    if (compareOn()) paintCompare(s, target);
    else paintDetail(s, o, target);
    checkMission(s, o, target);
  }

  const viewOptions = (scope: Telescope, seed: number) => ({
    timeMs: state.snapshot.time, focusOffsetMm: focusOffset, labels: true,
    motion: motionOn && scope.seeing > 0 ? seeingMotion(scope.seeing, scope.aperture, motionT, seed) : null,
  });

  /** 원형 시야만 다시 그린다(대기 흔들림 애니메이션은 이것만 부른다) */
  function drawFields() {
    if (!target) return;
    const start = performance.now();
    const main = ui.stage.querySelector<HTMLCanvasElement>('canvas[data-view="main"]');
    if (main) report = drawEyepiece(main, i.scope, target, viewOptions(i.scope, 1));
    const alt = ui.stage.querySelector<HTMLCanvasElement>('canvas[data-view="alt"]');
    if (alt) {
      const s2 = altScope(i.scope);
      drawEyepiece(alt, s2, target, viewOptions(s2, 2));
    }
    lastMotion = start;
    motionCost = performance.now() - start;
  }

  function splitWord(t: Target, scope: Telescope) {
    const pair = splitState(t, optics(scope));
    return pair ? (pair.split ? '두 별을 분리할 수 있음' : '두 별을 구별하기 어려움') : '';
  }

  function paintCompare(s: Telescope, t: Target) {
    const s2 = altScope(s);
    const caption = (scope: Telescope, label: string) => {
      const o = optics(scope);
      const facts = [`분리 기준 ${o.resolution.toFixed(2)}″`, `한계 ${o.limit.toFixed(1)}등급`];
      if (o.objective && o.chromaticBlur > 0.05) facts.push(`색수차 ${o.chromaticBlur.toFixed(1)}″`);
      const split = splitWord(t, scope);
      return `<b>${label} · ${describeScope(scope, compare.item)}</b><span>${facts.join(' · ')}</span>${split ? `<span>${split}</span>` : ''}`;
    };
    ui.find('[data-caption="main"]').innerHTML = caption(s, '지금 장비');
    ui.find('[data-caption="alt"]').innerHTML = caption(s2, '비교');
  }

  function paintDetail(s: Telescope, o: ReturnType<typeof optics>, t: Target) {
    const profile = ui.find('.ocular-detail canvas') as HTMLCanvasElement;
    profile.hidden = !!t.body;
    if (!t.body && profile.clientWidth) {
      const width = profile.clientWidth, dpr = Math.min(2, devicePixelRatio || 1);
      profile.width = Math.round(width * dpr);
      profile.height = Math.round(profileHeight(width) * dpr);
    }
    const pair = splitState(t, o);
    const summary = t.body ? `시지름 ${t.diameter.toFixed(1)}″ · 밝은 면 ${(t.illuminated * 100).toFixed(0)}%`
      : t.mag > o.limit ? '예상 한계등급보다 희미함'
      : pair ? (pair.split ? '두 별을 분리할 수 있음' : '두 별을 구별하기 어려움')
      : `밝기 ${t.mag.toFixed(2)} 등급`;
    ui.find('.ocular-detail strong').textContent = t.name;
    ui.find('.profile-scale').textContent = t.body ? '실제 시지름·방향, 표면 무늬는 단순화한 모형'
      : `가운데 ${+drawProfile(profile, s, t, { timeMs: state.snapshot.time, focusOffsetMm: focusOffset, motion: null }).toFixed(1)}″ 폭을 확대했어요. 그래프는 사진 속 가는 선을 따라 잰 밝기예요(이론값).`;
    ui.find('.ocular-info').textContent = summary;
    const facts: [string, string][] = [['상의 방향', o.galileo ? '정립' : '도립']];
    if (pair && !t.body && t.mag <= o.limit) facts.unshift(['가장 가까운 두 별', `${pair.sep.toFixed(1)}″`]);
    if (report) {
      facts.push(['그린 별', `${report.starsDrawn}개`]);
      // 연습용 시야는 모든 별이 가상의 별이다 (위의 안내 글)
      if (report.syntheticDrawn > 0 && !t.practice) facts.push(['그중 모의 배경별', `${report.syntheticDrawn}개`]);
      if (report.moons?.length) facts.push(['갈릴레이 위성', report.moons.map((m) => m.ko + (m.behind ? '(목성 뒤)'
        : m.eclipsed ? '(그림자 속)' : !m.inField ? '(시야 밖)' : m.transit ? '(목성 앞)' : '')).join(', ')]);
      if (report.ringTiltDeg !== undefined) {
        const tilt = report.ringTiltDeg;
        facts.push(['고리 기울기', `${Math.abs(tilt).toFixed(1)}° · ${tilt >= 0 ? '남쪽 면' : '북쪽 면'}이 보임`]);
      }
      if (report.defocusArcsec > 0.05) facts.push(['초점 흐림', report.defocusArcsec.toFixed(1) + '″']);
      if (report.chromaticArcsec > 0.05) facts.push(['색수차 흐림', report.chromaticArcsec.toFixed(1) + '″']);
    }
    ui.find('.ocular-facts').innerHTML = facts.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
    const note = ui.find('.synthetic-note');
    note.hidden = !report?.syntheticDrawn;
    note.textContent = t.practice ? '연습용 시야의 별은 모두 가상의 별이에요.'
      : '모의 배경별은 별 목록(약 5.8등급)보다 어두운 별을 은하 위도별 별 개수 모형으로 채운 가상의 별이에요. 실제 위치가 아니에요.';
  }

  // ── 관측 과제 ──
  function checkMission(s: Telescope, o: ReturnType<typeof optics>, t: Target) {
    const p = progress;
    if (!p?.prediction || p.result) return;
    const def = MISSION_BY_ID.get(p.id)!;
    if (!advanceMission(def, p, { scope: s, optics: o, target: t, timeMs: state.snapshot.time, log })) return;
    const result: MissionResult | null = p.result as MissionResult | null; // advanceMission이 채운다
    if (result && !missionEntry) {
      missionEntry = missionLogEntry({
        ...logInput(t), mission: `${def.id} ${def.title}`, prediction: choiceLabel(def, p.prediction.choice),
        reason: reasonLabel(def, p.prediction.reason), result: result.actual, match: result.matchesPrediction,
      });
      log.push(missionEntry);
      renderLog();
    }
    renderMission();
  }

  const choiceText = (list: { id: string; label: string }[], id: string) => list.find((c) => c.id === id)?.label ?? '';

  function missionHtml(): string {
    if (!progress) {
      const def = MISSION_BY_ID.get(missionPick)!;
      return select('mission', '과제', missionPick, Object.fromEntries(MISSIONS.map((m) =>
        [m.id, `${m.id.toUpperCase()} ${m.title}${finished.has(m.id) ? ' (완료)' : ''}`])))
        + `<p class="mission-goal">${def.goal}</p><p class="hint">쓸 조작: ${def.allowed.join(' · ')}</p>`
        + buttons(button('mission-start', '과제 시작', 'primary'));
    }
    const def = MISSION_BY_ID.get(progress.id)!;
    let html = `<p class="mission-title"><b>${def.id.toUpperCase()} ${def.title}</b></p><p class="mission-goal">${def.goal}</p>`;
    if (!progress.prediction) {
      return html + `<p class="mission-q"><b>예측</b> ${def.prediction.question}</p>
        <div class="choices" role="radiogroup" aria-label="예측 고르기">${def.prediction.choices.map((c) =>
          `<label class="lab-check"><input type="radio" name="b-predict" data-key="predictChoice" value="${c.id}"${draftChoice === c.id ? ' checked' : ''}>${c.label}</label>`).join('')}</div>
        <p class="mission-q"><b>근거</b> 왜 그렇게 생각하나요?</p>
        <div class="choices" role="radiogroup" aria-label="근거 고르기">${def.prediction.reasons.map((c) =>
          `<label class="lab-check"><input type="radio" name="b-reason" data-key="predictReason" value="${c.id}"${draftReason === c.id ? ' checked' : ''}>${c.label}</label>`).join('')}</div>`
        + buttons(button('predict', '예측 정하고 실험 시작', 'primary'), button('mission-end', '그만두기'));
    }
    const step = currentStep(def, progress);
    html += `<p class="mission-mine">내 예측: <b>${choiceLabel(def, progress.prediction.choice)}</b><br>근거: ${reasonLabel(def, progress.prediction.reason)}</p>
      <ol class="mission-steps">${def.steps.map((st, k) => {
        const ok = !!progress!.done[st.id], now = st === step;
        return `<li class="${ok ? 'ok' : now ? 'now' : ''}"><span aria-hidden="true">${ok ? '' : k + 1}</span>
          <div>${st.instruction}${ok ? '<em class="sr-only"> 완료</em>' : ''}${now ? `<small>${st.hint}</small>` : ''}</div></li>`;
      }).join('')}</ol>`;
    const r = progress.result;
    if (r) {
      html += `<div class="mission-compare"><div><span>내 예측</span><b>${choiceLabel(def, progress.prediction.choice)}</b></div>
        <div><span>실제 결과 · 계산값</span><b>${r.actual}</b></div></div>
        <p class="${r.matchesPrediction ? 'mission-ok' : 'lab-warn'}">${r.matchesPrediction ? '예측과 결과가 같아요. ' + def.feedback.correct
          : '예측과 결과가 달라요. ' + def.feedback.incorrect}</p>`;
      if (!r.matchesPrediction) {
        const rv = def.revise;
        const ok = progress.revision === rv.correct;
        html += progress.revision
          ? `<p class="${ok ? 'mission-ok' : 'lab-warn'}">무엇이 달랐나: <b>${choiceText(rv.choices, progress.revision)}</b>.${ok ? ' 맞아요.'
            : ` 바른 까닭은 ‘${choiceText(rv.choices, rv.correct)}’예요.`}</p>`
          : `<p class="mission-q"><b>생각 고치기</b> ${rv.question}</p>
            <div class="choices" role="radiogroup" aria-label="무엇이 달랐나 고르기">${rv.choices.map((c) =>
          `<label class="lab-check"><input type="radio" name="b-revise" data-key="revision" value="${c.id}"${draftRevision === c.id ? ' checked' : ''}>${c.label}</label>`).join('')}</div>`
            + buttons(button('revise', '고르기', 'primary'));
      }
      html += '<p class="hint">예측·근거·결과는 관측 기록 CSV에 들어가요.</p>';
    }
    const over = !!r && (r.matchesPrediction || !!progress.revision);
    return html + buttons(button('mission-end', r ? '과제 끝내기 · 장비 되돌리기' : '그만두기', over ? 'primary' : ''));
  }

  /** [수업 모드] 과제의 진행을 알린다. 수업 모드가 아니면 아무 일도 하지 않는다 */
  function reportMission(ended = false) {
    const def = progress && MISSION_BY_ID.get(progress.id);
    if (!def || !progress) return;
    const { prediction, result, done } = progress;
    const step = currentStep(def, progress);
    reportLab({
      recordId: missionRecordId, lab: def.id, title: `${def.id.toUpperCase()} ${def.title}`,
      status: result ? 'completed' : ended ? 'abandoned' : 'in-progress',
      stage: !prediction ? '예측하는 중' : result ? '결과 확인' : `실험 ${Object.keys(done).length} / ${def.steps.length}${step ? ' · ' + step.instruction : ''}`,
      prediction: prediction ? choiceLabel(def, prediction.choice) : '', reason: prediction ? reasonLabel(def, prediction.reason) : '',
      actual: result?.actual ?? '', match: result ? result.matchesPrediction : null, revision: progress.revision ? revisionText(def, progress.revision) : '',
    });
  }

  function renderMission() {
    reportMission();
    const body = root.querySelector<HTMLElement>('.mission-body');
    if (!body) return;
    body.innerHTML = missionHtml();
    const def = progress && MISSION_BY_ID.get(progress.id);
    const status = !def ? `${finished.size} / ${MISSIONS.length} 완료`
      : !progress!.prediction ? `${def.id.toUpperCase()} · 예측하기`
      : progress!.result ? `${def.id.toUpperCase()} · 결과 확인`
      : `${def.id.toUpperCase()} · ${Object.keys(progress!.done).length} / ${def.steps.length} 단계`;
    ui.find('.mission-status').textContent = status;
    // 지금 단계가 기록을 남기는 일이면 '관측 기록'이 이 화면에서 할 일이다
    ui.find('[data-action="record"]').classList.toggle('primary', !!def && !!progress!.prediction && !!currentStep(def, progress!)?.records);
    updatePredictButton();
  }

  function updatePredictButton() {
    const b = root.querySelector<HTMLButtonElement>('[data-action="predict"]');
    const def = progress && MISSION_BY_ID.get(progress.id);
    if (b && def) b.disabled = !canPredict(def, draftChoice, draftReason);
    const r = root.querySelector<HTMLButtonElement>('[data-action="revise"]');
    if (r && def) r.disabled = !def.revise.choices.some((c) => c.id === draftRevision);
  }

  function applyInitial(init: MissionInitial) {
    const s = i.scope;
    if (init.preset) applyScopePreset(s, init.preset);
    if (init.scope) Object.assign(s, init.scope);
    if (init.eyepiece) applyEyepiece(s, init.eyepiece);
    if (init.barlow) s.barlow = init.barlow;
    if (init.separation) i.separation = init.separation;
    focusOffset = 0;
    updateInstrument(state, 'target', init.target);
  }

  function beginMission(def: MissionDef) {
    saved = { scope: { ...i.scope }, practice: i.practice, selection: state.selection, separation: i.separation, focusOffset };
    applyInitial(def.initial);
    progress = startMission(def.id);
    missionRecordId = newLabId();
    missionEntry = null;
    draftChoice = draftReason = draftRevision = '';
    missionOpen = true;
  }

  function endMission() {
    reportMission(true);
    if (progress?.result) finished.add(progress.id);
    if (saved) {
      i.scope = saved.scope;
      i.practice = saved.practice;
      i.separation = saved.separation;
      focusOffset = saved.focusOffset;
      if (state.selection !== saved.selection) {
        state.selection = saved.selection;
        notify('selection');
      }
    }
    progress = null;
    saved = null;
    missionEntry = null;
  }

  // ── 관측 기록 ──
  const logInput = (t: Target) => ({
    scope: i.scope, target: t, timeMs: state.snapshot.time, tz: state.location.tz, place: state.location.name,
    focusOffsetMm: focusOffset, report, // 비교 보기에서도 report는 지금 장비(왼쪽 시야)의 값
  });
  function renderLog() {
    const view = root.querySelector<HTMLElement>('.b-log-view');
    if (view) view.innerHTML = logTable(log);
    const csv = root.querySelector<HTMLButtonElement>('[data-action="logcsv"]');
    if (csv) {
      csv.disabled = !log.length;
      csv.textContent = log.length ? `CSV 저장 (${log.length})` : 'CSV 저장';
    }
  }
  function downloadCsv() {
    if (!log.length) return;
    const a = document.createElement('a');
    a.download = 'telescope-log.csv';
    a.href = URL.createObjectURL(new Blob([logCsv(log)], { type: 'text/csv;charset=utf-8' }));
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function change(key: string, v: string) {
    const checked = () => (ui.find(`[data-key="${key}"]`) as HTMLInputElement).checked;
    switch (key) {
      case 'element': element = v as ElementType; break;
      case 'distance': distance = +v; break;
      case 'benchFocal': focal = +v; break;
      case 'focusOffset': focusOffset = +v; break;
      case 'chromatic': showChromatic = checked(); break;
      case 'motion': motionOn = checked(); break;
      case 'compareItem':
        compare = { item: v as CompareItem, value: defaultCompareValue(v as CompareItem, i.scope) };
        return mount();
      case 'compareValue': compare.value = v; break;
      case 'mission':
        missionPick = v as MissionId;
        return renderMission();
      case 'predictChoice': draftChoice = v; return updatePredictButton();
      case 'predictReason': draftReason = v; return updatePredictButton();
      case 'revision': draftRevision = v; return updatePredictButton();
      default:
        updateInstrument(state, key, v);
        if (key === 'target' || key === 'design') return mount();
    }
    paint();
  }

  function click(action: string) {
    if (action === 'assembly') return go('B', 'assembly');
    if (action === 'build') return go('B', BUILD_TAB);
    if (action === 'eye') return go('B', EYEPIECE_TAB);
    if (action === 'camera') return go('C', 'plan');
    if (action === 'record') {
      if (target) log.push(createLogEntry(logInput(target)));
      renderLog();
      return paint();
    }
    if (action === 'logcsv') return downloadCsv();
    if (action === 'mission-start') beginMission(MISSION_BY_ID.get(missionPick)!);
    else if (action === 'mission-end') endMission();
    else if (action === 'predict') {
      const def = progress && MISSION_BY_ID.get(progress.id);
      if (!def || !setPrediction(def, progress!, draftChoice, draftReason, log.length)) return updatePredictButton();
    } else if (action === 'revise') {
      const def = progress && MISSION_BY_ID.get(progress.id);
      if (!def || setRevision(def, progress!, draftRevision) === null) return;
      if (missionEntry) missionEntry.revision = revisionText(def, progress!.revision);
      renderLog();
      return renderMission();
    }
    else if (action === 'refocus') focusOffset = 0;
    else if (action === 'inside') distance = Math.round(focal * 0.6);
    else if (action === 'focus') distance = focal;
    else if (action === 'outside') distance = focal * 2;
    else if (action === 'small') i.scope.aperture = 60;
    else if (action === 'large') i.scope.aperture = 200;
    else if (action === 'reset') i.scope = defaultTelescope();
    else equipmentAction(i.scope, action);
    mount();
  }

  // 주소의 물음표 뒤 값으로 수업 장면을 바로 연다(처음 한 번). 예: index.html?target=jupiter&scope=dob200&eyepiece=e10#B/eyepiece
  function applyParams() {
    const q = new URLSearchParams(location.search);
    const number = (key: string, min: number, max: number) => {
      const raw = q.get(key);
      const n = raw === null || raw.trim() === '' ? NaN : +raw;
      return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : null;
    };
    const value = targetValue(q.get('target'));
    if (value) updateInstrument(state, 'target', value);
    const scope = q.get('scope');
    if (scope) applyScopePreset(i.scope, scope);
    const objective = q.get('objective');
    if (objective && objective in OBJECTIVES) i.scope.objective = objective as Objective;
    const eyepiece = q.get('eyepiece');
    if (eyepiece) applyEyepiece(i.scope, eyepiece.replace(/\s*mm$/i, ''));
    const barlow = q.get('barlow');
    if (barlow === '1' || barlow === '2' || barlow === '3') i.scope.barlow = +barlow;
    const seeing = number('seeing', 0, 5);
    if (seeing !== null) i.scope.seeing = seeing;
    const sep = number('sep', 0.5, 15);
    if (sep !== null) i.separation = sep;
    const focus = number('focus', -5, 5);
    if (focus !== null) focusOffset = Math.round(focus * 10) / 10;
    const [item, alt] = (q.get('compare') ?? '').split(':');
    if (item in COMPARE_ITEMS && item !== 'none') {
      const options = compareOptions(item as CompareItem);
      compare = { item: item as CompareItem, value: alt !== undefined && alt in options ? alt : defaultCompareValue(item as CompareItem, i.scope) };
    }
    const mission = q.get('mission');
    if (mission && MISSION_BY_ID.has(mission as MissionId)) missionPick = mission as MissionId;
    if (q.get('motion') === '0') motionOn = false;
    if (q.get('chromatic') === '1') showChromatic = true;
  }

  return {
    tabs, currentTab: () => tab,
    setTab(id) {
      if (tabs.some((t) => t.id === id)) tab = id;
      if (visible) mount();
    },
    show() {
      visible = true;
      if (!paramsApplied) {
        paramsApplied = true;
        applyParams();
      }
      if (!state.selection && !i.practice) i.practice = 'pair';
      mount();
    },
    hide() {
      visible = false;
      build?.hide();
    },
    resize() {
      if (visible && tab !== BUILD_TAB) paint();
    },
    // 광학대, 빛의 경로, 조립은 관측 시각과 관계가 없다
    usesClock: () => tab === EYEPIECE_TAB,
    fitsScreen: () => tab === BUILD_TAB,
    forget: () => build?.forget(),
    render(dt) {
      if (!visible || tab !== EYEPIECE_TAB) return;
      motionT += dt;
      const now = performance.now();
      if (lastTime !== state.snapshot.time && now - lastPaint > 150) return paint();
      // 대기 흔들림: 약 20 fps. 그리기가 오래 걸리는 기기에서는 간격을 늘린다.
      const seeing = Math.max(i.scope.seeing, compareOn() ? altScope(i.scope).seeing : 0);
      if (motionOn && seeing > 0 && now - lastMotion >= Math.max(50, 2 * motionCost)) drawFields();
    },
  };
}

/** 주소의 target 값 → 대상 선택 값. pair·field, hip<번호>, 천체 이름(대소문자 무관), 이중성 id(albireo 등), pleiades */
function targetValue(raw: string | null): string | null {
  if (!raw) return null;
  const t = raw.trim();
  if (t === 'pair' || t === 'field') return t;
  const hip = /^hip(\d+)$/i.exec(t);
  if (hip) return STARS.some((s) => s.hip === +hip[1]) ? 'hip' + hip[1] : null;
  const body = BODIES.find((b) => b.toLowerCase() === t.toLowerCase());
  if (body) return body;
  if (t.toLowerCase() === 'pleiades') return 'hip' + PLEIADES_HIP;
  const double = DOUBLE_BY_ID.get(t.toLowerCase());
  return double ? 'hip' + double.hip : null;
}
