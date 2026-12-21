// 수업 서버, 학생 화면, 관리자 페이지가 함께 쓰는 약속. DOM도 Node도 쓰지 않는다.
// 학생이 보낸 내용은 믿지 않는다: clean* 함수가 아는 칸만 골라 크기와 형식을 맞춘다.
import type { LabRecord, LabStatus } from '../education/lab-report';
import type { MissionRun, Reading, RunStatus, Side, StepRecord, TaskRecord, Verdict } from '../education/mission-types';

export const PROTOCOL = 1;
/** 학생 화면이 소식을 보내는 간격 */
export const BEAT_MS = 3000;
/** 인터넷 수업에서 실시간 연결(WebSocket)이 막혀 요청을 하나씩 보낼 때의 간격. 서버의 하루 한도를 아낀다 */
export const SLOW_BEAT_MS = 9000;
export const NAME_MAX = 12;
export const GROUP_MAX = 20;
/** 이만큼 조작이 없으면 '멈춤'으로 본다 */
export const IDLE_SEC = 180;

// ---------- 수업 상태 ----------

export interface ClassInfo {
  classId: string;
  title: string;
  startedAt: string;
  /** 지금 할 활동의 주소 (#을 뺀 것). null이면 자유롭게 */
  activity: string | null;
  /** 다른 화면으로 못 가게 잠금 */
  locked: boolean;
  /** '선생님을 봐 주세요' 화면 */
  paused: boolean;
  /** [모두에게 열기]를 누른 횟수. 늘어나면 학생 화면이 activity로 옮겨 간다 */
  openRev: number;
  /** 새로 들어오는 학생을 막음 (이미 들어온 학생은 다시 들어올 수 있다) */
  closed?: boolean;
}

export interface DeviceInfo {
  app: string;
  browser: string;
  width: number;
  height: number;
  webgl: boolean;
  storage: boolean;
}

export interface JoinRequest {
  protocol: number;
  group: number | null;
  name: string;
  /** 새로 고침한 탭이 가지고 있던 표 */
  token?: string;
  device: DeviceInfo;
}
export interface JoinResponse {
  token: string;
  cls: ClassInfo;
  /** 서버가 켜질 때마다 바뀐다 */
  epoch: string;
}

export interface BeatRequest {
  token: string;
  screen: string;
  hidden: boolean;
  idleSec: number;
  /** 도움 요청. seq는 학생이 누를 때마다 늘어난다 */
  help: { on: boolean; seq: number };
  runs: MissionRun[];
  labs: LabRecord[];
  /** 탭을 닫거나 수업에서 나감 */
  bye?: boolean;
}
export interface BeatResponse {
  cls: ClassInfo;
  /** 선생님이 확인한 도움 요청 번호 */
  helpCleared: number;
  /** 도우러 가는 사람 */
  helpBy: string;
  /** 서버가 켜질 때마다 바뀐다. 바뀌면 학생 화면이 기록을 처음부터 다시 보낸다 (저장하기 전에 꺼졌어도 잃지 않게) */
  epoch: string;
}

/** 서버가 거절한 까닭. 학생 화면이 문구를 정한다 */
export type ApiError = 'bad-request' | 'bad-name' | 'name-in-use' | 'class-full' | 'old-app' | 'unknown-student' | 'bad-pin' | 'too-many-tries' | 'unauthorized' | 'not-found' | 'too-large'
  /** 새 학생을 받지 않는 중 */
  | 'entry-closed'
  // ---- 인터넷 수업 ----
  /** 그 코드의 수업이 없거나 끝났다 */
  | 'no-class'
  /** 강사 암호나 조교 코드가 틀렸다 */
  | 'bad-pass'
  /** 강사만 할 수 있는 일 */
  | 'lead-only'
  /** 서버에 강사 암호를 아직 정하지 않았다 */
  | 'not-ready'
  /** 마지막으로 받아 간 뒤에 새 기록이 들어왔다 (수업을 마치기 전에 다시 저장해야 한다) */
  | 'changed';

// ---------- 관리자 페이지 ----------

export interface RosterEntry {
  group: number | null;
  name: string;
}

