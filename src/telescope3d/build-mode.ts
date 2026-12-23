// 조립하기: 부품을 끌어다 끼우고, 순서가 틀리면 까닭을 알려 준다
import * as THREE from 'three';
import type { App, Mode } from './app';
import { Assembly, RULES, TWIN, type Problem, type Task } from './assembly';
import { h, josa, store } from './dom';
import { INFO } from './info';
import { BUILD } from './rig';
import { PART_IDS, partMass, type PartId } from './spec';
import type { View } from './stage';

export const SAVE = 'bhnb.telescope3d.v1';
export interface Progress {
  placed: number;
  total: number;
  done: boolean;
  guided: boolean;
  mistakes: number;
}
const OVERVIEW: View = { at: [0.62, 0.5, 0.02], dist: 4.3, yaw: 20, pitch: 21 };
/** 좁은 화면: 삼각대 자리와 바닥에 놓인 부품이 함께 보이게 */
const OVERVIEW_NARROW: View = { at: [0.72, 0.36, 0.05], dist: 4.3, yaw: 20, pitch: 26 };
const ALONE: View = { at: [0.04, 0.76, 0], dist: 3.7, yaw: 32, pitch: 12 };
/** 스스로 조립에서는 차례가 드러나지 않게 섞어 놓는다 */
const SHUFFLED: PartId[] = [
  'p_tube', 'p_cw_cap', 'p_mount', 'p_eyepiece', 'p_center_shaft', 'p_counterweight', 'p_tripod',
  'p_finder', 'p_slow_dec', 'p_tray', 'p_diagonal', 'p_cw_shaft', 'p_slow_ra',
];
const KIND: Record<Problem['kind'], string> = {
  socket: '끼울 자리가 아직 없어요',
  order: '순서를 다시 생각해 보세요',
  unsafe: '위험한 순서예요',
  loose: '조이지 않은 나사가 있어요',
};
const kg = (id: PartId) => {
  const m = partMass(id);
  return m >= 1 ? `${m.toFixed(1)} kg` : `${Math.round(m * 100) * 10} g`;
};

interface Drag {
  id: PartId;
  pointer: number;
  plane: THREE.Plane;
  center: THREE.Vector3;
  snapped: boolean;
}

export class BuildMode implements Mode {
  readonly asm = new Assembly();
  guided = true;
  /** 패널에 보이는 부품. 스스로 조립에서 아직 고르지 않았으면 null */
  selected: PartId | null = null;
  private active = false;
  /** 화면을 떠난 횟수. 떠나기 전에 시작한 움직임이 다른 화면의 모형을 건드리지 않게 한다 */
  private visit = 0;
  busy = false;
  private problem: Problem | null = null;
  private drag: Drag | null = null;
  private press: { id: PartId; x: number; y: number; pointer: number } | null = null;
  private readonly ghost = new THREE.Group();
  private readonly mat = makeMat();
  private readonly ghostMaterials = [
    new THREE.MeshBasicMaterial({ color: '#efc27f', transparent: true, opacity: 0.2, depthWrite: false }),
    new THREE.MeshBasicMaterial({ color: '#efc27f', transparent: true, opacity: 0.1, depthWrite: false, depthTest: false }),
  ];
  private readonly arrow = new THREE.ArrowHelper(new THREE.Vector3(0, 1, 0), new THREE.Vector3(), 0.1, '#efc27f', 0.03, 0.018);

  /** 조립 상태가 바뀌면 불린다 */
  onProgress: (p: Progress) => void = () => {};

