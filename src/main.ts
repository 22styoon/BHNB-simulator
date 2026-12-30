import { setupTimeline } from './ui/timeline';
import { setupCompass } from './ui/compass';
import { STARS } from './engine/catalog';
import { angleBetween, eqToHorVec, horVecToAltAz, fmtSmallAngle, wrap180 } from './engine/coords';
import { coordValues, fmtAz, fmtHA, fmtRA, fmtSigned } from './engine/coord-arcs';
import { BODY_INFO, PARALLAX_STARS, PLANETS, isInner, type PlanetId } from './engine/ephemeris';
import { LOCATIONS } from './engine/locations';
import {
  createState,
  notify,
  selectionInfo,
  subscribe,
  updateSnapshot,
  type CoordArcMode,
  type LayoutMode,
  type ModuleId,
  type PhenomenonId,
  type SkyFrame,
  type SpaceCamera,
} from './state';
import { EYEPIECE_TAB, createModuleB } from './modules/module-b';
import { SAVE as BUILD_SAVE } from './telescope3d/build-mode';
import { createModuleC } from './modules/module-c';
import { createModuleD } from './modules/module-d';
import type { ModuleController } from './modules/types';
import { HOME, activityLabel } from './classroom/activities';
import { STAFF_CODE, STAFF_KEY, cleanCode } from './classroom/protocol';
import { ONLINE, readConfig, setupClassroom, type Classroom } from './classroom/class-ui';
import { setupAppInstall } from './ui/app-install';
import { version as appVersion } from '../package.json';
import { MissionController } from './education/mission-controller';
import { newId, pickStorage } from './education/record';
import { guideFor, setupGuide, stepText } from './ui/guide';
import { themeButton } from './ui/theme';
import { setupHome } from './ui/home';
import { setupMissionPanel } from './ui/mission-panel';
import { runTour, shown } from './ui/spotlight';
import { PHENOMENA, applyPreset, centerSkyForPreset, retroRate, retroStartTime, setLocation, sunConstellation } from './ui/presets';
import { PAPER, hueWords, onPalette } from './views/palette';
import { mapDot, SkyView } from './views/sky-view';
import { sphereDot } from './views/sphere-renderer';
import { SpaceView } from './views/space-view';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const state = createState();
const updateCompass = setupCompass(state.sky);
// 접안 시야와 촬영실은 WebGL이 없어도 사용할 수 있다. A를 열 때 한 번만 초기화한다.
let spaceView: SpaceView | null | undefined;
function initSpaceView() {
  if (spaceView !== undefined) return;
  try {
    spaceView = new SpaceView(state, $('space-body'));
  } catch (error) {
    console.warn('우주 시점 초기화 실패', error);
    spaceView = null;
    $('space-body').textContent = '우주 시점에는 WebGL이 필요해요. 지상 시점과 망원경, 천체 사진은 그대로 쓸 수 있어요.';
  }
}
const skyView = new SkyView(state, $('sky-body'));

// ---------- 모듈 (A 천문 현상 · B 망원경 · C 천체 사진 · D 체류 시간) ----------
type SubModule = Exclude<ModuleId, 'A'>;
const moduleRoots: Record<SubModule, HTMLElement> = { B: $('workspace-b'), C: $('workspace-c'), D: $('workspace-d') };
const moduleFactories: Record<SubModule, typeof createModuleB> = { B: createModuleB, C: createModuleC, D: createModuleD };
const controllers: Partial<Record<SubModule, ModuleController>> = {};
/** 실습 모듈은 처음 열 때 만든다. */
const controller = (id: SubModule): ModuleController => (controllers[id] ??= moduleFactories[id](state, moduleRoots[id], navigate));
const activeController = (): ModuleController | null => (state.module === 'A' ? null : controller(state.module));
const timeline = setupTimeline(state);

// ---------- [미션] 학습 계층: 예측 → 실험 → 검증 → 기록 ----------
const localStore = pickStorage('local');
const sessionStore = pickStorage('session');
/** 이 탭의 id (같은 탭에서 새로 고침해도 같음) */
const tabId = sessionStore.store.getItem('bhnb.tab.id') ?? newId();
sessionStore.store.setItem('bhnb.tab.id', tabId);
const missions = new MissionController(
  {
    state,
    setModule: (id, tab) => setModule(id, tab),
    moduleTab: () => activeController()?.currentTab() ?? null,
    getUi: () => ({ panelOpen: panelOpen.A, settingsOpen }),
    setUi: (ui) => {
      panelOpen.A = ui.panelOpen;
      settingsOpen = ui.settingsOpen;
      syncUI();
    },
    sessionId: tabId,
    appVersion,
  },
  localStore.store,
  sessionStore.store,
  localStore.persistent,
);
// ---------- 학생 모드: 수업 서버, 선생님이 만든 파일, 웹에서 스스로 등록 ----------
const classConfig = readConfig();
let classroom: Classroom | null = null;
const allowed = (screen: string) => classroom?.allowed(screen) ?? true;
/** 활동 고르기 뒤에 있는 화면의 주소 (#을 뺀 것) */
function activeScreen(): string {
  const c = activeController();
  return missions.activeId ? `mission/${missions.activeId}` : c ? `${state.module}/${c.currentTab()}` : state.phenomenon;
}
/** 지금 화면의 주소 */
const currentScreen = () => (home.isOpen ? HOME : activeScreen());
const missionPanel = setupMissionPanel(missions, skyView, { resize: () => resize(), sentNote: () => classroom?.sentNote() ?? null, home: () => openHome() });

