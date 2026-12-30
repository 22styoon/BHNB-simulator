// 첫 화면의 '오늘 밤 9시 서울 하늘': 지평선까지 다 담은 둥근 성도. 별도 달도 행성도 그 시각으로 계산한 자리다.
// 성도 만들기(charts/star-chart.ts)와 같은 장면을 쓰되, 작은 그림이라 눈금은 방위만 두고 먹 한 가지로 그린다.
import { PARALLAX_STARS, BODY_INFO, PLANETS, computeSky, type SkySnapshot } from '../engine/ephemeris';
import { DEG, add, eqToHorVec, scale, unit } from '../engine/coords';
import { DEFAULT_LOCATION } from '../engine/locations';
import { chartScene, horizonXY, type ChartLayers, type XY } from '../engine/star-chart';
import { textWidth } from '../charts/star-chart';
import { el, num, pathD, text } from '../charts/svg';

/** 글자는 어느 화면에서나 이 크기(px)다. 그림이 작아져도 글자는 줄지 않게, 놓일 크기를 받아 그 크기로 그린다 */
const FONT = 13;
/** 지평선 바깥에 방위 눈금과 글자가 들어갈 자리 */
const MARGIN = 21;
const MAG_LIMIT = 4.5;
/** 이름을 적는 밝은 별의 수 */
const NAMED = 7;
/** 이 등급까지의 별은 이름으로 가리지 않는다. 오리온자리의 허리띠와 어깨, 발이 모두 든다 */
const KEEP = 2.5;
/** 달과 행성처럼 떠 있으면 반드시 이름을 적는 별: 겨울의 대삼각형, 그리고 여름 남쪽 하늘의 안타레스 */
const ALWAYS = ['시리우스', '베텔게우스', '프로키온', '안타레스'];
/** 이름을 빼는 값. 자리의 값이 이보다 크면 (이음줄이 너무 길거나 다른 것을 많이 가리면) 적지 않는 편이 낫다. 밝은 별일수록 크다 */
const skipCost = (mag: number): number => 16 - 4 * mag;
/** 이름을 놓는 차례를 바꿔 보는 횟수 */
const TRIES = 40;
const LAYERS: ChartLayers = {
  lines: true, conNames: false, starNames: false, altaz: true, radec: false, equator: false, ecliptic: false, meridian: false,
  sun: false, below: false, bodies: true,
};

export interface Tonight {
  svg: string;
  /** 그림에 이름을 적은 것: 달, 행성, 밝은 별 차례 */
  names: string[];
  /** 행성이 떠 있는가. 범례에 행성 표시를 넣을지 정한다 */
  planets: boolean;
}

/** 그날 한국 시각 밤 9시 (UTC 12시) */
export const nineTonight = (day: Date): number => Date.UTC(day.getFullYear(), day.getMonth(), day.getDate(), 12);

/** 별의 반지름 (그림의 폭이 300px일 때). 4.5등급이 겨우 보이고 0등급이 또렷하게 */
export const dotRadius = (mag: number): number => Math.max(0.5, 0.55 * (5.3 - mag));
/** 행성을 나타내는 빈 동그라미의 반지름 (위와 같음) */
const RING = 2.8;

const svgOf = (w: number, h: number, body: string[]): string =>
  el('svg', { xmlns: 'http://www.w3.org/2000/svg', width: w, height: h, viewBox: `0 0 ${w} ${h}`, 'aria-hidden': 'true', focusable: 'false' }, body);

/** 범례: 등급마다 점의 크기, 행성이 떠 있으면 행성 표시도. 폭이 size인 성도 옆에 같은 배율로 놓는다 */
export function dotKey(size: number, planets: boolean): string {
  const k = size / 300, h = 28, step = 22;
  const label = (x: number, t: string, anchor?: string) => text(x, h - 3, t, { 'text-anchor': anchor, 'font-size': FONT });
  const out = [0, 1, 2, 3, 4].map((mag) => {
    const x = 5 + mag * step;
    return el('circle', { class: 'sky-dot', cx: x, cy: 5, r: dotRadius(mag) * k }) + label(x, String(mag), 'middle');
  });
  out.push(label(100, '등급'));
  if (planets) out.push(el('circle', { class: 'sky-ring', cx: 157, cy: 5, r: RING * k }), label(157, '행성', 'middle'));
  return svgOf(planets ? 171 : 127, h, out);
}

