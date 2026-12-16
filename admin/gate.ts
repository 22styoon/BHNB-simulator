// 인터넷 수업의 들어가기 화면: 조교 링크로 들어오기, 코드로 들어오기, 새 수업 열기.
import { NAME_MAX, cleanCode, showCode, type Invite } from '../src/classroom/protocol';
import { h } from '../src/ui/dom';
import { ApiFailure, enterClass, openClass } from './api';

const ERRORS: Record<string, string> = {
  'bad-pass': '강사 암호나 조교 코드가 맞지 않습니다.',
  'bad-name': '이름을 써 주세요.',
  'no-class': '그 코드의 수업이 없습니다. 숫자를 확인하세요. 이미 마쳤거나 오래되어 지워졌을 수도 있습니다.',
  'too-many-tries': '너무 여러 번 틀렸습니다. 1분 뒤에 다시 해 주세요.',
  'not-ready': '수업 서버에 강사 암호(LEAD_PASS)가 아직 없거나 너무 짧습니다. 배포 안내를 확인하세요.',
  offline: '수업 서버에 연결하지 못했습니다. 인터넷을 확인하세요.',
};
/** 다음에 들어올 때 다시 쓰지 않게 이름과 수업 코드만 남긴다. 암호는 남기지 않는다 */
const LAST = 'bhnb.admin.last';

export interface Gate {
  show(note?: string, invite?: Invite | null): void;
  /** 로그인은 되어 있는데 서버에 닿지 않을 때. 열쇠를 지우지 않고 기다린다 */
  wait(leave: () => void): void;
}
export function rememberClass(name: string, code: string): void {
  try {
    localStorage.setItem(LAST, JSON.stringify({ name, code }));
  } catch {
    /* 다음에 다시 쓴다 */
  }
}
export function setupGate(root: HTMLElement, entered: () => Promise<void>): Gate {
  const readLast = (): { name: string; code: string } => {
    try {
      const v = JSON.parse(localStorage.getItem(LAST) ?? '{}') as { name?: unknown; code?: unknown };
      return { name: typeof v.name === 'string' ? v.name : '', code: cleanCode(v.code) };
    } catch {
      return { name: '', code: '' };
    }
  };
  const field = (label: string, id: string, attrs: Record<string, string | number> = {}) => {
    const input = h('input', { id, autocomplete: 'off', ...attrs }) as HTMLInputElement;
    return { input, row: h('label', { for: id }, label, input) };
  };

  function show(note = '', invite: Invite | null = null): void {
    const last = readLast();
    const problem = h('p', { class: 'problem', role: 'alert' }, note);
    const invited = !!invite?.key;
    const form = (id: string, title: string, rows: HTMLElement[], hint: string, label: string, primary: boolean, send: () => Promise<void>) => {
      const go = h('button', { type: 'submit', class: primary ? 'primary' : '' }, label) as HTMLButtonElement;
      const f = h('form', { id }, h('h2', {}, title), ...rows, hint && h('p', { class: 'hint' }, hint), go);
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        go.disabled = true;
        problem.textContent = '';
        try {
          await send();
        } catch (err) {
          const why = err instanceof ApiFailure ? err.code : '';
          problem.textContent = invited && why === 'bad-pass' ? '이 조교용 링크는 더 쓸 수 없습니다. 강사에게 새 링크를 받으세요.' : ERRORS[why] ?? '들어가지 못했습니다. 다시 한 번 눌러 보세요.';
          return;
        } finally {
          go.disabled = false;
        }
        await entered();
      });
      return f;
    };

    const name = field('내 이름', 'in-name', { maxlength: NAME_MAX, placeholder: '학생에게도 보입니다' });
    name.input.value = last.name;
    const code = field('수업 코드', 'in-code', { inputmode: 'numeric', maxlength: 12, placeholder: '숫자 여덟 자리' });
    code.input.value = invite ? showCode(invite.code) : last.code ? showCode(last.code) : '';
    const pass = field('조교 코드 또는 강사 암호', 'in-pass', { type: 'password' });
    const enter = form('enter-class', invited ? '수업에 함께하기' : '열려 있는 수업에 들어가기', invited ? [h('p', { class: 'code' }, showCode(invite!.code)), name.row] : [code.row, pass.row, name.row],
      invited ? '받은 링크로 조교로 들어갑니다. 이름은 다른 선생님과, 도움을 요청한 학생에게 보입니다.' : '', '들어가기', true, async () => {
        const c = invited ? invite!.code : cleanCode(code.input.value);
        if (!c) throw new ApiFailure('no-class');
        await enterClass(c, invited ? invite!.key : pass.input.value, name.input.value);
      });

    const title = field('수업 이름', 'new-title', { maxlength: 40, placeholder: '예: 4회차 적도좌표계' });
    const secret = field('강사 암호', 'new-pass', { type: 'password' });
    const who = field('내 이름', 'new-name', { maxlength: NAME_MAX });
    who.input.value = last.name;
    const open = form('open-class', '새 수업 열기', [title.row, secret.row, who.row], '학생에게 알려 줄 수업 코드가 만들어집니다.', '수업 열기', true, async () => {
      await openClass(title.input.value, secret.input.value, who.input.value);
    });

    root.replaceChildren(h('div', { class: 'top' }, h('h1', {}, '수업 관리'), h('a', { class: 'to-lesson', href: '../' }, '수업 화면으로')), problem, h('div', { class: 'gates' }, enter, !invited && open));
    root.hidden = false;
    if (invited) name.input.focus();
  }
  function wait(leave: () => void): void {
    const other = h('button', { type: 'button' }, '다른 수업에 들어가기');
    other.addEventListener('click', leave);
    root.replaceChildren(h('div', { class: 'top' }, h('h1', {}, '수업 관리'), h('a', { class: 'to-lesson', href: '../' }, '수업 화면으로')),
      h('p', { role: 'status' }, '수업 서버에 다시 연결하고 있습니다. 인터넷이 이어지면 하던 수업이 저절로 열립니다.'), h('div', {}, other));
    root.hidden = false;
  }
  return { show, wait };
}
