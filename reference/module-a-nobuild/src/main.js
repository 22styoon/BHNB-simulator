// 별 헤는 밤 천문 시뮬레이터 — 모듈 A: 이중 시점 천문 시뮬레이터
// 두 화면(우주 시점, 관측자 시점)이 하나의 시계와 관측 위치를 공유한다.

import { Clock } from './core/clock.js';
import { Snapshot } from './core/ephemeris.js';
import { loadCatalog } from './core/catalog.js';
import { PLACES } from './core/places.js';
import { SkyView } from './views/skyView.js';
import { SpaceView } from './views/spaceView.js';
import { UI } from './ui/ui.js';
import { LESSONS } from './lessons.js';

class App {
  constructor() {
    this.handlers = new Map();
    this.scoped = [];
    this.present = false;
    this.selection = null;
    this.parallax = null;
    this.place = { ...PLACES[0] };
    this.clock = new Clock(Date.now());
    this.lesson = null;
  }

  on(ev, fn) {
    if (!this.handlers.has(ev)) this.handlers.set(ev, new Set());
    this.handlers.get(ev).add(fn);
    return () => this.handlers.get(ev)?.delete(fn);
  }

  /** 수업 패널이 바뀌면 함께 지워지는 구독 */
  onScoped(ev, fn) {
    this.scoped.push(this.on(ev, fn));
  }

  clearScoped() {
    for (const off of this.scoped) off();
    this.scoped = [];
  }

  emit(ev, data) {
    this.handlers.get(ev)?.forEach((fn) => fn(data));
  }

  async init() {
    this.catalog = await loadCatalog('data/sky.json');
    this.snap = new Snapshot(this.clock.t, this.place);
    this.sky = new SkyView(document.getElementById('sky-view'), this);
    this.space = new SpaceView(document.getElementById('space-view'), this);
    this.ui = new UI(this);
    const want = location.hash.slice(1);
    this.setLesson(LESSONS.some((l) => l.id === want) ? want : 'free');
    this._rev = this.clock.revision;
    this._jump = this.clock.jumpRevision;
    this._last = performance.now();
    window.__bhnb = this; // 디버깅·테스트용
    requestAnimationFrame((t) => this.loop(t));
  }

  /** 지금 시각·장소로 하늘 상태를 다시 계산해 두 화면에 알린다 */
  refresh() {
    this.snap = new Snapshot(this.clock.t, this.place);
    this.sky.update(this.snap);
    this.space.update(this.snap);
    this._rev = this.clock.revision;
  }

  loop(now) {
    const dt = Math.min((now - this._last) / 1000, 0.1);
    this._last = now;
    try {
      this.clock.tick(dt);
      if (this.clock.jumpRevision !== this._jump) {
        this._jump = this.clock.jumpRevision;
        this.sky.clearTrails();
        this.space.clearTrails();
      }
      if (this.clock.revision !== this._rev) this.refresh();
      this.sky.render();
      this.space.render();
      this.ui.tick(now);
    } catch (err) {
      console.error(err);
    }
    requestAnimationFrame((t) => this.loop(t));
  }

  select(sel) {
    this.selection = sel || null;
    if (!sel) this.sky.track = false;
    this.sky.needsRender = true;
    this.space.update(this.snap);
    this.emit('selection', this.selection);
    this.emit('layers');
  }

  setPlace(place) {
    this.place = { ...place };
    this.sky.clearTrails();
    this.refresh();
    this.emit('place', this.place);
  }

  setParallax(p) {
    this.parallax = p || null;
    this.sky.setParallax(this.parallax);
    if (this.snap) this.refresh();
    this.emit('parallax', this.parallax);
  }

  setPresent(on) {
    this.present = on;
    document.body.classList.toggle('present', on);
    this.sky.needsRender = true;
    this.space.needsRender = true;
    this.emit('present', on);
  }

  setLesson(id) {
    const L = LESSONS.find((l) => l.id === id) || LESSONS[0];
    this.lesson = L;
    L.apply(this);
    this.emit('lesson', L);
    history.replaceState(null, '', `#${L.id}`);
  }
}

const loading = document.getElementById('loading');
const app = new App();
app.init().then(
  () => loading.classList.add('hidden'),
  (err) => {
    console.error(err);
    loading.classList.add('error');
    loading.textContent = `시뮬레이터를 시작하지 못했습니다.\n${err.message}\n\n`
      + '파일을 직접 열었다면(file://) 로컬 서버로 열어 주세요: python -m http.server';
  },
);
