// 미션 진행: 단계 기계, 상태 적용·복원 순서, 천구 표시 계산, 기록 저장.
// DOM은 쓰지 않는다. 패널(src/ui/mission-panel.ts)이 이 컨트롤러를 읽고 부른다.
import { fmtSigned } from '../engine/coord-arcs';
import { altAzToHorVec, type Vec3 } from '../engine/coords';
import { notify, updateSnapshot, type AppState, type ModuleId } from '../state';
import type { MissionCurve, MissionMarker, SphereMissionView } from '../views/mission-overlay';
import { applyConditions, captureSnapshot, conditionMatches, restoreState, type AppSnapshot, type HostUi } from './app-snapshot';
import { evaluatePrediction, fillTemplate, gradeTask, probeOk, tapOk, taskCode, templateContext, type TaskGrade, type TemplateContext } from './evaluator';
import {
  altCircle,
  azLine,
  dailyPath,
  decCircle,
  equatorOnMeridian,
  meridianPoint,
  meridianReading,
  meridianStarHor,
  missionTarget,
  raLine,
  resolveCondition,
  shiftCondition,
  sideOf,
  type Condition,
  type TargetInfo,
} from './geometry';
import type {
  ConcludeStage,
  ExperimentStage,
  Mission,
  MissionRun,
  PredictStage,
  Side,
  Stage,
  StageView,
  StepRecord,
  TargetKey,
  TaskRecord,
  TaskStage,
  TransferStage,
  VerifyStage,
} from './mission-types';
import { MISSIONS } from './missions';
import { newId, normName, type KeyValueStore, RunStore } from './record';

export interface MissionHost {
  state: AppState;
  setModule(id: ModuleId, tab?: string): void;
  /** 지금 보이는 모듈 B·C의 탭 (A면 null) */
  moduleTab(): string | null;
  getUi(): HostUi;
  setUi(ui: HostUi): void;
  /** 이 탭의 세션 id */
  sessionId: string;
  appVersion: string;
}

interface Active {
  mission: Mission;
  cond: Condition;
  snap: AppSnapshot;
  run: MissionRun | null;
  stageId: string;
}

interface SessionData {
  missionId: string;
  runId: string | null;
  snapshot: AppSnapshot;
  savedAt: number;
}

export const SESSION_KEY = 'bhnb.mission.session.v1';
const SESSION_MAX_AGE = 12 * 3600_000;
const nowIso = () => new Date().toISOString();

/** 위쪽 단계 표시 한 칸 */
export interface StepperItem {
  label: string;
  /** 이 칸에 든 단계 id */
  ids: string[];
}

/** 시각을 움직일 때 패널에 보이는 미션 별의 자리 */
export interface Readout {
  key: TargetKey;
  alias: string;
  altDeg: number;
  azDeg: number;
}

const GRID_COLOR = 'rgba(200,215,255,0.55)';
const PATH_COLOR = '#ffd166';
const CIRCLE_COLOR = '#ff8c42';

export class MissionController {
  private active: Active | null = null;
  private listeners = new Set<() => void>();
  readonly runs: RunStore;
  /** [수업 모드] 수업에 들어올 때 쓴 이름. 있으면 시작 화면에서 이름을 묻지 않는다 */
  learner: string | null = null;
  /** [수업 모드] 다른 수업에서 쓴 기록인가. 이름이 같아도 다른 학생의 것일 수 있어 보이지도 이어서 하지도 않는다 */
  foreign: (runId: string) => boolean = () => false;
  private ownRuns(learner: string): MissionRun[] {
    const a = this.active;
    return a ? this.runs.forLearner(a.mission.id, learner).filter((r) => !this.foreign(r.runId)) : [];
  }
  setLearner(learner: string | null): void {
    if (learner === this.learner) return;
    this.learner = learner;
    if (this.active) this.emit();
  }

  constructor(
    private host: MissionHost,
    store: KeyValueStore,
    private session: KeyValueStore,
    /** localStorage에 저장되는지 (아니면 패널이 경고) */
    readonly persistent = true,
  ) {
    this.runs = new RunStore(store);
  }

  // ---------- 읽기 ----------

