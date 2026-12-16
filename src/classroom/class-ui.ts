// 수업 모드의 학생 화면: 들어오기 창, 맨 위 수업 줄, '선생님을 봐 주세요' 화면, 활동 잠금.
// 수업 서버가 연 화면이거나 선생님이 만든 파일이면(index.html의 <meta name="bhnb-class">) 조와 이름부터 묻는다.
// 평소의 웹 주소나 앱 파일에서는 학생이 활동 고르기 화면에서 스스로 등록할 때만 수업 줄이 나온다.
import { setLabSink, LabStore } from '../education/lab-report';
import type { MissionController } from '../education/mission-controller';
import { downloadFile, exportFileName, type KeyValueStore } from '../education/record';
import { h } from '../ui/dom';
import { activityLabel, allowedScreen, isActivity } from './activities';
import { ClassClient, type ClassConfig, type JoinError } from './client';
import { GROUP_MAX, NAME_MAX, type DeviceInfo } from './protocol';
import './class.css';

export const META = 'bhnb-class';

/** 이 화면을 누가 어떻게 열었는지. 표시가 없거나 읽을 수 없으면 평소 앱('web') */
export function readConfig(doc: Document = document, search = location.search): ClassConfig {
  const web: ClassConfig = { mode: 'web', required: new URLSearchParams(search).has('student') };
  const raw = doc.querySelector<HTMLMetaElement>(`meta[name="${META}"]`)?.content;
  if (!raw) return web;
  try {
    const c = JSON.parse(raw) as { mode?: unknown; title?: unknown; activity?: unknown; locked?: unknown };
    if (c.mode === 'server') return { mode: 'server' };
    if (c.mode !== 'file') return web;
    const activity = isActivity(c.activity) ? c.activity : null;
    return { mode: 'file', title: String(c.title ?? '').slice(0, 40), activity, locked: !!c.locked && activity !== null };
  } catch {
    return web;
  }
}

export interface ClassroomHost {
  missions: MissionController;
  local: KeyValueStore;
  session: KeyValueStore;
  persistent: boolean;
  app: string;
  /** 지금 화면의 주소 (#을 뺀 것) */
  screen(): string;
  /** 활동으로 옮겨 간다. 미션 중이면 먼저 미션을 끝낸다 */
  open(screen: string): void;
  /** 잠금이 바뀌어 탭·버튼을 다시 그려야 할 때 */
  refresh(): void;
  /** 주소로 정한 활동이 없으면 활동 고르기 화면을 연다 */
  home(): void;
  /** 이 학생이 화면에 남긴 것(조립 상태 등)을 지운다 */
  forget(): void;
}

export interface Classroom {
  readonly client: ClassClient;
  /** 조와 이름으로 등록한다. 안 되면 까닭 */
  join(group: number | null, name: string): Promise<string | null>;
  saveFile(): void;
  /** 나가기 창을 연다 */
  leave(): void;
  /** 이 화면으로 가도 되는가 */
  allowed(screen: string): boolean;
  /** 못 가는 곳을 눌렀을 때 까닭을 알린다 */
  refuse(): void;
  /** 화면이 바뀌었음 */
  moved(): void;
  /** 미션 마지막 화면에 보일 전송 상태. 등록하지 않았으면 null */
  sentNote(): string | null;
}

const JOIN_ERRORS: Partial<Record<JoinError, string>> = {
  offline: '선생님 컴퓨터에 연결하지 못했어요. 와이파이를 확인하고 다시 눌러 주세요.',
  'bad-name': '이름 또는 별명을 써 주세요.',
  'name-in-use': '같은 조에 같은 이름이 이미 들어와 있어요. 조와 이름을 확인하고, 맞으면 이름 뒤에 숫자를 붙여 주세요.',
  'class-full': '더 들어올 자리가 없어요. 선생님께 알려 주세요.',
  'old-app': '화면이 예전 버전이에요. 새로 고침(F5)을 한 번 눌러 주세요.',
};

function browserName(): string {
  const ua = navigator.userAgent;
  const hit = [['웨일', /Whale\/(\d+)/], ['엣지', /Edg\/(\d+)/], ['크롬', /Chrome\/(\d+)/], ['파이어폭스', /Firefox\/(\d+)/], ['사파리', /Version\/(\d+).*Safari/]] as const;
  for (const [name, re] of hit) {
    const m = re.exec(ua);
    if (m) return `${name} ${m[1]}`;
  }
  return '알 수 없는 브라우저';
}
function hasWebgl(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return !!gl;
  } catch {
    return false;
  }
}

