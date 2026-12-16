import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { altAz, axesToSky, haText, polarError, polarToHorizon, segmentDistance, skyToAxes, tubeDirection, type Vec3 } from '../src/telescope3d/kinematics';

const D = Math.PI / 180;

describe('두 축과 하늘', () => {
  it('기본 자세에서 경통은 북극을 향하고, 북극의 고도는 위도와 같다', () => {
    expect(axesToSky({ ra: 0, dec: 0 }).decl).toBeCloseTo(90, 9);
    const h = altAz(polarToHorizon(tubeDirection({ ra: 0, dec: 0 }), 37.5));
    expect(h.alt).toBeCloseTo(37.5, 9);
    expect(Math.min(h.az, 360 - h.az)).toBeCloseTo(0, 9);
  });
  it('시간각·적위 → 축의 각 → 시간각·적위가 되돌아온다', () => {
    for (let ha = -175; ha <= 175; ha += 25) {
      for (const decl of [-30, 0, 20, 60, 85]) {
        const back = axesToSky(skyToAxes({ ha, decl }));
        expect(back.decl).toBeCloseTo(decl, 6);
        expect(Math.cos((back.ha - ha) * D)).toBeCloseTo(1, 9);
      }
    }
  });
  it('지평 좌표 공식과 같다: sin 고도 = sinφ sinδ + cosφ cosδ cosH', () => {
    for (const lat of [28, 37.5, 50]) {
      for (const ha of [-80, -20, 0, 45, 100]) {
        for (const decl of [-20, 10, 70]) {
          const h = altAz(polarToHorizon(tubeDirection(skyToAxes({ ha, decl })), lat));
          const s = Math.sin(lat * D) * Math.sin(decl * D) + Math.cos(lat * D) * Math.cos(decl * D) * Math.cos(ha * D);
          expect(Math.sin(h.alt * D)).toBeCloseTo(s, 9);
          // 동쪽 하늘(시간각 음수)이면 방위 0~180도
          if (ha) expect(h.az < 180).toBe(ha < 0);
        }
      }
    }
  });
  it('자오선 양쪽에서 추는 수평보다 올라가지 않는다 (지평선 위의 하늘)', () => {
    for (let ha = -90; ha <= 90; ha += 5) expect(Math.abs(skyToAxes({ ha, decl: 10 }).ra)).toBeLessThanOrEqual(90);
  });
  it('시간이 흐르면 적경축의 각이 일정하게 줄고 적위축은 그대로다', () => {
    const a = skyToAxes({ ha: 10, decl: 25 });
    const b = skyToAxes({ ha: 25, decl: 25 });
    expect(b.ra - a.ra).toBeCloseTo(-15, 9);
    expect(b.dec).toBeCloseTo(a.dec, 9);
  });
  it('3D 모형의 마디 회전과 같은 방향을 준다', () => {
    const deg = (x: number, y: number, z: number) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x * D, y * D, z * D));
    const dec0 = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, 1), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, -1, 0)));
    for (const [ra, dec] of [[0, 0], [30, 40], [-70, 100], [90, -37]]) {
      const v = new THREE.Vector3(1, 0, 0).applyQuaternion(deg(0, 0, ra).multiply(dec0).multiply(deg(0, 0, dec)));
      tubeDirection({ ra, dec }).forEach((c, i) => expect(v.getComponent(i)).toBeCloseTo(c, 9));
    }
  });
});

describe('작은 계산', () => {
  it('극축 오차', () => {
    expect(polarError(37.5, 0, 37.5)).toBeCloseTo(0, 5);
    expect(polarError(40.5, 0, 37.5)).toBeCloseTo(3, 6);
    expect(polarError(37.5, 2, 37.5)).toBeCloseTo(2 * Math.cos(37.5 * D), 3);
  });
  it('시간각 쓰기', () => {
    expect(haText(0)).toBe('0h 00m');
    expect(haText(37.5)).toBe('2h 30m');
    expect(haText(-15)).toBe('−1h 00m');
  });
  it('두 선분의 거리', () => {
    const seg = (a: Vec3, b: Vec3, c: Vec3, d: Vec3) => segmentDistance(a, b, c, d);
    expect(seg([0, 0, 0], [10, 0, 0], [5, 3, -5], [5, 3, 5])).toBeCloseTo(3, 9);
    expect(seg([0, 0, 0], [1, 0, 0], [4, 4, 0], [4, 8, 0])).toBeCloseTo(5, 9);
    expect(seg([0, 0, 0], [10, 0, 0], [2, 2, 0], [8, 2, 0])).toBeCloseTo(2, 9);
  });
});
