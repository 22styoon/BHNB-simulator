// 첫 화면의 오늘의 질문과 오늘 밤 9시 하늘
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ACTIVITY_GROUPS } from '../src/classroom/activities';
import { GUIDES } from '../src/ui/guide';
import { QUESTION_POOL, askLines, questionOfDay } from '../src/ui/today';
import { textWidth } from '../src/charts/star-chart';
import { dotRadius, nineTonight, tonightSky } from '../src/ui/tonight';

/** 시간대를 바꾸고, 정말 바뀌었는지 7월 1일의 시차(분)로 확인한다 */
function zone(tz: string, offset: number): void {
  vi.stubEnv('TZ', tz);
  expect(new Date(2027, 6, 1).getTimezoneOffset(), tz).toBe(offset);
}
afterEach(() => vi.unstubAllEnvs());

describe('오늘의 질문', () => {
  it('모두 활동 고르기에 있는 활동이고 질문이 있다', () => {
    const listed = new Set(ACTIVITY_GROUPS.flatMap((g) => g.items.map((a) => a.id)));
    expect(new Set(QUESTION_POOL).size).toBe(QUESTION_POOL.length);
    for (const id of QUESTION_POOL) {
      expect(listed.has(id), id).toBe(true);
      expect(GUIDES[id]?.ask, id).toMatch(/\?$/);
    }
  });
  it('하루 동안 바뀌지 않는다', () => {
    const id = questionOfDay(new Date(2026, 11, 27, 0, 0, 0));
    for (const [h, m] of [[0, 1], [8, 59], [9, 0], [12, 0], [23, 59]]) expect(questionOfDay(new Date(2026, 11, 27, h, m, 59))).toBe(id);
    expect(questionOfDay(new Date(2026, 11, 28, 0, 0, 0))).not.toBe(id);
  });
  it('날마다 다음 질문으로 간다: 해가 바뀌는 날, 윤일, 서머타임이 시작하고 끝나는 날에도', () => {
    // 뉴욕은 2027년 3월 14일이 23시간, 11월 7일이 25시간이다
    for (const [tz, offset] of [['Asia/Seoul', -540], ['America/New_York', 240], ['Pacific/Auckland', -720], ['UTC', 0]] as const) {
      zone(tz, offset);
      const start = QUESTION_POOL.indexOf(questionOfDay(new Date(2026, 11, 20)));
      for (let d = 0; d < 800; d++) {
        for (const hour of [0, 3, 23]) {
          const day = new Date(2026, 11, 20 + d, hour, 30);
          expect(questionOfDay(day), `${tz} ${day}`).toBe(QUESTION_POOL[(start + d) % QUESTION_POOL.length]);
        }
      }
    }
  });
  it('두 줄로 나눠도 질문의 글은 그대로이고, 한 줄은 열세 글자를 넘지 않는다', () => {
    for (const id of QUESTION_POOL) {
      const lines = askLines(id);
      expect(lines.join(' '), id).toBe(GUIDES[id].ask);
      for (const line of lines) {
        expect(line.length, `${id}: ${line}`).toBeGreaterThan(4);
        expect(line.length, `${id}: ${line}`).toBeLessThanOrEqual(13);
      }
    }
  });
});

describe('오늘 밤 9시 하늘', () => {
  it('어느 나라에서 열어도 그 날짜의 한국 시각 21시', () => {
    for (const [tz, offset] of [['Asia/Seoul', -540], ['America/New_York', 240]] as const) {
      zone(tz, offset);
      expect(new Date(nineTonight(new Date(2026, 11, 27, 23, 30))).toISOString()).toBe('2026-12-27T12:00:00.000Z');
    }
  });
  it('겨울에는 시리우스, 여름에는 안타레스', () => {
    expect(tonightSky(new Date(2027, 0, 20)).names).toEqual(expect.arrayContaining(['시리우스', '리겔', '베텔게우스']));
    const summer = tonightSky(new Date(2027, 6, 10)).names;
    expect(summer).toEqual(expect.arrayContaining(['안타레스', '베가', '알타이르']));
    expect(summer).not.toContain('시리우스');
  });
  it('떠 있는 달과 행성만 적는다', () => {
    // astronomy-engine의 Horizon으로 따로 구한 고도: 2026년 12월 24일 달 38°, 토성 43°, 목성 −7° / 27일 달 −3°, 토성 42°
    expect(tonightSky(new Date(2026, 11, 24)).names.slice(0, 2)).toEqual(['달', '토성']);
    const names = tonightSky(new Date(2026, 11, 27)).names;
    expect(names[0]).toBe('토성');
    for (const down of ['달', '목성', '화성', '금성', '수성']) expect(names).not.toContain(down);
  });
  it('밝은 별일수록 점이 크고, 그림에는 숫자가 아닌 값이 없다', () => {
    for (let m = -1; m < 4; m++) expect(dotRadius(m)).toBeGreaterThan(dotRadius(m + 1));
    for (let d = 0; d < 365; d += 30) expect(tonightSky(new Date(2027, 0, 1 + d)).svg).not.toMatch(/NaN|undefined|Infinity/);
  });
  it('이름이 2.5등급까지의 별을 가리지 않고, 겨울에는 대삼각형의 세 별에 언제나 이름이 있다', () => {
    const covered = (day: Date, size: number): string[] => {
      const { svg } = tonightSky(day, size);
      const all = (re: RegExp) => [...svg.matchAll(re)].map((m) => [...m.slice(1)]);
      const stars = all(/<circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)"\/>/g).map((m) => m.map(Number)).filter(([, , r]) => r >= (dotRadius(2.5) * size) / 300 - 1e-3);
      const names = all(/<text x="([\d.]+)" y="([\d.]+)" font-size="(\d+)">([^<]+)</g);
      expect(stars.length).toBeGreaterThan(20);
      expect(names.length).toBeGreaterThan(5);
      return names.filter(([x, y, font, name]) => stars.some(([sx, sy, r]) => {
        const [left, bottom, f] = [Number(x), Number(y) + Number(font) * 0.14, Number(font)];
        return sx > left - r && sx < left + textWidth(name, f) + r && sy > bottom - f - r && sy < bottom + r;
      })).map(([, , , name]) => `${day.getMonth() + 1}/${day.getDate()} ${size}px ${name}`);
    };
    for (const size of [256, 276, 361]) {
      for (let d = 0; d <= 62; d += 6) {
        const day = new Date(2026, 11, 20 + d);
        expect(covered(day, size)).toEqual([]);
        expect(tonightSky(day, size).names).toEqual(expect.arrayContaining(['시리우스', '베텔게우스', '프로키온']));
      }
      for (const month of [2, 5, 8, 10]) expect(covered(new Date(2027, month, 15), size)).toEqual([]);
    }
  }, 30_000);
});
