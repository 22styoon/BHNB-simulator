// 채점과 피드백: 엔진 좌표만 쓴다. AppState·DOM을 받지 않는다.
// 같은 미션·같은 학생 입력이면 언제나 같은 결과가 나온다.
import { fmtAz, fmtHA, fmtRA, fmtSigned } from '../engine/coord-arcs';
import { altAzToHorVec, wrap180 } from '../engine/coords';
import {
  SIDE_KO,
  compassKo,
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
import type { Blank, Mission, MissionRun, Reading, TargetKey, TaskAnswer, TaskStage, Verdict, VerifyStage } from './mission-types';

const deg1 = (d: number) => `${d.toFixed(1)}°`;

/** 학생 글에서 쓰는 수치 표기: 미션 안에서는 모두 소수 한 자리 */
export function fmtLocalTime(cond: Condition): string {
  const d = new Date(cond.utcMs + cond.tz * 3600_000);
  const wd = '일월화수목금토'[d.getUTCDay()];
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${d.getUTCFullYear()}년 ${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 (${wd}) ${hh}:${mm}`;
}

/** 시각만 짧게: '오후 8:04', 날이 바뀌면 '다음 날 오전 2:30' */
export function fmtClock(cond: Condition, base?: Condition): string {
  const local = (c: Condition) => new Date(c.utcMs + c.tz * 3600_000);
  const d = local(cond);
  const h = d.getUTCHours();
  const text = `${h < 12 ? '오전' : '오후'} ${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  if (!base) return text;
  const days = Math.round((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(local(base).getUTCFullYear(), local(base).getUTCMonth(), local(base).getUTCDate())) / 86400_000);
  return days === 1 ? `다음 날 ${text}` : days === 2 ? `이틀 뒤 ${text}` : text;
}

/** 공개 시점: 그 별을 공개하기 전에는 이름·남북·지평 좌표를 템플릿에 넣지 않는다 (별마다) */
export type Reveal = Record<TargetKey, boolean>;

export interface TemplateContext {
  values: Record<string, string>;
  /** 아직 공개하지 않은 토큰 (쓰면 오류) */
  hidden: Set<string>;
}

const SECRET_FIELDS = ['name', 'side', 'sideKo', 'alt', 'az', 'azKo', 'ha', 'hip', 'minAlt', 'maxAlt'];

/** 하루 동안 가장 낮을 때와 가장 높을 때의 고도 */
export function altRange(decDeg: number, latDeg: number): { min: number; max: number } {
  return { min: -90 + Math.abs(latDeg + decDeg), max: 90 - Math.abs(latDeg - decDeg) };
}

function targetValues(key: TargetKey, mission: Mission, cond: Condition, t: TargetInfo, out: Record<string, string>): void {
  const range = altRange(t.decDeg, cond.latDeg);
  out[`${key}.alias`] = mission.targets[key].alias;
  out[`${key}.note`] = mission.targets[key].note;
  out[`${key}.dec`] = fmtSigned(t.decDeg);
  out[`${key}.decAbs`] = deg1(Math.abs(t.decDeg));
  /** 천구 북극까지의 각 (90° − 적위) */
  out[`${key}.pd`] = deg1(90 - t.decDeg);
  out[`${key}.ra`] = fmtRA(t.raDeg);
  out[`${key}.name`] = t.name;
  out[`${key}.side`] = t.side;
  out[`${key}.sideKo`] = SIDE_KO[t.side];
  out[`${key}.alt`] = deg1(t.altDeg);
  out[`${key}.az`] = fmtAz(t.azDeg, 1);
  out[`${key}.azKo`] = Number.isNaN(t.azDeg) ? '' : compassKo(t.azDeg);
  out[`${key}.ha`] = fmtHA(t.haDeg);
  out[`${key}.hip`] = String(t.hip);
  out[`${key}.minAlt`] = fmtSigned(range.min);
  out[`${key}.maxAlt`] = fmtSigned(range.max);
}

export function templateContext(mission: Mission, cond: Condition, reveal: Reveal, run?: MissionRun | null): TemplateContext {
  const values: Record<string, string> = {};
  const hidden = new Set<string>();
  const loc = mission.conditions.location;
  values['site.name'] = loc.name;
  values['site.latText'] = `${cond.latDeg >= 0 ? '북위' : '남위'} ${Math.abs(cond.latDeg).toFixed(1)}°`;
  values['site.latAbs'] = deg1(Math.abs(cond.latDeg));
  values['site.colat'] = deg1(90 - Math.abs(cond.latDeg));
  values['condition.localTime'] = fmtLocalTime(cond);
  values['condition.clock'] = fmtClock(cond);
  values.equatorAlt = deg1(equatorMeridianAlt(cond));
  for (const key of Object.keys(mission.targets)) {
    targetValues(key, mission, cond, missionTarget(mission, cond, key), values);
    if (!reveal[key] && !mission.targets[key].open) for (const f of SECRET_FIELDS) hidden.add(`${key}.${f}`);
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

// ---------- 문항 채점 ----------

/** 빈칸 답을 기록 글로: 'eq=equator;pv=prime' (빈칸 순서대로) */
export function blanksValue(answer: Extract<TaskAnswer, { kind: 'blanks' }>, picks: Record<string, string>): string {
  return Object.keys(answer.blanks).map((id) => `${id}=${picks[id] ?? ''}`).join(';');
}
export function parseBlanks(value: string): Record<string, string> {
  return Object.fromEntries(value.split(';').filter(Boolean).map((p) => p.split('=') as [string, string]));
}

/** 빈칸 문장을 조각으로: 글과 빈칸 id가 번갈아 나온다 */
export function sentenceParts(sentence: string): ({ text: string } | { blank: string })[] {
  return sentence.split(/\[\[(\w+)\]\]/).map((p, i) => (i % 2 ? { blank: p } : { text: p })).filter((p) => !('text' in p) || p.text);
}

/** 빈칸을 고른 말로 채운 문장 (기록과 관리자 화면에 쓴다) */
export function filledSentence(answer: Extract<TaskAnswer, { kind: 'blanks' }>, picks: Record<string, string>, fill: (s: string) => string = (s) => s): string {
  return sentenceParts(answer.sentence)
    .map((p) => ('text' in p ? fill(p.text) : `[${fill(answer.blanks[p.blank]?.options.find((o) => o.id === picks[p.blank])?.text ?? '   ')}]`))
    .join('');
}

export interface PlaceResult {
  sepDeg: number;
  /** 실제 자리보다 어느 쪽으로 옮겨야 하는지 (방위각·고도) */
  azMove: 'more' | 'less' | null;
  altMove: 'up' | 'down' | null;
}

/** 천구에 놓은 자리 [방위각, 고도]를 미션 별의 실제 자리와 비교 */
export function placeResult(mission: Mission, cond: Condition, target: TargetKey, point: [number, number]): PlaceResult {
  const t = missionTarget(mission, cond, target);
  const sepDeg = separationDeg(altAzToHorVec(point[0], point[1]), t.hor);
  const dAz = Number.isNaN(t.azDeg) ? 0 : wrap180(t.azDeg - point[0]);
  const dAlt = t.altDeg - point[1];
  // 고도가 높으면 방위각 차이는 실제 거리로 작다: 실제 각으로 비교해 큰 쪽만 알린다
  const azArc = Math.abs(dAz) * Math.cos((((t.altDeg + point[1]) / 2) * Math.PI) / 180);
  return {
    sepDeg,
    azMove: azArc >= 4 ? (dAz > 0 ? 'more' : 'less') : null,
    altMove: Math.abs(dAlt) >= 4 ? (dAlt > 0 ? 'up' : 'down') : null,
  };
}

export interface TaskGrade {
  ok: boolean;
  value: string;
  /** 틀린 빈칸 id (blanks) */
  wrongBlanks: string[];
  place: PlaceResult | null;
}

/** 문항 답 채점. 답이 다 채워지지 않았으면 null */
export function gradeTask(
  mission: Mission,
  cond: Condition,
  stage: TaskStage,
  draft: { choice: string | null; blanks: Record<string, string>; point: [number, number] | null },
): TaskGrade | null {
  const a = stage.answer;
  if (a.kind === 'choice') {
    if (!draft.choice || !a.options.some((o) => o.id === draft.choice)) return null;
    return { ok: draft.choice === a.correct, value: draft.choice, wrongBlanks: [], place: null };
  }
  if (a.kind === 'blanks') {
    const ids = Object.keys(a.blanks);
    if (ids.some((id) => !a.blanks[id].options.some((o) => o.id === draft.blanks[id]))) return null;
    const wrongBlanks = ids.filter((id) => draft.blanks[id] !== a.blanks[id].correct);
    return { ok: wrongBlanks.length === 0, value: blanksValue(a, draft.blanks), wrongBlanks, place: null };
  }
  if (!draft.point) return null;
  const place = placeResult(mission, cond, a.target, draft.point);
  return { ok: place.sepDeg <= a.tolDeg, value: `${draft.point[0].toFixed(1)},${draft.point[1].toFixed(1)}`, wrongBlanks: [], place };
}

/** 첫 답의 근거 선택 유형. 'ok:근거' → 'ok' → 빈칸 오답 순으로 찾는다 */
export function taskCode(stage: TaskStage, grade: TaskGrade, basis: string | null): string | null {
  const codes = stage.codes;
  if (!codes) return null;
  const head = grade.ok ? 'ok' : 'miss';
  if (basis && codes[`${head}:${basis}`]) return codes[`${head}:${basis}`];
  // 고른 답: 'miss:값'처럼 맞고 틀림을 붙인 열쇠가 먼저, 없으면 값만 쓴 열쇠
  if (stage.answer.kind === 'choice') {
    const code = codes[`${head}:${grade.value}`] ?? codes[grade.value];
    if (code) return code;
  }
  if (stage.answer.kind === 'blanks') {
    const picks = parseBlanks(grade.value);
    for (const id of grade.wrongBlanks) if (codes[`${id}:${picks[id]}`]) return codes[`${id}:${picks[id]}`];
  }
  return codes[head] ?? null;
}

/** 틀렸을 때 안내: 고른 것에 맞춘 말이 있으면 그것, 없으면 retry */
export function taskRetryText(stage: TaskStage, grade: TaskGrade): string {
  const w = stage.feedback.wrong ?? {};
  if (stage.answer.kind === 'choice' && w[grade.value]) return w[grade.value];
  if (stage.answer.kind === 'blanks') {
    const picks = parseBlanks(grade.value);
    const said = grade.wrongBlanks.map((id) => w[`${id}:${picks[id]}`]).filter(Boolean);
    if (said.length) return said.join(' ');
  }
  if (grade.place) {
    const p = grade.place;
    const moves = [p.azMove === 'more' ? '방위각이 더 커지는 쪽(북 → 동 → 남 → 서 방향)' : p.azMove === 'less' ? '방위각이 더 작아지는 쪽' : '', p.altMove === 'up' ? '더 높은 곳(천정 쪽)' : p.altMove === 'down' ? '더 낮은 곳(지평선 쪽)' : '']
      .filter(Boolean);
    return `실제 자리와 약 ${Math.round(p.sepDeg)}° 떨어져 있어요.${moves.length ? ` ${moves.join(', ')}으로 옮겨 보세요.` : ''} ${stage.feedback.retry}`.trim();
  }
  return stage.feedback.retry;
}

/** 빈칸 하나의 정답 글 */
export const blankAnswer = (b: Blank) => b.options.find((o) => o.id === b.correct)?.text ?? '';

/** 기록에 남은 답(value)을 다시 채점한다 (새로 고친 뒤 안내 글을 다시 만들 때) */
export function regradeTry(mission: Mission, cond: Condition, stage: TaskStage, value: string): TaskGrade | null {
  const a = stage.answer;
  if (a.kind === 'choice') return gradeTask(mission, cond, stage, { choice: value, blanks: {}, point: null });
  if (a.kind === 'blanks') return gradeTask(mission, cond, stage, { choice: null, blanks: parseBlanks(value), point: null });
  const [az, alt] = value.split(',').map(Number);
  return Number.isFinite(az) && Number.isFinite(alt) ? gradeTask(mission, cond, stage, { choice: null, blanks: {}, point: [az, alt] }) : null;
}

/** 문항 답을 사람이 읽는 글로 (기록 화면·관리자 화면·CSV) */
export function tryText(stage: TaskStage, value: string, fill: (s: string) => string = (s) => s): string {
  const a = stage.answer;
  if (a.kind === 'choice') return fill(a.options.find((o) => o.id === value)?.text ?? value);
  if (a.kind === 'blanks') return filledSentence(a, parseBlanks(value), fill);
  const [az, alt] = value.split(',').map(Number);
  return Number.isFinite(az) ? `방위각 ${az.toFixed(0)}°, 고도 ${alt.toFixed(0)}°` : value;
}
