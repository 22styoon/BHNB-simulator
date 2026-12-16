// 패널, 시간 막대, 화면 도구, 단축키.

import { SPEEDS, STEP_BUTTONS } from '../core/clock.js';
import { PLACES, placeById, describePlace } from '../core/places.js';
import {
  formatLocalDate, formatLocalTime, formatHours, formatRA, formatDMS, formatDeg, compassName, tzLabel,
  toInputValue, fromInputValue, lonLatFromVector, localParts, utcFromLocal,
} from '../core/frames.js';
import { BODY_BY_ID, riseTransitSet } from '../core/ephemeris.js';
import { parallaxStar, distancePc, distanceLy } from '../core/parallax.js';
import { LESSONS, constellationName } from '../lessons.js';
import { h, segmented, checkbox, select, slider } from './dom.js';

const SKY_OPTS = [
  ['constLines', '별자리 선'], ['constNames', '별자리 이름'], ['starNames', '별 이름'], ['planets', '행성'],
  ['altaz', '지평좌표 격자'], ['equatorial', '적도좌표 격자'], ['equator', '천구 적도'], ['ecliptic', '황도'],
  ['meridian', '자오선'], ['poles', '천구의 극'], ['atmosphere', '대기 (낮 하늘)'], ['cardinal', '방위 글자'],
  ['trails', '궤적'],
];
const SPACE_OPTS = [
  ['orbits', '궤도선'], ['planets', '행성'], ['moon', '달'], ['axis', '자전축'], ['equator', '적도면'],
  ['observer', '관측자'], ['sightView', '관측자 시선'], ['sightSel', '선택한 천체 방향'],
  ['sightSun', '태양 방향'], ['sightAntiSun', '한밤중 방향'], ['zodiac', '황도 별자리'], ['bgStars', '배경 별'],
  ['trails', '궤적'],
];

export class UI {
  constructor(app) {
    this.app = app;
    this.syncers = [];
    this.buildTop();
    this.buildTimebar();
    this.buildViewTools();
    this.buildPlace();
    this.buildLayers();
    this.bindKeys();
    app.on('lesson', (L) => this.renderLesson(L));
    app.on('selection', () => this.renderInfo(true));
    app.on('track', () => this.renderInfo(true));
    app.on('place', () => {
      this.sync();
      this.renderInfo(true);
    });
    for (const ev of ['config', 'skymode', 'spaceframe', 'spacecam', 'layers', 'lesson-refresh', 'present']) app.on(ev, () => this.sync());
    this._last = 0;
  }

  $(id) {
    return document.getElementById(id);
  }

  /** 상태가 바뀌면 화면 조작부를 다시 맞춘다 */
  sync() {
    for (const f of this.syncers) f();
  }

  tick(now) {
    if (now - this._last < 120) return;
    this._last = now;
    this.updateClock();
    this.renderInfo(false);
    this.lessonUpdate?.();
  }

  // ---------------------------------------------------------------- 상단

  buildTop() {
    const app = this.app;
    const nav = this.$('lesson-tabs');
    this.tabs = LESSONS.map((L) => {
      const b = h('button', { type: 'button', role: 'tab', onclick: () => app.setLesson(L.id) },
        h('span', { class: 'wk' }, L.week), h('span', { class: 'nm' }, L.tab));
      b.dataset.id = L.id;
      nav.append(b);
      return b;
    });
    const stage = this.$('stage');
    const layoutBtns = [...this.$('layout-seg').querySelectorAll('button')];
    layoutBtns.forEach((b) => b.addEventListener('click', () => {
      stage.dataset.layout = b.dataset.layout;
      layoutBtns.forEach((x) => x.classList.toggle('on', x === b));
    }));
    const pres = this.$('btn-present');
    pres.addEventListener('click', () => app.setPresent(!app.present));
    this.syncers.push(() => pres.classList.toggle('on', app.present));
    const panelBtn = this.$('btn-panel');
    panelBtn.addEventListener('click', () => this.togglePanel());
    this.syncers.push(() => panelBtn.classList.toggle('on', !document.body.classList.contains('no-panel')));
  }

  togglePanel() {
    document.body.classList.toggle('no-panel');
    this.sync();
  }

  // ---------------------------------------------------------------- 시간 막대

