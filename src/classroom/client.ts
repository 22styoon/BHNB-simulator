// 수업 모드의 학생 쪽 연결. DOM은 쓰지 않는다. 화면은 class-ui.ts가 그린다.
//
// 기록은 언제나 이 노트북(localStorage)에 먼저 저장되고, 여기서는 "아직 보내지 않은 기록"만 골라 보낸다.
// 저장소가 곧 대기열이라서 연결이 끊겨도 잃는 것이 없고, 다시 이어지면 밀린 것이 저절로 간다.
import type { LabDraft, LabStore } from '../education/lab-report';
import { memoryStorage, type KeyValueStore, type RunStore } from '../education/record';
import { isActivity } from './activities';
import { ApiFailure, type ClassLink } from './link';
import {
  BEAT_MS, PROTOCOL, SLOW_BEAT_MS, cleanCode, cleanGroup, cleanName, learnerLabel,
  type ApiError, type BeatRequest, type BeatResponse, type ClassInfo, type DeviceInfo, type JoinRequest, type JoinResponse, type StudentFile,
} from './protocol';

export type ClassConfig =
  /** 선생님 컴퓨터의 수업 서버가 연 화면 */
  | { mode: 'server' }
  /** 선생님이 만들어 나눠 준 파일. 서버 없이 쓰고 기록은 파일로 낸다 */
  | { mode: 'file'; title: string; activity: string | null; locked: boolean }
  /**
   * 웹 주소나 앱 파일에서 학생이 스스로 등록. 수업 코드를 쓰면 인터넷 수업 서버에 이어지고,
   * 쓰지 않으면 서버 없이 쓰며 기록은 파일로 낸다. required면 등록부터 한다 (주소의 ?student, ?class=코드)
   */
  | { mode: 'web'; required: boolean; code?: string };

export interface ClientDeps {
  config: ClassConfig;
  session: KeyValueStore;
  /** 기록이 어느 수업의 것인지 적어 두는 곳 (이 노트북). 없으면 이 탭에서만 기억한다 */
  local?: KeyValueStore;
  runs: RunStore;
  labs: LabStore;
  screen(): string;
  device(): DeviceInfo;
  fetch(url: string, init: RequestInit): Promise<Response>;
  /** 인터넷 수업 서버와의 연결. 서버 주소 없이 빌드한 앱에는 없다 */
  link?(code: string, push: () => void): ClassLink;
  now(): number;
}

interface Saved {
  /** 인터넷 수업이면 수업 코드 */
  code: string;
  token: string | null;
  group: number | null;
  name: string;
  openedRev: number;
  help: { on: boolean; seq: number };
  /** 이 수업에 처음 들어온 때 */
  since: number;
  /** 마지막으로 받은 수업 상태. 인터넷이 끊긴 채 새로 고쳐도 하던 활동과 잠금이 그대로이게 */
  cls: ClassInfo | null;
}

export type JoinError = ApiError | 'offline';

export const SESSION_KEY = 'bhnb.class.session.v1';
/** 기록 번호 → '수업 번호' 또는 '수업 번호|그 수업에 보낸 판(updatedAt)'. 이름은 들어 있지 않다 */
export const OWNER_KEY = 'bhnb.class.owner.v1';
/** 어느 수업의 것인지 적혀 있지 않은 기록(혼자 하던 것)은 이만큼 새것만 보낸다 */
const RECENT_MS = 12 * 3600_000;
/** 연결이 이만큼 끊기면 '선생님을 봐 주세요' 화면을 걷는다 (선생님 컴퓨터가 꺼져도 학생이 갇히지 않게) */
const PAUSE_GRACE_MS = 20_000;
const TIMEOUT_MS = 6000;

const ownerOf = (mark: string) => mark.split('|')[0];
/** 새로 고치기 전에 이 탭이 적어 둔 수업 상태 */
function savedClass(v: unknown): ClassInfo | null {
  const c = v as Partial<ClassInfo> | null | undefined;
  if (!c || typeof c !== 'object' || typeof c.classId !== 'string') return null;
  const activity = isActivity(c.activity) ? c.activity : null;
  return { classId: c.classId, title: String(c.title ?? ''), startedAt: String(c.startedAt ?? ''), activity, locked: activity !== null && c.locked === true, paused: false, openRev: Number(c.openRev) || 0 };
}

export class ClassClient {
  cls: ClassInfo | null = null;
  group: number | null = null;
  name = '';
  joined = false;
  online = false;
  help = { on: false, seq: 0 };
  /** 도우러 오는 사람 */
  helpBy = '';
  /** 인터넷 수업의 코드. 없으면 빈 글 */
  code = '';
  hidden = false;
  /** 수업이 끝나서(코드가 없어져서) 나왔다. 다시 들어가면 풀린다 */
  ended = false;
  /** 마지막으로 보낸 [모두에게 열기] 번호 */
  openedRev = 0;

