// 관리자 페이지가 보여 줄 내용을 학생 기록에서 뽑는다. DOM은 쓰지 않는다 (tests/classroom-admin.test.ts에서 시험).
import { ACTIVITY_GROUPS, screenLabel } from '../src/classroom/activities';
import { IDLE_SEC, identity, learnerLabel, presence, type Presence, type RosterEntry, type StudentRecords, type StudentView } from '../src/classroom/protocol';
import { SIDE_KO, meridianReading } from '../src/education/geometry';
import type { LabRecord } from '../src/education/lab-report';
import type { ConcludeStage, ExperimentStage, Mission, MissionRun, PredictStage, TransferStage } from '../src/education/mission-types';
import { MISSIONS, findMission } from '../src/education/missions';
import { csvSafe } from '../src/education/record';

export interface Student extends StudentView {
  runs: MissionRun[];
  labs: LabRecord[];
}
export type Flag = 'help' | 'lost' | 'away' | 'idle';

export interface RowView {
  id: string;
  group: number | null;
  name: string;
  presence: Presence | 'absent';
  flag: Flag | null;
  /** 상태를 글로 */
  flagText: string;
  where: string;
  progress: { at: number; total: number } | null;
  done: boolean;
  note: string;
  /** 근거 선택 유형 (뜻은 교사용 풀이에 있다) */
  code: string;
}

const byTime = <T extends { updatedAt: string }>(a: T, b: T) => (a.updatedAt < b.updatedAt ? 1 : -1);
export const latest = <T extends { updatedAt: string }>(list: T[]): T | undefined => [...list].sort(byTime)[0];

export function merge(students: StudentView[], records: Map<string, StudentRecords>): Student[] {
  return students.map((s) => ({ ...s, runs: records.get(s.id)?.runs ?? [], labs: records.get(s.id)?.labs ?? [] }));
}

export function duration(ms: number): string {
  const m = Math.floor(ms / 60_000);
  return m < 1 ? '방금' : m < 60 ? `${m}분` : `${Math.floor(m / 60)}시간 ${m % 60}분`;
}

/** '실험 2/3'처럼 지금 단계를 짧게 */
export function stageText(run: MissionRun): string {
  if (run.status === 'completed') return '완료';
  const mission = findMission(run.missionId);
  const st = mission?.stages.find((s) => s.id === run.stageId);
  if (!st) return run.stageId;
  const text = st.kind === 'experiment' ? `${st.label} ${Math.min(run.experiment.step + 1, st.steps.length)}/${st.steps.length}` : st.label;
  return run.status === 'abandoned' ? `${text}에서 중단` : text;
}
function progressOf(run: MissionRun): { at: number; total: number } | null {
  const mission = findMission(run.missionId);
  if (!mission) return null;
  // 시작 화면과 기록 화면은 단계로 세지 않는다
  const steps = mission.stages.filter((s) => s.kind !== 'intro' && s.kind !== 'record');
  if (run.status === 'completed') return { at: steps.length, total: steps.length };
  return { at: Math.max(0, steps.findIndex((s) => s.id === run.stageId)), total: steps.length };
}

/** 제출한 예측의 하늘. 제출 전이면 null (쓰는 중인 값은 예측으로 세지 않는다) */
export const predictedSide = (run: MissionRun) => (run.prediction.submittedAt && run.prediction.m !== null ? meridianReading(run.prediction.m).side : null);

const missionShort = (id: string) => ACTIVITY_GROUPS[0].items.find((a) => a.id === `mission/${id}`)?.label.split(' · ')[0] ?? id;

/** 지금 보는 미션의 기록. 미션 화면이 아니면 가장 최근 기록 */
export function currentRun(s: Student): MissionRun | undefined {
  const m = /^mission\/(.+)$/.exec(s.screen);
  return m ? latest(s.runs.filter((r) => r.missionId === m[1] && r.status !== 'abandoned')) : latest(s.runs.filter((r) => r.status !== 'abandoned'));
}

