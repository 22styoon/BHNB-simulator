// 미션 등록표. 새 미션은 JSON 파일을 만들고 여기에 한 줄 더한다.
import type { Mission } from '../mission-types';
import coord01 from './coord-01.json';
import coord02 from './coord-02.json';
import coord03 from './coord-03.json';
import diurnal01 from './diurnal-01.json';

export const MISSIONS: Mission[] = [coord01, coord02, coord03, diurnal01] as unknown as Mission[];

export function findMission(id: string): Mission | undefined {
  return MISSIONS.find((m) => m.id === id);
}
