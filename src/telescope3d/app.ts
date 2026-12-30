// 세 화면(조립하기·살펴보기·움직이기)이 같이 쓰는 것
import * as THREE from 'three';
import { ACCENT, onPalette } from '../views/palette';
import { h } from './dom';
import type { Rig } from './rig';
import { PART_IDS, type PartId } from './spec';
import type { Stage, View } from './stage';

export interface Mode {
  enter(): void;
  leave(): void;
}
/** 무대와 안내 패널의 자리 (index.ts가 만든다) */
export interface Places {
  panel: HTMLElement;
  pins: HTMLElement;
  notice: HTMLElement;
}
export type ModeName = 'build' | 'explore' | 'motion';
export interface Pin {
  el: HTMLElement;
  at: () => THREE.Vector3;
  /** at에서 이 점 쪽으로 비켜 선다. 짚은 것(나사)을 가리지 않게 */
  aside?: () => THREE.Vector3;
  /** 제 너비의 몇 배만큼 옆으로 */
  shift?: number;
}
/** 비켜 선 단추와 나사 사이 (px), 나사 손잡이의 반지름 (m) */
const GAP = 10;
const KNOB = 0.016;

/** 3D의 한 점을 따라다니는 이름표나 단추 */
export class Pins {
  private items: Pin[] = [];
  constructor(private readonly stage: Stage, private readonly host: HTMLElement) {
    stage.beforeRender.push(() => this.place());
  }
  set(items: Pin[]): void {
    for (const i of this.items) i.el.remove();
    this.items = items;
    this.host.append(...items.map((i) => i.el));
    this.stage.draw();
  }
  private place(): void {
    const placed: { x: number; y: number; w: number; h: number }[] = [];
    for (const { el, at, aside, shift = 0 } of this.items) {
      const p = this.stage.toScreen(at());
      const [w, tall] = [el.offsetWidth, el.offsetHeight];
      p.x += w * shift;
      if (aside) {
        const to = this.stage.toScreen(aside());
        let [x, y] = [to.x - p.x, to.y - p.y];
        const d = Math.hypot(x, y);
        // 화면 쪽을 똑바로 향한 나사는 아래로 비킨다
        [x, y] = d > 4 ? [x / d, y / d] : [0, 1];
        // 단추의 가장자리가 어느 쪽에서든 손잡이에 닿지 않게
        const far = GAP + KNOB * this.stage.scaleAt(at()) + Math.min(w / 2 / Math.max(Math.abs(x), 1e-3), tall / 2 / Math.max(Math.abs(y), 1e-3));
        p.x += x * far;
        p.y += y * far;
      }
      // 앞에 놓은 것과 겹치면 위나 아래로 비킨다
      for (const b of placed) {
        const [dx, dy] = [(w + b.w) / 2, (tall + b.h) / 2];
        if (Math.abs(p.x - b.x) < dx && Math.abs(p.y - b.y) < dy) p.y = b.y + (p.y < b.y ? -dy : dy);
      }
      if (!p.behind && w) placed.push({ x: p.x, y: p.y, w, h: tall });
      el.style.transform = `translate(-50%, -50%) translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)`;
      el.style.visibility = p.behind ? 'hidden' : 'visible';
    }
  }
}

export class App {
  readonly panel: HTMLElement;
  readonly pins: Pins;
  private readonly tip = h('div', { class: 'tip', hidden: true });
  private noticeTimer = 0;
  private lit: THREE.Mesh[] = [];
  private readonly tinted = new Map<THREE.Material, THREE.Material>();

  constructor(readonly stage: Stage, readonly rig: Rig, readonly thumbs: Map<PartId, string>, private readonly places: Places, /** 다른 화면으로 */ readonly go: (mode: ModeName) => void) {
    this.panel = places.panel;
    this.pins = new Pins(stage, places.pins);
    places.pins.append(this.tip);
    onPalette(() => {
      for (const t of this.tinted.values()) t.dispose();
      this.tinted.clear();
      this.light(this.lit);
    });
  }

  /** 화면 위쪽에 잠깐 뜨는 알림 */
  notice(text: string, tone: 'info' | 'good' | 'warn' = 'info', ms = 4200): void {
    const el = this.places.notice;
    el.textContent = text;
    el.dataset.tone = tone;
    el.classList.add('show');
    clearTimeout(this.noticeTimer);
    this.noticeTimer = window.setTimeout(() => el.classList.remove('show'), ms);
  }
  hush(): void {
    this.places.notice.classList.remove('show');
  }

  /** 이 메시들만 진분홍으로: 고른 부품이나 지금 조일 나사 */
  light(meshes: THREE.Mesh[]): void {
    for (const m of this.lit) m.material = m.userData.material;
    this.lit = meshes;
    for (const m of meshes) {
      const base = m.userData.material as THREE.MeshStandardMaterial;
      if (!this.tinted.has(base)) {
        const t = base.clone();
        t.color.lerp(new THREE.Color(ACCENT), 0.85); // 본래 색을 조금 남겨 흰 곳과 검은 곳을 가린다
        t.emissive.set(ACCENT);
        t.emissiveIntensity = 0.25;
        t.metalness = 0;
        this.tinted.set(base, t);
      }
      m.material = this.tinted.get(base)!;
    }
    this.stage.draw();
  }
  /** 다 조립한 모습으로 */
  showAll(): void {
    for (const id of PART_IDS) this.rig.attach(id);
    this.rig.apply({ legs: 1, extend: 1 });
    this.stage.draw(true);
  }
  partCenter(id: PartId): THREE.Vector3 {
    return this.rig.bounds.get(id)!.getCenter(new THREE.Vector3()).applyMatrix4(this.rig.node(id).matrixWorld);
  }
  /** 마우스 옆의 이름표 */
  hover(tip: { x: number; y: number; text: string } | null): void {
    this.tip.hidden = !tip;
    if (!tip) return;
    this.tip.textContent = tip.text;
    this.tip.style.transform = `translate(${tip.x + 14}px, ${tip.y + 14}px)`;
  }
  get narrow(): boolean {
    return this.stage.host.clientWidth <= 760;
  }
}

export const VIEWS: { name: string; view: View }[] = [
  { name: '전체', view: { at: [0.05, 0.74, 0], dist: 3.5, yaw: 34, pitch: 12 } },
  { name: '가대', view: { at: [0, 1.1, -0.02], dist: 1.35, yaw: 62, pitch: 12 } },
  { name: '접안부', view: { at: [-0.02, 1.07, 0.34], dist: 1.1, yaw: -28, pitch: 24 } },
  { name: '동쪽 옆', view: { at: [0, 0.78, 0], dist: 3.4, yaw: 90, pitch: 3 } },
];
