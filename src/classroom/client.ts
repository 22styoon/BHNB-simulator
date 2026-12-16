// 수업 모드의 학생 쪽 연결. DOM은 쓰지 않는다. 화면은 class-ui.ts가 그린다.
//
// 기록은 언제나 이 노트북(localStorage)에 먼저 저장되고, 여기서는 "아직 보내지 않은 기록"만 골라 보낸다.
// 저장소가 곧 대기열이라서 연결이 끊겨도 잃는 것이 없고, 다시 이어지면 밀린 것이 저절로 간다.
import type { LabDraft, LabStore } from '../education/lab-report';
import type { KeyValueStore, RunStore } from '../education/record';
import {
  BEAT_MS, PROTOCOL, cleanGroup, cleanName, learnerLabel,
  type ApiError, type BeatRequest, type BeatResponse, type ClassInfo, type DeviceInfo, type JoinRequest, type JoinResponse, type StudentFile,
} from './protocol';

export type ClassConfig =
  /** 선생님 컴퓨터의 수업 서버가 연 화면 */
  | { mode: 'server' }
  /** 선생님이 만들어 나눠 준 파일. 서버 없이 쓰고 기록은 파일로 낸다 */
  | { mode: 'file'; title: string; activity: string | null; locked: boolean }
  /** 웹 주소나 앱 파일에서 학생이 스스로 등록. 서버 없이 쓰고 기록은 파일로 낸다. required면 등록부터 한다 (주소의 ?student) */
  | { mode: 'web'; required: boolean };

export interface ClientDeps {
  config: ClassConfig;
  session: KeyValueStore;
  runs: RunStore;
  labs: LabStore;
  screen(): string;
  device(): DeviceInfo;
  fetch(url: string, init: RequestInit): Promise<Response>;
  now(): number;
}

interface Saved {
  token: string | null;
  group: number | null;
  name: string;
  openedRev: number;
  help: { on: boolean; seq: number };
}

export type JoinError = ApiError | 'offline';

export const SESSION_KEY = 'bhnb.class.session.v1';
/** 이보다 오래된 기록은 지난 수업의 것으로 보고 보내지 않는다 */
const RECENT_MS = 12 * 3600_000;
/** 연결이 이만큼 끊기면 '선생님을 봐 주세요' 화면을 걷는다 (선생님 컴퓨터가 꺼져도 학생이 갇히지 않게) */
const PAUSE_GRACE_MS = 20_000;
const TIMEOUT_MS = 6000;

class ApiFailure extends Error {
  constructor(readonly code: ApiError) {
    super(code);
  }
}

export class ClassClient {
  cls: ClassInfo | null = null;
  group: number | null = null;
  name = '';
  joined = false;
  online = false;
  help = { on: false, seq: 0 };
  hidden = false;
  /** 마지막으로 보낸 [모두에게 열기] 번호 */
  openedRev = 0;

  private token: string | null = null;
  private lastInput: number;
  private lastOk = 0;
  private synced = new Map<string, string>();
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private inFlight = false;
  private again = false;
  private failures = 0;

  constructor(private deps: ClientDeps) {
    this.lastInput = deps.now();
    const s = this.readSaved();
    if (s) {
      this.token = s.token;
      this.group = s.group;
      this.name = s.name;
      this.openedRev = s.openedRev;
      this.help = s.help;
    }
  }

  get serverMode(): boolean {
    return this.deps.config.mode === 'server';
  }
  get learner(): string {
    return learnerLabel(this.group, this.name);
  }
  /** 새로 고침한 탭이라 이름을 다시 묻지 않아도 되는가 */
  get canResume(): boolean {
    return !!this.name && (!this.serverMode || !!this.token);
  }
  get paused(): boolean {
    return !!this.cls?.paused && this.joined && (this.online || this.deps.now() - this.lastOk < PAUSE_GRACE_MS);
  }

  onChange(fn: () => void): void {
    this.listeners.add(fn);
  }
  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  // ---------- 저장 (같은 탭에서만: 다음 학생에게 이름이 남지 않는다) ----------

