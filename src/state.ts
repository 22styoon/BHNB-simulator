import { SimClock } from './engine/clock';
import type { Period } from './engine/duration';
import { STARS } from './engine/catalog';
import type { Vec3 } from './engine/coords';
import { BODY_INFO, computeSky, PARALLAX_STARS, type BodyId, type PlanetId, type SkySnapshot } from './engine/ephemeris';
import { DEFAULT_LOCATION, type Location } from './engine/locations';
import { createInstrument } from './engine/observation';
import type { DistanceOverrides, DistanceSource, OrionId } from './engine/orion';
import { DEFAULT_LAYERS, type ChartKind, type ChartLayers } from './engine/star-chart';
import type { ChartStyle } from './charts/star-chart';
import { EARTH_VIEW, type View, type ViewId } from './views/orion-camera';

export type PhenomenonId = 'free' | 'celestial' | 'equatorial' | 'diurnal' | 'sun' | 'parallax' | 'retro';
/** horizon: 관찰자 하늘, ecliptic: 별 배경 고정, sphere: 밖에서 본 천구 모형 */
export type SkyFrame = 'horizon' | 'ecliptic' | 'sphere';
export type CoordArcMode = 'none' | 'altaz' | 'radec' | 'both';

/** 하늘에서 고른 천체 */
export type Selection = { kind: 'star'; hip: number } | { kind: 'body'; id: BodyId } | null;
export type SpaceCamera = 'sun' | 'earth' | 'north';
export type LayoutMode = 'split' | 'space' | 'sky';

export interface SkyOptions {
  frame: SkyFrame;
  atmosphere: boolean;
  ground: boolean;
  constLines: boolean;
  constNames: boolean;
  starNames: boolean;
  grid: boolean;
  equator: boolean;
  eclipticLine: boolean;
  trails: boolean;
  measure: boolean;
  /** 자오선 (북점-천정-남점) */
  meridian: boolean;
  /** 선택한 천체의 좌표 호 */
  coordArcs: CoordArcMode;
  /** 천구 모형을 바라보는 방향 [방위각, 고도] */
  sphereView: [number, number];
  /** 천구 모형 확대 배율 */
  sphereZoom: number;
  /** 화면 중심: horizon이면 [방위각, 고도], ecliptic이면 [황경, 황위] */
  center: [number, number];
  /** 화면 가로 시야각 (도) */
  fov: number;
}

export interface SpaceOptions {
  camera: SpaceCamera;
  orbits: boolean;
  labels: boolean;
  /** 지구→천체 시선 표시 */
  sightLine: boolean;
  /** 지난 시선을 일정 간격으로 남기기 (역행 설명용) */
  sightHistory: boolean;
  zodiac: boolean;
}

/** A 천문 현상 · B 망원경 · C 천체 사진 · D 모형 실험 (체류 시간, 항성일과 태양일, 가대와 시야 회전, 오리온자리의 깊이, 성도 만들기) */
export type ModuleId = 'A' | 'B' | 'C' | 'D';

/** 날짜 없이 한 주기를 실험한다. A~C에서 설정한 관측지와 시각은 보존한다. */
export interface DurationState {
  latDeg: number;
  decDeg: number;
  hourDeg: number;
  limitDeg: number;
  period: Period;
  playing: boolean;
  speed: number;
  comparisons: number[];
  view: [number, number];
}

export function defaultDuration(): DurationState {
  return {
    latDeg: 37.5, decDeg: 30, hourDeg: 0, limitDeg: 0, period: 'sidereal',
    playing: false, speed: 3600, comparisons: [], view: [62, 24],
  };
}

/** TIME-01 항성일과 태양일. 이상화한 평균 운동 모형이라 관측지·시계와 무관하다. */
export interface DayLabState {
  model: 'earth' | 'virtual';
  /** 경과 시간 [s] (이상화한 정오가 0) */
  t: number;
  playing: boolean;
  /** 실제 1초에 흐르는 모형 시간 [s] */
  speed: number;
  /** 한 항성일에서 저절로 멈춤 */
  autoPause: boolean;
  /** 보는 범위: 하루 / 일주일 */
  span: 'day' | 'week';
  /** 교사용: 수치 숨기기 */
  hideNumbers: boolean;
}

export function defaultDayLab(): DayLabState {
  return { model: 'earth', t: 0, playing: false, speed: 3600, autoPause: true, span: 'day', hideNumbers: false };
}

