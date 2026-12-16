// 미션 진행: 단계 기계, 상태 적용·복원 순서, 천구 표시 계산, 기록 저장.
// DOM은 쓰지 않는다. 패널(src/ui/mission-panel.ts)이 이 컨트롤러를 읽고 부른다.
import { fmtSigned } from '../engine/coord-arcs';
import type { Vec3 } from '../engine/coords';
import { notify, type AppState, type ModuleId } from '../state';
import type { MissionMarker, SphereMissionView } from '../views/mission-overlay';
import { applyConditions, captureSnapshot, conditionMatches, restoreState, type AppSnapshot, type HostUi } from './app-snapshot';
import {
  evaluatePrediction,
  fillTemplate,
  ownCharCount,
  probeOk,
  reflectionRequired,
  tapOk,
  templateContext,
  type TemplateContext,
} from './evaluator';
import { equatorOnMeridian, meridianPoint, meridianReading, meridianStarHor, missionTarget, resolveCondition, sideOf, type Condition } from './geometry';
import type {
  ConcludeStage,
  ExperimentStage,
  Mission,
  MissionRun,
  PredictStage,
  ReflectStage,
  Side,
  Stage,
  StageView,
  StepRecord,
  TargetKey,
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

  /** 지금 공개된 정보만 담은 템플릿 */
  context(): TemplateContext {
    const a = this.active!;
    const r = a.run;
    return templateContext(a.mission, a.cond, { A: !!r?.prediction.submittedAt, B: !!r?.transfer.submitted }, r);
  }
  t(text: string): string {
    return fillTemplate(text, this.context());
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

  /** 미션 조건이 흐트러졌으면 다시 적용 (채점은 언제나 run.condition만 쓴다) */
  private recheckConditions(): void {
    const a = this.active!;
    if (!conditionMatches(this.host.state, a.cond)) {
      applyConditions(this.host.state, a.mission, a.cond);
      this.event('condition-reapplied');
    }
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

  setPrediction(patch: { basis?: string | null; text?: string; confidence?: string | null }): void {
    const r = this.run;
    if (!r || r.prediction.submittedAt || this.stage?.kind !== 'predict') return;
    if (patch.basis !== undefined) r.prediction.basis = patch.basis;
    if (patch.text !== undefined) r.prediction.text = patch.text.slice(0, 500);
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
    if (ownCharCount(r.prediction.text, []) < st.explain.minChars) out.push(`까닭을 ${st.explain.minChars}자 이상 써 주세요.`);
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
    const reflect = a.mission.stages.find((s) => s.kind === 'reflect') as ReflectStage | undefined;
    r.reflection.required = reflect ? reflectionRequired(reflect.optionalFor, res.diagnosis, res.verdict) : false;
    this.event('verify', `${res.verdict}:${res.diagnosis}`);
    this.goTo(verify.id);
  }

  // ---------- 검증 뒤 ----------

  /** [다음] (검증·고쳐 쓰기·도전 뒤) */
  next(): void {
    const st = this.stage;
    const r = this.run;
    if (!st || !r) return;
    if (st.kind === 'reflect' && !this.reflectionOk()) return;
    if (st.kind === 'transfer' && !r.transfer.submitted) return;
    if (st.kind !== 'verify' && st.kind !== 'reflect' && st.kind !== 'transfer') return;
    this.nextStage();
  }

  setReflection(text: string, usedStarter?: boolean): void {
    const r = this.run;
    if (!r || this.stage?.kind !== 'reflect') return;
    r.reflection.text = text.slice(0, 500);
    if (usedStarter) r.reflection.usedStarter = true;
    this.changed();
  }
  reflectionOk(): boolean {
    const r = this.run;
    const st = this.stage as ReflectStage;
    if (!r || st?.kind !== 'reflect') return false;
    return !r.reflection.required || ownCharCount(r.reflection.text, st.starters) >= st.minChars;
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

  setConclusion(patch: { option?: string; text?: string; usedStarter?: boolean }): void {
    const r = this.run;
    if (!r || this.stage?.kind !== 'conclude' || r.conclusion.done) return;
    if (patch.option) r.conclusion.option = patch.option;
    if (patch.text !== undefined) r.conclusion.text = patch.text.slice(0, 500);
    if (patch.usedStarter) r.conclusion.usedStarter = true;
    this.changed();
  }
  conclusionReady(): boolean {
    const r = this.run;
    const st = this.stage as ConcludeStage;
    if (!r || st?.kind !== 'conclude' || r.conclusion.done || !r.conclusion.option) return false;
    return ownCharCount(r.conclusion.text, st.starters.map((s) => this.t(s))) >= st.explain.minChars;
  }
  submitConclusion(): void {
    const r = this.run;
    const st = this.stage as ConcludeStage;
    if (!r || !this.conclusionReady()) return;
    const c = r.conclusion;
    const correct = c.option === st.correct;
    c.attempts.push({ option: c.option!, text: c.text, usedStarter: c.usedStarter, correct, at: nowIso() });
    if (correct || c.attempts.length >= st.maxAttempts) c.done = true;
    else c.option = null;
    this.event('conclude', `${c.attempts[c.attempts.length - 1].option}:${correct ? 'ok' : 'retry'}`);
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

  // ---------- 천구 화면 ----------

  resetView(): void {
    const a = this.active;
    if (!a) return;
    const c = a.mission.conditions;
    this.host.state.sky.sphereView = [c.sphereView[0], c.sphereView[1]];
    this.host.state.sky.sphereZoom = c.sphereZoom;
    this.emit();
  }

  /** 지금 단계의 화면 설정 (실험 공개·도전 제출 뒤에는 바뀐 화면) */
  currentView(): StageView | null {
    const st = this.stage;
    const r = this.run;
    if (!st) return null;
    if (st.kind === 'experiment' && r?.experiment.revealed) return st.revealView;
    if (st.kind === 'transfer' && r?.transfer.submitted) return st.viewAfter;
    return st.view;
  }

  /** 단계 화면을 AppState에 쓴다 (선택한 별, 좌표 호, 시점) */
  private applyStageView(resetView: boolean): void {
    const a = this.active;
    const view = this.currentView();
    if (!a || !view) return;
    const st = this.host.state;
    st.selection = view.select ? { kind: 'star', hip: a.mission.targets[view.select].hip } : null;
    st.sky.coordArcs = view.arcs;
    if (resetView) {
      const c = a.mission.conditions;
      st.sky.sphereView = [c.sphereView[0], c.sphereView[1]];
      st.sky.sphereZoom = c.sphereZoom;
    }
    notify('mission');
  }

  /** 천구 모형에 넘길 표시 계약 */
  sphereView(): SphereMissionView | null {
    const a = this.active;
    const st = this.stage;
    const view = this.currentView();
    if (!a || !st || !view) return null;
    const r = a.run;
    const hip = (k: TargetKey) => a.mission.targets[k].hip;
    const keys = Object.keys(a.mission.targets) as TargetKey[];
    const names: Record<number, string> = {};
    for (const k of view.targets) {
      const t = a.mission.targets[k];
      names[t.hip] = view.revealNames.includes(k) ? `${t.alias} (${missionTarget(a.mission, a.cond, k).name})` : t.alias;
    }
    const markers: MissionMarker[] = [];
    let connector: [Vec3, Vec3] | null = null;
    let pulse: Vec3 | null = null;
    let pointer = view.pointer;
    let tint: Side | null = null;
    const m = r?.prediction.m ?? null;
    if (view.tint === 'prediction' && m !== null && Math.abs(m - 90) >= 1) tint = meridianReading(m).side;
    if (view.tint === 'actual' && view.select) tint = missionTarget(a.mission, a.cond, view.select).side;

    if (st.kind === 'predict' && m !== null) markers.push({ hor: meridianPoint(m), kind: 'prediction-pending', label: '내 예측' });
    const submitted = !!r?.prediction.submittedAt && m !== null;
    if (submitted && (st.kind === 'experiment' || st.kind === 'verify' || st.kind === 'reflect')) {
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
    // 도전 답을 낸 뒤와 결론: 고르지 않은 미션 별(별 A)은 노란 별 표시와 이름표로 남긴다
    const namedByMarker: number[] = [];
    if ((st.kind === 'transfer' && r?.transfer.submitted) || st.kind === 'conclude') {
      for (const k of view.targets) {
        if (k === view.select) continue;
        markers.push({ hor: missionTarget(a.mission, a.cond, k).hor, kind: 'actual', label: names[hip(k)] });
        namedByMarker.push(hip(k));
      }
    }
    if ((st.kind === 'verify' || st.kind === 'reflect') && submitted) {
      const vt = (st.kind === 'verify' ? st.target : 'A') as TargetKey;
      connector = [meridianPoint(m), missionTarget(a.mission, a.cond, vt).hor];
    }
    const meridianEmphasis = pointer === 'meridian';
    return {
      stars: view.stars,
      showHips: view.targets.map(hip),
      hideHips: keys.filter((k) => !view.targets.includes(k)).map(hip),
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
    return base;
  }

  // ---------- 개발용: 단계로 바로 가기 (스크린숏 점검) ----------

  /** 고정 입력으로 stageId까지 진행. m은 예측 위치 (기본 130 = 북쪽 하늘) */
  debugJump(stageId: string, m = 130): void {
    const a = this.active;
    if (!a) return;
    if (!a.run) this.begin('개발 시연');
    const order = a.mission.stages.map((s) => s.id);
    const target = order.indexOf(stageId);
    for (let guard = 0; guard < 40 && order.indexOf(a.stageId) < target; guard++) {
      const st = this.stage!;
      if (st.kind === 'predict') {
        this.placeMarker(m);
        this.setPrediction({ basis: m > 90 ? 'sign' : 'zenith', text: '적위가 양수라서 북쪽일 것 같아요' });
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
      } else if (st.kind === 'reflect') {
        this.setReflection('천정은 적도보다 위도만큼 북쪽이라서 별 A는 남쪽이에요');
        this.next();
      } else if (st.kind === 'transfer') {
        this.setTransfer({ choice: 'north', basis: 'zenithDec' });
        this.submitTransfer();
        this.next();
      } else if (st.kind === 'conclude') {
        this.setConclusion({ option: 'no', text: '별 A는 적위가 양수인데 남쪽 하늘에 있었어요' });
        this.submitConclusion();
        this.finish();
      } else this.next();
    }
    // 예측 단계에서 멈추면 표시만 놓는다 (제출하지 않음)
    if (this.stage?.kind === 'predict' && this.stage.id === stageId) this.placeMarker(m);
  }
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
    conclusion: { option: null, text: '', usedStarter: false, attempts: [], done: false },
    sessionIds: [sessionId],
    events: [],
  };
}
