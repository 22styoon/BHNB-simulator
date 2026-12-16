// 현상별 기본 설정과 안내 문구
import * as Astronomy from 'astronomy-engine';
import { DAY_MS } from '../engine/clock';
import { isInner, nextOppositionOrConjunction, RETRO_WINDOW_DAYS, type PlanetId } from '../engine/ephemeris';
import { LOCATIONS } from '../engine/locations';
import { STARS } from '../engine/catalog';
import { eqToHorVec, horVecToAltAz, type Vec3 } from '../engine/coords';
import { localParts, localToUtc, notify, updateSnapshot, type AppState, type PhenomenonId, type Selection } from '../state';

export interface PhenomenonInfo {
  id: PhenomenonId;
  tab: string;
  title: string;
  unit: string;
  summary: string;
  questions: string[];
}

export const PHENOMENA: PhenomenonInfo[] = [
  {
    id: 'free',
    tab: '자유 탐구',
    title: '지구에서 본 밤하늘',
    unit: '중학교 과학 · 태양계',
    summary:
      '하늘을 끌면 지구 위의 화살표가 같은 방향으로 돌아갑니다. 별이나 행성을 골라 망원경으로 관측해 보세요.',
    questions: [
      '관측지가 지구의 밤 쪽으로 들어갈 때 하늘은 어떻게 달라지나요?',
      '지상 시점을 드래그해 남쪽을 보세요. 우주 시점의 노란 화살표는 어디를 가리키나요?',
      '시각을 정오로 맞추면 관찰자는 지구의 어느 쪽(태양 쪽/반대쪽)에 있나요?',
    ],
  },
  {
    id: 'celestial',
    tab: '천구와 지평좌표계',
    title: '천구와 지평좌표계',
    unit: '1주차 · 천구와 좌표계',
    summary:
      '관찰자를 둘러싼 가상의 구가 천구입니다. 방위각은 북쪽에서 동쪽으로, 고도는 지평선에서 위로 잽니다. 천구를 돌려도 별의 좌표는 그대로입니다.',
    questions: [
      '천구 모형을 돌려 보며 천정, 천저, 지평선, 자오선, 동서남북을 찾아보세요.',
      '하늘에서 별을 하나 눌러 고르세요. 주황 호(방위각)와 빨간 호(고도)는 각각 어디에서 시작하나요?',
      '방위각 90°, 고도 30°인 별은 천구의 어디에 있을까요? 먼저 예상한 뒤 별을 골라 확인해 보세요.',
      '"관찰자 하늘"로 바꿔 같은 별을 실제 하늘에서 찾아보세요. 좌표 호는 어떻게 보이나요?',
    ],
  },
  {
    id: 'equatorial',
    tab: '적도좌표계',
    title: '천구와 적도좌표계',
    unit: '4주차 · 천구와 좌표계',
    summary:
      '적경은 춘분점에서 동쪽으로 잰 각을 시간으로, 적위는 천구 적도에서 남북으로 잰 각을 도로 나타냅니다. 같은 별의 지평좌표와 비교해 보세요.',
    questions: [
      '천구 북극의 고도를 관측지의 위도와 비교해 보세요.',
      '별을 하나 골라 하늘색 호(적경)와 연두색 호(적위)를 읽어 보세요. 적경은 어디에서부터 재나요?',
      // [미션] 이 질문의 답과 확인 방법을 미리 알려 주면 미션 coord-01의 예측이 의미를 잃으므로 미션으로 보낸다
      '"적위가 양수인 별은 반드시 북쪽 하늘에 있을까?" 위쪽 [활동 고르기]의 첫 미션에서 먼저 예측해 보고 확인해 보세요.',
      '좌표 표시를 "둘 다"로 바꾸고 같은 별의 두 좌표를 비교해 보세요. 두 좌표계는 무엇을 기준으로 삼나요?',
      '(교사 시연) 시각 고정을 풀고 시간을 흐르게 하면 방위각·고도와 적경·적위 가운데 어느 쪽이 변하나요?',
    ],
  },
  {
    id: 'diurnal',
    tab: '일주운동',
    title: '별과 태양의 일주운동',
    unit: '중학교 과학 · 태양계 (지구의 자전)',
    summary:
      '지구가 서쪽에서 동쪽으로 자전하면서 별과 태양은 반대로 움직여 보입니다. 북쪽 하늘에서 별이 천구 북극을 중심으로 한 시간에 약 15°씩 도는 모습을 살펴보세요.',
    questions: [
      '북쪽 하늘의 별들은 어느 별 근처를 중심으로 돌고 있나요? 시계 방향인가요, 시계 반대 방향인가요?',
      '궤적을 켠 채로 6시간을 보내면 별의 궤적은 원의 몇 분의 1이 되나요? 1시간에는 몇 도일까요?',
      '관측 장소를 북극점, 적도, 남반구로 바꾸어 보세요. 별의 궤적과 북극성의 고도는 어떻게 달라지나요?',
      '우주 시점을 "북극 위에서"로 바꾸면 지구는 어느 방향으로 도나요? 지상에서 별이 도는 방향과 비교해 보세요.',
      '지상 시점을 동쪽, 남쪽, 서쪽으로 돌려 가며 별이 움직이는 방향을 그려 보세요.',
    ],
  },
  {
    id: 'sun',
    tab: '태양의 연주운동',
    title: '태양의 연주운동과 황도',
    unit: '중학교 과학 · 태양계 (지구의 공전)',
    summary:
      '지구가 공전하면서 태양은 별자리 사이를 하루에 약 1°씩 동쪽으로 이동합니다. 1년 동안 태양이 지나는 길인 황도를 따라가 보세요. 별을 보려면 대기를 꺼 둡니다.',
    questions: [
      '태양은 별자리 사이를 어느 쪽(서→동, 동→서)으로 움직이나요?',
      '각도 재기를 켜고, 일주일 동안 태양이 움직인 각을 재어 하루에 몇 도인지 계산해 보세요.',
      '우주 시점의 시선(지구→태양→별자리)을 보세요. 지구가 궤도의 어디에 있을 때 태양이 쌍둥이자리 쪽에 보이나요?',
      '지금 태양이 있는 별자리는 한밤중에 볼 수 있을까요? 그 까닭은 무엇인가요?',
      '지상 시점을 "관찰자 하늘"로, 속도를 "같은 시각, 하루씩"으로 바꾸면 같은 시각의 별자리는 날마다 어느 쪽으로 옮겨 가나요?',
    ],
  },
  {
    id: 'parallax',
    tab: '연주시차',
    title: '연주시차와 별까지의 거리',
    unit: '중학교 과학 · 별과 우주',
    summary:
      '지구가 공전하면 가까운 별은 먼 별을 배경으로 작은 타원을 그립니다. 타원의 긴 지름이 이루는 각의 절반이 연주시차입니다. 실제 값은 1″보다 작아 확대해 표시합니다.',
    questions: [
      '1년 동안 별은 배경 별에 대해 어떤 모양을 그리나요?',
      '각도 재기로 타원에서 가장 멀리 떨어진 두 위치 사이의 각을 재어 보세요. 이 각은 연주시차의 몇 배인가요?',
      '잰 각을 2로 나누고 다시 과장 배율로 나누어 실제 연주시차를 구한 뒤, 별까지의 거리(pc)를 계산해 보세요.',
      '더 먼 별(베가)로 바꾸면 타원의 크기는 어떻게 되나요? 거리와 연주시차는 어떤 관계인가요?',
      '우주 시점에서 지구가 궤도의 어디에 있을 때 별이 타원의 양 끝에 보이나요?',
    ],
  },
  {
    id: 'retro',
    tab: '행성의 역행',
    title: '행성의 순행과 역행',
    unit: '중학교 과학 · 태양계',
    summary:
      '지구가 외행성을 앞지를 무렵, 행성이 별 사이에서 잠시 서쪽으로 움직여 보입니다. 우주 시점의 번호를 따라 시선이 바뀌는 순서와 역행 구간을 비교해 보세요.',
    questions: [
      '행성이 역행하는 기간은 언제부터 언제까지인가요? 날짜를 기록해 보세요.',
      '역행의 한가운데 무렵, 우주 시점에서 태양·지구·행성은 어떻게 늘어서 있나요?',
      '번호 붙은 시선을 차례로 따라가 보세요. 지구가 행성을 앞지를 때 시선이 가리키는 별자리는 어떻게 바뀌나요?',
      '역행할 때 지구와 행성 사이의 거리는 가까운가요, 먼가요? 이때 행성의 밝기는 어떨까요?',
      '금성(내행성)이나 목성으로 바꾸어 역행 기간과 고리 모양을 비교해 보세요.',
    ],
  },
];

