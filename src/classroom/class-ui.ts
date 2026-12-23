// 수업 모드의 학생 화면: 들어오기 창, 맨 위 수업 줄, '선생님을 봐 주세요' 화면, 활동 잠금.
// 수업 서버가 연 화면이거나 선생님이 만든 파일이면(index.html의 <meta name="bhnb-class">) 조와 이름부터 묻는다.
// 평소의 웹 주소나 앱 파일에서는 학생이 활동 고르기 화면에서 스스로 등록할 때만 수업 줄이 나온다.
import { setLabSink, LabStore } from '../education/lab-report';
import type { MissionController } from '../education/mission-controller';
import { downloadFile, exportFileName, type KeyValueStore } from '../education/record';
import { h } from '../ui/dom';
import { activityLabel, allowedScreen, isActivity } from './activities';
import { ClassClient, type ClassConfig, type JoinError } from './client';
import { browserLink } from './link';
import { GROUP_MAX, NAME_MAX, cleanCode, showCode, type DeviceInfo } from './protocol';
import './class.css';

export const META = 'bhnb-class';
/** 인터넷 수업을 쓸 수 있게 빌드한 앱인가 */
export const ONLINE = !!__CLASS_SERVER__;

/** 이 화면을 누가 어떻게 열었는지. 표시가 없거나 읽을 수 없으면 평소 앱('web') */
export function readConfig(doc: Document = document, search = location.search): ClassConfig {
  const query = new URLSearchParams(search);
  const code = ONLINE ? cleanCode(query.get('class')) : '';
  const web: ClassConfig = { mode: 'web', required: query.has('student'), ...(code ? { code } : {}) };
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
  /** 주소에 활동이 있어도 활동 고르기 화면을 연다 (다시 등록하게) */
  front(): void;
  /** 이 학생이 화면에 남긴 것(조립 상태 등)을 지운다 */
  forget(): void;
}

