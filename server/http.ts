// 수업 서버의 네트워크 쪽: 학생 화면과 관리자 페이지를 내주고 API를 방(room)에 잇는다.
// - 파일은 켤 때 메모리에 읽어 둔 것만 내준다. 주소로 다른 파일을 꺼낼 길이 없다.
// - 다른 사이트에서 부를 수 없다: CORS를 열지 않고, 보내는 글은 application/json만 받는다.
// - 관리자 API는 번호로 로그인해 받은 열쇠가 있어야 한다. 교사용 풀이도 이쪽으로만 나간다.
import { timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { isActivity } from '../src/classroom/activities';
import { parseRoster, readImport, type AdminState, type ApiError, type TeacherNotes } from '../src/classroom/protocol';
import { Room, RoomError } from './room';
import type { Storage } from './storage';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.glb': 'model/gltf-binary', '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json',
};
const STATUS: Record<ApiError, number> = {
  'bad-request': 400, 'bad-name': 400, 'old-app': 400, 'name-in-use': 409, 'class-full': 409, 'unknown-student': 401, 'bad-pin': 401, unauthorized: 401,
  'too-many-tries': 429, 'not-found': 404, 'too-large': 413,
};
const STUDENT_LIMIT = 3 * 1024 * 1024;
const ADMIN_LIMIT = 48 * 1024 * 1024;

export interface HttpOptions {
  room: Room;
  storage: Storage;
  pin: string;
  key: string;
  appDir: string;
  adminDir: string;
  notes: TeacherNotes;
  addresses(): string[];
  now(): number;
}

interface Asset {
  body: Buffer;
  /** 40대가 한꺼번에 열 때 와이파이가 덜 막히도록 미리 압축해 둔 것 */
  zip?: Buffer;
  type: string;
  /** 이름에 해시가 붙어 바뀌지 않는 파일 */
  fixed: boolean;
}

const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
/** 학생 화면에 '수업용'이라는 표시를 넣는다 (src/classroom/class-ui.ts의 readConfig가 읽는다) */
export function markClass(html: string, config: object): string {
  const meta = `<meta name="bhnb-class" content="${escapeAttr(JSON.stringify(config))}" />`;
  const out = html.replace(/<meta charset="UTF-8" \/>/i, (m) => `${m}\n    ${meta}`);
  if (out === html) throw new Error('index.html에서 수업 표시를 넣을 자리를 찾지 못했습니다.');
  return out;
}

function readAssets(dir: string, prefix: string, into: Map<string, Asset>): void {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, e.name);
    if (e.isDirectory()) readAssets(path, `${prefix}${e.name}/`, into);
    else if (e.isFile()) into.set(prefix + e.name, { body: readFileSync(path), type: TYPES[extname(e.name).toLowerCase()] ?? 'application/octet-stream', fixed: prefix.endsWith('/assets/') });
  }
}