// ---------- 활동 고르기와 할 일 ----------
const guide = setupGuide($('guide'), {
  part: guidePart,
  scope: () => [...document.querySelectorAll('main.workspace:not([hidden]), footer.timeline:not([hidden])'), document.querySelector('.topbar')!],
  reveal: revealControl,
  allowed,
  go: (screen) => goTo(screen),
});
/** 할 일이 가리키는 화면 부분 */
function guidePart(name: string): HTMLElement | null {
  const id = state.module;
  const root = id === 'A' ? null : moduleRoots[id];
  const foot = document.querySelector<HTMLElement>('footer.timeline:not([hidden])');
  switch (name) {
    case 'stage': return root ? labPart(root, '.lab-stage') : $('sky-body');
    case 'space': return root ? null : $('space-body');
    case 'panel': return root ? labPart(root, '.lab-controls') : $('notes');
    case 'metrics': return root ? labPart(root, '.lab-metrics') : $('readings');
    case 'play': return foot?.querySelector<HTMLElement>('.play') ?? null;
    case 'track': return foot?.querySelector<HTMLElement>('input[type="range"]') ?? null;
    case 'site': return $('site-button');
    case 'questions': return document.querySelector<HTMLElement>('#notes .questions');
  }
  return null;
}
/** 짚을 조작이 접힌 패널 안에 있으면 패널을 열고, 좁은 화면에서 패널에 가려진 우주 시점이면 패널을 닫는다 */
function revealControl(target: HTMLElement): void {
  const el = target.closest<HTMLElement>('select') ?? target;
  if (el.getClientRects().length) return;
  const id = state.module;
  if (el.closest('.panel')) {
    if (id === 'A') settingsOpen = !!el.closest('#settings');
    panelOpen[id] = true;
  } else if (id === 'A' && el.closest('#space-pane')) panelOpen.A = false;
  else return;
  syncUI();
  requestAnimationFrame(resize);
}
/** 화면 안내: 지금 화면의 큰 부분을 차례로 짚는다 */
function startTour(): void {
  const id = state.module;
  const root = id === 'A' ? null : moduleRoots[id];
  const a = !root;
  const panel = root ? labPart(root, '.lab-controls') : $('panel');
  const panelInView = shown(panel) && panel.getBoundingClientRect().top < innerHeight - 80;
  const toggleName = panelToggle.textContent!.trim();
  // 미션에서는 주제, 장소, 시각을 바꿀 수 없다
  const mission = !!missions.activeId;
  const timeText = mission ? '이 미션에서는 관측 시각이 정해져 있어요.'
    : state.clock.locked ? '지금은 관측 시각이 고정돼 있어요. [고정 풀기]를 누르면 시간을 움직일 수 있어요.'
    : '재생 단추(스페이스 바)로 시간을 흐르게 하고, 막대를 끌어 시각을 바꿔요. 시계를 누르면 날짜를 고를 수 있어요.';
  runTour([
    { el: mission ? null : $('modules'), title: '주제 고르기', text: '천문 현상, 망원경, 천체 사진, 모형 실험 가운데 하나를 골라요.' },
    { el: shown($('tabs')) ? $('tabs') : $('lesson-select'), title: '주제 안의 활동', text: `고른 주제 안의 활동이에요. ${shown($('tabs')) ? '' : '누르면 목록이 펼쳐져요. '}앞에서부터 차례로 해 보세요.` },
    { el: $('guide'), title: '질문과 할 일', text: `이 화면에서 알아볼 질문과 할 일 세 가지예요.${shown($('guide-steps')) ? '' : ' ‘할 일 보기’를 누르면 펼쳐져요.'} 할 일을 누르면 어디를 만지면 되는지 테두리로 짚어 줘요. 다 하면 끝에 있는 다음 활동으로 넘어가요.` },
    { el: a ? $('sky-body') : labPart(root, '.lab-stage'), title: a ? '하늘' : '실험 화면', text: a ? '끌면 하늘이 돌아가고, 휠이나 두 손가락으로 확대해요. 별이나 행성을 누르면 골라요.' : '조건을 바꾸면 결과가 여기 그려져요. 끌거나 눌러서 움직이는 그림도 있어요.' },
    { el: a ? $('space-body') : null, title: '우주 시점', text: '같은 순간을 우주에서 본 모습이에요. 끌면 돌아가요. 크기와 거리는 실제와 달라요.' },
    panelInView
      ? { el: panel, title: mission ? '미션 안내' : a ? '관측 노트' : '조작 패널', text: mission ? '단계마다 무엇을 할지 여기에 나와요. 답도 여기서 골라요.' : a ? '고른 천체의 좌표, 관측값, 탐구 질문을 여기서 읽어요.' : '막대를 끌고 단추를 눌러 조건을 바꿔요. 위에서부터 차례로 보면 돼요.' }
      : { el: panelToggle, title: toggleName, text: scrolls(id) ? '누르면 값을 바꾸는 칸으로 내려가요. 다시 누르면 그림으로 돌아와요.' : '누르면 값을 바꾸는 칸과 탐구 질문이 열려요.' },
    { el: document.querySelector<HTMLElement>('footer.timeline:not([hidden])'), title: '시간 막대', text: a || id === 'B' || id === 'C' ? timeText : '재생 단추로 움직여 보고, 막대를 끌어 조건을 바꿔요.' },
    { el: mission ? null : $('site-button'), title: '관측 장소', text: '눌러서 관측하는 곳과 위도를 바꿔요.' },
    { el: $('home-button'), title: '활동 고르기', text: '모든 활동을 질문으로 보고 골라요. 학생 등록도 여기서 해요.' },
    { el: $('help'), title: '사용 안내', text: '막히면 여기를 눌러요. 화면 안내도 여기서 다시 볼 수 있어요.' },
  ]);
}
const about = $<HTMLDialogElement>('about');
$('tour-start').addEventListener('click', () => {
  about.close();
  requestAnimationFrame(startTour);
});
function showHelp(forTeacher = false): void {
  const screen = activeScreen();
  const g = home.isOpen ? null : guideFor(screen, allowed);
  const now = $('help-now');
  now.hidden = !g;
  if (g) {
    const title = document.createElement('h3');
    title.textContent = g.ask;
    const list = document.createElement('ol');
    g.steps.forEach((s, i) => {
      // 누르면 사용 안내를 닫고 화면에서 그곳을 짚는다
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'help-step';
      b.title = '화면에서 짚어 보기';
      b.append(...stepText(s));
      b.addEventListener('click', () => {
        about.close();
        requestAnimationFrame(() => guide.point(i));
      });
      const li = document.createElement('li');
      li.append(b);
      list.append(li);
    });
    const tip = document.createElement('p');
    tip.className = 'hint';
    tip.textContent = '궁금한 단계를 눌러 보세요.';
    now.replaceChildren(title, list, tip);
  }
  $<HTMLDetailsElement>('help-teacher').open = forTeacher;
  if (!about.open) about.showModal();
  // 여는 순간 첫 단추로 초점이 가면서 아래로 밀려 내려가지 않게
  about.focus({ preventScroll: true });
  about.scrollTop = 0;
  if (forTeacher) $('help-teacher').scrollIntoView({ block: 'nearest' });
}
const home = setupHome($<HTMLDialogElement>('home'), {
  go: (screen) => goTo(screen),
  join: (group, name, code) => classroom!.join(group, name, code),
  student: () => {
    const c = classroom?.client;
    if (!c?.joined) return null;
    const n = c.recordCount();
    return {
      label: c.learner, records: n, canSave: !c.serverMode || !c.online,
      note: c.serverMode ? (c.online ? '선생님과 연결됐어요. 활동을 고르세요.' : '연결이 끊겼어요. 그대로 해도 돼요.')
        : n ? `기록 ${n}개가 이 컴퓨터에 있어요. 끝날 때 파일로 저장해 선생님께 내세요.` : '이제 활동을 고르세요. 기록은 이 컴퓨터에 모여요.',
    };
  },
  last: () => {
    const c = classroom?.client;
    return c && !c.joined && c.name ? { group: c.group, name: c.name, code: c.code } : null;
  },
  saveFile: () => classroom!.saveFile(),
  leave: () => classroom!.leave(),
  missionState: (id) => {
    const who = classroom?.client.joined ? classroom.client.learner : null;
    const runs = who ? missions.runs.forLearner(id, who) : [];
    return runs.some((r) => r.status === 'completed') ? '완료' : runs.some((r) => r.status === 'in-progress') ? '하던 중' : '';
  },
  help: showHelp,
  tour: () => requestAnimationFrame(startTour),
  toggled: () => updateHash(),
  persistent: localStore.persistent,
  // 관리자 페이지는 이 앱 옆(admin/)에 있다. 파일로 연 앱에는 없다
  staffUrl: ONLINE && classConfig.mode === 'web' && location.protocol !== 'file:' ? './admin/' : null,
  staffCode: () => (sessionStore.store.getItem(STAFF_KEY) ? cleanCode(sessionStore.store.getItem(STAFF_CODE)) : ''),
});
function openHome(atStart = false): void {
  if (!allowed(HOME)) return classroom!.refuse();
  home.open(atStart);
}
$('home-button').addEventListener('click', () => openHome());
document.querySelector<HTMLElement>('.brand')!.addEventListener('click', () => !missions.activeId && openHome());
document.querySelectorAll<HTMLButtonElement>('[data-dialog]').forEach((b) => {
  const dialog = $<HTMLDialogElement>(b.dataset.dialog!);
  b.setAttribute('aria-haspopup', 'dialog');
  b.addEventListener('click', () => (dialog === about ? showHelp() : dialog.showModal()));
  dialog.addEventListener('click', (e) => {
    if (e.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
  });
});

function setModule(id: ModuleId, tab?: string): void {
  const prev = state.module;
  if (prev !== id) {
    if (prev === 'A' && id !== 'D' && state.selection) state.instrument.practice = null;
    if (prev !== 'A') controllers[prev]?.hide();
    state.module = id;
    $('workspace').hidden = id !== 'A';
    for (const [key, root] of Object.entries(moduleRoots)) root.hidden = id !== key;
  }
  const c = activeController();
  if (c && tab) c.setTab(tab);
  if (c && prev !== id) c.show();
  buildTabs();
  syncUI();
  updateHash();
  requestAnimationFrame(resize);
}
/** 학생이 누른 이동. [수업 모드] 잠긴 활동 밖으로는 가지 않는다 */
function navigate(id: ModuleId, tab?: string): void {
  const screen = id === 'A' ? tab ?? state.phenomenon : `${id}/${tab ?? controller(id).currentTab()}`;
  if (!allowed(screen)) return classroom!.refuse();
  setModule(id, tab);
}
document.querySelectorAll<HTMLButtonElement>('[data-module]').forEach((b) =>
  b.addEventListener('click', () => {
    if (missions.activeId) return; // [미션] 미션 중에는 모듈을 바꾸지 않는다
    navigate(b.dataset.module as ModuleId);
  }),
);

// ---------- 위쪽 탭: 지금 모듈의 수업·단계 ----------
const tabs = $('tabs');
const lesson = $<HTMLSelectElement>('lesson-select');
lesson.addEventListener('change', () => tabs.querySelector<HTMLButtonElement>(`[data-tab="${lesson.value}"]`)?.click());
function buildTabs(): void {
  tabs.replaceChildren();
  lesson.replaceChildren();
  const c = activeController();
  const items = (c ? c.tabs : PHENOMENA.map((p) => ({ id: p.id as string, label: p.tab })))
    .filter((t) => allowed(c ? `${state.module}/${t.id}` : t.id)); // [수업 모드] 잠겼으면 지금 활동의 탭만
  lesson.hidden = items.length === 1;
  if (items.length === 1) {
    const heading = document.createElement('h2');
    heading.textContent = items[0].label;
    tabs.append(heading);
    return;
  }
  for (const t of items) {
    const b = document.createElement('button');
    b.textContent = t.label;
    b.dataset.tab = t.id;
    lesson.add(new Option(t.label, t.id));
    b.addEventListener('click', () => {
      if (missions.activeId) return; // [미션] 수업 전환(applyPreset)을 막는다
      if (!c) return applyPreset(state, t.id as PhenomenonId);
      c.setTab(t.id);
      syncUI();
      updateHash();
      requestAnimationFrame(resize);
    });
    tabs.appendChild(b);
  }
}
buildTabs();

// 작은 화면은 두 시점을 먼저 보여 주고, 패널을 열면 선택한 시점을 계속 표시한다.
const phone = matchMedia('(max-width: 679px)');
const stacked = matchMedia('(max-width: 1019px)');
const low = matchMedia('(max-height: 799px)');
const wide = matchMedia('(min-width: 1020px) and (min-height: 680px)');
function placeReadings() {
  const target = wide.matches && state.layout !== 'space' ? $('space-pane') : document.querySelector('.observations')!;
  if ($('readings').parentElement !== target) target.append($('readings'));
  // 두 시점과 노트를 위아래로 쌓는 좁은 화면에서는 그림이 작아지지 않게 범례를 노트로 옮긴다
  const legend = $('legend');
  if (stacked.matches) {
    if (legend.parentElement !== $('notes')) $('notes').querySelector('.intro')!.after(legend);
  } else if (legend.parentElement !== $('sky-pane')) $('sky-pane').querySelector('.pane-foot')!.before(legend);
}
/**
 * 넓은 화면에서는 질문과 할 일이 오른쪽 칸의 제목이 된다. 칸을 닫거나 화면이 좁으면 메뉴 아래 줄로 돌아간다.
 * 실습 화면은 조작이 길어서, 화면이 낮으면 질문을 한 줄로 두어 조작 자리를 남긴다.
 */
function placeGuide() {
  const id = state.module;
  const inPanel = !missions.activeId && !stacked.matches && panelOpen[id] && (id === 'A' || !low.matches);
  const bar = $('guide');
  const target = !inPanel ? document.querySelector<HTMLElement>('.topbar')! : id === 'A' ? $('panel') : moduleRoots[id];
  if (bar.parentElement === target) return;
  // 할 일을 키보드로 누르고 있었으면 자리를 옮긴 뒤에도 초점을 지킨다
  const focused = bar.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
  if (inPanel) target.prepend(bar);
  else target.append(bar);
  focused?.focus({ preventScroll: true });
  requestAnimationFrame(resize);
}
wide.addEventListener('change', placeReadings);
let phoneLayout = phone.matches;
const panelOpen: Record<ModuleId, boolean> = { A: !phoneLayout, B: true, C: true, D: true };
let settingsOpen = false;
let question = 0;
const panelToggle = $('panel-toggle');
const settingsToggle = $('settings-toggle');
const panelLabel = panelToggle.querySelector('span')!;
/** 실습 화면의 부분. 탭마다 화면(.d-page)이 따로 있으면(모듈 D, 망원경 조립) 보이는 화면에서 찾는다 */
const labPart = (root: HTMLElement, part: string) =>
  root.querySelector<HTMLElement>(`:scope > .d-page:not([hidden]) ${part}`) ?? root.querySelector<HTMLElement>(`:scope > ${part}, :scope > .lab-main > ${part}`)!;
/** 좁은 화면에서 조작부가 아래로 이어지는 실습인지. 아니면 넓은 화면처럼 조작부를 여닫는다 */
const scrolls = (id: ModuleId) => id !== 'A' && stacked.matches && !controllers[id]?.fitsScreen?.();
function controlsStart(root: HTMLElement) {
  // 조작할 값과 그 결과를 한 화면에서 읽을 수 있도록 수치 영역을 남긴다.
  const panel = labPart(root, '.lab-controls');
  const stats = labPart(root, '.lab-metrics');
  return root.scrollTop + panel.getBoundingClientRect().top - root.getBoundingClientRect().top - stats.offsetHeight;
}
function atControls(root: HTMLElement) {
  const start = controlsStart(root);
  return root.scrollTop >= Math.max(1, Math.min(start, root.scrollHeight - root.clientHeight) - 24);
}
function updatePanelLabel() {
  const id = state.module;
  const jump = scrolls(id);
  const back = jump && atControls(moduleRoots[id as SubModule]);
  const label = jump ? (back ? '실습 보기' : '조작 보기') : id === 'A' ? '관측 노트' : '조작 패널';
  if (panelLabel.textContent !== label) panelLabel.textContent = label;
  if (jump) panelToggle.removeAttribute('aria-expanded');
  else panelToggle.setAttribute('aria-expanded', String(panelOpen[id] && (id !== 'A' || !settingsOpen)));
  panelToggle.setAttribute('aria-controls', id === 'A' ? 'notes' : back ? moduleRoots[id].id : labPart(moduleRoots[id], '.lab-controls').id);
}
for (const root of Object.values(moduleRoots)) root.addEventListener('scroll', updatePanelLabel, { passive: true });
stacked.addEventListener('change', () => syncUI());
low.addEventListener('change', placeGuide);
function togglePanel(settings: boolean) {
  const id = state.module;
  if (scrolls(id)) {
    const root = moduleRoots[id as SubModule];
    const back = atControls(root);
    const target = labPart(root, back ? '.lab-stage' : '.lab-controls');
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
    root.scrollTop = back ? 0 : controlsStart(root);
    updatePanelLabel();
    return;
  }
  panelOpen[id] = (id === 'A' && settingsOpen !== settings) || !panelOpen[id];
  settingsOpen = settings;
  if (id === 'A') $('panel').scrollTop = 0;
  syncUI();
  requestAnimationFrame(resize);
}
panelToggle.addEventListener('click', () => togglePanel(false));
settingsToggle.addEventListener('click', () => togglePanel(true));
phone.addEventListener('change', syncUI);
function showQuestion(offset: number) {
  const { questions } = PHENOMENA.find((p) => p.id === state.phenomenon)!;
  question = (question + offset + questions.length) % questions.length;
  $('question-index').textContent = (question + 1) + ' / ' + questions.length;
  const text = hueWords(questions[question]);
  if ($('info-questions').textContent !== text) $('info-questions').textContent = text;
}
$('prev-question').addEventListener('click', () => showQuestion(-1));
$('next-question').addEventListener('click', () => showQuestion(1));

// ---------- 모듈 A에서 고른 천체를 모듈 B 망원경으로 ----------
$('to-telescope').addEventListener('click', () => {
  if (state.selection) navigate('B', EYEPIECE_TAB);
});
$('clear-selection').addEventListener('click', () => {
  state.selection = null;
  notify('selection');
  document.querySelector<HTMLCanvasElement>('canvas.sky-canvas')?.focus({ preventScroll: true });
});

// ---------- 화면 배치 ----------
function layout(value: LayoutMode) {
  state.layout = value;
  syncUI();
  requestAnimationFrame(resize);
}
document.querySelectorAll<HTMLButtonElement>('[data-layout]').forEach((b) =>
  b.addEventListener('click', () => layout(b.dataset.layout as LayoutMode)),
);
document.querySelectorAll<HTMLButtonElement>('[data-enlarge]').forEach((b) => {
  b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6"/></svg>';
  b.addEventListener('click', () => {
    const pane = b.dataset.enlarge as LayoutMode;
    if (phone.matches) panelOpen.A = false;
    layout(state.layout === pane ? 'split' : pane);
  });
});
$('zoom-out').addEventListener('click', () => skyView.zoom(1.25));
$('zoom-in').addEventListener('click', () => skyView.zoom(0.8));

// ---------- 지상 시점 방향 버튼 ----------
const dirs: [string, number, number][] = [
  ['북', 0, 30],
  ['동', 90, 30],
  ['남', 180, 30],
  ['서', 270, 30],
  ['천정', 180, 89],
];
for (const [name, az, alt] of dirs) {
  const b = document.createElement('button');
  b.textContent = name;
  b.addEventListener('click', () => {
    if (state.sky.frame !== 'horizon') {
      state.sky.frame = 'horizon';
      notify('frame');
    }
    state.sky.center = [az, alt];
    if (state.sky.fov < 60) state.sky.fov = 100;
    syncUI();
  });
  $('dir-buttons').appendChild(b);
}

// ---------- 연주시차 ----------
const parSel = $<HTMLSelectElement>('parallax-star');
for (const p of PARALLAX_STARS) parSel.add(new Option(`${p.name} (p = ${p.parallaxArcsec}″)`, p.id));
parSel.addEventListener('change', () => {
  state.parallax.starId = parSel.value;
  updateSnapshot(state);
  centerSkyForPreset(state);
  notify('trails');
  syncUI();
});
const exag = $<HTMLInputElement>('exag');
exag.addEventListener('input', () => {
  state.parallax.exaggeration = Math.round(10 ** +exag.value);
  updateSnapshot(state);
  centerSkyForPreset(state);
  notify('trails');
  syncUI();
});

// ---------- 역행 ----------
const retroSel = $<HTMLSelectElement>('retro-planet');
for (const p of PLANETS) retroSel.add(new Option(`${BODY_INFO[p].ko}${isInner(p) ? ' (내행성)' : ' (외행성)'}`, p));
const goRetro = () => {
  // 시각이 고정되어 있으면 시간을 옮기지 않음 (고정 표시와 어긋나지 않게)
  if (state.clock.locked) {
    syncUI();
    return;
  }
  state.clock.setTime(retroStartTime(state.retro.planet, state.clock.time));
  state.clock.setRate(retroRate(state.retro.planet));
  updateSnapshot(state);
  centerSkyForPreset(state);
  notify('trails');
  state.clock.setPlaying(true);
  syncUI();
};
retroSel.addEventListener('change', () => {
  state.retro.planet = retroSel.value as PlanetId;
  goRetro();
});
$('retro-go').addEventListener('click', goRetro);

// ---------- 관측 장소 ----------
const locSel = $<HTMLSelectElement>('location');
for (const l of LOCATIONS) locSel.add(new Option(l.name, l.id));
locSel.add(new Option('위도 직접 고르기', 'custom'));
locSel.addEventListener('change', () => {
  if (locSel.value === 'custom') {
    state.location = { ...state.location, id: 'custom', name: '사용자 지정' };
    lat.focus();
  } else setLocation(state, locSel.value);
  syncUI();
});
const lat = $<HTMLInputElement>('lat');
lat.addEventListener('input', () => {
  state.location = { ...state.location, id: 'custom', name: '사용자 지정', lat: +lat.value };
  updateSnapshot(state);
  notify('location');
  syncUI();
});

// ---------- 지상 시점 옵션 ----------
const frameSel = $<HTMLSelectElement>('frame-select');
frameSel.addEventListener('change', () => {
  const f = frameSel.value as SkyFrame;
  if (state.sky.frame === f) return;
  state.sky.frame = f;
  const sel = selectionInfo(state);
  if (f === 'ecliptic') {
    state.sky.center = [state.snapshot.bodies.Sun.eclLon + 40, 0];
    centerSkyForPreset(state);
  } else if (f === 'horizon') {
    state.sky.center = [180, 35];
    if (state.sky.fov < 60) state.sky.fov = 100;
    // 고른 천체가 지평선 위에 있으면 그쪽을 바라봄
    if (sel) {
      const { az, alt } = horVecToAltAz(eqToHorVec(sel.v, state.snapshot.lstDeg, state.location.lat));
      if (alt > -5) state.sky.center = [az, Math.max(10, Math.min(70, alt))];
    }
  }
  notify('frame');
  syncUI();
});
document.querySelectorAll<HTMLInputElement>('[data-sky]').forEach((c) =>
  c.addEventListener('change', () => {
    const key = c.dataset.sky as keyof typeof state.sky;
    (state.sky as unknown as Record<string, boolean>)[key] = c.checked;
    if (key === 'trails' && !c.checked) skyView.clearTrails();
    if (key === 'measure') notify('measure');
    $('legend').innerHTML = legendFor(state.phenomenon);
  }),
);
document.querySelectorAll<HTMLButtonElement>('[data-arcs]').forEach((b) =>
  b.addEventListener('click', () => {
    state.sky.coordArcs = b.dataset.arcs as CoordArcMode;
    syncUI();
  }),
);
$('clear-trails').addEventListener('click', () => notify('trails'));
$('clear-measure').addEventListener('click', () => skyView.clearMeasure());
const fov = $<HTMLInputElement>('fov');
fov.addEventListener('input', () => {
  state.sky.fov = 10 ** +fov.value;
});

// ---------- 우주 시점 옵션 ----------
const cameraSel = $<HTMLSelectElement>('camera-select');
cameraSel.addEventListener('change', () => {
  state.space.camera = cameraSel.value as SpaceCamera;
  spaceView?.resetCamera();
  syncUI();
});
document.querySelectorAll<HTMLInputElement>('[data-space]').forEach((c) =>
  c.addEventListener('change', () => {
    (state.space as unknown as Record<string, boolean>)[c.dataset.space!] = c.checked;
    if (c.dataset.space === 'sightHistory') spaceView?.clearSightHistory();
  }),
);
$('reset-camera').addEventListener('click', () => spaceView?.resetCamera());

// ---------- 화면 갱신 ----------
function syncUI(): void {
  const mission = !!missions.activeId;
  // 모듈 전환 직후에도 미디어 쿼리의 변경 이벤트를 기다리지 않고 두 시점을 맞춘다.
  if (phoneLayout !== phone.matches) {
    phoneLayout = phone.matches;
    panelOpen.A = !phoneLayout;
    settingsOpen = false;
  }
  const ws = $('workspace');
  ws.className = `workspace layout-${state.layout}${panelOpen.A || mission ? '' : ' no-panel'}`;
  for (const key of Object.keys(moduleRoots) as SubModule[]) moduleRoots[key].classList.toggle('no-panel', !scrolls(key) && !panelOpen[key]);
  placeReadings();
  placeGuide();
  const a = state.module === 'A';
  // 관측 시각과 장소를 쓰지 않는 화면에서는 시간 막대와 장소 단추를 치운다
  const clock = state.module !== 'D' && (activeController()?.usesClock?.() ?? true);
  if ($('timeline').hidden === clock) requestAnimationFrame(resize);
  $('site-button').hidden = $('timeline').hidden = !clock;
  updatePanelLabel();
  guide.show(mission ? '' : activeScreen());
  settingsToggle.hidden = !a;
  settingsToggle.setAttribute('aria-expanded', String(panelOpen.A && settingsOpen));
  // [미션] 관측 노트(좌표 카드·항성시·탐구 질문)와 화면 설정은 미션 중 숨긴다
  $('notes').hidden = mission || settingsOpen;
  $('settings').hidden = mission || !settingsOpen;
  document.querySelectorAll<HTMLButtonElement>('[data-module]').forEach((b) =>
    b.setAttribute('aria-pressed', String(b.dataset.module === state.module)));
  $('to-telescope').hidden = !state.selection || mission || !allowed(`B/${EYEPIECE_TAB}`);
  $('to-telescope').title = mission ? '' : (selectionInfo(state)?.name ?? '') + ' 망원경으로 보기';
  // 지금 하늘 화면 방식에 맞는 조작만 보이기
  const frame = state.sky.frame;
  document.querySelectorAll<HTMLElement>('[data-for]').forEach((el) => (el.hidden = !el.dataset.for!.split(' ').includes(frame)));
  $('dir-buttons').hidden = frame !== 'horizon';
  document.querySelectorAll<HTMLButtonElement>('[data-arcs]').forEach((b) => {
    const active = b.dataset.arcs === state.sky.coordArcs;
    b.classList.toggle('on', active);
    b.setAttribute('aria-pressed', String(active));
  });
  timeline.sync();
  const { name, lat: latitude, lon } = state.location;
  $('loc-summary').textContent = name;
  $('site-coords').textContent = `${Math.abs(latitude).toFixed(2)}° ${latitude >= 0 ? 'N' : 'S'}  ${Math.abs(lon).toFixed(2)}° ${lon >= 0 ? 'E' : 'W'}`;
  $('site-button').setAttribute('aria-label', `관측 장소 변경, 현재 ${name}`);
  document.querySelectorAll<HTMLButtonElement>('[data-layout]').forEach((b) => {
    const active = b.dataset.layout === state.layout;
    b.classList.toggle('on', active);
    b.setAttribute('aria-pressed', String(active));
  });
  document.querySelectorAll<HTMLButtonElement>('[data-enlarge]').forEach((b) => {
    const large = b.dataset.enlarge === state.layout;
    b.title = large ? '두 시점 함께 보기' : (b.dataset.enlarge === 'sky' ? '지상' : '우주') + ' 시점 크게';
    b.setAttribute('aria-label', b.title);
    b.setAttribute('aria-pressed', String(large));
  });
  const activeTab = activeController()?.currentTab() ?? state.phenomenon;
  lesson.value = activeTab;
  for (const b of tabs.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.tab === activeTab));
  frameSel.value = state.sky.frame;
  cameraSel.value = state.space.camera;
  document.querySelectorAll<HTMLInputElement>('[data-sky]').forEach((c) => (c.checked = !!(state.sky as unknown as Record<string, boolean>)[c.dataset.sky!]));
  document.querySelectorAll<HTMLInputElement>('[data-space]').forEach((c) => (c.checked = !!(state.space as unknown as Record<string, boolean>)[c.dataset.space!]));

  const info = PHENOMENA.find((p) => p.id === state.phenomenon)!;
  $('info-unit').textContent = info.unit;
  $('info-title').textContent = info.title;
  $('info-summary').textContent = info.summary;
  showQuestion(0);
  $('legend').innerHTML = legendFor(state.phenomenon);

  $('parallax-card').hidden = state.phenomenon !== 'parallax';
  const explore = state.phenomenon === 'free' || state.phenomenon === 'diurnal';
  $('direction').hidden = !explore || frame !== 'horizon' || !!state.selection;
  $('coord-card').hidden = state.phenomenon !== 'celestial' && state.phenomenon !== 'equatorial' && !(explore && state.selection);
  $('coord-card').querySelector<HTMLElement>('.seg')!.hidden = frame === 'ecliptic';
  $('clear-selection').hidden = !state.selection;
  if (a) {
    updateCompass();
    updateReadouts();
    updateViewControls();
  }
  $('retro-card').hidden = state.phenomenon !== 'retro';
  parSel.value = state.parallax.starId;
  exag.value = String(Math.log10(state.parallax.exaggeration));
  $('exag-label').textContent = `× ${state.parallax.exaggeration.toLocaleString('ko-KR')}`;
  retroSel.value = state.retro.planet;

  locSel.value = LOCATIONS.some((l) => l.id === state.location.id) ? state.location.id : 'custom';
  lat.value = String(state.location.lat);
  $('lat-label').textContent = `${state.location.lat >= 0 ? '북위' : '남위'} ${Math.abs(state.location.lat).toFixed(1)}°`;
}

