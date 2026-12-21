// 미션 실행 기록: 이 기기(localStorage)에만 저장하고, 학생이 파일로 내보낸다.
// 계정·서버는 없다. localStorage를 쓸 수 없으면 메모리에 두고 화면이 경고한다.
import { fillTemplate, templateContext, tryText } from './evaluator';
import { meridianReading, resolveCondition, SIDE_KO } from './geometry';
import type { Choice, Mission, MissionRun, Side, TaskStage } from './mission-types';

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function memoryStorage(): KeyValueStore {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  };
}

/** 쓸 수 있는 저장소를 고른다. 사생활 모드·정책으로 막혀 있으면 메모리 */
export function pickStorage(kind: 'local' | 'session'): { store: KeyValueStore; persistent: boolean } {
  try {
    const s = kind === 'local' ? globalThis.localStorage : globalThis.sessionStorage;
    const probe = '__bhnb_probe__';
    s.setItem(probe, '1');
    s.removeItem(probe);
    return { store: s, persistent: true };
  } catch {
    return { store: memoryStorage(), persistent: false };
  }
}

export const RUNS_KEY = 'bhnb.mission.runs.v1';

export class RunStore {
  constructor(private store: KeyValueStore) {}

  all(): MissionRun[] {
    let raw: string | null = null;
    try {
      raw = this.store.getItem(RUNS_KEY);
      const list = raw ? (JSON.parse(raw) as unknown) : [];
      return Array.isArray(list) ? (list as MissionRun[]).filter((r) => r && r.format === 'bhnb-mission-run') : [];
    } catch {
      // 깨진 기록은 다음 저장이 덮어쓰기 전에 원문을 따로 남긴다 (나중에 손으로 살릴 수 있게)
      if (raw !== null) {
        try {
          this.store.setItem(`${RUNS_KEY}.corrupt-${Date.now()}`, raw);
          this.store.removeItem(RUNS_KEY);
        } catch {
          /* 남길 자리도 없으면 그대로 둔다 */
        }
      }
      return [];
    }
  }

  get(runId: string): MissionRun | null {
    return this.all().find((r) => r.runId === runId) ?? null;
  }

  /** 다른 탭이 그사이 쓴 기록을 덮지 않도록 매번 새로 읽어 이 기록만 바꾼다 */
  put(run: MissionRun): boolean {
    const list = this.all();
    const i = list.findIndex((r) => r.runId === run.runId);
    if (i >= 0) list[i] = run;
    else list.push(run);
    try {
      this.store.setItem(RUNS_KEY, JSON.stringify(list));
      return true;
    } catch {
      return false;
    }
  }

  forLearner(missionId: string, learner: string): MissionRun[] {
    return this.byLearner(learner).filter((r) => r.missionId === missionId);
  }

  /** 이 이름의 모든 미션 기록 */
  byLearner(learner: string): MissionRun[] {
    const name = normName(learner);
    return this.all().filter((r) => normName(r.learner) === name);
  }

  /** 수업을 마친 학생이 공용 노트북에서 자기 기록을 지울 때. keep이 참인 것은 남긴다 (아직 보내지 못한 다른 수업의 기록) */
  removeLearner(learner: string, keep: (id: string) => boolean = () => false): void {
    const name = normName(learner);
    try {
      this.store.setItem(RUNS_KEY, JSON.stringify(this.all().filter((r) => normName(r.learner) !== name || keep(r.runId))));
    } catch {
      /* 저장소를 쓸 수 없으면 지울 것도 없다 */
    }
  }
}

export const normName = (s: string) => s.trim().replace(/\s+/g, ' ');

export function newId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c?.randomUUID) return c.randomUUID();
  return `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

// ---------- 내보내기 ----------

export interface RunsFile {
  format: 'bhnb-mission-runs';
  formatVersion: 1;
  exportedAt: string;
  missionId: string;
  learner: string;
  runs: MissionRun[];
}

export function runsFile(missionId: string, learner: string, runs: MissionRun[], now = new Date()): RunsFile {
  return { format: 'bhnb-mission-runs', formatVersion: 1, exportedAt: now.toISOString(), missionId, learner, runs };
}

/** 파일 이름: 별헤는밤_coord-01_홍길동_20270115-2135.json */
export function exportFileName(missionId: string, learner: string, ext: 'json' | 'csv', now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}`;
  const safe = normName(learner).replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 20) || '이름없음';
  return `별헤는밤_${missionId}_${safe}_${stamp}.${ext}`;
}

