// 화면마다 "무엇을 알아보는 곳인지"(질문)와 "할 일 세 가지". 활동 고르기, 화면 위의 할 일 줄, 사용 안내가 함께 쓴다.
// 화면에 있는 단추 이름은 [ ]로 적는다. 이름이 실제 화면과 같은지는 npm run check:classroom이 확인한다.
// 할 일을 누르면 그 단추(또는 at에 적은 곳)를 화면에서 짚어 준다.
import { ACTIVITY_GROUPS, type Activity } from '../classroom/activities';
import { hueWords, theme } from '../views/palette';
import { h } from './dom';
import { clearSpot, pointAt, shown, type Target } from './spotlight';

/**
 * 할 일 한 단계에서 짚을 곳. [ ]로 적은 단추가 없거나 찾지 못할 때 쓴다.
 * stage(그림), space(우주 시점), panel(조작 패널), metrics(아래 수치), play(재생 단추),
 * track(아래 막대), site(관측 장소), questions(탐구 질문), '=글'(그 글이 적힌 곳)
 */
export type GuideSpot = 'stage' | 'space' | 'panel' | 'metrics' | 'play' | 'track' | 'site' | 'questions' | `=${string}` | null;

export interface Guide {
  ask: string;
  steps: [string, string, string];
  at?: [GuideSpot, GuideSpot, GuideSpot];
  /** 한 일이 기록으로 남는 활동 */
  records?: boolean;
  /** 줄 끝의 '다음: 활동 이름' 대신 쓸 글 */
  next?: string;
  /** [수업 모드] 세 번째 할 일은 to 활동으로 간다. 그 활동이 잠겨 있으면 대신 이것을 한다 */
  instead?: { to: string; step: string; at?: GuideSpot };
}

