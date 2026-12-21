// 학습 계층 공용 형식: 미션 JSON과 실행 기록.
// 이 파일은 DOM·AppState를 모른다. 화면과 상태는 mission-controller.ts가 잇는다.
// 미션 글의 {A.alias} 같은 낱말은 evaluator.ts의 fillTemplate이 채운다.

export type Side = 'north' | 'south';
/** 미션 별의 이름: 'A', 'B', 'C' … (미션 JSON의 targets 열쇠) */
export type TargetKey = string;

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
  /** resetView일 때 볼 방향 [방위각, 고도]. 없으면 미션의 sphereView */
  look?: [number, number];
  /** 눈금: 지평 좌표(고도 원·방위각 선) 또는 적도 좌표(적위 원·적경 선). 없으면 그리지 않는다 */
  grid?: 'altaz' | 'radec';
  /** 미션 별의 자리를 노란 별 표시로 보인다 (가상 별은 이것으로만 보인다) */
  marks?: TargetKey[];
  /** 미션 별이 하루 동안 그리는 길(일주권). 지평선 아래는 흐리게 */
  paths?: TargetKey[];
  /** 같은 적위·같은 고도의 원, 같은 적경의 반원 (적경도 도로 쓴다) */
  circles?: { kind: 'dec' | 'alt' | 'ra'; deg: number; label: string }[];
}

/** 카탈로그 별. 카탈로그에 이름이 없는 별은 name으로 정한다 */
export interface CatalogTarget {
  kind: 'catalog';
  hip: number;
  alias: string;
  note: string;
  name?: string;
  /** 처음부터 이름·좌표를 공개한다 (정답이 아닌 별) */
  open?: boolean;
}

/** 가상 별: 미션 시각의 지평 좌표 또는 적도 좌표로 정한다. 하늘에는 그리지 않고 표시(marks)로만 보인다 */
export interface SyntheticTarget {
  kind: 'synthetic';
  alias: string;
  note: string;
  name?: string;
  open?: boolean;
  azDeg?: number;
  altDeg?: number;
  raDeg?: number;
  decDeg?: number;
}

export type MissionTarget = CatalogTarget | SyntheticTarget;

export interface Fact {
  label: string;
  value: string;
}

/** 모든 단계에 공통: 위쪽 단계 표시에서 묶을 이름 (없으면 label) */
interface StageBase {
  id: string;
  label: string;
  step?: string;
}

export interface IntroStage extends StageBase {
  kind: 'intro';
  view: StageView;
  title: string;
  lead: string;
  facts: Fact[];
  howTo: string[];
}

