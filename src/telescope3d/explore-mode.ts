// 살펴보기: 부품을 눌러 이름과 하는 일을 읽고, 펼쳐서 어떻게 이어지는지 본다
import * as THREE from 'three';
import { VIEWS, type App, type Mode } from './app';
import { h } from './dom';
import { FEATURES, INFO } from './info';
import { HOME } from './rig';
import { PART_IDS, partMass, type PartId } from './spec';

const SVG = 'http://www.w3.org/2000/svg';
/** 이름표는 좌우 두 줄로 세우고, 밑줄을 그대로 늘여 부품까지 잇는다 */
const LABEL_H = 27;

export class ExploreMode implements Mode {
  private active = false;
  private part: PartId | null = null;
  private feature: string | null = null;
  private spread = 0;
  private labels = true;
  private down: { x: number; y: number } | null = null;
  private readonly layer = h('div', { class: 'callouts', hidden: true });
  private readonly lines = document.createElementNS(SVG, 'svg');
  private readonly tags = new Map<PartId, { el: HTMLButtonElement; line: SVGPolylineElement; width: number }>();

  constructor(private readonly app: App) {
    const { stage } = app;
    this.layer.append(this.lines as unknown as HTMLElement);
    for (const id of PART_IDS) {
      const line = document.createElementNS(SVG, 'polyline');
      this.lines.append(line);
      const el = h('button', { class: 'callout', onclick: () => this.show(id) }, INFO[id].name);
      this.layer.append(el);
      this.tags.set(id, { el, line, width: 0 });
    }
    stage.host.append(this.layer);
    stage.beforeRender.push(() => this.place());
    const canvas = stage.renderer.domElement;
    canvas.addEventListener('pointerdown', (e) => (this.down = { x: e.clientX, y: e.clientY }));
    canvas.addEventListener('pointerup', (e) => {
      if (!this.active || !this.down || Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) > 5) return;
      const hit = this.pick(e.clientX, e.clientY);
      if (hit) this.show(hit.part, hit.feature);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!this.active || e.buttons || e.pointerType === 'touch') return;
      const hit = this.pick(e.clientX, e.clientY);
      canvas.style.cursor = hit ? 'pointer' : '';
      const r = stage.host.getBoundingClientRect();
      const name = hit && (FEATURES[hit.feature]?.name ?? INFO[hit.part].name);
      app.hover(name ? { x: e.clientX - r.left, y: e.clientY - r.top, text: name } : null);
    });
    canvas.addEventListener('pointerleave', () => this.active && app.hover(null));
  }

  enter(): void {
    this.active = true;
    this.app.showAll();
    this.app.rig.apply({ ...HOME });
    this.explode();
    this.layer.hidden = !this.labels;
    this.app.stage.look(VIEWS[0].view);
    if (this.part) this.show(this.part, this.feature);
    else this.render();
  }
  leave(): void {
    this.active = false;
    this.layer.hidden = true;
    this.app.light([]);
    this.app.hover(null);
  }

  private pick(x: number, y: number): { part: PartId; feature: string } | null {
    const { rig, stage } = this.app;
    const hit = stage.ray(x, y).intersectObject(rig.root, true)[0];
    const part = hit && rig.partOf(hit.object);
    return part ? { part, feature: hit.object.name.split('__')[0] } : null;
  }
  private meshes(part: PartId, feature: string | null): THREE.Mesh[] {
    return this.app.rig.meshesOf(part).filter((m) => !feature || m.name.startsWith(`${feature}__`));
  }
  private inside(part: PartId): string[] {
    return [...new Set(this.app.rig.meshesOf(part).map((m) => m.name.split('__')[0]))].filter((k) => FEATURES[k]);
  }
  show(part: PartId, feature: string | null = null): void {
    this.part = part;
    // 세부가 하나뿐인 부품은 부품 설명으로 충분하다
    this.feature = feature && FEATURES[feature] && this.inside(part).length > 1 ? feature : null;
    this.app.light(this.meshes(part, this.feature));
    for (const [id, t] of this.tags) {
      t.el.setAttribute('aria-pressed', String(id === part));
      t.width = 0; // 고른 이름은 굵어져 너비가 달라진다
    }
    this.render();
    if (this.active) this.app.panel.scrollTop = 0; // 아래쪽 카드를 골라도 설명이 보이게
  }

  private explode(): void {
    const { rig, stage } = this.app;
    for (const id of PART_IDS) {
      const d = INFO[id].explode ?? INFO[id].from;
      rig.attach(id, [d[0] * this.spread, d[1] * this.spread, d[2] * this.spread]);
    }
    stage.draw(true);
  }
  /** 이름표를 세우고 선을 긋는다 */
  private place(): void {
    if (!this.active || !this.labels) return;
    const { stage } = this.app;
    const W = stage.host.clientWidth;
    const H = stage.host.clientHeight;
    this.lines.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const at = PART_IDS.map((id) => ({ id, ...stage.toScreen(this.app.partCenter(id)) }));
    const middle = stage.toScreen(stage.controls.target).x;
    // 양쪽에 고르게: 가운데에서 먼 것부터 제 쪽에 놓고, 한쪽이 넘치면 반대쪽으로
    const sides: Record<'l' | 'r', typeof at> = { l: [], r: [] };
    const cap = Math.ceil(PART_IDS.length / 2) + 1;
    for (const p of [...at].sort((a, b) => Math.abs(b.x - middle) - Math.abs(a.x - middle))) {
      const s = p.x < middle ? 'l' : 'r';
      sides[sides[s].length < cap ? s : s === 'l' ? 'r' : 'l'].push(p);
    }
    const top = 64;
    const bottom = H - 64;
    for (const [side, list] of Object.entries(sides)) {
      list.sort((a, b) => a.y - b.y);
      const ys = list.map((p) => Math.max(top, Math.min(bottom, p.y)));
      for (let i = 1; i < ys.length; i++) ys[i] = Math.max(ys[i], ys[i - 1] + LABEL_H);
      const over = ys.length ? ys[ys.length - 1] - bottom : 0;
      if (over > 0) {
        ys[ys.length - 1] -= over;
        for (let i = ys.length - 2; i >= 0; i--) ys[i] = Math.min(ys[i], ys[i + 1] - LABEL_H);
      }
      list.forEach((p, i) => {
        const t = this.tags.get(p.id)!;
        t.width ||= t.el.offsetWidth;
        const x = side === 'l' ? 14 : W - 14 - t.width;
        const [from, elbow] = side === 'l' ? [x, x + t.width + 10] : [x + t.width, x - 10];
        const base = Math.round(ys[i]) + 12.5;
        t.el.style.transform = `translate(${x}px, ${base - 24.5}px)`;
        t.line.setAttribute('points', `${from},${base} ${elbow},${base} ${p.x.toFixed(1)},${p.y.toFixed(1)}`);
        t.line.classList.toggle('on', p.id === this.part);
      });
    }
  }

  private render(): void {
    if (!this.active) return;
    const { part } = this;
    const info = part && INFO[part];
    const f = this.feature ? FEATURES[this.feature] : null;
    const inside = part ? this.inside(part) : [];
    const m = part ? partMass(part) : 0;
    const { panel } = this.app;
    const scroll = panel.scrollTop;
    const focus = document.activeElement?.getAttribute('data-key');
    const slider = h('input', {
      type: 'range', min: '0', max: '1', step: '0.01', value: String(this.spread), id: 'spread', 'data-key': 'spread',
      oninput: (e: Event) => {
        this.spread = Number((e.target as HTMLInputElement).value);
        this.explode();
        this.app.stage.dolly([0.05, 0.74 + 0.2 * this.spread, 0], 3.5 + 1.1 * this.spread);
      },
    });
    panel.replaceChildren(h('div', {},
      ...(info ? [
        h('p', { class: 'hint' }, f ? info.name : '부품'),
        h('h2', {}, f ? f.name : info.name),
        h('p', {}, f ? f.text : info.role),
        h('dl', { class: 'notes' },
          h('dt', {}, `${f ? `${info.name} ` : ''}무게`), h('dd', {}, `약 ${m >= 1 ? `${m.toFixed(1)} kg` : `${Math.round(m * 100) * 10} g`} (재질로 계산한 모형 값)`)),
      ] : [
        h('h2', {}, '부품을 눌러 보세요'),
        h('p', {}, '모형, 이름표, 부품 그림 어디를 눌러도 돼요.'),
      ]),
      inside.length > 1 ? h('div', { class: 'chips' }, ...inside.map((k) => h('button', {
        class: k === this.feature ? 'chip on' : 'chip', 'aria-pressed': String(k === this.feature), 'data-key': k, onclick: () => this.show(part!, k === this.feature ? null : k),
      }, FEATURES[k].name))) : null,
      h('div', { class: 'row col' }, h('label', { for: 'spread' }, '펼쳐 보기'), slider),
      h('label', { class: 'lab-check' }, h('input', {
        type: 'checkbox', checked: this.labels, 'data-key': 'labels',
        onchange: (e: Event) => {
          this.labels = (e.target as HTMLInputElement).checked;
          this.layer.hidden = !this.labels;
          this.app.stage.draw();
        },
      }), '이름표 보기')),
      h('div', { class: 'parts' }, h('h3', {}, '부품 목록'), h('div', { class: 'cards' }, ...PART_IDS.map((id) => h('button', {
        class: 'card', 'data-id': id, 'data-key': id, 'data-state': 'off', 'aria-pressed': String(id === this.part), onclick: () => this.show(id),
      }, h('img', { src: this.app.thumbs.get(id), alt: '', draggable: 'false' }), h('span', {}, INFO[id].name))))),
    );
    panel.scrollTop = scroll;
    if (focus) panel.querySelector<HTMLElement>(`[data-key="${focus}"]`)?.focus({ preventScroll: true });
  }
}
