// 학습 계층 P0 (coord-01) 시험: 엔진 기준값, 정답 누출, 채점, 기록, 상태 적용·복원
import { describe, expect, it } from 'vitest';
import { altAzToHorVec, dot } from '../src/engine/coords';
import { createState, type ModuleId } from '../src/state';
import { applyConditions, captureSnapshot, type HostUi } from '../src/education/app-snapshot';
import {
  evaluatePrediction,
  fillTemplate,
  gradeTask,
  probeOk,
  tapOk,
  taskCode,
  taskRetryText,
  tryText,
  templateContext,
  templateTokens,
} from '../src/education/evaluator';
import { equatorOnMeridian, meridianPoint, meridianReading, missionTarget, resolveCondition, zenithDec } from '../src/education/geometry';
import { MissionController, SESSION_KEY, type MissionHost } from '../src/education/mission-controller';
import type { Mission, Stage, TaskStage, VerifyStage } from '../src/education/mission-types';
import { findMission } from '../src/education/missions';
import { RunStore, csvSafe, exportFileName, memoryStorage, runsToCsv } from '../src/education/record';
import { meridianHor, snapToMeridian } from '../src/views/mission-overlay';

const mission = findMission('coord-01')!;
const cond = resolveCondition(mission);
const stage = (id: string) => mission.stages.find((s) => s.id === id)! as Stage;
const verify = stage('verify-A') as VerifyStage;

/** 단계 안의 모든 학생용 글 (중첩 객체 포함). id·kind 같은 기계용 값은 뺀다 */
function texts(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => texts(x, out));
  else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      if (['id', 'kind', 'target', 'view', 'revealView', 'viewAfter', 'diagnosis', 'correct', 'optionalFor', 'input', 'codes', 'reveals', 'readouts'].includes(k)) continue;
      texts(x, out);
    }
  }
  return out;
}

describe('coord-01 엔진 기준값', () => {
  it('관측 조건과 항성시', () => {
    expect(cond.utcMs).toBe(Date.UTC(2027, 0, 15, 12, 29, 10));
    expect(cond.lstDeg).toBeCloseTo(69.0085, 2);
  });

  it('별 A(알데바란)는 자오선 위 남쪽 하늘, 동–천정–서 선과 10° 넘게 떨어짐', () => {
    const a = missionTarget(mission, cond, 'A');
    expect(a.name).toBe('알데바란');
    expect(a.decDeg).toBeGreaterThan(0);
    expect(Math.abs(a.haDeg)).toBeLessThan(0.05);
    expect(a.altDeg).toBeCloseTo(68.94, 1);
    expect(a.azDeg).toBeCloseTo(180.08, 1);
    expect(a.side).toBe('south');
    expect(a.primeVerticalSepDeg).toBeGreaterThan(10);
  });

  it('별 B(카펠라)는 적위가 위도보다 커서 북쪽 하늘, 동–천정–서 선과 5° 넘게 떨어짐', () => {
    const b = missionTarget(mission, cond, 'B');
    expect(b.name).toBe('카펠라');
    expect(b.decDeg).toBeGreaterThan(zenithDec(cond));
    expect(b.side).toBe('north');
    expect(b.primeVerticalSepDeg).toBeGreaterThan(5);
  });

  it('천구 적도는 남쪽 자오선에서 고도 90° − 위도', () => {
    const eq = equatorOnMeridian(cond);
    expect(eq.m).toBeCloseTo(52.43, 2);
    expect(meridianReading(eq.m).side).toBe('south');
  });

  it('처음 시점에서 별 A·B와 적도 교점은 천구 앞쪽', () => {
    const [az, alt] = mission.conditions.sphereView;
    const c = altAzToHorVec(az, alt);
    for (const k of ['A', 'B'] as const) expect(dot(missionTarget(mission, cond, k).hor, c)).toBeGreaterThan(0.2);
    expect(dot(equatorOnMeridian(cond).hor, c)).toBeGreaterThan(0.2);
  });

  it('처음 시점에서 자오선·동–천정–서 선·천구 적도가 한 줄로 겹치지 않고 타원으로 보인다', () => {
    const [az, alt] = mission.conditions.sphereView;
    const c = altAzToHorVec(az, alt);
    const lat = mission.conditions.location.lat * (Math.PI / 180);
    // 대원이 화면에서 보이는 짧은 지름 비 = |시선 · 그 대원의 법선|
    expect(Math.abs(c[0])).toBeGreaterThan(0.3); // 자오선 (법선 = 동)
    expect(Math.abs(c[1])).toBeGreaterThan(0.3); // 동–천정–서 선 (법선 = 북)
    expect(Math.abs(dot(c, [0, Math.cos(lat), Math.sin(lat)]))).toBeGreaterThan(0.2); // 천구 적도 (법선 = 천구 북극)
    expect(c[2]).toBeGreaterThan(0.3); // 지평면
  });
});

