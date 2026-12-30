// 화면의 색 두 벌([색 반전])이 서로 어긋나지 않는지: style.css의 변수와 그림의 색, 바꾸고 되돌리기, 글자의 대비.
// style.css는 디스크에서 바로 읽는다. vitest는 불러온 css를 빈 글로 바꾸기 때문이다.
// @ts-expect-error 화면 코드의 tsconfig에는 node 형식이 없다
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import * as palette from '../src/views/palette';
import { LIGHT, PAPER, PRINTED, hueWords, onPalette, setTheme, theme, withPaper, type Theme } from '../src/views/palette';

const file = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
/** 선택자 하나의 { } 안에 적힌 변수 */
function variables(css: string, selector: string): Record<string, string> {
  const from = css.indexOf(selector + ' {');
  expect(from, selector).toBeGreaterThan(-1);
  const body = css.slice(from, css.indexOf('}', from));
  return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*(#[\da-f]{3,6})\s*;/g)].map((m) => [m[1], m[2]]));
}
/** style.css의 변수 이름과 그림의 색 이름 */
const SAME = {
  bg: 'PAPER_BG', text: 'INK', muted: 'MUTED', border: 'BORDER', line: 'LINE', surface: 'SURFACE',
  mark: 'ACCENT', horizontal: 'HORIZONTAL', equatorial: 'EQUATORIAL', solar: 'SOLAR',
} as const;

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const THEMES: [Theme, string][] = [['paper', ':root'], ['night', ':root[data-theme=night]']];
afterEach(() => setTheme('paper'));

describe('색 반전', () => {
  it.each(THEMES)('%s: 화면 요소와 그림의 색이 같다', (name, selector) => {
    setTheme(name);
    const css = variables(file('src/style.css'), selector);
    for (const [key, hue] of Object.entries(SAME)) expect(css[key], `--${key}`).toBe(palette[hue as keyof typeof palette]);
  });

  it.each(THEMES)('%s: 글자와 선의 색이 바탕에서 읽힌다 (4.5:1)', (name, selector) => {
    setTheme(name);
    const css = variables(file('src/style.css'), selector);
    for (const hue of ['INK', 'MUTED', 'ACCENT', 'HORIZONTAL', 'EQUATORIAL', 'SOLAR'] as const) expect(contrast(palette[hue], palette.PAPER_BG), hue).toBeGreaterThan(4.5);
    for (const [ray, hue] of Object.entries(LIGHT)) expect(contrast(hue, palette.PAPER_BG), ray).toBeGreaterThan(4.5);
    expect(contrast(css.accent, css.bg), '강조').toBeGreaterThan(4.5);
    const on = css['on-accent'] === '#fff' ? '#ffffff' : css['on-accent'];
    expect(contrast(on, css.accent), '강조색 단추의 글').toBeGreaterThan(4.5);
    expect(contrast(on, css['accent-deep']), '강조색 단추에 올렸을 때').toBeGreaterThan(4.5);
  });

  it('두 번 누르면 처음의 색으로 돌아온다', () => {
    const before = JSON.stringify([palette.INK, palette.ACCENT, PAPER, LIGHT]);
    setTheme('night');
    expect(theme()).toBe('night');
    expect(palette.INK).not.toBe(PRINTED.INK);
    expect(JSON.stringify([palette.INK, palette.ACCENT, PAPER, LIGHT])).not.toBe(before);
    setTheme('paper');
    expect(JSON.stringify([palette.INK, palette.ACCENT, PAPER, LIGHT])).toBe(before);
  });

  it('색이 바뀔 때만 다시 그리라고 알린다', () => {
    const seen: string[] = [];
    onPalette(() => seen.push(palette.INK));
    setTheme('paper');
    expect(seen).toEqual([]);
    setTheme('night');
    setTheme('night');
    expect(seen).toEqual([palette.INK]);
  });

  it('저장하는 그림은 남색 화면에서도 종이 색으로 그리고, 그린 뒤에는 화면의 색으로 돌아온다', () => {
    setTheme('night');
    const night = palette.INK;
    let told = 0;
    onPalette(() => told++);
    expect(withPaper(() => [palette.INK, palette.PAPER_BG, PAPER.horizon])).toEqual([PRINTED.INK, PRINTED.PAPER_BG, PRINTED.HORIZONTAL]);
    expect(palette.INK).toBe(night);
    // 그리다 실패해도 화면의 색은 되돌린다
    expect(() => withPaper(() => { throw new Error('그림 실패'); })).toThrow('그림 실패');
    expect(palette.INK).toBe(night);
    expect(told).toBe(0);
  });

  it('인쇄용 성도의 칸은 남색 화면에서도 종이다', () => {
    const plate = variables(file('src/modules/chart.css'), '[data-theme=night] .chart-plate[data-style=print]');
    expect(plate).toEqual({ bg: PRINTED.PAPER_BG, text: PRINTED.INK, muted: PRINTED.MUTED, line: PRINTED.LINE });
  });

  it('글에 적힌 선의 색 이름도 화면을 따른다', () => {
    const text = '검은 선과 진분홍 고리, 황토색 선, 파란 원';
    expect(hueWords(text)).toBe(text);
    setTheme('night');
    expect(hueWords(text)).toBe('흰 선과 분홍 고리, 노란색 선, 파란 원');
  });

  it('index.html이 첫 그림 전에 읽는 이름과 단추가 적는 이름이 같다', () => {
    const key = /const KEY = '([^']+)'/.exec(file('src/ui/theme.ts'))![1];
    expect(file('index.html')).toContain(`localStorage.getItem('${key}') === 'night'`);
  });
});
