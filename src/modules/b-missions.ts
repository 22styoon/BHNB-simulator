// 모듈 B · 관측 과제(b1~b6). 문제 제시 → 예측 → 실험 → 검증 → 기록.
//
// 과제는 선언적 데이터와 순수 함수로만 둔다(DOM 없음, tests/b-missions.test.ts에서 시험).
// 필드 이름은 나중에 공통 학습 계층(src/education/ MissionSchema)으로 옮기기 쉽도록 설계 문서 §5.3과 맞춘다:
//   id, title, goal, module, initial, allowed, prediction{question, choices}, steps[{id, instruction, check}],
//   verify → {actual, matchesPrediction}, feedback{correct, incorrect}, record.
// 실제 결과는 화면 글자가 아니라 엔진 계산값(optics, splitState, jupiterMoons)으로 판정한다.
import { PLEIADES_HIP } from '../engine/observation';
import type { Telescope } from '../engine/optics';
import { jupiterMoons } from '../engine/planet-detail';
import { splitState, targetKey, type LogEntry, type MissionTarget, type Optics } from './b-log';

export type MissionId = 'b1' | 'b2' | 'b3' | 'b4' | 'b5' | 'b6';

/** 한 번 화면을 그릴 때의 상태. log는 예측을 정한 뒤에 남긴 관측 기록만 */
export interface MissionContext {
  scope: Telescope;
  optics: Optics;
  target: MissionTarget;
  timeMs: number;
  log: LogEntry[];
}

/** 단계를 마친 순간의 상태(검증에 쓴다) */
export interface MissionSnapshot {
  scope: Telescope;
  optics: Optics;
  target: MissionTarget;
  targetKey: string;
  timeMs: number;
  pair: { sep: number; split: boolean } | null;
}
export type MissionDone = Partial<Record<string, MissionSnapshot>>;

export interface MissionStep {
  id: string;
  instruction: string;
  hint: string;
  /** '관측 기록'을 눌러야 끝나는 단계 */
  records?: boolean;
  /** 이 단계를 마쳤는지. done은 앞 단계들을 마친 순간의 상태 */
  check(ctx: MissionContext, done: MissionDone): boolean;
}

/** 과제 시작 때 적용할 조건. 적용 전 장비는 UI가 저장했다가 과제를 끝내면 되돌린다 */
export interface MissionInitial {
  /** 대상 선택 값: 'pair' | 'hip<번호>' | 천체 id */
  target: string;
  /** TELESCOPE_PRESETS id */
  preset?: string;
  /** 프리셋 다음에 덮어쓸 값 */
  scope?: Partial<Telescope>;
  /** EYEPIECE_KIT id */
  eyepiece?: string;
  barlow?: number;
  /** 모의 이중성 각거리(각초) */
  separation?: number;
}

export interface MissionChoice { id: string; label: string }
/** 고른 예측과 근거 (둘 다 선택지 id. 글로 쓰지 않는다) */
export interface MissionPrediction { choice: string; reason: string }
export interface MissionResult {
  /** 실제 결과 설명(엔진 계산값) */
  actual: string;
  /** 실제 결과에 해당하는 선택지 id */
  actualChoice: string;
  matchesPrediction: boolean;
}
export interface VerifyInput { done: MissionDone; log: LogEntry[]; prediction: MissionPrediction }

export interface MissionDef {
  id: MissionId;
  title: string;
  goal: string;
  module: 'B';
  initial: MissionInitial;
  /** 쓸 조작(이번 단계에서는 안내만 하고 막지 않는다) */
  allowed: string[];
  /** 예측과 그렇게 생각한 근거 (근거도 고른다) */
  prediction: { question: string; choices: MissionChoice[]; reasons: MissionChoice[] };
  /** 예측과 결과가 다를 때 고르는 '무엇이 달랐나'. correct가 바른 까닭 */
  revise: { question: string; choices: MissionChoice[]; correct: string };
  steps: MissionStep[];
  verify(v: VerifyInput): MissionResult;
  feedback: { correct: string; incorrect: string };
  /** 관측 기록에 남는 항목 */
  record: string[];
}

