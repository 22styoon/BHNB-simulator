// 관리자 페이지가 학생 기록에서 뽑아 보여 주는 내용 시험
import { describe, expect, it } from 'vitest';
import { currentRun, duration, groupRows, labsToCsv, merge, notOnRoster, rowView, stageText, summarize, type Student } from '../admin/model';
import type { StudentView } from '../src/classroom/protocol';
import type { LabRecord } from '../src/education/lab-report';
import type { MissionRun } from '../src/education/mission-types';
import { sampleRun } from './class-fixture';

const NOW = 100_000_000;
const view = (id: string, group: number | null, name: string, patch: Partial<StudentView> = {}): StudentView => ({
  id, group, name, source: 'live', joinedAt: 0, lastSeen: NOW, left: false, screen: 'mission/coord-01', hidden: false, idleSec: 0, help: false, helpAt: 0, helpBy: '', stageSince: NOW, device: null, ...patch,
});
const student = (id: string, group: number | null, name: string, runs: MissionRun[] = [], patch: Partial<StudentView> = {}, labs: LabRecord[] = []): Student => ({ ...view(id, group, name, patch), runs, labs });
const lab = (patch: Partial<LabRecord> = {}): LabRecord => ({
  format: 'bhnb-lab-record', formatVersion: 1, recordId: 'l1', lab: 'orion', learner: '', title: '오리온자리의 깊이', status: 'in-progress', stage: '예측함', prediction: '가장 먼 별: 리겔',
  reason: '', actual: '', match: null, revision: '', startedAt: '2027-01-15T01:00:00.000Z', updatedAt: '2027-01-15T01:00:00.000Z', ...patch,
});

describe('학생 줄', () => {
  it('도움 요청이 조작 없음보다 먼저이고, 나간 학생에는 표시하지 않는다', () => {
    const base = { idleSec: 600 };
    expect(rowView(student('a', 1, '가', [], { ...base, help: true, helpAt: NOW - 120_000 }), NOW)).toMatchObject({ flag: 'help', flagText: '도움 요청 2분' });
    expect(rowView(student('a', 1, '가', [], base), NOW)).toMatchObject({ flag: 'idle', flagText: '조작 없음 10분' });
    expect(rowView(student('a', 1, '가', [], { ...base, help: true, left: true }), NOW)).toMatchObject({ flag: null, flagText: '나감' });
    expect(rowView(student('a', 1, '가', [], { lastSeen: NOW - 60_000 }), NOW).flag).toBe('lost');
  });

  it('제출하기 전의 예측은 줄에 적지 않고, 완료한 학생은 조작이 없어도 표시하지 않는다', () => {
    const draft = sampleRun('1조 가', 'predict-A');
    expect(rowView(student('a', 1, '가', [draft]), NOW)).toMatchObject({ note: '', code: '', progress: { at: 0, total: 6 }, where: '좌표계 미션 1 · 예측' });
    const done = sampleRun('1조 가', 'record', 130, { status: 'completed' });
    expect(rowView(student('a', 1, '가', [done], { idleSec: 999 }), NOW)).toMatchObject({ flag: null, done: true, progress: { at: 6, total: 6 }, note: '예측 북쪽 · 다름' });
  });

  it('실습 화면이면 실습 기록의 단계를 보인다', () => {
    expect(rowView(student('a', 1, '가', [], { screen: 'D/orion-depth' }, [lab()]), NOW).where).toBe('오리온자리의 깊이 · 예측함');
    expect(rowView(student('a', 1, '가', [], { screen: 'D/duration' }, [lab()]), NOW).where).toBe('모형 실험 › 적위와 체류 시간');
    const built = lab({ lab: 'telescope', title: '망원경 조립', stage: '부품 14/14 · 차례대로', status: 'completed' });
    expect(rowView(student('a', 1, '가', [], { screen: 'B/build' }, [built]), NOW).where).toBe('망원경 조립 · 부품 14/14 · 차례대로');
  });

  it('중단한 시도보다 지금 시도를 고른다', () => {
    const old = sampleRun('1조 가', 'conclude', 130, { status: 'abandoned', updatedAt: '2027-01-15T02:00:00.000Z' });
    const now = sampleRun('1조 가', 'predict-A', 130, { updatedAt: '2027-01-15T01:00:00.000Z' });
    expect(currentRun(student('a', 1, '가', [old, now]))!.runId).toBe(now.runId);
    expect(stageText(old)).toBe('결론에서 중단');
  });

  it('조별로 묶고 명단의 빈자리를 채운다', () => {
    const list = [student('a', 10, '하'), student('b', 2, '나'), student('c', null, '혼자'), student('d', 2, '가')];
    const roster = [{ group: 2, name: '나' }, { group: 2, name: '안온이' }];
    const groups = groupRows(list, roster, NOW);
    expect(groups.map((g) => g.group)).toEqual([2, 10, null]);
    expect(groups[0].rows.map((r) => [r.name, r.presence])).toEqual([['가', 'on'], ['나', 'on'], ['안온이', 'absent']]);
    expect([...notOnRoster(list, roster)]).toEqual(['a', 'c', 'd']);
    expect(notOnRoster(list, []).size).toBe(0);
  });

  it('시간 쓰기', () => {
    expect([duration(59_000), duration(60_000), duration(3_660_000)]).toEqual(['방금', '1분', '1시간 1분']);
  });
});

