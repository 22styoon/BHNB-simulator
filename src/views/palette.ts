// 하늘 그림(SkyView, SphereRenderer, SpaceView)이 함께 쓰는 색. 두 벌이 있고 [색 반전] 단추(ui/theme.ts)로 바꾼다.
//
// 종이(paper): 흰 종이에 별을 검은 점으로 찍은 관측용 성도. 화면의 색(style.css)과 같은 세 가지로 시작한다.
//   배경 = 종이, 글자·별·자오선 = 먹, 강조(진분홍) = 지금 고른 것 하나.
//   그림 속에서만 두 가지를 더 쓴다. 장식이 아니라 "무엇을 기준으로 잰 값인가"를 가르는 색이다.
//   주황 = 지평좌표(지평선, 방위각, 고도) · 파랑 = 적도좌표(천구 적도, 적경, 적위)
//   같은 무리 안에서는 선 모양으로 나눈다: 기준선은 가는 선, 기준선을 따라 잰 각은 굵은 한 줄,
//   기준선에서 위아래로 잰 각은 겹줄. 점선은 천구 뒤쪽을 뜻하므로 다른 뜻으로 쓰지 않는다.
//   주황과 파랑은 적록 색각 이상에서도 갈린다. 종이 위 대비: 주황 4.9:1, 파랑 5.8:1.
// 밤(night): 종이 성도로 바꾸기 전에 쓰던 짙은 남색 하늘. 색의 뜻과 선 모양은 종이와 똑같고, 같은 색을 밝게 한 것이다.
//
// 바꾸면 여기서 내보낸 값이 그 자리에서 바뀐다(ES 모듈의 살아 있는 연결). 그래서 그릴 때마다 읽어야 하고,
// 상수나 재질에 옮겨 적은 색은 onPalette로 다시 칠한다. 저장하는 그림과 활동지는 withPaper로 늘 종이 색을 쓴다.
import { FONT_STACK } from '../charts/svg';
import type { BodyId } from '../engine/ephemeris';

export type Theme = 'paper' | 'night';

const PAPER_HUES = {
  INK: '#15171a',
  PAPER_BG: '#fafaf7',
  ACCENT: '#b0125b',
  /** 지평좌표 무리 */
  HORIZONTAL: '#b84c00',
  /** 적도좌표 무리 */
  EQUATORIAL: '#0062b8',
  /** 태양과 황도 */
  SOLAR: '#946600',
  /** 종이 위의 보조 선과 옅은 글자 (style.css의 --muted, --border, --line, --surface와 같게) */
  MUTED: '#5e6061',
  BORDER: '#888989',
  LINE: '#d1d1cf',
  SURFACE: '#ececea',
};
const NIGHT_HUES: typeof PAPER_HUES = {
  INK: '#f1f3ed',
  PAPER_BG: '#06121f',
  ACCENT: '#ff5fa8',
  HORIZONTAL: '#ffa94d',
  EQUATORIAL: '#6ab8ff',
  SOLAR: '#ffd84a',
  MUTED: '#abc0cd',
  BORDER: '#64808f',
  LINE: '#283e4c',
  SURFACE: '#1b3342',
};

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
/** 불투명한 색(#rrggbb)에 투명도를 준다 */
export const fade = (hex: string, alpha: number): string => `rgba(${channels(hex).join(',')},${alpha})`;

