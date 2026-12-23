// 모듈 D · 모형 실험 ③ MOUNT-01 적도의·경위대식과 시야 회전
// 같은 센서·시야·모의 별밭을 두 가대로 찍는다. 기준 시각에 두 카메라를 똑같이(센서 위쪽 = 천정 쪽) 맞춘 뒤,
// 적도의식은 하늘과 함께 돌고, 경위대식은 센서 위쪽이 계속 천정을 향하므로 하늘이 센서 위에서 돈다.
import { mountChartSvg, mountCursorSvg, type MountChartScale } from '../charts/mount';
import { SIDEREAL_DAY_S } from '../engine/constants';
import {
  ALTAZ_ZENITH_LIMIT_DEG, MOUNT_MODEL_VERSION, arcLengthPx, cameraBasis, exposureTimes, integrateExposure, intervalStatus,
  maxRotationRate, mountState, projectStars, rotationSince, skyAxesOnSensor, starEqVec, unwrapPsi, verticalFov,
  type FieldStar, type MountKind, type MountParams, type Sensor,
} from '../engine/mount';
import type { Vec3 } from '../engine/coords';
import starfield from '../data/mount-starfield.json';
import { copyText, downloadFile } from '../education/record';
import { defaultMountLab, type AppState, type MountLabState } from '../state';
import { canvasPng, downloadBlob, pageBase, sceneUrl, stamp, svgWithMeta, type ExportMeta } from '../ui/export';
import { fitCanvas } from '../views/day-views';
import { drawMountDiagram } from '../views/mount-diagram';
import { button, labLayout, metrics, range, section, select } from './lab-ui';
import type { LabPage } from './types';

const SPAN = 12 * 3600;
const W = 600, H = 400; // 모의 센서 화소
const STARS = starfield.stars as FieldStar[];
const FLUX = STARS.map((s) => 10 ** (-0.4 * (s.mag - 4)));
const R_EDGE = Math.hypot(W / 2, H / 2);

const SPEEDS: Record<string, string> = { 60: '1초에 1분', 300: '1초에 5분', 900: '1초에 15분', 1800: '1초에 30분', 3600: '1초에 1시간' };
const EXPOSURES: Record<string, string> = { 0: '0초 (순간)', 30: '30초', 120: '2분', 300: '5분', 600: '10분', 1200: '20분', 1800: '30분', 3600: '1시간' };

interface Preset { id: string; label: string; lat: number; dec: number; h0: number; t?: number; note: string }
const PRESETS: Preset[] = [
  { id: 'seoul', label: '서울 · 적위 +20°', lat: 37.5, dec: 20, h0: -3, note: '중위도에서 남쪽 하늘의 별. 기본 상황이에요.' },
  { id: 'near-zenith', label: '천정 근처 통과', lat: 37.5, dec: 37, h0: -1, note: '남중할 때 천정에서 0.5°. 남중 무렵 경위대식 시야가 아주 빨리 돌아요.' },
  { id: 'pole', label: '북극 · 적위 +40°', lat: 90, dec: 40, h0: -3, note: '북극에서는 경위대식의 수직축이 자전축과 같아서 시야가 돌지 않아요.' },
  { id: 'setting', label: '노출 중 짐', lat: 37.5, dec: -30, h0: 3, t: 4140, note: '노출 도중 지평선 아래로 내려가는 경우예요. 가짜 사진을 만들지 않고 경고만 보여요.' },
  { id: 'zenith', label: '정확히 천정 통과', lat: 37.5, dec: 37.5, h0: -1, note: '남중할 때 정확히 천정. 경위대식은 천정 0.25° 안에서 추적할 수 없어요. 적도의식은 괜찮아요.' },
];

const KIND_LABEL: Record<MountKind, string> = { eq: '적도의식 (EQ)', altaz: '경위대식 (ALT-AZ)' };

