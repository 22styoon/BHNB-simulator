// 조립 규칙. 화면과 상관없는 순수한 상태이므로 따로 시험한다 (tests/telescope3d-assembly.test.ts)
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

const fixed: Need = { id: 'p_center_shaft', kind: 'unsafe', why: '가대가 삼각대에 얹혀만 있습니다. 중심축으로 삼각판과 함께 고정하기 전에 무게를 더하면 통째로 넘어질 수 있습니다.' };
const tubeTight: Need = { id: 'p_tube', kind: 'loose', why: '경통 고정나사를 조이지 않았습니다. 여기에 무언가를 달면 경통이 안장에서 미끄러질 수 있습니다.' };

/** 안내 조립의 순서이기도 하다 */
export const RULES: Record<PartId, Rule> = {
  p_tripod: { needs: [], screws: ['k_leg_1', 'k_leg_2', 'k_leg_3'] },
  p_mount: {
    needs: [{ id: 'p_tripod', kind: 'socket', why: '가대를 올릴 삼각대가 아직 없습니다.' }],
    tight: [{ id: 'p_tripod', kind: 'loose', why: '연장나사를 잠그지 않았습니다. 무거운 가대를 올리면 다리가 미끄러져 짧아집니다.' }],
  },
  p_tray: {
    needs: [
      { id: 'p_tripod', kind: 'socket', why: '삼각판은 삼각대의 세 다리 사이에 댑니다.' },
      { id: 'p_mount', kind: 'order', why: '삼각판은 중심축으로 가대와 함께 고정합니다. 중심축이 박힐 가대를 먼저 올리세요.' },
    ],
  },
  p_center_shaft: {
    needs: [
      { id: 'p_mount', kind: 'socket', why: '중심축은 가대 바닥에 박힙니다. 가대를 먼저 올리세요.' },
      { id: 'p_tray', kind: 'order', why: '중심축은 삼각판과 가대를 한꺼번에 꿰어야 합니다. 삼각판을 먼저 대지 않으면 나중에 끼울 수 없습니다.' },
    ],
    screws: ['k_center_nut'],
  },
  p_cw_shaft: {
    needs: [{ id: 'p_mount', kind: 'socket', why: '추봉은 가대의 적위축 몸통 아래 끝에 돌려 넣습니다.' }, fixed],
    tight: [{ id: 'p_center_shaft', kind: 'loose', why: '은색 너트를 조이지 않았습니다. 삼각판이 헐거우면 다리가 끝까지 벌어지지 않아, 무게를 더할 때 흔들리거나 넘어질 수 있습니다.' }],
  },
  p_counterweight: {
    needs: [{ id: 'p_cw_shaft', kind: 'socket', why: '추는 추봉에 꿰어 올립니다. 추봉을 먼저 끼우세요.' }],
    screws: ['k_cw'],
  },
  p_cw_cap: {
    needs: [
      { id: 'p_cw_shaft', kind: 'socket', why: '추봉나사는 추봉의 끝에 끼웁니다.' },
      { id: 'p_counterweight', kind: 'order', why: '추봉나사를 먼저 잠그면 추가 추봉에 들어가지 못합니다.' },
    ],
  },
  p_tube: {
    needs: [
      { id: 'p_mount', kind: 'socket', why: '경통을 올릴 가대가 아직 없습니다.' },
      fixed,
      { id: 'p_counterweight', kind: 'unsafe', why: '추 없이 경통부터 올리면, 무거운 경통 쪽으로 가대가 갑자기 돌아 경통이 삼각대에 부딪힙니다. 추를 먼저 답니다.' },
      { id: 'p_cw_cap', kind: 'unsafe', why: '추봉나사가 없으면 추의 고정 나사가 풀렸을 때 추가 떨어질 수 있습니다.' },
    ],
    tight: [{ id: 'p_counterweight', kind: 'loose', why: '추의 고정 나사를 조이지 않았습니다. 가대가 기울면 추가 추봉을 따라 미끄러집니다.' }],
    screws: ['k_saddle_1', 'k_saddle_2'],
  },
  p_diagonal: { needs: [{ id: 'p_tube', kind: 'socket', why: '천정미러는 경통의 접안부에 끼웁니다.' }], tight: [tubeTight] },
  p_eyepiece: { needs: [{ id: 'p_diagonal', kind: 'socket', why: '접안렌즈는 천정미러의 윗구멍에 끼웁니다.' }] },
  p_finder: { needs: [{ id: 'p_tube', kind: 'socket', why: '파인더는 경통 뒤쪽의 자리에 답니다.' }], tight: [tubeTight] },
  p_slow_ra: { needs: [{ id: 'p_mount', kind: 'socket', why: '미동 손잡이는 가대의 적경 쪽 노란 축에 끼웁니다.' }, fixed], screws: ['k_slow_ra'] },
  p_slow_dec: { needs: [{ id: 'p_mount', kind: 'socket', why: '미동 손잡이는 가대의 적위 쪽 노란 축에 끼웁니다.' }, fixed], screws: ['k_slow_dec'] },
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
