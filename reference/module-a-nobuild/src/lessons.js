// 수업 주제별 장면. 2027 겨울학교 강의계획서의 천문 이론 차시에 맞췄다.
// apply(app)는 두 화면과 시계를 그 수업의 시작 장면으로 맞추고,
// controls(app, el)는 패널에 그 수업 전용 조작을 만들고 값 갱신 함수를 돌려준다.

import {
  localParts, utcFromLocal, formatLocalDate, formatLocalTime, formatHours, formatDeg, lonLatFromVector, unitFromLonLat,
} from './core/frames.js';
import { PLACES, placeById } from './core/places.js';
import { BODY_BY_ID, Snapshot, nextOpposition, retrogradeWindow, constellationAt } from './core/ephemeris.js';
import { PARALLAX_STARS, parallaxStar, distancePc, distanceLy } from './core/parallax.js';
import { h, segmented, select, slider } from './ui/dom.js';

export const SKY_BASE = {
  constLines: true, constNames: true, starNames: true, planets: true,
  altaz: false, equatorial: false, ecliptic: false, equator: false, meridian: false, poles: false,
  atmosphere: true, ground: 'solid', cardinal: true, trails: false, coordArcs: 'none',
};
export const SPACE_BASE = {
  orbits: true, trails: false, moon: true, axis: true, equator: false, observer: true,
  sightSun: false, sightAntiSun: false, sightSel: true, sightView: true, zodiac: true,
  bgStars: true, planets: true,
};
const TRAIL_BASE = { stars: true, bodies: [], selected: true, retroColor: false };
const DAY = 86400e3;

// 겨울철 저녁에 잘 보이는 밝은 별 (선택 우선순위)
const WINTER = [27989, 24436, 32349, 24608, 21421, 37826];

/** 오늘(관측지 시간대) hour:minute 의 UTC 밀리초 */
export function todayAt(app, hour, minute = 0) {
  const tz = app.place.tz;
  const p = localParts(Date.now(), tz);
  return utcFromLocal(p.y, p.mo, p.d, hour, minute, tz);
}

/** 두 화면·시계를 한 번에 설정 */
export function configure(app, cfg) {
  const { sky, space, clock } = app;
  if (cfg.place) app.place = { ...placeById(cfg.place) };
  clock.setTime(cfg.time ?? clock.t);
  clock.setSpeed(cfg.speed || '10min');
  clock.direction = 1;
  clock.playing = !!cfg.playing;
  app.setParallax(null);
  sky.track = false;

  const s = cfg.sky || {};
  sky.setMode(s.mode || 'horizon');
  sky.layers = { ...SKY_BASE, ...(s.layers || {}) };
  sky.trail = { ...TRAIL_BASE, ...(cfg.trail || {}) };
  sky.magLimit = s.magLimit ?? 5.8;
  sky.extraNote = s.note || '';

  const sp = cfg.space || {};
  space.frame = sp.frame || 'helio';
  space.layers = { ...SPACE_BASE, ...(sp.layers || {}) };
  space.extraNote = sp.note || '';
  space.setCamMode(sp.cam || 'orbit', { offset: sp.camOffset });

  app.selection = null;
  app.refresh();

  const look = typeof s.look === 'function' ? s.look(app) : s.look;
  if (look) sky.lookAt(...look);
  if (s.sphereView) sky.setSphereView(...s.sphereView);
  if (cfg.parallax) app.setParallax(cfg.parallax);
  const sel = typeof cfg.select === 'function' ? cfg.select(app) : cfg.select;
  app.select(sel || null);
  if (cfg.track) sky.setTrack(true);
  sky.clearTrails();
  space.clearTrails();
  app.refresh();
  app.emit('config');
}

/** 고도 minAlt 이상인 밝은 별 (prefer의 HIP 순서를 먼저) */
function brightStarAbove(app, minAlt = 25, prefer = []) {
  const cat = app.catalog;
  const snap = app.snap;
  const altOf = (i) => snap.horOf(snap.rotateVec(cat.starVec(i), 'EQJ', 'EQD')).alt;
  for (const hip of prefer) {
    const i = cat.hipIndex.get(hip);
    if (i !== undefined && altOf(i) > minAlt) return { kind: 'star', index: i };
  }
  for (let i = 0; i < cat.count && cat.mag[i] < 2; i++) {
    if (cat.hasProperName(i) && altOf(i) > minAlt) return { kind: 'star', index: i };
  }
  return null;
}