export interface StudentView {
  id: string;
  group: number | null;
  name: string;
  /** live: 접속한 학생, file: 파일로 불러온 학생 */
  source: 'live' | 'file';
  joinedAt: number;
  lastSeen: number;
  left: boolean;
  screen: string;
  hidden: boolean;
  idleSec: number;
  help: boolean;
  helpAt: number;
  /** 도우러 가는 사람. 없으면 빈 글 */
  helpBy: string;
  /** 지금 단계에 들어온 때 (서버 시계) */
  stageSince: number;
  device: DeviceInfo | null;
}

export interface StudentRecords {
  id: string;
  runs: MissionRun[];
  labs: LabRecord[];
}

export interface AdminState {
  /** 서버를 다시 켰거나 새 수업이면 바뀐다: 관리자 페이지가 처음부터 다시 받는다 */
  epoch: string;
  rev: number;
  now: number;
  cls: ClassInfo;
  roster: RosterEntry[];
  students: StudentView[];
  /** since 뒤에 바뀐 학생의 기록만 */
  records: StudentRecords[];
  addresses: string[];
  app: string;
  /** 인터넷 수업일 때만 */
  online?: OnlineInfo;
}

// ---------- 인터넷 수업: 수업 코드, 강사와 조교 ----------

/** lead: 강사, assistant: 조교. 조교는 기록을 지우거나 학생을 빼거나 수업을 마칠 수 없다 */
export type StaffRole = 'lead' | 'assistant';
export const ROLE_KO: Record<StaffRole, string> = { lead: '강사', assistant: '조교' };

export interface StaffView {
  id: string;
  name: string;
  role: StaffRole;
  joinedAt: number;
  lastSeen: number;
}
/** 누가 무엇을 했는지 */
export interface LogEntry {
  at: number;
  by: string;
  text: string;
}
export interface OnlineInfo {
  code: string;
  me: { id: string; name: string; role: StaffRole };
  staff: StaffView[];
  log: LogEntry[];
  /** 조교가 들어올 때 쓰는 코드. 강사에게만 준다 */
  assistantKey: string | null;
  /** 아무도 쓰지 않으면 저절로 지워지는 때 */
  expiresAt: number;
}
export interface StaffSession {
  token: string;
  role: StaffRole;
  name: string;
}
export interface NewClass extends StaffSession {
  code: string;
}

/** 관리자 페이지가 이 탭에 두는 열쇠와 수업 코드의 이름. 수업 화면에 다녀와도 다시 로그인하지 않는다 */
export const STAFF_KEY = 'bhnb.admin.key';
export const STAFF_CODE = 'bhnb.admin.code';

/** 학생이 친 수업 코드. 띄어 쓰거나 전각 숫자로 쳐도 받는다. 여덟 자리가 아니면 빈 글 */
export function cleanCode(v: unknown): string {
  if (typeof v !== 'string') return '';
  const digits = v.normalize('NFKC').replace(/[\s-]/g, '');
  return /^\d{8}$/.test(digits) ? digits : '';
}
/** '4827 1936' */
export const showCode = (code: string): string => `${code.slice(0, 4)} ${code.slice(4)}`;
/** 조교 코드: 헷갈리는 글자(0·O, 1·I·L)를 뺐다 */
export const KEY_LETTERS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const cleanKey = (v: unknown): string => (typeof v === 'string' ? v.normalize('NFKC').toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 40) : '');
export const showKey = (key: string): string => key.match(/.{1,4}/g)?.join('-') ?? '';
export interface Invite {
  code: string;
  key: string;
}
/** 조교에게 보낸 링크의 #c=코드&k=열쇠 */
export function readInvite(hash: string): Invite | null {
  const q = new URLSearchParams(hash.replace(/^#/, ''));
  const code = cleanCode(q.get('c'));
  return code ? { code, key: q.get('k') ?? '' } : null;
}

/** 근거 선택 유형(진단 코드) 풀이. 서버가 관리자에게만 준다 */
export interface TeacherNotes {
  [missionId: string]: {
    codes: Record<string, { label: string; ask?: string }>;
    answers: { label: string; value: string }[];
    cautions: string[];
  };
}

export type Presence = 'on' | 'away' | 'lost' | 'left' | 'file';

/** 다른 창에 가려진 탭은 브라우저가 1분에 한 번만 깨우므로 더 오래 기다린다 */
export function presence(s: Pick<StudentView, 'source' | 'left' | 'hidden' | 'lastSeen'>, now: number): Presence {
  if (s.source === 'file') return 'file';
  if (s.left) return 'left';
  if (now - s.lastSeen > (s.hidden ? 130_000 : 15_000)) return 'lost';
  return s.hidden ? 'away' : 'on';
}

// ---------- 이름 ----------

/** 보이지 않는 글자를 없애고 빈칸을 하나로 */
export const cleanName = (v: unknown): string =>
  typeof v === 'string' ? v.normalize('NFC').replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX).trim() : '';

export const cleanGroup = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() ? Number(v) : v;
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= GROUP_MAX ? n : null;
};

