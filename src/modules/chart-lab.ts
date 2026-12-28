// 모듈 D · 모형 실험 ⑤ CHART-01 성도 만들기 · ANNUAL-01 계절이 지워진 성도
// 같은 별 목록과 같은 투영으로 지평 성도와 적도 지도를 그리고, 교재용 그림과 활동지로 저장한다.
// 성도 한 장: 이상화한 계절(태양 황경과 지방 태양시), 실제 날짜·시각과 장소, 위도와 지방항성시 가운데 하나로 조건을 정한다.
// 네 계절 비교: 같은 위도·같은 지방 태양시에서 태양 황경만 0·90·180·270°로 바꾼 성도 넷을 섞어 A~D로 보인다.
import {
  answerKey, chartDocument, drawChart, fitWidth, magScale, studentLayers, studentSheet, teacherSheet, type ChartStyle, type Drawn, type SheetOptions,
} from '../charts/star-chart';
import { svgDoc } from '../charts/svg';
import { BODY_INFO, PARALLAX_STARS, PLANETS, computeSky, type SkySnapshot } from '../engine/ephemeris';
import { LOCATIONS, type Location } from '../engine/locations';
import {
  ANNUAL_MODEL_VERSION, CHART_MODEL_VERSION, DEFAULT_LAYERS, LETTERS, SEASONS, chartCounts, chartScene, equatorMeridianText, fmtHours, idealSun, seasonAt,
  seasonConditions, seasonSet, solarTimeText, type ChartBody, type ChartConditions, type ChartKind, type ChartLayers, type ChartOptions,
} from '../engine/star-chart';
import { eqToHorVec, horVecToAltAz, wrap360 } from '../engine/coords';
import { copyText, downloadFile } from '../education/record';
import { defaultChartLab, type AppState, type ChartLabState } from '../state';
import { downloadBlob, canvasPng, pageBase, sceneUrl, stamp, svgAddMeta, svgCanvas, type ExportMeta } from '../ui/export';
import { button, labLayout, metrics, range, section, select } from './lab-ui';
import type { LabPage } from './types';

const HOURS: Record<string, string> = {
  '-6': '18시', '-4': '20시', '-3': '21시', '-2': '22시', '-1': '23시', '0': '한밤중 (0시)', '1': '1시', '2': '2시', '3': '3시', '4': '4시', '6': '6시',
};
const MAGS: Record<string, string> = { 3: '3등급까지 (밝은 별만)', 4: '4등급까지', 4.5: '4.5등급까지', 5: '5등급까지', 5.8: '5.8등급까지 (모든 별)' };
const KIND_LABEL: Record<ChartKind, string> = { horizon: '지평 성도', equatorial: '적도 지도' };
const MODE_LABEL: Record<ChartLabState['mode'], string> = { season: '계절 (이상화)', date: '날짜와 시각', manual: '위도·항성시' };
const LAYER_LABEL: [keyof ChartLayers, string, string?][] = [
  ['lines', '별자리 선'], ['conNames', '별자리 이름'], ['starNames', '밝은 별 이름'],
  ['altaz', '고도·방위각 눈금', 'horizon'], ['radec', '적경·적위 눈금'], ['equator', '천구의 적도와 춘분점'], ['ecliptic', '황도'],
  ['meridian', '자오선'], ['sun', '태양'], ['below', '지평선 아래 어둡게', 'equatorial'], ['bodies', '달과 행성', 'date'],
];
const SPEEDS: Record<'season' | 'time', [number, string][]> = {
  season: [[10, '1초에 10°'], [30, '1초에 30°'], [90, '1초에 90°']],
  time: [[10, '1초에 10분'], [30, '1초에 30분'], [60, '1초에 1시간']],
};
/** 재생 중 다시 그리는 간격 [s] */
const FRAME = 1 / 12;
const DAY = 86_400_000;

const latText = (lat: number) => (lat === 0 ? '적도' : `${lat > 0 ? '북위' : '남위'} ${Math.abs(lat)}°`);
const signed = (v: number, d = 1) => (v < 0 ? '−' : '+') + Math.abs(v).toFixed(d);
const pad = (n: number) => String(n).padStart(2, '0');
const hh = (deg: number) => fmtHours(deg).replace(' 00m', '').replace(' ', '');

