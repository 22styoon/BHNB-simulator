import { sphToVec, type Vec3 } from './coords';
import raw from '../data/sky-data.json';

export interface Star {
  ra: number;
  dec: number;
  mag: number;
  bv: number;
  hip: number;
  /** J2000 적도 단위 벡터 */
  v: Vec3;
  name?: string;
}

export interface ConstellationLine {
  id: string;
  lines: Vec3[][];
}

export interface ConstellationName {
  id: string;
  ko: string;
  v: Vec3;
  rank: number;
}

/** 히파르코스 번호 → 한국어 이름 (교과서에 자주 나오는 별) */
export const STAR_NAMES: Record<number, string> = {
  11767: '북극성',
  32349: '시리우스',
  30438: '카노푸스',
  71683: '알파 센타우리',
  69673: '아크투루스',
  91262: '베가(직녀성)',
  97649: '알타이르(견우성)',
  102098: '데네브',
  24608: '카펠라',
  24436: '리겔',
  27989: '베텔게우스',
  37279: '프로키온',
  21421: '알데바란',
  37826: '폴룩스',
  65474: '스피카',
  80763: '안타레스',
  49669: '레굴루스',
  113368: '포말하우트',
  104214: '백조자리 61',
};

const data = raw as unknown as {
  stars: [number, number, number, number, number][];
  lines: { id: string; lines: [number, number][][] }[];
  names: { id: string; ko: string; ra: number; dec: number; rank: number }[];
};

export const STARS: Star[] = data.stars.map(([ra, dec, mag, bv, hip]) => ({
  ra,
  dec,
  mag,
  bv,
  hip,
  v: sphToVec(ra, dec),
  name: STAR_NAMES[hip],
}));

export const CONSTELLATION_LINES: ConstellationLine[] = data.lines.map((c) => ({
  id: c.id,
  lines: c.lines.map((l) => l.map(([ra, dec]) => sphToVec(ra, dec))),
}));

export const CONSTELLATION_NAMES: ConstellationName[] = data.names.map((n) => ({
  id: n.id,
  ko: n.ko,
  v: sphToVec(n.ra, n.dec),
  rank: n.rank,
}));

/** 황도 12궁 별자리 약자 */
export const ZODIAC = ['Ari', 'Tau', 'Gem', 'Cnc', 'Leo', 'Vir', 'Lib', 'Sco', 'Sgr', 'Cap', 'Aqr', 'Psc'];

/** B−V 색지수 → 별 색 */
export function bvToColor(bv: number): string {
  const t = Math.max(-0.4, Math.min(2, bv));
  // 파랑-흰색-노랑-주황-빨강 보간
  const stops: [number, [number, number, number]][] = [
    [-0.4, [155, 176, 255]],
    [0.0, [202, 215, 255]],
    [0.4, [248, 247, 255]],
    [0.8, [255, 244, 234]],
    [1.2, [255, 210, 161]],
    [1.6, [255, 190, 127]],
    [2.0, [255, 160, 100]],
  ];
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0]) {
      const [t0, c0] = stops[i - 1];
      const [t1, c1] = stops[i];
      const f = (t - t0) / (t1 - t0);
      const c = c0.map((x, k) => Math.round(x + (c1[k] - x) * f));
      return `rgb(${c[0]},${c[1]},${c[2]})`;
    }
  }
  return 'rgb(255,160,100)';
}