/** 관측지를 바꾸고 알림 */
export function setLocation(state: AppState, id: string): void {
  const loc = LOCATIONS.find((l) => l.id === id);
  if (!loc) return;
  state.location = { ...loc };
  updateSnapshot(state);
  notify('location');
}

/** 오늘 날짜의 현지 시각 h:mi */
function todayAt(state: AppState, h: number, mi = 0): number {
  const p = localParts(state, Date.now());
  return localToUtc(state, p.y, p.mo, p.d, h, mi);
}

export function retroStartTime(planet: PlanetId, from: number): number {
  const ev = nextOppositionOrConjunction(planet, from - RETRO_WINDOW_DAYS[planet] * 0.5 * DAY_MS);
  return ev - RETRO_WINDOW_DAYS[planet] * DAY_MS;
}

/** 역행 관찰 기간이 약 40초에 지나가도록 속도 선택 */
export function retroRate(planet: PlanetId): string {
  return isInner(planet) ? (planet === 'Mercury' ? '1d' : '3d') : planet === 'Mars' ? '1w' : '1w';
}

export function applyPreset(state: AppState, id: PhenomenonId): void {
  state.phenomenon = id;
  const sky = state.sky;
  const space = state.space;
  const clock = state.clock;
  clock.direction = 1;
  clock.setLocked(false);
  sky.measure = false;
  sky.meridian = false;
  sky.constLines = true;
  sky.coordArcs = 'none';
  state.selection = null;
  space.sightHistory = false;
  if (state.location.id !== 'seoul') {
    const seoul = LOCATIONS[0];
    state.location = { ...seoul };
  }

  switch (id) {
    case 'free':
      Object.assign(sky, { frame: 'horizon', atmosphere: true, ground: true, trails: false, grid: false, equator: false, eclipticLine: false, center: [180, 35], fov: 110 });
      Object.assign(space, { camera: 'earth', sightLine: false });
      clock.time = todayAt(state, 20);
      clock.setRate('10m');
      break;
    case 'celestial':
    case 'equatorial': {
      const eq = id === 'equatorial';
      Object.assign(sky, {
        frame: 'sphere', atmosphere: false, ground: true, trails: false, grid: false, constLines: false,
        equator: eq, eclipticLine: false, meridian: true, coordArcs: eq ? 'radec' : 'altaz',
        sphereView: [150, 28], sphereZoom: 1, center: [180, 35], fov: 110,
      });
      Object.assign(space, { camera: 'earth', sightLine: false });
      clock.time = todayAt(state, 21);
      clock.setRate('10m');
      updateSnapshot(state);
      state.selection = brightStarAbove(state, 25);
      clock.setLocked(true);
      break;
    }
    case 'diurnal':
      Object.assign(sky, { frame: 'horizon', atmosphere: false, ground: true, trails: true, grid: false, equator: true, eclipticLine: false, center: [0, 35], fov: 110 });
      Object.assign(space, { camera: 'earth', sightLine: false });
      clock.time = todayAt(state, 19);
      clock.setRate('1h');
      break;
    case 'sun':
      Object.assign(sky, { frame: 'ecliptic', atmosphere: false, ground: true, trails: true, grid: false, equator: false, eclipticLine: true, fov: 120 });
      Object.assign(space, { camera: 'sun', sightLine: true });
      clock.time = todayAt(state, 12);
      clock.setRate('3d');
      break;
    case 'parallax':
      Object.assign(sky, { frame: 'ecliptic', atmosphere: false, ground: true, trails: true, grid: false, equator: false, eclipticLine: false });
      Object.assign(space, { camera: 'sun', sightLine: true, sightHistory: true });
      clock.time = todayAt(state, 21);
      clock.setRate('1w');
      break;
    case 'retro':
      Object.assign(sky, { frame: 'ecliptic', atmosphere: false, ground: true, trails: true, grid: false, equator: false, eclipticLine: true, fov: 70 });
      Object.assign(space, { camera: 'sun', sightLine: true, sightHistory: true });
      clock.time = retroStartTime(state.retro.planet, Date.now());
      clock.setRate(retroRate(state.retro.planet));
      break;
  }
  updateSnapshot(state);
  centerSkyForPreset(state);
  const reducedMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  clock.setPlaying(!reducedMotion && id !== 'free' && id !== 'celestial' && id !== 'equatorial');
  notify('preset');
}

