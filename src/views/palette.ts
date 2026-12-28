// 하늘 그림(SkyView, SphereRenderer, SpaceView)이 함께 쓰는 색.
//
// PAPER: 흰 종이에 별을 검은 점으로 찍은 관측용 성도. 화면의 색(style.css)과 같은 세 가지로 시작한다.
//   배경 = 종이, 글자·별·자오선 = 먹, 강조(진분홍) = 지금 고른 것 하나.
//   그림 속에서만 두 가지를 더 쓴다. 장식이 아니라 "무엇을 기준으로 잰 값인가"를 가르는 색이다.
//   주황 = 지평좌표(지평선, 방위각, 고도) · 파랑 = 적도좌표(천구 적도, 적경, 적위)
//   같은 무리 안에서는 선 모양으로 나눈다: 기준선은 가는 선, 기준선을 따라 잰 각은 굵은 한 줄,
//   기준선에서 위아래로 잰 각은 겹줄. 점선은 천구 뒤쪽을 뜻하므로 다른 뜻으로 쓰지 않는다.
//   주황과 파랑은 적록 색각 이상에서도 갈린다. 종이 위 대비: 주황 4.9:1, 파랑 5.8:1.
import { FONT_STACK } from '../charts/svg';
import type { BodyId } from '../engine/ephemeris';

export const INK = '#15171a';
export const PAPER_BG = '#fafaf7';
export const ACCENT = '#b0125b';
/** 지평좌표 무리 */
export const HORIZONTAL = '#b84c00';
/** 적도좌표 무리 */
export const EQUATORIAL = '#0062b8';
/** 태양과 황도 */
export const SOLAR = '#946600';
/** 종이 위의 보조 선과 옅은 글자 (style.css의 --muted, --border, --line, --surface와 같게) */
export const MUTED = '#5e6061';
export const BORDER = '#888989';
export const LINE = '#d1d1cf';
export const SURFACE = '#ececea';

/**
 * 사진과 접안 시야 위에 얹는 표시. 사진은 실제처럼 어두우므로 종이의 먹 대신 흰색을,
 * 진분홍 대신 같은 색을 밝게 한 분홍을 쓴다. 뜻은 같다: 흰색 = 재는 자와 이름, 분홍 = 지금 볼 것 하나.
 */
export const ON_PHOTO = { ink: '#ffffff', muted: 'rgba(255,255,255,0.72)', faint: 'rgba(255,255,255,0.32)', accent: '#ff5fa8', halo: 'rgba(0,0,0,0.75)' } as const;

export const PAPER = {
  bg: PAPER_BG,
  /** 천구 모형의 안쪽과 둘레 */
  shell: '#ffffff',
  shellEdge: INK,
  /** 지평면 원판 [땅을 켰을 때, 껐을 때]. 천구 안쪽에 먹을 5%, 2% 얹은 색이고, 그 위에 놓인 글자의 둘레에도 쓴다 */
  plane: ['#f3f3f4', '#fafafa'],
  sphereGrid: 'rgba(21,23,26,0.22)',
  sphereConst: 'rgba(21,23,26,0.28)',
  horizon: HORIZONTAL,
  equator: EQUATORIAL,
  meridian: INK,
  ecliptic: SOLAR,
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
  moon: [MUTED, '#ffffff'],
  /** 좌표 호: 방위각, 고도, 적경, 적위. sel은 고른 천체 */
  arcs: { az: HORIZONTAL, alt: HORIZONTAL, ra: EQUATORIAL, dec: EQUATORIAL, sel: ACCENT },
  hourCircle: 'rgba(0,98,184,0.45)',

  /** 평평한 하늘 지도의 바탕: 밤, 박명, 낮 */
  night: [250, 250, 247],
  dusk: [233, 238, 242],
  noon: [212, 226, 238],
  /** 좌표 격자. 별자리 선(0.38)과 별의 궤적보다 옅어야 하늘이 먼저 읽힌다 */
  grid: 'rgba(21,23,26,0.26)',
  /** 테두리 눈금에서 그림을 가로지르는 선 (격자를 켜지 않았을 때) */
  scaleLine: 'rgba(21,23,26,0.15)',
  starTrail: 'rgba(21,23,26,0.75)',
  /** 행성이 역행하는 동안의 길, 순행하는 동안의 길 */
  retro: ACCENT,
  prograde: INK,
  parallax: ACCENT,
  /** 땅 (켰을 때, 껐을 때) */
  ground: 'rgb(233,233,229)',
  groundOff: 'rgba(21,23,26,0.05)',
};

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
