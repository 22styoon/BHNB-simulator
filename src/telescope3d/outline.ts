// 먹선: 흰 경통과 은색 축이 종이에 묻히지 않게 두르는 가는 테두리.
// 같은 도형을 화면에서 몇 px 부풀려 뒷면만 그린다. 앞면이 가운데를 가리므로 둘레만 남는다
import * as THREE from 'three';

/** 그림의 크기 (px). 선의 굵기를 화면 px로 맞춘다 */
export const outlineSize = { value: new THREE.Vector2(1, 1) };

export const outlineMaterial = (color: string, px: number): THREE.ShaderMaterial => new THREE.ShaderMaterial({
  side: THREE.BackSide,
  uniforms: { color: { value: new THREE.Color(color) }, px: { value: px }, size: outlineSize },
  vertexShader: `
    uniform float px;
    uniform vec2 size;
    void main() {
      vec2 out2 = normalize((normalMatrix * normal).xy + 1e-6);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      gl_Position.xy += out2 * px * 2. / size * gl_Position.w;
    }`,
  fragmentShader: `
    uniform vec3 color;
    void main() {
      gl_FragColor = vec4(color, 1.);
      #include <colorspace_fragment>
    }`,
});

/** 메시에 테두리를 단다. 메시를 따라 움직이고, 누르기에는 걸리지 않는다 */
export function addOutline(mesh: THREE.Mesh, material: THREE.Material): void {
  const o = new THREE.Mesh(mesh.geometry, material);
  o.raycast = () => {};
  mesh.add(o);
}