type KeyShape = '' | 'thick' | 'double';
const key = (color: string, shape: KeyShape = '') => `<i class="key ${shape}" style="--key:${color}"></i>`;
/** 별의 밝기 눈금. 그 지도에 실제로 찍히는 점의 크기 그대로 */
const magnitudes = (dot = state.sky.frame === 'sphere' ? sphereDot : (mag: number) => mapDot(mag)) =>
  `<span><b>별의 밝기</b><span class="mags"><svg viewBox="0 0 86 20" role="img" aria-label="점이 클수록 밝은 별. 왼쪽부터 0등급, 1등급, 2등급, 3등급, 4등급">${
    [0, 1, 2, 3, 4].map((m) => `<circle cx="${7 + m * 18}" cy="5" r="${dot(m)}"/><text x="${7 + m * 18}" y="19">${m}</text>`).join('')}</svg>등급</span></span>`;
/** 지도의 범례. 좌표 무리(주황·파랑)마다 기준선, 기준선을 따라 잰 각, 위아래로 잰 각을 차례로 적는다. 켜고 끄는 선은 그렸을 때만 적는다 */
function legendFor(ph: PhenomenonId): string {
  const { sky } = state;
  const sphere = sky.frame === 'sphere';
  const radec = sky.coordArcs === 'radec' || sky.coordArcs === 'both';
  const item = (color: string, shape: KeyShape, text: string) => `<span>${key(color, shape)}${text}</span>`;
  const group = (name: string, ...items: string[]) => `<span>${name ? `<b>${name}</b>` : ''}${items.join('')}</span>`;
  const horizon = item(PAPER.horizon, '', '지평선');
  const meridian = sky.meridian ? item(PAPER.meridian, '', '자오선') : '';
  const equator = sky.equator || (sphere && radec) ? item(PAPER.equator, '', '천구 적도') : '';
  const ecliptic = sky.eclipticLine ? item(PAPER.ecliptic, '', '황도') : '';
  const coords = ph === 'celestial' || ph === 'equatorial';
  // 천구 모형에는 지나간 길과 황도를 그리지 않는다
  if (sphere && !coords) return group('', horizon, meridian, equator) + magnitudes();
  switch (ph) {
    case 'retro':
      return group('', item(PAPER.prograde, 'thick', '순행 (서→동)'), item(PAPER.retro, 'thick', '역행 (동→서)'), ecliptic);
    case 'parallax':
      return group('', item(PAPER.parallax, 'thick', '가까운 별이 1년 동안 그린 길'), '<span>× 태양에서 본 위치</span>');
    case 'sun':
      return group('', item(PAPER.ecliptic, 'thick', '태양이 지나간 길'), ecliptic);
    case 'celestial':
    case 'equatorial':
      return group('지평좌표', horizon, meridian, item(PAPER.arcs.az, 'thick', '방위각'), item(PAPER.arcs.alt, 'double', '고도'))
        // 지평좌표계 활동에서는 적도좌표를 골라 그렸을 때만 적는다
        + (ph === 'equatorial' || radec
          ? group('적도좌표', equator, item(PAPER.arcs.ra, 'thick', '적경'), item(PAPER.arcs.dec, 'double', '적위')) : '')
        + magnitudes();
    case 'diurnal':
      return group('', item(PAPER.starTrail, '', '밝은 별의 궤적'), item(PAPER.ecliptic, 'thick', '태양의 궤적'), equator, horizon);
    default:
      return (sky.frame === 'horizon' ? group('', horizon, item(PAPER.arcs.sel, 'thick', '우주 시점의 화살표: 바라보는 방향')) : '') + magnitudes();
  }
}

