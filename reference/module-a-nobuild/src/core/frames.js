// 좌표계와 단위 변환.
//
// 천문 좌표 (astronomy-engine 규약, 오른손 좌표계)
//   EQJ  J2000 적도좌표      x: 춘분점, z: 천구 북극
//   EQD  관측일 기준 적도좌표 (세차·장동 반영)  — 화면의 적도 격자, 적경·적위 표시
//   ECL  J2000 황도좌표      — 우주 시점 장면의 기준
//   ECT  관측일 기준 황도좌표 — 황도선, 황경·황위 표시
//   HOR  지평좌표            x: 북, y: 서, z: 천정
//
// three.js 장면 좌표는 y축이 위이므로 모든 천문 벡터를 P: (x, y, z) → (x, z, −y) 로 옮긴다.
//   HOR → three: +X 북, +Y 천정, +Z 동
//   EQD → three: +X 춘분점, +Y 천구 북극
//   ECL → three: +X 춘분점, +Y 황도 북극
// 방위각은 북(0°)에서 동(90°)쪽으로 잰다.

import * as THREE from 'three';
import * as A from 'astronomy-engine';

export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;

export function toThree(v, out = new THREE.Vector3()) {
  return out.set(v.x, v.z, -v.y);
}

export function fromThree(t) {
  return { x: t.x, y: -t.z, z: t.y };
}

/** 경도형 각(적경·황경, 도)과 위도형 각(적위·황위, 도) → 단위벡터 (천문 좌표) */
export function unitFromLonLat(lonDeg, latDeg) {
  const l = lonDeg * DEG;
  const b = latDeg * DEG;
  const c = Math.cos(b);
  return { x: c * Math.cos(l), y: c * Math.sin(l), z: Math.sin(b) };
}

export function lonLatFromVector(v) {
  const r = Math.hypot(v.x, v.y, v.z) || 1;
  let lon = Math.atan2(v.y, v.x) * RAD;
  if (lon < 0) lon += 360;
  return { lon, lat: Math.asin(Math.max(-1, Math.min(1, v.z / r))) * RAD };
}

/** 방위각(북→동, 도)·고도(도) → HOR 단위벡터 */
export function horVector(azDeg, altDeg) {
  const a = azDeg * DEG;
  const h = altDeg * DEG;
  return { x: Math.cos(h) * Math.cos(a), y: -Math.cos(h) * Math.sin(a), z: Math.sin(h) };
}

export function horFromVector(v) {
  const r = Math.hypot(v.x, v.y, v.z) || 1;
  let az = Math.atan2(-v.y, v.x) * RAD;
  if (az < 0) az += 360;
  return { az, alt: Math.asin(Math.max(-1, Math.min(1, v.z / r))) * RAD };
}

/** three 좌표의 방향 → (경도형, 위도형) 각. frame이 HOR이면 {az, alt}에 해당 */
export function anglesFromThree(t, frame) {
  const v = fromThree(t);
  if (frame === 'HOR') {
    const h = horFromVector(v);
    return { lon: h.az, lat: h.alt };
  }
  return lonLatFromVector(v);
}

/** (경도형, 위도형) 각 → three 방향. frame이 HOR이면 lon=방위각, lat=고도 */
export function threeFromAngles(lonDeg, latDeg, frame, out = new THREE.Vector3()) {
  const v = frame === 'HOR' ? horVector(lonDeg, latDeg) : unitFromLonLat(lonDeg, latDeg);
  return toThree(v, out);
}

/**
 * astronomy-engine RotationMatrix → three 좌표에서 작용하는 Matrix4.
 * RotateVector는 out_i = Σ_j rot[j][i]·v_j 이므로 천문 좌표 행렬은 R[i][j] = rot[j][i].
 * three 좌표에서는 M = P·R·Pᵀ.
 */
export function rotToMatrix4(rot, m = new THREE.Matrix4()) {
  const r = rot.rot;
  const R = (i, j) => r[j][i];
  // P·R : 행 0 = R 행 0, 행 1 = R 행 2, 행 2 = −R 행 1
  const PR = [
    [R(0, 0), R(0, 1), R(0, 2)],
    [R(2, 0), R(2, 1), R(2, 2)],
    [-R(1, 0), -R(1, 1), -R(1, 2)],
  ];
  // (P·R)·Pᵀ : 열 0 = 열 0, 열 1 = 열 2, 열 2 = −열 1
  const M = PR.map((row) => [row[0], row[2], -row[1]]);
  m.set(
    M[0][0], M[0][1], M[0][2], 0,
    M[1][0], M[1][1], M[1][2], 0,
    M[2][0], M[2][1], M[2][2], 0,
    0, 0, 0, 1,
  );
  return m;
}