  constructor(private readonly app: App) {
    const { stage } = app;
    this.mat.visible = this.ghost.visible = this.arrow.visible = false;
    for (const m of [this.arrow.line.material, this.arrow.cone.material] as THREE.Material[]) {
      m.depthTest = false;
      m.transparent = true;
    }
    stage.scene.add(this.mat, this.ghost, this.arrow);
    const saved = store<{ guided: boolean; log: Task[]; mistakes: number }>(SAVE);
    if (Array.isArray(saved?.log)) {
      this.asm.replay(saved.log);
      this.asm.mistakes = saved.mistakes || 0;
      this.guided = saved.guided !== false;
    }
    stage.host.addEventListener('pointerdown', (e) => this.onDown(e), true);
    stage.host.addEventListener('pointermove', (e) => this.onHover(e));
    stage.host.addEventListener('pointerleave', () => this.app.hover(null));
    addEventListener('pointermove', (e) => this.onMove(e));
    addEventListener('pointerup', (e) => void this.onUp(e, true));
    addEventListener('pointercancel', (e) => void this.onUp(e, false));
    addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.drag) void this.drop(false);
    });
  }

  enter(): void {
    this.active = true;
    this.problem = null;
    this.mat.visible = true;
    this.app.rig.apply(BUILD);
    this.settle();
    this.selectNext();
    this.render();
    this.frame(0);
  }
  leave(): void {
    if (this.drag) void this.drop(false);
    this.active = false;
    this.setScrews(() => false);
    this.visit++;
    this.mat.visible = this.ghost.visible = this.arrow.visible = false;
    this.app.pins.set([]);
    this.app.light([]);
    this.app.hover(null);
  }

  /** 이 화면에 있는 동안만 모형을 움직인다. 떠나면 남은 움직임은 건너뛴다 */
  private mover(): (ms: number, f: (t: number) => void) => Promise<void> {
    const { visit } = this;
    return (ms, f) => this.app.stage.animate(visit === this.visit ? ms : 0, (t) => {
      if (visit === this.visit) f(t);
    });
  }

  // ---------- 모형을 상태에 맞추기 ----------
  private settle(): void {
    const { rig, stage } = this.app;
    const { on, tight } = this.asm;
    for (const id of PART_IDS) if (on.has(id)) rig.attach(id);
    const standing = on.has('p_tripod') ? 1 : 0;
    rig.apply({ legs: standing, extend: standing });
    this.setScrews((id) => !tight.has(id));
    // 매트로 옮길 때는 안쪽 부품부터: 큰 부품에 딸려 가지 않게
    for (const id of [...PART_IDS].reverse()) if (!on.has(id)) this.toMat(id);
    stage.draw(true);
  }
  /** 나사를 풀거나 조인 모양으로 */
  private setScrews(loose: (id: PartId) => boolean): void {
    for (const id of PART_IDS) for (const k of RULES[id].screws ?? []) this.app.rig.turnScrew(k, loose(id) ? 1 : 0);
  }
  /** 매트 위의 자리 */
  private matPose(id: PartId): { p: THREE.Vector3; q: THREE.Quaternion } {
    const { x, z, rot = [0, 0, 0] } = INFO[id].mat;
    const d = Math.PI / 180;
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2)
      .multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0] * d, rot[1] * d, rot[2] * d)));
    const o = this.app.rig.node(id);
    const keep = { p: o.position.clone(), q: o.quaternion.clone() };
    o.position.set(0, 0, 0);
    o.quaternion.copy(q);
    o.updateMatrixWorld(true);
    const box = new THREE.Box3();
    for (const m of this.app.rig.meshesOf(id)) box.union(new THREE.Box3().setFromObject(m));
    const c = box.getCenter(new THREE.Vector3());
    o.position.copy(keep.p);
    o.quaternion.copy(keep.q);
    o.updateMatrixWorld(true);
    return { p: new THREE.Vector3(x - c.x, 0.005 - box.min.y, z - c.z), q };
  }
  private toMat(id: PartId): void {
    const o = this.app.rig.detach(id, this.app.stage.scene);
    o.scale.setScalar(1);
    const m = this.matPose(id);
    o.position.copy(m.p);
    o.quaternion.copy(m.q);
  }
  private async flyToMat(id: PartId): Promise<void> {
    const o = this.app.rig.detach(id, this.app.stage.scene);
    const to = this.matPose(id);
    const from = { p: o.position.clone(), q: o.quaternion.clone() };
    await this.mover()(420, (t) => {
      o.position.lerpVectors(from.p, to.p, t);
      o.quaternion.slerpQuaternions(from.q, to.q, t);
    });
  }

  // ---------- 자리와 안내 ----------
  /** 끼울 자리. off = 1이면 끼우기 직전의 자리 */
  private target(id: PartId, off = 0): THREE.Matrix4 {
    const f = INFO[id].from;
    const m = this.app.rig.builtWorld.get(id)!.clone();
    return m.multiply(new THREE.Matrix4().makeTranslation((f[0] * off) / 1000, (f[1] * off) / 1000, (f[2] * off) / 1000));
  }
  private center(id: PartId, off = 0): THREE.Vector3 {
    return this.app.rig.bounds.get(id)!.getCenter(new THREE.Vector3()).applyMatrix4(this.target(id, off));
  }
  private showGhost(id: PartId | null): void {
    this.ghost.clear();
    this.ghost.visible = this.arrow.visible = !!id;
    if (id) {
      const { rig } = this.app;
      const { legs, extend } = rig.pose;
      if (id === 'p_tripod') rig.apply({ legs: 1, extend: 1 });
      const node = rig.node(id);
      node.updateWorldMatrix(true, true);
      const toSocket = this.target(id).multiply(node.matrixWorld.clone().invert());
      for (const m of rig.meshesOf(id)) {
        for (const material of this.ghostMaterials) {
          const g = new THREE.Mesh(m.geometry, material);
          g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(toSocket, m.matrixWorld));
          this.ghost.add(g);
        }
      }
      if (id === 'p_tripod') rig.apply({ legs, extend });
      const a = this.center(id, 1);
      const d = this.center(id).sub(a);
      const len = d.length();
      this.arrow.position.copy(a);
      this.arrow.setDirection(d.normalize());
      this.arrow.setLength(len, Math.min(0.05, len * 0.35), Math.min(0.026, len * 0.18));
    }
    this.glow(false);
  }
  private glow(on: boolean): void {
    this.ghostMaterials[0].opacity = on ? 0.5 : 0.2;
    this.ghostMaterials[1].opacity = on ? 0.2 : 0.1;
    this.app.stage.draw();
  }
  /** 지금 할 일에 맞춰 카메라를 옮긴다 */
  private frame(ms = 900): void {
    const { stage, narrow } = this.app;
    const next = this.guided ? this.asm.next() : null;
    if (this.asm.done) {
      void stage.fly(ALONE, ms);
    } else if (!next || (next.id === 'p_tripod' && next.kind === 'attach')) {
      void stage.fly(narrow ? OVERVIEW_NARROW : OVERVIEW, ms);
    } else {
      const { view, screwView } = INFO[next.id];
      if (next.kind === 'tighten' && screwView) {
        const screws = RULES[next.id].screws!;
        const at = new THREE.Vector3();
        for (const k of screws) at.addScaledVector(this.app.rig.node(k).getWorldPosition(new THREE.Vector3()), 1 / screws.length);
        void stage.fly({ at: at.toArray(), ...screwView }, ms);
        return;
      }
      const at = this.center(next.id, next.kind === 'attach' ? 0.45 : 0);
      void stage.fly({ at: at.toArray(), ...view }, ms);
    }
  }
  private selectNext(): void {
    // 스스로 조립에서는 다음 부품을 일러 주지 않는다
    this.selected = this.guided ? this.asm.next()?.id ?? null : null;
  }

  // ---------- 끼우기와 조이기 ----------
  /** 끼워 본다. 안 되면 까닭을 보여 주고 매트로 돌려보낸다 */
  async attempt(id: PartId): Promise<boolean> {
    if (this.busy || this.asm.on.has(id)) return false;
    const before = this.asm.mistakes;
    this.problem = this.asm.attach(id);
    if (this.guided) this.asm.mistakes = before; // 틀린 횟수는 스스로 조립할 때만 센다
    this.selected = id;
    this.busy = true;
    this.save(); // 움직이는 도중에 창을 닫거나 화면을 바꿔도 남도록 먼저 적는다
    if (this.problem) {
      this.app.notice(KIND[this.problem.kind], 'warn');
      this.render();
      this.app.panel.scrollTop = 0; // 아래쪽 카드를 끌었어도 까닭이 보이게
      await this.flyToMat(id);
      this.busy = false;
      return false;
    }
    this.showGhost(null);
    this.app.pins.set([]);
    this.app.hover(null);
    await this.insert(id);
    this.finish(this.asm.needsTightening(id) && this.guided ? `이제 ${josa(INFO[id].screw!, '을', '를')} 조여요. 빛나는 곳을 누르세요.` : `${josa(INFO[id].name, '을', '를')} 끼웠어요.`);
    return true;
  }
  private async insert(id: PartId): Promise<void> {
    const { rig } = this.app;
    const { from, turns = 0, thread } = INFO[id];
    const o = rig.node(id);
    const move = this.mover();
    // 1) 끼우기 직전의 자리까지 들어 옮긴다
    const start = { p: o.position.clone(), q: o.quaternion.clone() };
    const gate = { p: new THREE.Vector3(), q: new THREE.Quaternion(), s: new THREE.Vector3() };
    this.target(id, 1).decompose(gate.p, gate.q, gate.s);
    const far = start.p.distanceTo(gate.p);
    if (far > 0.01) {
      const lift = Math.min(0.35, far * 0.25);
      await move(Math.min(800, 260 + far * 400), (t) => {
        o.position.lerpVectors(start.p, gate.p, t);
        o.position.y += Math.sin(t * Math.PI) * lift;
        o.quaternion.slerpQuaternions(start.q, gate.q, t);
      });
    }
    // 2) 방향에 맞춰 밀어 넣는다 (오른나사는 들어갈 때 시계 방향)
    const sign = Math.sign(from[2]) || 1;
    const put = (k: number, turn: number) => rig.attach(id, [from[0] * k, from[1] * k, from[2] * k], sign * turns * 360 * turn);
    // 나사를 낸 곳이 짧은 긴 축은, 나사가 닿을 때까지 곧게 민 다음에 돌린다
    const bite = thread ? thread / Math.hypot(...from) : 1;
    if (bite < 1) await move(900, (t) => put(1 - (1 - bite) * t, 1));
    await move(turns ? 1000 : 620, (t) => put(bite * (1 - t), 1 - t));
    // 3) 마무리: 다리를 늘인 다음 펼친다
    if (id === 'p_tripod') {
      await move(600, (t) => rig.apply({ extend: t }));
      await move(700, (t) => rig.apply({ legs: t }));
    }
  }
  async tighten(id: PartId): Promise<void> {
    if (this.busy || !this.asm.needsTightening(id)) return;
    this.busy = true;
    this.problem = null;
    this.asm.tighten(id);
    this.save();
    this.app.pins.set([]);
    const { rig } = this.app;
    const move = this.mover();
    await move(750, (t) => {
      for (const k of RULES[id].screws!) rig.turnScrew(k, 1 - t);
    });
    this.finish('단단히 조였어요.');
  }
  private finish(message: string): void {
    this.busy = false;
    if (!this.active) return;
    this.selectNext();
    this.render();
    this.app.notice(this.asm.done ? '조립을 마쳤어요.' : message, 'good', 3200);
    this.frame();
  }
  undo(): void {
    if (this.busy) return;
    const t = this.asm.undo();
    if (!t) return;
    this.problem = null;
    this.settle();
    this.selected = this.guided ? t.id : null;
    this.save();
    this.render();
    this.frame();
  }
  reset(): void {
    if (this.busy) return;
    this.asm.reset();
    this.problem = null;
    this.selectNext();
    this.settle();
    this.save();
    this.render();
    this.frame();
  }
  /** 저장한 조립을 잊고 처음 상태로 (다음 학생이 쓸 때) */
  forget(): void {
    this.visit++;
    this.asm.reset();
    this.guided = true;
    this.problem = null;
    this.selectNext();
    if (!this.active) return;
    this.settle();
    this.render();
    this.frame(0);
  }
  setGuided(on: boolean): void {
    if (this.busy || this.guided === on) return;
    this.guided = on;
    this.problem = null;
    this.selectNext();
    this.save();
    this.render();
    this.frame();
  }
  private save(): void {
    const { asm, guided } = this;
    store(SAVE, { guided, log: asm.log, mistakes: asm.mistakes });
    this.onProgress({ placed: asm.on.size, total: PART_IDS.length, done: asm.done, guided, mistakes: asm.mistakes });
  }

  // ---------- 끌기 ----------
  private onDown(e: PointerEvent): void {
    if (!this.active || this.busy || this.drag || e.button > 0 || e.target !== this.app.stage.renderer.domElement) return;
    const hit = this.pick(e.clientX, e.clientY);
    if (!hit) return;
    e.stopPropagation(); // 화면 돌리기가 시작되지 않게
    this.app.hover(null);
    if (hit.kind === 'screw') void this.tighten(hit.id);
    else this.press = { id: hit.id, x: e.clientX, y: e.clientY, pointer: e.pointerId };
  }
  private pick(x: number, y: number): { kind: 'part' | 'screw'; id: PartId } | null {
    const { rig, stage } = this.app;
    const free = PART_IDS.filter((id) => !this.asm.on.has(id)).flatMap((id) => rig.meshesOf(id));
    const screws = this.asm.loose().flatMap((id) => RULES[id].screws!.flatMap((k) => rig.node(k).children as THREE.Mesh[]));
    const hit = stage.ray(x, y).intersectObjects([...free, ...screws], false)[0];
    if (!hit) return null;
    // 경통 고정나사는 가대에 달려 있지만 경통을 조이는 나사다: 주인은 규칙에서 찾는다
    const owner = this.asm.loose().find((id) => RULES[id].screws!.includes(hit.object.parent!.name));
    return owner ? { kind: 'screw', id: owner } : { kind: 'part', id: rig.partOf(hit.object)! };
  }
  private onHover(e: PointerEvent): void {
    if (!this.active || this.drag || this.press || this.busy || e.pointerType === 'touch' || e.buttons) return;
    const canvas = this.app.stage.renderer.domElement;
    const hit = e.target === canvas ? this.pick(e.clientX, e.clientY) : null;
    canvas.style.cursor = hit ? (hit.kind === 'part' ? 'grab' : 'pointer') : '';
    const r = this.app.stage.host.getBoundingClientRect();
    this.app.hover(hit && { x: e.clientX - r.left, y: e.clientY - r.top, text: hit.kind === 'part' ? INFO[hit.id].name : '눌러서 조이기' });
  }
  private onMove(e: PointerEvent): void {
    const p = this.press;
    if (p && p.pointer === e.pointerId && !this.drag) {
      if (this.busy || Math.hypot(e.clientX - p.x, e.clientY - p.y) < 6) return;
      this.startDrag(p.id, e.pointerId);
    }
    if (this.drag?.pointer === e.pointerId) this.moveDrag(e.clientX, e.clientY, e.pointerType === 'touch');
  }
  private startDrag(id: PartId, pointer: number): void {
    const { rig, stage } = this.app;
    rig.detach(id, stage.scene);
    this.drag = {
      id,
      pointer,
      plane: new THREE.Plane().setFromNormalAndCoplanarPoint(stage.camera.getWorldDirection(new THREE.Vector3()), this.center(id, 0.6)),
      center: rig.bounds.get(id)!.getCenter(new THREE.Vector3()),
      snapped: false,
    };
    this.selected = id;
    this.problem = null;
    stage.controls.enabled = false;
    this.app.hover(null);
    this.app.hush();
    this.app.pins.set([]);
    document.body.classList.add('t3d-dragging');
    if (this.guided) this.showGhost(id);
  }
  private moveDrag(x: number, y: number, touch: boolean): void {
    const d = this.drag!;
    const { rig, stage } = this.app;
    const r = stage.host.getBoundingClientRect();
    const twin = TWIN[d.id];
    /** 놓으면 붙는 점들. 삼각대는 바닥의 원 가운데에 놓아도 된다 */
    const spots = (id: PartId) => [0, 0.5, 1].map((off) => this.center(id, off))
      .concat(id === 'p_tripod' ? [0, 0.25, 0.5].map((h0) => new THREE.Vector3(0, h0, 0)) : []);
    const near = [d.id, ...(twin ? [twin] : [])].find((id) => !this.asm.on.has(id) && spots(id).some((p) => {
      const s = stage.toScreen(p);
      return Math.hypot(s.x - (x - r.left), s.y - (y - r.top)) < (touch ? 78 : 56);
    }));
    if (near && near !== d.id) {
      // 모양이 같은 부품이니 가까운 자리의 것으로 바꿔 쥔다
      this.toMat(d.id);
      d.id = this.selected = near;
      rig.detach(near, stage.scene);
      if (this.guided) this.showGhost(near);
    }
    const o = rig.node(d.id);
    this.target(d.id, 1).decompose(o.position, o.quaternion, o.scale);
    if (!near) {
      const hit = stage.ray(x, y).ray.intersectPlane(d.plane, new THREE.Vector3());
      if (hit) o.position.copy(hit).sub(d.center.clone().applyQuaternion(o.quaternion));
    }
    if (d.snapped !== !!near) {
      d.snapped = !!near;
      this.glow(d.snapped);
    }
    stage.draw(true);
  }
  private async onUp(e: PointerEvent, commit: boolean): Promise<void> {
    if (this.press?.pointer === e.pointerId) {
      const { id } = this.press;
      this.press = null;
      if (!this.drag && this.active && commit) this.select(id);
    }
    if (this.drag?.pointer === e.pointerId) await this.drop(commit);
  }
  private async drop(commit: boolean): Promise<void> {
    const d = this.drag!;
    this.drag = null;
    this.press = null;
    this.app.stage.controls.enabled = true;
    document.body.classList.remove('t3d-dragging');
    this.glow(false);
    if (commit && d.snapped && !this.busy) {
      await this.attempt(d.id);
      return;
    }
    this.busy = true;
    await this.flyToMat(d.id);
    this.busy = false;
    if (this.active) this.render();
  }
  select(id: PartId): void {
    if (this.busy) return;
    this.selected = id;
    this.problem = null;
    this.render();
    this.app.panel.scrollTop = 0; // 아래쪽 카드를 골라도 설명이 보이게
  }

  // ---------- 패널 ----------
  private render(): void {
    if (!this.active) return;
    const { asm, guided, selected } = this;
    const next = asm.next();
    const info = selected && INFO[selected];
    const placed = !!selected && asm.on.has(selected);
    const tightening = !!selected && asm.needsTightening(selected);
    const n = asm.on.size;
    const loose = n === PART_IDS.length ? asm.loose() : [];

    const top = h('div', { class: 'top' },
      h('div', { class: 'seg', role: 'group', 'aria-label': '조립 방법' },
        h('button', { 'aria-pressed': String(guided), onclick: () => this.setGuided(true) }, '차례대로'),
        h('button', { 'aria-pressed': String(!guided), onclick: () => this.setGuided(false) }, '스스로')),
      h('span', { class: 'count' }, `${n} / ${PART_IDS.length}`));
    const bar = h('progress', { max: PART_IDS.length, value: n, 'aria-label': '조립한 부품 수' });

    let body: (HTMLElement | null)[];
    if (asm.done) {
      body = [
        h('h2', {}, '조립을 마쳤어요'),
        h('p', {}, asm.mistakes
          ? `스스로 조립하면서 순서가 어긋난 적이 ${asm.mistakes}번 있었어요. 다시 해 보며 줄여 보세요.`
          : '가대, 추, 경통을 안전한 순서로 올렸어요.'),
        h('p', {}, '추와 경통의 자리를 옮겨 두 축의 균형을 맞춰야 해요.'),
        h('p', { class: 'care' }, h('strong', {}, '주의'), ' 망원경을 태양 쪽으로 향하게 하지 마세요. 눈을 다치거나 불이 날 수 있어요.'),
        h('div', { class: 'actions' },
          h('button', { class: 'main', onclick: () => this.app.go('motion') }, '균형 맞추러 가기'),
          h('button', { onclick: () => this.undo() }, '되돌리기'),
          h('button', { onclick: () => this.reset() }, '처음부터')),
      ];
    } else {
      let title = n ? '다음은 무엇일까요?' : '무엇부터 할까요?';
      let text = '부품 카드를 누르면 하는 일이 나와요.';
      if (!guided && loose.length) {
        title = '조이지 않은 나사가 있어요';
        text = `부품은 모두 끼웠어요. ${loose.map((id) => INFO[id].name).join(', ')}의 빛나는 나사를 누르세요.`;
      } else if (info) {
        title = tightening ? `${info.screw} 조이기` : info.name;
        text = tightening ? info.tighten! : info.role;
      }
      body = [
        h('h2', {}, title),
        h('p', {}, text),
        this.problem && h('div', { class: 'problem', role: 'alert' }, h('strong', {}, KIND[this.problem.kind]), h('p', {}, this.problem.why)),
        !info || placed ? null : h('dl', {},
          h('dt', {}, '끼우는 법'), h('dd', {}, info.how),
          guided && h('dt', {}, '까닭'), guided && h('dd', {}, info.why)),
        info?.care && (tightening || !placed) ? h('p', { class: 'care' }, h('strong', {}, '주의'), ` ${info.care}`) : null,
        h('div', { class: 'actions' },
          tightening
            ? h('button', { class: 'main', id: 'do', onclick: () => void this.tighten(selected!) }, '조이기')
            : !selected || placed ? null : h('button', { class: 'main', id: 'do', onclick: () => void this.attempt(selected) }, guided ? '자동으로 끼우기' : '이 부품 끼우기'),
          h('button', { id: 'undo', disabled: !asm.log.length, onclick: () => this.undo() }, '되돌리기'),
          h('button', { id: 'reset', disabled: !asm.log.length, onclick: () => this.reset() }, '처음부터')),
      ];
    }

    // 남은 부품이 앞, 끼운 부품이 뒤
    const order = (guided ? [...PART_IDS] : [...SHUFFLED]).sort((a, b) => Number(asm.on.has(a)) - Number(asm.on.has(b)));
    const cards = h('div', { class: 'cards', role: 'group', 'aria-label': '부품' }, ...order.map((id) => {
      const on = asm.on.has(id);
      return h('button', {
        class: 'card',
        'data-id': id,
        'data-state': on ? 'on' : guided && next?.id === id ? 'next' : 'off',
        'aria-pressed': String(id === selected && !asm.done),
        'aria-label': `${INFO[id].name}${on ? ' (끼움)' : ''}`,
        title: `${INFO[id].name}, 약 ${kg(id)}`,
        // 마우스와 손가락은 pointer 이벤트로 (누르기와 끌기를 가르려고), 키보드는 click으로 받는다
        onclick: (e: Event) => (e as MouseEvent).detail === 0 && this.select(id),
        onpointerdown: (e: Event) => {
          const p = e as PointerEvent;
          if (this.busy || p.button > 0) return;
          if (on) this.select(id);
          else this.press = { id, x: p.clientX, y: p.clientY, pointer: p.pointerId };
        },
      }, h('img', { src: this.app.thumbs.get(id), alt: '', draggable: 'false' }), h('span', {}, guided ? `${PART_IDS.indexOf(id) + 1}. ${INFO[id].name}` : INFO[id].name));
    }));

    const { panel } = this.app;
    const focus = document.activeElement?.id || document.activeElement?.getAttribute('data-id');
    const [scrollY, scrollX] = [panel.scrollTop, panel.querySelector('.cards')?.scrollLeft ?? 0];
    const text = body.filter((b): b is HTMLElement => !!b);
    // 휴대폰에서는 끌어 쓸 카드 한 줄을 설명보다 먼저 둔다
    if (matchMedia('(max-width: 679px)').matches) panel.replaceChildren(top, bar, cards, ...text);
    else panel.replaceChildren(top, bar, ...text, h('h3', {}, '부품'), h('p', { class: 'hint', hidden: asm.done }, '카드를 끌어다 놓아도 돼요.'), cards);
    this.mat.visible = !asm.done;
    panel.scrollTop = scrollY;
    cards.scrollLeft = scrollX;
    if (focus) panel.querySelector<HTMLElement>(`#${focus}, [data-id=${focus}]`)?.focus({ preventScroll: true });
    if (cards.scrollWidth > cards.clientWidth + 4) {
      const c = cards.querySelector<HTMLElement>('[aria-pressed=true]');
      if (c) cards.scrollLeft = c.offsetLeft - cards.clientWidth / 2 + c.offsetWidth / 2;
    }
    this.guide(next);
  }
  /** 무대 위의 안내: 끼울 자리 또는 조일 나사 */
  private guide(next: Task | null): void {
    if (this.drag) return;
    const { app, asm } = this;
    const { rig } = app;
    let toTighten: PartId | null = null;
    if (this.guided) toTighten = next?.kind === 'tighten' ? next.id : null;
    else if (this.problem?.fix === 'tighten') toTighten = this.problem.id;
    else if (asm.on.size === PART_IDS.length) toTighten = asm.loose()[0] ?? null;
    this.showGhost(this.guided && next?.kind === 'attach' ? next.id : null);
    const screws = toTighten ? RULES[toTighten].screws! : [];
    app.light(screws.flatMap((k) => rig.node(k).children as THREE.Mesh[]));
    app.pins.set(screws.map((k) => ({
      el: h('button', { class: 'pin', onclick: () => void this.tighten(toTighten!) }, '조이기'),
      // 나사의 바깥쪽에 띄운다. 은색 너트는 흰색 손잡이 아래에 띄워 둘 다 보이게 한다
      at: () => rig.node(k).localToWorld(new THREE.Vector3(0, 0, k === 'k_center_nut' ? -0.085 : 0.05)),
    })));
  }
}

/** 부품을 늘어놓는 매트 */
function makeMat(): THREE.Mesh {
  const [w, d, r] = [1.34, 1.84, 0.05];
  const s = new THREE.Shape();
  s.moveTo(-w / 2 + r, -d / 2);
  s.lineTo(w / 2 - r, -d / 2).quadraticCurveTo(w / 2, -d / 2, w / 2, -d / 2 + r);
  s.lineTo(w / 2, d / 2 - r).quadraticCurveTo(w / 2, d / 2, w / 2 - r, d / 2);
  s.lineTo(-w / 2 + r, d / 2).quadraticCurveTo(-w / 2, d / 2, -w / 2, d / 2 - r);
  s.lineTo(-w / 2, -d / 2 + r).quadraticCurveTo(-w / 2, -d / 2, -w / 2 + r, -d / 2);
  const m = new THREE.Mesh(new THREE.ShapeGeometry(s), new THREE.MeshStandardMaterial({ color: '#3a4a48', roughness: 1, envMapIntensity: 0.2 }));
  m.rotation.x = -Math.PI / 2;
  m.position.set(1.22, 0.003, 0.06);
  m.receiveShadow = true;
  return m;
}
