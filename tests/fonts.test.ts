// 화면 글에 쓴 글자가 앱에 넣은 글꼴(src/fonts)에 모두 있는지.
// 글자 목록을 따로 적어 두지 않고 woff2 파일 속의 글자표(cmap)를 바로 읽는다. 목록과 파일이 어긋날 일이 없다.
// 소스도 디스크에서 바로 읽는다. vitest는 불러온 css를 빈 글로 바꾸기 때문이다.
// @ts-expect-error 화면 코드의 tsconfig에는 node 형식이 없다
import { readdirSync, readFileSync } from 'node:fs';
// @ts-expect-error 위와 같음
import { brotliDecompressSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

/** 글꼴에 없어서 시스템 글꼴로 나오는 글자. IBM Plex Sans KR에 그리스 문자와 아래 기호가 없다.
 *  여기에 더하기 전에, 이 글자 말고 글꼴에 있는 글자로 바꿔 쓸 수 있는지 먼저 본다 */
const FALLBACK = new Set([
  ...'αβγδεζηθικλμνξοπρστυφχψωΔΣ', // 별의 바이어 이름, 적위 δ, 위도 φ
  ...'µ≈⁻', // 화소 크기 µm, 어림값, e⁻
  ...'✓↻›▸▾☉',
  ...'áš', // 인용한 논문의 저자 이름 (Oplištilová)
]);

const inRepo = (path: string) => new URL(`../${path}`, import.meta.url);
const bytes = (path: string): Uint8Array<ArrayBuffer> => Uint8Array.from(readFileSync(inRepo(path)));

/** woff2에서 cmap과 name 표를 꺼낸다. 두 표는 변환 없이 이어 붙인 뒤 통째로 압축돼 있다 (WOFF2 규격 4.1, 5절) */
function tables(file: Uint8Array): Map<string, DataView> {
  const v = new DataView(file.buffer);
  expect(v.getUint32(0)).toBe(0x774f4632); // 'wOF2'
  const KNOWN = ['cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca'];
  let at = 48;
  const base128 = () => {
    let n = 0;
    for (;;) {
      const b = v.getUint8(at++);
      n = n * 128 + (b & 127);
      if (!(b & 128)) return n;
    }
  };
  const list: { tag: string; start: number; length: number }[] = [];
  let start = 0;
  for (let i = 0; i < v.getUint16(12); i++) {
    const flags = v.getUint8(at++);
    let tag = KNOWN[flags & 63] ?? '';
    if ((flags & 63) === 63) {
      tag = String.fromCharCode(...file.subarray(at, at + 4));
      at += 4;
    }
    let length = base128();
    // glyf와 loca는 변환된 것이 기본(0), 나머지 표는 0이 아니면 변환된 것
    const transformed = tag === 'glyf' || tag === 'loca' ? flags >> 6 !== 3 : flags >> 6 !== 0;
    if (transformed) length = base128();
    list.push({ tag, start, length });
    start += length;
  }
  const data = Uint8Array.from(brotliDecompressSync(file.subarray(at, at + v.getUint32(20))));
  return new Map(list.map((t) => [t.tag, new DataView(data.buffer, t.start, t.length)]));
}

/** 글꼴에 있는 글자 (cmap 형식 4와 12) */
function characters(cmap: DataView): Set<number> {
  const set = new Set<number>();
  for (let i = 0; i < cmap.getUint16(2); i++) {
    const o = cmap.getUint32(4 + i * 8 + 4);
    const format = cmap.getUint16(o);
    if (format === 4) {
      const segments = cmap.getUint16(o + 6) / 2;
      for (let s = 0; s < segments; s++) {
        const last = cmap.getUint16(o + 14 + s * 2);
        const first = cmap.getUint16(o + 16 + (segments + s) * 2);
        for (let c = first; c <= last && c !== 0xffff; c++) set.add(c);
      }
    } else if (format === 12) {
      for (let g = 0; g < cmap.getUint32(o + 12); g++) {
        for (let c = cmap.getUint32(o + 16 + g * 12); c <= cmap.getUint32(o + 20 + g * 12); c++) set.add(c);
      }
    }
  }
  return set;
}

/** 이름표의 글 (윈도우용, UTF-16) */
function names(name: DataView): Map<number, string> {
  const texts = name.getUint16(4);
  return new Map(Array.from({ length: name.getUint16(2) }, (_, i) => {
    const r = 6 + i * 12;
    const at = texts + name.getUint16(r + 10);
    return [name.getUint16(r + 6), Array.from({ length: name.getUint16(r + 8) / 2 }, (_, k) => String.fromCharCode(name.getUint16(at + k * 2))).join('')] as const;
  }));
}

const FILES = { 보통: bytes('src/fonts/bhnb-sans-regular.woff2'), 굵게: bytes('src/fonts/bhnb-sans-bold.woff2') };

describe('앱에 넣은 글꼴', () => {
  const files = ['src', 'admin'].flatMap((dir) => (readdirSync(inRepo(dir), { recursive: true }) as string[]).map((f) => `${dir}/${f}`));
  const sources = ['index.html', ...files.filter((f) => /\.(ts|css|json|html)$/.test(f))].map((path) => ({ path, text: copy(readFileSync(inRepo(path), 'utf8') as string, path) }));

  for (const [style, file] of Object.entries(FILES)) {
    it(`${style}: 300KB보다 작고, 예약된 이름을 쓰지 않으며 저작권과 라이선스 표시가 남아 있다`, () => {
      expect(file.length).toBeGreaterThan(100_000);
      expect(file.length).toBeLessThan(300_000);
      const n = names(tables(file).get('name')!);
      expect(n.get(1)).toBe('BHNB Sans');
      // OFL 3조. 1 묶음 이름, 3 고유 이름, 4 전체 이름, 6 PostScript 이름, 16 활자 묶음 이름
      for (const id of [1, 3, 4, 6, 16]) expect(n.get(id) ?? '', `이름표 ${id}`).not.toMatch(/plex/i);
      expect(n.get(0)).toContain('IBM Corp.');
      expect(n.get(13)).toContain('SIL Open Font License');
    });

    it(`${style}: 화면 글에 쓴 글자가 모두 있다`, () => {
      const has = characters(tables(file).get('cmap')!);
      expect(has.size).toBeGreaterThan(2400);
      const missing: string[] = [];
      for (const { path, text } of sources) {
        for (const c of new Set(text)) {
          if (!has.has(c.codePointAt(0)!) && !FALLBACK.has(c)) missing.push(`${c} (U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}) ${path}`);
        }
      }
      expect(missing, '글꼴에 없는 글자입니다. 한글이면 src/fonts/build.py를 다시 돌리고, 기호면 다른 글자로 바꾸거나 FALLBACK에 더하세요').toEqual([]);
    });
  }

  it('css에 적은 글도 살핀다', () => {
    expect(copy(".a::before { content: '\\25b8 ▾'; } /* 뷁 */", 'a.css')).toContain('▸▾');
    expect(copy('/* 뷁 */ .a {}', 'a.css')).not.toContain('뷁');
    expect(sources.find((s) => s.path === 'src/style.css')?.text.length).toBeGreaterThan(1000);
  });

  it('시스템 글꼴로 나오는 글자 목록에 이미 글꼴에 있는 글자가 없다', () => {
    const has = characters(tables(FILES.보통).get('cmap')!);
    expect([...FALLBACK].filter((c) => has.has(c.codePointAt(0)!))).toEqual([]);
  });
});

/** 주석과 정규식의 글자 범위를 뺀 소스의 글자. \u와 CSS의 \ 뒤 번호, &#번호;로 적은 것도 글자로 바꾼다 */
function copy(source: string, path: string): string {
  let s = source;
  if (/\.html$/.test(path)) s = s.replace(/<!--[\s\S]*?-->/g, '');
  // 글 속의 "/*"(파일 이름 무늬)와 "//"(주소)는 앞이 빈칸이 아니다
  if (/\.(ts|css)$/.test(path)) s = s.replace(/(^|[\s(,;{])\/\*[\s\S]*?\*\//g, '$1');
  if (/\.ts$/.test(path)) s = s.replace(/(^|\s)\/\/.*$/gm, '$1').replace(/\[[^\]\n]*[가-힣ㄱ-ㅎ]-[힣ㅎㅣ][^\]\n]*\]/g, '');
  const hex = (_: string, h: string) => String.fromCodePoint(parseInt(h, 16));
  s = /\.css$/.test(path) ? s.replace(/\\([0-9a-f]{2,6})\s?/gi, hex) : s.replace(/\\u\{([0-9a-f]+)\}/gi, hex).replace(/\\u([0-9a-f]{4})/gi, hex);
  s = s.replace(/&#x([0-9a-f]+);/gi, hex).replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(+d));
  // 줄바꿈, 줄바꿈 없는 빈칸, BOM처럼 모양이 없는 글자는 뺀다
  return s.replace(/[\s\p{C}]/gu, '');
}
