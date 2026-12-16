// 움직이기: 극축 맞추기, 두 축으로 겨누기, 균형 맞추기, 초점 맞추기
import * as THREE from 'three';
import type { App, Mode, Pin } from './app';
import { h } from './dom';
import { altAz, axesToSky, haText, polarError, polarToHorizon, signed, skyToAxes, tubeDirection, type Axes, type Sky } from './kinematics';
import { HOME, type Pose } from './rig';
import { C } from './spec';

const SITES = [
  { name: '서울', lat: 37.6 },
  { name: '대전', lat: 36.4 },
  { name: '부산', lat: 35.2 },
  { name: '제주', lat: 33.5 },
];
/** 이 안에 들면 균형이 맞은 것으로 본다 (kg·cm). 축의 마찰이 버티는 정도 */
export const BALANCED = 2;
/** 초점이 맞는 접안부 위치 (mm): 빛길 = 초점거리 */
const IN_FOCUS = C.FOCAL - 796;
/** 극축이 맞은 것으로 보는 오차 (도) */
const ALIGNED = 0.15;
const POLAR = '#efc27f';
const DEC = '#90d4cb';
const OPTIC = '#7fc4ff';

type Free = { axis: 'ra' | 'dec'; speed: number; still: number; moved: boolean };

export class MotionMode implements Mode {
  private active = false;
  private site = SITES[0];
  private tracking = false;
  private free: Free | null = null;
  private slew = 0;
  private readonly rods: { o: THREE.Object3D; name: string; color: string; tip: THREE.Vector3 }[] = [];
  private readonly pole = new THREE.Group();
  private axes = true;
  private out: Record<string, HTMLElement> = {};
  private inputs: Partial<Record<keyof Pose, HTMLInputElement>> = {};

  constructor(private readonly app: App) {
    const { rig, stage } = app;
    const rod = (node: string, dir: 'x' | 'z', from: number, to: number, color: string, name: string) => {
      const o = line(from, to, color, 0.0022);
      if (dir === 'x') o.rotation.y = Math.PI / 2;
      o.visible = false;
      rig.node(node).add(o);
      this.rods.push({ o, name, color, tip: dir === 'x' ? new THREE.Vector3(to, 0, 0) : new THREE.Vector3(0, 0, to) });
    };
    rod('j_alt', 'z', -0.42, 1.0, POLAR, '극축(적경축)');
    rod('j_dec', 'z', -0.5, 0.42, DEC, '적위축');
    rod('p_tube', 'x', 0.42, 0.78, OPTIC, '보는 방향');
    // 진짜 하늘의 북극 방향 (점선)
    for (let s = 0.1; s < 1.05; s += 0.05) this.pole.add(line(s, s + 0.024, '#f1f3ed', 0.0016));
    this.pole.visible = false;
    this.pole.position.set(0, (C.HUB_Z + C.PIVOT_H) / 1000, 0);
    stage.scene.add(this.pole);
    stage.tickers.push((dt) => this.tick(dt));
  }

  enter(): void {
    this.active = true;
    this.app.showAll();
    this.app.rig.apply({ ...HOME, lat: this.app.rig.pose.lat });
    this.build();
    this.showAxes(this.axes);
    this.app.stage.look({ at: [0.08, 0.86, -0.06], dist: 4.1, yaw: 34, pitch: 12 });
    this.update();
  }
  leave(): void {
    this.active = false;
    this.slew++;
    this.tracking = false;
    this.free = null;
    this.showAxes(false);
    this.pole.visible = false;
    this.app.pins.set([]);
  }

  private showAxes(on: boolean): void {
    for (const r of this.rods) r.o.visible = on && this.active;
    const pins: Pin[] = on && this.active ? this.rods.map((r) => ({
      el: h('span', { class: 'axis', style: `--c:${r.color}` }, r.name),
      at: () => r.o.parent!.localToWorld(r.tip.clone()),
    })) : [];
    this.app.pins.set(pins);
  }

