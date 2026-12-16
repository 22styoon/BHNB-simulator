// 브라우저에서 도는 간단한 테스트. tests/index.html 을 열거나
// tools/run_tests.py 로 헤드리스 크롬에서 실행한다.

import * as THREE from 'three';
import * as A from 'astronomy-engine';
import {
  toThree, rotToMatrix4, unitFromLonLat, lonLatFromVector, horVector, horFromVector,
  threeFromAngles, anglesFromThree, formatRA, formatDMS, utcFromLocal, fromInputValue, toInputValue,
} from '../src/core/frames.js';
import { Clock } from '../src/core/clock.js';
import { Snapshot, nextOpposition, retrogradeWindow, riseTransitSet, constellationAt } from '../src/core/ephemeris.js';
import { loadCatalog } from '../src/core/catalog.js';
import { PLACES } from '../src/core/places.js';
import { apparentDirection, PARALLAX_STARS } from '../src/core/parallax.js';

const results = [];
function check(name, cond, detail = '') {
  results.push({ name, ok: !!cond, detail });
}
function near(a, b, tol) {
  return Math.abs(a - b) <= tol;
}
function angDiff(a, b) {
  let d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

const seoul = PLACES[0];

// 1. 회전 행렬 변환이 astronomy-engine 과 같은 결과를 내는지
{
  const time = A.MakeTime(new Date(Date.UTC(2027, 0, 15, 12, 0, 0)));
  const obs = new A.Observer(seoul.lat, seoul.lon, 0);
  const rots = { EQJ_HOR: A.Rotation_EQJ_HOR(time, obs), EQJ_ECL: A.Rotation_EQJ_ECL(), EQJ_EQD: A.Rotation_EQJ_EQD(time) };
  for (const [k, rot] of Object.entries(rots)) {
    let worst = 0;
    for (let i = 0; i < 20; i++) {
      const v = new A.Vector(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5, time);
      const a = toThree(A.RotateVector(rot, v));
      const b = toThree(v).applyMatrix4(rotToMatrix4(rot));
      worst = Math.max(worst, a.distanceTo(b));
    }
    check(`rotToMatrix4 ${k}`, worst < 1e-12, `최대 오차 ${worst.toExponential(2)}`);
  }
  // CombineRotation(a, b) = a 다음 b
  const v = new A.Vector(0.3, -0.5, 0.8, time);
  const ab = A.RotateVector(A.CombineRotation(rots.EQJ_EQD, A.Rotation_EQD_HOR(time, obs)), v);
  const ref = A.RotateVector(rots.EQJ_HOR, v);
  check('CombineRotation 순서', Math.hypot(ab.x - ref.x, ab.y - ref.y, ab.z - ref.z) < 1e-12);
}

// 2. 방향·각도 왕복 변환
{
  const h = horFromVector(horVector(123.4, 56.7));
  check('horVector 왕복', near(h.az, 123.4, 1e-9) && near(h.alt, 56.7, 1e-9), JSON.stringify(h));
  const e = lonLatFromVector(unitFromLonLat(301.2, -12.5));
  check('unitFromLonLat 왕복', near(e.lon, 301.2, 1e-9) && near(e.lat, -12.5, 1e-9));
  for (const frame of ['HOR', 'EQD']) {
    const t = threeFromAngles(250, 33, frame);
    const back = anglesFromThree(t, frame);
    check(`threeFromAngles 왕복 ${frame}`, near(back.lon, 250, 1e-9) && near(back.lat, 33, 1e-9));
  }
  // HOR three 좌표: 북 +X, 천정 +Y, 동 +Z
  const east = toThree(horVector(90, 0));
  check('HOR three: 동쪽 = +Z', near(east.z, 1, 1e-12), `${east.x},${east.y},${east.z}`);
  // 남쪽을 보면 동쪽이 왼쪽 (하늘을 올려다보는 방향)
  const fwd = toThree(horVector(180, 0));
  const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0));
  check('남쪽을 볼 때 오른쪽은 서쪽', near(right.z, -1, 1e-12));
}