export function rowView(s: Student, now: number): RowView {
  const p = presence(s, now);
  const inMission = s.screen.startsWith('mission/');
  const run = currentRun(s);
  const lab = latest(s.labs);
  const done = inMission && run?.status === 'completed';
  const idleMs = s.idleSec * 1000 + Math.max(0, now - s.lastSeen);

  let flag: Flag | null = null;
  let flagText = '';
  if (p === 'left') flagText = '나감';
  else if (p === 'file') flagText = '파일로 받음';
  else if (s.help) [flag, flagText] = ['help', `도움 요청 ${duration(now - s.helpAt)}${s.helpBy ? ` · ${s.helpBy} 가는 중` : ''}`];
  else if (p === 'lost') [flag, flagText] = ['lost', `연결 끊김 ${duration(now - s.lastSeen)}`];
  else if (p === 'away') [flag, flagText] = ['away', '다른 창 보는 중'];
  else if (idleMs >= IDLE_SEC * 1000 && !done) [flag, flagText] = ['idle', `조작 없음 ${duration(idleMs)}`];

  let where = screenLabel(s.screen);
  if (inMission) where = `${missionShort(s.screen.slice(8))} · ${run ? stageText(run) : '시작 화면'}`;
  else if (lab && lab.status !== 'abandoned' && labOnScreen(lab.lab, s.screen)) where = `${lab.title} · ${lab.stage}`;
  else if (p === 'file') where = run ? `${missionShort(run.missionId)} · ${stageText(run)}` : lab?.title ?? '';

  let note = '';
  let code = '';
  if (run && (inMission || p === 'file')) {
    const side = predictedSide(run);
    if (side) note = `예측 ${SIDE_KO[side]}쪽${run.result ? (run.result.verdict === 'match' ? ' · 맞음' : ' · 다름') : ''}`;
    code = run.result?.diagnosis ?? '';
  }
  return {
    id: s.id, group: s.group, name: s.name, presence: p, flag, flagText, where,
    progress: run && (inMission || p === 'file') ? progressOf(run) : null, done: !!done, note, code,
  };
}
const labOnScreen = (lab: string, screen: string) => (/^b\d$/.test(lab) ? screen === 'B/eyepiece' : lab === 'orion' ? screen === 'D/orion-depth' : lab === 'telescope' ? screen === 'B/build' : lab === 'photometry' && screen === 'C/measure');

/** 조별로 묶는다. 명단에 있는데 아직 안 들어온 학생도 자리를 잡아 둔다 */
export function groupRows(students: Student[], roster: RosterEntry[], now: number): { group: number | null; rows: RowView[] }[] {
  const rows = students.map((s) => rowView(s, now));
  const here = new Set(students.map((s) => identity(s.group, s.name)));
  for (const r of roster) {
    if (here.has(identity(r.group, r.name))) continue;
    rows.push({ id: '', group: r.group, name: r.name, presence: 'absent', flag: null, flagText: '아직 안 들어옴', where: '', progress: null, done: false, note: '', code: '' });
  }
  const groups = new Map<number | null, RowView[]>();
  for (const row of rows) groups.set(row.group, [...(groups.get(row.group) ?? []), row]);
  return [...groups].sort(([a], [b]) => (a ?? 99) - (b ?? 99)).map(([group, list]) => ({ group, rows: list.sort((a, b) => a.name.localeCompare(b.name, 'ko')) }));
}
/** 명단이 있을 때 명단에 없는 이름 (잘못 쓴 이름일 수 있다) */
export function notOnRoster(students: Student[], roster: RosterEntry[]): Set<string> {
  if (!roster.length) return new Set();
  const listed = new Set(roster.map((r) => identity(r.group, r.name)));
  return new Set(students.filter((s) => !listed.has(identity(s.group, s.name))).map((s) => s.id));
}

// ---------- 반 요약 ----------

export interface Bar {
  id: string;
  label: string;
  students: Student[];
}
export interface Summary {
  mission: Mission;
  joined: number;
  submitted: number;
  completed: number;
  stages: Bar[];
  sides: Bar[];
  basis: Bar[];
  codes: Bar[];
  transfer: Bar[];
  conclusion: Bar[];
  /** 예측할 때 쓴 까닭 */
  reasons: { student: Student; side: string; basis: string; text: string }[];
}

/**
 * 미션 하나의 반 요약. 학생마다 처음 낸 예측으로 센다: 두 번째부터는 답을 본 뒤라서 처음 생각이 아니다.
 * 단계는 가장 최근 시도로 센다.
 */
