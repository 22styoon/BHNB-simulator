// 극축 망원경 들여다보기: 무대 위에 띄우는 둥근 시야와 고도·방위 조절 나사
import { bvToColor } from '../engine/catalog';
import { INK, ON_PHOTO } from '../views/palette';
import { h } from './dom';
import { ALIGNED, FIELD, POLARIS, type PolarSky, type Spot } from './polar-sky';

/** 나사를 한 번 누를 때 움직이는 각 (도). 누르고 있으면 되풀이한다 */
const STEP = 0.02;
const REPEAT_MS = 45;
/** 1도를 몇 칸으로 그리는지 (시야의 반지름이 100칸) */
const U = 100 / FIELD;
const n = (v: number) => v.toFixed(2);
/** 그림의 너비 (칸). 시야 둘레에 방향을 쓸 자리까지 */
const BOX = 232;
/** 글자가 화면에서 이보다 작아지지 않게 한다 (px) */
const MIN_TEXT = 12;

/** 단추: 극축을 움직이는 쪽. 화살표는 그때 별이 시야에서 움직이는 쪽이다 */
export const SCREWS = [
  { text: '▲ 위로', label: '극축을 위로', alt: 1, az: 0 },
  { text: '▼ 아래로', label: '극축을 아래로', alt: -1, az: 0 },
  { text: '◀ 서쪽으로', label: '극축을 서쪽으로', alt: 0, az: -1 },
  { text: '동쪽으로 ▶', label: '극축을 동쪽으로', alt: 0, az: 1 },
];
/** 시야 둘레에 적는 실제 방향. x는 오른쪽, y는 아래쪽이 + */
export const RIM = [
  { text: '지평선 쪽', x: 0, y: -1 },
  { text: '천정 쪽', x: 0, y: 1 },
  { text: '동', x: -1, y: 0 },
  { text: '서', x: 1, y: 0 },
];

export class PolarScope {
  readonly el: HTMLElement;
  /** 북극성의 이름과 하늘의 북극을 보인다. 실제 극축 망원경에는 없는 도움말이다 */
  names = true;
  private readonly view = h('div', { class: 'view', role: 'img' });
  /** 누르고 있는 손가락마다 하나씩 */
  private readonly held = new Map<number, number>();
  private sky: PolarSky | null = null;
  /** 글자 크기 (칸). 시야가 작아지면 그만큼 크게 쓴다 */
  private text = 0;

  /** turn = 나사를 돌렸다 (극축의 고도와 방위를 몇 도 바꿀지), close = 그만 본다 */
  constructor(turn: (alt: number, az: number) => void, close: () => void) {
    const [up, down, west, east] = SCREWS.map(({ text, label, alt, az }) => h('button', {
      type: 'button',
      'aria-label': label,
      // 마우스와 손가락은 누르고 있는 동안 되풀이하고, 키보드는 click으로 받는다
      onpointerdown: (e: Event) => {
        const p = e as PointerEvent;
        if (p.button > 0) return;
        (p.currentTarget as HTMLElement).setPointerCapture(p.pointerId);
        this.hold(p.pointerId, () => turn(alt * STEP, az * STEP));
      },
      onlostpointercapture: (e: Event) => this.release((e as PointerEvent).pointerId),
      oncontextmenu: (e: Event) => e.preventDefault(), // 휴대 화면에서 길게 눌러도 메뉴가 뜨지 않게
      onclick: (e: Event) => (e as MouseEvent).detail === 0 && turn(alt * STEP, az * STEP),
    }, text));
    this.el = h('div', {
      class: 't3d-scope', role: 'group', 'aria-label': '극축 망원경으로 본 모습', hidden: true,
      onkeydown: (e: Event) => (e as KeyboardEvent).key === 'Escape' && close(),
    },
      this.view,
      h('div', { class: 'screws' },
        h('span', { class: 'short' }, '나사를 돌려 극축을'),
        h('span', {}, '고도 조절 나사로 극축을'), up, down,
        h('span', {}, '방위 조절 나사로 극축을'), west, east),
      h('button', { type: 'button', class: 'close', onclick: close }, '그만 보기'));
    new ResizeObserver(() => {
      const w = this.view.clientWidth;
      if (!w) return;
      this.text = Math.max(5.6, (MIN_TEXT * BOX) / w);
      this.repaint();
    }).observe(this.view);
  }
  get open(): boolean {
    return !this.el.hidden;
  }
  show(on: boolean): void {
    this.el.hidden = !on;
    if (!on) for (const id of [...this.held.keys()]) this.release(id);
  }
  private hold(id: number, f: () => void): void {
    this.release(id);
    f();
    const again = () => {
      f();
      this.held.set(id, window.setTimeout(again, REPEAT_MS));
    };
    this.held.set(id, window.setTimeout(again, 350));
  }
  private release(id: number): void {
    clearTimeout(this.held.get(id));
    this.held.delete(id);
  }