/** EQD 방향이 속한 별자리의 한국어 이름 */
export function constellationName(app, snap, eqd) {
  const j = lonLatFromVector(snap.rotateVec(eqd, 'EQD', 'EQJ'));
  const sym = constellationAt(j.lon, j.lat);
  return app.catalog.constKo.get(sym) || sym;
}

const dateStr = (ms, tz) => formatLocalDate(ms, tz);

function modeButtons(app) {
  const seg = segmented([
    { value: 'sphere', label: '천구 모형' },
    { value: 'horizon', label: '관찰자 시점' },
  ], app.sky.mode, (v) => {
    app.sky.setMode(v);
    if (v === 'horizon') app.sky.lookAt('HOR', 180, 35, 90);
  });
  app.onScoped('skymode', (m) => seg.set(m));
  return h('div', { class: 'row' }, h('span', { class: 'muted small' }, '하늘 화면'), seg);
}

function arcButtons(app, initial) {
  const seg = segmented([
    { value: 'altaz', label: '방위각·고도' },
    { value: 'radec', label: '적경·적위' },
    { value: 'both', label: '둘 다' },
    { value: 'none', label: '끄기' },
  ], initial, (v) => {
    app.sky.setLayers({ coordArcs: v, altaz: v === 'altaz' || v === 'both' || app.sky.layers.altaz, equatorial: v === 'radec' || v === 'both' || app.sky.layers.equatorial });
    seg.set(v);
    app.emit('layers');
  });
  return h('div', { class: 'row' }, h('span', { class: 'muted small' }, '좌표 표시'), seg);
}

// ------------------------------------------------------------------ 수업 목록

