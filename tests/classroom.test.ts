// 수업 모드 시험: 주고받는 약속, 활동 목록, 학생 쪽 연결(끊김·재접속·지우기)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACTIVITY_GROUPS, HOME, activityLabel, allowedScreen, isActivity, screenLabel } from '../src/classroom/activities';
import { ClassClient, SESSION_KEY, type ClassConfig } from '../src/classroom/client';
import {
  BEAT_MS, NAME_MAX, cleanGroup, cleanLab, cleanName, cleanRun, cleanScreen, learnerLabel, parseRoster, presence, readImport, splitLearner,
  type BeatRequest, type ClassInfo, type JoinRequest,
} from '../src/classroom/protocol';
import { LabStore, type LabDraft } from '../src/education/lab-report';
import { MISSIONS } from '../src/education/missions';
import { RunStore, memoryStorage, runsFile } from '../src/education/record';
import { GUIDES } from '../src/ui/guide';
import { PHENOMENA } from '../src/ui/presets';
import { sampleRun } from './class-fixture';

describe('활동 목록', () => {
  const items = ACTIVITY_GROUPS.flatMap((g) => g.items);
  it('천문 현상과 미션이 빠짐없이, 화면과 같은 이름으로 있다', () => {
    for (const p of PHENOMENA) expect(items.find((a) => a.id === p.id)?.label, p.id).toBe(p.tab);
    for (const m of MISSIONS) expect(isActivity(`mission/${m.id}`), m.id).toBe(true);
    expect(new Set(items.map((a) => a.id)).size).toBe(items.length);
  });

  it('잠그면 그 활동과 그 안의 탭만 허락한다', () => {
    expect(allowedScreen(null, true, 'C/stack')).toBe(true);
    expect(allowedScreen('B/bench', false, 'C/stack')).toBe(true);
    expect(allowedScreen('B/bench', true, 'B/bench')).toBe(true);
    expect(allowedScreen('B/bench', true, 'B/eyepiece')).toBe(false);
    expect(allowedScreen('B', true, 'B/eyepiece')).toBe(true);
    expect(allowedScreen('B', true, 'D/duration')).toBe(false);
    expect(allowedScreen('A', true, 'equatorial')).toBe(true);
    expect(allowedScreen('A', true, 'mission/coord-01')).toBe(false);
    expect(allowedScreen('A', true, 'B')).toBe(false);
    expect(allowedScreen('mission/coord-01', true, 'equatorial')).toBe(false);
    for (const a of ['A', 'B/bench', 'mission/coord-01']) expect(allowedScreen(a, true, HOME), a).toBe(false);
    expect(allowedScreen('A', false, HOME)).toBe(true);
  });

  it('모든 활동에 질문과 할 일 세 가지가 있다', () => {
    const screens = items.map((a) => a.id).filter((id) => !/^([A-D]|mission\/.+)$/.test(id));
    expect(Object.keys(GUIDES).sort()).toEqual(screens.sort());
    for (const [id, g] of Object.entries(GUIDES)) {
      expect(g.ask, id).toMatch(/\?$/);
      for (const s of g.steps) expect(s, id).toMatch(/요$/);
    }
  });

  it('이름', () => {
    expect(screenLabel('B/eyepiece')).toBe('망원경 › 접안 시야');
    expect(screenLabel('없는/화면')).toBe('');
    expect(screenLabel(HOME)).toBe('활동 고르는 중');
    expect(activityLabel(null)).toBe('자유롭게 둘러보기');
  });
});

