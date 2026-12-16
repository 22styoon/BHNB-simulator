// 인터넷 수업 서버(cloud/worker.ts)를 파일 하나로 묶는다: cloud/dist/worker.js
// 정답과 풀이는 공개 저장소에 없으므로 나란히 있는 ../BHNB-teacher 나 --teacher 로 알려 준 폴더에서 가져와 서버 안에만 넣는다.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { build } from 'vite';
import { buildLabel } from './build-label.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const { values: opt } = parseArgs({ options: { teacher: { type: 'string' } } });
const notesFile = join(opt.teacher ? resolve(opt.teacher) : join(root, '..', 'BHNB-teacher'), 'teacher-notes.json');
if (opt.teacher && !existsSync(notesFile)) {
  console.error(`${notesFile} 파일이 없습니다.`);
  process.exit(1);
}
const notes = existsSync(notesFile) ? JSON.parse(readFileSync(notesFile, 'utf8')) : {};

await build({
  configFile: false, root, logLevel: 'warn', publicDir: false,
  define: { __BUILD__: JSON.stringify(buildLabel()), __NOTES__: JSON.stringify(notes) },
  ssr: { target: 'webworker', noExternal: true },
  build: {
    ssr: 'cloud/worker.ts', outDir: 'cloud/dist', emptyOutDir: true, target: 'es2022',
    rolldownOptions: { external: ['cloudflare:workers'], output: { entryFileNames: 'worker.js' } },
  },
});
console.log(Object.keys(notes).length ? `수업 서버: cloud/dist/worker.js (교사용 풀이 포함: ${notesFile})`
  : '수업 서버: cloud/dist/worker.js (교사용 풀이 없음: 관리자 페이지에 정답과 지도 질문이 나오지 않습니다)');