/** 달: 어두운 쪽을 칠한다. 밝은 쪽은 태양이 있는 방향이다 */
function moon(sky: SkySnapshot, latDeg: number, at: (p: XY) => XY, r: number): string {
  const m = sky.bodies.Moon.dirEq;
  const [x, y] = at(horizonXY(eqToHorVec(m, sky.lstDeg, latDeg)));
  // 태양 쪽으로 조금 옮긴 자리를 같은 투영으로 찍어 그림에서의 방향을 얻는다
  const toward = at(horizonXY(eqToHorVec(unit(add(m, scale(sky.bodies.Sun.dirEq, 0.02))), sky.lstDeg, latDeg)));
  const turn = Math.atan2(toward[1] - y, toward[0] - x) / DEG;
  const c = Math.cos(sky.moonPhaseDeg * DEG);
  const dark = `M0 ${num(-r)}A${num(r)} ${num(r)} 0 0 0 0 ${num(r)}A${num(Math.abs(c) * r)} ${num(r)} 0 0 ${c > 0 ? 0 : 1} 0 ${num(-r)}Z`;
  return el('g', { transform: `translate(${num(x)} ${num(y)}) rotate(${num(turn)})` }, [
    el('circle', { class: 'sky-ring sky-moon', r }),
    el('path', { class: 'sky-shade', d: dark }),
  ]);
}

// ---------- 이름 자리 ----------

/** 왼쪽, 위, 오른쪽, 아래 */
type Box = [number, number, number, number];
interface Dot {
  x: number;
  y: number;
  r: number;
  mag: number;
}
interface Mark extends Dot {
  name: string;
  /** 자리가 나빠도 이름을 빼지 않는다 */
  must: boolean;
}
type Lead = [XY, XY];
/** 이름 하나를 놓는 자리. 별에서 떨어져 있으면 lead가 별과 이름을 잇는다. cost는 클수록 나쁜 자리 */
interface Spot {
  box: Box;
  lead: Lead | null;
  cost: number;
}
/** 빗변의 길이. 한 번 그릴 때 몇백만 번 쓰므로 훨씬 느린 Math.hypot 대신 */
const long = (dx: number, dy: number): number => Math.sqrt(dx * dx + dy * dy);
/** 점의 가장자리에서 네모까지의 거리 */
const gapTo = (b: Box, { x, y, r }: Dot): number => long(Math.max(b[0] - x, 0, x - b[2]), Math.max(b[1] - y, 0, y - b[3])) - r;
const overlap = (a: Box, b: Box, pad: number): boolean => a[0] < b[2] + pad && b[0] < a[2] + pad && a[1] < b[3] + pad && b[1] < a[3] + pad;
const inside = (b: Box, [x, y]: XY): boolean => x > b[0] && x < b[2] && y > b[1] && y < b[3];
/** 점에서 이음줄까지의 거리 */
function offLead([a, b]: Lead, [x, y]: XY): number {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy)));
  return long(a[0] + dx * t - x, a[1] + dy * t - y);
}
const side = ([a, b]: Lead, p: XY): boolean => (b[0] - a[0]) * (p[1] - a[1]) > (b[1] - a[1]) * (p[0] - a[0]);
const cross = (p: Lead, q: Lead): boolean => side(p, q[0]) !== side(p, q[1]) && side(q, p[0]) !== side(q, p[1]);
/** 두 이음줄이 엇갈리거나 4px 안으로 붙는가 */
const leadsMeet = (p: Lead, q: Lead): boolean => cross(p, q) || Math.min(offLead(p, q[0]), offLead(p, q[1]), offLead(q, p[0]), offLead(q, p[1])) < 4;
/** 이음줄이 이름을 지나는가: 이름의 두 대각선 가운데 하나와 엇갈린다 */
const leadHits = (p: Lead, b: Box): boolean => cross(p, [[b[0] - 2, b[1] - 2], [b[2] + 2, b[3] + 2]]) || cross(p, [[b[0] - 2, b[3] + 2], [b[2] + 2, b[1] - 2]]);
/** 두 이름이 서로 걸리는가 */
const clash = (a: Spot, b: Spot): boolean => overlap(a.box, b.box, 2)
  || (!!a.lead && leadHits(a.lead, b.box)) || (!!b.lead && leadHits(b.lead, a.box)) || (!!a.lead && !!b.lead && leadsMeet(a.lead, b.lead));

