// 모든 미션에 공통인 규칙(형식, 글을 쓰는 칸 없음, 정답 누출, 끝까지 하기)과
// 새 미션(coord-02, coord-03, diurnal-01)이 기대는 천문 사실을 엔진으로 확인한다.
import { describe, expect, it } from 'vitest';
import { altAzToHorVec, dot } from '../src/engine/coords';
import type { HostUi } from '../src/education/app-snapshot';
import { fillTemplate, fmtClock, gradeTask, taskCode, taskRetryText, templateContext } from '../src/education/evaluator';
import { missionTarget, resolveCondition, separationDeg, shiftCondition } from '../src/education/geometry';
import { MissionController, type MissionHost } from '../src/education/mission-controller';
import type { Choice, Mission, Stage, StageView, TaskStage } from '../src/education/mission-types';
import { MISSIONS, findMission } from '../src/education/missions';
import { memoryStorage, runsToCsv } from '../src/education/record';
import { createState } from '../src/state';

function controller(id: string): MissionController {
  const state = createState();
  let ui: HostUi = { panelOpen: true, settingsOpen: false };
  const host: MissionHost = {
    state, setModule: (m) => void (state.module = m), moduleTab: () => null, getUi: () => ui, setUi: (v) => void (ui = v), sessionId: 's-test', appVersion: 'test',
  };
  const c = new MissionController(host, memoryStorage(), memoryStorage());
  expect(c.enter(id)).toBe(true);
  return c;
}

/** 학생에게 보이는 글 (기계용 값 제외) */
function texts(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => texts(x, out));
  else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      if (['id', 'kind', 'target', 'view', 'revealView', 'viewAfter', 'diagnosis', 'correct', 'optionalFor', 'input', 'codes', 'reveals', 'readouts', 'step'].includes(k)) continue;
      texts(x, out);
    }
  }
  return out;
}
/** 답을 내기 전에 보이는 문항 글 */
const beforeTexts = (s: TaskStage) => texts({ title: s.title, prompt: s.prompt, facts: s.facts, hint: s.hint, answer: s.answer, basis: s.basis, confidence: s.confidence, time: s.time });
const viewTexts = (v: StageView | undefined) => (v?.circles ?? []).map((c) => c.label);
const ids = (list: Choice[]) => list.map((o) => o.id);

