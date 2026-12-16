// d3-celestial(BSD-3, Olaf Frohn) 자료를 시뮬레이터용으로 압축합니다.
// 사용법: node scripts/build-star-data.mjs <d3-celestial/data 폴더>
// 원본: https://github.com/ofrohn/d3-celestial/tree/master/data
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir) throw new Error('d3-celestial data 폴더 경로를 넣어 주세요.');
const ra = (lon) => +(((lon % 360) + 360) % 360).toFixed(3);
const r2 = (x) => +x.toFixed(3);

const stars = JSON.parse(readFileSync(join(dir, 'stars.6.json'), 'utf8')).features
  .filter((f) => f.properties.mag <= 5.8)
  .map((f) => [ra(f.geometry.coordinates[0]), r2(f.geometry.coordinates[1]), f.properties.mag, +(+f.properties.bv || 0).toFixed(2), f.id]);

const lines = JSON.parse(readFileSync(join(dir, 'constellations.lines.json'), 'utf8')).features
  .map((f) => ({ id: f.id, lines: f.geometry.coordinates.map((l) => l.map(([a, d]) => [ra(a), r2(d)])) }));

const names = JSON.parse(readFileSync(join(dir, 'constellations.json'), 'utf8')).features
  .map((f) => ({ id: f.id, ko: f.properties.ko, ra: ra(f.geometry.coordinates[0]), dec: r2(f.geometry.coordinates[1]), rank: +f.properties.rank }));

writeFileSync('src/data/sky-data.json', JSON.stringify({
  source: 'd3-celestial (c) 2015 Olaf Frohn, BSD-3-Clause',
  stars, lines, names,
}));
console.log(`별 ${stars.length}개, 별자리 선 ${lines.length}개, 이름 ${names.length}개`);