export function createClassServer(o: HttpOptions): Server {
  const assets = new Map<string, Asset>();
  readAssets(o.appDir, '/', assets);
  // 저장본이 다음 수업에 열리지 않도록 서비스 워커는 내주지 않는다
  assets.delete('/sw.js');
  const index = assets.get('/index.html');
  if (!index) throw new Error(`${o.appDir}에 index.html이 없습니다. 먼저 빌드하세요.`);
  index.body = Buffer.from(markClass(index.body.toString('utf8'), { mode: 'server' }));
  assets.set('/', index);
  readAssets(o.adminDir, '/admin/', assets);
  for (const a of new Set(assets.values())) if (/^text|json|svg/.test(a.type) && a.body.length > 1024) a.zip = gzipSync(a.body);
  const single = join(o.appDir, 'BHNB-simulator.html');

  // ---------- 로그인 시도 제한 ----------
  const fails = new Map<string, { count: number; since: number }>();
  const WINDOW = 60_000;
  function login(ip: string, pin: unknown): { key: string } {
    const now = o.now();
    const over = (id: string, max: number) => {
      const f = fails.get(id);
      if (f && now - f.since > WINDOW) fails.delete(id);
      return (fails.get(id)?.count ?? 0) >= max;
    };
    // 한 기기가 1분에 5번, 교실 전체가 1분에 40번까지
    if (over(ip, 5) || over('*', 40)) throw new RoomError('too-many-tries');
    if (typeof pin === 'string' && same(pin, o.pin)) return { key: o.key };
    for (const id of [ip, '*']) {
      const f = fails.get(id);
      if (f) f.count++;
      else fails.set(id, { count: 1, since: now });
    }
    throw new RoomError('bad-pin');
  }
  const same = (a: string, b: string) => {
    const x = Buffer.from(a), y = Buffer.from(b);
    return x.length === y.length && timingSafeEqual(x, y);
  };
  const authorized = (req: IncomingMessage) => same(req.headers.authorization ?? '', `Bearer ${o.key}`);

  // ---------- API ----------
  async function api(req: IncomingMessage, path: string, query: URLSearchParams): Promise<unknown> {
    const get = req.method === 'GET';
    if (!get && req.method !== 'POST') throw new RoomError('not-found');
    const admin = path.startsWith('admin/') && path !== 'admin/login';
    if (admin && !authorized(req)) throw new RoomError('unauthorized');
    if (get) {
      if (path === 'admin/state') {
        const state: AdminState = { ...o.room.adminState(query.get('epoch') ?? '', Number(query.get('since')) || 0), addresses: o.addresses() };
        return { ...state, problem: o.storage.problem };
      }
      if (path === 'admin/notes') return o.notes;
      throw new RoomError('not-found');
    }
    if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw new RoomError('bad-request');
    const body = await readJson(req, admin ? ADMIN_LIMIT : STUDENT_LIMIT);
    switch (path) {
      case 'join': return o.room.join(body);
      case 'beat': return o.room.beat(body);
      case 'admin/login': return login(req.socket.remoteAddress ?? '?', body.pin);
      case 'admin/class': o.room.control(body); return { ok: true };
      case 'admin/student': o.room.student(body); return { ok: true };
      case 'admin/roster': {
        const list = parseRoster(String(body.text ?? ''));
        o.room.setRoster(list);
        return { count: list.length };
      }
      case 'admin/import': {
        const files = Array.isArray(body.files) ? body.files : [];
        return { results: files.map((text) => {
          const list = readImport(String(text));
          return { students: list.length, added: o.room.importStudents(list) };
        }) };
      }
      case 'admin/finish': {
        const file = o.storage.finish(o.room.toFile(new Date(o.now()).toISOString()), body.keep !== false);
        o.room.restart('');
        return { file };
      }
      default: throw new RoomError('not-found');
    }
  }

  /** 서버 없이 쓰는 학생용 파일: 한 파일짜리 앱에 활동과 잠금을 적어 넣는다 */
  function studentFile(body: Record<string, unknown>): Buffer {
    if (!existsSync(single)) throw new RoomError('not-found');
    const activity = isActivity(body.activity) ? body.activity : null;
    const config = { mode: 'file', title: String(body.title ?? '').slice(0, 40), activity, locked: activity !== null && body.locked === true };
    return Buffer.from(markClass(readFileSync(single, 'utf8'), config));
  }

  const common = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'SAMEORIGIN' };
  function send(res: ServerResponse, status: number, type: string, body: string | Buffer, extra: Record<string, string> = {}) {
    res.writeHead(status, { ...common, 'content-type': type, 'content-length': Buffer.byteLength(body), ...extra });
    res.end(res.req.method === 'HEAD' ? undefined : body);
  }
  const json = (res: ServerResponse, status: number, body: unknown) => send(res, status, TYPES['.json'], JSON.stringify(body), { 'cache-control': 'no-store' });

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (url.pathname.startsWith('/api/')) {
        const path = url.pathname.slice(5);
        try {
          if (path === 'admin/student-file' && req.method === 'POST') {
            if (!authorized(req)) throw new RoomError('unauthorized');
            return send(res, 200, TYPES['.html'], studentFile(await readJson(req, 10_000)), { 'cache-control': 'no-store' });
          }
          return json(res, 200, await api(req, path, url.searchParams));
        } catch (err) {
          if (req.destroyed && !req.complete) return; // 보내던 학생이 탭을 닫음
          if (!(err instanceof RoomError)) console.error('요청 처리 오류', path, err);
          const code: ApiError = err instanceof RoomError ? err.code : 'bad-request';
          if (code === 'too-large') res.setHeader('connection', 'close');
          return json(res, err instanceof RoomError ? STATUS[code] : 500, { error: code });
        }
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, TYPES['.txt'], '');
      if (url.pathname === '/admin') return send(res, 301, TYPES['.txt'], '', { location: '/admin/' });
      let path = url.pathname;
      try {
        path = decodeURIComponent(path);
      } catch {
        /* 잘못된 주소: 아래에서 404 */
      }
      const hit = assets.get(path === '/admin/' ? '/admin/index.html' : path);
      if (!hit) return send(res, 404, TYPES['.txt'], '없는 주소입니다.');
      const policy = path.startsWith('/admin') ? { 'content-security-policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'self'" } : {};
      const zip = hit.zip && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''));
      return send(res, 200, hit.type, zip ? hit.zip! : hit.body, {
        'cache-control': hit.fixed ? 'public, max-age=31536000, immutable' : 'no-cache', vary: 'accept-encoding', ...(zip ? { 'content-encoding': 'gzip' } : {}), ...(policy as Record<string, string>),
      });
    })().catch((err) => {
      console.error('서버 오류', err);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  server.keepAliveTimeout = 30_000;
  return server;
}

async function readJson(req: IncomingMessage, limit: number): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  // 너무 큰 글을 거절할 때도 답은 보낼 수 있게 연결은 살려 둔다
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new RoomError('too-large');
    chunks.push(chunk as Buffer);
  }
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    /* 아래에서 거절 */
  }
  throw new RoomError('bad-request');
}
