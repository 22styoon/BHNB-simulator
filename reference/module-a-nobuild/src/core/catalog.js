// 별 목록·별자리 데이터 (data/sky.json, tools/build_data.py 로 생성).
// 위치는 모두 J2000 적도좌표(EQJ) 단위벡터로 바꿔 둔다.

import { unitFromLonLat } from './frames.js';

const ZODIAC = ['Ari', 'Tau', 'Gem', 'Cnc', 'Leo', 'Vir', 'Lib', 'Sco', 'Sgr', 'Cap', 'Aqr', 'Psc'];

export class Catalog {
  constructor(data) {
    const stars = data.stars;
    const n = stars.length;
    this.count = n;
    this.ra = new Float32Array(n);
    this.dec = new Float32Array(n);
    this.mag = new Float32Array(n);
    this.bv = new Float32Array(n);
    this.hip = new Int32Array(n);
    this.vec = new Float64Array(n * 3); // EQJ 단위벡터 (x, y, z)
    this.hipIndex = new Map();
    for (let i = 0; i < n; i++) {
      const [ra, dec, mag, bv, hip] = stars[i];
      this.ra[i] = ra;
      this.dec[i] = dec;
      this.mag[i] = mag;
      this.bv[i] = bv;
      this.hip[i] = hip;
      const u = unitFromLonLat(ra, dec);
      this.vec[i * 3] = u.x;
      this.vec[i * 3 + 1] = u.y;
      this.vec[i * 3 + 2] = u.z;
      this.hipIndex.set(hip, i);
    }

    this.names = new Map();
    for (const [hip, [ko, en, c, desig]] of Object.entries(data.names)) {
      this.names.set(+hip, { ko, en, c, desig });
    }

    this.constellations = data.constellations.map(([id, ko, la, ra, dec, rank]) => ({
      id, ko, la, rank, ra, dec, vec: unitFromLonLat(ra, dec), zodiac: ZODIAC.includes(id),
    }));
    this.constKo = new Map(this.constellations.map((c) => [c.id, c.ko]));

    // 별자리 선: 선분 끝점 쌍 (EQJ 단위벡터)
    const segs = [];
    this.lineOwner = []; // 선분마다 별자리 약자
    for (const [id, lines] of Object.entries(data.lines)) {
      for (const line of lines) {
        for (let k = 0; k + 1 < line.length; k++) {
          segs.push(unitFromLonLat(line[k][0], line[k][1]), unitFromLonLat(line[k + 1][0], line[k + 1][1]));
          this.lineOwner.push(id);
        }
      }
    }
    this.lineVecs = segs;
  }

  starVec(i) {
    return { x: this.vec[i * 3], y: this.vec[i * 3 + 1], z: this.vec[i * 3 + 2] };
  }

  /** 화면에 쓸 이름. 고유 이름이 없으면 "백조자리 61" 같은 별자리+기호 */
  starName(i, { allowDesig = true } = {}) {
    const nm = this.names.get(this.hip[i]);
    if (nm) {
      if (nm.ko) return nm.ko;
      if (allowDesig && nm.desig && nm.c) return `${this.constKo.get(nm.c) || nm.c} ${nm.desig}`;
      if (nm.en) return nm.en;
    }
    return allowDesig ? `HIP ${this.hip[i]}` : '';
  }

  starSubtitle(i) {
    const nm = this.names.get(this.hip[i]);
    const parts = [];
    if (nm?.en) parts.push(nm.en);
    if (nm?.desig && nm?.c) parts.push(`${nm.desig} ${nm.c}`);
    parts.push(`HIP ${this.hip[i]}`);
    return parts.join(' · ');
  }

  starConstellation(i) {
    const nm = this.names.get(this.hip[i]);
    return nm?.c ? this.constKo.get(nm.c) || nm.c : '';
  }

  hasProperName(i) {
    return !!this.names.get(this.hip[i])?.ko;
  }
}

export async function loadCatalog(url = 'data/sky.json') {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} 를 불러오지 못했습니다 (${res.status})`);
  return new Catalog(await res.json());
}

// B−V 색지수 → 표시 색 (대략적인 별빛 색, 채도는 낮춤)
const BV_TABLE = [
  [-0.4, [0.62, 0.71, 1.0]],
  [0.0, [0.80, 0.86, 1.0]],
  [0.3, [0.97, 0.97, 1.0]],
  [0.6, [1.0, 0.95, 0.88]],
  [0.9, [1.0, 0.88, 0.74]],
  [1.2, [1.0, 0.80, 0.60]],
  [1.6, [1.0, 0.70, 0.46]],
  [2.0, [1.0, 0.62, 0.38]],
];

export function bvToRGB(bv) {
  if (!Number.isFinite(bv)) bv = 0.6;
  if (bv <= BV_TABLE[0][0]) return BV_TABLE[0][1];
  for (let k = 1; k < BV_TABLE.length; k++) {
    const [b1, c1] = BV_TABLE[k];
    if (bv <= b1) {
      const [b0, c0] = BV_TABLE[k - 1];
      const f = (bv - b0) / (b1 - b0);
      return [0, 1, 2].map((j) => c0[j] + (c1[j] - c0[j]) * f);
    }
  }
  return BV_TABLE[BV_TABLE.length - 1][1];
}