/** 미션 기록에 쓰는 이름: '3조 별하나' */
export const learnerLabel = (group: number | null, name: string): string => (group ? `${group}조 ${name}` : name);
export const identity = (group: number | null, name: string): string => `${group ?? 0}|${name.toLowerCase()}`;

/** '3조 별하나'를 다시 나눈다 (학생이 낸 파일을 불러올 때) */
export function splitLearner(label: string): RosterEntry {
  const m = /^\s*(\d{1,2})\s*조\s+(.+)$/.exec(label);
  const group = m ? cleanGroup(m[1]) : null;
  return group ? { group, name: cleanName(m![2]) } : { group: null, name: cleanName(label) };
}

/** 명단 붙여넣기: 한 줄에 한 명. '3조 별하나', '3, 별하나', '3<탭>별하나', '별하나' */
export function parseRoster(text: string): RosterEntry[] {
  const out: RosterEntry[] = [];
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(\d{1,2})\s*(?:조\s*[,\t ]?|[,\t])\s*(.+)$/.exec(line);
    const group = m ? cleanGroup(m[1]) : null;
    const name = cleanName(group ? m![2] : line);
    if (!name || seen.has(identity(group, name))) continue;
    seen.add(identity(group, name));
    out.push({ group, name });
    if (out.length >= 200) break;
  }
  return out;
}

// ---------- 들어온 값 다듬기 ----------

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const arr = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');
const strOrNull = (v: unknown, max: number): string | null => (typeof v === 'string' ? v.slice(0, max) : null);
const num = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const count = (v: unknown): number => Math.max(0, Math.min(1e6, Math.round(num(v))));
const bool = (v: unknown): boolean => v === true;
const iso = (v: unknown): string | null => (typeof v === 'string' && v.length <= 32 && Number.isFinite(Date.parse(v)) ? v : null);
const oneOf = <T extends string>(v: unknown, list: readonly T[]): T | null => (list.includes(v as T) ? (v as T) : null);
const ident = (v: unknown): string | null => (typeof v === 'string' && /^[\w.-]{1,64}$/.test(v) && v !== '__proto__' ? v : null);

const SIDES: readonly Side[] = ['north', 'south'];
const VERDICTS: readonly Verdict[] = ['match', 'mismatch'];
const STATUSES: readonly RunStatus[] = ['in-progress', 'completed', 'abandoned'];

/** 화면 주소 (#을 뺀 것). 영문·숫자와 / - 만 */
export const cleanScreen = (v: unknown): string => (typeof v === 'string' && /^[\w/-]{1,60}$/.test(v) ? v : '');

export function cleanDevice(v: unknown): DeviceInfo {
  const d = obj(v);
  return { app: str(d.app, 40), browser: str(d.browser, 40), width: count(d.width), height: count(d.height), webgl: bool(d.webgl), storage: bool(d.storage) };
}

const reading = (v: unknown): Reading | null => {
  const r = obj(v);
  const side = oneOf(r.side, SIDES);
  return side ? { side, altDeg: num(r.altDeg), azDeg: num(r.azDeg) } : null;
};

