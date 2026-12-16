// 조립 규칙. 화면과 상관없는 순수한 상태이므로 따로 시험한다 (tests/assembly.test.ts)
import { PART_IDS, type PartId } from './spec';

export type ProblemKind =
  | 'socket' // 끼울 자리가 아직 없다
  | 'order' // 먼저 하면 다음 부품을 끼울 수 없다
  | 'unsafe' // 끼울 수는 있지만 위험하다
  | 'loose'; // 앞 부품의 나사를 조이지 않았다

export interface Need {
  id: PartId;
  kind: ProblemKind;
  why: string;
}
export interface Problem extends Need {
  /** 'attach' = need.id를 먼저 끼워야 한다, 'tighten' = 조여야 한다, 'remove' = 먼저 빼야 한다 */
  fix: 'attach' | 'tighten' | 'remove';
}
interface Rule {
  needs: Need[];
  /** 끼운 뒤에 따로 조여야 하는 나사 (모델의 k_ 마디) */
  screws?: string[];
  /** 앞 부품의 나사까지 조여 있어야 하는 것 */
  tight?: Need[];
}

const bolted: Need = { id: 'p_bolt', kind: 'unsafe', why: '가대 머리가 삼각대에 얹혀만 있습니다. 중앙 고정 볼트를 조이기 전에 무게를 더하면 통째로 넘어질 수 있습니다.' };
const tubeTight: Need = { id: 'p_tube', kind: 'loose', why: '경통이 밴드에 조여 있지 않습니다. 여기에 무언가를 달면 경통이 미끄러질 수 있습니다.' };

/** 안내 조립의 순서이기도 하다 */
export const RULES: Record<PartId, Rule> = {
  p_tripod: { needs: [] },
  p_tray: { needs: [{ id: 'p_tripod', kind: 'socket', why: '받침판은 삼각대의 세 다리 사이에 걸립니다.' }] },
  p_mount: {
    needs: [
      { id: 'p_tripod', kind: 'socket', why: '가대 머리를 올릴 삼각대가 아직 없습니다.' },
      { id: 'p_tray', kind: 'unsafe', why: '받침판이 다리를 잡아 주지 않으면, 무거운 가대를 올릴 때 다리가 벌어질 수 있습니다.' },
    ],
  },
  p_bolt: { needs: [{ id: 'p_mount', kind: 'socket', why: '볼트는 삼각대 머리를 지나 가대 바닥에 박힙니다. 가대를 먼저 올리세요.' }] },
  p_slow_ra: { needs: [{ id: 'p_mount', kind: 'socket', why: '미동 손잡이는 가대 머리의 적경 웜 축에 끼웁니다.' }, bolted] },
  p_slow_dec: { needs: [{ id: 'p_mount', kind: 'socket', why: '미동 손잡이는 가대 머리의 적위 웜 축에 끼웁니다.' }, bolted] },
  p_cw_shaft: { needs: [{ id: 'p_mount', kind: 'socket', why: '균형추 봉은 적위축 몸통 아래 끝에 돌려 끼웁니다.' }, bolted] },
  p_counterweight: {
    needs: [{ id: 'p_cw_shaft', kind: 'socket', why: '균형추는 봉에 꿰어 올립니다. 봉을 먼저 끼우세요.' }],
    screws: ['k_cw'],
  },
  p_cw_cap: {
    needs: [
      { id: 'p_cw_shaft', kind: 'socket', why: '마개는 균형추 봉의 끝에 끼웁니다.' },
      { id: 'p_counterweight', kind: 'order', why: '마개를 먼저 끼우면 균형추가 봉에 들어가지 못합니다.' },
    ],
  },
  p_rings: {
    needs: [{ id: 'p_mount', kind: 'socket', why: '밴드의 도브테일 바는 가대 머리의 안장에 밀어 넣습니다.' }, bolted],
    screws: ['k_saddle_1', 'k_saddle_2'],
  },
  p_tube: {
    needs: [
      { id: 'p_rings', kind: 'socket', why: '경통을 감싸 줄 밴드가 아직 없습니다.' },
      { id: 'p_counterweight', kind: 'unsafe', why: '균형추 없이 경통부터 올리면, 무거운 경통 쪽으로 가대가 갑자기 돌아 경통이 삼각대에 부딪힙니다. 추를 먼저 답니다.' },
      { id: 'p_cw_cap', kind: 'unsafe', why: '마개가 없으면 나사가 풀렸을 때 균형추가 발등으로 떨어질 수 있습니다.' },
    ],
    tight: [
      { id: 'p_rings', kind: 'loose', why: '안장 나사를 조이지 않았습니다. 이대로 경통을 올리면 밴드째 미끄러져 떨어집니다.' },
      { id: 'p_counterweight', kind: 'loose', why: '균형추의 고정 나사를 조이지 않았습니다. 가대가 기울면 추가 봉을 따라 미끄러집니다.' },
    ],
    screws: ['k_ring_f', 'k_ring_r'],
  },
  p_finder: { needs: [{ id: 'p_tube', kind: 'socket', why: '파인더는 경통 뒤쪽의 자리에 답니다.' }], tight: [tubeTight] },
  p_diagonal: { needs: [{ id: 'p_tube', kind: 'socket', why: '천정 미러는 경통의 접안부에 끼웁니다.' }], tight: [tubeTight] },
  p_eyepiece: { needs: [{ id: 'p_diagonal', kind: 'socket', why: '접안렌즈는 천정 미러의 윗구멍에 끼웁니다.' }] },
};

