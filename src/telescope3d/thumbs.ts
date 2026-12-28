// 부품 카드에 넣을 작은 그림을 처음에 한 번 그린다
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { addOutline, outlineSize } from './outline';
import type { Rig } from './rig';
import { PART_IDS, type PartId } from './spec';

const W = 184;
const H = 132;
/** 그림에서 부품을 보는 방향 (부품 좌표) */
const DIR: Partial<Record<PartId, [number, number, number]>> = {
  p_tripod: [1, -2.4, 0.6], p_tray: [0.5, -1, 1.1], p_mount: [1.6, -1.6, 0.8], p_tube: [-0.5, -1.5, 0.7],
  p_center_shaft: [0.2, -1.6, -0.5], p_finder: [-0.7, -1.5, 0.6], p_diagonal: [-0.4, -1.6, 0.6], p_cw_shaft: [0.2, -1.6, 0.3],
};

export function thumbnails(rig: Rig): Map<PartId, string> {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setSize(W, H, false);
  renderer.setPixelRatio(1);
  renderer.toneMapping = THREE.NeutralToneMapping;
  outlineSize.value.set(W / 2, H / 2); // 카드에는 절반쯤으로 줄여 놓는다
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.03).texture;
  scene.environmentIntensity = 0.75;
  const light = new THREE.DirectionalLight('#fff3e0', 2.4);
  light.position.set(3, -4, 6);
  scene.add(light);
  const cam = new THREE.PerspectiveCamera(20, W / H, 0.01, 50);
  cam.up.set(0, 0, 1);
  const out = new Map<PartId, string>();
  for (const id of PART_IDS) {
    const inv = rig.node(id).matrixWorld.clone().invert();
    const g = new THREE.Group();
    const box = new THREE.Box3();
    for (const m of rig.meshesOf(id)) {
      const c = new THREE.Mesh(m.geometry, m.material);
      c.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
      for (const edge of m.children) addOutline(c, (edge as THREE.Mesh).material as THREE.Material);
      g.add(c);
      box.union(m.geometry.boundingBox!.clone().applyMatrix4(c.matrix));
    }
    // 기다란 봉과 손잡이는 비스듬히 눕힌다
    const tilt = id === 'p_center_shaft' || id === 'p_cw_shaft' || id === 'p_slow_ra' || id === 'p_slow_dec' ? 62 : 0;
    const holder = new THREE.Group();
    const mid = box.getCenter(new THREE.Vector3());
    g.position.copy(mid).negate();
    holder.add(g);
    holder.rotation.y = (tilt * Math.PI) / 180;
    scene.add(holder);
    const dir = new THREE.Vector3(...(DIR[id] ?? [1, -1.5, 0.9])).normalize();
    const size = new THREE.Vector3();
    new THREE.Box3().setFromObject(holder).getSize(size);
    cam.position.copy(dir).multiplyScalar(6);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld();
    // 화면에 꽉 차도록 거리를 정한다
    const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
    const span = (a: THREE.Vector3) => Math.abs(a.x) * size.x + Math.abs(a.y) * size.y + Math.abs(a.z) * size.z;
    const tan = Math.tan((10 * Math.PI) / 180);
    const d = Math.max(span(up) / 2 / tan, span(right) / 2 / (tan * cam.aspect)) * 0.98 + size.length() * 0.2;
    cam.position.copy(dir).multiplyScalar(d);
    cam.updateMatrixWorld();
    renderer.render(scene, cam);
    out.set(id, renderer.domElement.toDataURL('image/png'));
    scene.remove(holder);
  }
  scene.environment?.dispose();
  pmrem.dispose();
  renderer.dispose();
  renderer.forceContextLoss();
  return out;
}
