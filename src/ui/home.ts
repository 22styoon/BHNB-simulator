// 활동 고르기: 처음 열면 나오는 화면. 학생 등록(조와 이름)과 모든 활동이 한곳에 있다.
import { ACTIVITY_GROUPS } from '../classroom/activities';
import { ONLINE, privacyNote } from '../classroom/class-ui';
import { GROUP_MAX, NAME_MAX, showCode } from '../classroom/protocol';
import { h } from './dom';
import { GUIDES } from './guide';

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

const SECTIONS: Record<string, { title: string; lead: string }> = {
  미션: { title: '미션', lead: '먼저 예측하고, 실험으로 확인해요' },
  'A 천문 현상': { title: '천문 현상', lead: '하늘과 우주를 나란히 놓고 움직임을 봐요' },
  'B 망원경': { title: '망원경', lead: '원리를 알고, 조립하고, 들여다봐요' },
  'C 천체 사진': { title: '천체 사진', lead: '계획부터 측정까지 차례로 이어져요' },
  'D 모형 실험': { title: '모형 실험', lead: '조건을 바꿔 가며 까닭을 찾아요' },
};
const MISSION_ASK: Record<string, string> = {
  'mission/coord-01': '적위가 양수인 별은 꼭 북쪽 하늘에 있을까?',
  'mission/coord-02': '좌표만 보고 별을 찾을 수 있을까?',
  'mission/coord-03': '이 관측 기록, 어디가 틀렸을까?',
  'mission/diurnal-01': '모든 별은 뜨고 질까?',
};

export function setupHome(dialog: HTMLDialogElement, host: HomeHost): Home {
  let first = false;

  // ---------- 왼쪽: 무엇을 하는 곳인지, 학생 등록 ----------
  const close = h('button', { type: 'button', class: 'home-close' });
  close.addEventListener('click', () => dialog.close());

  const group = h('select', { id: 'home-group' }) as HTMLSelectElement;
  group.add(new Option('조 없음', ''));
  for (let g = 1; g <= GROUP_MAX; g++) group.add(new Option(`${g}조`, String(g)));
  const name = h('input', { type: 'text', id: 'home-name', maxlength: NAME_MAX, autocomplete: 'off', spellcheck: 'false', placeholder: '별명도 괜찮아요' }) as HTMLInputElement;
  const code = h('input', { type: 'text', id: 'home-code', inputmode: 'numeric', maxlength: 12, autocomplete: 'off', placeholder: '숫자 여덟 자리' }) as HTMLInputElement;
  const enter = h('button', { type: 'submit', class: 'home-enter', disabled: true }, '학생으로 시작하기') as HTMLButtonElement;
  const where = h('p', { class: 'home-small' });
  const problem = h('p', { class: 'home-problem', role: 'alert' });
  const form = h('form', { class: 'home-form' },
    h('h3', {}, '수업에 참여하나요?'),
    h('p', {}, ONLINE ? '선생님이 알려 준 수업 코드와 조, 이름을 써요. 코드가 없으면 비워 두세요.' : '조와 이름을 쓰면 한 일이 모이고, 끝날 때 선생님께 낼 수 있어요.'),
    ONLINE && h('div', { class: 'home-fields' }, h('label', { class: 'grow home-code' }, '수업 코드', code)),
    h('div', { class: 'home-fields' }, h('label', {}, '조', group), h('label', { class: 'grow' }, '이름 또는 별명', name)),
    problem,
    enter,
    where);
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

  // 글로 읽는 사용 안내는 위쪽 막대에 늘 있다. 여기서는 화면을 직접 짚어 준다
  const tourBtn = h('button', { type: 'button', title: '화면의 각 부분을 차례로 짚어 줘요' }, '화면 안내');
  const teacherBtn = h('button', { type: 'button' }, '선생님 안내');
  tourBtn.addEventListener('click', () => {
    dialog.close();
    host.tour();
  });
  teacherBtn.addEventListener('click', () => host.help(true));

  const staffTitle = h('b', {});
  const staffNote = h('span', {});
  const staff = host.staffUrl === null ? null : h('a', { class: 'home-staff', href: host.staffUrl }, staffTitle, staffNote);

  const left = h('div', { class: 'home-side' },
    h('p', { class: 'home-brand' }, '별 헤는 밤 · 가상 천문대'),
    h('h2', { id: 'home-title' }, '무엇이 궁금한가요?'),
    h('p', { class: 'home-lead' }, '궁금한 질문을 누르면 바로 해 볼 수 있어요.'),
    form, badge, staff,
    h('div', { class: 'home-links' }, close, tourBtn, teacherBtn));

  // ---------- 오른쪽: 질문으로 고르는 활동 ----------
  const marks = new Map<string, HTMLElement>();
  const list = h('div', { class: 'home-list' }, ...ACTIVITY_GROUPS.map((g) => {
    const s = SECTIONS[g.label];
    // 'B'처럼 모듈 전체를 가리키는 것은 수업 잠금에만 쓴다
    const items = g.items.filter((a) => GUIDES[a.id] || MISSION_ASK[a.id]);
    return h('section', {}, h('h3', {}, s.title, h('small', {}, s.lead)), ...items.map((a) => {
      const mark = h('span', { class: 'home-mark' });
      marks.set(a.id, mark);
      const b = h('button', { type: 'button', class: 'home-item', 'data-go': a.id },
        h('span', { class: 'home-ask' }, MISSION_ASK[a.id] ?? GUIDES[a.id].ask), h('span', { class: 'home-name' }, a.label), mark);
      b.addEventListener('click', () => {
        dialog.close();
        host.go(a.id);
      });
      return b;
    }));
  }), h('p', { class: 'home-small' }, h('span', { class: 'home-mark on' }, '기록'), ' 표시가 있는 활동은 예측과 결과가 저장돼요.'));

  dialog.append(left, list);
  dialog.setAttribute('aria-labelledby', 'home-title');
  dialog.addEventListener('close', () => host.toggled());

  function sync(): void {
    const s = host.student();
    // 앞 학생이 나간 뒤 다음 학생에게 이름과 코드가 남아 있지 않게. 이 창이 닫힌 사이에 들어갔을 수도 있다
    if (s && (name.value || code.value || group.value)) {
      group.value = name.value = code.value = '';
      ready();
    }
    if (!dialog.open) return;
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
      dialog.scrollTop = 0;
      sync();
      host.toggled();
    },
    close: () => dialog.close(),
    sync,
  };
}
