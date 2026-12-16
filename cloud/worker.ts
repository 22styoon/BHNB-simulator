// 인터넷 수업 서버 (Cloudflare Workers + Durable Objects). 수업 코드 하나가 ClassRoom 하나다.
// - 학생 화면과 관리자 페이지는 GitHub Pages에 있고, 여기서는 API만 낸다.
// - 열쇠는 모두 글 안이나 Authorization에 넣어 보낸다(쿠키를 쓰지 않는다). 그래서 어느 주소에서 열어도 되게 CORS를 연다.
// - 평소에는 WebSocket 하나로 주고받는다. 요청을 하나씩 보내면 한 반이 두어 시간 만에 무료 한도를 다 쓴다.
import { DurableObject } from 'cloudflare:workers';
import type { ApiError, NewClass, TeacherNotes } from '../src/classroom/protocol';
import { RoomError } from '../server/room';
import { Hall, PASS_MIN, same, type HallDeps, type Poke } from './hall';
import { Store } from './store';

declare const __NOTES__: TeacherNotes;

export interface Env {
  CLASS: DurableObjectNamespace<ClassRoom>;
  /** 강사 암호: npx wrangler secret put LEAD_PASS */
  LEAD_PASS?: string;
  OPEN_LIMIT?: { limit(o: { key: string }): Promise<{ success: boolean }> };
}

const STATUS: Record<ApiError, number> = {
  'bad-request': 400, 'bad-name': 400, 'old-app': 400, 'name-in-use': 409, 'class-full': 409, 'unknown-student': 401, 'bad-pin': 401, unauthorized: 401,
  'too-many-tries': 429, 'not-found': 404, 'too-large': 413, 'entry-closed': 403, 'no-class': 404, 'bad-pass': 401, 'lead-only': 403, 'not-ready': 503, changed: 409,
};
const STUDENT_LIMIT = 3 * 1024 * 1024;
const IMPORT_LIMIT = 32 * 1024 * 1024;
/**
 * 바뀐 기록을 모아서 쓰는 간격. 무료 한도가 하루에 쓴 줄 수(10만)라서 글자를 칠 때마다 쓰지 않는다.
 * 그 사이에 꺼지면 epoch가 바뀌어 학생 화면이 기록을 다시 보낸다. 다시 보내 줄 수 없는 것(들어온 학생, 강사의 조작, 뺀 조교)은 답을 보내기 전에 쓴다.
 */
const SAVE_MS = 10_000;
/** 저장이 안 될 때 다시 해 보는 간격 */
const RETRY_MS = 60_000;
/** 한 수업에 이어 둘 수 있는 실시간 연결 (학생 150명과 강사·조교, 다시 잇는 중인 것까지) */
const MAX_SOCKETS = 400;
/** 연결 하나가 10초 동안 보낼 수 있는 글. 학생은 많아야 20개, 알림이 몰린 강사 화면도 90개를 넘지 않는다 */
const BURST = { ms: 10_000, max: 200 };

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type, authorization', 'access-control-max-age': '86400' };
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
const fail = (err: unknown): { status: number; body: { error: ApiError } } => {
  if (err instanceof RoomError) return { status: STATUS[err.code], body: { error: err.code } };
  console.error('요청 처리 오류', err);
  return { status: 500, body: { error: 'bad-request' } };
};

const secret = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_');
};
/** 0 이상 n 미만. 치우치지 않게 남는 값은 버린다 */
function random(n: number): number {
  const top = Math.floor(2 ** 32 / n) * n;
  for (;;) {
    const v = crypto.getRandomValues(new Uint32Array(1))[0];
    if (v < top) return v % n;
  }
}