  private readSaved(): Saved | null {
    try {
      const s = JSON.parse(this.deps.session.getItem(SESSION_KEY) ?? 'null') as Partial<Saved> | null;
      const name = cleanName(s?.name);
      if (!s || !name) return null;
      return {
        token: typeof s.token === 'string' ? s.token : null,
        group: cleanGroup(s.group),
        name,
        openedRev: Number(s.openedRev) || 0,
        help: { on: s.help?.on === true, seq: Number(s.help?.seq) || 0 },
      };
    } catch {
      return null;
    }
  }
  private save(): void {
    const s: Saved = { token: this.token, group: this.group, name: this.name, openedRev: this.openedRev, help: this.help };
    try {
      this.deps.session.setItem(SESSION_KEY, JSON.stringify(s));
    } catch {
      /* 새로 고침하면 이름을 다시 묻는다 */
    }
  }

  // ---------- 들어오고 나가기 ----------

  async join(group: number | null, rawName: string): Promise<JoinError | null> {
    const name = cleanName(rawName);
    if (!name) return 'bad-name';
    const same = name === this.name && group === this.group;
    const config = this.deps.config;
    if (config.mode !== 'server') {
      const set = config.mode === 'file' ? config : { title: '', activity: null, locked: false };
      this.cls = { classId: config.mode, title: set.title, startedAt: '', activity: set.activity, locked: set.locked, paused: false, openRev: set.activity ? 1 : 0 };
    } else {
      const body: JoinRequest = { protocol: PROTOCOL, group, name, device: this.deps.device(), ...(same && this.token ? { token: this.token } : {}) };
      try {
        const res = await this.post<JoinResponse>('join', body);
        if (res.token !== this.token) {
          this.synced.clear();
          this.openedRev = 0;
          this.help = { on: false, seq: 0 };
        }
        this.token = res.token;
        this.cls = res.cls;
      } catch (err) {
        return err instanceof ApiFailure ? err.code : 'offline';
      }
      this.online = true;
      this.lastOk = this.deps.now();
      this.failures = 0;
    }
    this.group = group;
    this.name = name;
    this.joined = true;
    this.lastInput = this.deps.now();
    this.save();
    if (this.serverMode) this.schedule(200);
    this.emit();
    return null;
  }

  /** 수업에서 나가기. erase면 이 노트북에 남은 내 기록도 지운다. 선생님께 가지 않은 기록이 있어 지우지 못했으면 false */
  async leave(erase: boolean): Promise<boolean> {
    const learner = this.learner;
    if (this.serverMode && this.token) await this.beat(true);
    const safe = !this.serverMode || this.pendingCount() === 0;
    if (erase && safe) {
      this.deps.runs.removeLearner(learner);
      this.deps.labs.removeLearner(learner);
    }
    this.forget();
    return !erase || safe;
  }

  private forget(): void {
    clearTimeout(this.timer);
    this.joined = this.online = false;
    this.token = null;
    this.name = '';
    this.group = null;
    this.openedRev = 0;
    this.help = { on: false, seq: 0 };
    this.synced.clear();
    try {
      this.deps.session.removeItem(SESSION_KEY);
    } catch {
      /* 무시 */
    }
    this.emit();
  }

  // ---------- 학생이 한 일 ----------

