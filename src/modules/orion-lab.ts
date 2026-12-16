// 모듈 D · 모형 실험 ④ DEPTH-01 오리온자리의 깊이
// 거리가 저마다 다른 별이 천구에서 한 평면 그림으로 보이는 과정을 다섯 단계로 따라간다.
// 왼쪽은 우주에서 본 3차원 그림, 오른쪽은 지구에서 본 하늘이며 둘 다 같은 별 위치에서 그린다.
import { newLabId, reportLab } from '../education/lab-report';
import { copyText, downloadFile } from '../education/record';
import {
  ORION_MODEL_VERSION, ORION_STARS, distanceLy, fmtLy, isOrionId, magnitudeAt, measuredLy, orionStar, pairView, rangeLy, roundTwo, sphereRadius,
  type OrionId,
} from '../engine/orion';
import { defaultOrionLab, type AppState } from '../state';
import { canvasPng, downloadBlob, pageBase, sceneUrl, stamp, type ExportMeta } from '../ui/export';
import { EARTH_VIEW, MAX_DIST, MAX_PITCH, MIN_DIST, VIEWS, earthAmount, fitDistance, pathView, type View, type ViewId } from '../views/orion-camera';
import { ORION_COLORS, drawSky, drawSpace, pickStar, type OrionScene, type StarHit } from '../views/orion-view';
import { button, labLayout, metrics, rows, section, select } from './lab-ui';
import type { LabPage } from './types';

const STEPS = ['지구에서', '옆에서', '시선 긋기', '천구에 비추기', '다시 지구로'];
const LAST = STEPS.length - 1;
const SPEEDS: [number, string][] = [[0.12, '천천히'], [0.25, '보통'], [0.5, '빠르게']];
const VIEW_NAMES: Record<ViewId, string> = { earth: '지구에서', oblique: '비스듬히', side: '옆에서', top: '위에서' };
const CHECKS = ['autoPause', 'showReal', 'showFloor', 'showError', 'showNames', 'hideNumbers'] as const;
const MIN_LY = 50;
const EQUAL_LY = 800;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const wrap = (deg: number) => ((deg + 540) % 360 + 360) % 360 - 180;
const signed = (v: number, digits: number) => (v < 0 ? '−' : '+') + Math.abs(v).toFixed(digits);
/** 받침에 따라 조사를 고른다 */
const josa = (word: string, withFinal: string, without: string) =>
  word + ((word.charCodeAt(word.length - 1) - 0xac00) % 28 ? withFinal : without);

