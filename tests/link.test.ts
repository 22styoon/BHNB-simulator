// 인터넷 수업의 통신 시험: 실시간 연결, 막혔을 때 HTTP로 대신하기, 다시 잇기, 수업 코드로 들어오기
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClassClient, SESSION_KEY } from '../src/classroom/client';
import { openLink, type Socket } from '../src/classroom/link';
import { BEAT_MS, SLOW_BEAT_MS, cleanCode, cleanKey, readInvite, showCode, showKey, type ClassInfo } from '../src/classroom/protocol';
import { LabStore } from '../src/education/lab-report';
import { MissionController } from '../src/education/mission-controller';
import { RunStore, memoryStorage } from '../src/education/record';
import { createState } from '../src/state';
import { sampleRun } from './class-fixture';

describe('수업 코드', () => {
  it('띄어 쓰거나 전각으로 써도 받고, 여덟 자리가 아니면 빈 글', () => {
    expect([cleanCode('4827 1936'), cleanCode(' 4827-1936 '), cleanCode('４８２７１９３６')]).toEqual(['48271936', '48271936', '48271936']);
    expect([cleanCode('4827193'), cleanCode('482719366'), cleanCode('ABCD1234'), cleanCode(48271936), cleanCode(null)]).toEqual(['', '', '', '', '']);
    expect([showCode('48271936'), showKey('ABCDEFGHJKMN'), cleanKey('abcd-efgh jkmn')]).toEqual(['4827 1936', 'ABCD-EFGH-JKMN', 'ABCDEFGHJKMN']);
  });
  it('조교용 링크', () => {
    expect(readInvite('#c=48271936&k=ABCDEFGHJKMN')).toEqual({ code: '48271936', key: 'ABCDEFGHJKMN' });
    expect([readInvite(''), readInvite('#pin=123456'), readInvite('#c=12&k=A')]).toEqual([null, null, null]);
  });
});

const CLS: ClassInfo = { classId: 'c', title: '인터넷 수업', startedAt: '', activity: null, locked: false, paused: false, openRev: 0 };

/** 흉내 낸 수업 서버. ws를 끄면 실시간 연결만 막힌다 */
function world() {
  const w = {
    ws: true, http: true, mute: false, reject: '', epoch: 'e1', cls: { ...CLS }, helpBy: '',
    sockets: [] as (Socket & { sent: { n: number; path: string; key?: string; body: Record<string, unknown> }[]; url: string })[],
    posts: [] as { url: string; body: Record<string, unknown>; init: RequestInit }[],
    answer(path: string): { status: number; body: unknown } {
      if (w.reject) return { status: 401, body: { error: w.reject } };
      return { status: 200, body: path === 'join' ? { token: 't1', cls: w.cls, epoch: w.epoch } : { cls: w.cls, helpCleared: 0, helpBy: w.helpBy, epoch: w.epoch } };
    },
    push: () => w.sockets.at(-1)!.onmessage?.({ data: '{"push":1}' } as never),
    deps: {
      now: () => Date.now(),
      fetch: async (url: string, init: RequestInit) => {
        if (!w.http) throw new TypeError('Failed to fetch');
        w.posts.push({ url, init, body: JSON.parse(String(init.body)) });
        const a = w.answer(url.split('/').slice(5).join('/'));
        return Response.json(a.body, { status: a.status });
      },
      socket: (url: string) => {
        const s = {
          url, readyState: 0, sent: [] as never[], onopen: null, onclose: null, onerror: null, onmessage: null,
          send(text: string) {
            const f = JSON.parse(text);
            (s.sent as unknown[]).push(f);
            if (!w.mute) setTimeout(() => (s as unknown as Socket).onmessage?.({ data: JSON.stringify({ n: f.n, ...w.answer(f.path) }) } as never), 10);
          },
          close() {
            s.readyState = 3;
          },
        };
        w.sockets.push(s as never);
        setTimeout(() => {
          if (!w.ws || !w.http) {
            s.readyState = 3;
            (s as unknown as Socket).onclose?.({} as never);
          } else {
            s.readyState = 1;
            (s as unknown as Socket).onopen?.({} as never);
          }
        }, 20);
        return s as unknown as Socket;
      },
    },
    /** 서버 쪽에서 연결이 끊김 */
    cut() {
      const s = w.sockets.at(-1)!;
      s.readyState = 3;
      s.onclose?.({} as never);
    },
  };
  return w;
}
type World = ReturnType<typeof world>;
const beats = (w: World) => [...w.posts.filter((p) => p.url.endsWith('/beat')).map((p) => p.body), ...w.sockets.flatMap((s) => s.sent.filter((f) => f.path === 'beat').map((f) => f.body))];

