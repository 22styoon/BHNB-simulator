// 빌드 뒤처리 (npm run build의 마지막 단계, vite build 다음에 실행)
// 1) 라이선스 고지: 함께 묶인 공개 소프트웨어·자료의 저작권 표시와 라이선스 원문을 모아
//    dist/THIRD-PARTY-LICENSES.txt로 쓰고, 화면의 "라이선스 원문" 칸(index.html)에도 넣는다.
// 2) 서비스 워커: dist/sw.js에 이 빌드의 파일 목록과 빌드 번호를 넣는다.
//    (처음 연 날 js·css·글꼴까지 저장해 두어야 다음에 인터넷 없이 열림)
// 3) 파일 하나짜리 HTML: js·css·글꼴을 안에 넣은 dist/BHNB-simulator.html.
//    이 파일 하나만 있으면 인터넷과 서버 없이 더블클릭으로 열린다 (크롬·엣지·웨일·사파리).
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const dist = new URL('dist/', root);
const read = (rel) => readFileSync(new URL(rel.replace(/^\.\//, ''), dist), 'utf8');
const write = (rel, text) => writeFileSync(new URL(rel, dist), text);
const fail = (msg) => {
  throw new Error(msg);
};

// ---------- 1) 라이선스 고지 ----------
// vite.config.ts의 build.license가 함께 묶인 npm 패키지 목록과 라이선스 파일 내용을 적어 둔다.
const LICENSE_JSON = '.vite/licenses.json';
const packages = JSON.parse(read(LICENSE_JSON));
rmSync(new URL(LICENSE_JSON, dist));
try {
  rmdirSync(new URL('.vite/', dist)); // 비어 있을 때만 지워짐
} catch {
  /* 다른 파일이 있으면 그대로 둠 */
}

/** 줄 앞의 공통 들여쓰기를 없앰 */
const dedent = (text) => {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => l.match(/^ */)[0].length));
  return lines.map((l) => l.slice(indent)).join('\n').trim();
};

/** astronomy-engine은 npm 꾸러미에 LICENSE 파일이 없어서, 소스 맨 앞의 MIT 고지문을 쓴다 */
function astronomyEngineNotice() {
  const src = readFileSync(new URL('node_modules/astronomy-engine/esm/astronomy.js', root), 'utf8');
  // 첫 줄의 들여쓰기도 남도록 "@preserve" 다음 줄부터 가져옴
  const m = src.match(/\/\*\*\s*@preserve[^\n]*\n([\s\S]*?)\*\//);
  if (!m || !/Permission is hereby granted/.test(m[1])) fail('astronomy-engine의 MIT 고지문을 찾지 못했습니다.');
  return dedent(m[1]);
}

const sections = packages.map((p) => {
  const text = p.text?.trim() || (p.name === 'astronomy-engine' ? astronomyEngineNotice() : '');
  if (!text) fail(`${p.name}의 라이선스 원문이 없습니다. scripts/build-single.mjs에 원문을 더해 주세요.`);
  return { title: `${p.name} ${p.version} (${p.identifier ?? '라이선스 표기 없음'})`, text };
});
sections.push(
  {
    title: 'd3-celestial 별·별자리 자료 (BSD-3-Clause): 이 앱의 별 목록, 별자리 선, 한국어 별자리 이름',
    text: readFileSync(new URL('src/data/LICENSE-d3-celestial.txt', root), 'utf8').trim(),
  },
  {
    title: 'meshoptimizer (MIT): 3D 망원경 모형의 압축을 푸는 부분 (three.js에 함께 들어 있음)',
    text: readFileSync(new URL('src/telescope3d/LICENSE-meshoptimizer.txt', root), 'utf8').trim(),
  },
  {
    title: 'BHNB Sans 글꼴 (SIL Open Font License 1.1): IBM Plex Sans KR에서 이 앱에 필요한 글자만 골라 이름을 바꾼 것',
    text: readFileSync(new URL('src/fonts/OFL.txt', root), 'utf8').trim(),
  },
  {
    title: 'Natural Earth (public domain): world-atlas 지도 자료의 원본',
    text: 'Made with Natural Earth. Free vector and raster map data @ naturalearthdata.com.',
  },
);
const rule = '='.repeat(72);
const licenseText = [
  '가상 천문대(BHNB-simulator)에 함께 들어 있는 공개 소프트웨어와 자료의 저작권·라이선스 고지',
  'Copyright and license notices for third-party software and data bundled in this app.',
  '',
  ...sections.map((s) => `${rule}\n${s.title}\n${rule}\n\n${s.text}\n`),
].join('\n');
write('THIRD-PARTY-LICENSES.txt', licenseText);

const escapeHtml = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
let html = read('index.html');
const slot = /<pre id="license-text">[\s\S]*?<\/pre>/;
if (!slot.test(html)) fail('index.html에 라이선스 원문 자리(<pre id="license-text">)가 없습니다.');
html = html.replace(slot, () => `<pre id="license-text">${escapeHtml(licenseText)}</pre>`);
write('index.html', html);

// ---------- 2) 서비스 워커 ----------
const assets = [...html.matchAll(/(?:src|href)="(\.\/assets\/[^"]+)"/g)].map((m) => m[1]);
if (!assets.some((a) => a.endsWith('.js')) || !assets.some((a) => a.endsWith('.css'))) {
  fail('index.html에서 js·css 파일을 찾지 못했습니다.');
}
const icons = readdirSync(new URL('icons/', dist)).map((f) => `./icons/${f}`);
const built = (ext) => readdirSync(new URL('assets/', dist)).filter((f) => f.endsWith(ext)).map((f) => `./assets/${f}`);
// 3D 망원경 모형은 그 탭을 열 때 받지만, 인터넷 없이도 열리도록 처음부터 저장해 둔다
const models = built('.glb');
if (models.length !== 1) fail(`3D 모형 파일 수가 예상과 다릅니다 (${models.length}개).`);
// 글꼴(보통, 굵게)은 css가 부르므로 index.html에는 나오지 않는다 (src/fonts.css)
const fonts = built('.woff2');
if (fonts.length !== 2) fail(`글꼴 파일 수가 예상과 다릅니다 (${fonts.length}개). src/style.css가 src/fonts.css를 불러오는지 확인하세요.`);
const precache = ['./', ...assets, ...fonts, ...models, './manifest.webmanifest', ...icons];
// 저장할 파일 내용이 하나라도 바뀌면 빌드 번호가 바뀜 → 새 서비스 워커가 설치되고 예전 저장본은 지워짐
const hash = createHash('sha256');
for (const url of precache) hash.update(url === './' ? html : readFileSync(new URL(url.slice(2), dist)));
const build = hash.digest('hex').slice(0, 12);
let sw = read('sw.js');
const swBefore = sw;
sw = sw.replace(/^const BUILD = '[^']*';$/m, `const BUILD = '${build}';`);
sw = sw.replace(/^const PRECACHE = \[[^\]]*\];$/m, `const PRECACHE = ${JSON.stringify(precache)};`);
if (sw === swBefore || !sw.includes(`'${build}'`) || !sw.includes(JSON.stringify(precache))) {
  fail('sw.js의 BUILD·PRECACHE 줄을 바꾸지 못했습니다. public/sw.js를 확인하세요.');
}
write('sw.js', sw);

// ---------- 3) 파일 하나짜리 HTML ----------
let single = html;
let jsCount = 0;
let cssCount = 0;
let fontCount = 0;
single = single.replace(/<script type="module" crossorigin src="([^"]+)"><\/script>/g, (_, src) => {
  jsCount++;
  // 스크립트 안의 "</script" 글자가 태그를 닫지 않도록
  const js = read(src).replace(/<\/script/gi, '<\\/script');
  return `<script type="module">${js}</script>`;
});
single = single.replace(/<link rel="stylesheet" crossorigin href="([^"]+)">/g, (_, href) => {
  cssCount++;
  // 글꼴은 글자(data:)로 바꿔 css 안에 넣는다
  const css = read(href).replace(/url\((["']?)([^"')]+\.woff2)\1\)/g, (_, _quote, file) => {
    fontCount++;
    return `url(data:font/woff2;base64,${readFileSync(new URL(file, new URL(href, dist))).toString('base64')})`;
  });
  const left = css.match(/url\((?!["']?(?:data:|#))[^)]*\)/);
  if (left) fail(`css가 아직 바깥 파일을 가리킵니다: ${left[0]}`);
  return `<style>${css}</style>`;
});
// 3D 모형도 글자로 넣는다 (src/telescope3d/rig.ts가 읽음). 파일로 열면 다른 파일을 읽어 올 수 없다
const glb = readFileSync(new URL(models[0].slice(2), dist)).toString('base64');
single = single.replace('</body>', () => `<script type="text/plain" id="telescope-glb">${glb}</script>\n  </body>`);
if (!single.includes('id="telescope-glb"')) fail('3D 모형을 넣을 자리(</body>)가 없습니다.');
// 파일로 열 때는 쓸 수 없는 웹앱용 링크는 빼고, 아이콘은 글자로 넣는다
single = single.replace(/\s*<link rel="manifest"[^>]*>/, '');
single = single.replace(/\s*<link rel="apple-touch-icon"[^>]*>/, '');
single = single.replace(
  /<link rel="icon" type="image\/svg\+xml" href="[^"]+" \/>/,
  () => `<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,${encodeURIComponent(read('icons/icon.svg'))}" />`,
);

if (jsCount !== 1 || cssCount !== 1 || fontCount !== fonts.length) {
  fail(`묶을 파일 수가 예상과 다릅니다 (js ${jsCount}개, css ${cssCount}개, 글꼴 ${fontCount}개). vite 설정을 확인하세요.`);
}
if (/src="\.\/assets|href="\.\/assets/.test(single)) fail('아직 바깥 파일을 가리키는 링크가 남아 있습니다.');

write('BHNB-simulator.html', single);
console.log(`라이선스 고지: dist/THIRD-PARTY-LICENSES.txt (${sections.length}개 항목)`);
console.log(`서비스 워커: 빌드 ${build}, 미리 저장할 파일 ${precache.length}개`);
console.log(`파일 하나짜리 HTML: dist/BHNB-simulator.html (${(Buffer.byteLength(single) / 1024 / 1024).toFixed(2)} MB)`);
