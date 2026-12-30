// 움직이기: 극축 맞추기, 두 축으로 겨누기, 균형 맞추기, 초점 맞추기
import * as THREE from 'three';
import { dye, type Hue } from '../views/dye';
import { EQUATORIAL, INK, onPalette } from '../views/palette';
import type { App, Mode, Pin } from './app';
import { h } from './dom';
import { altAz, axesToSky, haText, polarError, polarToHorizon, signed, skyToAxes, tubeDirection, type Axes, type Sky } from './kinematics';
import { PolarScope } from './polar-scope';
import { ALIGNED, FIELD, kst, polarSky, tooBright, type PolarSky, type Site } from './polar-sky';
import { HOME, type Pose } from './rig';
import { C } from './spec';
import type { View } from './stage';

const SITES: Site[] = [
  { name: '서울', lat: 37.6, lon: 127.0 },
  { name: '대전', lat: 36.4, lon: 127.4 },
  { name: '부산', lat: 35.2, lon: 129.1 },
  { name: '제주', lat: 33.5, lon: 126.5 },
];
/** 균형 바늘이 끝까지 가는 치우침 (kg·cm) */
const GAUGE = 40;
/** 이 안에 들면 균형이 맞은 것으로 본다 (kg·cm). 축의 마찰이 버티는 정도 */
export const BALANCED = 2;
/** 초점이 맞는 접안부 위치 (mm): 빛길 = 초점거리 */
const IN_FOCUS = C.FOCAL - 796;
/** 이 화면에 들어올 때의 카메라 */
const LOOK: View = { at: [0.08, 0.89, -0.06], dist: 4.2, yaw: 34, pitch: 12 };
/** 초점이 맞았을 때 접안 시야에 보이는 별: 자리(%)와 지름(px) */
const FIELD_STARS = [[50, 48, 7], [30, 66, 3], [70, 30, 4], [62, 72, 2], [36, 30, 2]];

type Free = { axis: 'ra' | 'dec'; speed: number; still: number; moved: boolean };

export class MotionMode implements Mode {
  private active = false;
  private site = SITES[0];
  private tracking = false;
  private free: Free | null = null;
  private slew = 0;
  private readonly rods: { o: THREE.Object3D; name: string; css: string; tip: THREE.Vector3 }[] = [];
  private readonly pole = new THREE.Group();
  private readonly poleName = h('span', { class: 'axis', style: '--c:var(--equatorial)' }, '하늘의 북극');
  private readonly stars = FIELD_STARS.map(([x, y]) => h('b', { style: `left:${x}%;top:${y}%` }));
  private axes = true;
  private readonly scope: PolarScope;
  /** 극축 망원경으로 보는 날짜(한국 표준시)와 그날 0시부터 센 분 */
  private day = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
  private minutes = 21 * 60;
  private aligned = true;
  private out: Record<string, HTMLElement> = {};
  private inputs: Partial<Record<keyof Pose, HTMLInputElement>> = {};

  constructor(private readonly app: App) {
    const { rig, stage } = app;
    /** name은 to 쪽 끝에 쓴다 */
    const rod = (node: string, dir: 'x' | 'z', from: number, to: number, name: string, equatorial = true, double = false) => {
      const o = new THREE.Group();
      for (const x of double ? [-0.006, 0.006] : [0]) o.add(line(from, to, equatorial ? () => EQUATORIAL : () => INK, 0.0022).translateX(x));
      if (dir === 'x') o.rotation.y = Math.PI / 2;
      o.visible = false;
      rig.node(node).add(o);
      this.rods.push({ o, name, css: equatorial ? 'var(--equatorial)' : 'var(--text)', tip: dir === 'x' ? new THREE.Vector3(to, 0, 0) : new THREE.Vector3(0, 0, to) });
    };
    // 성도와 같은 약속: 파랑은 적도좌표, 한 줄은 적경, 겹줄은 적위
    rod('j_alt', 'z', 1.0, -0.46, '극축(적경축)');
    rod('j_dec', 'z', -0.5, 0.42, '적위축', true, true);
    rod('p_tube', 'x', 0.42, 0.78, '보는 방향', false);
    // 하늘의 북극이 있는 쪽. 극축이 어긋났을 때만 가는 줄로 보인다
    this.pole.add(line(0.1, 1.2, () => EQUATORIAL, 0.0011));
    this.pole.visible = false;
    this.pole.position.set(0, (C.HUB_Z + C.PIVOT_H) / 1000, 0);
    stage.scene.add(this.pole);
    this.scope = new PolarScope((alt, az) => this.turn(alt, az), () => this.peek(false));
    stage.host.append(this.scope.el);
    stage.tickers.push((dt) => this.tick(dt));
    onPalette(() => this.scope.repaint());
  }