beforeEach(() => void vi.useFakeTimers({ now: Date.UTC(2027, 0, 15, 1, 0, 0) }));
afterEach(() => void vi.useRealTimers());
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe('통신', () => {
  it('자주 보내는 것만 실시간 연결로 보내고, 열쇠는 주소에 넣지 않는다', async () => {
    const w = world();
    const pushed = vi.fn();
    const link = openLink('https://s.example/c/48271936', { ...w.deps, push: pushed });
    await link.call('admin/state', {}, { key: 'K', often: true });
    expect(w.posts).toHaveLength(1); // 아직 이어지는 중
    await pass(50);
    expect([link.live, pushed.mock.calls.length, w.sockets[0].url]).toEqual([true, 1, 'wss://s.example/c/48271936/ws']);
    const p = link.call('admin/state', { since: 1 }, { key: 'K', often: true });
    await pass(20);
    await p;
    expect(w.sockets[0].sent).toEqual([{ n: 1, path: 'admin/state', key: 'K', body: { since: 1 } }]);
    await link.call('admin/class', {}, { key: 'K' });
    expect(w.posts).toHaveLength(2);
    expect((w.posts[1].init.headers as Record<string, string>).authorization).toBe('Bearer K');
    w.push();
    expect(pushed).toHaveBeenCalledTimes(2);
    link.close();
    expect(link.live).toBe(false);
  });

  it('WebSocket이 막혀도 HTTP로 되고, 다시 이어 보는 간격이 늘어난다', async () => {
    const w = world();
    w.ws = false;
    const link = openLink('https://s.example/c/1', { ...w.deps, push() {} });
    for (let i = 0; i < 60; i++) {
      await link.call('beat', {}, { often: true });
      await pass(1000);
    }
    expect(w.posts).toHaveLength(60);
    expect(w.sockets.length).toBeGreaterThan(2);
    expect(w.sockets.length).toBeLessThan(9);
  });

  it('답이 없는 연결은 버리고 새로 잇는다', async () => {
    const w = world();
    const link = openLink('https://s.example/c/1', { ...w.deps, push() {} });
    await link.call('beat', {}, { often: true });
    await pass(50);
    w.mute = true;
    const p = link.call('beat', {}, { often: true }).catch((e: { code: string }) => e.code);
    await pass(6100);
    expect(await p).toBe('offline');
    expect(link.live).toBe(false);
    w.mute = false;
    await pass(2000);
    await link.call('beat', {}, { often: true });
    await pass(50);
    expect([w.sockets.length, link.live]).toEqual([2, true]);
  });
});

/** 이 학생의 연결을 아는 미션 화면 (class-ui.ts가 잇는 것과 같다) */
function missionsOn(runs: RunStore, client: ClassClient): MissionController {
  const state = createState();
  const c = new MissionController({
    state, setModule: (id) => void (state.module = id), moduleTab: () => null, getUi: () => ({ panelOpen: true, settingsOpen: false }), setUi: () => {}, sessionId: 's', appVersion: 't',
  }, memoryStorage(), memoryStorage());
  (c as { runs: RunStore }).runs = runs;
  c.foreign = (id) => client.foreign(id);
  return c;
}

