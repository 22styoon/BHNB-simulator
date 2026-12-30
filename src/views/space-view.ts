// 우주 시점: 태양계 밖에서 지구의 자전과 공전을 봄 (Three.js)
// 종이에 인쇄한 도판처럼 그린다. 빛과 재질을 흉내 내지 않고, 낮과 밤은 고른 두 톤으로 나눈다.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import * as Astronomy from 'astronomy-engine';
import { CONSTELLATION_LINES, CONSTELLATION_NAMES, STARS, ZODIAC } from '../engine/catalog';
import { DEG, eqjToEcl, rotZ, scale, unit, type Vec3 } from '../engine/coords';
import { BODY_INFO, PLANETS, type PlanetId } from '../engine/ephemeris';
import { DAY_MS } from '../engine/clock';
import { subscribe, type AppState, type SpaceCamera } from '../state';
import { makeEarthCanvas } from './earth-texture';
import { dye, type Hue } from './dye';
import { ACCENT, HORIZONTAL, INK, PAPER, PAPER_BG, SOLAR, onPalette, thin } from './palette';
import './space-labels.css';

/** 1 AU = 10 장면 단위 */
const AU = 10;
const STAR_SPHERE = 3000;
const EARTH_R = 0.5;
const MOON_DIST = 1.4;
/** 관찰자 핀의 높이 */
const PIN_H = 0.1;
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

/** 별과 위치 표시에 쓰는 둥근 점 */
function makeDotCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.arc(32, 32, 30, 0, Math.PI * 2);
  ctx.fill();
  return c;
}

/** 화면에서 굵기가 일정한 선 (px). WebGL의 기본 선은 고해상도 화면에서 반 픽셀로 가늘어진다 */
function inkLine(points: THREE.Vector3[], width = 1): Line2 {
  const line = new Line2(new LineGeometry().setFromPoints(points), new LineMaterial({ linewidth: width }));
  line.frustumCulled = false;
  return line;
}

/** 명암 없이 한 색으로 칠한 재질 */
const flat = (hue: Hue, options: THREE.MeshBasicMaterialParameters = {}) => dye(new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, ...options }), hue);

/** 셰이더 재질의 색 하나를 dye로 칠할 수 있게 꺼낸다 */
const uniformColor = (u: { value: THREE.Color }) => ({ color: u.value });