describe('들어온 값 다듬기', () => {
  it('이름과 조', () => {
    expect(cleanName('  별​하나\n ')).toBe('별하나');
    expect(cleanName('가'.repeat(40))).toHaveLength(NAME_MAX);
    expect(cleanName({})).toBe('');
    expect([cleanGroup(3), cleanGroup('3'), cleanGroup(''), cleanGroup(0), cleanGroup(21), cleanGroup(1.5)]).toEqual([3, 3, null, null, null, null]);
    expect(splitLearner(learnerLabel(13, '김은하'))).toEqual({ group: 13, name: '김은하' });
    expect(splitLearner('99조 사람')).toEqual({ group: null, name: '99조 사람' });
  });

  it('명단 붙여넣기: 여러 모양, 빈 줄, 겹친 이름', () => {
    expect(parseRoster('3조 별하나\r\n3, 김은하\n4\t이오로라\n\n박은별\n3조 별하나\n12조하늘')).toEqual([
      { group: 3, name: '별하나' }, { group: 3, name: '김은하' }, { group: 4, name: '이오로라' }, { group: null, name: '박은별' }, { group: 12, name: '하늘' },
    ]);
  });

  it('미션 기록은 그대로 지나가고, 모르는 칸과 너무 긴 글은 잘린다', () => {
    const run = sampleRun('3조 별하나');
    const plain = JSON.parse(JSON.stringify(run)) as unknown;
    expect(cleanRun(plain)).toEqual(plain);
    // 문항 답과 결론 근거(고른 것)도 그대로 지나간다
    expect(run.tasks!['reflect-A'].tries).toHaveLength(1);
    expect(run.conclusion.attempts[0].evidence).toBe('starA');
    const odd = cleanRun({ ...run, tasks: { 'reflect-A': { ...run.tasks!['reflect-A'], draft: { blanks: { eq: '<b>', pv: 'pv' }, point: [1, 'x'] } }, '../x': {} } })!;
    expect(Object.keys(odd.tasks!)).toEqual(['reflect-A']);
    expect(odd.tasks!['reflect-A'].draft).toEqual({ choice: null, blanks: { pv: 'pv' }, point: null, basis: null });
    const bad = cleanRun({ ...run, extra: 1, prediction: { ...run.prediction, text: 'ㄱ'.repeat(9999), m: 'x' } }, '1조 다른이')!;
    expect(bad).not.toHaveProperty('extra');
    expect(bad.learner).toBe('1조 다른이');
    expect(bad.prediction.text).toHaveLength(500);
    expect(bad.prediction.m).toBeNull();
    for (const x of [null, [], 'x', {}, { ...run, runId: '../x' }, { ...run, status: '?' }, { ...run, updatedAt: '어제' }]) expect(cleanRun(x)).toBeNull();
    expect(cleanLab({ format: 'bhnb-lab-record' })).toBeNull();
    expect(cleanScreen('<img>')).toBe('');
  });

  it('학생이 낸 파일 세 가지를 읽는다', () => {
    const run = sampleRun('3조 별하나');
    expect(readImport(JSON.stringify(runsFile('coord-01', '3조 별하나', [run])))).toMatchObject([{ group: 3, name: '별하나', runs: [{ runId: run.runId }] }]);
    expect(readImport('﻿' + JSON.stringify({ format: 'bhnb-class-student', group: 5, name: '김은하', runs: [run], labs: [] }))[0].runs[0].learner).toBe('5조 김은하');
    const whole = { format: 'bhnb-class', students: [{ group: 1, name: '가', runs: [run] }, { group: 1, name: '', runs: [run] }, { group: 2, name: '나' }] };
    expect(readImport(JSON.stringify(whole))).toHaveLength(1);
    expect([readImport('엑셀'), readImport('{}'), readImport('[]')]).toEqual([[], [], []]);
  });

  it('접속 상태: 다른 창을 보는 학생은 더 오래 기다린다', () => {
    const s = { source: 'live' as const, left: false, hidden: false, lastSeen: 0 };
    const gone = { ...s, hidden: true };
    expect([presence(s, 14_000), presence(s, 16_000), presence(gone, 100_000), presence(gone, 131_000)]).toEqual(['on', 'lost', 'away', 'lost']);
    expect(presence({ ...s, left: true }, 0)).toBe('left');
  });
});

// ---------- 학생 쪽 연결 ----------

const CLS: ClassInfo = { classId: 'c', title: '모의 수업', startedAt: '', activity: null, locked: false, paused: false, openRev: 0 };
const DRAFT: LabDraft = {
  recordId: 'l1', lab: 'orion', title: '오리온자리의 깊이', status: 'completed', stage: '예측함', prediction: '가장 먼 별: 리겔', reason: '', actual: '', match: null, revision: '',
};

