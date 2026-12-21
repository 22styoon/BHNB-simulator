// 수업에서 고를 수 있는 활동 목록과 '이 화면은 지금 활동에 속하는가' 판정.
// 관리자 페이지가 계산 엔진 전체를 싣지 않도록 이름만 따로 적는다.
// 실제 화면과 어긋나지 않는지는 tests/classroom.test.ts와 npm run check:classroom이 확인한다.

export interface Activity {
  /** 주소 (#을 뺀 것) */
  id: string;
  label: string;
}
export interface ActivityGroup {
  label: string;
  items: Activity[];
}

export const ACTIVITY_GROUPS: ActivityGroup[] = [
  {
    label: '미션',
    items: [
      { id: 'mission/coord-01', label: '좌표계 미션 1 · 적위와 북쪽 하늘' },
      { id: 'mission/coord-02', label: '좌표계 미션 2 · 좌표로 별 놓기' },
      { id: 'mission/coord-03', label: '좌표계 미션 3 · 관측 기록 고치기' },
      { id: 'mission/diurnal-01', label: '일주 운동 미션 1 · 지지 않는 별' },
    ],
  },
  {
    label: 'A 천문 현상',
    items: [
      { id: 'A', label: '천문 현상 전체' },
      { id: 'free', label: '자유 탐구' },
      { id: 'celestial', label: '천구와 지평좌표계' },
      { id: 'equatorial', label: '적도좌표계' },
      { id: 'diurnal', label: '일주운동' },
      { id: 'sun', label: '태양의 연주운동' },
      { id: 'parallax', label: '연주시차' },
      { id: 'retro', label: '행성의 역행' },
    ],
  },
  {
    label: 'B 망원경',
    items: [
      { id: 'B', label: '망원경 전체' },
      { id: 'B/bench', label: '광학대' },
      { id: 'B/assembly', label: '빛의 경로' },
      { id: 'B/build', label: '망원경 조립' },
      { id: 'B/eyepiece', label: '접안 시야' },
    ],
  },
  {
    label: 'C 천체 사진',
    items: [
      { id: 'C', label: '천체 사진 전체' },
      { id: 'C/plan', label: '계획' },
      { id: 'C/gear', label: '장비' },
      { id: 'C/expose', label: '노출' },
      { id: 'C/calibrate', label: '보정' },
      { id: 'C/stack', label: '스태킹' },
      { id: 'C/measure', label: '측정' },
    ],
  },
  {
    label: 'D 모형 실험',
    items: [
      { id: 'D', label: '모형 실험 전체' },
      { id: 'D/duration', label: '적위와 체류 시간' },
      { id: 'D/sidereal-solar-day', label: '항성일과 태양일' },
      { id: 'D/field-rotation', label: '적도의·경위대식과 시야 회전' },
      { id: 'D/orion-depth', label: '오리온자리의 깊이' },
      { id: 'D/star-chart', label: '성도 만들기' },
    ],
  },
];

const BY_ID = new Map(ACTIVITY_GROUPS.flatMap((g) => g.items.map((a) => [a.id, a] as const)));
export const isActivity = (id: unknown): id is string => typeof id === 'string' && BY_ID.has(id);

/** 활동 고르기 화면의 주소 */
export const HOME = 'home';

/** 활동의 이름. 활동이 없으면 자유롭게 */
export const activityLabel = (id: string | null): string => (id === null ? '자유롭게 둘러보기' : BY_ID.get(id)?.label ?? id);

/** 학생이 보고 있는 화면의 이름. 'B/eyepiece' → '망원경 › 접안 시야' */
export function screenLabel(screen: string): string {
  if (screen === HOME) return '활동 고르는 중';
  const item = BY_ID.get(screen);
  const m = /^([BCD])\//.exec(screen);
  if (item && m) return `${{ B: '망원경', C: '천체 사진', D: '모형 실험' }[m[1]]} › ${item.label}`;
  if (item && screen.startsWith('mission/')) return `미션 › ${item.label}`;
  return item?.label ?? '';
}

/** 잠금 상태에서 이 화면으로 가도 되는가 */
export function allowedScreen(activity: string | null, locked: boolean, screen: string): boolean {
  if (!locked || activity === null || screen === activity) return true;
  if (screen === HOME) return false;
  if (activity === 'A') return !screen.includes('/') && !/^[BCD]$/.test(screen);
  return screen.startsWith(`${activity}/`);
}