async function readJson(req: Request, limit: number): Promise<Record<string, unknown>> {
  if (!/^application\/json\b/i.test(req.headers.get('content-type') ?? '')) throw new RoomError('bad-request');
  if (Number(req.headers.get('content-length') ?? 0) > limit) throw new RoomError('too-large');
  // 길이를 적지 않고 보낼 수도 있으니 받으면서 잰다
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  const reader = (req.body as ReadableStream<Uint8Array> | null)?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new RoomError('too-large');
    }
    text += decoder.decode(value, { stream: true });
  }
  text += decoder.decode();
  try {
    const v = JSON.parse(text) as unknown;
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    /* 아래에서 거절 */
  }
  throw new RoomError('bad-request');
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const ready = (env.LEAD_PASS ?? '').length >= PASS_MIN;
    try {
      if (url.pathname === '/') return json(200, { name: 'bhnb-class', app: __BUILD__, ready });
      if (url.pathname === '/classes' && req.method === 'POST') {
        if (!ready) throw new RoomError('not-ready');
        const ip = req.headers.get('cf-connecting-ip') ?? '?';
        if (env.OPEN_LIMIT && !(await env.OPEN_LIMIT.limit({ key: ip })).success) throw new RoomError('too-many-tries');
        const body = await readJson(req, 10_000);
        if (!same(String(body.pass ?? '').trim(), env.LEAD_PASS!)) throw new RoomError('bad-pass');
        for (let i = 0; i < 8; i++) {
          const code = String(10_000_000 + random(90_000_000));
          const made = await env.CLASS.get(env.CLASS.idFromName(code), { locationHint: 'apac' }).open(code, String(body.title ?? ''), String(body.name ?? ''));
          if (made === 'taken') continue;
          if ('error' in made) throw new RoomError(made.error);
          return json(200, made);
        }
        throw new Error('빈 수업 코드를 찾지 못했습니다');
      }
      const m = /^\/c\/(\d{8})\//.exec(url.pathname);
      if (m) return await env.CLASS.get(env.CLASS.idFromName(m[1])).fetch(req);
      throw new RoomError('not-found');
    } catch (err) {
      const f = fail(err);
      return json(f.status, f.body);
    }
  },
};

interface Frame {
  n: number;
  path: string;
  key: string;
  body: Record<string, unknown>;
}

