// 우주 시점: 태양계 밖에서 지구의 자전과 공전을 봄 (Three.js)
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import * as Astronomy from 'astronomy-engine';
import { CONSTELLATION_LINES, CONSTELLATION_NAMES, STARS, ZODIAC, bvToColor } from '../engine/catalog';
import { DEG, eqjToEcl, rotZ, scale, unit, type Vec3 } from '../engine/coords';
import { BODY_INFO, PLANETS, type PlanetId } from '../engine/ephemeris';
import { DAY_MS } from '../engine/clock';
import { subscribe, type AppState, type SpaceCamera } from '../state';
import { makeEarthCanvas } from './earth-texture';

/** 1 AU = 10 장면 단위 */
const AU = 10;
const STAR_SPHERE = 3000;
const EARTH_R = 0.5;
const MOON_DIST = 1.4;
const PLANET_R: Record<PlanetId, number> = { Mercury: 0.22, Venus: 0.4, Mars: 0.3, Jupiter: 0.95, Saturn: 0.8 };
const PERIOD_DAYS: Record<PlanetId | 'Earth', number> = {
  Mercury: 88,
  Venus: 224.7,
  Earth: 365.25,
  Mars: 687,
  Jupiter: 4333,
  Saturn: 10759,
};

/** 황도 좌표 (x, y, z) → Three.js 좌표 (x, z, -y): 황도면이 수평, 황도 북극이 위 */
const T = (v: Vec3): THREE.Vector3 => new THREE.Vector3(v[0], v[2], -v[1]);
const TA = (v: Vec3): THREE.Vector3 => T(v).multiplyScalar(AU);

/**
 * 긴 직선을 여러 점으로 나눔. 한 꼭짓점이 카메라 뒤로 가면
 * 일부 그래픽 환경에서 선 전체가 사라지는 문제를 피하기 위함
 */
function rayPoints(from: THREE.Vector3, to: THREE.Vector3, n = 40): THREE.Vector3[] {
  const len = from.distanceTo(to);
  const pts = [from.clone()];
  for (let i = 1; i <= n; i++) {
    const d = 0.3 * Math.pow(len / 0.3, i / n);
    pts.push(from.clone().lerp(to, d / len));
  }
  return pts;
}

interface SightRecord {
  line: THREE.Line;
  dots: THREE.Points;
  label: CSS2DObject;
}

export class SpaceView {
  private renderer: THREE.WebGLRenderer;
  private labelRenderer: CSS2DRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private container: HTMLElement;

  private earthGroup = new THREE.Group();
  private earthSpin = new THREE.Group();
  private observer = new THREE.Group();
  private lookArrow!: THREE.ArrowHelper;
  private moon: THREE.Mesh;
  private planets = new Map<PlanetId, THREE.Mesh>();
  private orbitLines = new THREE.Group();
  private zodiacGroup = new THREE.Group();
  private labels: CSS2DObject[] = [];
  /** 지구 가까이에서만 보일 이름표 */
  private nearLabels: CSS2DObject[] = [];
  private parallaxStar: THREE.Mesh;
  private parallaxLabel: CSS2DObject;
  private sightLine: THREE.Line;
  private sightHit: THREE.Mesh;
  private sightHistory: SightRecord[] = [];
  private lastSightTime = NaN;
  private historyGroup = new THREE.Group();
  private focus = new THREE.Vector3();
  private cameraMode: SpaceCamera | null = null;

