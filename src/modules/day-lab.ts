// 모듈 D · 모형 실험 ② TIME-01 항성일과 태양일
// 예측 → 조작 → 결과 확인 → 설명 순서. 두 그림은 같은 상태(경과 시간 t)에서 그린다.
import { DAY_MODEL_VERSION, EARTH_MODEL, VIRTUAL_MODEL, dayEvents, dayPeriods, dayState, fmtDuration, type DayPeriods } from '../engine/day-periods';
import { copyText, downloadFile } from '../education/record';
import { defaultDayLab, type AppState } from '../state';
import { canvasPng, downloadBlob, pageBase, sceneUrl, stamp, type ExportMeta } from '../ui/export';
import { DAY_COLORS, drawEarthView, drawOrbitView } from '../views/day-views';
import { button, labLayout, metrics, section, select } from './lab-ui';
import type { LabPage } from './types';

const SPEEDS: Record<string, string> = { 60: '1초에 1분', 600: '1초에 10분', 3600: '1초에 1시간', 10800: '1초에 3시간', 43200: '1초에 12시간' };

export function createDayLab(state: AppState, root: HTMLElement): LabPage {
  const s = state.dayLab;
  applyQuery(s);
  const ui = labLayout(root, change, click);
  ui.heading(
    '항성일과 태양일',
    '지구는 자전하면서 같은 방향으로 공전도 해요. 먼 별을 다시 향하는 때와 태양을 다시 향하는 때가 같을까요?',
    `<ul class="model-badges" aria-label="모형의 가정">
      <li class="virtual-badge" hidden>가상 행성 · 실제 지구 아님</li><li>평균 운동 모형</li><li>원궤도</li><li>자전축 기울기·균시차·세차 생략</li><li>크기·거리 축척은 실제가 아님</li>
    </ul>`,
  );
  ui.stage.classList.add('day-stage');
  ui.stage.innerHTML = `<div class="day-views">
      <figure><figcaption>태양계 바깥에서 · 북쪽에서 내려다봄</figcaption>
        <canvas class="orbit-view" role="img" aria-label="태양 둘레를 도는 지구와 관찰자 자오선, 먼 별 방향"></canvas></figure>
      <figure><figcaption>지구 중심 확대 · <b class="c-star">먼 별</b> · <b class="c-sun">태양</b> · <b class="c-meridian">관찰자 자오선</b></figcaption>
        <canvas class="earth-view" role="img" aria-label="지구 중심에서 본 먼 별, 태양, 관찰자 자오선 방향"></canvas></figure>
    </div>
    <p class="day-event" aria-live="polite"></p>`;
  ui.panel.innerHTML = section('먼저 예측해 보세요',
    `<ol class="day-predict">
      <li>지구가 정확히 한 바퀴(360°) 자전하면 다시 정오가 될까요?</li>
      <li>아니라면 정오는 그보다 빠를까요, 늦을까요?</li>
    </ol>
    <p class="hint">예측한 뒤 아래 시간 막대의 재생을 누르세요. 한 항성일에서 저절로 멈춰요.</p>`)
    + section('사건으로 가기',
      `<div class="lab-buttons">${button('go-start', '처음 (정오)')}${button('go-sidereal', '한 항성일')}${button('go-solar', '한 태양일')}</div>
      <label class="lab-check"><input type="checkbox" data-key="autoPause" /> 한 항성일에서 저절로 멈추기</label>
      <div class="seg" role="group" aria-label="보는 범위">${button('span-day', '하루')}${button('span-week', '일주일')}</div>
      <p class="hint span-note"></p>`)
    + section('모형',
      select('model', '행성', s.model, { earth: '실제 지구에 가까운 평균 모형', virtual: '가상 행성 (공전 30일)' })
      + `<p class="hint model-note"></p>`)
    + section('탐구 질문', questions())
    + section('교사용',
      `<label class="lab-check"><input type="checkbox" data-key="hideNumbers" /> 수치와 각도 숨기기</label>
      <details class="teacher-notes"><summary>교사용 설명 (식과 가정)</summary>
        <p>S = 평균 태양일, Y = 공전 주기, T = 항성일이면 1/T = 1/S + 1/Y, 곧 T = S·Y/(S + Y)입니다. 자전각 360°·t/T, 공전각 360°·t/Y, 태양에 대한 자전각은 그 차입니다.</p>
        <p>기본값 S = 86 400 s, Y = 365.2422 S이면 T = 86 164.0905 s(23시간 56분 4.09초), 차이 3분 55.91초입니다. 한 항성일에 공전각은 0.9830°, 한 태양일에 0.9856°입니다.</p>
        <p>원궤도와 평균 운동만 다룹니다. 자전축 기울기, 타원 궤도, 균시차(실제 태양일과 평균 태양일의 차이), 세차는 생략했습니다. 먼 항성 기준의 자전 주기(stellar day)와 춘분점 기준의 항성일(sidereal day)은 약 0.008초 다르지만 구분하지 않습니다.</p>
        <p>가상 행성은 태양일을 24시간으로 두고 공전 주기만 30일로 줄인 모형입니다. 실제 지구가 아니며, 차이를 크게 보이려고 둔 것입니다. 그림의 확대 삽입은 그림만 키운 것이고 각도와 모형은 그대로입니다.</p>
      </details>
      <p class="field-label">교재용 저장</p>
      <div class="lab-buttons">${button('save-png', '두 그림 PNG')}${button('save-json', '설정 JSON')}${button('copy-link', '이 장면 주소 복사')}</div>
      <p class="hint save-note" aria-live="polite"></p>`);

  const orbitCanvas = ui.find('.orbit-view') as HTMLCanvasElement;
  const earthCanvas = ui.find('.earth-view') as HTMLCanvasElement;
  const eventLine = ui.find('.day-event');
  const footer = document.getElementById('day-timeline')!;
  const icon = (id: string) => document.getElementById(id)!.innerHTML;
  footer.innerHTML = `<div class="model-clock"><span>경과 시간</span><strong></strong></div>
    <div class="transport">
      <button class="plain" data-step="-60" title="1분 뒤로" aria-label="1분 뒤로">−1분</button>
      <button class="play">${icon('play')}</button>
      <button class="plain" data-step="60" title="1분 앞으로" aria-label="1분 앞으로">+1분</button>
      <select aria-label="재생 속도">${Object.entries(SPEEDS).map(([v, n]) => `<option value="${v}">${n}</option>`).join('')}</select>
    </div>
    <div class="model-track">
      <input type="range" min="0" step="1" aria-label="경과 시간" />
      <div class="model-marks" aria-hidden="true"></div>
    </div>
    <button class="model-reset" title="처음 상태로">초기화</button>`;
  const clock = footer.querySelector('.model-clock strong')!;
  const play = footer.querySelector<HTMLButtonElement>('.play')!;
  const speed = footer.querySelector('select')!;
  const slider = footer.querySelector<HTMLInputElement>('input[type=range]')!;
  const marks = footer.querySelector<HTMLElement>('.model-marks')!;

  let p: DayPeriods = dayPeriods(EARTH_MODEL);

  const end = () => (s.span === 'week' ? 7 * p.solarDaySeconds : p.solarDaySeconds);

  function setPlaying(on: boolean) {
    s.playing = on;
    play.classList.toggle('playing', on);
    const action = on ? '일시 정지' : '재생';
    play.title = action + ' (스페이스 바)';
    play.setAttribute('aria-label', action);
  }

  function seek(t: number) {
    s.t = Math.max(0, Math.min(end(), t));
    draw();
  }

  function change(key: string, value: string) {
    const input = root.querySelector<HTMLInputElement>(`[data-key="${key}"]`);
    if (key === 'model' && (value === 'earth' || value === 'virtual')) {
      s.model = value;
      rebuild();
    } else if (key === 'autoPause' || key === 'hideNumbers') {
      s[key] = !!input?.checked;
      draw();
    }
  }

  function click(action: string) {
    if (action.startsWith('save-') || action === 'copy-link') {
      void save(action);
      return;
    }
    const ev = dayEvents(p);
    if (action === 'go-start') seek(ev[0].t);
    else if (action === 'go-sidereal') { setPlaying(false); seek(ev[1].t); }
    else if (action === 'go-solar') { setPlaying(false); seek(ev[2].t); }
    else if (action === 'span-day' || action === 'span-week') {
      s.span = action === 'span-day' ? 'day' : 'week';
      rebuild();
    }
  }

  footer.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>('button');
    if (!b) return;
    if (b === play) {
      if (!s.playing && s.t >= end() - 1e-6) seek(0);
      setPlaying(!s.playing);
    } else if (b.dataset.step) {
      setPlaying(false);
      seek(s.t + Number(b.dataset.step));
    } else if (b.classList.contains('model-reset')) {
      Object.assign(s, defaultDayLab(), { hideNumbers: s.hideNumbers });
      setPlaying(false);
      rebuild();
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

  function buildMarks() {
    const e = end();
    const items: string[] = [];
    const n = s.span === 'week' ? 7 : 1;
    for (let k = 1; k <= n; k++) {
      items.push(`<i class="mark-sidereal" style="left:${(100 * k * p.siderealDaySeconds) / e}%"></i>`);
      items.push(`<i class="mark-solar" style="left:${(100 * k * p.solarDaySeconds) / e}%"></i>`);
      if (s.span === 'week') items.push(`<span style="left:${(100 * k * p.solarDaySeconds) / e}%">${k}일</span>`);
    }
    if (s.span === 'day') items.push(`<span class="mark-key"><i class="mark-sidereal"></i>한 항성일 <i class="mark-solar"></i>한 태양일</span>`);
    marks.innerHTML = items.join('');
  }

  function rebuild() {
    p = dayPeriods(s.model === 'virtual' ? VIRTUAL_MODEL : EARTH_MODEL);
    slider.max = String(end());
    slider.step = s.span === 'week' ? '10' : '1';
    buildMarks();
    (root.querySelector('[data-key="model"]') as HTMLSelectElement).value = s.model;
    for (const b of root.querySelectorAll<HTMLButtonElement>('[data-action^="span-"]')) {
      const on = b.dataset.action === 'span-' + s.span;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    }
    ui.find('.virtual-badge').hidden = s.model !== 'virtual';
    ui.find('.model-note').textContent = s.model === 'virtual'
      ? '가상 행성: 태양일은 24시간 그대로, 공전 주기만 30일입니다. 실제 지구가 아니에요. 한 태양일에 12° 공전합니다.'
      : '실제 지구에 가까운 평균 모형입니다. 하루에 약 1° 공전합니다.';
    ui.find('.span-note').textContent = s.span === 'week'
      ? '일주일: 노란 눈금(매일 정오)마다 먼 별은 어제보다 조금 더 서쪽에 있어요. 별은 날마다 일찍 남중합니다.'
      : '';
    seek(s.t);
  }

  function eventText(): string {
    const st = dayState(s.t, p);
    const hide = s.hideNumbers;
    const gap = hide ? '조금' : `${st.toNoonDeg.toFixed(2)}°`;
    const diff = hide ? '조금 더' : `${fmtDuration(p.differenceSeconds)} 더`;
    const near = (t: number) => Math.abs(s.t - t) < 0.5;
    if (s.span === 'day' && near(p.siderealDaySeconds)) {
      return `한 항성일: 관찰자 자오선(파랑)이 먼 별(흰색)을 다시 향해요. 하지만 그동안 공전해서 태양(노랑)까지는 아직 ${gap} 남았어요. 정오가 되려면 ${diff} 돌아야 해요.`;
    }
    if (s.span === 'day' && near(p.solarDaySeconds)) {
      return `한 태양일: 자오선이 태양을 다시 향해 정오가 되었어요. 먼 별은 이미 ${hide ? '조금' : `${(st.spinDeg - 360).toFixed(2)}°`} 지나갔어요.`;
    }
    if (near(0)) return '정오: 관찰자 자오선, 먼 별, 태양이 한 방향에 있어요. 재생을 눌러 보세요.';
    if (s.span === 'week') {
      const day = Math.round(s.t / p.solarDaySeconds);
      if (day >= 1 && near(day * p.solarDaySeconds)) {
        const early = hide ? '조금씩' : fmtDuration(day * p.differenceSeconds);
        return `${day}일째 정오: 먼 별은 ${hide ? '어제보다 더' : `${((day * 360 * p.solarDaySeconds) / p.orbitPeriodSeconds).toFixed(2)}°`} 서쪽에 있어요. 별은 처음보다 ${early} 일찍 남중했어요.`;
      }
    }
    return '';
  }

  function draw() {
    const st = dayState(s.t, p);
    clock.textContent = fmtDuration(s.t);
    if (document.activeElement !== slider) slider.value = String(s.t);
    slider.setAttribute('aria-valuetext', fmtDuration(s.t));
    (root.querySelector('[data-key="autoPause"]') as HTMLInputElement).checked = s.autoPause;
    (root.querySelector('[data-key="hideNumbers"]') as HTMLInputElement).checked = s.hideNumbers;
    speed.value = String(s.speed);
    const o = { hideNumbers: s.hideNumbers, inset: s.span === 'day' };
    drawOrbitView(orbitCanvas, st, p, o);
    drawEarthView(earthCanvas, st, p, o);
    eventLine.textContent = eventText();
    const hidden = '숨김';
    ui.stats.innerHTML = metrics([
      ['경과 시간', fmtDuration(s.t)],
      ['자전각 (먼 별 기준, 누적)', s.hideNumbers ? hidden : st.spinDeg.toFixed(4) + '°'],
      ['공전각', s.hideNumbers ? hidden : st.orbitDeg.toFixed(4) + '°'],
      ['태양을 다시 향할 때까지', s.hideNumbers ? hidden : st.toNoonDeg.toFixed(4) + '°'],
      ['태양일 − 항성일', s.hideNumbers ? hidden : fmtDuration(p.differenceSeconds, 2)],
    ]);
  }

  // ---------- 교재용 저장 ----------

  function sceneLink(): string {
    const near = (t: number) => Math.abs(s.t - t) < 1e-6;
    const event = s.span === 'day' && near(p.siderealDaySeconds) ? 'sidereal' : s.span === 'day' && near(p.solarDaySeconds) ? 'solar' : null;
    return sceneUrl(pageBase(), {
      model: s.model === 'virtual' ? 'virtual' : null, span: s.span === 'week' ? 'week' : null,
      event, t: event || s.t === 0 ? null : Number(s.t.toFixed(3)), numbers: s.hideNumbers ? 0 : null,
    }, '#D/sidereal-solar-day');
  }

  function exportMeta(): ExportMeta {
    const st = dayState(s.t, p);
    const r6 = (v: number) => Number(v.toFixed(6));
    return {
      app: 'BHNB-simulator',
      experiment: 'TIME-01',
      modelVersion: DAY_MODEL_VERSION,
      created: new Date().toISOString(),
      inputs: {
        model: s.model, span: s.span, elapsedSeconds: r6(s.t),
        solarDaySeconds: p.solarDaySeconds, orbitPeriodSeconds: r6(p.orbitPeriodSeconds),
      },
      results: {
        siderealDaySeconds: r6(p.siderealDaySeconds), differenceSeconds: r6(p.differenceSeconds),
        spinDeg: r6(st.spinDeg), orbitDeg: r6(st.orbitDeg), solarDeg: r6(st.solarDeg), toNoonDeg: r6(st.toNoonDeg),
      },
      assumptions: [
        '평균 운동, 원궤도',
        '자전축 기울기, 타원 궤도, 균시차, 세차 생략',
        't = 0에서 관찰자 자오선, 먼 별, 태양이 한 방향 (실제 별의 위치가 아님)',
        '먼 항성 기준 자전 주기와 춘분점 기준 항성일의 차이(약 0.008초)는 구분하지 않음',
        '크기·거리 축척은 실제가 아님',
        ...(s.model === 'virtual' ? ['가상 행성: 태양일 24시간, 공전 30일. 실제 지구가 아님'] : []),
      ],
      url: sceneLink(),
    };
  }

  function exportCanvas(): HTMLCanvasElement {
    const S = 2, M = 24, HEAD = 56, CAP = 24, FOOT = 30, GAP = 20, VW = 640, VH = 460;
    const LW = M * 2 + VW * 2 + GAP, LH = M + HEAD + CAP + VH + FOOT;
    const c = document.createElement('canvas');
    c.width = LW * S;
    c.height = LH * S;
    const ctx = c.getContext('2d')!;
    ctx.setTransform(S, 0, 0, S, 0, 0);
    ctx.fillStyle = DAY_COLORS.chart;
    ctx.fillRect(0, 0, LW, LH);
    const font = (px: number, bold = false) => `${bold ? '600 ' : ''}${px}px 'Segoe UI', Pretendard, 'Noto Sans KR', 'Malgun Gothic', sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = font(19, true);
    ctx.fillStyle = '#eef3fc';
    ctx.fillText('항성일과 태양일' + (s.model === 'virtual' ? ' (가상 행성 · 실제 지구 아님)' : ''), M, M);
    ctx.font = font(13);
    ctx.fillStyle = DAY_COLORS.muted;
    ctx.fillText(`경과 ${fmtDuration(s.t)} · ${s.span === 'week' ? '일주일 보기' : '하루 보기'} · 평균 운동 모형, 원궤도 · 크기와 거리는 실제 비율이 아님`, M, M + 30);
    const st = dayState(s.t, p);
    const o = { hideNumbers: s.hideNumbers, inset: s.span === 'day', size: { w: VW, h: VH, scale: S } };
    const views: [string, (cv: HTMLCanvasElement) => void][] = [
      ['태양계 바깥에서 · 북쪽에서 내려다봄', (cv) => drawOrbitView(cv, st, p, o)],
      ['지구 중심 확대 · 먼 별(흰색) · 태양(노랑) · 관찰자 자오선(파랑)', (cv) => drawEarthView(cv, st, p, o)],
    ];
    views.forEach(([caption, paint], i) => {
      const x = M + i * (VW + GAP), y = M + HEAD;
      ctx.font = font(13);
      ctx.fillStyle = DAY_COLORS.muted;
      ctx.textBaseline = 'top';
      ctx.fillText(caption, x, y + 2);
      const cv = document.createElement('canvas');
      paint(cv);
      ctx.drawImage(cv, x, y + CAP, VW, VH);
      ctx.strokeStyle = '#293849';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + CAP + 0.5, VW - 1, VH - 1);
    });
    ctx.textBaseline = 'bottom';
    ctx.font = font(11);
    ctx.fillStyle = DAY_COLORS.muted;
    ctx.fillText(`${DAY_MODEL_VERSION} · BHNB-simulator · ${new Date().toLocaleDateString('ko-KR')}`, M, LH - 9);
    return c;
  }

  async function save(action: string) {
    const out = ui.find('.save-note');
    const name = `time01-${stamp()}`;
    let ok = false;
    if (action === 'save-png') {
      const blob = await canvasPng(exportCanvas(), exportMeta());
      ok = !!blob && downloadBlob(name + '.png', blob);
      out.textContent = ok ? `${name}.png 를 저장했어요 (2배 해상도, 설정 정보 포함).` : 'PNG를 만들지 못했어요.';
    } else if (action === 'save-json') {
      ok = downloadFile(name + '.json', JSON.stringify(exportMeta(), null, 2), 'application/json');
      out.textContent = ok ? `${name}.json 을 저장했어요. 입력값·결과·가정·주소가 들어 있어요.` : 'JSON을 저장하지 못했어요.';
    } else if (action === 'copy-link') {
      const url = sceneLink();
      ok = await copyText(url);
      out.textContent = ok ? '이 장면의 주소를 복사했어요. 열면 같은 모형과 시각으로 시작해요.' : `복사하지 못했어요. 이 주소를 직접 복사하세요: ${url}`;
    }
  }

  function questions() {
    const q = (title: string, answer: string) => `<details class="inquiry"><summary>${title}</summary><p>${answer}</p></details>`;
    return `<p class="hint">답은 생각해 본 뒤 눌러서 여세요.</p>`
      + q('한 바퀴 자전했을 때 정오일까?', '아니에요. 한 바퀴(한 항성일, 약 23시간 56분 4초) 돌면 관찰자는 먼 별을 다시 향하지만, 그동안 지구가 공전해서 태양은 약 1° 옮겨 가 있어요.')
      + q('왜 조금 더 돌아야 할까?', '자전과 공전의 방향이 같아서, 태양을 다시 향하려면 하루 동안 공전한 만큼(약 1°) 더 돌아야 해요. 1°를 도는 데 약 3분 56초가 걸려서 태양일이 24시간이 됩니다.')
      + q('같은 시각에 관측하면 별은 다음 날 어느 쪽으로 이동했을까?', '같은 시각(같은 평균 태양시)에는 지구가 먼 별 기준으로 360°보다 약 1° 더 돌아 있어서, 별은 약 1° 서쪽에 있어요. 그래서 별은 날마다 약 4분 일찍 남중하고, 한 달이면 약 2시간 일찍, 일 년이면 제자리로 돌아와요. 계절마다 밤하늘의 별자리가 바뀌는 까닭입니다.');
  }

  return {
    show() {
      setPlaying(false);
      rebuild();
    },
    hide() { setPlaying(false); },
    resize() { if (!root.hidden) draw(); },
    render(dt: number) {
      if (!s.playing) return;
      const T = p.siderealDaySeconds;
      let next = s.t + Math.min(dt, 0.25) * s.speed;
      if (s.span === 'day' && s.autoPause && s.t < T - 1e-6 && next >= T) {
        next = T;
        setPlaying(false);
      }
      if (next >= end()) {
        next = end();
        setPlaying(false);
      }
      seek(next);
    },
  };
}

/** 주소의 ?model=virtual&span=week 를 처음 한 번 적용 */
function applyQuery(s: AppState['dayLab']) {
  const q = new URLSearchParams(location.search);
  const model = q.get('model');
  if (model === 'earth' || model === 'virtual') s.model = model;
  const span = q.get('span');
  if (span === 'day' || span === 'week') s.span = span;
  if (q.get('numbers') === '0') s.hideNumbers = true;
  // 사건 시각(event=sidereal|solar) 또는 경과 초(t)로 같은 장면을 다시 연다
  const p = dayPeriods(s.model === 'virtual' ? VIRTUAL_MODEL : EARTH_MODEL);
  const event = q.get('event');
  const t = Number(q.get('t'));
  if (event === 'sidereal') s.t = p.siderealDaySeconds;
  else if (event === 'solar') s.t = p.solarDaySeconds;
  else if (q.get('t') && Number.isFinite(t)) s.t = Math.max(0, Math.min((s.span === 'week' ? 7 : 1) * p.solarDaySeconds, t));
}
