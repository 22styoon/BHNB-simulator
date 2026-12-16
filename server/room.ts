// 한 수업의 상태와 규칙. 파일도 네트워크도 모른다 (http.ts와 storage.ts가 잇는다).
import { isActivity } from '../src/classroom/activities';
import {
  PROTOCOL, cleanDevice, cleanGroup, cleanLab, cleanName, cleanRun, cleanScreen, identity, learnerLabel, presence,
  type AdminState, type ApiError, type BeatResponse, type ClassInfo, type DeviceInfo, type ImportedStudent, type JoinResponse, type RosterEntry, type StudentView,
} from '../src/classroom/protocol';
import type { LabRecord } from '../src/education/lab-report';
import type { MissionRun } from '../src/education/mission-types';

export const MAX_STUDENTS = 150;
const MAX_RUNS = 60;
const MAX_LABS = 200;

export class RoomError extends Error {
  constructor(readonly code: ApiError) {
    super(code);
  }
}

interface Student extends Omit<StudentView, 'help' | 'helpAt' | 'helpBy'> {
  token: string;
  help: { on: boolean; seq: number; at: number; cleared: number; by: string };
  /** 지금 단계를 가리키는 글. 바뀌면 stageSince를 새로 잰다 */
  stageKey: string;
  /** 기록이 마지막으로 바뀐 번호 (관리자 페이지는 이 뒤에 바뀐 것만 받는다) */
  rev: number;
  runs: Map<string, MissionRun>;
  labs: Map<string, LabRecord>;
}

/** 파일에 쓰는 모양 */
export interface ClassFile {
  format: 'bhnb-class';
  formatVersion: 1;
  app: string;
  cls: ClassInfo;
  endedAt: string | null;
  roster: RosterEntry[];
  students: (Omit<Student, 'runs' | 'labs' | 'rev' | 'stageKey'> & { runs: MissionRun[]; labs: LabRecord[] })[];
}

export interface RoomDeps {
  now(): number;
  /** 짐작할 수 없는 글자열 */
  secret(): string;
  app: string;
  /** 저장할 것이 생김 */
  dirty(): void;
  /** 한 학생의 기록을 이만큼(글자 수)까지만 둔다. 넘으면 오래된 것부터 버린다. 정하지 않으면 개수만 센다 */
  maxChars?: number;
}

