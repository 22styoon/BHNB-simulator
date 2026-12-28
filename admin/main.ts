// 관리자 페이지: 2초마다 수업 서버의 상태를 받아 그린다. 인터넷 수업이면 서버가 알려 줄 때도 바로 받는다.
// 바뀐 부분만 다시 그려서 누르던 단추, 열어 둔 풀이, 스크롤이 그대로 있게 한다.
import { ACTIVITY_GROUPS, activityLabel, allowedScreen } from '../src/classroom/activities';
import { ROLE_KO, learnerLabel, presence, readInvite, showCode, showKey, type Invite, type OnlineInfo, type TeacherNotes } from '../src/classroom/protocol';
import { SIDE_KO, meridianReading } from '../src/education/geometry';
import type { LabRecord } from '../src/education/lab-report';
import { tryText } from '../src/education/evaluator';
import type { Choice, MissionRun, TaskStage } from '../src/education/mission-types';
import { findMission } from '../src/education/missions';
import { downloadFile, recordFiller, runsToCsv } from '../src/education/record';
import { h, type Child } from '../src/ui/dom';
import { ApiFailure, Mirror, ONLINE, notes as fetchNotes, post, realtime, signIn, signOut, signedIn, studentFile, whenPushed } from './api';
import { rememberClass, setupGate } from './gate';
import { currentRun, duration, groupRows, labsToCsv, merge, missionsInUse, notOnRoster, rowView, stageText, summarize, type Bar, type Flag, type RowView, type Student } from './model';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const POLL_MS = 2000;
/** 실시간 연결이 막힌 망에서는 천천히 묻는다 (서버의 하루 한도를 아낀다) */
const SLOW_POLL_MS = 8000;

const mirror = new Mirror();
let teacherNotes: TeacherNotes = {};
let students: Student[] = [];
let tab: 'students' | 'summary' | 'records' = 'students';
let selected: string | null = null;
let shownRun: string | null = null;
let filter: Flag | 'on' | 'all' = 'all';
/** 조교가 자기 조만 볼 때. 새로 고쳐도 그대로 */
let onlyGroup = sessionStorage.getItem('bhnb.admin.group') ?? '';
let hideNames = sessionStorage.getItem('bhnb.admin.hide') === '1';
let openBar = '';
let offline = false;

const now = () => mirror.state?.now ?? Date.now();

// ---------- 이름 ----------

/** 이름을 가리면 조와 들어온 차례로 부른다 */
let aliases = new Map<string, string>();
function refreshAliases() {
  aliases = new Map();
  const n = new Map<number | null, number>();
  for (const s of [...students].sort((a, b) => a.joinedAt - b.joinedAt)) {
    const i = (n.get(s.group) ?? 0) + 1;
    n.set(s.group, i);
    aliases.set(s.id, `학생 ${i}`);
  }
}
const shortName = (id: string, name: string) => (hideNames ? aliases.get(id) ?? '학생' : name);
const fullName = (s: Student) => learnerLabel(s.group, shortName(s.id, s.name));

// ---------- 다시 그리기 ----------

