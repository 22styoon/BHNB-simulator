// 모듈 D · 모형 실험: 관측지·시계를 A~C와 공유하지 않는 이상화 모형 실습 모음.
// 탭마다 자기 화면(.d-page)과 아래 시간 막대를 가진다. 화면은 처음 열 때 만든다.
import type { AppState } from '../state';
import { createChartLab } from './chart-lab';
import { createDayLab } from './day-lab';
import { createDurationLab } from './duration-lab';
import { createMountLab } from './mount-lab';
import { createOrionLab } from './orion-lab';
import type { LabPage, ModuleController } from './types';

const PAGES = [
  { id: 'duration', label: '적위와 체류 시간', page: 'd-duration', footer: 'duration-timeline', make: createDurationLab },
  { id: 'sidereal-solar-day', label: '항성일과 태양일', page: 'd-day', footer: 'day-timeline', make: createDayLab },
  { id: 'field-rotation', label: '적도의·경위대식과 시야 회전', page: 'd-mount', footer: 'mount-timeline', make: createMountLab },
  { id: 'orion-depth', label: '오리온자리의 깊이', page: 'd-orion', footer: 'orion-timeline', make: createOrionLab },
  { id: 'star-chart', label: '성도 만들기', page: 'd-chart', footer: 'chart-timeline', make: createChartLab },
] as const;
type PageId = (typeof PAGES)[number]['id'];

export function createModuleD(state: AppState, root: HTMLElement): ModuleController {
  root.classList.add('lab');
  const holders = new Map<PageId, HTMLElement>();
  for (const p of PAGES) {
    const el = document.createElement('div');
    el.className = 'd-page';
    el.id = p.page;
    el.hidden = true;
    root.append(el);
    holders.set(p.id, el);
  }
  const pages = new Map<PageId, LabPage>();
  let current: PageId = 'duration';
  let visible = false;
  const page = (id: PageId): LabPage => {
    let p = pages.get(id);
    if (!p) {
      p = PAGES.find((x) => x.id === id)!.make(state, holders.get(id)!);
      pages.set(id, p);
    }
    return p;
  };
  function apply() {
    for (const p of PAGES) {
      holders.get(p.id)!.hidden = p.id !== current;
      document.getElementById(p.footer)!.hidden = !visible || p.id !== current;
    }
  }
  return {
    tabs: PAGES.map(({ id, label }) => ({ id, label })),
    currentTab: () => current,
    setTab(id: string) {
      const next = PAGES.find((p) => p.id === id)?.id;
      if (!next || next === current) return;
      if (visible) page(current).hide();
      current = next;
      apply();
      if (visible) page(current).show();
    },
    show() {
      visible = true;
      apply();
      page(current).show();
    },
    hide() {
      if (visible) page(current).hide();
      visible = false;
      apply();
    },
    resize: () => page(current).resize(),
    render: (dt) => page(current).render(dt),
  };
}
