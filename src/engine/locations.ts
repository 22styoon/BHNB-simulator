export interface Location {
  id: string;
  name: string;
  lat: number;
  lon: number;
  /** 표시용 시간대 (UTC와의 시차, 시간) */
  tz: number;
}

export const LOCATIONS: Location[] = [
  { id: 'seoul', name: '서울', lat: 37.57, lon: 126.98, tz: 9 },
  { id: 'jeju', name: '제주', lat: 33.5, lon: 126.53, tz: 9 },
  { id: 'northpole', name: '북극점', lat: 90, lon: 0, tz: 0 },
  { id: 'arctic', name: '북극권 (트롬쇠)', lat: 69.65, lon: 18.96, tz: 1 },
  { id: 'equator', name: '적도 (싱가포르 부근)', lat: 0, lon: 103.8, tz: 8 },
  { id: 'sydney', name: '남반구 (시드니)', lat: -33.87, lon: 151.21, tz: 10 },
  // 국제 밤하늘 보호구역(아오라키 매켄지)의 테카포 호수. 마운트 존 천문대가 있다
  { id: 'tekapo', name: '뉴질랜드 (테카포)', lat: -44.0, lon: 170.48, tz: 12 },
  { id: 'southpole', name: '남극점', lat: -90, lon: 0, tz: 0 },
];

export const DEFAULT_LOCATION = LOCATIONS[0];