export function setupClassroom(config: ClassConfig, host: ClassroomHost): Classroom {
  const device: DeviceInfo = { app: host.app, browser: browserName(), width: 0, height: 0, webgl: hasWebgl(), storage: host.persistent };
  const client = new ClassClient({
    config,
    session: host.session,
    runs: host.missions.runs,
    labs: new LabStore(host.local),
    screen: host.screen,
    device: () => ({ ...device, width: innerWidth, height: innerHeight }),
    fetch: (url, init) => fetch(url, init),
    now: () => Date.now(),
  });
  const server = config.mode === 'server';
  /** 등록해야만 쓸 수 있는가 */
  const gated = config.mode !== 'web' || config.required;

  // ---------- 맨 위 수업 줄 ----------
  const title = h('b', { class: 'cls-title' });
  const who = h('span', { class: 'cls-who' });
  const link = h('span', { class: 'cls-link', role: 'status' });
  const now = h('button', { type: 'button', class: 'cls-now', title: '선생님이 연 활동으로 가기' });
  const help = h('button', { type: 'button', class: 'cls-help', 'aria-pressed': 'false' }, '도와주세요');
  const file = h('button', { type: 'button', class: 'cls-file' }, '내 기록 파일로 저장');
  const leave = h('button', { type: 'button', class: 'cls-leave' }, '나가기');
  const strip = h('div', { class: 'class-strip', id: 'class-strip', hidden: true }, title, who, link, now, file, help, leave);
  document.querySelector('.topbar')!.before(strip);
  document.body.dataset.class = config.mode;

  // ---------- 알림 ----------
  // popover라서 활동 고르기 같은 큰 창 위에도 보인다
  const toast = h('div', { class: 'cls-toast', role: 'status', popover: 'manual', hidden: true });
  document.body.append(toast);
  let toastTimer = 0;
  function say(text: string) {
    toast.textContent = text;
    toast.hidden = false;
    toast.hidePopover?.();
    toast.showPopover?.();
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toast.hidePopover?.();
      toast.hidden = true;
    }, 4500);
  }

  // ---------- 들어오기 ----------
  const groupSel = h('select', { id: 'cls-group' }, new Option('조 없음', '')) as HTMLSelectElement;
  for (let g = 1; g <= GROUP_MAX; g++) groupSel.add(new Option(`${g}조`, String(g)));
  const nameInput = h('input', { type: 'text', id: 'cls-name', maxlength: NAME_MAX, autocomplete: 'off', spellcheck: 'false' }) as HTMLInputElement;
  const enter = h('button', { type: 'submit', class: 'primary' }, '들어가기') as HTMLButtonElement;
  const problem = h('p', { class: 'cls-problem', role: 'alert' });
  const check = (ok: boolean, good: string, bad: string) => h('li', { class: ok ? 'ok' : 'bad' }, h('span', { 'aria-hidden': 'true' }, ok ? '✓' : '!'), ok ? good : bad);
  const form = h(
    'form',
    { class: 'cls-form' },
    h('p', { class: 'cls-kicker' }, '별 헤는 밤 · 가상 천문대'),
    h('h2', { id: 'cls-join-title' }, '수업에 들어가기'),
    h('div', { class: 'cls-fields' }, h('label', {}, '조', groupSel), h('label', { class: 'grow' }, '이름 또는 별명', nameInput)),
    problem,
    enter,
    h('p', { class: 'hint' }, server
      ? '선생님 화면에 이름, 지금 보는 화면, 고른 답과 쓴 글이 보여요. 기록은 선생님 컴퓨터에만 저장되고 인터넷으로 나가지 않아요.'
      : '기록은 이 컴퓨터에만 저장돼요. 수업이 끝나면 위쪽의 [내 기록 파일로 저장]을 눌러 선생님께 내세요.'),
    h('ul', { class: 'cls-checks', 'aria-label': '노트북 점검' },
      check(host.persistent, '기록을 저장할 수 있어요', '기록이 저장되지 않아요. 시크릿 창이면 닫고 보통 창으로 열어 주세요.'),
      check(device.webgl, '3차원 화면을 쓸 수 있어요', '3차원 화면이 나오지 않아요. 선생님께 알려 주세요.')),
  );
  const gate = h('dialog', { class: 'cls-gate', 'aria-labelledby': 'cls-join-title' }, form) as HTMLDialogElement;
  document.body.append(gate);
  stayOpen(gate, () => gated && !client.joined);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    void tryJoin(groupSel.value ? Number(groupSel.value) : null, nameInput.value);
  });
  const ready = () => (enter.disabled = !nameInput.value.trim());
  nameInput.addEventListener('input', ready);

  async function tryJoin(group: number | null, name: string, quiet = false): Promise<void> {
    enter.disabled = true;
    problem.textContent = '';
    const error = await client.join(group, name);
    ready();
    if (!error) return;
    if (!gate.open) gate.showModal();
    if (!quiet || error === 'offline') problem.textContent = JOIN_ERRORS[error] ?? '들어가지 못했어요. 선생님께 알려 주세요.';
    nameInput.focus();
  }
  function showGate(note = '') {
    groupSel.value = client.group ? String(client.group) : '';
    nameInput.value = client.name;
    problem.textContent = note;
    ready();
    if (!gate.open) gate.showModal();
    (nameInput.value ? enter : groupSel).focus();
  }

  // ---------- 선생님을 봐 주세요 ----------
  const pause = h('dialog', { class: 'cls-pause', 'aria-label': '잠깐 멈춤' }, h('p', { class: 'big' }, '선생님을 봐 주세요'), h('p', {}, '하던 것은 그대로 있어요.')) as HTMLDialogElement;
  document.body.append(pause);
  stayOpen(pause, () => client.paused);

  /** Esc로 닫혀도 필요하면 다시 연다 */
  function stayOpen(d: HTMLDialogElement, needed: () => boolean) {
    d.addEventListener('cancel', (e) => e.preventDefault());
    d.addEventListener('close', () => {
      if (needed()) d.showModal();
    });
  }

  // ---------- 나가기 ----------
  const erase = h('input', { type: 'checkbox' }) as HTMLInputElement;
  const eraseNote = h('span', {});
  const goOut = h('button', { type: 'button', class: 'primary' }, '나가기');
  const stay = h('button', { type: 'button' }, '계속하기');
  const bye = h('dialog', { class: 'cls-bye', 'aria-label': '수업에서 나가기' },
    h('p', {}, h('b', {}, '수업에서 나갈까요?')),
    h('p', { class: 'hint' }, '다른 학생이 이 노트북을 쓰거나 수업이 끝났을 때 눌러요. 나중에 같은 조와 이름으로 다시 들어오면 이어서 할 수 있어요.'),
    h('label', { class: 'cls-erase' }, erase, eraseNote),
    h('div', { class: 'cls-buttons' }, stay, goOut)) as HTMLDialogElement;
  document.body.append(bye);
  const askLeave = () => {
    erase.checked = false;
    syncBye();
    bye.showModal();
    stay.focus();
  };
  leave.addEventListener('click', askLeave);
  /** 창을 열어 둔 사이에 기록이 다 가면 지우기를 고를 수 있게 된다 */
  function syncBye() {
    const left = server ? client.unsent() : 0;
    erase.disabled = left > 0;
    if (left) erase.checked = false;
    eraseNote.textContent = left
      ? client.online ? '선생님께 기록을 보내는 중이에요. 잠깐 기다리면 지우기를 고를 수 있어요.' : `아직 선생님께 가지 않은 기록이 ${left}개 있어요. 먼저 파일로 저장해 주세요.`
      : server ? '이 노트북에 남은 내 기록 지우기 (선생님께 보낸 것은 그대로 있어요)' : '이 노트북에 남은 내 기록 지우기 (파일로 저장한 뒤에만 고르세요)';
  }
  stay.addEventListener('click', () => bye.close());
  goOut.addEventListener('click', async () => {
    bye.close();
    host.missions.exit('class');
    host.forget();
    if (!(await client.leave(erase.checked))) problem.textContent = '기록이 선생님께 다 가지 않아서 지우지 않고 이 노트북에 남겨 두었어요. 선생님께 알려 주세요.';
  });

  // ---------- 버튼 ----------
  help.addEventListener('click', () => client.toggleHelp());
  now.addEventListener('click', () => client.cls?.activity && go(client.cls.activity));
  const saveFile = () => {
    const name = exportFileName('수업기록', client.learner, 'json');
    say(downloadFile(name, JSON.stringify(client.studentFile(), null, 1), 'application/json') ? `저장했어요: ${name}` : '파일을 저장하지 못했어요. 선생님께 알려 주세요.');
  };
  file.addEventListener('click', saveFile);

  // ---------- 활동 ----------
  const allowed = (screen: string) => allowedScreen(client.cls?.activity ?? null, client.joined && !!client.cls?.locked, screen);
  function go(activity: string) {
    for (const d of document.querySelectorAll<HTMLDialogElement>('dialog[open]')) if (d !== gate && d !== pause) d.close();
    host.open(activity);
  }

  let wasJoined = false;
  let lockKey = '';
  function sync() {
    const cls = client.cls;
    host.missions.setLearner(client.joined ? client.learner : null);
    if (client.joined !== wasJoined) {
      wasJoined = client.joined;
      if (client.joined) {
        gate.close();
        // 정해진 활동이 없고 주소로 고른 활동도 없으면 활동 고르기부터
        if (!cls?.activity) host.home();
      } else {
        if (host.missions.activeId) host.missions.exit('class');
        if (gated) showGate(client.name ? '수업 연결이 끝났어요. 수업을 계속하려면 다시 들어와 주세요.' : '');
        else host.home();
      }
    }
    if (bye.open) syncBye();
    strip.hidden = !client.joined;
    document.body.toggleAttribute('data-class-on', client.joined);
    if (!cls || !client.joined) {
      syncPause();
      return;
    }
    title.textContent = cls.title || (config.mode === 'web' ? '학생' : '수업');
    who.textContent = client.learner;
    const unsent = server && !client.online ? client.unsent() : 0;
    link.className = `cls-link ${!server ? 'file' : client.online ? 'on' : 'off'}`;
    link.textContent = !server ? `이 컴퓨터에 저장하는 중${client.recordCount() ? ` · 기록 ${client.recordCount()}개` : ''}` : client.online ? '선생님과 연결됨' : `연결이 끊겼어요. 계속해도 돼요${unsent ? ` · 나중에 보낼 기록 ${unsent}개` : ''}`;
    file.hidden = server && client.online;
    help.hidden = !server;
    help.setAttribute('aria-pressed', String(client.help.on));
    help.textContent = client.help.on ? '선생님이 오고 있어요 · 취소' : '도와주세요';

    const key = `${cls.activity}|${cls.locked}`;
    const changed = key !== lockKey;
    lockKey = key;
    document.body.toggleAttribute('data-class-locked', cls.locked && !!cls.activity);
    const fresh = cls.openRev > client.openedRev;
    if (fresh) {
      const first = client.openedRev === 0;
      client.noteOpened(cls.openRev);
      if (cls.activity && host.screen() !== cls.activity) {
        go(cls.activity);
        if (!first) say(`선생님이 활동을 열었어요: ${activityLabel(cls.activity)}`);
      }
    } else if (cls.activity && !allowed(host.screen())) go(cls.activity);
    if (changed || fresh) host.refresh();
    syncNow();
    syncPause();
  }
  function syncNow() {
    const a = client.cls?.activity ?? null;
    now.hidden = !a || !client.joined || host.screen() === a || host.screen().startsWith(`${a}/`) || (a === 'A' && allowedScreen('A', true, host.screen()));
    if (a) now.textContent = `지금 활동: ${activityLabel(a)} →`;
  }
  function syncPause() {
    if (client.paused && !pause.open) pause.showModal();
    else if (!client.paused && pause.open) pause.close();
  }
  client.onChange(sync);
  host.missions.onChange(() => client.touch());
  setLabSink((draft) => client.putLab(draft));

  // ---------- 학생이 쓰고 있는지 ----------
  for (const type of ['pointerdown', 'keydown', 'wheel', 'input'] as const) addEventListener(type, () => client.noteInput(), { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => client.setHidden(document.visibilityState === 'hidden'));
  addEventListener('pagehide', () => {
    const body = client.farewell();
    if (!body) return;
    try {
      navigator.sendBeacon('./api/beat', new Blob([body], { type: 'application/json' }));
    } catch {
      /* 못 보내면 서버가 잠시 뒤 '끊김'으로 본다 */
    }
  });

  // 새로 고침한 탭이면 이름을 묻지 않고 이어서 들어간다
  // 서버가 없으면 곧바로 들어가지므로, 이 함수를 부른 쪽의 준비가 끝난 다음에 한다
  if (client.canResume) queueMicrotask(() => void tryJoin(client.group, client.name, true));
  else if (gated) showGate();

  return {
    client,
    async join(group, name) {
      const error = await client.join(group, name);
      return error && (JOIN_ERRORS[error] ?? '들어가지 못했어요. 선생님께 알려 주세요.');
    },
    saveFile,
    leave: askLeave,
    allowed,
    refuse: () => say(`지금은 선생님이 연 활동만 할 수 있어요: ${activityLabel(client.cls?.activity ?? null)}`),
    moved: () => {
      syncNow();
      client.touch();
    },
    sentNote: () => (!client.joined ? null : !server ? '기록이 이 컴퓨터에 저장됐어요. 맨 위의 [내 기록 파일로 저장]을 눌러 선생님께 내세요.'
      : client.online && !client.unsent() ? '✓ 선생님께 기록을 보냈어요. 다음 안내를 기다려 주세요.'
      : client.online ? '선생님께 보내는 중이에요…' : '지금은 선생님 컴퓨터와 연결이 끊겼어요. 다시 이어지면 저절로 보내요.'),
  };
}
