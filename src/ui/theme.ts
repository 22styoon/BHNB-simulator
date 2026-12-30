// [색 반전] 단추. 흰 종이 성도와, 종이로 바꾸기 전에 쓰던 짙은 남색 화면을 오간다.
// 위쪽 줄(#theme-toggle)과 활동 고르기의 맨 윗줄에 하나씩 있고 같은 값을 보인다.
// 고른 색은 이 컴퓨터에 남는다. index.html의 짧은 스크립트가 첫 그림 전에 data-theme을 먼저 달아 화면이 번쩍이지 않게 한다.
import { onPalette, setTheme, theme, type Theme } from '../views/palette';

/** index.html의 스크립트도 같은 이름을 쓴다 */
const KEY = 'bhnb.theme';

function apply(next: Theme): void {
  if (next === 'night') document.documentElement.dataset.theme = next;
  else delete document.documentElement.dataset.theme;
  setTheme(next);
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--bg').trim());
}
apply(document.documentElement.dataset.theme === 'night' ? 'night' : 'paper');

/** 단추에 [색 반전]을 맡긴다. 눌린 모습이면 남색 화면이다 */
export function themeButton(button: HTMLButtonElement): HTMLButtonElement {
  const show = () => {
    const night = theme() === 'night';
    button.setAttribute('aria-pressed', String(night));
    button.title = night ? '흰 종이 화면으로 돌아가기' : '짙은 남색 화면으로 바꾸기';
  };
  button.addEventListener('click', () => {
    const next = theme() === 'night' ? 'paper' : 'night';
    apply(next);
    try {
      localStorage.setItem(KEY, next);
    } catch {
      /* 저장이 막혀 있으면 이번에만 */
    }
  });
  onPalette(show);
  show();
  return button;
}
