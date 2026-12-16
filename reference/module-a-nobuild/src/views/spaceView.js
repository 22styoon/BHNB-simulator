// 지구 밖에서 본 모습.
// 장면 기준은 J2000 황도좌표(ECL, 태양 중심): three +Y = 황도 북극, 1 AU = 10.
// 기준계:  helio 태양 중심 / geo 지구 중심 (천동설처럼 지구를 가운데 고정)
// 카메라:  orbit 궤도 전체 / earth 지구 가까이

import * as THREE from 'three';
import * as A from 'astronomy-engine';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { toThree, unitFromLonLat, lonLatFromVector } from '../core/frames.js';
import { BODY_BY_ID, PLANET_IDS, EARTH, M_EQJ_ECL } from '../core/ephemeris.js';
import {
  makeStarMaterial, makeStarPoints, fatSegments, setFatPositions, setLineResolution,
  latCircle, radialTexture,
} from './common.js';
import { LabelLayer } from './labels.js';
import { TrailBuffer } from './trails.js';

const AU = 10;
const EARTH_R = 0.55;
const SUN_R = 1.3;
const MOON_DIST = 1.7;
const MOON_R = 0.15;
const BG_R = 3000;
const PSTAR_DIST = 60;
const PLANET_R = { Mercury: 0.22, Venus: 0.34, Mars: 0.28, Jupiter: 1.0, Saturn: 0.85 };
const ROT_EQJ_ECL = A.Rotation_EQJ_ECL();

export class SpaceView {
  constructor(el, app) {
    this.app = app;
    this.el = el;
    this.catalog = app.catalog;
    this.canvas = el.querySelector('canvas.gl');
    this.note = el.querySelector('.view-note');
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#02040a');
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.01, 20000);
    this.labels = new LabelLayer(el.querySelector('canvas.overlay'));
    this.w = 1;
    this.h = 1;

    this.frame = 'helio';
    this.camMode = 'orbit';
    this.layers = {
      orbits: true, trails: false, moon: true, axis: true, equator: false, observer: true,
      sightSun: false, sightAntiSun: false, sightSel: true, sightView: true, zodiac: true,
      bgStars: true, planets: true,
    };
    this.extraNote = '';
    this.needsRender = true;
    this.focus = new THREE.Vector3();
    this.earthWorld = new THREE.Vector3();
    this.trailT = null;
    this.orbitsBuilt = false;