describe('정답 누출과 글 규칙', () => {
  const allTexts = mission.stages.flatMap((s) => texts(s));

  it('제출 전 화면(시작·예측)의 글은 공개 전 토큰 없이 채워지고 누출 단어가 없다', () => {
    const ctx = templateContext(mission, cond, { A: false, B: false });
    for (const id of ['intro', 'predict-A']) {
      for (const t of texts(stage(id))) {
        const filled = fillTemplate(t, ctx);
        for (const w of [...mission.leakWords.A, ...mission.leakWords.B]) expect(filled, `${id}: ${filled}`).not.toContain(w);
      }
    }
  });

  it('도전 문제 글(제출 전)에는 별 B의 정답이 없다', () => {
    const ctx = templateContext(mission, cond, { A: true, B: false });
    const tr = stage('transfer-B') as Extract<Stage, { kind: 'transfer' }>;
    for (const t of [tr.prompt, ...tr.options.map((o) => o.text), tr.basis.prompt, ...tr.basis.options.map((o) => o.text)]) {
      const filled = fillTemplate(t, ctx);
      for (const w of mission.leakWords.B) expect(filled).not.toContain(w);
    }
  });

  it('공개 전 토큰을 쓰면 오류', () => {
    const ctx = templateContext(mission, cond, { A: false, B: false });
    expect(() => fillTemplate('{A.name}', ctx)).toThrow();
    expect(() => fillTemplate('{A.sideKo}', ctx)).toThrow();
    expect(() => fillTemplate('{X.unknown}', ctx)).toThrow();
  });

  it('모든 글의 토큰은 공개 후에 채워진다 (모르는 토큰 없음)', () => {
    const state = createState();
    const host = fakeHost(state);
    const c = new MissionController(host, memoryStorage(), memoryStorage());
    c.enter('coord-01');
    c.debugJump('record', 130);
    const ctx = c.context();
    for (const t of allTexts) expect(() => fillTemplate(t, ctx), t).not.toThrow();
    expect(allTexts.flatMap(templateTokens).length).toBeGreaterThan(20);
  });

  it('좌표계 미션 글에 별의 움직임을 말하는 낱말이 없다', () => {
    for (const t of allTexts) for (const w of mission.forbiddenWords) expect(t, t).not.toContain(w);
  });

  it('"적도보다 조금 북쪽인 별도 남쪽 하늘" 같은 일반화는 범위(자오선 위·지금)를 밝힌다', () => {
    for (const t of allTexts.filter((x) => x.includes('조금 북쪽이어도') || x.includes('북쪽이어도'))) {
      expect(t.includes('자오선 위') || t.includes('지금'), t).toBe(true);
    }
  });
});

