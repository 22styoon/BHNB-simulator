// 3D 재질의 색을 palette에 묶는다. 재질은 한 번 만들어 두고 쓰므로, [색 반전]을 누르면 여기서 다시 칠한다.
// 화면이 사라질 때까지 쓰는 재질에만 쓴다 (그때그때 만들고 버리는 것은 만든 쪽이 onPalette에서 칠한다).
import type { Color } from 'three';
import { onPalette } from './palette';

export type Hue = () => string;

export function dye<T extends { color: Color }>(material: T, hue: Hue): T {
  const set = () => void material.color.set(hue());
  set();
  onPalette(set);
  return material;
}
