// 모듈 B · 관측 기록(표와 CSV). DOM을 쓰지 않는 순수 함수만 둔다(tests/b-missions.test.ts에서 시험).
import { closestPair } from '../engine/doubles';
import type { BodyId } from '../engine/ephemeris';
import type { Practice, StarComponent, Target } from '../engine/observation';
import { DESIGNS, OBJECTIVES, defocusBlurArcsec, optics, type Objective, type Telescope } from '../engine/optics';
import { jupiterMoons, saturnRings } from '../engine/planet-detail';

export type Optics = ReturnType<typeof optics>;

/** 과제 판정과 기록에 쓰는 대상 정보(observation.Target의 일부) */
export type MissionTarget = Pick<Target, 'name' | 'mag' | 'separation'> & {
  body?: BodyId; hip?: number; practice?: Practice; components?: StarComponent[]; doubleId?: string;
};

/** 접안 시야가 알려 주는 값(views/eyepiece.ts의 EyepieceReport 가운데 기록에 쓰는 것) */
export interface ViewReport {
  starsDrawn?: number;
  syntheticDrawn?: number;
  ringTiltDeg?: number;
}

export interface LogEntry {
  /** observation: 관측 기록 버튼, mission: 관측 과제를 마친 결과 */
  kind: 'observation' | 'mission';
  /** 시뮬레이터 시각(UTC, ms)과 관측지 시간대(시) */
  timeMs: number;
  tz: number;
  place: string;
  target: string;
  /** 대상 선택 값: 'pair'·'field'·'hip<번호>'·천체 id */
  targetKey: string;
  doubleId?: string;
  design: Telescope['design'];
  objective: Objective | null;
  aperture: number; focal: number; barlow: number; eyepiece: number; apparent: number; seeing: number;
  focusOffsetMm: number;
  magnification: number; field: number; pupil: number; limit: number; resolution: number; dawes: number;
  chromaticBlur: number; defocusBlur: number;
  /** 분리를 판정한 두 별 사이(각초, 이중성일 때만)와 판정 결과 */
  pairSep: number | null;
  split: boolean | null;
  stars: number | null;
  synthetic: number | null;
  /** 갈릴레이 위성의 위치(목성일 때만, astronomy-engine 계산) */
  moons: string;
  ringTiltDeg: number | null;
  mission?: string; prediction?: string; reason?: string; result?: string; match?: boolean; revision?: string;
}

export interface LogInput {
  scope: Telescope;
  target: MissionTarget;
  timeMs: number;
  tz: number;
  place: string;
  focusOffsetMm?: number;
  report?: ViewReport | null;
}

export const targetKey = (t: MissionTarget) => t.practice ?? t.body ?? (t.hip !== undefined ? 'hip' + t.hip : '');

/**
 * 이중성을 두 별로 볼 수 있는지(엔진 판정). 모의 이중성은 separation, 실제 이중성은 가장 가까운 쌍의 각거리를
 * optics().resolution(회절 한계·시상·육안 1′의 수업용 분리 기준)과 비교한다. 어두운 쪽 별이 한계등급보다 희미하면 보이지 않는다.
 * 이중성이 아니면 null.
 */
export function splitState(target: MissionTarget, o: Optics): { sep: number; split: boolean } | null {
  if (target.practice === 'pair' && target.separation > 0) {
    return { sep: target.separation, split: target.separation >= o.resolution && target.mag <= o.limit };
  }
  const pair = target.components ? closestPair(target.components) : null;
  if (!pair) return null;
  const sep = Math.hypot(pair[0].x - pair[1].x, pair[0].y - pair[1].y);
  return { sep, split: sep >= o.resolution && Math.max(pair[0].mag, pair[1].mag) <= o.limit };
}

/** 지구에서 본 갈릴레이 위성 위치를 사람이 읽는 글로. x > 0은 서쪽(§3 접평면 규약) */
export function moonPositions(timeMs: number): string {
  return jupiterMoons(timeMs).map((m) => {
    const where = m.behind ? '목성 뒤' : `${m.x < 0 ? '동' : '서'} ${Math.abs(m.x).toFixed(0)}″`;
    return `${m.ko} ${where}${m.transit ? '(목성 앞)' : ''}`;
  }).join(' · ');
}

export function createLogEntry(i: LogInput): LogEntry {
  const s = i.scope;
  const o = optics(s);
  const pair = splitState(i.target, o);
  const focus = i.focusOffsetMm ?? 0;
  return {
    kind: 'observation', timeMs: i.timeMs, tz: i.tz, place: i.place,
    target: i.target.name, targetKey: targetKey(i.target), doubleId: i.target.doubleId,
    design: s.design, objective: o.objective,
    aperture: s.aperture, focal: s.focal, barlow: o.barlow, eyepiece: s.eyepiece, apparent: s.apparent, seeing: s.seeing,
    focusOffsetMm: focus,
    magnification: o.magnification, field: o.field, pupil: o.pupil, limit: o.limit, resolution: o.resolution, dawes: o.dawes,
    chromaticBlur: o.chromaticBlur, defocusBlur: defocusBlurArcsec(s, focus),
    pairSep: pair?.sep ?? null, split: pair?.split ?? null,
    stars: i.report?.starsDrawn ?? null, synthetic: i.report?.syntheticDrawn ?? null,
    moons: i.target.body === 'Jupiter' ? moonPositions(i.timeMs) : '',
    ringTiltDeg: i.target.body === 'Saturn' ? i.report?.ringTiltDeg ?? saturnRings(i.timeMs).tiltDeg : null,
  };
}

