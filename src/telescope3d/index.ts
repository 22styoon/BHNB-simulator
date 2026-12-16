// 망원경 조립(3D): 모듈 B의 탭 하나. 부품을 끼우고(조립하기), 하는 일을 읽고(살펴보기), 두 축을 움직여 본다(움직이기).
// 모형과 조립 규칙은 따로 만든 프로젝트 BHNB-telescope3d와 같다. 모형을 고치려면 그쪽의 CAD에서 다시 뽑는다.
// 부품 이름, 순서, 나사는 '별 헤는 밤 실습용 망원경 학생 매뉴얼'(2026.01)을 따른다.
import type { LabPage } from '../modules/types';
import { App, VIEWS, type Mode, type ModeName } from './app';
import { BuildMode, type Progress } from './build-mode';
import { h } from './dom';
import { ExploreMode } from './explore-mode';
import { ground } from './ground';
import { MotionMode } from './motion-mode';
import { Rig } from './rig';
import { Stage } from './stage';
import { thumbnails } from './thumbs';
import './telescope3d.css';

const MODES: [ModeName, string, string][] = [
  ['build', '조립하기', '부품을 끌어 빛나는 자리에 놓으세요. 순서가 틀리면 까닭을 알려 줍니다.'],
  ['explore', '살펴보기', '부품을 누르면 이름과 하는 일이 나옵니다.'],
  ['motion', '움직이기', '균형을 맞추고 극축을 북극에 맞춘 다음 별을 따라가 보세요.'],
];

export interface TelescopeLab extends LabPage {
  /** 처음 상태로 되돌린다. 저장한 것은 main.ts가 지운다 (3D를 아직 열지 않았을 수도 있다) */
  forget(): void;
}

export function createTelescopeLab(host: HTMLElement, onProgress: (p: Progress) => void): TelescopeLab {
  const loading = h('p', { class: 't3d-loading' }, '모형을 불러오는 중이에요.');
  const pins = h('div', { class: 't3d-pins' });
  const notice = h('div', { class: 't3d-notice', role: 'status', 'aria-live': 'polite' });
  const views = h('div', { class: 't3d-views', role: 'group', 'aria-label': '보는 자리' });
  const stageHost = h('div', { class: 'lab-stage t3d-stage' }, loading, pins, notice, views);
  const lead = h('p', {}, MODES[0][2]);
  const tabs = new Map(MODES.map(([id, label]) => [id, h('button', { type: 'button', 'data-mode': id, 'aria-pressed': 'false', onclick: () => go(id) }, label)] as const));
  const panel = h('aside', { class: 'panel lab-controls t3d-panel', id: 'b-build-controls', 'aria-label': '조립 안내와 조작' });
  host.append(
    h('div', { class: 'lab-main t3d-main' },
      h('div', { class: 'lab-head' }, h('div', {}, h('h2', {}, '망원경 조립'), lead),
        h('div', { class: 'lab-actions' }, h('div', { class: 'seg t3d-modes', role: 'group', 'aria-label': '할 일' }, ...tabs.values()),
          h('button', { type: 'button', class: 'primary', 'data-action': 'eye' }, '접안 시야 →'))),
      stageHost),
    panel);
  // 이 탭의 입력은 망원경 장비 설정(모듈 B의 data-key)과 상관이 없다
  host.addEventListener('input', (e) => e.stopPropagation());

  let visible = false;
  let mode: ModeName = 'build';
  let current: Mode | null = null;
  let ready: { stage: Stage; app: App; modes: Record<ModeName, Mode>; build: BuildMode } | null = null;
  let starting = false;

  function go(next: ModeName): void {
    mode = next;
    for (const [id, b] of tabs) b.setAttribute('aria-pressed', String(id === mode));
    lead.textContent = MODES.find(([id]) => id === mode)![2];
    if (!ready || current === ready.modes[mode]) return;
    current?.leave();
    ready.app.hush();
    host.dataset.t3d = mode;
    panel.scrollTop = 0;
    current = ready.modes[mode];
    current.enter();
    ready.stage.draw(true);
  }

  async function start(): Promise<void> {
    starting = true;
    try {
      const rig = await Rig.load();
      const thumbs = thumbnails(rig);
      const stage = new Stage(stageHost);
      stage.renderer.domElement.setAttribute('aria-label', '적도의 망원경 3D 모형. 끌면 돌아가고, 휠이나 두 손가락으로 확대합니다.');
      stage.scene.add(ground(), rig.root);
      const app = new App(stage, rig, thumbs, { panel, pins, notice }, go);
      const build = new BuildMode(app);
      build.onProgress = onProgress;
      ready = { stage, app, build, modes: { build, explore: new ExploreMode(app), motion: new MotionMode(app) } };
      views.append(...VIEWS.map((v) => h('button', { type: 'button', onclick: () => void stage.fly(v.view) }, v.name)));
      stage.active = visible;
      loading.remove();
      go(mode);
      Object.assign(host, { t3d: ready }); // 브라우저 검사에서 쓴다
    } catch (e) {
      console.error(e);
      loading.textContent = '3D 화면을 열지 못했어요. 크롬이나 엣지에서 열고, 인터넷이나 선생님 컴퓨터와 연결되어 있는지 확인한 뒤 새로 고침해 주세요.';
    } finally {
      starting = false;
    }
  }
  go(mode);

  return {
    show() {
      visible = true;
      if (ready) {
        ready.stage.active = true;
        ready.stage.draw(true);
      } else if (!starting) void start();
    },
    hide() {
      visible = false;
      if (ready) ready.stage.active = false;
    },
    resize() {},
    render() {},
    forget: () => ready?.build.forget(),
  };
}
