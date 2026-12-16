// 관리자 페이지: 2초마다 수업 서버의 상태를 받아 그린다.
// 바뀐 부분만 다시 그려서 누르던 단추, 열어 둔 풀이, 스크롤이 그대로 있게 한다.
import { ACTIVITY_GROUPS, activityLabel, allowedScreen } from '../src/classroom/activities';
import { learnerLabel, presence, type TeacherNotes } from '../src/classroom/protocol';
import { SIDE_KO, meridianReading } from '../src/education/geometry';
import type { LabRecord } from '../src/education/lab-report';
import type { ConcludeStage, ExperimentStage, MissionRun, PredictStage, TransferStage } from '../src/education/mission-types';
import { findMission } from '../src/education/missions';
import { downloadFile, runsToCsv } from '../src/education/record';
import { h, type Child } from '../src/ui/dom';
import { ApiFailure, Mirror, notes as fetchNotes, post, signIn, signOut, signedIn, studentFile } from './api';
import { currentRun, duration, groupRows, labsToCsv, merge, missionsInUse, notOnRoster, rowView, stageText, summarize, type Bar, type Flag, type RowView, type Student } from './model';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const POLL_MS = 2000;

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
    }, { class: danger ? 'danger' : 'primary' })));
    d.addEventListener('close', () => {
      resolve(false);
      d.remove();
    });
    document.body.append(d);
    d.showModal();
    no.focus();
  });
}