/** MOUNT-01 적도의·경위대 시야 회전. 관측지·시계를 공유하지 않는 이상화 모형. */
export interface MountLabState {
  latDeg: number;
  decDeg: number;
  /** t = 0의 시간각 [시] */
  h0Hours: number;
  /** 경과 시간 [s], 0~12시간 */
  t: number;
  playing: boolean;
  speed: number;
  /** 가로 시야 [°] */
  fovDeg: number;
  /** 노출 [s]. 0이면 순간 영상 */
  exposureSec: number;
  derotator: boolean;
  /** 두 카메라를 같은 화면으로 맞춘 기준 시각 [s] */
  refT: number;
  showAxes: boolean;
  showCross: boolean;
  showGrid: boolean;
  /** 가대 원리 그림(축과 센서 방향) 보이기 */
  showDiagram: boolean;
  hideNumbers: boolean;
}

export function defaultMountLab(): MountLabState {
  return {
    latDeg: 37.5, decDeg: 20, h0Hours: -3, t: 0, playing: false, speed: 1800,
    fovDeg: 2, exposureSec: 600, derotator: false, refT: 0,
    showAxes: true, showCross: true, showGrid: false, showDiagram: false, hideNumbers: false,
  };
}

/** DEPTH-01 오리온자리의 깊이. 실제 방향과 거리로 만든 공간 모형이라 관측지·시계와 무관하다. */
export interface OrionLabState {
  /** 0 지구 → 1 옆에서 → 2 시선 → 3 천구에 비추기 → 4 다시 지구 */
  step: number;
  playing: boolean;
  /** 실제 1초에 나아가는 단계 */
  speed: number;
  /** 단계마다 저절로 멈춤 */
  autoPause: boolean;
  /** auto: 단계에 따라 움직임, free: 사용자가 끌어서 돌린 시점 */
  camera: 'auto' | 'free' | ViewId;
  view: View;
  source: DistanceSource;
  selected: OrionId;
  compare: OrionId;
  /** 사용자가 바꾼 거리 [광년] */
  moved: DistanceOverrides;
  /** 예측: 가장 가까운 별, 가장 먼 별 */
  guessNear: OrionId | '';
  guessFar: OrionId | '';
  /** 지구를 떠난 적이 있어서 거리를 보여 줘도 되는가 */
  revealed: boolean;
  showReal: boolean;
  showFloor: boolean;
  showError: boolean;
  showNames: boolean;
  hideNumbers: boolean;
}

export function defaultOrionLab(): OrionLabState {
  return {
    step: 0, playing: false, speed: 0.25, autoPause: true, camera: 'auto', view: { ...EARTH_VIEW },
    source: 'modern', selected: 'betelgeuse', compare: 'rigel', moved: {}, guessNear: '', guessFar: '', revealed: false,
    showReal: true, showFloor: true, showError: false, showNames: true, hideNumbers: false,
  };
}

/** CHART-01 성도 만들기 · ANNUAL-01 네 계절 성도. 관측지·시계를 A~C와 따로 둔다. */
export interface ChartLabState {
  /** 성도 한 장 / 네 계절 나란히 */
  view: 'one' | 'four';
  kind: ChartKind;
  /** season: 이상화한 계절(태양 황경)과 지방 태양시, date: 실제 날짜·시각과 장소, manual: 위도와 지방항성시 */
  mode: 'season' | 'date' | 'manual';
  latDeg: number;
  /** 태양 황경 [°] */
  sunLonDeg: number;
  /** 지방 겉보기 태양시: 한밤중에서 몇 시간 (−6 ~ +6) */
  hoursFromMidnight: number;
  /** 지방항성시 [시] (manual) */
  lstHours: number;
  /** 장소 (LOCATIONS의 id, date) */
  place: string;
  /** 관측 시각 [UTC ms] (date) */
  time: number;
  magLimit: number;
  layers: ChartLayers;
  /** 적도 지도의 가운데: 12h에 고정하거나(0h에서 자름) 자오선을 가운데로 */
  center: 'fixed' | 'meridian';
  style: ChartStyle;
  /** 성도 위에 조건(날짜·계절·항성시)을 쓴다. 학생에게 줄 때는 끈다 */
  caption: boolean;
  /** 네 계절 성도의 순서를 섞는 씨앗 */
  seed: number;
  /** 네 계절 보기에서 글자마다 계절 보이기 */
  answers: boolean;
  /** 학생용 활동지에 태양 적경 표 넣기 */
  sunTable: boolean;
  playing: boolean;
  /** 아래 막대가 실제 1초에 움직이는 양 (계절은 °, 시각은 분) */
  speed: number;
}