const HOUR = 3600_000;
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;
const f1 = (n: number) => n.toFixed(1);
const f2 = (n: number) => n.toFixed(2);
const mag = (o: Optics) => o.magnification.toFixed(0) + '×';
const observations = (log: LogEntry[]) => log.filter((e) => e.kind === 'observation');
const isPair25 = (t: MissionTarget) => t.practice === 'pair' && near(t.separation, 2.5, 0.05);
const pairLogs = (log: LogEntry[]) => observations(log).filter((e) => e.targetKey === 'pair' && near(e.pairSep ?? 0, 2.5, 0.05));
const last = <T>(items: T[]) => items[items.length - 1];
/** 밝은 별(1.5등급보다 밝음)이나 밝은 행성·달 */
const bright = (t: MissionTarget) => t.body ? t.body !== 'Sun' && t.body !== 'Mercury'
  : !t.practice && t.mag <= 1.5;

// ── b1 구경과 분해능 ──
const at60 = (aperture: number) => near(aperture, 60, 2);
const at200 = (aperture: number) => near(aperture, 200, 5);
const b1: MissionDef = {
  id: 'b1', title: '구경과 분해능', module: 'B',
  goal: '구경을 바꾸면 가까운 두 별이 어떻게 보이는지 알아봐요.',
  initial: { target: 'pair', separation: 2.5, scope: { design: 'kepler', aperture: 60, focal: 800, objective: 'achromat', seeing: 1.5 }, eyepiece: 'e10', barlow: 1 },
  allowed: ['구경', '관측 기록'],
  prediction: {
    question: '두 별 사이가 2.5″인 이중성을 구경 60 mm와 200 mm 망원경으로 봐요. 어느 쪽에서 두 별로 보일까요?',
    choices: [
      { id: 'small', label: '60 mm에서만' }, { id: 'large', label: '200 mm에서만' },
      { id: 'both', label: '둘 다' }, { id: 'none', label: '둘 다 한 덩어리' },
    ],
    reasons: [
      { id: 'aperture', label: '구경이 크면 더 가까운 두 별까지 나누어 볼 수 있어서' },
      { id: 'light', label: '구경이 크면 빛을 많이 모아 별이 밝아져서' },
      { id: 'magnify', label: '배율이 같으니 구경은 상관없을 것 같아서' },
      { id: 'guess', label: '잘 모르겠어요 (느낌으로 정했어요)' },
    ],
  },
  revise: {
    question: '예측과 결과가 달랐던 까닭으로 가장 알맞은 것은?',
    choices: [
      { id: 'airy', label: '구경이 클수록 별상(에어리 원반)이 작아져 분리 기준이 작아진다' },
      { id: 'bright', label: '구경이 클수록 별이 밝아져서 두 별로 보인다' },
      { id: 'mag', label: '구경이 클수록 배율이 높아진다' },
    ],
    correct: 'airy',
  },
  steps: [
    { id: 'small', instruction: '모의 이중성(2.5″)을 구경 60 mm로 보세요.', hint: "'구경 60 mm' 버튼을 누르거나 직접 조절에서 구경을 60 mm로 맞추세요.",
      check: (c) => isPair25(c.target) && at60(c.scope.aperture) },
    { id: 'large', instruction: '같은 이중성을 구경 200 mm로 보세요.', hint: "'200 mm' 버튼을 누르세요. 확대 창의 밝기 분포도 비교하세요.",
      check: (c) => isPair25(c.target) && at200(c.scope.aperture) },
    { id: 'record', records: true, instruction: '60 mm와 200 mm에서 각각 관측 기록을 남기세요.', hint: "구경을 바꿀 때마다 위쪽의 '관측 기록'을 누르세요.",
      check: (c) => pairLogs(c.log).some((e) => at60(e.aperture)) && pairLogs(c.log).some((e) => at200(e.aperture)) },
  ],
  verify({ done, log, prediction }) {
    const logs = pairLogs(log);
    const small = last(logs.filter((e) => at60(e.aperture)));
    const large = last(logs.filter((e) => at200(e.aperture)));
    const s = small ? { split: !!small.split, res: small.resolution } : { split: !!done.small?.pair?.split, res: done.small?.optics.resolution ?? NaN };
    const l = large ? { split: !!large.split, res: large.resolution } : { split: !!done.large?.pair?.split, res: done.large?.optics.resolution ?? NaN };
    const actualChoice = s.split && l.split ? 'both' : l.split ? 'large' : s.split ? 'small' : 'none';
    const word = (x: boolean) => x ? '두 별로 보임' : '한 덩어리';
    return {
      actualChoice, matchesPrediction: prediction.choice === actualChoice,
      actual: `60 mm: 분리 기준 ${f2(s.res)}″ → ${word(s.split)} · 200 mm: 분리 기준 ${f2(l.res)}″ → ${word(l.split)} (두 별 사이 2.5″)`,
    };
  },
  feedback: {
    correct: '구경이 클수록 별상(에어리 원반)이 작아져서 가까운 두 별을 나눌 수 있어요. 회절 한계는 구경에 반비례해요.',
    incorrect: '분리 기준(회절 한계와 시상을 합친 값)이 두 별 사이보다 작아야 두 별로 보여요. 두 구경의 분리 기준을 비교해 보세요.',
  },
  record: ['구경', '배율', '분리 기준', '두 별로 보임'],
};