  constructor(
    private state: AppState,
    container: HTMLElement,
  ) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    container.appendChild(this.renderer.domElement);
    this.labelRenderer = new CSS2DRenderer();
    this.labelRenderer.domElement.className = 'space-labels';
    container.appendChild(this.labelRenderer.domElement);

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.01, 20000);
    this.camera.position.set(0, 80, 120);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.renderer.domElement.tabIndex = 0;
    this.renderer.domElement.setAttribute('aria-label', '우주 시점. 방향키로 이동, Ctrl과 방향키로 회전');
    this.controls.listenToKeyEvents(this.renderer.domElement);
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    this.controls.enableDamping = !reducedMotion.matches;
    reducedMotion.addEventListener('change', event => { this.controls.enableDamping = !event.matches; });
    this.controls.minDistance = 0.8;
    this.controls.maxDistance = 1500;

    this.scene.background = new THREE.Color(0x06121f);
    this.scene.add(new THREE.AmbientLight(0xbedcff, 0.55));
    const sunLight = new THREE.PointLight(0xffffff, 3, 0, 0);
    this.scene.add(sunLight);

    this.buildStars();
    this.buildSun();
    this.buildEarth();
    this.moon = new THREE.Mesh(new THREE.SphereGeometry(0.14, 32, 16), new THREE.MeshStandardMaterial({ color: 0xcfcfc8 }));
    this.scene.add(this.moon);
    this.addLabel(this.moon, BODY_INFO.Moon.ko, 'moon');
    this.buildPlanets();
    this.scene.add(this.orbitLines);
    this.buildOrbits(state.clock.time);
    this.scene.add(this.historyGroup);

    // 연주시차 대상 별
    this.parallaxStar = new THREE.Mesh(new THREE.SphereGeometry(0.5, 16, 8), new THREE.MeshBasicMaterial({ color: 0xff9de2 }));
    this.scene.add(this.parallaxStar);
    this.parallaxLabel = this.addLabel(this.parallaxStar, '', 'star');

    // 시선
    this.sightLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
      new THREE.LineBasicMaterial({ color: 0x7cffb2, transparent: true, opacity: 0.9 }),
    );
    this.sightLine.frustumCulled = false;
    this.scene.add(this.sightLine);
    this.sightHit = new THREE.Mesh(new THREE.SphereGeometry(18, 16, 8), new THREE.MeshBasicMaterial({ color: 0x7cffb2 }));
    this.scene.add(this.sightHit);

    subscribe((reason) => {
      if (reason === 'preset' || reason === 'trails') this.clearSightHistory();
      if (reason === 'preset') this.cameraMode = null;
    });
  }

  // ---------- 구성 ----------

  private addLabel(obj: THREE.Object3D, text: string, cls: string): CSS2DObject {
    const div = document.createElement('div');
    div.className = `space-label ${cls}`;
    div.textContent = text;
    const label = new CSS2DObject(div);
    label.center.set(0, 0);
    obj.add(label);
    if (['observer', 'earth', 'sun', 'star', 'pole'].includes(cls)) this.labels.unshift(label);
    else this.labels.push(label);
    return label;
  }

  private buildStars(): void {
    const groups: { maxMag: number; size: number; pos: number[]; col: number[] }[] = [
      { maxMag: 1.5, size: 4, pos: [], col: [] },
      { maxMag: 3, size: 2.6, pos: [], col: [] },
      { maxMag: 4.5, size: 1.7, pos: [], col: [] },
      { maxMag: 99, size: 1.1, pos: [], col: [] },
    ];
    const c = new THREE.Color();
    for (const s of STARS) {
      const g = groups.find((x) => s.mag <= x.maxMag)!;
      const p = T(eqjToEcl(s.v)).multiplyScalar(STAR_SPHERE);
      g.pos.push(p.x, p.y, p.z);
      c.setStyle(bvToColor(s.bv));
      const k = Math.min(1, Math.max(0.35, (6.5 - s.mag) / 5));
      g.col.push(c.r * k, c.g * k, c.b * k);
    }
    for (const g of groups) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(g.pos, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(g.col, 3));
      const pts = new THREE.Points(geo, new THREE.PointsMaterial({ size: g.size, sizeAttenuation: false, vertexColors: true }));
      pts.frustumCulled = false;
      this.scene.add(pts);
    }
    // 황도 12궁 선과 이름
    const seg: number[] = [];
    for (const con of CONSTELLATION_LINES) {
      if (!ZODIAC.includes(con.id)) continue;
      for (const line of con.lines) {
        for (let i = 1; i < line.length; i++) {
          const a = T(eqjToEcl(line[i - 1])).multiplyScalar(STAR_SPHERE * 0.99);
          const b = T(eqjToEcl(line[i])).multiplyScalar(STAR_SPHERE * 0.99);
          seg.push(a.x, a.y, a.z, b.x, b.y, b.z);
        }
      }
    }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(seg, 3));
    const lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x4060a0, transparent: true, opacity: 0.6 }));
    lines.frustumCulled = false;
    this.zodiacGroup.add(lines);
    for (const n of CONSTELLATION_NAMES) {
      if (!ZODIAC.includes(n.id)) continue;
      const o = new THREE.Object3D();
      o.position.copy(T(eqjToEcl(n.v)).multiplyScalar(STAR_SPHERE * 0.98));
      this.zodiacGroup.add(o);
      this.addLabel(o, n.ko, 'zodiac');
    }
    // 황도면 (지구 공전 궤도면) 원
    const ring: THREE.Vector3[] = [];
    for (let i = 0; i <= 360; i += 2) ring.push(T([Math.cos(i * DEG), Math.sin(i * DEG), 0]).multiplyScalar(STAR_SPHERE * 0.985));
    const eclRing = new THREE.Line(new THREE.BufferGeometry().setFromPoints(ring), new THREE.LineBasicMaterial({ color: 0x806020, transparent: true, opacity: 0.6 }));
    eclRing.frustumCulled = false;
    this.zodiacGroup.add(eclRing);
    this.scene.add(this.zodiacGroup);
  }

  private buildSun(): void {
    const sun = new THREE.Mesh(new THREE.SphereGeometry(1.1, 48, 24), new THREE.MeshBasicMaterial({ color: 0xffdd66 }));
    this.scene.add(sun);
    const glowCanvas = document.createElement('canvas');
    glowCanvas.width = glowCanvas.height = 128;
    const g = glowCanvas.getContext('2d')!;
    const grad = g.createRadialGradient(64, 64, 10, 64, 64, 64);
    grad.addColorStop(0, 'rgba(255,220,120,0.9)');
    grad.addColorStop(1, 'rgba(255,200,80,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(glowCanvas), depthWrite: false, transparent: true }));
    glow.scale.set(6, 6, 1);
    sun.add(glow);
    this.addLabel(sun, '태양', 'sun');
  }

  private buildEarth(): void {
    const tex = new THREE.CanvasTexture(makeEarthCanvas());
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const earth = new THREE.Mesh(new THREE.SphereGeometry(EARTH_R, 64, 32), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 }));
    this.earthSpin.add(earth);
    // 자전축 (지구 고정 좌표의 z축 = three 로컬 y축)
    const axis = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, -EARTH_R * 1.6, 0), new THREE.Vector3(0, EARTH_R * 1.6, 0)]),
      new THREE.LineBasicMaterial({ color: 0xffffff }),
    );
    this.earthSpin.add(axis);
    const np = new THREE.Object3D();
    np.position.set(0, EARTH_R * 1.65, 0);
    this.earthSpin.add(np);
    this.nearLabels.push(this.addLabel(np, '북극', 'pole'));

    // 관찰자: 핀 + 지평면 원판
    const pin = new THREE.Mesh(new THREE.ConeGeometry(0.025, 0.1, 12), new THREE.MeshBasicMaterial({ color: 0xff3355 }));
    pin.position.y = 0.05;
    this.observer.add(pin);
    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(0.09, 32),
      new THREE.MeshBasicMaterial({ color: 0x66ff88, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false }),
    );
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.005;
    this.observer.add(disc);
    this.lookArrow = new THREE.ArrowHelper(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0.01, 0), 0.4, 0xffe082, 0.07, 0.045);
    this.observer.add(this.lookArrow);
    this.earthSpin.add(this.observer);
    this.nearLabels.push(this.addLabel(this.observer, '관찰자', 'observer'));

    this.earthGroup.add(this.earthSpin);
    this.scene.add(this.earthGroup);
    this.addLabel(this.earthGroup, '지구', 'earth');
  }

  private buildPlanets(): void {
    for (const id of PLANETS) {
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(PLANET_R[id], 32, 16),
        new THREE.MeshStandardMaterial({ color: new THREE.Color(BODY_INFO[id].color), roughness: 0.8 }),
      );
      if (id === 'Saturn') {
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(PLANET_R.Saturn * 1.3, PLANET_R.Saturn * 2.2, 48),
          new THREE.MeshBasicMaterial({ color: 0xd8c690, side: THREE.DoubleSide, transparent: true, opacity: 0.7 }),
        );
        ring.rotation.x = -Math.PI / 2 + 26.7 * DEG;
        mesh.add(ring);
      }
      this.scene.add(mesh);
      this.planets.set(id, mesh);
      this.addLabel(mesh, BODY_INFO[id].ko, 'planet');
    }
  }

  private buildOrbits(time: number): void {
    this.orbitLines.clear();
    for (const id of [...PLANETS, 'Earth'] as (PlanetId | 'Earth')[]) {
      const pts: THREE.Vector3[] = [];
      const n = 240;
      for (let i = 0; i <= n; i++) {
        const t = new Date(time + ((PERIOD_DAYS[id] * i) / n) * DAY_MS);
        const v = Astronomy.HelioVector(id as Astronomy.Body, t);
        pts.push(TA(eqjToEcl([v.x, v.y, v.z])));
      }
      const color = id === 'Earth' ? 0x5fa8ff : new THREE.Color(BODY_INFO[id].color).multiplyScalar(0.6);
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.55 }));
      this.orbitLines.add(line);
    }
  }

  // ---------- 매 프레임 ----------

  resize(): void {
    const r = this.container.getBoundingClientRect();
    const w = Math.max(10, r.width);
    const h = Math.max(10, r.height);
    this.renderer.setSize(w, h);
    this.labelRenderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.fitCamera();
    // 크기를 바꾸면 그림이 지워지므로 바로 다시 그림
    this.render();
  }

  // 짧은 쪽을 기준으로 지구와 자전축을 맞춘다. 조작한 카메라 거리는 유지한다.
  private fitCamera(): void {
    const aspect = this.camera.aspect;
    this.camera.zoom = this.state.space.camera === 'sun'
      ? Math.min(1, aspect * 1.25) : Math.min(1.43, aspect * 1.43);
    this.camera.updateProjectionMatrix();
  }

  private earthPos(): THREE.Vector3 {
    return TA(this.state.snapshot.earthHelioEcl);
  }

  /** 시선 대상의 장면 위치와 이름 */
  private sightTarget(): { pos: THREE.Vector3; color: number } | null {
    const st = this.state;
    const snap = st.snapshot;
    switch (st.phenomenon) {
      case 'sun':
        return { pos: new THREE.Vector3(0, 0, 0), color: 0xffd84a };
      case 'retro':
        return { pos: TA(snap.bodies[st.retro.planet].helioEcl), color: new THREE.Color(BODY_INFO[st.retro.planet].color).getHex() };
      case 'parallax':
        return { pos: this.parallaxStar.position.clone(), color: 0xff9de2 };
      default:
        return null;
    }
  }

  private applyCameraMode(): void {
    const mode = this.state.space.camera;
    const earth = this.earthPos();
    if (mode === 'sun') {
      this.focus.set(0, 0, 0);
      const ph = this.state.phenomenon;
      if (ph === 'parallax') {
        // 별과 지구 궤도가 함께 보이도록 옆에서 비스듬히
        this.updateParallaxStar();
        const star = this.parallaxStar.position.clone();
        const h = star.clone().setY(0).normalize();
        const perp = new THREE.Vector3(0, 1, 0).cross(h).normalize();
        this.focus.copy(star).multiplyScalar(0.4);
        this.camera.position.copy(this.focus).add(perp.multiplyScalar(105)).add(new THREE.Vector3(0, 35, 0));
      } else {
        if (ph === 'sun') {
          // 황도 12궁이 지평선처럼 둘러 보이도록 비스듬히
          this.camera.position.set(0, 26, 50);
        } else {
          const dist = ph === 'retro' && (this.state.retro.planet === 'Jupiter' || this.state.retro.planet === 'Saturn') ? 160 : 45;
          this.camera.position.set(0, dist, dist * 0.45);
        }
      }
    } else if (mode === 'earth') {
      this.focus.copy(earth);
      // 낮과 밤의 경계가 보이도록 공전 방향 옆에서 비스듬히
      const out = earth.clone().setY(0).normalize();
      const side = new THREE.Vector3(0, 1, 0).cross(out).normalize();
      this.camera.position.copy(earth).add(side.multiplyScalar(2.2)).add(out.multiplyScalar(0.9)).add(new THREE.Vector3(0, 1.1, 0));
    } else {
      // 북극 위에서 내려다보기
      this.focus.copy(earth);
      const pole = new THREE.Vector3(0, 1, 0).applyQuaternion(this.earthSpin.getWorldQuaternion(new THREE.Quaternion()));
      this.camera.position.copy(earth).add(pole.multiplyScalar(3.2));
    }
    this.controls.target.copy(this.focus);
    this.controls.update();
    this.fitCamera();
    this.cameraMode = mode;
  }

  private updateEarth(): void {
    const st = this.state;
    const snap = st.snapshot;
    const earth = this.earthPos();
    this.earthGroup.position.copy(earth);
    // 지구 고정 좌표 축을 황도 좌표로
    const g = snap.gstDeg;
    const X = eqjToEcl(rotZ([1, 0, 0], g));
    const Y = eqjToEcl(rotZ([0, 1, 0], g));
    const Z = eqjToEcl([0, 0, 1]);
    const m = new THREE.Matrix4().makeBasis(T(X), T(Z), T(scale(Y, -1)));
    this.earthSpin.quaternion.setFromRotationMatrix(m);

    // 관찰자 위치 (지구 고정 좌표 → three 로컬)
    const lat = st.location.lat * DEG;
    const lon = st.location.lon * DEG;
    const up: Vec3 = [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];
    const east: Vec3 = [-Math.sin(lon), Math.cos(lon), 0];
    const north: Vec3 = [-Math.sin(lat) * Math.cos(lon), -Math.sin(lat) * Math.sin(lon), Math.cos(lat)];
    const L = (v: Vec3) => new THREE.Vector3(v[0], v[2], -v[1]);
    this.observer.position.copy(L(up).multiplyScalar(EARTH_R));
    const basis = new THREE.Matrix4().makeBasis(L(east), L(up), L(scale(north, -1)));
    this.observer.quaternion.setFromRotationMatrix(basis);
    // 지상 시점이 바라보는 방향 화살표 (관찰자 로컬: x=동, y=천정, z=남)
    if (st.sky.frame === 'horizon') {
      const [az, alt] = st.sky.center;
      const a = az * DEG;
      const h = alt * DEG;
      const dir = new THREE.Vector3(Math.cos(h) * Math.sin(a), Math.sin(h), -Math.cos(h) * Math.cos(a));
      this.lookArrow.setDirection(dir.normalize());
      this.lookArrow.visible = true;
    } else {
      this.lookArrow.visible = false;
    }

    // 달
    const moonDir = unit(eqjToEcl(snap.bodies.Moon.dirEq));
    this.moon.position.copy(earth).add(T(moonDir).multiplyScalar(MOON_DIST));
  }

  private updateParallaxStar(): void {
    const st = this.state;
    const par = st.snapshot.parallax;
    const show = st.phenomenon === 'parallax';
    this.parallaxStar.visible = show;
    if (!show) return;
    const maxAU = 6;
    const d = Math.min(par.effDistAU, maxAU);
    const pos = T(unit(par.helioEcl)).multiplyScalar(d * AU);
    this.parallaxStar.position.copy(pos);
    const s = Math.max(0.8, d / 40);
    this.parallaxStar.scale.setScalar(s);
    const real = par.effDistAU > maxAU ? ' (그림에서는 더 가깝게 표시)' : '';
    const text = par.def.name + real;
    if (this.parallaxLabel.element.textContent !== text) this.parallaxLabel.element.textContent = text;
  }

  private updateSight(): void {
    const st = this.state;
    const target = st.space.sightLine ? this.sightTarget() : null;
    this.sightLine.visible = !!target;
    this.sightHit.visible = !!target;
    if (!target) return;
    const earth = this.earthPos();
    const dir = target.pos.clone().sub(earth).normalize();
    // 지구에서 출발해 대상을 지나 천구(별 배경)까지
    const far = earth.clone().add(dir.clone().multiplyScalar(STAR_SPHERE * 0.97));
    this.sightLine.geometry.dispose();
    this.sightLine.geometry = new THREE.BufferGeometry().setFromPoints(rayPoints(earth, far));
    (this.sightLine.material as THREE.LineBasicMaterial).color.setHex(target.color);
    this.sightHit.position.copy(far);
    (this.sightHit.material as THREE.MeshBasicMaterial).color.setHex(target.color);

    if (st.space.sightHistory) this.recordSightHistory(earth, target.pos, far, target.color);
  }

  private recordSightHistory(earth: THREE.Vector3, tpos: THREE.Vector3, far: THREE.Vector3, color: number): void {
    const st = this.state;
    const t = st.clock.time;
    const interval = (st.phenomenon === 'retro' ? (st.retro.planet === 'Mercury' ? 5 : st.retro.planet === 'Venus' ? 8 : 15) : 30) * DAY_MS;
    if (!Number.isNaN(this.lastSightTime) && Math.abs(t - this.lastSightTime) < interval) return;
    this.lastSightTime = t;
    if (this.sightHistory.length >= 24) this.clearSightHistory();
    const n = this.sightHistory.length + 1;
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(rayPoints(earth, far)),
      new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.28 }),
    );
    line.frustumCulled = false;
    const dotsGeo = new THREE.BufferGeometry().setFromPoints([earth, tpos]);
    const dots = new THREE.Points(dotsGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 5, sizeAttenuation: false }));
    const holder = new THREE.Object3D();
    holder.position.copy(earth);
    const div = document.createElement('div');
    div.className = 'space-label history';
    div.textContent = String(n);
    const label = new CSS2DObject(div);
    label.center.set(0, 0); // arrangeLabels가 다른 이름표와 함께 빈자리에 놓는다
    holder.add(label);
    this.historyGroup.add(line, dots, holder);
    this.sightHistory.push({ line, dots, label });
  }

  clearSightHistory(): void {
    for (const r of this.sightHistory) {
      r.line.geometry.dispose();
      r.dots.geometry.dispose();
      r.label.element.remove();
    }
    this.historyGroup.clear();
    this.sightHistory = [];
    this.lastSightTime = NaN;
  }

  // 태양계 전체를 볼 때 내행성의 이름이 한 곳에 몰린다. 실제 이름 폭을 한 번 재고
  // 각 천체 주변의 빈 사분면에 놓아 확대·회전 중에도 이름과 위치가 대응되게 한다.
  private widths = new Map<string, number>();
  private arrangeLabels(): void {
    const { width, height } = this.labelRenderer.getSize();
    const point = new THREE.Vector3();
    const occupied: { x: number; y: number; w: number }[] = [];
    for (const label of [...this.labels, ...this.sightHistory.map((r) => r.label)]) {
      const el = label.element;
      if (el.style.display === 'none') continue;
      point.setFromMatrixPosition(label.matrixWorld).project(this.camera);
      const x = (1 + point.x) * width / 2;
      const y = (1 - point.y) * height / 2;
      const key = el.className + el.textContent;
      if (!this.widths.has(key)) this.widths.set(key, el.offsetWidth);
      const w = this.widths.get(key)!;
      const offsets = [[6, -22], [-w - 6, -22], [6, 3], [-w - 6, 3]];
      // 시선 번호는 역행 설명과 탐구 질문에서 차례로 따라가므로 자리가 없어도 숨기지 않는다
      const number = el.classList.contains('history');
      if (number) offsets.push([6, -38], [-w - 6, -38], [6, 19], [-w - 6, 19]);
      const spot = offsets.find(([dx, dy]) => {
        const a = x + dx, b = y + dy;
        return a >= 3 && a + w <= width - 3 && b >= 1 && b + 20 <= height
          && occupied.every((q) => a + w + 4 < q.x || q.x + q.w + 4 < a || Math.abs(q.y - b) >= 18);
      }) ?? (number ? offsets[0] : undefined);
      el.style.visibility = spot ? '' : 'hidden';
      if (spot) {
        const [dx, dy] = spot;
        el.style.translate = dx + 'px ' + dy + 'px';
        occupied.push({ x: x + dx, y: y + dy, w });
      }
    }
  }

  render(): void {
    const st = this.state;
    const snap = st.snapshot;
    this.updateEarth();
    for (const id of PLANETS) this.planets.get(id)!.position.copy(TA(snap.bodies[id].helioEcl));
    this.updateParallaxStar();
    this.orbitLines.visible = st.space.orbits;
    this.zodiacGroup.visible = st.space.zodiac;
    const near = this.camera.position.distanceTo(this.earthPos()) < 12;
    for (const l of this.labels) l.visible = st.space.labels;
    for (const l of this.nearLabels) l.visible = st.space.labels && near;

    // 카메라: 처음이거나 모드가 바뀌면 배치, 아니면 초점만 따라감
    if (this.cameraMode !== st.space.camera) this.applyCameraMode();
    else if (st.space.camera !== 'sun') {
      const earth = this.earthPos();
      const delta = earth.clone().sub(this.focus);
      this.camera.position.add(delta);
      this.focus.copy(earth);
      this.controls.target.copy(earth);
    }
    this.updateSight();
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.labelRenderer.render(this.scene, this.camera);
    this.arrangeLabels();
  }

  /** 카메라를 현재 모드의 기본 위치로 되돌림 */
  resetCamera(): void {
    this.cameraMode = null;
  }
}

