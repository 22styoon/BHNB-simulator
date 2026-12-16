// CAD(cad/build.py)가 내보낸 제원과 질량. 길이는 mm, 각은 도, 질량은 kg.
import data from './model/telescope.json';

export interface NodeMass {
  part: string;
  kg: number;
  /** 그 마디 좌표에서 본 무게중심 (mm) */
  com: [number, number, number];
}
export const C = data.constants;
export const MASSES = data.nodes as unknown as Record<string, NodeMass>;

export const PART_IDS = [
  'p_tripod', 'p_tray', 'p_mount', 'p_bolt', 'p_slow_ra', 'p_slow_dec', 'p_cw_shaft',
  'p_counterweight', 'p_cw_cap', 'p_rings', 'p_tube', 'p_finder', 'p_diagonal', 'p_eyepiece',
] as const;
export type PartId = (typeof PART_IDS)[number];

export function partMass(id: PartId): number {
  return Object.values(MASSES).filter((n) => n.part === id).reduce((s, n) => s + n.kg, 0);
}
