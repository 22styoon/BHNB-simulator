// 인터넷 수업 전체 점검: npm run check:online
// 진짜 Workers 실행기(wrangler dev, 이 컴퓨터 안에서만)에 수업 서버를 켜고, 웹에 올릴 앱을 다른 주소에 띄운 다음,
// 진짜 브라우저로 강사·조교·학생을 함께 움직인다. 인터넷에는 아무것도 올리지 않는다.
//   --shots 폴더   화면을 찍어 그 폴더에 둔다 (눈으로 보는 확인용)
import { spawn, execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import puppeteer from 'puppeteer-core';
import { buildLabel } from './build-label.mjs';

const { values: opt } = parseArgs({ options: { shots: { type: 'string' }, port: { type: 'string', default: '8797' } } });
const root = fileURLToPath(new URL('../', import.meta.url));
const BROWSER = [
  process.env.BROWSER_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
].find((p) => p && existsSync(p));
if (!BROWSER) {
  console.error('크롬이나 엣지를 찾지 못했습니다. BROWSER_PATH로 알려 주세요.');
  process.exit(1);
}
const API = `http://localhost:${opt.port}`;
const PASS = 'check-online-lead-pass';
const tmp = mkdtempSync(join(tmpdir(), 'bhnb-online-'));
const downloads = join(tmp, 'downloads');
mkdirSync(downloads);
if (opt.shots) mkdirSync(opt.shots, { recursive: true });

let passed = 0;
const failures = [];
const problems = [];
function check(ok, name, detail = '') {
  if (ok) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failures.push(name);
    console.log(`  ✗ ${name}${detail ? ` (${detail})` : ''}`);
  }
}
const section = (name) => console.log(`\n${name}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- 빌드: 이 점검용 주소가 들어간 앱이 dist/에 남아 배포되지 않게 임시 폴더로 옮기고, 있던 dist/는 되돌린다 ----------
const env = { ...process.env, BHNB_CLASS_SERVER: API, WRANGLER_SEND_METRICS: 'false' };
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const build = (script) => execFileSync(npm, ['run', script], { cwd: root, env, stdio: ['ignore', 'ignore', 'inherit'], shell: process.platform === 'win32' });
console.log('앱과 수업 서버를 빌드하는 중…');
const dist = join(root, 'dist');
const site = join(tmp, 'site');
const before = join(tmp, 'dist-before');
if (existsSync(dist)) cpSync(dist, before, { recursive: true });
try {
  build('build');
  cpSync(dist, site, { recursive: true });
} finally {
  rmSync(dist, { recursive: true, force: true });
  if (existsSync(before)) cpSync(before, dist, { recursive: true });
}
build('build:cloud');
// 실제로는 앱과 수업 서버를 서로 다른 커밋에서 빌드한다. 서버의 버전 글자만 바꿔 같은 처지로 만든다
const worker = join(root, 'cloud', 'dist', 'worker.js');
const label = buildLabel();
if (!readFileSync(worker, 'utf8').includes(label)) throw new Error('수업 서버에서 버전 글자를 찾지 못했습니다');
writeFileSync(worker, readFileSync(worker, 'utf8').replaceAll(label, '다른 커밋의 서버'));

// ---------- 앱: GitHub Pages처럼 하위 주소에 ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8' };
const pages = createServer((req, res) => {
  let path = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/BHNB-simulator/, '');
  if (path.endsWith('/')) path += 'index.html';
  const file = join(site, path);
  if (path.includes('..') || !existsSync(file) || !statSync(file).isFile()) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((r) => pages.listen(0, 'localhost', r));
const APP = `http://localhost:${pages.address().port}/BHNB-simulator/`;

// ---------- 수업 서버 ----------
async function startServer() {
  const child = spawn(process.execPath, [join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js'), 'dev', '-c', 'cloud/wrangler.jsonc', '--port', opt.port, '--persist-to', join(tmp, 'state'), '--var', `LEAD_PASS:${PASS}`, '--log-level', 'warn'],
    { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
  const note = (t) => /error|오류/i.test(t) && problems.push(`서버: ${t.trim().slice(0, 300)}`);
  child.stdout.setEncoding('utf8').on('data', note);
  child.stderr.setEncoding('utf8').on('data', note);
  for (let i = 0; i < 200; i++) {
    if (await fetch(API).then((r) => r.ok, () => false)) return child;
    await sleep(150);
  }
  throw new Error('수업 서버가 켜지지 않았습니다');
}
const stopServer = (child) => new Promise((r) => {
  child.once('exit', r);
  // wrangler가 따로 띄운 실행기까지 함께 끈다
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/t', '/f']);
  else process.kill(-child.pid, 'SIGTERM');
});
let server = await startServer();

const browser = await puppeteer.launch({ executablePath: BROWSER, headless: true, args: ['--use-angle=default', '--enable-gpu', '--ignore-gpu-blocklist', '--hide-scrollbars'] });
async function open(url, { width = 1366, height = 768, name, before }) {
  const context = await browser.createBrowserContext({ downloadBehavior: { policy: 'allow', downloadPath: downloads } });
  const page = await context.newPage();
  await page.setViewport({ width, height });
  if (before) await page.evaluateOnNewDocument(before);
  page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  page.on('console', (m) => {
    // 서버를 일부러 끄는 동안의 연결 실패, 일부러 틀린 코드와 암호는 문제로 세지 않는다
    if (m.type() === 'error' && !/Failed to load resource|ERR_CONNECTION|WebSocket connection/.test(m.text())) problems.push(`${name}: ${m.text()}`);
  });
  await page.goto(url);
  return page;
}
const shot = async (page, name) => opt.shots && page.screenshot({ path: join(opt.shots, `${name}.png`) });
const until = (page, fn, ms = 6000, ...args) => page.waitForFunction(fn, { timeout: ms, polling: 30 }, ...args).then(() => true, () => false);
const press = (page, label, within = 'body') => page.evaluate((text, sel) => {
  const b = [...document.querySelectorAll(sel)].flatMap((x) => [...x.querySelectorAll('button')]).find((x) => x.textContent.trim().startsWith(text) && x.getClientRects().length);
  if (!b) throw new Error(`버튼 없음: ${text}`);
  b.click();
}, label, within);
const fill = async (page, sel, v) => {
  await page.$eval(sel, (el) => (el.value = ''));
  await page.type(sel, v);
};
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1);
const has = (page, sel, text, ms) => until(page, (s, t) => document.querySelector(s)?.innerText.includes(t), ms, sel, text);
const waitFile = async (re) => {
  for (let i = 0; i < 100; i++) {
    const f = readdirSync(downloads).find((n) => re.test(n) && !n.endsWith('.crdownload'));
    if (f) return join(downloads, f);
    await sleep(50);
  }
  return null;
};
const postJson = async (path, body, key) => {
  const res = await fetch(`${API}/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
/** 조작한 때부터 화면이 바뀔 때까지 걸린 시간 */
async function timed(act, seen) {
  const t = performance.now();
  await act();
  const ok = await seen();
  return { ok, ms: Math.round(performance.now() - t) };
}

try {
  section('수업 열기');
  const desk = await open(APP, { name: '강사' });
  await desk.waitForSelector('.home-staff');
  await desk.click('.home-staff');
  await desk.waitForSelector('#gate:not([hidden])');
  check(desk.url() === `${APP}admin/`, '첫 화면의 [강사·조교 들어가기]로 관리자 페이지에');
  await desk.click('#gate .to-lesson');
  await desk.waitForSelector('.home-staff');
  check(desk.url().startsWith(APP) && !desk.url().includes('admin'), '로그인 전에도 [수업 화면으로] 나갈 수 있음');
  await desk.click('.home-staff');
  await desk.waitForSelector('#gate:not([hidden])');
  await shot(desk, 'gate');
  await fill(desk, '#new-title', '4회차 적도좌표계');
  await fill(desk, '#new-pass', 'wrong-pass-000000');
  await fill(desk, '#new-name', '김강사');
  await press(desk, '수업 열기', '#open-class');
  check(await has(desk, '#gate .problem', '맞지 않습니다'), '틀린 강사 암호로는 수업을 못 엶');
  await fill(desk, '#new-pass', PASS);
  await press(desk, '수업 열기', '#open-class');
  check(await until(desk, () => !document.querySelector('#app').hidden, 10_000), '강사 암호로 수업을 엶');
  const CODE = (await desk.$eval('#address b', (b) => b.textContent)).replace(/\s/g, '');
  check(/^\d{8}$/.test(CODE), `수업 코드 여덟 자리: ${CODE}`);
  check(await has(desk, '#groups', '아직 들어온 학생이 없습니다'), '아무도 없을 때 안내');
  await shot(desk, 'lead-empty');
  await desk.click('#address');
  check(await desk.$eval('dialog.board', (d) => d.innerText.includes('BHNB-simulator') && /\d{4} \d{4}/.test(d.innerText)), '수업 코드를 크게 보이기');
  await shot(desk, 'board');
  await press(desk, '닫기', 'dialog.board');
  check(!(await desk.evaluate((p) => JSON.stringify({ ...localStorage, ...sessionStorage }).includes(p), PASS)), '강사 암호를 컴퓨터에 남기지 않음');
  await desk.click('#to-lesson');
  await desk.waitForSelector('.home-staff');
  const back = (await desk.$eval('.home-staff', (x) => x.textContent)).replace(/\s/g, '');
  check(back === `수업관리로돌아가기수업코드${CODE}`, '[수업 화면으로] 나가면 첫 화면에 돌아가기 버튼이 보임', back);
  await shot(desk, 'lead-in-lesson');
  await press(desk, '그냥 둘러보기', '#home');
  check(await until(desk, () => !document.querySelector('#home').open && location.hash === '#free'), '강사도 등록하지 않고 수업 화면을 둘러봄');
  await desk.click('#home-button');
  await desk.click('.home-staff');
  check(await until(desk, (c) => !document.querySelector('#app').hidden && document.querySelector('#address b').textContent.replace(/\s/g, '') === c, 10_000, CODE), '다시 로그인하지 않고 같은 수업으로 돌아옴');

  section('학생이 수업 코드로 들어오기');
  const a = await open(APP, { name: '학생 별하나' });
  await a.waitForSelector('#home-code');
  await shot(a, 'student-home');
  check(await has(a, '.home-form .home-small', '수업 코드 없이 시작하면'), '코드 칸이 비었을 때 인터넷 수업이 안 되는 것처럼 말하지 않음');
  await a.select('#home-group', '3');
  await a.type('#home-name', '별하나');
  await a.type('#home-code', '1234');
  check(await has(a, '.home-form .home-small', '인터넷의 수업 서버를 거쳐'), '코드를 쓰면 기록이 수업 서버로 간다고 알림');
  await press(a, '수업에 들어가기', '.home-form');
  check(await has(a, '.home-problem', '여덟 자리'), '자릿수가 모자라면 알려 줌');
  await fill(a, '#home-code', '10000000' === CODE ? '10000001' : '10000000');
  await press(a, '수업에 들어가기', '.home-form');
  check(await has(a, '.home-problem', '그 코드의 수업이 없어요'), '없는 코드를 알려 줌');
  await fill(a, '#home-code', `${CODE.slice(0, 4)} ${CODE.slice(4)}`);
  await shot(a, 'student-home-code');
  await press(a, '수업에 들어가기', '.home-form');
  check(await has(a, '.home-student', '3조 별하나'), '코드를 띄어 써도 들어감');
  check(await a.$eval('.home-staff', (x) => x.hidden), '들어온 학생에게는 강사 버튼이 없음');
  check(await has(a, '.cls-link', '선생님과 연결됨'), '맨 위 줄에 연결 상태');
  check(await has(desk, '#groups', '별하나'), '강사 화면에 나타남');

  const b = await open(`${APP}?class=${CODE}`, { name: '학생 김은하', width: 390, height: 844 });
  await b.waitForSelector('dialog.cls-gate[open]');
  check((await b.$eval('#cls-code', (x) => x.value)).replace(' ', '') === CODE, '학생용 링크로 열면 코드가 채워져 있음');
  await shot(b, 'student-link-phone');
  await b.select('#cls-group', '3');
  await b.type('#cls-name', '김은하');
  await press(b, '들어가기', '.cls-form');
  check(await until(b, () => !document.querySelector('#class-strip').hidden), '휴대폰 너비에서 링크로 들어감');
  check(await fits(b) && (await fits(a)), '가로 넘침 없음');
  const small = await open(APP, { name: '휴대폰 첫 화면', width: 360, height: 740 });
  await small.waitForSelector('.home-staff');
  check(await fits(small) && (await small.$eval('.home-staff', (x) => x.getBoundingClientRect().height >= 44)), '휴대폰 첫 화면에서도 강사 버튼이 누르기 좋은 크기');
  await small.$eval('.home-staff', (x) => x.scrollIntoView({ block: 'end' }));
  await shot(small, 'home-phone');
  await small.goto(pathToFileURL(join(site, 'BHNB-simulator.html')).href);
  await small.waitForSelector('#home-code');
  check(!(await small.$('.home-staff')), '파일로 연 앱에는 강사 버튼이 없음');
  await small.close();

  section('조교가 링크로 들어오기');
  await desk.click('[data-tab=records]');
  await desk.waitForSelector('#staff-box code');
  await shot(desk, 'lead-records');
  const taKey = (await desk.$eval('#staff-box code', (x) => x.textContent)).replace(/-/g, '');
  const ta = await open(`${APP}admin/#c=${CODE}&k=${taKey}`, { name: '조교', width: 390, height: 844 });
  await ta.waitForSelector('#in-name');
  check(!ta.url().includes(taKey), '주소창에서 조교 코드를 지움');
  await shot(ta, 'ta-gate-phone');
  await ta.type('#in-name', '박조교');
  await press(ta, '들어가기', '#enter-class');
  check(await has(ta, '#groups', '별하나', 8000), '조교 휴대폰에서 학생이 보임');
  check(await fits(ta), '조교 휴대폰에서 가로 넘침 없음');
  check(await has(desk, '#staff-box', '박조교'), '강사 화면에 조교가 보임');
  await ta.click('[data-tab=records]');
  check(await ta.evaluate(() => !document.querySelector('#staff-box').innerText.includes('조교 코드') && document.querySelector('#finish-box').hidden), '조교에게는 조교 코드와 수업 마치기가 없음');
  await ta.click('[data-tab=students]');

  section('실시간으로 조작하기');
  await sleep(500);
  await desk.click('[data-tab=students]');
  await desk.select('#activity', 'B/bench');
  let t = await timed(() => desk.click('#open'), () => until(a, () => location.hash === '#B/bench'));
  check(t.ok && t.ms < 1200, `강사가 연 활동으로 바로 옮겨 감 (${t.ms} ms)`);
  check(await until(b, () => location.hash === '#B/bench'), '다른 학생도 옮겨 감');
  t = await timed(() => ta.click('#pause'), () => until(a, () => document.querySelector('dialog.cls-pause').open));
  check(t.ok && t.ms < 1200, `조교가 학생 화면을 멈춤 (${t.ms} ms)`);
  check(await until(desk, () => document.querySelector('#now-open').innerText.includes('박조교: 학생 화면을 멈췄습니다')), '누가 멈췄는지 강사 화면에 나옴');
  await desk.click('#pause');
  check(await until(a, () => !document.querySelector('dialog.cls-pause').open), '강사가 멈춤을 풂');
  t = await timed(() => press(a, '도와주세요', '.class-strip'), () => has(ta, '#groups', '도움 요청'));
  check(t.ok && t.ms < 1200, `도움 요청이 조교에게 바로 보임 (${t.ms} ms)`);
  await press(ta, '별하나', '#groups');
  await ta.waitForSelector('#detail:not([hidden])');
  await press(ta, '내가 맡기', '#detail');
  check(await has(desk, '#groups', '박조교 가는 중'), '누가 가는지 강사 화면에 보임');
  check(await has(a, '.cls-help-note', '박조교 선생님이 가고 있어요'), '학생에게도 보임');
  await shot(a, 'student-help');
  await shot(desk, 'lead-help');
  await shot(ta, 'ta-detail-phone');
  await press(ta, '도움 완료', '#detail');
  check(await until(a, () => document.querySelector('.cls-help').getAttribute('aria-pressed') === 'false'), '[도움 완료]를 누르면 풀림');
  await ta.evaluate(() => document.querySelector('#detail button[data-key=close]').click());

  section('학생이 고르는 답 지켜보기');
  await desk.select('#activity', 'mission/coord-01');
  await desk.click('#open');
  await until(a, () => location.hash === '#mission/coord-01');
  await press(a, '시작하기', '#mission-panel');
  const set = (page, sel, v) => page.$eval(sel, (el, text) => {
    el.value = text;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, v);
  await set(a, '#mission-panel input[type=range]', '50');
  check(!(await a.$('#mission-panel textarea')), '미션에 글을 쓰는 칸이 없음');
  await press(a, '적위의 부호(+)를 보고 정했어요', '#mission-panel');
  await press(desk, '별하나', '#groups');
  check(await has(desk, '#detail', '적위의 부호(+)를 보고 정했어요', 8000), '고르는 중인 근거가 보임');
  check(await has(desk, '#detail', '남쪽 하늘, 고도 약 50°'), '표시하는 중인 예측 자리도 보임');
  check(!(await desk.$eval('#detail', (d) => d.innerText)).includes('앱 버전이 다름'), '앱과 서버를 다른 커밋에서 빌드해도 새로 고치라고 하지 않음');
  await shot(desk, 'lead-detail');

  section('WebSocket을 막은 학교망');
  const c = await open(`${APP}?class=${CODE}`, { name: '막힌 학생', before: () => {
    window.WebSocket = class {
      constructor() {
        throw new Error('막힘');
      }
    };
  } });
  await c.waitForSelector('dialog.cls-gate[open]');
  await c.type('#cls-name', '이오로라');
  await press(c, '들어가기', '.cls-form');
  check(await until(c, () => !document.querySelector('#class-strip').hidden && location.hash === '#mission/coord-01'), '요청 하나씩으로도 들어와 활동이 열림');
  await desk.click('#pause');
  check(await until(c, () => document.querySelector('dialog.cls-pause').open, 12_000), '조금 늦지만 화면 멈추기도 됨');
  await desk.click('#pause');

  section('한 반 40명이 한 시간 쓸 때');
  const fakes = [];
  for (let i = 0; i < 37; i++) {
    const r = await postJson(`c/${CODE}/join`, { protocol: 1, group: (i % 10) + 1, name: `모의${i + 1}`, device: { app: 't', browser: '모의', width: 1, height: 1, webgl: true, storage: true } });
    const f = { token: r.body.token, ws: new WebSocket(`${API.replace('http', 'ws')}/c/${CODE}/ws`), got: 0, pushes: 0, slow: 0 };
    f.ready = new Promise((done, no) => {
      f.ws.onopen = done;
      f.ws.onerror = () => no(new Error('모의 학생의 실시간 연결이 끊겼습니다'));
    });
    f.ready.catch(() => {});
    f.ws.onmessage = (e) => {
      if (String(e.data).includes('push')) f.pushes++;
      else {
        f.got++;
        f.slow = Math.max(f.slow, performance.now() - f.at);
      }
    };
    fakes.push(f);
  }
  let rate = 0;
  const send = (f) => {
    rate++;
    f.at = performance.now();
    f.ws.send(JSON.stringify({ n: rate, path: 'beat', body: { token: f.token, screen: 'mission/coord-01', hidden: false, idleSec: 1, help: { on: false, seq: 0 }, runs: [], labs: [] } }));
  };
  await Promise.all(fakes.map((f) => f.ready));
  fakes.forEach(send);
  const pump = setInterval(() => fakes.forEach(send), 3000);
  check(await until(desk, () => document.querySelectorAll('#groups button.row').length === 40, 8000), '강사 화면에 40명');
  await sleep(6500);
  check(fakes.every((f) => f.got >= 3), `37명이 함께 보내도 답이 옴 (가장 늦은 답 ${Math.round(Math.max(...fakes.map((f) => f.slow)))} ms)`);
  await press(desk, '닫기', '#detail');
  await shot(desk, 'lead-40');
  await desk.select('#activity', 'celestial');
  await desk.click('#open');
  await sleep(600);
  check(fakes.every((f) => f.pushes >= 1), '활동을 열면 40명 모두에게 알림이 감');
  const perHour = 40 * (3600 / 3) / 20;
  check(perHour < 100_000 / 10, `WebSocket 소식은 20개가 요청 하나: 40명이 한 시간에 약 ${perHour}건 (무료 한도 하루 100,000건)`);

  section('새 학생 그만 받기, 조교 내보내기');
  await desk.click('[data-tab=records]');
  await press(desk, '새 학생 그만 받기', '#staff-box');
  check(await has(desk, '#staff-box', '새 학생은 들어올 수 없습니다'), '문을 닫음');
  const late = await postJson(`c/${CODE}/join`, { protocol: 1, name: '낯선이' });
  check(late.status === 403 && late.body.error === 'entry-closed', '새 학생은 못 들어옴');
  await press(desk, '새 학생 다시 받기', '#staff-box');
  await sleep(300);
  const x = await desk.evaluateHandle(() => [...document.querySelectorAll('.people li')].find((l) => l.innerText.includes('박조교')).querySelector('button'));
  await x.click();
  await shot(desk, 'lead-remove-ta');
  await press(desk, '내보내기', 'dialog[open]');
  check(await has(ta, '#gate', '다시 들어와 주세요', 8000), '뺀 조교의 화면이 닫힘');
  check((await postJson(`c/${CODE}/admin/login`, { key: taKey, name: '박조교' })).status === 401, '옛 조교 코드로 다시 못 들어옴');
  await ta.evaluate((c, k) => (location.hash = `#c=${c}&k=${k}`), CODE, taKey);
  check(await until(ta, () => document.querySelector('#gate .code') && location.hash === ''), '열어 둔 관리자 페이지에 링크를 붙여 넣어도 읽음');
  await fill(ta, '#in-name', '박조교');
  await press(ta, '들어가기', '#enter-class');
  check(await has(ta, '#gate .problem', '새 링크를 받으세요'), '바뀐 링크라고 알려 줌');

  section('수업 서버가 꺼졌다 켜져도');
  clearInterval(pump);
  await stopServer(server); // 조교를 뺀 바로 뒤: 모아 쓰기 전에 꺼진 것과 같다
  check(await until(a, () => /연결이 끊겼어요/.test(document.querySelector('.cls-link').textContent), 15_000), '학생 화면에 끊김 안내');
  check(await until(desk, () => !document.querySelector('#banner').hidden && /인터넷을 확인/.test(document.querySelector('#banner').textContent), 15_000), '강사 화면에 끊김 안내');
  await desk.evaluate(() => document.querySelector('[data-tab=students]').click());
  await a.reload();
  check(await until(a, () => !document.querySelector('#class-strip').hidden && document.querySelector('.cls-who').textContent === '3조 별하나' && /연결이 끊겼어요/.test(document.querySelector('.cls-link').textContent) && location.hash === '#celestial', 15_000), '끊긴 사이에 새로 고쳐도 하던 수업에 그대로 들어와 있음');
  await shot(a, 'student-reload-offline');
  await desk.reload();
  check(await has(desk, '#gate', '다시 연결하고 있습니다', 15_000), '끊긴 사이에 관리자 페이지를 새로 고쳐도 로그아웃되지 않음');
  await shot(desk, 'lead-waiting');
  server = await startServer();
  check(await has(a, '.cls-link', '선생님과 연결됨', 70_000), '새로 고친 학생도 저절로 다시 이어짐');
  check(await has(c, '.cls-link', '선생님과 연결됨', 70_000), '새로 고치지 않은 학생은 저절로 다시 이어짐');
  check(await until(desk, () => document.querySelector('#banner').hidden && document.querySelectorAll('#groups button.row').length === 40, 70_000), '강사도 다시 로그인하지 않고 40명이 그대로');
  check((await postJson(`c/${CODE}/admin/login`, { key: taKey, name: '박조교' })).status === 401, '조금 전에 뺀 조교는 되살아나지 않음');
  await desk.click('[data-tab=records]');
  await desk.waitForSelector('.people');
  check(!(await desk.$eval('.people', (e) => e.textContent)).includes('박조교'), '함께 관리하는 사람에도 없음');
  await desk.click('[data-tab=students]');
  await press(desk, '별하나', '#groups');
  check(await has(desk, '#detail', '적위의 부호(+)를 보고 정했어요'), '학생이 고른 근거도 그대로');

  section('새로 고침과 나가기');
  await b.reload();
  check(await until(b, () => !document.querySelector('#class-strip').hidden && document.querySelector('.cls-who').textContent === '3조 김은하' && document.querySelector('.cls-link').textContent === '선생님과 연결됨', 10_000), '새로 고쳐도 코드와 이름을 묻지 않음');
  await desk.reload();
  check(await until(desk, () => !document.querySelector('#app').hidden, 10_000), '강사도 새로 고쳐서 이어짐');
  await b.close();
  check(await until(desk, () => /김은하\s*나감/.test(document.querySelector('#groups').innerText), 10_000), '탭을 닫으면 나감으로 보임');

  section('수업 마치기');
  await desk.click('[data-tab=records]');
  await press(desk, '학생용 파일 만들기', '#records');
  check(!!(await waitFile(/수업용.*\.html$/)), '인터넷 없이 쓸 학생용 파일도 만들어짐');
  await press(desk, '수업 마치기', '#finish-box');
  await desk.waitForSelector('dialog[open]');
  const all = await waitFile(/전체기록.*\.json$/);
  const text = all ? readFileSync(all, 'utf8') : '';
  check(JSON.parse(text || '{"students":[]}').students.length === 40 && !/token/i.test(text), '지우기 전에 전체 기록이 파일로 저장됨 (열쇠는 빠짐)');
  await shot(desk, 'lead-finish');
  // 강사가 파일을 확인하는 사이에 학생이 마지막 답을 낸다
  const at = new Date().toISOString();
  const lateAnswer = await postJson(`c/${CODE}/beat`, { token: fakes[0].token, screen: 'C/measure', labs: [{ format: 'bhnb-lab-record', recordId: 'late', lab: 'photometry', title: '측광', status: 'completed', startedAt: at, updatedAt: at, actual: '마지막에 낸 답' }] });
  check(lateAnswer.status === 200, '확인하는 사이에 답이 들어옴');
  await press(desk, '지우고 수업 마치기', 'dialog[open]');
  check(await has(desk, '#gate', '수업을 마쳤습니다', 8000), '강사 화면은 첫 화면으로');
  check(await desk.evaluate(() => !sessionStorage.getItem('bhnb.admin.key') && !sessionStorage.getItem('bhnb.admin.code')), '마치면 이 탭에 열쇠가 남지 않음');
  const savedAll = () => readdirSync(downloads).filter((f) => /전체기록.*\.json$/.test(f)).some((f) => readFileSync(join(downloads, f), 'utf8').includes('마지막에 낸 답'));
  for (let i = 0; i < 40 && !savedAll(); i++) await sleep(50);
  check(savedAll(), '그 답도 지우기 전에 파일로 저장됨');
  check(await until(a, () => document.querySelector('#home').open && !document.querySelector('.home-form').hidden, 12_000), '학생 화면도 첫 화면으로');
  check(await a.evaluate(() => document.querySelector('#home-name').value === '' && document.querySelector('#home-code').value === ''), '다음 학생에게 앞 학생의 이름과 코드가 남지 않음');
  check(await a.evaluate(() => [...document.querySelectorAll('[data-module]')].every((x) => !x.disabled) && !document.querySelector('#home-button').disabled && !document.body.hasAttribute('data-class-locked')), '잠긴 채 끝난 수업의 잠금이 풀림');
  await shot(a, 'student-over');
  check((await postJson(`c/${CODE}/join`, { protocol: 1, name: '가' })).body.error === 'no-class', '그 코드는 없는 수업이 됨');
  check(await a.evaluate(() => JSON.stringify({ ...localStorage }).includes('\\"basis\\":\\"sign\\"')), '학생 노트북의 기록은 남아 있음');
  for (const f of fakes) f.ws.close();

  section('같은 노트북을 쓰는 다음 반');
  const next = (await postJson('classes', { pass: PASS, title: '다음 반', name: '김강사' })).body;
  await a.reload();
  check(await until(a, () => document.querySelector('#home').open && document.querySelector('.home-student').hidden), '새로 고쳐도 앞 학생의 이름으로 들어가지 않음');
  await a.type('#home-name', '혼자한학생');
  await press(a, '학생으로 시작하기', '.home-form');
  await has(a, '.home-student', '혼자한학생');
  await a.goto('about:blank');
  await a.goto(`${APP}?class=${next.code}`);
  check(await until(a, () => document.querySelector('dialog.cls-gate').open && document.querySelector('#cls-name').value === '') && (await a.$eval('#cls-code', (x) => x.value)).replace(' ', '') === next.code, '다음 반 링크를 열면 그 수업의 들어오기 창이 빈 이름으로 나옴');
  await a.type('#cls-name', '새학생');
  await press(a, '들어가기', '.cls-form');
  check(await has(a, '.cls-link', '선생님과 연결됨'), '다음 반에 들어감');
  await a.evaluate(() => {
    location.hash = '#mission/coord-01';
  });
  await a.waitForFunction(() => window.sim.missions.activeId === 'coord-01');
  await a.evaluate(() => {
    window.sim.missions.begin('새학생');
    window.sim.missions.debugJump('record', 130);
  });
  check(await has(a, '#mission-panel', '선생님께 기록을 보냈어요', 9000), '마지막 화면에 보냈다고 나옴');
  check(!(await a.$eval('#mission-panel', (x) => x.innerText)).includes('이 컴퓨터에만 저장'), '보낸 기록을 두고 이 컴퓨터에만 저장된다고 하지 않음');
  const sent = (await postJson(`c/${next.code}/admin/state`, {}, next.token)).body;
  check(sent.students.length === 1 && JSON.stringify(sent.records).includes('새학생') && !JSON.stringify(sent).includes('별하나'), '다음 반에는 새 학생의 기록만 감');
  await press(a, '나가기', '.class-strip');
  await press(a, '나가기', 'dialog.cls-bye');
  check(await until(a, () => document.querySelector('dialog.cls-gate').open && document.querySelector('#cls-name').value === '' && document.querySelector('#cls-code').value !== ''), '나가면 이름은 비고 수업 코드만 남음');

  // 한 페이지에서 두 학생이 차례로: 앞 학생이 하던 관측 과제가 다음 학생의 것이 되지 않는다
  const joinGate = async (name) => {
    await a.waitForSelector('dialog.cls-gate[open]');
    await fill(a, '#cls-name', name);
    await press(a, '들어가기', '.cls-form');
    return until(a, (n) => !document.querySelector('#class-strip').hidden && document.querySelector('.cls-who').textContent === n && document.querySelector('.cls-link').textContent === '선생님과 연결됨', 10_000, name);
  };
  const openTask = async () => {
    await a.evaluate(() => (location.hash = '#B/eyepiece'));
    await a.waitForSelector('#workspace-b:not([hidden]) .mission-card');
    await a.$eval('#workspace-b .mission-card', (d) => (d.open = true));
  };
  await joinGate('가학생');
  await openTask();
  await press(a, '과제 시작', '#workspace-b');
  // 예측과 근거를 고른다 (글을 쓰는 칸은 없다). 고른 근거의 글이 앞 학생의 표시가 된다
  const reasonText = await a.evaluate(() => {
    const box = document.querySelector('#workspace-b .mission-body');
    box.querySelector('input[data-key=predictChoice]').click();
    const reason = box.querySelector('input[data-key=predictReason]');
    reason.click();
    return reason.parentElement.textContent.trim();
  });
  check(!!reasonText && !(await a.$('#workspace-b .mission-body textarea, #workspace-b .mission-body input[type=text]')), '관측 과제도 근거를 고름 (글 칸 없음)');
  await press(a, '예측 정하고', '#workspace-b');
  const stateOf = async () => (await postJson(`c/${next.code}/admin/state`, {}, next.token)).body;
  const labsOf = async (name) => {
    const st = await stateOf();
    return JSON.stringify(st.records.find((r) => r.id === st.students.find((s) => s.name === name)?.id)?.labs ?? []);
  };
  for (let i = 0; i < 40 && !(await labsOf('가학생')).includes(reasonText); i++) await sleep(100);
  check((await labsOf('가학생')).includes(reasonText), '앞 학생의 과제가 앞 학생의 기록으로 감');
  await press(a, '나가기', '.class-strip');
  await until(a, () => !document.querySelector('.cls-erase input').disabled);
  await a.click('.cls-erase input');
  await press(a, '나가기', 'dialog.cls-bye');
  check(await joinGate('나학생'), '같은 페이지에서 다음 학생이 들어감');
  await openTask();
  await sleep(1200);
  check(!(await a.$eval('#workspace-b', (x) => x.innerText)).includes('내 예측') && !(await labsOf('나학생')).includes(reasonText) && !(await a.evaluate(() => JSON.stringify({ ...localStorage }))).includes('가학생'), '앞 학생의 과제와 답이 다음 학생에게 보이지도 가지도 않음');

  // 링크로 연 탭에서 그 수업이 끝난 뒤 다른 수업에 들어가면, 새로 고쳐도 새 수업에 있다
  const third = (await postJson('classes', { pass: PASS, title: '셋째 반', name: '김강사' })).body;
  const st = await stateOf();
  await postJson(`c/${next.code}/admin/finish`, { close: true, epoch: st.epoch, rev: st.rev }, next.token);
  check(await until(a, () => document.querySelector('#home').open && !document.querySelector('.home-form').hidden && !location.search.includes('class'), 12_000), '끝난 수업의 코드가 주소에서 빠짐');
  await fill(a, '#home-name', '다학생');
  await fill(a, '#home-code', third.code);
  await press(a, '수업에 들어가기', '.home-form');
  await until(a, () => document.querySelector('.cls-who').textContent === '다학생' && document.querySelector('.cls-link').textContent === '선생님과 연결됨', 10_000);
  await a.reload();
  check(await until(a, () => document.querySelector('.cls-who').textContent === '다학생' && document.querySelector('.cls-link').textContent === '선생님과 연결됨' && !document.querySelector('dialog.cls-gate').open, 10_000), '새로 고쳐도 새 수업에 그대로 있음');
  const thirdState = (await postJson(`c/${third.code}/admin/state`, {}, third.token)).body;
  check(thirdState.students.map((s) => s.name).join() === '다학생', '새 수업에는 새 학생만 있음');

  // 학생 화면이 꺼져 있는 사이에 같은 코드로 새 수업이 열린 경우
  // 예측 근거를 고른다: 첫 수업에서는 'pole', 새 수업에서는 'zenith'
  const write = (basis) => a.evaluate((b) => {
    const m = window.sim.missions;
    if (!m.run) m.begin('다학생');
    m.setPrediction({ basis: b });
  }, basis);
  const thirdOf = async () => JSON.stringify((await postJson(`c/${third.code}/admin/state`, {}, third.token)).body.records);
  await a.evaluate(() => (location.hash = '#mission/coord-01'));
  await a.waitForFunction(() => window.sim.missions.activeId === 'coord-01');
  await write('pole');
  for (let i = 0; i < 40 && !(await thirdOf()).includes('"basis":"pole"'); i++) await sleep(100);
  await a.goto('about:blank');
  const before = (await postJson(`c/${third.code}/admin/state`, {}, third.token)).body;
  await postJson(`c/${third.code}/admin/finish`, { epoch: before.epoch, rev: before.rev }, third.token);
  await a.goto(`${APP}#mission/coord-01`);
  await until(a, () => document.querySelector('.cls-who')?.textContent === '다학생' && document.querySelector('.cls-link').textContent === '선생님과 연결됨', 10_000);
  await a.evaluate(() => (location.hash = '#mission/coord-01'));
  await a.waitForFunction(() => window.sim.missions.activeId === 'coord-01');
  await write('zenith');
  for (let i = 0; i < 60 && !(await thirdOf()).includes('"basis":"zenith"'); i++) await sleep(100);
  check((await thirdOf()).includes('"basis":"zenith"') && !(await thirdOf()).includes('"basis":"pole"'), '새 수업에는 새로 고른 답만 감');
} catch (err) {
  failures.push(`중간에 멈춤: ${err.message}`);
  console.error(err);
} finally {
  await browser.close();
  await stopServer(server).catch(() => {});
  pages.close();
  // 윈도에서는 꺼진 실행기가 잠깐 저장소 파일을 쥐고 있다: 몇 번 다시 해 보고, 그래도 안 되면 결과는 알린다
  try {
    rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch (err) {
    console.warn(`임시 폴더를 지우지 못했습니다(나중에 지워도 됩니다): ${tmp} · ${err.code ?? err.message}`);
  }
}

if (problems.length) {
  console.log('\n화면·서버 오류');
  for (const p of problems) console.log(`  ! ${p}`);
}
console.log(`\n${failures.length || problems.length ? 'FAIL' : 'PASS'} · 통과 ${passed}${failures.length ? ` · 실패 ${failures.length}: ${failures.join(' | ')}` : ''}${problems.length ? ` · 오류 ${problems.length}` : ''}`);
process.exit(failures.length || problems.length ? 1 : 0);
