// 인터넷 수업 시험: 강사·조교 권한, 실시간 알림을 보낼 곳, 저장과 되살리기. 저장소는 진짜 SQLite(node:sqlite)로 확인한다.
// 진짜 Workers 환경과 브라우저까지 잇는 점검은 npm run check:online이 한다.
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Hall, KEEP_DAYS, same, type HallDeps, type HallFile, type Poke } from '../cloud/hall';
import { Store, type Sql } from '../cloud/store';
import type { AdminState, StaffSession } from '../src/classroom/protocol';
import { sampleRun } from '../tests/class-fixture';

const PASS = '별헤는밤-강사-암호-시험';
const DEVICE = { app: 't', browser: 't', width: 1, height: 1, webgl: true, storage: true };
const NOTES = { 'coord-01': { codes: {}, answers: [{ label: '정답', value: '비밀 풀이' }], cautions: [] } };
let now: number;
let n: number;
let pokes: Poke[];
let dirty: number;
const deps = (): HallDeps => ({
  now: () => now, secret: () => `${String(++n).padStart(12, '0')}-secret`, random: (k) => ++n % k, app: 't', pass: PASS, notes: NOTES, dirty: () => void dirty++, poke: (w) => void pokes.push(w),
});
let hall: Hall;
let lead: StaffSession;
const run = (path: string, body: object = {}, key = '', ip = '1.1.1.1') => hall.run(path, body as Record<string, unknown>, key, ip);
const state = (key: string) => run('admin/state', { epoch: '', since: 0 }, key) as AdminState;
const enter = (name: string, group: number | null = 1) => (run('join', { protocol: 1, group, name, device: DEVICE }) as { token: string }).token;
const beat = (token: string, extra: object = {}) => run('beat', { token, screen: 'free', hidden: false, idleSec: 0, help: { on: false, seq: 0 }, runs: [], labs: [], ...extra });
const code = (fn: () => unknown) => {
  try {
    fn();
    return '';
  } catch (err) {
    return (err as { code?: string }).code ?? String(err);
  }
};

beforeEach(() => {
  now = Date.UTC(2027, 0, 15, 1, 0, 0);
  n = dirty = 0;
  pokes = [];
  hall = new Hall(deps(), { code: '48271936', title: ' 4회차 ' });
  lead = hall.admit('김강사', 'lead');
});
/** 강사 화면이 방금 받은 상태로 마치기를 누른 것 */
const finish = (body: object = {}) => {
  const { epoch, rev } = state(lead.token);
  return run('admin/finish', { epoch, rev, ...body }, lead.token);
};
const assistant = (name = '박조교') => run('admin/login', { key: state(lead.token).online!.assistantKey, name }) as StaffSession;

