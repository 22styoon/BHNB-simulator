// 수업 모드 전체 점검: npm run build:classroom 다음에 npm run check:classroom
// 꾸러미(release/교사용)의 진짜 서버를 켜고, 진짜 브라우저로 학생 탭과 관리자 페이지를 조작하고,
// 모의 학생 37명을 더해 한 반을 채운다. 수업 기록은 임시 폴더에만 쓴다.
//   --shots 폴더   화면을 찍어 그 폴더에 둔다 (눈으로 보는 확인용)
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import puppeteer from 'puppeteer-core';

const { values: opt } = parseArgs({ options: { shots: { type: 'string' }, port: { type: 'string', default: '8127' } } });
const root = fileURLToPath(new URL('../', import.meta.url));
const pack = join(root, 'release', '교사용');
if (!existsSync(join(pack, 'server.mjs'))) {
  console.error('release/교사용이 없습니다. 먼저 npm run build:classroom을 실행하세요.');
  process.exit(1);
}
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

const tmp = mkdtempSync(join(tmpdir(), 'bhnb-class-'));
const dataDir = join(tmp, 'data');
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

// ---------- 서버 ----------
async function startServer() {
  const child = spawn(process.execPath, [join(pack, 'server.mjs'), '--no-open', '--port', opt.port, '--data', dataDir], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.setEncoding('utf8').on('data', (t) => (out += t));
  child.stderr.setEncoding('utf8').on('data', (t) => {
    out += t;
    problems.push(`서버: ${t.trim()}`);
  });
  for (let i = 0; i < 100 && !/관리자 번호\s+\d{6}/.test(out); i++) await sleep(50);
  const pin = /관리자 번호\s+(\d{6})/.exec(out)?.[1];
  const port = /localhost:(\d+)\/admin/.exec(out)?.[1];
  if (!pin || !port) throw new Error(`서버가 켜지지 않았습니다\n${out}`);
  return { child, pin, base: `http://localhost:${port}`, out };
}
const stopServer = (s) => new Promise((r) => {
  s.child.once('exit', r);
  s.child.kill();
});

let server = await startServer();
const BASE = server.base;
const browser = await puppeteer.launch({ executablePath: BROWSER, headless: true, args: ['--use-angle=default', '--enable-gpu', '--ignore-gpu-blocklist', '--hide-scrollbars'] });

async function open(url, { width = 1366, height = 768, name }) {
  const context = await browser.createBrowserContext({ downloadBehavior: { policy: 'allow', downloadPath: downloads } });
  const page = await context.newPage();
  await page.setViewport({ width, height });
  page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  page.on('console', (m) => {
    // 서버를 일부러 끄는 동안의 연결 실패, 일부러 틀린 로그인·이름 겹침은 문제로 세지 않는다
    if (m.type() === 'error' && !/Failed to load resource|ERR_CONNECTION/.test(m.text())) problems.push(`${name}: ${m.text()}`);
  });
  if (url) await page.goto(url);
  return page;
}
const shot = async (page, name) => opt.shots && page.screenshot({ path: join(opt.shots, `${name}.png`) });
const until = (page, fn, ms = 6000, ...args) => page.waitForFunction(fn, { timeout: ms, polling: 50 }, ...args).then(() => true, () => false);
const press = (page, label, within = 'body') => page.evaluate((text, sel) => {
  const boxes = [...document.querySelectorAll(sel)];
  const b = boxes.flatMap((x) => [...x.querySelectorAll('button')]).find((x) => x.textContent.trim().startsWith(text) && x.getClientRects().length);
  if (!b) throw new Error(`버튼 없음: ${text}`);
  b.click();
}, label, within);
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1);
const waitFile = async (re) => {
  for (let i = 0; i < 100; i++) {
    const f = readdirSync(downloads).find((n) => re.test(n) && !n.endsWith('.crdownload'));
    if (f) return join(downloads, f);
    await sleep(50);
  }
  return null;
};

async function join1(page, group, name) {
  await page.waitForSelector('dialog.cls-gate[open]');
  await page.select('#cls-group', String(group));
  await page.$eval('#cls-name', (el) => (el.value = ''));
  await page.type('#cls-name', name);
  await page.click('.cls-form button[type=submit]');
}
const screenOf = (page) => page.evaluate(() => location.hash.slice(1));

