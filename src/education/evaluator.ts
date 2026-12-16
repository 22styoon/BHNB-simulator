// 채점과 피드백: 엔진 좌표만 쓴다. AppState·DOM을 받지 않는다.
// 같은 미션·같은 학생 입력이면 언제나 같은 결과가 나온다.
import { fmtAz, fmtHA, fmtSigned } from '../engine/coord-arcs';
import {
  SIDE_KO,
  equatorMeridianAlt,
  equatorOnMeridian,
  meridianPoint,
  meridianReading,
  missionTarget,
  separationDeg,
  zenithDec,
  type Condition,
  type TargetInfo,
} from './geometry';
import type { Mission, MissionRun, Reading, TargetKey, Verdict, VerifyStage } from './mission-types';

const deg1 = (d: number) => `${d.toFixed(1)}°`;

/** 학생 글에서 쓰는 수치 표기: 미션 안에서는 모두 소수 한 자리 */
export function fmtLocalTime(cond: Condition): string {
  const d = new Date(cond.utcMs + cond.tz * 3600_000);
  const wd = '일월화수목금토'[d.getUTCDay()];
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${d.getUTCFullYear()}년 ${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 (${wd}) ${hh}:${mm}`;
}

/** 공개 시점: 예측을 내기 전에는 그 별의 이름·남북·지평 좌표를 템플릿에 넣지 않는다 */
export interface Reveal {
  A: boolean;
  B: boolean;
}

export interface TemplateContext {
  values: Record<string, string>;
  /** 아직 공개하지 않은 토큰 (쓰면 오류) */
  hidden: Set<string>;
}

const SECRET_FIELDS = ['name', 'side', 'sideKo', 'alt', 'az', 'ha', 'hip'];

function targetValues(key: TargetKey, mission: Mission, t: TargetInfo, out: Record<string, string>): void {
  out[`${key}.alias`] = mission.targets[key].alias;
  out[`${key}.note`] = mission.targets[key].note;
  out[`${key}.dec`] = fmtSigned(t.decDeg);
  out[`${key}.decAbs`] = deg1(Math.abs(t.decDeg));
  out[`${key}.name`] = t.name;
  out[`${key}.side`] = t.side;
  out[`${key}.sideKo`] = SIDE_KO[t.side];
  out[`${key}.alt`] = deg1(t.altDeg);
  out[`${key}.az`] = fmtAz(t.azDeg, 1);
  out[`${key}.ha`] = fmtHA(t.haDeg);
  out[`${key}.hip`] = String(t.hip);
}

export function templateContext(mission: Mission, cond: Condition, reveal: Reveal, run?: MissionRun | null): TemplateContext {
  const values: Record<string, string> = {};
  const hidden = new Set<string>();
  const loc = mission.conditions.location;
  values['site.name'] = loc.name;
  values['site.latText'] = `${cond.latDeg >= 0 ? '북위' : '남위'} ${Math.abs(cond.latDeg).toFixed(1)}°`;
  values['site.latAbs'] = deg1(Math.abs(cond.latDeg));
  values['condition.localTime'] = fmtLocalTime(cond);
  values.equatorAlt = deg1(equatorMeridianAlt(cond));
  for (const key of ['A', 'B'] as TargetKey[]) {
    targetValues(key, mission, missionTarget(mission, cond, key), values);
    if (!reveal[key]) for (const f of SECRET_FIELDS) hidden.add(`${key}.${f}`);
  }
  const res = run?.result;
  if (res) {
    values['pred.side'] = res.predicted.side;
    values['pred.sideKo'] = SIDE_KO[res.predicted.side];
    values['pred.alt'] = `${Math.round(res.predicted.altDeg)}°`;
    values['pred.az'] = fmtAz(res.predicted.azDeg, 1);
    values.sep = `${Math.round(res.separationDeg)}°`;
  }
  return { values, hidden };
}

/** {A.alias} 같은 토큰을 채운다. 공개 전 토큰이나 모르는 토큰이면 오류 (정답이 새지 않게) */
export function fillTemplate(text: string, ctx: TemplateContext): string {
  return text.replace(/\{([\w.]+)\}/g, (_, key: string) => {
    if (ctx.hidden.has(key)) throw new Error(`공개 전 토큰 {${key}}`);
    const v = ctx.values[key];
    if (v === undefined) throw new Error(`모르는 토큰 {${key}}`);
    return v;
  });
}

/** 글에 쓰인 토큰 목록 */
export function templateTokens(text: string): string[] {
  return [...text.matchAll(/\{([\w.]+)\}/g)].map((m) => m[1]);
}

// ---------- 예측 채점 ----------

export interface SideResult {
  verdict: Verdict;
  predicted: Reading;
  actual: Reading;
  separationDeg: number;
  diagnosis: string;
}

/** 자오선 위 예측 m을 별의 실제 위치와 비교. 판정은 하늘 쪽(남북)만 본다 */
export function evaluatePrediction(mission: Mission, cond: Condition, stage: VerifyStage, m: number, basis: string | null): SideResult {
  const t = missionTarget(mission, cond, stage.target);
  const predicted = meridianReading(m);
  const actual: Reading = { side: t.side, altDeg: t.altDeg, azDeg: t.azDeg };
  const verdict: Verdict = predicted.side === actual.side ? 'match' : 'mismatch';
  const table = stage.diagnosis[verdict];
  return {
    verdict,
    predicted,
    actual,
    separationDeg: separationDeg(meridianPoint(m), t.hor),
    diagnosis: (basis && table[basis]) || 'U',
  };
}

export function verifyFeedback(stage: VerifyStage, verdict: Verdict, basis: string | null): string {
  const f = stage.feedback[verdict];
  return (basis && f.byBasis[basis]) || f.default;
}

/** 고쳐 쓰기가 필수인지: optionalFor에 든 진단(근거가 타당했던 경우)만 선택 */
export function reflectionRequired(optionalFor: string[], diagnosis: string, verdict: Verdict): boolean {
  return verdict === 'mismatch' || !optionalFor.includes(diagnosis);
}

// ---------- 실험 판정 ----------

export function tapOk(cond: Condition, m: number, tolDeg: number): boolean {
  return Math.abs(m - equatorOnMeridian(cond).m) <= tolDeg;
}

export function probeOk(cond: Condition, decDeg: number, tolDeg: number): boolean {
  return Math.abs(decDeg - zenithDec(cond)) <= tolDeg;
}

/** 자오선 위의 별이 천정보다 어느 쪽인지 */
export function zenithSide(t: TargetInfo): 'north' | 'south' {
  return t.side;
}

// ---------- 글 길이 ----------

/**
 * 학생이 직접 쓴 글자 수. 시작 문장 조각, 빈칸 표시(___), 공백, 말줄임은 세지 않는다.
 * 시작 문장 칩만 누르고 빈칸을 채우지 않으면 0이다.
 */
export function ownCharCount(text: string, starters: string[]): number {
  let rest = text;
  for (const s of starters) {
    for (const piece of s.split(/_+/)) {
      const p = piece.trim();
      if (p.length > 1) rest = rest.split(p).join(' ');
    }
  }
  return rest.replace(/[\s_…·.,!?'"“”‘’()]/g, '').length;
}