export interface Classroom {
  readonly client: ClassClient;
  /** 조와 이름(인터넷 수업이면 수업 코드까지)으로 등록한다. 안 되면 까닭 */
  join(group: number | null, name: string, code: string): Promise<string | null>;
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

const CODE_HINT = '수업 코드는 숫자 여덟 자리예요. 선생님 화면을 보고 다시 써 주세요.';
const JOIN_ERRORS: Partial<Record<JoinError, string>> = {
  offline: '선생님 컴퓨터에 연결하지 못했어요. 와이파이를 확인하고 다시 눌러 주세요.',
  'no-class': '그 코드의 수업이 없어요. 숫자를 다시 확인해 주세요. 수업이 끝났을 수도 있어요.',
  'entry-closed': '지금은 새로 들어올 수 없어요. 선생님께 알려 주세요.',
  'bad-name': '이름 또는 별명을 써 주세요.',
  'name-in-use': '같은 조에 같은 이름이 이미 들어와 있어요. 조와 이름을 확인하고, 맞으면 이름 뒤에 숫자를 붙여 주세요.',
  'class-full': '더 들어올 자리가 없어요. 선생님께 알려 주세요.',
  'old-app': '화면이 예전 버전이에요. 새로 고침(F5)을 눌러 주세요.',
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

/** 등록하기 전에 기록이 어디로 가는지 알린다 (첫 화면과 들어오기 창이 함께 쓴다) */
export const privacyNote = (where: 'local' | 'online' | 'alone'): string => ({
  local: '선생님 화면에 이름, 지금 보는 화면, 고른 답이 보여요. 기록은 선생님 컴퓨터와 이 노트북에만 저장되고 인터넷으로 나가지 않아요.',
  online: '이름, 지금 보는 화면, 고른 답이 인터넷의 수업 서버를 거쳐 선생님과 조교 화면에 보여요. 실명 대신 별명을 써도 돼요.',
  alone: '기록은 이 컴퓨터에만 저장돼요. 수업이 끝나면 위쪽의 [내 기록 파일로 저장]을 눌러 선생님께 내세요.',
})[where];
const showCodeIf = (code: string) => (code ? showCode(code) : '');

export function setupClassroom(config: ClassConfig, host: ClassroomHost): Classroom {
  const device: DeviceInfo = { app: host.app, browser: browserName(), width: 0, height: 0, webgl: hasWebgl(), storage: host.persistent };
  const client = new ClassClient({
    config,
    session: host.session,
    local: host.local,
    runs: host.missions.runs,
    labs: new LabStore(host.local),
    screen: host.screen,
    device: () => ({ ...device, width: innerWidth, height: innerHeight }),
    fetch: (url, init) => fetch(url, init),
    ...(ONLINE && config.mode === 'web' ? { link: (code: string, push: () => void) => browserLink(__CLASS_SERVER__, code, push) } : {}),
    now: () => Date.now(),
  });
  /** 교실 안의 수업 서버가 연 화면인가 */
  const local = config.mode === 'server';
  const asksCode = ONLINE && config.mode === 'web';
  /** 등록해야만 쓸 수 있는가. 수업 링크로 열었으면 그 수업이 끝날 때까지 */
  const gated = () => config.mode !== 'web' || config.required || !!config.code;

  // ---------- 맨 위 수업 줄 ----------
  const title = h('b', { class: 'cls-title' });
  const who = h('span', { class: 'cls-who' });
  const link = h('span', { class: 'cls-link', role: 'status' });
  const now = h('button', { type: 'button', class: 'cls-now', title: '선생님이 연 활동으로 가기' });
  const help = h('button', { type: 'button', class: 'cls-help', 'aria-pressed': 'false' }, '도와주세요');
  const helpNote = h('span', { class: 'cls-help-note', role: 'status', hidden: true });
  const file = h('button', { type: 'button', class: 'cls-file' }, '내 기록 파일로 저장');
  const leave = h('button', { type: 'button', class: 'cls-leave' }, '나가기');
  const strip = h('div', { class: 'class-strip', id: 'class-strip', hidden: true }, title, who, link, now, file, helpNote, help, leave);
  document.querySelector('.topbar')!.before(strip);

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
  const codeInput = h('input', { type: 'text', id: 'cls-code', inputmode: 'numeric', maxlength: 12, autocomplete: 'off', placeholder: '예: 4827 1936' }) as HTMLInputElement;
  const enter = h('button', { type: 'submit', class: 'primary' }, '들어가기') as HTMLButtonElement;
  const privacy = h('p', { class: 'hint' });
  const problem = h('p', { class: 'cls-problem', role: 'alert' });
  const check = (ok: boolean, good: string, bad: string) => h('li', { class: ok ? 'ok' : 'bad' }, h('span', { 'aria-hidden': 'true' }, ok ? '✓' : '!'), ok ? good : bad);
  const form = h(
    'form',
    { class: 'cls-form' },
    h('p', { class: 'cls-kicker' }, '별 헤는 밤 · 가상 천문대'),
    h('h2', { id: 'cls-join-title' }, '수업에 들어가기'),
    asksCode && h('label', { class: 'cls-code' }, '수업 코드', codeInput, h('small', {}, '선생님이 알려 준 숫자 여덟 자리예요. 없으면 비워 두세요.')),
    h('div', { class: 'cls-fields' }, h('label', {}, '조', groupSel), h('label', { class: 'grow' }, '이름 또는 별명', nameInput)),
    problem,
    enter,
    privacy,
    h('ul', { class: 'cls-checks', 'aria-label': '노트북 점검' },
      check(host.persistent, '기록을 저장할 수 있어요', '기록이 저장되지 않아요. 시크릿 창이면 닫고 보통 창으로 열어 주세요.'),
      check(device.webgl, '3차원 화면을 쓸 수 있어요', '3차원 화면이 나오지 않아요. 선생님께 알려 주세요.')),
  );
  const gate = h('dialog', { class: 'cls-gate', 'aria-labelledby': 'cls-join-title' }, form) as HTMLDialogElement;
  document.body.append(gate);
  stayOpen(gate, () => gated() && !client.joined);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    void tryJoin(groupSel.value ? Number(groupSel.value) : null, nameInput.value, codeInput.value);
  });
  const ready = () => {
    enter.disabled = !nameInput.value.trim();
    privacy.textContent = privacyNote(local ? 'local' : codeInput.value.trim() ? 'online' : 'alone');
  };
  for (const el of [nameInput, codeInput]) el.addEventListener('input', () => {
    problem.textContent = '';
    ready();
  });

