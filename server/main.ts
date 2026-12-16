// 수업 서버 켜기: node server.mjs [--port 8027] [--data 폴더] [--no-open]
// 인터넷도, 설치할 패키지도 필요 없다. 이 파일 옆의 app/(학생 화면)과 admin/(관리자 페이지)을 내준다.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createClassServer } from './http';
import { Room } from './room';
import { Storage } from './storage';
import type { TeacherNotes } from '../src/classroom/protocol';

const here = dirname(fileURLToPath(import.meta.url));
const { values } = parseArgs({
  options: {
    port: { type: 'string', default: '8027' },
    data: { type: 'string', default: join(here, '수업 기록') },
    app: { type: 'string', default: join(here, 'app') },
    admin: { type: 'string', default: join(here, 'admin') },
    notes: { type: 'string', default: join(here, '정답 (학생에게 주지 마세요)', 'teacher-notes.json') },
    'no-open': { type: 'boolean', default: false },
  },
});

/** 관리자 페이지에 보일 정답과 풀이. 공개 저장소에는 두지 않으므로 없을 수도 있다 */
function readNotes(path: string): TeacherNotes {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as TeacherNotes;
  } catch {
    console.log('교사용 풀이 파일이 없어 관리자 페이지에 정답과 지도 질문이 나오지 않습니다. 나머지는 그대로 쓸 수 있습니다.');
    return {};
  }
}

/** 학생 노트북이 접속할 수 있는 이 컴퓨터의 주소. 가상 네트워크는 뺀다 */
function lanHosts(): string[] {
  const virtual = /vethernet|virtualbox|vmware|wsl|docker|hyper-v|loopback|tailscale|zerotier|vpn|bluetooth/i;
  const rank = (name: string, ip: string) => (/wi-?fi|wlan|무선/i.test(name) ? 0 : 1) + (ip.startsWith('192.168.') ? 0 : 2);
  return Object.entries(networkInterfaces())
    .flatMap(([name, list]) => (list ?? []).filter((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.') && !virtual.test(name)).map((a) => ({ ip: a.address, rank: rank(name, a.address) })))
    .sort((a, b) => a.rank - b.rank)
    .map((a) => a.ip);
}
let hostCache = { at: 0, list: [] as string[] };
const addresses = (port: number) => {
  // 켠 뒤에 와이파이를 바꿔도 새 주소가 보이도록 가끔 다시 읽는다
  if (Date.now() - hostCache.at > 5000) hostCache = { at: Date.now(), list: lanHosts() };
  return hostCache.list.map((ip) => `http://${ip}${port === 80 ? '' : `:${port}`}`);
};

const storage = new Storage(resolve(values.data));
const room: Room = new Room(
  { now: Date.now, secret: () => randomBytes(24).toString('base64url'), app: __BUILD__, dirty: () => storage.schedule(() => room.toFile()) },
  storage.load(),
);
const pin = storage.pin();
let port = Number(values.port);
const server = createClassServer({
  room, storage, pin, notes: readNotes(resolve(values.notes)), key: randomBytes(24).toString('base64url'), appDir: resolve(values.app), adminDir: resolve(values.admin), addresses: () => addresses(port), now: Date.now,
});

let tries = 0;
server.on('error', (err: NodeJS.ErrnoException) => {
  if ((err.code === 'EADDRINUSE' || err.code === 'EACCES') && tries < 10) {
    console.log(`${port}번 자리를 다른 프로그램이 쓰고 있어 ${port + 1}번으로 엽니다. 수업 서버를 이미 켜 두었다면 이 창은 닫으세요.`);
    tries++;
    port++;
    server.listen(port, '0.0.0.0');
    return;
  }
  console.error('수업 서버를 켜지 못했습니다:', err.message);
  process.exit(1);
});
server.on('listening', () => {
  const list = addresses(port);
  const admin = `http://localhost:${port}/admin/`;
  const line = '─'.repeat(58);
  console.log([
    '', line, '  별 헤는 밤 · 가상 천문대  수업 서버', line,
    '  학생이 칠 주소', ...(list.length ? list.map((a) => `      ${a}`) : ['      (연결된 네트워크가 없습니다. 와이파이나 공유기에 연결하세요)']),
    '', `  관리자 페이지   ${admin}`, `  관리자 번호     ${pin}`, `  기록 폴더       ${storage.dir}`, line,
    '  이 창을 닫으면 수업 서버가 꺼집니다. 수업이 끝날 때까지 열어 두세요.', '',
  ].join('\n'));
  if (!values['no-open']) openBrowser(`${admin}#pin=${pin}`);
});
server.listen(port, '0.0.0.0');

function openBrowser(url: string): void {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] as const : process.platform === 'darwin' ? ['open', [url]] as const : ['xdg-open', [url]] as const;
  spawn(cmd, [...args], { stdio: 'ignore', detached: true }).on('error', () => console.log('브라우저가 열리지 않으면 위의 관리자 페이지 주소를 직접 여세요.')).unref();
}

function stop(): void {
  storage.flush();
  process.exit(0);
}
// 창을 닫거나 Ctrl+C를 눌러도 마지막 기록까지 저장한다
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, stop);
process.on('uncaughtException', (err) => {
  console.error('예상하지 못한 오류 (서버는 계속 돕니다)', err);
});
