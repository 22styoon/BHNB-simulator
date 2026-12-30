// 3D 모델을 불러와 마디(축)와 부품으로 다룬다
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import glbUrl from './model/telescope.glb?url';
import { dye } from '../views/dye';
import { PAPER } from '../views/palette';
import { D2R, segmentDistance, type Vec3 } from './kinematics';
import { addOutline, outlineMaterial } from './outline';
import { C, MASSES, PART_IDS, type PartId } from './spec';

export interface Pose {
  lat: number;
  az: number;
  ra: number;
  dec: number;
  /** 추 위치 (추봉의 캡에서 추까지, mm) */
  cw: number;
  /** 안장 위에서 경통을 밴드째 앞으로 민 거리 (mm) */
  slide: number;
  /** 접안부가 나온 거리 (mm) */
  focus: number;
  /** 다리가 벌어진 정도 0~1 */
  legs: number;
  /** 다리가 늘어난 정도 0~1 */
  extend: number;
}
export const HOME: Pose = { lat: C.LAT, az: 0, ra: 0, dec: 0, cw: 60, slide: 0, focus: 0, legs: 1, extend: 1 };
/** 조립할 때의 자세: 대물렌즈가 동쪽을 보고, 경통 고정나사가 위를 향한다 */
export const BUILD: Pose = { ...HOME, dec: -90 };

/** 고도·방위 조절 나사가 한 바퀴에 나아가는 거리 (mm) */
const SCREW_PITCH = 2;
const Z = new THREE.Vector3(0, 0, 1);
const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const q = new THREE.Quaternion();

async function glbBytes(): Promise<ArrayBuffer> {
  // 파일 하나짜리 HTML에는 모형이 글자로 들어 있다 (scripts/build-single.mjs). file://에서는 fetch를 쓸 수 없다
  const inline = document.getElementById('telescope-glb')?.textContent;
  if (inline) return Uint8Array.from(atob(inline), (c) => c.charCodeAt(0)).buffer;
  const res = await fetch(glbUrl);
  if (!res.ok) throw new Error(`모형 파일을 받지 못했습니다 (${res.status})`);
  return res.arrayBuffer();
}

export class Rig {
  readonly nodes = new Map<string, THREE.Object3D>();
  readonly pose: Pose = { ...HOME };
  /** 부품을 끼울 자리: 원래 부모와 그 안에서의 자세 */
  private readonly socket = new Map<PartId, { parent: THREE.Object3D; matrix: THREE.Matrix4 }>();
  private readonly home = new Map<string, { p: THREE.Vector3; q: THREE.Quaternion }>();
  /** 조립할 때의 자세(BUILD)로 다 조립했을 때 각 부품의 전체 위치 */
  readonly builtWorld = new Map<PartId, THREE.Matrix4>();
  /** 부품 좌표에서 본 경계 상자 (그 부품에 끼우는 다른 부품은 뺀 것) */
  readonly bounds = new Map<PartId, THREE.Box3>();
  private readonly meshes = new Map<PartId, THREE.Mesh[]>();

  private constructor(readonly root: THREE.Object3D) {
    root.traverse((o) => {
      this.nodes.set(o.name, o);
      if (!(o instanceof THREE.Mesh)) return;
      const mat = o.material as THREE.MeshStandardMaterial;
      const glass = mat.name === 'glass';
      if (glass && !mat.transparent) {
        mat.transparent = true;
        mat.opacity = 0.42;
        mat.depthWrite = false;
        mat.envMapIntensity = 1.8;
      }
      o.userData.material = mat;
      o.castShadow = !glass && mat.name !== 'mark' && mat.name !== 'ink';
      o.receiveShadow = !glass;
    });
    root.updateMatrixWorld(true);
    for (const id of PART_IDS) {
      const o = this.node(id);
      this.meshes.set(id, this.collect(id));
      this.socket.set(id, { parent: o.parent!, matrix: o.matrix.clone() });
      this.bounds.set(id, this.ownBounds(id));
    }
    for (const [name, o] of this.nodes) if (/^[jshpk]_/.test(name)) this.home.set(name, { p: o.position.clone(), q: o.quaternion.clone() });
    this.apply(BUILD);
    root.updateMatrixWorld(true);
    for (const id of PART_IDS) this.builtWorld.set(id, this.node(id).matrixWorld.clone());
    this.apply(HOME);
    root.updateMatrixWorld(true);
    const edge = outlineMaterial(1);
    dye({ color: edge.uniforms.color.value }, () => PAPER.edge);
    for (const m of PART_IDS.flatMap((id) => this.meshesOf(id))) if (['white', 'steel'].includes(m.userData.material.name)) addOutline(m, edge);
  }

  static async load(): Promise<Rig> {
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const gltf = await loader.parseAsync(await glbBytes(), '');
    const root = gltf.scene.getObjectByName('telescope');
    if (!root) throw new Error('모델에 telescope 마디가 없습니다.');
    root.removeFromParent();
    return new Rig(root);
  }

