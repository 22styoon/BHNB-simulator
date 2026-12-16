// 지상 관찰자가 본 하늘.
// 세 가지 보기:
//   horizon  관찰자 시점: 지평선 위에 서서 하늘을 올려다본다 (화면 기준 = 지평좌표 HOR)
//   sphere   천구 모형: 관찰자를 가운데 둔 천구를 밖에서 본다 (HOR)
//   chart    별 배경 고정: 별이 고정된 적도좌표로 본다 (EQD). 역행·연주시차·황도 관찰용

import * as THREE from 'three';
import * as A from 'astronomy-engine';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  toThree, threeFromAngles, anglesFromThree, horVector, unitFromLonLat, lonLatFromVector,
  wrap360, DEG, compassName, formatHours, formatDeg,
} from '../core/frames.js';
import { BODIES, BODY_BY_ID, bodyEqd } from '../core/ephemeris.js';
import { bvToRGB } from '../core/catalog.js';
import { apparentDirectionEqj } from '../core/parallax.js';
import {
  makeStarMaterial, makeStarPoints, makeDynamicPoints, fatSegments, setFatPositions,
  setLineResolution, gridPositions, curvePositions, latCircle, radialTexture, mulberry32,
} from './common.js';
import { LabelLayer } from './labels.js';
import { TrailBuffer } from './trails.js';

const R = 100; // 천구
const R_GRID = 99.5;
const R_ARC = 99.2;
const R_TRAIL = 98.5;
const R_BODY = 96;
const R_GROUND = 90;
const FRAMES = ['EQJ', 'EQD', 'ECT', 'HOR'];
const ROT_ECL_EQJ = A.Rotation_ECL_EQJ();

const C = {
  constLine: 0x46679c,
  eqGrid: 0x4677b8,
  equator: 0x5aa9ff,
  ecliptic: 0xf0b84a,
  altaz: 0x3f9460,
  horizon: 0x93d893,
  meridian: 0xc792ea,
  axis: 0xa8c8ff,
  arcAz: 0xffa94d,
  arcAlt: 0xff6b6b,
  arcRa: 0x66d9e8,
  arcDec: 0xa9e34b,
};
const RETRO = new THREE.Color('#ff5a5a');

const SKY_KEYS = [
  // [태양 고도, 천정 색, 지평선 색]
  [-18, '#02040b', '#060a18'],
  [-12, '#071026', '#1d2340'],
  [-6, '#16295a', '#9a5a48'],
  [0, '#3466b4', '#f0a874'],
  [8, '#2f6bd0', '#a7cdf2'],
  [90, '#2a64cc', '#b4d6f6'],
];

function skyColors(alt, outZ, outH) {
  const k = SKY_KEYS;
  if (alt <= k[0][0]) return outZ.set(k[0][1]), outH.set(k[0][2]);
  for (let i = 1; i < k.length; i++) {
    if (alt <= k[i][0]) {
      const f = (alt - k[i - 1][0]) / (k[i][0] - k[i - 1][0]);
      outZ.set(k[i - 1][1]).lerp(new THREE.Color(k[i][1]), f);
      outH.set(k[i - 1][2]).lerp(new THREE.Color(k[i][2]), f);
      return;
    }
  }
  outZ.set(k[k.length - 1][1]);
  outH.set(k[k.length - 1][2]);
}

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const tmpV = new THREE.Vector3();

export class SkyView {
  constructor(el, app) {
    this.app = app;
    this.el = el;
    this.catalog = app.catalog;
    this.canvas = el.querySelector('canvas.gl');
    this.note = el.querySelector('.view-note');
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#03050b');
    this.camera = new THREE.PerspectiveCamera(70, 1, 0.1, 5000);
    this.labels = new LabelLayer(el.querySelector('canvas.overlay'));
    this.w = 1;
    this.h = 1;

    this.mode = 'horizon';
    this.look = {
      horizon: { lon: 180, lat: 25, fov: 80 },
      chart: { lon: 90, lat: 20, fov: 60 },
    };
    this.layers = {
      constLines: true, constNames: true, starNames: true, planets: true,
      altaz: false, equatorial: false, ecliptic: false, equator: false, meridian: false, poles: false,
      atmosphere: true, ground: 'solid', cardinal: true, trails: false, coordArcs: 'none',
    };
    this.magLimit = 5.8;
    this.track = false;
    this.trail = { stars: true, bodies: [], selected: true, retroColor: false };
    this.parallax = null; // { star, k }
    this.extraNote = '';
    this.needsRender = true;
    this.trailT = null;
    this.bodyWorld = {};

    this.build();
    this.initControls();
    new ResizeObserver(() => this.resize()).observe(el);
    this.resize();
  }

  get display() {
    return this.mode === 'chart' ? 'EQD' : 'HOR';
  }

  // ---------------------------------------------------------------- 장면 구성