  get activeId(): string | null {
    return this.active?.mission.id ?? null;
  }
  get mission(): Mission | null {
    return this.active?.mission ?? null;
  }
  get condition(): Condition | null {
    return this.active?.cond ?? null;
  }
  get run(): MissionRun | null {
    return this.active?.run ?? null;
  }
  get stage(): Stage | null {
    const a = this.active;
    return a ? a.mission.stages.find((s) => s.id === a.stageId) ?? null : null;
  }
  get missions(): Mission[] {
    return MISSIONS;
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  /** 공개한 미션 별: 예측·도전을 낸 별, 다 한 문항이 공개하는 별 */
  revealed(): Record<TargetKey, boolean> {
    const a = this.active!;
    const r = a.run;
    const out: Record<TargetKey, boolean> = {};
    for (const s of a.mission.stages) {
      if (s.kind === 'predict' && r?.prediction.submittedAt) out[s.target] = true;
      if (s.kind === 'transfer' && r?.transfer.submitted) out[s.target] = true;
      if (s.kind === 'task' && r?.tasks?.[s.id]?.done) for (const k of s.reveals ?? []) out[k] = true;
    }
    return out;
  }

  /** 지금 공개된 정보만 담은 템플릿 */
  context(): TemplateContext {
    const a = this.active!;
    return templateContext(a.mission, a.cond, this.revealed(), a.run);
  }
  t(text: string): string {
    return fillTemplate(text, this.context());
  }

  /** 위쪽 단계 표시: 시작 화면을 빼고 step(없으면 label)이 같은 이웃 단계를 한 칸으로 묶는다 */
  stepper(): StepperItem[] {
    const out: StepperItem[] = [];
    for (const s of this.active?.mission.stages ?? []) {
      if (s.kind === 'intro') continue;
      const label = s.step ?? s.label;
      const last = out[out.length - 1];
      if (last?.label === label) last.ids.push(s.id);
      else out.push({ label, ids: [s.id] });
    }
    return out;
  }

  /** 이름이 같은 진행 중 기록 (이어서 하기 후보) */
  inProgressFor(learner: string): MissionRun | null {
    const a = this.active;
    if (!a || !normName(learner)) return null;
    const list = this.ownRuns(learner).filter((r) => r.status === 'in-progress' && r.missionVersion === a.mission.version);
    return list[list.length - 1] ?? null;
  }
  completedFor(learner: string): boolean {
    return this.ownRuns(learner).some((r) => r.status === 'completed');
  }
  /** 이 학생의 이 미션 기록 전부 (내보내기용) */
  learnerRuns(): MissionRun[] {
    const a = this.active;
    if (!a?.run) return [];
    return this.ownRuns(a.run.learner);
  }

  // ---------- 진입·종료 ----------

  /**
   * 미션 시작. 순서가 중요하다: 활성 상태를 먼저 만들어야 setModule → updateHash가 #mission/<id>를 쓴다.
   * 같은 탭에서 새로 고침했으면 세션에 남은 시작 전 상태와 진행 중 기록을 이어 쓴다.
   */
  enter(missionId: string): boolean {
    const mission = MISSIONS.find((m) => m.id === missionId);
    if (!mission) return false;
    if (this.active?.mission.id === missionId) return true;
    if (this.active) this.exit('switch');
    const cond = resolveCondition(mission);
    const host = this.host;
    const saved = this.readSession();
    const reuse = saved && saved.missionId === missionId && Date.now() - saved.savedAt < SESSION_MAX_AGE ? saved : null;
    const snap = reuse?.snapshot ?? captureSnapshot(host.state, host.moduleTab(), host.getUi());
    let run: MissionRun | null = null;
    if (reuse?.runId) {
      const r = this.runs.get(reuse.runId);
      if (r && r.status === 'in-progress' && r.missionVersion === mission.version) run = r;
    }
    this.active = { mission, cond, snap, run, stageId: run?.stageId ?? mission.stages[0].id };
    this.writeSession();
    try {
      host.setModule('A');
      applyConditions(host.state, mission, cond);
      if (run) this.event('reload');
      this.applyStageView(true);
      // 'preset'은 기존 "장면 초기화" 구독자(궤적·각도 재기 지우기, 패널 스크롤 등)를 다시 쓰기 위한 것
      notify('preset');
    } catch (err) {
      console.error('미션 시작 실패', err);
      this.active = null;
      this.restore(snap);
      this.clearSession();
      this.emit();
      return false;
    }
    this.emit();
    return true;
  }

  /** 미션 끝내기: 시작 전 상태로 되돌린다. 진행 중 기록은 남겨 두어 이어서 할 수 있다. reason 'class' = 선생님이 다른 활동을 엶 */
  exit(reason = 'exit'): void {
    const a = this.active;
    if (!a) return;
    if (a.run) {
      if (a.run.status === 'in-progress' && !a.run.prediction.submittedAt && reason !== 'class') a.run.prediction.exitsBefore++;
      this.event('exit', reason);
    }
    this.active = null;
    this.restore(a.snap);
    this.clearSession();
    this.emit();
  }

  private restore(snap: AppSnapshot): void {
    const host = this.host;
    restoreState(host.state, snap);
    host.setModule(snap.module, snap.tab ?? undefined);
    // setModule이 A를 떠날 때 실습 종류를 지울 수 있으므로 그 뒤에 되돌리고, B·C는 다시 그린다
    host.state.instrument.practice = snap.practice;
    if (snap.module !== 'A' && snap.tab) host.setModule(snap.module, snap.tab);
    notify('preset');
    // 'preset' 구독자가 화면 설정 열림을 지우므로 그 다음에 되돌린다
    host.setUi(snap.ui);
  }

  // ---------- 세션 (같은 탭 새로 고침) ----------

  private readSession(): SessionData | null {
    try {
      const raw = this.session.getItem(SESSION_KEY);
      return raw ? (JSON.parse(raw) as SessionData) : null;
    } catch {
      return null;
    }
  }
  private writeSession(): void {
    const a = this.active;
    if (!a) return;
    const data: SessionData = { missionId: a.mission.id, runId: a.run?.runId ?? null, snapshot: a.snap, savedAt: Date.now() };
    try {
      this.session.setItem(SESSION_KEY, JSON.stringify(data));
    } catch {
      /* 세션 저장소가 없으면 새로 고침 때 자유 탐구로 돌아간다 */
    }
  }
  private clearSession(): void {
    try {
      this.session.removeItem(SESSION_KEY);
    } catch {
      /* 무시 */
    }
  }
  /** 주소가 미션이 아닌 채로 시작했으면 낡은 세션을 지운다 */
  discardSession(): void {
    if (!this.active) this.clearSession();
  }

  // ---------- 기록 ----------

  private save(): void {
    const r = this.active?.run;
    if (!r) return;
    r.updatedAt = nowIso();
    r.stageId = this.active!.stageId;
    this.runs.put(r);
  }
  private event(type: string, detail?: string): void {
    const r = this.active?.run;
    if (!r) return;
    r.events.push(detail ? { at: nowIso(), type, detail } : { at: nowIso(), type });
    if (r.events.length > 300) r.events.splice(0, r.events.length - 300);
    this.save();
  }
  /** 변화 저장 후 패널에 알림. view = 천구 표시도 바뀌는 전환 */
  private changed(view = false, resetView = false): void {
    this.save();
    if (view) this.applyStageView(resetView);
    this.emit();
  }

  /** 시작 화면에서 [시작하기]: 새 기록 */
  begin(learner: string): void {
    const a = this.active;
    const name = normName(learner).slice(0, 20);
    if (!a || !name) return;
    for (const old of this.ownRuns(name)) {
      if (old.status === 'in-progress') {
        old.status = 'abandoned';
        old.updatedAt = nowIso();
        this.runs.put(old);
      }
    }
    const attempt = this.ownRuns(name).length + 1;
    a.run = newRun(a.mission, a.cond, name, attempt, this.host.sessionId, this.host.appVersion);
    this.writeSession();
    this.event('begin');
    this.goTo(a.mission.stages[1].id);
  }

  /** 시작 화면에서 [이어서 하기] */
  resume(runId: string): void {
    const a = this.active;
    const r = this.runs.get(runId);
    if (!a || !r || r.missionId !== a.mission.id || r.status !== 'in-progress' || this.foreign(runId)) return;
    // 저장(save)이 기록의 단계를 지금 화면 단계로 덮어쓰므로, 이어 갈 단계를 먼저 정해 둔다
    const target = r.stageId === 'intro' ? a.mission.stages[1].id : r.stageId;
    a.run = r;
    a.stageId = target;
    r.tasks ??= {};
    if (!r.sessionIds.includes(this.host.sessionId)) r.sessionIds.push(this.host.sessionId);
    if (r.sessionIds.length > 20) r.sessionIds.splice(0, r.sessionIds.length - 20);
    if (!r.prediction.submittedAt) r.prediction.resumesBefore++;
    this.writeSession();
    this.event('resume');
    this.goTo(target);
  }

  /** 기록 단계에서 [다시 하기]: 시작 화면으로 */
  restart(): void {
    const a = this.active;
    if (!a) return;
    a.run = null;
    this.writeSession();
    applyConditions(this.host.state, a.mission, a.cond);
    this.goTo(a.mission.stages[0].id);
  }

  /** 다른 창·탭으로 간 횟수 (예측 제출 전만 센다) */
  noteHidden(): void {
    const r = this.active?.run;
    if (r && this.stage?.kind === 'predict' && !r.prediction.submittedAt) {
      r.prediction.hiddenBefore++;
      this.event('page-hidden');
    }
  }

  private goTo(stageId: string): void {
    const a = this.active!;
    a.stageId = stageId;
    const st = this.stage!;
    if (st.kind === 'predict' && a.run && !a.run.prediction.enteredAt) a.run.prediction.enteredAt = nowIso();
    this.event('stage', stageId);
    this.applyStageView(st.view.resetView);
    this.emit();
  }

  private nextStage(): void {
    const a = this.active!;
    const i = a.mission.stages.findIndex((s) => s.id === a.stageId);
    const next = a.mission.stages[i + 1];
    if (next) this.goTo(next.id);
  }

  /** 지금 시계가 가리켜야 할 시각: 미션 시각, 시각을 움직이는 문항이면 그만큼 뒤 */
  private expectedTime(): number {
    const a = this.active!;
    return a.cond.utcMs + this.timeOffset() * 60_000;
  }
  /** 지금 문항의 시각 막대 (분). 시각을 움직이지 않는 단계면 0 */
  timeOffset(): number {
    const st = this.stage;
    if (st?.kind !== 'task' || !st.time) return 0;
    return this.taskRecord(st.id)?.timeMin ?? st.time.start;
  }
  /** 지금 화면의 조건 (시각을 움직였으면 그 시각) */
  viewCondition(): Condition | null {
    const a = this.active;
    return a ? shiftCondition(a.mission, a.cond, this.timeOffset()) : null;
  }

  /** 미션 조건이 흐트러졌으면 다시 적용 (채점은 언제나 run.condition만 쓴다) */
  private recheckConditions(): void {
    const a = this.active!;
    if (!conditionMatches(this.host.state, a.cond, this.expectedTime())) {
      applyConditions(this.host.state, a.mission, a.cond);
      this.setClock();
      this.event('condition-reapplied');
    }
  }
  /** 고정한 시계를 지금 단계의 시각으로 */
  private setClock(): void {
    const clock = this.host.state.clock;
    const t = this.expectedTime();
    if (clock.time === t) return;
    clock.setLocked(false);
    clock.setTime(t);
    clock.setLocked(true);
    updateSnapshot(this.host.state);
  }

  // ---------- 예측 ----------

  /** 자오선 위 표시 (예측 단계: 예측, 실험 tap 과제: 시도 표시) */
  placeMarker(m: number): void {
    const a = this.active;
    const r = a?.run;
    const st = this.stage;
    if (!a || !r || !st) return;
    const v = Math.max(0, Math.min(180, Math.round(m)));
    if (st.kind === 'predict' && !r.prediction.submittedAt) {
      r.prediction.m = v;
      r.prediction.moves++;
      if (r.prediction.firstM === null) r.prediction.firstM = v;
      this.changed();
    } else if (st.kind === 'experiment' && this.currentStep()?.task.kind === 'tap' && !this.stepRecord()?.done) {
      r.experiment.tapM = v;
      this.changed();
    }
  }

  setPrediction(patch: { basis?: string | null; confidence?: string | null }): void {
    const r = this.run;
    if (!r || r.prediction.submittedAt || this.stage?.kind !== 'predict') return;
    if (patch.basis !== undefined) r.prediction.basis = patch.basis;
    if (patch.confidence !== undefined) r.prediction.confidence = patch.confidence;
    this.changed();
  }

  /** 예측을 내기 전에 부족한 것 (패널이 목록으로 보여 준다) */
  predictionMissing(): string[] {
    const r = this.run;
    const st = this.stage as PredictStage;
    if (!r || st?.kind !== 'predict') return [];
    const out: string[] = [];
    const m = r.prediction.m;
    if (m === null) out.push(this.t(`분홍 선 위에 {${st.target}.alias}를 표시해 주세요.`));
    else if (Math.abs(m - 90) < st.input.zenithGapDeg) out.push('천정에서 조금 더 떨어진 곳에 표시해 주세요.');
    if (!r.prediction.basis) out.push('무엇을 보고 정했는지 골라 주세요.');
    return out;
  }

  submitPrediction(): boolean {
    const r = this.run;
    if (!r || this.stage?.kind !== 'predict' || r.prediction.submittedAt || this.predictionMissing().length) return false;
    this.recheckConditions();
    r.prediction.submittedAt = nowIso();
    this.event('predict-submit', String(r.prediction.m));
    this.nextStage();
    return true;
  }

  // ---------- 실험 ----------

  currentStep() {
    const st = this.stage;
    const r = this.run;
    if (st?.kind !== 'experiment' || !r) return null;
    return st.steps[r.experiment.step] ?? null;
  }
  stepRecord(id = this.currentStep()?.id): StepRecord | null {
    const r = this.run;
    if (!r || !id) return null;
    return (r.experiment.steps[id] ??= { tries: 0, ok: null, answers: [], done: false });
  }

  private finishTry(answer: number | string, ok: boolean): void {
    const step = this.currentStep()!;
    const rec = this.stepRecord()!;
    rec.tries++;
    rec.answers.push(answer);
    if (ok) {
      rec.ok = true;
      rec.done = true;
    } else if (rec.tries >= step.maxTries) {
      rec.ok = false;
      rec.done = true;
    }
    this.event('experiment', `${step.id}:${answer}:${ok ? 'ok' : 'miss'}`);
    this.changed();
  }

  checkTap(): void {
    const step = this.currentStep();
    const r = this.run;
    if (!step || !r || step.task.kind !== 'tap' || this.stepRecord()!.done || r.experiment.tapM === null) return;
    this.finishTry(r.experiment.tapM, tapOk(this.active!.cond, r.experiment.tapM, step.task.tolDeg));
  }

  setProbe(dec: number): void {
    const step = this.currentStep();
    const r = this.run;
    if (!step || !r || step.task.kind !== 'probe') return;
    r.experiment.probeDec = Math.max(step.task.decMin, Math.min(step.task.decMax, Math.round(dec)));
    this.changed();
  }

  submitProbe(): void {
    const step = this.currentStep();
    const r = this.run;
    if (!step || !r || step.task.kind !== 'probe' || this.stepRecord()!.done) return;
    this.finishTry(r.experiment.probeDec, probeOk(this.active!.cond, r.experiment.probeDec, step.task.tolDeg));
  }

  /** [별 A 보이기] */
  reveal(): void {
    const r = this.run;
    const step = this.currentStep();
    if (!r || !step?.button || r.experiment.revealed) return;
    r.experiment.revealed = true;
    this.event('reveal', step.id);
    this.changed(true);
  }

  chooseStep(id: string): void {
    const step = this.currentStep();
    const r = this.run;
    if (!step || !r || step.task.kind !== 'choice' || this.stepRecord()!.done || (step.button && !r.experiment.revealed)) return;
    const st = this.stage as ExperimentStage;
    const actual = missionTarget(this.active!.mission, this.active!.cond, st.target).side;
    this.finishTry(id, id === actual);
  }

  /** 다음 실험 단계로, 마지막이면 검증으로 */
  nextStep(): void {
    const r = this.run;
    const st = this.stage as ExperimentStage;
    if (!r || st?.kind !== 'experiment' || !this.stepRecord()?.done) return;
    if (r.experiment.step < st.steps.length - 1) {
      r.experiment.step++;
      this.changed(true);
      return;
    }
    this.enterVerify();
  }

  private enterVerify(): void {
    const a = this.active!;
    const r = a.run!;
    const i = a.mission.stages.findIndex((s) => s.id === a.stageId);
    const verify = a.mission.stages.slice(i + 1).find((s) => s.kind === 'verify') as VerifyStage;
    this.recheckConditions();
    const res = evaluatePrediction(a.mission, a.cond, verify, r.prediction.m!, r.prediction.basis);
    r.result = res;
    this.event('verify', `${res.verdict}:${res.diagnosis}`);
    this.goTo(verify.id);
  }

  // ---------- 문항 ----------

  taskRecord(id = this.stage?.id): TaskRecord | null {
    const r = this.run;
    const st = this.active?.mission.stages.find((s) => s.id === id);
    if (!r || st?.kind !== 'task') return null;
    r.tasks ??= {};
    return (r.tasks[st.id] ??= {
      draft: { choice: null, blanks: {}, point: null, basis: null },
      confidence: null,
      tries: [],
      done: false,
      ok: null,
      code: null,
      timeMin: st.time ? st.time.start : null,
    });
  }

  /** 답 고르기 (내기 전). point는 [방위각, 고도] */
  setTaskDraft(patch: { choice?: string; blank?: [string, string]; point?: [number, number]; basis?: string; confidence?: string | null }): void {
    const st = this.stage;
    const rec = this.taskRecord();
    if (st?.kind !== 'task' || !rec || rec.done) return;
    const d = rec.draft;
    if (patch.choice !== undefined) d.choice = patch.choice;
    if (patch.blank) d.blanks[patch.blank[0]] = patch.blank[1];
    if (patch.point) d.point = [Math.round(patch.point[0] * 10) / 10, Math.max(-90, Math.min(90, Math.round(patch.point[1] * 10) / 10))];
    if (patch.basis !== undefined) d.basis = patch.basis;
    if (patch.confidence !== undefined) rec.confidence = patch.confidence;
    this.changed();
  }

  /** 시각 막대 (분) */
  setTaskTime(minutes: number): void {
    const st = this.stage;
    const rec = this.taskRecord();
    if (st?.kind !== 'task' || !st.time || !rec) return;
    const t = st.time;
    const v = Math.max(t.from, Math.min(t.to, Math.round(minutes / t.step) * t.step));
    if (rec.timeMin === v) return;
    rec.timeMin = v;
    this.setClock();
    this.save();
    this.emit();
  }

  /** 문항을 내기 전에 부족한 것 */
  taskMissing(): string[] {
    const st = this.stage;
    const rec = this.taskRecord();
    if (st?.kind !== 'task' || !rec || rec.done) return [];
    const out: string[] = [];
    if (!this.gradeDraft()) {
      const a = st.answer;
      out.push(a.kind === 'choice' ? '답을 골라 주세요.' : a.kind === 'blanks' ? '빈칸을 모두 골라 주세요.' : this.t(`천구를 눌러 {${a.target}.alias}를 놓아 주세요.`));
    }
    if (st.basis && !rec.draft.basis) out.push('무엇을 보고 정했는지 골라 주세요.');
    return out;
  }
  private gradeDraft(): TaskGrade | null {
    const a = this.active!;
    const st = this.stage as TaskStage;
    return gradeTask(a.mission, a.cond, st, this.taskRecord()!.draft);
  }

  /** 답 내기: 맞히거나 기회를 다 쓰면 끝난다. 틀렸고 기회가 남으면 고른 답은 그대로 두고 다시 고치게 한다 */
  submitTask(): TaskGrade | null {
    const st = this.stage;
    const rec = this.taskRecord();
    if (st?.kind !== 'task' || !rec || rec.done || this.taskMissing().length) return null;
    this.recheckConditions();
    const g = this.gradeDraft()!;
    const basis = rec.draft.basis;
    if (!rec.tries.length) rec.code = taskCode(st, g, basis);
    rec.tries.push({ value: g.value, basis, ok: g.ok, ...(g.place ? { sepDeg: Math.round(g.place.sepDeg * 10) / 10 } : {}), at: nowIso() });
    if (g.ok || rec.tries.length >= st.maxTries) {
      rec.done = true;
      rec.ok = g.ok;
    }
    this.event('task', `${st.id}:${g.value}:${g.ok ? 'ok' : 'miss'}`);
    this.changed(rec.done && !!st.viewAfter, false);
    return g;
  }

  // ---------- 검증 뒤 ----------

  /** [다음] (검증·문항·도전 뒤) */
  next(): void {
    const st = this.stage;
    const r = this.run;
    if (!st || !r) return;
    if (st.kind === 'task' && !this.taskRecord()?.done) return;
    if (st.kind === 'transfer' && !r.transfer.submitted) return;
    if (st.kind !== 'verify' && st.kind !== 'task' && st.kind !== 'transfer') return;
    this.nextStage();
  }

  setTransfer(patch: { choice?: Side; basis?: string }): void {
    const r = this.run;
    if (!r || this.stage?.kind !== 'transfer' || r.transfer.submitted) return;
    if (patch.choice) r.transfer.choice = patch.choice;
    if (patch.basis) r.transfer.basis = patch.basis;
    this.changed();
  }
  submitTransfer(): void {
    const a = this.active;
    const r = a?.run;
    const st = this.stage as TransferStage;
    if (!a || !r || st?.kind !== 'transfer' || r.transfer.submitted || !r.transfer.choice || !r.transfer.basis) return;
    const actual = missionTarget(a.mission, a.cond, st.target).side;
    r.transfer.submitted = true;
    r.transfer.actual = actual;
    r.transfer.verdict = r.transfer.choice === actual ? 'match' : 'mismatch';
    this.event('transfer', `${r.transfer.choice}:${r.transfer.verdict}`);
    this.changed(true, true);
  }

  setConclusion(patch: { option?: string; evidence?: string }): void {
    const r = this.run;
    const st = this.stage as ConcludeStage;
    if (!r || st?.kind !== 'conclude' || r.conclusion.done) return;
    if (patch.option) r.conclusion.option = patch.option;
    if (patch.evidence) {
      r.conclusion.evidence = patch.evidence;
      r.conclusion.text = this.t(st.evidence.options.find((o) => o.id === patch.evidence)?.text ?? '');
    }
    this.changed();
  }
  conclusionReady(): boolean {
    const r = this.run;
    const st = this.stage as ConcludeStage;
    if (!r || st?.kind !== 'conclude' || r.conclusion.done || !r.conclusion.option) return false;
    return !!r.conclusion.evidence && st.evidence.options.some((o) => o.id === r.conclusion.evidence);
  }
  submitConclusion(): void {
    const r = this.run;
    const st = this.stage as ConcludeStage;
    if (!r || !this.conclusionReady()) return;
    const c = r.conclusion;
    const correct = c.option === st.correct && st.evidence.correct.includes(c.evidence!);
    c.attempts.push({ option: c.option!, evidence: c.evidence!, text: c.text, usedStarter: false, correct, at: nowIso() });
    if (correct || c.attempts.length >= st.maxAttempts) c.done = true;
    else {
      // 답을 틀렸으면 답을, 근거만 틀렸으면 근거를 다시 고르게 한다
      if (c.option !== st.correct) c.option = null;
      c.evidence = null;
      c.text = '';
    }
    this.event('conclude', `${c.attempts[c.attempts.length - 1].option}+${c.attempts[c.attempts.length - 1].evidence}:${correct ? 'ok' : 'retry'}`);
    this.changed();
  }

  /** [미션 완료] */
  finish(): void {
    const r = this.run;
    if (!r || this.stage?.kind !== 'conclude' || !r.conclusion.done) return;
    r.status = 'completed';
    r.finishedAt = nowIso();
    this.event('finish');
    this.nextStage();
  }
  /** 결론 단계가 없는 미션: 마지막 문항 다음의 [미션 완료] */
  finishTasks(): void {
    const r = this.run;
    const a = this.active;
    const st = this.stage;
    if (!r || !a || st?.kind !== 'task' || !this.taskRecord()?.done) return;
    const i = a.mission.stages.findIndex((s) => s.id === st.id);
    if (a.mission.stages[i + 1]?.kind !== 'record') return;
    r.status = 'completed';
    r.finishedAt = nowIso();
    this.event('finish');
    this.nextStage();
  }
  /** 다음 단계가 기록이면 (마지막 문항) */
  isLastBeforeRecord(): boolean {
    const a = this.active;
    if (!a) return false;
    const i = a.mission.stages.findIndex((s) => s.id === a.stageId);
    return a.mission.stages[i + 1]?.kind === 'record';
  }

  // ---------- 천구 화면 ----------

  resetView(): void {
    const a = this.active;
    if (!a) return;
    const c = a.mission.conditions;
    const look = this.currentView()?.look ?? c.sphereView;
    this.host.state.sky.sphereView = [look[0], look[1]];
    this.host.state.sky.sphereZoom = c.sphereZoom;
    this.emit();
  }

  /** 지금 단계의 화면 설정 (실험 공개·도전 제출·문항을 다 한 뒤에는 바뀐 화면) */
  currentView(): StageView | null {
    const st = this.stage;
    const r = this.run;
    if (!st) return null;
    if (st.kind === 'experiment' && r?.experiment.revealed) return st.revealView;
    if (st.kind === 'transfer' && r?.transfer.submitted) return st.viewAfter;
    if (st.kind === 'task' && st.viewAfter && r?.tasks?.[st.id]?.done) return st.viewAfter;
    return st.view;
  }

  /** 단계 화면을 AppState에 쓴다 (선택한 별, 좌표 호, 시점, 시각) */
  private applyStageView(resetView: boolean): void {
    const a = this.active;
    const view = this.currentView();
    if (!a || !view) return;
    const st = this.host.state;
    const sel = view.select ? a.mission.targets[view.select] : null;
    st.selection = sel?.kind === 'catalog' ? { kind: 'star', hip: sel.hip } : null;
    st.sky.coordArcs = view.arcs;
    if (resetView) {
      const c = a.mission.conditions;
      const look = view.look ?? c.sphereView;
      st.sky.sphereView = [look[0], look[1]];
      st.sky.sphereZoom = c.sphereZoom;
    }
    this.setClock();
    notify('mission');
  }

  /** 시각을 움직일 때 패널에 보이는 미션 별의 고도·방위 */
  readouts(): Readout[] {
    const a = this.active;
    const st = this.stage;
    const cond = this.viewCondition();
    if (!a || st?.kind !== 'task' || !cond) return [];
    return (st.readouts ?? []).map((k) => {
      const t = missionTarget(a.mission, cond, k);
      return { key: k, alias: a.mission.targets[k].alias, altDeg: t.altDeg, azDeg: t.azDeg };
    });
  }

  /** 미션 별 표시 이름: 공개했으면 '별 A (알데바란)' */
  private nameOf(k: TargetKey, view: StageView, info: TargetInfo): string {
    const t = this.active!.mission.targets[k];
    return view.revealNames.includes(k) || t.open ? (t.alias === info.name ? t.alias : `${t.alias} (${info.name})`) : t.alias;
  }

  /** 천구 모형에 넘길 표시 계약 */
  sphereView(): SphereMissionView | null {
    const a = this.active;
    const st = this.stage;
    const view = this.currentView();
    if (!a || !st || !view) return null;
    const r = a.run;
    const cond = this.viewCondition()!;
    const info = (k: TargetKey) => missionTarget(a.mission, cond, k);
    const catalogHip = (k: TargetKey) => {
      const t = a.mission.targets[k];
      return t.kind === 'catalog' ? t.hip : 0;
    };
    const keys = Object.keys(a.mission.targets);
    const names: Record<number, string> = {};
    for (const k of view.targets) if (catalogHip(k)) names[catalogHip(k)] = this.nameOf(k, view, info(k));
    const markers: MissionMarker[] = [];
    const curves: MissionCurve[] = [];
    let connector: [Vec3, Vec3] | null = null;
    let pulse: Vec3 | null = null;
    let pointer: SphereMissionView['pointer'] = view.pointer;
    let tint: Side | null = null;
    const m = r?.prediction.m ?? null;
    if (view.tint === 'prediction' && m !== null && Math.abs(m - 90) >= 1) tint = meridianReading(m).side;
    if (view.tint === 'actual' && view.select) tint = info(view.select).side;

    // 눈금·원·일주권 (별 아래에 깔린다)
    if (view.grid === 'altaz') {
      for (const alt of [30, 60]) curves.push({ pts: altCircle(alt), color: GRID_COLOR, width: 1, label: `고도 ${alt}°`, labelAt: 60 });
      for (let az = 0; az < 360; az += 45) curves.push({ pts: azLine(az).slice(0, 31), color: GRID_COLOR, width: 1, label: `${az}°`, labelAt: 27 });
    } else if (view.grid === 'radec') {
      for (const dec of [-30, 30, 60]) curves.push({ pts: decCircle(dec, cond), color: GRID_COLOR, width: 1, label: `적위 ${fmtSigned(dec, 0)}`, labelAt: bestLabelIndex(decCircle(dec, cond)) });
      for (let h = 0; h < 24; h += 3) curves.push({ pts: raLine(h * 15, cond), color: GRID_COLOR, width: 1, label: `적경 ${h}h`, labelAt: 30 });
    }
    for (const c of view.circles ?? []) {
      const pts = c.kind === 'dec' ? decCircle(c.deg, cond) : c.kind === 'ra' ? raLine(c.deg, cond) : altCircle(c.deg);
      curves.push({ pts, color: CIRCLE_COLOR, width: 2.6, label: this.t(c.label), labelAt: bestLabelIndex(pts), labelMoves: true });
    }
    for (const k of view.paths ?? []) {
      const pts = dailyPath(info(k).v, cond);
      // 지평선 위는 굵게, 아래는 흐리게: 끊어지는 곳마다 나눈다
      let run: Vec3[] = [];
      const flush = (above: boolean) => {
        if (run.length > 1) curves.push({ pts: run, color: PATH_COLOR, width: above ? 2.4 : 1.6, faint: !above });
        run = [];
      };
      pts.forEach((p, i) => {
        const above = p[2] >= 0;
        if (i && above !== pts[i - 1][2] >= 0) {
          run.push(p);
          flush(!above);
          run.push(pts[i - 1]);
        }
        run.push(p);
      });
      flush(pts[pts.length - 1][2] >= 0);
    }

    if (st.kind === 'predict' && m !== null) markers.push({ hor: meridianPoint(m), kind: 'prediction-pending', label: '내 예측' });
    const submitted = !!r?.prediction.submittedAt && m !== null;
    if (submitted && (st.kind === 'experiment' || st.kind === 'verify')) {
      markers.push({ hor: meridianPoint(m), kind: 'prediction', label: '내 예측' });
    }
    if (st.kind === 'experiment' && r) {
      const step = r.experiment.step;
      const eq = equatorOnMeridian(a.cond);
      const tap = this.stepRecord(st.steps[0].id)!;
      if (step === 0) {
        pointer = tap.done ? 'none' : 'meridian';
        if (!tap.done && r.experiment.tapM !== null) markers.push({ hor: meridianPoint(r.experiment.tapM), kind: 'draft' });
        if (!tap.done && tap.tries >= 2) pulse = eq.hor;
      }
      if (tap.done) markers.push({ hor: eq.hor, kind: 'guide', label: '천구 적도와 자오선이 만나는 곳' });
      if (step >= 1) {
        const dec = r.experiment.probeDec;
        markers.push({ hor: meridianStarHor(a.cond, dec), kind: 'probe', label: `시험 별 · 적위 ${fmtSigned(dec, 0)}` });
      }
    }
    // 노란 별 표시: 단계가 정한 별, 도전 답을 낸 뒤와 결론에서는 고르지 않은 미션 별
    const namedByMarker: number[] = [];
    const marked = new Set(view.marks ?? []);
    if ((st.kind === 'transfer' && r?.transfer.submitted) || st.kind === 'conclude') for (const k of view.targets) if (k !== view.select) marked.add(k);
    for (const k of marked) {
      const t = info(k);
      markers.push({ hor: t.hor, kind: 'actual', label: this.nameOf(k, view, t) });
      if (catalogHip(k)) namedByMarker.push(catalogHip(k));
    }
    if (st.kind === 'verify' && submitted) connector = [meridianPoint(m), info(st.target).hor];
    let task: TaskRecord | null = null;
    if (st.kind === 'task') {
      task = this.taskRecord(st.id);
      const a2 = st.answer;
      if (a2.kind === 'place' && task) {
        const pt = task.draft.point;
        if (!task.done) pointer = 'sphere';
        if (pt) markers.push({ hor: altAzToHorVec(pt[0], pt[1]), kind: task.done ? 'prediction' : 'prediction-pending', label: '내가 놓은 곳' });
        if (task.done && pt) connector = [altAzToHorVec(pt[0], pt[1]), info(a2.target).hor];
      }
    }
    // 가상 별을 고르면 좌표 호는 렌더러가 이 벡터로 그린다
    const sel = view.select ? a.mission.targets[view.select] : null;
    const virtual = sel && sel.kind === 'synthetic' ? { v: info(view.select!).v, name: this.nameOf(view.select!, view, info(view.select!)) } : null;
    const meridianEmphasis = pointer === 'meridian';
    return {
      stars: view.stars,
      showHips: view.targets.map(catalogHip).filter(Boolean),
      hideHips: keys.filter((k) => !view.targets.includes(k)).map(catalogHip).filter(Boolean),
      names,
      starNames: view.starNames,
      namedByMarker,
      bodies: view.bodies,
      hover: view.hover,
      pointer,
      primeVertical: true,
      meridianEmphasis,
      tint,
      markers,
      curves,
      virtual,
      connector,
      pulse,
      rotate: true,
      zoom: true,
      ariaLabel: this.ariaLabel(st, markers.length > 0),
    };
  }

  private ariaLabel(st: Stage, hasMarker: boolean): string {
    const base = '천구 모형. 지평선, 자오선, 천구 적도, 동–천정–서 선이 보여요.';
    if (st.kind === 'intro' || st.kind === 'predict') return base + (hasMarker ? ' 내 예측 표시가 있어요.' : '');
    if (st.kind === 'task' && st.answer.kind === 'place') return base + ' 천구를 누르면 그 자리에 별을 놓아요. 화살표 키로도 옮길 수 있어요.';
    return base;
  }

  // ---------- 개발용: 단계로 바로 가기 (스크린숏 점검) ----------

  /** 고정 입력으로 stageId까지 진행. m은 예측 위치 (기본 130 = 북쪽 하늘). 문항은 정답을 낸다 */
  debugJump(stageId: string, m = 130): void {
    const a = this.active;
    if (!a) return;
    if (!a.run) this.begin('개발 시연');
    const order = a.mission.stages.map((s) => s.id);
    const target = order.indexOf(stageId);
    for (let guard = 0; guard < 60 && order.indexOf(a.stageId) < target; guard++) {
      const st = this.stage!;
      if (st.kind === 'predict') {
        this.placeMarker(m);
        this.setPrediction({ basis: m > 90 ? 'sign' : 'zenith' });
        this.submitPrediction();
      } else if (st.kind === 'experiment') {
        const step = this.currentStep()!;
        const rec = this.stepRecord()!;
        if (!rec.done) {
          if (step.task.kind === 'tap') {
            this.placeMarker(equatorOnMeridian(a.cond).m);
            this.checkTap();
          } else if (step.task.kind === 'probe') {
            this.setProbe(Math.round(a.cond.latDeg));
            this.submitProbe();
          } else {
            this.reveal();
            this.chooseStep(sideOf(missionTarget(a.mission, a.cond, st.target).hor));
          }
        }
        this.nextStep();
      } else if (st.kind === 'task') {
        if (!this.taskRecord()!.done) {
          this.answerCorrectly(st);
          this.submitTask();
        }
        if (this.isLastBeforeRecord()) this.finishTasks();
        else this.next();
      } else if (st.kind === 'transfer') {
        this.setTransfer({ choice: 'north', basis: st.basis.options[0].id });
        this.submitTransfer();
        this.next();
      } else if (st.kind === 'conclude') {
        this.setConclusion({ option: st.correct, evidence: st.evidence.correct[0] });
        this.submitConclusion();
        this.finish();
      } else this.next();
    }
    // 예측 단계에서 멈추면 표시만 놓는다 (제출하지 않음)
    if (this.stage?.kind === 'predict' && this.stage.id === stageId) this.placeMarker(m);
  }

  /** 문항의 정답을 고른다 (개발용·시험용) */
  answerCorrectly(st: TaskStage): void {
    const a = st.answer;
    if (a.kind === 'choice') this.setTaskDraft({ choice: a.correct });
    else if (a.kind === 'blanks') for (const [id, b] of Object.entries(a.blanks)) this.setTaskDraft({ blank: [id, b.correct] });
    else {
      const t = missionTarget(this.active!.mission, this.active!.cond, a.target);
      this.setTaskDraft({ point: [t.azDeg, t.altDeg] });
    }
    if (st.basis) this.setTaskDraft({ basis: st.basis.options[0].id });
  }
}

/** 원 위에서 이름표를 붙일 점: 지평선 위이고 남쪽에 가까운 점 */
function bestLabelIndex(pts: Vec3[]): number {
  let best = 0;
  let score = -Infinity;
  pts.forEach((p, i) => {
    const s = (p[2] >= 0.05 ? 2 : 0) - p[1] + p[2] * 0.3;
    if (s > score) {
      score = s;
      best = i;
    }
  });
  return best;
}

function newRun(mission: Mission, cond: Condition, learner: string, attempt: number, sessionId: string, appVersion: string): MissionRun {
  const t = nowIso();
  const probe = (mission.stages.find((s) => s.kind === 'experiment') as ExperimentStage | undefined)?.steps.find((s) => s.task.kind === 'probe');
  return {
    format: 'bhnb-mission-run',
    formatVersion: 1,
    runId: newId(),
    missionId: mission.id,
    missionVersion: mission.version,
    appVersion,
    learner,
    attempt,
    status: 'in-progress',
    startedAt: t,
    updatedAt: t,
    finishedAt: null,
    stageId: mission.stages[0].id,
    condition: { timeUtc: cond.timeUtc, latDeg: cond.latDeg, lonDeg: cond.lonDeg, lstDeg: cond.lstDeg },
    prediction: { m: null, firstM: null, moves: 0, basis: null, text: '', confidence: null, enteredAt: null, submittedAt: null, exitsBefore: 0, resumesBefore: 0, hiddenBefore: 0 },
    experiment: { step: 0, revealed: false, tapM: null, probeDec: probe?.task.kind === 'probe' ? probe.task.start : 0, steps: {} },
    result: null,
    reflection: { required: false, text: '', usedStarter: false },
    transfer: { choice: null, basis: null, submitted: false, actual: null, verdict: null },
    conclusion: { option: null, evidence: null, text: '', usedStarter: false, attempts: [], done: false },
    tasks: {},
    sessionIds: [sessionId],
    events: [],
  };
}