// ── b2 시상과 빈 배율 ──
const poorNight = (c: MissionContext) => at200(c.scope.aperture) && near(c.scope.seeing, 4, 0.25);
/** 겉보기 별 크기(각분): 별상의 폭(FWHM, 각초) × 배율 */
const apparentSize = (o: Optics) => o.blur * o.magnification / 60;
const b2: MissionDef = {
  id: 'b2', title: '시상과 빈 배율', module: 'B',
  goal: '대기가 흔들리는 밤에 배율을 높이면 무엇이 달라지는지 알아봐요.',
  initial: { target: 'hip36850', preset: 'dob200', scope: { seeing: 4 }, eyepiece: 'e10', barlow: 1 },
  allowed: ['접안렌즈', '바로 렌즈', '시상'],
  prediction: {
    question: '시상이 4″인 밤에 200 mm 망원경의 배율을 400×보다 높이면 별이 더 잘 보일까요?',
    choices: [
      { id: 'better', label: '더 작은 간격까지 또렷하게 보인다' },
      { id: 'same', label: '보이는 간격은 거의 같다' },
      { id: 'worse', label: '흐릿하고 어두워져 오히려 보기 어렵다' },
    ],
    reasons: [
      { id: 'bigger', label: '배율을 높이면 더 크게, 더 자세히 보이니까' },
      { id: 'seeing', label: '대기가 흔들리면 배율을 높여도 흐린 상이 커질 뿐이라서' },
      { id: 'dark', label: '배율을 높이면 상이 어두워져서' },
      { id: 'guess', label: '잘 모르겠어요 (느낌으로 정했어요)' },
    ],
  },
  revise: {
    question: '예측과 결과가 달랐던 까닭으로 가장 알맞은 것은?',
    choices: [
      { id: 'seeing', label: '시상(대기의 흔들림) 때문에 분리 기준이 배율과 상관없이 그대로였다' },
      { id: 'eyepiece', label: '접안렌즈가 좋지 않아서 흐려졌다' },
      { id: 'aperture', label: '배율을 높이면 구경이 작아진다' },
    ],
    correct: 'seeing',
  },
  steps: [
    { id: 'setup', instruction: '구경 200 mm, 시상 4″로 맞추세요.', hint: "'돕소니안 200 mm'를 고르고 시상 막대를 4″로 옮기세요.",
      check: poorNight },
    { id: 'over', instruction: '배율을 400×보다 높여 보세요. 빈 배율 경고를 확인하세요.', hint: '4 mm 접안렌즈에 바로 렌즈 2×를 함께 쓰면 600×예요.',
      check: (c) => poorNight(c) && c.optics.magnification > 2 * c.scope.aperture },
    { id: 'lower', instruction: '배율을 400× 아래로 낮춰 다시 보세요. 분리 기준과 사출동공을 비교하세요.', hint: '10 mm나 15 mm 접안렌즈를 바로 렌즈 없이 써 보세요.',
      check: (c) => poorNight(c) && c.optics.magnification <= 2 * c.scope.aperture
        && 60 / c.optics.magnification <= Math.hypot(c.optics.rayleigh, c.scope.seeing) },
  ],
  verify({ done, prediction }) {
    const hi = done.over?.optics, lo = done.lower?.optics;
    if (!hi || !lo) return { actual: '단계를 모두 마치지 않았어요.', actualChoice: '', matchesPrediction: false };
    const better = hi.resolution < lo.resolution - 0.05;
    return {
      actualChoice: better ? 'better' : 'worse',
      matchesPrediction: better ? prediction.choice === 'better' : prediction.choice !== 'better',
      actual: `${mag(hi)}: 분리 기준 ${f2(hi.resolution)}″, 사출동공 ${f2(hi.pupil)} mm, 눈에 보이는 별 크기 약 ${f1(apparentSize(hi))}′ · `
        + `${mag(lo)}: 분리 기준 ${f2(lo.resolution)}″, 사출동공 ${f2(lo.pupil)} mm, 별 크기 약 ${f1(apparentSize(lo))}′`,
    };
  },
  feedback: {
    correct: '대기가 별빛을 흔들어 시상보다 작은 간격은 배율을 높여도 보이지 않아요. 높은 배율은 흐릿한 상을 크게 키우고 어둡게 만들 뿐이에요(빈 배율).',
    incorrect: '배율을 높여도 분리 기준은 시상(4″) 때문에 그대로였어요. 사출동공이 작아져 상은 더 어둡고, 흐린 별상만 커졌어요.',
  },
  record: ['배율', '시상', '분리 기준', '사출동공'],
};