describe('강사와 조교', () => {
  it('강사 암호로는 강사, 조교 코드로는 조교로 들어온다 (띄어쓰기와 소문자도 받는다)', () => {
    expect(state(lead.token).cls.title).toBe('4회차');
    expect(run('admin/login', { key: ` ${PASS} `, name: '이강사' })).toMatchObject({ role: 'lead', name: '이강사' });
    const key = state(lead.token).online!.assistantKey!;
    expect(key).toMatch(/^[2-9A-HJKMNP-Z]{12}$/);
    const typed = key.toLowerCase().replace(/(.{4})/g, '$1- ');
    expect(run('admin/login', { key: typed, name: '박조교' })).toMatchObject({ role: 'assistant' });
    expect(state(lead.token).online!.staff.map((s) => [s.role, s.name])).toEqual([['lead', '김강사'], ['lead', '이강사'], ['assistant', '박조교']]);
    expect(JSON.stringify(state(lead.token))).not.toContain(lead.token);
  });

  it('틀린 열쇠는 거절하고, 서른 번 틀리면 1분 막는다. 맞는 조교 코드와 다른 곳에서 들어오는 것은 막지 않는다', () => {
    for (const key of ['', '0', 'x'.repeat(500), null]) expect(code(() => run('admin/login', { key, name: '가' }))).toBe('bad-pass');
    // 학교에서 학생이 몇 번 장난쳐도 같은 주소를 쓰는 강사가 막히지 않는다
    for (let i = 0; i < 25; i++) expect(code(() => run('admin/login', { key: `틀림${i}`, name: '가' }))).toBe('bad-pass');
    expect(run('admin/login', { key: PASS, name: '가' })).toMatchObject({ role: 'lead' });
    expect(code(() => run('admin/login', { key: '틀림', name: '가' }))).toBe('bad-pass');
    expect(code(() => run('admin/login', { key: PASS, name: '가' }))).toBe('too-many-tries');
    expect(assistant('늦은조교')).toMatchObject({ role: 'assistant' });
    expect(run('admin/login', { key: PASS, name: '가' }, '', '2.2.2.2')).toMatchObject({ role: 'lead' });
    now += 61_000;
    expect(run('admin/login', { key: PASS, name: '나' })).toMatchObject({ role: 'lead' });
    expect(code(() => run('admin/login', { key: PASS, name: ' ' }))).toBe('bad-name');
    for (const p of ['state', 'notes', 'class', 'student', 'roster', 'import', 'staff', 'leave', 'finish']) {
      expect(code(() => run(`admin/${p}`)), p).toBe('unauthorized');
      expect(code(() => run(`admin/${p}`, {}, enter('학생' + p))), p).toBe('unauthorized');
    }
  });

  it('강사 암호가 짧거나 없으면 아무것도 강사 암호로 통하지 않는다', () => {
    for (const pass of ['', 'short']) {
      hall = new Hall({ ...deps(), pass }, { code: '1', title: '' });
      expect(code(() => run('admin/login', { key: pass, name: '가' }))).toBe('bad-pass');
    }
    expect([same('', ''), same('a', ''), same('', 'a'), same('ab', 'abab'), same('abab', 'ab'), same('가', '가')]).toEqual([true, false, false, false, false, true]);
  });

  it('조교는 수업을 조작하고 돕지만, 학생을 빼거나 마치거나 사람을 관리하지는 못한다', () => {
    const ta = assistant();
    const t = enter('별하나');
    const id = state(ta.token).students[0].id;
    run('admin/class', { activity: 'B/bench', locked: true }, ta.token);
    expect(beat(t)).toMatchObject({ cls: { activity: 'B/bench', locked: true, openRev: 1 } });
    expect(state(ta.token).online).toMatchObject({ assistantKey: null, me: { name: '박조교', role: 'assistant' } });
    expect(state(lead.token).online!.log.at(-1)).toMatchObject({ by: '박조교', text: '활동을 열었습니다: 광학대 (잠금)' });
    expect(run('admin/notes', {}, ta.token)).toBe(NOTES);
    expect(code(() => run('admin/student', { id, action: 'remove' }, ta.token))).toBe('lead-only');
    for (const [p, b] of [['staff', { action: 'new-key' }], ['finish', { close: true }], ['finish', {}]] as const) expect(code(() => run(`admin/${p}`, b, ta.token)), p).toBe('lead-only');
    expect([hall.over, state(lead.token).students.length]).toEqual([false, 1]);
  });

  it('조교를 빼면 그 열쇠도, 알고 있던 조교 코드도 못 쓴다. 다른 조교는 그대로다', () => {
    const ta = assistant('박조교');
    const other = assistant('최조교');
    const old = state(lead.token).online!.assistantKey;
    const list = state(lead.token).online!.staff;
    run('admin/staff', { action: 'remove', id: list.find((s) => s.name === '박조교')!.id }, lead.token);
    expect(code(() => state(ta.token))).toBe('unauthorized');
    expect(state(other.token).online!.staff.map((s) => s.name)).toEqual(['김강사', '최조교']);
    expect(code(() => run('admin/login', { key: old, name: '박조교' }))).toBe('bad-pass');
    expect(code(() => run('admin/staff', { action: 'remove', id: list[0].id }, lead.token))).toBe('bad-request');
  });

  it('같은 이름으로 노트북과 휴대폰에서 함께 쓰고, 빼면 모두 나간다. 하루 넘게 안 쓴 열쇠는 다시 로그인한다', () => {
    const laptop = assistant('박조교');
    now += 60_000;
    const phone = assistant('박조교');
    expect([state(laptop.token).online!.me.name, state(phone.token).online!.me.name]).toEqual(['박조교', '박조교']);
    run('admin/staff', { action: 'remove', id: state(phone.token).online!.me.id }, lead.token);
    for (const s of [laptop, phone]) expect(code(() => state(s.token))).toBe('unauthorized');
    now += 23 * 3600_000;
    state(lead.token);
    now += 25 * 3600_000;
    expect(code(() => state(lead.token))).toBe('unauthorized');
  });

  it('휴대폰에서 교실 컴퓨터의 같은 이름을 내보낸다. 조교 코드는 바뀌지 않는다', () => {
    const pc = assistant('박조교');
    const phone = assistant('박조교');
    const other = assistant('최조교');
    const key = state(lead.token).online!.assistantKey;
    run('admin/leave', { others: true }, phone.token);
    expect(code(() => state(pc.token))).toBe('unauthorized');
    expect([state(phone.token).online!.me.name, state(other.token).online!.me.name, state(lead.token).online!.assistantKey]).toEqual(['박조교', '최조교', key]);
  });

  it('관리자 페이지만 열어 두어도 마지막으로 쓴 때를 한 시간에 한 번 저장한다', () => {
    state(lead.token);
    dirty = 0;
    for (let i = 0; i < 100; i++) {
      now += 2000;
      state(lead.token);
    }
    expect(dirty).toBe(0);
    now += 3600_000;
    state(lead.token);
    expect(dirty).toBe(1);
  });

  it('도움 요청: 누가 가는지 서로 보이고, 새로 누르면 처음부터', () => {
    const ta = assistant();
    const t = enter('별하나');
    beat(t, { help: { on: true, seq: 1 } });
    const id = state(ta.token).students[0].id;
    run('admin/student', { id, action: 'going' }, ta.token);
    expect(state(lead.token).students[0]).toMatchObject({ help: true, helpBy: '박조교' });
    expect(beat(t, { help: { on: true, seq: 1 } })).toMatchObject({ helpBy: '박조교', helpCleared: 0 });
    run('admin/student', { id, action: 'helped' }, ta.token);
    expect(beat(t, { help: { on: true, seq: 1 } })).toMatchObject({ helpBy: '', helpCleared: 1 });
    beat(t, { help: { on: true, seq: 2 } });
    expect(state(lead.token).students[0]).toMatchObject({ help: true, helpBy: '' });
    run('admin/student', { id, action: 'going' }, lead.token);
    run('admin/student', { id, action: 'not-going' }, lead.token);
    expect(state(lead.token).students[0].helpBy).toBe('');
  });
});

