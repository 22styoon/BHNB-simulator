import { describe, expect, it } from 'vitest';
import { Assembly, RULES, TWIN } from '../src/telescope3d/assembly';
import { PART_IDS } from '../src/telescope3d/spec';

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
    expect(steps).toBe(PART_IDS.length + 3);
  });
  it('차례를 앞질러 끼운 부품은 나사부터 조이게 한다', () => {
    const a = new Assembly();
    for (const id of ['p_tripod', 'p_tray', 'p_mount', 'p_bolt', 'p_rings'] as const) a.attach(id);
    expect(a.next()).toEqual({ kind: 'tighten', id: 'p_rings' });
    a.tighten('p_rings');
    expect(a.next()).toEqual({ kind: 'attach', id: 'p_slow_ra' });
  });
  it('추보다 경통을 먼저 올리면 위험하다고 알려 준다', () => {
    const a = new Assembly();
    for (const id of ['p_tripod', 'p_tray', 'p_mount', 'p_bolt', 'p_rings'] as const) expect(a.attach(id)).toBeNull();
    a.tighten('p_rings');
    const p = a.attach('p_tube');
    expect(p).toMatchObject({ kind: 'unsafe', id: 'p_counterweight', fix: 'attach' });
    expect(a.on.has('p_tube')).toBe(false);
    expect(a.mistakes).toBe(1);
  });
  it('안장이나 추의 나사를 조이지 않으면 경통을 올릴 수 없다', () => {
    const a = new Assembly();
    for (const id of ['p_tripod', 'p_tray', 'p_mount', 'p_bolt', 'p_cw_shaft', 'p_counterweight', 'p_cw_cap', 'p_rings'] as const) expect(a.attach(id)).toBeNull();
    expect(a.attach('p_tube')).toMatchObject({ kind: 'loose', id: 'p_rings', fix: 'tighten' });
    a.tighten('p_rings');
    expect(a.attach('p_tube')).toMatchObject({ kind: 'loose', id: 'p_counterweight' });
    a.tighten('p_counterweight');
    expect(a.attach('p_tube')).toBeNull();
    expect(a.attach('p_finder')).toMatchObject({ kind: 'loose', id: 'p_tube' });
  });
  it('마개를 먼저 끼우거나 끼울 자리가 없으면 까닭이 다르다', () => {
    const a = new Assembly();
    expect(a.check('p_eyepiece')).toMatchObject({ kind: 'socket', id: 'p_diagonal' });
    for (const id of ['p_tripod', 'p_tray', 'p_mount', 'p_bolt', 'p_cw_shaft'] as const) a.attach(id);
    expect(a.check('p_cw_cap')).toMatchObject({ kind: 'order', id: 'p_counterweight' });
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
    a.replay([{ kind: 'attach', id: 'p_tripod' }, { kind: 'attach', id: 'p_tray' }, { kind: 'attach', id: 'p_tube' }, { kind: 'attach', id: 'p_mount' }]);
    expect([...a.on]).toEqual(['p_tripod', 'p_tray']);
    expect(a.mistakes).toBe(0);
  });
  it('모르는 부품이 적힌 기록을 만나도 멈추지 않는다 (부품 이름이 바뀐 새 판에서 옛 기록을 읽을 때)', () => {
    for (const odd of [{ kind: 'attach', id: 'p_old' }, { kind: 'tighten', id: 'p_old' }, {}, null]) {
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