  build() {
    const cat = this.catalog;
    const S = this.scene;
    this.groups = {};
    for (const f of FRAMES) {
      const g = new THREE.Group();
      g.matrixAutoUpdate = false;
      g.name = f;
      S.add(g);
      this.groups[f] = g;
    }
    const G = this.groups;

    // 대기 (관찰자 시점 배경)
    this.dome = new THREE.Mesh(
      new THREE.SphereGeometry(R * 3, 48, 24),
      new THREE.ShaderMaterial({
        uniforms: {
          sunDir: { value: new THREE.Vector3(0, -1, 0) },
          zenith: { value: new THREE.Color() },
          horizonC: { value: new THREE.Color() },
          glow: { value: 0 },
        },
        vertexShader: `varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: `
          uniform vec3 sunDir; uniform vec3 zenith; uniform vec3 horizonC; uniform float glow;
          varying vec3 vDir;
          void main(){
            vec3 d = normalize(vDir);
            float h = clamp(d.y, 0.0, 1.0);
            vec3 c = mix(zenith, horizonC, pow(1.0 - h, 3.0));
            float s = max(dot(d, normalize(sunDir)), 0.0);
            c += glow * (pow(s, 48.0) * 0.6 + pow(s, 5.0) * 0.22) * vec3(1.0, 0.85, 0.65);
            gl_FragColor = vec4(c, 1.0);
          }`,
        side: THREE.BackSide,
        depthWrite: false,
        depthTest: false,
      }),
    );
    this.dome.renderOrder = -10;
    G.HOR.add(this.dome);

    // 별
    this.starMat = makeStarMaterial({ magLimit: this.magLimit });
    this.stars = makeStarPoints(cat, R, this.starMat);
    G.EQJ.add(this.stars);
    this.trailStars = [];
    for (let i = 0; i < cat.count && cat.mag[i] < 3.0; i++) this.trailStars.push(i);
    this.namedStars = [];
    for (let i = 0; i < cat.count && cat.mag[i] < 4.6; i++) if (cat.hasProperName(i)) this.namedStars.push(i);

    // 연주시차용 가상 배경 별, 시차 별
    this.bgMat = makeStarMaterial({ magLimit: 11 });
    this.bgStars = null;
    this.pstarMat = makeStarMaterial({ magLimit: 30, minSize: 3 });
    this.pstarPoint = makeDynamicPoints(1, this.pstarMat);
    S.add(this.pstarPoint);

    // 별자리 선
    const lp = [];
    for (const v of cat.lineVecs) {
      toThree(v, tmpV).multiplyScalar(R_GRID);
      lp.push(tmpV.x, tmpV.y, tmpV.z);
    }
    this.constLines = this.addLine(G.EQJ, lp, { color: C.constLine, width: 1.3, opacity: 0.75 });

    // 적도좌표 격자, 천구 적도, 천구의 축
    this.eqGrid = this.addLine(G.EQD, gridPositions(R_GRID, { latStep: 15, lonStep: 15, latMax: 75, skipLat0: true }),
      { color: C.eqGrid, width: 1, opacity: 0.55 });
    this.equatorLine = this.addLine(G.EQD, latCircle(R_GRID, 0, 240), { color: C.equator, width: 2.4 });
    this.axisLine = this.addLine(G.EQD, [0, -R * 1.25, 0, 0, R * 1.25, 0], { color: C.axis, width: 2, opacity: 0.9 });

    // 황도
    this.eclipticLine = this.addLine(G.ECT, latCircle(R_GRID, 0, 240), { color: C.ecliptic, width: 2.4 });

    // 지평좌표 격자, 지평선, 자오선
    this.altazGrid = this.addLine(G.HOR, gridPositions(R_GRID, { latStep: 10, lonStep: 15, latMax: 80, skipLat0: true })
, { color: C.altaz, width: 1, opacity: 0.5 });
    this.horizonLine = this.addLine(G.HOR, latCircle(R_GRID, 0, 240), { color: C.horizon, width: 2.6 });
    // 자오선: 북 → 천정 → 남 → 천저 (HOR 의 x-z 평면)
    this.meridianLine = this.addLine(G.HOR, curvePositions(R_GRID, (t) => ({
      x: Math.cos(t * 2 * Math.PI), y: 0, z: Math.sin(t * 2 * Math.PI),
    }), 240, true), { color: C.meridian, width: 2 });

    // 땅
    this.groundMat = new THREE.MeshBasicMaterial({ color: '#0b100b', side: THREE.BackSide });
    this.ground = new THREE.Mesh(new THREE.SphereGeometry(R_GROUND, 64, 16, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), this.groundMat);
    G.HOR.add(this.ground);

    // 천구 모형 부품
    this.shell = new THREE.Mesh(new THREE.SphereGeometry(R, 64, 32), new THREE.MeshBasicMaterial({
      color: '#22355e', transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false,
    }));
    this.disk = new THREE.Mesh(new THREE.CircleGeometry(R, 120), new THREE.MeshBasicMaterial({
      color: '#3f7a46', transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false,
    }));
    this.disk.rotation.x = -Math.PI / 2;
    this.figure = new THREE.Group();
    const figMat = new THREE.MeshBasicMaterial({ color: '#ffcf70' });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 2.2, 8, 16), figMat);
    body.position.y = 4;
    const head = new THREE.Mesh(new THREE.SphereGeometry(1.9, 16, 12), figMat);
    head.position.y = 10;
    this.figure.add(body, head);
    G.HOR.add(this.shell, this.disk, this.figure);

    // 태양
    this.sunDisc = new THREE.Sprite(new THREE.SpriteMaterial({
      map: radialTexture([[0, '#fffef5'], [0.7, '#fff3c4'], [0.92, '#ffd86e'], [1, 'rgba(255,200,80,0)']]),
      depthWrite: false, transparent: true,
    }));
    this.sunGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: radialTexture([[0, 'rgba(255,230,160,0.9)'], [0.2, 'rgba(255,210,120,0.35)'], [1, 'rgba(255,190,90,0)']]),
      depthWrite: false, transparent: true, blending: THREE.AdditiveBlending,
    }));
    S.add(this.sunGlow, this.sunDisc);

    // 달 (태양 방향 빛으로 위상이 저절로 생김)
    this.moon = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), new THREE.MeshLambertMaterial({ color: '#d9d6cf' }));
    this.sunLight = new THREE.DirectionalLight('#ffffff', 3.2);
    S.add(this.moon, this.sunLight, new THREE.AmbientLight('#ffffff', 0.06));

    // 행성
    this.planetIds = BODIES.filter((b) => b.kind === 'planet').map((b) => b.id);
    this.planetMat = makeStarMaterial({ magLimit: 30, minSize: 2.8 });
    this.planets = makeDynamicPoints(this.planetIds.length, this.planetMat);
    const pc = this.planets.geometry.attributes.color;
    this.planetIds.forEach((id, k) => {
      const c = new THREE.Color(BODY_BY_ID[id].color);
      pc.setXYZ(k, c.r, c.g, c.b);
    });
    S.add(this.planets);

    // 궤적
    this.trails = new TrailBuffer(240000, { opacity: 0.8 });
    S.add(this.trails.object);
    this.trailColors = new Map();

    // 선택한 천체의 좌표 호
    const arcOpt = (color) => ({ color, width: 3.2, depthTest: false });
    this.arcs = {
      az: this.addLine(S, [], arcOpt(C.arcAz)),
      alt: this.addLine(S, [], arcOpt(C.arcAlt)),
      ra: this.addLine(S, [], arcOpt(C.arcRa)),
      dec: this.addLine(S, [], arcOpt(C.arcDec)),
      radius: this.addLine(S, [], { color: 0xffffff, width: 1.5, opacity: 0.7, dashed: true }),
    };
    this.arcLabels = [];
  }

  addLine(parent, positions, opts) {
    const line = fatSegments(positions, opts);
    line.userData.baseWidth = opts.width || 1.5;
    parent.add(line);
    return line;
  }

  // ---------------------------------------------------------------- 조작

  initControls() {
    this.orbit = new OrbitControls(this.camera, this.canvas);
    this.orbit.enableDamping = true;
    this.orbit.enablePan = false;
    this.orbit.minDistance = 140;
    this.orbit.maxDistance = 650;
    this.orbit.enabled = false;
    this.orbit.addEventListener('change', () => (this.needsRender = true));
    this.spherePos = toThree(horVector(140, 28)).multiplyScalar(330);

    const c = this.canvas;
    let down = null;
    c.addEventListener('pointerdown', (e) => {
      const L = this.look[this.mode];
      down = { x: e.clientX, y: e.clientY, moved: false, lon: L?.lon, lat: L?.lat };
    });
    c.addEventListener('pointermove', (e) => {
      if (!down) return;
      const dx = e.clientX - down.x;
      const dy = e.clientY - down.y;
      if (!down.moved && Math.hypot(dx, dy) > 4) {
        down.moved = true;
        if (this.track) this.setTrack(false);
      }
      if (!down.moved || this.mode === 'sphere') return;
      const L = this.look[this.mode];
      const k = L.fov / this.h;
      const cl = Math.max(Math.cos(down.lat * DEG), 0.25);
      const sgn = this.display === 'HOR' ? -1 : 1;
      L.lon = wrap360(down.lon + (sgn * dx * k) / cl);
      L.lat = clamp(down.lat + dy * k, -89.5, 89.5);
      this.needsRender = true;
    });
    const end = (e) => {
      if (down && !down.moved && e.type === 'pointerup') this.pick(e);
      down = null;
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener('wheel', (e) => {
      if (this.mode === 'sphere') return;
      e.preventDefault();
      const L = this.look[this.mode];
      L.fov = clamp(L.fov * Math.exp(e.deltaY * 0.0012), 0.5, 120);
      this.needsRender = true;
    }, { passive: false });
  }

  /** 화면 가운데가 가리키는 방향 (우주 화면의 '관측자 시선'용). 천구 모형이면 null */
  viewDirection() {
    if (this.mode === 'sphere') return null;
    const L = this.look[this.mode];
    return this.display === 'HOR'
      ? { frame: 'HOR', vec: horVector(L.lon, L.lat) }
      : { frame: 'EQD', vec: unitFromLonLat(L.lon, L.lat) };
  }

  setTrack(on) {
    this.track = on;
    this.app.emit('track', on);
    this.needsRender = true;
  }

  zoom(factor) {
    if (this.mode === 'sphere') {
      const d = this.camera.position.length();
      this.camera.position.setLength(clamp(d * factor, this.orbit.minDistance, this.orbit.maxDistance));
    } else {
      const L = this.look[this.mode];
      L.fov = clamp(L.fov * factor, 0.5, 120);
    }
    this.needsRender = true;
  }

  // ---------------------------------------------------------------- 설정

  setMode(mode) {
    if (mode === this.mode) return;
    const snap = this.app.snap;
    const prev = this.mode;
    if (snap && prev !== 'sphere' && mode !== 'sphere') {
      const cur = this.look[prev];
      const from = prev === 'chart' ? 'EQD' : 'HOR';
      const to = mode === 'chart' ? 'EQD' : 'HOR';
      const dir = from === 'HOR' ? horVector(cur.lon, cur.lat) : unitFromLonLat(cur.lon, cur.lat);
      const a = anglesFromThree(toThree(snap.rotateVec(dir, from, to)), to);
      this.look[mode] = { lon: a.lon, lat: clamp(a.lat, -89.5, 89.5), fov: cur.fov };
    }
    if (prev === 'sphere') this.spherePos.copy(this.camera.position);
    this.mode = mode;
    this.orbit.enabled = mode === 'sphere';
    if (mode === 'sphere') {
      this.camera.position.copy(this.spherePos);
      this.camera.up.set(0, 1, 0);
      this.orbit.target.set(0, 0, 0);
      this.orbit.update();
    }
    this.clearTrails();
    this.needsRender = true;
    this.app.emit('skymode', mode);
  }

  /** 천구 모형 카메라 위치: 방위각·고도 방향, 거리 */
  setSphereView(az, alt, dist = 330) {
    this.spherePos = toThree(horVector(az, alt)).multiplyScalar(dist);
    if (this.mode === 'sphere') {
      this.camera.position.copy(this.spherePos);
      this.orbit.update();
    }
    this.needsRender = true;
  }

  /** frame('HOR'|'EQD')의 각도로 보는 방향을 정한다. 지금 보기와 좌표계가 다르면 변환 */
  lookAt(frame, lon, lat, fov) {
    if (this.mode === 'sphere') return;
    const snap = this.app.snap;
    let a = { lon, lat };
    if (frame !== this.display && snap) {
      const dir = frame === 'HOR' ? horVector(lon, lat) : unitFromLonLat(lon, lat);
      a = anglesFromThree(toThree(snap.rotateVec(dir, frame, this.display)), this.display);
    }
    const L = this.look[this.mode];
    L.lon = a.lon;
    L.lat = clamp(a.lat, -89.5, 89.5);
    if (fov) L.fov = fov;
    this.needsRender = true;
  }

  setLayers(patch) {
    Object.assign(this.layers, patch);
    if ('trails' in patch && !patch.trails) this.clearTrails();
    this.needsRender = true;
  }

  setTrail(patch) {
    Object.assign(this.trail, patch);
    this.clearTrails();
  }

  clearTrails() {
    this.trails.clear();
    this.trailT = null;
    this.trailStartMs = null;
    this.needsRender = true;
  }

  setMagLimit(m) {
    this.magLimit = m;
    this.needsRender = true;
  }

  /** 연주시차 모드: { star, k } 또는 null */
  setParallax(p) {
    const magAttr = this.stars.geometry.attributes.mag;
    if (this.parallax?.idx !== undefined && this.parallax.idx >= 0) {
      magAttr.setX(this.parallax.idx, this.catalog.mag[this.parallax.idx]);
      magAttr.needsUpdate = true;
    }
    if (this.bgStars) {
      this.groups.EQJ.remove(this.bgStars);
      this.bgStars.geometry.dispose();
      this.bgStars = null;
    }
    this.parallax = null;
    if (p) {
      const idx = this.catalog.hipIndex.get(p.star.hip) ?? -1;
      if (idx >= 0) {
        magAttr.setX(idx, 99); // 목록의 같은 별은 숨기고 시차를 반영한 별을 그린다
        magAttr.needsUpdate = true;
      }
      this.parallax = { ...p, idx };
      this.bgStars = this.makeBackground(p.star);
      this.groups.EQJ.add(this.bgStars);
      const c = bvToRGB(0.9);
      this.pstarPoint.geometry.attributes.color.setXYZ(0, c[0], c[1], c[2]);
      this.pstarPoint.geometry.attributes.mag.setX(0, Math.min(p.star.mag, 3));
      this.pstarPoint.geometry.attributes.mag.needsUpdate = true;
      this.pstarPoint.geometry.attributes.color.needsUpdate = true;
    }
    this.pstarPoint.visible = !!p;
    this.clearTrails();
  }

  /** 시차 별 주변의 가상의 먼 배경 별 (설명용) */
  makeBackground(star) {
    const rnd = mulberry32(Math.round(star.ra * 1000));
    const u = unitFromLonLat(star.ra, star.dec);
    const e1 = unitFromLonLat(star.ra + 90, 0);
    const e2 = { x: u.y * e1.z - u.z * e1.y, y: u.z * e1.x - u.x * e1.z, z: u.x * e1.y - u.y * e1.x };
    const n = 260;
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    const mag = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const r = 3.0 * DEG * Math.sqrt(rnd());
      const th = rnd() * Math.PI * 2;
      const v = {
        x: u.x + r * (Math.cos(th) * e1.x + Math.sin(th) * e2.x),
        y: u.y + r * (Math.cos(th) * e1.y + Math.sin(th) * e2.y),
        z: u.z + r * (Math.cos(th) * e1.z + Math.sin(th) * e2.z),
      };
      toThree(v, tmpV).setLength(R);
      pos.set([tmpV.x, tmpV.y, tmpV.z], i * 3);
      col.set(bvToRGB(-0.2 + rnd() * 1.6), i * 3);
      mag[i] = 6.4 + 4.2 * Math.pow(rnd(), 0.7);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('mag', new THREE.BufferAttribute(mag, 1));
    const pts = new THREE.Points(geo, this.bgMat);
    pts.frustumCulled = false;
    return pts;
  }

  // ---------------------------------------------------------------- 갱신

  resize() {
    const r = this.el.getBoundingClientRect();
    const w = Math.max(1, Math.floor(r.width));
    const h = Math.max(1, Math.floor(r.height));
    if (w === this.w && h === this.h) return;
    this.w = w;
    this.h = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.labels.resize(w, h, this.renderer.getPixelRatio());
    setLineResolution(this.scene, w, h);
    this.needsRender = true;
  }

  /** 시각·장소가 바뀌었을 때 */
  update(snap) {
    const display = this.display;
    for (const f of FRAMES) {
      const g = this.groups[f];
      g.matrix.copy(snap.matrix(f, display));
      g.matrixWorldNeedsUpdate = true;
    }
    this.updateBodies(snap);
    this.sampleTrails(snap);
    this.needsRender = true;
  }

  /** 천문 벡터(frame) → 화면 기준 three 좌표 */
  toDisplay(snap, v, frame, r, out = new THREE.Vector3()) {
    return toThree(snap.rotateVec(v, frame, this.display), out).setLength(r);
  }

  updateBodies(snap) {
    const display = this.display;
    const posOf = (b, r, out) => (display === 'HOR'
      ? toThree(horVector(b.az, b.alt), out).multiplyScalar(r)
      : toThree(b.eqd, out).multiplyScalar(r));

    for (const b of BODIES) {
      const p = (this.bodyWorld[b.id] ||= new THREE.Vector3());
      posOf(snap.bodies[b.id], R_BODY, p);
    }
    this.sunDisc.position.copy(this.bodyWorld.Sun);
    this.sunGlow.position.copy(this.bodyWorld.Sun);
    this.moon.position.copy(this.bodyWorld.Moon);
    this.sunLight.position.copy(this.bodyWorld.Sun).setLength(100);

    const pp = this.planets.geometry.attributes.position;
    const pm = this.planets.geometry.attributes.mag;
    this.planetIds.forEach((id, k) => {
      const p = this.bodyWorld[id];
      pp.setXYZ(k, p.x, p.y, p.z);
      pm.setX(k, snap.bodies[id].mag);
    });
    pp.needsUpdate = true;
    pm.needsUpdate = true;

    if (this.parallax) {
      const dir = apparentDirectionEqj(this.parallax.star, A.RotateVector(ROT_ECL_EQJ, snap.helio.Earth), this.parallax.k);
      const p = this.toDisplay(snap, dir, 'EQJ', R, tmpV);
      this.pstarPoint.geometry.attributes.position.setXYZ(0, p.x, p.y, p.z);
      this.pstarPoint.geometry.attributes.position.needsUpdate = true;
      this.pstarWorld = p.clone();
      this.pstarEqj = dir;
    }
  }

  /** 지금 화면의 별 밝기 한계(등급) */
  effectiveLimit(snap) {
    const fov = this.mode === 'sphere' ? 70 : this.look[this.mode].fov;
    let limit = this.magLimit + clamp(2.2 * Math.log10(70 / fov), 0, 3.5);
    if (this.mode === 'sphere') limit = Math.min(this.magLimit, 4.6);
    if (this.mode === 'horizon' && this.layers.atmosphere && snap) {
      const f = Math.pow(clamp(-snap.sunAlt / 16, 0, 1), 0.7);
      limit = -3.6 + (limit + 3.6) * f;
    }
    return limit;
  }

  applyVisibility(snap) {
    const L = this.layers;
    const m = this.mode;
    const horizonMode = m === 'horizon';
    const sphere = m === 'sphere';
    const present = this.app.present;

    this.constLines.visible = L.constLines;
    // 낮에는 별자리 선을 흐리게
    const night = horizonMode && L.atmosphere && snap ? clamp(-snap.sunAlt / 10, 0, 1) : 1;
    this.constLines.material.opacity = 0.75 * (0.25 + 0.75 * night);
    this.eqGrid.visible = L.equatorial;
    this.equatorLine.visible = L.equatorial || L.equator;
    this.axisLine.visible = sphere && (L.equatorial || L.poles || L.equator);
    this.eclipticLine.visible = L.ecliptic;
    this.altazGrid.visible = L.altaz;
    this.horizonLine.visible = m !== 'chart' || L.altaz;
    this.meridianLine.visible = L.meridian;
    this.ground.visible = horizonMode && L.ground !== 'none';
    const clear = L.ground === 'clear';
    this.groundMat.transparent = clear;
    this.groundMat.opacity = clear ? 0.35 : 1;
    this.groundMat.depthWrite = !clear;
    this.dome.visible = horizonMode && L.atmosphere;
    this.shell.visible = this.disk.visible = this.figure.visible = sphere;
    this.planets.visible = L.planets;
    this.trails.object.visible = L.trails;

    const limit = this.effectiveLimit(snap);
    const fov = sphere ? 70 : this.look[m].fov;
    const sizeScale = (sphere ? 1.15 : clamp(Math.pow(70 / fov, 0.25), 0.9, 2.0)) * (present ? 1.25 : 1);
    for (const mat of [this.starMat, this.bgMat, this.planetMat, this.pstarMat]) {
      mat.uniforms.sizeScale.value = sizeScale;
      mat.uniforms.pixelRatio.value = this.renderer.getPixelRatio();
    }
    this.starMat.uniforms.magLimit.value = limit;
    // 천구 모형에서는 지평선 아래 별을 흐리게
    for (const mat of [this.starMat, this.planetMat]) mat.uniforms.belowFade.value = sphere ? 0.22 : 1;
    this.bgMat.uniforms.magLimit.value = this.mode === 'chart' ? 11 : limit;
    this.planetMat.uniforms.magLimit.value = Math.max(limit, -3.5) + 1.5;

    this.scene.traverse((o) => {
      if (o.material?.isLineMaterial && o.userData.baseWidth) o.material.linewidth = o.userData.baseWidth * (present ? 1.6 : 1);
    });

    if (snap) {
      // 대기·땅 색
      skyColors(snap.sunAlt, this.dome.material.uniforms.zenith.value, this.dome.material.uniforms.horizonC.value);
      this.dome.material.uniforms.sunDir.value.copy(this.bodyWorld.Sun || tmpV.set(0, -1, 0));
      this.dome.material.uniforms.glow.value = clamp((snap.sunAlt + 12) / 18, 0, 1);
      const day = clamp((snap.sunAlt + 8) / 18, 0, 1);
      this.groundMat.color.set('#070b08').lerp(new THREE.Color('#33442c'), day);
      this.scene.background.set(horizonMode && L.atmosphere ? '#000000' : '#03050b');

      // 해·달 크기: 실제 시직경, 단 너무 작으면 최소 크기
      const pxAngle = (fov / this.h) * DEG; // 1px 의 각
      const sunAng = sphere ? 0.05 : Math.max(0.533 * DEG, 11 * pxAngle);
      const moonAng = sphere ? 0.035 : Math.max(0.518 * DEG, 10 * pxAngle);
      const sunSize = 2 * R_BODY * Math.tan(sunAng / 2);
      this.sunDisc.scale.setScalar(sunSize);
      this.sunGlow.scale.setScalar(sunSize * (horizonMode && L.atmosphere ? 9 : 5));
      this.moon.scale.setScalar(R_BODY * Math.tan(moonAng / 2));
      this.moon.visible = true;
    }
  }

  // ---------------------------------------------------------------- 궤적

  sampleTrails(snap) {
    if (!this.layers.trails) return;
    const t = snap.utcMs;
    if (this.trailT === null) {
      this.recordTrail(t, snap, true);
      this.trailT = t;
      this.trailStartMs = t;
      this.trails.commit();
      return;
    }
    const dt = t - this.trailT;
    if (Math.abs(dt) < 1) return;
    const hor = this.display === 'HOR';
    const interval = hor ? 120e3 : 3 * 3600e3;
    const maxSpan = hor ? 3 * 3600e3 : 20 * 86400e3;
    const clock = this.app.clock;
    const discrete = clock.speed.mode === 'step' || Math.abs(dt) > maxSpan;
    if (!discrete && Math.abs(dt) < interval) return;
    const n = discrete ? 1 : Math.min(Math.ceil(Math.abs(dt) / interval), 24);
    for (let k = 1; k <= n; k++) this.recordTrail(this.trailT + (dt * k) / n, snap, discrete);
    this.trailT = t;
    this.trails.commit();
  }

  recordTrail(ms, snap, discrete) {
    const time = A.MakeTime(new Date(ms));
    const obs = snap.obs;
    const hor = this.display === 'HOR';
    const rEqj = hor ? A.Rotation_EQJ_HOR(time, obs) : A.Rotation_EQJ_EQD(time);
    const rEqdHor = hor ? A.Rotation_EQD_HOR(time, obs) : null;
    const gap = R_TRAIL * 0.07; // 약 4°
    const cat = this.catalog;
    const T = this.trails;
    const col = (key, rgb) => {
      let c = this.trailColors.get(key);
      if (!c) this.trailColors.set(key, (c = new THREE.Color(rgb[0], rgb[1], rgb[2])));
      return c;
    };

    const sel = this.app.selection;
    const starSet = new Set();
    if (this.trail.stars && hor) for (const i of this.trailStars) starSet.add(i);
    if (this.trail.selected && sel?.kind === 'star') starSet.add(sel.index);
    for (const i of starSet) {
      const v = A.RotateVector(rEqj, cat.starVec(i));
      toThree(v, tmpV).multiplyScalar(R_TRAIL);
      T.push(i, tmpV, col(i, bvToRGB(cat.bv[i]).map((x) => Math.min(1, x * 1.05))), { maxGap: gap });
    }

    const bodies = new Set(this.trail.bodies);
    if (this.trail.selected && sel?.kind === 'body') bodies.add(sel.id);
    let k = 0;
    for (const id of bodies) {
      k++;
      const eqd = bodyEqd(id, time, obs);
      const v = rEqdHor ? A.RotateVector(rEqdHor, eqd) : eqd;
      toThree(v, tmpV).setLength(R_TRAIL);
      const key = 100000 + BODIES.findIndex((b) => b.id === id);
      let c = col(key, new THREE.Color(BODY_BY_ID[id].color).toArray());
      if (this.trail.retroColor) {
        const lon = lonLatFromVector(A.RotateVector(A.Rotation_EQD_ECT(time), eqd)).lon;
        const prev = T.extra.get(key);
        if (prev !== undefined) {
          let d = lon - prev;
          if (d > 180) d -= 360;
          if (d < -180) d += 360;
          if (d * Math.sign(ms - (this.trailT ?? ms) || 1) < 0) c = RETRO;
        }
        T.extra.set(key, lon);
      }
      T.push(key, tmpV, c, { maxGap: gap, dot: discrete });
    }

    if (this.parallax) {
      const e = A.HelioVector('Earth', time);
      const dir = apparentDirectionEqj(this.parallax.star, e, this.parallax.k);
      toThree(A.RotateVector(rEqj, dir), tmpV).setLength(R_TRAIL);
      T.push(200000, tmpV, col(200000, [1, 0.78, 0.45]), { maxGap: gap, dot: discrete });
    }
  }

  // ---------------------------------------------------------------- 선택

  /** 선택한 천체의 EQD 단위벡터 */
  selectionEqd(snap) {
    const s = this.app.selection;
    if (!s || !snap) return null;
    if (s.kind === 'star') return snap.rotateVec(this.catalog.starVec(s.index), 'EQJ', 'EQD');
    if (s.kind === 'body') return snap.bodies[s.id].eqd;
    if (s.kind === 'pstar' && this.pstarEqj) return snap.rotateVec(this.pstarEqj, 'EQJ', 'EQD');
    return null;
  }

  pick(e) {
    const rect = this.canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const snap = this.app.snap;
    if (!snap) return;
    this.camera.updateMatrixWorld();
    let best = null;
    let bestD = 16 * (this.app.present ? 1.3 : 1);
    const hideBelow = this.mode === 'horizon' && this.layers.ground === 'solid';
    const consider = (sel, p, bias = 0) => {
      if (hideBelow && p.y < -0.5) return;
      const q = this.labels.project(this.camera, p.x, p.y, p.z);
      if (!q) return;
      const d = Math.hypot(q.x - mx, q.y - my) - bias;
      if (d < bestD) {
        bestD = d;
        best = sel;
      }
    };
    for (const b of BODIES) {
      if (b.kind === 'planet' && !this.layers.planets) continue;
      consider({ kind: 'body', id: b.id }, this.bodyWorld[b.id], 6);
    }
    if (this.parallax && this.pstarWorld) consider({ kind: 'pstar', id: this.parallax.star.id }, this.pstarWorld, 8);
    const limit = this.effectiveLimit(snap);
    const mw = this.groups.EQJ.matrixWorld;
    const cat = this.catalog;
    const p = new THREE.Vector3();
    for (let i = 0; i < cat.count; i++) {
      if (cat.mag[i] > limit) break; // 밝은 순으로 정렬되어 있음
      if (this.parallax && i === this.parallax.idx) continue;
      toThree(cat.starVec(i), p).multiplyScalar(R).applyMatrix4(mw);
      consider({ kind: 'star', index: i }, p, (5 - cat.mag[i]) * 0.5);
    }
    this.app.select(best);
  }

  updateArcs(snap) {
    const mode = this.layers.coordArcs;
    const eqd = this.selectionEqd(snap);
    const a = this.arcs;
    this.arcLabels = [];
    const showAltAz = !!eqd && (mode === 'altaz' || mode === 'both');
    const showRaDec = !!eqd && (mode === 'radec' || mode === 'both');
    a.az.visible = a.alt.visible = showAltAz;
    a.ra.visible = a.dec.visible = showRaDec;
    a.radius.visible = !!eqd && this.mode === 'sphere';
    if (!eqd) return;

    const W = (v, frame, r = R_ARC) => this.toDisplay(snap, v, frame, r, new THREE.Vector3());
    const path = (fn, n, frame) => {
      const out = [];
      let prev = null;
      for (let i = 0; i <= n; i++) {
        const p = W(fn(i / n), frame);
        if (prev) out.push(prev.x, prev.y, prev.z, p.x, p.y, p.z);
        prev = p;
      }
      return out;
    };
    const fmt = (x) => formatDeg(x, 1);

    if (showAltAz) {
      const h = snap.horOf(eqd);
      const nA = Math.max(4, Math.ceil(h.az / 2));
      setFatPositions(a.az, path((t) => horVector(h.az * t, 0), nA, 'HOR'));
      setFatPositions(a.alt, path((t) => horVector(h.az, h.alt * t), Math.max(4, Math.ceil(Math.abs(h.alt) / 2)), 'HOR'));
      this.arcLabels.push(
        { pos: W(horVector(h.az / 2, h.alt >= 0 ? -3 : 3), 'HOR'), text: `방위각 ${fmt(h.az)}`, color: '#ffb066' },
        { pos: W(horVector(h.az, h.alt / 2), 'HOR'), text: `고도 ${fmt(h.alt)}`, color: '#ff8787' },
      );
    }
    if (showRaDec) {
      const ll = lonLatFromVector(eqd);
      const nR = Math.max(4, Math.ceil(ll.lon / 2));
      setFatPositions(a.ra, path((t) => unitFromLonLat(ll.lon * t, 0), nR, 'EQD'));
      setFatPositions(a.dec, path((t) => unitFromLonLat(ll.lon, ll.lat * t), Math.max(4, Math.ceil(Math.abs(ll.lat) / 2)), 'EQD'));
      this.arcLabels.push(
        { pos: W(unitFromLonLat(ll.lon / 2, ll.lat >= 0 ? -3 : 3), 'EQD'), text: `적경 ${formatHours(ll.lon / 15)}`, color: '#7fe3f0' },
        { pos: W(unitFromLonLat(ll.lon, ll.lat / 2), 'EQD'), text: `적위 ${fmt(ll.lat)}`, color: '#b8ec6a' },
        { pos: W(unitFromLonLat(0, 0), 'EQD'), text: '춘분점', color: '#7fe3f0', marker: 'dot' },
      );
    }
    if (a.radius.visible) {
      const p = W(eqd, 'EQD', R);
      setFatPositions(a.radius, [0, 0, 0, p.x, p.y, p.z]);
    }
  }

  // ---------------------------------------------------------------- 그리기

  applyCamera(snap) {
    if (this.mode === 'sphere') {
      this.camera.fov = 45;
      this.camera.near = 1;
      this.camera.far = 5000;
      this.camera.updateProjectionMatrix();
      this.orbit.update();
      return;
    }
    const L = this.look[this.mode];
    if (this.track && snap) {
      const eqd = this.selectionEqd(snap);
      if (eqd) {
        const a = anglesFromThree(toThree(snap.rotateVec(eqd, 'EQD', this.display)), this.display);
        L.lon = a.lon;
        L.lat = clamp(a.lat, -89.5, 89.5);
      }
    }
    const dir = threeFromAngles(L.lon, L.lat, this.display);
    this.camera.position.set(0, 0, 0);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(dir);
    this.camera.fov = L.fov;
    this.camera.near = 0.1;
    this.camera.far = 1000;
    this.camera.updateProjectionMatrix();
  }

  render() {
    const snap = this.app.snap;
    if (this.mode === 'sphere' && this.orbit.enableDamping) this.orbit.update();
    if (!this.needsRender) return;
    this.needsRender = false;
    this.applyCamera(snap);
    this.applyVisibility(snap);
    if (snap) this.updateArcs(snap);
    this.renderer.render(this.scene, this.camera);
    this.drawLabels(snap);
    this.updateNote();
  }

  drawLabels(snap) {
    const Lb = this.labels;
    Lb.clear();
    Lb.scale = this.app.present ? 1.4 : 1;
    if (!snap) return Lb.flush(this.camera);
    const L = this.layers;
    const sphere = this.mode === 'sphere';
    const horizonMode = this.mode === 'horizon';
    const hideBelow = horizonMode && L.ground === 'solid';
    const fov = sphere ? 70 : this.look[this.mode].fov;
    const g = this.groups;
    const W = (v, frame, r = R_GRID) => toThree(v, new THREE.Vector3()).multiplyScalar(r).applyMatrix4(g[frame].matrixWorld);
    const add = (pos, text, opts) => {
      if ((hideBelow || (sphere && !opts.keepBelow)) && pos.y < -0.8 && !opts.always) return;
      Lb.add(pos, text, opts);
    };
    const cat = this.catalog;

    // 방위
    if (L.cardinal && this.mode !== 'chart') {
      const names = [[0, '북'], [45, '북동'], [90, '동'], [135, '남동'], [180, '남'], [225, '남서'], [270, '서'], [315, '북서']];
      for (const [az, name] of names) {
        const main = az % 90 === 0;
        add(W(horVector(az, sphere ? 0 : 1.2), 'HOR', sphere ? R * 1.1 : R_GRID), name, {
          color: main ? '#ffd479' : '#c8b27a', size: main ? 17 : 12, weight: 700, align: 'center',
          priority: main ? 95 : 60, always: true, dy: sphere ? 0 : -4,
        });
      }
    }
    if (L.altaz || sphere) add(W(horVector(0, 90), 'HOR'), '천정', { color: '#93d893', size: 13, marker: 'cross', markerSize: 7, priority: 70 });
    if (sphere) {
      Lb.add(new THREE.Vector3(0, 16, 0), '관측자', { color: '#ffcf70', size: 13, align: 'center', priority: 92, force: true });
      add(W(horVector(205, 0), 'HOR', R * 1.02), '지평선', { color: '#93d893', size: 13, priority: 75 });
    }
    if (L.altaz) {
      const az = horizonMode ? this.look.horizon.lon : 180;
      for (const alt of [15, 30, 45, 60, 75]) add(W(horVector(az, alt), 'HOR'), `${alt}°`, { color: '#7fcf95', size: 11, priority: 40, dx: 4 });
      for (let a = 30; a < 360; a += 30) {
        if (a % 90) add(W(horVector(a, 2.5), 'HOR'), `${a}°`, { color: '#7fcf95', size: 10, align: 'center', priority: 35 });
      }
    }
    if (L.meridian) add(W(horVector(180, 62), 'HOR'), '자오선', { color: '#d6a8f0', size: 12, priority: 45 });
    if (L.equatorial || L.poles || (sphere && L.equator)) {
      add(W({ x: 0, y: 0, z: 1 }, 'EQD'), '천구 북극', { color: '#a8c8ff', size: 13, marker: 'cross', markerSize: 7, priority: 80 });
      add(W({ x: 0, y: 0, z: -1 }, 'EQD'), '천구 남극', { color: '#a8c8ff', size: 13, marker: 'cross', markerSize: 7, priority: 80 });
    }
    if (L.equatorial) {
      const step = fov < 40 ? 1 : 2;
      for (let h = 0; h < 24; h += step) add(W(unitFromLonLat(h * 15, 0), 'EQD'), `${h}h`, { color: '#7fb2ff', size: 11, priority: 38, dx: 3, dy: -3 });
      const ra = snap.lst * 15;
      for (const d of [-60, -30, 30, 60]) add(W(unitFromLonLat(ra, d), 'EQD'), `${d > 0 ? '+' : '−'}${Math.abs(d)}°`, { color: '#7fb2ff', size: 11, priority: 37, dx: 3 });
    }
    if (L.equatorial || L.equator) add(W(unitFromLonLat(snap.lst * 15 - 25, 0), 'EQD'), '천구 적도', { color: '#7fc0ff', size: 13, priority: 50, dy: -6 });
    if (L.ecliptic) {
      const pts = [[0, '춘분점'], [90, '하지점'], [180, '추분점'], [270, '동지점']];
      for (const [lon, name] of pts) add(W(unitFromLonLat(lon, 0), 'ECT'), name, { color: '#f5c96a', size: 12, marker: 'dot', markerSize: 3.5, priority: 55 });
      const sunLon = snap.bodies.Sun.elon;
      add(W(unitFromLonLat(sunLon + 40, 0), 'ECT'), '황도', { color: '#f5c96a', size: 13, priority: 50, dy: -6 });
    }

    // 별자리 이름
    if (L.constNames) {
      const maxRank = fov > 90 ? 1 : fov > 45 ? 2 : 3;
      for (const c of cat.constellations) {
        if (c.rank > maxRank) continue;
        add(W(c.vec, 'EQJ'), c.ko, { color: '#7d9fd6', size: c.rank === 1 ? 13 : 12, align: 'center', priority: 25 - c.rank });
      }
    }
    // 별 이름
    if (L.starNames) {
      const limit = this.effectiveLimit(snap);
      const nameLimit = Math.min(limit, sphere ? 1.6 : 1.6 + clamp(1.6 * Math.log2(70 / fov), 0, 3));
      for (const i of this.namedStars) {
        if (cat.mag[i] > nameLimit) break;
        if (this.parallax && i === this.parallax.idx) continue;
        add(W(cat.starVec(i), 'EQJ', R), cat.starName(i), { color: '#d3dbea', size: 12, priority: 50 - cat.mag[i] });
      }
    }
    // 해, 달, 행성
    for (const b of BODIES) {
      if (b.kind === 'planet' && !L.planets) continue;
      const p = this.bodyWorld[b.id];
      if (!p) continue;
      add(p, b.ko, { color: b.color, size: 14, weight: 700, priority: 90, dx: b.kind === 'planet' ? 9 : 14 });
    }
    // 연주시차 별
    if (this.parallax && this.pstarWorld) {
      add(this.pstarWorld, this.parallax.star.ko, { color: '#ffc773', size: 14, weight: 700, priority: 96, dx: 10, always: true });
    }
    // 좌표 호 이름
    for (const al of this.arcLabels) add(al.pos, al.text, { color: al.color, size: 13, weight: 700, priority: 97, force: true, marker: al.marker, markerSize: 4, always: true });

    // 선택 표시
    const eqd = this.selectionEqd(snap);
    if (eqd) {
      const p = this.toDisplay(snap, eqd, 'EQD', R_BODY - 1);
      Lb.add(p, '', { marker: 'ring', markerSize: 13, markerColor: '#ffe08a', markerWidth: 2, priority: 100, force: true });
    }
    Lb.flush(this.camera);
  }

  updateNote() {
    if (!this.note) return;
    let base = '';
    if (this.mode === 'horizon') {
      const L = this.look.horizon;
      base = `${compassName(L.lon)}쪽 하늘 · 방위 ${L.lon.toFixed(0)}° · 고도 ${L.lat.toFixed(0)}° · 시야 ${L.fov.toFixed(L.fov < 10 ? 1 : 0)}°`;
    } else if (this.mode === 'chart') {
      const L = this.look.chart;
      base = `별 배경 고정 · 중심 적경 ${formatHours(L.lon / 15)} 적위 ${formatDeg(L.lat, 0)} · 시야 ${L.fov.toFixed(L.fov < 10 ? 1 : 0)}°`;
    } else {
      base = '천구 모형 · 드래그해서 돌려 보세요';
    }
    const html = `<span>${base}</span>${this.extraNote ? `<span class="note-extra">${this.extraNote}</span>` : ''}`;
    if (html !== this._noteHtml) {
      this.note.innerHTML = html;
      this._noteHtml = html;
    }
  }
}
