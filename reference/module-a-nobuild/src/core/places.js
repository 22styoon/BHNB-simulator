// 관측 위치 프리셋. tz는 시각 표시에 쓰는 시간대(시).
// 북극·적도는 한국과 같은 경도에 두어 시각 표시를 KST 그대로 쓴다.

export const PLACES = [
  { id: 'seoul', name: '서울', lat: 37.5665, lon: 126.978, tz: 9 },
  { id: 'busan', name: '부산', lat: 35.1796, lon: 129.0756, tz: 9 },
  { id: 'jeju', name: '제주', lat: 33.4996, lon: 126.5312, tz: 9 },
  { id: 'pole', name: '북극', lat: 89.9, lon: 126.978, tz: 9 },
  { id: 'equator', name: '적도 (서울과 같은 경도)', lat: 0, lon: 126.978, tz: 9 },
  { id: 'sydney', name: '시드니 (남반구)', lat: -33.8688, lon: 151.2093, tz: 10 },
  { id: 'southpole', name: '남극', lat: -89.9, lon: 126.978, tz: 9 },
];

export function placeById(id) {
  return PLACES.find((p) => p.id === id) || PLACES[0];
}

export function describePlace(p) {
  const ns = p.lat >= 0 ? 'N' : 'S';
  const ew = p.lon >= 0 ? 'E' : 'W';
  return `${Math.abs(p.lat).toFixed(1)}°${ns} ${Math.abs(p.lon).toFixed(1)}°${ew}`;
}