  // ---------- 움직임 ----------
  private set(change: Partial<Pose>): void {
    const { rig, stage } = this.app;
    rig.apply(change);
    stage.draw(true);
    this.update();
  }
  private stop(): void {
    this.slew++;
    this.tracking = false;
    this.free = null;
  }
  async goTo(to: Axes, ms = 1400): Promise<boolean> {
    this.stop();
    const token = this.slew;
    const { ra, dec } = this.app.rig.pose;
    await this.app.stage.animate(ms, (t) => {
      if (this.slew === token) this.set({ ra: ra + (to.ra - ra) * t, dec: dec + (to.dec - dec) * t });
    });
    return this.slew === token && this.active;
  }
  private point(sky: Sky): void {
    void this.goTo(skyToAxes(sky));
  }
  private track(on: boolean): void {
    this.stop();
    this.tracking = on;
    this.update();
    this.app.stage.draw();
  }
  /** 봉(적경) 또는 경통(적위)을 수평으로 두고 고정레버를 푼다 */
  private async release(axis: 'ra' | 'dec'): Promise<void> {
    const { lat } = this.app.rig.pose;
    const ok = await this.goTo(axis === 'ra' ? { ra: 90, dec: 0 } : { ra: 90, dec: -lat }, 1200);
    if (!ok) return;
    this.free = { axis, speed: 0, still: 0, moved: false };
    this.app.notice(`${axis === 'ra' ? '적경축' : '적위축'} 고정레버를 풀었습니다.`, 'info', 2000);
    this.app.stage.draw();
  }
  private tick(dt: number): boolean {
    if (!this.active) return false;
    const { pose } = this.app.rig;
    if (this.tracking) {
      const ra = pose.ra - 2.5 * dt; // 1초에 10분: 15도/시간 × 600배
      const [east, , up] = polarToHorizon(tubeDirection({ ra, dec: pose.dec }), pose.lat, pose.az);
      if (up < 0 && east < 0) {
        this.tracking = false;
        this.app.notice('별이 서쪽 지평선 아래로 졌습니다.', 'info', 5000);
        this.update();
        return true;
      }
      if (ra < -C.RA_MAX) {
        this.tracking = false;
        this.app.notice('추가 경통보다 높아지는 자리까지 왔습니다. 자오선을 넘긴 천체는 경통을 반대쪽으로 넘겨 다시 겨눕니다.', 'warn', 7000);
        this.update();
        return true;
      }
      this.set({ ra });
      return true;
    }
    const f = this.free;
    if (!f) return false;
    const node = f.axis === 'ra' ? 'j_ra' : 'j_dec';
    const torque = this.app.rig.gravityTorque(node);
    // 적경축은 극축 고도만큼 누워 있어 힘이 cos(고도)배가 된다. 버티는 한계도 같은 배로 줄여야 balance()의 판정과 맞는다
    const hold = f.axis === 'ra' ? BALANCED * Math.cos((pose.lat * Math.PI) / 180) : BALANCED;
    const stuck = Math.abs(torque) < hold && Math.abs(f.speed) < 4;
    const before = pose[f.axis];
    // 힘(kg·cm → N·m) ÷ 관성 모멘트(대략) - 마찰
    const inertia = f.axis === 'ra' ? 0.55 : 0.32;
    if (stuck) f.speed = 0;
    else f.speed += (((torque * 0.0981) / inertia) * 57.3 - f.speed * 1.5) * dt;
    let v = before + f.speed * dt;
    const max = f.axis === 'ra' ? C.RA_MAX : C.DEC_MAX;
    if (Math.abs(v) > max) {
      v = Math.sign(v) * max;
      // 세게 부딪히면 조금 튕기고, 약하면 기대어 멈춘다 (화면이 느린 컴퓨터에서 끝없이 떨지 않게)
      f.speed = Math.abs(f.speed) > 60 ? f.speed * -0.2 : 0;
    }
    if (Math.abs(v - before) > 0.02) f.moved = true;
    f.still = Math.abs(v - before) < 1.2 * dt ? f.still + dt : 0;
    if (f.still > 1.1) {
      this.free = null;
      this.verdict(f);
    }
    this.set({ [f.axis]: v });
    return true;
  }
  private verdict(f: Free): void {
    const b = this.app.rig.balance()[f.axis];
    if (Math.abs(b) < BALANCED) this.app.notice('손을 놓아도 움직이지 않습니다. 균형이 맞았습니다.', 'good', 5000);
    else if (f.axis === 'ra') this.app.notice(b > 0 ? '추 쪽이 내려갔습니다. 추를 가대 쪽으로 당기세요.' : '경통 쪽이 내려갔습니다. 추를 추봉 끝 쪽으로 미세요.', 'warn', 6000);
    else this.app.notice(b > 0 ? '경통 앞쪽이 내려갔습니다. 경통을 뒤로 미세요.' : '접안부 쪽이 내려갔습니다. 경통을 앞으로 미세요.', 'warn', 6000);
  }

