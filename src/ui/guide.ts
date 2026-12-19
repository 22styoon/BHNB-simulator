// 화면마다 "무엇을 알아보는 곳인지"(질문)와 "할 일 세 가지". 활동 고르기, 화면 위의 할 일 줄, 사용 안내가 함께 쓴다.
// 화면에 있는 단추 이름은 [ ]로 적는다. 이름이 실제 화면과 같은지는 npm run check:classroom이 확인한다.
import { h } from './dom';

export interface Guide {
  ask: string;
  steps: [string, string, string];
  /** 한 일이 기록으로 남는 활동 */
  records?: boolean;
}

export const GUIDES: Record<string, Guide> = {
  free: {
    ask: '오늘 밤하늘에는 무엇이 보일까?',
    steps: ['왼쪽 하늘을 끌어 둘러보세요', '별이나 행성을 눌러 고르세요', '[망원경으로 보기]를 눌러 크게 보세요'],
  },
  celestial: {
    ask: '별이 어디 있는지 어떻게 말할까?',
    steps: ['천구를 끌어 돌려 보세요', '별을 눌러 주황 호(방위각)와 빨간 호(고도)를 읽으세요', '[관찰자 하늘]로 바꿔 같은 별을 찾으세요'],
  },
  equatorial: {
    ask: '시간이 지나도 바뀌지 않는 별의 주소가 있을까?',
    steps: ['별을 눌러 하늘색 호(적경)와 연두색 호(적위)를 읽으세요', '[둘 다]를 눌러 방위각·고도와 비교하세요', '아래 탐구 질문에 답해 보세요'],
  },
  diurnal: {
    ask: '별은 밤새 어디로 움직일까?',
    steps: ['별이 어느 쪽으로 도는지 보세요', '[동], [남], [서]를 눌러 다른 하늘과 비교하세요', '위쪽 장소를 눌러 북극점이나 적도로 가 보세요'],
  },
  sun: {
    ask: '태양은 1년 동안 어느 별자리를 지나갈까?',
    steps: ['태양이 별자리 사이를 어느 쪽으로 가는지 보세요', '아래 재생 단추로 멈추고 별자리 이름을 읽으세요', '우주 시점에서 지구와 태양을 잇는 선을 따라가세요'],
  },
  parallax: {
    ask: '별까지의 거리는 어떻게 잴까?',
    steps: ['별이 1년 동안 그리는 모양을 보세요', '[대상 별]을 더 먼 별로 바꾸세요', '모양의 크기와 거리를 비교하세요'],
  },
  retro: {
    ask: '행성은 왜 가끔 거꾸로 갈까?',
    steps: ['지나간 길의 색이 바뀌는 곳을 찾으세요', '거기서 멈추고 우주 시점의 지구와 행성을 보세요', '[행성]을 바꿔 다시 비교하세요'],
  },
  'B/bench': {
    ask: '렌즈는 어디에 상을 만들까?',
    steps: ['초록색 물체를 좌우로 끌어 보세요', '상이 커지거나 뒤집히는 곳을 찾으세요', '[광학 소자]를 거울이나 오목 렌즈로 바꾸세요'],
  },
  'B/assembly': {
    ask: '망원경 안에서 빛은 어떤 길로 갈까?',
    steps: ['망원경을 바꿔 빛의 길을 비교하세요', '[초점 조절]을 움직여 빛이 모이는 곳을 보세요', '아래 배율과 실시야가 어떻게 바뀌는지 읽으세요'],
  },
  'B/build': {
    ask: '망원경은 어떤 순서로 조립할까?',
    steps: ['부품을 끌어 빛나는 자리에 놓으세요', '빛나는 나사를 눌러 조이세요', '다 되면 [움직이기]에서 균형을 맞추세요'],
    records: true,
  },
  'B/eyepiece': {
    ask: '망원경으로 보면 무엇이 달라질까?',
    steps: ['[대상]에서 볼 천체를 고르세요', '망원경과 접안렌즈를 바꿔 비교하세요', '[관측 과제]를 골라 예측하고 확인하세요'],
    records: true,
  },
  'C/plan': {
    ask: '언제 찍어야 잘 찍힐까?',
    steps: ['[대상]을 고르세요', '대상은 높고 태양은 낮은 시간을 찾으세요', '[장비 설정]으로 넘어가세요'],
  },
  'C/gear': {
    ask: '어떤 망원경과 카메라를 쓸까?',
    steps: ['구경과 초점거리를 바꿔 보세요', '별이 화소 몇 개를 차지하는지 읽으세요', '[노출 설정]으로 넘어가세요'],
  },
  'C/expose': {
    ask: '몇 초씩, 몇 장을 찍을까?',
    steps: ['[한 장의 노출]과 [촬영 장수]를 정하세요', '주황색(포화)이 보이면 노출을 줄이세요', '[촬영하기]를 누르세요'],
  },
  'C/calibrate': {
    ask: '사진의 얼룩은 어떻게 지울까?',
    steps: ['왼쪽 원본에서 줄과 얼룩을 찾으세요', '보정을 하나씩 껐다 켜며 비교하세요', '[스태킹]으로 넘어가세요'],
  },
  'C/stack': {
    ask: '여러 장을 합치면 무엇이 좋아질까?',
    steps: ['합성 장수를 1장부터 늘려 보세요', '두 사진의 배경 잡음을 비교하세요', '[구경 측광]으로 넘어가세요'],
  },
  'C/measure': {
    ask: '사진에서 별의 밝기를 어떻게 잴까?',
    steps: ['사진 속 별을 눌러 노란 원을 맞추세요', '[측정값 기록]을 누르세요', '노출을 바꿔 다시 찍고 비교하세요'],
    records: true,
  },
  'D/duration': {
    ask: '별은 하루에 몇 시간이나 떠 있을까?',
    steps: ['[천체 적위]를 바꿔 보세요', '지평선 위에 있는 시간을 읽으세요', '[관측자 위도]를 바꿔 다시 비교하세요'],
  },
  'D/sidereal-solar-day': {
    ask: '지구가 한 바퀴 돌면 꼭 하루일까?',
    steps: ['오른쪽 질문에 먼저 예측해 보세요', '아래 재생 단추를 눌러 한 바퀴 돌려 보세요', '태양이 다시 정면에 올 때까지 이어서 재생하세요'],
  },
  'D/field-rotation': {
    ask: '별을 따라가며 찍는데 왜 사진이 돌아갈까?',
    steps: ['둘레의 별이 어떻게 찍힐지 예측하세요', '아래 재생 단추를 누르거나 노출을 늘리세요', '두 가대의 사진을 비교하세요'],
  },
  'D/orion-depth': {
    ask: '별자리의 별들은 정말 나란히 있을까?',
    steps: ['가장 가까운 별과 먼 별을 예측하세요', '아래 재생 단추를 눌러 지구를 떠나세요', '그림을 끌어 돌려 거리를 보세요'],
    records: true,
  },
  'D/star-chart': {
    ask: '계절마다 한밤중에 보이는 별자리는 왜 다를까?',
    steps: ['아래 막대를 움직여 계절을 바꿔 보세요', '자오선에 걸린 적경이 어떻게 바뀌는지 읽으세요', '[네 계절 비교]에서 성도 A~D의 계절을 맞혀 보세요'],
  },
};

/** '[단추]'를 굵게 */
export function stepText(text: string): (Node | string)[] {
  return text.split(/(\[[^\]]+\])/).filter(Boolean).map((t) => (t.startsWith('[') ? h('b', {}, t.slice(1, -1)) : t));
}

const KEY = 'bhnb.guide.closed';

/** 화면 위의 할 일 줄. 질문은 늘 보이고, 세 단계는 접을 수 있다 */
export function setupGuide(bar: HTMLElement): { show(screen: string): void } {
  const ask = h('strong', { class: 'guide-ask' });
  const steps = h('ol', { class: 'guide-steps', id: 'guide-steps' });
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
  let shown = '';
  return {
    show(screen) {
      const g = GUIDES[screen];
      bar.hidden = !g;
      if (!g || shown === screen) return;
      shown = screen;
      ask.textContent = g.ask;
      steps.replaceChildren(...g.steps.map((s) => h('li', {}, h('span', {}, ...stepText(s)))));
    },
  };
}