const STATUS_KO = { 'in-progress': '진행 중', completed: '완료', abandoned: '중단' } as const;
const sideKo = (s: Side | null | undefined) => (s ? `${SIDE_KO[s]}쪽` : '');
const pick = (list: Choice[] | undefined, id: string | null | undefined, fill: (s: string) => string) => {
  if (!id) return '';
  const t = list?.find((o) => o.id === id)?.text;
  return t === undefined ? id : fill(t);
};
const num1 = (v: number | null | undefined) => (v === null || v === undefined || Number.isNaN(v) ? '' : v.toFixed(1));
const yn = (b: boolean | null | undefined) => (b === null || b === undefined ? '' : b ? '예' : '아니요');
const secs = (a: string | null | undefined, b: string | null | undefined) => (a && b ? String(Math.round((Date.parse(b) - Date.parse(a)) / 1000)) : '');

/** 기록 글에 쓸 템플릿 채우기: 다 끝난 뒤 보는 글이라 모든 별을 공개한 채로 채운다. 채울 수 없으면 원문 */
export function recordFiller(mission: Mission): (s: string) => string {
  try {
    const ctx = templateContext(mission, resolveCondition(mission), Object.fromEntries(Object.keys(mission.targets).map((k) => [k, true])));
    return (s) => {
      try {
        return fillTemplate(s, ctx);
      } catch {
        return s;
      }
    };
  } catch {
    return (s) => s;
  }
}

/** 문항 단계의 CSV 열 이름 앞머리: '고쳐 쓰기', 같은 이름이 여럿이면 '문항 2' 식으로 */
export function taskColumnName(mission: Mission, stageId: string): string {
  const tasks = mission.stages.filter((s): s is TaskStage => s.kind === 'task');
  const st = tasks.find((s) => s.id === stageId);
  if (!st) return stageId;
  const same = tasks.filter((s) => s.label === st.label);
  return same.length > 1 ? `${st.label} ${same.indexOf(st) + 1}` : st.label;
}

/**
 * CSV 열: [머리말, 값]. 미션에 있는 단계 종류에 따라 열이 정해지므로, 한 미션 안에서는 언제나 같은 열이 나온다.
 * oldText: 예전 판(글로 쓰던 때)의 글 열을 넣을지 (내보내는 기록 가운데 하나라도 글이 있으면)
 */