function setup(config: ClassConfig = { mode: 'server' }) {
  const local = memoryStorage();
  const session = memoryStorage();
  const runs = new RunStore(local);
  const labs = new LabStore(local);
  const server = { up: true, reject: '', tokens: 0, cls: { ...CLS }, helpCleared: 0, joins: [] as JoinRequest[], beats: [] as BeatRequest[] };
  const make = () => new ClassClient({
    config, session, runs, labs, screen: () => 'equatorial', now: () => Date.now(),
    device: () => ({ app: 't', browser: 't', width: 1, height: 1, webgl: true, storage: true }),
    fetch: async (url, init) => {
      if (!server.up) throw new TypeError('Failed to fetch');
      if (server.reject) return Response.json({ error: server.reject }, { status: 401 });
      const body = JSON.parse(String(init.body));
      if (url.endsWith('join')) {
        server.joins.push(body);
        return Response.json({ token: body.token ?? `t${++server.tokens}`, cls: server.cls });
      }
      server.beats.push(body);
      return Response.json({ cls: server.cls, helpCleared: server.helpCleared });
    },
  });
  return { local, session, runs, labs, server, make, client: make() };
}
const sentRuns = (beats: BeatRequest[]) => beats.flatMap((b) => b.runs.map((r) => r.runId));