describe('학생과 알림', () => {
  it('닫으면 새 학생만 막고, 들어왔던 학생은 다시 들어온다', () => {
    const t = enter('별하나');
    run('admin/class', { closed: true }, lead.token);
    expect(code(() => enter('낯선이'))).toBe('entry-closed');
    expect((run('join', { protocol: 1, group: 1, name: '별하나', token: t, device: DEVICE }) as { token: string }).token).toBe(t);
    now += 20_000;
    expect(enter('별하나')).not.toBe(t);
    run('admin/class', { closed: false }, lead.token);
    enter('낯선이');
    expect(state(lead.token).students).toHaveLength(2);
  });

  it('바뀐 것을 알아야 할 사람에게만 알린다', () => {
    const t = enter('별하나');
    pokes = [];
    beat(t);
    expect(pokes).toEqual([]);
    beat(t, { help: { on: true, seq: 1 } });
    expect(pokes).toEqual(['staff']);
    const id = state(lead.token).students[0].id;
    pokes = [];
    run('admin/student', { id, action: 'helped' }, lead.token);
    expect(pokes).toEqual(['staff', { student: id }]);
    pokes = [];
    run('admin/class', { paused: true }, lead.token);
    expect(pokes).toEqual(['all']);
    expect(hall.seat('beat', { token: t }, '')).toEqual({ student: id });
    expect(hall.seat('admin/state', {}, lead.token)).toHaveProperty('staff');
    expect([hall.seat('beat', { token: 'x' }, ''), hall.seat('admin/state', {}, 'x'), hall.seat('join', {}, '')]).toEqual([null, null, null]);
  });

  it('새 수업은 학생과 기록만 비우고 코드와 조교는 남긴다. 닫으면 끝난다', () => {
    const ta = assistant();
    const t = enter('별하나');
    run('admin/roster', { text: '1조 별하나' }, lead.token);
    finish();
    expect(code(() => beat(t))).toBe('unknown-student');
    expect(state(ta.token)).toMatchObject({ students: [], roster: [{ group: 1, name: '별하나' }], online: { code: '48271936' } });
    expect(hall.over).toBe(false);
    finish({ close: true });
    expect(hall.over).toBe(true);
  });

  it('강사가 저장한 뒤에 답이 들어왔으면 지우지 않는다', () => {
    const t = enter('별하나');
    const { epoch, rev } = state(lead.token);
    beat(t, { runs: [sampleRun('x')] });
    for (const close of [true, false]) expect(code(() => run('admin/finish', { epoch, rev, close }, lead.token))).toBe('changed');
    expect(code(() => run('admin/finish', { close: true }, lead.token))).toBe('changed');
    expect([hall.over, state(lead.token).records[0].runs.length]).toEqual([false, 1]);
    finish({ close: true });
    expect(hall.over).toBe(true);
  });

  it('화면을 멈춘 채 수업 화면에서 설명하는 동안은 그대로이고, 강사와 조교가 모두 사라지면 15분 뒤 풀린다', () => {
    const MIN = 60_000;
    const t = enter('별하나');
    run('admin/class', { paused: true }, lead.token);
    now += 14 * MIN;
    expect(beat(t)).toMatchObject({ cls: { paused: true } });
    state(lead.token);
    now += 14 * MIN;
    expect(beat(t)).toMatchObject({ cls: { paused: true } });
    now += 2 * MIN;
    expect(beat(t)).toMatchObject({ cls: { paused: false } });
    expect(state(lead.token).cls.paused).toBe(false);
    run('admin/class', { paused: true }, lead.token);
    run('admin/leave', {}, lead.token);
    expect(beat(t)).toMatchObject({ cls: { paused: false } });
  });

  it('한 학생이 큰 기록을 쏟아부어도 가장 새것부터 한도만큼만 둔다', () => {
    const t = enter('별하나');
    const big = (i: number) => sampleRun('x', 'record', 130, {
      runId: `r${i}`, updatedAt: new Date(now + i * 1000).toISOString(),
      events: Array.from({ length: 300 }, () => ({ at: '2027-01-15T01:00:00.000Z', type: 'stage', detail: 'ㄱ'.repeat(120) })),
    });
    for (let i = 0; i < 20; i++) beat(t, { runs: [big(i)] });
    const { runs } = state(lead.token).records[0];
    expect(JSON.stringify(runs).length).toBeLessThan(160_000);
    expect(runs.map((r) => r.runId)).toContain('r19');
    expect(runs.map((r) => r.runId)).not.toContain('r0');
  });

  it('학생이나 강사가 쓰면 지워지는 날이 미뤄지고, 열어만 둔 관리자 페이지는 미루지 않는다', () => {
    const DAY = 86_400_000;
    const first = hall.expiresAt;
    expect(first).toBe(now + KEEP_DAYS * DAY);
    for (let i = 0; i < 6; i++) {
      now += DAY / 2;
      state(lead.token);
    }
    expect(hall.expiresAt).toBe(first);
    enter('별하나');
    expect(hall.expiresAt).toBe(now + KEEP_DAYS * DAY);
  });
});