/** 겨울 저녁에 잘 보이는 밝은 별 (베텔게우스, 리겔, 시리우스, 카펠라, 알데바란, 폴룩스) */
const WINTER_HIP = [27989, 24436, 32349, 24608, 21421, 37826];

/** 고도 minAlt 이상인 밝은 별을 고름 (겨울철 대표 별 우선) */
export function brightStarAbove(state: AppState, minAlt: number): Selection {
  const snap = state.snapshot;
  const alt = (v: Vec3) => horVecToAltAz(eqToHorVec(v, snap.lstDeg, state.location.lat)).alt;
  for (const hip of WINTER_HIP) {
    const s = STARS.find((x) => x.hip === hip);
    if (s && alt(s.v) > minAlt) return { kind: 'star', hip };
  }
  const named = STARS.filter((s) => s.name && s.mag < 1.5 && alt(s.v) > minAlt).sort((a, b) => a.mag - b.mag);
  return named[0] ? { kind: 'star', hip: named[0].hip } : null;
}

/** 현상에 맞게 지상 시점 화면 중심을 잡음 */
export function centerSkyForPreset(state: AppState): void {
  const snap = state.snapshot;
  const sky = state.sky;
  if (sky.frame !== 'ecliptic') return;
  if (state.phenomenon === 'sun') {
    sky.center = [snap.bodies.Sun.eclLon + 40, 0];
  } else if (state.phenomenon === 'parallax') {
    const v = snap.parallax.baseDirEq;
    // 황도 좌표로
    const e = 23.4392911 * (Math.PI / 180);
    const y = Math.cos(e) * v[1] + Math.sin(e) * v[2];
    const z = -Math.sin(e) * v[1] + Math.cos(e) * v[2];
    const lon = ((Math.atan2(y, v[0]) * 180) / Math.PI + 360) % 360;
    const lat = (Math.asin(z) * 180) / Math.PI;
    sky.center = [lon, lat];
    const p = (snap.parallax.def.parallaxArcsec * state.parallax.exaggeration) / 3600;
    sky.fov = Math.max(1, Math.min(150, p * 9));
  } else if (state.phenomenon === 'retro') {
    // 역행 고리가 생기는 곳(충 무렵 행성 위치) 근처
    const planet = state.retro.planet;
    const ev = nextOppositionOrConjunction(planet, state.clock.time);
    const evLon = lonAt(planet, ev);
    sky.center = [evLon, 0];
    sky.fov = planet === 'Mercury' || planet === 'Venus' ? 80 : planet === 'Mars' ? 60 : 30;
  }
}

function lonAt(planet: PlanetId, t: number): number {
  const v = Astronomy.GeoVector(planet as Astronomy.Body, new Date(t), false);
  const e = 23.4392911 * (Math.PI / 180);
  const y = Math.cos(e) * v.y + Math.sin(e) * v.z;
  return ((Math.atan2(y, v.x) * 180) / Math.PI + 360) % 360;
}

/** 태양이 들어가는 황경(IAU 별자리 경계, J2000 근삿값)과 별자리 이름 */
const SUN_CONSTELLATIONS: [number, string][] = [
  [29.1, '양자리'],
  [53.4, '황소자리'],
  [90.1, '쌍둥이자리'],
  [118.0, '게자리'],
  [138.0, '사자자리'],
  [174.1, '처녀자리'],
  [217.8, '천칭자리'],
  [241.0, '전갈자리'],
  [247.7, '뱀주인자리'],
  [266.3, '궁수자리'],
  [299.7, '염소자리'],
  [327.9, '물병자리'],
  [351.6, '물고기자리'],
];

export function sunConstellation(eclLon: number): string {
  let name = '물고기자리';
  for (const [lon, n] of SUN_CONSTELLATIONS) if (eclLon >= lon) name = n;
  return name;
}
