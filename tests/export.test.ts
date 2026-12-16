import { describe, expect, it } from 'vitest';
import { crc32, pngAddText, sceneUrl, stamp, svgWithMeta, type ExportMeta } from '../src/ui/export';

const enc = new TextEncoder();

/** 가장 작은 PNG 뼈대: 서명 + IHDR(13바이트) + IEND */
function tinyPng(): Uint8Array {
  const chunk = (type: string, data: number[]) => {
    const body = new Uint8Array([...enc.encode(type), ...data]);
    const out = new Uint8Array(12 + data.length);
    const v = new DataView(out.buffer);
    v.setUint32(0, data.length);
    out.set(body, 4);
    v.setUint32(8 + data.length, crc32(body));
    return out;
  };
  const ihdr = chunk('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
  const iend = chunk('IEND', []);
  return new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, ...ihdr, ...iend]);
}

/** PNG 덩어리 목록 (CRC 검사 포함) */
function chunks(png: Uint8Array) {
  const v = new DataView(png.buffer, png.byteOffset);
  const out: { type: string; data: Uint8Array; crcOk: boolean }[] = [];
  for (let o = 8; o < png.length;) {
    const n = v.getUint32(o);
    const type = String.fromCharCode(...png.subarray(o + 4, o + 8));
    const data = png.subarray(o + 8, o + 8 + n);
    out.push({ type, data, crcOk: v.getUint32(o + 8 + n) === crc32(png.subarray(o + 4, o + 8 + n)) });
    o += 12 + n;
  }
  return out;
}

const meta: ExportMeta = {
  app: 'BHNB-simulator', experiment: 'MOUNT-01', modelVersion: 'MOUNT-01 v1', created: '2026-12-14T00:00:00.000Z',
  inputs: { latDeg: 37.5 }, assumptions: ['모의 별밭: 실제 하늘이 아님'], seed: 20271, url: 'file:///x.html?lat=37.5#D/field-rotation',
};

describe('내보내기 도구', () => {
  it('CRC-32가 표준 검사값과 같다', () => {
    expect(crc32(enc.encode('123456789'))).toBe(0xcbf43926);
    expect(crc32(enc.encode('IEND'))).toBe(0xae426082);
  });

  it('PNG에 한글 설명을 iTXt로 IHDR 바로 뒤에 넣고, 모든 덩어리의 CRC가 맞다', () => {
    const text = JSON.stringify(meta);
    const out = pngAddText(tinyPng(), 'Comment', text);
    const list = chunks(out);
    expect(list.map((c) => c.type)).toEqual(['IHDR', 'iTXt', 'IEND']);
    expect(list.every((c) => c.crcOk)).toBe(true);
    const d = list[1].data;
    const key = new TextDecoder().decode(d.subarray(0, 7));
    expect(key).toBe('Comment');
    expect([...d.subarray(7, 12)]).toEqual([0, 0, 0, 0, 0]);
    expect(JSON.parse(new TextDecoder().decode(d.subarray(12)))).toEqual(meta);
  });

  it('PNG가 아니면 그대로 돌려준다', () => {
    const junk = enc.encode('not a png at all');
    expect(pngAddText(junk, 'Comment', 'x')).toBe(junk);
  });

  it('장면 주소: 빈 값은 빼고 참은 1로, 해시는 뒤에', () => {
    expect(sceneUrl('file:///C:/a/BHNB-simulator.html', { lat: 37.5, dec: -20, ref: null, derot: 0, grid: true, axes: false }, '#D/field-rotation'))
      .toBe('file:///C:/a/BHNB-simulator.html?lat=37.5&dec=-20&derot=0&grid=1#D/field-rotation');
    expect(sceneUrl('http://localhost:5173/', {}, '#D/sidereal-solar-day')).toBe('http://localhost:5173/#D/sidereal-solar-day');
  });

  it('SVG에 설명과 배경을 넣어도 문서가 하나의 svg로 남는다', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 10 10"><title>t</title><g/></svg>';
    const out = svgWithMeta(svg, { ...meta, assumptions: ['a]]>b'] }, '#06121f');
    expect(out.startsWith('<svg ')).toBe(true);
    expect(out.match(/<svg/g)!.length).toBe(1);
    expect(out).toContain('<metadata><![CDATA[');
    const cdata = out.match(/<!\[CDATA\[([\s\S]*)\]\]><\/metadata>/)![1].replace(/\]\]\]\]><!\[CDATA\[>/g, ']]>');
    expect(JSON.parse(cdata).assumptions).toEqual(['a]]>b']);
  });

  it('파일 이름용 날짜·시각', () => {
    expect(stamp(new Date(2026, 11, 4, 9, 5))).toBe('2026-12-04-0905');
  });
});