  /** 수업 코드를 다듬어 등록한다. 안 되면 까닭 */
  async function register(group: number | null, name: string, typed: string): Promise<{ error: JoinError | 'bad-code'; text: string } | null> {
    const code = cleanCode(typed);
    if (typed.trim() && !code) return { error: 'bad-code', text: CODE_HINT };
    const error = await client.join(group, name, code);
    if (!error) return null;
    const text = error === 'offline' && code ? '수업 서버에 연결하지 못했어요. 인터넷이 되는지 확인하고 다시 눌러 주세요.' : JOIN_ERRORS[error] ?? '들어가지 못했어요. 선생님께 알려 주세요.';
    return { error, text };
  }

  async function tryJoin(group: number | null, name: string, code: string, quiet = false): Promise<void> {
    enter.disabled = true;
    problem.textContent = '';
    const failed = await register(group, name, code);
    ready();
    // 새로 고쳤더니 수업이 끝나 있었으면 sync()가 이미 알리고 첫 화면으로 보냈다
    if (!failed || (quiet && client.ended)) return;
    if (!gated() && quiet) {
      // 새로 고쳤더니 수업이 끝났거나 인터넷이 끊겨 있었다: 들어오기 창으로 막지 않고, 쓰던 이름이 채워진 첫 화면으로 보낸다
      host.front();
      return say(failed.text);
    }
    if (!gate.open) showGate();
    if (!quiet || failed.error === 'offline') problem.textContent = failed.text;
    (['bad-code', 'no-class'].includes(failed.error) ? codeInput : nameInput).focus();
  }
  function showGate(note = '') {
    groupSel.value = client.group ? String(client.group) : '';
    nameInput.value = client.name;
    codeInput.value = showCodeIf(client.code || (config.mode === 'web' && config.code) || '');
    problem.textContent = note;
    ready();
    if (!gate.open) gate.showModal();
    (nameInput.value ? enter : asksCode && !codeInput.value ? codeInput : groupSel).focus();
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
    const server = client.serverMode;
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
    if (await client.leave(erase.checked)) return;
    const kept = '기록이 선생님께 다 가지 않아서 지우지 않고 이 노트북에 남겨 두었어요. 선생님께 알려 주세요.';
    if (gate.open) problem.textContent = kept;
    else say(kept);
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
  /** 수업이 끝났다고 이미 알렸는가 */
  let told = false;
  let lockKey = '';
  /** 이 페이지를 연 뒤 처음 들어온 학생과 수업 */
  let seat = '';
  /** 다른 학생이나 다른 수업으로 들어왔으면 페이지를 새로 연다: 앞 학생이 하던 실습과 쓴 글이 화면에 남지 않게 */
  function newSeat(): boolean {
    const now = client.joined ? `${client.learner}|${client.cls?.classId}` : seat;
    const moved = !!seat && now !== seat;
    seat = now;
    return moved;
  }
  /** 주소의 ?class=를 지금 수업에 맞춘다. 끝난 수업이나 다른 수업의 코드가 남으면 새로 고칠 때 그리로 끌려간다 */
  function syncAddress() {
    if (config.mode !== 'web' || !config.code) return;
    if (client.code) config.code = client.code;
    else delete config.code;
    try {
      const url = new URL(location.href);
      if (client.code) url.searchParams.set('class', client.code);
      else url.searchParams.delete('class');
      history.replaceState(null, '', url);
    } catch {
      /* 파일로 연 앱에서는 주소를 바꾸지 못할 수 있다 */
    }
  }
  let reopening = false;
  function sync() {
    if (reopening) return;
    const cls = client.cls;
    if (client.joined !== wasJoined && client.joined) syncAddress();
    if (newSeat()) {
      reopening = true;
      setLabSink(null);
      location.reload();
      return;
    }
    // 화면이 꺼진 사이에 새 수업이 열렸으면 앞 수업의 미션이 다시 열려 있을 수 있다. 거기에 쓰면 새 수업에 가지 않는다
    const open = client.joined ? host.missions.run : null;
    if (open && client.foreign(open.runId)) host.missions.exit('class');
    host.missions.setLearner(client.joined ? client.learner : null);
    if (client.joined !== wasJoined) {
      wasJoined = client.joined;
      if (client.joined) {
        gate.close();
        // 정해진 활동이 없고 주소로 고른 활동도 없으면 활동 고르기부터
        if (!cls?.activity) host.home();
      } else {
        if (host.missions.activeId) host.missions.exit('class');
        // 잠긴 활동에서 나왔으면 꺼 두었던 단추와 탭을 되돌린다
        lockKey = '';
        document.body.removeAttribute('data-class-locked');
        host.refresh();
        if (!client.ended) {
          const note = client.name ? '수업 연결이 끝났어요. 수업을 계속하려면 다시 들어와 주세요.' : '';
          if (gated()) showGate(note);
          else if (note) {
            host.front();
            say(note);
          } else host.home();
        }
      }
    }
    if (client.ended && !told) {
      // 끝난 수업의 링크로는 더 할 일이 없다: 들어오기 창으로 막지 않고 첫 화면으로
      told = true;
      syncAddress();
      // 새로 고쳤더니 끝나 있었던 경우에는 앞 학생의 미션이 열려 있을 수 있다
      if (host.missions.activeId) host.missions.exit('class');
      host.forget();
      const note = '수업이 끝났어요. 기록은 이 노트북에도 남아 있어요.';
      if (gated()) showGate(note);
      else {
        gate.close();
        host.front();
        say(note);
      }
    }
    if (!client.ended) told = false;
    const server = client.serverMode;
    if (bye.open) syncBye();
    document.body.dataset.class = server ? 'server' : config.mode;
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
    help.textContent = client.help.on ? '요청 취소' : '도와주세요';
    helpNote.hidden = !server || !client.help.on;
    // 누가 가는지는 인터넷 수업에서만 안다. 모르면 오고 있다고 하지 않는다
    helpNote.textContent = !client.online ? '다시 연결되면 도움을 요청해요' : client.helpBy ? `${client.helpBy} 선생님이 가고 있어요` : '도움을 요청했어요';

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
    if (a) now.textContent = `지금 활동: ${activityLabel(a)}`;
  }
  function syncPause() {
    if (client.paused && !pause.open) pause.showModal();
    else if (!client.paused && pause.open) pause.close();
  }
  client.onChange(sync);
  host.missions.onChange(() => client.touch());
  host.missions.foreign = (id) => client.foreign(id);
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
  document.body.dataset.class = config.mode;
  // 링크의 수업과 이 탭에 남은 등록이 다르면 링크를 따른다 (앞 시간 학생의 탭을 그대로 쓰는 경우)
  if (config.mode === 'web' && config.code && config.code !== client.code && client.name) {
    if (host.missions.activeId) host.missions.exit('class');
    client.drop();
  }
  if (client.canResume) queueMicrotask(() => void tryJoin(client.group, client.name, client.code, true));
  else if (gated()) showGate();

  return {
    client,
    join: async (group, name, code) => (await register(group, name, code))?.text ?? null,
    saveFile,
    leave: askLeave,
    allowed,
    refuse: () => say(`지금은 선생님이 연 활동만 할 수 있어요: ${activityLabel(client.cls?.activity ?? null)}`),
    moved: () => {
      syncNow();
      client.touch();
    },
    sentNote: () => (!client.joined ? null : !client.serverMode ? '기록이 이 컴퓨터에 저장됐어요. 맨 위의 [내 기록 파일로 저장]을 눌러 선생님께 내세요.'
      : client.online && !client.unsent() ? '선생님께 기록을 보냈어요. 다음 안내를 기다려 주세요.'
      : client.online ? '선생님께 보내는 중이에요…' : `지금은 ${client.code ? '수업 서버' : '선생님 컴퓨터'}와 연결이 끊겼어요. 다시 이어지면 저절로 보내요.`),
  };
}