// ── b3 실시야와 플레이아데스 ──
const pleiades = (t: MissionTarget) => t.hip === PLEIADES_HIP;
const b3: MissionDef = {
  id: 'b3', title: '실시야와 플레이아데스', module: 'B',
  goal: '배율과 실시야의 관계를 알고, 넓게 퍼진 성단을 한 시야에 담아요.',
  initial: { target: 'hip' + PLEIADES_HIP, preset: 'refractor100', eyepiece: 'e10', barlow: 1 },
  allowed: ['접안렌즈', '바로 렌즈'],
  prediction: {
    question: '플레이아데스 성단 전체를 한 시야에 넣으려면 배율을 높여야 할까요, 낮춰야 할까요?',
    choices: [{ id: 'higher', label: '배율을 높인다' }, { id: 'lower', label: '배율을 낮춘다' }, { id: 'none', label: '배율과 상관없다' }],
    reasons: [
      { id: 'field', label: '배율이 낮을수록 하늘을 넓게 보니까' },
      { id: 'zoom', label: '배율을 높이면 성단이 크게 보여 다 담을 수 있어서' },
      { id: 'fixed', label: '보이는 넓이는 망원경 크기로만 정해져서' },
      { id: 'guess', label: '잘 모르겠어요 (느낌으로 정했어요)' },
    ],
  },
  revise: {
    question: '예측과 결과가 달랐던 까닭으로 가장 알맞은 것은?',
    choices: [
      { id: 'field', label: '실시야 = 겉보기 시야 ÷ 배율이라 배율을 높이면 시야가 좁아진다' },
      { id: 'bright', label: '배율을 높이면 성단이 어두워져 일부가 사라진다' },
      { id: 'aperture', label: '시야의 넓이는 구경으로만 정해진다' },
    ],
    correct: 'field',
  },
  steps: [
    { id: 'target', instruction: '대상을 플레이아데스 성단으로 고르세요.', hint: "관측 대상 목록의 '성단' 묶음에 있어요.",
      check: (c) => pleiades(c.target) },
    { id: 'wide', instruction: '실시야가 1.5° 이상이 되는 접안렌즈를 고르세요.', hint: '실시야 = 겉보기 시야 ÷ 배율이에요. 아래 수치의 실시야를 보세요.',
      check: (c) => pleiades(c.target) && c.optics.field >= 1.5 },
    { id: 'narrow', instruction: '배율을 100× 이상으로 바꿔 시야를 비교하세요.', hint: '짧은 접안렌즈를 고르거나 바로 렌즈를 끼우세요.',
      check: (c) => pleiades(c.target) && c.optics.magnification >= 100 },
  ],
  verify({ done, prediction }) {
    const w = done.wide?.optics, n = done.narrow?.optics;
    if (!w || !n) return { actual: '단계를 모두 마치지 않았어요.', actualChoice: '', matchesPrediction: false };
    const actualChoice = w.magnification < n.magnification ? 'lower' : 'higher';
    return {
      actualChoice, matchesPrediction: prediction.choice === actualChoice,
      actual: `${mag(w)} → 실시야 ${f2(w.field)}° · ${mag(n)} → 실시야 ${f2(n.field)}°`,
    };
  },
  feedback: {
    correct: '실시야는 겉보기 시야를 배율로 나눈 값이라 배율이 낮을수록 하늘을 넓게 봐요. 넓은 성단은 낮은 배율이 알맞아요.',
    incorrect: '배율을 높이면 실시야가 좁아져 성단의 일부만 보였어요. 실시야 = 겉보기 시야 ÷ 배율이에요.',
  },
  record: ['배율', '실시야'],
};

