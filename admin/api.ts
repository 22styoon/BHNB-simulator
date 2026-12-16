// 수업 서버와 이야기하는 곳. 열쇠는 이 탭에만 둔다 (탭을 닫으면 사라진다).
// 교실 안의 수업 서버면 같은 주소의 ../api/admin, 인터넷 수업이면 수업 코드마다 따로 있는 방에 묻는다.
import { ApiFailure, browserLink, type ClassLink } from '../src/classroom/link';
import { markClass, studentFileConfig } from '../src/classroom/mark';
import {
  STAFF_CODE as CODE, STAFF_KEY as KEY,
  type AdminState, type ApiError, type NewClass, type StaffSession, type StudentRecords, type TeacherNotes,
} from '../src/classroom/protocol';

export { ApiFailure };
/** 인터넷 수업용으로 빌드한 관리자 페이지인가 */
export const ONLINE = !!__CLASS_SERVER__;

let key = sessionStorage.getItem(KEY) ?? '';
let code = ONLINE ? sessionStorage.getItem(CODE) ?? '' : '';
let link: ClassLink | null = null;
let onPush = () => {};
/** 서버가 '바뀌었다'고 알리면 부를 함수 */
export const whenPushed = (fn: () => void) => void (onPush = fn);

/** 인터넷 수업의 실시간 연결이 살아 있는가. 막힌 망에서는 요청을 하나씩 보낸다 */
export const realtime = () => !!link?.live;

export const signedIn = () => !!key && (!ONLINE || !!code);
export function signOut(): void {
  key = code = '';
  link?.close();
  link = null;
  sessionStorage.removeItem(KEY);
  sessionStorage.removeItem(CODE);
}
function keep(session: { key: string; code?: string }): void {
  key = session.key;
  sessionStorage.setItem(KEY, key);
  if (!session.code) return;
  code = session.code;
  sessionStorage.setItem(CODE, code);
}

async function local(path: string, body?: unknown): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`../api/admin/${path}`, {
      method: body === undefined ? 'GET' : 'POST', cache: 'no-store', signal: AbortSignal.timeout(path === 'import' ? 60_000 : 8000),
      headers: { authorization: `Bearer ${key}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiFailure('offline');
  }
  if (!res.ok) throw new ApiFailure(((await res.json().catch(() => ({}))) as { error?: ApiError }).error ?? 'bad-request');
  return res;
}
const online = <T>(path: string, body: unknown, often = false): Promise<T> => {
  link ??= browserLink(__CLASS_SERVER__, code, () => onPush());
  return link.call<T>(`admin/${path}`, body, { key, often, timeout: path === 'import' ? 60_000 : 8000 });
};
const json = async <T>(path: string, body?: unknown): Promise<T> => (ONLINE ? online<T>(path, body ?? {}) : ((await local(path, body)).json() as Promise<T>));

/** 교실 수업 서버: 검은 창에 나온 번호로 */
export async function signIn(pin: string): Promise<void> {
  keep(await json<{ key: string }>('login', { pin }));
}
/** 인터넷 수업: 강사 암호나 조교 코드로 */
export async function enterClass(classCode: string, pass: string, name: string): Promise<void> {
  signOut();
  const door = browserLink(__CLASS_SERVER__, classCode, () => {});
  const s = await door.call<StaffSession>('admin/login', { key: pass, name });
  keep({ key: s.token, code: classCode });
}
/** 인터넷 수업을 새로 연다 */
export async function openClass(title: string, pass: string, name: string): Promise<void> {
  signOut();
  let res: Response;
  try {
    res = await fetch(`${__CLASS_SERVER__}/classes`, {
      method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(15_000), headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title, pass, name }),
    });
  } catch {
    throw new ApiFailure('offline');
  }
  const made = (await res.json().catch(() => ({}))) as NewClass & { error?: ApiError };
  if (!res.ok) throw new ApiFailure(made.error ?? 'bad-request');
  keep({ key: made.token, code: made.code });
}

export const post = (path: 'class' | 'student' | 'roster' | 'import' | 'finish' | 'staff' | 'leave', body: unknown) => json<Record<string, unknown>>(path, body);
export const notes = () => json<TeacherNotes>('notes');
export async function studentFile(body: Record<string, unknown>): Promise<string> {
  if (!ONLINE) return (await local('student-file', body)).text();
  // 인터넷 수업 서버에는 앱이 없다. 이 페이지 옆에 올라가 있는 파일 하나짜리 앱에 적어 넣는다
  const res = await fetch('../BHNB-simulator.html').catch(() => null);
  if (!res?.ok) throw new ApiFailure('offline');
  return markClass(await res.text(), studentFileConfig(body));
}

/** 서버 상태의 사본. 기록은 바뀐 학생 것만 받아 합친다 */
export class Mirror {
  state: (AdminState & { problem?: string }) | null = null;
  readonly records = new Map<string, StudentRecords>();

  async pull(): Promise<void> {
    const old = this.state;
    const epoch = old?.epoch ?? '';
    const since = old?.rev ?? 0;
    const next = ONLINE ? await online<AdminState>('state', { epoch, since }, true)
      : await json<AdminState & { problem?: string }>(`state?epoch=${encodeURIComponent(epoch)}&since=${since}`);
    if (next.epoch !== old?.epoch) this.records.clear();
    for (const r of next.records) this.records.set(r.id, r);
    const ids = new Set(next.students.map((s) => s.id));
    for (const id of [...this.records.keys()]) if (!ids.has(id)) this.records.delete(id);
    this.state = next;
  }
  clear(): void {
    this.state = null;
    this.records.clear();
  }
}
