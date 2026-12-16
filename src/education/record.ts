// 미션 실행 기록: 이 기기(localStorage)에만 저장하고, 학생이 파일로 내보낸다.
// 계정·서버는 없다. localStorage를 쓸 수 없으면 메모리에 두고 화면이 경고한다.
import { meridianReading, SIDE_KO } from './geometry';
import type { Mission, MissionRun, Side } from './mission-types';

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
const choiceText = (mission: Mission, stageId: string, field: 'basis' | 'confidence' | 'options', id: string | null) => {
  if (!id) return '';
  const st = mission.stages.find((s) => s.id === stageId) as unknown as Record<string, { options?: { id: string; text: string }[] } | { id: string; text: string }[]>;
  const group = st?.[field];
  const list = Array.isArray(group) ? group : group?.options;
  return list?.find((o) => o.id === id)?.text ?? id;
};
const num1 = (v: number | null | undefined) => (v === null || v === undefined || Number.isNaN(v) ? '' : v.toFixed(1));

/** CSV 열: [머리말, 값] */
export function csvRow(mission: Mission, r: MissionRun): [string, string][] {
  const p = r.prediction;
  const ex = r.experiment.steps;
  const res = r.result;
  const conc = r.conclusion.attempts;
  const step = (id: string) => ex[id] ?? { tries: 0, ok: null, answers: [], done: false };
  const yn = (b: boolean | null | undefined) => (b === null || b === undefined ? '' : b ? '예' : '아니요');
  const secs = (a: string | null, b: string | null) => (a && b ? String(Math.round((Date.parse(b) - Date.parse(a)) / 1000)) : '');
  const first = conc[0];
  const last = conc[conc.length - 1];
  return [
    ['학생', r.learner],
    ['미션', r.missionId],
    ['미션 버전', r.missionVersion],
    ['기록 번호', r.runId],
    ['시도', String(r.attempt)],
    ['상태', STATUS_KO[r.status]],
    ['시작 시각', r.startedAt],
    ['끝낸 시각', r.finishedAt ?? ''],
    ['걸린 시간(초)', secs(r.startedAt, r.finishedAt)],
    ['예측_첫 표시 하늘', p.firstM === null ? '' : sideKo(meridianReading(p.firstM).side)],
    ['예측_하늘', res ? sideKo(res.predicted.side) : ''],
    ['예측_고도(°)', res ? num1(res.predicted.altDeg) : ''],
    ['예측_표시 옮긴 횟수', String(p.moves)],
    ['예측_근거', choiceText(mission, 'predict-A', 'basis', p.basis)],
    ['예측_설명', p.text],
    ['예측_자신감', choiceText(mission, 'predict-A', 'confidence', p.confidence)],
    ['예측_걸린 시간(초)', secs(p.enteredAt, p.submittedAt)],
    ['예측 전_미션 나간 횟수', String(p.exitsBefore)],
    ['예측 전_이어서 한 횟수', String(p.resumesBefore)],
    ['예측 전_다른 창 간 횟수', String(p.hiddenBefore)],
    ['실험1_시도 수', String(step('find-equator').tries)],
    ['실험1_성공', yn(step('find-equator').ok)],
    ['실험2_천정 적위 기록(°)', step('zenith-probe').answers.join(' / ')],
    ['실험2_성공', yn(step('zenith-probe').ok)],
    ['실험3_답(천정보다)', sideKo(step('dec-arc').answers[0] as Side | undefined)],
    ['실험3_맞음', yn(step('dec-arc').ok)],
    ['실제_하늘', res ? sideKo(res.actual.side) : ''],
    ['실제_고도(°)', res ? num1(res.actual.altDeg) : ''],
    ['실제_방위각(°)', res ? num1(res.actual.azDeg) : ''],
    ['예측 판정', res ? (res.verdict === 'match' ? '맞음' : '다름') : ''],
    ['예측-실제 각거리(°)', res ? num1(res.separationDeg) : ''],
    ['근거 선택 유형', res?.diagnosis ?? ''],
    ['고친 생각_필수', res ? yn(r.reflection.required) : ''],
    ['고친 생각', r.reflection.text],
    ['고친 생각_시작 문장 사용', yn(r.reflection.usedStarter)],
    ['도전_예측', r.transfer.submitted ? sideKo(r.transfer.choice) : ''],
    ['도전_근거', r.transfer.submitted ? choiceText(mission, 'transfer-B', 'basis', r.transfer.basis) : ''],
    ['도전_실제', sideKo(r.transfer.actual)],
    ['도전_판정', r.transfer.verdict ? (r.transfer.verdict === 'match' ? '맞음' : '다름') : ''],
    ['결론_첫 답', first ? choiceText(mission, 'conclude', 'options', first.option) : ''],
    ['결론_최종 답', last ? choiceText(mission, 'conclude', 'options', last.option) : ''],
    ['결론_판정', last ? yn(last.correct) : ''],
    ['결론_설명', last?.text ?? ''],
    ['결론_시도 수', String(conc.length)],
    ['관측 시각(UTC)', r.condition.timeUtc],
    ['위도', String(r.condition.latDeg)],
    ['경도', String(r.condition.lonDeg)],
    ['지방항성시(°)', r.condition.lstDeg.toFixed(3)],
    ['앱 버전', r.appVersion],
  ];
}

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
  const rows = runs.map((r) => csvRow(mission, r));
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