describe('학생 쪽 연결', () => {
  beforeEach(() => void vi.useFakeTimers({ now: Date.UTC(2027, 0, 15, 1, 0, 0) }));
  afterEach(() => void vi.useRealTimers());
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  it('들어가면 소식을 보내고, 기록은 바뀐 것만 한 번씩 보낸다', async () => {
    const { client, runs, server } = setup();
    expect(await client.join(3, ' 별하나 ')).toBeNull();
    expect(client.learner).toBe('3조 별하나');
    runs.put(sampleRun('3조 별하나'));
    runs.put(sampleRun('4조 남의기록'));
    expect(client.unsent()).toBe(1);
    await pass(BEAT_MS * 4);
    expect(sentRuns(server.beats)).toHaveLength(1);
    expect(client.unsent()).toBe(0);
    client.putLab(DRAFT);
    client.putLab(DRAFT);
    await pass(BEAT_MS * 2);
    expect(server.beats.flatMap((b) => b.labs)).toHaveLength(1);
  });

  it('지난 수업(12시간보다 전)의 기록은 보내지 않는다', async () => {
    const { client, runs, server } = setup();
    runs.put(sampleRun('3조 별하나', 'record', 130, { updatedAt: '2027-01-14T01:00:00.000Z' }));
    await client.join(3, '별하나');
    await pass(BEAT_MS * 2);
    expect(sentRuns(server.beats)).toHaveLength(0);
  });

  it('끊기면 기록이 쌓이고, 다시 이어지면 저절로 간다', async () => {
    const { client, runs, server } = setup();
    await client.join(3, '별하나');
    await pass(BEAT_MS);
    server.up = false;
    await pass(BEAT_MS * 4);
    expect(client.online).toBe(false);
    expect(client.joined).toBe(true);
    runs.put(sampleRun('3조 별하나'));
    expect(client.unsent()).toBe(1);
    server.up = true;
    await pass(10_000);
    expect(client.online).toBe(true);
    expect(client.unsent()).toBe(0);
  });

  it('선생님 컴퓨터가 꺼지면 멈춤 화면이 20초 뒤에 걷힌다', async () => {
    const { client, server } = setup();
    server.cls = { ...CLS, paused: true };
    await client.join(3, '별하나');
    expect(client.paused).toBe(true);
    server.up = false;
    await pass(12_000);
    expect(client.paused).toBe(true);
    await pass(20_000);
    expect(client.paused).toBe(false);
  });

  it('도움 요청은 선생님이 확인하면 풀리고, 그 뒤에 다시 누른 것은 남는다', async () => {
    const { client, server } = setup();
    await client.join(3, '별하나');
    client.toggleHelp();
    await pass(100);
    expect(server.beats.at(-1)!.help).toEqual({ on: true, seq: 1 });
    server.helpCleared = 1;
    await pass(BEAT_MS);
    expect(client.help.on).toBe(false);
    client.toggleHelp();
    await pass(BEAT_MS);
    expect(client.help.on).toBe(true);
  });

  it('새로 고침한 탭은 같은 표로 이어서 들어가고, 새 수업이면 이름을 남긴 채 다시 들어오게 한다', async () => {
    const { client, make, server } = setup();
    await client.join(3, '별하나');
    const again = make();
    expect(again.canResume).toBe(true);
    await again.join(again.group, again.name);
    expect(server.joins[1].token).toBe('t1');
    server.reject = 'unknown-student';
    await pass(BEAT_MS * 2);
    expect([again.joined, again.name, again.canResume]).toEqual([false, '별하나', false]);
  });

  it('나갈 때 지우기를 고르면 내 기록과 이름만 사라진다', async () => {
    const { client, runs, local, session, server } = setup();
    await client.join(3, '별하나');
    runs.put(sampleRun('3조 별하나'));
    runs.put(sampleRun('4조 김은하'));
    client.putLab(DRAFT);
    await client.leave(true);
    expect(server.beats.at(-1)).toMatchObject({ bye: true });
    expect(sentRuns(server.beats)).toHaveLength(1);
    expect(runs.all().map((r) => r.learner)).toEqual(['4조 김은하']);
    expect(session.getItem(SESSION_KEY)).toBeNull();
    expect(JSON.stringify([local.getItem('bhnb.class.labs.v1'), client.name])).not.toContain('별하나');
  });

  it('보내지 못한 채 나가면 지우지 않는다', async () => {
    const { client, runs, server } = setup();
    await client.join(3, '별하나');
    runs.put(sampleRun('3조 별하나'));
    server.up = false;
    await client.leave(true);
    expect(runs.all()).toHaveLength(1);
  });

  it('웹에서 스스로 등록하면 활동도 잠금도 없고, 새로 고쳐도 이어진다', async () => {
    const { client, make, server, runs } = setup({ mode: 'web', required: false });
    expect(client.canResume).toBe(false);
    expect(await client.join(5, '  ')).toBe('bad-name');
    expect(await client.join(5, '한별')).toBeNull();
    expect(client.cls).toMatchObject({ activity: null, locked: false, openRev: 0 });
    expect(client.recordCount()).toBe(0);
    client.putLab(DRAFT);
    runs.put(sampleRun('5조 한별'));
    expect(client.recordCount()).toBe(2);
    expect(client.farewell()).toBeNull();
    const again = make();
    expect(again.canResume).toBe(true);
    await again.join(again.group, again.name);
    expect([again.learner, again.recordCount()]).toEqual(['5조 한별', 2]);
    await pass(BEAT_MS * 3);
    expect(server.joins.length + server.beats.length).toBe(0);
    await again.leave(true);
    expect([again.recordCount(), runs.all().length, make().canResume]).toEqual([0, 0, false]);
  });

  it('파일로 연 수업은 네트워크를 쓰지 않고, 낼 파일에 내 기록만 담는다', async () => {
    const { client, runs, server } = setup({ mode: 'file', title: '모의 수업', activity: 'mission/coord-01', locked: true });
    await client.join(7, '박파일');
    expect(client.cls).toMatchObject({ activity: 'mission/coord-01', locked: true, openRev: 1 });
    runs.put(sampleRun('7조 박파일'));
    runs.put(sampleRun('7조 남의기록'));
    client.toggleHelp();
    await pass(BEAT_MS * 3);
    expect(server.joins.length + server.beats.length).toBe(0);
    const back = readImport(JSON.stringify(client.studentFile()));
    expect(back).toMatchObject([{ group: 7, name: '박파일' }]);
    expect(back[0].runs).toHaveLength(1);
  });
});
