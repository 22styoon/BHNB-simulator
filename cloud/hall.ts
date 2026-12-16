// 인터넷 수업 하나: 교실 수업 서버와 같은 규칙(server/room.ts) 위에 수업 코드, 강사·조교 로그인, 권한, 자동 삭제를 얹는다.
// 네트워크도 저장소도 모른다 (worker.ts와 store.ts가 잇는다).
import { activityLabel } from '../src/classroom/activities';
import {
  KEY_LETTERS, ROLE_KO, cleanKey, cleanName, parseRoster, readImport,
  type AdminState, type LogEntry, type StaffRole, type StaffSession, type StaffView, type TeacherNotes,
} from '../src/classroom/protocol';
import { Room, RoomError, type ClassFile } from '../server/room';

/** 마지막으로 쓴 때부터 이만큼 지나면 이름과 기록을 모두 지운다 */
export const KEEP_DAYS = 14;
const KEEP_MS = KEEP_DAYS * 86_400_000;
/** 이보다 짧은 강사 암호로는 수업을 열지 않는다 (인터넷에서 누구나 두드려 볼 수 있으므로) */
export const PASS_MIN = 12;
const KEY_LENGTH = 12;
const MAX_STAFF = 40;
const MAX_LOG = 60;
/**
 * 강사 암호를 틀린 횟수 제한: 한 곳에서 1분에 30번, 수업 전체에서 1분에 200번.
 * 학교는 모두가 주소 하나를 함께 쓰므로 더 조이면 학생의 장난에 강사가 막힌다.
 * 암호가 12자 이상이라 이 속도로는 찾을 수 없다.
 */
const WINDOW = 60_000;
const TRIES = { one: 30, all: 200 };
/** 이만큼 소식이 없는 강사·조교는 다시 로그인해야 한다. 공용 컴퓨터에서는 그 전이라도 [이 화면에서 나가기]를 눌러야 한다 */
const STAFF_IDLE_MS = 24 * 3600_000;
/**
 * 강사·조교가 모두 이만큼 자리를 비우면 '선생님을 봐 주세요'를 푼다 (강사 노트북이 꺼져도 학생이 갇히지 않게).
 * 멈춰 놓고 수업 화면으로 가서 설명하거나 휴대폰을 잠그는 일이 흔하므로 넉넉히 기다린다.
 */
const UNATTENDED_MS = 15 * 60_000;
/** 한 학생의 기록 크기(글자). 미션 하나가 보통 3천이라 쉰 번은 담는다. 150명이 다 채워도 다시 켤 때 메모리(128 MB)를 넘지 않게 정했다 */
const STUDENT_CHARS = 150_000;

interface Staff extends StaffView {
  token: string;
}

/** 저장하는 모양 */
export interface HallFile {
  code: string;
  /** 마지막으로 쓴 때 (시간 단위로만 바뀐다: 저장을 아끼려고) */
  usedAt: number;
  assistantKey: string;
  staff: Staff[];
  log: LogEntry[];
  room: ClassFile;
}

/** 누구에게 '바뀌었으니 바로 다시 받아 가라'고 알릴지. 글자열이면 그 학생 */
export type Poke = 'all' | 'staff' | { student: string };

export interface HallDeps {
  now(): number;
  /** 짐작할 수 없는 글자열 */
  secret(): string;
  /** 0 이상 n 미만의 난수 */
  random(n: number): number;
  app: string;
  /** 강사 암호 (서버 비밀값) */
  pass: string;
  notes: TeacherNotes;
  /** 저장할 것이 생김. now: 학생 화면이 다시 보내 줄 수 없는 것이라 모으지 말고, 답을 보내기 전에 저장 */
  dirty(now?: boolean): void;
  poke(who: Poke): void;
}

/** 어디까지 같은지 걸린 시간으로 짐작할 수 없게 견준다 */
export function same(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i % (b.length || 1));
  return diff === 0;
}

export class Hall {
  readonly room: Room;
  readonly code: string;
  /** 수업이 끝나 저장소까지 비워야 함 */
  over = false;
  /** 마지막 저장이 실패했으면 그 까닭 (강사 화면에 알린다) */
  problem = '';
  private usedAt: number;
  private assistantKey: string;
  private staff: Staff[];
  private log: LogEntry[];
  private fails = new Map<string, { count: number; since: number }>();

  constructor(private deps: HallDeps, from: HallFile | { code: string; title: string }) {
    const roomDeps = { now: deps.now, secret: deps.secret, app: deps.app, dirty: () => deps.dirty(), maxChars: STUDENT_CHARS };
    this.code = from.code;
    if ('room' in from) {
      this.room = new Room(roomDeps, from.room);
      this.usedAt = from.usedAt;
      this.assistantKey = from.assistantKey;
      this.staff = from.staff;
      this.log = from.log;
      return;
    }
    this.room = new Room(roomDeps);
    this.room.control({ title: from.title });
    this.usedAt = deps.now();
    this.assistantKey = this.newKey();
    this.staff = [];
    this.log = [];
  }

