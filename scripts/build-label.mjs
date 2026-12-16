// 화면에 보이는 버전: package.json의 버전 + 깃 커밋. 예) 0.2.0 · 8185f15
// 커밋하지 않은 변경이 있으면 끝에 +를 붙인다. 깃이 없는 곳에서 빌드하면 버전만 쓴다.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);

export function buildLabel() {
  const { version } = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
  const git = (...args) => execFileSync('git', args, { cwd: fileURLToPath(root), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    const commit = git('rev-parse', '--short=7', 'HEAD');
    return `${version} · ${commit}${git('status', '--porcelain', '--untracked-files=no') ? '+' : ''}`;
  } catch {
    return version;
  }
}

/** 인터넷 수업 서버의 주소. 정하지 않으면 빈 글이고, 앱에 수업 코드 칸이 나오지 않는다 (docs/online-class.md) */
export function classServer() {
  const url = (process.env.BHNB_CLASS_SERVER ?? '').trim().replace(/\/+$/, '');
  if (url && !/^https?:\/\/[^/]+$/.test(url)) throw new Error(`BHNB_CLASS_SERVER는 https://이름.workers.dev 처럼 씁니다: ${url}`);
  return url;
}
