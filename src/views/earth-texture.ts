// 세계 지도(Natural Earth, world-atlas)로 지구본에 입힐 지도를 캔버스에 그림.
// 인쇄한 지구본처럼 바다는 옅은 회청색, 땅은 회색, 해안선과 적도는 먹선으로 둔다.
// 밤낮의 명암은 여기서 칠하지 않고 space-view.ts가 태양의 방향으로 입힌다.
import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import land from 'world-atlas/land-110m.json';
import { INK } from './palette';

const SEA = '#e6edf0';
const LAND = '#bfc0bc';

/** 경도 180도를 넘나드는 해안선(시베리아, 피지, 남극)이 지도를 가로지르지 않도록 경도를 이어 붙인다 */
function unwrap(ring: number[][]): number[][] {
  let turn = 0;
  return ring.map(([lon, lat], i) => {
    const step = i ? lon - ring[i - 1][0] : 0;
    if (Math.abs(step) > 180) turn -= Math.sign(step) * 360;
    return [lon + turn, lat];
  });
}

export function makeEarthCanvas(w = 4096, h = w / 2): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  // 선 굵기는 너비 4096인 지도를 기준으로 적는다
  const px = w / 4096;
  ctx.fillStyle = SEA;
  ctx.fillRect(0, 0, w, h);

  const topo = land as unknown as Topology<{ land: GeometryCollection }>;
  const geo = feature(topo, topo.objects.land) as unknown as {
    features: { geometry: { type: string; coordinates: number[][][] | number[][][][] } }[];
  };
  const X = (lon: number) => ((lon + 180) / 360) * w;
  const Y = (lat: number) => ((90 - lat) / 180) * h;
  const polys = geo.features
    .flatMap((f) => (f.geometry.type === 'Polygon' ? [f.geometry.coordinates as number[][][]] : (f.geometry.coordinates as number[][][][])))
    .map((poly) => poly.map(unwrap));
  // 이어 붙인 해안선은 지도 밖으로 나가므로 한 바퀴씩 옮겨 세 번 그린다
  const trace = (ring: number[][]) => {
    for (const turn of [-360, 0, 360]) ring.forEach(([lon, lat], i) => (i === 0 ? ctx.moveTo(X(lon + turn), Y(lat)) : ctx.lineTo(X(lon + turn), Y(lat))));
  };
  ctx.fillStyle = LAND;
  for (const poly of polys) {
    ctx.beginPath();
    for (const ring of poly) {
      const [first, last] = [ring[0], ring[ring.length - 1]];
      // 남극 대륙의 해안선은 극을 한 바퀴 돈다. 남극점까지 채운다
      trace(Math.abs(last[0] - first[0]) > 180 ? [...ring, [last[0], -90], [first[0], -90]] : ring);
    }
    ctx.fill('evenodd');
  }

  ctx.strokeStyle = INK;
  const line = (lon0: number, lat0: number, lon1: number, lat1: number) => {
    ctx.beginPath();
    ctx.moveTo(X(lon0), Y(lat0));
    ctx.lineTo(X(lon1), Y(lat1));
    ctx.stroke();
  };
  // 경위선 (30도 간격)
  ctx.globalAlpha = 0.34;
  ctx.lineWidth = 3 * px;
  for (let lon = -180; lon <= 180; lon += 30) line(lon, 90, lon, -90);
  for (let lat = -60; lat <= 60; lat += 30) if (lat) line(-180, lat, 180, lat);
  // 해안선
  ctx.globalAlpha = 0.85;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  for (const ring of polys.flat()) trace(ring);
  ctx.stroke();
  // 적도
  ctx.globalAlpha = 1;
  ctx.lineWidth = 6 * px;
  line(-180, 0, 180, 0);
  return c;
}
