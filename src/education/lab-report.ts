// 미션이 아닌 실습(B 관측 과제, C 측광, D 예측)의 결과를 수업 모드에 알리는 통로.
// 받는 쪽(sink)이 없으면 아무 일도 하지 않는다. 그래서 평소 앱의 동작은 달라지지 않는다.
import { newId, normName, type KeyValueStore } from './record';

export type LabStatus = 'in-progress' | 'completed' | 'abandoned';

/** 실습 화면이 알려 주는 내용. 빈 글은 아직 정해지지 않았다는 뜻 */
export interface LabDraft {
  recordId: string;
  /** b1~b6, orion, photometry */
  lab: string;
  title: string;
  status: LabStatus;
  /** 지금 무엇을 하는 중인지 (사람이 읽는 글) */
  stage: string;
  prediction: string;
  reason: string;
  /** 실제 결과. 학생 화면에 이미 나온 것만 적는다 */
  actual: string;
  match: boolean | null;
  revision: string;
}

export interface LabRecord extends LabDraft {
  format: 'bhnb-lab-record';
  formatVersion: 1;
  learner: string;
  startedAt: string;
  updatedAt: string;
}

let sink: ((draft: LabDraft) => void) | null = null;
export function setLabSink(fn: ((draft: LabDraft) => void) | null): void {
  sink = fn;
}
export function reportLab(draft: LabDraft): void {
  sink?.(draft);
}
export const newLabId = newId;

export const LABS_KEY = 'bhnb.class.labs.v1';
const KEEP = 400;

const sameDraft = (a: LabDraft, b: LabDraft) =>
  a.lab === b.lab && a.title === b.title && a.status === b.status && a.stage === b.stage && a.prediction === b.prediction &&
  a.reason === b.reason && a.actual === b.actual && a.match === b.match && a.revision === b.revision;

/** 수업 모드에서만 쓰는 실습 기록 저장소 (미션 기록의 RunStore와 같은 방식) */
export class LabStore {
  constructor(private store: KeyValueStore) {}

  all(): LabRecord[] {
    try {
      const list = JSON.parse(this.store.getItem(LABS_KEY) ?? '[]') as unknown;
      return Array.isArray(list) ? (list as LabRecord[]).filter((r) => r && r.format === 'bhnb-lab-record') : [];
    } catch {
      return [];
    }
  }

  private save(list: LabRecord[]): boolean {
    try {
      this.store.setItem(LABS_KEY, JSON.stringify(list.slice(-KEEP)));
      return true;
    } catch {
      return false;
    }
  }

  /** 바뀐 것이 없으면 false */
  put(learner: string, draft: LabDraft, now = new Date()): boolean {
    const list = this.all();
    const i = list.findIndex((r) => r.recordId === draft.recordId);
    // 앞 학생이 하던 실습이 화면에 남아 있어도 다음 학생의 기록으로 바꾸지 않는다
    if (i >= 0 && normName(list[i].learner) !== normName(learner)) return false;
    if (i >= 0 && sameDraft(list[i], draft)) return false;
    const at = now.toISOString();
    const rec: LabRecord = { format: 'bhnb-lab-record', formatVersion: 1, learner, startedAt: i >= 0 ? list[i].startedAt : at, ...draft, updatedAt: at };
    if (i >= 0) list[i] = rec;
    else list.push(rec);
    return this.save(list);
  }

  forLearner(learner: string): LabRecord[] {
    const name = normName(learner);
    return this.all().filter((r) => normName(r.learner) === name);
  }

  removeLearner(learner: string, keep: (id: string) => boolean = () => false): void {
    const name = normName(learner);
    this.save(this.all().filter((r) => normName(r.learner) !== name || keep(r.recordId)));
  }
}
