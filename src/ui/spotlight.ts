// 화면의 한 곳을 짚어 준다: 빛나는 테두리와 말풍선. 할 일 줄(짚어 주기)과 화면 안내가 함께 쓴다.
// 테두리는 누름을 가로채지 않는다. 짚은 단추를 그대로 눌러 쓸 수 있다.
import { h } from './dom';

const layer = () => {
  let el = document.getElementById('spot-layer');
  if (!el) {
    el = h('div', { id: 'spot-layer', class: 'spot-layer' });
    document.body.append(el);
  }
  return el;
};
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 보이는(그려진) 요소인가 */
export const shown = (el: Element | null | undefined): el is HTMLElement =>
  !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';

/** 짚을 것. 여러 요소(이름표와 그 아래 막대 등)는 하나로 두른다 */
export type Target = HTMLElement | HTMLElement[];
const parts = (t: Target) => (Array.isArray(t) ? t : [t]);
const visibleTarget = (t: Target) => parts(t).some(shown);

interface Spot {
  rings: HTMLElement[];
  bubble: HTMLElement;
  targets: Target[];
  /** 말풍선을 붙일 곳. 대상이 없으면 이것 아래에 둔다 */
  anchor: HTMLElement;
  frame: number;
  stop: () => void;
}
let current: Spot | null = null;

/** 짚은 것을 모두 치운다 */
export function clearSpot(): void {
  current?.stop();
}

/** 화면 밖(또는 패널 스크롤 밖)이면 보이게 굴린다 */
function bringIntoView(targets: Target[]): void {
  const first = targets.length ? parts(targets[0]).find(shown) : null;
  if (!first) return;
  const r = first.getBoundingClientRect();
  // 아래쪽 시간 막대에 가려진 것도 화면 밖으로 친다
  const foot = document.querySelector('footer.timeline:not([hidden])');
  const floor = foot && !foot.contains(first) ? Math.min(innerHeight, foot.getBoundingClientRect().top) : innerHeight;
  const inside = r.top >= 0 && r.bottom <= floor && r.left >= 0 && r.right <= innerWidth;
  // 가운데로 굴린다. 'nearest'는 아래쪽에 붙은 시간 막대 뒤로 숨기도 한다
  if (!inside) first.scrollIntoView({ block: r.height > innerHeight * 0.7 ? 'start' : 'center', inline: 'nearest', behavior: still() ? 'auto' : 'smooth' });
}

function place(spot: Spot): void {
  const pad = 5;
  const vw = document.documentElement.clientWidth, vh = innerHeight;
  let box: DOMRect | null = null;
  for (let i = 0; i < spot.targets.length; i++) {
    const ring = spot.rings[i];
    const rects = parts(spot.targets[i]).filter(shown).map((el) => el.getBoundingClientRect());
    ring.hidden = !rects.length;
    if (!rects.length) continue;
    // 화면보다 큰 대상(하늘 전체 등)은 보이는 부분만 두른다
    const left = Math.max(Math.min(...rects.map((r) => r.left)) - pad, 2), top = Math.max(Math.min(...rects.map((r) => r.top)) - pad, 2);
    const right = Math.min(Math.max(...rects.map((r) => r.right)) + pad, vw - 2), bottom = Math.min(Math.max(...rects.map((r) => r.bottom)) + pad, vh - 2);
    Object.assign(ring.style, { left: `${left}px`, top: `${top}px`, width: `${Math.max(right - left, 8)}px`, height: `${Math.max(bottom - top, 8)}px` });
    box ??= new DOMRect(left, top, right - left, bottom - top);
  }
  const b = spot.bubble;
  const target: DOMRect = box ?? spot.anchor.getBoundingClientRect();
  const w = b.offsetWidth, hgt = b.offsetHeight, gap = 10;
  let y: number;
  if (target.bottom + gap + hgt <= vh - 8) y = target.bottom + gap;
  else if (target.top - gap - hgt >= 8) y = target.top - gap - hgt;
  else y = Math.min(Math.max(target.top + 12, 8), vh - hgt - 8); // 큰 대상은 그 안쪽 위에
  const x = Math.min(Math.max(target.left, 8), Math.max(8, vw - w - 8));
  b.style.left = `${x}px`;
  b.style.top = `${y}px`;
}

function open(targets: Target[], bubble: HTMLElement, anchor: HTMLElement, dim: boolean, onStop?: () => void): Spot {
  clearSpot();
  const root = layer();
  const rings = targets.map(() => h('div', { class: 'spot-ring' + (dim ? ' dim' : '') + (still() ? '' : ' pulse'), 'aria-hidden': 'true' }));
  root.replaceChildren(...rings, bubble);
  const spot: Spot = {
    rings, bubble, targets, anchor, frame: 0,
    stop() {
      cancelAnimationFrame(spot.frame);
      root.replaceChildren();
      if (current === spot) current = null;
      onStop?.();
    },
  };
  const loop = () => {
    place(spot);
    spot.frame = requestAnimationFrame(loop);
  };
  loop();
  current = spot;
  return spot;
}