  private token: string | null = null;
  private link: ClassLink | null = null;
  private epoch = '';
  private lastInput: number;
  private lastOk = 0;
  private synced = new Map<string, string>();
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private inFlight = false;
  /** 보내는 사이에 바뀐 것이 있다. now: 도움 요청처럼 기다리면 안 되는 것 */
  private again: '' | 'soon' | 'now' = '';
  private failures = 0;
  private lastBeat = 0;
  private since = 0;
  /** 몇 번째 들어가기인지: 늦게 온 앞의 답이 새로 들어간 것을 건드리지 않게 */
  private attempt = 0;
  private owners: KeyValueStore;

  constructor(private deps: ClientDeps) {
    this.lastInput = deps.now();
    this.owners = deps.local ?? memoryStorage();
    const s = this.readSaved();
    if (s) {
      this.code = deps.link ? s.code : '';
      this.token = s.token;
      this.group = s.group;
      this.name = s.name;
      this.openedRev = s.openedRev;
      this.help = s.help;
      this.since = s.since;
      this.cls = s.cls;
    }
  }

  /** 선생님과 이어지는 수업인가 (교실 안의 수업 서버이거나 인터넷 수업) */
  get serverMode(): boolean {
    return this.deps.config.mode === 'server' || !!this.code;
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
        code: cleanCode(s.code),
        token: typeof s.token === 'string' ? s.token : null,
        group: cleanGroup(s.group),
        name,
        openedRev: Number(s.openedRev) || 0,
        help: { on: s.help?.on === true, seq: Number(s.help?.seq) || 0 },
        since: Number(s.since) || 0,
        cls: savedClass(s.cls),
      };
    } catch {
      return null;
    }
  }
  private save(): void {
    const s: Saved = { code: this.code, token: this.token, group: this.group, name: this.name, openedRev: this.openedRev, help: this.help, since: this.since, cls: this.cls };
    try {
      this.deps.session.setItem(SESSION_KEY, JSON.stringify(s));
    } catch {
      /* 새로 고침하면 이름을 다시 묻는다 */
    }
  }

  // ---------- 들어오고 나가기 ----------

  /**
   * code: 인터넷 수업의 코드. 비우면 코드 없이 (교실 수업 서버, 파일, 혼자 등록).
   * 이 탭에서 하던 수업을 잇는 것(새로 고침)이면, 인터넷이 끊겨 있어도 들어와 있는 채로 두고 저절로 다시 잇는다.
   */
  async join(group: number | null, rawName: string, code = ''): Promise<JoinError | null> {
    const name = cleanName(rawName);
    if (!name) return 'bad-name';
    const same = name === this.name && group === this.group && code === this.code;
    const config = this.deps.config;
    const attempt = ++this.attempt;
    this.ended = false;
    if (code && !this.deps.link) return 'offline';
    const link = code ? this.deps.link!(code, () => this.touch(0)) : null;
    const token = same ? this.token : null;
    if (config.mode !== 'server' && !code) {
      const set = config.mode === 'file' ? config : { title: '', activity: null, locked: false };
      this.cls = { classId: config.mode, title: set.title, startedAt: '', activity: set.activity, locked: set.locked, paused: false, openRev: set.activity ? 1 : 0 };
    } else {
      const body: JoinRequest = { protocol: PROTOCOL, group, name, device: this.deps.device(), ...(token ? { token } : {}) };
      let res: JoinResponse;
      try {
        res = await this.post<JoinResponse>('join', body, link);
      } catch (err) {
        if (attempt !== this.attempt) {
          link?.close();
          return null;
        }
        const why = err instanceof ApiFailure ? err.code : 'offline';
        if (why === 'offline' && link && token && this.cls) {
          this.link = link;
          this.cls = { ...this.cls, paused: false };
          this.joined = true;
          this.online = false;
          this.failures = 2;
          this.schedule(BEAT_MS);
          this.emit();
          return null;
        }
        link?.close();
        if (why === 'no-class' && code === this.code) this.end();
        return why;
      }
      if (attempt !== this.attempt) {
        link?.close();
        return null;
      }
      if (res.token !== token) {
        this.synced.clear();
        this.openedRev = 0;
        this.help = { on: false, seq: 0 };
        this.since = this.deps.now();
      }
      this.token = res.token;
      this.cls = res.cls;
      this.epoch = res.epoch ?? '';
      this.online = true;
      this.lastOk = this.deps.now();
      this.failures = 0;
    }
    this.link?.close();
    this.link = link;
    this.code = code;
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
      const keep = this.owedElsewhere();
      this.deps.runs.removeLearner(learner, keep);
      this.deps.labs.removeLearner(learner, keep);
    }
    this.forget();
    return !erase || safe;
  }

  private dropLink(): void {
    this.link?.close();
    this.link = null;
  }
  /** 수업이 끝났다. 다음 학생이 앞 학생의 이름으로 들어가지 않게 이름까지 잊는다. 기록은 이 노트북에 남는다 */
  private end(): void {
    this.ended = true;
    this.forget();
  }
  /** 다른 수업의 링크로 열었을 때: 이 탭에 남아 있던 등록을 잊는다 */
  drop(): void {
    this.forget();
  }

  private forget(): void {
    this.attempt++;
    clearTimeout(this.timer);
    this.dropLink();
    this.code = this.helpBy = '';
    this.joined = this.online = false;
    this.token = null;
    this.name = '';
    this.group = null;
    this.openedRev = this.since = 0;
    this.help = { on: false, seq: 0 };
    this.cls = null;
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
    this.helpBy = '';
    this.save();
    this.emit();
    this.touch(0, true);
  }
  noteOpened(rev: number): void {
    this.openedRev = rev;
    this.save();
  }
  putLab(draft: LabDraft): void {
    if (this.joined && this.deps.labs.put(this.learner, draft, new Date(this.deps.now()))) this.touch();
  }
  /** 실시간 연결이 막혀 요청을 하나씩 보내는 중인가 */
  private get slow(): boolean {
    return !!this.link && !this.link.live;
  }
  /** 막힌 망에서는 무엇이 바뀌어도 간격을 지킨다. 그러지 않으면 한 반이 두어 시간 만에 하루 한도를 다 쓴다 */
  private paced(ms: number): number {
    return this.slow ? Math.max(ms, this.lastBeat + SLOW_BEAT_MS - this.deps.now()) : ms;
  }
  /** 바뀐 것이 있으니 곧 보낸다. urgent: 막힌 망에서도 기다리지 않고 보낸다 */
  touch(delay = 500, urgent = false): void {
    if (!this.joined) return;
    if (!this.serverMode) {
      // 보낼 곳이 없으니 화면의 기록 수만 맞춘다. 화면을 옮기는 도중에 다시 불리지 않게 조금 미룬다
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.emit(), 100);
      return;
    }
    if (this.inFlight) this.again = urgent || this.again === 'now' ? 'now' : 'soon';
    else this.schedule(!this.online ? BEAT_MS : urgent ? delay : this.paced(delay));
  }

  // ---------- 기록 ----------

  /**
   * 이 학생의 기록. 수업 서버와 이어져 있으면 이 수업의 것만 고른다:
   * 한 노트북에서 오전 반과 오후 반이 같은 이름('1조 7번')을 써도 앞 사람의 글이 뒤 수업으로 가지 않는다.
   */
  private records(): { runs: ReturnType<RunStore['all']>; labs: ReturnType<LabStore['all']> } {
    const recent = new Date(this.deps.now() - RECENT_MS).toISOString();
    const runs = this.deps.runs.byLearner(this.learner);
    const labs = this.deps.labs.forLearner(this.learner);
    if (!this.serverMode || !this.cls) return { runs: runs.filter((r) => r.updatedAt >= recent), labs: labs.filter((r) => r.updatedAt >= recent) };
    const here = this.cls.classId;
    const since = new Date(this.since).toISOString();
    const owner = this.readOwners();
    // 주인이 없던 것을 이 수업에 들어온 뒤에 손댔으면 이 수업의 것이다. 다른 수업의 것은 가져오지 않는다
    const fresh = [...runs.map((r) => [r.runId, r.updatedAt]), ...labs.map((r) => [r.recordId, r.updatedAt])].filter(([id, at]) => at >= since && !owner[id]).map(([id]) => id);
    if (fresh.length) this.claim(owner, Object.fromEntries(fresh.map((id) => [id, here])));
    const mine = (id: string, at: string) => (owner[id] ? ownerOf(owner[id]) === here : at >= recent);
    return { runs: runs.filter((r) => mine(r.runId, r.updatedAt)), labs: labs.filter((r) => mine(r.recordId, r.updatedAt)) };
  }
  private readOwners(): Record<string, string> {
    try {
      const v = JSON.parse(this.owners.getItem(OWNER_KEY) ?? '{}') as unknown;
      return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, string>) : {};
    } catch {
      return {};
    }
  }
  /** 다른 수업에서 쓴 기록인가. 이름이 같아도 다른 학생의 것일 수 있다 */
  foreign(id: string): boolean {
    const owner = this.serverMode && this.cls ? this.readOwners()[id] : undefined;
    return !!owner && ownerOf(owner) !== this.cls!.classId;
  }
  /** 다른 수업의 것인데 아직 그 수업에 다 보내지 못한 기록: 지우면 어디에도 남지 않는다 */
  private owedElsewhere(): (id: string) => boolean {
    const owner = this.readOwners();
    const at = new Map([...this.deps.runs.all().map((r) => [r.runId, r.updatedAt] as const), ...this.deps.labs.all().map((r) => [r.recordId, r.updatedAt] as const)]);
    return (id) => this.foreign(id) && owner[id].split('|')[1] !== at.get(id);
  }
  private claim(owner: Record<string, string>, marks: Record<string, string>): void {
    Object.assign(owner, marks);
    // 이 노트북에서 지운 기록의 번호는 함께 버린다
    const alive = new Set([...this.deps.runs.all().map((r) => r.runId), ...this.deps.labs.all().map((r) => r.recordId)]);
    for (const id of Object.keys(owner)) if (!alive.has(id)) delete owner[id];
    try {
      this.owners.setItem(OWNER_KEY, JSON.stringify(owner));
    } catch {
      /* 적지 못하면 전처럼 이름과 시각으로 고른다 */
    }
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
    this.again = '';
    this.lastBeat = this.deps.now();
    const all = this.records();
    const runs = all.runs.filter((r) => this.synced.get(r.runId) !== r.updatedAt).slice(0, 8);
    const labs = all.labs.filter((r) => this.synced.get(r.recordId) !== r.updatedAt).slice(0, 40);
    const token = this.token;
    try {
      const res = await this.post<BeatResponse>('beat', { ...this.status(), runs, labs, ...(bye ? { bye } : {}) });
      if (token !== this.token) return;
      for (const r of runs) this.synced.set(r.runId, r.updatedAt);
      for (const r of labs) this.synced.set(r.recordId, r.updatedAt);
      // 들어오기 전에 혼자 하던 것도 보냈으면 이제 이 수업의 것이다
      const mark = (at: string) => `${res.cls.classId}|${at}`;
      const sent = Object.fromEntries([...runs.map((r) => [r.runId, mark(r.updatedAt)]), ...labs.map((r) => [r.recordId, mark(r.updatedAt)])]) as Record<string, string>;
      if (Object.keys(sent).length) this.claim(this.readOwners(), sent);
      this.online = true;
      this.lastOk = this.deps.now();
      this.failures = 0;
      const changed = JSON.stringify(res.cls) !== JSON.stringify(this.cls);
      this.cls = res.cls;
      if (changed) this.save();
      // 서버가 새로 켜졌으면, 받았다고 한 뒤 저장하지 못한 것이 있을 수 있으니 처음부터 다시 보낸다 (겹친 것은 서버가 버린다)
      if (this.epoch && res.epoch && res.epoch !== this.epoch) this.synced.clear();
      this.epoch = res.epoch ?? this.epoch;
      this.helpBy = res.helpBy ?? '';
      if (this.help.on && this.help.seq <= res.helpCleared) {
        this.help = { on: false, seq: this.help.seq };
        this.save();
      }
    } catch (err) {
      if (token !== this.token) return;
      if (err instanceof ApiFailure && err.code === 'no-class') return this.end();
      if (err instanceof ApiFailure && err.code === 'unknown-student') {
        // 새 수업이 열렸거나 선생님이 이름을 뺐다: 이름은 남겨 두고 다시 들어오게 한다
        this.joined = this.online = false;
        this.token = null;
        this.dropLink();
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
    const urgent = (this.again as string) === 'now';
    const more = !!this.again || all.runs.some((r) => this.synced.get(r.runId) !== r.updatedAt) || all.labs.some((r) => this.synced.get(r.recordId) !== r.updatedAt);
    this.schedule(this.failures ? Math.min(BEAT_MS * this.failures, 9000) : urgent ? 100 : this.paced(more ? 600 : BEAT_MS));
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
  /** 탭을 닫을 때. 인터넷 수업이면 바로 보내고, 교실 수업이면 sendBeacon으로 보낼 글을 돌려준다 */
  farewell(): string | null {
    if (!this.joined || !this.serverMode || !this.token) return null;
    const { runs, labs } = this.records();
    const body: BeatRequest = {
      ...this.status(), bye: true,
      runs: runs.filter((r) => this.synced.get(r.runId) !== r.updatedAt).slice(-1),
      labs: labs.filter((r) => this.synced.get(r.recordId) !== r.updatedAt).slice(-5),
    };
    if (!this.link) return JSON.stringify(body);
    this.link.last('beat', body);
    return null;
  }

  private async post<T>(path: 'join' | 'beat', body: unknown, link = this.link): Promise<T> {
    if (link) return link.call<T>(path, body, { often: path === 'beat' });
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