export function defaultChartLab(now = Date.now()): ChartLabState {
  return {
    view: 'one', kind: 'horizon', mode: 'season', latDeg: 37.5, sunLonDeg: 270, hoursFromMidnight: 0, lstHours: 6,
    place: 'seoul', time: now, magLimit: 5, layers: { ...DEFAULT_LAYERS }, center: 'fixed', style: 'print', caption: true,
    seed: 1000 + Math.floor(Math.random() * 9000), answers: false, sunTable: false, playing: false, speed: 1,
  };
}

export interface AppState {
  /** 지금 보이는 모듈 */
  module: ModuleId;
  clock: SimClock;
  location: Location;
  phenomenon: PhenomenonId;
  layout: LayoutMode;
  sky: SkyOptions;
  space: SpaceOptions;
  parallax: { starId: string; exaggeration: number };
  retro: { planet: PlanetId };
  selection: Selection;
  instrument: ReturnType<typeof createInstrument>;
  duration: DurationState;
  dayLab: DayLabState;
  mountLab: MountLabState;
  orionLab: OrionLabState;
  chartLab: ChartLabState;
  snapshot: SkySnapshot;
}

type Listener = (reason: string) => void;
const listeners = new Set<Listener>();

/** 설정이 바뀌었음을 알림. reason: 'trails' (궤적 초기화 필요), 'preset', 'settings' 등 */
export function notify(reason: string): void {
  for (const l of listeners) l(reason);
}
export function subscribe(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function parallaxDef(state: AppState) {
  return PARALLAX_STARS.find((p) => p.id === state.parallax.starId) ?? PARALLAX_STARS[0];
}

export function updateSnapshot(state: AppState): SkySnapshot {
  state.snapshot = computeSky(state.clock.time, state.location.lon, parallaxDef(state), state.parallax.exaggeration);
  return state.snapshot;
}

export function createState(): AppState {
  const clock = new SimClock();
  const state: AppState = {
    module: 'A',
    clock,
    location: { ...DEFAULT_LOCATION },
    phenomenon: 'free',
    layout: 'split',
    sky: {
      frame: 'horizon',
      atmosphere: true,
      ground: true,
      constLines: true,
      constNames: true,
      starNames: true,
      grid: false,
      equator: false,
      eclipticLine: false,
      trails: false,
      measure: false,
      meridian: false,
      coordArcs: 'none',
      sphereView: [150, 28],
      sphereZoom: 1,
      center: [180, 35],
      fov: 110,
    },
    space: {
      camera: 'earth',
      orbits: true,
      labels: true,
      sightLine: false,
      sightHistory: false,
      zodiac: true,
    },
    parallax: { starId: PARALLAX_STARS[0].id, exaggeration: 10000 },
    retro: { planet: 'Mars' },
    selection: null,
    instrument: createInstrument(),
    duration: defaultDuration(),
    dayLab: defaultDayLab(),
    mountLab: defaultMountLab(),
    orionLab: defaultOrionLab(),
    chartLab: defaultChartLab(clock.time),
    snapshot: undefined as unknown as SkySnapshot,
  };
  updateSnapshot(state);
  return state;
}

const STAR_BY_HIP = new Map(STARS.map((s) => [s.hip, s]));

/** 선택한 천체의 J2000 적도 단위벡터와 이름 */
export function selectionInfo(state: AppState): { v: Vec3; name: string } | null {
  const sel = state.selection;
  if (!sel) return null;
  if (sel.kind === 'star') {
    const s = STAR_BY_HIP.get(sel.hip);
    return s ? { v: s.v, name: s.name ?? `HIP ${s.hip} (${s.mag.toFixed(1)}등급)` } : null;
  }
  return { v: state.snapshot.bodies[sel.id].dirEq, name: BODY_INFO[sel.id].ko };
}

/** 관측지 현지 시각으로 Date 필드 얻기 */
export function localParts(state: AppState, t = state.clock.time) {
  const d = new Date(t + state.location.tz * 3600_000);
  return {
    y: d.getUTCFullYear(),
    mo: d.getUTCMonth() + 1,
    d: d.getUTCDate(),
    h: d.getUTCHours(),
    mi: d.getUTCMinutes(),
    /** 요일 (0 = 일요일) */
    wd: d.getUTCDay(),
  };
}

export function localToUtc(state: AppState, y: number, mo: number, d: number, h: number, mi: number): number {
  // Date.UTC(y, …)는 0~99년을 1900~1999년으로 바꾸므로 연도를 따로 넣는다
  const t = new Date(0);
  t.setUTCFullYear(y, mo - 1, d);
  t.setUTCHours(h, mi, 0, 0);
  return t.getTime() - state.location.tz * 3600_000;
}