  buildTimebar() {
    const app = this.app;
    const clock = app.clock;
    const play = this.$('tb-play');
    const back = this.$('tb-back');
    play.addEventListener('click', () => {
      clock.playing = !clock.playing;
      this.updateClock(true);
    });
    back.addEventListener('click', () => {
      clock.direction *= -1;
      this.updateClock(true);
    });
    const step = this.$('tb-step');
    STEP_BUTTONS.forEach((s, i) => step.append(h('option', { value: i }, s.label)));
    step.value = 1;
    this.$('tb-prev').addEventListener('click', () => this.stepBy(-1));
    this.$('tb-next').addEventListener('click', () => this.stepBy(1));

    const speed = this.$('tb-speed');
    SPEEDS.forEach((s) => speed.append(h('option', { value: s.id }, s.label)));
    speed.addEventListener('change', () => {
      clock.setSpeed(speed.value);
      app.sky.clearTrails();
    });
    this.syncers.push(() => (speed.value = clock.speed.id));

    const input = this.$('tb-input');
    input.addEventListener('change', () => {
      const ms = fromInputValue(input.value, app.place.tz);
      if (ms !== null) clock.setTime(ms);
    });
    this.$('tb-now').addEventListener('click', () => clock.setTime(Date.now()));
    this.$('tb-clear').addEventListener('click', () => {
      app.sky.clearTrails();
      app.space.clearTrails();
    });
  }

  stepBy(sign) {
    const s = STEP_BUTTONS[+this.$('tb-step').value] || STEP_BUTTONS[1];
    this.app.clock.stepBy(sign * s.sec);
  }

  updateClock(force = false) {
    const app = this.app;
    const clock = app.clock;
    const tz = app.place.tz;
    const t = clock.t;
    this.$('tb-date').textContent = formatLocalDate(t, tz);
    this.$('tb-time').textContent = formatLocalTime(t, tz);
    const lst = app.snap ? formatHours(app.snap.lst) : '';
    this.$('tb-sub').textContent = `${tzLabel(tz)} · 지방항성시 ${lst}`;
    const play = this.$('tb-play');
    play.textContent = clock.playing ? '⏸' : '▶';
    play.classList.toggle('primary', !clock.playing);
    this.$('tb-back').classList.toggle('on', clock.direction < 0);
    const input = this.$('tb-input');
    if (document.activeElement !== input || force) input.value = toInputValue(t, tz);
  }

  // ---------------------------------------------------------------- 화면 도구

  buildViewTools() {
    const app = this.app;
    const sky = app.sky;
    const space = app.space;

    const mode = segmented([
      { value: 'horizon', label: '관찰자 시점', title: '지평선 위에 서서 하늘을 봅니다' },
      { value: 'sphere', label: '천구 모형', title: '관측자를 둘러싼 천구를 밖에서 봅니다' },
      { value: 'chart', label: '별 배경 고정', title: '별자리를 고정하고 해·달·행성의 움직임을 봅니다' },
    ], sky.mode, (v) => sky.setMode(v));
    const dirs = segmented([
      { value: '0', label: '북' }, { value: '90', label: '동' }, { value: '180', label: '남' },
      { value: '270', label: '서' }, { value: 'z', label: '천정' },
    ], '', (v) => {
      if (v === 'z') sky.lookAt('HOR', sky.look.horizon.lon, 89.5, Math.max(sky.look.horizon.fov, 100));
      else sky.lookAt('HOR', +v, v === '0' ? Math.max(15, Math.min(60, Math.abs(app.place.lat))) : 30);
    });
    const zoomOut = h('button', { class: 'btn icon', title: '넓게 보기', onclick: () => sky.zoom(1.3) }, '−');
    const zoomIn = h('button', { class: 'btn icon', title: '확대', onclick: () => sky.zoom(1 / 1.3) }, '+');
    const track = h('button', { class: 'btn', title: '선택한 천체를 화면 가운데에 계속 둡니다', onclick: () => sky.setTrack(!sky.track) }, '따라가기');
    this.$('sky-tools').append(mode, dirs, zoomOut, zoomIn, track);
    this.syncers.push(() => {
      mode.set(sky.mode);
      dirs.style.display = sky.mode === 'horizon' ? '' : 'none';
      track.style.display = sky.mode !== 'sphere' && app.selection ? '' : 'none';
      track.classList.toggle('on', sky.track);
    });

    const frame = segmented([
      { value: 'helio', label: '태양 중심' },
      { value: 'geo', label: '지구 중심', title: '지구를 가운데 고정 (천동설의 시점)' },
    ], space.frame, (v) => space.setFrame(v));
    const cam = segmented([
      { value: 'orbit', label: '궤도 보기' },
      { value: 'earth', label: '지구 가까이' },
    ], space.camMode, (v) => space.setCamMode(v));
    this.$('space-tools').append(frame, cam);
    this.syncers.push(() => {
      frame.set(space.frame);
      cam.set(space.camMode);
    });
  }