function showBoard() {
  const list = mirror.state?.addresses ?? [];
  const d = h('dialog', { class: 'board', 'aria-label': '학생이 칠 주소' },
    h('p', {}, '크롬이나 엣지를 열고 주소창에 그대로 치세요'),
    h('p', { class: 'big' }, list[0] ?? '연결된 네트워크가 없습니다'),
    list.length > 1 && h('p', { class: 'other' }, `열리지 않으면: ${list.slice(1).join(' , ')}`),
    h('p', {}, '조를 고르고 이름이나 별명을 쓴 뒤 [들어가기]를 누르세요')) as HTMLDialogElement;
  d.append(h('div', { class: 'acts' }, btn('닫기', () => d.close())));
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
  redraw($('address'), st.addresses, () => (st.addresses.length ? [h('small', {}, '학생 주소'), h('b', {}, st.addresses[0])] : [h('b', {}, '네트워크에 연결되지 않았습니다')]));
  // 다른 창을 보고 있어도 브라우저 탭에서 도움 요청이 보이게
  const asking = students.filter((s) => s.help && presence(s, now()) !== 'left').length;
  document.title = `${asking ? `(도움 요청 ${asking}) ` : ''}수업 관리 · 별 헤는 밤`;
  const here = cls.activity ? students.filter((s) => ['on', 'away'].includes(presence(s, now())) && allowedScreen(cls.activity, true, s.screen)).length : 0;
  redraw($('now-open'), [cls.activity, cls.locked, here], () => (cls.activity
    ? ['지금 활동: ', h('b', {}, activityLabel(cls.activity)), ` · ${cls.locked ? '잠금' : '잠그지 않음'} · ${here}명이 이 화면에 있음`]
    : ['지금은 학생이 자유롭게 둘러봅니다.']));
  const pause = $('pause');
  pause.setAttribute('aria-pressed', String(cls.paused));
  pause.textContent = cls.paused ? '멈춤 풀기' : '학생 화면 멈추기';
  const banner = $('banner');
  const text = offline ? '수업 서버와 연결이 끊겼습니다. 검은 창(수업 서버)이 켜져 있는지 확인하세요. 학생들의 기록은 각자 노트북에 남아 있습니다.'
    : st.problem ? `기록을 파일로 저장하지 못했습니다. 디스크 공간과 폴더 권한을 확인하세요. (${st.problem})`
    : cls.paused ? "학생 화면에 '선생님을 봐 주세요'가 떠 있습니다." : '';
  banner.hidden = !text;
  banner.textContent = text;
  document.querySelectorAll<HTMLButtonElement>('nav [data-tab]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === tab)));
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
    const chip = (id: typeof filter, label: string, n: number, cls = '') =>
      btn(h('span', {}, label, ' ', h('b', {}, String(n))), () => {
        filter = filter === id ? 'all' : id;
        render();
      }, { 'data-key': `f-${id}`, 'aria-pressed': String(filter === id), class: `${cls}${n ? ' some' : ''}` });
    const pick = h('select', { 'aria-label': '조 고르기', 'data-key': 'group' }, new Option('모든 조', '')) as HTMLSelectElement;
    for (const g of names) pick.add(new Option(g ? `${g}조` : '조 없음', String(g ?? 0)));
    pick.value = onlyGroup;
    pick.addEventListener('change', () => {
      onlyGroup = pick.value;
      sessionStorage.setItem('bhnb.admin.group', onlyGroup);
      render();
    });
    return [chip('all', '전체', rows.length), chip('on', '접속', on), ...FLAGS.map(([f, label], i) => chip(f, label, counts[i], f)), pick];
  });

  const odd = notOnRoster(students, st.roster);
  const shown = groups.filter((g) => !onlyGroup || String(g.group ?? 0) === onlyGroup).map((g) => ({ ...g, all: g.rows.length, rows: g.rows.filter(matches) })).filter((g) => g.rows.length);
  redraw($('groups'), [shown, Object.keys(teacherNotes), selected, hideNames, rows.length ? 0 : st.addresses, [...odd], [...aliases]], () => {
    if (!rows.length) return [emptyGuide(st.addresses)];
    if (!shown.length) return [h('p', { class: 'hint' }, '여기에 해당하는 학생이 없습니다.')];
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
    h('span', { class: 'dot', 'aria-hidden': 'true' }),
    h('span', { class: 'name' }, r.id ? shortName(r.id, r.name) : hideNames ? '학생' : r.name, odd && h('em', {}, '명단에 없음')),
    h('span', { class: `state${r.flag ? ` flag ${r.flag}` : ''}` }, r.flagText || (r.done ? '완료' : '')),
    r.where && h('span', { class: 'where' }, r.where),
    r.progress && h('span', { class: 'steps', 'aria-hidden': 'true' }, ...Array.from({ length: r.progress.total }, (_, i) => h('i', { class: i < r.progress!.at ? 'done' : i === r.progress!.at ? 'now' : '' }))),
    r.note && h('span', { class: 'note', title: codeText(r) }, r.note, r.code && ` · ${codeText(r)}`),
  ];
  if (!r.id) return h('div', { class: 'row absent' }, ...parts);
  return btnRow(r, parts);
}
function btnRow(r: RowView, parts: Child[]): HTMLElement {
  const b = h('button', { type: 'button', class: `row ${r.presence}`, 'data-key': `s-${r.id}`, 'aria-pressed': String(selected === r.id) }, ...parts);
  b.addEventListener('click', () => {
    selected = selected === r.id ? null : r.id;
    shownRun = null;
    render();
  });
  return b;
}