  repaint(): void {
    if (this.sky) this.draw(this.sky);
  }
  draw(sky: PolarSky): void {
    this.sky = sky;
    const size = this.text;
    const at = (p: Spot) => `cx="${n(p.x * U)}" cy="${n(p.y * U)}"`;
    // 두 이름이 겹치지 않게, 북극성은 북극의 반대쪽으로 비켜 오른쪽에, 북극은 왼쪽에 쓴다
    const below = sky.polaris.y > sky.pole.y;
    const label = (p: Spot, text: string, right: boolean) => `<text x="${n(p.x * U + (right ? 5 : -5))}" y="${n(p.y * U + (right === below ? 3 + size * 0.8 : -4))}"${right ? '' : ' text-anchor="end"'} fill="${ON_PHOTO.ink}" stroke="${ON_PHOTO.halo}" stroke-width="2" paint-order="stroke">${text}</text>`;
    const inside = (p: Spot) => Math.hypot(p.x, p.y) < FIELD;
    const r = sky.radius * U;
    // 하루를 12칸으로 나눈 눈금: 한 칸에 두 시간
    const ticks = Array.from({ length: 12 }, (_, i) => {
      const a = (i * Math.PI) / 6;
      const [x, y] = [Math.cos(a), Math.sin(a)];
      return `M${n(x * (r - 1.6))} ${n(y * (r - 1.6))}L${n(x * (r + 1.6))} ${n(y * (r + 1.6))}`;
    }).join('');
    const stars = sky.stars.map((s) => `<circle ${at(s)} r="${n(Math.max(0.55, 2.7 - 0.36 * s.mag))}" fill="${bvToColor(s.bv)}"/>`).join('');
    const ok = sky.error < ALIGNED;
    this.view.setAttribute('aria-label', ok ? '북극성이 작은 동그라미 안에 있어요.'
      : inside(sky.polaris) ? `북극성이 작은 동그라미에서 ${sky.error.toFixed(1)}도 떨어져 있어요.` : '북극성이 시야에 보이지 않아요.');
    const rim = RIM.map(({ text, x, y }) => `<text x="${x * 111}" y="${n(y < 0 ? -105 : y > 0 ? 104.5 + size * 0.85 : size * 0.36)}" text-anchor="middle" fill="${INK}">${text}</text>`).join('');
    this.view.innerHTML = `<svg viewBox="${-BOX / 2} ${-BOX / 2} ${BOX} ${BOX}" font-size="${n(size)}" aria-hidden="true">
      <defs><clipPath id="t3d-scope-field"><circle r="100"/></clipPath></defs>
      <circle r="100" fill="#020511"/>
      <g clip-path="url(#t3d-scope-field)" fill="none">
        <path d="M-100 0H-3M3 0H100M0 -100V-3M0 3V100${ticks}" stroke="${ON_PHOTO.muted}" stroke-width=".5"/>
        <circle r="${n(r)}" stroke="${ON_PHOTO.muted}" stroke-width=".7"/>
        <circle ${at(sky.target)} r="${n(ALIGNED * U)}" stroke="${ON_PHOTO.accent}" stroke-width="${ok ? 2 : 1.1}"/>
        ${this.names && sky.stars.some((s) => s.hip === POLARIS) ? label(sky.polaris, '북극성', true) : ''}
        ${this.names && inside(sky.pole) ? `${label(sky.pole, '하늘의 북극', false)}<path stroke="${ON_PHOTO.ink}" stroke-width=".8" transform="translate(${n(sky.pole.x * U)} ${n(sky.pole.y * U)})" d="M-3 -3L3 3M3 -3L-3 3"/>` : ''}
        ${stars}
      </g>
      <circle r="101.6" fill="none" stroke="${INK}" stroke-width=".5"/>
      ${rim}
    </svg>`;
  }
}