export function createMountLab(state: AppState, root: HTMLElement): LabPage {
  const s = state.mountLab;
  let lastExposure = s.exposureSec || 600;
  let presetNote = '';
  applyQuery(s, (n) => { presetNote = n; });
  /** 시간이나 노출을 바꿔 봤는가. 그 전에는 예측 질문의 답을 알려 주지 않는다 */
  let tried = false;
  const ui = labLayout(root, change, click);
  ui.heading(
    '적도의·경위대식과 시야 회전',
    '같은 별을 같은 카메라로 따라가며 찍어요. 적도의식은 하늘과 함께 돌고, 경위대식은 위아래·좌우로만 움직여요.',
    `<ul class="model-badges" aria-label="모형의 가정">
      <li>모의 별밭, 실제 하늘 아님</li><li>대기 굴절·추적 오차 무시</li><li>센서 ${W}×${H} 화소</li>
    </ul>`,
  );
  ui.stage.classList.add('mount-stage');
  const cam = (kind: MountKind) => `<figure class="mount-cam" data-kind="${kind}">
      <figcaption><b>${KIND_LABEL[kind]}</b><span class="cam-badge"></span></figcaption>
      <div class="cam-frame"><canvas role="img" aria-label="${KIND_LABEL[kind]} 카메라 영상 (모의 별밭)"></canvas>
        <span class="cam-capped" hidden>표본 수 상한: 궤적이 조금 끊겨 보일 수 있어요</span>
        <div class="cam-msg" hidden><p></p><button data-action="ref-now" class="cam-fix" hidden>지금 다시 맞추기</button></div></div>
    </figure>`;
  const principle = (kind: MountKind) => `<figure class="mount-cam" data-diagram="${kind}">
      <figcaption><b>${KIND_LABEL[kind]} 원리</b><span>${kind === 'eq' ? '극축은 하늘의 회전축과 나란해요' : '수직축과 수평축으로 움직여요'}</span></figcaption>
      <div class="cam-frame"><canvas role="img" aria-label="${KIND_LABEL[kind]}의 회전축, 광축, 센서 위쪽 방향 모식도"></canvas></div>
    </figure>`;
  ui.stage.innerHTML = `<div class="mount-cams">${cam('eq')}${cam('altaz')}</div>
    <p class="mount-note" aria-live="polite"></p>
    <figure class="mount-chart"><div class="chart-box"></div></figure>`;
  // 원리 그림은 선택 사항이라 수치 줄 아래에 둔다 (켜도 카메라·그래프·수치 배치가 그대로)
  ui.stats.insertAdjacentHTML('afterend', `<section class="mount-principle" hidden aria-label="가대 원리 그림">
      <div class="mount-cams">${principle('eq')}${principle('altaz')}</div></section>`);
  ui.panel.innerHTML = section('먼저 예측해 보세요',
    `<ol class="day-predict">
      <li>두 가대 모두 가운데 별은 계속 가운데에 있어요. 둘레의 별은 어떻게 보일까요?</li>
      <li>시야가 돈다면 언제 가장 빨리 돌까요? 천정 근처일까요, 지평선 근처일까요?</li>
    </ol>`)
    + section('관측 조건',
      `<p class="field-label">상황 고르기</p><div class="chips">${PRESETS.map((p) => button('preset-' + p.id, p.label, 'chip')).join('')}</div>
      <p class="hint preset-note"></p>`
      + range('latDeg', '관측지 위도 φ', s.latDeg, -90, 90, 0.5, '°')
      + range('decDeg', '대상의 적위 δ', s.decDeg, -90, 90, 0.5, '°')
      + range('h0Hours', '처음(0시간) 시간각 H₀', s.h0Hours, -12, 12, 0.25, ' h'))
    + section('카메라',
      range('fovDeg', '가로 시야', s.fovDeg, 0.5, 5, 0.1, '°')
      + `<p class="hint fov-note"></p>`
      + `<div class="seg" role="group" aria-label="영상 방식">${button('mode-instant', '순간 영상')}${button('mode-long', '장노출 누적')}</div>`
      + select('exposureSec', '노출 시간', String(s.exposureSec), EXPOSURES)
      + `<label class="lab-check"><input type="checkbox" data-key="derotator" /> 경위대식에 필드 디로테이터 켜기</label>
      <label class="lab-check"><input type="checkbox" data-key="showAxes" /> 하늘의 북(N)·동(E) 방향 표시</label>
      <label class="lab-check"><input type="checkbox" data-key="showCross" /> 가운데 십자선</label>
      <label class="lab-check"><input type="checkbox" data-key="showGrid" /> 센서 격자</label>
      <label class="lab-check"><input type="checkbox" data-key="showDiagram" /> 가대 원리 그림 (회전축과 센서 방향)</label>`)
    + section('두 카메라 맞추기',
      `<p class="hint">기준 시각에 두 카메라의 센서 위쪽을 똑같이 천정 쪽으로 맞췄어요. 그 뒤로 얼마나 돌았는지 비교해요.</p>
      <div class="lab-buttons">${button('ref-now', '지금 다시 맞추기')}${button('ref-start', '처음 시각에 맞추기')}</div>
      <p class="hint ref-note"></p>`)
    + section('탐구 질문', questions())
    + section('교사용',
      `<label class="lab-check"><input type="checkbox" data-key="hideNumbers" /> 수치와 각도 숨기기</label>
      <details class="teacher-notes"><summary>교사용 설명 (식과 가정)</summary>
        <p>시차각 q = atan2(cos φ · sin H, sin φ · cos δ − cos φ · sin δ · cos H). 대상에서 천구 북극 쪽과 천정 쪽 사이의 각이며, 경위대식 카메라에 대해 하늘이 돈 각은 q의 변화량과 같습니다. 시간각 H는 항성일(${SIDEREAL_DAY_S.toFixed(4)} s)마다 360° 늘어납니다.</p>
        <p>q는 −180°~180°에서 잘리지 않게 이어 붙여(unwrap) 누적합니다. 회전 방향은 식과 별개로, 3차원 방향 벡터를 카메라 축에 투영한 결과로 검증했습니다. 북반구에서 남쪽 하늘의 별을 경위대식으로 따라가면 사진 속 하늘은 시계 방향으로 돕니다.</p>
        <p>천정에서 ${ALTAZ_ZENITH_LIMIT_DEG}° 안을 지나면 경위대식은 방위각을 무한히 빨리 돌려야 해서 추적할 수 없다고 봅니다(이 제한은 경위대식에만 적용). 노출 중 지평선 아래로 내려가면 사진을 만들지 않습니다.</p>
        <p>장노출은 [시작, 시작 + 노출] 구간을 한 단계마다 별이 0.5화소 이하로 움직이도록 나눠 더합니다. 각 별의 빛의 양은 보존되고, 재생 중 이전 화면이 남지 않습니다. 별밭은 고정 씨앗(${starfield.seed})으로 만든 모의 자료이고, 대기 굴절·추적 오차·광학 왜곡은 다루지 않습니다.</p>
        <p>가대 원리 그림은 같은 순간의 시선, 두 회전축, 센서 위쪽을 동남동 위에서 본 모식도입니다. 적도의의 적위축은 극축과 시선에 모두 수직이고, 경위대의 고도축은 수평입니다. 크기 비율은 없습니다.</p>
      </details>
      <p class="field-label">교재용 저장</p>
      <div class="lab-buttons">${button('save-png', '카메라 그림 PNG')}${button('save-svg', '그래프 SVG')}${button('save-json', '설정 JSON')}${button('copy-link', '이 장면 주소 복사')}</div>
      <p class="hint save-note" aria-live="polite"></p>`);

  const canvases = { eq: ui.find('[data-kind="eq"] canvas') as HTMLCanvasElement, altaz: ui.find('[data-kind="altaz"] canvas') as HTMLCanvasElement };
  const diagramRow = ui.find('.mount-principle');
  const diagrams = { eq: ui.find('[data-diagram="eq"] canvas') as HTMLCanvasElement, altaz: ui.find('[data-diagram="altaz"] canvas') as HTMLCanvasElement };
  const note = ui.find('.mount-note');
  const chartBox = ui.find('.chart-box');
  const footer = document.getElementById('mount-timeline')!;
  const icon = (id: string) => document.getElementById(id)!.innerHTML;
  footer.innerHTML = `<div class="model-clock"><span>경과 시간</span><strong></strong><small></small></div>
    <div class="transport">
      <button class="plain" data-step="-1800" title="30분 뒤로" aria-label="30분 뒤로">−30분</button>
      <button class="play">${icon('play')}</button>
      <button class="plain" data-step="1800" title="30분 앞으로" aria-label="30분 앞으로">+30분</button>
      <select aria-label="재생 속도">${Object.entries(SPEEDS).map(([v, n]) => `<option value="${v}">${n}</option>`).join('')}</select>
      <button class="plain transit-jump" title="대상이 남중하는 시각으로">남중으로</button>
    </div>
    <div class="model-track">
      <input type="range" min="0" max="${SPAN}" step="60" aria-label="경과 시간" />
      <div class="model-marks hours" aria-hidden="true">${[0, 2, 4, 6, 8, 10, 12].map((h) => `<span style="left:${(100 * h) / 12}%">${h}h</span>`).join('')}</div>
    </div>
    <button class="model-reset" title="처음 상태로">초기화</button>`;
  const clock = footer.querySelector('.model-clock strong')!;
  const clockHa = footer.querySelector('.model-clock small')!;
  const play = footer.querySelector<HTMLButtonElement>('.play')!;
  const speed = footer.querySelector('select')!;
  const slider = footer.querySelector<HTMLInputElement>('input[type=range]')!;

  // 영상 버퍼(두 카메라가 같이 쓴다)
  const flux = new Float32Array(W * H);
  const tmp = new Float32Array(W * H);
  const off = document.createElement('canvas');
  off.width = W;
  off.height = H;
  const offCtx = off.getContext('2d')!;
  const image = offCtx.createImageData(W, H);

  let eqVecs: Vec3[] = [];
  let vecDec = NaN;
  let chart: { key: string; scale: MountChartScale } | null = null;
  let lastDraw = 0;

  const params = (): MountParams => ({ latDeg: s.latDeg, decDeg: s.decDeg, h0Deg: s.h0Hours * 15 });
  const sensor = (): Sensor => ({ width: W, height: H, fovDeg: s.fovDeg });

  function setPlaying(on: boolean) {
    s.playing = on;
    play.classList.toggle('playing', on);
    const action = on ? '일시 정지' : '재생';
    play.title = action + ' (스페이스 바)';
    play.setAttribute('aria-label', action);
    if (!on) draw(true);
  }

  function seek(t: number) {
    tried = true;
    s.t = Math.max(0, Math.min(SPAN, t));
    draw(true);
  }

  function change(key: string, value: string) {
    const input = root.querySelector<HTMLInputElement>(`[data-key="${key}"]`);
    if (key === 'latDeg' || key === 'decDeg' || key === 'h0Hours' || key === 'fovDeg') {
      s[key] = Number(value);
      presetNote = '';
    } else if (key === 'exposureSec') {
      tried = true;
      s.exposureSec = Number(value);
      if (s.exposureSec > 0) lastExposure = s.exposureSec;
    } else if (key === 'derotator' || key === 'showAxes' || key === 'showCross' || key === 'showGrid' || key === 'showDiagram' || key === 'hideNumbers') {
      s[key] = !!input?.checked;
    }
    draw(true);
    if (key === 'showDiagram' && s.showDiagram) diagramRow.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function click(action: string) {
    if (action.startsWith('save-') || action === 'copy-link') {
      void save(action);
      return;
    }
    if (action.startsWith('preset-')) {
      const p = PRESETS.find((x) => 'preset-' + x.id === action);
      if (p) applyPreset(s, p, (n) => { presetNote = n; });
      setPlaying(false);
    } else if (action === 'mode-instant' || action === 'mode-long') {
      tried = true;
      s.exposureSec = action === 'mode-long' ? lastExposure : 0;
    } else if (action === 'ref-now') s.refT = s.t;
    else if (action === 'ref-start') s.refT = 0;
    syncControls();
    draw(true);
  }

  footer.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>('button');
    if (!b) return;
    if (b === play) {
      if (!s.playing && s.t >= SPAN) seek(0);
      tried = true;
      setPlaying(!s.playing);
    } else if (b.dataset.step) {
      setPlaying(false);
      seek(s.t + Number(b.dataset.step));
    } else if (b.classList.contains('transit-jump')) {
      setPlaying(false);
      const t = transitTime();
      if (t === null) note.textContent = '앞으로 12시간 안에는 남중하지 않아요.';
      else seek(t);
    } else if (b.classList.contains('model-reset')) {
      Object.assign(s, defaultMountLab(), { hideNumbers: s.hideNumbers, showDiagram: s.showDiagram });
      lastExposure = s.exposureSec;
      tried = false;
      presetNote = '';
      setPlaying(false);
      syncControls();
      draw(true);
    }
  });
  speed.onchange = () => { s.speed = Number(speed.value); };
  slider.oninput = () => {
    if (s.playing) setPlaying(false);
    seek(slider.valueAsNumber);
  };
  window.addEventListener('keydown', (e) => {
    if (footer.hidden || e.code !== 'Space' || e.repeat || document.querySelector('dialog[open]')) return;
    if ((e.target as Element)?.closest('input,select,button,summary,a,textarea,[contenteditable]')) return;
    e.preventDefault();
    play.click();
  });
  // 그래프를 누르거나 끌어 시각을 옮긴다
  chartBox.addEventListener('pointerdown', (e) => {
    const svg = chartBox.querySelector('svg');
    if (!svg || !chart) return;
    const move = (ev: PointerEvent) => {
      const r = svg.getBoundingClientRect();
      const px = ((ev.clientX - r.left) / r.width) * svg.viewBox.baseVal.width;
      if (s.playing) setPlaying(false);
      seek(chart!.scale.tAt(px));
    };
    move(e);
    chartBox.setPointerCapture(e.pointerId);
    chartBox.onpointermove = move;
    chartBox.onpointerup = chartBox.onpointercancel = () => { chartBox.onpointermove = null; };
  });

  function transitTime(): number | null {
    const h0 = s.h0Hours * 15;
    const t = (((((0 - h0) % 360) + 360) % 360) / 360) * SIDEREAL_DAY_S;
    return t <= SPAN ? t : null;
  }

  function syncControls() {
    for (const key of ['latDeg', 'decDeg', 'h0Hours', 'fovDeg'] as const) {
      const el = root.querySelector<HTMLInputElement>(`[data-key="${key}"]`)!;
      el.value = String(s[key]);
      const out = el.closest('label')?.querySelector('output');
      if (out) out.textContent = s[key] + (el.dataset.unit ?? '');
    }
    (root.querySelector('[data-key="exposureSec"]') as HTMLSelectElement).value = String(s.exposureSec);
    for (const key of ['derotator', 'showAxes', 'showCross', 'showGrid', 'showDiagram', 'hideNumbers'] as const) {
      (root.querySelector(`[data-key="${key}"]`) as HTMLInputElement).checked = s[key];
    }
    for (const [action, on] of [['mode-instant', s.exposureSec === 0], ['mode-long', s.exposureSec > 0]] as const) {
      const b = root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)!;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    }
    for (const p of PRESETS) {
      const b = root.querySelector<HTMLButtonElement>(`[data-action="preset-${p.id}"]`)!;
      const on = s.latDeg === p.lat && s.decDeg === p.dec && s.h0Hours === p.h0;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    }
    speed.value = String(s.speed);
  }

  /** 한 카메라의 영상. 실패하면 이유 */
  function expose(kind: MountKind, p: MountParams, cap: number):
    { ok: true; times: number; capped: boolean } | { ok: false; msg: string; fix?: boolean } {
    const t = s.t, E = s.exposureSec;
    const now = intervalStatus(p, t, t + E);
    if (now.belowHorizon) {
      const m = mountState(p, t);
      return { ok: false, msg: m.altDeg < 0 ? '대상이 지평선 아래에 있어요. 사진을 찍을 수 없어요.' : '노출 도중 대상이 지평선 아래로 내려가요. 노출을 줄이거나 시각을 바꿔 보세요.' };
    }
    const m0 = mountState(p, t);
    const refPsi = mountState(p, s.refT).psi ?? 0;
    const altaz = kind === 'altaz';
    let rot0 = 0;
    if (altaz) {
      if (now.altazLimited) return { ok: false, msg: `대상이 천정에서 ${ALTAZ_ZENITH_LIMIT_DEG}° 안을 지나요. 경위대식은 방위각을 순간적으로 180° 돌려야 해서 따라갈 수 없어요.` };
      const r = rotationSince(p, s.refT, t);
      if (!r.ok) {
        const why = r.reason === 'below-horizon' ? '기준 시각과 지금 사이에 대상이 지평선 아래에 있었어요'
          : r.reason === 'altaz-limit' ? `기준 시각 뒤로 천정 ${ALTAZ_ZENITH_LIMIT_DEG}° 안을 지나 추적이 끊겼어요` : '기준 시각의 방향을 정할 수 없어요';
        return { ok: false, msg: why + '. 두 카메라를 지금 다시 맞춰 보세요.', fix: true };
      }
      rot0 = r.deltaDeg;
    }
    const sn = sensor();
    // 적도의식과 디로테이터를 켠 경위대식은 별이 센서 위에서 움직이지 않으므로 한 번만 투영하면 정확하다.
    if (!altaz || s.derotator || E <= 0) {
      const frame = cameraBasis(kind, m0, refPsi, rot0, s.derotator);
      integrateExposure([projectStars(eqVecs, p, m0.haDeg, frame, sn)], FLUX, W, H, flux);
      return { ok: true, times: 1, capped: false };
    }
    const rate = maxRotationRate(p, t, t + E);
    if (rate === null) return { ok: false, msg: '노출 중 시야 회전을 정할 수 없어요.' };
    const plan = exposureTimes(t, E, rate, R_EDGE, cap);
    const positions: ([number, number] | null)[][] = [];
    let prevPsi = m0.psi!, rot = rot0;
    for (const tau of plan.times) {
      const m = tau === t ? m0 : mountState(p, tau);
      if (m.psi === null) return { ok: false, msg: '노출 중 시야 방향을 정할 수 없어요.' };
      rot += ((((m.psi - prevPsi + 180) % 360) + 360) % 360) - 180;
      prevPsi = m.psi;
      positions.push(projectStars(eqVecs, p, m.haDeg, cameraBasis(kind, m, refPsi, rot, false), sn));
    }
    integrateExposure(positions, FLUX, W, H, flux);
    return { ok: true, times: plan.times.length, capped: plan.capped };
  }

  /** 점 퍼짐(가우스, σ ≈ 1.1화소)과 밝기 곡선 */
  function develop(gain: number) {
    const k = [0.0108, 0.0817, 0.2405, 0.3340, 0.2405, 0.0817, 0.0108];
    for (let y = 0; y < H; y++) {
      const row = y * W;
      for (let x = 0; x < W; x++) {
        let v = 0;
        for (let i = -3; i <= 3; i++) {
          const xx = x + i;
          if (xx >= 0 && xx < W) v += k[i + 3] * flux[row + xx];
        }
        tmp[row + x] = v;
      }
    }
    const d = image.data;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        let v = 0;
        for (let i = -3; i <= 3; i++) {
          const yy = y + i;
          if (yy >= 0 && yy < H) v += k[i + 3] * tmp[yy * W + x];
        }
        const b = 1 - Math.exp(-gain * v);
        const o = (y * W + x) * 4;
        d[o] = 5 + 230 * b;
        d[o + 1] = 11 + 231 * b;
        d[o + 2] = 20 + 235 * b;
        d[o + 3] = 255;
      }
    }
    offCtx.putImageData(image, 0, 0);
  }

  function overlay(ctx: CanvasRenderingContext2D, w: number, h: number, kind: MountKind, p: MountParams, ok: boolean) {
    const k = w / W;
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(171,192,205,.55)';
    ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
    ctx.font = "11px 'Segoe UI', Pretendard, 'Noto Sans KR', 'Malgun Gothic', sans-serif";
    ctx.fillStyle = 'rgba(171,192,205,.85)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('▲ 센서 위쪽', w / 2, 5);
    if (s.showGrid) {
      ctx.strokeStyle = 'rgba(144,212,203,.35)';
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      for (let i = 1; i < 4; i++) {
        ctx.moveTo((w * i) / 4, 0); ctx.lineTo((w * i) / 4, h);
        ctx.moveTo(0, (h * i) / 4); ctx.lineTo(w, (h * i) / 4);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (s.showCross) {
      ctx.strokeStyle = 'rgba(239,194,127,.9)';
      ctx.beginPath();
      const c = [w / 2, h / 2], a = 6, b = 18;
      ctx.moveTo(c[0] - b, c[1]); ctx.lineTo(c[0] - a, c[1]);
      ctx.moveTo(c[0] + a, c[1]); ctx.lineTo(c[0] + b, c[1]);
      ctx.moveTo(c[0], c[1] - b); ctx.lineTo(c[0], c[1] - a);
      ctx.moveTo(c[0], c[1] + a); ctx.lineTo(c[0], c[1] + b);
      ctx.stroke();
    }
    if (!ok || !s.showAxes) return;
    const m0 = mountState(p, s.t);
    const refPsi = mountState(p, s.refT).psi ?? 0;
    const rotAt = (t: number) => {
      if (kind === 'eq' || s.derotator) return 0;
      const r = rotationSince(p, s.refT, t);
      return r.ok ? r.deltaDeg : null;
    };
    const r0 = rotAt(s.t);
    if (r0 === null) return;
    const f0 = cameraBasis(kind, m0, refPsi, r0, s.derotator);
    // 기준 별 이름표 (노출 시작 위치)
    const pos = projectStars(eqVecs.slice(0, 3), p, m0.haDeg, f0, sensor());
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(144,212,203,.95)';
    ['', '기준 1', '기준 2'].forEach((name, i) => {
      const q = pos[i];
      if (name && q) ctx.fillText(name, q[0] * k + 9, q[1] * k - 9);
    });
    // 하늘의 북·동 (노출 시작은 실선, 끝은 점선)
    const ox = 40, oy = h - 40, L = 26;
    const compass = (n: [number, number], e: [number, number], alpha: number, dash: boolean) => {
      ctx.setLineDash(dash ? [3, 3] : []);
      ctx.lineWidth = dash ? 1.2 : 2;
      for (const [v, name, color] of [[n, 'N', `rgba(144,212,203,${alpha})`], [e, 'E', `rgba(239,194,127,${alpha})`]] as const) {
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.moveTo(ox, oy);
        ctx.lineTo(ox + v[0] * L, oy + v[1] * L);
        ctx.stroke();
        if (!dash) {
          ctx.fillStyle = color;
          ctx.textAlign = 'center';
          ctx.fillText(name, ox + v[0] * (L + 9), oy + v[1] * (L + 9));
        }
      }
      ctx.setLineDash([]);
    };
    const a0 = skyAxesOnSensor(f0, m0);
    if (s.exposureSec > 0 && kind === 'altaz' && !s.derotator) {
      const t1 = s.t + s.exposureSec, m1 = mountState(p, t1), r1 = rotAt(t1);
      if (r1 !== null) {
        const a1 = skyAxesOnSensor(cameraBasis(kind, m1, refPsi, r1, false), m1);
        compass(a1.north, a1.east, 0.6, true);
      }
    }
    compass(a0.north, a0.east, 1, false);
  }

  const badgeText = (kind: MountKind) => (kind === 'eq' ? '하늘과 함께 돌아요'
    : s.derotator ? '디로테이터가 회전을 상쇄해요' : '센서 위쪽이 천정을 향해요');

  /** 한 카메라 영상을 ctx의 (0,0)–(w,h)에 그린다 (화면과 내보내기가 같이 씀) */
  function paintCamera(ctx: CanvasRenderingContext2D, w: number, h: number, kind: MountKind, p: MountParams, gain: number, cap: number) {
    const r = expose(kind, p, cap);
    if (r.ok) {
      develop(gain);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(off, 0, 0, w, h);
    } else {
      ctx.fillStyle = '#050b14';
      ctx.fillRect(0, 0, w, h);
    }
    overlay(ctx, w, h, kind, p, r.ok);
    return r;
  }

  function drawCamera(kind: MountKind, p: MountParams, gain: number, cap: number) {
    const canvas = canvases[kind];
    const fig = canvas.closest('figure')!;
    const msg = fig.querySelector<HTMLElement>('.cam-msg')!;
    const { ctx, w, h } = fitCanvas(canvas);
    const r = paintCamera(ctx, w, h, kind, p, gain, cap);
    msg.hidden = r.ok;
    if (!r.ok) {
      msg.querySelector('p')!.textContent = r.msg;
      msg.querySelector<HTMLElement>('.cam-fix')!.hidden = !r.fix;
    }
    fig.querySelector('.cam-badge')!.textContent = badgeText(kind);
    fig.querySelector<HTMLElement>('.cam-capped')!.hidden = !(r.ok && r.capped);
  }

  /** 원리 그림에 넘길 센서 자세. 경위대(디로테이터 끔)의 센서 위쪽은 늘 천정 쪽(A = ψ)이라 추적 이력과 상관없이 정해진다. */
  function drawDiagrams(p: MountParams, m: ReturnType<typeof mountState>) {
    const refPsi = mountState(p, s.refT).psi ?? 0;
    for (const kind of ['eq', 'altaz'] as const) {
      const undefinedUp = kind === 'altaz' && !s.derotator && m.psi === null;
      const f = undefinedUp ? null : cameraBasis(kind, m, refPsi, (m.psi ?? refPsi) - refPsi, s.derotator);
      const { ctx, w, h } = fitCanvas(diagrams[kind]);
      drawMountDiagram(ctx, w, h, { kind, latDeg: s.latDeg, m, up: f?.up ?? null, right: f?.right ?? null });
    }
  }

  // ---------- 교재용 저장 ----------

  const r6 = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? null : Number(v.toFixed(6)));

  function sceneLink(): string {
    const hours = (t: number) => Number((t / 3600).toFixed(6));
    return sceneUrl(pageBase(), {
      lat: s.latDeg, dec: s.decDeg, ha: s.h0Hours, t: hours(s.t), ref: s.refT !== s.t ? hours(s.refT) : null,
      fov: s.fovDeg, exp: s.exposureSec, derot: s.derotator ? 1 : 0,
      axes: s.showAxes ? null : 0, cross: s.showCross ? null : 0, grid: s.showGrid ? 1 : null, diagram: s.showDiagram ? 1 : null,
      numbers: s.hideNumbers ? 0 : null,
    }, '#D/field-rotation');
  }

  function exportMeta(): ExportMeta {
    const p = params();
    const m = mountState(p, s.t);
    const since = rotationSince(p, s.refT, s.t);
    const E = s.exposureSec;
    const st = intervalStatus(p, s.t, s.t + E);
    const exp = E === 0 ? { deltaDeg: 0, pathDeg: 0 } : !st.belowHorizon && !st.altazLimited ? unwrapPsi(p, s.t, s.t + E) : null;
    return {
      app: 'BHNB-simulator',
      experiment: 'MOUNT-01',
      modelVersion: MOUNT_MODEL_VERSION,
      created: new Date().toISOString(),
      inputs: {
        latDeg: s.latDeg, decDeg: s.decDeg, startHourAngleHours: s.h0Hours,
        elapsedSeconds: r6(s.t), referenceSeconds: r6(s.refT), exposureSeconds: E,
        horizontalFovDeg: s.fovDeg, verticalFovDeg: r6(verticalFov(sensor())), sensorPx: [W, H],
        derotator: s.derotator, siderealDaySeconds: SIDEREAL_DAY_S, altazZenithLimitDeg: ALTAZ_ZENITH_LIMIT_DEG,
      },
      results: {
        altitudeDeg: r6(m.altDeg),
        parallacticAngleDeg: r6(m.q),
        altazRotationSinceReferenceDeg: since.ok ? r6(since.deltaDeg) : null,
        rotationDuringExposureDeg: exp ? r6(exp.deltaDeg) : null,
        sensorCornerArcPx: exp && !s.derotator ? r6(arcLengthPx(R_EDGE, exp.pathDeg)) : exp ? 0 : null,
        observable: !st.belowHorizon,
        altazTrackable: !st.belowHorizon && !st.altazLimited,
      },
      assumptions: [
        '모의 별밭: 실제 하늘이 아님',
        '두 가대 모두 이상적 추적, 같은 광학계(반전·오프셋 없음)',
        '적도의는 극축 정렬이 완벽하고 자오선 반전 없음',
        '대기 굴절, 시상, 광학 왜곡, 추적 오차, 백래시 무시',
        `경위대는 천정 ${ALTAZ_ZENITH_LIMIT_DEG}° 안에서 추적 불가로 봄`,
        '기준 시각에 두 카메라의 센서 위쪽을 천정 쪽으로 똑같이 맞춤',
        '장노출은 같은 시간 간격 표본의 별빛 합(0.5화소 이하 간격)',
      ],
      seed: starfield.seed,
      url: sceneLink(),
    };
  }

  function exportCanvas(): HTMLCanvasElement {
    const S = 2, M = 24, HEAD = 58, CAP = 26, FOOT = 30, GAP = 24;
    const LW = M * 2 + W * 2 + GAP, LH = M + HEAD + CAP + H + FOOT;
    const c = document.createElement('canvas');
    c.width = LW * S;
    c.height = LH * S;
    const ctx = c.getContext('2d')!;
    ctx.setTransform(S, 0, 0, S, 0, 0);
    ctx.fillStyle = '#06121f';
    ctx.fillRect(0, 0, LW, LH);
    const font = (px: number, bold = false) => `${bold ? '600 ' : ''}${px}px 'Segoe UI', Pretendard, 'Noto Sans KR', 'Malgun Gothic', sans-serif`;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.font = font(19, true);
    ctx.fillStyle = '#eef3fc';
    ctx.fillText('적도의식·경위대식 카메라와 시야 회전 (모의)', M, M);
    ctx.font = font(13);
    ctx.fillStyle = '#abc0cd';
    ctx.fillText(`위도 ${s.latDeg}° · 적위 ${s.decDeg}° · 처음 시간각 ${s.h0Hours} h · 경과 ${fmtHM(s.t)} (기준 ${fmtHM(s.refT)}) · 노출 ${EXPOSURES[s.exposureSec] ?? s.exposureSec + '초'} · 가로 시야 ${s.fovDeg}° · 디로테이터 ${s.derotator ? '켬' : '끔'}`, M, M + 30);
    const p = params();
    const gain = 450 * Math.min(10, Math.max(1, s.exposureSec / 60));
    (['eq', 'altaz'] as const).forEach((kind, i) => {
      const x = M + i * (W + GAP), y = M + HEAD;
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      ctx.font = font(14, true);
      ctx.fillStyle = '#eef3fc';
      ctx.fillText(KIND_LABEL[kind], x, y + 2);
      ctx.textAlign = 'right';
      ctx.font = font(13);
      ctx.fillStyle = '#90d4cb';
      ctx.fillText(badgeText(kind), x + W, y + 3);
      ctx.save();
      ctx.translate(x, y + CAP);
      const r = paintCamera(ctx, W, H, kind, p, gain, 12000);
      if (!r.ok) wrapText(ctx, r.msg, W / 2, H / 2, W - 60, 22, '#efc27f', font(15));
      ctx.restore();
    });
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.font = font(11);
    ctx.fillStyle = '#abc0cd';
    ctx.fillText(`모의 별밭(씨앗 ${starfield.seed}) · 실제 하늘 아님 · 대기 굴절·추적 오차 무시 · ${MOUNT_MODEL_VERSION} · BHNB-simulator · ${new Date().toLocaleDateString('ko-KR')}`, M, LH - 9);
    return c;
  }

  async function save(action: string) {
    const out = ui.find('.save-note');
    const name = `mount01-${stamp()}`;
    let ok = false;
    if (action === 'save-png') {
      const blob = await canvasPng(exportCanvas(), exportMeta());
      ok = !!blob && downloadBlob(name + '.png', blob);
      out.textContent = ok ? `${name}.png를 저장했어요 (${W * 2}×${H * 2} 화소 카메라 두 대, 설정 정보 포함).` : 'PNG를 만들지 못했어요.';
    } else if (action === 'save-svg') {
      const c = mountChartSvg(params(), { width: 900, height: 240, title: '0~12시간 동안 대상의 고도와 시차각' });
      const svg = c.svg.replace('<g class="mount-cursor"/>', `<g class="mount-cursor">${mountCursorSvg(c.scale, s.t, s.exposureSec, s.refT)}</g>`);
      ok = downloadFile(name + '.svg', svgWithMeta(svg, exportMeta(), '#06121f'), 'image/svg+xml');
      out.textContent = ok ? `${name}.svg를 저장했어요 (벡터 그래프, 설정 정보 포함).` : 'SVG를 저장하지 못했어요.';
    } else if (action === 'save-json') {
      ok = downloadFile(name + '.json', JSON.stringify(exportMeta(), null, 2), 'application/json');
      out.textContent = ok ? `${name}.json을 저장했어요. 입력값·결과·가정·씨앗·주소가 들어 있어요.` : 'JSON을 저장하지 못했어요.';
    } else if (action === 'copy-link') {
      const url = sceneLink();
      ok = await copyText(url);
      out.textContent = ok ? '이 장면의 주소를 복사했어요. 열면 같은 조건과 시각으로 시작해요.' : `복사하지 못했어요. 이 주소를 직접 복사하세요: ${url}`;
    }
  }

  function draw(force = false) {
    const nowMs = performance.now();
    if (!force && nowMs - lastDraw < 30) return;
    lastDraw = nowMs;
    if (vecDec !== s.decDeg) {
      eqVecs = STARS.map((st) => starEqVec(s.decDeg, st));
      vecDec = s.decDeg;
    }
    const p = params();
    const cap = s.playing ? 600 : 12000; // 멈췄을 때는 천정 근처 30분 노출(약 9 500개)도 0.5화소 조건을 지킨다
    const gain = 450 * Math.min(10, Math.max(1, s.exposureSec / 60));
    drawCamera('eq', p, gain, cap);
    drawCamera('altaz', p, gain, cap);

    // 그래프는 화면 크기 그대로(1:1) 그린다. 큰 화면에서는 카메라·그래프·수치가 한 화면에 들어가도록 높이를 줄인다.
    const width = Math.max(320, Math.min(900, chartBox.clientWidth || 900));
    const height = innerWidth < 1020 ? 200 : Math.max(150, Math.min(220, innerHeight - 740));
    const key = `${s.latDeg}|${s.decDeg}|${s.h0Hours}|${width}|${height}`;
    if (!chart || chart.key !== key) {
      const c = mountChartSvg(p, { width, height, title: '0~12시간 동안 대상의 고도와 시차각' });
      chartBox.innerHTML = c.svg;
      chart = { key, scale: c.scale };
    }
    chartBox.querySelector('.mount-cursor')!.innerHTML = mountCursorSvg(chart.scale, s.t, s.exposureSec, s.refT);

    const m = mountState(p, s.t);
    diagramRow.hidden = !s.showDiagram;
    if (s.showDiagram) drawDiagrams(p, m);
    const ha = ((((m.haDeg + 180) % 360) + 360) % 360) - 180;
    clock.textContent = fmtHM(s.t);
    clockHa.textContent = s.hideNumbers ? '' : `H ${fmtSigned(ha / 15, 2)} h`;
    if (document.activeElement !== slider) slider.value = String(s.t);
    slider.setAttribute('aria-valuetext', fmtHM(s.t));

    const hide = s.hideNumbers, hidden = '숨김';
    const since = rotationSince(p, s.refT, s.t);
    const E = s.exposureSec;
    const st = intervalStatus(p, s.t, s.t + E);
    const exp = E > 0 && !st.belowHorizon && !st.altazLimited ? unwrapPsi(p, s.t, s.t + E) : E === 0 ? { deltaDeg: 0, pathDeg: 0 } : null;
    const reason = (r: typeof since) => (r.ok ? '' : r.reason === 'below-horizon' ? '지평선 아래' : r.reason === 'altaz-limit' ? '천정 근처 (추적 불가)' : '정할 수 없음');
    ui.stats.innerHTML = metrics([
      ['고도', hide ? hidden : m.altDeg.toFixed(2) + '°'],
      ['시차각 q', hide ? hidden : m.q === null ? '정할 수 없음 (천정·천구 극)' : fmtSigned(m.q, 2) + '°'],
      ['기준 이후 시야 회전 (경위대식)', hide ? hidden : since.ok ? fmtSigned(since.deltaDeg, 2) + '°' : reason(since)],
      ['노출 중 시야 회전', hide ? hidden : exp ? fmtSigned(exp.deltaDeg, 3) + '°' + (s.derotator && E > 0 ? ' (디로테이터가 상쇄)' : '') : '—'],
      ['센서 모서리 별의 궤적', hide ? hidden : exp && !s.derotator ? arcLengthPx(R_EDGE, exp.pathDeg).toFixed(1) + ' 화소' : '0 화소'],
    ]);

    ui.find('.preset-note').textContent = presetNote;
    ui.find('.fov-note').textContent = `세로 시야 ${verticalFov(sensor()).toFixed(2)}° (센서 ${W}:${H} 비율에서 계산)`;
    ui.find('.ref-note').textContent = `기준 시각: ${fmtHM(s.refT)}`;
    note.textContent = noteText(m.altDeg, st, since.ok);
  }

  function noteText(alt: number, st: ReturnType<typeof intervalStatus>, tracking: boolean): string {
    if (alt < 0) return '대상이 지평선 아래에 있어요.';
    if (st.belowHorizon) return '노출 도중 대상이 져요. 두 카메라 모두 사진을 만들지 않아요.';
    if (st.altazLimited) return '천정 바로 근처예요. 적도의식은 문제없지만 경위대식은 따라갈 수 없어요.';
    if (!tracking) return '경위대식은 기준 시각 뒤로 추적이 끊겼어요. 두 카메라를 다시 맞춰 보세요.';
    if (s.latDeg === 90 || s.latDeg === -90) return '극에서는 두 가대의 회전축이 같아서 시야가 돌지 않아요.';
    if (s.derotator) return '디로테이터가 센서를 하늘과 함께 돌려서 경위대식 사진도 적도의식과 같아졌어요.';
    if (!tried) return s.exposureSec === 0 ? '두 카메라로 같은 별을 찍은 순간 영상이에요.'
      : `두 카메라로 같은 별을 ${EXPOSURES[String(s.exposureSec)]} 동안 따라가며 찍은 사진이에요.`;
    if (s.exposureSec === 0) return '순간 영상: 별은 점으로 찍혀요. 시간을 옮기면 경위대식 쪽 하늘이 돌아요.';
    return '장노출: 경위대식에서는 가운데 별을 중심으로 둘레의 별이 호를 그려요. 가장자리일수록 호가 길어요.';
  }

  function questions() {
    const q = (title: string, answer: string) => `<details class="inquiry"><summary>${title}</summary><p>${answer}</p></details>`;
    return `<p class="hint">답은 생각해 본 뒤 눌러서 여세요.</p>`
      + q('경위대식 사진에서 별이 호를 그리는 까닭은?', '경위대식은 센서 위쪽이 늘 천정을 향해요. 그런데 대상에서 천구 북극 쪽과 천정 쪽이 이루는 각(시차각 q)은 시간에 따라 바뀌어요. 그래서 센서 위에서 하늘이 가운데 별을 중심으로 돌아요.')
      + q('시야는 언제 가장 빨리 돌까?', '천정 가까이를 지날 때예요. 천정 근처에서는 방위각이 빠르게 변해서 q도 빠르게 변해요. 정확히 천정을 지나면 순간적으로 180° 돌아야 해서 따라갈 수 없어요.')
      + q('적도의식이나 디로테이터는 어떻게 문제를 없앨까?', '적도의식은 한 축을 자전축과 나란히 두고 하늘과 같은 빠르기로 돌려서 센서가 하늘과 함께 돌아요. 필드 디로테이터는 경위대식에서 카메라를 q의 변화만큼 거꾸로 돌려 같은 효과를 내요.');
  }

  return {
    show() {
      setPlaying(false);
      syncControls();
      draw(true);
    },
    hide() { if (s.playing) setPlaying(false); },
    resize() { if (!root.hidden) draw(true); },
    render(dt: number) {
      if (!s.playing) return;
      let next = s.t + Math.min(dt, 0.25) * s.speed;
      if (next >= SPAN) {
        next = SPAN;
        s.t = next;
        setPlaying(false);
        return;
      }
      s.t = next;
      draw();
    },
  };
}