export const GUIDES: Record<string, Guide> = {
  free: {
    ask: '오늘 밤하늘에는 무엇이 보일까?',
    steps: ['하늘을 끌어 둘러보세요', '별이나 행성을 눌러 고르세요', '[망원경으로 보기]를 눌러 크게 보세요'],
    at: ['stage', 'stage', null],
    instead: { to: 'B/eyepiece', step: '[+]를 눌러 하늘을 확대해 보세요' },
  },
  celestial: {
    ask: '별이 어디 있는지 어떻게 말할까?',
    steps: ['천구를 끌어 돌리세요', '별을 눌러 주황 한 줄(방위각)과 주황 겹줄(고도)을 읽으세요', '[관찰자 하늘]로 바꿔 같은 별을 찾으세요'],
    at: ['stage', 'stage', null],
  },
  equatorial: {
    ask: '시간이 지나도 바뀌지 않는 별의 주소가 있을까?',
    steps: ['별을 눌러 파란 한 줄(적경)과 파란 겹줄(적위)을 읽으세요', '[둘 다]를 눌러 방위각·고도와 비교하세요', '아래 탐구 질문에 답하세요'],
    at: ['stage', null, 'questions'],
  },
  diurnal: {
    ask: '별은 밤새 어디로 움직일까?',
    steps: ['별이 어느 쪽으로 도는지 보세요', '[동], [남], [서]를 눌러 다른 하늘과 비교하세요', '시계 옆 장소를 눌러 북극점이나 적도로 가세요'],
    at: ['stage', null, 'site'],
  },
  sun: {
    ask: '태양은 1년 동안 어느 별자리를 지나갈까?',
    steps: ['태양이 별자리 사이를 어느 쪽으로 가는지 보세요', '아래 재생 단추로 멈추고 별자리 이름을 읽으세요', '우주 시점에서 지구와 태양을 잇는 선을 따라가세요'],
    at: ['stage', 'play', 'space'],
  },
  parallax: {
    ask: '별까지의 거리는 어떻게 잴까?',
    steps: ['별이 1년 동안 그리는 모양을 보세요', '[대상 별]을 더 먼 별로 바꾸세요', '모양의 크기와 거리를 비교하세요'],
    at: ['stage', null, 'stage'],
  },
  retro: {
    ask: '행성은 왜 가끔 거꾸로 갈까?',
    steps: ['지나간 길의 색이 바뀌는 곳을 찾으세요', '거기서 멈추고 우주 시점의 지구와 행성을 보세요', '[행성]을 바꿔 다시 비교하세요'],
    at: ['stage', 'space', null],
  },
  'B/bench': {
    ask: '렌즈는 어디에 상을 만들까?',
    steps: ['진분홍 물체를 끌어 좌우로 옮기세요', '상이 커지거나 뒤집히는 곳을 찾으세요', '[광학 소자]를 거울이나 오목 렌즈로 바꾸세요'],
    at: ['stage', 'stage', null],
  },
  'B/assembly': {
    ask: '망원경 안에서 빛은 어떤 길로 갈까?',
    steps: ['망원경을 바꿔 빛의 길을 비교하세요', '[초점 조절]을 움직여 빛이 모이는 곳을 보세요', '아래 배율과 실시야가 어떻게 바뀌는지 읽으세요'],
    at: ['=망원경', null, 'metrics'],
  },
  'B/build': {
    ask: '망원경은 어떤 순서로 조립할까?',
    steps: ['부품을 끌어 진분홍 자리에 놓으세요', '진분홍 나사를 눌러 조이세요', '다 되면 [움직이기]에서 균형을 맞추세요'],
    at: ['stage', 'stage', null],
    records: true,
  },
  'B/eyepiece': {
    ask: '망원경으로 보면 무엇이 달라질까?',
    steps: ['[대상]에서 볼 천체를 고르세요', '망원경과 접안렌즈를 바꿔 비교하세요', '[관측 과제]를 골라 예측하고 확인하세요'],
    at: [null, '=망원경', null],
    records: true,
  },
  'C/plan': {
    ask: '언제 찍어야 잘 찍힐까?',
    steps: ['[대상]을 고르세요', '대상은 높고 태양은 낮은 시간을 찾으세요', '[장비 설정]으로 넘어가세요'],
    at: [null, 'stage', null],
    instead: { to: 'C/gear', step: '[대상]을 바꿔 다시 비교하세요' },
  },
  'C/gear': {
    ask: '어떤 망원경과 카메라를 쓸까?',
    steps: ['구경과 초점거리를 바꾸세요', '별이 화소 몇 개를 차지하는지 읽으세요', '[노출 설정]으로 넘어가세요'],
    at: ['panel', 'metrics', null],
    instead: { to: 'C/expose', step: '다른 장비로 바꿔 다시 비교하세요', at: 'panel' },
  },
  'C/expose': {
    ask: '몇 초씩, 몇 장을 찍을까?',
    steps: ['[한 장의 노출]과 [촬영 장수]를 정하세요', '분홍색(포화)이 보이면 노출을 줄이세요', '[촬영하기]를 누르세요'],
    at: [null, 'stage', null],
    // [촬영하기]를 누르면 저절로 보정으로 간다. 줄 끝의 단추는 찍지 않고 넘어간다
    next: '촬영하지 않고 보정으로',
  },
  'C/calibrate': {
    ask: '사진의 얼룩은 어떻게 지울까?',
    steps: ['원본 사진에서 줄과 얼룩을 찾으세요', '보정을 하나씩 껐다 켜며 비교하세요', '[스태킹]으로 넘어가세요'],
    at: ['stage', 'panel', null],
    instead: { to: 'C/stack', step: '보정하기 전과 뒤의 사진을 비교하세요', at: 'stage' },
  },
  'C/stack': {
    ask: '여러 장을 합치면 무엇이 좋아질까?',
    steps: ['합성 장수를 1장부터 늘리세요', '두 사진의 배경 잡음을 비교하세요', '[구경 측광]으로 넘어가세요'],
    at: ['=합성 장수', 'stage', null],
    instead: { to: 'C/measure', step: '별의 밝기도 달라지는지 두 사진을 비교하세요', at: 'stage' },
  },
  'C/measure': {
    ask: '사진에서 별의 밝기를 어떻게 잴까?',
    steps: ['사진 속 별을 눌러 흰 원을 맞추세요', '[측정값 기록]을 누르세요', '노출을 바꿔 다시 찍고 비교하세요'],
    at: ['stage', null, 'panel'],
    records: true,
  },
  'D/duration': {
    ask: '별은 하루에 몇 시간이나 떠 있을까?',
    steps: ['[천체 적위]를 바꾸세요', '지평선 위에 있는 시간을 읽으세요', '[관찰자 위도]를 바꿔 다시 비교하세요'],
    at: [null, 'metrics', null],
  },
  'D/sidereal-solar-day': {
    ask: '지구가 한 바퀴 돌면 꼭 하루일까?',
    steps: ['먼저 질문의 답을 예측하세요', '아래 재생 단추를 눌러 한 바퀴 돌리세요', '태양이 다시 정면에 올 때까지 이어서 재생하세요'],
    at: ['=먼저 예측해 보세요', 'play', 'play'],
  },
  'D/field-rotation': {
    ask: '별을 따라가며 찍는데 왜 사진이 돌아갈까?',
    steps: ['둘레의 별이 어떻게 찍힐지 예측하세요', '아래 재생 단추를 누르거나 노출을 늘리세요', '두 가대의 사진을 비교하세요'],
    at: ['=먼저 예측해 보세요', 'play', 'stage'],
  },
  'D/orion-depth': {
    ask: '별자리의 별들은 정말 나란히 있을까?',
    steps: ['가장 가까운 별과 먼 별을 예측하세요', '아래 재생 단추를 눌러 지구를 떠나세요', '그림을 끌어 돌려 거리를 보세요'],
    at: ['=먼저 예측해 보세요', 'play', 'stage'],
    records: true,
  },
  'D/star-chart': {
    ask: '계절마다 한밤중에 보이는 별자리는 왜 다를까?',
    steps: ['아래 막대를 움직이며 성도가 어떻게 바뀌는지 보세요', '자오선에 걸린 적경이 어떻게 바뀌는지 읽으세요', '[네 계절 비교]에서 성도 A~D의 계절을 맞히세요'],
    at: ['track', 'metrics', null],
  },
};