export function summarize(missionId: string, students: Student[]): Summary | null {
  const mission = findMission(missionId);
  if (!mission) return null;
  const predict = mission.stages.find((s) => s.kind === 'predict') as PredictStage;
  const experiment = mission.stages.find((s) => s.kind === 'experiment') as ExperimentStage;
  const transfer = mission.stages.find((s) => s.kind === 'transfer') as TransferStage;
  const conclude = mission.stages.find((s) => s.kind === 'conclude') as ConcludeStage;
  const own = students.map((student) => {
    const runs = student.runs.filter((r) => r.missionId === missionId).sort((a, b) => (a.startedAt < b.startedAt ? -1 : 1));
    return { student, first: runs.find((r) => r.prediction.submittedAt), last: latest(runs.filter((r) => r.status !== 'abandoned')) };
  });
  const joined = own.filter((o) => o.last);
  const submitted = own.filter((o) => o.first) as { student: Student; first: MissionRun }[];
  const bars = (options: { id: string; label: string }[], pick: (r: MissionRun) => string | null): Bar[] =>
    options.map((o) => ({ ...o, students: submitted.filter((x) => pick(x.first) === o.id).map((x) => x.student) }));
  const seen = (pick: (r: MissionRun) => string | null) => [...new Set(submitted.flatMap((x) => pick(x.first) ?? []))].sort();
  return {
    mission,
    joined: joined.length,
    submitted: submitted.length,
    completed: own.filter((o) => o.student.runs.some((r) => r.missionId === missionId && r.status === 'completed')).length,
    stages: mission.stages.filter((s) => s.kind !== 'intro').map((s) => ({
      id: s.id, label: s.kind === 'record' ? '완료' : s === experiment ? `${s.label} (${experiment.steps.length}단계)` : s.label,
      students: joined.filter((o) => (o.last!.status === 'completed' ? s.kind === 'record' : o.last!.stageId === s.id)).map((o) => o.student),
    })),
    sides: bars([{ id: 'north', label: '북쪽 하늘' }, { id: 'south', label: '남쪽 하늘' }], predictedSide),
    basis: bars(predict.basis.options.map((o) => ({ id: o.id, label: o.text })), (r) => r.prediction.basis),
    codes: bars(seen((r) => r.result?.diagnosis || null).map((id) => ({ id, label: id })), (r) => r.result?.diagnosis || null),
    transfer: bars(transfer.options.map((o) => ({ id: o.id, label: o.text })), (r) => (r.transfer.submitted ? r.transfer.choice : null)),
    conclusion: bars(conclude.options.map((o) => ({ id: o.id, label: o.text })), (r) => r.conclusion.attempts[0]?.option ?? null),
    reasons: submitted.filter((x) => x.first.prediction.text.trim()).map((x) => ({
      student: x.student, side: SIDE_KO[predictedSide(x.first) ?? 'north'] + '쪽', text: x.first.prediction.text,
      basis: predict.basis.options.find((o) => o.id === x.first.prediction.basis)?.text ?? '',
    })),
  };
}
/** 기록이 있는 미션. 하나도 없으면 첫 미션 */
export const missionsInUse = (students: Student[]): Mission[] => {
  const used = MISSIONS.filter((m) => students.some((s) => s.runs.some((r) => r.missionId === m.id)));
  return used.length ? used : MISSIONS.slice(0, 1);
};

// ---------- 내보내기 ----------

const STATUS_KO = { 'in-progress': '진행 중', completed: '완료', abandoned: '중단' } as const;
const cell = (raw: string) => {
  const v = csvSafe(raw);
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
};
/** 실습 기록(관측 과제, 측광, 오리온 예측) 표. 엑셀에서 한글이 깨지지 않게 BOM을 붙인다 */
export function labsToCsv(students: Student[]): string {
  const head = ['학생', '실습', '상태', '단계', '예측', '근거', '실제', '예측과 결과', '고친 생각', '시작 시각', '마지막 변경', '기록 번호'];
  const rows = students.flatMap((s) => s.labs.map((r) => [
    learnerLabel(s.group, s.name), r.title, STATUS_KO[r.status], r.stage, r.prediction, r.reason, r.actual,
    r.match === null ? '' : r.match ? '같음' : '다름', r.revision, r.startedAt, r.updatedAt, r.recordId,
  ]));
  return '﻿' + [head, ...rows].map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
}