  private newKey(): string {
    return Array.from({ length: KEY_LENGTH }, () => KEY_LETTERS[this.deps.random(KEY_LETTERS.length)]).join('');
  }
  private used(): void {
    const now = this.deps.now();
    if (now - this.usedAt < 3600_000) return;
    this.usedAt = now;
    this.deps.dirty();
  }
  get expiresAt(): number {
    return this.usedAt + KEEP_MS;
  }
  private note(by: string, text: string): void {
    this.log = [...this.log, { at: this.deps.now(), by, text }].slice(-MAX_LOG);
    this.deps.dirty(true);
  }

  // ---------- 강사와 조교 ----------

  /** 강사 암호를 이미 확인한 사람 (수업을 연 사람) */
  admit(name: unknown, role: StaffRole): StaffSession {
    const clean = cleanName(name);
    if (!clean) throw new RoomError('bad-name');
    const now = this.deps.now();
    // 같은 이름으로 노트북과 휴대폰에서 함께 쓸 수 있다. 목록에는 관리자 페이지가 한 줄로 묶어 보인다
    this.staff = this.staff.filter((s) => now - s.lastSeen <= STAFF_IDLE_MS);
    if (this.staff.length >= MAX_STAFF) this.staff = [...this.staff].sort((a, b) => a.lastSeen - b.lastSeen).slice(1);
    const s: Staff = { id: this.deps.secret().slice(0, 12), name: clean, role, token: this.deps.secret(), joinedAt: now, lastSeen: now };
    this.staff.push(s);
    this.used();
    this.deps.dirty(true);
    this.deps.poke('staff');
    return { token: s.token, role, name: clean };
  }

  private login(body: Record<string, unknown>, ip: string): StaffSession {
    const now = this.deps.now();
    const key = typeof body.key === 'string' ? body.key.trim().slice(0, 200) : '';
    // 조교 코드는 12글자라 마구 넣어 맞힐 수 없다. 누가 암호를 여러 번 틀려 놓았어도 맞는 코드는 들여보낸다
    if (same(cleanKey(key), this.assistantKey)) return this.admit(body.name, 'assistant');
    const over = (id: string, max: number) => {
      const f = this.fails.get(id);
      if (f && now - f.since > WINDOW) this.fails.delete(id);
      return (this.fails.get(id)?.count ?? 0) >= max;
    };
    if (over(ip, TRIES.one) || over('*', TRIES.all)) throw new RoomError('too-many-tries');
    if (this.deps.pass.length >= PASS_MIN && same(key, this.deps.pass)) return this.admit(body.name, 'lead');
    if (this.fails.size > 1000) this.fails.clear();
    for (const id of [ip, '*']) {
      const f = this.fails.get(id);
      if (f) f.count++;
      else this.fails.set(id, { count: 1, since: now });
    }
    throw new RoomError('bad-pass');
  }

  private who(token: string): Staff {
    const s = token ? this.staff.find((x) => same(token, x.token)) : undefined;
    const now = this.deps.now();
    if (!s || now - s.lastSeen > STAFF_IDLE_MS) throw new RoomError('unauthorized');
    // 저장은 한 시간에 한 번: 서버가 다시 켜져도 하루를 제대로 센다
    if (Math.floor(now / 3600_000) !== Math.floor(s.lastSeen / 3600_000)) this.deps.dirty();
    s.lastSeen = now;
    return s;
  }
  /** 강사가 화면을 멈춘 채 노트북이 꺼지면 학생들이 갇힌다: 관리하는 사람이 아무도 없으면 멈춤을 푼다 */
  private freeIfUnattended(): void {
    if (!this.room.cls.paused || this.staff.some((s) => this.deps.now() - s.lastSeen < UNATTENDED_MS)) return;
    this.room.control({ paused: false });
    this.note('수업 서버', '관리하는 사람이 없어 멈춤을 풀었습니다');
    this.deps.poke('all');
  }

  // ---------- 요청 ----------