describe('채점 (엔진 좌표)', () => {
  it('북쪽에 표시하면 다름, 남쪽이면 맞음', () => {
    const north = evaluatePrediction(mission, cond, verify, 130, 'sign');
    expect(north.verdict).toBe('mismatch');
    expect(north.diagnosis).toBe('M1');
    expect(north.predicted).toEqual({ side: 'north', altDeg: 50, azDeg: 0 });
    expect(north.actual.side).toBe('south');
    const south = evaluatePrediction(mission, cond, verify, 66, 'zenith');
    expect(south.verdict).toBe('match');
    expect(south.diagnosis).toBe('S');
    expect(south.separationDeg).toBeCloseTo(2.9, 0);
  });

  it('같은 입력이면 같은 결과', () => {
    expect(evaluatePrediction(mission, cond, verify, 100, 'equator')).toEqual(evaluatePrediction(mission, resolveCondition(mission), verify, 100, 'equator'));
  });

  it('고쳐 쓰기(빈칸 고르기): 다 골라야 채점, 틀린 빈칸과 그에 맞춘 안내·유형', () => {
    const st = stage('reflect-A') as TaskStage;
    const pick = (blanks: Record<string, string>) => gradeTask(mission, cond, st, { choice: null, blanks, point: null });
    expect(pick({ eq: 'equator', pv: 'pv' })).toBeNull();
    const right = pick({ eq: 'equator', pv: 'pv', zen: 'lat', side: 'south' })!;
    expect(right.ok).toBe(true);
    expect(right.value).toBe('eq=equator;pv=pv;zen=lat;side=south');
    const wrong = pick({ eq: 'equator', pv: 'equator', zen: 'colat', side: 'south' })!;
    expect(wrong.ok).toBe(false);
    expect(wrong.wrongBlanks).toEqual(['pv', 'zen']);
    expect(taskCode(st, wrong, null)).toBe('M2');
    expect(taskRetryText(st, wrong)).toContain('천구의 북반구·남반구');
    const ctx = templateContext(mission, cond, { A: true, B: false });
    expect(tryText(st, right.value, (t) => fillTemplate(t, ctx))).toContain('[천구 적도] 기준이고');
  });

  it('실험 판정: 적도 교점 ±6°, 천정 적위 ±2°', () => {
    expect(tapOk(cond, 52, 6)).toBe(true);
    expect(tapOk(cond, 60, 6)).toBe(false);
    expect(probeOk(cond, 36, 2)).toBe(true);
    expect(probeOk(cond, 39, 2)).toBe(true);
    expect(probeOk(cond, 35, 2)).toBe(false);
    expect(probeOk(cond, 40, 2)).toBe(false);
  });

  it('학생이 글을 쓰는 칸이 없다 (예측·문항·결론 모두 고르기)', () => {
    const p = stage('predict-A') as unknown as Record<string, unknown>;
    expect(p.explain).toBeUndefined();
    expect(mission.stages.some((s) => (s.kind as string) === 'reflect')).toBe(false);
    const c = stage('conclude') as Extract<Stage, { kind: 'conclude' }>;
    expect(c.evidence.options.length).toBeGreaterThanOrEqual(3);
    expect(c.evidence.correct.every((id) => c.evidence.options.some((o) => o.id === id))).toBe(true);
    expect(JSON.stringify(mission)).not.toMatch(/"(starters|placeholder|minChars)"/);
  });
});

describe('자오선 붙이기 (화면 거리)', () => {
  // 간단한 정사영: 시점 [az, alt]
  const projector = (az: number, alt: number) => {
    const c = altAzToHorVec(az, alt);
    const upRaw: [number, number, number] = [-c[0] * c[2], -c[1] * c[2], 1 - c[2] * c[2]];
    const n = Math.hypot(...upRaw);
    const u = upRaw.map((x) => x / n) as [number, number, number];
    const r: [number, number, number] = [-(u[1] * c[2] - u[2] * c[1]), -(u[2] * c[0] - u[0] * c[2]), -(u[0] * c[1] - u[1] * c[0])];
    return (v: [number, number, number]) => ({ x: 300 + 200 * dot(v, r), y: 300 - 200 * dot(v, u), front: dot(v, c) >= 0 });
  };

  it('처음 시점에서 자오선 위 점을 누르면 그 점으로 붙는다', () => {
    const proj = projector(112, 30);
    for (const m of [20, 69, 120, 170]) {
      const p = proj(meridianHor(m));
      const s = snapToMeridian(proj, p.x + 3, p.y - 2, 28)!;
      expect(Math.abs(s.m - m)).toBeLessThan(2);
    }
  });

  it('북쪽에서 보아 남쪽 자오선이 뒤쪽이어도 그 점선을 누르면 붙는다', () => {
    // 정북([0, 28])에서는 자오선이 한 줄로 겹쳐 앞뒤를 가를 수 없으므로 비스듬한 북쪽 시점
    const proj = projector(30, 28);
    const p = proj(meridianHor(30));
    expect(p.front).toBe(false);
    const s = snapToMeridian(proj, p.x, p.y, 28)!;
    expect(Math.abs(s.m - 30)).toBeLessThan(2);
  });

  it('자오선에서 먼 곳은 null', () => {
    const proj = projector(112, 30);
    expect(snapToMeridian(proj, 5, 5, 28)).toBeNull();
  });
});