/** 색들에서 그림의 부분마다 쓰는 색을 뽑는다. 두 벌이 같은 꼴이라야 하나를 빠뜨리지 않는다 */
const paperScene = (h: typeof PAPER_HUES) => ({
  bg: h.PAPER_BG,
  /** 천구 모형의 안쪽과 둘레 */
  shell: '#ffffff',
  shellEdge: h.INK,
  /** 지평면 원판 [땅을 켰을 때, 껐을 때]. 천구 안쪽에 먹을 5%, 2% 얹은 색이고, 그 위에 놓인 글자의 둘레에도 쓴다 */
  plane: ['#f3f3f4', '#fafafa'],
  sphereGrid: fade(h.INK, 0.22),
  sphereConst: fade(h.INK, 0.28),
  horizon: h.HORIZONTAL,
  equator: h.EQUATORIAL,
  meridian: h.INK,
  ecliptic: h.SOLAR,
  /** 별을 제 색(B−V)으로 찍는가. 종이에서는 먹으로 찍는다 */
  starHues: false,
  /** 태양·달·행성의 원판. 별과 헷갈리지 않게 먹 테두리를 두른다 */
  body: {
    Sun: { fill: '#f2b705' },
    Moon: { fill: '#ffffff' },
    Mercury: { fill: '#b5a797' },
    Venus: { fill: '#f3e3a4' },
    Mars: { fill: '#d9532c' },
    Jupiter: { fill: '#d9ab74' },
    Saturn: { fill: '#d3b64f' },
  } satisfies Record<BodyId, { fill: string }>,
  /** 달의 [어두운 쪽, 밝은 쪽] */
  moon: [h.MUTED, '#ffffff'],
  /** 좌표 호: 방위각, 고도, 적경, 적위. sel은 고른 천체 */
  arcs: { az: h.HORIZONTAL, alt: h.HORIZONTAL, ra: h.EQUATORIAL, dec: h.EQUATORIAL, sel: h.ACCENT },
  hourCircle: fade(h.EQUATORIAL, 0.45),

  /** 평평한 하늘 지도의 바탕: 밤, 박명, 낮 */
  night: [250, 250, 247],
  dusk: [233, 238, 242],
  noon: [212, 226, 238],
  /** 좌표 격자. 별자리 선(0.38)과 별의 궤적보다 옅어야 하늘이 먼저 읽힌다 */
  grid: fade(h.INK, 0.26),
  /** 테두리 눈금에서 그림을 가로지르는 선 (격자를 켜지 않았을 때) */
  scaleLine: fade(h.INK, 0.15),
  /** 하늘 지도의 별자리 선. 황도를 보는 화면에서는 황도 12궁을 도드라지게 한다 */
  constLine: { ink: h.INK, plain: 0.38, zodiac: 0.6 },
  starTrail: fade(h.INK, 0.75),
  /** 행성이 역행하는 동안의 길, 순행하는 동안의 길 */
  retro: h.ACCENT,
  prograde: h.INK,
  parallax: h.ACCENT,
  /** 땅 (켰을 때, 껐을 때) */
  ground: 'rgb(233,233,229)',
  groundOff: fade(h.INK, 0.05),
  /** [미션] 하늘의 반쪽을 칠하는 빗금 */
  hatch: '#c6c6c4',
  /** 고도 그래프에서 밤, 박명, 낮에 먹을 얹는 진하기. 밤이 가장 어둡게 */
  dayparts: [0.14, 0.06, 0],

  /** 지구본: 바다, 땅, 해안선 */
  sea: '#e6edf0',
  land: '#bfc0bc',
  coast: h.INK,
  /** 북극 위에서 본 지구의 [낮 쪽, 밤 쪽] */
  globe: ['#ffffff', h.LINE],
  /** 사출동공 그림의 [눈동자, 거기에 닿는 빛] */
  pupil: [h.INK, h.PAPER_BG],
  /** 우주 시점: 천체의 밤 쪽에 덧칠하는 색과 천체의 테두리 */
  shade: h.INK,
  limb: h.INK,

  /** 3D 망원경: 흰 부품의 테두리, 그림자 [색, 진하기], 부품을 늘어놓는 천, 비추는 빛 [색, 세기] */
  edge: h.INK,
  shadow: [h.INK, 0.2] as [string, number],
  mat: '#e2e2df',
  lamp: ['#ffffff', 2.2] as [string, number],
  rim: ['#ffffff', 1.1] as [string, number],
});
type Scene = ReturnType<typeof paperScene>;
const nightScene = (h: typeof PAPER_HUES): Scene => ({
  ...paperScene(h),
  shell: '#0d1a2c',
  shellEdge: '#7288a8',
  plane: ['#17353f', '#112534'],
  sphereGrid: 'rgba(160,190,255,0.32)',
  sphereConst: 'rgba(140,175,235,0.42)',
  starHues: true,
  body: {
    Sun: { fill: '#ffd84a' },
    Moon: { fill: '#f2f0e6' },
    Mercury: { fill: '#c9b8a6' },
    Venus: { fill: '#fff2c4' },
    Mars: { fill: '#ff7a4d' },
    Jupiter: { fill: '#f0d2a8' },
    Saturn: { fill: '#e8d27a' },
  },
  moon: ['#2b2b30', '#f2f0e6'],
  night: [6, 18, 31],
  dusk: [40, 52, 100],
  noon: [66, 122, 186],
  grid: 'rgba(160,190,255,0.28)',
  scaleLine: 'rgba(160,190,255,0.16)',
  constLine: { ink: '#83bddb', plain: 0.53, zodiac: 0.8 },
  starTrail: 'rgba(200,220,255,0.7)',
  ground: 'rgb(15,43,49)',
  groundOff: 'rgba(52,133,123,0.14)',
  hatch: '#3d566b',
  dayparts: [0, 0.07, 0.17],
  sea: '#326ba3',
  land: '#78c1af',
  coast: '#0b2436',
  globe: ['#3f6076', '#0b1a29'],
  pupil: [h.SURFACE, h.INK],
  shade: '#030a14',
  limb: '#8fb0c4',
  edge: '#0a1826',
  shadow: ['#000000', 0.45],
  mat: '#24404f',
  lamp: ['#fff1dc', 2.6],
  rim: ['#9fd0e6', 1.6],
});