/** 미션 기록을 아는 칸만 골라 다시 만든다. 꼭 있어야 할 것이 없으면 null */
export function cleanRun(v: unknown, learner?: string): MissionRun | null {
  const r = obj(v);
  const runId = ident(r.runId);
  const missionId = ident(r.missionId);
  const stageId = ident(r.stageId);
  const startedAt = iso(r.startedAt);
  const updatedAt = iso(r.updatedAt);
  const status = oneOf(r.status, STATUSES);
  if (r.format !== 'bhnb-mission-run' || !runId || !missionId || !stageId || !startedAt || !updatedAt || !status) return null;
  const c = obj(r.condition);
  const p = obj(r.prediction);
  const e = obj(r.experiment);
  const res = obj(r.result);
  const verdict = oneOf(res.verdict, VERDICTS);
  const predicted = reading(res.predicted);
  const actual = reading(res.actual);
  const f = obj(r.reflection);
  const t = obj(r.transfer);
  const k = obj(r.conclusion);
  const steps: Record<string, StepRecord> = {};
  for (const [id, raw] of Object.entries(obj(e.steps)).slice(0, 20)) {
    if (!ident(id)) continue;
    const s = obj(raw);
    steps[id] = {
      tries: count(s.tries),
      ok: typeof s.ok === 'boolean' ? s.ok : null,
      answers: arr(s.answers, 20).flatMap((a): (number | string)[] => (typeof a === 'number' && Number.isFinite(a) ? [a] : typeof a === 'string' ? [a.slice(0, 80)] : [])),
      done: bool(s.done),
    };
  }
  const tasks: Record<string, TaskRecord> = {};
  for (const [id, raw] of Object.entries(obj(r.tasks)).slice(0, 30)) {
    if (!ident(id)) continue;
    const x = obj(raw);
    const d = obj(x.draft);
    const blanks: Record<string, string> = {};
    for (const [b, pick] of Object.entries(obj(d.blanks)).slice(0, 12)) {
      const bi = ident(b);
      const pi = ident(pick);
      if (bi && pi) blanks[bi] = pi;
    }
    const pt = arr(d.point, 2).map(numOrNull);
    tasks[id] = {
      draft: { choice: ident(d.choice), blanks, point: pt.length === 2 && pt[0] !== null && pt[1] !== null ? [pt[0], pt[1]] : null, basis: ident(d.basis) },
      confidence: ident(x.confidence),
      tries: arr(x.tries, 10).map((raw) => {
        const t = obj(raw);
        const sep = numOrNull(t.sepDeg);
        return { value: str(t.value, 300), basis: ident(t.basis), ok: bool(t.ok), ...(sep === null ? {} : { sepDeg: sep }), at: iso(t.at) ?? updatedAt };
      }),
      done: bool(x.done),
      ok: typeof x.ok === 'boolean' ? x.ok : null,
      code: str(x.code, 8) || null,
      timeMin: numOrNull(x.timeMin),
    };
  }
  return {
    format: 'bhnb-mission-run',
    formatVersion: 1,
    runId,
    missionId,
    missionVersion: str(r.missionVersion, 20),
    appVersion: str(r.appVersion, 40),
    learner: learner ?? str(r.learner, 40),
    attempt: count(r.attempt),
    status,
    startedAt,
    updatedAt,
    finishedAt: iso(r.finishedAt),
    stageId,
    condition: { timeUtc: iso(c.timeUtc) ?? '', latDeg: num(c.latDeg), lonDeg: num(c.lonDeg), lstDeg: num(c.lstDeg) },
    prediction: {
      m: numOrNull(p.m),
      firstM: numOrNull(p.firstM),
      moves: count(p.moves),
      basis: ident(p.basis),
      text: str(p.text, 500),
      confidence: ident(p.confidence),
      enteredAt: iso(p.enteredAt),
      submittedAt: iso(p.submittedAt),
      exitsBefore: count(p.exitsBefore),
      resumesBefore: count(p.resumesBefore),
      hiddenBefore: count(p.hiddenBefore),
    },
    experiment: { step: count(e.step), revealed: bool(e.revealed), tapM: numOrNull(e.tapM), probeDec: num(e.probeDec), steps },
    result: verdict && predicted && actual
      ? { verdict, predicted, actual, separationDeg: num(res.separationDeg), diagnosis: str(res.diagnosis, 8) }
      : null,
    reflection: { required: bool(f.required), text: str(f.text, 500), usedStarter: bool(f.usedStarter) },
    transfer: {
      choice: oneOf(t.choice, SIDES),
      basis: ident(t.basis),
      submitted: bool(t.submitted),
      actual: oneOf(t.actual, SIDES),
      verdict: oneOf(t.verdict, VERDICTS),
    },
    conclusion: {
      option: ident(k.option),
      evidence: ident(k.evidence),
      text: str(k.text, 500),
      usedStarter: bool(k.usedStarter),
      attempts: arr(k.attempts, 10).map((a) => {
        const x = obj(a);
        const evidence = ident(x.evidence);
        return { option: ident(x.option) ?? '', ...(evidence ? { evidence } : {}), text: str(x.text, 500), usedStarter: bool(x.usedStarter), correct: bool(x.correct), at: iso(x.at) ?? updatedAt };
      }),
      done: bool(k.done),
    },
    tasks,
    sessionIds: arr(r.sessionIds, 20).flatMap((s) => ident(s) ?? []),
    events: arr(r.events, 300).flatMap((raw) => {
      const ev = obj(raw);
      const at = iso(ev.at);
      const type = ident(ev.type);
      return at && type ? [ev.detail === undefined ? { at, type } : { at, type, detail: str(ev.detail, 120) }] : [];
    }),
  };
}