  node(name: string): THREE.Object3D {
    const o = this.nodes.get(name);
    if (!o) throw new Error(`모델에 ${name} 마디가 없습니다.`);
    return o;
  }
  /** 이 부품에 속한 메시. 끼워 둔 다른 부품이나 화면에서 덧붙인 축 표시는 들어가지 않는다 */
  meshesOf(id: PartId): THREE.Mesh[] {
    return this.meshes.get(id)!;
  }
  private collect(id: PartId): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    const walk = (o: THREE.Object3D) => {
      if (o instanceof THREE.Mesh) out.push(o);
      for (const c of o.children) if (!c.name.startsWith('p_')) walk(c);
    };
    walk(this.node(id));
    return out;
  }
  private ownBounds(id: PartId): THREE.Box3 {
    const inv = this.node(id).matrixWorld.clone().invert();
    const box = new THREE.Box3();
    for (const m of this.meshesOf(id)) {
      m.geometry.computeBoundingBox();
      box.union(m.geometry.boundingBox!.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld)));
    }
    return box;
  }
  /** 메시가 속한 부품 */
  partOf(o: THREE.Object3D | null): PartId | null {
    for (let x = o; x; x = x.parent) if (x.name.startsWith('p_')) return x.name as PartId;
    return null;
  }

  /** 제자리에 붙인다. offset은 부품 좌표(CAD, mm)로 얼마나 떨어뜨려 둘지, turn은 Z축 둘레 회전(도) */
  attach(id: PartId, offset: Vec3 = [0, 0, 0], turn = 0): void {
    const o = this.node(id);
    const s = this.socket.get(id)!;
    if (o.parent !== s.parent) s.parent.add(o);
    s.matrix.decompose(o.position, o.quaternion, o.scale);
    if (id === 'p_tube') o.position.x = (C.TUBE_X + this.pose.slide) / 1000;
    if (id === 'p_counterweight') o.position.z = this.pose.cw / 1000;
    o.position.add(new THREE.Vector3(...offset).divideScalar(1000).applyQuaternion(o.quaternion));
    if (turn) o.quaternion.multiply(q.setFromAxisAngle(Z, turn * D2R));
  }
  /** 떼어 내 다른 곳에 둔다 */
  detach(id: PartId, to: THREE.Object3D): THREE.Object3D {
    const o = this.node(id);
    to.add(o);
    return o;
  }
  attached(id: PartId): boolean {
    return this.node(id).parent === this.socket.get(id)!.parent;
  }

  private spin(name: string, axis: THREE.Vector3, deg: number): void {
    const o = this.nodes.get(name);
    const h = this.home.get(name);
    if (o && h) o.quaternion.copy(h.q).multiply(q.setFromAxisAngle(axis, deg * D2R));
  }
  /** 자세를 바꾸고 모든 축에 반영한다 */
  apply(change: Partial<Pose> = {}): void {
    const p = Object.assign(this.pose, change);
    const m = (name: string) => this.node(name).position;
    this.spin('j_az', Z, -p.az);
    this.spin('j_alt', X, p.lat - C.LAT);
    this.spin('j_ra', Z, p.ra);
    this.spin('j_dec', Z, p.dec);
    // 고도·방위 조절 나사: 한쪽이 나오는 만큼 맞은편이 들어가고, 그만큼 돈다
    const jack = (C.JACK_Z * Math.tan((p.lat - C.TONGUE) * D2R)) / 1000;
    m('s_jack_n').y = this.home.get('s_jack_n')!.p.y + jack;
    m('s_jack_s').y = this.home.get('s_jack_s')!.p.y + jack;
    const peg = (C.PEG_Y * Math.sin(-p.az * D2R)) / 1000;
    m('s_az_e').x = this.home.get('s_az_e')!.p.x + peg;
    m('s_az_w').x = this.home.get('s_az_w')!.p.x + peg;
    for (const [name, out] of [['s_jack_n', jack], ['s_jack_s', -jack], ['s_az_e', peg], ['s_az_w', -peg]] as const) this.spin(name, Z, (out * 1000 * 360) / SCREW_PITCH);
    if (this.attached('p_counterweight')) m('p_counterweight').z = p.cw / 1000;
    if (this.attached('p_tube')) m('p_tube').x = (C.TUBE_X + p.slide) / 1000;
    m('j_focus').x = -p.focus / 1000;
    this.spin('j_focus_knob', Y, -p.focus / 10 / D2R); // 톱니가 접안부 아래에 있어, 나올 때 이쪽으로 돈다
    for (const i of [1, 2, 3]) {
      this.spin(`h_leg_${i}`, Y, (1 - p.legs) * (C.LEG_ANGLE - 1.2));
      m(`s_leg_${i}`).z = ((1 - p.extend) * C.LEG_EXT) / 1000;
    }
  }
  /** 조임 나사를 푼 모양. loose = 0이면 다 조인 자리, 1이면 한 바퀴 반 풀려 물러난 자리 */
  turnScrew(name: string, loose: number): void {
    // 은색 너트는 아래에서 위로 조이므로, 풀면 아래로 내려온다. 나머지는 손잡이 쪽으로 물러난다
    const [turn, back] = name === 'k_center_nut' ? [-540, -14] : [540, 3];
    this.spin(name, Z, turn * loose);
    const h = this.home.get(name)!;
    this.node(name).position.copy(h.p).add(new THREE.Vector3(0, 0, (back * loose) / 1000).applyQuaternion(h.q));
  }

  // ---------- 무게와 균형 ----------
  /** 축 마디 아래에 달린 부품들의 질량과, 그 축 마디(도는 좌표)에서 본 무게중심의 모멘트 합 (kg·mm) */
  private load(axisNode: string): { kg: number; moment: THREE.Vector3 } {
    const axis = this.node(axisNode);
    axis.updateWorldMatrix(true, true);
    const inv = axis.matrixWorld.clone().invert();
    const moment = new THREE.Vector3();
    const v = new THREE.Vector3();
    let kg = 0;
    axis.traverse((o) => {
      const mass = MASSES[o.name];
      if (!mass) return;
      v.fromArray(mass.com).divideScalar(1000).applyMatrix4(o.matrixWorld).applyMatrix4(inv);
      moment.addScaledVector(v, mass.kg * 1000);
      kg += mass.kg;
    });
    return { kg, moment };
  }
  /**
   * 적경축의 치우침 (kg·cm): +면 추 쪽, -면 경통 쪽이 무겁다.
   * 적위축의 치우침: +면 경통 앞쪽, -면 접안부 쪽이 무겁다.
   */
  balance(): { ra: number; dec: number } {
    return { ra: this.load('j_ra').moment.y / 10, dec: this.load('j_dec').moment.x / 10 };
  }
  /** 중력이 축을 돌리려는 힘 (kg·cm, 축의 +회전 방향이 +)과 관성 모멘트 대신 쓸 질량 */
  gravityTorque(axisNode: 'j_ra' | 'j_dec'): number {
    const { moment } = this.load(axisNode);
    const axis = this.node(axisNode);
    const down = new THREE.Vector3(0, -1, 0).applyQuaternion(axis.getWorldQuaternion(q).invert());
    return (moment.x * down.y - moment.y * down.x) / 10;
  }

  // ---------- 부딪힘 ----------
  /** 경통·추가 삼각대나 가대 받침에 얼마나 가까운지 (mm, 음수면 겹침) */
  clearance(): { tube: number; cw: number } {
    this.root.updateMatrixWorld(true);
    const at = (name: string, p: Vec3): Vec3 =>
      new THREE.Vector3(...p).divideScalar(1000).applyMatrix4(this.node(name).matrixWorld).multiplyScalar(1000).toArray() as Vec3;
    const fixed: [Vec3, Vec3, number][] = [1, 2, 3].map((i) => [at(`h_leg_${i}`, [0, 0, 0]), at(`h_leg_${i}`, [0, 0, -950]), 22]);
    fixed.push([at('p_mount', [0, 0, -32]), at('p_mount', [0, 0, 0]), 66]);
    fixed.push([at('p_mount', [0, 0, 14]), at('p_mount', [0, 0, C.PIVOT_H]), 46]);
    fixed.push([at('p_slow_ra', [0, 0, 20]), at('p_slow_ra', [0, 0, 54]), 12.5]);
    fixed.push([at('j_alt', [0, 0, -44]), at('j_alt', [0, 0, 14 - C.SCOPE_END]), 25]); // 극축 망원경
    const near = (node: string, parts: [Vec3, Vec3, number][]) =>
      Math.min(...parts.flatMap(([a, b, r]) => fixed.map(([p, e, s]) => segmentDistance(at(node, a), at(node, b), p, e) - r - s)));
    return {
      // 통, 밴드 둘, 밴드 아래의 도브테일 바, 이슬막이, 접안부, 천정미러와 접안렌즈
      tube: near('p_tube', [[[-300, 0, 0], [280, 0, 0], C.TUBE_R], [[15, 0, 0], [16, 0, 0], 63], [[-156, 0, 0], [-155, 0, 0], 63],
        [[-181, 15, -75], [41, 15, -75], 7], [[-181, -15, -75], [41, -15, -75], 7], [[280, 0, 0], [400, 0, 0], 62], [[-430, 0, 0], [-300, 0, 0], 34], [[-454, 0, 0], [-454, 76 * Math.sin(C.DIAG_TURN * D2R), 76 * Math.cos(C.DIAG_TURN * D2R)], 21]]),
      cw: near('p_cw_shaft', [[[0, 0, this.pose.cw + 20], [0, 0, this.pose.cw + 30], C.CW_R], [[0, 0, 0], [0, 0, C.SHAFT_L], 17]]),
    };
  }
}