const noHelp = () => ({ on: false, seq: 0, at: 0, cleared: 0, by: '' });
const obj = (v: unknown): Record<string, unknown> => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export class Room {
  cls: ClassInfo;
  roster: RosterEntry[] = [];
  private students = new Map<string, Student>();
  private byToken = new Map<string, Student>();
  private rev = 1;
  private epoch: string;

  constructor(private deps: RoomDeps, file?: ClassFile) {
    this.epoch = deps.secret();
    this.cls = this.newClass('');
    if (file) this.load(file);
  }

  private newClass(title: string): ClassInfo {
    const at = new Date(this.deps.now()).toISOString();
    return { classId: this.deps.secret().slice(0, 12), title, startedAt: at, activity: null, locked: false, paused: false, openRev: 0 };
  }

  // ---------- 학생 ----------

  join(body: unknown): JoinResponse {
    const b = obj(body);
    if (b.protocol !== PROTOCOL) throw new RoomError('old-app');
    const name = cleanName(b.name);
    if (!name) throw new RoomError('bad-name');
    const group = cleanGroup(b.group);
    const device = cleanDevice(b.device);
    const now = this.deps.now();
    const known = typeof b.token === 'string' ? this.byToken.get(b.token) : undefined;
    if (known && identity(known.group, known.name) === identity(group, name)) return this.welcome(known, device);

    const same = [...this.students.values()].find((s) => identity(s.group, s.name) === identity(group, name));
    if (same) {
      // 자리를 비웠거나 노트북을 바꾼 학생은 하던 기록을 이어받고, 지금 접속 중이면 다른 사람으로 본다
      if (['on', 'away'].includes(presence(same, now))) throw new RoomError('name-in-use');
      this.byToken.delete(same.token);
      same.token = this.deps.secret();
      same.source = 'live';
      same.help = noHelp();
      this.byToken.set(same.token, same);
      return this.welcome(same, device);
    }
    if (this.cls.closed) throw new RoomError('entry-closed');
    if (this.students.size >= MAX_STUDENTS) throw new RoomError('class-full');
    const s: Student = {
      id: this.deps.secret().slice(0, 12), token: this.deps.secret(), group, name, source: 'live', joinedAt: now, lastSeen: now, left: false,
      screen: '', hidden: false, idleSec: 0, help: noHelp(), stageKey: '', stageSince: now, device, rev: ++this.rev, runs: new Map(), labs: new Map(),
    };
    this.students.set(s.id, s);
    this.byToken.set(s.token, s);
    return this.welcome(s, device);
  }
  private welcome(s: Student, device: DeviceInfo): JoinResponse {
    s.device = device;
    s.left = s.hidden = false;
    s.idleSec = 0;
    s.lastSeen = this.deps.now();
    this.deps.dirty();
    return { token: s.token, cls: this.cls, epoch: this.epoch };
  }

  beat(body: unknown): BeatResponse {
    const b = obj(body);
    const s = typeof b.token === 'string' ? this.byToken.get(b.token) : undefined;
    if (!s) throw new RoomError('unknown-student');
    const now = this.deps.now();
    s.lastSeen = now;
    s.left = b.bye === true;
    s.hidden = b.hidden === true;
    s.idleSec = Math.max(0, Math.min(86400, Math.round(Number(b.idleSec)) || 0));
    const screen = cleanScreen(b.screen);
    if (screen) s.screen = screen;
    const h = obj(b.help);
    const seq = Math.max(0, Math.round(Number(h.seq)) || 0);
    if (seq !== s.help.seq) {
      const on = h.on === true && seq > s.help.cleared;
      s.help = { ...s.help, on, seq, at: on ? now : s.help.at, by: '' };
      this.deps.dirty();
    }
    this.take(s, Array.isArray(b.runs) ? b.runs.slice(0, 20) : [], Array.isArray(b.labs) ? b.labs.slice(0, 100) : []);
    const key = this.stageKey(s);
    if (key !== s.stageKey) {
      s.stageKey = key;
      s.stageSince = now;
    }
    return { cls: this.cls, helpCleared: s.help.cleared, helpBy: s.help.on ? s.help.by : '', epoch: this.epoch };
  }

  /** 새 기록만 받는다. 이름은 이 학생의 것으로 다시 쓴다 */
  private take(s: Student, runs: unknown[], labs: unknown[]): boolean {
    const label = learnerLabel(s.group, s.name);
    let changed = false;
    const put = <T extends { updatedAt: string }>(map: Map<string, T>, id: string, rec: T, max: number) => {
      const old = map.get(id);
      if (old && old.updatedAt >= rec.updatedAt) return;
      map.delete(id);
      map.set(id, rec);
      if (map.size > max) map.delete(map.keys().next().value!);
      changed = true;
    };
    for (const raw of runs) {
      const r = cleanRun(raw, label);
      if (r) put(s.runs, r.runId, r, MAX_RUNS);
    }
    for (const raw of labs) {
      const r = cleanLab(raw, label);
      if (r) put(s.labs, r.recordId, r, MAX_LABS);
    }
    if (changed) {
      this.trim(s);
      s.rev = ++this.rev;
      this.deps.dirty();
    }
    return changed;
  }
  /** 한 사람이 큰 기록을 쏟아부어 수업 전체의 메모리를 다 쓰지 못하게 한다. 가장 새것은 늘 남긴다 */
  private trim(s: Student): void {
    const max = this.deps.maxChars;
    if (!max) return;
    const all = [...s.runs.values(), ...s.labs.values()].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
    let used = 0;
    all.forEach((r, i) => {
      used += JSON.stringify(r).length;
      if (i === 0 || used <= max) return;
      if (r.format === 'bhnb-mission-run') s.runs.delete(r.runId);
      else s.labs.delete(r.recordId);
    });
  }
  private stageKey(s: Student): string {
    if (!s.screen.startsWith('mission/')) return s.screen;
    const run = [...s.runs.values()].filter((r) => `mission/${r.missionId}` === s.screen).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))[0];
    return run ? `${s.screen}|${run.runId}|${run.stageId}|${run.experiment.step}` : s.screen;
  }

  /** 이 표를 가진 학생의 번호와 도움 요청 상태 (실시간 알림을 보낼 곳을 찾을 때) */
  find(token: unknown): { id: string; help: boolean } | null {
    const s = typeof token === 'string' ? this.byToken.get(token) : undefined;
    return s ? { id: s.id, help: s.help.on } : null;
  }

  // ---------- 관리자 ----------

  adminState(epoch: string, since: number): Omit<AdminState, 'addresses'> {
    const all = epoch !== this.epoch;
    const list = [...this.students.values()];
    return {
      epoch: this.epoch,
      rev: this.rev,
      now: this.deps.now(),
      cls: this.cls,
      roster: this.roster,
      students: list.map((s) => ({
        id: s.id, group: s.group, name: s.name, source: s.source, joinedAt: s.joinedAt, lastSeen: s.lastSeen, left: s.left, screen: s.screen,
        hidden: s.hidden, idleSec: s.idleSec, help: s.help.on, helpAt: s.help.at, helpBy: s.help.on ? s.help.by : '', stageSince: s.stageSince, device: s.device,
      })),
      records: list.filter((s) => all || s.rev > since).map((s) => ({ id: s.id, runs: [...s.runs.values()], labs: [...s.labs.values()] })),
      app: this.deps.app,
    };
  }

  /** 활동 열기, 잠금, 화면 멈추기, 수업 이름 */
  control(body: unknown): void {
    const b = obj(body);
    const cls = { ...this.cls };
    if (typeof b.title === 'string') cls.title = b.title.replace(/[\p{C}]/gu, '').trim().slice(0, 40);
    if (typeof b.paused === 'boolean') cls.paused = b.paused;
    if (typeof b.closed === 'boolean') cls.closed = b.closed;
    if ('activity' in b) {
      if (b.activity !== null && !isActivity(b.activity)) throw new RoomError('bad-request');
      cls.activity = b.activity;
      cls.locked = b.activity !== null && b.locked === true;
      cls.openRev++;
    } else if (typeof b.locked === 'boolean') cls.locked = cls.activity !== null && b.locked;
    this.cls = cls;
    this.deps.dirty();
  }

  /** by: 누르는 사람의 이름 (도우러 간다고 알릴 때) */
  student(body: unknown, by = ''): void {
    const b = obj(body);
    const s = typeof b.id === 'string' ? this.students.get(b.id) : undefined;
    if (!s) throw new RoomError('not-found');
    if (b.action === 'helped') s.help = { ...s.help, on: false, cleared: s.help.seq, by: '' };
    else if (b.action === 'going') s.help = { ...s.help, by: s.help.on ? by : '' };
    else if (b.action === 'not-going') s.help = { ...s.help, by: '' };
    else if (b.action === 'remove') {
      this.students.delete(s.id);
      this.byToken.delete(s.token);
      this.rev++;
    } else throw new RoomError('bad-request');
    this.deps.dirty();
  }

  setRoster(list: RosterEntry[]): void {
    this.roster = list;
    this.deps.dirty();
  }

  /** 학생이 낸 파일. 같은 조·이름이 있으면 그 학생의 기록에 더한다 */
  importStudents(list: ImportedStudent[]): number {
    const now = this.deps.now();
    let added = 0;
    for (const item of list) {
      let s = [...this.students.values()].find((x) => identity(x.group, x.name) === identity(item.group, item.name));
      if (!s) {
        if (this.students.size >= MAX_STUDENTS) break;
        s = {
          id: this.deps.secret().slice(0, 12), token: this.deps.secret(), group: item.group, name: item.name, source: 'file', joinedAt: now, lastSeen: now, left: false,
          screen: '', hidden: false, idleSec: 0, help: noHelp(), stageKey: '', stageSince: now, device: null, rev: ++this.rev, runs: new Map(), labs: new Map(),
        };
        this.students.set(s.id, s);
        this.byToken.set(s.token, s);
      }
      if (this.take(s, item.runs, item.labs)) added++;
    }
    this.deps.dirty();
    return added;
  }

  /** 관리자 페이지가 가진 사본이 지금 것과 같은지 견줄 때 */
  isLatest(epoch: unknown, rev: unknown): boolean {
    return epoch === this.epoch && rev === this.rev;
  }

  get size(): number {
    return this.students.size;
  }

  /** 새 수업: 학생과 기록을 비운다. 명단은 남긴다. 접속해 있던 학생은 다시 들어와야 한다 */
  restart(title: string): void {
    this.students.clear();
    this.byToken.clear();
    this.cls = this.newClass(title);
    this.epoch = this.deps.secret();
    this.rev++;
    this.deps.dirty();
  }

  // ---------- 파일 ----------

  toFile(endedAt: string | null = null): ClassFile {
    return {
      format: 'bhnb-class', formatVersion: 1, app: this.deps.app, cls: this.cls, endedAt, roster: this.roster,
      students: [...this.students.values()].map(({ rev: _rev, stageKey: _key, runs, labs, ...s }) => ({ ...s, runs: [...runs.values()], labs: [...labs.values()] })),
    };
  }

  private load(file: ClassFile): void {
    const { classId, title, startedAt, activity, locked, openRev, closed } = file.cls;
    // 화면 멈추기는 이어받지 않는다: 서버가 꺼졌다 켜졌을 때 학생 화면이 멈춰 있지 않게
    const known = isActivity(activity) ? activity : null;
    this.cls = { classId, title: String(title ?? '').slice(0, 40), startedAt, activity: known, locked: known !== null && locked === true, paused: false, openRev: Number(openRev) || 0, ...(closed === true ? { closed } : {}) };
    this.roster = (Array.isArray(file.roster) ? file.roster : []).flatMap((r) => {
      const name = cleanName(r?.name);
      return name ? [{ group: cleanGroup(r.group), name }] : [];
    });
    for (const raw of Array.isArray(file.students) ? file.students : []) {
      const name = cleanName(raw?.name);
      if (!name || typeof raw.id !== 'string' || typeof raw.token !== 'string') continue;
      const s: Student = {
        id: raw.id, token: raw.token, group: cleanGroup(raw.group), name, source: raw.source === 'file' ? 'file' : 'live',
        joinedAt: Number(raw.joinedAt) || 0, lastSeen: Number(raw.lastSeen) || 0, left: raw.left === true, screen: cleanScreen(raw.screen),
        hidden: false, idleSec: 0, help: { on: raw.help?.on === true, seq: Number(raw.help?.seq) || 0, at: Number(raw.help?.at) || 0, cleared: Number(raw.help?.cleared) || 0, by: cleanName(raw.help?.by) },
        stageKey: '', stageSince: Number(raw.stageSince) || 0, device: raw.device ? cleanDevice(raw.device) : null, rev: ++this.rev, runs: new Map(), labs: new Map(),
      };
      this.take(s, raw.runs ?? [], raw.labs ?? []);
      s.stageKey = this.stageKey(s);
      this.students.set(s.id, s);
      this.byToken.set(s.token, s);
    }
  }
}

/** 저장된 수업 파일인지 */
export function isClassFile(v: unknown): v is ClassFile {
  const f = obj(v);
  const c = obj(f.cls);
  return f.format === 'bhnb-class' && typeof c.classId === 'string' && typeof c.startedAt === 'string' && Array.isArray(f.students);
}
