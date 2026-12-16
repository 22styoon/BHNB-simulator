// 한 시각의 하늘 상태(회전 행렬, 태양·달·행성 위치)를 계산한다.
// 천체력은 astronomy-engine (MIT, Don Cross) 을 쓴다.

import * as THREE from 'three';
import * as A from 'astronomy-engine';
import { rotToMatrix4, rotationZ, lonLatFromVector, horFromVector, DEG } from './frames.js';

export const BODIES = [
  { id: 'Sun', ko: '태양', color: '#ffd35c', kind: 'sun' },
  { id: 'Moon', ko: '달', color: '#e8e8e8', kind: 'moon' },
  { id: 'Mercury', ko: '수성', color: '#c9b9a6', kind: 'planet', period: 87.969, inner: true },
  { id: 'Venus', ko: '금성', color: '#fff1c2', kind: 'planet', period: 224.701, inner: true },
  { id: 'Mars', ko: '화성', color: '#ff8458', kind: 'planet', period: 686.98 },
  { id: 'Jupiter', ko: '목성', color: '#f2d2a2', kind: 'planet', period: 4332.59 },
  { id: 'Saturn', ko: '토성', color: '#e6d59c', kind: 'planet', period: 10759.22 },
];
export const EARTH = { id: 'Earth', ko: '지구', color: '#6fa8ff', period: 365.256 };
export const BODY_BY_ID = Object.fromEntries([...BODIES, EARTH].map((b) => [b.id, b]));
export const PLANET_IDS = ['Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn'];

const ROT_EQJ_ECL = A.Rotation_EQJ_ECL();
const ROT_ECL_EQJ = A.Rotation_ECL_EQJ();
export const M_EQJ_ECL = rotToMatrix4(ROT_EQJ_ECL);

function rotate(rot, v) {
  return A.RotateVector(rot, v);
}

function unit(v) {
  const r = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / r, y: v.y / r, z: v.z / r };
}

export function makeObserver(place) {
  return new A.Observer(place.lat, place.lon, 0);
}

/** 관측일 기준 적도좌표(EQD) 위치, 지표면 관측자 기준 (AU) */
export function bodyEqd(id, time, obs) {
  return A.Equator(id, time, obs, true, true).vec;
}

/** J2000 적도좌표 → 화면 기준 좌표(HOR 또는 EQD) 회전 */
export function rotationEqjTo(display, time, obs) {
  return display === 'HOR' ? A.Rotation_EQJ_HOR(time, obs) : A.Rotation_EQJ_EQD(time);
}

export class Snapshot {
  constructor(utcMs, place) {
    this.utcMs = utcMs;
    this.place = place;
    const time = (this.time = A.MakeTime(new Date(utcMs)));
    const obs = (this.obs = makeObserver(place));

    const r = {};
    r.EQJ_EQD = A.Rotation_EQJ_EQD(time);
    r.EQD_EQJ = A.InverseRotation(r.EQJ_EQD);
    r.EQD_HOR = A.Rotation_EQD_HOR(time, obs);
    r.HOR_EQD = A.InverseRotation(r.EQD_HOR);
    r.ECT_EQD = A.Rotation_ECT_EQD(time);
    r.EQD_ECT = A.InverseRotation(r.ECT_EQD);
    r.EQJ_HOR = A.CombineRotation(r.EQJ_EQD, r.EQD_HOR);
    r.ECT_HOR = A.CombineRotation(r.ECT_EQD, r.EQD_HOR);
    r.EQD_ECL = A.CombineRotation(r.EQD_EQJ, ROT_EQJ_ECL);
    r.HOR_ECL = A.CombineRotation(r.HOR_EQD, r.EQD_ECL);
    r.ECL_EQD = A.InverseRotation(r.EQD_ECL);
    r.ECL_HOR = A.CombineRotation(r.ECL_EQD, r.EQD_HOR);
    this.rot = r;

    // 그리니치 시빈 항성시 (시). 지구 고정 좌표 → EQD 는 z축 둘레로 GAST만큼 회전
    this.gast = A.SiderealTime(time);
    this.lst = (((this.gast + place.lon / 15) % 24) + 24) % 24;
    r.EF_EQD = rotationZ(this.gast * 15);
    r.EF_ECL = A.CombineRotation(r.EF_EQD, r.EQD_ECL);

    this.m = {};
    const add = (key, rot) => (this.m[key] = rotToMatrix4(rot));
    add('EQJ>EQD', r.EQJ_EQD);
    add('EQD>EQJ', r.EQD_EQJ);
    add('EQJ>HOR', r.EQJ_HOR);
    add('EQD>HOR', r.EQD_HOR);
    add('HOR>EQD', r.HOR_EQD);
    add('ECT>HOR', r.ECT_HOR);
    add('ECT>EQD', r.ECT_EQD);
    add('EQD>ECL', r.EQD_ECL);
    add('HOR>ECL', r.HOR_ECL);
    add('ECL>HOR', r.ECL_HOR);
    add('ECL>EQD', r.ECL_EQD);
    add('EF>ECL', r.EF_ECL);
    this.m['EQJ>ECL'] = M_EQJ_ECL;

    // 태양·달·행성: 관측자 기준 겉보기 위치
    this.bodies = {};
    for (const b of BODIES) {
      const eq = A.Equator(b.id, time, obs, true, true);
      const eqd = eq.vec;
      const hor = horFromVector(rotate(r.EQD_HOR, eqd));
      const ect = lonLatFromVector(rotate(r.EQD_ECT, eqd));
      let mag = b.id === 'Sun' ? -26.74 : 0;
      let phase = null;
      if (b.id !== 'Sun') {
        const ill = A.Illumination(b.id, time);
        mag = ill.mag;
        phase = ill.phase_fraction;
      }
      this.bodies[b.id] = {
        id: b.id,
        eqd: unit(eqd),
        dist: eq.dist,
        ra: eq.ra * 15,
        dec: eq.dec,
        alt: hor.alt,
        az: hor.az,
        elon: ect.lon,
        elat: ect.lat,
        mag,
        phase,
      };
    }
    this.sunAlt = this.bodies.Sun.alt;

    // 우주 시점: 태양 중심 J2000 황도좌표 (AU)
    this.helio = {};
    for (const id of ['Mercury', 'Venus', 'Earth', 'Mars', 'Jupiter', 'Saturn']) {
      this.helio[id] = rotate(ROT_EQJ_ECL, A.HelioVector(id, time));
    }
    this.moonGeo = rotate(ROT_EQJ_ECL, A.GeoMoon(time));
  }