// 3. 서울에서 북극성의 고도 ≈ 위도
{
  const snap = new Snapshot(Date.UTC(2027, 0, 15, 12), seoul);
  const polaris = unitFromLonLat(37.9545, 89.2641);
  const hor = horFromVector(snap.rotateVec(polaris, 'EQJ', 'HOR'));
  check('북극성 고도 ≈ 위도 (±1°)', near(hor.alt, seoul.lat, 1.0), `고도 ${hor.alt.toFixed(2)}°`);
  check('북극성 방위 ≈ 북 (±2°)', angDiff(hor.az, 0) < 2, `방위 ${hor.az.toFixed(2)}°`);

  // 자오선 위, 적위 0인 점 → 고도 90−φ, 방위 180
  const m = unitFromLonLat(snap.lst * 15, 0);
  const h2 = horFromVector(snap.rotateVec(m, 'EQD', 'HOR'));
  check('적도·자오선 교점 고도 = 90°−위도', near(h2.alt, 90 - seoul.lat, 0.01), `고도 ${h2.alt.toFixed(3)}°`);
  check('적도·자오선 교점 방위 = 남', angDiff(h2.az, 180) < 0.01, `방위 ${h2.az.toFixed(3)}°`);

  // 태양의 고도·방위를 astronomy-engine Horizon 과 비교
  const sun = snap.bodies.Sun;
  const ref = A.Horizon(snap.time, snap.obs, sun.ra / 15, sun.dec, null);
  check('태양 고도·방위 = Horizon()', near(sun.alt, ref.altitude, 1e-6) && angDiff(sun.az, ref.azimuth) < 1e-6,
    `${sun.alt.toFixed(4)} / ${ref.altitude.toFixed(4)}`);

  // 지구 고정 좌표의 관측자 방향 = 천정 방향
  const ef = unitFromLonLat(seoul.lon, seoul.lat);
  const zEqd = A.RotateVector(snap.rot.EF_EQD, ef);
  const zenithEqd = A.RotateVector(snap.rot.HOR_EQD, new A.Vector(0, 0, 1, snap.time));
  const sep = Math.acos(Math.min(1, zEqd.x * zenithEqd.x + zEqd.y * zenithEqd.y + zEqd.z * zenithEqd.z)) * 180 / Math.PI;
  check('지구 자전 각(GAST)으로 놓은 관측자 = 천정', sep < 0.01, `차이 ${(sep * 3600).toFixed(1)}″`);
}

// 4. 하지 정오 무렵 서울의 태양 남중고도 ≈ 90 − 37.57 + 23.44
{
  const p = riseTransitSet({ id: 'Sun', kind: 'body' }, seoul, utcFromLocal(2027, 6, 21, 0, 0, 9));
  check('하지 태양 남중고도', near(p.transitAlt, 90 - seoul.lat + 23.44, 0.3), `${p.transitAlt?.toFixed(2)}°`);
  check('태양 뜨는 시각 < 남중 < 지는 시각', p.rise < p.transit && p.transit < p.set);
  const pol = riseTransitSet({ kind: 'star', ra: 37.9545, dec: 89.2641 }, seoul, utcFromLocal(2027, 1, 15, 0, 0, 9));
  check('북극성은 지지 않음 (주극성)', pol.rise === null && pol.set === null && pol.lowerAlt > 0, `아래 남중고도 ${pol.lowerAlt?.toFixed(2)}`);
}

// 5. 시계
{
  const c = new Clock(0);
  c.setSpeed('hour');
  c.playing = true;
  c.tick(2);
  check('시계: 1초에 1시간 × 2초 = 2시간', c.t === 2 * 3600e3, `${c.t}`);
  c.setTime(0);
  c.setSpeed('step-day');
  c.tick(0.1); // 8 steps/s → 0.8 → 0
  c.tick(0.2); // 누적 2.4 → 2 step
  check('시계: 하루씩 단계 재생', c.t === 2 * 86400e3, `${c.t / 86400e3}일`);
  c.direction = -1;
  c.tick(0.125);
  check('시계: 거꾸로', c.t === 1 * 86400e3, `${c.t / 86400e3}일`);
}