/** 실시간 수치 (초당 몇 번만 갱신) */
function updateReadouts(): void {
  const snap = state.snapshot;
  const rows: [string, string][] = [];
  const loc = state.location;
  const horAlt = (v: [number, number, number]) => horVecToAltAz(eqToHorVec(v, snap.lstDeg, loc.lat)).alt;
  updateCoordCard();
  switch (state.phenomenon) {
    case 'celestial':
    case 'equatorial': {
      rows.push(['관측지 위도', `${loc.lat >= 0 ? '북위' : '남위'} ${Math.abs(loc.lat).toFixed(1)}°`]);
      if (state.phenomenon === 'equatorial') {
        rows.push(['천구 북극의 고도', `${horAlt([0, 0, 1]).toFixed(1)}°`]);
        rows.push(['지방항성시 (= 남쪽 자오선의 적경)', fmtRA(snap.lstDeg)]);
      }
      break;
    }
    case 'diurnal':
    case 'free': {
      const polaris = STARS.find((s) => s.hip === 11767)!;
      rows.push(['관측지 위도', `${loc.lat >= 0 ? '북위' : '남위'} ${Math.abs(loc.lat).toFixed(1)}°`]);
      rows.push(['북극성 고도', `${horAlt(polaris.v).toFixed(1)}°`]);
      rows.push(['태양 고도', `${horAlt(snap.bodies.Sun.dirEq).toFixed(1)}°`.replace('-', '−')]);
      rows.push(['지방항성시', fmtRA(snap.lstDeg)]);
      break;
    }
    case 'sun': {
      const s = snap.bodies.Sun;
      rows.push(['태양의 황경', `${s.eclLon.toFixed(1)}°`]);
      rows.push(['태양이 있는 별자리', sunConstellation(s.eclLon)]);
      rows.push(['하루 동안 이동', `${s.lonRate.toFixed(2)}° (동쪽으로)`]);
      break;
    }
    case 'parallax': {
      const par = snap.parallax;
      const p = par.def.parallaxArcsec;
      rows.push(['실제 연주시차 p', `${p}″`]);
      rows.push(['거리 = 1/p', `${(1 / p).toFixed(2)} pc (${((1 / p) * 3.26).toFixed(1)}광년)`]);
      rows.push(['과장 배율', `× ${par.exaggeration.toLocaleString('ko-KR')}`]);
      rows.push(['화면 속 연주시차', fmtSmallAngle((p * par.exaggeration) / 3600)]);
      rows.push(['태양에서 본 위치와의 차이', fmtSmallAngle(par.offsetDeg)]);
      break;
    }
    case 'retro': {
      const b = snap.bodies[state.retro.planet];
      const elong = angleBetween(b.dirEq, snap.bodies.Sun.dirEq);
      rows.push(['황경', `${b.eclLon.toFixed(1)}°`]);
      rows.push(['하루 동안 이동', `${b.lonRate >= 0 ? '+' : ''}${b.lonRate.toFixed(3)}°`]);
      rows.push(['운동 방향', b.lonRate >= 0 ? '순행 (서→동)' : '<b class="retro">역행 (동→서)</b>']);
      rows.push(['지구와의 거리', `${b.distAU.toFixed(2)} AU`]);
      rows.push(['태양과 벌어진 각 (이각)', `${elong.toFixed(1)}°${!isInner(state.retro.planet) && elong > 170 ? ' (충 무렵)' : ''}`]);
      break;
    }
  }
  displayRows($('readouts'), rows);
}

