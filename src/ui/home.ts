// 활동 고르기: 처음 열면 나오는 화면. 오늘의 질문 하나를 크게 걸고, 그 아래에 학생 등록(조와 이름)과 모든 활동의 차례를 둔다.
import { ACTIVITY_GROUPS } from '../classroom/activities';
import { ONLINE, privacyNote } from '../classroom/class-ui';
import { GROUP_MAX, NAME_MAX, showCode } from '../classroom/protocol';
import { h } from './dom';
import { GUIDES } from './guide';
import { askLines, dayNumber, questionOfDay } from './today';
import { themeButton } from './theme';
import { dotKey, tonightSky } from './tonight';
import './home-screen.css';

export interface HomeStudent {
  label: string;
  /** 기록이 어디로 가는지 한 줄 */
  note: string;
  records: number;
  /** 기록을 파일로 낼 수 있는가 (수업 서버와 이어져 있으면 저절로 간다) */
  canSave: boolean;
}
export interface HomeHost {
  go(screen: string): void;
  /** 학생으로 등록한다. 수업 코드를 쓰면 인터넷 수업에 들어간다. 안 되면 까닭을 돌려준다 */
  join(group: number | null, name: string, code: string): Promise<string | null>;
  /** 등록한 학생. 없으면 null */
  student(): HomeStudent | null;
  /** 이 탭에서 등록했다가 끊긴 학생. 다시 쓰지 않게 칸을 채워 둔다 */
  last(): { group: number | null; name: string; code: string } | null;
  saveFile(): void;
  leave(): void;
  missionState(id: string): string;
  help(forTeacher: boolean): void;
  /** 화면 안내: 화면의 각 부분을 차례로 짚는다 (활동 고르기를 닫은 뒤) */
  tour(): void;
  /** 열리거나 닫힘 */
  toggled(): void;
  /** 기록을 저장할 수 있는 브라우저인가 (시크릿 창이 아닌가) */
  persistent: boolean;
  /** 강사와 조교가 들어가는 관리자 페이지의 주소. 인터넷 수업이 없는 앱이면 null */
  staffUrl: string | null;
  /** 이 탭에서 관리하다 나온 수업의 코드. 없으면 빈 글 */
  staffCode(): string;
}
export interface Home {
  readonly isOpen: boolean;
  open(first?: boolean): void;
  close(): void;
  sync(): void;
}

const SECTIONS: Record<string, string> = {
  미션: '미션',
  'A 천문 현상': '천문 현상',
  'B 망원경': '망원경',
  'C 천체 사진': '천체 사진',
  'D 모형 실험': '모형 실험',
};
/** 앞 활동의 결과를 이어서 쓰는 묶음 */
const IN_ORDER = 'C 천체 사진';
const MISSION_ASK: Record<string, string> = {
  'mission/coord-01': '적위가 양수인 별은 반드시 북쪽 하늘에 있을까?',
  'mission/coord-02': '좌표만 보고 별을 찾을 수 있을까?',
  'mission/coord-03': '이 관측 기록, 어디가 틀렸을까?',
  'mission/diurnal-01': '모든 별은 뜨고 질까?',
};