// 6. 시간 입력 변환
{
  const ms = fromInputValue('2027-01-15T21:30', 9);
  check('datetime-local ↔ UTC', ms === Date.UTC(2027, 0, 15, 12, 30) && toInputValue(ms, 9) === '2027-01-15T21:30');
  check('formatRA', formatRA(88.7929) === '05h 55m 10s', formatRA(88.7929));
  check('formatDMS', formatDMS(7.4071) === '+07° 24′ 26″', formatDMS(7.4071));
}

// 7. 2027년 화성의 충과 역행
{
  const opp = nextOpposition('Mars', Date.UTC(2026, 5, 1));
  const d = new Date(opp);
  check('2027년 화성 충 ≈ 2월 19일 (±2일)', Math.abs(opp - Date.UTC(2027, 1, 19)) < 2 * 86400e3, d.toISOString());
  const w = retrogradeWindow('Mars', opp);
  check('화성 역행 구간 존재', w && w.start < opp && opp < w.end,
    w ? `${new Date(w.start).toISOString().slice(0, 10)} ~ ${new Date(w.end).toISOString().slice(0, 10)}` : '없음');
  const snap = new Snapshot(opp, seoul);
  check('충 무렵 화성은 사자자리', constellationAt(snap.bodies.Mars.ra, snap.bodies.Mars.dec) === 'Leo',
    constellationAt(snap.bodies.Mars.ra, snap.bodies.Mars.dec));
}

// 8. 연주시차: 겉보기 방향이 1년 동안 p×k 크기의 타원을 그리는지
{
  const star = PARALLAX_STARS.find((s) => s.id === '61cyg');
  const k = 1000;
  let maxSep = 0;
  const u0 = unitFromLonLat(star.ra, star.dec);
  for (let day = 0; day < 366; day += 5) {
    const snap = new Snapshot(Date.UTC(2027, 0, 1) + day * 86400e3, seoul);
    const v = apparentDirection(star, snap.helio.Earth, k);
    const dot = v.x * u0.x + v.y * u0.y + v.z * u0.z;
    maxSep = Math.max(maxSep, Math.acos(Math.min(1, dot)) * 180 / Math.PI * 3600);
  }
  check('연주시차 타원 장반경 ≈ p × 과장배율', near(maxSep, star.plx * k, star.plx * k * 0.03),
    `${maxSep.toFixed(1)}″ (기대 ${(star.plx * k).toFixed(1)}″)`);
}

// 9. 별 목록
{
  const cat = await loadCatalog('../data/sky.json');
  check('별 5044개', cat.count === 5044, `${cat.count}`);
  const i = cat.hipIndex.get(32349);
  check('시리우스 이름', cat.starName(i) === '시리우스' && cat.mag[i] < -1.4);
  const j = cat.hipIndex.get(104214);
  check('이름 없는 별은 별자리+기호', cat.starName(j) === '백조자리 61', cat.starName(j));
  check('별자리 88개', cat.constellations.length >= 88);
}

// ------------------------------------------------------------------ 결과
const ol = document.getElementById('results');
for (const r of results) {
  const li = document.createElement('li');
  li.className = r.ok ? 'pass' : 'fail';
  li.textContent = `${r.ok ? 'PASS' : 'FAIL'} ${r.name}${r.detail ? ' — ' + r.detail : ''}`;
  ol.appendChild(li);
}
const failed = results.filter((r) => !r.ok).length;
const summary = document.getElementById('summary');
summary.textContent = failed ? `실패 ${failed} / ${results.length}` : `모두 통과 (${results.length})`;
summary.className = failed ? 'fail' : 'pass';
document.title = failed ? `FAIL ${failed}` : `PASS ${results.length}`;