describe.each(MISSIONS.map((m) => [m.id, m] as const))('미션 %s', (id, mission: Mission) => {
  const stages = mission.stages;

  it('형식: 단계 id가 겹치지 않고, 정답·유형·안내가 있는 선택지를 가리킨다', () => {
    expect(new Set(stages.map((s) => s.id)).size).toBe(stages.length);
    expect(stages[0].kind).toBe('intro');
    expect(stages[stages.length - 1].kind).toBe('record');
    const keys = Object.keys(mission.targets);
    expect(Object.keys(mission.leakWords).sort()).toEqual([...keys].sort());
    for (const s of stages) {
      for (const v of [s.view, 'viewAfter' in s ? s.viewAfter : undefined]) {
        if (!v) continue;
        for (const k of [...v.targets, ...v.revealNames, ...(v.marks ?? []), ...(v.paths ?? []), ...(v.select ? [v.select] : [])]) expect(keys, `${s.id}: ${k}`).toContain(k);
      }
      if (s.kind === 'task') {
        const a = s.answer;
        const valid = new Set<string>(['ok', 'miss']);
        if (a.kind === 'choice') {
          expect(ids(a.options)).toContain(a.correct);
          ids(a.options).forEach((o) => valid.add(o));
          for (const k of Object.keys(s.feedback.wrong ?? {})) expect(ids(a.options), `${s.id} wrong ${k}`).toContain(k);
        } else if (a.kind === 'blanks') {
          const inSentence = [...a.sentence.matchAll(/\[\[(\w+)\]\]/g)].map((m) => m[1]);
          expect(inSentence.sort()).toEqual(Object.keys(a.blanks).sort());
          for (const [b, blank] of Object.entries(a.blanks)) {
            expect(ids(blank.options)).toContain(blank.correct);
            for (const o of blank.options) if (o.id !== blank.correct) valid.add(`${b}:${o.id}`);
          }
          for (const k of Object.keys(s.feedback.wrong ?? {})) expect(valid, `${s.id} wrong ${k}`).toContain(k);
        } else {
          expect(keys).toContain(a.target);
          expect(s.feedback.wrong).toBeUndefined();
        }
        for (const b of s.basis?.options ?? []) valid.add(`ok:${b.id}`).add(`miss:${b.id}`);
        for (const k of Object.keys(s.codes ?? {})) expect(valid, `${s.id} code ${k}`).toContain(k);
        for (const k of s.reveals ?? []) expect(keys).toContain(k);
        expect(s.maxTries).toBeGreaterThanOrEqual(1);
        if (s.prediction) expect(s.maxTries).toBe(1);
        if (s.time) {
          expect(s.time.start).toBeGreaterThanOrEqual(s.time.from);
          expect(s.time.to).toBeGreaterThan(s.time.from);
        }
      }
      if (s.kind === 'conclude') {
        expect(ids(s.options)).toContain(s.correct);
        for (const e of s.evidence.correct) expect(ids(s.evidence.options)).toContain(e);
        for (const k of Object.keys(s.feedback.evidence)) expect(ids(s.evidence.options)).toContain(k);
        for (const k of Object.keys(s.feedback.retry)) expect(ids(s.options)).toContain(k);
      }
    }
  });

  it('유형 열쇠마다, 그렇게 첫 답을 내면 그 유형이 기록된다', () => {
    const cond = resolveCondition(mission);
    for (const s of stages) {
      if (s.kind !== 'task' || !s.codes) continue;
      const a = s.answer;
      for (const [key, code] of Object.entries(s.codes)) {
        const [head, rest] = key.includes(':') ? (key.split(':') as [string, string]) : [null, key];
        const draft = { choice: null as string | null, blanks: {} as Record<string, string>, point: null as [number, number] | null };
        let basis: string | null = null;
        if (a.kind === 'choice') {
          const wrong = a.options.find((o) => o.id !== a.correct)!.id;
          if (head === 'ok' || head === 'miss') {
            if (s.basis?.options.some((o) => o.id === rest)) basis = rest;
            draft.choice = basis ? (head === 'ok' ? a.correct : wrong) : rest;
          } else draft.choice = key;
        } else if (a.kind === 'blanks') {
          for (const [b, blank] of Object.entries(a.blanks)) draft.blanks[b] = b === head ? rest : blank.correct;
        } else continue;
        const g = gradeTask(mission, cond, s, draft)!;
        expect(g, `${s.id} ${key}`).not.toBeNull();
        expect(taskCode(s, g, basis), `${s.id} ${key}`).toBe(code);
      }
    }
  });

  it('학생이 글을 쓰는 칸이 없다', () => {
    const json = JSON.stringify(mission);
    expect(json).not.toMatch(/"(placeholder|minChars|starters)"/);
    for (const s of stages) {
      expect(['reflect'], s.id).not.toContain(s.kind as string);
      if (s.kind === 'predict') expect((s as unknown as Record<string, unknown>).explain).toBeUndefined();
    }
  });

  it('단계마다 그때 공개된 것만으로 글이 채워지고, 공개 전 별의 정답 낱말이 없다', () => {
    for (const st of stages) {
      const c = controller(id);
      // 시작 화면은 이름을 쓰기 전 화면이다 (begin하면 다음 단계로 간다)
      if (st.kind !== 'intro') c.debugJump(st.id);
      expect(c.stage!.id).toBe(st.id);
      const ctx = c.context();
      const shown = st.kind === 'task' ? [...beforeTexts(st), ...viewTexts(st.view)] : st.kind === 'record' ? [] : texts(st);
      if (st.kind === 'intro' || st.kind === 'predict' || st.kind === 'task') {
        const revealed = c.revealed();
        for (const t of shown) {
          const filled = fillTemplate(t, ctx);
          for (const [k, words] of Object.entries(mission.leakWords)) {
            if (revealed[k] || mission.targets[k].open) continue;
            for (const w of words) expect(filled, `${st.id}: ${filled}`).not.toContain(w);
          }
        }
      }
      if (st.kind === 'task') {
        c.answerCorrectly(st);
        expect(c.taskMissing(), st.id).toEqual([]);
        expect(c.submitTask()!.ok, st.id).toBe(true);
        const after = c.context();
        for (const t of [...texts({ feedback: st.feedback, explain: st.explain, keyIdea: st.keyIdea }), ...viewTexts(st.viewAfter)]) expect(() => fillTemplate(t, after), `${st.id}: ${t}`).not.toThrow();
      }
    }
  });

  it('끝까지 하면 완료되고, 모든 글이 채워지고, CSV로 나간다', () => {
    const c = controller(id);
    c.debugJump('record');
    const r = c.run!;
    expect(r.status).toBe('completed');
    for (const s of stages) if (s.kind === 'task') expect(r.tasks![s.id], s.id).toMatchObject({ done: true, ok: true });
    const ctx = c.context();
    for (const t of [...stages.flatMap((s) => texts(s)), ...stages.flatMap((s) => [...viewTexts(s.view), ...viewTexts('viewAfter' in s ? s.viewAfter : undefined)])]) {
      expect(() => fillTemplate(t, ctx), t).not.toThrow();
    }
    const csv = runsToCsv(mission, c.learnerRuns());
    expect(csv.split('\r\n').filter(Boolean)).toHaveLength(2);
    expect(csv).not.toMatch(/\{[\w.]+\}/);
  });

  it('미션 글에 쓰지 않기로 한 낱말이 없다', () => {
    for (const t of stages.flatMap((s) => texts(s))) for (const w of mission.forbiddenWords) expect(t, t).not.toContain(w);
  });

  it('처음 볼 때 미션 별이 천구 앞쪽에 있다', () => {
    const cond = resolveCondition(mission);
    for (const s of stages) {
      if (!s.view.resetView) continue;
      const [az, alt] = s.view.look ?? mission.conditions.sphereView;
      const eye = altAzToHorVec(az, alt);
      const shown = new Set([...s.view.targets, ...(s.view.marks ?? [])]);
      if (s.kind === 'task' && s.answer.kind === 'place') shown.add(s.answer.target);
      for (const k of shown) expect(dot(missionTarget(mission, cond, k).hor, eye), `${s.id}: ${k}`).toBeGreaterThan(0.1);
    }
  });
});

