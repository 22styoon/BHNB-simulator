// 평사도법(stereographic) 투영: 별자리 모양이 덜 일그러져 플라네타리움에서 흔히 씀
import { add, cross, dot, scale, unit, type Vec3 } from '../engine/coords';

export class Projector {
  f: Vec3 = [1, 0, 0];
  r: Vec3 = [0, -1, 0];
  u: Vec3 = [0, 0, 1];
  /** 화면 중심에서 라디안당 픽셀 수 */
  scale = 1;
  cx = 0;
  cy = 0;

  setup(center: Vec3, up: Vec3, fovDeg: number, w: number, h: number): void {
    this.f = unit(center);
    let r = cross(this.f, up);
    if (Math.hypot(...r) < 1e-6) r = cross(this.f, [1, 0, 0]);
    this.r = unit(r);
    this.u = cross(this.r, this.f);
    this.scale = w / 2 / (2 * Math.tan((fovDeg * Math.PI) / 180 / 4));
    this.cx = w / 2;
    this.cy = h / 2;
  }

  project(v: Vec3): { x: number; y: number } | null {
    const d = dot(v, this.f);
    if (d < -0.6) return null;
    const k = 2 / (1 + d);
    return { x: this.cx + this.scale * k * dot(v, this.r), y: this.cy - this.scale * k * dot(v, this.u) };
  }

  unproject(x: number, y: number): Vec3 {
    const X = (x - this.cx) / this.scale;
    const Y = (this.cy - y) / this.scale;
    const rho = Math.hypot(X, Y);
    if (rho < 1e-12) return this.f;
    const c = 2 * Math.atan(rho / 2);
    const side = add(scale(this.r, X / rho), scale(this.u, Y / rho));
    return unit(add(scale(this.f, Math.cos(c)), scale(side, Math.sin(c))));
  }
}