/** 태양 황경에 해당하는 이상화한 날짜 (춘분 3월 20일에서 고르게) */
function approxDate(sunLonDeg: number): string {
  const d = new Date(Date.UTC(2027, 2, 20) + ((wrap360(sunLonDeg) * 365.2422) / 360) * DAY);
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일`;
}
export function seasonText(sunLonDeg: number): string {
  const s = seasonAt(sunLonDeg);
  return s ? `${s.ko} 무렵` : `약 ${approxDate(sunLonDeg)} 무렵`;
}
/** 태양 고도로 하늘의 밝기 */
export function twilight(alt: number): string {
  return alt > -0.833 ? '낮' : alt > -6 ? '시민 박명' : alt > -12 ? '항해 박명' : alt > -18 ? '천문 박명' : '밤';
}

/** 저녁을 기준으로 한 날의 정오(현지) [UTC ms]: 시각이 속한 밤의 시작 */
function nightStart(time: number, tz: number): number {
  const local = time + tz * 3_600_000 - 12 * 3_600_000;
  const day = Math.floor(local / DAY) * DAY;
  return day + 12 * 3_600_000 - tz * 3_600_000;
}
const localDate = (t: number, tz: number) => {
  const d = new Date(t + tz * 3_600_000);
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes() };
};
const isoDate = (t: number, tz: number) => {
  const p = localDate(t, tz);
  return `${p.y}-${pad(p.mo)}-${pad(p.d)}`;
};

export function createChartLab(state: AppState, root: HTMLElement): LabPage {
  const s = state.chartLab;
  // 주소의 장면은 이 화면으로 바로 열 때만 쓴다 (다른 실험의 같은 이름 매개변수와 섞이지 않게)
  if (/^#D\/star-chart/.test(location.hash)) applyQuery(s);
  const ui = labLayout(root, change, click);
  ui.heading('성도 만들기', '같은 별 목록으로 지평 성도와 적도 지도를 그려요.',
    '<ul class="model-badges" aria-label="모형의 가정"><li>별 위치 J2000, 세차 무시</li><li>대기 굴절 무시</li></ul>');
  ui.stage.innerHTML = `<div class="chart-plate sheet">
      <figure class="chart-one"><figcaption class="chart-cap"><b></b><small></small></figcaption><div class="sc-box" role="img"></div></figure>
      <div class="chart-four" hidden>${LETTERS.map((l) => `<figure data-letter="${l}"><figcaption><b>${l}</b><span></span></figcaption><div class="sc-box" role="img"></div></figure>`).join('')}</div>
      <div class="chart-foot"><div class="chart-mags" role="img"></div><p class="chart-note" aria-live="polite"></p></div>
    </div>`;
  const plate = ui.find('.chart-plate');
  const one = ui.find('.chart-one');
  const oneBox = one.querySelector<HTMLElement>('.sc-box')!;
  const oneCap = one.querySelector<HTMLElement>('.chart-cap')!;
  const four = ui.find('.chart-four');
  const mags = ui.find('.chart-mags');
  const note = ui.find('.chart-note');

  const seg = (name: string, items: [string, string][]) =>
    `<div class="seg" role="group" aria-label="${name}">${items.map(([action, label]) => button(action, label)).join('')}</div>`;
  ui.panel.innerHTML = section('무엇을 만들까',
    seg('보기', [['view-one', '성도 한 장'], ['view-four', '네 계절 비교']])
    + seg('지도', [['kind-horizon', '지평 성도'], ['kind-equatorial', '적도 지도']])
    + `<div data-show="center">${select('center', '지도 가운데', s.center, { fixed: '적경 12h (0h에서 자름)', meridian: '자오선 (지방항성시)' })}</div>
      <p class="hint kind-note"></p>`)
    + `<section data-show="one"><h3>관측 조건</h3>`
    + seg('조건', (Object.keys(MODE_LABEL) as ChartLabState['mode'][]).map((m) => ['mode-' + m, MODE_LABEL[m]]))
    + `<div data-show="season"><p class="field-label">계절 (태양 황경)</p>
        <div class="chips">${SEASONS.map((x) => button('season-' + x.sunLonDeg, `${x.ko} <small>${x.sunLonDeg}°</small>`, 'chip')).join('')}</div>
        ${select('hour', '관측 시각 (지방 태양시)', String(s.hoursFromMidnight), HOURS)}</div>
      <div data-show="date">${select('place', '장소', s.place, Object.fromEntries(LOCATIONS.map((l) => [l.id, l.name])))}
        <label class="row">날짜 (저녁 기준)<input type="date" data-key="date" /></label>
        <div class="lab-buttons">${button('from-a', '천문 현상의 시각과 장소 가져오기')}</div>
        <p class="hint from-a-note" aria-live="polite"></p></div>
      <div data-show="season manual">${range('latDeg', '관측지 위도', s.latDeg, -90, 90, 0.5, '°')}</div>
      <p class="hint mode-note"></p></section>`
    + `<section data-show="four"><h3>네 계절 비교</h3>
      <p class="hint">같은 곳, 같은 시각에 본 네 계절의 하늘을 섞어서 A~D로 보여요.</p>
      ${range('fourLat', '관측지 위도', s.latDeg, -90, 90, 0.5, '°')}
      ${select('fourHour', '관측 시각 (지방 태양시)', String(s.hoursFromMidnight), HOURS)}
      <label class="lab-check"><input type="checkbox" data-key="answers" /> 글자마다 계절 보이기 (정답)</label>
      <p class="hint seed-note"></p>
      <div class="lab-buttons">${button('reshuffle', '순서 새로 섞기')}</div></section>`
    + section('보이기',
      select('magLimit', '별', String(s.magLimit), MAGS)
      + LAYER_LABEL.map(([key, label, only]) => `<label class="lab-check"${only ? ` data-show="${only}"` : ''}><input type="checkbox" data-key="layer-${key}" /> ${label}</label>`).join(''))
    + section('탐구 질문', questions())
    + section('교사용', teacherPanel());

  const footer = document.getElementById('chart-timeline')!;
  const icon = (id: string) => document.getElementById(id)!.innerHTML;
  footer.innerHTML = `<div class="model-clock"><span></span><strong></strong><small></small></div>
    <div class="transport">
      <button class="play">${icon('play')}</button>
      <select aria-label="재생 속도"></select>
    </div>
    <div class="model-track">
      <input type="range" />
      <div class="model-marks" aria-hidden="true"></div>
    </div>
    <button class="model-reset" title="처음 상태로">초기화</button>`;
  const clockLabel = footer.querySelector('.model-clock span')!;
  const clock = footer.querySelector('.model-clock strong')!;
  const clockSmall = footer.querySelector('.model-clock small')!;
  const play = footer.querySelector<HTMLButtonElement>('.play')!;
  const speed = footer.querySelector('select')!;
  const slider = footer.querySelector<HTMLInputElement>('input[type=range]')!;
  const marks = footer.querySelector<HTMLElement>('.model-marks')!;
  const still = matchMedia('(prefers-reduced-motion: reduce)');

  // ---------- 조건 ----------

  const place = (): Location => LOCATIONS.find((l) => l.id === s.place) ?? LOCATIONS[0];
  let skyCache: { key: string; sky: SkySnapshot } | null = null;
  const sky = (): SkySnapshot => {
    const p = place();
    const key = `${s.time}|${p.id}`;
    if (skyCache?.key !== key) skyCache = { key, sky: computeSky(s.time, p.lon, PARALLAX_STARS[0], 1) };
    return skyCache.sky;
  };
  function conditions(): ChartConditions {
    if (s.mode === 'season') return seasonConditions(s.latDeg, s.sunLonDeg, s.hoursFromMidnight);
    if (s.mode === 'manual') return { latDeg: s.latDeg, lstDeg: wrap360(s.lstHours * 15), sun: null };
    const k = sky();
    return { latDeg: place().lat, lstDeg: k.lstDeg, sun: k.bodies.Sun.dirEq };
  }
  const bodies = (): ChartBody[] => {
    if (s.mode !== 'date') return [];
    const k = sky();
    return (['Moon', ...PLANETS] as const).map((id) => ({ id, label: BODY_INFO[id].ko, v: k.bodies[id].dirEq }));
  };
  const options = (c: ChartConditions): ChartOptions => ({
    kind: s.kind, magLimit: s.magLimit, layers: s.layers, bodies: bodies(), centerRaDeg: s.kind === 'equatorial' && s.center === 'meridian' ? c.lstDeg : 180,
  });
  const sunAlt = (c: ChartConditions) => (c.sun ? horVecToAltAz(eqToHorVec(c.sun, c.lstDeg, c.latDeg)).alt : null);

  const kindText = () => `${KIND_LABEL[s.kind]} · ${s.magLimit}등급까지`;
  /** 저장하는 성도 위에 쓰는 조건. 화면에서는 수치와 가정이 따로 보이므로 제목과 kindText만 쓴다 */
  function caption(c: ChartConditions): { title: string; notes: string[] } {
    const kind = kindText();
    if (s.mode === 'season') {
      const sun = idealSun(s.sunLonDeg);
      return {
        title: `${latText(s.latDeg)} · ${seasonText(s.sunLonDeg)} (태양 황경 ${Math.round(s.sunLonDeg)}°) · ${HOURS[String(s.hoursFromMidnight)] ?? ''}`,
        notes: [
          `지방항성시(자오선의 적경) ${fmtHours(c.lstDeg)} · 태양 적경 ${fmtHours(sun.raDeg)}, 적위 ${signed(sun.decDeg)}°`,
          `${kind} · 이상화 모형: 태양은 황도 위를 고르게, 시각은 지방 태양시 · 별 J2000`,
        ],
      };
    }
    if (s.mode === 'manual') {
      return {
        title: `${latText(s.latDeg)} · 지방항성시 ${fmtHours(c.lstDeg)}`,
        notes: [`날짜와 태양을 정하지 않은 하늘: 위도와 지방항성시만으로 그림`, `${kind} · 별 J2000`],
      };
    }
    const p = place(), d = localDate(s.time, p.tz), alt = sunAlt(c)!;
    return {
      title: `${p.name} · ${d.y}년 ${d.mo}월 ${d.d}일 · ${pad(d.h)}:${pad(d.mi)} (UTC${p.tz >= 0 ? '+' : '−'}${Math.abs(p.tz)})`,
      notes: [
        `지방항성시 ${fmtHours(c.lstDeg)} · 태양 고도 ${signed(alt)}° (${twilight(alt)})`,
        `${kind} · 실제 천문력(astronomy-engine), 별 J2000 · 세차·대기 굴절 무시`,
      ],
    };
  }

  const sheetOptions = (): SheetOptions => ({
    kind: s.kind, magLimit: s.magLimit, layers: s.layers, latDeg: s.latDeg, hoursFromMidnight: s.hoursFromMidnight, sunTable: s.sunTable,
  });

  // ---------- 그리기 ----------

  /** 화면의 기본 글자 크기 [px] (style.css의 --t5) */
  const FONT = 13;
  /** 저장하는 파일과 달리 바탕을 칠하지 않아 화면의 종이가 그대로 비친다 */
  const show = (box: HTMLElement, d: Drawn) => { box.innerHTML = svgDoc({ width: d.width, height: d.height, body: [d.body] }); };

  let drawnKey = '';
  let sinceDraw = 0;
  /** 그림이 바뀌었을 때만 다시 만든다 */
  function draw(force = false) {
    if (root.hidden) return;
    const c = conditions();
    const cap = caption(c);
    const single = s.view === 'one';
    plate.dataset.view = s.view;
    plate.dataset.kind = s.kind;
    plate.dataset.style = s.style;
    if (single) {
      oneCap.hidden = !s.caption;
      oneCap.querySelector('b')!.innerHTML = cap.title.split(' · ').map((t) => `<span>${t}</span>`).join(' <i>·</i> ');
      oneCap.querySelector('small')!.textContent = kindText();
    }
    const boxes = single ? [oneBox] : LETTERS.map((l) => four.querySelector<HTMLElement>(`[data-letter="${l}"] .sc-box`)!);
    const W = boxes[0].clientWidth, H = boxes[0].clientHeight;
    const key = JSON.stringify([s.view, s.kind, s.mode, s.latDeg, s.sunLonDeg, s.hoursFromMidnight, s.lstHours, s.place, s.time, s.magLimit, s.layers, s.center, s.style, s.seed, s.answers, W, H]);
    if (!force && key === drawnKey) return;
    drawnKey = key;
    sinceDraw = 0;
    // 칸에 꽉 차게. 작은 그림에서는 별도 작게, 온 하늘의 별을 담는 적도 지도에서는 더 작게 그린다
    const size = Math.max(120, Math.floor(fitWidth(s.kind, W, H, FONT, single)));
    const look = { style: s.style, size, font: FONT, dot: Math.min(1, 0.3 + size / (s.kind === 'horizon' ? 850 : 1400)), note: single };
    show(mags, magScale(s.magLimit, look));
    mags.setAttribute('aria-label', `별의 밝기: 점이 클수록 밝은 별. 0등급부터 ${Math.floor(s.magLimit)}등급까지`);
    if (single) {
      show(oneBox, drawChart(chartScene(c, options(c)), look));
      oneBox.setAttribute('aria-label', `${KIND_LABEL[s.kind]}: ${cap.title}`);
      return;
    }
    seasonSet(s.latDeg, s.hoursFromMidnight, s.seed).forEach((ch, i) => {
      const scene = chartScene(ch.cond, { kind: s.kind, magLimit: s.magLimit, layers: { ...s.layers, sun: s.answers && s.layers.sun, bodies: false } });
      // 정답을 보이기 전에는 태양(그 자리가 곧 계절)도, 답처럼 읽힐 '춘분점'도 그리지 않는다
      if (!s.answers) scene.equinox = null;
      show(boxes[i], drawChart(scene, look));
      boxes[i].setAttribute('aria-label', `성도 ${ch.letter}${s.answers ? `: ${ch.season.ko} 무렵` : ''}`);
      boxes[i].parentElement!.querySelector('figcaption span')!.innerHTML = s.answers ? `${ch.season.ko} 무렵 <i>·</i> 자오선 ${hh(ch.meridianRaDeg)}` : '';
    });
  }
  new ResizeObserver(() => draw()).observe(ui.stage);

  // ---------- 조작 ----------

  function change(key: string, value: string) {
    const input = root.querySelector<HTMLInputElement>(`[data-key="${key}"]`);
    if (key === 'place' || key === 'date') ui.find('.from-a-note').textContent = '';
    if (key === 'latDeg' || key === 'fourLat') s.latDeg = Number(value);
    else if (key === 'hour' || key === 'fourHour') s.hoursFromMidnight = Number(value);
    else if (key === 'center') s.center = value === 'meridian' ? 'meridian' : 'fixed';
    else if (key === 'place') {
      const minutes = (s.time - nightStart(s.time, place().tz)) / 60_000;
      s.place = value;
      s.time = nightStart(s.time, place().tz) + minutes * 60_000;
    } else if (key === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
      const tz = place().tz;
      const minutes = (s.time - nightStart(s.time, tz)) / 60_000;
      const [y, mo, d] = value.split('-').map(Number);
      const noon = new Date(0);
      noon.setUTCFullYear(y, mo - 1, d);
      noon.setUTCHours(12, 0, 0, 0);
      s.time = noon.getTime() - tz * 3_600_000 + minutes * 60_000;
    } else if (key === 'magLimit') s.magLimit = Number(value);
    else if (key === 'answers' || key === 'caption' || key === 'sunTable') s[key] = !!input?.checked;
    else if (key.startsWith('layer-')) s.layers[key.slice(6) as keyof ChartLayers] = !!input?.checked;
    sync();
  }

  function click(action: string) {
    if (action.startsWith('save-') || action.startsWith('sheet-') || action === 'copy-link') {
      void save(action);
      return;
    }
    const [kind, value] = [action.slice(0, action.indexOf('-')), action.slice(action.indexOf('-') + 1)];
    if (kind === 'view' && (value === 'one' || value === 'four')) {
      s.view = value;
      setPlaying(false);
    } else if (kind === 'kind' && (value === 'horizon' || value === 'equatorial')) s.kind = value;
    else if (kind === 'mode' && (value === 'season' || value === 'date' || value === 'manual')) {
      s.mode = value;
      setPlaying(false);
    } else if (kind === 'season') s.sunLonDeg = Number(value);
    else if (kind === 'style' && (value === 'print' || value === 'dark')) s.style = value as ChartStyle;
    else if (action === 'reshuffle') {
      const old = seasonSet(0, 0, s.seed).map((c) => c.season.id).join();
      do s.seed = 1000 + Math.floor(Math.random() * 9000);
      while (seasonSet(0, 0, s.seed).map((c) => c.season.id).join() === old);
    } else if (action === 'from-a') {
      const a = state.location;
      const here = LOCATIONS.find((l) => l.id === a.id) ?? LOCATIONS.find((l) => Math.abs(l.lat - a.lat) < 0.01 && Math.abs(l.lon - a.lon) < 0.01);
      if (here) s.place = here.id;
      s.time = state.clock.time;
      ui.find('.from-a-note').textContent = here
        ? `천문 현상의 시각과 장소(${here.name})를 가져왔어요.`
        : `천문 현상에서 고른 장소(${a.name})는 이 목록에 없어서 시각만 가져왔어요. 장소를 골라 주세요.`;
    }
    sync();
  }

  function setPlaying(on: boolean) {
    s.playing = on && s.view === 'one';
    play.classList.toggle('playing', s.playing);
    play.setAttribute('aria-label', s.playing ? '멈춤' : '재생');
    play.title = s.playing ? '멈춤' : '재생';
  }
  play.addEventListener('click', () => setPlaying(!s.playing));
  speed.addEventListener('change', () => { s.speed = Number(speed.value); });
  slider.addEventListener('input', () => {
    setPlaying(false);
    seek(Number(slider.value));
  });
  footer.querySelector('.model-reset')!.addEventListener('click', () => {
    const fresh = defaultChartLab(state.clock.time);
    Object.assign(s, { ...fresh, view: s.view, seed: s.seed });
    setPlaying(false);
    sync();
  });

  /** 아래 막대가 무엇을 움직이는지 */
  const track = () => (s.view === 'four' ? 'hour' : s.mode === 'season' ? 'season' : s.mode === 'date' ? 'clock' : 'lst');
  function seek(v: number) {
    const t = track();
    if (t === 'season') s.sunLonDeg = wrap360(v) === 0 && v >= 360 ? 0 : v;
    else if (t === 'hour') s.hoursFromMidnight = v;
    else if (t === 'clock') s.time = nightStart(s.time, place().tz) + v * 60_000;
    else s.lstHours = v >= 24 ? 0 : v;
    sync();
  }

  let footerFor = '';
  function syncFooter() {
    const t = track();
    if (footerFor !== t) {
      footerFor = t;
      const mark = (items: [number, string][], max: number, min = 0) =>
        items.map(([v, label]) => `<span style="left:${(100 * (v - min)) / (max - min)}%">${label}</span>`).join('');
      if (t === 'season') {
        Object.assign(slider, { min: '0', max: '360', step: '1' });
        marks.innerHTML = mark([[0, '춘분'], [90, '하지'], [180, '추분'], [270, '동지'], [360, '춘분']], 360);
      } else if (t === 'hour') {
        Object.assign(slider, { min: '-6', max: '6', step: '1' });
        marks.innerHTML = mark([[-6, '18시'], [-3, '21시'], [0, '0시'], [3, '3시'], [6, '6시']], 6, -6);
      } else if (t === 'clock') {
        Object.assign(slider, { min: '0', max: '1440', step: '5' });
        marks.innerHTML = mark([[0, '12시'], [360, '18시'], [720, '0시'], [1080, '6시'], [1440, '12시']], 1440);
      } else {
        Object.assign(slider, { min: '0', max: '24', step: '0.05' });
        marks.innerHTML = mark([[0, '0h'], [6, '6h'], [12, '12h'], [18, '18h'], [24, '24h']], 24);
      }
      const list = SPEEDS[t === 'season' ? 'season' : 'time'];
      speed.innerHTML = list.map(([v, n]) => `<option value="${v}">${n}</option>`).join('');
      if (!list.some(([v]) => v === s.speed)) s.speed = list[1][0];
      play.hidden = speed.hidden = t === 'hour';
      slider.setAttribute('aria-label', { season: '태양 황경 (계절)', hour: '관측 시각', clock: '현지 시각', lst: '지방항성시' }[t]);
    }
    speed.value = String(s.speed);
    const c = conditions();
    if (t === 'season') {
      clockLabel.textContent = '태양 황경 (계절)';
      clock.textContent = `${Math.round(s.sunLonDeg)}°`;
      clockSmall.textContent = seasonText(s.sunLonDeg);
      slider.value = String(s.sunLonDeg);
    } else if (t === 'hour') {
      clockLabel.textContent = '관측 시각 (지방 태양시)';
      clock.textContent = HOURS[String(s.hoursFromMidnight)] ?? `${s.hoursFromMidnight}시간`;
      clockSmall.textContent = '네 성도 모두 같은 시각';
      slider.value = String(s.hoursFromMidnight);
    } else if (t === 'clock') {
      const p = place(), d = localDate(s.time, p.tz);
      clockLabel.textContent = `현지 시각 · ${p.name}`;
      clock.textContent = `${pad(d.h)}:${pad(d.mi)}`;
      clockSmall.textContent = `${d.y}. ${d.mo}. ${d.d}.`;
      slider.value = String(Math.round((s.time - nightStart(s.time, p.tz)) / 60_000));
    } else {
      clockLabel.textContent = '지방항성시';
      clock.textContent = fmtHours(c.lstDeg);
      clockSmall.textContent = '자오선에 걸린 적경';
      slider.value = String(s.lstHours);
    }
  }

  function syncControls() {
    const on = (action: string, yes: boolean) => {
      const b = root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`);
      if (!b) return;
      b.classList.toggle('on', yes);
      b.setAttribute('aria-pressed', String(yes));
    };
    on('view-one', s.view === 'one');
    on('view-four', s.view === 'four');
    on('kind-horizon', s.kind === 'horizon');
    on('kind-equatorial', s.kind === 'equatorial');
    for (const m of Object.keys(MODE_LABEL)) on('mode-' + m, s.mode === m);
    for (const x of SEASONS) on('season-' + x.sunLonDeg, s.sunLonDeg === x.sunLonDeg);
    on('style-print', s.style === 'print');
    on('style-dark', s.style === 'dark');
    // 보기·지도·조건에 따라 보이는 칸
    const tags = new Set<string>([s.view, s.kind, ...(s.view === 'one' ? [s.mode] : ['season'])]);
    if (s.view === 'one' && s.kind === 'equatorial') tags.add('center'); // 네 계절 비교는 늘 적경 12h가 가운데
    for (const el of root.querySelectorAll<HTMLElement>('[data-show]')) el.hidden = !el.dataset.show!.split(' ').some((t) => tags.has(t));
    const value = (key: string, v: string) => {
      const el = root.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-key="${key}"]`);
      if (!el) return;
      el.value = v;
      const out = el.closest('label')?.querySelector('output');
      if (out) out.textContent = v + ((el as HTMLInputElement).dataset.unit ?? '');
    };
    value('latDeg', String(s.latDeg));
    value('fourLat', String(s.latDeg));
    value('hour', String(s.hoursFromMidnight));
    value('fourHour', String(s.hoursFromMidnight));
    value('center', s.center);
    value('place', s.place);
    value('date', isoDate(nightStart(s.time, place().tz), place().tz));
    value('magLimit', String(s.magLimit));
    for (const key of ['answers', 'caption', 'sunTable'] as const) (root.querySelector(`[data-key="${key}"]`) as HTMLInputElement).checked = s[key];
    for (const [key] of LAYER_LABEL) (root.querySelector(`[data-key="layer-${key}"]`) as HTMLInputElement).checked = s.layers[key];
    ui.find('.kind-note').textContent = s.kind === 'horizon'
      ? '하늘을 올려다본 모양이에요. 가운데가 천정, 둘레가 지평선이고 북이 위, 동이 왼쪽이에요.'
      : '적경과 적위로 편 온 하늘 지도예요. 어두운 곳은 그 시각에 지평선 아래예요.';
    ui.find('.mode-note').textContent = s.mode === 'season'
      ? '태양이 황도 위를 고르게 돈다고 본 이상화 모형이에요. 시각은 지방 태양시(태양이 남중할 때 12시)예요.'
      : s.mode === 'date' ? '실제 날짜의 천문력으로 그려요. 시각은 그 장소의 표준시예요.'
        : '날짜와 태양을 정하지 않고 위도와 지방항성시만 정해요. 좌표계 수업에 맞아요.';
    ui.find('.seed-note').textContent = `순서 씨앗 ${s.seed}: 같은 씨앗이면 늘 같은 순서예요.`;
  }

  function syncStats() {
    if (s.view === 'four') {
      ui.stats.innerHTML = metrics([
        ['관측지', latText(s.latDeg)],
        ['관측 시각', HOURS[String(s.hoursFromMidnight)] ?? ''],
        ['별', `${s.magLimit}등급까지`],
        ['순서 씨앗', String(s.seed)],
      ]);
      note.textContent = s.answers
        ? `자오선(남-천정-북)에 걸린 적경이 계절마다 6h씩 달라요. 태양의 반대쪽 하늘이 한밤중에 ${equatorMeridianText(s.latDeg)}에 와요.`
        : '자오선에 걸린 적경을 읽고, 태양이 어느 쪽에 있을 때인지 생각해 보세요.';
      return;
    }
    const c = conditions();
    const n = chartCounts(c, s.magLimit);
    const alt = sunAlt(c);
    const items: [string, string][] = [['자오선의 적경 (지방항성시)', fmtHours(c.lstDeg)]];
    if (s.mode === 'season') {
      const sun = idealSun(s.sunLonDeg);
      items.push(['태양 적경·적위', `${fmtHours(sun.raDeg)} · ${signed(sun.decDeg)}°`]);
    }
    if (alt !== null) items.push(['태양 고도', `${signed(alt)}° (${twilight(alt)})`]);
    items.push([s.kind === 'horizon' ? '지평선 위의 별' : '그린 별', s.kind === 'horizon' ? `${n.up} / ${n.all}개` : `${n.all}개 (지평선&nbsp;위&nbsp;${n.up})`]);
    ui.stats.innerHTML = metrics(items);
    note.textContent = alt !== null && alt > -6 ? '태양이 지평선 가까이나 위에 있어 실제로는 하늘이 밝아 별이 잘 보이지 않아요.' : '';
  }


  function sync() {
    one.hidden = s.view !== 'one';
    four.hidden = s.view !== 'four';
    syncControls();
    syncFooter();
    syncStats();
    draw();
  }

  // ---------- 교재용 저장 ----------

  function sceneLink(): string {
    const d = DEFAULT_LAYERS;
    const show = (Object.keys(d) as (keyof ChartLayers)[]).filter((k) => s.layers[k]);
    const sameLayers = (Object.keys(d) as (keyof ChartLayers)[]).every((k) => s.layers[k] === d[k]);
    const p = place(), t = localDate(s.time, p.tz);
    return sceneUrl(pageBase(), {
      view: s.view === 'four' ? 'four' : null,
      chart: s.kind === 'equatorial' ? 'equatorial' : null,
      cond: s.view === 'one' && s.mode !== 'season' ? s.mode : null,
      lat: s.mode === 'date' && s.view === 'one' ? null : s.latDeg,
      sun: s.view === 'one' && s.mode === 'season' ? Math.round(s.sunLonDeg * 100) / 100 : null,
      hour: (s.view === 'four' || s.mode === 'season') && s.hoursFromMidnight ? s.hoursFromMidnight : null,
      lst: s.view === 'one' && s.mode === 'manual' ? Number(s.lstHours.toFixed(2)) : null,
      place: s.view === 'one' && s.mode === 'date' ? p.id : null,
      date: s.view === 'one' && s.mode === 'date' ? `${t.y}-${pad(t.mo)}-${pad(t.d)}T${pad(t.h)}:${pad(t.mi)}` : null,
      mag: s.magLimit === 5 ? null : s.magLimit,
      show: sameLayers ? null : show.join(',') || 'none',
      center: s.center === 'meridian' ? 'meridian' : null,
      style: s.style === 'dark' ? 'dark' : null,
      caption: s.caption ? null : 0,
      seed: s.view === 'four' ? s.seed : null,
      answers: s.view === 'four' && s.answers ? 1 : null,
      clue: s.sunTable ? 1 : null,
    }, '#D/star-chart');
  }

  const r4 = (v: number) => Number(v.toFixed(4));
  function exportMeta(): ExportMeta {
    const c = conditions();
    const sun = c.sun ? horVecToAltAz(eqToHorVec(c.sun, c.lstDeg, c.latDeg)) : null;
    const n = chartCounts(c, s.magLimit);
    const p = place();
    return {
      app: 'BHNB-simulator',
      experiment: 'CHART-01',
      modelVersion: CHART_MODEL_VERSION,
      created: new Date().toISOString(),
      inputs: {
        kind: s.kind, mode: s.mode, latDeg: c.latDeg, magLimit: s.magLimit, layers: { ...s.layers },
        ...(s.kind === 'equatorial' ? { mapCenterRaHours: r4(options(c).centerRaDeg! / 15) } : {}),
        ...(s.mode === 'season' ? { sunLongitudeDeg: s.sunLonDeg, localApparentSolarHoursFromMidnight: s.hoursFromMidnight } : {}),
        ...(s.mode === 'manual' ? { localSiderealHours: s.lstHours } : {}),
        ...(s.mode === 'date' ? { place: { id: p.id, name: p.name, lat: p.lat, lon: p.lon, utcOffsetHours: p.tz }, timeUtc: new Date(s.time).toISOString() } : {}),
      },
      results: {
        localSiderealHours: r4(c.lstDeg / 15),
        ...(c.sun ? { sunRaHours: r4(wrap360(Math.atan2(c.sun[1], c.sun[0]) * 180 / Math.PI) / 15), sunDecDeg: r4(Math.asin(c.sun[2]) * 180 / Math.PI), sunAltitudeDeg: r4(sun!.alt), sky: twilight(sun!.alt) } : {}),
        starsAboveHorizon: n.up, starsBrighterThanLimit: n.all,
      },
      assumptions: [
        '별 위치는 앱의 별 목록(히파르코스 기반, J2000). 세차·고유 운동·광행차·대기 굴절은 넣지 않음',
        s.kind === 'horizon' ? '지평 성도: 방위정거 투영, 천정 가운데, 북 위·동 왼쪽, 지평선 아래는 그리지 않음' : '적도 지도: 등거리 원통 투영, 동(적경 증가)이 왼쪽, 지도 양 끝에서 자름',
        s.mode === 'season' ? '이상화 모형: 태양은 황도 위를 고르게(원 궤도), 시각은 지방 겉보기 태양시. 실제 날짜·표준시 자정과 다를 수 있음'
          : s.mode === 'date' ? '실제 천문력(astronomy-engine)으로 태양·달·행성과 항성시를 계산' : '날짜를 정하지 않은 조건: 위도와 지방항성시만 씀',
      ],
      url: sceneLink(),
    };
  }

  function chartSvg(): { svg: string; w: number; h: number } {
    const c = conditions();
    const svg = chartDocument(chartScene(c, options(c)), { style: s.style, size: 1000, ...(s.caption ? caption(c) : {}) });
    const [, w, h] = /width="([\d.]+)" height="([\d.]+)"/.exec(svg)!.map(Number);
    return { svg, w, h };
  }

  async function save(action: string) {
    const out = ui.find('.save-note');
    let ok = false;
    if (action === 'save-svg') {
      const name = `chart01-${stamp()}`;
      ok = downloadFile(name + '.svg', svgAddMeta(chartSvg().svg, exportMeta()), 'image/svg+xml');
      out.textContent = ok ? `${name}.svg를 저장했어요 (벡터, 설정 정보 포함).` : 'SVG를 저장하지 못했어요.';
    } else if (action === 'save-png') {
      const name = `chart01-${stamp()}`;
      const { svg, w, h } = chartSvg();
      const css = await fontCss();
      const canvas = await svgCanvas(svg.replace(/^<svg[^>]*>/, (tag) => `${tag}<style>${css}</style>`), w, h, 2.4);
      const blob = canvas && await canvasPng(canvas, exportMeta());
      ok = !!blob && downloadBlob(name + '.png', blob);
      out.textContent = ok ? `${name}.png를 저장했어요 (${canvas!.width}×${canvas!.height} 화소, 설정 정보 포함).` : 'PNG를 만들지 못했어요.';
    } else if (action === 'save-json') {
      const name = `chart01-${stamp()}`;
      ok = downloadFile(name + '.json', JSON.stringify(exportMeta(), null, 2), 'application/json');
      out.textContent = ok ? `${name}.json을 저장했어요.` : 'JSON을 저장하지 못했어요.';
    } else if (action === 'sheet-student') {
      // 파일 이름에도 계절·씨앗을 넣지 않는다 (교사용과 같은 실험 ID만)
      const name = `annual01-student-${stamp()}`;
      ok = downloadFile(name + '.svg', studentSheet(seasonSet(s.latDeg, s.hoursFromMidnight, s.seed), sheetOptions()), 'image/svg+xml');
      out.textContent = ok ? `${name}.svg를 저장했어요 (A4, 학생용). 브라우저로 열어 인쇄할 수 있어요.` : '활동지를 저장하지 못했어요.';
    } else if (action === 'sheet-teacher') {
      const name = `annual01-teacher-${stamp()}`;
      ok = downloadFile(name + '.svg', teacherSheet(seasonSet(s.latDeg, s.hoursFromMidnight, s.seed), sheetOptions(), s.seed, sceneLink()), 'image/svg+xml');
      out.textContent = ok ? `${name}.svg를 저장했어요 (A4, 교사용 정답).` : '정답지를 저장하지 못했어요.';
    } else if (action === 'sheet-json') {
      const name = `annual01-answers-${stamp()}`;
      const set = seasonSet(s.latDeg, s.hoursFromMidnight, s.seed);
      const meta = {
        app: 'BHNB-simulator', experiment: 'ANNUAL-01', modelVersion: ANNUAL_MODEL_VERSION, created: new Date().toISOString(), seed: s.seed,
        inputs: { ...sheetOptions(), studentLayers: studentLayers(s.layers), observingTime: solarTimeText(s.hoursFromMidnight) },
        answers: answerKey(set),
        assumptions: [
          '네 성도는 위도·지방 태양시·투영·등급 한계·그림 크기가 같고 태양 황경(0·90·180·270°)만 다름',
          '태양은 황도 위를 고르게(원 궤도). 실제 분점·지점 날짜와 표준시 자정을 쓰지 않음',
          '글자 순서는 씨앗으로 섞고, 계절 차례(앞·뒤로 한 칸씩)를 그대로 따르는 순서는 쓰지 않음',
          '학생용 활동지에서는 태양·행성·별자리 이름을 지움',
        ],
        url: sceneLink(),
      };
      ok = downloadFile(name + '.json', JSON.stringify(meta, null, 2), 'application/json');
      out.textContent = ok ? `${name}.json을 저장했어요 (정답과 조건).` : 'JSON을 저장하지 못했어요.';
    } else if (action === 'copy-link') {
      const url = sceneLink();
      ok = await copyText(url);
      out.textContent = ok ? `이 장면의 주소를 복사했어요.${s.view === 'four' ? ' 순서 씨앗이 들어 있어 학생에게 주면 정답을 볼 수 있어요.' : ''}` : `복사하지 못했어요. 이 주소를 직접 복사하세요: ${url}`;
    }
  }

  function teacherPanel(): string {
    return `<details class="teacher-notes"><summary>교사용 설명 (투영과 가정)</summary>
        <p>별·선·눈금은 모두 같은 별 목록(히파르코스 기반, J2000)의 방향벡터에서 계산합니다. 지평 성도는 방위정거 투영(천정 가운데, 천정거리에 비례한 반지름, 북 위·동 왼쪽)이고, 적도 지도는 적경-적위 직사각형(동이 왼쪽)입니다. 적도 지도는 극에 가까울수록 동서로 늘어나 보이고, 지도 양 끝에서 선을 끊습니다.</p>
        <p><b>계절(이상화)</b>은 태양이 황도 위를 고르게 돈다고 보고, 태양 황경 L에서 태양의 적경 α☉를 구한 뒤 지방항성시 = α☉ + 15° × (지방 태양시 − 12시)로 정합니다. 한밤중이면 태양의 정반대 적경이 자오선에 옵니다. 실제 분점·지점 날짜나 표준시 자정이 아닙니다.</p>
        <p><b>날짜와 시각</b>은 astronomy-engine으로 그 장소의 항성시와 태양·달·행성의 방향을 계산합니다. 별은 J2000이라 세차(25년에 약 0.35°)만큼 어긋날 수 있고, 대기 굴절은 넣지 않았습니다.</p>
        <p><b>네 계절 비교</b>의 학생용 활동지에는 날짜·계절·순서 씨앗을 넣지 않고, 태양·행성·별자리 이름을 지웁니다. 순서는 씨앗으로 섞되 계절 차례대로(앞으로나 뒤로 한 칸씩) 놓이는 순서는 쓰지 않습니다. 공전 그림의 분점·지점과 춘분점 방향이 정답을 하나로 정하는 단서입니다. 새 상황 문제는 <b>성도 한 장</b>에서 조건 글을 끄고 원하는 태양 황경으로 저장하면 됩니다.</p>
      </details>
      <div data-show="one">
        <p class="field-label">교재용 저장</p>
        <div class="seg" role="group" aria-label="바탕">${button('style-print', '인쇄용 (흰 바탕)')}${button('style-dark', '발표용 (어두운 바탕)')}</div>
        <label class="lab-check"><input type="checkbox" data-key="caption" /> 성도 위에 조건 쓰기 (학생용으로 줄 때는 끄세요)</label>
        <div class="lab-buttons">${button('save-svg', '성도 SVG')}${button('save-png', '성도 PNG')}${button('save-json', '설정 JSON')}${button('copy-link', '이 장면 주소 복사')}</div>
      </div>
      <div data-show="four">
        <p class="field-label">활동지 저장 (A4)</p>
        <label class="lab-check"><input type="checkbox" data-key="sunTable" /> 학생용에 태양 적경 표(단서)도 넣기</label>
        <div class="lab-buttons">${button('sheet-student', '학생용 활동지 SVG')}${button('sheet-teacher', '교사용 정답 SVG')}${button('sheet-json', '정답 JSON')}${button('copy-link', '이 장면 주소 복사')}</div>
      </div>
      <p class="hint save-note" aria-live="polite"></p>`;
  }

  setPlaying(false);
  return {
    show() {
      setPlaying(false);
      sync();
      draw(true);
    },
    hide() {
      setPlaying(false);
    },
    resize() {
      draw();
    },
    render(dt: number) {
      if (!s.playing) return;
      const t = Math.min(dt, 0.25) * (still.matches ? 0.5 : 1);
      const tr = track();
      if (tr === 'season') s.sunLonDeg = wrap360(s.sunLonDeg + s.speed * t);
      else if (tr === 'clock') s.time += s.speed * 60_000 * t;
      else if (tr === 'lst') s.lstHours = (s.lstHours + (s.speed / 60) * t) % 24;
      sinceDraw += dt;
      if (sinceDraw >= FRAME) sync();
    },
  };
}

/**
 * 앱의 글꼴을 담은 @font-face. SVG를 그림으로 불러와 PNG로 만들 때는 페이지의 글꼴을 쓰지 못하므로 함께 넣는다.
 * 글꼴을 읽지 못하면 빈 글이고, 그때는 컴퓨터에 있는 글꼴로 그려진다.
 */
async function fontCss(): Promise<string> {
  try {
    const faces = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules].filter((r) => r instanceof CSSFontFaceRule)
      .map((r) => ({ style: r.style, url: new URL(/url\("?([^")]+)/.exec(r.style.getPropertyValue('src'))![1], sheet.href ?? location.href).href })));
    return (await Promise.all(faces.map(async ({ style, url }) => {
      const blob = await (await fetch(url)).blob();
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      return `@font-face{font-family:"BHNB Sans";font-weight:${style.getPropertyValue('font-weight')};src:url(${data})}`;
    }))).join('');
  } catch {
    return '';
  }
}

function questions(): string {
  const q = (title: string, answer: string) => `<details class="inquiry"><summary>${title}</summary><p>${answer}</p></details>`;
  return `<p class="hint">답은 생각해 본 뒤 눌러서 여세요.</p>`
    + q('별의 적경·적위는 1년 내내 거의 같은데, 왜 계절마다 밤하늘이 달라질까?', '지구가 공전하면서 태양이 보이는 방향이 바뀌기 때문이에요. 밤에는 태양의 반대쪽 하늘을 봐요. 동지 무렵에는 태양이 적경 18h 쪽에 있어서 한밤중에는 적경 6h 부근(오리온자리)이 남쪽 하늘에 와요.')
    + q('한 달 뒤 같은 시각에는 자오선의 적경이 얼마나 달라질까?', '태양은 하루에 약 1°씩 적경이 커지는 쪽(동쪽)으로 가요. 한 달이면 약 30°, 적경으로 약 2h예요. 그래서 같은 별은 한 달에 약 2시간씩 일찍 남중해요.')
    + q('같은 날 저녁 9시와 새벽 3시의 하늘은 어떻게 다를까?', '지구가 자전해서 6시간이면 적경 6h만큼 다른 하늘이 남쪽에 와요. 그래서 겨울철 별자리를 가을 새벽에 미리 볼 수도 있어요.')
    + q('북극성 둘레의 별은 왜 네 계절 성도에 모두 있을까?', '서울(북위 37.5°)에서는 적위가 +52.5°보다 큰 별은 지평선 아래로 지지 않아요(주극성). 그래서 북쪽 하늘의 별은 계절에 따라 도는 자리만 달라지고 사라지지 않아요.');
}

/** 주소의 ?chart=equatorial&sun=90 같은 장면을 처음 한 번 적용 */
function applyQuery(s: ChartLabState) {
  const q = new URLSearchParams(location.search);
  const num = (key: string, lo: number, hi: number): number | null => {
    const v = q.get(key);
    const n = Number(v);
    return v !== null && v !== '' && Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : null;
  };
  if (q.get('view') === 'four') s.view = 'four';
  if (q.get('chart') === 'equatorial') s.kind = 'equatorial';
  const cond = q.get('cond');
  if (cond === 'date' || cond === 'manual') s.mode = cond;
  const lat = num('lat', -90, 90);
  if (lat !== null) s.latDeg = lat;
  const sun = num('sun', 0, 360);
  if (sun !== null) s.sunLonDeg = sun % 360;
  const hour = num('hour', -6, 6);
  if (hour !== null) s.hoursFromMidnight = Math.round(hour);
  const lst = num('lst', 0, 24);
  if (lst !== null) s.lstHours = lst % 24;
  const where = LOCATIONS.find((l) => l.id === q.get('place'));
  if (where) s.place = where.id;
  const date = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(q.get('date') ?? '');
  if (date) {
    const [y, mo, d, h, mi] = date.slice(1).map(Number);
    const t = new Date(0);
    t.setUTCFullYear(y, mo - 1, d);
    t.setUTCHours(h, mi, 0, 0);
    const tz = (LOCATIONS.find((l) => l.id === s.place) ?? LOCATIONS[0]).tz;
    if (Number.isFinite(t.getTime())) s.time = t.getTime() - tz * 3_600_000;
  }
  const mag = num('mag', 1, 5.8);
  if (mag !== null) s.magLimit = mag;
  const show = q.get('show');
  if (show !== null) {
    const on = new Set(show.split(','));
    for (const k of Object.keys(s.layers) as (keyof ChartLayers)[]) s.layers[k] = on.has(k);
  }
  if (q.get('center') === 'meridian') s.center = 'meridian';
  if (q.get('style') === 'dark') s.style = 'dark';
  if (q.get('caption') === '0') s.caption = false;
  const seed = num('seed', 0, 2 ** 32 - 1);
  if (seed !== null) s.seed = Math.floor(seed);
  if (q.get('answers') === '1') s.answers = true;
  if (q.get('clue') === '1') s.sunTable = true;
}