// ── b4 목성의 위성 ──
const jupiterLogs = (log: LogEntry[]) => observations(log).filter((e) => e.targetKey === 'Jupiter' && e.magnification >= 40);
const laterLog = (log: LogEntry[]) => {
  const first = jupiterLogs(log)[0];
  return first ? last(jupiterLogs(log).filter((e) => Math.abs(e.timeMs - first.timeMs) >= 2 * HOUR)) : undefined;
};
const b4: MissionDef = {
  id: 'b4', title: '목성의 위성', module: 'B',
  goal: '몇 시간 사이에 갈릴레이 위성의 위치가 어떻게 달라지는지 알아봐요.',
  initial: { target: 'Jupiter', preset: 'refractor100', eyepiece: 'e15', barlow: 1 },
  allowed: ['접안렌즈', '시각', '관측 기록'],
  prediction: {
    question: '2시간 뒤에 목성 위성들의 위치는 어떻게 될까요?',
    choices: [
      { id: 'stay', label: '그대로 있다' }, { id: 'same', label: '모두 같은 거리만큼 움직인다' },
      { id: 'differ', label: '위성마다 움직인 거리가 다르다' },
    ],
    reasons: [
      { id: 'orbit', label: '위성은 목성 둘레를 돌고 있어서' },
      { id: 'distance', label: '목성에서 떨어진 거리마다 도는 빠르기가 달라서' },
      { id: 'short', label: '2시간은 너무 짧아서' },
      { id: 'guess', label: '잘 모르겠어요 (느낌으로 정했어요)' },
    ],
  },
  revise: {
    question: '예측과 결과가 달랐던 까닭으로 가장 알맞은 것은?',
    choices: [
      { id: 'period', label: '위성마다 목성에서 떨어진 거리와 공전 주기가 달라 움직인 거리가 다르다' },
      { id: 'earth', label: '지구가 자전해서 위성들이 함께 움직여 보인다' },
      { id: 'same', label: '모든 위성은 같은 빠르기로 목성 둘레를 돈다' },
    ],
    correct: 'period',
  },
  steps: [
    { id: 'target', instruction: '대상을 목성으로 고르세요.', hint: "관측 대상 목록의 '태양계' 묶음에 있어요.",
      check: (c) => c.target.body === 'Jupiter' },
    { id: 'first', records: true, instruction: '배율 40× 이상에서 위성 위치를 관측 기록으로 남기세요.', hint: "15 mm 이하 접안렌즈를 고르고 '관측 기록'을 누르세요.",
      check: (c) => jupiterLogs(c.log).length > 0 },
    { id: 'time', instruction: '아래 시간 막대로 시각을 2시간 이상 옮기세요.', hint: '시계를 눌러 시각을 입력하거나 재생하세요. 시각이 고정돼 있으면 고정을 푸세요.',
      check: (c) => { const first = jupiterLogs(c.log)[0]; return !!first && Math.abs(c.timeMs - first.timeMs) >= 2 * HOUR; } },
    { id: 'second', records: true, instruction: '다시 관측 기록을 남겨 위성 위치를 비교하세요.', hint: '관측 기록 표의 두 줄을 비교하세요. CSV에는 위성 위치가 들어가요.',
      check: (c) => !!laterLog(c.log) },
  ],
  verify({ log, prediction }) {
    const a = jupiterLogs(log)[0], b = laterLog(log);
    if (!a || !b) return { actual: '기록이 두 개 필요해요.', actualChoice: '', matchesPrediction: false };
    const before = jupiterMoons(a.timeMs), after = jupiterMoons(b.timeMs);
    const moves = before.map((m, k) => ({ ko: m.ko, d: Math.hypot(after[k].x - m.x, after[k].y - m.y) }));
    const ds = moves.map((m) => m.d);
    const max = Math.max(...ds), min = Math.min(...ds);
    const actualChoice = max < 1 ? 'stay' : (max - min) / max < 0.25 ? 'same' : 'differ';
    const minutes = Math.round(Math.abs(b.timeMs - a.timeMs) / 60000);
    return {
      actualChoice, matchesPrediction: prediction.choice === actualChoice,
      actual: `${Math.floor(minutes / 60)}시간 ${minutes % 60}분 동안 움직인 거리: ${moves.map((m) => `${m.ko} ${m.d.toFixed(0)}″`).join(', ')}`,
    };
  },
  feedback: {
    // 공전 주기: 이오 1.77일, 칼리스토 16.69일(NASA Jupiter Fact Sheet, 위성 궤도 요소)
    correct: '위성은 목성 둘레를 돌고 있어 위치가 바뀌어요. 목성에 가까운 이오(공전 주기 약 1.8일)가 멀리 있는 칼리스토(약 16.7일)보다 빨리 움직여요.',
    incorrect: '기록한 두 시각의 위성 위치를 비교해 보세요. 위성마다 목성에서 떨어진 거리와 공전 주기가 달라 움직인 거리도 달라요.',
  },
  record: ['시각', '배율', '갈릴레이 위성 위치'],
};

