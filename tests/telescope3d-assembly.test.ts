import { describe, expect, it } from 'vitest';
import { Assembly, RULES, TWIN } from '../src/telescope3d/assembly';
import { INFO } from '../src/telescope3d/info';
import { PART_IDS, type PartId } from '../src/telescope3d/spec';

/** 매뉴얼 순서대로 이 부품까지 끼우고 조인다 */
function upTo(last: PartId): Assembly {
  const a = new Assembly();
  for (const id of PART_IDS.slice(0, PART_IDS.indexOf(last) + 1)) {
    expect(a.attach(id), id).toBeNull();
    a.tighten(id);
  }
  return a;
}

describe('조립 규칙', () => {
  it('안내 순서대로 하면 끝까지 막히지 않는다', () => {
    const a = new Assembly();
    let steps = 0;
    for (let t = a.next(); t; t = a.next()) {
      if (t.kind === 'attach') expect(a.attach(t.id)).toBeNull();
      else expect(a.tighten(t.id)).toBe(true);
      expect(++steps).toBeLessThan(40);
    }
    expect(a.done).toBe(true);
    expect(a.mistakes).toBe(0);
    expect(steps).toBe(PART_IDS.length + PART_IDS.filter((id) => RULES[id].screws).length);
  });
  it('순서는 학생 매뉴얼과 같다: 삼각대와 가대 → 삼각판과 중심축 → 추봉과 추 → 경통 → 부속품 → 미동 손잡이', () => {
    expect(PART_IDS.map((id) => INFO[id].name)).toEqual([
      '삼각대', '가대', '삼각판', '중심축', '추봉', '추', '추봉나사', '경통', '천정미러', '접안렌즈 25 mm', '파인더', '적경 미동 손잡이', '적위 미동 손잡이']);
  });
  it('차례를 앞질러 끼운 부품은 나사부터 조이게 한다', () => {
    const a = upTo('p_center_shaft');
    a.attach('p_slow_ra');
    expect(a.next()).toEqual({ kind: 'tighten', id: 'p_slow_ra' });
    a.tighten('p_slow_ra');
    expect(a.next()).toEqual({ kind: 'attach', id: 'p_cw_shaft' });
  });
  it('연장나사를 잠그지 않으면 가대를 올릴 수 없다', () => {
    const a = new Assembly();
    a.attach('p_tripod');
    expect(a.attach('p_mount')).toMatchObject({ kind: 'loose', id: 'p_tripod', fix: 'tighten' });
    a.tighten('p_tripod');
    expect(a.attach('p_mount')).toBeNull();
  });
  it('중심축은 삼각판과 가대가 모두 있어야 끼우고, 그 전에는 가대에 아무것도 달지 못한다', () => {
    const a = upTo('p_tripod');
    expect(a.check('p_tray')).toMatchObject({ id: 'p_mount' });
    expect(a.check('p_center_shaft')).toMatchObject({ id: 'p_mount' });
    a.attach('p_mount');
    expect(a.check('p_center_shaft')).toMatchObject({ kind: 'order', id: 'p_tray' });
    for (const id of ['p_cw_shaft', 'p_tube', 'p_slow_ra', 'p_slow_dec'] as const) expect(a.check(id), id).toMatchObject({ kind: 'unsafe', id: 'p_center_shaft' });
    a.attach('p_tray');
    expect(a.attach('p_center_shaft')).toBeNull();
    expect(a.check('p_cw_shaft')).toMatchObject({ kind: 'loose', id: 'p_center_shaft' });
  });
  it('추보다 경통을 먼저 올리면 위험하다고 알려 준다', () => {
    const a = upTo('p_center_shaft');
    const p = a.attach('p_tube');
    expect(p).toMatchObject({ kind: 'unsafe', id: 'p_counterweight', fix: 'attach' });
    expect(a.on.has('p_tube')).toBe(false);
    expect(a.mistakes).toBe(1);
  });
  it('추와 경통의 나사를 조이지 않으면 다음 부품을 달 수 없다', () => {
    const a = upTo('p_cw_shaft');
    for (const id of ['p_counterweight', 'p_cw_cap'] as const) expect(a.attach(id)).toBeNull();
    expect(a.attach('p_tube')).toMatchObject({ kind: 'loose', id: 'p_counterweight', fix: 'tighten' });
    a.tighten('p_counterweight');
    expect(a.attach('p_tube')).toBeNull();
    for (const id of ['p_finder', 'p_diagonal'] as const) expect(a.attach(id)).toMatchObject({ kind: 'loose', id: 'p_tube' });
  });
  it('추봉나사를 먼저 잠그거나 끼울 자리가 없으면 까닭이 다르다', () => {
    const a = new Assembly();
    expect(a.check('p_eyepiece')).toMatchObject({ kind: 'socket', id: 'p_diagonal' });
    expect(upTo('p_cw_shaft').check('p_cw_cap')).toMatchObject({ kind: 'order', id: 'p_counterweight' });
  });
  it('되돌리기는 한 일을 거꾸로 푼다', () => {
    const a = new Assembly();
    const done = [];
    for (let t = a.next(); t; t = a.next()) {
      done.push(t);
      if (t.kind === 'attach') a.attach(t.id);
      else a.tighten(t.id);
    }
    for (const t of done.reverse()) expect(a.undo()).toEqual(t);
    expect(a.undo()).toBeNull();
    expect(a.on.size + a.tight.size).toBe(0);
  });
  it('저장한 기록을 되살리고, 규칙에 어긋난 기록은 그 앞까지만 믿는다', () => {
    const a = new Assembly();
    a.replay([{ kind: 'attach', id: 'p_tripod' }, { kind: 'tighten', id: 'p_tripod' }, { kind: 'attach', id: 'p_mount' }, { kind: 'attach', id: 'p_tube' }, { kind: 'attach', id: 'p_tray' }]);
    expect([...a.on]).toEqual(['p_tripod', 'p_mount']);
    expect(a.mistakes).toBe(0);
  });
  it('모르는 부품이 적힌 기록을 만나도 멈추지 않는다 (부품 이름이 바뀐 새 판에서 옛 기록을 읽을 때)', () => {
    for (const odd of [{ kind: 'attach', id: 'p_bolt' }, { kind: 'tighten', id: 'p_rings' }, {}, null]) {
      const a = new Assembly();
      a.replay([{ kind: 'attach', id: 'p_tripod' }, odd as never, { kind: 'attach', id: 'p_tray' }]);
      expect([...a.on]).toEqual(['p_tripod']);
    }
  });
  it('규칙은 뒤의 부품을 요구하지 않는다 (막다른 길이 없다)', () => {
    for (const [i, id] of PART_IDS.entries()) {
      for (const n of [...RULES[id].needs, ...(RULES[id].tight ?? [])]) expect(PART_IDS.indexOf(n.id), `${id} ← ${n.id}`).toBeLessThan(i);
      for (const n of RULES[id].tight ?? []) expect(RULES[n.id].screws?.length).toBeGreaterThan(0);
    }
    for (const [a, b] of Object.entries(TWIN)) expect(TWIN[b!]).toBe(a);
  });
});
