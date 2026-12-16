// 세 화면(조립하기·살펴보기·움직이기)이 같이 쓰는 것
import * as THREE from 'three';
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
}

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
    for (const { el, at } of this.items) {
      const p = this.stage.toScreen(at());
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
  private readonly glow = new Map<THREE.Material, THREE.Material>();

  constructor(readonly stage: Stage, readonly rig: Rig, readonly thumbs: Map<PartId, string>, private readonly places: Places, /** 다른 화면으로 */ readonly go: (mode: ModeName) => void) {
    this.panel = places.panel;
    this.pins = new Pins(stage, places.pins);
    places.pins.append(this.tip);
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

  /** 이 메시들만 밝게 */
  light(meshes: THREE.Mesh[]): void {
    for (const m of this.lit) m.material = m.userData.material;
    this.lit = meshes;
    for (const m of meshes) {
      const base = m.userData.material as THREE.MeshStandardMaterial;
      if (!this.glow.has(base)) {
        const g = base.clone();
        g.emissive = new THREE.Color('#d08a1f');
        g.emissiveIntensity = base.name === 'brass' ? 0.9 : 0.34; // 놋쇠는 본래 색이 비슷해서 더 밝게
        this.glow.set(base, g);
      }
      m.material = this.glow.get(base)!;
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
  { name: '가대', view: { at: [0, 1.07, -0.02], dist: 1.35, yaw: 62, pitch: 12 } },
  { name: '접안부', view: { at: [-0.02, 1.03, 0.34], dist: 1.1, yaw: -28, pitch: 24 } },
  { name: '동쪽 옆', view: { at: [0, 0.78, 0], dist: 3.4, yaw: 90, pitch: 3 } },
];