// ---------- 새 미션이 기대는 사실 ----------

const dayScan = (mission: Mission, key: string, to = 1440) => {
  const cond = resolveCondition(mission);
  return Array.from({ length: to / 10 + 1 }, (_, i) => missionTarget(mission, shiftCondition(mission, cond, i * 10), key));
};

describe('coord-02 좌표로 별 놓기', () => {
  const m = findMission('coord-02')!;
  const cond = resolveCondition(m);
  const place = (id: string) => m.stages.find((s) => s.id === id) as TaskStage;

  it('가상 별 P는 방위각 135°·고도 40°, R은 적경 9h·적위 +30°', () => {
    const p = missionTarget(m, cond, 'P');
    expect(p.azDeg).toBeCloseTo(135, 6);
    expect(p.altDeg).toBeCloseTo(40, 6);
    expect(p.hip).toBe(0);
    const r = missionTarget(m, cond, 'R');
    expect(r.raDeg).toBeCloseTo(135, 6);
    expect(r.decDeg).toBeCloseTo(30, 6);
    expect(r.altDeg).toBeGreaterThan(20);
  });

  it('놓기 채점: 6° 안이면 맞음, 멀면 어느 쪽으로 옮길지 알려 준다', () => {
    const st = place('place-P');
    const grade = (point: [number, number]) => gradeTask(m, cond, st, { choice: null, blanks: {}, point })!;
    expect(grade([137, 42]).ok).toBe(true);
    const far = grade([135, 15]);
    expect(far.ok).toBe(false);
    expect(far.place!.altMove).toBe('up');
    expect(taskRetryText(st, far)).toContain('더 높은 곳');
    const west = grade([200, 40]);
    expect(west.place!.azMove).toBe('less');
  });

  it('적위 원 +30°와 고도 원 30°는 서로 다른 원이다 (오답 안내의 근거)', () => {
    const r = missionTarget(m, cond, 'R');
    expect(Math.abs(r.altDeg - 30)).toBeGreaterThan(3);
  });
});