/** 모양이 똑같아 서로 바꿔 끼워도 되는 부품 */
export const TWIN: Partial<Record<PartId, PartId>> = { p_slow_ra: 'p_slow_dec', p_slow_dec: 'p_slow_ra' };

export type Task = { kind: 'attach' | 'tighten'; id: PartId };

export class Assembly {
  readonly on = new Set<PartId>();
  readonly tight = new Set<PartId>();
  /** 한 일을 순서대로. 되돌리기는 끝에서부터 푼다 */
  readonly log: Task[] = [];
  mistakes = 0;

  needsTightening(id: PartId): boolean {
    return this.on.has(id) && !!RULES[id].screws && !this.tight.has(id);
  }
  /** 지금 끼울 수 없으면 이유를, 끼울 수 있으면 null */
  check(id: PartId): Problem | null {
    for (const n of RULES[id].needs) if (!this.on.has(n.id)) return { ...n, fix: 'attach' };
    for (const n of RULES[id].tight ?? []) if (this.needsTightening(n.id)) return { ...n, fix: 'tighten' };
    return null;
  }
  attach(id: PartId): Problem | null {
    if (this.on.has(id)) return null;
    const p = this.check(id);
    if (p) {
      this.mistakes++;
      return p;
    }
    this.on.add(id);
    this.log.push({ kind: 'attach', id });
    return null;
  }
  tighten(id: PartId): boolean {
    if (!this.needsTightening(id)) return false;
    this.tight.add(id);
    this.log.push({ kind: 'tighten', id });
    return true;
  }
  /** 이 부품에 기대고 있는 부품이 있으면 그중 나중에 끼운 것 */
  blockerOf(id: PartId): PartId | null {
    const order = [...this.on].reverse();
    return order.find((o) => o !== id && RULES[o].needs.some((n) => n.id === id)) ?? null;
  }
  /** 마지막에 한 일을 되돌린다 */
  undo(): Task | null {
    const t = this.log.pop();
    if (!t) return null;
    if (t.kind === 'tighten') this.tight.delete(t.id);
    else {
      this.on.delete(t.id);
      this.tight.delete(t.id);
    }
    return t;
  }
  /** 안내 조립에서 다음에 할 일 */
  next(): Task | null {
    // 차례를 앞질러 끼운 부품도, 끼웠으면 나사부터 조인다
    const [loose] = this.loose();
    if (loose) return { kind: 'tighten', id: loose };
    const id = PART_IDS.find((p) => !this.on.has(p));
    return id ? { kind: 'attach', id } : null;
  }
  /** 아직 조이지 않은 부품 */
  loose(): PartId[] {
    return PART_IDS.filter((id) => this.needsTightening(id));
  }
  get done(): boolean {
    return this.on.size === PART_IDS.length && !this.loose().length;
  }
  reset(): void {
    this.on.clear();
    this.tight.clear();
    this.log.length = 0;
    this.mistakes = 0;
  }
  /** 저장해 둔 기록을 다시 따라 한다. 모르는 부품이나 규칙에 어긋난 것이 나오면 그 앞까지만 믿는다 */
  replay(log: Task[]): void {
    this.reset();
    for (const t of log) {
      if (!PART_IDS.includes(t?.id) || (t.kind === 'attach' ? this.attach(t.id) : !this.tighten(t.id))) break;
    }
    this.mistakes = 0;
  }
}