const previousRows = new WeakMap<HTMLElement, string>();
function displayRows(element: HTMLElement, rows: [string, string][]) {
  const html = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
  if (previousRows.get(element) === html) return;
  element.innerHTML = html;
  previousRows.set(element, html);
}

/** 고른 천체의 좌표 카드 */
function updateCoordCard(): void {
  if ($('coord-card').hidden) return;
  const info = selectionInfo(state);
  const out = $('coord-readouts');
  $('coord-hint').hidden = !!info;
  if (!info) {
    displayRows(out, []);
    return;
  }
  const c = coordValues(info.v, state.snapshot.lstDeg, state.location.lat);
  const horizontal: [string, string][] = [
    [`${key(PAPER.arcs.az, 'thick')}방위각`, Number.isNaN(c.az) ? '정의되지 않음 (천정·천저)' : fmtAz(c.az, 1)],
    [`${key(PAPER.arcs.alt, 'double')}고도`, `${c.alt.toFixed(1).replace('-', '−')}°${c.alt < 0 ? ' (지평선 아래)' : ''}`],
  ];
  const equatorial: [string, string][] = [
    [`${key(PAPER.arcs.ra, 'thick')}적경`, fmtRA(c.ra)],
    [`${key(PAPER.arcs.dec, 'double')}적위`, fmtSigned(c.dec)],
  ];
  // 지금 그림에 그린 좌표를 먼저 적는다
  const rows: [string, string][] = [
    ['천체', `<b>${info.name}</b>`],
    ...(state.sky.coordArcs === 'radec' ? [...equatorial, ...horizontal] : [...horizontal, ...equatorial]),
  ];
  if (state.phenomenon === 'equatorial') rows.push(['시간각 (= 항성시 − 적경)', fmtHA(c.ha)]);
  displayRows(out, rows);
}

