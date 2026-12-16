// 수업 서버와 이야기하는 곳. 열쇠는 이 탭에만 둔다 (탭을 닫으면 사라진다).
import type { AdminState, ApiError, StudentRecords, TeacherNotes } from '../src/classroom/protocol';

const KEY = 'bhnb.admin.key';
export class ApiFailure extends Error {
  constructor(readonly code: ApiError | 'offline') {
    super(code);
  }
}

let key = sessionStorage.getItem(KEY) ?? '';
export const signedIn = () => !!key;
export function signOut(): void {
  key = '';
  sessionStorage.removeItem(KEY);
}

async function call(path: string, body?: unknown): Promise<Response> {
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
const json = async <T>(path: string, body?: unknown) => (await call(path, body)).json() as Promise<T>;

export async function signIn(pin: string): Promise<void> {
  key = (await json<{ key: string }>('login', { pin })).key;
  sessionStorage.setItem(KEY, key);
}
export const post = (path: 'class' | 'student' | 'roster' | 'import' | 'finish', body: unknown) => json<Record<string, unknown>>(path, body);
export const notes = () => json<TeacherNotes>('notes');
export const studentFile = async (body: unknown) => (await call('student-file', body)).text();

/** 서버 상태의 사본. 기록은 바뀐 학생 것만 받아 합친다 */
export class Mirror {
  state: (AdminState & { problem?: string }) | null = null;
  readonly records = new Map<string, StudentRecords>();

  async pull(): Promise<void> {
    const old = this.state;
    const next = await json<AdminState & { problem?: string }>(`state?epoch=${encodeURIComponent(old?.epoch ?? '')}&since=${old?.rev ?? 0}`);
    if (next.epoch !== old?.epoch) this.records.clear();
    for (const r of next.records) this.records.set(r.id, r);
    const ids = new Set(next.students.map((s) => s.id));
    for (const id of [...this.records.keys()]) if (!ids.has(id)) this.records.delete(id);
    this.state = next;
  }
}