/** z축 둘레 회전 (천문 좌표, 반시계 방향 +) */
export function rotationZ(deg) {
  const c = Math.cos(deg * DEG);
  const s = Math.sin(deg * DEG);
  return new A.RotationMatrix([
    [c, s, 0],
    [-s, c, 0],
    [0, 0, 1],
  ]);
}

export function wrap360(d) {
  d %= 360;
  return d < 0 ? d + 360 : d;
}

export function wrap180(d) {
  d = wrap360(d);
  return d > 180 ? d - 360 : d;
}

// ----------------------------------------------------------------- 표시 형식

const pad = (n, w = 2) => String(n).padStart(w, '0');

/** 적경(도) → "05h 55m 10s" */
export function formatRA(deg) {
  let s = Math.round(wrap360(deg) / 15 * 3600);
  s %= 24 * 3600;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${pad(h)}h ${pad(m)}m ${pad(s % 60)}s`;
}

/** 시간(시) → "05h 55m" */
export function formatHours(hours) {
  let m = Math.round(((hours % 24) + 24) % 24 * 60) % (24 * 60);
  return `${pad(Math.floor(m / 60))}h ${pad(m % 60)}m`;
}

/** 각(도) → "+07° 24′ 25″" */
export function formatDMS(deg, sign = true) {
  const neg = deg < 0;
  let s = Math.round(Math.abs(deg) * 3600);
  const d = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  s %= 60;
  const sg = neg ? '−' : sign ? '+' : '';
  return `${sg}${pad(d)}° ${pad(m)}′ ${pad(s)}″`;
}

export function formatDeg(deg, digits = 1) {
  const v = deg.toFixed(digits);
  return `${v.startsWith('-') ? '−' + v.slice(1) : v}°`;
}

const COMPASS16 = ['북', '북북동', '북동', '동북동', '동', '동남동', '남동', '남남동',
  '남', '남남서', '남서', '서남서', '서', '서북서', '북서', '북북서'];

export function compassName(azDeg) {
  return COMPASS16[Math.round(wrap360(azDeg) / 22.5) % 16];
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

/** UTC 밀리초를 시간대(시)로 옮긴 날짜 부분 */
export function localParts(utcMs, tzHours) {
  const d = new Date(utcMs + tzHours * 3600e3);
  return {
    y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(),
    h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds(), wd: d.getUTCDay(),
  };
}

export function formatLocalDate(utcMs, tzHours) {
  const p = localParts(utcMs, tzHours);
  return `${p.y}-${pad(p.mo)}-${pad(p.d)} (${WEEKDAYS[p.wd]})`;
}

export function formatLocalTime(utcMs, tzHours, seconds = true) {
  const p = localParts(utcMs, tzHours);
  return seconds ? `${pad(p.h)}:${pad(p.mi)}:${pad(p.s)}` : `${pad(p.h)}:${pad(p.mi)}`;
}

export function tzLabel(tzHours) {
  if (tzHours === 9) return 'KST';
  const s = tzHours >= 0 ? '+' : '−';
  const a = Math.abs(tzHours);
  return `UTC${s}${Math.floor(a)}${a % 1 ? ':' + pad(Math.round((a % 1) * 60)) : ''}`;
}

/** 시간대 기준 현지 날짜·시각 → UTC 밀리초 */
export function utcFromLocal(y, mo, d, h, mi, tzHours, s = 0) {
  return Date.UTC(y, mo - 1, d, h, mi, s) - tzHours * 3600e3;
}

/** "YYYY-MM-DDTHH:MM" (datetime-local 입력값) */
export function toInputValue(utcMs, tzHours) {
  const p = localParts(utcMs, tzHours);
  return `${p.y}-${pad(p.mo)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}`;
}

export function fromInputValue(str, tzHours) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(str);
  if (!m) return null;
  return utcFromLocal(+m[1], +m[2], +m[3], +m[4], +m[5], tzHours);
}