/** 종이 색. 화면의 색을 바꿔도 그대로라야 하는 성도와 활동지(charts/star-chart.ts)가 쓴다 */
export const PRINTED = { ...PAPER_HUES, ...paperScene(PAPER_HUES) };
const SETS = {
  paper: { hues: PAPER_HUES, scene: paperScene(PAPER_HUES) },
  night: { hues: NIGHT_HUES, scene: nightScene(NIGHT_HUES) },
};

export let { INK, PAPER_BG, ACCENT, HORIZONTAL, EQUATORIAL, SOLAR, MUTED, BORDER, LINE, SURFACE } = PAPER_HUES;
/** 그림의 부분마다 쓰는 색 (이름은 종이지만 밤에는 밤의 색이 들어 있다) */
export const PAPER: Scene = { ...SETS.paper.scene };

/**
 * 사진과 접안 시야 위에 얹는 표시. 사진은 실제처럼 어두우므로 종이의 먹 대신 흰색을,
 * 진분홍 대신 같은 색을 밝게 한 분홍을 쓴다. 뜻은 같다: 흰색 = 재는 자와 이름, 분홍 = 지금 볼 것 하나.
 * 사진은 [색 반전]을 눌러도 바뀌지 않으므로 이 색도 한 벌이다.
 */
export const ON_PHOTO = { ink: '#ffffff', muted: 'rgba(255,255,255,0.72)', faint: 'rgba(255,255,255,0.32)', accent: '#ff5fa8', halo: 'rgba(0,0,0,0.75)' } as const;

// 색수차를 보이는 곳(확대 그림, 접안 시야의 밝기 그래프)의 색은 빛의 색이다. psf.ts의 세 파장(R 630, G 550, B 460 nm)에 대응하고,
// 바탕 위에서 4.5:1을 넘게 골랐다.
const RAYS = {
  paper: { red: '#cf2a1b', green: '#1b7a34', blue: '#2458d3' },
  night: { red: '#ff6b5e', green: '#4fc873', blue: '#6d9bff' },
};
export const LIGHT = { ...RAYS.paper };

let current: Theme = 'paper';
export const theme = (): Theme => current;

function fill(next: Theme): void {
  current = next;
  ({ INK, PAPER_BG, ACCENT, HORIZONTAL, EQUATORIAL, SOLAR, MUTED, BORDER, LINE, SURFACE } = SETS[next].hues);
  Object.assign(PAPER, SETS[next].scene);
  Object.assign(LIGHT, RAYS[next]);
}

const listeners: (() => void)[] = [];
/** 색을 바꾼 뒤에 부른다: 미리 만들어 둔 재질을 다시 칠하고 화면을 다시 그리는 자리 */
export const onPalette = (repaint: () => void): void => void listeners.push(repaint);

/** 화면의 색을 바꾼다. 화면 요소의 색(style.css)은 html의 data-theme을 따른다 */
export function setTheme(next: Theme): void {
  if (next === current) return;
  fill(next);
  for (const repaint of listeners) repaint();
}

/** 저장할 그림은 화면의 색과 상관없이 종이 색으로 그린다. draw는 기다림 없이 끝나야 한다 */
export function withPaper<T>(draw: () => T): T {
  const now = current;
  fill('paper');
  try {
    return draw();
  } finally {
    fill(now);
  }
}

/** 색을 바탕에 묽게 섞은 값. 겹치는 자리가 진해지지 않아야 할 때 투명도 대신 쓴다 */
export function thin(color: string, k: number): string {
  const paper = channels(PAPER_BG);
  return '#' + channels(color).map((c, i) => Math.round(paper[i] + (c - paper[i]) * k).toString(16).padStart(2, '0')).join('');
}

/** 글에 적힌 선의 색 이름을 지금 화면의 색에 맞춘다. 글은 종이 색으로 적어 둔다 */
export const hueWords = (text: string): string =>
  current === 'paper' ? text : text.replace(/검은/g, '흰').replace(/진분홍/g, '분홍').replace(/황토색/g, '노란색');

export const MAP_FONT = FONT_STACK;

/** 그림 속 글자의 글꼴 */
export const mapFont = (px: number, bold?: boolean) => `${bold ? 700 : 400} ${px}px ${MAP_FONT}`;

/** 바탕색 테두리(굵기 width의 절반)를 두른 글자. 선이 글자를 뚫고 지나가지 않게 한다 */
export function haloText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, halo: string, width = 3.5): void {
  ctx.strokeStyle = halo;
  ctx.lineWidth = width;
  ctx.lineJoin = 'round';
  // 글자를 옅게 써도 둘레는 바탕색 그대로여야 선이 가려진다
  const alpha = ctx.globalAlpha;
  ctx.globalAlpha = 1;
  ctx.strokeText(text, x, y);
  ctx.lineJoin = 'miter';
  ctx.globalAlpha = alpha;
  ctx.fillText(text, x, y);
}