  enter(): void {
    this.active = true;
    this.app.showAll();
    this.app.rig.apply({ ...HOME, lat: this.app.rig.pose.lat });
    this.build();
    this.showAxes(this.axes);
    this.app.stage.look(LOOK);
    this.update();
  }
  leave(): void {
    this.active = false;
    this.slew++;
    this.tracking = false;
    this.free = null;
    this.scope.show(false);
    this.showAxes(false);
    this.pole.visible = false;
    this.app.pins.set([]);
  }

  private showAxes(on: boolean): void {
    const peeking = this.scope.open;
    const shown = on && this.active && !peeking;
    for (const r of this.rods) r.o.visible = shown;
    const pins: Pin[] = shown ? this.rods.map((r) => ({
      el: h('span', { class: 'axis', style: `--c:${r.css}` }, r.name),
      at: () => r.o.parent!.localToWorld(r.tip.clone()),
      shift: r.name.startsWith('극축') ? -0.5 : 0, // 줄의 아래 끝이라 삼각대 다리를 가리지 않게 왼쪽에 쓴다
    })) : [];
    if (shown) pins.push({ el: this.poleName, at: () => this.pole.localToWorld(new THREE.Vector3(0, 0, 1.24)) });
    // 극축 망원경을 보는 동안에는 축 대신 들여다보는 곳을 가리킨다
    if (peeking && !this.app.narrow) pins.push({ el: h('span', { class: 'axis', style: '--c:var(--text)' }, '극축 망원경'), at: () => this.eyeEnd().add(new THREE.Vector3(0, -0.05, 0)) });
    this.app.pins.set(pins);
  }