const LAB_STATUSES: readonly LabStatus[] = ['in-progress', 'completed', 'abandoned'];

export function cleanLab(v: unknown, learner?: string): LabRecord | null {
  const r = obj(v);
  const recordId = ident(r.recordId);
  const lab = ident(r.lab);
  const startedAt = iso(r.startedAt);
  const updatedAt = iso(r.updatedAt);
  const status = oneOf(r.status, LAB_STATUSES);
  if (r.format !== 'bhnb-lab-record' || !recordId || !lab || !startedAt || !updatedAt || !status) return null;
  return {
    format: 'bhnb-lab-record',
    formatVersion: 1,
    recordId,
    lab,
    learner: learner ?? str(r.learner, 40),
    title: str(r.title, 80),
    status,
    startedAt,
    updatedAt,
    stage: str(r.stage, 120),
    prediction: str(r.prediction, 200),
    reason: str(r.reason, 200),
    actual: str(r.actual, 400),
    match: typeof r.match === 'boolean' ? r.match : null,
    revision: str(r.revision, 200),
  };
}

/** 학생 한 명의 기록 파일 (인터넷도 서버도 없이 한 수업을 걷을 때) */
export interface StudentFile {
  format: 'bhnb-class-student';
  formatVersion: 1;
  exportedAt: string;
  classTitle: string;
  group: number | null;
  name: string;
  runs: MissionRun[];
  labs: LabRecord[];
}

export interface ImportedStudent extends RosterEntry {
  runs: MissionRun[];
  labs: LabRecord[];
}

/**
 * 학생이 낸 파일을 읽는다. 세 가지를 받는다:
 * 수업 모드의 학생 파일, 미션 화면의 [선생님께 낼 파일 저장], 다른 수업에서 내보낸 반 전체 기록.
 */
export function readImport(text: string): ImportedStudent[] {
  let raw: Obj;
  try {
    raw = obj(JSON.parse(text.replace(/^﻿/, '')));
  } catch {
    return [];
  }
  const one = (group: number | null, name: string, runs: unknown, labs: unknown): ImportedStudent[] => {
    if (!name) return [];
    const label = learnerLabel(group, name);
    const r = arr(runs, 200).flatMap((x) => cleanRun(x, label) ?? []);
    const l = arr(labs, 400).flatMap((x) => cleanLab(x, label) ?? []);
    return r.length || l.length ? [{ group, name, runs: r, labs: l }] : [];
  };
  if (raw.format === 'bhnb-class-student') return one(cleanGroup(raw.group), cleanName(raw.name), raw.runs, raw.labs);
  if (raw.format === 'bhnb-mission-runs') {
    const who = splitLearner(str(raw.learner, 40));
    return one(who.group, who.name, raw.runs, []);
  }
  if (raw.format === 'bhnb-class') {
    return arr(raw.students, 400).flatMap((s) => {
      const o = obj(s);
      return one(cleanGroup(o.group), cleanName(o.name), o.runs, o.labs);
    });
  }
  return [];
}