  /** 요청 하나를 처리한다. key: 강사·조교의 열쇠, ip: 보낸 곳 (로그인 실패를 셀 때만) */
  run(path: string, body: Record<string, unknown>, key: string, ip: string): unknown {
    switch (path) {
      case 'join': {
        this.freeIfUnattended();
        const res = this.room.join(body);
        this.used();
        // 새로 고침한 학생이 같은 표로 들어온 것은 급하지 않다. 바로 쓰면 되풀이해 들어오는 것만으로 하루 한도를 다 쓸 수 있다
        if (res.token !== body.token) this.deps.dirty(true);
        this.deps.poke('staff');
        return res;
      }
      case 'beat': {
        this.freeIfUnattended();
        const before = this.room.find(body.token);
        const res = this.room.beat(body);
        this.used();
        // 나가는 학생은 이 노트북의 기록을 지웠을 수 있어 다시 보내 주지 못한다
        if (body.bye === true) this.deps.dirty(true);
        if (before && before.help !== this.room.find(body.token)?.help) this.deps.poke('staff');
        return res;
      }
      case 'admin/login': return this.login(body, ip);
    }
    if (!path.startsWith('admin/')) throw new RoomError('not-found');
    const me = this.who(key);
    const lead = () => {
      if (me.role !== 'lead') throw new RoomError('lead-only');
    };
    switch (path.slice(6)) {
      case 'state': return this.state(me, String(body.epoch ?? ''), Number(body.since) || 0);
      case 'notes': return this.deps.notes;
      case 'class': {
        this.room.control(body);
        this.used();
        this.logControl(me.name, body);
        this.deps.poke('all');
        return { ok: true };
      }
      case 'student': {
        if (body.action === 'remove') lead();
        this.room.student(body, me.name);
        // 이름 가리기를 켠 화면에도 나오므로 학생 이름은 적지 않는다
        if (body.action === 'remove') this.note(me.name, '학생 한 명을 수업에서 뺐습니다');
        this.deps.poke('staff');
        if (typeof body.id === 'string') this.deps.poke({ student: body.id });
        return { ok: true };
      }
      case 'roster': {
        const list = parseRoster(String(body.text ?? ''));
        this.room.setRoster(list);
        this.note(me.name, `명단을 ${list.length}명으로 저장했습니다`);
        return { count: list.length };
      }
      case 'import': {
        const files = Array.isArray(body.files) ? body.files.slice(0, 200) : [];
        this.used();
        this.deps.dirty(true);
        return { results: files.map((text) => {
          const list = readImport(String(text));
          return { students: list.length, added: this.room.importStudents(list) };
        }) };
      }
      case 'staff': {
        lead();
        if (body.action === 'remove') {
          if (body.id === me.id) throw new RoomError('bad-request');
          const gone = this.staff.find((s) => s.id === body.id);
          if (!gone) throw new RoomError('not-found');
          // 같은 이름으로 여러 기기에서 들어와 있으면 모두 뺀다
          this.staff = this.staff.filter((s) => s === me || s.name !== gone.name || s.role !== gone.role);
          this.note(me.name, `${ROLE_KO[gone.role]} ${gone.name} 님을 뺐습니다`);
        } else if (body.action !== 'new-key') throw new RoomError('bad-request');
        // 뺀 사람이 알고 있던 코드로 다시 들어오지 못하게 한다
        this.assistantKey = this.newKey();
        this.note(me.name, '조교 코드를 새로 만들었습니다');
        this.deps.poke('staff');
        return { ok: true };
      }
      case 'leave': {
        // others: 교실 컴퓨터에 열어 둔 관리자 페이지를 휴대폰에서 닫는 것처럼, 같은 이름의 다른 기기만 내보낸다
        this.staff = this.staff.filter((s) => (body.others === true ? s === me || s.name !== me.name || s.role !== me.role : s !== me));
        this.deps.dirty(true);
        this.deps.poke('staff');
        return { ok: true };
      }
      case 'finish': {
        lead();
        // 강사가 파일로 저장한 뒤에 들어온 답이 있으면 지우지 않는다
        if (!this.room.isLatest(body.epoch, body.rev)) throw new RoomError('changed');
        // 닫을 때는 저장소까지 비운 다음에 worker.ts가 알린다
        if (body.close === true) {
          this.over = true;
          return { ok: true };
        }
        // 같은 코드로 다음 수업: 학생과 기록만 비운다
        this.room.restart('');
        this.log = [];
        this.note(me.name, '기록을 지우고 새 수업을 시작했습니다');
        this.deps.poke('all');
        return { ok: true };
      }
      default: throw new RoomError('not-found');
    }
  }

  private logControl(by: string, body: Record<string, unknown>): void {
    const { activity, locked, closed } = this.room.cls;
    if ('activity' in body) this.note(by, activity ? `활동을 열었습니다: ${activityLabel(activity)}${locked ? ' (잠금)' : ''}` : '자유롭게 풀었습니다');
    if (typeof body.paused === 'boolean') this.note(by, body.paused ? '학생 화면을 멈췄습니다' : '멈춤을 풀었습니다');
    if (typeof body.closed === 'boolean') this.note(by, closed ? '새 학생을 받지 않게 했습니다' : '새 학생을 받게 했습니다');
  }

  private state(me: Staff, epoch: string, since: number): AdminState & { problem: string } {
    return {
      problem: this.problem,
      ...this.room.adminState(epoch, since),
      addresses: [],
      online: {
        code: this.code,
        me: { id: me.id, name: me.name, role: me.role },
        staff: this.staff.map(({ token: _token, ...s }) => s),
        log: this.log,
        assistantKey: me.role === 'lead' ? this.assistantKey : null,
        expiresAt: this.expiresAt,
      },
    };
  }

  /** 이 요청을 보낸 연결이 누구의 것인지 (실시간 알림을 보낼 때) */
  seat(path: string, body: Record<string, unknown>, key: string): { staff: string } | { student: string } | null {
    if (path.startsWith('admin/')) {
      const s = key ? this.staff.find((x) => same(key, x.token)) : undefined;
      return s ? { staff: s.id } : null;
    }
    const s = path === 'beat' ? this.room.find(body.token) : null;
    return s && { student: s.id };
  }

  toFile(): HallFile {
    return { code: this.code, usedAt: this.usedAt, assistantKey: this.assistantKey, staff: this.staff, log: this.log, room: this.room.toFile() };
  }
}