/** 태양(원점) 쪽은 낮, 반대쪽은 밤인 두 톤 재질. 밤은 같은 그림에 어두운 색을 묽게 덧칠한 색이다 */
function printMaterial(fill: { map: THREE.Texture } | { hue: Hue }): THREE.ShaderMaterial {
  const map = 'map' in fill ? fill.map : null;
  const [color, ink] = [{ value: new THREE.Color('#ffffff') }, { value: new THREE.Color() }];
  if ('hue' in fill) dye(uniformColor(color), fill.hue);
  dye(uniformColor(ink), () => PAPER.shade);
  return new THREE.ShaderMaterial({
    defines: map ? { USE_PRINT_MAP: '' } : {},
    uniforms: {
      map: { value: map },
      color,
      ink,
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vSun;
      void main() {
        vUv = uv;
        vNormal = mat3(modelMatrix) * normal;
        vSun = -modelMatrix[3].xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform sampler2D map;
      uniform vec3 color;
      uniform vec3 ink;
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vSun;
      void main() {
        #ifdef USE_PRINT_MAP
          vec3 c = texture2D(map, vUv).rgb;
        #else
          vec3 c = color;
        #endif
        float h = dot(normalize(vNormal), normalize(vSun));
        float w = fwidth(h);
        gl_FragColor = vec4(mix(mix(c, ink, 0.62), c, smoothstep(-w, w, h)), 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

interface SightRecord {
  hue: Hue;
  line: Line2;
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
  private lookArrow = new THREE.Group();
  /** 관찰자가 지구 뒤편에 있을 때 비쳐 보이는 핀과 화살표 */
  private observerGhost = new THREE.Group();
  private lookGhost = new THREE.Group();
  /** 핀의 머리. 이름표를 여기에 단다 */
  private observerHead = new THREE.Object3D();
  private observerLabel!: CSS2DObject;
  private moon: THREE.Mesh;
  private planets = new Map<PlanetId, THREE.Mesh>();
  private orbitLines = new THREE.Group();
  private zodiacGroup = new THREE.Group();
  private zodiacLines!: LineSegments2;
  private labels: CSS2DObject[] = [];
  /** 지구 가까이에서만 보일 이름표 */
  private nearLabels: CSS2DObject[] = [];
  private parallaxStar: THREE.Mesh;
  private parallaxLabel: CSS2DObject;
  private sightLine: Line2;
  private sightHit: THREE.Mesh;
  /** 대상을 지나 별 배경으로 나아가는 쪽을 가리키는 화살촉 */
  private sightHead: THREE.Mesh;
  private sightHistory: SightRecord[] = [];
  private lastSightTime = NaN;
  private historyGroup = new THREE.Group();
  private focus = new THREE.Vector3();
  private cameraMode: SpaceCamera | null = null;
  /** 화면 1px의 크기 (잘라내기 좌표) */
  private pixel = { value: new THREE.Vector2(1, 1) };
  private dot = new THREE.CanvasTexture(makeDotCanvas());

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

    this.scene.background = dye({ color: new THREE.Color() }, () => PAPER_BG).color;

    this.buildStars();
    this.buildSun();
    this.buildEarth();
    this.moon = this.outlined(new THREE.SphereGeometry(0.14, 48, 24), printMaterial({ hue: () => '#dcdcd8' }));
    this.scene.add(this.moon);
    this.addLabel(this.moon, BODY_INFO.Moon.ko, 'moon');
    this.buildPlanets();
    this.scene.add(this.orbitLines);
    this.buildOrbits(state.clock.time);
    this.scene.add(this.historyGroup);

    // 연주시차 대상 별
    this.parallaxStar = this.outlined(new THREE.SphereGeometry(0.75, 32, 16), flat(() => ACCENT), () => PAPER_BG, 2);
    this.scene.add(this.parallaxStar);
    this.parallaxLabel = this.addLabel(this.parallaxStar, '', 'star');

    // 시선
    this.sightLine = inkLine([new THREE.Vector3(), new THREE.Vector3(1, 0, 0)], 2);
    this.scene.add(this.sightLine);
    this.sightHit = this.outlined(new THREE.SphereGeometry(20, 32, 16), new THREE.MeshBasicMaterial(), () => PAPER_BG, 2);
    this.scene.add(this.sightHit);
    this.sightHead = new THREE.Mesh(new THREE.ConeGeometry(0.006, 0.02, 24), new THREE.MeshBasicMaterial());
    this.scene.add(this.sightHead);

    // 글꼴을 다 불러오면 이름의 폭이 달라지므로 다시 잰다
    document.fonts?.addEventListener('loadingdone', () => this.widths.clear());

    // 시선의 자취는 다시 그리지 않으므로 색만 갈아 끼운다. 나머지는 dye와 매 프레임의 render가 칠한다
    onPalette(() => this.sightHistory.forEach((r) => this.paintSight(r)));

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

  /** 둥근 천체와 그 테두리. 테두리는 멀리서도 같은 굵기로 보인다 */
  private outlined(geometry: THREE.BufferGeometry, material: THREE.Material, edge: Hue = () => PAPER.limb, width = 1.25): THREE.Mesh {
    const mesh = new THREE.Mesh(geometry, material);
    const color = { value: new THREE.Color() };
    dye(uniformColor(color), edge);
    mesh.add(new THREE.Mesh(geometry, new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: { pixel: this.pixel, width: { value: width }, color },
      vertexShader: `
        uniform vec2 pixel;
        uniform float width;
        void main() {
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          vec2 n = (normalMatrix * normal).xy;
          gl_Position.xy += n / max(length(n), 1e-4) * width * pixel * gl_Position.w;
        }`,
      fragmentShader: `
        uniform vec3 color;
        void main() {
          gl_FragColor = vec4(color, 1.0);
          #include <colorspace_fragment>
        }`,
    })));
    return mesh;
  }

  private buildStars(): void {
    // 밝은 별일수록 크고 진한 점. 지구와 궤도보다 앞서 보이지 않게 가장 밝은 별도 먹을 다 쓰지 않는다
    const groups: { maxMag: number; size: number; ink: number; pos: number[] }[] = [
      { maxMag: 1.5, size: 5, ink: 0.55, pos: [] },
      { maxMag: 3, size: 3.6, ink: 0.45, pos: [] },
      { maxMag: 4.5, size: 2.4, ink: 0.35, pos: [] },
      { maxMag: 99, size: 1.6, ink: 0.25, pos: [] },
    ];
    for (const s of STARS) {
      const p = T(eqjToEcl(s.v)).multiplyScalar(STAR_SPHERE);
      groups.find((x) => s.mag <= x.maxMag)!.pos.push(p.x, p.y, p.z);
    }
    for (const g of groups) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(g.pos, 3));
      const pts = new THREE.Points(geo, dye(this.dotMaterial(g.size), () => thin(INK, g.ink)));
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
    this.zodiacLines = new LineSegments2(new LineSegmentsGeometry().setPositions(seg), new LineMaterial({ linewidth: 1 }));
    this.zodiacLines.frustumCulled = false;
    this.zodiacGroup.add(this.zodiacLines);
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
    const ecliptic = inkLine(ring);
    dye(ecliptic.material, () => SOLAR);
    this.zodiacGroup.add(ecliptic);
    this.scene.add(this.zodiacGroup);
  }

  private dotMaterial(size: number): THREE.PointsMaterial {
    return new THREE.PointsMaterial({ size, map: this.dot, sizeAttenuation: false, transparent: true, depthWrite: false });
  }

  private buildSun(): void {
    const sun = this.outlined(new THREE.SphereGeometry(1.1, 64, 32), flat(() => PAPER.body.Sun.fill));
    this.scene.add(sun);
    this.addLabel(sun, '태양', 'sun');
  }

  private buildEarth(): void {
    const tex = new THREE.CanvasTexture(makeEarthCanvas(Math.min(4096, this.renderer.capabilities.maxTextureSize)));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    onPalette(() => {
      tex.image = makeEarthCanvas(tex.image.width);
      tex.needsUpdate = true;
    });
    this.earthSpin.add(this.outlined(new THREE.SphereGeometry(EARTH_R, 128, 64), printMaterial({ map: tex })));
    // 자전축 (지구 고정 좌표의 z축 = three 로컬 y축)
    const axis = inkLine([new THREE.Vector3(0, -EARTH_R * 1.6, 0), new THREE.Vector3(0, EARTH_R * 1.6, 0)], 1.5);
    dye(axis.material, () => INK);
    this.earthSpin.add(axis);
    const np = new THREE.Object3D();
    np.position.set(0, EARTH_R * 1.65, 0);
    this.earthSpin.add(np);
    this.nearLabels.push(this.addLabel(np, '북극', 'pole'));

    // 관찰자: 핀 + 지평면 원판 + 바라보는 방향 화살표.
    // 핀과 화살표는 밤 쪽에서도 드러나도록 종이색 테두리를 먼저 깔고(깊이는 남기지 않음) 그 위에 그린다
    const halo = flat(() => PAPER_BG, { side: THREE.BackSide, depthWrite: false });
    const part = (geometry: THREE.BufferGeometry, y: number, material: THREE.Material, order: number) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.y = y;
      mesh.renderOrder = order;
      return mesh;
    };
    const pin = (grow: number, material: THREE.Material, order: number) => [
      part(new THREE.SphereGeometry(0.021 + grow, 24, 12), PIN_H, material, order),
      part(new THREE.CylinderGeometry(0.0065 + grow, 0.0045 + grow, PIN_H, 12), PIN_H / 2, material, order),
    ];
    const ground = (inner: number, y: number, material: THREE.Material, order: number) =>
      part(new THREE.RingGeometry(inner, 0.12, 64).rotateX(-Math.PI / 2), y, material, order);
    this.observer.add(
      ground(0, 0.008, flat(() => thin(HORIZONTAL, 0.18)), 1),
      ground(0.112, 0.009, flat(() => HORIZONTAL), 1),
      ...pin(0.006, halo, 2),
      ...pin(0, flat(() => INK), 3),
    );

    const arrow = (grow: number, material: THREE.Material, order: number) => [
      part(new THREE.CylinderGeometry(0.0055 + grow, 0.0055 + grow, 0.33, 12), 0.165, material, order),
      part(new THREE.ConeGeometry(0.03 + grow * 1.6, 0.09 + grow * 4, 24), 0.365, material, order),
    ];
    this.lookArrow.position.y = 0.01;
    this.lookArrow.add(...arrow(0.005, halo, 4), ...arrow(0, flat(() => ACCENT), 5));
    this.observer.add(this.lookArrow);

    // 지구에 가려진 부분만 옅게 비쳐 보인다
    const behind = { transparent: true, opacity: 0.4, depthFunc: THREE.GreaterDepth, depthWrite: false } as const;
    this.observerGhost.add(...pin(0, flat(() => INK, behind), 6), ground(0.112, 0.009, flat(() => HORIZONTAL, behind), 6));
    this.observer.add(this.observerGhost);
    this.lookGhost.add(...arrow(0, flat(() => ACCENT, behind), 6));
    this.lookArrow.add(this.lookGhost);
    this.earthSpin.add(this.observer);
    this.observerHead.position.y = PIN_H;
    this.observer.add(this.observerHead);
    this.observerLabel = this.addLabel(this.observerHead, '관찰자', 'observer');
    this.nearLabels.push(this.observerLabel);

    this.earthGroup.add(this.earthSpin);
    this.scene.add(this.earthGroup);
    this.addLabel(this.earthGroup, '지구', 'earth');
  }

  private buildPlanets(): void {
    for (const id of PLANETS) {
      const mesh = this.outlined(new THREE.SphereGeometry(PLANET_R[id], 48, 24), printMaterial({ hue: () => PAPER.body[id].fill }));
      if (id === 'Saturn') {
        const ring = new THREE.Group();
        const band = (inner: number, outer: number, hue: Hue) =>
          ring.add(new THREE.Mesh(new THREE.RingGeometry(PLANET_R.Saturn * inner, PLANET_R.Saturn * outer, 96), flat(hue)));
        band(1.33, 2.17, () => thin(PAPER.body.Saturn.fill, 0.6));
        band(1.3, 1.33, () => PAPER.limb);
        band(2.17, 2.2, () => PAPER.limb);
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
      const line = inkLine(pts, id === 'Earth' ? 1.5 : 1);
      line.name = id;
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
    this.pixel.value.set(2 / w, 2 / h);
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

  /** 시선 대상의 장면 위치와 색 */
  private sightTarget(): { pos: THREE.Vector3; hue: Hue } | null {
    const st = this.state;
    const snap = st.snapshot;
    switch (st.phenomenon) {
      case 'sun':
        return { pos: new THREE.Vector3(0, 0, 0), hue: () => SOLAR };
      case 'retro':
        return { pos: TA(snap.bodies[st.retro.planet].helioEcl), hue: () => INK };
      case 'parallax':
        return { pos: this.parallaxStar.position.clone(), hue: () => ACCENT };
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
      this.lookArrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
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
    this.sightHead.visible = !!target;
    if (!target) return;
    const earth = this.earthPos();
    const dir = target.pos.clone().sub(earth).normalize();
    // 지구에서 출발해 대상을 지나 천구(별 배경)까지
    const far = earth.clone().add(dir.clone().multiplyScalar(STAR_SPHERE * 0.97));
    this.sightLine.geometry.dispose();
    this.sightLine.geometry = new LineGeometry().setFromPoints(rayPoints(earth, far));
    this.sightLine.material.color.set(target.hue());
    this.sightHit.position.copy(far);
    (this.sightHit.material as THREE.MeshBasicMaterial).color.set(target.hue());
    // 화살촉은 확대해도 화면에서 같은 크기이고, 시선이 비스듬해도 납작해지지 않게 화면에 나란히 눕힌다
    const toEye = this.camera.position.clone().sub(target.pos);
    const eye = toEye.length() / this.camera.zoom;
    const flat = dir.clone().projectOnPlane(toEye.normalize());
    if (flat.length() < 0.1) this.sightHead.visible = false;
    this.sightHead.position.copy(target.pos).addScaledVector(dir, eye * 0.09);
    this.sightHead.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), flat.normalize());
    this.sightHead.scale.setScalar(eye);
    (this.sightHead.material as THREE.MeshBasicMaterial).color.set(target.hue());

    if (st.space.sightHistory) this.recordSightHistory(earth, target.pos, far, target.hue);
  }

  private recordSightHistory(earth: THREE.Vector3, tpos: THREE.Vector3, far: THREE.Vector3, hue: Hue): void {
    const st = this.state;
    const t = st.clock.time;
    const interval = (st.phenomenon === 'retro' ? (st.retro.planet === 'Mercury' ? 5 : st.retro.planet === 'Venus' ? 8 : 15) : 30) * DAY_MS;
    if (!Number.isNaN(this.lastSightTime) && Math.abs(t - this.lastSightTime) < interval) return;
    this.lastSightTime = t;
    if (this.sightHistory.length >= 24) this.clearSightHistory();
    const n = this.sightHistory.length + 1;
    const line = inkLine(rayPoints(earth, far));
    const dotsGeo = new THREE.BufferGeometry().setFromPoints([earth, tpos]);
    const dots = new THREE.Points(dotsGeo, this.dotMaterial(6));
    const holder = new THREE.Object3D();
    holder.position.copy(earth);
    const div = document.createElement('div');
    div.className = 'space-label history';
    div.textContent = String(n);
    const label = new CSS2DObject(div);
    label.center.set(0, 0); // arrangeLabels가 다른 이름표와 함께 빈자리에 놓는다
    holder.add(label);
    this.historyGroup.add(line, dots, holder);
    const record = { hue, line, dots, label };
    this.paintSight(record);
    this.sightHistory.push(record);
  }

  private paintSight({ hue, line, dots }: SightRecord): void {
    line.material.color.set(thin(hue(), 0.4));
    (dots.material as THREE.PointsMaterial).color.set(INK);
  }

  clearSightHistory(): void {
    for (const r of this.sightHistory) {
      r.line.geometry.dispose();
      r.line.material.dispose();
      r.dots.geometry.dispose();
      (r.dots.material as THREE.Material).dispose();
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
    const earthX = (1 + this.earthPos().project(this.camera).x) * width / 2;
    for (const label of [...this.labels, ...this.sightHistory.map((r) => r.label)]) {
      const el = label.element;
      if (el.style.display === 'none') continue;
      point.setFromMatrixPosition(label.matrixWorld).project(this.camera);
      const x = (1 + point.x) * width / 2;
      const y = (1 - point.y) * height / 2;
      const key = el.className + el.textContent;
      if (!this.widths.get(key)) this.widths.set(key, el.offsetWidth); // 화면이 가려져 있으면 0이므로 다시 잰다
      const w = this.widths.get(key)!;
      const offsets = [[6, -22], [-w - 6, -22], [6, 3], [-w - 6, 3]];
      // 관찰자의 이름은 지평면과 화살표를 덮지 않게 지구 바깥쪽부터 놓아 본다
      if (label === this.observerLabel && x < earthX) offsets.unshift(offsets[1]);
      // 시선 번호는 역행 설명과 탐구 질문에서 차례로 따라가므로 자리가 없어도 숨기지 않는다
      const number = el.classList.contains('history');
      if (number) offsets.push([6, -38], [-w - 6, -38], [6, 19], [-w - 6, 19]);
      const free = ([dx, dy]: number[]) => {
        const a = x + dx, b = y + dy;
        return a >= 3 && a + w <= width - 3 && b >= 1 && b + 20 <= height
          && occupied.every((q) => a + w + 4 < q.x || q.x + q.w + 4 < a || Math.abs(q.y - b) >= 18);
      };
      // 달은 지구 가까이에서 크게 보여, 중심이 테두리 밖에 있어도 원의 일부가 보인다. 그때는 보이는 부분 위에 이름을 적는다
      if (el.classList.contains('moon')) {
        const inside = [Math.min(Math.max(x - w / 2, 6), width - w - 6), Math.min(Math.max(y - 10, 4), height - 24)];
        const distance = this.camera.position.distanceTo(this.moon.position);
        const radius = (0.14 / distance / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))) * height / 2;
        if (Math.hypot(inside[0] + w / 2 - x, inside[1] + 10 - y) < radius - 10) offsets.push([inside[0] - x, inside[1] - y]);
      }
      const spot = offsets.find(free) ?? (number ? offsets[0] : undefined);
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
    // 지구 가까이에서는 궤도와 별자리 선이 지구, 자전축과 헷갈리지 않게 옅게 물러난다
    for (const l of this.orbitLines.children as Line2[]) l.material.color.set(thin(INK, l.name === 'Earth' ? (near ? 0.35 : 0.85) : near ? 0.16 : 0.35));
    this.zodiacLines.material.color.set(thin(INK, near ? 0.16 : 0.3));
    this.updateSight();
    this.controls.update();
    this.updateObserverSide();
    this.renderer.render(this.scene, this.camera);
    this.labelRenderer.render(this.scene, this.camera);
    this.arrangeLabels();
  }

  /** 관찰자가 지구 뒤편으로 넘어가면 핀과 화살표를 비쳐 보이게 하고 이름에 그렇다고 적는다 */
  private updateObserverSide(): void {
    const earth = this.earthPos();
    const eye = this.camera.position.clone().sub(earth);
    const foot = this.observer.getWorldPosition(new THREE.Vector3()).sub(earth);
    this.observerGhost.visible = this.lookGhost.visible = foot.dot(eye.clone().sub(foot)) < 0;
    // 핀의 머리까지 가려졌는지: 눈에서 머리로 가는 선분이 지구를 지나는가
    const head = this.observerHead.getWorldPosition(new THREE.Vector3()).sub(earth);
    const nearest = new THREE.Line3(eye, head).closestPointToPoint(new THREE.Vector3(), true, new THREE.Vector3());
    const hidden = nearest.length() < EARTH_R;
    const el = this.observerLabel.element;
    if (el.classList.toggle('behind', hidden) !== el.textContent!.includes('뒤편')) el.textContent = hidden ? '관찰자 (지구 뒤편)' : '관찰자';
  }

  /** 카메라를 현재 모드의 기본 위치로 되돌림 */
  resetCamera(): void {
    this.cameraMode = null;
  }
}