describe('저장소', () => {
  let db: DatabaseSync;
  let sql: Sql;
  beforeEach(() => {
    db = new DatabaseSync(':memory:');
    sql = { exec: (q, ...args) => {
      const st = db.prepare(q);
      const rows = /^\s*SELECT/i.test(q) ? (st.all(...args) as Record<string, unknown>[]) : (st.run(...args), []);
      return { toArray: () => rows };
    } };
  });

  it('없는 수업은 아무것도 만들지 않는다', () => {
    expect(new Store(sql).load()).toBeNull();
    expect(db.prepare('SELECT count(*) AS n FROM sqlite_master').get()).toEqual({ n: 0 });
  });

  it('달라진 줄만 쓰고, 꺼졌다 켜져도 학생·기록·조교가 그대로다', () => {
    const store = new Store(sql);
    store.create();
    const ta = assistant();
    const a = enter('별하나', 3);
    const b = enter('김은하', 3);
    const rec = sampleRun('x', 'predict-A', 130, { updatedAt: '2027-01-15T01:00:05.000Z' });
    beat(a, { runs: [rec] });
    expect(store.save(hall.toFile())).toBe(4); // 수업, 학생 둘, 기록 하나
    expect(store.save(hall.toFile())).toBe(0);
    now += 3000;
    beat(a, { idleSec: 3, screen: 'C/stack' });
    beat(b);
    state(ta.token);
    expect(store.save(hall.toFile())).toBe(0); // 소식만 온 것은 쓰지 않는다
    beat(a, { runs: [{ ...rec, stageId: 'experiment-A', updatedAt: '2027-01-15T01:00:09.000Z' }] });
    expect(store.save(hall.toFile())).toBe(1);

    const again = new Store(sql);
    const file = again.load() as HallFile;
    const before = hall;
    hall = new Hall(deps(), file);
    expect(again.save(hall.toFile())).toBe(0);
    const st = state(lead.token);
    expect(st.students.map((s) => s.name)).toEqual(['별하나', '김은하']);
    expect(st.records[0].runs).toMatchObject([{ stageId: 'experiment-A', learner: '3조 별하나' }]);
    expect(st.online!.assistantKey).toBe(before.toFile().assistantKey);
    expect(state(ta.token).online!.me.name).toBe('박조교');
    // 새로 켜지면 번호가 바뀌어, 학생 화면이 기록을 처음부터 다시 보낸다
    const e1 = (before.run('beat', { token: a }, '', '') as { epoch: string }).epoch;
    expect((beat(a) as { epoch: string }).epoch).not.toBe(e1);
  });

  it('저장하다 실패해도 쓴 줄까지는 기억하고, 다음에 나머지만 쓴다', () => {
    const store = new Store(sql);
    store.create();
    beat(enter('별하나'), { runs: [sampleRun('x')] });
    enter('김은하');
    const exec = sql.exec;
    let left = 2;
    sql.exec = (q, ...args) => {
      if (left-- <= 0) throw new Error('Exceeded allowed rows written in Durable Objects free tier.');
      return exec(q, ...args);
    };
    expect(() => store.save(hall.toFile())).toThrow('Exceeded');
    sql.exec = exec;
    expect(store.save(hall.toFile())).toBe(2);
    expect(new Store(sql).load()!.room.students.map((s) => [s.name, s.runs.length])).toEqual([['별하나', 1], ['김은하', 0]]);
  });

  it('뺀 학생은 기록까지 지워진다', () => {
    const store = new Store(sql);
    store.create();
    const a = enter('지울학생');
    beat(a, { runs: [sampleRun('x')] });
    store.save(hall.toFile());
    run('admin/student', { id: state(lead.token).students[0].id, action: 'remove' }, lead.token);
    store.save(hall.toFile());
    const left = JSON.stringify([db.prepare('SELECT * FROM hall').all(), db.prepare('SELECT * FROM student').all(), db.prepare('SELECT * FROM record').all()]);
    expect(left).not.toContain('지울학생');
    expect(left).not.toContain('bhnb-mission-run');
  });
});