/** 놓아 볼 자리: 별에 붙은 열 곳, 그다음은 이음줄을 달고 떨어진 곳. 붙은 곳이 언제나 먼저다 */
function spotsOf(m: Mark): Spot[] {
  const w = textWidth(m.name, FONT), h = FONT / 2, gap = m.r + 3;
  const beside: XY[] = [
    [m.x + gap, m.y], [m.x - gap - w, m.y], [m.x + gap - 1, m.y - 7], [m.x - gap - w + 1, m.y - 7],
    [m.x + gap - 1, m.y + 7], [m.x - gap - w + 1, m.y + 7],
    ...[0.5, 0.2, 0.8].flatMap((t): XY[] => [[m.x - w * t, m.y - gap - h], [m.x - w * t, m.y + gap + h]]),
  ];
  const out = beside.map(([x, y], i): Spot => ({ box: [x, y - h, x + w, y + h], lead: null, cost: i * 0.3 }));
  for (let turn = 0; turn < 360; turn += 10) {
    const [ux, uy] = [Math.cos(turn * DEG), Math.sin(turn * DEG)];
    for (let reach = 8; reach <= 110; reach += 6) {
      const [x, y] = [m.x + ux * (m.r + reach), m.y + uy * (m.r + reach)];
      // 옆으로 뻗으면 이름의 앞이나 뒤 가운데에, 위아래로 뻗으면 이름의 아래나 위에 닿는다. 비스듬하면 둘 다 된다
      const ends: XY[] = [];
      if (Math.abs(ux) > 0.25) ends.push([x + Math.sign(ux) * (w / 2 + 3), y]);
      if (Math.abs(uy) > 0.6) for (const t of [0, 0.3, -0.3]) ends.push([x + w * t, y + Math.sign(uy) * (h + 2)]);
      const lead: Lead = [[m.x + ux * (m.r + 1.5), m.y + uy * (m.r + 1.5)], [x, y]];
      ends.forEach(([cx, cy], i) => {
        out.push({ box: [cx - w / 2, cy - h, cx + w / 2, cy + h], lead, cost: 3 + reach * 0.05 + i * 0.2 });
      });
    }
  }
  return out;
}

/**
 * 이름의 자리를 고른다. 이름이 밝은 별(KEEP등급까지)을 가리거나 다른 별의 이름으로 읽히는 자리는 쓰지 않는다.
 * 별 옆에 그런 자리가 없으면 빈 곳(지평선 바깥이라도)에 적고 가는 줄로 잇는다.
 * 자리마다 매기는 값은 가리는 별과 별자리 선, 이음줄의 길이다. 값의 크기는 겨울밤 예순 날의 그림을 보며 맞췄다.
 * dots는 밝은 차례로, lines는 별자리 선을 2°마다 찍은 점으로 받는다.
 */