/** 이 화면의 할 일. 갈 수 없는 활동으로 보내는 단계는 바꿔 준다 */
export function guideFor(screen: string, allowed: (screen: string) => boolean): Guide | undefined {
  const g = GUIDES[screen];
  if (!g?.instead || allowed(g.instead.to)) return g;
  const { step, at = null } = g.instead;
  return { ...g, steps: [g.steps[0], g.steps[1], step], at: [g.at?.[0] ?? null, g.at?.[1] ?? null, at] };
}

/** '[단추]'를 굵게 */
export function stepText(text: string): (Node | string)[] {
  return hueWords(text).split(/(\[[^\]]+\])/).filter(Boolean).map((t) => (t.startsWith('[') ? h('b', {}, t.slice(1, -1)) : t));
}
/** 할 일에 [ ]로 적은 단추 이름들 */
export const stepNames = (text: string) => [...text.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1]);

/** 활동 고르기에 늘어선 차례(미션과 모듈 전체는 빼고) */
export const GUIDE_ORDER: Activity[] = ACTIVITY_GROUPS.flatMap((g) => g.items).filter((a) => GUIDES[a.id]);
/** 이 화면 다음에 할 활동. 마지막이면 null */
export function nextActivity(screen: string): Activity | null {
  const i = GUIDE_ORDER.findIndex((a) => a.id === screen);
  return i < 0 ? null : GUIDE_ORDER[i + 1] ?? null;
}

// ---------- 화면에서 이름으로 찾기 ----------
const CONTROL = 'button, select, a[href], [role="tab"], [role="radio"]';