function applyPreset(s: MountLabState, p: Preset, setNote: (n: string) => void) {
  s.latDeg = p.lat;
  s.decDeg = p.dec;
  s.h0Hours = p.h0;
  s.t = p.t ?? 0;
  s.refT = Math.max(0, s.t - (p.id === 'setting' ? 1800 : 0));
  setNote(p.note);
}

const clampNum = (v: string | null, lo: number, hi: number): number | null => {
  if (v === null || v.trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : null;
};

/** 주소의 ?preset=&lat=&dec=&ha=&t=&fov=&exp=&derot= 를 처음 한 번 적용 */
function applyQuery(s: MountLabState, setNote: (n: string) => void) {
  const q = new URLSearchParams(location.search);
  const preset = PRESETS.find((p) => p.id === q.get('preset'));
  if (preset) applyPreset(s, preset, setNote);
  const lat = clampNum(q.get('lat'), -90, 90), dec = clampNum(q.get('dec'), -90, 90), ha = clampNum(q.get('ha'), -12, 12);
  if (lat !== null) s.latDeg = lat;
  if (dec !== null) s.decDeg = dec;
  if (ha !== null) s.h0Hours = ha;
  const t = clampNum(q.get('t'), 0, 12);
  if (t !== null) s.t = s.refT = t * 3600;
  const ref = clampNum(q.get('ref'), 0, 12);
  if (ref !== null) s.refT = ref * 3600;
  const fov = clampNum(q.get('fov'), 0.5, 5);
  if (fov !== null) s.fovDeg = fov;
  const exp = q.get('exp');
  if (exp !== null && exp in EXPOSURES) s.exposureSec = Number(exp);
  const flag = (name: string, key: 'derotator' | 'showAxes' | 'showCross' | 'showGrid' | 'showDiagram') => {
    const v = q.get(name);
    if (v === '1' || v === '0') s[key] = v === '1';
  };
  flag('derot', 'derotator');
  flag('axes', 'showAxes');
  flag('cross', 'showCross');
  flag('grid', 'showGrid');
  flag('diagram', 'showDiagram');
  if (q.get('numbers') === '0') s.hideNumbers = true;
}

/** 캔버스 가운데에 여러 줄 글자 */
function wrapText(ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, maxW: number, lineH: number, color: string, font: string) {
  ctx.font = font;
  const lines: string[] = [];
  let cur = '';
  for (const word of text.split(' ')) {
    const next = cur ? cur + ' ' + word : word;
    if (ctx.measureText(next).width > maxW && cur) {
      lines.push(cur);
      cur = word;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  lines.forEach((l, i) => ctx.fillText(l, cx, cy + (i - (lines.length - 1) / 2) * lineH));
}

function fmtHM(t: number) {
  const m = Math.round(t / 60);
  return `${Math.floor(m / 60)}시간 ${String(m % 60).padStart(2, '0')}분`;
}

function fmtSigned(v: number, d: number) {
  const r = Number(v.toFixed(d));
  return (r < 0 ? '−' : r > 0 ? '+' : '') + Math.abs(r).toFixed(d);
}