const drawn = new WeakMap<HTMLElement, string>();
/** 내용이 달라졌을 때만 다시 그린다. 초점, 스크롤, 펼친 풀이는 되돌린다 */
function redraw(el: HTMLElement, key: unknown, build: () => Child[]) {
  const k = JSON.stringify(key);
  if (drawn.get(el) === k) return;
  drawn.set(el, k);
  const focus = el.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.key : undefined;
  const opened = [...el.querySelectorAll<HTMLElement>('details[open]')].map((d) => d.dataset.key);
  const top = el.scrollTop;
  el.replaceChildren(...build().filter((c): c is Node | string => !!c));
  for (const d of el.querySelectorAll<HTMLDetailsElement>('details')) if (opened.includes(d.dataset.key)) d.open = true;
  el.scrollTop = top;
  if (focus) el.querySelector<HTMLElement>(`[data-key="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
}
const btn = (label: Child, onClick: () => void, attrs: Record<string, string | boolean | undefined> = {}) => {
  const b = h('button', { type: 'button', ...attrs }, label);
  b.addEventListener('click', onClick);
  return b;
};

// ---------- 확인 창 ----------

/** ok가 없으면 알리기만 한다 */
function ask(lines: string[], ok = '', danger = false): Promise<boolean> {
  return new Promise((resolve) => {
    const d = h('dialog', {}, ...lines.map((t, i) => h('p', {}, i ? t : h('b', {}, t)))) as HTMLDialogElement;
    const no = btn(ok ? '취소' : '확인', () => d.close());
    d.append(h('div', { class: 'acts' }, no, ok && btn(ok, () => {
      resolve(true);
      d.close();
    }, { class: danger ? 'now' : 'primary' })));
    d.addEventListener('close', () => {
      resolve(false);
      d.remove();
    });
    document.body.append(d);
    d.showModal();
    no.focus();
  });
}

/** 학생이 여는 앱의 주소 (이 페이지의 한 칸 위) */
const studentUrl = () => new URL('../', location.href.split(/[?#]/)[0]).href;
const inviteUrl = (key: string) => `${location.href.split(/[?#]/)[0]}#c=${mirror.state!.online!.code}&k=${key}`;
const studentLink = () => `${studentUrl()}?class=${mirror.state!.online!.code}`;

/** 눌러서 복사하는 단추. 복사했다고 잠깐 알린다 */
function copyBtn(label: string, text: () => string, attrs: Record<string, string> = {}) {
  const b = btn(label, async () => {
    const ok = await navigator.clipboard.writeText(text()).then(() => true, () => false);
    if (!ok) return void ask(['아래 주소를 복사하세요.', text()]);
    b.textContent = '복사했습니다';
    setTimeout(() => (b.textContent = label), 1600);
  }, attrs);
  return b;
}

function showBoard() {
  const list = mirror.state?.addresses ?? [];
  const o = mirror.state?.online;
  const d = o ? h('dialog', { class: 'board', 'aria-label': '학생이 쓸 수업 코드' },
    h('p', {}, '인터넷이 되는 곳에서 이 주소를 여세요'),
    h('p', { class: 'site' }, studentUrl().replace(/^https?:\/\//, '').replace(/\/$/, '')),
    h('p', {}, '수업 코드'),
    h('p', { class: 'big' }, showCode(o.code)),
    h('p', {}, '수업 코드와 조, 이름이나 별명을 쓴 뒤 [수업에 들어가기]를 누르세요')) as HTMLDialogElement
    : h('dialog', { class: 'board', 'aria-label': '학생이 칠 주소' },
    h('p', {}, '크롬이나 엣지를 열고 주소창에 그대로 치세요'),
    h('p', { class: 'big long' }, list[0] ?? '연결된 네트워크가 없습니다'),
    list.length > 1 && h('p', { class: 'other' }, `열리지 않으면: ${list.slice(1).join(', ')}`),
    h('p', {}, '조를 고르고 이름이나 별명을 쓴 뒤 [들어가기]를 누르세요')) as HTMLDialogElement;
  d.append(h('div', { class: 'acts' }, o && copyBtn('학생용 링크 복사', studentLink), btn('닫기', () => d.close())));
  d.addEventListener('close', () => d.remove());
  document.body.append(d);
  d.showModal();
}

// ---------- 위쪽 ----------

const activity = $<HTMLSelectElement>('activity');
activity.add(new Option(activityLabel(null), ''));
for (const g of ACTIVITY_GROUPS) {
  const group = h('optgroup', { label: g.label });
  for (const a of g.items) group.append(new Option(a.label, a.id));
  activity.append(group);
}
const lock = $<HTMLInputElement>('lock');
const openBtn = $<HTMLButtonElement>('open');
const syncOpen = () => {
  lock.disabled = !activity.value;
  openBtn.textContent = activity.value ? '모두에게 열기' : '자유롭게 풀기';
};
activity.addEventListener('change', syncOpen);
openBtn.addEventListener('click', () => void act(() => post('class', { activity: activity.value || null, locked: lock.checked })));
$('pause').addEventListener('click', () => void act(() => post('class', { paused: !mirror.state?.cls.paused })));
$('address').addEventListener('click', showBoard);
const title = $<HTMLInputElement>('class-title');
title.addEventListener('change', () => void act(() => post('class', { title: title.value })));
const hide = $<HTMLInputElement>('hide-names');
hide.checked = hideNames;
hide.addEventListener('change', () => {
  hideNames = hide.checked;
  sessionStorage.setItem('bhnb.admin.hide', hideNames ? '1' : '0');
  render();
});
document.querySelectorAll<HTMLButtonElement>('nav [data-tab]').forEach((b) => b.addEventListener('click', () => {
  tab = b.dataset.tab as typeof tab;
  render();
}));

function renderTop() {
  const st = mirror.state!;
  const { cls } = st;
  if (document.activeElement !== title) title.value = cls.title;
  const o = st.online;
  if (o) {
    redraw($('address'), o.code, () => [h('small', {}, '수업 코드'), h('b', { class: 'code' }, showCode(o.code))]);
    $('staff').hidden = $('to-lesson').hidden = false;
    const here = people(o).filter((s) => s.here);
    redraw($('staff'), [o.me, here.map((s) => [s.role, s.name])], () => [`${ROLE_KO[o.me.role]} ${o.me.name}`, here.length > 1 && h('small', {}, ` · 함께 ${here.length - 1}명`)]);
    $('staff').title = here.map((s) => `${ROLE_KO[s.role]} ${s.name}`).join(', ');
  } else redraw($('address'), st.addresses, () => (st.addresses.length ? [h('small', {}, '학생 주소'), h('b', { class: 'code long' }, st.addresses[0])] : [h('b', {}, '네트워크에 연결되지 않았습니다')]));
  // 다른 창을 보고 있어도 브라우저 탭에서 도움 요청이 보이게
  const asking = students.filter((s) => s.help && presence(s, now()) !== 'left').length;
  document.title = `${asking ? `(도움 요청 ${asking}) ` : ''}수업 관리 · 별 헤는 밤`;
  const here = cls.activity ? students.filter((s) => ['on', 'away'].includes(presence(s, now())) && allowedScreen(cls.activity, true, s.screen)).length : 0;
  const lastAct = o?.log.at(-1);
  redraw($('now-open'), [cls.activity, cls.locked, here, cls.closed, lastAct], () => [
    ...(cls.activity ? ['지금 활동: ', h('b', {}, activityLabel(cls.activity)), ` · ${cls.locked ? '잠금' : '잠그지 않음'} · ${here}명이 이 화면에 있음`] : ['지금은 학생이 자유롭게 둘러봅니다.']),
    cls.closed && h('b', {}, ' · 새 학생을 받지 않는 중'),
    lastAct && h('small', { class: 'last' }, `${hourMinute(lastAct.at)} ${lastAct.by}: ${lastAct.text}`)]);
  const pause = $('pause');
  pause.setAttribute('aria-pressed', String(cls.paused));
  pause.textContent = cls.paused ? '멈춤 풀기' : '학생 화면 멈추기';
  const banner = $('banner');
  const [head, text] = offline && ONLINE ? ['수업 서버와 연결이 끊겼습니다.', '이 컴퓨터의 인터넷을 확인하세요. 다시 이어지면 저절로 돌아옵니다. 학생 기록은 각자 노트북에도 남아 있습니다.']
    : offline ? ['수업 서버와 연결이 끊겼습니다.', '검은 창(수업 서버)이 켜져 있는지 확인하세요. 학생 기록은 각자 노트북에 남아 있습니다.']
    : st.problem && ONLINE ? ['수업 서버가 기록을 저장하지 못하고 있습니다.', `수업은 계속해도 됩니다. 마치기 전에 [기록과 설정 → 전체 저장]으로 이 컴퓨터에 꼭 저장하세요. (${st.problem})`]
    : st.problem ? ['기록을 파일로 저장하지 못했습니다.', `디스크 공간과 폴더 권한을 확인하세요. (${st.problem})`]
    : cls.paused ? ['학생 화면을 멈췄습니다.', "학생 화면에 '선생님을 봐 주세요'가 떠 있습니다."] : ['', ''];
  banner.hidden = !head;
  // role=alert는 다시 쓸 때마다 읽으므로 달라졌을 때만 쓴다
  redraw(banner, head + text, () => [h('b', {}, head), text]);
  document.querySelectorAll<HTMLButtonElement>('nav [data-tab]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === tab)));
}

const hourMinute = (at: number) => new Date(at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
/** 관리자 페이지를 열어 두고 있는가 (가려진 탭은 1분에 한 번만 소식을 보낸다) */
const staffHere = (s: { lastSeen: number }) => now() - s.lastSeen < 90_000;
/** 함께 관리하는 사람. 같은 이름으로 여러 기기에서 들어와 있으면 한 줄로 묶는다 */
function people(o: OnlineInfo) {
  const byName = new Map<string, OnlineInfo['staff'][number] & { here: boolean; devices: number }>();
  for (const s of o.staff) {
    const key = `${s.role}|${s.name}`;
    const old = byName.get(key);
    const id = s.id === o.me.id || !old ? s.id : old.id;
    byName.set(key, { ...s, id, devices: (old?.devices ?? 0) + 1, joinedAt: Math.min(s.joinedAt, old?.joinedAt ?? s.joinedAt), lastSeen: Math.max(s.lastSeen, old?.lastSeen ?? 0), here: staffHere(s) || !!old?.here });
  }
  return [...byName.values()].sort((a, b) => Number(b.here) - Number(a.here) || a.joinedAt - b.joinedAt);
}

// ---------- 학생 ----------

const FLAGS: [Flag, string][] = [['help', '도움 요청'], ['idle', '조작 없음'], ['away', '다른 창'], ['lost', '연결 끊김']];
const matches = (r: RowView) => filter === 'all' || (filter === 'on' ? r.presence === 'on' || r.presence === 'away' : r.flag === filter);

function renderStudents() {
  const st = mirror.state!;
  const groups = groupRows(students, st.roster, now());
  const rows = groups.flatMap((g) => g.rows);
  const on = rows.filter((r) => r.presence === 'on' || r.presence === 'away').length;
  const counts = FLAGS.map(([f]) => rows.filter((r) => r.flag === f).length);
  const names = groups.map((g) => g.group);
  redraw($('filters'), [rows.length, on, counts, filter, onlyGroup, names], () => {
    const count = (id: typeof filter, label: string, n: number) => {
      const b = btn(`${label} `, () => {
        filter = filter === id ? 'all' : id;
        render();
      }, { 'data-key': `f-${id}`, 'aria-pressed': String(filter === id), class: n ? `some${id === 'help' || id === 'lost' ? ' now' : ''}` : '' });
      b.append(h('b', {}, String(n)));
      return b;
    };
    const pick = h('select', { 'aria-label': '조 고르기', 'data-key': 'group' }, new Option('모든 조', '')) as HTMLSelectElement;
    for (const g of names) pick.add(new Option(g ? `${g}조` : '조 없음', String(g ?? 0)));
    pick.value = onlyGroup;
    pick.addEventListener('change', () => {
      onlyGroup = pick.value;
      sessionStorage.setItem('bhnb.admin.group', onlyGroup);
      render();
    });
    return [h('div', { class: 'counts' }, count('all', '전체', rows.length), count('on', '접속', on), ...FLAGS.map(([f, label], i) => count(f, label, counts[i]))), pick];
  });

  const odd = notOnRoster(students, st.roster);
  const shown = groups.filter((g) => !onlyGroup || String(g.group ?? 0) === onlyGroup).map((g) => ({ ...g, all: g.rows.length, rows: g.rows.filter(matches) })).filter((g) => g.rows.length);
  redraw($('groups'), [shown, Object.keys(teacherNotes), selected, hideNames, rows.length ? 0 : st.addresses, [...odd], [...aliases]], () => {
    if (!rows.length) return [emptyGuide(st.addresses)];
    if (!shown.length) return [h('p', { class: 'hint' }, '해당하는 학생이 없습니다.')];
    return shown.map((g) => h('div', { class: 'group' },
      h('h3', {}, g.group ? `${g.group}조` : '조 없음', h('small', {}, `${g.all}명`)),
      ...g.rows.map((r) => row(r, odd.has(r.id)))));
  });
  renderDetail();
}

/** 근거 선택 유형의 뜻. 풀이를 아직 못 받았으면 기호만 */
const codeText = (r: RowView) => Object.values(teacherNotes).map((n) => n.codes[r.code]?.label).find(Boolean) ?? r.code;
function row(r: RowView, odd: boolean): HTMLElement {
  const parts = [
    h('span', { class: 'name' }, r.id ? shortName(r.id, r.name) : hideNames ? '학생' : r.name, odd && h('em', {}, '명단에 없음')),
    h('span', { class: `state${r.flag ? ` flag ${r.flag}` : ''}` }, r.flagText || (r.done ? '완료' : '')),
    r.where && h('span', { class: 'where' }, r.where),
    r.progress && h('span', { class: 'steps', 'aria-hidden': 'true' }, ...Array.from({ length: r.progress.total }, (_, i) => h('i', { class: i < r.progress!.at ? 'done' : i === r.progress!.at ? 'now' : '' }))),
    r.note && h('span', { class: 'note', title: codeText(r) }, r.note, r.code && ` · ${codeText(r)}`),
  ];
  if (!r.id) return h('div', { class: 'row absent' }, ...parts);
  return btnRow(r, parts);
}
/** 자세히를 열고 닫으면 단 수가 바뀌어 줄이 다른 곳으로 간다: 누른 학생을 눈앞에 둔다 */
function showRow(id: string): void {
  const el = $('groups').querySelector<HTMLElement>(`[data-key="${CSS.escape(`s-${id}`)}"]`);
  el?.focus({ preventScroll: true });
  el?.scrollIntoView({ block: 'nearest' });
}
function btnRow(r: RowView, parts: Child[]): HTMLElement {
  const b = h('button', { type: 'button', class: `row ${r.presence}${r.flag === 'help' && !r.helpBy ? ' asking' : ''}`, 'data-key': `s-${r.id}`, 'aria-pressed': String(selected === r.id) }, ...parts);
  b.addEventListener('click', () => {
    selected = selected === r.id ? null : r.id;
    shownRun = null;
    render();
    showRow(r.id);
  });
  return b;
}

function emptyGuide(addresses: string[]): HTMLElement {
  const o = mirror.state!.online;
  if (o) {
    return h('div', { class: 'empty' },
      h('h2', {}, '아직 들어온 학생이 없습니다'),
      h('ol', {},
        h('li', {}, '학생이 인터넷이 되는 곳에서 이 주소를 엽니다: ', h('code', { class: 'long' }, studentUrl())),
        h('li', {}, '조, 이름이나 별명, 수업 코드를 쓰면 여기에 나타납니다. 수업 코드: ', h('code', {}, showCode(o.code))),
        h('li', {}, '링크로 보내면 수업 코드가 미리 채워집니다.')),
      h('div', { class: 'acts' }, btn('수업 코드 크게 보이기', showBoard, { 'data-key': 'board' }), copyBtn('학생용 링크 복사', studentLink, { 'data-key': 'copy' }),
        o.assistantKey && copyBtn('조교용 링크 복사', () => inviteUrl(o.assistantKey!), { 'data-key': 'copy-ta' })),
      h('p', { class: 'hint' }, '위쪽의 수업 코드를 눌러도 크게 보입니다. 조교용 링크는 조교에게만 보내세요.'));
  }
  return h('div', { class: 'empty' },
    h('h2', {}, '아직 들어온 학생이 없습니다'),
    h('ol', {},
      h('li', {}, '학생 노트북을 이 컴퓨터와 같은 와이파이(공유기)에 연결합니다.'),
      h('li', {}, '크롬이나 엣지 주소창에 이 주소를 칩니다: ', h('code', {}, addresses[0] ?? '(네트워크에 먼저 연결하세요)')),
      h('li', {}, '조를 고르고 이름이나 별명을 쓰면 여기에 나타납니다.')),
    h('p', { class: 'hint' }, '주소가 열리지 않으면 이 컴퓨터의 방화벽이나 와이파이가 기기끼리의 연결을 막고 있을 수 있습니다. 수업 안내의 "연결이 안 될 때"를 보세요.'));
}

// ---------- 학생 자세히 ----------

function renderDetail() {
  const el = $('detail');
  const s = students.find((x) => x.id === selected);
  el.hidden = !s;
  if (!s) {
    selected = null;
    return;
  }
  const r = rowView(s, now());
  const runs = [...s.runs].sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1));
  const run = runs.find((x) => x.runId === shownRun) ?? currentRun(s) ?? runs[0];
  const stay = s.source === 'live' && r.presence !== 'left' ? duration(now() - s.stageSince) : '';
  const labs = [...s.labs].sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1));
  const me = mirror.state!.online?.me;
  redraw(el, [s.id, r, stay, run, runs.length, labs, hideNames, s.device, mirror.state!.app, me], () => [
    h('div', { class: 'top' }, h('h2', {}, fullName(s)), btn('닫기', () => {
      selected = null;
      render();
      showRow(s.id);
    }, { class: 'plain', 'data-key': 'close' })),
    h('p', { class: 'where' }, r.where || '아직 화면 정보가 없습니다', stay && h('span', { class: 'hint' }, ` · 이 화면에서 ${stay}`)),
    r.flagText && h('p', { class: `flag ${r.flag ?? ''}` }, r.flagText),
    h('div', { class: 'acts' },
      s.help && me && (s.helpBy === me.name
        ? btn('맡기 취소', () => void act(() => post('student', { id: s.id, action: 'not-going' })), { 'data-key': 'going' })
        : btn(s.helpBy ? '대신 맡기' : '내가 맡기', () => void act(() => post('student', { id: s.id, action: 'going' })), { class: s.helpBy ? '' : 'now', 'data-key': 'going' })),
      s.help && btn('도움 완료', () => void act(() => post('student', { id: s.id, action: 'helped' })), { class: me && !s.helpBy ? '' : 'now', 'data-key': 'helped' }),
      me?.role !== 'assistant' && btn('내보내고 기록 지우기', async () => {
        if (await ask([`${fullName(s)} 학생을 내보내고 기록을 지우시겠습니까?`, (ONLINE ? '수업 서버에 있는' : '이 컴퓨터에 있는') + ' 이 학생의 기록이 지워집니다. 접속해 있으면 들어가기 화면으로 돌아갑니다.'], '내보내고 지우기', true)) {
          selected = null;
          await act(() => post('student', { id: s.id, action: 'remove' }));
        }
      }, { 'data-key': 'remove' })),
    deviceNote(s),
    runs.length > 1 && runPicker(runs, run!),
    run ? runDetail(run) : h('p', { class: 'hint' }, '아직 미션 기록이 없습니다.'),
    labs.length > 0 && h('section', {}, h('h3', {}, '다른 실습'), ...labs.map(labDetail)),
  ]);
}

/**
 * 학생 화면이 이 버전이어야 한다. 교실 수업 서버는 학생 화면을 함께 내주므로 서버의 버전이고,
 * 인터넷 수업은 학생 앱과 이 페이지를 함께 올리므로 이 페이지의 버전이다 (수업 서버는 따로 빌드한다).
 */
const currentApp = () => (ONLINE ? __BUILD__ : mirror.state!.app);
function deviceNote(s: Student): Child {
  const d = s.device;
  if (!d) return null;
  const bad = [!d.storage && '기록이 이 노트북에 저장되지 않음(시크릿 창)', !d.webgl && '3차원 화면을 쓸 수 없음', d.app !== currentApp() && `앱 버전이 다름(${d.app}), 새로 고침 필요`].filter(Boolean);
  return bad.length ? h('p', { class: 'tip' }, h('b', {}, '노트북 확인 '), bad.join(' · ')) : h('p', { class: 'hint' }, `${d.browser} · 화면 ${d.width} × ${d.height}`);
}

function runPicker(runs: MissionRun[], run: MissionRun): HTMLElement {
  const pick = h('select', { 'data-key': 'run', 'aria-label': '시도 고르기' }) as HTMLSelectElement;
  for (const r of runs) pick.add(new Option(`${r.attempt}번째 시도 · ${stageText(r)} · ${clock(r.startedAt)}`, r.runId, false, r.runId === run.runId));
  pick.addEventListener('change', () => {
    shownRun = pick.value;
    render();
  });
  return pick;
}
const clock = (iso: string) => new Date(iso).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
const facts = (list: [string, Child][]) => h('dl', { class: 'facts' }, ...list.filter(([, v]) => v !== null && v !== false && v !== undefined).flatMap(([k, v]) => [h('dt', {}, k), v === '' ? h('dd', { class: 'empty-value' }, '아직 없음') : h('dd', {}, v)]));
const quote = (text: string, draft = false) => (text.trim() ? h('p', { class: `quote${draft ? ' draft' : ''}` }, text) : null);

function runDetail(run: MissionRun): HTMLElement {
  const m = findMission(run.missionId);
  if (!m) return h('p', { class: 'hint' }, `이 프로그램에 없는 미션입니다: ${run.missionId}`);
  const note = teacherNotes[m.id];
  const fill = recordFiller(m);
  const text = (list: Choice[], id: string | null | undefined) => fill(list.find((o) => o.id === id)?.text ?? '');
  const p = run.prediction;
  const sent = !!p.submittedAt;
  const tip = (c: string | null | undefined) => {
    const n = c ? note?.codes[c] : undefined;
    return n ? h('p', { class: 'tip' }, h('b', {}, `${c} `), n.label, n.ask && h('span', {}, h('br'), `이렇게 물어보세요: ${n.ask}`)) : null;
  };
  const sections: Child[] = [];
  for (const st of m.stages) {
    if (st.kind === 'predict') {
      const at = p.m === null ? null : meridianReading(p.m);
      const secs = p.enteredAt && p.submittedAt ? Math.round((Date.parse(p.submittedAt) - Date.parse(p.enteredAt)) / 1000) : 0;
      const before = [p.exitsBefore && `미션 나감 ${p.exitsBefore}번`, p.hiddenBefore && `다른 창 ${p.hiddenBefore}번`, p.resumesBefore && `이어서 함 ${p.resumesBefore}번`].filter(Boolean).join(' · ');
      sections.push(h('section', {}, h('h3', {}, st.label, h('small', {}, sent ? `제출함${secs ? ` · ${Math.floor(secs / 60)}분 ${secs % 60}초 걸림` : ''}` : '아직 제출 전')),
        facts([
          [sent ? '예측한 곳' : '지금 표시', at ? `${SIDE_KO[at.side]}쪽 하늘, 고도 약 ${Math.round(at.altDeg)}°` : ''],
          ['근거', text(st.basis.options, p.basis)],
          ['자신감', text(st.confidence.options, p.confidence)],
          ['표시를 옮긴 횟수', p.moves ? `${p.moves}번` : null],
          ['제출 전 행동', before || null],
        ]), p.text ? quote(`(예전 판에서 쓴 까닭) ${p.text}`, !sent) : null));
    } else if (st.kind === 'experiment' && (sent || run.result || run.stageId === st.id)) {
      const steps = st.steps.map((s, i) => {
        const r = run.experiment.steps[s.id];
        const state = !r || (!r.tries && !r.done) ? (i === run.experiment.step && run.stageId === st.id ? '하는 중' : '') : `${r.ok ? '성공' : r.done ? '답을 보고 넘어감' : '다시 하는 중'} · ${r.tries}번`;
        return [s.title, state] as [string, Child];
      });
      sections.push(h('section', {}, h('h3', {}, st.label), facts(steps)));
    } else if (st.kind === 'verify' && run.result) {
      sections.push(h('section', {}, h('h3', {}, '검증'),
        h('p', { class: `verdict ${run.result.verdict}` }, run.result.verdict === 'match' ? '예측이 실제와 같음' : '예측이 실제와 다름'), tip(run.result.diagnosis)));
      if (run.reflection?.text) sections.push(h('section', {}, h('h3', {}, '고쳐 쓰기', h('small', {}, '예전 판 · 글')), quote(run.reflection.text)));
    } else if (st.kind === 'task') {
      const rec = run.tasks?.[st.id];
      if (!rec?.tries.length && run.stageId !== st.id) continue;
      sections.push(taskDetail(st, rec, fill, text, tip));
    } else if (st.kind === 'transfer' && run.transfer.submitted) {
      sections.push(h('section', {}, h('h3', {}, st.label),
        h('p', { class: `verdict ${run.transfer.verdict}` }, `${text(st.options, run.transfer.choice)} → ${run.transfer.verdict === 'match' ? '맞음' : '다름'}`),
        h('p', { class: 'hint' }, text(st.basis.options, run.transfer.basis)),
        run.transfer.verdict === 'mismatch' && tip('M5')));
    } else if (st.kind === 'conclude' && run.conclusion.attempts.length > 0) {
      sections.push(h('section', {}, h('h3', {}, st.label),
        ...run.conclusion.attempts.flatMap((a) => [
          h('p', { class: `verdict ${a.correct ? 'match' : 'mismatch'}` }, `${text(st.options, a.option)} →\u00a0${a.correct ? '맞음' : '다름'}`),
          a.evidence ? h('p', { class: 'hint' }, `근거: ${text(st.evidence.options, a.evidence)}`) : quote(a.text),
        ])));
    }
  }
  return h('div', {},
    ...sections,
    h('details', { 'data-key': `ev-${run.runId}` }, h('summary', {}, '시간 기록'),
      h('table', {}, ...run.events.filter((e) => ['begin', 'stage', 'exit', 'resume', 'reload', 'page-hidden', 'finish'].includes(e.type)).map((e) =>
        h('tr', {}, h('td', {}, clock(e.at)), h('td', {}, EVENT_KO[e.type] ?? e.type, e.type === 'stage' && ` ${m.stages.find((s) => s.id === e.detail)?.label ?? e.detail}`))))),
    note && h('details', { 'data-key': 'answers' }, h('summary', {}, '정답 보기 (교사용)'), facts(note.answers.map((a) => [a.label, a.value])), ...note.cautions.map((c) => h('p', { class: 'hint' }, c))),
  );
}

/** 문항 하나: 낸 답을 차례대로, 처음 답의 근거와 유형 */
function taskDetail(st: TaskStage, rec: NonNullable<MissionRun['tasks']>[string] | undefined, fill: (s: string) => string, text: (list: Choice[], id: string | null | undefined) => string, tip: (c: string | null | undefined) => Child): HTMLElement {
  const tries = rec?.tries ?? [];
  const state = !rec?.done ? (tries.length ? `다시 하는 중 · ${tries.length}번 냄` : '하는 중') : rec.ok ? (tries.length === 1 ? '처음에 맞힘' : `${tries.length}번째에 맞힘`) : `기회를 다 씀 · ${tries.length}번`;
  return h('section', {}, h('h3', {}, st.label, h('small', {}, state)),
    ...tries.map((t, i) => h('p', { class: `verdict ${t.ok ? 'match' : 'mismatch'}` }, tries.length > 1 ? `${i + 1}. ` : '', tryText(st, t.value, fill), t.sepDeg !== undefined ? ` (실제와 ${Math.round(t.sepDeg)}°)` : '', ` →\u00a0${t.ok ? '맞음' : '다름'}`)),
    st.basis && tries[0] ? h('p', { class: 'hint' }, `근거: ${text(st.basis.options, tries[0].basis)}`) : null,
    st.confidence && rec?.confidence ? h('p', { class: 'hint' }, `자신감: ${text(st.confidence.options, rec.confidence)}`) : null,
    tip(rec?.code));
}
const EVENT_KO: Record<string, string> = { begin: '시작', stage: '단계 시작:', exit: '미션에서 나감', resume: '이어서 함', reload: '새로 고침', 'page-hidden': '다른 창으로 감', finish: '완료' };

function labDetail(r: LabRecord): HTMLElement {
  return h('div', {},
    h('p', {}, h('b', {}, r.title), h('span', { class: 'hint' }, ` · ${r.status === 'abandoned' ? '그만둠 · ' : ''}${r.stage}`)),
    facts([['예측', r.prediction || null], ['까닭', r.reason || null], [r.lab === 'photometry' ? '최근 측정' : '실제 (계산값)', r.actual || null]]),
    r.match !== null && h('p', { class: `verdict ${r.match ? 'match' : 'mismatch'}` }, r.match ? '예측이 결과와 같음' : '예측이 결과와 다름'),
    quote(r.revision));
}

// ---------- 반 요약 ----------

let summaryMission = '';
function renderSummary() {
  const missions = missionsInUse(students);
  const id = missions.some((m) => m.id === summaryMission) ? summaryMission : missions[0].id;
  const s = summarize(id, students)!;
  const codes = teacherNotes[id]?.codes ?? {};
  const names = (b: Bar) => b.students.map(fullName);
  const key = [id, s.joined, s.submitted, s.completed, hideNames, openBar, s.stages.map((b) => [b.id, names(b)]), ...s.charts.map((c) => c.bars.map((b) => [b.id, names(b)])), s.reasons.map((r) => [fullName(r.student), r.text])];
  redraw($('summary'), key, () => {
    const pick = h('select', { 'aria-label': '미션 고르기', 'data-key': 'mission' }) as HTMLSelectElement;
    for (const m of missions) pick.add(new Option(m.title, m.id, false, m.id === id));
    pick.addEventListener('change', () => {
      summaryMission = pick.value;
      render();
    });
    const chart = (name: string, title: string, bars: Bar[], hint = '') => {
      const most = Math.max(1, ...bars.map((b) => b.students.length));
      return h('div', { class: 'chart' }, h('h3', {}, title), hint && h('p', { class: 'hint' }, hint),
        ...(bars.length ? bars.flatMap((b) => {
          const k = `${name}-${b.id}`;
          const fill = h('i', {});
          fill.style.width = `${(82 * b.students.length) / most}%`;
          const open = openBar === k && b.students.length > 0;
          const el = h('button', { type: 'button', class: 'bar', 'data-key': k, 'aria-expanded': String(open), title: b.students.length ? `${names(b).join(', ')}` : '' }, h('span', {}, b.label), h('span', { class: 'track' }, fill, h('b', {}, `${b.students.length}`)));
          el.addEventListener('click', () => {
            openBar = openBar === k ? '' : k;
            render();
          });
          return [el, open && h('p', { class: 'who' }, names(b).join(', '))];
        }) : [h('p', { class: 'hint' }, '아직 없습니다.')]));
    };
    const tile = (label: string, n: number, of: number) => h('div', {}, h('span', {}, label), h('b', {}, String(n)), h('small', {}, ` / ${of}명`));
    return [
      missions.length > 1 ? pick : h('h2', {}, s.mission.title),
      h('div', { class: 'tiles' }, tile('미션 시작', s.joined, students.length), tile(s.submittedLabel, s.submitted, s.joined), tile('완료', s.completed, s.joined)),
      h('p', { class: 'hint' }, '막대를 누르면 학생 이름이 나옵니다. 예측과 답은 학생마다 처음 낸 것만 셉니다. 두 번째부터는 답을 본 뒤에 낸 것입니다.'),
      h('div', { class: 'charts' },
        chart('stage', '지금 있는 단계', s.stages),
        ...s.charts.map((c) => chart(c.id, c.title, c.codes ? c.bars.map((b) => ({ ...b, label: `${b.id} ${codes[b.id]?.label ?? ''}` })) : c.bars, c.hint))),
      s.reasons.length > 0 && h('div', { class: 'reasons' }, h('h3', {}, '예측할 때 쓴 까닭 (예전 판 기록)'),
        h('table', {}, ...s.reasons.map((r) => h('tr', {}, h('td', {}, fullName(r.student)), h('td', {}, r.side), h('td', {}, r.text, h('span', { class: 'hint' }, ` ${r.basis}`)))))),
    ];
  });
}

// ---------- 기록과 설정 ----------

const said = { staff: h('p', { class: 'said', role: 'status' }), export: h('p', { class: 'said', role: 'status' }), import: h('p', { class: 'said', role: 'status' }), file: h('p', { class: 'said', role: 'status' }), roster: h('p', { class: 'said', role: 'status' }), finish: h('p', { class: 'said', role: 'status' }) };
let rosterText: HTMLTextAreaElement;

function buildRecords() {
  const save = (kind: string, ext: string, text: string, type: string): boolean => {
    const d = new Date();
    const p2 = (n: number) => String(n).padStart(2, '0');
    const t = (mirror.state?.cls.title || '수업').replace(/[\\/:*?"<>|\s]+/g, '_');
    const name = `별헤는밤_${t}_${kind}_${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}.${ext}`;
    const ok = downloadFile(name, text, type);
    said.export.textContent = ok ? `저장한 파일: ${name}` : '파일을 저장하지 못했습니다.';
    return ok;
  };
  const saveAll = () => save('전체기록', 'json', JSON.stringify({
    format: 'bhnb-class', formatVersion: 1, app: mirror.state!.app, cls: mirror.state!.cls, endedAt: null, roster: mirror.state!.roster,
    students: students.map(({ group, name, joinedAt, runs: r, labs }) => ({ group, name, joinedAt, runs: r, labs })),
  }, null, 1), 'application/json');
  const runs = (id: string) => students.flatMap((s) => s.runs.filter((r) => r.missionId === id));

  const files = h('input', { type: 'file', multiple: true, accept: '.json', 'aria-label': '학생이 낸 파일 고르기' }) as HTMLInputElement;
  files.addEventListener('change', async () => {
    const list = [...(files.files ?? [])];
    files.value = '';
    if (!list.length) return;
    said.import.textContent = '읽는 중…';
    await act(async () => {
      const texts = await Promise.all(list.map((f) => f.text()));
      const { results } = (await post('import', { files: texts })) as { results: { students: number; added: number }[] };
      const bad = list.filter((_, i) => !results[i]?.students).map((f) => f.name);
      const got = results.reduce((n, r) => n + r.added, 0);
      said.import.textContent = `파일 ${list.length}개를 읽어 학생 ${got}명의 새 기록을 더했습니다.${bad.length ? ` 학생 기록이 아닌 파일: ${bad.join(', ')}` : ''}`;
    });
  });

  rosterText = h('textarea', { 'aria-label': '명단', placeholder: '3조 별하나\n3조 김은하\n4조 이오로라', spellcheck: 'false' }) as HTMLTextAreaElement;

  /** 인터넷 수업: 서버에는 남기지 않는다. 필요한 것은 먼저 이 컴퓨터에 파일로 저장한다 */
  let finishing = false;
  const finishOnline = async (close: boolean) => {
    // 답을 기다리는 사이에 또 눌러 확인 창이 겹치지 않게
    if (finishing) return;
    finishing = true;
    for (const b of $('finish-box').querySelectorAll('button')) b.disabled = true;
    said.finish.textContent = '기록을 받는 중입니다…';
    let done = '';
    try {
      done = await finishSteps(close);
    } finally {
      finishing = false;
      for (const b of $('finish-box').querySelectorAll('button')) b.disabled = false;
      said.finish.textContent = done;
    }
  };
  /** 저장하고, 확인받고, 지운다. 한 번 누를 때 파일은 하나만 저장한다 (브라우저가 이어진 내려받기를 막을 수 있다) */
  const finishSteps = async (close: boolean): Promise<string> => {
    const failed = (...lines: string[]) => ask([close ? '수업을 마치지 못했습니다.' : '새로 시작하지 못했습니다.', ...lines, '기록은 서버에 그대로 있습니다.']).then(() => '');
    let kept = { epoch: '', rev: -1 };
    let files = 0;
    /** 지금 서버에 있는 것을 받아, 앞에 저장한 것과 다르면 파일로 저장한다. 저장하지 못했으면 false */
    const keep = async (): Promise<boolean> => {
      await mirror.pull();
      const { epoch, rev } = mirror.state!;
      students = merge(mirror.state!.students, mirror.records);
      if (students.length && (epoch !== kept.epoch || rev !== kept.rev)) {
        if (!saveAll()) return false;
        files++;
      }
      kept = { epoch, rev };
      return true;
    };
    const unsaved = '이 컴퓨터에 파일을 저장하지 못했습니다. 브라우저의 내려받기 설정을 확인하세요.';
    const unreachable = '수업 서버에 닿지 않습니다. 인터넷을 확인하고 다시 눌러 주세요.';
    try {
      if (!(await keep())) return await failed(unsaved);
    } catch {
      return failed(unreachable);
    }
    const n = students.length;
    let note = n ? `학생 ${n}명의 전체 기록을 파일로 저장했습니다. 다운로드 폴더에 있는지 먼저 확인하세요. ${said.export.textContent}` : '';
    for (;;) {
      const ok = await ask([close ? '수업을 마치고 기록을 모두 지우시겠습니까?' : '기록을 지우고 같은 코드로 새 수업을 시작하시겠습니까?', ...(note ? [note] : []),
        `수업 서버의 학생 이름과 기록이 지워집니다. 되돌릴 수 없습니다. ${close ? '수업 코드가 없어지고 학생과 조교는 모두 나갑니다.' : '수업 코드, 조교, 명단은 그대로입니다. 학생은 다시 들어와야 합니다.'}`],
        close ? '지우고 수업 마치기' : '지우고 새로 시작', true);
      if (!ok) return '';
      selected = null;
      try {
        // 확인하는 사이에 들어온 답이 있으면 지우기 전에 한 번 더 저장한다
        if (!(await keep())) return await failed(unsaved);
        await post('finish', { close, ...kept });
        break;
      } catch (err) {
        const why = err instanceof ApiFailure ? err.code : '';
        if (why === 'no-class' && close) break;
        if (why !== 'changed') return failed(unreachable);
        note = `저장하는 사이에 새 답이 들어와서 아직 지우지 않았습니다. ${close ? '[지우고 수업 마치기]를' : '[지우고 새로 시작]을'} 다시 누르면 새 답까지 저장하고 지웁니다. 답이 계속 들어오면 [취소]를 누르고 [학생 화면 멈추기]를 먼저 누르세요.`;
      }
    }
    const where = files > 1 ? '확인하는 사이에 들어온 기록이 있어 한 번 더 저장했습니다. 다운로드 폴더의 가장 새 파일에 모두 들어 있습니다.' : files ? '기록 파일은 다운로드 폴더에 있습니다.' : '';
    if (close) {
      showLogin(`수업을 마쳤습니다. ${where}`);
      return '';
    }
    await poll();
    return `새 수업을 시작했습니다. ${where}`;
  };

  const finish = async (keep: boolean) => {
    const ok = keep
      ? await ask(['수업을 마치고 새 수업을 시작하시겠습니까?', '지금까지의 기록은 이 컴퓨터의 기록 폴더에 파일로 남습니다. 접속해 있는 학생은 들어가기 화면으로 돌아갑니다. 명단은 그대로 둡니다.'], '수업 마치기')
      : await ask([`학생 ${students.length}명의 기록을 지우시겠습니까?`, '이 컴퓨터에 파일로 남기지 않고 모두 지웁니다. 되돌릴 수 없습니다. 필요하면 먼저 [미션 기록 표로 저장]이나 [전체 저장]을 누르세요.'], '기록 지우기', true);
    if (!ok) return;
    selected = null;
    await act(async () => {
      const { file } = await post('finish', { keep });
      said.finish.textContent = file ? `수업을 마쳤습니다. 기록 파일: ${String(file)}` : '기록을 지우고 새 수업을 시작했습니다.';
    });
  };

  const column = (...boxes: HTMLElement[]) => h('div', { class: 'column' }, ...boxes);
  $('records').append(
    ...(ONLINE ? [column(h('div', { class: 'box', id: 'staff-box' }))] : []),
    column(h('div', { class: 'box' }, h('h2', {}, '기록 내보내기'),
      h('p', { class: 'hint' }, 'CSV 표는 엑셀에서 열립니다. 미션 표는 한 줄이 한 번의 시도입니다.'),
      h('div', { class: 'acts' },
        btn('미션 기록 표로 저장 (CSV)', () => {
          const used = missionsInUse(students);
          for (const m of used) save(m.id, 'csv', runsToCsv(m, runs(m.id)), 'text/csv;charset=utf-8');
        }),
        btn('다른 실습 표로 저장 (CSV)', () => void save('실습', 'csv', labsToCsv(students), 'text/csv;charset=utf-8')),
        btn('전체 저장 (JSON)', () => void saveAll())),
      said.export),
    h('div', { class: 'box' }, h('h2', {}, '학생 파일 불러오기'),
      h('p', { class: 'hint' }, '연결이 안 되어 파일로 낸 학생 기록을 더합니다. 여러 파일을 한꺼번에 고를 수 있습니다. 같은 파일을 다시 골라도 겹치지 않습니다. 앞 수업의 기록 파일도 열립니다.'),
      files, said.import),
    h('div', { class: 'box' }, h('h2', {}, '인터넷·와이파이 없이 쓸 학생용 파일'),
      h('p', { class: 'hint' }, '위에서 고른 활동과 잠금이 들어간 파일 하나를 만듭니다. USB로 나눠 주면 학생이 더블클릭으로 엽니다. 학생은 끝날 때 자기 기록을 파일로 냅니다.'),
      btn('학생용 파일 만들기', () => void act(async () => {
        const html = await studentFile({ title: title.value, activity: activity.value || null, locked: lock.checked });
        const name = `별헤는밤_수업용_${(title.value || activityLabel(activity.value || null)).replace(/[\\/:*?"<>|\s]+/g, '_')}.html`;
        said.file.textContent = downloadFile(name, html, 'text/html;charset=utf-8') ? `만들었습니다: ${name} (${activityLabel(activity.value || null)}${activity.value && lock.checked ? ', 잠금' : ''})` : '파일을 저장하지 못했습니다.';
      })),
      said.file)),
    column(h('div', { class: 'box' }, h('h2', {}, '명단 (선택)'),
      h('p', { class: 'hint' }, '한 줄에 한 명씩 "3조 별하나"처럼 쓰거나, 엑셀에서 조와 이름 두 칸을 복사해 붙입니다. 안 들어온 학생과 잘못 쓴 이름을 찾는 데만 씁니다. 학생 화면에는 나가지 않습니다.'),
      rosterText,
      btn('명단 저장', () => void act(async () => {
        const { count } = await post('roster', { text: rosterText.value });
        said.roster.textContent = `${String(count)}명을 저장했습니다.`;
        drawnRoster = '';
      })),
      said.roster),
    ONLINE ? h('div', { class: 'box', id: 'finish-box' }, h('h2', {}, '수업 마치기'),
      h('p', { class: 'hint', id: 'expires' }),
      h('div', { class: 'acts' }, btn('수업 마치기', () => void finishOnline(true)), btn('같은 코드로 새 수업', () => void finishOnline(false))),
      said.finish)
    : h('div', { class: 'box' }, h('h2', {}, '수업 마치기'),
      h('p', { class: 'hint' }, '기록에는 학생 이름과 답이 들어 있습니다. 필요 없어진 기록은 지워 주세요. 남긴 파일은 기록 폴더에서 지우면 됩니다.'),
      h('div', { class: 'acts' }, btn('기록을 남기고 마치기', () => void finish(true)), btn('기록을 지우고 마치기', () => void finish(false))),
      said.finish)),
  );
}
let drawnRoster = '';
/** 함께 관리하는 사람, 조교 코드, 새 학생 받기, 최근에 한 일 */
function renderStaff() {
  const st = mirror.state!;
  const o = st.online;
  if (!o) return;
  const lead = o.me.role === 'lead';
  $('finish-box').hidden = !lead;
  $('expires').textContent = `기록에는 학생 이름과 답이 들어 있습니다. 수업이 끝나면 [수업 마치기]를 누르세요. 그냥 두어도 ${new Date(o.expiresAt).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' })}에 수업 서버에서 저절로 지워집니다.`;
  const list = people(o);
  redraw($('staff-box'), [o.me, o.assistantKey, st.cls.closed, list.map((s) => [s.id, s.here, s.devices]), o.log], () => [
    h('h2', {}, '함께 관리하는 사람'),
    h('ul', { class: 'people' }, ...list.map((s) => h('li', { class: s.here ? 'here' : '' },
      h('span', {}, `${ROLE_KO[s.role]} `, h('b', {}, s.name), s.id === o.me.id ? ` (나)${s.devices > 1 ? ` · 다른 기기 ${s.devices - 1}대` : ''}` : s.here ? '' : ` · ${duration(now() - s.lastSeen)} 전`),
      s.id === o.me.id && s.devices > 1 && btn('다른 기기에서 나가기', () => void act(() => post('leave', { others: true })), { class: 'plain', 'data-key': 'others' }),
      lead && s.id !== o.me.id && btn('내보내기', async () => {
        if (await ask([`${ROLE_KO[s.role]} ${s.name} 님을 내보내시겠습니까?`, '이 사람의 화면에서 수업이 닫힙니다. 조교 코드도 바뀝니다. 이미 들어와 있는 다른 조교는 그대로입니다.'], '내보내기', true)) await act(() => post('staff', { action: 'remove', id: s.id }));
      }, { class: 'plain', 'data-key': `x-${s.id}` })))),
    lead && o.assistantKey && h('div', { class: 'invite' },
      h('p', { class: 'hint' }, '조교에게 링크를 보내면 이름만 쓰고 들어옵니다. 조교는 활동 열기, 멈추기, 도움 요청, 명단, 기록 보기와 저장을 할 수 있습니다. 학생을 내보내거나 수업을 마칠 수는 없습니다.'),
      h('p', {}, '조교 코드 ', h('code', {}, showKey(o.assistantKey))),
      h('div', { class: 'acts' }, copyBtn('조교용 링크 복사', () => inviteUrl(mirror.state!.online!.assistantKey!), { 'data-key': 'invite' }),
        btn('조교 코드 새로 만들기', async () => {
          if (await ask(['조교 코드를 새로 만드시겠습니까?', '앞서 보낸 링크로는 더 들어올 수 없습니다. 이미 들어와 있는 조교는 그대로입니다.'], '새로 만들기')) await act(() => post('staff', { action: 'new-key' }));
        }, { 'data-key': 'new-key' }))),
    h('h3', {}, '학생 들어오기'),
    h('p', { class: 'hint' }, st.cls.closed ? '새 학생은 들어올 수 없습니다. 이미 들어왔던 학생은 같은 조와 이름으로 다시 들어올 수 있습니다.' : '수업 코드를 아는 사람은 누구나 들어올 수 있습니다. 모두 들어왔으면 닫아 두세요.'),
    h('div', { class: 'acts' }, btn(st.cls.closed ? '새 학생 다시 받기' : '새 학생 그만 받기', () => void act(() => post('class', { closed: !st.cls.closed })), { 'data-key': 'door' }), copyBtn('학생용 링크 복사', studentLink, { 'data-key': 'copy' })),
    o.log.length > 0 && h('details', { 'data-key': 'log' }, h('summary', {}, '최근에 한 일'), h('table', {}, ...[...o.log].reverse().slice(0, 30).map((e) => h('tr', {}, h('td', {}, hourMinute(e.at)), h('td', {}, e.by), h('td', {}, e.text))))),
    h('div', { class: 'acts' }, btn('이 화면에서 나가기', async () => {
      await post('leave', {}).catch(() => {});
      showLogin('나왔습니다.');
    }, { 'data-key': 'leave' })),
  ]);
}
function renderRecords() {
  renderStaff();
  const list = mirror.state!.roster;
  const key = JSON.stringify(list);
  if (key !== drawnRoster && document.activeElement !== rosterText) {
    drawnRoster = key;
    rosterText.value = list.map((r) => learnerLabel(r.group, r.name)).join('\n');
  }
}

// ---------- 흐름 ----------

function render() {
  if (!mirror.state) return;
  renderTop();
  for (const id of ['students', 'summary', 'records'] as const) $(id).hidden = id !== tab;
  if (tab === 'students') renderStudents();
  else if (tab === 'summary') renderSummary();
  else renderRecords();
}

let timer = 0;
/** 나가면 늘어난다: 나가기 전에 보낸 요청의 답이 늦게 와도 그리지 않는다 */
let visit = 0;
/** 관리 화면을 열었는가. 로그인한 뒤 첫 상태를 받으면 연다 */
let opened = false;
async function poll() {
  clearTimeout(timer);
  const mine = visit;
  try {
    await mirror.pull();
    if (mine !== visit) return mirror.clear();
    offline = false;
    students = merge(mirror.state!.students, mirror.records);
    refreshAliases();
    if (!opened) openApp();
    render();
  } catch (err) {
    if (mine !== visit) return;
    if (err instanceof ApiFailure && err.code === 'unauthorized') return showLogin(ONLINE ? SIGNED_OUT : '수업 서버를 다시 켠 것 같습니다. 번호를 다시 넣어 주세요.');
    if (err instanceof ApiFailure && err.code === 'no-class') return showLogin('수업이 끝났습니다.');
    offline = true;
    if (mirror.state) renderTop();
  }
  clearTimeout(timer);
  timer = window.setTimeout(() => void poll(), ONLINE && !realtime() ? SLOW_POLL_MS : POLL_MS);
}

/** 조작을 보내고 바로 새 상태를 받는다 */
async function act(fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch (err) {
    const code = err instanceof ApiFailure ? err.code : '';
    if (code === 'unauthorized') return showLogin(ONLINE ? SIGNED_OUT : '번호를 다시 넣어 주세요.');
    if (code === 'no-class') return showLogin('수업이 끝났습니다.');
    await ask(['보내지 못했습니다.', code === 'lead-only' ? '강사만 할 수 있는 일입니다.' : code !== 'offline' ? '다시 눌러 보세요.' : ONLINE ? '이 컴퓨터의 인터넷을 확인하세요.' : '수업 서버가 켜져 있는지 확인하세요.']);
  }
  await poll();
}

const SIGNED_OUT = '다시 들어와 주세요. 하루 넘게 쓰지 않았거나, 다른 탭이나 기기에서 나갔거나, 강사가 이 수업에서 내보냈습니다.';
const LOGIN_ERRORS: Record<string, string> = { 'bad-pin': '번호가 맞지 않습니다.', 'too-many-tries': '여러 번 틀려서 잠시 막혔습니다. 1분 뒤에 다시 하세요.', offline: '수업 서버에 연결하지 못했습니다.' };
const gate = setupGate($('gate'), start);
function showLogin(note = '', invite: Invite | null = null) {
  clearTimeout(timer);
  visit++;
  opened = false;
  signOut();
  mirror.clear();
  students = [];
  $('app').hidden = true;
  for (const d of document.querySelectorAll('dialog')) d.close();
  if (ONLINE) return gate.show(note, invite);
  $('login').hidden = false;
  $('login-problem').textContent = note;
  $<HTMLInputElement>('pin').value = '';
  $('pin').focus();
}
async function enter(pin: string) {
  try {
    await signIn(pin);
  } catch (err) {
    return showLogin(LOGIN_ERRORS[(err as ApiFailure).code] ?? '들어가지 못했습니다.');
  }
  await start();
}
async function start() {
  $('login').hidden = $('gate').hidden = true;
  await poll();
  if (opened || !signedIn()) return;
  // 인터넷 수업에서 잠깐 끊긴 것으로 로그아웃시키면 조교는 링크를, 강사는 암호를 다시 찾아야 한다. poll이 계속 다시 해 본다
  if (ONLINE) gate.wait(() => showLogin());
  else showLogin('수업 서버에 연결하지 못했습니다.');
}
function openApp() {
  opened = true;
  // 다시 로그인해야 할 때 수업 코드를 찾지 않아도 되게
  const o = mirror.state!.online;
  if (o) rememberClass(o.me.name, o.code);
  const { activity: a, locked } = mirror.state!.cls;
  activity.value = a ?? '';
  if (a) lock.checked = locked;
  syncOpen();
  $('login').hidden = $('gate').hidden = true;
  $('app').hidden = false;
  void fetchNotes().then((n) => {
    teacherNotes = n;
    render();
  }, () => {});
}
$<HTMLFormElement>('login').addEventListener('submit', (e) => {
  e.preventDefault();
  void enter($<HTMLInputElement>('pin').value.trim());
});

buildRecords();
// 수업 서버가 연 첫 화면은 주소에 번호가 들어 있다. 읽고 바로 지운다
const pin = ONLINE ? undefined : /^#pin=(\d{6})$/.exec(location.hash)?.[1];
// 조교용 링크에는 조교 코드가 들어 있다. 마찬가지로 읽고 바로 지운다
const invite = ONLINE ? readInvite(location.hash) : null;
if (location.hash) history.replaceState(null, '', location.pathname);
// 여러 학생이 한꺼번에 들어와 알림이 몰려도 한 번에 받는다
let pushed = 0;
whenPushed(() => {
  pushed ||= window.setTimeout(() => {
    pushed = 0;
    if (mirror.state) void poll();
  }, 120);
});
if (pin) void enter(pin);
else if (invite) showLogin('', invite);
else if (signedIn()) void start();
else showLogin();
// 이미 열어 둔 관리자 페이지의 주소창에 조교용 링크를 붙여 넣은 경우
addEventListener('hashchange', () => {
  const link = ONLINE ? readInvite(location.hash) : null;
  if (!link) return;
  history.replaceState(null, '', location.pathname);
  const now = mirror.state?.online?.code;
  if (now === link.code) return;
  if (!now) return showLogin('', link);
  void ask(['지금 관리하는 수업에서 나가고 링크의 수업으로 갈까요?', `수업 ${showCode(now)}은 그대로 열려 있습니다. 돌아오려면 수업 코드와 강사 암호(조교는 링크)가 필요합니다.`], '링크의 수업으로').then((ok) => {
    if (ok) showLogin('', link);
  });
});
