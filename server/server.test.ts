// 수업 서버 시험: 진짜 HTTP로 학생과 관리자처럼 부른다. 기록은 임시 폴더에만 쓴다.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AdminState } from '../src/classroom/protocol';
import { sampleRun } from '../tests/class-fixture';
import { createClassServer } from './http';
import { Room } from './room';
import { Storage } from './storage';

const DEVICE = { app: 't', browser: 't', width: 1, height: 1, webgl: true, storage: true };
let dir: string;
let now: number;
let server: Server;
let storage: Storage;
let room: Room;
let base: string;
let n = 0;

async function start(): Promise<void> {
  storage = new Storage(join(dir, 'data'));
  room = new Room({ now: () => now, secret: () => `${++n}-secret-for-test`, app: 't', dirty: () => storage.schedule(() => room.toFile()) }, storage.load());
  server = createClassServer({
    room, storage, pin: '123456', key: 'admin-key', appDir: join(dir, 'app'), adminDir: join(dir, 'admin'), notes: {}, addresses: () => ['http://10.0.0.1:1'], now: () => now,
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
async function stop(): Promise<void> {
  storage.flush();
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
}
beforeEach(async () => {
  now = Date.UTC(2027, 0, 15, 1, 0, 0);
  dir = mkdtempSync(join(tmpdir(), 'bhnb-server-test-'));
  mkdirSync(join(dir, 'app', 'assets'), { recursive: true });
  mkdirSync(join(dir, 'admin'));
  const html = '<!doctype html><html><head><meta charset="UTF-8" /><title>앱</title></head></html>';
  writeFileSync(join(dir, 'app', 'index.html'), html);
  writeFileSync(join(dir, 'app', 'BHNB-simulator.html'), html);
  writeFileSync(join(dir, 'app', 'sw.js'), '');
  writeFileSync(join(dir, 'app', 'assets', 'a-1.js'), '// 별\n'.repeat(500));
  writeFileSync(join(dir, 'admin', 'index.html'), html);
  writeFileSync(join(dir, '비밀.txt'), 'secret');
  await start();
});
afterEach(async () => {
  await stop();
  rmSync(dir, { recursive: true, force: true });
});

interface Reply {
  status: number;
  // 시험에서는 답의 모양을 하나하나 적지 않는다
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
}
const call = async (path: string, body?: unknown, key = ''): Promise<Reply> => {
  const res = await fetch(`${base}/api/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: await res.json() };
};
const admin = (path: string, body?: unknown) => call(`admin/${path}`, body, 'admin-key');
const enter = (group: number | null, name: string, token?: string) => call('join', { protocol: 1, group, name, device: DEVICE, token });
const beat = (token: string, extra: object = {}) => call('beat', { token, screen: 'free', hidden: false, idleSec: 0, help: { on: false, seq: 0 }, runs: [], labs: [], ...extra });
const state = async (epoch = '', since = 0) => (await admin(`state?epoch=${epoch}&since=${since}`)).body as AdminState;

describe('파일과 문단속', () => {
  it('학생 화면에는 수업 표시를 넣고, 서비스 워커와 바깥 파일은 내주지 않는다', async () => {
    expect(await (await fetch(`${base}/`)).text()).toContain('name="bhnb-class"');
    const js = await fetch(`${base}/assets/a-1.js`);
    expect(js.headers.get('cache-control')).toContain('immutable');
    expect(js.headers.get('content-encoding')).toBe('gzip');
    expect(await js.text()).toBe('// 별\n'.repeat(500));
    const plain = await fetch(`${base}/assets/a-1.js`, { headers: { 'accept-encoding': 'identity' } });
    expect([plain.headers.get('content-encoding'), await plain.text()]).toEqual([null, '// 별\n'.repeat(500)]);
    expect((await fetch(`${base}/admin/`)).headers.get('content-security-policy')).toContain("default-src 'self'");
    for (const p of ['/sw.js', '/..%2f비밀.txt', '/%2e%2e/비밀.txt', '/assets/..%5c..%5c..%5c비밀.txt', '/%']) expect((await fetch(base + p)).status, p).toBe(404);
  });

  it('번호 없이는 관리자 API를 못 쓰고, 여러 번 틀리면 1분 막힌다', async () => {
    for (const p of ['state', 'notes']) expect((await call(`admin/${p}`)).status).toBe(401);
    for (const p of ['class', 'student', 'roster', 'import', 'finish', 'student-file']) expect((await call(`admin/${p}`, {}, 'wrong')).status, p).toBe(401);
    for (let i = 0; i < 5; i++) expect((await call('admin/login', { pin: '000000' })).body.error).toBe('bad-pin');
    expect((await call('admin/login', { pin: '123456' })).status).toBe(429);
    now += 61_000;
    expect((await call('admin/login', { pin: '123456' })).body.key).toBe('admin-key');
  });

  it('다른 사이트가 보낼 수 있는 글 형식과 너무 큰 글을 거절한다', async () => {
    expect((await fetch(`${base}/api/join`, { method: 'POST', body: '{}', headers: { 'content-type': 'text/plain' } })).status).toBe(400);
    expect((await fetch(`${base}/`)).headers.get('access-control-allow-origin')).toBeNull();
    expect((await call('join', { x: 'a'.repeat(3.2 * 1024 * 1024) })).status).toBe(413);
    for (const body of ['[]', '{', 'null']) expect((await fetch(`${base}/api/join`, { method: 'POST', body, headers: { 'content-type': 'application/json' } })).status).toBe(400);
  });
});

describe('학생', () => {
  it('같은 이름은 접속 중이면 막고, 끊긴 뒤에는 기록을 이어받는다', async () => {
    const a = (await enter(3, '별하나')).body.token as string;
    await beat(a, { runs: [sampleRun('아무개')] });
    expect((await enter(3, ' 별하나 ')).body.error).toBe('name-in-use');
    expect((await enter(4, '별하나')).status).toBe(200);
    expect((await enter(3, '별하나', a)).body.token).toBe(a);
    now += 20_000;
    const b = (await enter(3, '별하나')).body.token as string;
    expect(b).not.toBe(a);
    expect((await beat(a)).body.error).toBe('unknown-student');
    const st = await state();
    const s = st.students.find((x) => x.group === 3)!;
    expect(st.records.find((r) => r.id === s.id)!.runs[0].learner).toBe('3조 별하나');
  });

  it('잘못된 요청', async () => {
    expect((await call('join', { protocol: 99, name: '가' })).body.error).toBe('old-app');
    expect((await enter(1, '  ')).body.error).toBe('bad-name');
    expect((await beat('없는표')).status).toBe(401);
    const t = (await enter(1, '가')).body.token as string;
    expect((await beat(t, { runs: [{ bad: 1 }, null], labs: 'x', screen: '<b>', idleSec: -5, help: null })).status).toBe(200);
    expect((await state()).records[0].runs).toHaveLength(0);
  });

  it('더 새것만 받고, 관리자에게는 바뀐 학생의 기록만 준다', async () => {
    const a = (await enter(1, '가')).body.token as string;
    const b = (await enter(1, '나')).body.token as string;
    const run = sampleRun('1조 가', 'predict-A', 130, { updatedAt: '2027-01-15T01:00:05.000Z' });
    await beat(a, { runs: [run] });
    const one = await state();
    expect(one.records).toHaveLength(2);
    await beat(b);
    expect((await state(one.epoch, one.rev)).records).toHaveLength(0);
    await beat(a, { runs: [{ ...run, stageId: 'intro', updatedAt: '2027-01-15T01:00:01.000Z' }] });
    expect((await state(one.epoch, one.rev)).records).toHaveLength(0);
    await beat(a, { runs: [{ ...run, stageId: 'experiment-A', updatedAt: '2027-01-15T01:00:09.000Z' }] });
    expect((await state(one.epoch, one.rev)).records).toMatchObject([{ runs: [{ stageId: 'experiment-A' }] }]);
  });

  it('도움 요청과 확인, 학생 빼기', async () => {
    const t = (await enter(1, '가')).body.token as string;
    await beat(t, { help: { on: true, seq: 1 } });
    const s = (await state()).students[0];
    expect(s.help).toBe(true);
    await admin('student', { id: s.id, action: 'helped' });
    expect((await beat(t, { help: { on: true, seq: 1 } })).body.helpCleared).toBe(1);
    expect((await state()).students[0].help).toBe(false);
    await beat(t, { help: { on: true, seq: 2 } });
    expect((await state()).students[0].help).toBe(true);
    await admin('student', { id: s.id, action: 'remove' });
    expect((await beat(t)).body.error).toBe('unknown-student');
  });
});

describe('수업 조작과 저장', () => {
  it('활동을 열면 번호가 늘고, 없는 활동은 거절한다', async () => {
    const t = (await enter(1, '가')).body.token as string;
    await admin('class', { activity: 'B/bench', locked: true });
    await admin('class', { title: ' 4회차\n', paused: true });
    expect((await beat(t)).body.cls).toMatchObject({ activity: 'B/bench', locked: true, openRev: 1, paused: true, title: '4회차' });
    expect((await admin('class', { activity: 'Z/없음' })).status).toBe(400);
    await admin('class', { activity: null, locked: true });
    expect((await beat(t)).body.cls).toMatchObject({ activity: null, locked: false, openRev: 2 });
  });

  it('서버를 껐다 켜도 학생이 그대로 이어지고, 멈춤은 풀린다', async () => {
    const t = (await enter(1, '가')).body.token as string;
    await beat(t, { runs: [sampleRun('1조 가')] });
    await admin('roster', { text: '1조 가\n1조 나' });
    await admin('class', { activity: 'C', locked: true, paused: true });
    await stop();
    await start();
    expect((await beat(t)).body.cls).toMatchObject({ activity: 'C', locked: true, paused: false });
    const st = await state();
    expect([st.students.length, st.records[0].runs.length, st.roster.length]).toEqual([1, 1, 2]);
  });

  it('깨진 기록 파일은 지우지 않고 이름을 바꿔 둔다', async () => {
    await stop();
    writeFileSync(join(dir, 'data', '지금 수업.json'), '{깨짐');
    await start();
    expect((await state()).students).toHaveLength(0);
    expect(readdirSync(join(dir, 'data')).some((f) => f.startsWith('읽지 못한 기록'))).toBe(true);
  });

  it('수업 마치기: 파일로 남기거나 지운다. 이름에 든 기호는 파일 이름에서 빠진다', async () => {
    const t = (await enter(1, '가')).body.token as string;
    await beat(t, { runs: [sampleRun('1조 가')] });
    await admin('class', { title: '../4회차: "좌표"' });
    const file = (await admin('finish', { keep: true })).body.file as string;
    expect(file).not.toMatch(/[\\/:"]/);
    expect(JSON.parse(readFileSync(join(dir, 'data', file), 'utf8')).students).toHaveLength(1);
    expect((await state()).students).toHaveLength(0);
    expect((await beat(t)).body.error).toBe('unknown-student');
    await enter(1, '지울학생');
    storage.flush();
    expect((await admin('finish', { keep: false })).body.file).toBeNull();
    storage.flush();
    expect(readdirSync(join(dir, 'data')).some((f) => readFileSync(join(dir, 'data', f), 'utf8').includes('지울학생'))).toBe(false);
  });

  it('학생 파일을 불러오면 같은 학생에 더하고, 또 불러와도 겹치지 않는다', async () => {
    await enter(3, '별하나');
    const text = JSON.stringify({ format: 'bhnb-class-student', group: 3, name: '별하나', runs: [sampleRun('x')], labs: [] });
    expect((await admin('import', { files: [text, '사진'] })).body.results).toEqual([{ students: 1, added: 1 }, { students: 0, added: 0 }]);
    expect((await admin('import', { files: [text] })).body.results[0].added).toBe(0);
    expect((await state()).students).toHaveLength(1);
  });

  it('학생용 파일: 활동과 잠금이 들어가고 이름이 글자로만 들어간다', async () => {
    const res = await fetch(`${base}/api/admin/student-file`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer admin-key' }, body: JSON.stringify({ title: '"><script>x', activity: 'B', locked: true }),
    });
    const html = await res.text();
    expect(html).not.toContain('<script>x');
    expect(html).toContain('&quot;activity&quot;:&quot;B&quot;,&quot;locked&quot;:true');
  });

  it('한 수업은 150명까지', async () => {
    for (let i = 0; i < 150; i++) room.join({ protocol: 1, group: null, name: `학생${i}`, device: DEVICE });
    expect((await enter(null, '넘침')).body.error).toBe('class-full');
  });
});
