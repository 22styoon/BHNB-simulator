// 인터넷 수업의 관리자 페이지를 dist/admin/에 만든다 (npm run build의 마지막 단계).
// BHNB_CLASS_SERVER를 정했을 때만 만든다. 정답과 풀이는 들어가지 않는다: 로그인한 뒤 수업 서버에서 받는다.
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { buildLabel, classServer } from './build-label.mjs';

const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const server = classServer();
rmSync(at('dist/admin'), { recursive: true, force: true });
if (!server) {
  console.log('인터넷 수업: 끔 (BHNB_CLASS_SERVER를 정하지 않음)');
} else {
  await build({
    configFile: false, root: at('admin'), base: './', logLevel: 'warn',
    define: { __BUILD__: JSON.stringify(buildLabel()), __CLASS_SERVER__: JSON.stringify(server) },
    build: { outDir: at('dist/admin'), emptyOutDir: true, chunkSizeWarningLimit: 2000 },
  });
  console.log(`인터넷 수업: ${server} · 관리자 페이지 dist/admin/`);
}