describe('반 요약', () => {
  it('학생마다 처음 낸 예측으로 세고, 단계는 지금 시도로 센다', () => {
    const first = sampleRun('1조 가', 'record', 130, { status: 'completed', startedAt: '2027-01-15T01:00:00.000Z', updatedAt: '2027-01-15T01:10:00.000Z' });
    const second = sampleRun('1조 가', 'experiment-A', 40, { startedAt: '2027-01-15T01:20:00.000Z', updatedAt: '2027-01-15T01:30:00.000Z' });
    const draft = sampleRun('1조 나', 'predict-A');
    const s = summarize('coord-01', [student('a', 1, '가', [second, first]), student('b', 1, '나', [draft]), student('c', 1, '다')])!;
    expect([s.joined, s.submitted, s.completed]).toEqual([2, 1, 1]);
    const count = (bars: { id: string; students: unknown[] }[]) => Object.fromEntries(bars.filter((b) => b.students.length).map((b) => [b.id, b.students.length]));
    const chart = (id: string) => s.charts.find((c) => c.id === id)!.bars;
    expect(count(chart('side'))).toEqual({ north: 1 });
    expect(count(s.stages)).toEqual({ 'predict-A': 1, 'experiment-A': 1 });
    expect(count(chart('task-reflect-A'))).toEqual({ all: 1 });
    expect(count(chart('evidence'))).toEqual({ starA: 1 });
    expect(count(chart('code'))).toEqual({ M1: 1 });
    expect(s.submittedLabel).toBe('예측 제출');
    // 글을 쓰는 칸이 없어졌다: 예전 판 기록에 글이 있을 때만 까닭 표를 보인다
    expect(s.reasons).toHaveLength(0);
    const old = { ...first, prediction: { ...first.prediction, text: '적위가 양수라서' } };
    expect(summarize('coord-01', [student('a', 1, '가', [old])])!.reasons).toHaveLength(1);
    expect(summarize('없는미션', [])).toBeNull();
  });

  it('기록이 없는 학생도 합쳐진다', () => {
    expect(merge([view('a', 1, '가')], new Map())).toMatchObject([{ id: 'a', runs: [], labs: [] }]);
  });

  it('실습 표: 엑셀 수식으로 읽히지 않고 쉼표와 따옴표가 안전하다', () => {
    const csv = labsToCsv([student('a', 1, '가', [], {}, [lab({ prediction: '=1+1', reason: '가까워서, "밝아서"' })])]);
    expect(csv.startsWith('﻿학생,')).toBe(true);
    expect(csv).toContain('"가까워서, ""밝아서"""');
    expect(csv).not.toMatch(/,=1\+1/);
  });
});