export interface MissionRecord { mission: string; prediction: string; reason: string; result: string; match: boolean; revision?: string }
export function missionLogEntry(i: LogInput & MissionRecord): LogEntry {
  return { ...createLogEntry(i), kind: 'mission', mission: i.mission, prediction: i.prediction, reason: i.reason,
    result: i.result, match: i.match, revision: i.revision ?? '' };
}

const fmt = (n: number | null | undefined, digits = 1) => n === null || n === undefined || !Number.isFinite(n) ? '' : n.toFixed(digits);
const pad = (n: number) => String(n).padStart(2, '0');
/** 관측지 현지 시각 'YYYY-MM-DD HH:MM' */
export function localTime(timeMs: number, tz: number) {
  const d = new Date(timeMs + tz * 3600_000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

export const LOG_HEADINGS = ['구분', '시각(UTC)', '현지 시각', '관측지', '대상', '광학계', '대물렌즈', '구경(mm)', '초점거리(mm)', '바로 렌즈',
  '접안렌즈(mm)', '겉보기 시야(°)', '시상(″)', '초점 어긋남(mm)', '배율', '실시야(°)', '사출동공(mm)', '한계등급', '분리 기준(″)',
  '도스 한계(″)', '두 별 사이(″)', '두 별로 보임', '색수차 흐림(″)', '초점 흐림(″)', '그린 별', '모의 배경별', '갈릴레이 위성',
  '토성 고리 기울기(°)', '과제', '예측', '근거', '결과', '예측과 결과', '수정 근거'];

export function logRow(e: LogEntry): string[] {
  const yes = (b: boolean | null | undefined, t: string, f: string) => b === null || b === undefined ? '' : b ? t : f;
  return [
    e.kind === 'mission' ? '과제 결과' : '관측', new Date(e.timeMs).toISOString(), localTime(e.timeMs, e.tz), e.place, e.target,
    DESIGNS[e.design], e.objective ? OBJECTIVES[e.objective] : '', String(e.aperture), String(e.focal), e.barlow + '×',
    String(e.eyepiece), String(e.apparent), fmt(e.seeing), fmt(e.focusOffsetMm), fmt(e.magnification), fmt(e.field, 2), fmt(e.pupil, 2),
    fmt(e.limit), fmt(e.resolution, 2), fmt(e.dawes, 2), fmt(e.pairSep, 1), yes(e.split, '예', '아니오'), fmt(e.chromaticBlur, 2),
    fmt(e.defocusBlur, 2), e.stars === null ? '' : String(e.stars), e.synthetic === null ? '' : String(e.synthetic), e.moons,
    fmt(e.ringTiltDeg, 1), e.mission ?? '', e.prediction ?? '', e.reason ?? '', e.result ?? '', yes(e.match, '같음', '다름'), e.revision ?? '',
  ];
}

// 학생이 쓴 글이 =, +, -, @로 시작하면 표 계산 프로그램이 수식으로 읽지 않도록 작은따옴표를 붙인다.
const FREE_TEXT = new Set([LOG_HEADINGS.indexOf('근거'), LOG_HEADINGS.indexOf('수정 근거')]);
const cell = (v: string, i: number) => {
  const safe = FREE_TEXT.has(i) && /^[=+\-@]/.test(v) ? "'" + v : v;
  return `"${safe.replaceAll('"', '""')}"`;
};

/** 관측 기록 CSV. 표 계산 프로그램이 한글을 바로 읽도록 UTF-8 BOM으로 시작하고 줄은 CRLF로 나눈다(모듈 C와 같다) */
export function logCsv(entries: LogEntry[]): string {
  return '﻿' + [LOG_HEADINGS, ...entries.map(logRow)].map((r) => r.map(cell).join(',')).join('\r\n');
}

export const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** 오른쪽 창에 보일 기록 표(최근 것부터 limit개) */
export function logTable(entries: LogEntry[], limit = 6): string {
  if (!entries.length) return '<p class="hint">관측 기록 버튼을 누르면 지금 장비와 결과가 여기에 쌓입니다.</p>';
  const rows = entries.slice(-limit).reverse().map((e) => {
    const time = localTime(e.timeMs, e.tz).slice(5);
    const result = e.kind === 'mission' ? `과제 ${escapeHtml(e.mission ?? '')} · 예측 ${e.match ? '맞음' : '다름'}`
      : e.split !== null ? (e.split ? '두 별' : '한 덩어리') + ` · ${fmt(e.pairSep, 1)}″`
      : e.moons ? '위성 위치 기록' : `한계 ${fmt(e.limit)}등급`;
    return `<tr><td>${time}</td><td>${escapeHtml(e.target)}</td><td>${e.aperture} mm · ${fmt(e.magnification, 0)}×</td><td>${result}</td></tr>`;
  }).join('');
  return `<table class="b-log"><thead><tr><th>시각</th><th>대상</th><th>장비</th><th>결과</th></tr></thead><tbody>${rows}</tbody></table>`
    + (entries.length > limit ? `<p class="hint">모두 ${entries.length}개 · 최근 ${limit}개 표시</p>` : '');
}