  // ---------------------------------------------------------------- 관측 위치

  buildPlace() {
    const app = this.app;
    const body = this.$('place-body');
    const preset = select([...PLACES.map((p) => ({ value: p.id, label: p.name })), { value: 'custom', label: '직접 정하기' }],
      app.place.id, (id) => {
        if (id !== 'custom') app.setPlace(placeById(id));
      });
    const lat = slider({
      label: '위도', min: -90, max: 90, step: 0.5, value: app.place.lat,
      format: (v) => `${Math.abs(v).toFixed(1)}°${v >= 0 ? 'N' : 'S'}`,
      onInput: (v) => app.setPlace({ ...app.place, id: 'custom', name: '사용자 지정', lat: Math.max(-89.9, Math.min(89.9, v)) }),
    });
    const lon = slider({
      label: '경도', min: -180, max: 180, step: 0.5, value: app.place.lon,
      format: (v) => `${Math.abs(v).toFixed(1)}°${v >= 0 ? 'E' : 'W'}`,
      onInput: (v) => app.setPlace({ ...app.place, id: 'custom', name: '사용자 지정', lon: v }),
    });
    const desc = h('div', { class: 'muted small' });
    body.append(h('label', { class: 'field' }, h('span', {}, '장소'), preset), lat, lon, desc);
    this.syncers.push(() => {
      preset.value = PLACES.some((p) => p.id === app.place.id) ? app.place.id : 'custom';
      lat.set(app.place.lat);
      lon.set(app.place.lon);
      desc.textContent = `${app.place.name} · ${describePlace(app.place)} · 시각 표시 ${tzLabel(app.place.tz)}`;
    });
  }

  // ---------------------------------------------------------------- 보기 설정

  buildLayers() {
    const app = this.app;
    const sky = app.sky;
    const space = app.space;

    const skyBox = this.$('sky-layers');
    const skyChecks = SKY_OPTS.map(([key, label]) => {
      const c = checkbox(label, sky.layers[key], (v) => {
        sky.setLayers({ [key]: v });
        app.emit('layers');
      });
      c.key = key;
      return c;
    });
    const trailStars = checkbox('밝은 별 궤적', sky.trail.stars, (v) => {
      sky.setTrail({ stars: v });
    }, '관찰자 시점과 천구 모형에서 3등급보다 밝은 별의 궤적을 그립니다');
    const ground = select([
      { value: 'solid', label: '땅 보이기' }, { value: 'clear', label: '땅 투명하게' }, { value: 'none', label: '땅 없애기' },
    ], sky.layers.ground, (v) => {
      sky.setLayers({ ground: v });
      app.emit('layers');
    });
    const arcs = select([
      { value: 'none', label: '좌표 호 없음' }, { value: 'altaz', label: '방위각·고도 호' },
      { value: 'radec', label: '적경·적위 호' }, { value: 'both', label: '둘 다' },
    ], sky.layers.coordArcs, (v) => {
      sky.setLayers({ coordArcs: v });
      app.emit('layers');
    });
    const mag = slider({
      label: '보이는 별의 밝기 한계', min: 1, max: 6.5, step: 0.1, value: sky.magLimit,
      format: (v) => `${v.toFixed(1)}등급`, onInput: (v) => sky.setMagLimit(v),
    });
    skyBox.append(
      h('div', { class: 'opts' }, skyChecks, trailStars),
      h('div', { class: 'row' }, ground, arcs),
      mag,
      h('p', { class: 'muted small' }, '광해가 심한 도시에서는 2~3등급, 어두운 시골에서는 6등급 정도까지 보입니다.'),
    );
    this.syncers.push(() => {
      for (const c of skyChecks) c.input.checked = !!sky.layers[c.key];
      trailStars.input.checked = !!sky.trail.stars;
      ground.value = sky.layers.ground;
      arcs.value = sky.layers.coordArcs;
      mag.set(sky.magLimit);
    });

    const spaceBox = this.$('space-layers');
    const spaceChecks = SPACE_OPTS.map(([key, label]) => {
      const c = checkbox(label, space.layers[key], (v) => {
        space.setLayers({ [key]: v });
        app.emit('layers');
      });
      c.key = key;
      return c;
    });
    spaceBox.append(h('div', { class: 'opts' }, spaceChecks));
    this.syncers.push(() => {
      for (const c of spaceChecks) c.input.checked = !!space.layers[c.key];
    });
  }

