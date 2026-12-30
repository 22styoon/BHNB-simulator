// 바닥: 설명서의 그림판처럼 종이 위에 망원경이 설 자리(방위 눈금이 있는 원)와 그림자만 둔다
import * as THREE from 'three';
import { dye, type Hue } from '../views/dye';
import { INK, MAP_FONT, PAPER, SURFACE, onPalette } from '../views/palette';
import type { Stage } from './stage';

/** 방위 원의 반지름 (m) */
const R = 0.62;

/** 빛을 받지 않는 평평한 바탕. 부품과 글자는 늘 이 위에 그린다 */
export function plate(shape: THREE.BufferGeometry, hue: Hue, order: number): THREE.Mesh {
  const m = new THREE.Mesh(shape, dye(new THREE.MeshBasicMaterial({ toneMapped: false, depthWrite: false }), hue));
  m.rotation.x = -Math.PI / 2;
  m.renderOrder = order;
  return m;
}

export function ground(stage: Stage): THREE.Group {
  const g = new THREE.Group();
  g.add(plate(new THREE.CircleGeometry(R, 96), () => SURFACE, -4));
  // 눈금은 5도마다, 30도마다 긴 눈금
  const pts: number[] = [];
  for (let a = 0; a < 360; a += 5) {
    const r = (a * Math.PI) / 180;
    const len = a % 90 === 0 ? 0.06 : a % 30 === 0 ? 0.036 : 0.016;
    pts.push(Math.sin(r) * R, 0, -Math.cos(r) * R, Math.sin(r) * (R + len), 0, -Math.cos(r) * (R + len));
    const n = ((a + 5) * Math.PI) / 180;
    pts.push(Math.sin(r) * R, 0, -Math.cos(r) * R, Math.sin(n) * R, 0, -Math.cos(n) * R);
  }
  const geo = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const ring = new THREE.LineSegments(geo, dye(new THREE.LineBasicMaterial({ toneMapped: false, depthWrite: false }), () => INK));
  ring.renderOrder = -2;
  g.add(ring);

  // 그림자만 받는 투명한 판
  const dark = new THREE.ShadowMaterial({ depthWrite: false });
  const cast = () => {
    dark.color.set(PAPER.shadow[0]);
    dark.opacity = PAPER.shadow[1];
  };
  cast();
  onPalette(cast);
  const shade = new THREE.Mesh(new THREE.CircleGeometry(4.6, 48), dark);
  shade.rotation.x = -Math.PI / 2;
  shade.receiveShadow = true;
  shade.renderOrder = -1;
  g.add(shade);

  // 삼각대의 N 표시와 맞출 방위 글자. 화면에서 늘 같은 크기로 보이고, 부품 뒤에서는 가려진다
  const letters = (['북', '동', '남', '서'] as const).map((name, i) => {
    const s = new THREE.Sprite(dye(new THREE.SpriteMaterial({ map: letter(name, i === 0), sizeAttenuation: false, toneMapped: false, depthWrite: false }), () => INK));
    s.position.set(Math.sin((i * Math.PI) / 2) * (R + 0.13), 0, -Math.cos((i * Math.PI) / 2) * (R + 0.13));
    g.add(s);
    return s;
  });
  stage.beforeRender.push(() => {
    // sizeAttenuation을 끈 그림은 카메라에서 1 m 떨어진 것처럼 그려진다. 글자는 그림 높이의 2/3다
    const px = Math.max(12, Math.min(15, stage.host.clientHeight / 40));
    const size = (px * 1.5 * 2 * Math.tan((stage.camera.fov * Math.PI) / 360)) / stage.host.clientHeight;
    for (const s of letters) s.scale.setScalar(size);
  });
  return g;
}

/** 흰 글자. 색은 재질이 입힌다 */
function letter(name: string, bold: boolean): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 96;
  const x = c.getContext('2d')!;
  x.font = `${bold ? 700 : 400} 64px ${MAP_FONT}`;
  x.fillStyle = '#fff';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillText(name, 48, 52);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