    this.build();
    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.minDistance = 1.2;
    this.controls.maxDistance = 400;
    this.controls.addEventListener('change', () => (this.needsRender = true));
    this.camera.position.set(0, 26, 34);
    new ResizeObserver(() => this.resize()).observe(el);
    this.resize();
  }

  // ---------------------------------------------------------------- 장면 구성

  build() {
    const S = this.scene;
    const cat = this.catalog;

    // 배경 천구 (카메라를 따라다녀 무한히 먼 것처럼 보임)
    this.bg = new THREE.Group();
    this.bgEqj = new THREE.Group();
    this.bgEqj.matrixAutoUpdate = false;
    this.bgEqj.matrix.copy(M_EQJ_ECL);
    this.bg.add(this.bgEqj);
    this.bgMat = makeStarMaterial({ magLimit: 5.2, minSize: 1.2 });
    this.bgStars = makeStarPoints(cat, BG_R, this.bgMat);
    this.bgEqj.add(this.bgStars);
    const zod = new Set(cat.constellations.filter((c) => c.zodiac).map((c) => c.id));
    const lp = [];
    const t = new THREE.Vector3();
    cat.lineVecs.forEach((v, k) => {
      if (!zod.has(cat.lineOwner[k >> 1])) return;
      toThree(v, t).multiplyScalar(BG_R * 0.995);
      lp.push(t.x, t.y, t.z);
    });
    this.zodiacLines = this.addLine(this.bgEqj, lp, { color: 0x4a6aa0, width: 1.2, opacity: 0.6 });
    this.bgEcliptic = this.addLine(this.bg, latCircle(BG_R * 0.99, 0, 240), { color: 0xf0b84a, width: 1.6, opacity: 0.55 });
    this.zodiac = cat.constellations.filter((c) => c.zodiac).map((c) => {
      const ecl = A.RotateVector(ROT_EQJ_ECL, new A.Vector(c.vec.x, c.vec.y, c.vec.z, A.MakeTime(new Date())));
      const lon = lonLatFromVector(ecl).lon;
      return { name: c.ko, pos: toThree(unitFromLonLat(lon, 0)).multiplyScalar(BG_R * 0.98) };
    });
    S.add(this.bg);

    // 태양계 (기준계에 따라 통째로 옮긴다)
    this.sys = new THREE.Group();
    S.add(this.sys);
    this.sun = new THREE.Mesh(new THREE.SphereGeometry(SUN_R, 48, 24), new THREE.MeshBasicMaterial({ color: '#ffd35c' }));
    this.sunGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: radialTexture([[0, 'rgba(255,230,150,0.9)'], [0.25, 'rgba(255,200,90,0.35)'], [1, 'rgba(255,180,60,0)']]),
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    this.sunGlow.scale.setScalar(SUN_R * 7);
    const light = new THREE.PointLight('#ffffff', 3.2, 0, 0);
    this.sys.add(this.sun, this.sunGlow, light);
    S.add(new THREE.AmbientLight('#8aa0c8', 0.16));

    this.orbitLines = {};
    this.planetMeshes = {};
    for (const id of PLANET_IDS) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(PLANET_R[id], 32, 16),
        new THREE.MeshLambertMaterial({ color: BODY_BY_ID[id].color }));
      this.planetMeshes[id] = m;
      this.sys.add(m);
    }
    const ring = new THREE.Mesh(new THREE.RingGeometry(1.15, 1.9, 64), new THREE.MeshLambertMaterial({
      color: '#d8c890', side: THREE.DoubleSide, transparent: true, opacity: 0.8,
    }));
    ring.rotation.x = -Math.PI / 2 + 0.47;
    this.planetMeshes.Saturn.add(ring);

    // 지구: 자전하는 몸체(지구 고정 좌표)와 기울어진 축(EQD)
    const tex = new THREE.TextureLoader().load('assets/textures/earth_atmos_2048.jpg', () => (this.needsRender = true));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    this.earth = new THREE.Mesh(new THREE.SphereGeometry(EARTH_R, 96, 48), new THREE.MeshLambertMaterial({ map: tex }));
    this.earth.matrixAutoUpdate = false;
    this.sys.add(this.earth);

    this.tilt = new THREE.Group();
    this.tilt.matrixAutoUpdate = false;
    this.sys.add(this.tilt);
    this.axis = this.addLine(this.tilt, [0, -EARTH_R * 1.7, 0, 0, EARTH_R * 2.1, 0], { color: 0xa8c8ff, width: 2.2 });
    this.equatorRing = this.addLine(this.tilt, latCircle(EARTH_R * 1.9, 0, 160), { color: 0x5aa9ff, width: 1.8, opacity: 0.85 });
    this.equatorDisc = new THREE.Mesh(new THREE.RingGeometry(EARTH_R * 1.02, EARTH_R * 1.9, 96), new THREE.MeshBasicMaterial({
      color: '#5aa9ff', transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false,
    }));
    this.equatorDisc.rotation.x = -Math.PI / 2;
    this.tilt.add(this.equatorDisc);

    // 관측자 표식 (지구와 함께 돈다)
    this.pin = new THREE.Group();
    const pinMat = new THREE.MeshBasicMaterial({ color: '#ffcf70' });
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.02, 16, 8), pinMat);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.2, 8), pinMat);
    stem.position.y = 0.1;
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.05, 12), pinMat);
    tip.position.y = 0.22;
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.13, 48), new THREE.MeshBasicMaterial({
      color: '#7ccf7c', transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false,
    }));
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.004;
    this.pin.add(dot, stem, tip, disc);
    this.earth.add(this.pin);

    this.moon = new THREE.Mesh(new THREE.SphereGeometry(MOON_R, 32, 16), new THREE.MeshLambertMaterial({ color: '#cfcfcf' }));
    this.sys.add(this.moon);

    // 시선
    this.sights = {
      sun: this.addLine(S, [], { color: 0xffd35c, width: 2, opacity: 0.8 }),
      antiSun: this.addLine(S, [], { color: 0x7fb2ff, width: 2, opacity: 0.8, dashed: true }),
      sel: this.addLine(S, [], { color: 0xffe08a, width: 2, opacity: 0.85 }),
      view: this.addLine(S, [], { color: 0x9df59d, width: 3 }),
      pNow: this.addLine(S, [], { color: 0xffc773, width: 2 }),
      pPast: this.addLine(S, [], { color: 0xffc773, width: 1.6, opacity: 0.55, dashed: true }),
    };
    this.pstar = new THREE.Sprite(new THREE.SpriteMaterial({
      map: radialTexture([[0, '#fff6e0'], [0.3, 'rgba(255,200,120,0.8)'], [1, 'rgba(255,180,80,0)']]),
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    this.pstar.scale.setScalar(2.4);
    this.pastEarth = new THREE.Mesh(new THREE.SphereGeometry(EARTH_R * 0.8, 24, 12), new THREE.MeshBasicMaterial({
      color: '#6fa8ff', transparent: true, opacity: 0.35,
    }));
    S.add(this.pstar, this.pastEarth);

    this.trails = new TrailBuffer(60000, { opacity: 0.85, dotSize: 3 });
    S.add(this.trails.object);
    this.trailColors = {};
  }

  addLine(parent, positions, opts) {
    const line = fatSegments(positions, opts);
    line.userData.baseWidth = opts.width || 1.5;
    parent.add(line);
    return line;
  }

  /** 행성 궤도선: 현재 시각을 가운데 둔 한 공전 주기 */
  buildOrbits(snap) {
    for (const id of [...PLANET_IDS, 'Earth']) {
      const P = (id === 'Earth' ? EARTH : BODY_BY_ID[id]).period;
      const n = 360;
      const pts = [];
      const v = new THREE.Vector3();
      for (let k = 0; k <= n; k++) {
        const ms = snap.utcMs + (k / n - 0.5) * P * 86400e3;
        const e = A.RotateVector(ROT_EQJ_ECL, A.HelioVector(id, new Date(ms)));
        toThree(e, v).multiplyScalar(AU);
        pts.push(v.clone());
      }
      const pos = [];
      for (let k = 0; k < n; k++) pos.push(pts[k].x, pts[k].y, pts[k].z, pts[k + 1].x, pts[k + 1].y, pts[k + 1].z);
      const color = id === 'Earth' ? 0x5c8fe0 : new THREE.Color(BODY_BY_ID[id].color).multiplyScalar(0.7);
      this.orbitLines[id] = this.addLine(this.sys, pos, { color, width: id === 'Earth' ? 1.8 : 1.3, opacity: 0.75 });
    }
    setLineResolution(this.scene, this.w, this.h);
    this.orbitsBuilt = true;
  }

  // ---------------------------------------------------------------- 설정

  setFrame(frame) {
    if (frame === this.frame) return;
    this.frame = frame;
    this.clearTrails();
    this.needsRender = true;
    this.app.emit('spaceframe', frame);
  }

  setCamMode(mode, { reset = true, offset = null } = {}) {
    this.camMode = mode;
    this._camOffset = offset ? new THREE.Vector3(...offset) : null;
    if (reset) this._resetCam = true;
    this.needsRender = true;
    this.app.emit('spacecam', mode);
  }

  setLayers(patch) {
    Object.assign(this.layers, patch);
    if ('trails' in patch && !patch.trails) this.clearTrails();
    this.needsRender = true;
  }

  clearTrails() {
    this.trails.clear();
    this.trailT = null;
    this.needsRender = true;
  }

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

  // ---------------------------------------------------------------- 갱신

  update(snap) {
    if (!this.orbitsBuilt) this.buildOrbits(snap);
    const earth = toThree(snap.helio.Earth).multiplyScalar(AU);
    this.earthHelio = earth;
    this.sys.position.set(0, 0, 0);
    if (this.frame === 'geo') this.sys.position.copy(earth).negate();
    this.sys.updateMatrixWorld();

    this.earth.matrix.copy(snap.matrix('EF', 'ECL')).setPosition(earth);
    this.earth.matrixWorldNeedsUpdate = true;
    this.tilt.matrix.copy(snap.matrix('EQD', 'ECL')).setPosition(earth);
    this.tilt.matrixWorldNeedsUpdate = true;
    for (const id of PLANET_IDS) this.planetMeshes[id].position.copy(toThree(snap.helio[id]).multiplyScalar(AU));
    const md = toThree(snap.moonGeo).normalize().multiplyScalar(MOON_DIST);
    this.moon.position.copy(earth).add(md);

    // 관측자 위치 (지구 고정 좌표)
    const n = toThree(unitFromLonLat(snap.place.lon, snap.place.lat)).normalize();
    this.pin.position.copy(n).multiplyScalar(EARTH_R);
    this.pin.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n);

    this.sys.updateMatrixWorld(true);
    this.earthWorld.setFromMatrixPosition(this.earth.matrixWorld);
    this.sunWorld = this.sys.position.clone();
    this.pinWorld = new THREE.Vector3().setFromMatrixPosition(this.pin.matrixWorld);
    this.zenithWorld = this.pinWorld.clone().sub(this.earthWorld).normalize();

    this.followFocus();
    this.updateSights(snap);
    this.sampleTrails(snap);
    this.needsRender = true;
  }

  followFocus() {
    const target = this.camMode === 'earth' ? this.earthWorld.clone() : new THREE.Vector3();
    if (this._resetCam) {
      this._resetCam = false;
      if (this.camMode === 'earth') {
        const toSun = this.sunWorld.clone().sub(this.earthWorld).normalize();
        // 관측자 머리 위에서 조금 비켜, 지평면이 비스듬히 보이도록
        const off = toSun.multiplyScalar(0.35).add(this.zenithWorld.clone().multiplyScalar(1.0)).add(new THREE.Vector3(0, 0.9, 0));
        this.camera.position.copy(target).add(off.normalize().multiplyScalar(3.4));
      } else {
        this.camera.position.copy(target).add(this._camOffset || new THREE.Vector3(0, 24, 30));
      }
      this.controls.target.copy(target);
      this.focus.copy(target);
      this.controls.update();
      return;
    }
    const delta = target.clone().sub(this.focus);
    if (delta.lengthSq() > 0) {
      this.camera.position.add(delta);
      this.controls.target.copy(target);
      this.focus.copy(target);
    }
  }

  updateSights(snap) {
    const L = this.layers;
    const s = this.sights;
    const E = this.earthWorld;
    const far = BG_R * 0.9;
    const line = (obj, on, a, b) => {
      obj.visible = !!on;
      obj.userData.seg = on ? [a.clone(), b.clone()] : null;
      obj.userData.drawn = null;
    };
    const toSun = this.sunWorld.clone().sub(E).normalize();
    line(s.sun, L.sightSun, E, E.clone().addScaledVector(toSun, far));
    line(s.antiSun, L.sightAntiSun, E, E.clone().addScaledVector(toSun, -far));

    // 선택한 천체 방향
    const eqd = this.app.sky?.selectionEqd(snap);
    let selDir = null;
    if (eqd) selDir = toThree(snap.rotateVec(eqd, 'EQD', 'ECL')).normalize();
    const from = this.camMode === 'earth' ? this.pinWorld : E;
    line(s.sel, L.sightSel && selDir, from, selDir ? from.clone().addScaledVector(selDir, far) : from);

    // 관측자가 보고 있는 방향
    const look = this.app.sky?.viewDirection();
    let viewDir = null;
    if (look) viewDir = toThree(snap.rotateVec(look.vec, look.frame, 'ECL')).normalize();
    line(s.view, L.sightView && L.observer && viewDir, this.pinWorld, viewDir ? this.pinWorld.clone().addScaledVector(viewDir, 0.8) : this.pinWorld);

    // 연주시차
    const P = this.app.parallax;
    s.pNow.visible = s.pPast.visible = this.pstar.visible = this.pastEarth.visible = !!P;
    if (P) {
      const dir = toThree(A.RotateVector(ROT_EQJ_ECL, unitVec(P.star))).normalize();
      const starPos = this.sunWorld.clone().addScaledVector(dir, PSTAR_DIST);
      this.pstar.position.copy(starPos);
      const past = A.RotateVector(ROT_EQJ_ECL, A.HelioVector('Earth', new Date(snap.utcMs - 182.625 * 86400e3)));
      const pastPos = toThree(past).multiplyScalar(AU).add(this.sys.position);
      this.pastEarth.position.copy(pastPos);
      this.pastWorld = pastPos;
      line(s.pNow, true, E, starPos);
      line(s.pPast, true, pastPos, starPos);
    }
  }

  sampleTrails(snap) {
    if (!this.layers.trails) return;
    const t = snap.utcMs;
    const day = 86400e3;
    if (this.trailT === null) {
      this.recordTrail(t, snap);
      this.trailT = t;
      this.trails.commit();
      return;
    }
    const dt = t - this.trailT;
    if (Math.abs(dt) < day) return;
    const n = Math.min(Math.ceil(Math.abs(dt) / day), 40);
    for (let k = 1; k <= n; k++) this.recordTrail(this.trailT + (dt * k) / n, snap);
    this.trailT = t;
    this.trails.commit();
  }

  recordTrail(ms, snap) {
    const date = new Date(ms);
    const geo = this.frame === 'geo';
    const e = A.RotateVector(ROT_EQJ_ECL, A.HelioVector('Earth', date));
    const earth = toThree(e).multiplyScalar(AU);
    const off = geo ? earth.clone().negate() : new THREE.Vector3();
    const p = new THREE.Vector3();
    const gap = 25;
    const col = (id) => (this.trailColors[id] ||= new THREE.Color(id === 'Earth' ? EARTH.color : BODY_BY_ID[id].color));
    const ids = this.layers.planets ? [...PLANET_IDS] : [];
    if (!geo) ids.push('Earth');
    for (const id of ids) {
      const v = id === 'Earth' ? e : A.RotateVector(ROT_EQJ_ECL, A.HelioVector(id, date));
      toThree(v, p).multiplyScalar(AU).add(off);
      this.trails.push(id, p, col(id), { maxGap: gap });
    }
    if (geo) this.trails.push('Sun', off, col('Sun'), { maxGap: gap });
  }

  // ---------------------------------------------------------------- 그리기

  applyVisibility() {
    const L = this.layers;
    const present = this.app.present;
    for (const id in this.orbitLines) this.orbitLines[id].visible = L.orbits && this.frame === 'helio' && (id === 'Earth' || L.planets);
    for (const id of PLANET_IDS) this.planetMeshes[id].visible = L.planets;
    this.moon.visible = L.moon;
    this.axis.visible = L.axis;
    this.equatorRing.visible = this.equatorDisc.visible = L.equator;
    this.pin.visible = L.observer;
    this.trails.object.visible = L.trails;
    this.bgStars.visible = L.bgStars;
    this.zodiacLines.visible = this.bgEcliptic.visible = L.zodiac;
    this.bgMat.uniforms.sizeScale.value = present ? 1.2 : 1;
    this.bgMat.uniforms.pixelRatio.value = this.renderer.getPixelRatio();
    this.scene.traverse((o) => {
      if (o.material?.isLineMaterial && o.userData.baseWidth) o.material.linewidth = o.userData.baseWidth * (present ? 1.6 : 1);
    });
  }

  /**
   * 시선은 배경 천구까지 길게 뻗으므로 끝점이 카메라 뒤나 화면 밖 아주 먼 곳에
   * 놓이기 쉽다. 그런 선분은 굵은 선 셰이더가 제대로 그리지 못하므로, 그릴 때마다
   * 현재 카메라 시야(조금 넓힌 절두체) 안으로 잘라 준다 (Liang–Barsky).
   */
  clipSights() {
    const cam = this.camera;
    cam.updateMatrixWorld();
    const M = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const ca = new THREE.Vector4();
    const cb = new THREE.Vector4();
    const K = 1.3; // 화면보다 조금 넓게
    const wMin = cam.near * 4;
    const planes = [
      (c) => c.w - wMin,
      (c) => K * c.w - c.x, (c) => K * c.w + c.x,
      (c) => K * c.w - c.y, (c) => K * c.w + c.y,
    ];
    for (const obj of Object.values(this.sights)) {
      const seg = obj.userData.seg;
      if (!obj.visible || !seg) continue;
      const [a, b] = seg;
      ca.set(a.x, a.y, a.z, 1).applyMatrix4(M);
      cb.set(b.x, b.y, b.z, 1).applyMatrix4(M);
      let t0 = 0;
      let t1 = 1;
      for (const f of planes) {
        const fa = f(ca);
        const fb = f(cb);
        if (fa < 0 && fb < 0) { t0 = 1; t1 = 0; break; }
        if (fa < 0) t0 = Math.max(t0, fa / (fa - fb));
        else if (fb < 0) t1 = Math.min(t1, fa / (fa - fb));
      }
      let pos = [];
      if (t1 > t0) {
        const p0 = a.clone().lerp(b, t0);
        const p1 = a.clone().lerp(b, t1);
        pos = [p0.x, p0.y, p0.z, p1.x, p1.y, p1.z];
      }
      const key = pos.map((v) => v.toFixed(3)).join(',');
      if (key === obj.userData.drawn) continue;
      obj.userData.drawn = key;
      setFatPositions(obj, pos);
    }
  }

  render() {
    this.controls.update();
    if (!this.needsRender) return;
    this.needsRender = false;
    this.bg.position.copy(this.camera.position);
    this.applyVisibility();
    this.clipSights();
    this.renderer.render(this.scene, this.camera);
    this.drawLabels();
    this.updateNote();
  }

  drawLabels() {
    const Lb = this.labels;
    Lb.clear();
    Lb.scale = this.app.present ? 1.4 : 1;
    const L = this.layers;
    const snap = this.app.snap;
    if (!snap) return Lb.flush(this.camera);
    const near = this.camMode === 'earth';

    Lb.add(this.sunWorld, '태양', { color: '#ffd35c', size: 15, weight: 700, priority: 95, dx: 14 });
    Lb.add(this.earthWorld, '지구', { color: '#8fbaff', size: 15, weight: 700, priority: 96, dx: near ? 40 : 10, dy: near ? -40 : 0 });
    if (L.planets) {
      for (const id of PLANET_IDS) {
        const b = BODY_BY_ID[id];
        Lb.add(this.planetMeshes[id].getWorldPosition(new THREE.Vector3()), b.ko, { color: b.color, size: 13, weight: 600, priority: 80, dx: 10 });
      }
    }
    if (L.moon && near) Lb.add(this.moon.getWorldPosition(new THREE.Vector3()), '달', { color: '#dddddd', size: 12, priority: 70, dx: 8 });
    if (L.observer && near) Lb.add(this.pinWorld, '관측자', { color: '#ffcf70', size: 13, weight: 700, priority: 98, dx: 10, dy: 12 });
    if (L.axis && near) {
      const tip = new THREE.Vector3(0, EARTH_R * 2.1, 0).applyMatrix4(this.tilt.matrixWorld);
      Lb.add(tip, '자전축 → 천구 북극', { color: '#a8c8ff', size: 12, priority: 85, dx: 6 });
    }
    if (L.equator && near) {
      const p = new THREE.Vector3(EARTH_R * 1.9, 0, 0).applyMatrix4(this.tilt.matrixWorld);
      Lb.add(p, '적도면 → 천구 적도', { color: '#7fc0ff', size: 12, priority: 84, dx: 6 });
    }
    if (L.zodiac) {
      this.bg.updateMatrixWorld();
      for (const z of this.zodiac) Lb.add(z.pos.clone().applyMatrix4(this.bg.matrixWorld), z.name, { color: '#9db8e6', size: 13, align: 'center', priority: 60 });
    }
    if (this.app.parallax) {
      Lb.add(this.pstar.position, `${this.app.parallax.star.ko} (거리·각 과장)`, { color: '#ffc773', size: 13, weight: 700, priority: 97, dx: 12 });
      if (this.pastWorld) Lb.add(this.pastWorld, '6개월 전 지구', { color: '#8fbaff', size: 12, priority: 90, dx: 10 });
    }
    Lb.flush(this.camera);
  }

  updateNote() {
    if (!this.note) return;
    const frame = this.frame === 'helio' ? '태양 중심' : '지구 중심 (천동설 시점)';
    const base = `${frame} · 천체 크기와 달 거리는 과장되어 있습니다`;
    const html = `<span>${base}</span>${this.extraNote ? `<span class="note-extra">${this.extraNote}</span>` : ''}`;
    if (html !== this._noteHtml) {
      this.note.innerHTML = html;
      this._noteHtml = html;
    }
  }
}

function unitVec(star) {
  const u = unitFromLonLat(star.ra, star.dec);
  return new A.Vector(u.x, u.y, u.z, A.MakeTime(new Date()));
}

export { AU };
