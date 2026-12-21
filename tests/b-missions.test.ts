import { describe, expect, it } from 'vitest';
import { DOUBLE_BY_ID } from '../src/engine/doubles';
import { PLEIADES_HIP } from '../src/engine/observation';
import { EYEPIECE_KIT, TELESCOPE_PRESETS, defaultTelescope, optics, type Telescope } from '../src/engine/optics';
import {
  LOG_HEADINGS, createLogEntry, escapeHtml, logCsv, logRow, logTable, missionLogEntry, splitState,
  type LogEntry, type MissionTarget,
} from '../src/modules/b-log';
import {
  MISSIONS, MISSION_BY_ID, advanceMission, canPredict, currentStep, reasonLabel, revisionText, setPrediction, setRevision, startMission,
  type MissionId, type MissionProgress,
} from '../src/modules/b-missions';

const T0 = Date.UTC(2027, 0, 15, 12); // 2027-01-15 21:00 KST
const HOUR = 3600_000;

const scope = (over: Partial<Telescope> = {}): Telescope => ({ ...defaultTelescope(), ...over });
const preset = (id: string, over: Partial<Telescope> = {}) => scope({ ...TELESCOPE_PRESETS.find((p) => p.id === id)!.scope, ...over });
const ep = (id: string) => {
  const e = EYEPIECE_KIT.find((k) => k.id === id)!;
  return { eyepiece: e.focal, apparent: e.apparent };
};
const pair = (separation = 2.5): MissionTarget => ({ name: '모의 이중성', mag: 7, separation, practice: 'pair' });
const jupiter: MissionTarget = { name: '목성', mag: -2.5, separation: 0, body: 'Jupiter' };
const sirius: MissionTarget = { name: '시리우스', mag: -1.46, separation: 0, hip: 32349 };
const pleiades: MissionTarget = { name: '플레이아데스 성단', mag: 2.85, separation: 0, hip: PLEIADES_HIP };
function double(id: string): MissionTarget {
  const d = DOUBLE_BY_ID.get(id)!;
  return { name: d.ko, mag: d.components[0].mag, separation: 0, hip: d.hip, doubleId: d.id, components: d.components.map((c) => ({ ...c })) };
}
const ctx = (s: Telescope, target: MissionTarget, log: LogEntry[] = [], timeMs = T0) => ({ scope: s, optics: optics(s), target, timeMs, log });
const entry = (s: Telescope, target: MissionTarget, timeMs = T0) => createLogEntry({ scope: s, target, timeMs, tz: 9, place: '서울' });

function predicted(id: MissionId, choice: string, logLength = 0): MissionProgress {
  const p = startMission(id);
  expect(setPrediction(MISSION_BY_ID.get(id)!, p, choice, 'guess', logLength)).toBe(true);
  return p;
}

describe('관측 과제 정의', () => {
  it('b1~b6이 학습 계층과 같은 필드를 갖춘다', () => {
    expect(MISSIONS.map((m) => m.id)).toEqual(['b1', 'b2', 'b3', 'b4', 'b5', 'b6']);
    for (const m of MISSIONS) {
      expect(m.module).toBe('B');
      expect(m.title && m.goal && m.prediction.question).toBeTruthy();
      expect(m.prediction.choices.length).toBeGreaterThanOrEqual(2);
      expect(new Set(m.prediction.choices.map((c) => c.id)).size).toBe(m.prediction.choices.length);
      expect(m.steps.length).toBeGreaterThanOrEqual(3);
      expect(m.allowed.length).toBeGreaterThan(0);
      expect(m.record.length).toBeGreaterThan(0);
      expect(m.feedback.correct && m.feedback.incorrect).toBeTruthy();
      // 근거와 '무엇이 달랐나'도 고른다 (글로 쓰는 칸 없음)
      expect(m.prediction.reasons.length).toBeGreaterThanOrEqual(3);
      expect(new Set(m.prediction.reasons.map((c) => c.id)).size).toBe(m.prediction.reasons.length);
      expect(m.revise.choices.map((c) => c.id)).toContain(m.revise.correct);
      expect(m.revise.choices.length).toBeGreaterThanOrEqual(3);
      if (m.initial.preset) expect(TELESCOPE_PRESETS.some((p) => p.id === m.initial.preset)).toBe(true);
      if (m.initial.eyepiece) expect(EYEPIECE_KIT.some((e) => e.id === m.initial.eyepiece)).toBe(true);
      expect(m.initial.target).toMatch(/^(pair|field|hip\d+|Sun|Moon|Mercury|Venus|Mars|Jupiter|Saturn)$/);
    }
  });

  it('예측(선택지 + 고른 근거)을 정하기 전에는 실험 단계가 열리지 않는다', () => {
    const def = MISSION_BY_ID.get('b1')!;
    const p = startMission('b1');
    expect(currentStep(def, p)).toBeNull();
    expect(advanceMission(def, p, ctx(scope({ aperture: 60 }), pair()))).toBe(false);
    expect(p.done).toEqual({});
    expect(canPredict(def, 'large', '')).toBe(false);
    expect(canPredict(def, 'large', '구경이 크면 회절 무늬가 작다')).toBe(false); // 글은 근거가 아니다
    expect(canPredict(def, 'nope', 'aperture')).toBe(false);
    expect(setPrediction(def, p, 'large', '', 0)).toBe(false);
    expect(setPrediction(def, p, 'large', 'aperture', 3)).toBe(true);
    expect(p.prediction).toEqual({ choice: 'large', reason: 'aperture' });
    expect(reasonLabel(def, 'aperture')).toContain('구경이 크면');
    expect(p.logStart).toBe(3);
    expect(setPrediction(def, p, 'small', 'guess', 0)).toBe(false); // 한 번 정하면 바꾸지 않는다
    expect(currentStep(def, p)?.id).toBe('small');
  });
});