// ── b5 실제 이중성의 색 ──
const B5_DOUBLES = ['albireo', 'almach'];
const doubleLogs = (log: LogEntry[], id: string) => observations(log).filter((e) => e.doubleId === id && e.split !== null);
const distinctMags = (entries: LogEntry[]) => new Set(entries.map((e) => Math.round(e.magnification * 2) / 2)).size;
/** 두 별로 본 가장 낮은 배율을 찾았는지: 그보다 낮은 배율에서 한 덩어리였거나, 가장 낮은 배율(32 mm 이상, 바로 렌즈 없음)에서도 나뉘었다 */
function lowestSplit(entries: LogEntry[]): LogEntry | null {
  const split = entries.filter((e) => e.split);
  if (!split.length) return null;
  const low = split.reduce((a, b) => b.magnification < a.magnification ? b : a);
  const bracketed = entries.some((e) => !e.split && e.magnification < low.magnification);
  return bracketed || (low.eyepiece >= 32 && low.barlow === 1) ? low : null;
}
const b5Group = (log: LogEntry[]) => B5_DOUBLES.map((id) => doubleLogs(log, id)).filter((g) => g.length);
const b5: MissionDef = {
  id: 'b5', title: '실제 이중성의 색', module: 'B',
  goal: '색이 다른 실제 이중성을 나누어 보고, 필요한 배율이 무엇으로 정해지는지 알아봐요.',
  initial: { target: 'hip95947', preset: 'refractor70', eyepiece: 'e10', barlow: 1 },
  allowed: ['대상', '접안렌즈', '바로 렌즈', '관측 기록'],
  prediction: {
    question: '알비레오(두 별 사이 약 34″)를 두 별로 나누려면 배율이 몇 배쯤 되어야 할까요?',
    choices: [
      { id: 'x10', label: '10배 안팎으로도 된다' }, { id: 'x50', label: '50배쯤은 되어야 한다' },
      { id: 'x100', label: '100배 이상이어야 한다' }, { id: 'x200', label: '200배 이상, 최대한 높여야 한다' },
    ],
    reasons: [
      { id: 'eye', label: '두 별 사이를 눈이 구별할 수 있을 만큼만 키우면 돼서' },
      { id: 'max', label: '배율이 높을수록 잘 나뉘니까' },
      { id: 'wide', label: '두 별 사이(34″)가 넓은 편이라서' },
      { id: 'guess', label: '잘 모르겠어요 (느낌으로 정했어요)' },
    ],
  },
  revise: {
    question: '예측과 결과가 달랐던 까닭으로 가장 알맞은 것은?',
    choices: [
      { id: 'eye', label: '두 별 사이를 눈이 구별할 수 있는 크기(약 1′)로 키우는 배율이면 충분하다' },
      { id: 'max', label: '배율은 높을수록 언제나 좋다' },
      { id: 'color', label: '두 별의 색이 달라서 배율과 상관없이 나뉜다' },
    ],
    correct: 'eye',
  },
  steps: [
    { id: 'target', instruction: '알비레오나 알마크를 대상으로 고르세요.', hint: "관측 대상 목록의 '이중성' 묶음에 있어요. 두 별의 색을 비교하세요.",
      check: (c) => B5_DOUBLES.includes(c.target.doubleId ?? '') },
    { id: 'scan', records: true, instruction: '접안렌즈를 바꿔 가며 세 가지 이상의 배율에서 관측 기록을 남기세요.', hint: '배율이 낮을수록 시야가 넓고 별이 밝아요.',
      check: (c) => b5Group(c.log).some((g) => distinctMags(g) >= 3) },
    { id: 'lowest', records: true, instruction: '두 별로 보이는 가장 낮은 배율을 찾아 기록하세요.', hint: '가장 긴 접안렌즈(32 mm)에 바로 렌즈 없이도 나뉘는지 확인하세요.',
      check: (c) => b5Group(c.log).some((g) => !!lowestSplit(g)) },
  ],
  verify({ log, prediction }) {
    const group = b5Group(log).find((g) => lowestSplit(g)) ?? b5Group(log)[0];
    const low = group ? lowestSplit(group) : null;
    const sep = group?.[0]?.pairSep;
    if (!group || !sep) return { actual: '기록이 없어요.', actualChoice: '', matchesPrediction: false };
    // 육안 분해능 약 1′(60″, optics.resolution과 같은 가정): 두 별 사이를 60″ 이상으로 키우는 배율
    const need = 60 / sep;
    const actualChoice = need <= 20 ? 'x10' : need <= 70 ? 'x50' : need <= 150 ? 'x100' : 'x200';
    return {
      actualChoice, matchesPrediction: prediction.choice === actualChoice,
      actual: `${group[0].target}의 두 별 사이 ${f1(sep)}″ → 눈이 구별하려면 약 ${Math.max(1, Math.ceil(need))}배 이상(계산)`
        + (low ? ` · 내가 두 별로 본 가장 낮은 배율 ${low.magnification.toFixed(0)}×` : ''),
    };
  },
  feedback: {
    correct: '두 별 사이가 넓으면 낮은 배율로도 나뉘어요. 배율은 두 별 사이를 눈이 구별할 수 있는 크기(약 1′)로 키우면 충분해요. 낮은 배율이 시야도 넓고 별도 밝아요.',
    incorrect: '필요한 배율은 약 60″ ÷ 두 별 사이(″)예요. 알비레오처럼 넓은 이중성은 높은 배율이 필요하지 않아요.',
  },
  record: ['대상', '배율', '두 별로 보임'],
};

