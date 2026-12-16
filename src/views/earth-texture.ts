// 세계 지도(Natural Earth, world-atlas)로 지구 텍스처를 캔버스에 그림
import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import land from 'world-atlas/land-110m.json';

export function makeEarthCanvas(w = 2048, h = 1024): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#326ba3';
  ctx.fillRect(0, 0, w, h);

  const topo = land as unknown as Topology<{ land: GeometryCollection }>;
  const geo = feature(topo, topo.objects.land) as unknown as {
    features: { geometry: { type: string; coordinates: number[][][] | number[][][][] } }[];
  };
  const X = (lon: number) => ((lon + 180) / 360) * w;
  const Y = (lat: number) => ((90 - lat) / 180) * h;
  ctx.fillStyle = '#78c1af';
  ctx.strokeStyle = '#a1d9cb';
  ctx.lineWidth = 1;
  for (const f of geo.features) {
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates as number[][][]] : (f.geometry.coordinates as number[][][][]);
    for (const poly of polys) {
      ctx.beginPath();
      for (const ring of poly) {
        ring.forEach(([lon, lat], i) => (i === 0 ? ctx.moveTo(X(lon), Y(lat)) : ctx.lineTo(X(lon), Y(lat))));
        ctx.closePath();
      }
      ctx.fill('evenodd');
      ctx.stroke();
    }
  }
  // 극지방 얼음
  ctx.fillStyle = 'rgba(240,248,255,0.9)';
  ctx.fillRect(0, h * (1 - 12 / 180), w, h);
  // 경위선 (30도 간격)
  ctx.strokeStyle = 'rgba(213,244,255,0.63)';
  ctx.lineWidth = 2.5;
  for (let lon = -180; lon <= 180; lon += 30) {
    ctx.beginPath();
    ctx.moveTo(X(lon), 0);
    ctx.lineTo(X(lon), h);
    ctx.stroke();
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    ctx.beginPath();
    ctx.moveTo(0, Y(lat));
    ctx.lineTo(w, Y(lat));
    ctx.stroke();
  }
  // 적도
  ctx.strokeStyle = 'rgba(255,220,145,0.76)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(0, Y(0));
  ctx.lineTo(w, Y(0));
  ctx.stroke();
  return c;
}
