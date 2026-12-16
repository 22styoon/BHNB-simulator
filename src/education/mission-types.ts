// 학습 계층 공용 형식: 미션 JSON과 실행 기록.
// 이 파일은 DOM·AppState를 모른다. 화면과 상태는 mission-controller.ts가 잇는다.
// 미션 글의 {A.alias} 같은 낱말은 evaluator.ts의 fillTemplate이 채운다.

export type Side = 'north' | 'south';
export type TargetKey = 'A' | 'B';

export interface Choice {
  id: string;
  text: string;
}

/** 천구 화면 설정 (단계마다). 지평선·자오선·천구 적도·동–천정–서 선은 미션 내내 보인다 */
export interface StageView {
  /** 'none' = 별을 모두 숨김(targets만 보임), 'all' = 배경 별도 보임 */
  stars: 'none' | 'all';
  /** 보이는 미션 별 */
  targets: TargetKey[];
  /** 고를(노란 고리·좌표 호) 미션 별 */
  select: TargetKey | null;
  arcs: 'none' | 'altaz' | 'radec' | 'both';
  /** 지평면 반쪽 칠하기: 내 예측 쪽, 실제 쪽(select 별), 없음 */
  tint: 'none' | 'prediction' | 'actual';
  /** 마우스 말풍선: 없음, 이름만, 이름과 좌표 */
  hover: 'none' | 'name' | 'full';
  /** 천구를 눌렀을 때: 아무것도 안 함, 자오선 위에 표시, 별 고르기 */
  pointer: 'none' | 'meridian' | 'pick';
  /** 실제 이름을 보여 줄 미션 별 (나머지는 '별 A'처럼 별칭) */
  revealNames: TargetKey[];
  /** 태양·달·행성 */
  bodies: boolean;
  /** 미션 별이 아닌 별의 이름 */
  starNames: boolean;
  /** 이 단계에 들어올 때 천구 시점을 처음 방향으로 */
  resetView: boolean;
}

export interface MissionTarget {
  kind: 'catalog';
  hip: number;
  alias: string;
  note: string;
}

export interface Fact {
  label: string;
  value: string;
}

export interface IntroStage {
  id: string;
  kind: 'intro';
  label: string;
  view: StageView;
  title: string;
  lead: string;
  facts: Fact[];
  howTo: string[];
}

export interface PredictStage {
  id: string;
  kind: 'predict';
  label: string;
  target: TargetKey;
  view: StageView;
  prompt: string;
  facts: Fact[];
  hint: string;
  input: { kind: 'meridian-point'; snapPx: number; zenithGapDeg: number };
  basis: { prompt: string; options: Choice[] };
  explain: { prompt: string; placeholder: string; minChars: number };
  confidence: { prompt: string; options: Choice[] };
  submitNote: string;
  confirm: string;
}

export type ExperimentTask =
  | { kind: 'tap'; prompt: string; snapPx: number; tolDeg: number }
  | { kind: 'probe'; prompt: string; decMin: number; decMax: number; start: number; label: string; submit: string; tolDeg: number }
  | { kind: 'choice'; prompt: string; options: Choice[] };

export interface ExperimentStep {
  id: string;
  title: string;
  /** 있으면 이 버튼을 눌러야 과제가 열린다 (별 A 보이기) */
  button: string | null;
  task: ExperimentTask;
  maxTries: number;
  onSuccess: string;
  onMiss: string;
  onGiveUp: string;
}

export interface ExperimentStage {
  id: string;
  kind: 'experiment';
  label: string;
  target: TargetKey;
  view: StageView;
  /** dec-arc step에서 [별 A 보이기]를 누른 뒤의 화면 */
  revealView: StageView;
  intro: string;
  steps: ExperimentStep[];
  next: string;
}

export interface VerifyStage {
  id: string;
  kind: 'verify';
  label: string;
  target: TargetKey;
  view: StageView;
  closeTolDeg: number;
  identity: string;
  headline: { match: string; mismatch: string };
  table: { label: string; predicted: string; actual: string }[];
  separationLine: string;
  closeLine: string;
  feedback: {
    match: { default: string; byBasis: Record<string, string> };
    mismatch: { default: string; byBasis: Record<string, string> };
  };
  diagnosis: { match: Record<string, string>; mismatch: Record<string, string> };
  explain: string[];
  keyIdea: string;
  next: string;
}

export interface ReflectStage {
  id: string;
  kind: 'reflect';
  label: string;
  view: StageView;
  /** 이 진단이면 쓰지 않아도 된다 */
  optionalFor: string[];
  prompt: { mismatch: string; matchRequired: string; matchOptional: string };
  minChars: number;
  starters: string[];
  next: string;
}