// ── b6 색수차와 망원경 종류 ──
const b6: MissionDef = {
  id: 'b6', title: '색수차와 망원경 종류', module: 'B',
  goal: '렌즈를 쓰는 굴절 망원경과 거울을 쓰는 반사 망원경의 별상 차이를 비교해요.',
  initial: { target: 'hip32349', preset: 'refractor100', scope: { objective: 'singlet' }, eyepiece: 'e10', barlow: 1 },
  allowed: ['광학계', '대물렌즈'],
  prediction: {
    question: '밝은 별 둘레의 보라색 테두리는 어떤 망원경에서 가장 클까요?',
    choices: [{ id: 'singlet', label: '단렌즈 굴절 망원경' }, { id: 'achromat', label: '색지움 렌즈 굴절 망원경' }, { id: 'reflector', label: '반사 망원경' }],
    reasons: [
      { id: 'lens', label: '렌즈는 색마다 빛을 꺾는 정도가 달라서' },
      { id: 'mirror', label: '거울도 빛의 색을 나누어서' },
      { id: 'big', label: '큰 망원경일수록 테두리가 클 것 같아서' },
      { id: 'guess', label: '잘 모르겠어요 (느낌으로 정했어요)' },
    ],
  },
  revise: {
    question: '예측과 결과가 달랐던 까닭으로 가장 알맞은 것은?',
    choices: [
      { id: 'refraction', label: '렌즈는 색마다 굴절 정도가 달라 초점이 어긋나고(색수차), 거울은 모든 색을 한 점에 모은다' },
      { id: 'size', label: '망원경 구경이 달라서 테두리 크기가 달랐다' },
      { id: 'mirror', label: '거울이 렌즈보다 색을 더 많이 나눈다' },
    ],
    correct: 'refraction',
  },
  steps: [
    { id: 'singlet', instruction: '밝은 별이나 목성을 단렌즈 굴절 망원경으로 보세요.', hint: '굴절 망원경을 고르고 대물렌즈를 단렌즈로 바꾸세요.',
      check: (c) => bright(c.target) && !c.optics.reflector && c.optics.objective === 'singlet' },
    { id: 'achromat', instruction: '대물렌즈를 색지움 렌즈로 바꿔 보세요.', hint: '확대 창에서 별 둘레의 색을 비교하세요.',
      check: (c) => bright(c.target) && !c.optics.reflector && c.optics.objective === 'achromat' },
    { id: 'reflector', instruction: '반사 망원경으로 바꿔 보세요.', hint: "'뉴턴식 114 mm'나 '돕소니안 200 mm'를 고르세요.",
      check: (c) => bright(c.target) && c.optics.reflector },
  ],
  verify({ done, prediction }) {
    const ids = ['singlet', 'achromat', 'reflector'] as const;
    const blur = ids.map((id) => done[id]?.optics.chromaticBlur ?? NaN);
    if (blur.some((b) => !Number.isFinite(b))) return { actual: '단계를 모두 마치지 않았어요.', actualChoice: '', matchesPrediction: false };
    const actualChoice = ids[blur.indexOf(Math.max(...blur))];
    return {
      actualChoice, matchesPrediction: prediction.choice === actualChoice,
      actual: `녹색에 초점을 맞췄을 때 청·적 빛이 퍼지는 원의 지름: 단렌즈 ${f1(blur[0])}″ · 색지움 렌즈 ${f1(blur[1])}″ · 반사식 ${f1(blur[2])}″`,
    };
  },
  feedback: {
    correct: '렌즈는 색마다 빛을 꺾는 정도가 달라 색마다 초점이 어긋나요(색수차). 색지움 렌즈는 이를 크게 줄이고, 거울은 모든 색을 한 점에 모아요.',
    incorrect: '단렌즈는 파란빛과 붉은빛의 초점이 크게 어긋나 보라색 테두리가 생겨요. 거울은 빛을 꺾지 않고 반사해서 색수차가 없어요.',
  },
  record: ['광학계', '대물렌즈', '색수차 흐림'],
};