  // ---------- 패널 ----------
  private slider(key: keyof Pose, label: string, min: number, max: number, step: number): HTMLElement {
    const out = h('output', { id: `o-${key}`, for: `i-${key}` });
    const input = h('input', {
      type: 'range', id: `i-${key}`, min: String(min), max: String(max), step: String(step), value: String(this.app.rig.pose[key]),
      oninput: () => {
        this.stop();
        this.set({ [key]: Number(input.value) });
      },
    });
    this.inputs[key] = input;
    this.out[key] = out;
    return h('div', { class: 'field' }, h('label', { for: `i-${key}` }, label), out, input);
  }
  private build(): void {
    const { panel } = this.app;
    const say = (id: string, cls = 'say') => (this.out[id] = h('p', { class: cls, 'aria-live': 'polite' }));
    const gauge = (id: string, left: string, right: string) => {
      this.out[id] = h('i');
      return h('div', { class: 'gauge', 'aria-hidden': 'true' }, h('span', {}, left), h('div', {}, this.out[id]), h('span', {}, right));
    };
    const row = (id: string, name: string) => [h('dt', {}, name), (this.out[id] = h('dd'))];
    const go = (name: string, sky: () => Sky) => h('button', { onclick: () => this.point(sky()) }, name);
    const lat = () => this.app.rig.pose.lat;
    this.out.track = h('button', { id: 'track', 'aria-pressed': 'false', onclick: () => this.track(!this.tracking) }, '별 따라가기');
    this.out.stars = h('div', { class: 'eye' }, ...[[50, 48, 7], [30, 66, 3], [70, 30, 4], [62, 72, 2], [36, 30, 2]].map(([x, y, s]) =>
      h('b', { style: `left:${x}%;top:${y}%;width:${s}px;height:${s}px` })));

    panel.replaceChildren(
      h('h2', {}, '움직이기'),
      h('label', { class: 'check' }, h('input', {
        type: 'checkbox', checked: this.axes,
        onchange: (e: Event) => {
          this.axes = (e.target as HTMLInputElement).checked;
          this.showAxes(this.axes);
        },
      }), '축 보기'),

      h('section', { id: 's-balance' },
        h('h3', {}, '1. 균형 맞추기'),
        h('p', { class: 'hint' }, '추는 추봉을 따라, 경통은 밴드째 안장 위에서 옮깁니다. 그다음 고정레버를 풀어 움직이지 않으면 성공입니다.'),
        this.slider('cw', '추 위치', C.CW_MIN, C.CW_MAX, 1),
        gauge('g-ra', '경통', '추'),
        say('b-ra'),
        this.slider('slide', '경통 앞뒤', -C.TUBE_SLIDE, C.TUBE_SLIDE, 1),
        gauge('g-dec', '접안부', '앞쪽'),
        say('b-dec'),
        h('div', { class: 'actions' },
          h('button', { id: 'free-ra', onclick: () => void this.release('ra') }, '적경축 레버 풀기'),
          h('button', { id: 'free-dec', onclick: () => void this.release('dec') }, '적위축 레버 풀기'))),

      h('section', { id: 's-polar' },
        h('h3', {}, '2. 극축 맞추기'),
        h('div', { class: 'field' }, h('label', { for: 'site' }, '관측지'), h('select', {
          id: 'site',
          onchange: (e: Event) => {
            this.site = SITES[(e.target as HTMLSelectElement).selectedIndex];
            this.update();
            this.app.stage.draw();
          },
        }, ...SITES.map((s) => h('option', { selected: s === this.site }, `${s.name} (북위 ${s.lat}°)`)))),
        this.slider('lat', '극축 고도', C.LAT_MIN, C.LAT_MAX, 0.1),
        this.slider('az', '극축 방위', -C.AZ_MAX, C.AZ_MAX, 0.1),
        say('polar')),

      h('section', { id: 's-point' },
        h('h3', {}, '3. 천체 겨누기'),
        this.slider('ra', '적경축', -C.RA_MAX, C.RA_MAX, 0.5),
        this.slider('dec', '적위축', -C.DEC_MAX, C.DEC_MAX, 0.5),
        h('div', { class: 'chips' },
          go('북극', () => ({ ha: 90, decl: 90 })),
          go('천정', () => ({ ha: 0, decl: lat() })),
          go('남쪽 하늘', () => ({ ha: 0, decl: 0 })),
          go('뜨는 별', () => ({ ha: -70, decl: 10 })),
          go('지는 별', () => ({ ha: 70, decl: 10 }))),
        h('dl', { class: 'read' }, ...row('ha', '시간각'), ...row('decl', '적위'), ...row('alt', '고도'), ...row('dir', '방위')),
        h('div', { class: 'actions' }, this.out.track),
        h('p', { class: 'hint' }, '적경축 하나만 돌립니다. 1초에 10분씩 하늘이 흐릅니다.'),
        say('hit')),

      h('section', { id: 's-focus' },
        h('h3', {}, '4. 초점 맞추기'),
        h('div', { class: 'focus' }, this.out.stars, h('div', {}, this.slider('focus', '접안부가 나온 길이', 0, C.FOCUS_MAX, 0.5), say('sharp')))),
    );
    panel.scrollTop = 0;
  }