function emptyGuide(addresses: string[]): HTMLElement {
  return h('div', { class: 'empty' },
    h('h2', {}, '아직 들어온 학생이 없습니다'),
    h('ol', {},
      h('li', {}, '학생 노트북을 이 컴퓨터와 같은 와이파이(공유기)에 연결합니다.'),
      h('li', {}, '크롬이나 엣지 주소창에 ', h('code', {}, addresses[0] ?? '(네트워크에 먼저 연결하세요)'), ' 를 칩니다.'),
      h('li', {}, '조를 고르고 이름이나 별명을 쓰면 여기에 나타납니다.')),
    h('p', { class: 'hint' }, '학생 노트북에서 주소가 열리지 않으면 이 컴퓨터의 방화벽이 막고 있거나, 와이파이가 기기끼리의 연결을 막는 경우입니다. 수업 안내의 "연결이 안 될 때"를 보세요.'));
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
  redraw(el, [s.id, r, stay, run, runs.length, labs, hideNames, s.device, mirror.state!.app], () => [
    h('div', { class: 'top' }, h('h2', {}, fullName(s)), btn('닫기', () => {
      selected = null;
      render();
    }, { class: 'plain', 'data-key': 'close' })),
    h('p', { class: 'where' }, r.where || '아직 화면 정보가 없습니다', stay && h('span', { class: 'hint' }, ` · 이 화면에서 ${stay}`)),
    r.flagText && h('p', { class: 'hint' }, r.flagText),
    h('div', { class: 'acts' },
      s.help && btn('도와줬음', () => void act(() => post('student', { id: s.id, action: 'helped' })), { class: 'primary', 'data-key': 'helped' }),
      btn('명단에서 빼기', async () => {
        if (await ask([`${fullName(s)} 학생을 이 수업에서 뺄까요?`, '이 컴퓨터에 있는 이 학생의 기록이 지워집니다. 접속해 있으면 들어가기 화면으로 돌아갑니다.'], '빼기', true)) {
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

function deviceNote(s: Student): Child {
  const d = s.device;
  if (!d) return null;
  const bad = [!d.storage && '기록이 이 노트북에 저장되지 않음(시크릿 창)', !d.webgl && '3차원 화면을 쓸 수 없음', d.app !== mirror.state!.app && `앱 버전이 다름(${d.app}) → 새로 고침 필요`].filter(Boolean);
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
  const predict = m.stages.find((s) => s.kind === 'predict') as PredictStage;
  const experiment = m.stages.find((s) => s.kind === 'experiment') as ExperimentStage;
  const transfer = m.stages.find((s) => s.kind === 'transfer') as TransferStage;
  const conclude = m.stages.find((s) => s.kind === 'conclude') as ConcludeStage;
  const text = (list: { id: string; text: string }[], id: string | null) => list.find((o) => o.id === id)?.text ?? '';
  const p = run.prediction;
  const sent = !!p.submittedAt;
  const at = p.m === null ? null : meridianReading(p.m);
  const code = run.result?.diagnosis ?? '';
  const tip = (c: string) => {
    const n = note?.codes[c];
    return n ? h('p', { class: 'tip' }, h('b', {}, `${c} `), n.label, n.ask && h('span', {}, h('br'), `이렇게 물어보세요: ${n.ask}`)) : null;
  };
  const secs = p.enteredAt && p.submittedAt ? Math.round((Date.parse(p.submittedAt) - Date.parse(p.enteredAt)) / 1000) : 0;
  const before = [p.exitsBefore && `미션 나감 ${p.exitsBefore}번`, p.hiddenBefore && `다른 창 ${p.hiddenBefore}번`, p.resumesBefore && `이어서 함 ${p.resumesBefore}번`].filter(Boolean).join(' · ');
  const steps = experiment.steps.map((s, i) => {
    const r = run.experiment.steps[s.id];
    const state = !r || (!r.tries && !r.done) ? (i === run.experiment.step && run.stageId === experiment.id ? '하는 중' : '') : `${r.ok ? '성공' : r.done ? '답을 보고 넘어감' : '다시 하는 중'} · ${r.tries}번`;
    return [s.title, state] as [string, Child];
  });
  return h('div', {},
    h('section', {}, h('h3', {}, '예측', h('small', {}, sent ? `제출함${secs ? ` · ${Math.floor(secs / 60)}분 ${secs % 60}초 걸림` : ''}` : '아직 제출 전')),
      facts([
        [sent ? '예측한 곳' : '지금 표시', at ? `${SIDE_KO[at.side]}쪽 하늘, 고도 약 ${Math.round(at.altDeg)}°` : ''],
        ['근거', text(predict.basis.options, p.basis)],
        ['자신감', text(predict.confidence.options, p.confidence)],
        ['표시를 옮긴 횟수', p.moves ? `${p.moves}번` : null],
        ['제출 전 행동', before || null],
      ]), quote(p.text, !sent)),
    (sent || run.result) && h('section', {}, h('h3', {}, '실험'), facts(steps)),
    run.result && h('section', {}, h('h3', {}, '검증'),
      h('p', { class: `verdict ${run.result.verdict}` }, run.result.verdict === 'match' ? '예측이 실제와 같음' : '예측이 실제와 다름'), tip(code)),
    (run.reflection.text || run.stageId === 'reflect-A') && h('section', {}, h('h3', {}, '고쳐 쓰기', h('small', {}, run.reflection.usedStarter ? '시작 문장 사용' : '')), quote(run.reflection.text) ?? h('p', { class: 'hint' }, '쓰는 중')),
    run.transfer.submitted && h('section', {}, h('h3', {}, '도전'),
      h('p', { class: `verdict ${run.transfer.verdict}` }, `${text(transfer.options, run.transfer.choice)} → ${run.transfer.verdict === 'match' ? '맞음' : '다름'}`),
      h('p', { class: 'hint' }, text(transfer.basis.options, run.transfer.basis)),
      run.transfer.verdict === 'mismatch' && tip('M5')),
    run.conclusion.attempts.length > 0 && h('section', {}, h('h3', {}, '결론'),
      ...run.conclusion.attempts.flatMap((a) => [h('p', { class: `verdict ${a.correct ? 'match' : 'mismatch'}` }, text(conclude.options, a.option)), quote(a.text)])),
    h('details', { 'data-key': `ev-${run.runId}` }, h('summary', {}, '시간 기록'),
      h('table', {}, ...run.events.filter((e) => ['begin', 'stage', 'exit', 'resume', 'reload', 'page-hidden', 'finish'].includes(e.type)).map((e) =>
        h('tr', {}, h('td', {}, clock(e.at)), h('td', {}, EVENT_KO[e.type] ?? e.type, e.type === 'stage' && ` ${m.stages.find((s) => s.id === e.detail)?.label ?? e.detail}`))))),
    note && h('details', { 'data-key': 'answers' }, h('summary', {}, '정답 보기 (교사용)'), facts(note.answers.map((a) => [a.label, a.value])), ...note.cautions.map((c) => h('p', { class: 'hint' }, c))),
  );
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
  const key = [id, s.joined, s.submitted, s.completed, hideNames, openBar, ...[s.stages, s.sides, s.basis, s.codes, s.transfer, s.conclusion].map((g) => g.map((b) => [b.id, names(b)])), s.reasons.map((r) => [fullName(r.student), r.text])];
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
      h('div', { class: 'tiles' }, tile('미션 시작', s.joined, students.length), tile('예측 제출', s.submitted, s.joined), tile('완료', s.completed, s.joined)),
      h('p', { class: 'hint' }, '막대를 누르면 학생 이름이 나옵니다. 예측과 답은 학생마다 처음 낸 것으로 셉니다(두 번째부터는 답을 본 뒤의 생각이라서).'),
      h('div', { class: 'charts' },
        chart('stage', '지금 어느 단계에 있나', s.stages),
        chart('side', '처음 예측한 하늘', s.sides),
        chart('basis', '무엇을 보고 예측했나', s.basis),
        chart('code', '근거 선택 유형', s.codes.map((b) => ({ ...b, label: `${b.id} ${codes[b.id]?.label ?? ''}` })), '고른 근거와 판정을 조합한 것입니다. 학생이 쓴 글과 함께 읽어 주세요.'),
        chart('transfer', '도전: 별 B가 있을 하늘', s.transfer),
        chart('conclusion', '결론: 처음 낸 답', s.conclusion)),
      h('div', { class: 'reasons' }, h('h3', {}, '예측할 때 쓴 까닭'),
        s.reasons.length ? h('table', {}, ...s.reasons.map((r) => h('tr', {}, h('td', {}, fullName(r.student)), h('td', {}, r.side), h('td', {}, r.text, h('span', { class: 'hint' }, ` ${r.basis}`))))) : h('p', { class: 'hint' }, '아직 없습니다.')),
    ];
  });
}

// ---------- 기록과 설정 ----------

const said = { export: h('p', { class: 'said', role: 'status' }), import: h('p', { class: 'said', role: 'status' }), file: h('p', { class: 'said', role: 'status' }), roster: h('p', { class: 'said', role: 'status' }), finish: h('p', { class: 'said', role: 'status' }) };
let rosterText: HTMLTextAreaElement;

function buildRecords() {
  const save = (kind: string, ext: string, text: string, type: string) => {
    const d = new Date();
    const p2 = (n: number) => String(n).padStart(2, '0');
    const t = (mirror.state?.cls.title || '수업').replace(/[\\/:*?"<>|\s]+/g, '_');
    const name = `별헤는밤_${t}_${kind}_${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}.${ext}`;
    said.export.textContent = downloadFile(name, text, type) ? `저장했습니다: ${name}` : '파일을 저장하지 못했습니다.';
  };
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

  const finish = async (keep: boolean) => {
    const ok = keep
      ? await ask(['수업을 마치고 새 수업을 시작할까요?', '지금까지의 기록은 이 컴퓨터의 기록 폴더에 파일로 남습니다. 접속해 있는 학생은 들어가기 화면으로 돌아갑니다. 명단은 그대로 둡니다.'], '수업 마치기')
      : await ask([`학생 ${students.length}명의 기록을 지울까요?`, '이 컴퓨터에 파일로 남기지 않고 모두 지웁니다. 되돌릴 수 없습니다. 필요하면 먼저 [표로 저장]이나 [전체 저장]을 하세요.'], '기록 지우기', true);
    if (!ok) return;
    selected = null;
    await act(async () => {
      const { file } = await post('finish', { keep });
      said.finish.textContent = file ? `수업을 마쳤습니다. 기록 파일: ${String(file)}` : '기록을 지우고 새 수업을 시작했습니다.';
    });
  };

  $('records').append(
    h('div', { class: 'box' }, h('h2', {}, '기록 내보내기'),
      h('p', { class: 'hint' }, '표는 엑셀에서 바로 열립니다. 미션 표는 한 줄이 한 번의 시도입니다.'),
      h('div', { class: 'acts' },
        btn('미션 기록 표로 저장 (CSV)', () => {
          const used = missionsInUse(students);
          for (const m of used) save(m.id, 'csv', runsToCsv(m, runs(m.id)), 'text/csv;charset=utf-8');
        }),
        btn('다른 실습 표로 저장 (CSV)', () => save('실습', 'csv', labsToCsv(students), 'text/csv;charset=utf-8')),
        btn('전체 저장 (JSON)', () => save('전체기록', 'json', JSON.stringify({
          format: 'bhnb-class', formatVersion: 1, app: mirror.state!.app, cls: mirror.state!.cls, endedAt: null, roster: mirror.state!.roster,
          students: students.map(({ group, name, joinedAt, runs: r, labs }) => ({ group, name, joinedAt, runs: r, labs })),
        }, null, 1), 'application/json'))),
      said.export),
    h('div', { class: 'box' }, h('h2', {}, '학생 파일 불러오기'),
      h('p', { class: 'hint' }, '연결이 안 되어 파일로 낸 학생의 기록을 더합니다. 여러 파일을 한 번에 고를 수 있고, 같은 파일을 또 골라도 겹치지 않습니다. 앞 수업의 기록 파일도 열 수 있습니다.'),
      files, said.import),
    h('div', { class: 'box' }, h('h2', {}, '인터넷·와이파이 없이 쓸 학생용 파일'),
      h('p', { class: 'hint' }, '위에서 고른 활동과 잠금이 들어간 파일 하나를 만듭니다. USB로 나눠 주면 더블클릭으로 열리고, 학생은 끝날 때 자기 기록을 파일로 냅니다.'),
      btn('학생용 파일 만들기', () => void act(async () => {
        const html = await studentFile({ title: title.value, activity: activity.value || null, locked: lock.checked });
        const name = `별헤는밤_수업용_${(title.value || activityLabel(activity.value || null)).replace(/[\\/:*?"<>|\s]+/g, '_')}.html`;
        said.file.textContent = downloadFile(name, html, 'text/html;charset=utf-8') ? `만들었습니다: ${name} (${activityLabel(activity.value || null)}${activity.value && lock.checked ? ', 잠금' : ''})` : '파일을 저장하지 못했습니다.';
      })),
      said.file),
    h('div', { class: 'box' }, h('h2', {}, '명단 (선택)'),
      h('p', { class: 'hint' }, '한 줄에 한 명씩 "3조 별하나"처럼 쓰거나 엑셀에서 조와 이름 두 칸을 복사해 붙입니다. 아직 안 들어온 학생과 잘못 쓴 이름을 찾는 데만 쓰고, 학생 화면에는 나가지 않습니다.'),
      rosterText,
      btn('명단 저장', () => void act(async () => {
        const { count } = await post('roster', { text: rosterText.value });
        said.roster.textContent = `${String(count)}명을 저장했습니다.`;
        drawnRoster = '';
      })),
      said.roster),
    h('div', { class: 'box' }, h('h2', {}, '수업 마치기'),
      h('p', { class: 'hint' }, '학생 이름과 글이 들어 있으니 필요 없어진 기록은 지워 주세요. 남긴 파일은 기록 폴더에서 직접 지우면 됩니다.'),
      h('div', { class: 'acts' }, btn('기록을 남기고 마치기', () => void finish(true), { class: 'primary' }), btn('기록을 지우고 마치기', () => void finish(false), { class: 'danger' })),
      said.finish),
  );
}
let drawnRoster = '';
function renderRecords() {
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
async function poll() {
  clearTimeout(timer);
  try {
    await mirror.pull();
    offline = false;
    students = merge(mirror.state!.students, mirror.records);
    refreshAliases();
    render();
  } catch (err) {
    if (err instanceof ApiFailure && err.code === 'unauthorized') return showLogin('수업 서버를 다시 켠 것 같습니다. 번호를 한 번 더 넣어 주세요.');
    offline = true;
    if (mirror.state) renderTop();
  }
  timer = window.setTimeout(() => void poll(), POLL_MS);
}

/** 조작을 보내고 바로 새 상태를 받는다 */
async function act(fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch (err) {
    if (err instanceof ApiFailure && err.code === 'unauthorized') return showLogin('번호를 다시 넣어 주세요.');
    await ask(['보내지 못했습니다.', err instanceof ApiFailure && err.code === 'offline' ? '수업 서버가 켜져 있는지 확인하세요.' : '다시 한 번 눌러 보세요.']);
  }
  await poll();
}

const LOGIN_ERRORS: Record<string, string> = { 'bad-pin': '번호가 맞지 않습니다.', 'too-many-tries': '너무 여러 번 틀렸습니다. 1분 뒤에 다시 해 주세요.', offline: '수업 서버에 연결하지 못했습니다.' };
function showLogin(note = '') {
  clearTimeout(timer);
  signOut();
  $('app').hidden = true;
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
  $('login').hidden = true;
  await poll();
  if (!mirror.state) {
    if (signedIn()) showLogin('수업 서버에 연결하지 못했습니다.');
    return;
  }
  const { activity: a, locked } = mirror.state.cls;
  activity.value = a ?? '';
  if (a) lock.checked = locked;
  syncOpen();
  $('app').hidden = false;
  teacherNotes = await fetchNotes().catch(() => ({}));
  render();
}
$<HTMLFormElement>('login').addEventListener('submit', (e) => {
  e.preventDefault();
  void enter($<HTMLInputElement>('pin').value.trim());
});

buildRecords();
// 수업 서버가 연 첫 화면은 주소에 번호가 들어 있다. 읽고 바로 지운다
const pin = /^#pin=(\d{6})$/.exec(location.hash)?.[1];
if (location.hash) history.replaceState(null, '', location.pathname);
if (pin) void enter(pin);
else if (signedIn()) void start();
else showLogin();