describe('coord-03 관측 기록 고치기', () => {
  const m = findMission('coord-03')!;
  const cond = resolveCondition(m);
  const ctx = templateContext(m, cond, {});
  const t = (k: string) => missionTarget(m, cond, k);

  it('베가는 지금 고도 0°(지평선)이고 적위는 0°가 아니며 동점·서점이 아닌 북서쪽에 있다', () => {
    expect(Math.abs(t('V').altDeg)).toBeLessThan(0.05);
    expect(fillTemplate('{V.alt}', ctx)).toBe('0.0°');
    expect(t('V').decDeg).toBeGreaterThan(35);
    expect(fillTemplate('{V.azKo}', ctx)).toBe('북서');
  });

  it('카펠라와 리겔은 적경이 거의 같고, 약 54° 떨어져 있다', () => {
    expect(Math.abs(t('C').raDeg - t('R').raDeg)).toBeLessThan(1);
    const sep = separationDeg(t('C').hor, t('R').hor);
    expect(sep).toBeGreaterThan(53);
    expect(sep).toBeLessThan(55.5);
    expect(t('C').decDeg - t('R').decDeg).toBeCloseTo(sep, 0);
    // 굵은 파란 선(적경 79°)이 두 별 가까이 있다
    for (const k of ['C', 'R']) expect(Math.abs(t(k).raDeg - 79)).toBeLessThan(1);
    // 두 별 모두 지평선 위
    for (const k of ['C', 'R']) expect(t(k).altDeg).toBeGreaterThan(20);
  });
});