describe('무엇이 달랐나 고르기', () => {
  it('결과가 예측과 다를 때만, 한 번 고른다. 바른 까닭이 아니면 기록에 바른 까닭을 붙인다', () => {
    const def = MISSION_BY_ID.get('b1')!;
    const p = predicted('b1', 'small');
    expect(setRevision(def, p, 'airy')).toBeNull(); // 결과 전
    p.result = { actual: '', actualChoice: 'large', matchesPrediction: false };
    expect(setRevision(def, p, '아무 글')).toBeNull();
    expect(setRevision(def, p, 'bright')).toBe(false);
    expect(setRevision(def, p, 'airy')).toBeNull(); // 한 번만
    expect(p.revision).toBe('bright');
    expect(revisionText(def, 'bright')).toContain('(바른 까닭: 구경이 클수록 별상');
    expect(revisionText(def, 'airy')).not.toContain('바른 까닭');
    const same = predicted('b1', 'large');
    same.result = { actual: '', actualChoice: 'large', matchesPrediction: true };
    expect(setRevision(def, same, 'airy')).toBeNull();
  });
});

describe('관측 과제 진행과 검증(엔진 계산값)', () => {
  it('b1: 60 mm는 한 덩어리, 200 mm는 두 별 → 200 mm에서만', () => {
    const def = MISSION_BY_ID.get('b1')!;
    const p = predicted('b1', 'large');
    const s60 = scope({ aperture: 60, ...ep('e10') }), s200 = scope({ aperture: 200, ...ep('e10') });
    expect(advanceMission(def, p, ctx(s200, pair()))).toBe(false); // 60 mm 단계가 먼저
    expect(advanceMission(def, p, ctx(s60, pair()))).toBe(true);
    expect(Object.keys(p.done)).toEqual(['small']);
    advanceMission(def, p, ctx(s200, pair()));
    expect(currentStep(def, p)?.id).toBe('record');
    const log = [entry(s60, pair())];
    advanceMission(def, p, ctx(s200, pair(), log));
    expect(p.result).toBeNull();
    log.push(entry(s200, pair()));
    advanceMission(def, p, ctx(s200, pair(), log));
    expect(p.result?.actualChoice).toBe('large');
    expect(p.result?.matchesPrediction).toBe(true);
    expect(p.result?.actual).toContain('60 mm');
    // 다른 예측이면 '다름'
    const q = predicted('b1', 'both');
    advanceMission(def, q, ctx(s60, pair()));
    advanceMission(def, q, ctx(s200, pair(), log));
    expect(q.result?.matchesPrediction).toBe(false);
  });

  it('b1: 예측 전에 남긴 기록은 과제에 쓰지 않는다', () => {
    const def = MISSION_BY_ID.get('b1')!;
    const s60 = scope({ aperture: 60 }), s200 = scope({ aperture: 200 });
    const old = [entry(s60, pair()), entry(s200, pair())];
    const p = predicted('b1', 'large', old.length);
    advanceMission(def, p, ctx(s60, pair(), old));
    advanceMission(def, p, ctx(s200, pair(), old));
    expect(p.result).toBeNull();
    expect(currentStep(def, p)?.id).toBe('record');
  });

  it('b2: 시상 4″에서 600×로 올려도 분리 기준은 그대로', () => {
    const def = MISSION_BY_ID.get('b2')!;
    const p = predicted('b2', 'same');
    const base = preset('dob200', { seeing: 4 });
    advanceMission(def, p, ctx({ ...base, ...ep('e10') }, double('castor')));
    expect(currentStep(def, p)?.id).toBe('over');
    advanceMission(def, p, ctx({ ...base, ...ep('e4'), barlow: 2 }, double('castor')));
    expect(currentStep(def, p)?.id).toBe('lower');
    advanceMission(def, p, ctx({ ...base, ...ep('e10') }, double('castor')));
    expect(p.result?.matchesPrediction).toBe(true);
    expect(p.result?.actualChoice).toBe('worse');
    expect(p.result?.actual).toMatch(/600×.*분리 기준 4\.06″/);
    const wrong = predicted('b2', 'better');
    wrong.done = { ...p.done };
    advanceMission(def, wrong, ctx({ ...base, ...ep('e10') }, double('castor')));
    expect(wrong.result?.matchesPrediction).toBe(false);
  });

  it('b3: 단계는 차례대로 — 실시야를 넓히기 전의 고배율은 세지 않는다', () => {
    const def = MISSION_BY_ID.get('b3')!;
    const p = predicted('b3', 'lower');
    const r100 = preset('refractor100');
    advanceMission(def, p, ctx({ ...r100, ...ep('e10') }, pleiades));
    expect(Object.keys(p.done)).toEqual(['target']);
    advanceMission(def, p, ctx({ ...r100, ...ep('e4') }, pleiades));
    expect(p.done.narrow).toBeUndefined();
    advanceMission(def, p, ctx({ ...r100, ...ep('e32') }, pleiades));
    expect(p.done.wide?.optics.field).toBeCloseTo(2, 5);
    advanceMission(def, p, ctx({ ...r100, ...ep('e6') }, pleiades));
    expect(p.result?.actualChoice).toBe('lower');
    expect(p.result?.matchesPrediction).toBe(true);
  });

  it('b4: 시각을 옮기기 전후의 기록으로 위성 이동을 계산한다', () => {
    const def = MISSION_BY_ID.get('b4')!;
    const p = predicted('b4', 'differ');
    const s = { ...preset('refractor100'), ...ep('e15') };
    const log: LogEntry[] = [];
    advanceMission(def, p, ctx(s, jupiter, log));
    expect(currentStep(def, p)?.id).toBe('first');
    log.push(entry({ ...s, ...ep('e32') }, jupiter)); // 25× 기록은 세지 않는다
    advanceMission(def, p, ctx(s, jupiter, log));
    expect(currentStep(def, p)?.id).toBe('first');
    log.push(entry(s, jupiter));
    expect(log[1].moons).toMatch(/이오 .*칼리스토/);
    advanceMission(def, p, ctx(s, jupiter, log, T0 + HOUR));
    expect(currentStep(def, p)?.id).toBe('time');
    advanceMission(def, p, ctx(s, jupiter, log, T0 + 2.5 * HOUR));
    expect(currentStep(def, p)?.id).toBe('second');
    log.push(entry(s, jupiter, T0 + 2.5 * HOUR));
    advanceMission(def, p, ctx(s, jupiter, log, T0 + 2.5 * HOUR));
    expect(p.result?.actualChoice).toBe('differ');
    expect(p.result?.matchesPrediction).toBe(true);
    expect(p.result?.actual).toContain('2시간 30분');
  });

  it('b5: 알비레오는 가장 낮은 배율에서도 나뉜다 → 10배 안팎', () => {
    const def = MISSION_BY_ID.get('b5')!;
    const p = predicted('b5', 'x100');
    const r70 = preset('refractor70');
    const albireo = double('albireo');
    const log = [entry({ ...r70, ...ep('e10') }, albireo), entry({ ...r70, ...ep('e25') }, albireo)];
    advanceMission(def, p, ctx(r70, albireo, log));
    expect(currentStep(def, p)?.id).toBe('scan');
    log.push(entry({ ...r70, ...ep('e10'), barlow: 2 }, albireo));
    advanceMission(def, p, ctx(r70, albireo, log));
    expect(currentStep(def, p)?.id).toBe('lowest'); // 세 배율 모두 32 mm보다 짧다
    log.push(entry({ ...r70, ...ep('e32') }, albireo));
    advanceMission(def, p, ctx(r70, albireo, log));
    expect(p.result?.actualChoice).toBe('x10');
    expect(p.result?.matchesPrediction).toBe(false);
    expect(p.result?.actual).toMatch(/34\.3″.*22×/);
  });

  it('b6: 청·적 흐림은 단렌즈 ≫ 색지움 > 반사식(0)', () => {
    const def = MISSION_BY_ID.get('b6')!;
    const p = predicted('b6', 'singlet');
    advanceMission(def, p, ctx(preset('refractor100', { objective: 'achromat' }), sirius));
    expect(p.done.singlet).toBeUndefined();
    advanceMission(def, p, ctx(preset('refractor100', { objective: 'singlet' }), sirius));
    advanceMission(def, p, ctx(preset('refractor100', { objective: 'achromat' }), sirius));
    advanceMission(def, p, ctx(preset('dob200'), pair())); // 모의 이중성은 밝은 별이 아니다
    expect(p.result).toBeNull();
    advanceMission(def, p, ctx(preset('dob200'), sirius));
    expect(p.result?.actualChoice).toBe('singlet');
    expect(p.result?.matchesPrediction).toBe(true);
    const [single, achro] = [p.done.singlet!, p.done.achromat!].map((d) => d.optics.chromaticBlur);
    expect(single).toBeGreaterThan(5 * achro); // 460 nm 기준 약 9배(optics.ts CHROMATIC_FOCUS)
    expect(p.done.reflector!.optics.chromaticBlur).toBe(0);
  });
});