export interface TransferStage {
  id: string;
  kind: 'transfer';
  label: string;
  target: TargetKey;
  view: StageView;
  viewAfter: StageView;
  prompt: string;
  options: Choice[];
  basis: { prompt: string; options: Choice[] };
  feedback: { match: string; mismatch: string };
  next: string;
}

export interface ConcludeStage {
  id: string;
  kind: 'conclude';
  label: string;
  view: StageView;
  prompt: string;
  options: Choice[];
  correct: string;
  explain: { prompt: string; minChars: number };
  starters: string[];
  maxAttempts: number;
  feedback: { correct: string; retry: Record<string, string>; final: string };
  finish: string;
}

export interface RecordStage {
  id: string;
  kind: 'record';
  label: string;
  view: StageView;
  title: string;
  note: string;
  /** [수업 모드] 기록이 어디로 가는지는 화면이 따로 알리므로, 저장과 제출 이야기를 뺀 안내 */
  classNote?: string;
}

export type Stage = IntroStage | PredictStage | ExperimentStage | VerifyStage | ReflectStage | TransferStage | ConcludeStage | RecordStage;
export type StageKind = Stage['kind'];

export interface Mission {
  schemaVersion: 1;
  id: string;
  version: string;
  title: string;
  unit: string;
  goal: string;
  minutes: number;
  conditions: {
    location: { id: string; name: string; lat: number; lon: number; tz: number };
    /** ISO 8601 UTC */
    timeUtc: string;
    /** 천구 모형을 처음 보는 방향 [방위각, 고도] */
    sphereView: [number, number];
    sphereZoom: number;
  };
  definitions: { term: string; text: string }[];
  targets: Record<TargetKey, MissionTarget>;
  stages: Stage[];
  /** 해당 별의 예측을 내기 전 학생 글에 나오면 안 되는 말 (테스트가 검사) */
  leakWords: Record<TargetKey, string[]>;
  /** 좌표계 미션 글에 쓰지 않는 말: 별의 움직임 (테스트가 검사) */
  forbiddenWords: string[];
}

// ---------- 실행 기록 ----------

export type RunStatus = 'in-progress' | 'completed' | 'abandoned';
export type Verdict = 'match' | 'mismatch';

export interface Reading {
  side: Side;
  altDeg: number;
  /** 북 = 0°, 동 = 90° */
  azDeg: number;
}

export interface StepRecord {
  tries: number;
  ok: boolean | null;
  /** 학생이 낸 값 (tap: 자오선 위치 m, probe: 적위, choice: 선택 id) */
  answers: (number | string)[];
  done: boolean;
}

export interface MissionRun {
  format: 'bhnb-mission-run';
  formatVersion: 1;
  runId: string;
  missionId: string;
  missionVersion: string;
  appVersion: string;
  learner: string;
  attempt: number;
  status: RunStatus;
  startedAt: string;
  updatedAt: string;
  finishedAt: string | null;
  stageId: string;
  condition: { timeUtc: string; latDeg: number; lonDeg: number; lstDeg: number };
  prediction: {
    /** 자오선 위 위치: 0 = 남점, 90 = 천정, 180 = 북점 */
    m: number | null;
    firstM: number | null;
    moves: number;
    basis: string | null;
    text: string;
    confidence: string | null;
    enteredAt: string | null;
    submittedAt: string | null;
    /** 제출 전에 미션을 나간 횟수, 이어서 한 횟수, 다른 창·탭으로 간 횟수 */
    exitsBefore: number;
    resumesBefore: number;
    hiddenBefore: number;
  };
  experiment: {
    step: number;
    revealed: boolean;
    /** tap 과제의 시도 표시 */
    tapM: number | null;
    probeDec: number;
    steps: Record<string, StepRecord>;
  };
  result: null | {
    verdict: Verdict;
    predicted: Reading;
    actual: Reading;
    separationDeg: number;
    diagnosis: string;
  };
  reflection: { required: boolean; text: string; usedStarter: boolean };
  transfer: {
    choice: Side | null;
    basis: string | null;
    submitted: boolean;
    actual: Side | null;
    verdict: Verdict | null;
  };
  conclusion: {
    option: string | null;
    text: string;
    usedStarter: boolean;
    attempts: { option: string; text: string; usedStarter: boolean; correct: boolean; at: string }[];
    done: boolean;
  };
  sessionIds: string[];
  events: { at: string; type: string; detail?: string }[];
}