export function setupHome(dialog: HTMLDialogElement, host: HomeHost): Home {
  let first = false;

  // ---------- 맨 윗줄 ----------
  const close = h('button', { type: 'button', class: 'home-close' });
  close.addEventListener('click', () => dialog.close());

  // 글로 읽는 사용 안내는 위쪽 막대에 늘 있다. 여기서는 화면을 직접 짚어 준다
  const tourBtn = h('button', { type: 'button', title: '화면의 각 부분을 차례로 짚어 줘요' }, '화면 안내');
  const teacherBtn = h('button', { type: 'button' }, '선생님 안내');
  tourBtn.addEventListener('click', () => {
    dialog.close();
    host.tour();
  });
  teacherBtn.addEventListener('click', () => host.help(true));
  const top = h('header', { class: 'home-top' },
    h('p', { class: 'home-brand' }, h('b', {}, '별 헤는 밤'), ' ', h('span', {}, '가상 천문대')),
    h('div', { class: 'home-links' }, close, themeButton(h('button', { type: 'button' }, '색 반전') as HTMLButtonElement), tourBtn, teacherBtn));

  // ---------- 오늘의 질문과 오늘 밤하늘 ----------
  const date = h('p', { class: 'home-date' });
  const title = h('h2', { id: 'home-title' });
  /** 그 질문을 다루는 단원과 활동의 이름 */
  const unitName = h('span', {});
  const activityName = h('b', {});
  const openToday = h('button', { type: 'button', class: 'home-today' }, '이 활동 열기');
  const sky = h('div', { class: 'home-sky-map', role: 'img' });
  const question = h('section', { class: 'home-question' }, date, title, openToday, h('p', { class: 'home-first' }, unitName, ' ', activityName));
  const key = h('span', { class: 'home-sky-key' });
  const figure = h('figure', { class: 'home-sky' }, sky,
    h('figcaption', {}, key, h('span', {}, '오늘 밤 9시 서울 하늘.'), ' ', h('span', {}, '점이 클수록 밝은 별이에요.')));

  // ---------- 수업 참여 ----------
  const group = h('select', { id: 'home-group' }) as HTMLSelectElement;
  group.add(new Option('조 없음', ''));
  for (let g = 1; g <= GROUP_MAX; g++) group.add(new Option(`${g}조`, String(g)));
  const name = h('input', { type: 'text', id: 'home-name', maxlength: NAME_MAX, autocomplete: 'off', spellcheck: 'false', placeholder: '별명도 괜찮아요' }) as HTMLInputElement;
  const code = h('input', { type: 'text', id: 'home-code', inputmode: 'numeric', maxlength: 12, autocomplete: 'off', placeholder: '숫자 여덟 자리' }) as HTMLInputElement;
  const enter = h('button', { type: 'submit', class: 'home-enter', disabled: true }, '학생으로 시작하기') as HTMLButtonElement;
  const where = h('p', { class: 'home-small' });
  const problem = h('p', { class: 'home-problem', role: 'alert' });
  const form = h('form', { class: 'home-form' },
    h('div', { class: 'home-join' },
      h('h3', {}, '수업에 참여하나요?'),
      ONLINE ? h('p', {}, h('span', {}, '선생님이 알려 준 수업 코드와 조, 이름을 써요.'), ' ', h('span', {}, '코드가 없으면 비워 두세요.'))
        : h('p', {}, '조와 이름을 쓰면 한 일이 모이고, 끝날 때 선생님께 낼 수 있어요.')),
    h('div', { class: 'home-fields' },
      ONLINE && h('label', { class: 'home-code' }, '수업 코드', code),
      h('label', { class: 'home-group' }, '조', group),
      h('label', { class: 'home-nick' }, '이름 또는 별명', name),
      enter),
    h('div', { class: 'home-notes' }, problem, where));
  const ready = () => {
    enter.disabled = !name.value.trim();
    enter.textContent = code.value.trim() ? '수업에 들어가기' : '학생으로 시작하기';
    where.textContent = !host.persistent ? '지금은 기록이 저장되지 않아요. 시크릿 창이면 닫고 보통 창으로 열어 주세요.'
      : code.value.trim() ? privacyNote('online')
      // 코드 칸이 있는 앱에서 "인터넷으로 나가지 않아요"라고만 하면 인터넷 수업이 안 되는 것처럼 읽힌다
      : ONLINE ? '수업 코드 없이 시작하면 이 컴퓨터에만 저장돼요.' : '이 컴퓨터에만 저장되고 인터넷으로 나가지 않아요.';
  };
  for (const el of [name, code]) el.addEventListener('input', () => {
    problem.textContent = '';
    ready();
  });
  ready();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    enter.disabled = true;
    const why = await host.join(group.value ? Number(group.value) : null, name.value, code.value);
    ready();
    problem.textContent = why ?? '';
    if (why) return (/코드/.test(why) ? code : name).focus();
    name.value = code.value = '';
    ready();
    sync();
    dialog.querySelector<HTMLElement>('.home-item')?.focus({ preventScroll: true });
  });

  const who = h('strong', {});
  const note = h('p', {});
  const save = h('button', { type: 'button' }, '내 기록 파일로 저장') as HTMLButtonElement;
  const leave = h('button', { type: 'button' }, '나가기');
  save.addEventListener('click', () => host.saveFile());
  leave.addEventListener('click', () => host.leave());
  const badge = h('div', { class: 'home-student', hidden: true }, who, note, h('div', { class: 'home-acts' }, save, leave));

  const staffTitle = h('b', {});
  const staffNote = h('span', {});
  const staff = host.staffUrl === null ? null : h('a', { class: 'home-staff', href: host.staffUrl }, staffTitle, staffNote);

  const strip = h('div', { class: 'home-class' }, form, badge, staff);

  // ---------- 차례: 질문으로 고르는 활동 ----------
  const marks = new Map<string, HTMLElement>();
  const items = new Map<string, HTMLElement>();
  const labels = new Map<string, [unit: string, activity: string]>();
  const todayNote = h('span', { class: 'home-now' }, '오늘의 질문');
  const list = h('div', { class: 'home-list' }, ...ACTIVITY_GROUPS.map((g) => {
    const missions = g.label === '미션';
    // 'B'처럼 모듈 전체를 가리키는 것은 수업 잠금에만 쓴다
    const entries = g.items.filter((a) => GUIDES[a.id] || MISSION_ASK[a.id]).map((a) => {
      const mark = h('span', { class: 'home-mark' });
      marks.set(a.id, mark);
      const b = h('button', { type: 'button', class: 'home-item', 'data-go': a.id },
        h('span', { class: 'home-ask' }, MISSION_ASK[a.id] ?? GUIDES[a.id].ask), ' ',
        h('span', { class: 'home-line' }, h('span', { class: 'home-name' }, a.label), ' ', mark));
      items.set(a.id, b);
      labels.set(a.id, [SECTIONS[g.label], a.label]);
      b.addEventListener('click', () => {
        dialog.close();
        host.go(a.id);
      });
      return b;
    });
    return h('section', { class: missions ? 'home-missions' : undefined },
      h('h3', {}, SECTIONS[g.label], g.label === IN_ORDER && ' ', g.label === IN_ORDER && h('span', {}, '차례로 이어져요')), ...entries);
  }), h('p', { class: 'home-small home-end' }, h('span', { class: 'home-mark on' }, '기록'), ' 표시가 있는 활동은 한 일이 저장돼요.'));

  dialog.append(top, question, figure, strip, list);
  dialog.setAttribute('aria-label', '활동 고르기');
  dialog.tabIndex = -1;
  dialog.addEventListener('close', () => host.toggled());

  /** 지금 걸려 있는 질문의 날짜와 활동 */
  let day = NaN;
  let today = '';
  openToday.addEventListener('click', () => {
    dialog.close();
    host.go(today);
  });

  /** 밤하늘을 놓인 크기 그대로 그린다. 크기가 바뀌면 이름의 자리도 다시 골라야 한다 */
  let skySize = 0;
  let skyTimer = 0;
  function drawSky(): void {
    const size = Math.floor(sky.clientWidth);
    if (!size || size === skySize) return;
    skySize = size;
    const { svg, names, planets } = tonightSky(new Date(), size);
    sky.innerHTML = svg;
    key.innerHTML = dotKey(size, planets);
    sky.setAttribute('aria-label', `오늘 밤 9시 서울 하늘 그림. 이름을 적은 천체: ${names.join(', ')}`);
  }
  // 창을 끌어 늘이는 동안에는 있던 그림을 늘여 두고, 멈추면 다시 그린다
  new ResizeObserver(() => {
    clearTimeout(skyTimer);
    if (skySize) skyTimer = window.setTimeout(drawSky, 150);
    else drawSky();
  }).observe(sky);

  /** 날짜가 바뀌었을 때만 질문과 밤하늘을 다시 만든다 */
  function turnDay(): void {
    const now = new Date();
    if (dayNumber(now) === day) return;
    day = dayNumber(now);
    items.get(today)?.classList.remove('today');
    today = questionOfDay(now);
    items.get(today)!.classList.add('today');
    items.get(today)!.querySelector('.home-line')!.append(' ', todayNote);
    date.textContent = `${now.getMonth() + 1}월 ${now.getDate()}일의 질문`;
    const [one, two] = askLines(today);
    title.replaceChildren(h('span', {}, one), ' ', h('span', {}, two));
    [unitName.textContent, activityName.textContent] = labels.get(today)!;
    skySize = 0;
    drawSky();
  }
  // 켜 둔 채 하룻밤을 넘긴 화면이 어제 날짜로 남지 않게
  document.addEventListener('visibilitychange', () => dialog.open && turnDay());
  setInterval(() => dialog.open && turnDay(), 60_000);

  function sync(): void {
    const s = host.student();
    // 앞 학생이 나간 뒤 다음 학생에게 이름과 코드가 남아 있지 않게. 이 창이 닫힌 사이에 들어갔을 수도 있다
    if (s && (name.value || code.value || group.value)) {
      group.value = name.value = code.value = '';
      ready();
    }
    if (!dialog.open) return;
    turnDay();
    form.hidden = !!s;
    const managing = host.staffCode();
    // 수업에 들어온 학생에게는 필요 없다. 학생 화면을 시험해 보는 강사에게는 돌아갈 길로 남긴다
    if (staff) staff.hidden = !!s && !managing;
    staffTitle.textContent = managing ? '수업 관리로 돌아가기' : '강사·조교 들어가기';
    staffNote.textContent = managing ? `수업 코드 ${showCode(managing)}` : '수업을 열거나 함께 관리해요';
    const last = s ? null : host.last();
    if (last && !name.value) {
      group.value = last.group ? String(last.group) : '';
      name.value = last.name;
      code.value = last.code ? showCode(last.code) : '';
      ready();
    }
    badge.hidden = !s;
    if (s) {
      who.textContent = s.label;
      note.textContent = s.note;
      save.hidden = !s.canSave;
      save.disabled = !s.records;
    }
    close.textContent = first ? '그냥 둘러보기' : '하던 화면으로';
    for (const [id, el] of marks) {
      const state = id.startsWith('mission/') ? host.missionState(id.slice(8)) : '';
      el.textContent = state || (GUIDES[id]?.records || id.startsWith('mission/') ? '기록' : '');
      el.classList.toggle('on', !!el.textContent);
      el.classList.toggle('done', !!state);
      el.classList.toggle('doing', state === '하던 중');
    }
  }

  return {
    get isOpen() {
      return dialog.open;
    },
    open(atStart = false) {
      if (dialog.open) return;
      first = atStart;
      dialog.showModal();
      // 첫 단추로 초점이 가면 [그냥 둘러보기]에 테두리가 생겨 질문보다 먼저 보인다
      dialog.focus({ preventScroll: true });
      dialog.scrollTop = 0;
      sync();
      host.toggled();
    },
    close: () => dialog.close(),
    sync,
  };
}
