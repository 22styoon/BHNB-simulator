// 나눠 줄 꾸러미 만들기: npm run build 다음에 실행한다 (npm run build:classroom).
//   release/학생용/  파일 하나짜리 앱. USB로 나눠 주면 인터넷 없이 더블클릭으로 열린다.
//   release/교사용/  수업 서버 + 학생 화면 + 관리자 페이지 + 안내. 교사 노트북 한 대에만 둔다.
// 정답과 지도 자료는 공개 저장소에 두지 않는다. 나란히 있는 ../BHNB-teacher 나 --teacher 로 알려 준 폴더에서 가져온다.
// --with-node 를 붙이면 Node.js 실행 파일까지 넣어, 아무것도 설치하지 않은 윈도우 노트북에서도 켜진다.
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { build } from 'vite';
import { buildLabel } from './build-label.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const at = (...p) => join(root, ...p);
const dist = at('dist');
const student = at('release', '학생용');
const teacher = at('release', '교사용');
const label = buildLabel();
const { values: opt } = parseArgs({ options: { 'with-node': { type: 'boolean', default: false }, teacher: { type: 'string' } } });
const source = opt.teacher ? resolve(opt.teacher) : at('..', 'BHNB-teacher');
const notesFile = join(source, 'teacher-notes.json');
const fail = (msg) => {
  console.error(`꾸러미를 만들지 못했습니다: ${msg}`);
  process.exit(1);
};
if (!existsSync(join(dist, 'BHNB-simulator.html'))) fail('dist/가 없습니다. 먼저 npm run build를 실행하세요.');
if (opt.teacher && !existsSync(notesFile)) fail(`${source}에 teacher-notes.json이 없습니다.`);
const notes = existsSync(notesFile) ? JSON.parse(readFileSync(notesFile, 'utf8')) : null;

// 교사용 폴더의 '수업 기록'은 건드리지 않는다. 다시 만드는 것만 골라 지운다
for (const p of [join(teacher, 'app'), join(teacher, 'admin'), join(teacher, '정답 (학생에게 주지 마세요)')]) rmSync(p, { recursive: true, force: true });
mkdirSync(student, { recursive: true });
mkdirSync(teacher, { recursive: true });

// 교실 안의 수업 서버로 쓰는 관리자 페이지는 인터넷 수업 서버를 모른다
const define = { __BUILD__: JSON.stringify(label), __CLASS_SERVER__: '""' };
await build({
  configFile: false, root: at('admin'), base: './', logLevel: 'warn', define,
  build: { outDir: join(teacher, 'admin'), emptyOutDir: true, chunkSizeWarningLimit: 2000 },
});
await build({
  configFile: false, root, logLevel: 'warn', define, publicDir: false,
  build: { ssr: 'server/main.ts', outDir: teacher, emptyOutDir: false, target: 'node18', rolldownOptions: { output: { entryFileNames: 'server.mjs' } } },
});
// 웹에 올리는 관리자 페이지(dist/admin)는 빼고 앱만
cpSync(dist, join(teacher, 'app'), { recursive: true, filter: (f) => f !== join(dist, 'admin') });

// ---------- 학생용 ----------
const studentHtml = '별헤는밤-가상천문대.html';
copyFileSync(join(dist, 'BHNB-simulator.html'), join(student, studentHtml));
const crlf = (t) => t.replace(/\r?\n/g, '\r\n');
// 메모장에서 한글이 깨지지 않도록 BOM을 붙인다
const text = (path, t) => writeFileSync(path, '﻿' + crlf(t));
text(join(student, '읽어 주세요.txt'), `별 헤는 밤 · 가상 천문대 (버전 ${label})

여는 방법
1. 이 폴더의 "${studentHtml}" 파일을 노트북의 바탕화면으로 복사하세요.
2. 파일을 더블클릭하세요. 크롬, 엣지, 웨일에서 열립니다. 인터넷이 없어도 됩니다.
   다른 프로그램으로 열리면 파일을 오른쪽 클릭해서 [연결 프로그램]에서 크롬이나 엣지를 고르세요.

하는 방법
1. 첫 화면에서 조와 이름(별명도 괜찮아요)을 쓰고 [학생으로 시작하기]를 누르세요.
2. 궁금한 질문을 누르면 활동이 열려요. 질문 아래의 할 일 세 가지를 차례로 해 보세요.
3. 다른 활동은 위쪽 [활동 고르기]에서 고르세요.
4. 끝나면 맨 위의 [내 기록 파일로 저장]을 눌러 선생님께 내세요. 파일은 다운로드 폴더에 있어요.

알아 두세요
- 시크릿(사생활 보호) 창에서는 기록이 저장되지 않아요. 보통 창으로 여세요.
- 수업 시간에 선생님이 인터넷 주소를 알려 주면 이 파일 대신 그 주소로 들어가세요.
- 화면이 느리면 다른 프로그램을 닫고, 노트북을 충전기에 연결하세요.
`);

