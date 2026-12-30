// 무대: 카메라, 빛, 필요할 때만 그리기, 부드러운 움직임
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { dye } from '../views/dye';
import { PAPER, PAPER_BG, onPalette } from '../views/palette';
import { outlineSize } from './outline';

export interface View {
  /** 바라보는 점 (m, 화면 좌표: x 동, y 위, z 남) */
  at: [number, number, number];
  /** 거리 (m) */
  dist: number;
  /** 보는 쪽: 남에서 동으로 잰 방위, 올려본 높이 (도) */
  yaw: number;
  pitch: number;
}
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
export const easeInOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
export const easeOut = (t: number) => 1 - (1 - t) ** 3;

export class Stage {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(32, 1, 0.05, 30);
  readonly renderer: THREE.WebGLRenderer;
  readonly controls: OrbitControls;
  private dirty = true;
  private shadows = true;
  private readonly running = new Set<(now: number) => boolean>();
  private flight: object | null = null;
  /** 한 장 그리기 직전에 부른다 (이름표 자리 잡기) */
  readonly beforeRender: (() => void)[] = [];
  /** 매 장면 시간에 따라 움직이는 것 (추적, 흔들림). true를 돌려주면 계속 그린다 */
  readonly tickers: ((dt: number) => boolean)[] = [];
  frames = 0;
  /** 탭이 보일 때만 그린다 */
  active = false;