// ---------- API ----------
const call = (path, init = {}) => fetch(`${BASE}/api/${path}`, init);
const postJson = (path, body, headers = {}) => call(path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
let key = '';
const admin = async (path, body) => (await postJson(`admin/${path}`, body, { authorization: `Bearer ${key}` })).json();
const state = async () => (await call('admin/state?epoch=&since=0', { headers: { authorization: `Bearer ${key}` } })).json();

try {
  section('서버와 문단속');
  const home = await (await fetch(`${BASE}/`)).text();
  check(home.includes('name="bhnb-class"') && home.includes('&quot;server&quot;'), '학생 화면에 수업 표시가 들어감');
  check((await fetch(`${BASE}/sw.js`)).status === 404, '서비스 워커를 내주지 않음');
  for (const p of ['/server.mjs', '/%2e%2e/server.mjs', '/..%2f설정.json', '/admin/..%5c..%5cserver.mjs', '/data/설정.json']) check((await fetch(BASE + p)).status === 404, `꺼낼 수 없음: ${p}`);
  for (const p of ['admin/state', 'admin/notes']) check((await call(p)).status === 401, `번호 없이 못 봄: ${p}`);
  check((await postJson('admin/class', { paused: true })).status === 401, '번호 없이 조작 못 함');
  check((await call('join', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' })).status === 400, '다른 사이트의 단순 요청을 거절');
  check((await postJson('admin/login', { pin: '000000' === server.pin ? '111111' : '000000' })).status === 401, '틀린 번호 거절');
  key = (await (await postJson('admin/login', { pin: server.pin })).json()).key;
  check(!!key, '맞는 번호로 로그인');

  section('들어오기');
  const desk = await open(`${BASE}/admin/#pin=${server.pin}`, { width: 1366, height: 768, name: '관리자' });
  await desk.waitForSelector('#app:not([hidden])');
  check(!desk.url().includes('pin='), '주소창에서 관리자 번호를 지움');
  check((await desk.$eval('#groups', (e) => e.innerText)).includes('아직 들어온 학생이 없습니다'), '아무도 없을 때 안내');
  await shot(desk, 'admin-empty');
  const a = await open(`${BASE}/`, { name: '학생 별하나' });
  await a.waitForSelector('dialog.cls-gate[open]');
  await shot(a, 'student-gate');
  await a.keyboard.press('Escape');
  await a.keyboard.press('Escape');
  await sleep(100);
  check(await a.$eval('dialog.cls-gate', (d) => d.open), '이름을 쓰기 전에는 Esc로 닫히지 않음');
  check(await a.$eval('.cls-form button[type=submit]', (b) => b.disabled), '이름이 없으면 들어가기가 꺼져 있음');
  check((await a.$$eval('.cls-checks li', (l) => l.map((x) => x.className))).every((c) => c === 'ok'), '노트북 점검 두 가지 통과');
  await join1(a, 3, '별하나');
  check(await until(a, () => !document.querySelector('#class-strip').hidden && !document.querySelector('dialog.cls-gate').open), '들어가기');
  check(await until(a, () => document.querySelector('#home').open && document.querySelector('.home-student').innerText.includes('3조 별하나')), '정해진 활동이 없으면 활동 고르기부터');
  check(await until(a, () => document.querySelector('.cls-who').textContent === '3조 별하나' && document.querySelector('.cls-link').textContent === '선생님과 연결됨'), '맨 위 줄에 이름과 연결 상태');
  check(await until(desk, () => document.querySelector('#groups').innerText.includes('별하나')), '관리자 페이지에 나타남');
  await shot(a, 'student-joined');

  const b = await open(`${BASE}/`, { name: '학생 김은하', width: 1280, height: 720 });
  await join1(b, 3, '별하나');
  check(await until(b, () => document.querySelector('.cls-problem').textContent.includes('같은 이름')), '같은 조의 같은 이름은 막음');
  await join1(b, 3, '김은하');
  check(await until(b, () => !document.querySelector('#class-strip').hidden), '다른 이름으로 들어감');
  const phone = await open(`${BASE}/`, { name: '학생 작은 화면', width: 390, height: 844 });
  await shot(phone, 'phone-gate');
  await join1(phone, 7, '이오로라');
  check(await until(phone, () => !document.querySelector('#class-strip').hidden), '작은 화면에서도 들어감');
  for (const [p, n] of [[a, '1366'], [phone, '390']]) check(await fits(p), `가로 넘침 없음 (${n}px)`);
  await shot(phone, 'phone-joined');

  section('미션 열기와 지켜보기');
  await desk.select('#activity', 'mission/coord-01');
  await desk.click('#open');
  check(await until(a, () => location.hash === '#mission/coord-01'), '선생님이 연 미션으로 옮겨 감');
  check(await until(b, () => location.hash === '#mission/coord-01'), '다른 학생도 옮겨 감');
  check(await a.$eval('#mission-exit', (x) => x.disabled || !x.getClientRects().length), '잠근 미션에서는 나가기 단추가 없거나 꺼짐');
  check(!(await a.$('#m-learner')), '이름을 다시 묻지 않음');
  await shot(a, 'student-mission-intro');
  await a.evaluate(() => (location.hash = '#C/stack'));
  await sleep(300);
  check((await screenOf(a)) === 'mission/coord-01', '잠겼을 때 주소를 바꿔도 못 나감');
  await press(a, '시작하기', '#mission-panel');
  const fill = (page, sel, v) => page.$eval(sel, (el, text) => {
    el.value = text;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, v);
  await fill(a, '#mission-panel input[type=range]', '50');
  await press(a, '적위의 부호', '#mission-panel');
  check(!(await a.$('#mission-panel textarea')), '미션에 글을 쓰는 칸이 없음');
  await press(desk, '별하나', '#groups');
  check(await until(desk, (t) => document.querySelector('#detail').innerText.includes(t), 8000, '적위의 부호(+)를 보고 정했어요'), '고르는 중인 근거가 관리자 페이지에 보임');
  check((await desk.$eval('#detail', (d) => d.innerText)).includes('아직 제출 전'), '제출 전이라고 표시');
  await shot(desk, 'admin-draft');
  await press(a, '예측 제출하기', '#mission-panel');
  await press(a, '제출', 'dialog.mission-confirm');
  // 실험부터는 화면의 단추가 부르는 함수를 그대로 부른다 (단추 조작은 tests/mission.html이 확인)
  await a.evaluate(() => {
    const m = window.sim.missions;
    for (let i = 0; i < 40 && m.stage.kind === 'experiment'; i++) {
      const step = m.currentStep();
      if (m.stepRecord().done) m.nextStep();
      else if (step.task.kind === 'tap') {
        m.placeMarker(10);
        m.checkTap();
      } else if (step.task.kind === 'probe') {
        m.setProbe(step.task.decMax);
        m.submitProbe();
      } else {
        if (step.button && !m.run.experiment.revealed) m.reveal();
        m.chooseStep(step.task.options[0].id);
      }
    }
  });
  check(await a.evaluate(() => window.sim.missions.stage.kind === 'verify'), '실험을 마치고 검증 단계');
  check(await until(desk, () => /검증/.test(document.querySelector('#detail').innerText)), '검증 단계가 관리자 페이지에 보임');
  await a.evaluate(() => {
    const m = window.sim.missions;
    m.next();
    // 고쳐 쓰기: 빈칸을 고른다 (한 칸을 틀리게 내고 고친다)
    m.answerCorrectly(m.stage);
    m.setTaskDraft({ blank: ['side', 'north'] });
    m.submitTask();
    m.setTaskDraft({ blank: ['side', 'south'] });
    m.submitTask();
    m.next();
    m.setTransfer({ choice: 'north', basis: m.stage.basis.options[0].id });
    m.submitTransfer();
    m.next();
    for (let i = 0; i < 5 && !m.run.conclusion.done; i++) {
      m.setConclusion({ option: m.stage.options[i % m.stage.options.length].id, evidence: m.stage.evidence.options[i % m.stage.evidence.options.length].id });
      m.submitConclusion();
    }
    m.finish();
  });
  check(await until(a, () => document.querySelector('#mission-panel').innerText.includes('선생님께 기록을 보냈어요'), 9000), '마지막 화면에 "보냈어요" 표시');
  await shot(a, 'student-mission-record');
  check(await until(desk, () => /결론/.test(document.querySelector('#detail').innerText) && /완료/.test(document.querySelector('#groups').innerText)), '완료와 결론이 관리자 페이지에 보임');
  check(/고쳐 쓰기[\s\S]*2번째에 맞힘/.test(await desk.$eval('#detail', (d) => d.innerText)) && /근거: /.test(await desk.$eval('#detail', (d) => d.innerText)), '고른 빈칸과 결론 근거가 관리자 페이지에 보임');
  const fold = (await desk.$('#detail details[data-key=answers]')) ? '#detail details[data-key=answers]' : '#detail details';
  await desk.$eval(fold, (d) => (d.open = true));
  const open1 = () => desk.$eval(fold, (d) => d.open);
  await a.evaluate(() => window.sim.missions.restart());
  await sleep(2600);
  check(await open1(), '새로 고쳐 그려도 펼친 풀이가 그대로');
  await shot(desk, 'admin-detail');
  const studentText = await a.evaluate(() => document.documentElement.innerHTML);
  // 정답과 풀이는 따로 둔 자료(BHNB-teacher)로 꾸러미를 만들었을 때만 들어 있다
  const notesFile = join(pack, '정답 (학생에게 주지 마세요)', 'teacher-notes.json');
  if (existsSync(notesFile)) {
    const codes = Object.values(JSON.parse(readFileSync(notesFile, 'utf8'))['coord-01'].codes);
    check(await desk.$eval('#detail', (d, labels) => labels.some((x) => d.textContent.includes(x)), codes.map((c) => c.label)), '관리자 페이지에는 풀이가 나옴');
    check(!codes.some((c) => studentText.includes(c.label)), '학생 화면에 교사용 풀이 없음');
  }

  section('도움 요청과 화면 멈추기');
  await press(b, '도와주세요', '.class-strip');
  check(await until(desk, () => document.querySelector('#groups').innerText.includes('도움 요청')), '도움 요청이 보임');
  await press(desk, '김은하', '#groups');
  await until(desk, () => document.querySelector('#detail h2')?.textContent.includes('김은하'));
  await press(desk, '도움 완료', '#detail');
  check(await until(b, () => document.querySelector('.cls-help').getAttribute('aria-pressed') === 'false'), '[도움 완료]를 누르면 학생 쪽도 풀림');
  await desk.click('#pause');
  check(await until(a, () => document.querySelector('dialog.cls-pause').open), '학생 화면 멈춤');
  await shot(a, 'student-paused');
  await a.keyboard.press('Escape');
  await a.keyboard.press('Escape');
  await sleep(100);
  check(await a.$eval('dialog.cls-pause', (d) => d.open), '멈춤은 Esc로 닫히지 않음');
  await desk.click('#pause');
  check(await until(a, () => !document.querySelector('dialog.cls-pause').open), '멈춤 풀기');

  section('모든 활동 열고 잠그기');
  const acts = await desk.$$eval('#activity option', (l) => l.filter((x) => x.value).map((x) => ({ id: x.value, label: x.textContent })));
  for (const act of acts) {
    await desk.select('#activity', act.id);
    await desk.click('#open');
    const ok = await until(a, (id) => {
      const s = location.hash.slice(1);
      return id === 'A' ? s !== '' && !s.includes('/') : s === id || s.startsWith(`${id}/`);
    }, 8000, act.id);
    const whole = ['A', 'B', 'C', 'D'].includes(act.id);
    // 화면이 이미 그 활동이면 주소는 그대로이고 탭만 줄어든다
    if (!whole) await until(a, () => [...document.querySelectorAll('#tabs button')].filter((x) => x.getClientRects().length).length <= 1, 8000);
    const info = await a.evaluate(() => ({
      screen: location.hash.slice(1),
      modules: [...document.querySelectorAll('[data-module]')].filter((x) => x.getClientRects().length && !x.disabled).map((x) => x.dataset.module),
      tabs: [...document.querySelectorAll('#tabs button, .tabs button')].filter((x) => x.getClientRects().length).map((x) => x.textContent.trim()),
      current: [...document.querySelectorAll('#tabs button, .tabs button')].find((x) => x.getClientRects().length && (x.getAttribute('aria-selected') === 'true' || x.getAttribute('aria-pressed') === 'true' || x.classList.contains('on') || x.classList.contains('active')))?.textContent.trim() ?? '',
    }));
    const others = info.modules.filter((m) => m !== act.id[0] && !(act.id.length > 1 && m === 'A' && !act.id.includes('/')));
    check(ok && others.length === 0 && (whole || act.id.startsWith('mission/') || info.tabs.length <= 1), `${act.id} ${act.label}`, JSON.stringify(info));
    if (!whole && !act.id.startsWith('mission/') && info.tabs.length) check(info.tabs[0].replace(/\s/g, '').includes(act.label.replace(/\s/g, '')) || act.label.replace(/\s/g, '').includes(info.tabs[0].replace(/\s/g, '')), `  탭 이름과 같음: ${act.label}`, info.tabs.join(' / '));
  }
  await shot(a, 'student-locked-d');

  section('망원경 조립');
  await desk.select('#activity', 'B/build');
  await desk.click('#open');
  await a.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await a.waitForFunction(() => document.querySelector('#b-build')?.t3d, { timeout: 20_000 });
  await a.waitForFunction(() => {
    document.querySelector('#b-build #do')?.click();
    return document.querySelector('#b-build').t3d.build.asm.done;
  }, { timeout: 30_000, polling: 60 });
  check(await a.$eval('#b-build-controls', (x) => x.innerText.includes('조립을 마쳤어요')), '안내대로 끝까지 조립됨');
  check(await until(desk, () => /부품 13\/13/.test(document.querySelector('#groups').innerText)), '조립한 부품 수가 관리자 페이지에 보임');
  await shot(a, 'student-build');

  section('다른 실습 기록');
  await desk.select('#activity', 'D/orion-depth');
  await desk.click('#open');
  await until(a, () => location.hash === '#D/orion-depth');
  await shot(a, 'student-orion');
  await desk.select('#activity', '');
  await desk.click('#open');
  check(await until(a, () => [...document.querySelectorAll('[data-module]')].every((x) => !x.disabled)), '자유롭게 풀면 모듈 단추가 다시 켜짐');

  section('한 반 40명');
  const st0 = await state();
  const done = st0.records.find((r) => r.runs.length)?.runs.find((r) => r.status === 'completed');
  check(!!done, '완료한 기록이 서버에 있음');
  const syll = [...'가나다라마바사아자차카타파하고노도로모보소오조초코토포호구누두루무부수우주'];
  const bases = ['sign', 'zenith', 'guess', 'equator', 'pole'];
  const fakes = [];
  for (let i = 0; i < 37; i++) {
    const group = (i % 13) + 1;
    const name = `모의${syll[i]}`;
    const res = await (await postJson('join', { protocol: 1, group, name, device: { app: st0.app, browser: '모의 1', width: 1366, height: 768, webgl: true, storage: i !== 5 } })).json();
    const run = structuredClone(done);
    run.runId = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
    run.learner = `${group}조 ${name}`;
    run.prediction.m = run.prediction.firstM = [40, 78, 120, 150, 95][i % 5];
    run.prediction.basis = bases[i % 5];
    const stages = ['predict-A', 'experiment-A', 'verify-A', 'reflect-A', 'transfer-B', 'conclude', 'record'];
    run.stageId = stages[i % 7];
    if (stages.indexOf(run.stageId) <= 3) run.tasks = {};
    if (run.stageId !== 'record') {
      run.status = 'in-progress';
      run.finishedAt = null;
      run.conclusion = { ...run.conclusion, attempts: [], done: false };
      run.transfer = { ...run.transfer, submitted: false, verdict: null };
    }
    if (i % 7 === 0) {
      run.prediction.submittedAt = null;
      run.result = null;
      run.reflection = { ...run.reflection, text: '' };
      run.experiment.steps = {};
    }
    run.updatedAt = new Date().toISOString();
    fakes.push({ token: res.token, run, i });
  }
  const beat = (f, extra = {}) => postJson('beat', { token: f.token, screen: 'mission/coord-01', hidden: f.i === 8, idleSec: f.i === 9 ? 400 : 3, help: { on: f.i === 4 || f.i === 20, seq: f.i === 4 || f.i === 20 ? 1 : 0 }, runs: [], labs: [], ...extra });
  const t0 = performance.now();
  const rs = await Promise.all(fakes.map((f) => beat(f, { runs: [f.run] })));
  check(rs.every((r) => r.ok), `모의 학생 37명이 한꺼번에 보냄 (${Math.round(performance.now() - t0)} ms)`);
  // 1, 2번은 연결이 끊긴 학생
  const pump = setInterval(() => fakes.slice(2).forEach((f) => void beat(f).catch(() => {})), 3000);
  await admin('roster', { text: '3조 별하나\n3조 김은하\n7조 이오로라\n9조 안온학생' });
  check(await until(desk, () => document.querySelectorAll('#groups button.row').length === 40, 8000), '관리자 페이지에 40명');
  check((await desk.$eval('#groups', (g) => g.innerText)).includes('안온학생'), '명단에 있는데 안 온 학생이 보임');
  await sleep(16_500);
  check(await until(desk, () => /연결 끊김/.test(document.querySelector('#groups').innerText)), '소식이 없는 학생은 연결 끊김');
  await desk.evaluate(() => document.querySelector('#detail button[data-key=close]')?.click());
  await shot(desk, 'admin-40');
  check(await fits(desk), '40명일 때 가로 넘침 없음');
  await desk.setViewport({ width: 1920, height: 1080 });
  await shot(desk, 'admin-40-fhd');
  await desk.setViewport({ width: 390, height: 844 });
  check(await fits(desk), '조교 휴대폰 너비에서 가로 넘침 없음');
  await shot(desk, 'admin-phone');
  await press(desk, '이오로라', '#groups');
  await sleep(200);
  check(await fits(desk) && (await desk.$eval('#detail h2', (x) => { const r = x.getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight; })), '휴대폰에서 학생을 누르면 자세히가 바로 보임');
  await shot(desk, 'admin-phone-detail');
  await press(desk, '닫기', '#detail');
  await desk.setViewport({ width: 1366, height: 768 });
  await press(desk, '도움 요청', '#filters');
  check(await until(desk, () => document.querySelectorAll('#groups button.row').length === 2), '도움 요청만 골라 보기');
  await press(desk, '도움 요청', '#filters');
  await desk.click('#hide-names');
  check(await until(desk, () => !/별하나|김은하|모의|안온학생/.test(document.querySelector('#app').innerText)), '이름 가리기: 학생 보기에 이름 없음');
  await desk.click('[data-tab=summary]');
  await desk.waitForSelector('#summary .chart');
  check(!(await desk.evaluate(() => document.querySelector('#summary').outerHTML)).match(/별하나|김은하|모의/), '이름 가리기: 반 요약에도 이름 없음');
  await desk.click('#hide-names');
  await sleep(200);
  await shot(desk, 'admin-summary');
  const tiles = await desk.$$eval('.tiles > div', (l) => l.map((x) => x.innerText.replace(/\s+/g, ' ')));
  check(tiles[0].includes('38') && tiles[0].includes('40'), `반 요약 숫자: ${tiles.join(' · ')}`);
  await desk.setViewport({ width: 1366, height: 2400 });
  await shot(desk, 'admin-summary-long');
  await desk.setViewport({ width: 1366, height: 768 });

  section('끊겼다가 다시 이어지기');
  await admin('class', { activity: 'mission/coord-01', locked: true });
  await until(b, () => location.hash === '#mission/coord-01');
  await sleep(1500); // 서버가 파일에 쓸 시간
  clearInterval(pump);
  await stopServer(server);
  check(await until(b, () => /연결이 끊겼어요/.test(document.querySelector('.cls-link').textContent), 12_000), '학생 화면에 끊김 안내');
  check(await until(desk, () => !document.querySelector('#banner').hidden && /연결이 끊겼습니다/.test(document.querySelector('#banner').textContent), 8000), '관리자 페이지에 끊김 안내');
  await press(b, '시작하기', '#mission-panel');
  await fill(b, '#mission-panel input[type=range]', '120');
  await press(b, '천정과 비교했어요', '#mission-panel');
  check(await until(b, () => /나중에 보낼 기록 1개/.test(document.querySelector('.cls-link').textContent), 12_000), '끊긴 동안 한 기록을 세어 보여 줌');
  await shot(b, 'student-offline');
  check(await b.$eval('.cls-file', (x) => !x.hidden), '끊기면 [내 기록 파일로 저장]이 나옴');
  server = await startServer();
  check(server.base === BASE, '같은 주소로 다시 켜짐');
  check(await until(b, () => document.querySelector('.cls-link').textContent === '선생님과 연결됨', 15_000), '다시 들어오지 않아도 저절로 이어짐');
  key = (await (await postJson('admin/login', { pin: server.pin })).json()).key;
  check(!!key, '서버를 껐다 켜도 관리자 번호가 같음');
  await sleep(1500);
  const back = await state();
  const bId = back.students.find((s) => s.name === '김은하')?.id;
  check(back.records.find((r) => r.id === bId)?.runs.some((r) => r.prediction.basis === 'zenith' && r.prediction.m === 120), '끊긴 동안 고른 답이 서버에 도착');
  check(back.students.length === 40 && back.records.filter((r) => r.runs.length).length === 39, '앞서 받은 40명의 기록이 그대로');
  check(await until(desk, () => !document.querySelector('#login').hidden, 8000), '관리자 페이지는 번호를 다시 물음');
  await desk.type('#pin', server.pin);
  await desk.keyboard.press('Enter');
  check(await until(desk, () => !document.querySelector('#app').hidden && document.querySelectorAll('#summary .chart').length > 0), '다시 로그인');

  section('새로 고침과 나가기');
  await b.reload();
  check(await until(b, () => !document.querySelector('#class-strip').hidden && document.querySelector('.cls-who').textContent === '3조 김은하' && location.hash === '#mission/coord-01'), '새로 고침해도 이름을 묻지 않고 하던 활동으로');
  check(await until(b, () => [...document.querySelectorAll('#mission-panel .m-chips button.on')].some((x) => x.textContent.startsWith('천정과 비교했어요'))), '고르던 답도 그대로');
  await press(b, '나가기', '.class-strip');
  await shot(b, 'student-leave');
  check(await until(b, () => !document.querySelector('.cls-erase input').disabled, 8000), '기록이 다 가면 지우기를 고를 수 있음');
  await b.click('.cls-erase input');
  await press(b, '나가기', 'dialog.cls-bye');
  check(await until(b, () => document.querySelector('dialog.cls-gate').open && document.querySelector('#cls-name').value === ''), '나가면 들어오기 창, 이름 칸은 빈칸');
  check(!(await b.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }))).includes('김은하'), '기록 지우기를 고르면 노트북에 이름이 남지 않음');
  await join1(b, 3, '김은하');
  check(await until(b, () => !document.querySelector('#class-strip').hidden), '같은 이름으로 다시 들어오기');
  check((await state()).students.filter((s) => s.name === '김은하').length === 1, '다시 들어와도 한 사람으로 셈');

  section('기록 내보내기와 파일 수업');
  await desk.click('[data-tab=records]');
  await shot(desk, 'admin-records');
  await press(desk, '미션 기록 표로 저장', '#records');
  const csv = await waitFile(/coord-01.*\.csv$/);
  const csvText = csv ? readFileSync(csv, 'utf8') : '';
  check(csvText.startsWith('\uFEFF') && csvText.includes('모의가') && csvText.trim().split('\r\n').length >= 40, '미션 표 (엑셀용 CSV)', csvText.slice(0, 80));
  await press(desk, '전체 저장', '#records');
  const all = await waitFile(/전체기록.*\.json$/);
  check(!!all && !/token/i.test(readFileSync(all, 'utf8')), '전체 저장에 접속 열쇠가 없음');
  await desk.select('#activity', 'equatorial');
  await press(desk, '학생용 파일 만들기', '#records');
  const offlineHtml = await waitFile(/수업용.*\.html$/);
  check(!!offlineHtml, '학생용 파일을 만듦');
  const off = await open(null, { name: '파일 학생' });
  await off.goto(pathToFileURL(offlineHtml).href);
  await off.waitForSelector('dialog.cls-gate[open]');
  await join1(off, 11, '박파일');
  check(await until(off, () => location.hash === '#equatorial' && document.querySelector('.cls-link').textContent.startsWith('이 컴퓨터에 저장하는 중')), '서버 없이 파일로 들어가면 정한 활동이 열림');
  await shot(off, 'student-file');
  await off.evaluate(() => (location.hash = '#B/bench'));
  await sleep(200);
  check((await screenOf(off)) === 'equatorial', '파일에서도 잠금');
  await off.reload();
  check(await until(off, () => !document.querySelector('#class-strip').hidden && !document.querySelector('#tabs button') && document.querySelector('#home-button').disabled && location.hash === '#equatorial'), '새로 고쳐도 잠금이 그대로');
  const off2 = await open(null, { name: '파일 미션' });
  const missionFile = await fetch(`${BASE}/api/admin/student-file`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify({ title: '모의 수업', activity: 'mission/coord-01', locked: true }) });
  const missionPath = join(tmp, 'mission.html');
  writeFileSync(missionPath, Buffer.from(await missionFile.arrayBuffer()));
  await off2.goto(pathToFileURL(missionPath).href);
  await join1(off2, 12, '최파일');
  await until(off2, () => location.hash === '#mission/coord-01');
  await press(off2, '시작하기', '#mission-panel');
  await fill(off2, '#mission-panel input[type=range]', '60');
  await press(off2, '천구 적도가 있는 곳을 생각했어요', '#mission-panel');
  await sleep(300);
  await press(off2, '내 기록 파일로 저장', '.class-strip');
  const mine = await waitFile(/최파일.*\.json$/);
  check(!!mine, '학생이 기록을 파일로 저장', readdirSync(downloads).join(', '));
  if (mine) {
    const input = await desk.$('#records input[type=file]');
    // 실패하면 관리자 화면이 무엇이라고 했는지(안내 문구, 떠 있는 창)와 낸 파일의 크기·기록 수를 함께 적는다
    const told = () => desk.evaluate(() => [...document.querySelectorAll('#records .said'), ...document.querySelectorAll('dialog[open]')].map((e) => e.innerText.trim()).filter(Boolean).join(' / '));
    const body = readFileSync(mine, 'utf8');
    const runsIn = (() => { try { const j = JSON.parse(body); return (j.students ?? [j]).map((s) => `미션 ${s.runs?.length ?? 0}·실습 ${s.labs?.length ?? 0}`).join(', '); } catch { return 'JSON 아님'; } })();
    await input.uploadFile(mine);
    check(await until(desk, () => /학생 1명의 새 기록/.test(document.querySelector('#records').innerText)), '낸 파일을 불러옴', `${await told()} · 파일 ${body.length}자, 기록 ${runsIn}`);
    await input.uploadFile(mine);
    check(await until(desk, () => /학생 0명의 새 기록/.test(document.querySelector('#records').innerText)), '같은 파일을 또 불러와도 겹치지 않음', await told());
  }

  section('수업 마치기');
  await press(desk, '기록을 남기고 마치기', '#records');
  await press(desk, '수업 마치기', 'dialog[open]');
  check(await until(a, () => document.querySelector('dialog.cls-gate').open && /수업 연결이 끝났어요/.test(document.querySelector('.cls-problem').textContent), 9000), '학생은 들어오기 창으로');
  const saved = readdirSync(dataDir);
  check(saved.some((f) => /\.json$/.test(f) && f !== '지금 수업.json' && f !== '설정.json'), '기록 파일이 남음', saved.join(', '));
  check((await state()).students.length === 0, '새 수업은 비어 있음');

  section('웹 주소로 혼자 들어오기');
  const webUrl = pathToFileURL(join(root, 'release', '학생용', '별헤는밤-가상천문대.html')).href;
  const web = await open(null, { name: '웹 학생' });
  await web.goto(webUrl);
  await web.waitForFunction(() => !!window.sim);
  const go = (page, id) => page.evaluate((x) => {
    if (!document.querySelector('#home').open) document.querySelector('#home-button').click();
    document.querySelector(`#home [data-go="${x}"]`).click();
  }, id);
  check(await web.evaluate(() => document.querySelector('#home').open && !document.querySelector('dialog.cls-gate').open && document.querySelector('.class-strip').hidden), '처음 열면 활동 고르기, 들어오기 창은 없음');
  await shot(web, 'web-home');
  await press(web, '그냥 둘러보기', '#home');
  check(await until(web, () => !document.querySelector('#home').open && location.hash === '#free'), '등록하지 않고 둘러보기');
  for (const act of acts.filter((x) => !['A', 'B', 'C', 'D'].includes(x.id) && !x.id.startsWith('mission/'))) {
    await go(web, act.id);
    await sleep(act.id === 'B/build' ? 1500 : 60);
    // 할 일에 [ ]로 적은 이름이 그 화면에 정말 있는지
    const missing = await web.evaluate(() => {
      const words = [...document.querySelectorAll('#guide .guide-steps b')].map((b) => b.textContent);
      // 할 일 자체는 위쪽 줄이나 오른쪽 칸에 있으니, 어디 있든 빼고 센다
      const text = ['.topbar', 'main:not([hidden])', '#timeline'].map((s) => {
        const copy = document.querySelector(s).cloneNode(true);
        copy.querySelector('#guide')?.remove();
        return copy.textContent;
      }).join(' ');
      return words.filter((w) => !text.includes(w));
    });
    check((await screenOf(web)) === act.id && missing.length === 0 && (await web.$eval('.guide-ask', (x) => x.textContent.endsWith('?'))), `할 일에 적은 단추가 화면에 있음: ${act.label}`, missing.join(', '));
  }
  check(await fits(web), '할 일 줄이 있어도 가로 넘침 없음');
  await press(web, '사용 안내', '.topbar');
  check(await web.$eval('#about', (d) => d.open && d.scrollTop === 0 && /버전 \d/.test(d.textContent) && d.querySelector('#help-now').innerText.includes(document.querySelector('.guide-ask').textContent)), '사용 안내가 지금 화면의 할 일부터 보여 줌');
  await web.keyboard.press('Escape');
  await web.click('#home-button');
  await web.select('#home-group', '4');
  await web.type('#home-name', '한별');
  await web.keyboard.press('Enter');
  check(await until(web, () => !document.querySelector('.home-student').hidden && document.querySelector('.home-student').innerText.includes('4조 한별')), '조와 이름 등록');
  await go(web, 'B/build');
  await web.waitForFunction(() => document.querySelector('#b-build')?.t3d, { timeout: 20_000 });
  await web.waitForFunction(() => !document.querySelector('#b-build').t3d.stage.busy);
  // 진짜 마우스로 카드를 끌어 빛나는 자리에 놓는다
  const spot = await web.evaluate(() => {
    const { t3d } = document.querySelector('#b-build');
    const card = document.querySelector('#b-build [data-id=p_tripod]').getBoundingClientRect();
    const r = t3d.stage.host.getBoundingClientRect();
    const s = t3d.stage.toScreen(t3d.build.center('p_tripod', 0.5));
    return { from: [card.x + card.width / 2, card.y + card.height / 2], to: [r.x + s.x, r.y + s.y] };
  });
  await web.mouse.move(...spot.from);
  await web.mouse.down();
  for (let i = 1; i <= 8; i++) await web.mouse.move(spot.from[0] + ((spot.to[0] - spot.from[0]) * i) / 8, spot.from[1] + ((spot.to[1] - spot.from[1]) * i) / 8);
  await web.mouse.up();
  check(await until(web, () => document.querySelector('#b-build').t3d.build.asm.on.has('p_tripod')), '부품을 끌어다 끼우기');
  check(await until(web, () => /기록 1개/.test(document.querySelector('.cls-link').textContent)), '한 일이 기록으로 모임');
  await web.reload();
  check(await until(web, () => location.hash === '#B/build' && document.querySelector('.cls-who').textContent === '4조 한별' && document.querySelector('#b-build')?.t3d?.build.asm.on.has('p_tripod'), 20_000), '새로 고쳐도 이름과 조립이 그대로');
  await press(web, '내 기록 파일로 저장', '.class-strip');
  const webFile = await waitFile(/한별.*\.json$/);
  check(!!webFile, '기록을 파일로 저장');
  if (webFile) {
    await (await desk.$('#records input[type=file]')).uploadFile(webFile);
    check(await until(desk, () => /학생 1명의 새 기록/.test(document.querySelector('#records').innerText)), '웹 학생의 파일도 관리자 페이지에서 열림');
  }
  await press(web, '나가기', '.class-strip');
  await web.click('.cls-erase input');
  await press(web, '나가기', 'dialog.cls-bye');
  check(await until(web, () => document.querySelector('#home').open && !document.querySelector('.home-form').hidden), '나가면 활동 고르기로');
  check(await web.evaluate(() => !JSON.stringify({ ...localStorage, ...sessionStorage }).includes('한별') && !localStorage.getItem('bhnb.telescope3d.v1')), '다음 학생에게 이름도 조립도 남지 않음');

  const asked = await open(null, { name: '학생용 주소' });
  await asked.goto(`${webUrl}?student#B/bench`);
  await join1(asked, 2, '새별');
  check(await until(asked, () => !document.querySelector('dialog.cls-gate').open && !document.querySelector('#home').open && location.hash === '#B/bench'), '?student 주소는 이름부터 묻고 정한 활동을 엶');
  await asked.goto(`${webUrl}?student`);
  await asked.reload();
  check(await until(asked, () => document.querySelector('#home').open && document.querySelector('.home-student').innerText.includes('2조 새별')), '?student만 붙이면 활동 고르기로');
} catch (err) {
  failures.push(`중간에 멈춤: ${err.message}`);
  console.error(err);
} finally {
  await browser.close();
  await stopServer(server);
  rmSync(tmp, { recursive: true, force: true });
}

if (problems.length) {
  console.log('\n화면·서버 오류');
  for (const p of problems) console.log(`  ! ${p}`);
}
console.log(`\n${failures.length || problems.length ? 'FAIL' : 'PASS'} · 통과 ${passed}${failures.length ? ` · 실패 ${failures.length}: ${failures.join(' | ')}` : ''}${problems.length ? ` · 오류 ${problems.length}` : ''}`);
process.exit(failures.length || problems.length ? 1 : 0);
