// 바닥과 동서남북 표시
import * as THREE from 'three';

export function ground(): THREE.Group {
  const g = new THREE.Group();
  // 가운데만 밝고 가장자리는 배경색으로 스며드는 바닥
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const x = c.getContext('2d')!;
  const grad = x.createRadialGradient(256, 256, 20, 256, 256, 256);
  grad.addColorStop(0, 'rgba(30, 47, 55, 1)');
  grad.addColorStop(0.45, 'rgba(18, 33, 42, 1)');
  grad.addColorStop(1, 'rgba(10, 24, 34, 0)');
  x.fillStyle = grad;
  x.fillRect(0, 0, 512, 512);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(4.6, 96),
    new THREE.MeshStandardMaterial({ map, transparent: true, roughness: 0.96, metalness: 0, envMapIntensity: 0.2 }),
  );
  floor.renderOrder = -1;
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  g.add(floor);
  // 방위 원: 5도마다 눈금, 30도마다 긴 눈금
  const pts: number[] = [];
  const R = 0.62;
  for (let a = 0; a < 360; a += 5) {
    const r = (a * Math.PI) / 180;
    const len = a % 90 === 0 ? 0.06 : a % 30 === 0 ? 0.036 : 0.016;
    pts.push(Math.sin(r) * R, 0.002, -Math.cos(r) * R, Math.sin(r) * (R + len), 0.002, -Math.cos(r) * (R + len));
    const n = ((a + 5) * Math.PI) / 180;
    pts.push(Math.sin(r) * R, 0.002, -Math.cos(r) * R, Math.sin(n) * R, 0.002, -Math.cos(n) * R);
  }
  const geo = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  g.add(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: '#6f95a3', transparent: true, opacity: 0.55 })));
  return g;
}
