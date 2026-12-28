// 성도와 일주운동 그래프에 쓰는 SVG 요소.
// 결과는 순수 문자열이므로 브라우저 밖(테스트)에서도 만들 수 있다.

/** 그림 속 글꼴 (style.css의 --sans와 같게). 저장한 SVG를 다른 프로그램으로 열면 뒤의 글꼴로 보인다 */
export const FONT_STACK = '"BHNB Sans", "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif';

export type Attrs = Record<string, string | number | undefined | null | false>;

/** XML 특수 문자 이스케이프 */
export function esc(s: string | number): string {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** 숫자를 짧게 (기본 소수 둘째 자리) */
export function num(n: number, d = 2): string {
  const v = Number(n.toFixed(d));
  return Object.is(v, -0) ? '0' : String(v);
}

function attrs(a: Attrs): string {
  let out = '';
  for (const [k, v] of Object.entries(a)) {
    if (v === undefined || v === null || v === false) continue;
    out += ` ${k}="${esc(typeof v === 'number' ? num(v, 3) : v)}"`;
  }
  return out;
}

/** 요소 하나. children이 없으면 빈 요소로 닫는다 */
export function el(tag: string, a: Attrs = {}, children?: string | string[]): string {
  const body = Array.isArray(children) ? children.join('') : children;
  return body === undefined || body === '' ? `<${tag}${attrs(a)}/>` : `<${tag}${attrs(a)}>${body}</${tag}>`;
}

/** 글자 요소 (내용은 자동 이스케이프) */
export function text(x: number, y: number, content: string, a: Attrs = {}): string {
  return el('text', { x, y, ...a }, esc(content));
}

/** 점 목록 → path d */
export function pathD(points: [number, number][], closed = false): string {
  if (!points.length) return '';
  const d = points.map(([x, y], i) => `${i ? 'L' : 'M'}${num(x)} ${num(y)}`).join('');
  return closed ? `${d}Z` : d;
}

export interface SvgDocOptions {
  width: number;
  height: number;
  /** 기본은 0 0 width height */
  viewBox?: string;
  background?: string | null;
  /** 접근성용 제목 */
  title?: string;
  body: string[];
}

/** 완결된 SVG 문서 */
export function svgDoc(o: SvgDocOptions): string {
  const vb = o.viewBox ?? `0 0 ${o.width} ${o.height}`;
  const parts = [
    o.title ? el('title', {}, esc(o.title)) : '',
    o.background ? el('rect', { x: 0, y: 0, width: '100%', height: '100%', fill: o.background }) : '',
    ...o.body,
  ];
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${num(o.width)}" height="${num(o.height)}" viewBox="${vb}"` +
    ` font-family="${esc(FONT_STACK)}">${parts.join('')}</svg>`
  );
}