// ---------- 교사용 ----------
copyFileSync(at('docs', 'classroom-guide.html'), join(teacher, '수업 안내.html'));
if (notes) {
  // 미션의 근거 선택 유형마다 풀이가 있는지 (검증 단계의 진단표와 문항의 codes)
  for (const f of readdirSync(at('src', 'education', 'missions')).filter((f) => f.endsWith('.json'))) {
    const mission = JSON.parse(readFileSync(at('src', 'education', 'missions', f), 'utf8'));
    const used = new Set();
    for (const s of mission.stages) {
      if (s.diagnosis) for (const code of [...Object.values(s.diagnosis.match), ...Object.values(s.diagnosis.mismatch)]) used.add(code);
      for (const code of Object.values(s.codes ?? {})) used.add(code);
    }
    const missing = [...used].filter((code) => !notes[mission.id]?.codes[code]);
    if (missing.length) fail(`teacher-notes.json에 ${mission.id}의 풀이가 빠졌습니다: ${missing.join(', ')}`);
  }
  const answers = join(teacher, '정답 (학생에게 주지 마세요)');
  mkdirSync(answers);
  copyFileSync(notesFile, join(answers, 'teacher-notes.json'));
  const guides = join(source, 'guides');
  for (const f of existsSync(guides) ? readdirSync(guides).filter((f) => f.endsWith('.md')) : []) copyFileSync(join(guides, f), join(answers, f));
}
writeFileSync(join(teacher, '수업 시작.cmd'), crlf(`@echo off
chcp 65001 >nul
title BHNB class server
cd /d "%~dp0"
set "NODE=node"
if exist "%~dp0node.exe" set "NODE=%~dp0node.exe"
"%NODE%" --version >nul 2>nul
if errorlevel 1 goto nonode
"%NODE%" server.mjs %*
pause
exit /b
:nonode
echo Node.js가 없습니다. https://nodejs.org 에서 LTS를 설치하고 다시 더블클릭하세요.
pause
`));
if (opt['with-node']) {
  if (process.platform !== 'win32') fail('--with-node는 윈도우에서만 쓸 수 있습니다.');
  copyFileSync(process.execPath, join(teacher, 'node.exe'));
  // Node.js를 함께 나눠 주려면 라이선스 원문도 함께 있어야 한다
  const url = `https://raw.githubusercontent.com/nodejs/node/${process.version}/LICENSE`;
  const res = await fetch(url).catch(() => null);
  if (!res?.ok) {
    rmSync(join(teacher, 'node.exe'), { force: true });
    fail(`Node.js 라이선스 원문을 받지 못했습니다 (${url}). 인터넷을 확인하거나 --with-node 없이 만드세요.`);
  }
  writeFileSync(join(teacher, 'node-LICENSE.txt'), await res.text());
}

// ---------- 검사: 학생이 받는 파일에 교사용 풀이가 없는지 ----------
const secrets = Object.values(notes ?? {}).flatMap((m) => [...Object.values(m.codes).flatMap((c) => [c.label, c.ask]), ...m.answers.map((a) => a.value), ...m.cautions]).filter((s) => s && s.length >= 8);
const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
for (const f of [...files(student), ...files(join(teacher, 'app')), ...files(join(teacher, 'admin')), join(teacher, 'server.mjs')]) {
  if (!/\.(html|m?js|css|txt|json|webmanifest)$/.test(f)) continue;
  const body = readFileSync(f, 'utf8');
  const hit = secrets.find((s) => body.includes(s));
  if (hit) fail(`로그인 없이 열 수 있는 파일에 교사용 풀이가 들어 있습니다: ${f} ← "${hit}"`);
}

const size = (dir) => files(dir).reduce((n, f) => n + statSync(f).size, 0) / 1024 / 1024;
console.log(`버전 ${label}`);
console.log(`학생용: ${student} (${size(student).toFixed(1)} MB)`);
console.log(`교사용: ${teacher} → '수업 시작.cmd'를 더블클릭 (${['app', 'admin'].reduce((n, d) => n + size(join(teacher, d)), 0).toFixed(1)} MB${existsSync(join(teacher, 'node.exe')) ? ' + Node.js' : ''})`);
console.log(notes ? `정답과 지도 자료: ${source}에서 가져옴 · 학생 파일 유출 검사: 문구 ${secrets.length}개, 없음`
  : `정답과 지도 자료: 없음 (${source}). 관리자 페이지에 정답과 풀이가 나오지 않습니다.`);