// ---------- Durable Object ----------

vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    constructor(readonly ctx: unknown, readonly env: unknown) {}
  },
}));

describe('수업 방 (worker.ts)', () => {
  /** 흉내 낸 저장소와 알람. SQL은 진짜다. fail이면 지우기가 실패한다 */
  async function room() {
    vi.stubGlobal('__NOTES__', {});
    // Workers의 형은 tsconfig.cloud.json에서만 안다
    const file = '../cloud/worker.ts';
    const { ClassRoom } = (await import(/* @vite-ignore */ file)) as { ClassRoom: new (ctx: unknown, env: unknown) => unknown };
    const box = { db: new DatabaseSync(':memory:'), alarm: null as number | null, fail: false, writes: 0 };
    const ctx = {
      storage: {
        sql: { exec: (q: string, ...args: (string | number)[]) => {
          if (/^(INSERT|DELETE)/.test(q)) box.writes++;
          const st = box.db.prepare(q);
          const rows = /^\s*SELECT/i.test(q) ? st.all(...args) : (st.run(...args), []);
          return { toArray: () => rows };
        } },
        setAlarm: async (t: number) => void (box.alarm = t),
        deleteAlarm: async () => void (box.alarm = null),
        deleteAll: async () => {
          if (box.fail) throw new Error('storage is busy');
          box.db = new DatabaseSync(':memory:');
          box.alarm = null;
        },
      },
      getWebSockets: () => [],
    };
    // 시험에서는 Workers의 형을 다 흉내 내지 않는다
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const make = () => new ClassRoom(ctx, { LEAD_PASS: PASS }) as any;
    return { box, make, obj: make() };
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ask = async (obj: any, path: string, body: object, key = '') => {
    const res: Response = await obj.fetch(new Request(`https://s/c/48271936/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify(body) }));
    return { status: res.status, body: await res.json() as Record<string, never> };
  };
  const left = (db: DatabaseSync) => (db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'student'").get() as { n: number }).n ? (db.prepare('SELECT count(*) AS n FROM student').get() as { n: number }).n : 0;

  it('지우기에 실패하면 끝났다고 하지 않고, 다시 누르면 지운다', async () => {
    const { box, obj, make } = await room();
    const { token } = await obj.open('48271936', '수업', '김강사');
    await ask(obj, 'join', { protocol: 1, name: '별하나', device: DEVICE });
    const st = async () => (await ask(obj, 'admin/state', {}, token)).body as unknown as AdminState;
    let { epoch, rev } = await st();
    box.fail = true;
    expect((await ask(obj, 'admin/finish', { close: true, epoch, rev }, token)).status).toBe(500);
    expect(obj.timer).not.toBeNull(); // 멈춰 둔 저장이 다시 걸림
    expect([(await st()).students.length, left(box.db), box.alarm !== null]).toEqual([1, 1, true]);
    box.fail = false;
    ({ epoch, rev } = await st());
    expect((await ask(obj, 'admin/finish', { close: true, epoch, rev }, token)).status).toBe(200);
    expect([left(box.db), box.alarm]).toEqual([0, null]);
    expect((await ask(make(), 'admin/state', {}, token)).body.error).toBe('no-class');
  });

  it('14일 알람이 지우지 못하면 한 시간 뒤 다시 한다', async () => {
    const { box, obj } = await room();
    await obj.open('48271936', '수업', '김강사');
    const real = Date.now;
    try {
      Date.now = () => real() + 15 * 86_400_000;
      box.fail = true;
      await obj.alarm();
      expect(box.alarm! - Date.now()).toBeGreaterThan(3_000_000);
      box.fail = false;
      await obj.alarm();
      expect(box.alarm).toBeNull();
    } finally {
      Date.now = real;
    }
  });

  it('나가는 학생의 마지막 기록은 답하기 전에 쓰고, 같은 표로 되풀이해 들어오는 것은 쓰지 않는다', async () => {
    const { box, obj } = await room();
    await obj.open('48271936', '수업', '김강사');
    const t = (await ask(obj, 'join', { protocol: 1, name: '별하나', device: DEVICE })).body.token;
    const writes = box.writes;
    for (let i = 0; i < 50; i++) await ask(obj, 'join', { protocol: 1, name: '별하나', token: t, device: { ...DEVICE, width: i } });
    expect(box.writes).toBe(writes);
    await ask(obj, 'beat', { token: t, bye: true, runs: [sampleRun('x')] });
    expect((box.db.prepare('SELECT count(*) AS n FROM record').get() as { n: number }).n).toBe(1);
    obj.flush();
  });

  it('길이를 적지 않고 보내는 큰 글도 다 읽기 전에 끊는다', async () => {
    const { obj } = await room();
    await obj.open('48271936', '수업', '김강사');
    let sent = 0;
    const body = new ReadableStream({
      pull(c) {
        sent++;
        c.enqueue(new Uint8Array(1024 * 1024).fill(32));
      },
    });
    const res = await obj.fetch(new Request('https://s/c/48271936/join', { method: 'POST', headers: { 'content-type': 'application/json' }, body, duplex: 'half' } as RequestInit));
    expect([res.status, sent < 8]).toEqual([413, true]);
  });
});