describe('수업 코드로 들어온 학생', () => {
  function setup(w = world()) {
    const session = memoryStorage();
    const local = memoryStorage();
    const runs = new RunStore(local);
    const make = () => new ClassClient({
      config: { mode: 'web', required: false }, session, local, runs, labs: new LabStore(local), screen: () => 'free', now: () => Date.now(),
      device: () => ({ app: 't', browser: 't', width: 1, height: 1, webgl: true, storage: true }), fetch: w.deps.fetch,
      link: (code, push) => openLink(`https://s.example/c/${code}`, { ...w.deps, push }),
    });
    return { w, session, runs, make, client: make() };
  }

  it('코드를 쓰면 서버와 이어지고, 강사가 조작하면 다음 차례를 기다리지 않고 바로 바뀐다', async () => {
    const { w, client, runs } = setup();
    expect(await client.join(3, '별하나', '48271936')).toBeNull();
    expect([client.serverMode, client.joined, client.code]).toEqual([true, true, '48271936']);
    runs.put(sampleRun('3조 별하나'));
    await pass(1500);
    expect(client.unsent()).toBe(0);
    await pass(BEAT_MS);
    w.cls = { ...CLS, activity: 'B/bench', locked: true, openRev: 1 };
    w.push();
    await pass(60);
    expect(client.cls).toMatchObject({ activity: 'B/bench' });
    expect(w.posts.filter((p) => p.url.endsWith('/beat')).length).toBeLessThan(2);
  });

  it('WebSocket이 막힌 곳에서는 계속 조작해도 간격을 지켜 서버 한도를 아낀다. 도움 요청만 바로 간다', async () => {
    const { w, client } = setup();
    w.ws = false;
    await client.join(3, '별하나', '48271936');
    for (let i = 0; i < 90; i++) {
      client.touch();
      await pass(SLOW_BEAT_MS / 9);
    }
    expect(client.online).toBe(true);
    expect(beats(w).length).toBeLessThan(13);
    const before = beats(w).length;
    client.toggleHelp();
    await pass(200);
    expect(beats(w).slice(before).at(-1)).toMatchObject({ help: { on: true, seq: 1 } });
  });

  it('오전 반의 글이 같은 이름을 쓴 오후 반 학생의 것으로 가지 않는다', async () => {
    const { w, client, runs, make } = setup();
    w.cls = { ...CLS, classId: 'morning' };
    await client.join(1, '7번', '11111111');
    await pass(1000);
    runs.put(sampleRun('1조 7번', 'record', 130, { runId: 'am', updatedAt: new Date().toISOString() }));
    client.touch();
    await pass(BEAT_MS);
    expect(client.unsent()).toBe(0);
    const gone = client.leave(false);
    await pass(100);
    await gone;
    await pass(3 * 3600_000);
    w.cls = { ...CLS, classId: 'afternoon' };
    const sent = beats(w).length;
    const next = make();
    await next.join(1, '7번', '22222222');
    await pass(BEAT_MS * 3);
    expect([next.recordCount(), next.unsent()]).toEqual([0, 0]);
    expect(beats(w).slice(sent).flatMap((b) => b.runs as unknown[])).toEqual([]);
    runs.put(sampleRun('1조 7번', 'record', 130, { runId: 'pm', updatedAt: new Date().toISOString() }));
    expect(next.recordCount()).toBe(1);
  });

  it('앞 반 학생이 하다 만 미션은 같은 이름의 다음 반 학생에게 보이지도 이어지지도 않는다', async () => {
    const { w, client, runs, make } = setup();
    w.cls = { ...CLS, classId: 'morning' };
    await client.join(1, '7번', '11111111');
    await pass(1000);
    runs.put(sampleRun('1조 7번', 'predict-A', 130, { runId: 'am', status: 'in-progress', updatedAt: new Date().toISOString() }));
    client.touch();
    await pass(BEAT_MS);
    const gone = client.leave(false);
    await pass(100);
    await gone;
    w.cls = { ...CLS, classId: 'afternoon' };
    const sent = beats(w).length;
    const next = make();
    await next.join(1, '7번', '22222222');
    const m = missionsOn(runs, next);
    m.enter('coord-01');
    expect(m.inProgressFor('1조 7번')).toBeNull();
    m.resume('am');
    expect(m.run).toBeNull();
    m.begin('1조 7번');
    expect([m.run!.attempt, runs.get('am')!.status]).toEqual([1, 'in-progress']);
    next.touch();
    await pass(BEAT_MS * 2);
    expect(beats(w).slice(sent).flatMap((b) => (b.runs as { runId: string }[]).map((r) => r.runId))).not.toContain('am');
  });

  it('지우기를 골라도 다른 수업에 아직 보내지 못한 기록은 남긴다. 보낸 것은 지운다', async () => {
    const { w, client, runs, make } = setup();
    w.cls = { ...CLS, classId: 'morning' };
    await client.join(1, '7번', '11111111');
    await pass(1000);
    const at = () => new Date().toISOString();
    runs.put(sampleRun('1조 7번', 'record', 130, { runId: 'sent', updatedAt: at() }));
    client.touch();
    await pass(BEAT_MS);
    w.http = false;
    w.cut();
    runs.put(sampleRun('1조 7번', 'record', 130, { runId: 'owed', updatedAt: at() }));
    expect(client.unsent()).toBe(1);
    client.drop();
    w.http = true;
    w.cls = { ...CLS, classId: 'afternoon' };
    const next = make();
    await next.join(1, '7번', '22222222');
    runs.put(sampleRun('1조 7번', 'record', 130, { runId: 'mine', updatedAt: at() }));
    next.touch();
    await pass(BEAT_MS * 2);
    const gone = next.leave(true);
    await pass(100);
    expect(await gone).toBe(true);
    expect(runs.all().map((r) => r.runId)).toEqual(['owed']);
  });

  it('앞 학생의 실습이 화면에 남아 있어도 다음 학생의 기록으로 바뀌지 않는다', async () => {
    const { client, session } = setup();
    const draft = { recordId: 'b1', lab: 'b1', title: '구경과 분해능', status: 'in-progress' as const, stage: '', prediction: '', reason: '앞 학생의 글', actual: '', match: null, revision: '' };
    await client.join(3, '별하나', '48271936');
    client.putLab(draft);
    client.drop();
    expect(session.getItem(SESSION_KEY)).toBeNull();
    await client.join(3, '김은하', '48271936');
    client.putLab({ ...draft, stage: '그만둠' });
    expect(client.recordCount()).toBe(0);
  });

  it('보내지 못한 채 노트북을 닫았어도 다음 날 같은 수업에 들어오면 보낸다', async () => {
    const { w, client, runs, make } = setup();
    await client.join(1, '7번', '11111111');
    await pass(1000);
    w.http = false;
    w.cut();
    runs.put(sampleRun('1조 7번', 'record', 130, { updatedAt: new Date().toISOString() }));
    client.touch();
    await pass(BEAT_MS * 4);
    expect(client.unsent()).toBe(1);
    await pass(20 * 3600_000);
    w.http = true;
    const next = make();
    const sent = beats(w).length;
    await next.join(next.group, next.name, next.code);
    await pass(BEAT_MS * 2);
    expect(beats(w).slice(sent).flatMap((b) => b.runs as unknown[])).toHaveLength(1);
  });

  it('혼자 하다가 수업에 들어오면 방금 한 것은 함께 보낸다', async () => {
    const { w, client, runs } = setup();
    runs.put(sampleRun('3조 별하나', 'record', 130, { updatedAt: new Date(Date.now() - 600_000).toISOString() }));
    await client.join(3, '별하나', '48271936');
    await pass(BEAT_MS * 2);
    expect(beats(w).flatMap((b) => b.runs as unknown[])).toHaveLength(1);
  });

  it('인터넷이 끊긴 채 새로 고쳐도 수업에 들어와 있고, 그동안 한 것까지 저절로 간다', async () => {
    const { w, client, runs, make } = setup();
    w.cls = { ...CLS, activity: 'B/bench', locked: true, openRev: 1 };
    await client.join(3, '별하나', '48271936');
    await pass(BEAT_MS);
    w.http = false;
    w.cut();
    const again = make();
    expect(await again.join(again.group, again.name, again.code)).toBeNull();
    expect([again.joined, again.online, again.cls?.activity, again.cls?.locked]).toEqual([true, false, 'B/bench', true]);
    again.putLab({ recordId: 'l1', lab: 'b1', title: '구경과 분해능', status: 'completed', stage: '', prediction: '', reason: '', actual: '', match: null, revision: '' });
    runs.put(sampleRun('3조 별하나', 'record', 130, { updatedAt: new Date().toISOString() }));
    expect(again.unsent()).toBe(2);
    w.http = true;
    await pass(BEAT_MS * 8);
    expect([again.online, again.unsent()]).toEqual([true, 0]);
  });

  it('늦게 실패한 앞의 들어가기가 뒤에 성공한 연결을 끊지 않는다', async () => {
    const { w, client } = setup();
    let fail = (_: unknown) => {};
    const real = w.deps.fetch;
    w.deps.fetch = () => new Promise((_, no) => (fail = no));
    const slow = client.join(3, '별하나', '48271936');
    w.deps.fetch = real;
    expect(await client.join(3, '별하나', '48271936')).toBeNull();
    fail(new TypeError('Failed to fetch'));
    expect(await slow).toBeNull();
    await pass(BEAT_MS * 3);
    expect([client.joined, client.online]).toEqual([true, true]);
  });

  it('서버가 새로 켜지면 기록을 처음부터 다시 보낸다', async () => {
    const { w, client, runs } = setup();
    await client.join(3, '별하나', '48271936');
    runs.put(sampleRun('3조 별하나'));
    await pass(BEAT_MS * 2);
    const sent = () => beats(w).filter((b) => (b.runs as unknown[]).length).length;
    expect(sent()).toBe(1);
    w.epoch = 'e2';
    w.cut();
    await pass(BEAT_MS * 4);
    expect(sent()).toBe(2);
    expect([client.online, client.unsent()]).toEqual([true, 0]);
  });

  it('수업이 끝나면 코드는 버리고 기록은 남긴다. 새로 고친 탭도 마찬가지', async () => {
    const { w, client, runs, make, session } = setup();
    await client.join(3, '별하나', '48271936');
    runs.put(sampleRun('3조 별하나'));
    await pass(BEAT_MS);
    const again = make();
    expect([again.canResume, again.code]).toEqual([true, '48271936']);
    w.reject = 'no-class';
    await pass(BEAT_MS * 2);
    expect([client.joined, client.code, client.ended, runs.all().length]).toEqual([false, '', true, 1]);
    // 다음 학생이 새로 고쳤을 때 앞 학생의 이름으로 들어가지 않는다
    expect([client.name, session.getItem(SESSION_KEY), make().canResume]).toEqual(['', null, false]);
    session.setItem(SESSION_KEY, JSON.stringify({ code: '48271936', token: 't1', group: 3, name: '별하나', openedRev: 0, help: { on: false, seq: 0 } }));
    const late = make();
    expect(await late.join(late.group, late.name, late.code)).toBe('no-class');
    expect([late.code, late.joined, late.ended]).toEqual(['', false, true]);
  });

  it('탭을 닫을 때 남은 기록과 함께 인사를 보낸다', async () => {
    const { w, client, runs } = setup();
    await client.join(3, '별하나', '48271936');
    await pass(BEAT_MS);
    runs.put(sampleRun('3조 별하나'));
    expect(client.farewell()).toBeNull();
    expect(beats(w).at(-1)).toMatchObject({ bye: true, runs: [{ learner: '3조 별하나' }] });
  });

  it('코드 없이 등록하면 어디에도 보내지 않는다', async () => {
    const { w, client } = setup();
    await client.join(3, '별하나', '');
    await pass(BEAT_MS * 3);
    expect([client.serverMode, w.posts.length, w.sockets.length]).toEqual([false, 0, 0]);
  });
});