export const LESSONS = [
  {
    id: 'free',
    tab: '자유 탐구',
    week: '시작',
    title: '자유 탐구',
    intro: '지금 이 순간의 하늘과, 그 하늘을 만드는 지구의 모습을 나란히 봅니다. 두 화면은 <b>같은 시계</b>로 움직입니다.',
    tasks: [
      '아래 시간 막대의 ▶를 눌러 시간을 흐르게 해 보세요.',
      '하늘 화면에서 별이나 행성을 눌러 정보를 확인하세요.',
      '오른쪽 우주 화면의 노란 관측자 표식과 초록 시선이 하늘 화면과 어떻게 이어지는지 보세요.',
      '위쪽 수업 탭을 눌러 주제별 장면으로 이동하세요.',
    ],
    apply(app) {
      configure(app, {
        time: Date.now(), speed: '10min',
        sky: { mode: 'horizon', look: ['HOR', 180, 30, 85] },
        space: { cam: 'earth' },
      });
    },
  },

  {
    id: 'celestial',
    tab: '천구와 지평좌표계',
    week: '1주차',
    title: '천구와 지평좌표계',
    intro: '관측자를 가운데 두고 하늘을 커다란 공, <b>천구</b>로 생각합니다. 천구 위 별의 위치는 <b>방위각</b>(북쪽에서 동쪽으로 잰 각)과 <b>고도</b>(지평선에서 잰 높이)로 나타냅니다.',
    tasks: [
      '천구 모형을 돌려 보며 천정, 지평선, 자오선을 찾아보세요.',
      '하늘 화면에서 별을 하나 눌러 방위각과 고도를 읽어 보세요.',
      '▶를 눌러 시간을 흐르게 하면 같은 별의 방위각과 고도는 어떻게 바뀌나요?',
      '‘관찰자 시점’으로 바꿔 같은 별을 실제 하늘에서 찾아보세요.',
    ],
    apply(app) {
      configure(app, {
        time: todayAt(app, 21), speed: '10min',
        sky: { mode: 'sphere', layers: { altaz: true, meridian: true, coordArcs: 'altaz', constNames: false }, sphereView: [150, 30, 320] },
        space: { cam: 'earth', layers: { sightView: false } },
        select: (a) => brightStarAbove(a, 25, WINTER),
      });
    },
    controls(app, el) {
      el.append(modeButtons(app), arcButtons(app, 'altaz'));
    },
  },

  {
    id: 'diurnal',
    tab: '일주운동',
    week: '3주차',
    title: '항성의 일주운동',
    intro: '지구는 하루에 한 바퀴 서쪽에서 동쪽으로 자전합니다. 그래서 별은 <b>천구 북극</b>을 중심으로 동쪽에서 서쪽으로, 1시간에 약 15°씩 도는 것처럼 보입니다.',
    tasks: [
      '북쪽 하늘에서 별들이 도는 중심을 찾아보세요. 그 가까이에 있는 별은 무엇인가요?',
      '동·남·서쪽 하늘로 방향을 바꿔 별이 움직이는 모양을 비교해 보세요.',
      '관측 위치를 북극, 적도, 시드니로 바꾸면 일주운동의 모양이 어떻게 달라지나요?',
      '천구 북극의 고도를 관측 위치의 위도와 비교해 보세요.',
      '궤적의 호가 90°가 되려면 몇 시간이 걸릴까요? 아래 측정값으로 확인해 보세요.',
    ],
    apply(app) {
      configure(app, {
        time: todayAt(app, 19), speed: '10min', playing: true,
        sky: { mode: 'horizon', look: ['HOR', 0, 38, 95], layers: { trails: true, poles: true }, note: '궤적은 3등급보다 밝은 별만 그립니다' },
        trail: { stars: true },
        space: { cam: 'earth' },
      });
    },
    controls(app, el) {
      const dirs = segmented([
        { value: 0, label: '북' }, { value: 90, label: '동' }, { value: 180, label: '남' },
        { value: 270, label: '서' }, { value: 'z', label: '천정' },
      ], 0, (v) => {
        if (app.sky.mode !== 'horizon') app.sky.setMode('horizon');
        if (v === 'z') app.sky.lookAt('HOR', 180, 89.5, 120);
        else app.sky.lookAt('HOR', +v, v === 0 ? Math.max(20, Math.min(60, Math.abs(app.place.lat))) : 35, 95);
        dirs.set(v);
      });
      const places = segmented(
        ['seoul', 'pole', 'equator', 'sydney'].map((id) => ({ value: id, label: placeById(id).name.split(' ')[0] })),
        app.place.id, (id) => {
          app.setPlace(placeById(id));
          places.set(id);
        },
      );
      app.onScoped('place', (p) => places.set(p.id));
      const ground = segmented([{ value: 'solid', label: '땅 보이기' }, { value: 'clear', label: '땅 투명하게' }], app.sky.layers.ground, (v) => {
        app.sky.setLayers({ ground: v });
        ground.set(v);
        app.emit('layers');
      });
      const out = h('div', { class: 'readout' });
      el.append(
        h('div', { class: 'row' }, h('span', { class: 'muted small' }, '보는 방향'), dirs),
        h('div', { class: 'row' }, h('span', { class: 'muted small' }, '관측 위치'), places),
        h('div', { class: 'row' }, ground),
        out,
      );
      return () => {
        const start = app.sky.trailStartMs;
        if (start == null || !app.sky.layers.trails) {
          out.innerHTML = '<span class="muted">궤적을 켜면 걸린 시간과 별이 돈 각을 보여 줍니다.</span>';
          return;
        }
        const hours = Math.abs(app.clock.t - start) / 3600e3;
        const hh = Math.floor(hours);
        const mm = Math.floor((hours - hh) * 60);
        out.innerHTML = `궤적을 그린 시간 <b>${hh}시간 ${mm}분</b><br>그동안 별이 돈 각 <b>약 ${(hours * 15.041).toFixed(0)}°</b>`
          + `<br><span class="muted small">천구 북극의 고도 ≈ 위도 ${formatDeg(app.place.lat, 1)}</span>`;
      };
    },
  },

  {
    id: 'equatorial',
    tab: '적도좌표계',
    week: '4주차',
    title: '천구와 적도좌표계',
    intro: '지구 자전축을 늘인 곳이 <b>천구 북극</b>, 지구 적도면을 넓힌 곳이 <b>천구 적도</b>입니다. 별의 위치를 <b>적경</b>(춘분점에서 동쪽으로 잰 각, 시간 단위)과 <b>적위</b>(천구 적도에서 잰 각)로 나타내면 시간이 흘러도 값이 거의 변하지 않습니다. 적도의 망원경의 극축 정렬과 GOTO가 이 좌표계를 씁니다.',
    tasks: [
      '별을 하나 고르고 ▶를 눌러 보세요. 방위각·고도와 적경·적위 가운데 어느 쪽이 변하나요?',
      '천구 북극의 고도를 관측 위치의 위도와 비교해 보세요. 극축 정렬과 어떤 관계가 있나요?',
      '춘분점(적경 0h)은 지금 하늘의 어디에 있나요?',
      '남쪽 자오선을 지나는 별의 적경과 지방항성시를 비교해 보세요.',
      '우주 화면에서 지구의 자전축과 적도면이 천구의 어디로 이어지는지 확인하세요.',
    ],
    apply(app) {
      configure(app, {
        time: todayAt(app, 21), speed: '10min',
        sky: { mode: 'sphere', layers: { equatorial: true, poles: true, meridian: true, coordArcs: 'radec', constNames: false }, sphereView: [120, 25, 320] },
        space: { cam: 'earth', layers: { equator: true, sightView: false } },
        select: (a) => brightStarAbove(a, 20, WINTER),
      });
    },
    controls(app, el) {
      const out = h('div', { class: 'readout' });
      el.append(modeButtons(app), arcButtons(app, 'radec'), out);
      return () => {
        const snap = app.snap;
        const eqd = app.sky.selectionEqd(snap);
        let html = `지방항성시 <b>${formatHours(snap.lst)}</b><br><span class="muted small">= 지금 남쪽 자오선을 지나는 적경</span>`;
        if (eqd) {
          const ra = lonLatFromVector(eqd).lon / 15;
          let ha = snap.lst - ra;
          ha = ((ha % 24) + 36) % 24 - 12;
          html += `<br>선택한 천체의 시간각 <b>${ha >= 0 ? '+' : '−'}${formatHours(Math.abs(ha))}</b>`
            + `<br><span class="muted small">시간각 = 지방항성시 − 적경 (＋이면 남중 뒤)</span>`;
        }
        out.innerHTML = html;
      };
    },
  },

  {
    id: 'annual',
    tab: '연주운동과 황도',
    week: '5주차',
    title: '항성의 연주운동과 황도',
    intro: '지구가 1년에 한 바퀴 태양 둘레를 공전하므로, 지구에서 보면 태양이 별자리 사이를 하루에 약 1°씩 서쪽에서 동쪽으로 옮겨 가는 것처럼 보입니다. 태양이 지나는 이 길이 <b>황도</b>입니다. 같은 까닭으로 같은 시각에 보이는 별자리도 계절마다 바뀝니다.',
    tasks: [
      '하루씩 넘기며 태양이 어느 별자리 앞을 지나는지 기록해 보세요.',
      '우주 화면에서 지구 → 태양 방향(노란 선)이 가리키는 별자리와 비교해 보세요.',
      '‘매일 밤 9시 남쪽 하늘’로 바꿔, 한 달 뒤 같은 시각에 보이는 별자리가 어떻게 바뀌는지 보세요.',
      '별은 매일 약 4분씩 일찍 뜹니다. 한 달이면 몇 시간 일찍 뜰까요?',
      '한밤중 남쪽 하늘의 별자리는 우주 화면의 어느 방향(파란 점선)에 있나요?',
    ],
    scene: 'sun',
    apply(app) {
      const night = this.scene === 'night';
      configure(app, {
        time: todayAt(app, night ? 21 : 12), speed: 'step-day', playing: true,
        sky: night
          ? { mode: 'horizon', look: ['HOR', 180, 35, 110], layers: { ecliptic: true }, note: '매일 같은 시각(밤 9시)의 하늘을 하루씩 보여 줍니다' }
          : {
            mode: 'chart', layers: { ecliptic: true, trails: true }, note: '대기를 없애고 낮에도 별을 보이게 했습니다 · 점 하나 = 하루',
            look: (a) => {
              const s = a.snap.bodies.Sun;
              const ll = lonLatFromVector(s.eqd);
              return ['EQD', ll.lon + 30, ll.lat, 110];
            },
          },
        trail: { stars: false, bodies: ['Sun'] },
        space: { cam: 'orbit', layers: { sightSun: true, sightAntiSun: true, sightSel: false, sightView: false } },
        select: night ? null : { kind: 'body', id: 'Sun' },
      });
    },
    controls(app, el) {
      const seg = segmented([
        { value: 'sun', label: '태양과 별자리' },
        { value: 'night', label: '매일 밤 9시 남쪽 하늘' },
      ], this.scene, (v) => {
        this.scene = v;
        this.apply(app);
        seg.set(v);
        app.emit('lesson-refresh');
      });
      const out = h('div', { class: 'readout' });
      el.append(h('div', { class: 'row' }, seg), out);
      return () => {
        const snap = app.snap;
        const sun = snap.bodies.Sun;
        out.innerHTML = `${dateStr(snap.utcMs, app.place.tz)}<br>태양의 황경 <b>${formatDeg(sun.elon, 1)}</b>`
          + `<br>태양이 있는 별자리 <b>${constellationName(app, snap, sun.eqd)}</b>`
          + `<br>한밤중 남쪽 하늘 방향 <b>${constellationName(app, snap, { x: -sun.eqd.x, y: -sun.eqd.y, z: -sun.eqd.z })}</b>`;
      };
    },
  },

  {
    id: 'parallax',
    tab: '연주시차',
    week: '6주차',
    title: '연주시차와 별까지의 거리',
    intro: '가까운 별은 지구가 공전하는 동안 멀리 있는 배경 별에 대해 1년에 한 번 작은 타원을 그립니다. 이 타원의 긴반지름에 해당하는 각이 <b>연주시차 p</b>이고, 별까지의 거리는 <b>d(pc) = 1 / p(″)</b>입니다. 실제 시차는 1″(1/3600°)보다 작아서 화면에서는 크게 과장해 보여 줍니다.',
    tasks: [
      '6개월 간격으로 별의 위치를 비교하세요. 그때 우주 화면에서 지구는 어디에 있나요?',
      '별을 바꾸어 가며 타원의 크기를 비교하세요. 가까운 별일수록 타원은 어떻게 되나요? (과장 배율을 같게 두고 비교)',
      '황도 가까이 있는 별(에리다누스자리 ε)과 황도에서 먼 별(백조자리 61)의 타원 모양을 비교하세요.',
      '아래 연주시차로 별까지의 거리를 계산하고 광년으로도 바꾸어 보세요. (1 pc ≈ 3.26 광년)',
    ],
    star: '61cyg',
    k: null,
    apply(app) {
      const star = parallaxStar(this.star);
      const k = this.k || niceK(0.3 * 3600 / star.plx);
      this.k = k;
      const fov = Math.max(0.8, (star.plx * k / 3600) * 6.5);
      configure(app, {
        time: Date.now(), speed: 'week', playing: true,
        sky: {
          mode: 'chart', layers: { trails: true, constLines: false, constNames: false, starNames: false, planets: false },
          note: '배경 별은 설명을 위해 만든 아주 먼 가상의 별입니다 · 광행차와 고유운동은 뺐습니다',
          look: (a) => {
            const ll = lonLatFromVector(a.snap.rotateVec(unitFromLonLat(star.ra, star.dec), 'EQJ', 'EQD'));
            return ['EQD', ll.lon, ll.lat, fov];
          },
        },
        trail: { stars: false, bodies: [] },
        space: { cam: 'orbit', camOffset: [0, 70, 22], layers: { sightSel: false, sightView: false, zodiac: false, moon: false } },
        parallax: { star, k },
        select: { kind: 'pstar', id: star.id },
      });
    },
    controls(app, el) {
      const lesson = this;
      const pick = select(PARALLAX_STARS.map((s) => ({ value: s.id, label: `${s.ko} (p = ${s.plx.toFixed(3)}″)` })), this.star, (id) => {
        lesson.star = id;
        lesson.k = null;
        lesson.apply(app);
        app.emit('lesson-refresh');
      });
      const kSlider = slider({
        label: '과장 배율', min: 2, max: 5, step: 0.05, value: Math.log10(this.k || 1000),
        format: (v) => `×${Math.round(10 ** v).toLocaleString()}`,
        onInput: (v) => {
          lesson.k = Math.round(10 ** v);
          app.setParallax({ star: parallaxStar(lesson.star), k: lesson.k });
        },
      });
      const out = h('div', { class: 'readout' });
      el.append(h('label', { class: 'field' }, h('span', {}, '가까운 별'), pick), kSlider, out);
      return () => {
        const s = parallaxStar(lesson.star);
        const k = app.parallax?.k || lesson.k;
        kSlider.set(Math.log10(k));
        out.innerHTML = `연주시차 p = <b>${s.plx.toFixed(3)}″</b><br>거리 d = 1 / p = <b>${distancePc(s).toFixed(2)} pc</b> ≈ <b>${distanceLy(s).toFixed(1)} 광년</b>`
          + `<br>화면 속 타원 긴반지름 ≈ <b>${(s.plx * k / 3600).toFixed(2)}°</b> (실제의 ${k.toLocaleString()}배)`
          + `<br><span class="muted small">${s.note}</span>`;
      };
    },
  },

  {
    id: 'retro',
    tab: '행성의 역행',
    week: '심화',
    title: '행성의 역행 운동',
    intro: '행성은 보통 별자리 사이를 서쪽에서 동쪽으로 움직이지만(순행), 지구가 바깥 행성을 따라잡아 추월할 때는 잠시 동쪽에서 서쪽으로 거꾸로 가는 것처럼 보입니다(<b>역행</b>). <b>2027년 2월 19일에 화성이 충</b>이 되어 1월 10일 무렵부터 4월 1일 무렵까지 사자자리에서 역행합니다. 겨울학교 기간에 직접 관측할 수 있습니다!',
    tasks: [
      '화성이 거꾸로(서쪽으로) 가기 시작하는 날과 다시 순행하는 날을 찾아보세요. 빨간 궤적이 역행 구간입니다.',
      '역행하는 동안 우주 화면에서 지구와 화성은 어떤 위치에 있나요?',
      '우주 화면을 ‘지구 중심’으로 바꿔 보세요. 화성이 그리는 경로는 어떤 모양인가요? (천동설의 주전원)',
      '금성(안쪽 행성)도 역행하나요? 언제 역행하나요?',
    ],
    planet: 'Mars',
    apply(app) {
      const id = this.planet;
      const inner = BODY_BY_ID[id].inner;
      const opp = nextOpposition(id, Date.now() - (inner ? 30 : 120) * DAY);
      const win = retrogradeWindow(id, opp);
      this.info = { opp, win };
      const start = (win ? win.start : opp) - (inner ? 25 : 50) * DAY;
      const oppSnap = new Snapshot(opp, app.place);
      const ll = lonLatFromVector(oppSnap.bodies[id].eqd);
      configure(app, {
        time: start, speed: id === 'Mercury' ? 'step-day' : 'step-2day', playing: true,
        sky: { mode: 'chart', look: ['EQD', ll.lon, ll.lat, inner ? 60 : 45], layers: { ecliptic: true, trails: true }, note: '점 하나 = 한 단계 · 빨간 선 = 역행' },
        trail: { stars: false, bodies: [id], retroColor: true },
        space: { cam: 'orbit', layers: { trails: true, sightView: false } },
        select: { kind: 'body', id },
      });
    },
    controls(app, el) {
      const lesson = this;
      const pick = select(['Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn'].map((id) => ({ value: id, label: BODY_BY_ID[id].ko })), this.planet, (id) => {
        lesson.planet = id;
        lesson.apply(app);
        app.emit('lesson-refresh');
      });
      const frame = segmented([{ value: 'helio', label: '태양 중심' }, { value: 'geo', label: '지구 중심' }], app.space.frame, (v) => {
        app.space.setFrame(v);
        frame.set(v);
      });
      app.onScoped('spaceframe', (f) => frame.set(f));
      const again = h('button', { class: 'btn', onclick: () => lesson.apply(app) }, '처음부터 다시');
      const toOpp = h('button', { class: 'btn', onclick: () => app.clock.setTime(lesson.info.opp, { jump: false }) }, '');
      const out = h('div', { class: 'readout' });
      el.append(
        h('div', { class: 'row' }, h('label', { class: 'field grow' }, h('span', {}, '행성'), pick)),
        h('div', { class: 'row' }, h('span', { class: 'muted small' }, '우주 화면'), frame),
        h('div', { class: 'row' }, again, toOpp),
        out,
      );
      return () => {
        const tz = app.place.tz;
        const b = BODY_BY_ID[lesson.planet];
        const { opp, win } = lesson.info || {};
        toOpp.textContent = b.inner ? '내합 날짜로' : '충 날짜로';
        if (!opp) return;
        const snap = app.snap;
        let html = `${b.inner ? '내합' : '충'} <b>${dateStr(opp, tz)}</b>`;
        if (win) html += `<br>역행 <b>${dateStr(win.start, tz)}</b> ~ <b>${dateStr(win.end, tz)}</b>`;
        html += `<br>지금 ${b.ko}의 위치 <b>${constellationName(app, snap, snap.bodies[lesson.planet].eqd)}</b>`;
        out.innerHTML = html;
      };
    },
  },
];

/** 보기 좋은 과장 배율 (유효숫자 2자리) */
function niceK(k) {
  const p = 10 ** Math.floor(Math.log10(k) - 1);
  return Math.round(k / p) * p;
}

export { PLACES };