  // ---------- 극축 망원경 ----------
  /** 극축 망원경에 눈을 대는 곳 */
  private eyeEnd(): THREE.Vector3 {
    return this.app.rig.node('j_alt').localToWorld(new THREE.Vector3(0, 0, -C.SCOPE_END / 1000));
  }
  private sky(): PolarSky {
    const { lat, az } = this.app.rig.pose;
    return polarSky(this.site, kst(this.day, this.minutes), { alt: lat, az });
  }
  /** 극축 망원경을 들여다보거나 그만 본다 */
  private peek(on: boolean): void {
    if (!this.active || this.scope.open === on) return;
    const { stage, narrow } = this.app;
    this.stop();
    if (on) this.app.rig.apply({ ra: 0, dec: 0 });
    // 시야 안의 단추로 닫으면 초점이 사라지므로 여는 단추로 돌려준다. 다른 단추를 눌러 닫혔으면 그대로 둔다
    const refocus = !on && this.scope.el.contains(document.activeElement);
    this.scope.show(on);
    this.aligned = this.sky().error < ALIGNED;
    this.showAxes(this.axes);
    this.update();
    if (!on) {
      void stage.fly(LOOK);
      if (refocus) this.out.peek.focus({ preventScroll: true });
      return;
    }
    // 오른쪽에 시야가 놓이므로, 가대는 왼쪽에 오게 본다. 좁은 화면에서는 시야가 무대를 덮는다
    const yaw = 62;
    const side = narrow ? 0 : 0.36;
    const a = (yaw * Math.PI) / 180;
    void stage.fly({ at: [side * Math.cos(a), 1.06, 0.04 - side * Math.sin(a)], dist: 1.75, yaw, pitch: 10 });
  }
  /** 고도·방위 조절 나사를 돌린다 */
  private turn(alt: number, az: number): void {
    const { pose } = this.app.rig;
    const to = (v: number, min: number, max: number) => Math.round(Math.max(min, Math.min(max, v)) * 100) / 100;
    this.set({ lat: to(pose.lat + alt, C.LAT_MIN, C.LAT_MAX), az: to(pose.az + az, -C.AZ_MAX, C.AZ_MAX) });
  }
  /** 연습: 북극성이 시야에는 들되 제자리에서는 벗어나게 극축을 흐트러뜨린다 */
  private upset(): void {
    const off = () => (Math.random() < 0.5 ? -1 : 1) * (0.7 + Math.random() * 1.1);
    this.stop();
    this.aligned = false;
    this.app.rig.apply({ lat: this.site.lat, az: 0 });
    this.turn(off(), off());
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
    this.peek(false);
    void this.goTo(skyToAxes(sky));
  }
  private track(on: boolean): void {
    this.peek(false);
    this.stop();
    this.tracking = on;
    this.update();
    this.app.stage.draw();
  }
  /** 봉(적경) 또는 경통(적위)을 수평으로 두고 고정레버를 푼다 */
  private async release(axis: 'ra' | 'dec'): Promise<void> {
    this.peek(false);
    const { lat } = this.app.rig.pose;
    const ok = await this.goTo(axis === 'ra' ? { ra: 90, dec: 0 } : { ra: 90, dec: -lat }, 1200);
    if (!ok) return;
    this.free = { axis, speed: 0, still: 0, moved: false };
    this.app.notice(`${axis === 'ra' ? '적경축' : '적위축'} 고정레버를 풀었어요.`, 'info', 2000);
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
        this.app.notice('별이 서쪽 지평선 아래로 졌어요.', 'info', 5000);
        this.update();
        return true;
      }
      if (ra < -C.RA_MAX) {
        this.tracking = false;
        this.app.notice('추가 경통보다 높아지는 자리까지 왔어요. 자오선을 넘긴 천체는 경통을 반대쪽으로 넘겨 다시 겨눠요.', 'warn', 7000);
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
    if (Math.abs(b) < BALANCED) this.app.notice('손을 놓아도 움직이지 않아요. 균형이 맞았어요.', 'good', 5000);
    else if (f.axis === 'ra') this.app.notice(b > 0 ? '추 쪽이 내려갔어요. 추를 가대 쪽으로 당기세요.' : '경통 쪽이 내려갔어요. 추를 추봉 끝 쪽으로 미세요.', 'warn', 6000);
    else this.app.notice(b > 0 ? '경통 앞쪽이 내려갔어요. 경통을 뒤로 미세요.' : '접안부 쪽이 내려갔어요. 경통을 앞으로 미세요.', 'warn', 6000);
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
    return h('div', { class: 'row col' }, h('label', { for: `i-${key}` }, label), out, input);
  }
  private build(): void {
    const { panel } = this.app;
    const say = (id: string, cls = 'say') => (this.out[id] = h('p', { class: cls, 'aria-live': 'polite' }));
    const gauge = (id: string, left: string, right: string) => {
      this.out[id] = h('i', { class: 'needle' });
      return h('div', { class: 'gauge', 'aria-hidden': 'true' }, h('span', {}, left),
        h('div', {}, h('i', { class: 'zone', style: `width:${(100 * BALANCED) / GAUGE}%` }), h('i', { class: 'bar' }), this.out[id]), h('span', {}, right));
    };
    const row = (id: string, name: string) => [h('dt', {}, name), (this.out[id] = h('dd'))];
    const go = (name: string, sky: () => Sky) => h('button', { onclick: () => this.point(sky()) }, name);
    const lat = () => this.app.rig.pose.lat;
    this.out.track = h('button', { id: 'track', 'aria-pressed': 'false', onclick: () => this.track(!this.tracking) }, '별 따라가기');

    panel.replaceChildren(
      h('label', { class: 'lab-check' }, h('input', {
        type: 'checkbox', checked: this.axes,
        onchange: (e: Event) => {
          this.axes = (e.target as HTMLInputElement).checked;
          this.showAxes(this.axes);
        },
      }), '축 보기'),

      h('section', { id: 's-balance' },
        h('h3', {}, '1. 균형 맞추기'),
        h('p', { class: 'hint' }, '추는 추봉을 따라, 경통은 밴드째 안장 위에서 옮겨요. 그다음 고정레버를 풀어 움직이지 않으면 성공이에요.'),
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
        h('div', { class: 'row' }, h('label', { for: 'site' }, '관측지'), h('select', {
          id: 'site',
          onchange: (e: Event) => {
            this.site = SITES[(e.target as HTMLSelectElement).selectedIndex];
            this.update();
            this.app.stage.draw();
          },
        }, ...SITES.map((s) => h('option', { selected: s === this.site }, `${s.name} (북위 ${s.lat}°)`)))),
        this.slider('lat', '극축 고도', C.LAT_MIN, C.LAT_MAX, 0.1),
        this.slider('az', '극축 방위', -C.AZ_MAX, C.AZ_MAX, 0.1),
        say('polar'),
        h('div', { class: 'actions' }, (this.out.peek = h('button', { id: 'peek', 'aria-pressed': 'false', onclick: () => this.peek(!this.scope.open) }, '극축 망원경 들여다보기'))),
        (this.out.night = h('div', { class: 'night', hidden: true },
          h('p', { class: 'hint' }, '북극성은 하늘의 북극에서 조금 떨어져 하루에 한 바퀴 돌아요. 눈금이 있는 흰 원이 그 길이고, 원 위의 작은 분홍 동그라미가 이 시각에 북극성이 와야 할 자리예요. 나사를 돌려 북극성을 그 안에 넣으세요.'),
          h('p', { class: 'hint' }, '극축 망원경의 상은 위아래와 좌우가 뒤집혀 있어요. 그래서 극축을 동쪽으로 돌리면 별은 시야의 서쪽, 곧 오른쪽으로 가요. 단추의 화살표가 별이 움직이는 쪽이에요.'),
          (this.out.bright = h('p', { class: 'hint', hidden: true }, '이 시각에는 하늘이 밝아 실제로는 북극성을 보기 어려워요.')),
          h('div', { class: 'row' }, h('label', { for: 'day' }, '날짜'), h('input', {
            id: 'day', type: 'date', value: this.day, min: '2000-01-01', max: '2099-12-31',
            // 연도를 치는 동안에는 '0002년'처럼 범위를 벗어난 값이 잠깐씩 들어온다. 다 칠 때까지 건드리지 않는다
            onchange: (e: Event) => {
              const el = e.target as HTMLInputElement;
              if (!el.value || !el.checkValidity()) return;
              this.day = el.value;
              this.update();
            },
            onblur: (e: Event) => ((e.target as HTMLInputElement).value = this.day),
          })),
          h('div', { class: 'row col' }, h('label', { for: 'clock' }, '시각'), (this.out.clock = h('output', { for: 'clock' })), (this.out.clockBar = h('input', {
            id: 'clock', type: 'range', min: String(18 * 60), max: String(30 * 60), step: '10', value: String(this.minutes),
            oninput: (e: Event) => {
              this.minutes = Number((e.target as HTMLInputElement).value);
              this.update();
            },
          }))),
          h('label', { class: 'lab-check' }, h('input', {
            type: 'checkbox', checked: this.scope.names,
            onchange: (e: Event) => {
              this.scope.names = (e.target as HTMLInputElement).checked;
              this.update();
            },
          }), '이름과 하늘의 북극 보기'),
          h('div', { class: 'actions' }, h('button', { id: 'upset', onclick: () => this.upset() }, '연습: 극축 흐트러뜨리기'))))),

      h('section', { id: 's-point' },
        h('h3', {}, '3. 천체 겨누기'),
        this.slider('ra', '적경축', -C.RA_MAX, C.RA_MAX, 0.5),
        this.slider('dec', '적위축', -C.DEC_MAX, C.DEC_MAX, 0.5),
        h('div', { class: 'lab-buttons' },
          go('북극', () => ({ ha: 90, decl: 90 })),
          go('천정', () => ({ ha: 0, decl: lat() })),
          go('남쪽 하늘', () => ({ ha: 0, decl: 0 })),
          go('뜨는 별', () => ({ ha: -70, decl: 10 })),
          go('지는 별', () => ({ ha: 70, decl: 10 }))),
        h('dl', { class: 'readouts read' }, ...row('ha', '시간각'), ...row('decl', '적위'), ...row('alt', '고도'), ...row('dir', '방위')),
        h('div', { class: 'actions' }, this.out.track),
        h('p', { class: 'hint' }, '적경축 하나만 돌려요. 1초에 10분씩 하늘이 흘러요.'),
        say('hit')),

      h('section', { id: 's-focus' },
        h('h3', {}, '4. 초점 맞추기'),
        h('div', { class: 'focus' }, h('div', { class: 'eye' }, ...this.stars), h('div', {}, this.slider('focus', '접안부가 나온 길이', 0, C.FOCUS_MAX, 0.5), say('sharp')))),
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
    const peeking = this.scope.open;
    const digits = peeking ? 2 : 1; // 나사로는 더 조금씩 움직인다
    out.lat.textContent = `${p.lat.toFixed(digits)}°`;
    out.az.textContent = Math.abs(p.az) < 0.5 * 10 ** -digits ? '정북' : `${p.az > 0 ? '동' : '서'}쪽 ${Math.abs(p.az).toFixed(digits)}°`;
    out.ra.textContent = `${signed(p.ra, 1)}°`;
    out.dec.textContent = `${signed(p.dec, 1)}°`;
    out.focus.textContent = `${p.focus.toFixed(1)} mm`;

    const b = rig.balance();
    const needle = (el: HTMLElement, v: number) => {
      el.style.left = `${50 + 50 * Math.max(-1, Math.min(1, v / GAUGE))}%`;
    };
    needle(out['g-ra'], b.ra);
    needle(out['g-dec'], b.dec);
    const heavy = (v: number, plus: string, minus: string) =>
      Math.abs(v) < BALANCED ? '균형이 맞았어요.' : `${v > 0 ? plus : minus} 쪽이 ${Math.abs(v).toFixed(0)} kg·cm 무거워요.`;
    out['b-ra'].textContent = heavy(b.ra, '추', '경통');
    out['b-dec'].textContent = heavy(b.dec, '경통 앞', '접안부');

    const err = polarError(p.lat, p.az, this.site.lat);
    out.polar.textContent = err < ALIGNED ? '극축이 하늘의 북극을 향해요.' : `극축이 하늘의 북극에서 ${err.toFixed(1)}° 벗어났어요.`;
    out.peek.setAttribute('aria-pressed', String(peeking));
    out.peek.textContent = peeking ? '그만 보기' : '극축 망원경 들여다보기';
    out.night.hidden = !peeking;
    if (peeking) {
      const sky = this.sky();
      this.scope.draw(sky);
      const [hh, mm] = [Math.floor(this.minutes / 60), this.minutes % 60];
      out.clock.textContent = `${hh >= 24 ? '다음 날 ' : ''}${String(hh % 24).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
      out.clockBar.setAttribute('aria-valuetext', out.clock.textContent);
      out.bright.hidden = !tooBright(this.site, kst(this.day, this.minutes));
      if (err >= ALIGNED && Math.hypot(sky.polaris.x, sky.polaris.y) > FIELD) {
        out.polar.textContent = `북극성이 시야 밖에 있어요. 먼저 극축 고도를 ${this.site.name}의 위도 ${this.site.lat}°에, 방위를 정북에 가깝게 맞추세요.`;
      }
      if (err < ALIGNED && !this.aligned) this.app.notice('북극성이 제자리에 왔어요. 극축이 하늘의 북극을 향해요.', 'good', 5000);
      else if (err >= ALIGNED && this.aligned) this.app.hush(); // 다시 어긋났으면 맞았다는 알림을 거둔다
      this.aligned = err < ALIGNED;
    }
    this.pole.visible = this.axes && !peeking && err >= ALIGNED;
    this.poleName.hidden = !this.pole.visible;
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
      ? `${near.tube < near.cw ? '경통이' : '추가'} 삼각대나 가대에 닿는 자세예요. 실제라면 여기서 멈춰야 해요.`
      : real.alt < 0 ? '경통이 지평선 아래를 향하고 있어요.' : '';

    const off = Math.abs(p.focus - IN_FOCUS);
    // 초점이 어긋난 별은 고르게 밝은 원판으로 퍼지고, 퍼진 만큼 어두워진다
    const spread = Math.min(18, off * 0.9);
    this.stars.forEach((el, i) => {
      const size = FIELD_STARS[i][2];
      el.style.width = `${(size + spread).toFixed(2)}px`;
      el.style.opacity = Math.max(0.12, size / (size + spread)).toFixed(2);
    });
    out.sharp.textContent = off < 0.6 ? '별이 점으로 또렷해요.' : '별이 퍼져 보여요.';
  }
}

/** 로컬 z를 따라 뻗은 가는 막대 */
function line(from: number, to: number, hue: Hue, r: number): THREE.Object3D {
  const g = new THREE.CylinderGeometry(r, r, Math.abs(to - from), 8).rotateX(Math.PI / 2).translate(0, 0, (from + to) / 2);
  const m = new THREE.Mesh(g, dye(new THREE.MeshBasicMaterial({ toneMapped: false }), hue));
  m.raycast = () => {};
  return m;
}
