// 웹앱 설치와 오프라인 사용
// - 웹 주소(https)로 열었을 때: 서비스 워커를 등록해 한 번 연 뒤에는 인터넷 없이도 열리게 함
// - 브라우저가 설치를 허락하면(크롬·엣지) "앱으로 설치" 버튼을 보여 줌
// - 파일 하나짜리 HTML(file://)로 열었을 때는 둘 다 쓰지 않음

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function setupAppInstall(installBtn: HTMLButtonElement, offlineLink: HTMLAnchorElement): void {
  const onWeb = location.protocol === 'https:' || location.protocol === 'http:';
  // 웹으로 열었을 때만 "파일 받기" 링크를 보여 줌 (파일로 열었으면 이미 그 파일)
  offlineLink.hidden = !onWeb || !import.meta.env.PROD;

  if (onWeb && import.meta.env.PROD && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      /* 저장 기능을 못 써도 화면은 그대로 동작 */
    });
  }

  let deferred: InstallPromptEvent | null = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as InstallPromptEvent;
    installBtn.hidden = false;
  });
  window.addEventListener('appinstalled', () => {
    installBtn.hidden = true;
    deferred = null;
  });
  installBtn.addEventListener('click', async () => {
    if (!deferred) return;
    await deferred.prompt();
    await deferred.userChoice;
    deferred = null;
    installBtn.hidden = true;
  });
}