  noteInput(): void {
    this.lastInput = this.deps.now();
  }
  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    this.touch();
  }
  toggleHelp(): void {
    this.help = { on: !this.help.on, seq: this.help.seq + 1 };
    this.save();
    this.emit();
    this.touch(0);
  }
  noteOpened(rev: number): void {
    this.openedRev = rev;
    this.save();
  }
  putLab(draft: LabDraft): void {
    if (this.joined && this.deps.labs.put(this.learner, draft, new Date(this.deps.now()))) this.touch();
  }
  /** 바뀐 것이 있으니 곧 보낸다 */
  touch(delay = 500): void {
    if (!this.joined) return;
    if (!this.serverMode) {
      // 보낼 곳이 없으니 화면의 기록 수만 맞춘다. 화면을 옮기는 도중에 다시 불리지 않게 조금 미룬다
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.emit(), 100);
      return;
    }
    if (this.inFlight) this.again = true;
    else this.schedule(this.online ? delay : BEAT_MS);
  }

  // ---------- 기록 ----------

  private records(): { runs: ReturnType<RunStore['all']>; labs: ReturnType<LabStore['all']> } {
    const since = new Date(this.deps.now() - RECENT_MS).toISOString();
    return {
      runs: this.deps.runs.byLearner(this.learner).filter((r) => r.updatedAt >= since),
      labs: this.deps.labs.forLearner(this.learner).filter((r) => r.updatedAt >= since),
    };
  }
  /** 아직 선생님께 가지 않은 기록 수 */
  unsent(): number {
    return this.joined ? this.pendingCount() : 0;
  }
  private pendingCount(): number {
    const { runs, labs } = this.records();
    return runs.filter((r) => this.synced.get(r.runId) !== r.updatedAt).length + labs.filter((r) => this.synced.get(r.recordId) !== r.updatedAt).length;
  }
  /** 지금까지 모인 기록 수 */
  recordCount(): number {
    const { runs, labs } = this.records();
    return this.joined ? runs.length + labs.length : 0;
  }
  studentFile(): StudentFile {
    const now = new Date(this.deps.now());
    return {
      format: 'bhnb-class-student', formatVersion: 1, exportedAt: now.toISOString(), classTitle: this.cls?.title ?? '',
      group: this.group, name: this.name, ...this.records(),
    };
  }

  // ---------- 보내기 ----------

  private schedule(ms: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.beat(), ms);
  }

  private async beat(bye = false): Promise<void> {
    if (!this.token || (this.inFlight && !bye)) return;
    clearTimeout(this.timer);
    this.inFlight = true;
    this.again = false;
    const all = this.records();
    const runs = all.runs.filter((r) => this.synced.get(r.runId) !== r.updatedAt).slice(0, 8);
    const labs = all.labs.filter((r) => this.synced.get(r.recordId) !== r.updatedAt).slice(0, 40);
    const token = this.token;
    try {
      const res = await this.post<BeatResponse>('beat', { ...this.status(), runs, labs, ...(bye ? { bye } : {}) });
      if (token !== this.token) return;
      for (const r of runs) this.synced.set(r.runId, r.updatedAt);
      for (const r of labs) this.synced.set(r.recordId, r.updatedAt);
      this.online = true;
      this.lastOk = this.deps.now();
      this.failures = 0;
      this.cls = res.cls;
      if (this.help.on && this.help.seq <= res.helpCleared) {
        this.help = { on: false, seq: this.help.seq };
        this.save();
      }
    } catch (err) {
      if (token !== this.token) return;
      if (err instanceof ApiFailure && err.code === 'unknown-student') {
        // 새 수업이 열렸거나 선생님이 이름을 뺐다: 이름은 남겨 두고 다시 들어오게 한다
        this.joined = this.online = false;
        this.token = null;
        this.save();
        this.emit();
        return;
      }
      // 한 번은 봐준다 (와이파이가 잠깐 흔들린 것)
      if (++this.failures >= 2) this.online = false;
    } finally {
      this.inFlight = false;
    }
    if (bye) return;
    const more = this.again || all.runs.some((r) => this.synced.get(r.runId) !== r.updatedAt) || all.labs.some((r) => this.synced.get(r.recordId) !== r.updatedAt);
    this.schedule(this.failures ? Math.min(BEAT_MS * this.failures, 9000) : more ? 600 : BEAT_MS);
    this.emit();
  }

  private status(): Omit<BeatRequest, 'runs' | 'labs'> {
    return {
      token: this.token!,
      screen: this.deps.screen(),
      hidden: this.hidden,
      idleSec: Math.max(0, Math.round((this.deps.now() - this.lastInput) / 1000)),
      help: this.help,
    };
  }
  /** 탭을 닫을 때 sendBeacon으로 보낼 글 */
  farewell(): string | null {
    if (!this.joined || !this.serverMode || !this.token) return null;
    const { runs, labs } = this.records();
    const body: BeatRequest = {
      ...this.status(), bye: true,
      runs: runs.filter((r) => this.synced.get(r.runId) !== r.updatedAt).slice(-1),
      labs: labs.filter((r) => this.synced.get(r.recordId) !== r.updatedAt).slice(-5),
    };
    return JSON.stringify(body);
  }

  private async post<T>(path: string, body: unknown): Promise<T> {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), TIMEOUT_MS);
    try {
      const res = await this.deps.fetch(`./api/${path}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: stop.signal, cache: 'no-store',
      });
      const data = (await res.json()) as T & { error?: ApiError };
      if (!res.ok) throw new ApiFailure(data.error ?? 'bad-request');
      return data;
    } finally {
      clearTimeout(timer);
    }
  }
}