function updateViewControls(): void {
  const sky = state.sky;
  const field = `${sky.fov < 10 ? sky.fov.toFixed(1) : Math.round(sky.fov)}°`;
  const zoom = sky.frame === 'sphere' ? sky.sphereZoom.toFixed(1) + '×' : field;
  if ($('zoom-value').textContent !== zoom) $('zoom-value').textContent = zoom;
  if ($('fov-label').textContent !== field) $('fov-label').textContent = field;
  if (document.activeElement !== fov) fov.value = String(Math.log10(sky.fov));
  const [az, alt] = sky.center;
  dirs.forEach(([, x, y], i) => {
    const selected = y > 85 ? alt > 85 : alt <= 85 && Math.abs(wrap180(az - x)) < 22.5;
    const button = $('dir-buttons').children[i];
    button.classList.toggle('on', selected);
    if (button.ariaPressed !== String(selected)) button.setAttribute('aria-pressed', String(selected));
  });
}

/** 보이는 모듈의 화면만 크기를 맞춤 */
function resize(): void {
  const c = activeController();
  if (c) {
    c.resize();
    updatePanelLabel();
    return;
  }
  // [미션] 미션 중에는 우주 시점이 숨겨져 있다
  if (!missions.activeId) {
    initSpaceView();
    spaceView?.resize();
  }
  skyView.resize();
}
window.addEventListener('resize', resize);
// [색 반전]: 색 이름이 적힌 글과 범례를 고치고, 3D 재질까지 다 칠한 다음 보이는 그림을 다시 그린다. 가려진 화면은 다시 열 때 그린다
onPalette(() => {
  syncUI();
  requestAnimationFrame(resize);
});
themeButton($<HTMLButtonElement>('theme-toggle'));
for (const el of [$('workspace'), ...Object.values(moduleRoots)]) new ResizeObserver(resize).observe(el);
for (const el of [$('sky-body'), $('space-body')]) new ResizeObserver(resize).observe(el);