export function createOrionLab(state: AppState, root: HTMLElement): LabPage {
  const s = state.orionLab;
  // 지구를 떠나기 전에 고른 예측만 알린다. 떠난 뒤에 바꾼 것은 예측이 아니다
  let labId = newLabId(), early = false, told = false;
  applyQuery(s);
  const ui = labLayout(root, change, click);
  ui.heading(
    '오리온자리의 깊이',
    '오리온자리의 별들은 지구에서 저마다 다른 거리에 있어요. 그런데 왜 한 평면에 그린 그림처럼 보일까요?',
    `<ul class="model-badges" aria-label="모형의 가정">
      <li>별의 방향과 거리 비율은 실제</li><li>별 크기는 밝기 표시</li><li>지구 크기와 천구 반지름은 그림용</li>
    </ul>`,
  );
  const key = (color: string, text: string, style = '') => `<span><i class="${style}" style="border-color:${color}"></i>${text}</span>`;
  ui.stage.innerHTML = `<div class="orion-views">
      <figure class="orion-space"><figcaption><span>우주에서 본 모습 · 3차원</span><small>끌어서 돌리기 · 휠로 확대 · 별을 눌러 고르기</small></figcaption>
        <canvas tabindex="0" role="img" aria-label="지구와 오리온자리 여덟 별의 3차원 배치. 끌거나 방향키로 돌리고 더하기·빼기 키로 확대합니다."></canvas>
        <div class="orion-key">${key(ORION_COLORS.real, '실제 별을 이은 선')}${key(ORION_COLORS.sight, '지구에서 본 시선')}${key(ORION_COLORS.flat, '천구에 비친 모습')}${key(ORION_COLORS.pair, '두 별의 실제 간격', 'dot-line')}</div>
      </figure>
      <figure class="orion-sky"><figcaption><span>지구에서 본 하늘 · 평면</span></figcaption>
        <canvas role="img" aria-label="지구에서 본 오리온자리"></canvas>
        <p class="sky-note"></p>
      </figure>
    </div>
    <p class="day-event" aria-live="polite"></p>`;
  const starOptions = Object.fromEntries(ORION_STARS.map((x) => [x.id, x.ko]));
  const guessOptions = { '': '고르세요', ...starOptions };
  ui.panel.innerHTML = section('먼저 예측해 보세요',
    `<p class="hint">하늘의 모습만 보고 골라 보세요. 지구를 떠나면 답을 확인할 수 있어요.</p>`
    + select('guessNear', '가장 가까운 별', s.guessNear, guessOptions)
    + select('guessFar', '가장 먼 별', s.guessFar, guessOptions)
    + `<p class="hint guess-result" aria-live="polite"></p>`)
    + section('단계로 가기',
      `<div class="orion-steps">${STEPS.map((name, i) => button('step-' + i, `<span>${i + 1}</span>${name}`)).join('')}</div>
      <label class="lab-check"><input type="checkbox" data-key="autoPause" /> 단계마다 저절로 멈추기</label>`)
    + section('보는 곳', `<div class="seg" role="group" aria-label="보는 곳">${Object.entries(VIEW_NAMES).map(([id, name]) => button('view-' + id, name)).join('')}</div>`)
    + section('별과 거리',
      `<div class="orion-list" role="group" aria-label="별 고르기">${ORION_STARS.map((x) =>
        button('star-' + x.id, `<span class="name">${x.ko} <small>${x.bayer}</small></span><span class="bar"><i></i></span><span class="ly"></span>`)).join('')}</div>`
      + select('compare', '비교할 별', s.compare, starOptions)
      + `<div class="orion-detail"></div>`)
    + `<section class="orion-move"><h3>거리를 바꿔 보기</h3>
      <label class="row col"><span class="move-label"></span><output></output>
        <input type="range" data-key="moveLy" data-unit="광년" min="${MIN_LY}" step="10" /></label>
      <p class="hint move-note" aria-live="polite"></p>
      <div class="lab-buttons">${button('equal', `모두 ${EQUAL_LY}광년으로`)}${button('restore', '실제 거리로')}</div></section>`
    + section('보이기',
      `<label class="lab-check"><input type="checkbox" data-key="showReal" /> 실제 별을 이은 선</label>
      <label class="lab-check"><input type="checkbox" data-key="showFloor" /> 거리 눈금 (천구 적도면)</label>
      <label class="lab-check"><input type="checkbox" data-key="showNames" /> 별 이름</label>
      <label class="lab-check"><input type="checkbox" data-key="showError" /> 거리의 오차 범위</label>`
      + select('source', '거리 자료', s.source, { modern: '최근 연구값', hipparcos: '히파르코스 시차만' })
      + `<p class="hint source-note"></p>`)
    + section('탐구 질문', questions())
    + section('교사용', teacherNotes());

  const spaceCanvas = ui.find('.orion-space canvas') as HTMLCanvasElement;
  const skyCanvas = ui.find('.orion-sky canvas') as HTMLCanvasElement;
  const eventLine = ui.find('.day-event');
  const moveRange = ui.find('[data-key="moveLy"]') as HTMLInputElement;
  const footer = document.getElementById('orion-timeline')!;
  const icon = (id: string) => document.getElementById(id)!.innerHTML;
  footer.innerHTML = `<div class="model-clock"><span>단계</span><strong></strong></div>
    <div class="transport">
      <button class="plain" data-jump="-1" title="이전 단계" aria-label="이전 단계">${icon('step-back')}</button>
      <button class="play">${icon('play')}</button>
      <button class="plain" data-jump="1" title="다음 단계" aria-label="다음 단계">${icon('step-fwd')}</button>
      <select aria-label="재생 속도">${SPEEDS.map(([v, n]) => `<option value="${v}">${n}</option>`).join('')}</select>
    </div>
    <div class="model-track">
      <input type="range" min="0" max="${LAST}" step="0.01" aria-label="단계" />
      <div class="model-marks orion-marks" aria-hidden="true">${STEPS.map((name, i) => `<span style="left:${(100 * i) / LAST}%">${name}</span>`).join('')}</div>
    </div>
    <button class="model-reset" title="처음 상태로">초기화</button>`;
  const clock = footer.querySelector('.model-clock strong')!;
  const play = footer.querySelector<HTMLButtonElement>('.play')!;
  const speed = footer.querySelector('select')!;
  const slider = footer.querySelector<HTMLInputElement>('input[type=range]')!;
  const still = matchMedia('(prefers-reduced-motion: reduce)');

  const radius = () => sphereRadius(s.source);
  const lyOf = (id: OrionId) => distanceLy(orionStar(id), s.source, s.moved);
  const showLy = () => s.revealed && !s.hideNumbers;
  let spaceHits: StarHit[] = [], skyHits: StarHit[] = [];
  let dirty = true;

  // ---------- 카메라 ----------

  let fitted: { key: string; view: View } | null = null;
  /** 화면 크기에 맞춘 시점 */
  function preset(id: ViewId): View {
    if (id === 'earth') return EARTH_VIEW;
    const w = spaceCanvas.clientWidth || 800, h = spaceCanvas.clientHeight || 500;
    const key = [id, radius(), w, h].join();
    if (fitted?.key !== key) fitted = { key, view: { ...VIEWS[id], dist: fitDistance(VIEWS[id], radius(), w, h) } };
    return fitted.view;
  }
  /** 지금 카메라가 가야 할 곳. 사용자가 돌린 시점이면 그대로 둔다 */
  const goal = (): View | null => (s.camera === 'free' ? null : s.camera === 'auto' ? pathView(s.step, preset('oblique')) : preset(s.camera));

  /** 목표 시점으로 부드럽게 다가간다. 움직였으면 true */
  function glide(dt: number): boolean {
    const g = goal();
    if (!g) return false;
    const dy = wrap(g.yaw - s.view.yaw), dp = g.pitch - s.view.pitch, dd = g.dist - s.view.dist;
    if (!dy && !dp && !dd) return false;
    const f = still.matches ? 1 : 1 - Math.exp(-dt * 7);
    if (f >= 1 || (Math.abs(dy) < 0.03 && Math.abs(dp) < 0.03 && Math.abs(dd) < 0.001)) s.view = { ...g };
    else s.view = { yaw: s.view.yaw + dy * f, pitch: s.view.pitch + dp * f, dist: s.view.dist + dd * f };
    checkRevealed();
    return true;
  }
  function checkRevealed() {
    if (s.revealed || earthAmount(s.view, radius()) > 0.5) return;
    s.revealed = true;
    sync();
  }

  function turn(dx: number, dy: number, zoom = 1) {
    s.camera = 'free';
    s.view = {
      yaw: wrap(s.view.yaw + dx),
      pitch: clamp(s.view.pitch + dy, -MAX_PITCH, MAX_PITCH),
      dist: clamp(s.view.dist * zoom, MIN_DIST, MAX_DIST),
    };
    checkRevealed();
    syncView();
    dirty = true;
  }

  const pointers = new Map<number, { x: number; y: number }>();
  let dragged = 0;
  spaceCanvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (!pointers.size) dragged = 0;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    spaceCanvas.setPointerCapture(e.pointerId);
  });
  const pinch = () => {
    const [a, b] = [...pointers.values()];
    return b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  spaceCanvas.addEventListener('pointermove', (e) => {
    const last = pointers.get(e.pointerId);
    if (!last) return;
    const before = pinch();
    const dx = e.clientX - last.x, dy = e.clientY - last.y;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    dragged += Math.hypot(dx, dy);
    if (dragged < 4) return;
    if (pointers.size === 1) turn(-dx * 0.35, dy * 0.35);
    else if (before > 0 && pinch() > 0) turn(0, 0, before / pinch());
  });
  const release = (e: PointerEvent) => {
    if (pointers.delete(e.pointerId) && e.type === 'pointerup' && dragged < 4) pick(spaceCanvas, spaceHits, e);
  };
  spaceCanvas.addEventListener('pointerup', release);
  spaceCanvas.addEventListener('pointercancel', release);
  skyCanvas.addEventListener('click', (e) => pick(skyCanvas, skyHits, e));
  function pick(canvas: HTMLCanvasElement, hits: StarHit[], e: MouseEvent) {
    const r = canvas.getBoundingClientRect();
    const id = pickStar(hits, e.clientX - r.left, e.clientY - r.top);
    if (id) choose(id);
  }
  spaceCanvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    turn(0, 0, Math.exp(clamp(e.deltaY, -60, 60) * 0.002));
  }, { passive: false });
  spaceCanvas.addEventListener('keydown', (e) => {
    const moves: Record<string, [number, number, number?]> = {
      ArrowLeft: [-6, 0], ArrowRight: [6, 0], ArrowUp: [0, 6], ArrowDown: [0, -6], '+': [0, 0, 0.88], '=': [0, 0, 0.88], '-': [0, 0, 1.14],
    };
    const m = moves[e.key];
    if (!m || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    turn(...m);
  });

  // ---------- 조작 ----------

  function setPlaying(on: boolean) {
    s.playing = on;
    play.classList.toggle('playing', on);
    const action = on ? '일시 정지' : '재생';
    play.title = action + ' (스페이스 바)';
    play.setAttribute('aria-label', action);
  }

  /** 단계를 옮긴다. 지구와 바깥을 오가는 구간에서는 카메라가 단계를 따라간다 */
  function seek(step: number, follow = false) {
    s.step = clamp(step, 0, LAST);
    if (follow || s.step < 1 || s.step > 3 || s.camera === 'earth') s.camera = 'auto';
    syncStep();
    syncView();
    dirty = true;
  }

  function choose(id: OrionId) {
    if (id === s.compare) s.compare = s.selected;
    s.selected = id;
    sync();
  }

  function change(key: string, value: string) {
    const input = root.querySelector<HTMLInputElement>(`[data-key="${key}"]`);
    if ((CHECKS as readonly string[]).includes(key)) s[key as (typeof CHECKS)[number]] = !!input?.checked;
    else if (key === 'guessNear' || key === 'guessFar') s[key] = isOrionId(value) ? value : '';
    else if (key === 'compare' && isOrionId(value)) {
      if (value === s.selected) s.selected = s.compare;
      s.compare = value;
    } else if (key === 'source') {
      s.source = value === 'hipparcos' ? 'hipparcos' : 'modern';
      s.moved = {};
    } else if (key === 'moveLy') s.moved = { ...s.moved, [s.selected]: Number(value) };
    sync();
  }

  function click(action: string) {
    const [kind, value] = action.split('-');
    if (kind === 'save' || action === 'copy-link') void save(action);
    else if (kind === 'step') {
      setPlaying(false);
      seek(Number(value), true);
    } else if (kind === 'view') {
      s.camera = value as ViewId;
      syncView();
      dirty = true;
    } else if (kind === 'star' && isOrionId(value)) choose(value);
    else if (action === 'equal' || action === 'restore') {
      s.moved = action === 'equal' ? Object.fromEntries(ORION_STARS.map((x) => [x.id, EQUAL_LY])) : {};
      sync();
    }
  }

  footer.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>('button');
    if (!b) return;
    if (b === play) {
      if (!s.playing && s.step >= LAST) seek(0, true);
      setPlaying(!s.playing);
    } else if (b.dataset.jump) {
      setPlaying(false);
      seek(b.dataset.jump === '1' ? Math.floor(s.step + 1e-6) + 1 : Math.ceil(s.step - 1e-6) - 1, true);
    } else if (b.classList.contains('model-reset')) {
      Object.assign(s, defaultOrionLab(), { hideNumbers: s.hideNumbers });
      setPlaying(false);
      sync();
    }
  });
  speed.onchange = () => { s.speed = Number(speed.value); };
  slider.oninput = () => {
    setPlaying(false);
    seek(slider.valueAsNumber);
  };
  window.addEventListener('keydown', (e) => {
    if (footer.hidden || e.code !== 'Space' || e.repeat || document.querySelector('dialog[open]')) return;
    if ((e.target as Element)?.closest('input,select,button,summary,a,textarea,[contenteditable]')) return;
    e.preventDefault();
    play.click();
  });

  // ---------- 화면 맞추기 ----------

  const mark = (b: HTMLElement, on: boolean) => {
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  };

  function eventText(): string {
    const p = s.step;
    if (p === 0) return '지구에서 본 오리온자리예요. 별들이 한 천장에 나란히 붙어 있는 것처럼 보이죠? 재생을 눌러 지구를 떠나 보세요.';
    if (p < 1) return '지구를 떠나 옆으로 가고 있어요. 별자리 모양이 어떻게 달라지나요?';
    if (p === 1) {
      const sorted = [...ORION_STARS].sort((a, b) => lyOf(a.id) - lyOf(b.id));
      const near = sorted[0], far = sorted[sorted.length - 1];
      const ratio = lyOf(far.id) / lyOf(near.id);
      if (ratio < 1.05) return '지금은 모든 별을 같은 거리에 두었어요. 옆에서 보아도 별자리가 거의 납작해요.';
      return s.hideNumbers ? `옆에서 보니 별마다 거리가 달라요. ${josa(near.ko, '이', '가')} 가장 가깝고 ${josa(far.ko, '이', '가')} 가장 멀어요.`
        : `옆에서 보니 별마다 거리가 달라요. 가장 먼 ${josa(far.ko, '은', '는')} 가장 가까운 ${near.ko}보다 ${ratio.toFixed(1)}배 멀리 있어요.`;
    }
    if (p < 2) return '지구에서 별마다 시선을 그어요. 별빛은 이 길을 거꾸로 따라와 지구에 닿아요.';
    if (p === 2) return '눈으로는 별이 어느 방향에 있는지만 알 수 있어요. 그 시선 위의 어디쯤에 있는지는 알 수 없어요.';
    if (p < 3) return '별을 시선 방향 그대로 천구까지 옮겨요. 지구에서 본 방향은 조금도 바뀌지 않아요.';
    if (p === 3) return '천구는 방향만 나타내려고 그린 상상의 구예요. 거리가 사라지고 방향만 남으니 납작한 별자리 그림이 되었어요.';
    if (p < LAST) return '다시 지구로 돌아가요. 노란 선과 파란 선이 어떻게 되는지 보세요.';
    return '지구에서 보면 실제 별(노랑)과 천구에 비친 별(파랑)이 한 점에 겹쳐요. 그래서 거리가 달라도 한 평면에 있는 것처럼 보여요.';
  }

  function syncStep() {
    // 움직이는 동안에는 지금 향하고 있는 단계를 적는다
    const at = Math.ceil(s.step - 1e-6);
    clock.textContent = `${at + 1} ${STEPS[at]}`;
    if (document.activeElement !== slider) slider.value = String(s.step);
    slider.setAttribute('aria-valuetext', STEPS[at]);
    const text = eventText();
    if (eventLine.textContent !== text) eventLine.textContent = text;
    for (const b of root.querySelectorAll<HTMLButtonElement>('[data-action^="step-"]')) mark(b, b.dataset.action === 'step-' + s.step);
  }
  function syncView() {
    const auto = s.step === 0 || s.step === LAST ? 'earth' : s.step >= 1 && s.step <= 3 ? 'oblique' : '';
    const shown = s.camera === 'auto' ? auto : s.camera;
    for (const b of root.querySelectorAll<HTMLButtonElement>('[data-action^="view-"]')) mark(b, b.dataset.action === 'view-' + shown);
  }

  function guessText(): string {
    if (!s.guessNear && !s.guessFar) return '';
    if (!s.revealed) return '좋아요. 재생을 눌러 지구를 떠나 확인해 보세요.';
    const sorted = [...ORION_STARS].sort((a, b) => measuredLy(a, s.source) - measuredLy(b, s.source));
    const line = (name: string, guess: OrionId | '', real: OrionId) =>
      !guess ? '' : `${name} 별은 ${orionStar(real).ko}${guess === real ? '. 예측이 맞았어요. ' : ` (내 예측은 ${orionStar(guess).ko}). `}`;
    return (line('가장 가까운', s.guessNear, sorted[0].id) + line('가장 먼', s.guessFar, sorted[sorted.length - 1].id)).trim();
  }

  /** [수업 모드] 예측과 결과를 알린다. 수업 모드가 아니면 아무 일도 하지 않는다 */
  function reportGuess() {
    if (!s.revealed) {
      if (told) labId = newLabId();
      told = false;
      early = !!(s.guessNear || s.guessFar);
    }
    if (!early || told) return;
    told = s.revealed;
    const name = (id: OrionId | '') => (id ? orionStar(id).ko : '고르지 않음');
    const sorted = [...ORION_STARS].sort((a, b) => measuredLy(a, s.source) - measuredLy(b, s.source));
    const near = sorted[0].id, far = sorted[sorted.length - 1].id;
    reportLab({
      recordId: labId, lab: 'orion', title: '오리온자리의 깊이', status: s.revealed ? 'completed' : 'in-progress',
      stage: s.revealed ? '지구를 떠나 확인함' : '지구에서 예측하는 중',
      prediction: `가장 가까운 별 ${name(s.guessNear)} · 가장 먼 별 ${name(s.guessFar)}`, reason: '',
      actual: s.revealed ? `가장 가까운 별 ${name(near)} · 가장 먼 별 ${name(far)}` : '',
      match: s.revealed ? s.guessNear === near && s.guessFar === far : null, revision: '',
    });
  }

  /** 단계와 상관없는 값(별, 거리, 선택 항목)까지 모두 맞춘다 */
  function sync() {
    reportGuess();
    const a = orionStar(s.selected), b = orionStar(s.compare);
    const la = lyOf(a.id), lb = lyOf(b.id);
    const measured = measuredLy(a, s.source);
    const moved = s.moved[a.id] !== undefined;
    const mag = magnitudeAt(a, measured, la);
    const num = (ly: number) => (s.hideNumbers ? '숨김' : s.revealed ? fmtLy(ly) + '광년' : '?');
    for (const k of CHECKS) (ui.find(`[data-key="${k}"]`) as HTMLInputElement).checked = s[k];
    for (const k of ['guessNear', 'guessFar', 'compare', 'source'] as const) (ui.find(`[data-key="${k}"]`) as HTMLSelectElement).value = s[k];
    speed.value = String(s.speed);
    ui.find('.guess-result').textContent = guessText();

    // 별 목록: 지구를 떠나기 전에는 거리를 감춘다
    const most = Math.max(...ORION_STARS.map((x) => lyOf(x.id)));
    for (const x of ORION_STARS) {
      const el = ui.find(`[data-action="star-${x.id}"]`);
      mark(el, x.id === s.selected);
      el.classList.toggle('compare', x.id === s.compare);
      el.querySelector<HTMLElement>('.bar i')!.style.width = s.revealed ? (100 * lyOf(x.id)) / most + '%' : '0';
      el.querySelector('.ly')!.textContent = num(lyOf(x.id));
    }
    const [lo, hi] = rangeLy(a, s.source);
    ui.find('.orion-detail').innerHTML = showLy()
      ? rows([
        ['측정한 거리', `${fmtLy(measured)}광년 (${a.distance[s.source].pc.toFixed(0)} pc)`],
        ['오차 범위', `${fmtLy(lo)}~${fmtLy(hi)}광년`],
        ['근거', a.distance[s.source].source],
      ]) + `<p class="hint">지금 보는 ${a.ko}의 빛은 약 ${roundTwo(measured).toLocaleString('ko-KR')}년 전에 떠난 빛이에요.</p>`
      : `<p class="hint">${s.hideNumbers ? '거리 수치를 숨겼어요.' : '지구를 떠나면 거리를 보여 줘요.'}</p>`;

    // 거리 바꿔 보기
    ui.find('.orion-move').hidden = !s.revealed;
    ui.find('.move-label').textContent = `${a.ko}의 거리`;
    moveRange.max = String(radius() - 100);
    moveRange.value = String(Math.round(la));
    moveRange.closest('label')!.querySelector('output')!.textContent = num(la);
    const dm = mag - a.mag;
    const change = Math.abs(dm) < 0.05 ? '' : ` 다만 ${s.hideNumbers ? '' : Math.abs(dm).toFixed(1) + '등급 '}${dm > 0 ? '어두워' : '밝아'}졌어요.`;
    ui.find('.move-note').textContent = moved
      ? `${s.hideNumbers ? '거리를 바꿨지만' : `실제 거리의 ${(la / measured).toFixed(1)}배에 두었지만`} 하늘에서의 자리는 그대로예요.${change}`
      : '별을 시선 방향으로 앞뒤로 옮겨 보세요. 하늘 그림에서 별의 자리가 바뀔까요?';
    (ui.find('[data-action="restore"]') as HTMLButtonElement).disabled = !Object.keys(s.moved).length;
    ui.find('.source-note').textContent = s.source === 'modern'
      ? '별마다 최근 연구에서 구한 거리예요. 삼태성은 실제로도 거의 같은 거리에 있어요.'
      : '위성 하나로 잰 시차만 썼어요. 먼 별은 시차가 작아 오차가 커요. 삼태성의 거리가 제각각인 것은 주로 이 오차 때문이에요.';
    ui.find('.sky-note').textContent = Object.keys(s.moved).length
      ? '거리를 바꿔도 별의 자리는 그대로예요. 밝기만 달라져요.' : '어느 단계에서도 이 그림은 바뀌지 않아요.';

    const pair = pairView(a, la, b, lb);
    ui.stats.innerHTML = metrics([
      [`${a.ko}까지의 거리`, num(la)],
      [`${b.ko}까지의 거리`, num(lb)],
      ['하늘에서 벌어진 각', pair.angleDeg.toFixed(1) + '°'],
      ['실제로 떨어진 거리', num(pair.separationLy)],
      [`${a.ko} 겉보기 등급`, mag.toFixed(1) + (moved && Math.abs(dm) >= 0.05 ? ` (${signed(dm, 1)})` : '')],
    ]);
    syncStep();
    syncView();
    dirty = true;
  }

  const scene = (): OrionScene => ({
    source: s.source, moved: s.moved, step: s.step, view: s.view, selected: s.selected, compare: s.compare,
    showReal: s.showReal, showFloor: s.showFloor, showError: s.showError, showNames: s.showNames, showDistance: showLy(),
  });
  function draw() {
    dirty = false;
    spaceHits = drawSpace(spaceCanvas, scene());
    skyHits = drawSky(skyCanvas, scene());
  }
  /** 움직임 없이 목표 시점으로 바로 간다 */
  function snap() {
    const g = goal();
    if (g) s.view = { ...g };
    checkRevealed();
    draw();
  }

  // ---------- 교재용 저장 ----------

  function sceneLink(): string {
    const r = (v: number) => Number(v.toFixed(3));
    return sceneUrl(pageBase(), {
      step: s.step ? r(s.step) : null,
      star: s.selected, compare: s.compare,
      source: s.source === 'modern' ? null : s.source,
      moved: Object.entries(s.moved).map(([id, ly]) => `${id}:${Math.round(ly)}`).join(',') || null,
      view: s.camera === 'auto' ? null : s.camera === 'free' ? [s.view.yaw, s.view.pitch, s.view.dist].map(r).join(',') : s.camera,
      error: s.showError ? 1 : null, floor: s.showFloor ? null : 0, lines: s.showReal ? null : 0, names: s.showNames ? null : 0,
      numbers: s.hideNumbers ? 0 : null,
    }, '#D/orion-depth');
  }

  function exportMeta(): ExportMeta {
    const r = (v: number, d = 3) => Number(v.toFixed(d));
    const a = orionStar(s.selected), b = orionStar(s.compare);
    const pair = pairView(a, lyOf(a.id), b, lyOf(b.id));
    return {
      app: 'BHNB-simulator',
      experiment: 'DEPTH-01',
      modelVersion: ORION_MODEL_VERSION,
      created: new Date().toISOString(),
      inputs: {
        step: r(s.step), distanceSource: s.source, selected: a.id, compare: b.id, movedLy: { ...s.moved },
        view: { yawDeg: r(s.view.yaw), pitchDeg: r(s.view.pitch), distance: r(s.view.dist) }, sphereRadiusLy: radius(),
      },
      results: {
        angleDeg: r(pair.angleDeg, 4), separationLy: r(pair.separationLy, 1), selectedMagnitude: r(magnitudeAt(a, measuredLy(a, s.source), lyOf(a.id))),
        stars: ORION_STARS.map((x) => ({
          id: x.id, hip: x.hip, name: x.ko, distanceLy: r(lyOf(x.id), 1), measuredLy: r(measuredLy(x, s.source), 1),
          rangeLy: rangeLy(x, s.source).map((v) => r(v, 1)), reference: x.distance[s.source].source,
        })),
      },
      assumptions: [
        '별의 방향은 히파르코스 기반 별 목록(J2000), 거리는 별마다 적은 자료',
        '천구의 반지름과 지구의 크기는 그림용이며 물리적인 뜻이 없음',
        '별의 크기는 지구에서 본 밝기를 나타냄',
        '거리를 바꾼 별의 밝기는 같은 광도로 계산 (성간 소광 없음)',
        ...(Object.keys(s.moved).length ? ['일부 별의 거리는 사용자가 바꾼 가상의 값임'] : []),
      ],
      url: sceneLink(),
    };
  }

  function exportCanvas(): HTMLCanvasElement {
    const S = 2, M = 24, HEAD = 56, CAP = 24, FOOT = 30, GAP = 20, VH = 520, W1 = 900, W2 = 380;
    const LW = M * 2 + W1 + GAP + W2, LH = M + HEAD + CAP + VH + FOOT;
    const c = document.createElement('canvas');
    c.width = LW * S;
    c.height = LH * S;
    const ctx = c.getContext('2d')!;
    ctx.setTransform(S, 0, 0, S, 0, 0);
    ctx.fillStyle = ORION_COLORS.bg;
    ctx.fillRect(0, 0, LW, LH);
    const font = (px: number, bold = false) => `${bold ? '600 ' : ''}${px}px 'Segoe UI', Pretendard, 'Noto Sans KR', 'Malgun Gothic', sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = font(19, true);
    ctx.fillStyle = ORION_COLORS.text;
    ctx.fillText('오리온자리의 깊이' + (Object.keys(s.moved).length ? ' (일부 거리는 가상의 값)' : ''), M, M);
    ctx.font = font(13);
    ctx.fillStyle = ORION_COLORS.muted;
    ctx.fillText(`${clock.textContent} · 거리 자료: ${s.source === 'modern' ? '별마다 최근 연구값' : '히파르코스 시차'} · 노랑은 실제 별, 파랑은 천구에 비친 모습 · 천구 반지름은 그림용`, M, M + 30);
    const views: [string, number, number, (cv: HTMLCanvasElement) => void][] = [
      ['우주에서 본 모습', M, W1, (cv) => drawSpace(cv, { ...scene(), size: { w: W1, h: VH, scale: S } })],
      ['지구에서 본 하늘', M + W1 + GAP, W2, (cv) => drawSky(cv, { ...scene(), size: { w: W2, h: VH, scale: S } })],
    ];
    for (const [caption, x, w, paint] of views) {
      const y = M + HEAD;
      ctx.fillText(caption, x, y + 2);
      const cv = document.createElement('canvas');
      paint(cv);
      ctx.drawImage(cv, x, y + CAP, w, VH);
      ctx.strokeStyle = '#293849';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + CAP + 0.5, w - 1, VH - 1);
    }
    ctx.textBaseline = 'bottom';
    ctx.font = font(11);
    ctx.fillText(`${ORION_MODEL_VERSION} · BHNB-simulator · ${new Date().toLocaleDateString('ko-KR')}`, M, LH - 9);
    return c;
  }

  async function save(action: string) {
    const out = ui.find('.save-note');
    const name = `depth01-${stamp()}`;
    let ok = false;
    if (action === 'save-png') {
      const blob = await canvasPng(exportCanvas(), exportMeta());
      ok = !!blob && downloadBlob(name + '.png', blob);
      out.textContent = ok ? `${name}.png 를 저장했어요 (2배 해상도, 설정 정보 포함).` : 'PNG를 만들지 못했어요.';
    } else if (action === 'save-json') {
      ok = downloadFile(name + '.json', JSON.stringify(exportMeta(), null, 2), 'application/json');
      out.textContent = ok ? `${name}.json 을 저장했어요. 별마다 쓴 거리와 근거가 들어 있어요.` : 'JSON을 저장하지 못했어요.';
    } else if (action === 'copy-link') {
      const url = sceneLink();
      ok = await copyText(url);
      out.textContent = ok ? '이 장면의 주소를 복사했어요. 열면 같은 단계와 시점으로 시작해요.' : `복사하지 못했어요. 이 주소를 직접 복사하세요: ${url}`;
    }
  }

  return {
    show() {
      setPlaying(false);
      sync();
      snap();
    },
    hide() {
      setPlaying(false);
      pointers.clear();
    },
    resize() { if (!root.hidden) snap(); },
    render(dt: number) {
      const t = Math.min(dt, 0.25);
      if (s.playing) {
        let next = s.step + t * s.speed;
        const stop = Math.floor(s.step + 1e-6) + 1;
        // 더하기를 되풀이한 값이 1.9999999처럼 단계 바로 앞에 떨어져도 그 단계에서 멈춘다
        if (next > stop - 1e-6 && (s.autoPause || stop >= LAST)) {
          next = stop;
          setPlaying(false);
        }
        seek(next);
      }
      if (glide(t)) dirty = true;
      if (dirty) draw();
    },
  };
}

function questions(): string {
  const q = (title: string, answer: string) => `<details class="inquiry"><summary>${title}</summary><p>${answer}</p></details>`;
  const pair = (x: OrionId, y: OrionId) => {
    const a = orionStar(x), b = orionStar(y);
    const v = pairView(a, measuredLy(a, 'modern'), b, measuredLy(b, 'modern'));
    return `하늘에서 ${v.angleDeg.toFixed(0)}° 떨어져 있고 실제 간격은 약 ${roundTwo(v.separationLy).toLocaleString('ko-KR')}광년`;
  };
  return `<p class="hint">답은 생각해 본 뒤 눌러서 여세요.</p>`
    + q('밝은 별이 가까운 별일까?', '꼭 그렇지는 않아요. 리겔은 벨라트릭스보다 세 배 넘게 멀지만 더 밝게 보여요. 별이 실제로 내는 빛의 양이 저마다 다르기 때문이에요.')
    + q('하늘에서 가까이 보이면 실제로도 가까울까?', `그렇지 않을 때가 많아요. 베텔게우스와 리겔은 ${pair('betelgeuse', 'rigel')}이에요. 벨라트릭스와 민타카는 ${pair('bellatrix', 'mintaka')}이에요. 다만 삼태성처럼 실제로도 이웃인 별도 있어요.`)
    + q('다른 별에서 보아도 오리온자리 모양이 같을까?', '아니에요. 지구를 떠나 옆으로 갔을 때처럼 별자리 모양은 보는 곳에 따라 달라져요. 다만 태양계 안에서 옮겨 다니는 정도로는 별까지의 거리에 비해 아주 조금 움직인 것이라 거의 같아 보여요.')
    + q('그럼 별까지의 거리는 어떻게 알까?', '한 곳에서 본 방향만으로는 알 수 없어요. 지구가 공전하면서 보는 곳이 달라질 때 별의 방향이 조금 바뀌는 연주시차를 재거나, 별의 실제 밝기를 추정해 겉보기 밝기와 비교해요.');
}

function teacherNotes(): string {
  return `<label class="lab-check"><input type="checkbox" data-key="hideNumbers" /> 거리 수치 숨기기</label>
    <details class="teacher-notes"><summary>교사용 설명 (자료와 가정)</summary>
      <p>별의 방향은 앱의 별 목록(히파르코스 기반, J2000), 거리는 별마다 아래 자료를 씁니다. 1 pc = 3.2616광년입니다.</p>
      <ul>${ORION_STARS.map((x) => `<li>${x.ko}: ${x.distance.modern.pc.toFixed(0)} pc, ${x.distance.modern.source}</li>`).join('')}</ul>
      <p>삼태성과 메이사는 멀어서 히파르코스 시차의 오차가 큽니다. 알닐람은 1.65 ± 0.45 밀리각초로 거리로 바꾸면 약 2,000광년이지만, 최근 연구(384 ± 8 pc)로는 약 1,250광년입니다. 거리 자료를 <b>히파르코스 시차만</b>으로 바꾸고 오차 범위를 켜면 비교할 수 있습니다.</p>
      <p>베텔게우스도 연구마다 다릅니다(히파르코스 153 pc, 전파 관측을 더한 값 222 pc, 맥동 모형 168 pc). 알니탁은 궤도로 구한 거리(294 ± 21 pc)와 분광 측광 거리(387 ± 54 pc)가 다릅니다. 여기서는 오리온 OB1 성협의 거리와 맞는 뒤의 값을 씁니다. 메이사는 이 별이 속한 성단의 거리입니다.</p>
      <p>천구는 방향만 나타내는 상상의 구입니다. 그림의 반지름은 별이 모두 안에 들어오게 정한 값이며 물리적인 뜻이 없습니다. 거리를 바꾼 별의 밝기는 광도가 같다고 보고 거리의 제곱에 반비례하게 계산했고, 성간 소광과 별의 고유 운동은 넣지 않았습니다.</p>
    </details>
    <p class="field-label">교재용 저장</p>
    <div class="lab-buttons">${button('save-png', '두 그림 PNG')}${button('save-json', '설정 JSON')}${button('copy-link', '이 장면 주소 복사')}</div>
    <p class="hint save-note" aria-live="polite"></p>`;
}

/** 주소의 ?step=3&star=rigel 같은 장면을 처음 한 번 적용 */
function applyQuery(s: AppState['orionLab']) {
  const q = new URLSearchParams(location.search);
  const step = Number(q.get('step'));
  if (q.get('step') && Number.isFinite(step)) s.step = clamp(step, 0, LAST);
  // 지구를 떠난 뒤의 장면이면 거리를 이미 본 것으로 친다
  if (s.step >= 1) s.revealed = true;
  const star = q.get('star'), compare = q.get('compare');
  if (isOrionId(star)) {
    if (star === s.compare) s.compare = s.selected;
    s.selected = star;
  }
  if (isOrionId(compare) && compare !== s.selected) s.compare = compare;
  if (q.get('source') === 'hipparcos') s.source = 'hipparcos';
  for (const item of (q.get('moved') ?? '').split(',')) {
    const [id, ly] = item.split(':');
    if (isOrionId(id) && Number(ly) >= MIN_LY) s.moved[id] = Math.min(sphereRadius(s.source) - 100, Number(ly));
  }
  const view = q.get('view');
  if (view && Object.hasOwn(VIEWS, view)) s.camera = view as ViewId;
  else if (view) {
    const [yaw, pitch, dist] = view.split(',').map(Number);
    if ([yaw, pitch, dist].every(Number.isFinite)) {
      s.camera = 'free';
      s.view = { yaw: wrap(yaw), pitch: clamp(pitch, -MAX_PITCH, MAX_PITCH), dist: clamp(dist, MIN_DIST, MAX_DIST) };
    }
  }
  if (q.get('error') === '1') s.showError = true;
  if (q.get('floor') === '0') s.showFloor = false;
  if (q.get('lines') === '0') s.showReal = false;
  if (q.get('names') === '0') s.showNames = false;
  if (q.get('numbers') === '0') s.hideNumbers = true;
}
