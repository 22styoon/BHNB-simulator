// DEPTH-01의 카메라: 천구 반지름의 절반 앞에 있는 한 점을 늘 바라보며 그 둘레를 돈다.
// 좌표 규약은 engine/orion.ts와 같다 (지구 = 원점, 오리온 = −z, 북쪽 = +y, 서쪽 = +x).
// 화면 코드가 없는 순수 계산이라 테스트에서 바로 부를 수 있다.
import { DEG, add, cross, dot, norm, scale, sub, unit, type Vec3 } from '../engine/coords';
import { ORION_STARS } from '../engine/orion';

/** dist는 바라보는 점까지의 거리를 "지구에서 그 점까지의 거리"로 나눈 값 (지구 시점 = 1) */
export interface View {
  yaw: number;
  pitch: number;
  dist: number;
}

export const EARTH_VIEW: View = { yaw: 0, pitch: 0, dist: 1 };
export type ViewId = 'earth' | 'oblique' | 'side' | 'top';
/** 바깥 시점의 방향. dist는 화면 크기에 맞춰 fitDistance로 정한다 */
export const VIEWS: Record<ViewId, View> = {
  earth: EARTH_VIEW,
  oblique: { yaw: 56, pitch: 20, dist: 3 },
  side: { yaw: 90, pitch: 3, dist: 3 },
  top: { yaw: 90, pitch: 84, dist: 3 },
};

/** 세로 시야각 [°] */
export const FOV = 28;
const TAN = Math.tan((FOV / 2) * DEG);
export const MIN_DIST = 0.35;
export const MAX_DIST = 9;
export const MAX_PITCH = 85;

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const ease = (t: number) => t * t * (3 - 2 * t);

export const mixView = (a: View, b: View, t: number): View =>
  t >= 1 ? { ...b } : { yaw: mix(a.yaw, b.yaw, t), pitch: mix(a.pitch, b.pitch, t), dist: mix(a.dist, b.dist, t) };

/**
 * 단계(0~4)에 따른 카메라. 0 지구 → 1 바깥 → 2 시선 → 3 천구 → 4 다시 지구.
 * 1~3에서는 바깥 시점에 머문다.
 */
export function pathView(step: number, outside: View): View {
  const away = step < 1 ? step : step > 3 ? 4 - step : 1;
  return mixView(EARTH_VIEW, outside, ease(Math.max(0, away)));
}

export interface ScreenPoint {
  x: number;
  y: number;
  /** 카메라에서의 깊이 [광년] */
  depth: number;
}

const NEAR = 1;

export class OrbitCamera {
  position: Vec3 = [0, 0, 0];
  private right: Vec3 = [1, 0, 0];
  private up: Vec3 = [0, 1, 0];
  private ahead: Vec3 = [0, 0, -1];
  private cx = 0;
  private cy = 0;
  private focal = 1;

  set(view: View, radius: number, w: number, h: number): void {
    const reach = radius / 2;
    const yaw = view.yaw * DEG, pitch = view.pitch * DEG;
    // 바라보는 점에서 카메라로 가는 방향
    const back: Vec3 = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
    this.position = add([0, 0, -reach], scale(back, reach * view.dist));
    this.ahead = scale(back, -1);
    this.right = unit(cross(this.ahead, [0, 1, 0]));
    this.up = cross(this.right, this.ahead);
    this.cx = w / 2;
    this.cy = h / 2;
    this.focal = focalLength(w, h);
  }

  private toCamera(p: Vec3): Vec3 {
    const d = sub(p, this.position);
    return [dot(d, this.right), dot(d, this.up), dot(d, this.ahead)];
  }

  private toScreen([x, y, z]: Vec3): ScreenPoint {
    return { x: this.cx + (this.focal * x) / z, y: this.cy - (this.focal * y) / z, depth: z };
  }

  /** 카메라 뒤(또는 카메라와 같은 자리)면 null */
  project(p: Vec3): ScreenPoint | null {
    const c = this.toCamera(p);
    return c[2] < 1e-9 ? null : this.toScreen(c);
  }

  /** 아주 먼 별처럼 방향만 있는 대상 */
  projectDirection(dir: Vec3): ScreenPoint | null {
    const c: Vec3 = [dot(dir, this.right), dot(dir, this.up), dot(dir, this.ahead)];
    return c[2] < 1e-3 ? null : this.toScreen(c);
  }

  /** 두 점을 잇는 선. 카메라 뒤쪽은 잘라 낸다 */
  segment(a: Vec3, b: Vec3): [ScreenPoint, ScreenPoint] | null {
    let p = this.toCamera(a), q = this.toCamera(b);
    if (p[2] < NEAR && q[2] < NEAR) return null;
    const cut = (from: Vec3, to: Vec3): Vec3 => add(from, scale(sub(to, from), (NEAR - from[2]) / (to[2] - from[2])));
    if (p[2] < NEAR) p = cut(p, q);
    else if (q[2] < NEAR) q = cut(q, p);
    return [this.toScreen(p), this.toScreen(q)];
  }
}

/** 초점거리 [화소]. 세로로 긴 화면에서는 가로에 맞춰 오리온이 잘리지 않게 한다 */
export function focalLength(w: number, h: number): number {
  return Math.min(h, w * 1.35) / 2 / TAN;
}

/** 지구, 별, 천구 조각이 모두 화면에 들어오는 가장 가까운 거리 (지구 시점 = 1 단위) */
export function fitDistance(view: View, radius: number, w: number, h: number): number {
  const points: Vec3[] = [[0, 0, 0], ...ORION_STARS.map((s) => scale(s.dir, radius * 1.04))];
  const cam = new OrbitCamera();
  const mx = Math.min(70, w * 0.11), my = Math.min(40, h * 0.1);
  const inside = (dist: number) => {
    cam.set({ ...view, dist }, radius, w, h);
    return points.every((p) => {
      const q = cam.project(p);
      return !!q && q.x > mx && q.x < w - mx && q.y > my && q.y < h - my;
    });
  };
  let lo = 1, hi = MAX_DIST;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (inside(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

/** 카메라가 지구에 얼마나 가까운가: 지구 = 1, 멀어지면 0. 시선과 지구 그림을 서서히 감추는 데 쓴다 */
export function earthAmount(view: View, radius: number): number {
  const cam = new OrbitCamera();
  cam.set(view, radius, 100, 100);
  return 1 - ease(Math.min(1, norm(cam.position) / (radius * 0.16)));
}