export interface PredictStage extends StageBase {
  kind: 'predict';
  target: TargetKey;
  view: StageView;
  prompt: string;
  facts: Fact[];
  hint: string;
  input: { kind: 'meridian-point'; snapPx: number; zenithGapDeg: number };
  basis: { prompt: string; options: Choice[] };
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

export interface ExperimentStage extends StageBase {
  kind: 'experiment';
  target: TargetKey;
  view: StageView;
  /** dec-arc step에서 [별 A 보이기]를 누른 뒤의 화면 */
  revealView: StageView;
  intro: string;
  steps: ExperimentStep[];
  next: string;
}

export interface VerifyStage extends StageBase {
  kind: 'verify';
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

export interface TransferStage extends StageBase {
  kind: 'transfer';
  target: TargetKey;
  view: StageView;
  viewAfter: StageView;
  prompt: string;
  options: Choice[];
  basis: { prompt: string; options: Choice[] };
  feedback: { match: string; mismatch: string };
  next: string;
}

/** 결론: 답과 그 근거를 함께 고른다 (두 단계 고르기). 글로 쓰지 않는다 */
export interface ConcludeStage extends StageBase {
  kind: 'conclude';
  view: StageView;
  prompt: string;
  options: Choice[];
  correct: string;
  /** 답을 뒷받침하는 근거. correct에 든 것 가운데 하나를 고르면 맞다 */
  evidence: { prompt: string; options: Choice[]; correct: string[] };
  maxAttempts: number;
  feedback: {
    correct: string;
    /** 답을 틀렸을 때 (고른 답 id) */
    retry: Record<string, string>;
    /** 답은 맞고 근거를 틀렸을 때 (고른 근거 id, 없으면 evidenceDefault) */
    evidence: Record<string, string>;
    evidenceDefault: string;
    final: string;
  };
  finish: string;
}

export interface RecordStage extends StageBase {
  kind: 'record';
  view: StageView;
  title: string;
  note: string;
  /** [수업 모드] 기록이 어디로 가는지는 화면이 따로 알리므로, 저장과 제출 이야기를 뺀 안내 */
  classNote?: string;
}

// ---------- 문항 ----------

/** 빈칸 하나: 문장의 [[id]] 자리에 고르는 말 */
export interface Blank {
  options: Choice[];
  correct: string;
}

/**
 * 문항의 답. 글로 쓰는 답은 없다.
 * - choice: 하나 고르기
 * - blanks: 문장의 빈칸을 하나씩 골라 채우기. 문장에 [[빈칸 id]]를 쓴다
 * - place: 천구를 눌러 미션 별이 있을 곳 놓기 (각거리로 채점)
 */
export type TaskAnswer =
  | { kind: 'choice'; options: Choice[]; correct: string }
  | { kind: 'blanks'; sentence: string; blanks: Record<string, Blank> }
  | { kind: 'place'; target: TargetKey; tolDeg: number };

/** 문항에서 움직일 수 있는 시각. 미션 시각에서 몇 분 뒤인지로 센다 */
export interface TaskTime {
  from: number;
  to: number;
  step: number;
  start: number;
  label: string;
  /** 막대 아래 눈금 글자 (왼쪽, 가운데, 오른쪽) */
  scale: [string, string, string];
}

/**
 * 문항: 문제를 보고 답(과 근거)을 골라 내면 바로 맞고 틀림을 알려 준다.
 * maxTries가 1이면 예측처럼 한 번만 낸다. 다 하면(맞히거나 기회를 다 쓰면) 설명과 다음 단추가 나온다.
 */
export interface TaskStage extends StageBase {
  kind: 'task';
  view: StageView;
  /** 다 한 뒤의 화면 (없으면 view 그대로) */
  viewAfter?: StageView;
  title?: string;
  prompt: string;
  facts?: Fact[];
  hint?: string;
  answer: TaskAnswer;
  /** 답과 함께 고르는 근거 (낼 때 꼭 골라야 한다) */
  basis?: { prompt: string; options: Choice[] };
  /** 자신감 (고르지 않아도 된다) */
  confidence?: { prompt: string; options: Choice[] };
  /**
   * 예측 문항: 한 번만 내고(maxTries 1), 낸 뒤에도 맞고 틀림을 알리지 않는다. 뒤 단계에서 관찰로 확인한다.
   * 안내는 feedback.final을 쓴다. 기록에는 맞고 틀림이 남는다 (교사용)
   */
  prediction?: boolean;
  /** 이 문항에서 시각을 움직일 수 있다 */
  time?: TaskTime;
  /** 시각을 움직일 때 패널에 보여 줄 미션 별의 고도·방위 */
  readouts?: TargetKey[];
  maxTries: number;
  feedback: {
    correct: string;
    /** 틀렸을 때 고른 것에 따른 안내. choice는 답 id, blanks는 '빈칸id:고른id', place는 쓰지 않는다 */
    wrong?: Record<string, string>;
    /** 기회가 남았을 때의 그 밖의 안내 */
    retry: string;
    /** 기회를 다 쓴 뒤 정답 안내 */
    final: string;
    /** 다 한 뒤 근거에 따라 덧붙이는 말: 'ok:근거id' 또는 'miss:근거id' */
    basis?: Record<string, string>;
  };
  /** 다 한 뒤 보여 줄 설명 */
  explain?: string[];
  keyIdea?: string;
  /**
   * 근거 선택 유형 (교사용 풀이와 같은 코드). 첫 답으로 정한다.
   * 열쇠: 'ok:근거id', 'miss:근거id', 'ok', 'miss', 또는 blanks의 '빈칸id:고른id'
   */
  codes?: Record<string, string>;
  /** 다 하면 이름·좌표를 공개하는 미션 별 */
  reveals?: TargetKey[];
  next: string;
}

export type Stage = IntroStage | PredictStage | ExperimentStage | VerifyStage | TaskStage | TransferStage | ConcludeStage | RecordStage;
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
  /** 해당 별을 공개하기 전 학생 글에 나오면 안 되는 말 (테스트가 검사) */
  leakWords: Record<TargetKey, string[]>;
  /** 이 미션 글에 쓰지 않는 말. 좌표계 미션은 별의 움직임 (테스트가 검사) */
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

/** 문항에 낸 답 하나 */
export interface TaskTry {
  /** choice: 고른 id, blanks: '빈칸id=고른id;…', place: '방위각,고도' (도, 소수 한 자리) */
  value: string;
  basis: string | null;
  ok: boolean;
  /** place: 실제 자리와의 각거리 (도) */
  sepDeg?: number;
  at: string;
}

export interface TaskRecord {
  /** 아직 내지 않은 답 */
  draft: { choice: string | null; blanks: Record<string, string>; point: [number, number] | null; basis: string | null };
  confidence: string | null;
  tries: TaskTry[];
  done: boolean;
  ok: boolean | null;
  /** 첫 답의 근거 선택 유형 */
  code: string | null;
  /** 시각 막대 (미션 시각에서 몇 분 뒤) */
  timeMin: number | null;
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
    /** 예전 판에서 학생이 쓴 까닭. 지금은 쓰지 않는다 (빈 글) */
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
  /** 예전 판의 고쳐 쓰기(글). 지금은 문항(tasks)으로 한다 */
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
    /** 고른 근거 id */
    evidence?: string | null;
    /** 고른 근거의 글 (예전 판에서는 학생이 쓴 글) */
    text: string;
    usedStarter: boolean;
    attempts: { option: string; evidence?: string; text: string; usedStarter: boolean; correct: boolean; at: string }[];
    done: boolean;
  };
  /** 문항 단계의 기록 (단계 id마다). 예전 기록에는 없다 */
  tasks?: Record<string, TaskRecord>;
  sessionIds: string[];
  events: { at: string; type: string; detail?: string }[];
}