// ---------- 컨트롤러 ----------

function fakeHost(state = createState()): MissionHost & { ui: HostUi; tab: string | null } {
  const host = {
    state,
    ui: { panelOpen: true, settingsOpen: false } as HostUi,
    tab: null as string | null,
    sessionId: 's-test',
    appVersion: 'test',
    // main.ts setModule과 같은 규칙: A를 떠날 때 선택이 있으면 실습 종류를 지운다
    setModule(id: ModuleId, tab?: string) {
      if (state.module !== id && state.module === 'A' && state.selection) state.instrument.practice = null;
      state.module = id;
      host.tab = id === 'A' ? null : tab ?? host.tab ?? 'bench';
    },
    moduleTab: () => (state.module === 'A' ? null : host.tab),
    getUi: () => ({ ...host.ui }),
    setUi: (ui: HostUi) => void (host.ui = { ...ui }),
  };
  return host;
}

/** 미션이 바꾸는 상태의 부분 (비교용) */
function subset(state: ReturnType<typeof createState>) {
  return JSON.parse(
    JSON.stringify({
      module: state.module,
      phenomenon: state.phenomenon,
      layout: state.layout,
      location: state.location,
      time: state.clock.time,
      rate: state.clock.rate.id,
      playing: state.clock.playing,
      locked: state.clock.locked,
      direction: state.clock.direction,
      sky: state.sky,
      space: state.space,
      parallax: state.parallax,
      retro: state.retro,
      selection: state.selection,
      practice: state.instrument.practice,
    }),
  );
}