describe('diurnal-01 지지 않는 별', () => {
  const m = findMission('diurnal-01')!;
  const cond = resolveCondition(m);
  const lat = m.conditions.location.lat;

  it('별 A(두베)는 하루 내내 지평선 위, 가장 낮을 때 약 9°', () => {
    const day = dayScan(m, 'A');
    const low = Math.min(...day.map((x) => x.altDeg));
    expect(low).toBeGreaterThan(5);
    expect(low).toBeLessThan(20);
    expect(day[0].name).toBe('두베');
    expect(day.every((x) => x.side === 'north')).toBe(true);
  });

  it('별 B(카펠라)는 하루 내내 북쪽 하늘이지만 잠깐 지평선 아래로 내려간다', () => {
    const day = dayScan(m, 'B');
    const below = day.filter((x) => x.altDeg < 0).length * 10;
    expect(below).toBeGreaterThan(60);
    expect(below).toBeLessThan(12 * 60);
    expect(Math.min(...day.map((x) => x.altDeg))).toBeGreaterThan(-15);
    expect(day.every((x) => x.side === 'north')).toBe(true);
  });

  it('지지 않는 별의 경계 원은 적위 90° − 위도이고, A는 안쪽 B는 바깥쪽', () => {
    const why = m.stages.find((s) => s.id === 'why') as TaskStage;
    expect(why.viewAfter!.circles![0].deg).toBeCloseTo(90 - lat, 1);
    expect(90 - missionTarget(m, cond, 'A').decDeg).toBeLessThan(lat);
    expect(90 - missionTarget(m, cond, 'B').decDeg).toBeGreaterThan(lat);
  });

  it('시각 막대 눈금 글은 실제 시각과 같다', () => {
    const watch = m.stages.find((s) => s.id === 'watch-A') as TaskStage;
    const tm = watch.time!;
    const at = (min: number) => fmtClock(shiftCondition(m, cond, min), cond);
    expect([at(tm.from), at((tm.from + tm.to) / 2), at(tm.to)]).toEqual(tm.scale);
  });

  it('시각을 움직이면 시계가 따라가고, 다음 단계에서는 미션 시각으로 돌아온다', () => {
    const c = controller('diurnal-01');
    c.debugJump('watch-A');
    c.setTaskTime(1193);
    expect(c.timeOffset()).toBe(1190);
    expect(c.readouts()[0].altDeg).toBeLessThan(10);
    c.answerCorrectly(c.stage as TaskStage);
    c.submitTask();
    c.next();
    expect(c.stage!.id).toBe('watch-B');
    expect(c.timeOffset()).toBe(0);
    expect(c.viewCondition()!.utcMs).toBe(cond.utcMs);
  });

  it('예측 문항은 한 번만 내고, 첫 답으로 유형을 정한다', () => {
    const c = controller('diurnal-01');
    c.debugJump('predict');
    c.setTaskDraft({ choice: 'both', basis: 'north' });
    const g = c.submitTask()!;
    expect(g.ok).toBe(false);
    expect(c.taskRecord()).toMatchObject({ done: true, ok: false, code: 'D1' });
    c.setTaskDraft({ choice: 'onlyB' });
    expect(c.taskRecord()!.draft.choice).toBe('both');
  });
});

describe('기록과 미션 목록', () => {
  it('활동 목록과 미션 등록표가 같은 미션을 가리킨다', async () => {
    const { ACTIVITY_GROUPS } = await import('../src/classroom/activities');
    const listed = ACTIVITY_GROUPS[0].items.map((a) => a.id);
    expect(listed).toEqual(MISSIONS.map((m) => `mission/${m.id}`));
  });

  it('결론이 없는 미션은 마지막 문항 뒤에 바로 완료된다', () => {
    const c = controller('coord-02');
    c.debugJump('summary');
    expect(c.isLastBeforeRecord()).toBe(true);
    c.answerCorrectly(c.stage as TaskStage);
    c.submitTask();
    c.finishTasks();
    expect(c.stage!.id).toBe('record');
    expect(c.run!.status).toBe('completed');
  });

  it('문항만 있는 미션의 CSV에 문항마다 첫 답·근거 열이 있다', () => {
    const m = findMission('diurnal-01')!;
    const c = controller('diurnal-01');
    c.debugJump('record');
    const csv = runsToCsv(m, c.learnerRuns());
    const head = csv.split('\r\n')[0];
    for (const col of ['예측_첫 답', '예측_근거', '예측_자신감', '별 A 관찰_첫 답', '까닭 찾기_첫 답', '결론_첫 근거']) expect(head).toContain(col);
    expect(head).not.toContain('실험1');
    expect(csv).toContain('별 A는 가장 낮을 때도 고도가 약 +9.3°였다.');
  });
});

/** 미션 글에서 쓰는 단계 종류 (형식 시험에서 쓰지 않는 종류가 생기면 알린다) */
const KINDS: Stage['kind'][] = ['intro', 'predict', 'experiment', 'verify', 'task', 'transfer', 'conclude', 'record'];
it('미션은 아는 단계 종류만 쓴다', () => {
  for (const m of MISSIONS) for (const s of m.stages) expect(KINDS).toContain(s.kind);
});
