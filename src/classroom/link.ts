// 인터넷 수업 서버와 주고받는 길. 학생 화면과 관리자 페이지가 함께 쓴다. DOM은 쓰지 않는다.
//
// 평소에는 WebSocket 하나로 주고받고, 서버가 알려 주면(push) 바로 다시 묻는다.
// 학교망이 WebSocket을 막았거나 아직 이어지지 않았으면 같은 내용을 요청 하나씩(HTTP)으로 보낸다.
import type { ApiError } from './protocol';

export class ApiFailure extends Error {
  constructor(readonly code: ApiError | 'offline') {
    super(code);
  }
}

export interface CallOptions {
  /** 강사·조교의 열쇠 */
  key?: string;
  /** 자주 보내는 것만 실시간 연결로 보낸다. 나머지는 요청 하나로 */
  often?: boolean;
  timeout?: number;
}
export interface ClassLink {
  /** 실시간 연결이 살아 있는가 */
  readonly live: boolean;
  call<T>(path: string, body: unknown, options?: CallOptions): Promise<T>;
  /** 탭을 닫을 때: 답을 기다리지 않고 보낸다 */
  last(path: string, body: unknown): void;
  close(): void;
}

/** WebSocket에서 쓰는 것만 (시험에서 흉내 내기 쉽게) */
export interface Socket {
  readyState: number;
  onopen: ((e: never) => void) | null;
  onclose: ((e: never) => void) | null;
  onerror: ((e: never) => void) | null;
  onmessage: ((e: never) => void) | null;
  send(data: string): void;
  close(): void;
}
export interface LinkDeps {
  fetch(url: string, init: RequestInit): Promise<Response>;
  socket(url: string): Socket;
  now(): number;
  /** 서버가 '바뀌었다'고 알림 */
  push(): void;
}

const OPEN = 1;
const TIMEOUT_MS = 6000;
/** 이어지지 않을 때 다시 해 보기까지 기다리는 시간 */
const waitFor = (fails: number) => Math.min(60_000, 1000 * 2 ** fails);

/** base: 'https://수업서버/c/48271936' */
export function openLink(base: string, deps: LinkDeps): ClassLink {
  let socket: Socket | null = null;
  let closed = false;
  let fails = 0;
  let retryAt = 0;
  let n = 0;
  const waiting = new Map<number, { resolve(v: unknown): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout> }>();

  function drop(s: Socket): void {
    if (socket !== s) return;
    socket = null;
    retryAt = deps.now() + waitFor(fails++);
    for (const w of waiting.values()) {
      clearTimeout(w.timer);
      w.reject(new ApiFailure('offline'));
    }
    waiting.clear();
  }
  function connect(): void {
    if (closed || socket || deps.now() < retryAt) return;
    let s: Socket;
    try {
      s = deps.socket(`${base.replace(/^http/, 'ws')}/ws`);
    } catch {
      retryAt = deps.now() + waitFor(fails++);
      return;
    }
    socket = s;
    const opening = setTimeout(() => s.readyState !== OPEN && s.close(), TIMEOUT_MS);
    // 이어지면 다음에 보낼 때를 기다리지 않고 바로 한 번 묻는다: 서버가 이 연결이 누구인지 알아야 알림을 보낼 수 있다
    s.onopen = () => {
      clearTimeout(opening);
      deps.push();
    };
    s.onclose = s.onerror = () => {
      clearTimeout(opening);
      drop(s);
    };
    s.onmessage = (e: { data: unknown }) => {
      let msg: { push?: unknown; n?: number; status?: number; body?: { error?: ApiError } };
      try {
        msg = JSON.parse(String(e.data));
      } catch {
        return;
      }
      if (msg.push) return deps.push();
      const w = waiting.get(msg.n ?? -1);
      if (!w) return;
      waiting.delete(msg.n!);
      clearTimeout(w.timer);
      fails = 0;
      if (msg.status === 200) w.resolve(msg.body);
      else w.reject(new ApiFailure(msg.body?.error ?? 'bad-request'));
    };
  }
  const live = () => socket?.readyState === OPEN;

  function overSocket<T>(path: string, body: unknown, key: string, timeout: number): Promise<T> {
    const s = socket!;
    return new Promise<T>((resolve, reject) => {
      const id = ++n;
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(new ApiFailure('offline'));
        // 답이 없는 연결은 겉으로만 살아 있는 것이다: 버리고 새로 잇는다
        s.close();
        drop(s);
      }, timeout);
      waiting.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      s.send(JSON.stringify({ n: id, path, body, ...(key ? { key } : {}) }));
    });
  }
  async function overHttp<T>(path: string, body: unknown, key: string, timeout: number): Promise<T> {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), timeout);
    try {
      const res = await deps.fetch(`${base}/${path}`, {
        method: 'POST', headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: JSON.stringify(body), signal: stop.signal, cache: 'no-store',
      });
      const data = (await res.json()) as T & { error?: ApiError };
      if (!res.ok) throw new ApiFailure(data.error ?? 'bad-request');
      return data;
    } catch (err) {
      throw err instanceof ApiFailure ? err : new ApiFailure('offline');
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    get live() {
      return live();
    },
    call(path, body, { key = '', often = false, timeout = TIMEOUT_MS } = {}) {
      if (often) connect();
      return often && live() ? overSocket(path, body, key, timeout) : overHttp(path, body, key, timeout);
    },
    last(path, body) {
      if (live()) return socket!.send(JSON.stringify({ n: ++n, path, body }));
      void deps.fetch(`${base}/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), keepalive: true }).catch(() => {});
    },
    close() {
      closed = true;
      const s = socket;
      if (!s) return;
      drop(s);
      s.close();
    },
  };
}

/** 브라우저에서 쓰는 연결 */
export const browserLink = (server: string, code: string, push: () => void): ClassLink => openLink(`${server}/c/${code}`, {
  fetch: (url, init) => fetch(url, init),
  socket: (url) => new WebSocket(url) as unknown as Socket,
  now: () => Date.now(),
  push,
});