describe('미션 컨트롤러', () => {
  it('시작하면 고정 조건, 끝내면 시작 전 상태 그대로', () => {
    const state = createState();
    state.phenomenon = 'diurnal';
    state.sky.frame = 'horizon';
    state.sky.constLines = true;
    state.sky.center = [90, 20];
    state.selection = { kind: 'star', hip: 32349 };
    state.clock.setRate('1h');
    state.clock.setPlaying(true);
    state.location = { id: 'jeju', name: '제주', lat: 33.5, lon: 126.53, tz: 9 };
    const host = fakeHost(state);
    host.ui = { panelOpen: false, settingsOpen: true };
    const before = subset(state);
    const c = new MissionController(host, memoryStorage(), memoryStorage());
    expect(c.enter('coord-01')).toBe(true);
    expect(state.clock.time).toBe(cond.utcMs);
    expect(state.clock.locked).toBe(true);
    expect(state.clock.playing).toBe(false);
    expect(state.location.lat).toBe(37.57);
    expect(state.sky.frame).toBe('sphere');
    expect(state.sky.constLines).toBe(false);
    expect(state.selection).toBeNull();
    c.exit();
    expect(subset(state)).toEqual(before);
    expect(host.ui).toEqual({ panelOpen: false, settingsOpen: true });
  });

  it('모듈 B(선택 + 실습 종류)에서 들어와도 그대로 돌아간다', () => {
    const state = createState();
    const host = fakeHost(state);
    host.setModule('B', 'eyepiece');
    state.selection = { kind: 'star', hip: 21421 };
    state.instrument.practice = 'pair';
    const before = subset(state);
    const c = new MissionController(host, memoryStorage(), memoryStorage());
    c.enter('coord-01');
    expect(state.module).toBe('A');
    expect(state.instrument.practice).toBeNull();
    c.exit();
    expect(subset(state)).toEqual(before);
    expect(host.tab).toBe('eyepiece');
  });

  it('재현성: 크게 다른 두 상태에서 들어가도 미션 상태가 같다', () => {
    const s1 = createState();
    const s2 = createState();
    s2.phenomenon = 'retro';
    s2.parallax.exaggeration = 1;
    s2.retro.planet = 'Jupiter';
    s2.instrument.practice = 'field';
    s2.sky.grid = true;
    s2.sky.sphereView = [10, 10];
    s2.clock.setTime(Date.UTC(2030, 5, 1));
    const c1 = new MissionController(fakeHost(s1), memoryStorage(), memoryStorage());
    const c2 = new MissionController(fakeHost(s2), memoryStorage(), memoryStorage());
    c1.enter('coord-01');
    c2.enter('coord-01');
    expect(subset(s2)).toEqual(subset(s1));
    expect(s2.snapshot.lstDeg).toBeCloseTo(cond.lstDeg, 9);
  });

  it('예측 전에는 별 A·B가 천구에서 숨겨지고 이름도 없다', () => {
    const c = new MissionController(fakeHost(), memoryStorage(), memoryStorage());
    c.enter('coord-01');
    c.begin('홍길동');
    expect(c.stage!.id).toBe('predict-A');
    const v = c.sphereView()!;
    expect(v.stars).toBe('none');
    expect(v.showHips).toEqual([]);
    expect(v.hideHips).toEqual([21421, 24608]);
    expect(Object.keys(v.names)).toEqual([]);
    expect(v.hover).toBe('none');
    expect(v.pointer).toBe('meridian');
    expect(JSON.stringify(v)).not.toContain('알데바란');
  });

  it('예측을 다 채워야 제출되고, 제출한 뒤에는 바꿀 수 없다', () => {
    const c = new MissionController(fakeHost(), memoryStorage(), memoryStorage());
    c.enter('coord-01');
    c.begin('홍길동');
    expect(c.submitPrediction()).toBe(false);
    c.placeMarker(90);
    c.setPrediction({ basis: 'sign' });
    expect(c.predictionMissing()).toContain('천정에서 조금 더 떨어진 곳에 표시해 주세요.');
    c.placeMarker(120);
    c.placeMarker(130);
    expect(c.predictionMissing()).toEqual([]);
    expect(c.submitPrediction()).toBe(true);
    expect(c.stage!.id).toBe('experiment-A');
    c.placeMarker(60);
    expect(c.run!.prediction.m).toBe(130);
    expect(c.run!.prediction.firstM).toBe(90);
    expect(c.run!.prediction.moves).toBe(3);
  });

  it('끝까지 하면 완료 기록이 남고 CSV로 나간다', () => {
    const store = memoryStorage();
    const c = new MissionController(fakeHost(), store, memoryStorage());
    c.enter('coord-01');
    c.debugJump('record', 130);
    expect(c.stage!.id).toBe('record');
    const r = c.run!;
    expect(r.status).toBe('completed');
    expect(r.result!.verdict).toBe('mismatch');
    expect(r.tasks!['reflect-A']).toMatchObject({ done: true, ok: true });
    expect(r.conclusion.attempts[0].evidence).toBe('starA');
    expect(r.experiment.steps['find-equator'].ok).toBe(true);
    expect(r.experiment.steps['zenith-probe'].answers).toEqual([38]);
    expect(r.experiment.steps['dec-arc'].ok).toBe(true);
    expect(r.transfer.verdict).toBe('match');
    expect(r.conclusion.attempts[0].correct).toBe(true);
    const saved = new RunStore(store).get(r.runId)!;
    expect(saved.status).toBe('completed');
    const csv = runsToCsv(mission, c.learnerRuns());
    expect(csv.startsWith('﻿학생,')).toBe(true);
    expect(csv.split('\r\n').filter(Boolean)).toHaveLength(2);
    expect(csv).toContain('북쪽');
    expect(csv).toContain('적위의 부호(+)를 보고 정했어요');
    expect(csv).toContain('고쳐 쓰기_첫 답');
    expect(csv).toContain('[천구 적도] 기준이고');
    expect(csv).toContain('결론_첫 근거');
    expect(csv).toContain('별 A는 적위가 +16.5°(양수)인데');
    expect(csv).not.toContain('예전 판');
    // 학생이 쓴 글이 =로 시작해도 수식으로 실행되지 않는다
    const evil = { ...r, learner: '=1+1', reflection: { ...r.reflection, text: '=cmd|"/c calc"!A1' } };
    const csv2 = runsToCsv(mission, [evil]);
    expect(csv2).toContain('고친 생각(예전 판)');
    expect(csv2).toContain(`'=1+1,`);
    expect(csv2).toContain(`"'=cmd|""/c calc""!A1"`);
  });

  it('결론을 틀리면 한 번 더, 두 번째에는 끝난다', () => {
    const c = new MissionController(fakeHost(), memoryStorage(), memoryStorage());
    c.enter('coord-01');
    c.debugJump('conclude', 60);
    c.setConclusion({ option: 'yes' });
    expect(c.conclusionReady()).toBe(false);
    c.setConclusion({ evidence: 'hemisphere' });
    expect(c.run!.conclusion.text).toContain('천구 적도보다 북쪽');
    c.submitConclusion();
    expect(c.run!.conclusion.done).toBe(false);
    expect(c.run!.conclusion.option).toBeNull();
    expect(c.run!.conclusion.evidence).toBeNull();
    c.setConclusion({ option: 'unsure', evidence: 'starA' });
    c.submitConclusion();
    expect(c.run!.conclusion.done).toBe(true);
    expect(c.run!.conclusion.attempts.map((a) => a.correct)).toEqual([false, false]);
  });

  it('결론: 답은 맞고 근거만 틀리면 답은 두고 근거만 다시 고른다', () => {
    const c = new MissionController(fakeHost(), memoryStorage(), memoryStorage());
    c.enter('coord-01');
    c.debugJump('conclude', 60);
    c.setConclusion({ option: 'no', evidence: 'starB' });
    c.submitConclusion();
    expect(c.run!.conclusion.option).toBe('no');
    expect(c.run!.conclusion.evidence).toBeNull();
    c.setConclusion({ evidence: 'starA' });
    c.submitConclusion();
    expect(c.run!.conclusion.done).toBe(true);
    expect(c.run!.conclusion.attempts.map((a) => a.correct)).toEqual([false, true]);
  });

  it('문항: 다 골라야 내고, 틀리면 한 번 더, 첫 답으로 유형을 정한다', () => {
    const c = new MissionController(fakeHost(), memoryStorage(), memoryStorage());
    c.enter('coord-01');
    c.debugJump('reflect-A', 130);
    expect(c.stage!.id).toBe('reflect-A');
    expect(c.taskMissing()).toEqual(['빈칸을 모두 골라 주세요.']);
    expect(c.submitTask()).toBeNull();
    for (const [id, v] of Object.entries({ eq: 'equator', pv: 'pv', zen: 'lat', side: 'north' })) c.setTaskDraft({ blank: [id, v] });
    const g = c.submitTask()!;
    expect(g.ok).toBe(false);
    expect(g.wrongBlanks).toEqual(['side']);
    const rec = c.taskRecord()!;
    expect(rec.done).toBe(false);
    expect(rec.code).toBe('M1');
    c.next();
    expect(c.stage!.id).toBe('reflect-A');
    c.setTaskDraft({ blank: ['side', 'south'] });
    expect(c.submitTask()!.ok).toBe(true);
    expect(rec.done).toBe(true);
    expect(rec.tries.map((t) => t.ok)).toEqual([false, true]);
    expect(rec.code).toBe('M1');
    c.setTaskDraft({ blank: ['side', 'north'] });
    expect(rec.draft.blanks.side).toBe('south');
    c.next();
    expect(c.stage!.id).toBe('transfer-B');
  });

  it('제출 전에 나가면 횟수가 남고, 같은 이름으로 이어서 할 수 있다', () => {
    const store = memoryStorage();
    const host = fakeHost();
    const c = new MissionController(host, store, memoryStorage());
    c.enter('coord-01');
    c.begin('김별');
    c.placeMarker(40);
    c.exit();
    c.enter('coord-01');
    expect(c.stage!.id).toBe('intro');
    expect(c.inProgressFor('다른 학생')).toBeNull();
    const prev = c.inProgressFor(' 김별 ')!;
    expect(prev.prediction.exitsBefore).toBe(1);
    c.resume(prev.runId);
    expect(c.stage!.id).toBe('predict-A');
    expect(c.run!.prediction.m).toBe(40);
    expect(c.run!.prediction.resumesBefore).toBe(1);
  });

  it('예측을 낸 뒤 나갔다가 이어서 하면 그 단계(실험)로 돌아간다', () => {
    const store = memoryStorage();
    const c = new MissionController(fakeHost(), store, memoryStorage());
    c.enter('coord-01');
    c.debugJump('experiment-A', 130);
    c.exit();
    c.enter('coord-01');
    const prev = c.inProgressFor('개발 시연')!;
    expect(prev.stageId).toBe('experiment-A');
    c.resume(prev.runId);
    expect(c.stage!.id).toBe('experiment-A');
    expect(c.run!.stageId).toBe('experiment-A');
    expect(c.run!.prediction.exitsBefore).toBe(0);
    expect(c.run!.prediction.resumesBefore).toBe(0);
  });

  it('같은 탭 새로 고침: 세션에 남은 시작 전 상태와 기록을 이어 쓴다', () => {
    const store = memoryStorage();
    const session = memoryStorage();
    const s1 = createState();
    s1.phenomenon = 'sun';
    const c1 = new MissionController(fakeHost(s1), store, session);
    c1.enter('coord-01');
    c1.begin('이은하');
    c1.placeMarker(100);
    expect(session.getItem(SESSION_KEY)).not.toBeNull();
    // 새로 고침: 상태는 자유 탐구로 새로 만들어진다
    const s2 = createState();
    const c2 = new MissionController(fakeHost(s2), store, session);
    c2.enter('coord-01');
    expect(c2.stage!.id).toBe('predict-A');
    expect(c2.run!.prediction.m).toBe(100);
    c2.exit();
    expect(s2.phenomenon).toBe('sun');
    expect(session.getItem(SESSION_KEY)).toBeNull();
  });

  it('applyConditions는 반복해도 같다', () => {
    const s = createState();
    applyConditions(s, mission, cond);
    const a = subset(s);
    applyConditions(s, mission, cond);
    expect(subset(s)).toEqual(a);
    const snap = captureSnapshot(s, null, { panelOpen: true, settingsOpen: false });
    expect(snap.clock.locked).toBe(true);
  });
});

