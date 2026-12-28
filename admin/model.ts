// 관리자 페이지가 보여 줄 내용을 학생 기록에서 뽑는다. DOM은 쓰지 않는다 (tests/classroom-admin.test.ts에서 시험).
import { ACTIVITY_GROUPS, screenLabel } from '../src/classroom/activities';
import { IDLE_SEC, identity, learnerLabel, presence, type Presence, type RosterEntry, type StudentRecords, type StudentView } from '../src/classroom/protocol';
import { SIDE_KO, meridianReading } from '../src/education/geometry';
import type { LabRecord } from '../src/education/lab-report';
import { parseBlanks } from '../src/education/evaluator';
import type { Choice, Mission, MissionRun, PredictStage, TaskStage, TaskTry } from '../src/education/mission-types';
import { MISSIONS, findMission } from '../src/education/missions';
import { csvSafe, recordFiller } from '../src/education/record';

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
  /** 도우러 가는 사람. 없으면 빈 글 */
  helpBy: string;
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
    const m = findMission(run.missionId);
    code = run.result?.diagnosis || (m?.stages.map((st) => run.tasks?.[st.id]?.code).find(Boolean) ?? '');
  }
  return {
    id: s.id, group: s.group, name: s.name, presence: p, flag, flagText, helpBy: s.helpBy, where,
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
    rows.push({ id: '', group: r.group, name: r.name, presence: 'absent', flag: null, flagText: '아직 안 들어옴', helpBy: '', where: '', progress: null, done: false, note: '', code: '' });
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
export interface Chart {
  id: string;
  title: string;
  hint?: string;
  bars: Bar[];
  /** 막대 id가 근거 선택 유형 (화면이 교사용 풀이의 뜻을 붙인다) */
  codes?: boolean;
}
export interface Summary {
  mission: Mission;
  joined: number;
  /** 첫 답을 낸 학생. 예측이 있는 미션은 예측을 제출한 학생 */
  submitted: number;
  submittedLabel: string;
  completed: number;
  stages: Bar[];
  charts: Chart[];
  /** 예전 판에서 예측할 때 쓴 까닭 (지금은 글을 쓰지 않는다) */
  reasons: { student: Student; side: string; basis: string; text: string }[];
}

const firstTry = (r: MissionRun, id: string): TaskTry | undefined => r.tasks?.[id]?.tries[0];

/**
 * 미션 하나의 반 요약. 답은 학생마다 처음 낸 것으로 센다: 두 번째부터는 답을 본 뒤라서 처음 생각이 아니다.
 * 단계는 가장 최근 시도로 센다.
 */
export function summarize(missionId: string, students: Student[]): Summary | null {
  const mission = findMission(missionId);
  if (!mission) return null;
  const fill = recordFiller(mission);
  const stages = mission.stages;
  const predict = stages.find((s): s is PredictStage => s.kind === 'predict');
  const tasks = stages.filter((s): s is TaskStage => s.kind === 'task');
  const own = students.map((student) => {
    const runs = student.runs.filter((r) => r.missionId === missionId).sort((a, b) => (a.startedAt < b.startedAt ? -1 : 1));
    return { student, runs, last: latest(runs.filter((r) => r.status !== 'abandoned')) };
  });
  const joined = own.filter((o) => o.last);
  /** 학생마다 has를 처음 만족한 시도에서 고른 값 (여럿일 수 있다) */
  const firstPicks = (has: (r: MissionRun) => boolean, pick: (r: MissionRun) => string | string[] | null | undefined) =>
    own.flatMap((o) => {
      const r = o.runs.find(has);
      const v = r ? pick(r) : null;
      return v === null || v === undefined ? [] : [{ student: o.student, ids: Array.isArray(v) ? v : [v] }];
    });
  const bars = (options: { id: string; label: string }[], has: (r: MissionRun) => boolean, pick: (r: MissionRun) => string | string[] | null | undefined): Bar[] => {
    const got = firstPicks(has, pick);
    return options.map((o) => ({ ...o, students: got.filter((g) => g.ids.includes(o.id)).map((g) => g.student) }));
  };
  const choices = (list: Choice[]) => list.map((o) => ({ id: o.id, label: fill(o.text) }));
  const sent = (r: MissionRun) => !!r.prediction.submittedAt;
  const charts: Chart[] = [];
  const codePicks: { has: (r: MissionRun) => boolean; pick: (r: MissionRun) => string | null | undefined }[] = [];

  for (const st of stages) {
    if (st.kind === 'predict') {
      charts.push(
        { id: 'side', title: '처음 예측한 하늘', bars: bars([{ id: 'north', label: '북쪽 하늘' }, { id: 'south', label: '남쪽 하늘' }], sent, predictedSide) },
        { id: 'basis', title: '예측: 처음 고른 근거', bars: bars(choices(st.basis.options), sent, (r) => r.prediction.basis) },
      );
    } else if (st.kind === 'verify') {
      codePicks.push({ has: (r) => !!r.result, pick: (r) => r.result?.diagnosis || null });
    } else if (st.kind === 'task') {
      const has = (r: MissionRun) => !!firstTry(r, st.id);
      const a = st.answer;
      let options: { id: string; label: string }[];
      let pick: (r: MissionRun) => string | string[] | null;
      if (a.kind === 'choice') {
        options = choices(a.options);
        pick = (r) => firstTry(r, st.id)?.value ?? null;
      } else if (a.kind === 'blanks') {
        const ids = Object.keys(a.blanks);
        options = [{ id: 'all', label: '모두 맞음' }, ...ids.flatMap((id, i) => a.blanks[id].options.filter((o) => o.id !== a.blanks[id].correct).map((o) => ({ id: `${id}:${o.id}`, label: `빈칸 ${i + 1}에 ‘${fill(o.text)}’` })))];
        pick = (r) => {
          const t = firstTry(r, st.id);
          if (!t) return null;
          const picks = parseBlanks(t.value);
          const wrong = ids.filter((id) => picks[id] !== a.blanks[id].correct).map((id) => `${id}:${picks[id]}`);
          return wrong.length ? wrong : 'all';
        };
      } else {
        options = [{ id: 'near', label: `${a.tolDeg}° 안 (맞음)` }, { id: 'mid', label: `${a.tolDeg}°~20°` }, { id: 'far', label: '20° 넘게' }];
        pick = (r) => {
          const sep = firstTry(r, st.id)?.sepDeg;
          return sep === undefined ? null : sep <= a.tolDeg ? 'near' : sep <= 20 ? 'mid' : 'far';
        };
      }
      const answered = bars(options, has, pick).filter((b) => b.students.length || b.id === 'all' || a.kind !== 'blanks');
      charts.push({ id: `task-${st.id}`, title: `${st.label}: 처음 낸 답`, bars: answered });
      if (st.basis) charts.push({ id: `basis-${st.id}`, title: `${st.label}: 고른 근거`, bars: bars(choices(st.basis.options), has, (r) => firstTry(r, st.id)?.basis ?? null) });
      if (st.codes) codePicks.push({ has: (r) => !!r.tasks?.[st.id]?.code, pick: (r) => r.tasks?.[st.id]?.code });
    } else if (st.kind === 'transfer') {
      charts.push({ id: 'transfer', title: `${st.label}: 처음 고른 답`, bars: bars(choices(st.options), (r) => r.transfer.submitted, (r) => r.transfer.choice) });
    } else if (st.kind === 'conclude') {
      const has = (r: MissionRun) => r.conclusion.attempts.length > 0;
      charts.push(
        { id: 'conclusion', title: '결론: 처음 낸 답', bars: bars(choices(st.options), has, (r) => r.conclusion.attempts[0]?.option) },
        { id: 'evidence', title: '결론: 처음 고른 근거', bars: bars(choices(st.evidence.options), has, (r) => r.conclusion.attempts[0]?.evidence ?? null) },
      );
    }
  }
  if (tasks.length > 1) {
    charts.push({
      id: 'task-first',
      title: '문항마다 처음에 맞힌 학생',
      bars: tasks.map((st) => ({ id: st.id, label: st.label, students: firstPicks((r) => !!firstTry(r, st.id), (r) => (firstTry(r, st.id)!.ok ? 'ok' : null)).map((g) => g.student) })),
    });
  }
  if (codePicks.length) {
    const got = codePicks.flatMap((c) => firstPicks(c.has, c.pick));
    const seen = [...new Set(got.flatMap((g) => g.ids))].sort();
    charts.push({
      id: 'code',
      title: '근거 선택 유형',
      hint: '고른 근거와 답을 묶어 나눈 유형입니다. 오개념인지는 학생에게 말로 물어 확인해 주세요.',
      codes: true,
      bars: seen.map((id) => ({ id, label: id, students: [...new Set(got.filter((g) => g.ids.includes(id)).map((g) => g.student))] })),
    });
  }
  const firstAnswer = predict ? sent : (r: MissionRun) => tasks.some((st) => !!firstTry(r, st.id));
  return {
    mission,
    joined: joined.length,
    submitted: own.filter((o) => o.runs.some(firstAnswer)).length,
    submittedLabel: predict ? '예측 제출' : '첫 답 냄',
    completed: own.filter((o) => o.runs.some((r) => r.status === 'completed')).length,
    stages: stages.filter((s) => s.kind !== 'intro').map((s) => ({
      id: s.id, label: s.kind === 'record' ? '완료' : s.kind === 'experiment' ? `${s.label} (${s.steps.length}단계)` : s.label,
      students: joined.filter((o) => (o.last!.status === 'completed' ? s.kind === 'record' : o.last!.stageId === s.id)).map((o) => o.student),
    })),
    charts,
    reasons: predict
      ? own.flatMap((o) => {
          const r = o.runs.find(sent);
          return r && r.prediction.text?.trim()
            ? [{ student: o.student, side: SIDE_KO[predictedSide(r) ?? 'north'] + '쪽', text: r.prediction.text, basis: predict.basis.options.find((x) => x.id === r.prediction.basis)?.text ?? '' }]
            : [];
        })
      : [],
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