export class ClassRoom extends DurableObject<Env> {
  private store: Store;
  private hall: Hall | null;
  private timer: number | null = null;
  private due = 0;
  private urgent = false;
  private bursts = new WeakMap<WebSocket, { since: number; count: number }>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.store = new Store(ctx.storage.sql as unknown as ConstructorParameters<typeof Store>[0]);
    const file = this.store.load();
    this.hall = file && new Hall(this.deps(), file);
  }

  private deps(): HallDeps {
    return {
      now: () => Date.now(), secret, random, app: __BUILD__, pass: this.env.LEAD_PASS ?? '', notes: __NOTES__,
      dirty: (now) => {
        if (now) this.urgent = true;
        else this.saveIn(SAVE_MS);
      },
      poke: (who) => this.poke(who),
    };
  }
  private saveIn(ms: number): void {
    const due = Date.now() + (this.hall?.problem ? RETRY_MS : ms);
    if (this.timer !== null && this.due <= due) return;
    clearTimeout(this.timer);
    this.due = due;
    this.timer = setTimeout(() => this.flush(), due - Date.now());
  }
  /** 저장하지 못해도 수업은 메모리로 계속한다. 강사 화면에 알리고 나중에 다시 해 본다 */
  private flush(): void {
    clearTimeout(this.timer);
    this.timer = null;
    this.urgent = false;
    if (!this.hall || this.hall.over) return;
    try {
      this.store.save(this.hall.toFile());
      this.hall.problem = '';
    } catch (err) {
      console.error('저장 실패', err);
      this.hall.problem = err instanceof Error ? err.message.slice(0, 200) : '알 수 없는 오류';
      this.saveIn(RETRY_MS);
    }
  }

  /** 수업을 연다 (Worker만 부른다). 이미 있는 코드면 'taken' */
  async open(code: string, title: string, name: string): Promise<NewClass | { error: ApiError } | 'taken'> {
    if (this.hall) return 'taken';
    try {
      const hall = new Hall(this.deps(), { code, title });
      const session = hall.admit(name, 'lead');
      this.hall = hall;
      this.store.create();
      this.flush();
      await this.ctx.storage.setAlarm(hall.expiresAt);
      return { code, ...session };
    } catch (err) {
      clearTimeout(this.timer);
      this.timer = null;
      return fail(err).body;
    }
  }

  override async alarm(): Promise<void> {
    if (!this.hall) return;
    if (Date.now() < this.hall.expiresAt) return this.ctx.storage.setAlarm(this.hall.expiresAt);
    try {
      await this.wipe();
    } catch (err) {
      // 지우지 못한 이름과 기록이 남지 않게 나중에 다시 한다
      console.error('지우기 실패', err);
      await this.ctx.storage.setAlarm(Date.now() + 3600_000);
    }
  }
  /**
   * 이름과 기록을 모두 지운다. 그 뒤로 이 코드는 없는 수업이다.
   * 지우지 못하면 수업을 그대로 되돌려 놓는다: 강사에게는 실패로 보이고, 다시 누르거나 14일 알람이 지운다.
   */
  private async wipe(): Promise<void> {
    const hall = this.hall;
    clearTimeout(this.timer);
    this.timer = null;
    this.urgent = false;
    try {
      await this.ctx.storage.deleteAll();
    } catch (err) {
      if (hall) hall.over = false;
      // 멈춰 둔 저장을 다시 건다
      this.saveIn(SAVE_MS);
      throw err;
    }
    this.hall = null;
    this.store = new Store(this.ctx.storage.sql as unknown as ConstructorParameters<typeof Store>[0]);
    await this.ctx.storage.deleteAlarm();
    // 학생과 조교의 화면이 바로 알게 한다
    for (const ws of this.ctx.getWebSockets()) {
      this.send(ws, '{"push":1}');
      ws.close(4404, 'class over');
    }
  }

  private run(path: string, body: Record<string, unknown>, key: string, ip: string): unknown {
    if (!this.hall) throw new RoomError('no-class');
    try {
      return this.hall.run(path, body, key, ip);
    } finally {
      if (this.urgent) this.flush();
    }
  }

  // ---------- 요청을 하나씩 ----------

  override async fetch(req: Request): Promise<Response> {
    const path = new URL(req.url).pathname.replace(/^\/c\/\d{8}\//, '');
    const ip = req.headers.get('cf-connecting-ip') ?? '?';
    try {
      if (!this.hall) throw new RoomError('no-class');
      if (path === 'ws') {
        if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') throw new RoomError('bad-request');
        if (this.ctx.getWebSockets().length >= MAX_SOCKETS) throw new RoomError('class-full');
        const pair = new WebSocketPair();
        this.ctx.acceptWebSocket(pair[1]);
        pair[1].serializeAttachment({ ip } satisfies Seat);
        return new Response(null, { status: 101, webSocket: pair[0] });
      }
      if (req.method !== 'POST') throw new RoomError('not-found');
      const key = /^Bearer (.+)$/.exec(req.headers.get('authorization') ?? '')?.[1] ?? '';
      const body = await readJson(req, path === 'admin/import' ? IMPORT_LIMIT : STUDENT_LIMIT);
      const res = json(200, this.run(path, body, key, ip));
      if (this.hall.over) await this.wipe();
      return res;
    } catch (err) {
      const f = fail(err);
      return json(f.status, f.body);
    }
  }

  // ---------- 실시간 연결 ----------

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string' || message.length > STUDENT_LIMIT) return ws.close(1009, 'too large');
    const seat = (ws.deserializeAttachment() ?? { ip: '?' }) as Seat;
    const now = Date.now();
    const burst = this.bursts.get(ws);
    if (!burst || now - burst.since > BURST.ms) this.bursts.set(ws, { since: now, count: 1 });
    else if (++burst.count > BURST.max) return ws.close(1008, 'too many messages');
    let f: Frame;
    try {
      const raw = JSON.parse(message) as Partial<Frame>;
      if (typeof raw.n !== 'number' || typeof raw.path !== 'string') throw new Error();
      f = { n: raw.n, path: raw.path, key: typeof raw.key === 'string' ? raw.key : '', body: raw.body !== null && typeof raw.body === 'object' && !Array.isArray(raw.body) ? raw.body : {} };
    } catch {
      return ws.close(1007, 'bad message');
    }
    let out: { status: number; body: unknown };
    try {
      out = { status: 200, body: this.run(f.path, f.body, f.key, seat.ip) };
      const who = this.hall?.seat(f.path, f.body, f.key);
      if (who && JSON.stringify(who) !== JSON.stringify(seat.who)) ws.serializeAttachment({ ip: seat.ip, who } satisfies Seat);
    } catch (err) {
      out = fail(err);
    }
    if (this.hall?.over) {
      try {
        await this.wipe();
      } catch (err) {
        out = fail(err);
      }
    }
    this.send(ws, JSON.stringify({ n: f.n, ...out }));
  }
  override async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    if (code !== 1006) ws.close();
  }

  /** 바뀐 것이 있으니 바로 받아 가라고 알린다. 내용은 싣지 않는다: 저마다 자기 열쇠로 다시 묻는다 */
  private poke(to: Poke): void {
    for (const ws of this.ctx.getWebSockets()) {
      const who = (ws.deserializeAttachment() as Seat | null)?.who;
      if (!who || (to === 'staff' && !('staff' in who)) || (typeof to === 'object' && !('student' in who && who.student === to.student))) continue;
      this.send(ws, '{"push":1}');
    }
  }
  /** 탭을 닫으며 인사를 보낸 학생처럼, 답하기 전에 닫힌 연결이면 그냥 둔다 */
  private send(ws: WebSocket, text: string): void {
    try {
      ws.send(text);
    } catch {
      /* 이미 닫힘 */
    }
  }
}

interface Seat {
  ip: string;
  who?: { staff: string } | { student: string };
}