function placeNames(marks: Mark[], dots: Dot[], lines: XY[], size: number): (Spot | null)[] {
  const c = size / 2, R = c - MARGIN;
  const sides: Box[] = [[c - 9, 0, c + 9, MARGIN], [c - 9, size - MARGIN, c + 9, size], [0, c - 9, MARGIN, c + 9], [size - MARGIN, c - 9, size, c + 9]];
  /** 별과 지평선만 보고 매긴 값. 쓸 수 없는 자리는 Infinity */
  const costOf = ({ box, lead, cost: base }: Spot, m: Mark, limit: number): number => {
    // 지평선 안이거나 바깥이거나. 지평선이나 방위 글자에 걸치면 안 된다
    const far = Math.hypot(Math.max(c - box[0], box[2] - c), Math.max(c - box[1], box[3] - c));
    const out = gapTo(box, { x: c, y: c, r: 0, mag: 0 }) > R + 8;
    if (!out && far > R - 3) return Infinity;
    if (out && (!lead || box[0] < 0 || box[1] < 0 || box[2] > size || box[3] > size || sides.some((s) => overlap(box, s, 3)))) return Infinity;
    let cost = base + (lead ? (long(lead[1][0] - lead[0][0], lead[1][1] - lead[0][1]) / (out ? 45 : 30)) ** 2 : 0);
    const own = lead ? 0 : gapTo(box, m);
    for (const d of dots) {
      if (cost >= limit) return Infinity;
      const gap = gapTo(box, d), bright = d.mag <= KEEP;
      // 자기 자신, 그리고 자기와 겹쳐 그린 달이나 행성
      if (long(d.x - m.x, d.y - m.y) < d.r + m.r) {
        if (gap < 1) return Infinity;
        continue;
      }
      if (bright && gap < (lead ? 3 : own + 3)) return Infinity;
      // 이음줄이 있어도 아주 밝은 별 바로 옆에 놓인 남의 이름은 그 별의 이름으로 읽히기 쉽다
      if (d.mag < 1.6 && gap < own + 12) cost += (own + 12 - gap) * (lead ? 0.8 : 0.3);
      if (gap < 1) cost += 0.6 * d.r * d.r;
      if (lead && offLead(lead, [d.x, d.y]) < d.r + (bright ? 3 : 1)) {
        if (bright) return Infinity;
        cost += 0.6;
      }
    }
    // 이음줄이 드는 네모. 여기를 벗어난 점은 이음줄까지의 거리를 셀 것도 없다
    const span: Box | null = lead && [Math.min(lead[0][0], lead[1][0]) - 1, Math.min(lead[0][1], lead[1][1]) - 1, Math.max(lead[0][0], lead[1][0]) + 1, Math.max(lead[0][1], lead[1][1]) + 1];
    for (const p of lines) {
      if (inside(box, p)) cost += 0.3;
      else if (span && inside(span, p) && offLead(lead!, p) < 1) cost += 0.8;
    }
    return cost;
  };
  const skip = marks.map((m) => (m.must ? 1000 : skipCost(m.mag)));
  const options = marks.map((m, i) => spotsOf(m).map((spot) => ({ ...spot, cost: costOf(spot, m, skip[i]) })).filter((s) => s.cost < skip[i])
    .sort((a, b) => a.cost - b.cost).slice(0, 80));
  // 먼저 놓은 이름이 좋은 자리를 차지하므로, 놓는 차례를 바꿔 가며 여러 번 놓아 보고 전체의 값이 가장 작은 것을 쓴다.
  // 차례를 섞는 수는 언제나 같은 값에서 시작한다. 같은 날에는 같은 그림이 나온다
  let best: (Spot | null)[] = [], least = Infinity, seed = 1;
  for (let turn = 0; turn < TRIES; turn++) {
    const order = marks.map((_, i): [number, number] => [turn ? (seed = (seed * 16807) % 2147483647) : i, i]).sort((a, b) => a[0] - b[0]).map(([, i]) => i);
    const chosen: (Spot | null)[] = marks.map(() => null);
    for (const i of [...order, ...order]) {
      chosen[i] = options[i].find((s) => chosen.every((o, j) => j === i || !o || !clash(s, o))) ?? null;
    }
    const total = chosen.reduce((sum, s, i) => sum + (s?.cost ?? skip[i]), 0);
    if (total < least) [best, least] = [chosen, total];
  }
  return best;
}

