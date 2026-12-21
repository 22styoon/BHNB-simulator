// 미션 시작 전 앱 상태를 잡아 두고, 미션 조건을 적용하고, 끝낼 때 되돌린다.
// applyPreset은 오늘 날짜를 쓰므로 미션에서는 부르지 않는다.
import type { Practice } from '../engine/observation';
import { PARALLAX_STARS, type PlanetId } from '../engine/ephemeris';
import { updateSnapshot, type AppState, type LayoutMode, type ModuleId, type PhenomenonId, type Selection, type SkyOptions, type SpaceOptions } from '../state';
import type { Location } from '../engine/locations';
import type { Condition } from './geometry';
import type { Mission } from './mission-types';

/** main.ts가 가진 화면 상태 (패널 열림 등) */
export interface HostUi {
  panelOpen: boolean;
  settingsOpen: boolean;
}

export interface AppSnapshot {
  module: ModuleId;
  /** 모듈 B·C의 탭 */
  tab: string | null;
  phenomenon: PhenomenonId;
  layout: LayoutMode;
  location: Location;
  clock: { time: number; rateId: string; playing: boolean; direction: 1 | -1; locked: boolean };
  sky: SkyOptions;
  space: SpaceOptions;
  parallax: { starId: string; exaggeration: number };
  retro: { planet: PlanetId };
  selection: Selection;
  practice: Practice | null;
  ui: HostUi;
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export function captureSnapshot(state: AppState, tab: string | null, ui: HostUi): AppSnapshot {
  const c = state.clock;
  return clone({
    module: state.module,
    tab,
    phenomenon: state.phenomenon,
    layout: state.layout,
    location: state.location,
    clock: { time: c.time, rateId: c.rate.id, playing: c.playing, direction: c.direction, locked: c.locked },
    sky: state.sky,
    space: state.space,
    parallax: state.parallax,
    retro: state.retro,
    selection: state.selection,
    practice: state.instrument.practice,
    ui,
  });
}

/** 미션 중 천구 화면의 기준값 (이전 토글과 관계없이 언제나 같음) */
export function missionSky(mission: Mission): SkyOptions {
  const c = mission.conditions;
  return {
    frame: 'sphere',
    atmosphere: false,
    ground: true,
    constLines: false,
    constNames: false,
    starNames: false,
    grid: false,
    equator: true,
    eclipticLine: false,
    trails: false,
    measure: false,
    meridian: true,
    coordArcs: 'none',
    sphereView: [c.sphereView[0], c.sphereView[1]],
    sphereZoom: c.sphereZoom,
    center: [180, 35],
    fov: 110,
  };
}

/**
 * 미션 조건 적용. 몇 번 하든, 어떤 상태에서 하든 같은 결과가 된다.
 * 모듈 전환은 컨트롤러가 먼저 한다 (setModule이 실습 종류를 지울 수 있으므로).
 */
export function applyConditions(state: AppState, mission: Mission, cond: Condition): void {
  const loc = mission.conditions.location;
  state.location = { id: loc.id, name: loc.name, lat: loc.lat, lon: loc.lon, tz: loc.tz };
  const clock = state.clock;
  clock.setLocked(false);
  clock.direction = 1;
  clock.setRate('10m');
  clock.setTime(cond.utcMs);
  clock.setLocked(true);
  state.phenomenon = 'equatorial';
  state.layout = 'sky';
  Object.assign(state.sky, missionSky(mission));
  state.space.sightHistory = false;
  state.parallax = { starId: PARALLAX_STARS[0].id, exaggeration: 10000 };
  state.retro = { planet: 'Mars' };
  state.selection = null;
  state.instrument.practice = null;
  updateSnapshot(state);
}

/** 미션 조건이 그대로인지 (시각·위도·경도·고정). time: 시각을 움직이는 문항에서 시계가 가리켜야 할 시각 */
export function conditionMatches(state: AppState, cond: Condition, time = cond.utcMs): boolean {
  return state.clock.time === time && state.clock.locked && state.location.lat === cond.latDeg && state.location.lon === cond.lonDeg;
}

/** 상태 되돌리기 (모듈·실습 종류·화면 상태는 컨트롤러가 순서대로 되돌린다) */
export function restoreState(state: AppState, snap: AppSnapshot): void {
  const s = clone(snap);
  state.location = s.location;
  const clock = state.clock;
  clock.setLocked(false);
  clock.setRate(s.clock.rateId);
  clock.setTime(s.clock.time);
  clock.direction = s.clock.direction;
  clock.setLocked(s.clock.locked);
  clock.setPlaying(s.clock.playing);
  state.phenomenon = s.phenomenon;
  state.layout = s.layout;
  state.selection = s.selection;
  Object.assign(state.sky, s.sky);
  Object.assign(state.space, s.space);
  state.parallax = s.parallax;
  state.retro = s.retro;
  updateSnapshot(state);
}