  private update(): void {
    if (!this.active) return;
    const { rig } = this.app;
    const p = rig.pose;
    const { out } = this;
    for (const [k, el] of Object.entries(this.inputs)) if (document.activeElement !== el || this.tracking || this.free || this.app.stage.busy) el!.value = String(p[k as keyof Pose]);
    out.cw.textContent = `${Math.round(p.cw)} mm`;
    out.slide.textContent = `${signed(p.slide, 0)} mm`;
    out.lat.textContent = `${p.lat.toFixed(1)}°`;
    out.az.textContent = Math.abs(p.az) < 0.05 ? '정북' : `${p.az > 0 ? '동' : '서'}쪽 ${Math.abs(p.az).toFixed(1)}°`;
    out.ra.textContent = `${signed(p.ra, 1)}°`;
    out.dec.textContent = `${signed(p.dec, 1)}°`;
    out.focus.textContent = `${p.focus.toFixed(1)} mm`;

    const b = rig.balance();
    const needle = (el: HTMLElement, v: number) => {
      el.style.left = `${50 + 50 * Math.max(-1, Math.min(1, v / 40))}%`;
      el.classList.toggle('ok', Math.abs(v) < BALANCED);
    };
    needle(out['g-ra'], b.ra);
    needle(out['g-dec'], b.dec);
    const heavy = (v: number, plus: string, minus: string) =>
      Math.abs(v) < BALANCED ? '균형이 맞았습니다.' : `${v > 0 ? plus : minus} 쪽이 ${Math.abs(v).toFixed(0)} kg·cm 무겁습니다.`;
    out['b-ra'].textContent = heavy(b.ra, '추', '경통');
    out['b-dec'].textContent = heavy(b.dec, '경통 앞', '접안부');

    const err = polarError(p.lat, p.az, this.site.lat);
    out.polar.textContent = err < ALIGNED ? '극축이 하늘의 북극을 향합니다.' : `극축이 하늘의 북극에서 ${err.toFixed(1)}° 벗어났습니다.`;
    this.pole.visible = this.axes && err >= ALIGNED;
    this.pole.rotation.x = Math.PI + (this.site.lat * Math.PI) / 180; // 로컬 z를 북쪽 하늘로

    const sky = axesToSky(p);
    const real = altAz(polarToHorizon(tubeDirection(p), p.lat, p.az));
    out.ha.textContent = sky.decl > 89.9 ? '−' : haText(sky.ha);
    out.decl.textContent = `${signed(sky.decl, 1)}°`;
    out.alt.textContent = `${signed(real.alt, 1)}°`;
    // 천정과 천저에는 방위가 없다
    out.dir.textContent = Math.abs(real.alt) > 89.9 ? '−' : `${real.az.toFixed(0)}° ${['북', '북동', '동', '남동', '남', '남서', '서', '북서'][Math.round(real.az / 45) % 8]}`;
    out.track.setAttribute('aria-pressed', String(this.tracking));
    out.track.textContent = this.tracking ? '멈추기' : '별 따라가기';

    const near = rig.clearance();
    out.hit.textContent = Math.min(near.tube, near.cw) < 0
      ? `${near.tube < near.cw ? '경통이' : '추가'} 삼각대나 가대에 닿는 자세입니다. 실제라면 여기서 멈춰야 합니다.`
      : real.alt < 0 ? '경통이 지평선 아래를 향하고 있습니다.' : '';
    out.hit.classList.toggle('warn', !!out.hit.textContent);

    const off = Math.abs(p.focus - IN_FOCUS);
    out.stars.style.setProperty('--blur', `${Math.min(9, off * 0.45).toFixed(2)}px`);
    out.sharp.textContent = off < 0.6 ? '별이 점으로 또렷합니다.' : '별이 퍼져 보입니다.';
  }
}

/** 로컬 z를 따라 뻗은 가는 막대 */
function line(from: number, to: number, color: string, r: number): THREE.Object3D {
  const g = new THREE.CylinderGeometry(r, r, to - from, 8).rotateX(Math.PI / 2).translate(0, 0, (from + to) / 2);
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9 }));
  const o = new THREE.Group();
  o.add(m);
  m.raycast = () => {};
  return o;
}