  // ---------------------------------------------------------------- 수업

  renderLesson(L) {
    const app = this.app;
    app.clearScoped();
    this.tabs.forEach((b) => {
      const on = b.dataset.id === L.id;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on);
    });
    const box = this.$('lesson-box');
    box.innerHTML = '';
    const controls = h('div', { class: 'lesson-controls' });
    box.append(
      h('span', { class: 'badge' }, L.week),
      h('h3', {}, L.title),
      h('p', { class: 'intro', html: L.intro }),
      h('h4', {}, '해 볼 것'),
      h('ol', { class: 'tasks' }, L.tasks.map((t) => h('li', {}, h('label', {}, h('input', { type: 'checkbox' }), h('span', {}, t))))),
    );
    this.lessonUpdate = null;
    if (L.controls) {
      box.append(controls);
      this.lessonUpdate = L.controls(app, controls) || null;
    }
    this.sync();
    this.renderInfo(true);
  }

  // ---------------------------------------------------------------- 선택한 천체

  renderInfo(rebuild) {
    const app = this.app;
    const box = this.$('info-box');
    const sel = app.selection;
    const snap = app.snap;
    if (rebuild || !this.infoEls) {
      box.innerHTML = '';
      box.classList.add('info');
      if (!sel) {
        box.append(h('div', { class: 'empty' }, '하늘 화면에서 별이나 행성을 누르면 정보가 여기에 나옵니다.'));
        this.infoEls = { empty: true };
        return;
      }
      const title = h('div', { class: 'title' });
      const sub = h('div', { class: 'sub' });
      const dl = h('dl');
      const center = h('button', { class: 'btn', onclick: () => this.centerSelection() }, '가운데로');
      const track = h('button', { class: `btn ${app.sky.track ? 'on' : ''}`, onclick: () => app.sky.setTrack(!app.sky.track) }, '따라가기');
      const clear = h('button', { class: 'btn', onclick: () => app.select(null) }, '선택 해제');
      box.append(title, sub, dl, h('div', { class: 'row' }, center, app.sky.mode !== 'sphere' ? track : null, clear));
      this.infoEls = { title, sub, dl };
      this.riseKey = null;
    }
    if (!sel || !snap || this.infoEls.empty) return;
    const info = this.describe(sel, snap);
    if (!info) return;
    this.infoEls.title.textContent = info.title;
    this.infoEls.sub.textContent = info.sub;
    const html = info.rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
    if (html !== this._infoHtml) {
      this.infoEls.dl.innerHTML = html;
      this._infoHtml = html;
    }
  }

  centerSelection() {
    const app = this.app;
    const eqd = app.sky.selectionEqd(app.snap);
    if (!eqd) return;
    if (app.sky.mode === 'sphere') app.sky.setMode('horizon');
    const ll = lonLatFromVector(eqd);
    app.sky.lookAt('EQD', ll.lon, ll.lat);
  }

  /** 선택한 천체의 표시 정보 */
  describe(sel, snap) {
    const app = this.app;
    const cat = app.catalog;
    const tz = app.place.tz;
    let title = '';
    let sub = '';
    const rows = [];
    let eqd = app.sky.selectionEqd(snap);
    if (!eqd) return null;
    let target = null;

    if (sel.kind === 'star') {
      const i = sel.index;
      title = cat.starName(i);
      sub = cat.starSubtitle(i);
      rows.push(['종류', `항성 · ${cat.starConstellation(i) || constellationName(app, snap, eqd)}`]);
      rows.push(['겉보기 등급', cat.mag[i].toFixed(2)]);
      target = { kind: 'star', ra: cat.ra[i], dec: cat.dec[i], key: `s${i}` };
    } else if (sel.kind === 'body') {
      const b = snap.bodies[sel.id];
      const meta = BODY_BY_ID[sel.id];
      title = meta.ko;
      sub = { sun: '항성 (우리 태양)', moon: '지구의 위성', planet: '행성' }[meta.kind];
      rows.push(['위치한 별자리', constellationName(app, snap, eqd)]);
      rows.push(['겉보기 등급', b.mag.toFixed(1)]);
      if (sel.id === 'Moon') rows.push(['밝은 부분', `${Math.round(b.phase * 100)}%`], ['거리', `${Math.round(b.dist * 149597870.7).toLocaleString()} km`]);
      else rows.push(['거리', `${b.dist.toFixed(3)} AU`]);
      target = { kind: 'body', id: sel.id, key: sel.id };
    } else if (sel.kind === 'pstar') {
      const s = parallaxStar(sel.id);
      title = s.ko;
      sub = `연주시차를 보여 주는 가까운 별 · HIP ${s.hip}`;
      rows.push(['연주시차', `${s.plx.toFixed(4)}″`], ['거리', `${distancePc(s).toFixed(2)} pc (${distanceLy(s).toFixed(1)} 광년)`], ['겉보기 등급', s.mag.toFixed(2)]);
      target = { kind: 'star', ra: s.ra, dec: s.dec, key: `p${s.id}` };
    }

    const hor = snap.horOf(eqd);
    const ll = lonLatFromVector(eqd);
    const ect = lonLatFromVector(snap.rotateVec(eqd, 'EQD', 'ECT'));
    rows.push(['고도', formatDeg(hor.alt, 1) + (hor.alt < 0 ? ' <span class="muted">(지평선 아래)</span>' : '')]);
    rows.push(['방위각', `${formatDeg(hor.az, 1)} <span class="muted">(${compassName(hor.az)})</span>`]);
    rows.push(['적경', formatRA(ll.lon)]);
    rows.push(['적위', formatDMS(ll.lat)]);
    rows.push(['황경 · 황위', `${formatDeg(ect.lon, 1)} · ${formatDeg(ect.lat, 1)}`]);

    // 뜨고 지는 시각 (관측지 날짜 기준, 날짜·장소·대상이 바뀔 때만 다시 계산)
    const p = localParts(snap.utcMs, tz);
    const key = `${target.key}|${p.y}-${p.mo}-${p.d}|${app.place.lat},${app.place.lon}`;
    if (key !== this.riseKey) {
      this.riseKey = key;
      try {
        this.rise = riseTransitSet(target, app.place, utcFromLocal(p.y, p.mo, p.d, 0, 0, tz));
      } catch {
        this.rise = null;
      }
    }
    const r = this.rise;
    if (r) {
      const t = (ms) => (ms ? formatLocalTime(ms, tz, false) : '—');
      if (r.rise === null && r.set === null) {
        rows.push(['뜨고 지기', r.lowerAlt !== null && r.lowerAlt > 0 ? '지지 않음 (주극성)' : '뜨지 않음']);
      } else {
        rows.push(['뜨는 시각', t(r.rise)], ['지는 시각', t(r.set)]);
      }
      if (r.transit) rows.push(['남중', `${t(r.transit)} · 고도 ${formatDeg(r.transitAlt, 1)}`]);
    }
    rows.push(['', '<span class="muted small">적경·적위는 관측일 기준, 대기 굴절은 무시</span>']);
    return { title, sub, rows };
  }

  // ---------------------------------------------------------------- 단축키

  bindKeys() {
    const app = this.app;
    window.addEventListener('keydown', (e) => {
      const tag = (e.target.tagName || '').toLowerCase();
      if (['input', 'select', 'textarea'].includes(tag) && e.target.type !== 'checkbox' && e.target.type !== 'range') return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key;
      if (k === ' ') {
        app.clock.playing = !app.clock.playing;
        this.updateClock(true);
      } else if (k === 'ArrowRight') this.stepBy(1);
      else if (k === 'ArrowLeft') this.stepBy(-1);
      else if (k === 't' || k === 'T') {
        app.sky.setLayers({ trails: !app.sky.layers.trails });
        app.emit('layers');
      } else if (k === 'c' || k === 'C') {
        app.sky.clearTrails();
        app.space.clearTrails();
      } else if (k === 'p' || k === 'P') app.setPresent(!app.present);
      else if (k === 'h' || k === 'H') this.togglePanel();
      else if (k === '+' || k === '=') app.sky.zoom(1 / 1.3);
      else if (k === '-') app.sky.zoom(1.3);
      else return;
      e.preventDefault();
    });
  }
}