describe('관측 기록', () => {
  it('splitState: 모의 이중성과 실제 이중성의 가장 가까운 쌍', () => {
    expect(splitState(pair(), optics(scope({ aperture: 60 })))?.split).toBe(false);
    expect(splitState(pair(), optics(scope({ aperture: 200 })))?.split).toBe(true);
    expect(splitState(double('eps-lyr'), optics(scope()))?.sep).toBeCloseTo(2.1, 5);
    expect(splitState(sirius, optics(scope()))).toBeNull();
    expect(splitState(jupiter, optics(scope()))).toBeNull();
  });

  it('CSV: UTF-8 BOM, CRLF, 제목과 같은 열 수, 따옴표와 수식 방지', () => {
    const s = scope({ aperture: 200 });
    const rows = [
      entry(s, pair()),
      missionLogEntry({
        scope: s, target: { ...pair(), name: '모의 "이중성"' }, timeMs: T0, tz: 9, place: '서울',
        mission: 'b1 구경과 분해능', prediction: '200 mm에서만', reason: '=SUM(A1)', result: '60 mm: 한 덩어리, 200 mm: 두 별', match: false, revision: '+시상도 본다',
      }),
    ];
    const csv = logCsv(rows);
    expect(csv.startsWith('﻿"구분"')).toBe(true);
    const lines = csv.slice(1).split('\r\n');
    expect(lines).toHaveLength(3);
    const cells = (line: string) => line.match(/"(?:[^"]|"")*"/g)!;
    for (const line of lines) expect(cells(line)).toHaveLength(LOG_HEADINGS.length);
    expect(logRow(rows[0])).toHaveLength(LOG_HEADINGS.length);
    expect(lines[2]).toContain('"모의 ""이중성"""');
    expect(lines[2]).toContain(`"'=SUM(A1)"`);
    expect(lines[2]).toContain(`"'+시상도 본다"`);
    expect(lines[2]).toContain('"과제 결과"');
    expect(lines[1]).toContain('"2027-01-15 21:00"'); // 현지 시각(UTC+9)
    expect(lines[1]).toContain('"예"'); // 200 mm에서 두 별로 보임
  });

  it('기록 표는 학생 글을 HTML로 해석하지 않는다', () => {
    const e = missionLogEntry({
      scope: scope(), target: pair(), timeMs: T0, tz: 9, place: '서울',
      mission: '<b>b1</b>', prediction: 'x', reason: 'y', result: 'z', match: true,
    });
    expect(logTable([e])).toContain(escapeHtml('<b>b1</b>'));
    expect(logTable([e])).not.toContain('<b>b1</b>');
    expect(logTable([])).toContain('관측 기록');
  });
});