  constructor(readonly host: HTMLElement) {
    const renderer = (this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' }));
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.domElement.className = 't3d-view';
    renderer.domElement.setAttribute('role', 'img');
    host.prepend(renderer.domElement);

    const surround = () => {
      const pmrem = new THREE.PMREMGenerator(renderer);
      this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.03).texture;
      pmrem.dispose();
    };
    surround();
    this.scene.environmentIntensity = 0.55;
    // 노트북을 덮었다 열 때처럼 그래픽 장치가 다시 시작되면, 구워 둔 주변 조명이 사라지고 화면이 빈다
    renderer.domElement.addEventListener('webglcontextrestored', () => {
      surround();
      this.draw(true);
    });
    this.scene.background = dye({ color: new THREE.Color() }, () => PAPER_BG).color;

    const key = new THREE.DirectionalLight();
    key.position.set(1.7, 4.6, 1.9);
    key.target.position.set(0.3, 0.6, 0);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left: -1.9, right: 1.9, top: 1.9, bottom: -1.9, near: 0.5, far: 9 });
    key.shadow.bias = -0.0003;
    key.shadow.normalBias = 0.004;
    key.shadow.radius = 5;
    const rim = new THREE.DirectionalLight();
    rim.position.set(-3, 2.4, -2.6);
    this.scene.add(key, key.target, rim);
    const lit = () => {
      for (const [light, [color, strength]] of [[key, PAPER.lamp], [rim, PAPER.rim]] as const) {
        light.color.set(color);
        light.intensity = strength;
      }
      this.draw(true);
    };
    lit();
    onPalette(lit);

    const c = (this.controls = new OrbitControls(this.camera, renderer.domElement));
    c.enableDamping = !reduced.matches;
    c.dampingFactor = 0.12;
    c.minDistance = 0.25;
    c.maxDistance = 6;
    c.maxPolarAngle = Math.PI * 0.94;
    c.addEventListener('change', () => this.draw());
    c.addEventListener('start', () => (this.flight = null));
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    let last = performance.now();
    const loop = (now: number) => {
      requestAnimationFrame(loop);
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (!this.active) return;
      for (const r of [...this.running]) if (!r(now)) this.running.delete(r);
      for (const t of this.tickers) if (t(dt)) this.draw(true);
      c.update();
      if (!this.dirty) return;
      this.dirty = false;
      if (this.shadows) renderer.shadowMap.needsUpdate = true;
      this.shadows = false;
      this.camera.updateMatrixWorld();
      this.scene.updateMatrixWorld();
      for (const f of this.beforeRender) f();
      renderer.render(this.scene, this.camera);
      this.frames++;
    };
    requestAnimationFrame(loop);
  }

  /** 다음 화면에 다시 그린다. moved = 물체가 움직였으면 그림자도 */
  draw(moved = false): void {
    this.dirty = true;
    if (moved) this.shadows = true;
  }
  private resize(): void {
    if (!this.host.clientWidth || !this.host.clientHeight) return; // 다른 탭에 가려져 있다
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    outlineSize.value.set(w, h);
    this.draw();
  }
  get busy(): boolean {
    return this.running.size > 0;
  }

  /** ms 동안 f(0→1)를 부른다. 움직임 줄이기를 켜면 바로 끝낸다 */
  animate(ms: number, f: (t: number) => void, ease = easeInOut): Promise<void> {
    if (reduced.matches || ms <= 0) {
      f(1);
      this.draw(true);
      return Promise.resolve();
    }
    return new Promise((done) => {
      let t0 = 0;
      this.running.add((now) => {
        t0 ||= now;
        const t = Math.min(1, (now - t0) / ms);
        f(ease(t));
        this.draw(true);
        if (t === 1) done();
        return t < 1;
      });
    });
  }

  static eye(v: View, aspect = 1.4): THREE.Vector3 {
    const r = Math.PI / 180;
    // 세로로 긴 화면에서는 더 물러난다
    const d = v.dist * Math.max(1, 1.12 / aspect);
    return new THREE.Vector3(Math.sin(v.yaw * r) * Math.cos(v.pitch * r), Math.sin(v.pitch * r), Math.cos(v.yaw * r) * Math.cos(v.pitch * r))
      .multiplyScalar(d).add(new THREE.Vector3(...v.at));
  }
  /** 카메라를 옮긴다. 사용자가 화면을 잡으면 멈춘다 */
  async fly(v: View, ms = 900): Promise<void> {
    if (ms <= 0) {
      this.look(v);
      return;
    }
    const token = (this.flight = {});
    const from = this.camera.position.clone();
    const fromAt = this.controls.target.clone();
    const to = Stage.eye(v, this.camera.aspect);
    const at = new THREE.Vector3(...v.at);
    // 물체를 뚫고 지나가지 않도록 바라보는 점을 중심으로 돌아간다
    const a = new THREE.Spherical().setFromVector3(from.clone().sub(fromAt));
    const b = new THREE.Spherical().setFromVector3(to.clone().sub(at));
    let turn = b.theta - a.theta;
    turn = ((((turn + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI;
    const s = new THREE.Spherical();
    await this.animate(ms, (t) => {
      if (this.flight !== token) return;
      const lerp = THREE.MathUtils.lerp;
      s.set(Math.exp(lerp(Math.log(a.radius), Math.log(b.radius), t)), lerp(a.phi, b.phi, t), a.theta + turn * t);
      this.controls.target.lerpVectors(fromAt, at, t);
      this.camera.position.setFromSpherical(s).add(this.controls.target);
      this.camera.lookAt(this.controls.target);
    });
  }
  look(v: View): void {
    this.flight = null;
    this.controls.target.set(...v.at);
    this.camera.position.copy(Stage.eye(v, this.camera.aspect));
    this.controls.update();
    this.draw();
  }

  /** 보는 방향은 그대로 두고, 바라보는 점과 거리만 바꾼다 */
  dolly(at: [number, number, number], dist: number): void {
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    this.controls.target.set(...at);
    this.camera.position.copy(dir.multiplyScalar(dist * Math.max(1, 1.12 / this.camera.aspect))).add(this.controls.target);
    this.draw();
  }

  /** 화면 좌표(px, 무대 왼쪽 위 기준) */
  toScreen(p: THREE.Vector3): { x: number; y: number; behind: boolean } {
    const v = p.clone().project(this.camera);
    return { x: ((v.x + 1) / 2) * this.host.clientWidth, y: ((1 - v.y) / 2) * this.host.clientHeight, behind: v.z > 1 };
  }
  /** 이 점에서 1 m가 화면의 몇 px인지 */
  scaleAt(p: THREE.Vector3): number {
    return this.host.clientHeight / (2 * p.distanceTo(this.camera.position) * Math.tan((this.camera.fov * Math.PI) / 360));
  }
  ray(clientX: number, clientY: number): THREE.Raycaster {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, 1 - ((clientY - r.top) / r.height) * 2);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    return ray;
  }
}