subscribe((reason) => {
  if (reason === 'preset') {
    question = 0;
    settingsOpen = false;
    $('panel').scrollTop = 0;
  }
  if (reason === 'preset' || reason === 'location' || reason === 'frame' || reason === 'selection' || reason === 'mission') syncUI();
});
state.clock.onChange(() => updateSnapshot(state));

// 선생님 컴퓨터의 화면은 저장해 두지 않는다 (다음 수업에 옛 화면이 열리지 않게)
if (classConfig.mode !== 'web') $('offline-file').hidden = true;
else setupAppInstall($<HTMLButtonElement>('install-app'), $<HTMLAnchorElement>('offline-file'));
$('app-version').textContent = `버전 ${__BUILD__}`;
if (ONLINE && classConfig.mode === 'web') {
  document.querySelectorAll<HTMLElement>('[data-online]').forEach((x) => (x.hidden = location.protocol === 'file:'));
  document.querySelectorAll<HTMLElement>('[data-offline]').forEach((x) => (x.hidden = true));
}

let last = performance.now();
let readoutTimer = 0;
function frame(now: number): void {
  const dts = (now - last) / 1000;
  last = now;
  // 활동 고르기가 화면을 덮고 있으면 뒤의 화면은 쉬게 한다
  if (home.isOpen) {
    requestAnimationFrame(frame);
    return;
  }
  // 시간 막대가 없는 화면에서는 시계도 멈춰 둔다 (보이지 않게 흘러가지 않도록)
  const clock = !$('timeline').hidden;
  if (clock) state.clock.tick(dts);
  // 보이는 모듈만 그림
  const c = activeController();
  const inMission = !!missions.activeId;
  if (c) c.render(dts);
  else {
    if (!inMission) {
      updateCompass();
      spaceView?.render();
    }
    skyView.render();
  }
  if (clock) timeline.render();
  readoutTimer += dts;
  if (readoutTimer > 0.15) {
    readoutTimer = 0;
    // [미션] 관측값(항성시 등)과 좌표 카드는 미션 중 갱신하지 않는다
    if (!c && !inMission) {
      updateReadouts();
      updateViewControls();
    }
  }
  requestAnimationFrame(frame);
}