/**
 * roots 안에서 name이 적힌 곳. 실습 화면 안의 것, 글이 정확히 같은 것, 누를 수 있는 것, 지금 보이는 것을 먼저 고른다.
 * (위쪽 막대의 같은 이름 탭보다 화면 안의 '스태킹 →' 단추나 '망원경' 묶음이 앞선다.)
 * [hidden] 안의 것(다른 탭의 화면, 아직 나오지 않은 단추)은 고르지 않는다.
 */
export function findNamed(name: string, roots: Element[]): HTMLElement | null {
  let best: HTMLElement | null = null;
  let bestScore = -1;
  for (const root of roots) {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      // '스태킹 →'처럼 끝에 붙은 화살표는 이름이 아니다
      const text = (n.nodeValue ?? '').replace(/\s+/g, ' ').trim().replace(/\s*[→←↑↓]$/, '');
      if (!text.includes(name)) continue;
      const el = n.parentElement;
      if (!el || el.closest('#guide, #spot-layer, script, style, title')) continue;
      const hiddenBy = el.closest('[hidden]');
      if (hiddenBy && hiddenBy.id !== 'notes' && hiddenBy.id !== 'settings') continue;
      const host = el.closest('select') ?? el;
      let score = text === name ? 6 : text.length <= name.length + 8 ? 2 : 1;
      if (el.closest(`${CONTROL}, label, summary`)) score += 2;
      if (shown(host)) score += 1;
      if (el.closest('main')) score += 3;
      if (score > bestScore) {
        best = el as HTMLElement;
        bestScore = score;
      }
    }
  }
  return best;
}

/** 이름표 바로 뒤에 같은 값을 바꾸는 막대가 따로 있으면 함께 두른다 */
function withSlider(label: HTMLElement): Target {
  const key = label.querySelector<HTMLElement>('[data-key]')?.dataset.key;
  const after = label.nextElementSibling as HTMLElement | null;
  return key && after?.matches(`input[type="range"][data-key="${key}"]`) ? [label, after] : label;
}

/** 찾은 글에서 짚을 조작: 단추·고르기·이름표 전체, 제목이면 그 묶음 */
export function controlOf(el: HTMLElement): Target {
  const select = el.closest<HTMLElement>('select');
  if (select) return select.closest<HTMLElement>('label') ?? select;
  const summary = el.closest<HTMLElement>('summary');
  if (summary) return summary.closest<HTMLElement>('details') ?? summary;
  const control = el.closest<HTMLElement>(CONTROL);
  if (control) return control;
  const label = el.closest<HTMLElement>('label');
  if (label) return withSlider(label);
  if (/^(H[1-6]|LEGEND)$/.test(el.tagName)) {
    const box = el.closest<HTMLElement>('section, fieldset, details');
    if (box && box.getBoundingClientRect().height < innerHeight * 0.6) return box;
  }
  return el;
}

export interface GuideHost {
  /** 'stage' 같은 화면 부분. 없으면 null */
  part(name: Exclude<GuideSpot, null | `=${string}`>): HTMLElement | null;
  /** 이름을 찾을 곳: 보이는 작업 화면, 보이는 시간 막대, 위쪽 막대 */
  scope(): Element[];
  /** 접힌 패널 안에 있으면 패널을 연다 */
  reveal(el: HTMLElement): void;
  /** [수업 모드] 갈 수 있는 활동인가 */
  allowed(screen: string): boolean;
  go(screen: string): void;
}

const KEY = 'bhnb.guide.closed';
/** 받침이 있으면 '은', 없으면 '는' */
const topic = (word: string) => {
  const c = word.charCodeAt(word.length - 1) - 0xac00;
  return c >= 0 && c < 11172 && c % 28 ? '은' : '는';
};
const missing = (names: string[]) =>
  (names.length ? `‘${names[0]}’${topic(names[0])} 아직 화면에 없어요. ` : '아직 화면에 없어요. ') + '앞의 할 일을 먼저 해 보세요.';