const FOCUSABLE = 'button:not(:disabled), select:not(:disabled), input:not(:disabled), a[href], summary, canvas[tabindex], [tabindex]:not([tabindex="-1"])';

/**
 * 할 일 한 단계를 짚는다. targets가 비어 있으면 아직 보이지 않는다고 anchor 아래에 알린다.
 * 다른 곳을 누르거나 Esc를 누르면, 또는 잠시 뒤에 저절로 사라진다.
 */
export function pointAt(targets: Target[], text: string, anchor: HTMLElement, missing: string): void {
  const found = targets.filter(visibleTarget);
  const bubble = h('div', { class: 'spot-bubble' + (found.length ? '' : ' missing'), role: 'status' },
    found.length ? h('span', { class: 'spot-here' }, '여기예요') : null, h('span', {}, found.length ? text : missing));
  bringIntoView(found);
  // Esc는 짚은 것만 치운다(고른 천체까지 풀지 않게)
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    spot.stop();
  };
  const onDown = (e: PointerEvent) => {
    if (e.target instanceof Node && anchor.contains(e.target)) return; // 같은 단계를 다시 누르면 새로 짚는다
    spot.stop();
  };
  const timer = window.setTimeout(() => spot.stop(), found.length ? 6500 : 4000);
  const spot = open(found, bubble, anchor, false, () => {
    clearTimeout(timer);
    removeEventListener('keydown', onKey, true);
    removeEventListener('pointerdown', onDown, true);
  });
  addEventListener('keydown', onKey, true);
  addEventListener('pointerdown', onDown, true);
  // 키보드로 누른 사람은 짚은 조작으로 바로 옮겨 간다
  const first = found.length ? parts(found[0]).find(shown) : undefined;
  const control = first?.matches(FOCUSABLE) ? first : first?.querySelector<HTMLElement>(FOCUSABLE);
  if (control && anchor.matches(':focus-visible')) control.focus({ preventScroll: true });
}

export interface TourStop {
  el: HTMLElement | null;
  title: string;
  text: string;
}

/** 화면 안내: 화면의 큰 부분을 차례로 짚는다. 보이지 않는 곳은 건너뛴다 */
export function runTour(all: TourStop[], done?: () => void): void {
  const stops = all.filter((s) => shown(s.el)) as (TourStop & { el: HTMLElement })[];
  if (!stops.length) return;
  const back = document.activeElement as HTMLElement | null;
  let i = 0;
  const title = h('strong', { id: 'tour-title' });
  const text = h('p', { id: 'tour-text' });
  const count = h('span', { class: 'tour-count' });
  const prev = h('button', { type: 'button', class: 'plain' }, '이전') as HTMLButtonElement;
  const next = h('button', { type: 'button', class: 'primary' }) as HTMLButtonElement;
  const close = h('button', { type: 'button', class: 'plain tour-close', 'aria-label': '화면 안내 닫기', title: '닫기 (Esc)' }, '×');
  const bubble = h('div', { class: 'spot-bubble tour', role: 'dialog', 'aria-labelledby': 'tour-title', 'aria-describedby': 'tour-text' },
    h('div', { class: 'tour-head' }, title, close), text, h('div', { class: 'tour-foot' }, count, prev, next));
  let spot: Spot | null = null;
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    removeEventListener('keydown', onKey, true);
    removeEventListener('pointerdown', onDown, true);
    spot?.stop();
    if (back?.isConnected) back.focus({ preventScroll: true });
    done?.();
  };
  const show = (n: number) => {
    i = n;
    const s = stops[i];
    title.textContent = s.title;
    text.textContent = s.text;
    count.textContent = `${i + 1} / ${stops.length}`;
    prev.disabled = i === 0;
    next.textContent = i === stops.length - 1 ? '마치기' : '다음';
    bringIntoView([s.el]);
    spot = open([s.el], bubble, s.el, true);
    next.focus({ preventScroll: true });
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      end();
    } else if (bubble.contains(document.activeElement) && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'ArrowLeft' && i > 0) show(i - 1);
      else if (e.key === 'ArrowRight') (i < stops.length - 1 ? show(i + 1) : end());
    }
  };
  const onDown = (e: PointerEvent) => {
    if (!(e.target instanceof Node) || !bubble.contains(e.target)) end();
  };
  prev.addEventListener('click', () => i > 0 && show(i - 1));
  next.addEventListener('click', () => (i < stops.length - 1 ? show(i + 1) : end()));
  close.addEventListener('click', end);
  addEventListener('keydown', onKey, true);
  addEventListener('pointerdown', onDown, true);
  show(0);
}