/** 그날 밤 9시의 하늘을 폭이 size(px)인 그림으로 */
export function tonightSky(day: Date, size = 300): Tonight {
  const { lat, lon } = DEFAULT_LOCATION;
  const C = size / 2, R = C - MARGIN, k = size / 300;
  const at = ([x, y]: XY): XY => [C + x * R, C - y * R];
  const sky = computeSky(nineTonight(day), lon, PARALLAX_STARS[0], 1);
  const scene = chartScene({ latDeg: lat, lstDeg: sky.lstDeg, sun: null }, {
    kind: 'horizon', magLimit: MAG_LIMIT, layers: LAYERS,
    bodies: (['Moon', ...PLANETS] as const).map((id) => ({ id, label: BODY_INFO[id].ko, v: sky.bodies[id].dirEq })),
  });
  const lines = scene.lines.map((l) => l.map(at));
  const out: string[] = [el('path', { class: 'sky-line', d: lines.map((l) => pathD(l)).join('') })];
  const dots = scene.stars.map((s): Dot & { name?: string } => {
    const [x, y] = at(s.xy);
    return { x, y, r: dotRadius(s.mag) * k, mag: s.mag, name: s.name };
  });
  out.push(el('g', { class: 'sky-dot' }, dots.map(({ x, y, r }) => el('circle', { cx: x, cy: y, r }))));

  // 지평선과 10°마다의 방위 눈금. 30°마다 조금 길게
  out.push(el('circle', { class: 'sky-edge', cx: C, cy: C, r: R }));
  out.push(el('path', { class: 'sky-edge', d: scene.azTicks.map(({ az, xy }) => {
    const len = 1 + (az % 30 ? 3 : 5.5) / R;
    return pathD([at(xy), at([xy[0] * len, xy[1] * len])]);
  }).join('') }));
  for (const [t, x, y] of [['북', C, 12], ['남', C, size - 2], ['동', 6.5, C + 4.7], ['서', size - 6.5, C + 4.7]] as const) {
    out.push(text(x, y, t, { class: 'sky-side', 'text-anchor': 'middle', 'font-size': FONT }));
  }

  // 달과 행성은 별과 헷갈리지 않게 속이 빈 동그라미로
  const bodies = scene.bodies.map((b): Mark => {
    const [x, y] = at(b.xy);
    const r = (b.id === 'Moon' ? 5.5 : RING) * k;
    out.push(b.id === 'Moon' ? moon(sky, lat, at, r) : el('circle', { class: 'sky-ring', cx: x, cy: y, r }));
    return { name: b.label, x, y, r, mag: 0, must: true };
  });
  const bright = dots.filter((s) => s.name).sort((a, b) => a.mag - b.mag).slice(0, NAMED)
    .map((s): Mark => {
      const name = s.name!.replace(/\(.*\)/, '');
      return { ...s, name, must: ALWAYS.includes(name) };
    });

  const marks = [...bodies, ...bright];
  const spots = placeNames(marks, [...bodies, ...dots].sort((a, b) => a.mag - b.mag), lines.flatMap((l) => l.filter((_, i) => i % 2 === 0)), size);
  const placed = marks.flatMap(({ name }, i) => (spots[i] ? [{ name, ...spots[i] }] : []));
  out.push(el('path', { class: 'sky-lead', d: placed.map(({ lead }) => (lead ? pathD(lead) : '')).join('') }));
  out.push(el('g', { class: 'sky-name' }, placed.map(({ name, box }) => text(box[0], box[3] - FONT * 0.14, name, { 'font-size': FONT }))));
  return { svg: svgOf(size, size, out), names: placed.map((p) => p.name), planets: scene.bodies.some((b) => b.id !== 'Moon') };
}
