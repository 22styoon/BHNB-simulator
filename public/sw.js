// 서비스 워커: 한 번 연 화면을 저장해 두어 인터넷이 없어도 다시 열리게 한다.
// - 설치할 때 앱 화면(index.html)과 js·css·아이콘을 한꺼번에 저장한다.
//   처음 연 날 바로 저장해야 다음 날 인터넷 없이도 열린다.
//   아래 BUILD와 PRECACHE는 빌드할 때 scripts/build-single.mjs가 그 빌드의 값으로 바꿔 넣는다.
// - 새 버전을 올리면 BUILD가 바뀌어 새 서비스 워커가 설치되고, 예전 저장본은 지운다.
// - 페이지와 manifest·아이콘은 새로 받아 보고, 안 되면 저장본을 쓴다.
// - 이름에 해시가 붙은 js·css(assets/)는 저장본을 먼저 쓴다 (내용이 바뀌면 이름이 바뀜).
const BUILD = 'dev';
const PRECACHE = ['./', './manifest.webmanifest', './icons/icon.svg'];
const PREFIX = 'bhnb-';
const CACHE = PREFIX + BUILD;
/** 앱 화면은 주소 뒤의 ?…와 상관없이 이 이름 하나로만 저장 (예전 사본이 쌓이거나 섞이지 않게) */
const SHELL = './';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      // 브라우저의 HTTP 캐시를 건너뛰고 서버에서 새로 받음 (예전 index.html이 섞이지 않게)
      .then((c) => c.addAll(PRECACHE.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      // 이 앱이 만든 예전 저장본만 지움 (같은 주소를 쓰는 다른 웹앱의 저장본은 건드리지 않음)
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

/** 앱 화면 주소인지 (…/ 또는 …/index.html) */
function isShell(url) {
  const scope = new URL(self.registration.scope).pathname;
  return url.pathname === scope || url.pathname === `${scope}index.html`;
}

/** 받은 응답을 저장한 뒤 그대로 돌려줌 (저장에 실패해도 응답은 돌려줌) */
function store(key, response) {
  if (!response.ok) return response;
  const copy = response.clone();
  return caches
    .open(CACHE)
    .then((c) => c.put(key, copy))
    .then(
      () => response,
      () => response,
    );
}

const fromCache = (key) => caches.match(key, { cacheName: CACHE });

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  // 관리자 페이지는 인터넷이 있어야 쓰는 것이라 저장해 두지 않는다 (옛 화면이 열리지 않게)
  if (url.pathname.startsWith(new URL('./admin/', self.registration.scope).pathname)) return;

  if (req.mode === 'navigate') {
    const shell = isShell(url);
    event.respondWith(
      fetch(req)
        .then((res) => (shell ? store(SHELL, res) : res))
        .catch(() => fromCache(shell ? SHELL : req).then((hit) => hit || fromCache(SHELL)))
        .then((res) => res || Response.error()),
    );
    return;
  }

  if (url.pathname.includes('/assets/')) {
    event.respondWith(fromCache(req).then((hit) => hit || fetch(req).then((res) => store(req, res))));
    return;
  }

  event.respondWith(
    fetch(req)
      .then((res) => store(req, res))
      .catch(() => fromCache(req).then((hit) => hit || Response.error())),
  );
});
