// 앱이 기대하는 부품, 축, 나사가 3D 모형 파일에 들어 있는지 (모형 자체의 치수는 BHNB-telescope3d 프로젝트가 시험한다)
import { describe, expect, it } from 'vitest';
import { RULES } from '../src/telescope3d/assembly';
import { josa } from '../src/telescope3d/dom';
import { FEATURES, INFO } from '../src/telescope3d/info';
import { MASSES, PART_IDS, partMass } from '../src/telescope3d/spec';
import glbUrl from '../src/telescope3d/model/telescope.glb?inline';

/** glb의 첫 덩어리는 마디 이름이 적힌 JSON이다 */
const bytes = Uint8Array.from(atob(glbUrl.slice(glbUrl.indexOf(',') + 1)), (c) => c.charCodeAt(0));
const view = new DataView(bytes.buffer);
const gltf = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + view.getUint32(12, true)))) as { nodes: { name?: string }[] };
const names = new Set(gltf.nodes.map((n) => n.name ?? ''));

describe('3D 망원경 모형', () => {
  it('glb 파일이고 부품, 축, 경첩, 나사 마디가 모두 있다', () => {
    expect(view.getUint32(0, true)).toBe(0x46546c67);
    const need = ['telescope', ...PART_IDS, 'j_az', 'j_alt', 'j_ra', 'j_dec', 'j_focus', 'j_focus_knob', 's_jack_n', 's_jack_s', 's_az_e', 's_az_w',
      'h_leg_1', 'h_leg_2', 'h_leg_3', 's_leg_1', 's_leg_2', 's_leg_3', ...PART_IDS.flatMap((id) => RULES[id].screws ?? [])];
    expect(need.filter((n) => !names.has(n))).toEqual([]);
    expect(Object.keys(MASSES).filter((n) => !names.has(n))).toEqual([]);
  });

  it('부품마다 설명과 무게가 있고, 설명한 세부가 모형에 있다', () => {
    for (const id of PART_IDS) {
      expect(INFO[id].role.length, id).toBeGreaterThan(5);
      expect(partMass(id), id).toBeGreaterThan(0);
      expect(!!INFO[id].tighten, id).toBe(!!RULES[id].screws);
    }
    const parts = new Set([...names].map((n) => n.split('__')[0]));
    expect(Object.keys(FEATURES).filter((k) => !parts.has(k))).toEqual([]);
  });

  it('조사', () => {
    expect([josa('볼트', '을', '를'), josa('경통', '을', '를'), josa('접안렌즈 25 mm', '을', '를')]).toEqual(['볼트를', '경통을', '접안렌즈 25 mm를']);
  });
});
