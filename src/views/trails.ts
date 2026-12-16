import { angleBetween, type Vec3 } from '../engine/coords';

export interface Trail {
  pts: Vec3[];
  retro: boolean[];
  /** true면 이 점 앞에서 선을 끊음 */
  breaks: boolean[];
}

const MAX_POINTS = 6000;

/** 천체가 지나간 자리를 화면 좌표계 벡터로 저장 */
export class TrailSet {
  private map = new Map<string, Trail>();

  clear(): void {
    this.map.clear();
  }

  entries(): IterableIterator<[string, Trail]> {
    return this.map.entries();
  }

  add(id: string, v: Vec3, minSepDeg: number, retro: boolean, breakLine: boolean): void {
    let t = this.map.get(id);
    if (!t) {
      t = { pts: [], retro: [], breaks: [] };
      this.map.set(id, t);
    }
    const last = t.pts[t.pts.length - 1];
    if (last && !breakLine && angleBetween(last, v) < minSepDeg) return;
    t.pts.push(v);
    t.retro.push(retro);
    t.breaks.push(breakLine);
    if (t.pts.length > MAX_POINTS) {
      t.pts.splice(0, 1000);
      t.retro.splice(0, 1000);
      t.breaks.splice(0, 1000);
    }
  }
}