  /** frame → display 회전 (three Matrix4). 같으면 단위 행렬 */
  matrix(from, to) {
    if (from === to) return IDENTITY;
    const m = this.m[`${from}>${to}`];
    if (!m) throw new Error(`no matrix ${from}>${to}`);
    return m;
  }

  /** 천문 벡터를 frame에서 다른 frame으로 (천문 좌표 그대로) */
  rotateVec(v, from, to) {
    if (from === to) return v;
    if (from === 'EQJ') {
      const eqd = rotate(this.rot.EQJ_EQD, v);
      return to === 'EQD' ? eqd : this.rotateVec(eqd, 'EQD', to);
    }
    const key = `${from}_${to}`;
    if (this.rot[key]) return rotate(this.rot[key], v);
    throw new Error(`no rotation ${key}`);
  }

  /** 지평좌표 → 방위각·고도 */
  horOf(eqdVec) {
    return horFromVector(rotate(this.rot.EQD_HOR, eqdVec));
  }
}

const IDENTITY = new THREE.Matrix4();

// ------------------------------------------------------------------ 탐색 도구

/** 외행성의 충, 내행성의 내합 시각 (fromMs 이후 첫 번째) */
export function nextOpposition(id, fromMs) {
  const t = A.SearchRelativeLongitude(id, 0, new Date(fromMs));
  return t.date.getTime();
}

/** 지구 중심 황경 (관측일 기준, 도) */
export function geoEclipticLon(id, ms) {
  const time = A.MakeTime(new Date(ms));
  const v = A.GeoVector(id, time, true);
  const ect = A.RotateVector(A.Rotation_EQJ_ECT(time), v);
  return lonLatFromVector(ect).lon;
}

/** centerMs 근처의 역행 시작·끝 (유(留)) 시각. 없으면 null */
export function retrogradeWindow(id, centerMs, spanDays = 120) {
  const day = 86400e3;
  const rate = (ms) => {
    let d = geoEclipticLon(id, ms + day / 2) - geoEclipticLon(id, ms - day / 2);
    if (d > 180) d -= 360;
    if (d < -180) d += 360;
    return d;
  };
  if (rate(centerMs) >= 0) return null;
  const refine = (lo, hi) => {
    // lo: 순행(+), hi: 역행(−) 또는 반대
    const sLo = Math.sign(rate(lo));
    for (let k = 0; k < 30; k++) {
      const mid = (lo + hi) / 2;
      if (Math.sign(rate(mid)) === sLo) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  };
  let start = null;
  let end = null;
  for (let d = 1; d <= spanDays; d++) {
    if (start === null && rate(centerMs - d * day) >= 0) start = refine(centerMs - d * day, centerMs - (d - 1) * day);
    if (end === null && rate(centerMs + d * day) >= 0) end = refine(centerMs + (d - 1) * day, centerMs + d * day);
    if (start !== null && end !== null) break;
  }
  return start !== null && end !== null ? { start, end } : null;
}

/** 별자리 (IAU 경계) 약자 */
export function constellationAt(raDeg, decDeg) {
  return A.Constellation(raDeg / 15, decDeg).symbol;
}

/** 뜨고, 남중하고, 지는 시각 (dayStartMs부터 하루 안). 항성은 ra/dec(J2000)로 정의 */
export function riseTransitSet(target, place, dayStartMs) {
  const obs = makeObserver(place);
  let body = target.id;
  if (target.kind === 'star') {
    A.DefineStar(A.Body.Star1, target.ra / 15, target.dec, 1000);
    body = A.Body.Star1;
  }
  const start = A.MakeTime(new Date(dayStartMs));
  const safe = (f) => {
    try {
      return f();
    } catch {
      return null;
    }
  };
  const rise = safe(() => A.SearchRiseSet(body, obs, +1, start, 1));
  const set = safe(() => A.SearchRiseSet(body, obs, -1, start, 1));
  const transit = safe(() => A.SearchHourAngle(body, obs, 0, start, +1));
  const lower = safe(() => A.SearchHourAngle(body, obs, 12, start, +1));
  return {
    rise: rise ? rise.date.getTime() : null,
    set: set ? set.date.getTime() : null,
    transit: transit ? transit.time.date.getTime() : null,
    transitAlt: transit ? transit.hor.altitude : null,
    lowerAlt: lower ? lower.hor.altitude : null,
  };
}

export { DEG };