describe('기록 파일', () => {
  it('CSV: 수식으로 읽힐 글은 글자로 막고, 숫자는 그대로 둔다', () => {
    expect(csvSafe('=HYPERLINK("x")')).toBe(`'=HYPERLINK("x")`);
    expect(csvSafe('+적위는 위쪽')).toBe(`'+적위는 위쪽`);
    expect(csvSafe('-아니다')).toBe(`'-아니다`);
    expect(csvSafe('@SUM(A1)')).toBe(`'@SUM(A1)`);
    expect(csvSafe('-0.5')).toBe('-0.5');
    expect(csvSafe('+16.5')).toBe('+16.5');
    expect(csvSafe('적위의 +는 천구 적도 기준')).toBe('적위의 +는 천구 적도 기준');
  });

  it('깨진 기록은 덮어쓰기 전에 원문을 따로 남긴다', () => {
    const m = new Map<string, string>();
    const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
    const broken = '[{"format":"bhnb-mission-run", 잘림';
    m.set('bhnb.mission.runs.v1', broken);
    const runs = new RunStore(store);
    expect(runs.all()).toEqual([]);
    const backups = [...m.keys()].filter((k) => k.startsWith('bhnb.mission.runs.v1.corrupt-'));
    expect(backups).toHaveLength(1);
    expect(m.get(backups[0])).toBe(broken);
    expect(m.has('bhnb.mission.runs.v1')).toBe(false);
  });

  it('파일 이름', () => {
    const name = exportFileName('coord-01', ' 홍 길동 ', 'json', new Date(2027, 0, 15, 21, 35));
    expect(name).toBe('별헤는밤_coord-01_홍_길동_20270115-2135.json');
  });

  it('저장소는 다른 기록을 덮지 않는다', () => {
    const store = memoryStorage();
    const a = new RunStore(store);
    const b = new RunStore(store);
    const c = new MissionController(fakeHost(), store, memoryStorage());
    c.enter('coord-01');
    c.begin('하나');
    const r1 = structuredClone(c.run!);
    c.exit();
    c.enter('coord-01');
    c.begin('둘');
    const r2 = structuredClone(c.run!);
    r1.learner = '하나(수정)';
    a.put(r1);
    expect(b.all().map((r) => r.learner).sort()).toEqual(['둘', '하나(수정)'].sort());
    expect(b.get(r2.runId)!.learner).toBe('둘');
  });

  it('미션 JSON 형식', () => {
    const m: Mission = mission;
    expect(m.stages.map((s) => s.kind)).toEqual(['intro', 'predict', 'experiment', 'verify', 'task', 'transfer', 'conclude', 'record']);
    expect(meridianPoint(90)[2]).toBeCloseTo(1);
  });
});