export const MISSIONS: MissionDef[] = [b1, b2, b3, b4, b5, b6];
export const MISSION_BY_ID = new Map(MISSIONS.map((m) => [m.id, m]));

// ── 진행 상태(메모리). UI는 이 함수들로만 바꾼다 ──
export interface MissionProgress {
  id: MissionId;
  prediction: MissionPrediction | null;
  /** 단계 id → 마친 순간의 상태 */
  done: MissionDone;
  /** 예측을 정할 때의 관측 기록 개수. 그 뒤의 기록만 과제에 쓴다 */
  logStart: number;
  result: MissionResult | null;
  /** 예측과 결과가 다를 때 고른 '무엇이 달랐나' (선택지 id). 고르기 전에는 빈 글 */
  revision: string;
}

export function startMission(id: MissionId): MissionProgress {
  return { id, prediction: null, done: {}, logStart: 0, result: null, revision: '' };
}

/** 예측과 근거를 둘 다 골라야 한다. 정해지면 실험 단계가 열린다 */
export function canPredict(def: MissionDef, choice: string, reason: string) {
  return def.prediction.choices.some((c) => c.id === choice) && def.prediction.reasons.some((c) => c.id === reason);
}
export function setPrediction(def: MissionDef, p: MissionProgress, choice: string, reason: string, logLength: number): boolean {
  if (p.prediction || !canPredict(def, choice, reason)) return false;
  p.prediction = { choice, reason };
  p.logStart = logLength;
  return true;
}

export function snapshot(ctx: MissionContext): MissionSnapshot {
  return {
    scope: { ...ctx.scope }, optics: ctx.optics, target: { ...ctx.target }, targetKey: targetKey(ctx.target),
    timeMs: ctx.timeMs, pair: splitState(ctx.target, ctx.optics),
  };
}

export const currentStep = (def: MissionDef, p: MissionProgress) =>
  p.prediction ? def.steps.find((s) => !p.done[s.id]) ?? null : null;

/**
 * 지금 상태로 단계를 확인한다. 단계는 차례대로만 마친다(앞 단계를 마쳐야 다음 단계를 확인).
 * 마지막 단계까지 마치면 verify로 결과를 정한다. 무언가 바뀌면 true.
 */
export function advanceMission(def: MissionDef, p: MissionProgress, ctx: MissionContext): boolean {
  if (!p.prediction || p.result) return false;
  const c: MissionContext = { ...ctx, log: observations(ctx.log.slice(p.logStart)) };
  let changed = false;
  for (const step of def.steps) {
    if (p.done[step.id]) continue;
    if (!step.check(c, p.done)) break;
    p.done[step.id] = snapshot(ctx);
    changed = true;
  }
  if (def.steps.every((s) => p.done[s.id])) {
    p.result = def.verify({ done: p.done, log: c.log, prediction: p.prediction });
    changed = true;
  }
  return changed;
}

export const choiceLabel = (def: MissionDef, id: string) => def.prediction.choices.find((c) => c.id === id)?.label ?? '';
export const reasonLabel = (def: MissionDef, id: string) => def.prediction.reasons.find((c) => c.id === id)?.label ?? '';

/** '무엇이 달랐나' 고르기: 결과가 예측과 다를 때 한 번만. 바른 까닭인지 돌려준다 (고를 수 없으면 null) */
export function setRevision(def: MissionDef, p: MissionProgress, id: string): boolean | null {
  if (!p.result || p.result.matchesPrediction || p.revision || !def.revise.choices.some((c) => c.id === id)) return null;
  p.revision = id;
  return id === def.revise.correct;
}
/** 기록(CSV·선생님 화면)에 남길 '무엇이 달랐나' 글 */
export function revisionText(def: MissionDef, id: string): string {
  const c = def.revise.choices.find((x) => x.id === id);
  if (!c) return '';
  return id === def.revise.correct ? c.label : `${c.label} (바른 까닭: ${def.revise.choices.find((x) => x.id === def.revise.correct)?.label ?? ''})`;
}