// 주소 끝으로 모듈·수업을 바로 열기
//   모듈 A: #celestial 처럼 수업 이름 · 실습: #B/eyepiece, #C/expose, #D/duration 등 모듈/탭
//   [미션] #mission/coord-01 처럼 미션 id
interface Route {
  home?: boolean;
  module: ModuleId;
  tab?: string;
  mission?: string;
}
function parseRoute(h: string): Route {
  if (!h || h === HOME) return { home: true, module: 'A' };
  const mission = h.match(/^mission\/([\w-]+)$/);
  if (mission) return { module: 'A', mission: mission[1] };
  const m = h.match(/^([ABCD])(?:\/(.+))?$/);
  if (m) return { module: m[1] as ModuleId, tab: m[2] };
  return { module: 'A', tab: PHENOMENA.find((p) => p.id === h)?.id ?? 'free' };
}
function parseHash(): Route {
  try {
    return parseRoute(decodeURIComponent(location.hash.slice(1)));
  } catch {
    return { home: true, module: 'A' }; // 주소 끝이 깨졌을 때
  }
}
function updateHash(): void {
  const want = '#' + currentScreen();
  if (location.hash !== want) history.replaceState(null, '', want);
  classroom?.moved();
}
function followHash(): void {
  const r = parseHash();
  if (r.home) return openHome();
  const screen = r.mission ? `mission/${r.mission}` : r.module === 'A' ? r.tab ?? state.phenomenon : `${r.module}/${r.tab ?? controller(r.module).currentTab()}`;
  if (!allowed(screen)) {
    updateHash();
    return classroom!.refuse();
  }
  openRoute(r, 'navigation');
}
/** 활동 고르기에서 누른 활동으로 */
function goTo(screen: string): void {
  if (!allowed(screen)) return classroom!.refuse();
  openRoute(parseRoute(screen), 'navigation');
}
function openRoute(r: Route, reason: string): void {
  home.close();
  // [미션] 미션 주소면 미션을 열고, 미션 중에 다른 주소로 가면 먼저 미션을 끝내 상태를 되돌린다
  if (missions.activeId && missions.activeId !== r.mission) missions.exit(reason);
  if (r.mission) {
    if (missions.activeId !== r.mission && !missions.enter(r.mission)) history.replaceState(null, '', '#free');
    else updateHash();
    return;
  }
  if (r.module === 'A') {
    if (state.module !== 'A') setModule('A');
    if (r.tab && r.tab !== state.phenomenon) applyPreset(state, r.tab as PhenomenonId);
    else updateHash();
  } else setModule(r.module, r.tab);
}
const startRoute = parseHash();
// 모듈 A의 수업 설정이 시계·관측지 같은 공유 상태를 정함 (모듈 B·C로 시작해도 먼저 적용)
applyPreset(state, (startRoute.module === 'A' && startRoute.tab ? startRoute.tab : 'free') as PhenomenonId);
if (startRoute.module !== 'A') setModule(startRoute.module, startRoute.tab);
if (startRoute.mission) {
  if (!missions.enter(startRoute.mission)) history.replaceState(null, '', '#free');
  else if (import.meta.env.DEV) {
    // 개발용: ?demo=verify-A&m=130 으로 그 단계까지 고정 입력으로 진행 (헤드리스 스크린숏 점검)
    const q = new URLSearchParams(location.search);
    const demo = q.get('demo');
    if (demo) missions.debugJump(demo, Number(q.get('m') ?? 130));
  }
} else missions.discardSession();
window.addEventListener('hashchange', followHash);
subscribe((reason) => {
  if (reason === 'preset' && state.module === 'A') updateHash();
});
syncUI();
resize();
requestAnimationFrame(frame);
// 글꼴이 늦게 오면 그림 속 글자의 자리를 새 글자 폭으로 다시 잡는다
Promise.all(['400', '700'].map((w) => document.fonts.load(`${w} 15px "BHNB Sans"`, '별'))).then(resize, () => {});

/** 주소로 정한 활동이 없어서 활동 고르기부터 보여 줄지 */
let landing = !!startRoute.home;
classroom = setupClassroom(classConfig, {
  missions,
  local: localStore.store,
  session: sessionStore.store,
  persistent: localStore.persistent,
  app: __BUILD__,
  screen: currentScreen,
  open: (screen) => openRoute(parseRoute(screen), 'class'),
  refresh: () => {
    buildTabs();
    syncUI();
    syncLocks();
  },
  home: () => landing && openHome(true),
  front: () => openHome(true),
  forget: () => {
    landing = true;
    localStore.store.removeItem(BUILD_SAVE);
    for (const c of Object.values(controllers)) c.forget?.();
  },
});
// 미션 패널이 버튼을 풀고 난 뒤에 다시 맞춘다
missions.onChange(syncLocks);
classroom.client.onChange(() => {
  home.sync();
  // 마지막 화면의 '보냈어요'는 전송이 끝나면 바뀐다
  if (missions.stage?.kind === 'record') missionPanel.sync();
});
if (landing && classConfig.mode === 'web' && !classConfig.required && !classConfig.code) openHome(true);

/** [수업 모드] 잠긴 활동과 관계없는 모듈·미션 버튼을 끈다 */
function syncLocks(): void {
  const cls = classroom?.client.cls;
  const activity = classroom?.client.joined && cls?.locked ? cls.activity : null;
  const own = !activity ? null : activity.startsWith('mission/') ? '' : /^[BCD]/.exec(activity)?.[0] ?? 'A';
  document.querySelectorAll<HTMLButtonElement>('[data-module]').forEach((b) => {
    b.disabled = !!missions.activeId || (own !== null && b.dataset.module !== own);
    b.toggleAttribute('data-locked', own !== null && b.dataset.module !== own);
  });
  const pick = $<HTMLButtonElement>('home-button');
  pick.disabled = !!activity;
  pick.title = activity ? `지금은 ${activityLabel(activity)} 활동을 하고 있어요` : '모든 활동과 미션, 학생 등록';
}

// 개발용: 콘솔에서 상태 보기
(window as unknown as { sim: unknown }).sim = { state, get spaceView() { return spaceView; }, skyView, controllers, setModule, wrap180, missions };