export function csvRow(mission: Mission, r: MissionRun, oldText = false, fill = recordFiller(mission)): [string, string][] {
  const out: [string, string][] = [
    ['학생', r.learner],
    ['미션', r.missionId],
    ['미션 버전', r.missionVersion],
    ['기록 번호', r.runId],
    ['시도', String(r.attempt)],
    ['상태', STATUS_KO[r.status]],
    ['시작 시각', r.startedAt],
    ['끝낸 시각', r.finishedAt ?? ''],
    ['걸린 시간(초)', secs(r.startedAt, r.finishedAt)],
  ];
  const res = r.result;
  for (const st of mission.stages) {
    if (st.kind === 'predict') {
      const p = r.prediction;
      out.push(
        ['예측_첫 표시 하늘', p.firstM === null ? '' : sideKo(meridianReading(p.firstM).side)],
        ['예측_하늘', res ? sideKo(res.predicted.side) : ''],
        ['예측_고도(°)', res ? num1(res.predicted.altDeg) : ''],
        ['예측_표시 옮긴 횟수', String(p.moves)],
        ['예측_근거', pick(st.basis.options, p.basis, fill)],
      );
      if (oldText) out.push(['예측_설명(예전 판)', p.text ?? '']);
      out.push(
        ['예측_자신감', pick(st.confidence.options, p.confidence, fill)],
        ['예측_걸린 시간(초)', secs(p.enteredAt, p.submittedAt)],
        ['예측 전_미션 나간 횟수', String(p.exitsBefore)],
        ['예측 전_이어서 한 횟수', String(p.resumesBefore)],
        ['예측 전_다른 창 간 횟수', String(p.hiddenBefore)],
      );
    } else if (st.kind === 'experiment') {
      st.steps.forEach((step, i) => {
        const rec = r.experiment.steps[step.id] ?? { tries: 0, ok: null, answers: [], done: false };
        const n = `실험${i + 1}`;
        out.push([`${n}_시도 수`, String(rec.tries)]);
        if (step.task.kind === 'probe') out.push([`${n}_기록(°)`, rec.answers.join(' / ')]);
        if (step.task.kind === 'choice') {
          const opts = step.task.options;
          out.push([`${n}_답`, rec.answers.length ? pick(opts, String(rec.answers[0]), fill) : '']);
        }
        out.push([`${n}_성공`, yn(rec.ok)]);
      });
    } else if (st.kind === 'verify') {
      out.push(
        ['실제_하늘', res ? sideKo(res.actual.side) : ''],
        ['실제_고도(°)', res ? num1(res.actual.altDeg) : ''],
        ['실제_방위각(°)', res ? num1(res.actual.azDeg) : ''],
        ['예측 판정', res ? (res.verdict === 'match' ? '맞음' : '다름') : ''],
        ['예측-실제 각거리(°)', res ? num1(res.separationDeg) : ''],
        ['근거 선택 유형', res?.diagnosis ?? ''],
      );
      if (oldText) out.push(['고친 생각(예전 판)', r.reflection?.text ?? '']);
    } else if (st.kind === 'task') {
      const rec = r.tasks?.[st.id];
      const tries = rec?.tries ?? [];
      const first = tries[0];
      const last = tries[tries.length - 1];
      const n = taskColumnName(mission, st.id);
      out.push(
        [`${n}_첫 답`, first ? tryText(st, first.value, fill) : ''],
        [`${n}_마지막 답`, last ? tryText(st, last.value, fill) : ''],
        [`${n}_맞음`, rec?.done ? yn(rec.ok) : ''],
        [`${n}_시도 수`, String(tries.length)],
      );
      if (st.answer.kind === 'place') out.push([`${n}_첫 답 각거리(°)`, num1(first?.sepDeg)]);
      if (st.basis) out.push([`${n}_근거`, pick(st.basis.options, first?.basis, fill)]);
      if (st.confidence) out.push([`${n}_자신감`, pick(st.confidence.options, rec?.confidence, fill)]);
      if (st.codes) out.push([`${n}_근거 선택 유형`, rec?.code ?? '']);
    } else if (st.kind === 'transfer') {
      const t = r.transfer;
      out.push(
        ['도전_예측', t.submitted ? pick(st.options, t.choice, fill) : ''],
        ['도전_근거', t.submitted ? pick(st.basis.options, t.basis, fill) : ''],
        ['도전_실제', sideKo(t.actual)],
        ['도전_판정', t.verdict ? (t.verdict === 'match' ? '맞음' : '다름') : ''],
      );
    } else if (st.kind === 'conclude') {
      const conc = r.conclusion.attempts;
      const first = conc[0];
      const last = conc[conc.length - 1];
      out.push(
        ['결론_첫 답', first ? pick(st.options, first.option, fill) : ''],
        ['결론_첫 근거', first ? pick(st.evidence.options, first.evidence, fill) : ''],
        ['결론_최종 답', last ? pick(st.options, last.option, fill) : ''],
        ['결론_최종 근거', last ? pick(st.evidence.options, last.evidence, fill) : ''],
        ['결론_판정', last ? yn(last.correct) : ''],
        ['결론_시도 수', String(conc.length)],
      );
      if (oldText) out.push(['결론_설명(예전 판)', last && !last.evidence ? last.text : '']);
    }
  }
  out.push(
    ['관측 시각(UTC)', r.condition.timeUtc],
    ['위도', String(r.condition.latDeg)],
    ['경도', String(r.condition.lonDeg)],
    ['지방항성시(°)', r.condition.lstDeg.toFixed(3)],
    ['앱 버전', r.appVersion],
  );
  return out;
}

/** 예전 판(글로 쓰던 때)의 글이 남은 기록인지 */
export const hasOldText = (r: MissionRun) =>
  !!(r.prediction.text?.trim() || r.reflection?.text?.trim() || r.conclusion.attempts.some((a) => !a.evidence && a.text?.trim()));

/**
 * 엑셀 수식 주입 막기: 학생이 쓴 글이 = + - @ 탭 CR로 시작하면 선생님 엑셀에서 수식으로 실행될 수 있다.
 * 숫자 꼴(-0.5 같은)은 그대로 두고, 나머지는 앞에 '를 붙여 글자로 보이게 한다.
 */
export const csvSafe = (v: string) => (/^[=+\-@\t\r]/.test(v) && !/^[+-]?\d+(\.\d+)?$/.test(v) ? `'${v}` : v);
const csvCell = (raw: string) => {
  const v = csvSafe(raw);
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
};

/** 엑셀에서 한글이 깨지지 않도록 BOM을 붙인다 */
export function runsToCsv(mission: Mission, runs: MissionRun[]): string {
  if (!runs.length) return '﻿';
  const oldText = runs.some(hasOldText);
  const fill = recordFiller(mission);
  const rows = runs.map((r) => csvRow(mission, r, oldText, fill));
  const head = rows[0].map(([h]) => csvCell(h)).join(',');
  const body = rows.map((row) => row.map(([, v]) => csvCell(v)).join(','));
  return '﻿' + [head, ...body].join('\r\n') + '\r\n';
}

// ---------- 브라우저 전용 (테스트에서 부르지 않음) ----------

export function downloadFile(name: string, text: string, type: string): boolean {
  try {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return true;
  } catch {
    return false;
  }
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // file:// 등에서 clipboard API가 막힌 경우
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}