/** 화면 위의 할 일 줄. 질문은 늘 보이고, 세 단계는 접을 수 있다. 단계를 누르면 그곳을 짚는다 */
export function setupGuide(bar: HTMLElement, host: GuideHost): { show(screen: string): void; point(i: number): void } {
  const ask = h('h2', { class: 'guide-ask' });
  const steps = h('ol', { class: 'guide-steps', id: 'guide-steps' });
  const nextButton = h('button', { type: 'button', class: 'plain guide-next-button' }) as HTMLButtonElement;
  const next = h('li', { class: 'guide-next' }, nextButton);
  const toggle = h('button', { type: 'button', class: 'plain guide-toggle', 'aria-controls': 'guide-steps' });
  bar.append(ask, steps, toggle);
  const phone = matchMedia('(max-width: 679px)');
  let closed = phone.matches;
  try {
    const saved = localStorage.getItem(KEY);
    if (saved) closed = saved === '1';
  } catch {
    /* 저장이 막혀 있으면 기본값 */
  }
  const sync = () => {
    steps.hidden = closed;
    toggle.setAttribute('aria-expanded', String(!closed));
    toggle.textContent = closed ? '할 일 보기' : '접기';
  };
  toggle.addEventListener('click', () => {
    closed = !closed;
    try {
      localStorage.setItem(KEY, closed ? '1' : '0');
    } catch {
      /* 이번에만 */
    }
    sync();
  });
  sync();

  let shownScreen = '';
  let shownTheme = theme();
  let current: Guide | undefined;
  let following: Activity | null = null;
  nextButton.addEventListener('click', () => following && host.go(following.id));

  /** i번째 할 일이 가리키는 곳을 짚는다 */
  function point(g: Guide, i: number, from: HTMLElement): void {
    const text = hueWords(g.steps[i]);
    const scope = host.scope();
    const names = stepNames(text);
    let found = names.map((n) => findNamed(n, scope)).filter((x): x is HTMLElement => !!x);
    const at = g.at?.[i];
    if (!found.length && at) {
      const el = at.startsWith('=') ? findNamed(at.slice(1), scope) : host.part(at as Exclude<GuideSpot, null | `=${string}`>);
      if (el) found = [el];
    }
    for (const el of found) host.reveal(el);
    pointAt(found.map(controlOf), `${i + 1}. ${text.replace(/[[\]]/g, '')}`, from, missing(names));
  }

  return {
    point(i) {
      const g = current;
      if (!g) return;
      const from = steps.querySelectorAll<HTMLElement>('.guide-step')[i];
      point(g, i, shown(from) ? from : bar);
    },
    show(screen) {
      const g = guideFor(screen, host.allowed);
      const same = shownScreen === screen && shownTheme === theme() && current?.steps[2] === g?.steps[2];
      shownTheme = theme();
      current = g;
      bar.hidden = !g;
      if (screen !== shownScreen) clearSpot();
      if (!g) {
        shownScreen = '';
        return;
      }
      following = nextActivity(screen);
      next.hidden = !following || !host.allowed(following.id);
      if (same) return;
      shownScreen = screen;
      ask.textContent = g.ask;
      const items = g.steps.map((s, i) => {
        const b = h('button', { type: 'button', class: 'guide-step', title: '눌러서 어디인지 보기' }, ...stepText(s));
        b.addEventListener('click', () => point(g, i, b));
        return h('li', {}, b);
      });
      if (following) {
        nextButton.textContent = g.next ?? `다음: ${following.label}`;
        nextButton.title = GUIDES[following.id].ask;
      }
      // '다음'을 키보드로 눌렀으면 초점이 그 자리에 남게, 다음 단추는 그대로 두고 앞의 할 일만 바꾼다
      for (const li of [...steps.children]) if (li !== next) li.remove();
      if (!next.parentElement) steps.append(next);
      next.before(...items);
    },
  };
}
