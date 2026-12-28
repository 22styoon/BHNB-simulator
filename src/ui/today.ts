// 오늘의 질문: 첫 화면에 크게 거는 질문 하나. 날마다 다음 질문으로 넘어가고, 하루 동안은 바뀌지 않는다.
import { GUIDES } from './guide';

/**
 * 앞 활동을 하지 않고 바로 시작해도 되는 활동과, 질문을 두 줄로 놓을 때 둘째 줄이 시작하는 낱말.
 * 줄은 뜻이 끊기는 곳에서 바꾼다. 길이만 맞추면 '어느 / 별자리를'처럼 갈라진다.
 */
const POOL: Record<string, string> = {
  free: '무엇이',
  celestial: '어떻게',
  diurnal: '어디로',
  sun: '어느',
  retro: '거꾸로',
  parallax: '어떻게',
  'B/eyepiece': '무엇이',
  'C/plan': '잘',
  'D/duration': '몇',
  'D/sidereal-solar-day': '꼭',
  'D/orion-depth': '정말',
  'D/star-chart': '별자리는',
};
export const QUESTION_POOL: string[] = Object.keys(POOL);

/** 그 컴퓨터의 달력으로 며칠째인지. 시와 분을 버리고 날짜만 세므로 서머타임이 있는 곳에서도 하루에 1씩 는다 */
export const dayNumber = (date: Date): number => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;

/** 그날 첫 화면에 거는 활동 */
export function questionOfDay(date: Date): string {
  const n = QUESTION_POOL.length;
  return QUESTION_POOL[((dayNumber(date) % n) + n) % n];
}

/** 질문을 두 줄로 나눈 것 */
export function askLines(id: string): [string, string] {
  const { ask } = GUIDES[id];
  const at = ask.indexOf(` ${POOL[id]}`);
  return [ask.slice(0, at), ask.slice(at + 1)];
}
