// 할 일 줄: 모든 단계가 짚을 곳을 갖고, '다음'이 활동 고르기의 차례를 따른다.
import { describe, expect, it } from 'vitest';
import { ACTIVITY_GROUPS } from '../src/classroom/activities';
import { GUIDES, GUIDE_ORDER, guideFor, nextActivity, stepNames } from '../src/ui/guide';

describe('할 일 짚기', () => {
  it('단계마다 [단추 이름]이나 짚을 곳(at)이 있다', () => {
    for (const [id, g] of Object.entries(GUIDES)) {
      g.steps.forEach((step, i) => {
        expect(stepNames(step).length > 0 || !!g.at?.[i], `${id} ${i + 1}단계: ${step}`).toBe(true);
      });
    }
  });
  it('세 번째 할 일이 잠긴 활동으로 가면 지금 화면에서 할 일로 바꾼다', () => {
    const open = () => true, locked = () => false;
    for (const [id, g] of Object.entries(GUIDES)) {
      expect(guideFor(id, open), id).toBe(g);
      if (!g.instead) continue;
      const now = guideFor(id, locked)!;
      expect(now.steps.slice(0, 2), id).toEqual(g.steps.slice(0, 2));
      expect(now.steps[2], id).toBe(g.instead.step);
      expect(now.steps[2], id).toMatch(/요$/);
      expect(stepNames(now.steps[2]).length > 0 || !!now.at?.[2], id).toBe(true);
    }
    expect(guideFor('free', locked)!.steps[2]).not.toContain('망원경');
    expect(guideFor('없는/화면', open)).toBeUndefined();
  });
  it('[ ] 안의 이름을 뽑는다', () => {
    expect(stepNames('[동], [남], [서]를 눌러 비교하세요')).toEqual(['동', '남', '서']);
    expect(stepNames('별을 눌러 고르세요')).toEqual([]);
  });
  it('화면의 방향(왼쪽·오른쪽)에 기대지 않는다: 휴대폰에서는 배치가 바뀐다', () => {
    for (const g of Object.values(GUIDES)) for (const step of g.steps) expect(step).not.toMatch(/^(왼쪽|오른쪽) /);
  });
});

describe('다음 활동', () => {
  it('활동 고르기에 늘어선 차례 그대로, 할 일이 있는 활동만', () => {
    const listed = ACTIVITY_GROUPS.flatMap((g) => g.items.map((a) => a.id)).filter((id) => GUIDES[id]);
    expect(GUIDE_ORDER.map((a) => a.id)).toEqual(listed);
    expect(new Set(GUIDE_ORDER.map((a) => a.id))).toEqual(new Set(Object.keys(GUIDES)));
  });
  it('한 주제의 끝에서는 다음 주제의 첫 활동, 마지막에는 없음', () => {
    expect(nextActivity('free')?.id).toBe('celestial');
    expect(nextActivity('retro')?.id).toBe('B/bench');
    expect(nextActivity('C/measure')?.id).toBe('D/duration');
    expect(nextActivity(GUIDE_ORDER[GUIDE_ORDER.length - 1].id)).toBeNull();
    expect(nextActivity('mission/coord-01')).toBeNull();
  });
});
