// 교재용 내보내기: 고해상도 PNG(메타데이터 포함), SVG, 설정 JSON, 장면 주소.
// 앞부분은 순수 함수라 테스트에서 부를 수 있다. 내려받기는 브라우저 전용.
import { INK, MAP_FONT, MUTED, PAPER_BG } from '../views/palette';

/** 내보낸 파일에 함께 적는 설명 (모드, 입력값, 계산 판, 가정, 씨앗) */
export interface ExportMeta {
  app: 'BHNB-simulator';
  /** 실험 ID (TIME-01, MOUNT-01) */
  experiment: string;
  modelVersion: string;
  /** ISO 시각 */
  created: string;
  inputs: Record<string, unknown>;
  results?: Record<string, unknown>;
  assumptions: string[];
  seed?: number | string;
  /** 같은 장면을 다시 여는 주소 */
  url: string;
}

let crcTable: Uint32Array | null = null;

/** PNG가 쓰는 CRC-32 (ISO 3309) */
export function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

/**
 * PNG의 IHDR 바로 뒤에 iTXt 덩어리(UTF-8 글)를 끼워 넣는다. 한글이 들어가므로 tEXt(Latin-1) 대신 iTXt를 쓴다.
 * PNG가 아니면 원본을 그대로 돌려준다.
 */
export function pngAddText(png: Uint8Array, keyword: string, text: string): Uint8Array {
  const ok = PNG_SIGNATURE.every((b, i) => png[i] === b) && String.fromCharCode(...png.subarray(12, 16)) === 'IHDR';
  if (!ok) return png;
  const enc = new TextEncoder();
  const key = enc.encode(keyword.replace(/[^\x20-\x7e]/g, '').slice(0, 79) || 'Comment');
  const body = enc.encode(text);
  // keyword \0 압축여부(0) 압축방식(0) 언어 \0 번역 키워드 \0 본문
  const data = new Uint8Array(key.length + 5 + body.length);
  data.set(key, 0);
  data.set(body, key.length + 5);
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length);
  chunk.set(enc.encode('iTXt'), 4);
  chunk.set(data, 8);
  view.setUint32(8 + data.length, crc32(chunk.subarray(4, 8 + data.length)));
  const ihdrEnd = 8 + 12 + new DataView(png.buffer, png.byteOffset).getUint32(8);
  const out = new Uint8Array(png.length + chunk.length);
  out.set(png.subarray(0, ihdrEnd), 0);
  out.set(chunk, ihdrEnd);
  out.set(png.subarray(ihdrEnd), ihdrEnd + chunk.length);
  return out;
}

/** 같은 장면을 다시 여는 주소. base는 물음표·해시를 뺀 주소 */
export function sceneUrl(base: string, params: Record<string, string | number | boolean | null | undefined>, hash: string): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === null || v === undefined || v === false) continue;
    q.set(k, v === true ? '1' : String(v));
  }
  const qs = q.toString();
  return base + (qs ? '?' + qs : '') + hash;
}

/** 파일 이름에 쓸 날짜·시각 (2026-12-14-1530) */
export function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

// ---------- 브라우저 전용 ----------

/** 지금 페이지 주소에서 물음표·해시를 뺀 부분 (file:// 에서도 동작) */
export const pageBase = () => location.href.split(/[?#]/)[0];

export function downloadBlob(name: string, blob: Blob): boolean {
  try {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return true;
  } catch {
    return false;
  }
}

/** 캔버스에 지도 테두리(겹선)를 두른다. 화면의 .sheet처럼 그림 바깥으로 4px 나간다 */
export function neatline(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1;
  ctx.strokeRect(x - 0.5, y - 0.5, w + 1, h + 1);
  ctx.strokeRect(x - 3.5, y - 3.5, w + 7, h + 7);
}

/** 교재용 그림의 글꼴 */
export const sheetFont = (px: number, bold = false) => `${bold ? 700 : 400} ${px}px ${MAP_FONT}`;

/** 교재용 그림 한 장의 바탕: 종이 위에 제목, 조건 한 줄, 맨 아래 출처. 그림은 부른 쪽이 그린다 */
export function paperSheet(o: { width: number; height: number; scale: number; margin: number; title: string; note: string; source: string }): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = o.width * o.scale;
  canvas.height = o.height * o.scale;
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(o.scale, 0, 0, o.scale, 0, 0);
  ctx.fillStyle = PAPER_BG;
  ctx.fillRect(0, 0, o.width, o.height);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.font = sheetFont(18, true);
  ctx.fillStyle = INK;
  ctx.fillText(o.title, o.margin, o.margin - 2);
  ctx.font = sheetFont(13);
  ctx.fillStyle = MUTED;
  ctx.fillText(o.note, o.margin, o.margin + 25);
  ctx.textBaseline = 'bottom';
  ctx.font = sheetFont(12);
  ctx.fillText(o.source, o.margin, o.height - 6);
  return { canvas, ctx };
}

/** 캔버스를 PNG로 만들고 설명(JSON)을 iTXt로 넣는다 */
export function canvasPng(canvas: HTMLCanvasElement, meta: ExportMeta): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob(async (blob) => {
      if (!blob) return resolve(null);
      try {
        const bytes = pngAddText(new Uint8Array(await blob.arrayBuffer()), 'Comment', JSON.stringify(meta));
        resolve(new Blob([bytes as BlobPart], { type: 'image/png' }));
      } catch {
        resolve(blob);
      }
    }, 'image/png');
  });
}

/**
 * SVG 문서를 캔버스에 그린다 (PNG로 내보낼 때). width·height는 SVG의 크기, scale배로 그린다.
 * 그림으로 불러오므로 바깥 글꼴은 못 쓰고 컴퓨터에 깔린 글꼴로 그린다. 실패하면 null.
 */
export function svgCanvas(svg: string, width: number, height: number, scale: number): Promise<HTMLCanvasElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = Math.round(width * scale);
        c.height = Math.round(height * scale);
        c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
        resolve(c);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  });
}

/** SVG 문서 맨 앞에 설명(JSON)을 넣는다. 바탕과 글자 테두리를 이미 갖춘 문서(성도)는 이것만 쓴다 */
export function svgAddMeta(svg: string, meta: ExportMeta, extra = ''): string {
  const json = JSON.stringify(meta, null, 1).replace(/]]>/g, ']]]]><![CDATA[>');
  return svg.replace(/^(<svg[^>]*>)/, `$1<metadata><![CDATA[${json}]]></metadata>${extra}`);
}

/** SVG 문서에 설명(JSON)과 글자 테두리 스타일을 넣는다 (화면에서는 CSS가 맡던 것) */
export function svgWithMeta(svg: string, meta: ExportMeta, background: string): string {
  return svgAddMeta(svg, meta,
    `<style>text{paint-order:stroke fill;stroke:${background};stroke-width:3px;stroke-linejoin:round}</style>`
    + `<rect x="0" y="0" width="100%" height="100%" fill="${background}"/>`);
}
