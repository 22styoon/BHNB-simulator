# 모듈 B 2단계 설계 (망원경 광학)

기획서 [plan.md §5.3](plan.md)의 모듈 B 중 아직 없는 부분을 채운다. 이미 있는 것: 광학대(얇은 렌즈·구면 거울),
망원경 조립(4종 단면도), 접안 시야(배율·실시야·사출동공·한계등급·가우스 근사 분해능, 모의 이중성, 행성 원반).

## 1. 이번 단계 범위

| # | 기획서 요소 | 이번에 만드는 것 |
|---|---|---|
| 1 | 분해능(회절 한계) "별이 에어리 원반으로 보임" | 중앙 차폐를 넣은 에어리 무늬 + 시상 + 초점 흐림 + 색수차를 합친 PSF. 확대 창에 회절 고리가 보임. 도스 한계 116″/D |
| 2 | 시상 "고배율에서 흐려지고 일렁임" | 대기 흔들림 애니메이션(상 흔들림·반짝임), 켜고 끄기 |
| 3 | 수차·중앙 차폐 | 굴절식 대물렌즈 종류(단렌즈·색지움·아포)에 따른 보라색 테두리, 반사식 회절 스파이크(거미발) |
| 4 | 집광력·한계등급 "보이는 별 수" | 별 목록(약 5.8등급)보다 어두운 **모의 배경별**(은하 위도별 별 개수 모형). 구경을 바꾸면 보이는 별 수가 달라짐. 화면에 "모의"로 표시 |
| 5 | 대표 관측 과제 | 실제 이중성(알비레오, 엡실론 리라, 미자르·알코르, 카스토르, 리겔, 알마크, 북극성), 목성의 갈릴레이 위성(실제 천체력), 토성 고리 기울기(실제), 달의 위상 방향과 주요 지형(단순화 지도), 플레이아데스(실시야) |
| 6 | 같은 대상을 60 mm와 200 mm로 비교 | 비교 보기: 두 원형 시야를 나란히(구경·시상·대물렌즈·광학계 중 하나만 다르게) |
| 7 | 망원경 조립 "배치" | 초점 조절(접안렌즈 위치): 광선이 모이거나 퍼지는 모습 + 접안 시야 흐림. 사출동공 위치(아이 릴리프) 표시. 굴절식 색수차 그림 |
| 8 | 장비 | 망원경 대표 구성, 접안렌즈 상자(32~4 mm), 바로 렌즈 2×·3× |
| 9 | 이중성 분해 과제(로드맵 3단계 완료 기준) | 관측 과제 카드(자동 확인) + 관측 기록 표·CSV |

범위 밖: 실제 망원경 제품 시뮬레이션, 구면수차·코마, 성운·은하 표면 밝기, 모듈 C 변경(아래 예외 제외).

## 2. 작업 규칙 (모든 에이전트)

- 작업 폴더의 git 작업 트리에는 **다른 에이전트가 커밋하지 않은 변경**(화면 개편, 16개 파일)과 이전 작업의 추적되지 않은 파일
  (`src/charts/`, `src/lessons/`, `src/engine/sphere.ts`, `src/engine/scenario.ts`, `tests/sphere.test.ts`, `docs/p0-design.md` 등)이 있다.
  **git checkout / stash / reset / clean / commit / 브랜치 전환을 절대 하지 않는다.** 위 파일들은 읽기만 한다.
- 자기 담당 파일만 고친다(§6). 다른 파일을 꼭 고쳐야 하면 고치지 말고 결과의 `apiNotes`에 적는다.
- 화면 글은 한국어, 중학생 수준, 기존 말투("~합니다", "~하세요")와 용어를 따른다. 기호보다 말을 먼저.
- **실제와 모의를 구별한다.** 가상의 별·단순화한 지도는 화면과 코드 주석에 "모의", "단순화"라고 밝힌다. 실제 관측 자료처럼 보이게 하지 않는다.
- **자료 출처**: 손으로 넣는 실제 값(이중성 각거리·위치각·등급, 달 지형 좌표, 별 개수 모형)은 코드 주석에 출처와 기준 연도를 적는다.
  확인할 수 없는 값은 쓰지 않는다. 웹 검색으로 확인해도 된다.
- 기존 별 목록(`src/data/sky-data.json`)과 천체력 라이브러리(astronomy-engine)를 바꾸거나 대체하지 않는다.
- 확인 명령: `npx tsc --noEmit`, `npx vitest run`. `npm run build`는 INTEGRATE·FIX만 실행한다(동시에 `dist/`를 쓰지 않도록).
- 화면 확인: `python -I scripts/screenshot.py --vite "index.html#B/eyepiece" <출력.png> --size 1600,900 --wait 7000`.
  여러 개를 찍을 때는 하나씩 차례로. 결과가 검게 나오면 한 번 더 찍는다. 출력은
  임시 폴더의 `shots/b2/<역할>/` 아래.

## 3. 좌표·방향 규약

- **접평면(각초)**: `observation.tangentPlane`과 같다. 북쪽이 위, 동쪽이 왼쪽인 영상에서 `x`는 오른쪽(서쪽), `y`는 아래쪽(남쪽)이 양수.
- **위치각 PA**: 북쪽에서 동쪽으로 잰 각(천문 관례). 접평면 단위 벡터 = `(x, y) = (−sin PA, −cos PA)`.
- 이중성의 반성 위치: 각거리 ρ, 위치각 θ → `x = −ρ sin θ`, `y = −ρ cos θ`.
- **접안 시야의 방향**: 케플러식·뉴턴식·카세그레인식은 상이 180° 돌아간 도립상(천정 프리즘 없음 가정), 갈릴레이식은 정립상.
  지금처럼 캔버스를 π 회전한다. 화면 가장자리에 "북·동" 방향 표시를 넣는다(회전 반영).

## 4. 엔진 계약

### 4.1 `src/engine/optics.ts` (기반 완료, OPTICS가 검증·보완)

이미 들어간 것: `Objective`, `OBJECTIVES`, `Telescope.objective?`, `Telescope.barlow?`, `CHROMATIC_FRACTION`,
`optics()`의 `barlow, focalEff, objective, eyeRelief, chromaticShift, dawes, chromaticBlur`,
`defocusBlurArcsec(t, offsetMm)`, `EYEPIECE_KIT`, `BARLOWS`, `TELESCOPE_PRESETS`.
바로 렌즈는 안시(B)에만 적용한다(`magnification = focal·barlow / eyepiece`). 모듈 C는 `scope.focal`(직초점)을 그대로 쓴다.

### 4.2 `src/engine/psf.ts` (OPTICS, 새 파일)

```ts
export function besselJ1(x: number): number;                       // 1종 베셀 함수 J1, |오차| < 1e-7
/** 중앙 차폐 비율 eps인 원형 구경의 회절 세기. 중심 1로 정규화. theta 각초 */
export function airyIntensity(thetaArcsec: number, apertureMm: number, wavelengthNm?: number, eps?: number): number;
export function firstDarkRingArcsec(apertureMm: number, wavelengthNm?: number, eps?: number): number; // eps=0이면 1.22λ/D
export interface PsfOptions {
  apertureMm: number; obstruction: number; seeingArcsec: number;
  defocusArcsec?: number;          // 초점 흐림 원 지름(각초). 기하광학 원판(차폐가 있으면 고리)으로 컨볼루션
  chromaticArcsec?: number;        // 청·적 채널에만 더하는 흐림 원 지름(각초). 녹색은 0
  spider?: 0 | 4;                  // 부경 지지대 날개 수(뉴턴·카세그레인 4). 회절 스파이크
}
/** 중심이 가운데인 size×size 영상. r,g,b 각 채널 합이 1이 되도록 정규화(에너지 보존). 파장 R 630, G 550, B 460 nm */
export function psfImageRGB(o: PsfOptions & { size: number; arcsecPerPx: number }): { r: Float32Array; g: Float32Array; b: Float32Array; size: number; peak: number };
/** 중심을 지나는 가로 단면(녹색 채널, 최대 1로 정규화). 두 점광원 단면 합성에 쓴다 */
export function psfProfile(o: PsfOptions, spanArcsec: number, samples: number): number[];
/** 대기 흔들림. t초에서 부드럽게 변하는 상 이동(각초)과 반짝임 계수(0.6~1.4). 같은 seed·t면 같은 값 */
export function seeingMotion(seeingArcsec: number, apertureMm: number, tSeconds: number, seed?: number): { dx: number; dy: number; twinkle: number };
```
- 에어리: `I = [2J1(x)/x − ε²·2J1(εx)/(εx)]² / (1−ε²)²`, `x = π D θ / λ`.
- 시상은 가우스(FWHM = seeing)로 분리 가능한 컨볼루션. 0이면 생략.
- `seeingMotion` 한 축 RMS ≈ 0.35·seeing·(D/100 mm)^(−1/6) (수업용 근사, 주석에 명시).
- 성능: size 256 이하에서 수십 ms 안. 같은 입력이면 캐시해도 좋다.

### 4.3 `src/engine/planet-detail.ts` (PLANETS, 새 파일)

```ts
export interface SkyOffset { x: number; y: number }                // 각초, §3 접평면 규약
export type GalileanId = 'io' | 'europa' | 'ganymede' | 'callisto';
export interface GalileanMoon extends SkyOffset {
  id: GalileanId; ko: string;  // 이오, 유로파, 가니메데, 칼리스토
  behind: boolean;             // 목성 원반 뒤에 가려짐
  transit: boolean;            // 목성 원반 앞을 지남
  mag: number;                 // 대략적 겉보기 등급(이오 5.0, 유로파 5.3, 가니메데 4.6, 칼리스토 5.7 근처, 거리 보정)
}
export function jupiterMoons(timeMs: number): GalileanMoon[];      // astronomy-engine JupiterMoons, 지구에서 본 방향(광행시 고려)
export function saturnRings(timeMs: number): { tiltDeg: number; polePA: number };
// tiltDeg: 지구에서 본 고리면 기울기 B(Illumination().ring_tilt, 부호 포함). polePA: 토성 북극의 위치각(RotationAxis)
export function polePA(body: 'Moon' | 'Mars' | 'Jupiter' | 'Saturn', timeMs: number): number;
export function brightLimbPA(body: BodyId, timeMs: number): number; // 밝은 쪽(태양 방향)의 위치각
export function moonOrientation(timeMs: number): { libLon: number; libLat: number; polePA: number; brightLimbPA: number; phaseFraction: number };
```

### 4.4 `src/engine/moon-map.ts` (PLANETS, 새 파일)

```ts
export interface MoonFeature { id: string; ko: string; kind: 'mare' | 'crater'; lat: number; lon: number; diameterKm: number }
export const MOON_FEATURES: MoonFeature[];   // 주요 바다 10여 개 + 크레이터 6~8개(티코, 코페르니쿠스, 케플러, 플라톤, 아리스타르코스, 클라비우스 …). IAU 행성 지명 목록 좌표
/** 월면 좌표 → 달 원반 위 위치(반지름 1 기준, §3 규약). visible: 지구 쪽 반구에 있음 */
export function moonFeatureOffset(f: MoonFeature, o: ReturnType<typeof moonOrientation>): { x: number; y: number; visible: boolean; rx: number; ry: number };
```
"단순화한 지도: 주요 지형의 위치만"이라고 화면에 표시한다. 질감 사진은 넣지 않는다.

### 4.5 `src/engine/doubles.ts`, `src/engine/faint-stars.ts`, `observation.ts` (TARGETS)

```ts
export interface DoubleStar {
  id: string; ko: string; en: string; hip: number;     // 주성 HIP(별 목록에 있음)
  excludeHips: number[];                                // 별 목록에 따로 있는 구성 별(중복 그리기 방지)
  season: string;                                       // '겨울 저녁' 등
  components: StarComponent[];                          // A는 (0,0)
  note: string;                                         // 관측 포인트(색 대비, 밝기 차이 …)
  source: string; epoch: number;                        // 출처·측정 연도
}
export const DOUBLE_STARS: DoubleStar[];
export const DOUBLE_BY_HIP: Map<number, DoubleStar>;
export function sepPaToOffset(sepArcsec: number, paDeg: number): { x: number; y: number };
```
- 대상: 알비레오(β Cyg), 엡실론 리라(ε¹·ε² 각각 근접 이중성, 네 별), 미자르·알코르, 카스토르 AB, 리겔 A·B, 알마크(γ And A·B), 북극성 A·B.
- `observingTarget`: A에서 고른 별(또는 목록에서 고른 별)의 HIP가 `DOUBLE_BY_HIP`에 있으면 `components`, `doubleId`를 채운다(`separation` 0).
- `fieldStars(target, radius, opts)`: `excludeHips`를 빼고, `opts.synthetic`이면 모의 배경별을 더한다(`synthetic: true`), `opts.limit`보다 어두운 별은 뺀다.
  기본값(옵션 없음)의 결과는 지금과 같아야 한다(모듈 C 호환).

```ts
// faint-stars.ts
export function galacticLatitude(v: Vec3): number;                         // 도
export function starCountPerSqDeg(mag: number, galacticLatDeg: number): number; // N(<mag), 근거 표 주석
export function syntheticFieldStars(center: Vec3, radiusArcsec: number, limitMag: number,
  opts?: { brightest?: number /* 기본 5.8 */; maxStars?: number /* 기본 2500 */ }): FieldStar[];
```
- 하늘을 고정된 칸으로 나눠 칸 번호로 씨앗을 정한다 → 같은 하늘 위치에는 늘 같은 모의 별(대상·장비를 바꿔도 그대로).
- 별이 너무 많으면 밝은 쪽부터 `maxStars`까지만, 잘라낸 사실을 반환값이나 주석으로 알 수 있게.
- `lab-ui.ts`의 `targetControl`/`updateInstrument`: 대상 목록에 묶음을 둔다 — 연습용(모의 이중성, 측광용 모의 별),
  이중성(DOUBLE_STARS), 성단(플레이아데스 = 알키오네 HIP 17702), 태양계 천체, 이름 있는 밝은 별. 값 형식은 지금처럼 `hip<번호>`·천체 id.
- 모듈 C 예외: `src/engine/camera.ts`가 `target.components`가 있으면 반성들도 영상에 그리도록 최소 수정(기존 테스트 유지).

## 5. 화면 계약

### 5.1 `src/views/eyepiece.ts` (VIEW)

```ts
export interface EyepieceOptions {
  timeMs: number;
  focusOffsetMm?: number;                         // 망원경 조립의 초점 조절 값
  motion?: { dx: number; dy: number; twinkle: number } | null; // seeingMotion 결과(각초). null이면 정지
  labels?: boolean;                               // 위성·이중성 이름, 방위 표시
}
export interface EyepieceReport {
  starsDrawn: number; syntheticDrawn: number;     // 그린 별 수(모의 배경별 따로)
  catalogLimitNote: boolean;                      // 한계등급이 별 목록 한계보다 깊어 모의 배경별로 채웠는지
  moons?: { id: string; ko: string; visible: boolean }[];
  ringTiltDeg?: number;
  defocusArcsec: number; chromaticArcsec: number;
}
export function drawEyepiece(canvas: HTMLCanvasElement, scope: Telescope, target: Target, opts: EyepieceOptions): EyepieceReport;
/** 중심부 확대(에어리 무늬가 보이는 축척)와 단면 그래프. 반환: 그린 폭(각초) */
export function drawProfile(canvas: HTMLCanvasElement, scope: Telescope, target: Target, opts: EyepieceOptions): number;
```
- 시야 안 별: 실제 각도 위치, 점 크기는 알아보기 쉽게 키우되 PSF 색(색수차 테두리)·스파이크·흐림은 psf.ts 결과를 반영.
- 확대 창: 실제 축척의 `psfImageRGB` 영상(이중성이면 두 별 합성, 실제 이중성은 가장 가까운 쌍). 회절 고리가 보이게.
- 행성: 목성 위성(이름표, 가려짐), 토성 고리(실제 B, 위치각), 위상의 밝은 쪽 방향(실제), 달은 단순화한 지형.
- 모의 배경별은 실제 별과 같은 모양으로 그리되 `EyepieceReport`로 개수를 알려 UI가 "모의 배경별 N개"를 표시.

### 5.2 `src/views/optical-diagrams.ts` (DIAGRAM)

```ts
export function assemblyDiagram(s: Telescope, opts?: { focusOffsetMm?: number; showChromatic?: boolean }): string;
export function benchDiagram(type, distance, focal) // 시그니처 유지
```
- 초점 조절: 접안렌즈를 정초점 위치에서 δ mm 옮긴 광선 추적(나가는 빛이 모이거나 퍼짐). 정초점이면 평행광. 축척이 다르므로 δ는 과장해 그리고 그렇게 적는다.
- 사출동공: 실제 위치(아이 릴리프 `eyeRelief`)에 동공 원을 그리고 눈동자(7 mm)와 비교. 갈릴레이식은 경통 안쪽 허상.
- 바로 렌즈가 있으면 초점 앞 오목 렌즈로 표시.
- 굴절식 색수차 보기: 청·녹·적 광선이 서로 다른 점에 모이는 확대 그림(축척 과장 표시). 단렌즈 ≫ 색지움 > 아포.
- 광학대 초점 표시: 렌즈 양쪽 초점을 모두 "F"로 표시(중학교 교과서 관례). 거울은 하나.

### 5.3 `src/modules/module-b.ts` 외 (UI)

- 장비 고르기: 망원경 대표 구성(칩 버튼), 접안렌즈 상자(32·25·15·10·6·4 mm), 바로 렌즈(없음·2×·3×), 굴절식이면 대물렌즈 종류.
  기존 슬라이더는 "직접 조절"로 접어 둔다. 구경 슬라이더 간격 1 mm(114·203 mm 허용). `lab-ui.ts`의 `scopeControls`를 바꾸면 모듈 C 장비 탭이 깨지지 않게.
- 망원경 조립 탭: 초점 조절 슬라이더(−5~+5 mm, 0.1)와 "초점 맞추기" 버튼, 색수차 보기 토글(굴절식).
- 접안 시야 탭: 대기 흔들림 토글(기본 켬, `render(dt)`에서 약 20 fps로 다시 그림, 보이지 않으면 멈춤), 비교 보기(항목: 구경·시상·대물렌즈·광학계, 다른 값 하나),
  관측 정보(모의 배경별 수, 위성·고리 기울기, 흐림), "관측 기록" 버튼 → 표 + CSV(UTF-8 BOM).
- 관측 과제(`src/modules/b-missions.ts`): 접안 시야 오른쪽 창 맨 위에 접을 수 있는 카드.
  **교육 원칙(2026-12-13 방향 재설정 문서 반영): 문제 제시 → 예측 → 실험 → 검증 → 기록.** 정답이나 판정을 먼저 보여 주지 않는다.
  - 각 과제는 먼저 **예측 질문**을 보여 주고, 학생이 고른 예측(선택지)과 한 줄 근거를 받은 뒤에야 실험 단계가 열린다.
  - 실험 단계는 자동 확인(✓). 모든 단계를 마치면 **예측과 실제 결과를 나란히** 보여 주고(실제 결과는 엔진 계산값으로 판정, 화면 글자를 읽어 채점하지 않음),
    예측이 틀렸으면 "무엇이 달랐나요?" 수정 근거를 한 줄 더 받는다. 예측·근거·결과·수정 근거는 관측 기록 CSV에도 들어간다.
  - 과제 정의는 **선언적 데이터 + 순수 함수**로 둔다. 나중에 공통 학습 계층(`src/education/` MissionSchema)으로 옮기기 쉽도록 필드 이름을 맞춘다:
    `id, title, goal(학습 목표), module:'B', initial(초기 조건: 대상·장비 프리셋 등), allowed(허용 조작 목록, 이번엔 안내만), prediction{question, choices[]},
    steps[{id, instruction, check(ctx)}], verify(ctx) → {actual, matchesPrediction}, feedback{correct, incorrect}, record(기록 항목 이름 목록)`.
    `src/education/`는 이번 단계에서 만들지 않는다(좌표계 미션 P0에서 설계). `initial`을 적용하는 "과제 시작" 버튼은 이전 장비 상태를 저장해 두었다가 "과제 끝내기"에서 복원한다.

| id | 과제 | 예측 질문(예) | 실험 단계(자동 확인) |
|---|---|---|---|
| b1 | 구경과 분해능 | 각거리 2.5″ 이중성, 60 mm와 200 mm 중 어느 쪽에서 두 별로 보일까? | 모의 이중성 2.5″ · 60 mm에서 보기 → 200 mm에서 보기 → 관측 기록 2개 |
| b2 | 시상과 빈 배율 | 시상 4″인 밤에 배율을 400×로 올리면 더 잘 보일까? | 200 mm·시상 4″ → 배율 400× 넘김(빈 배율 경고) → 배율을 낮춰 더 선명한 상 찾기 |
| b3 | 실시야와 플레이아데스 | 플레이아데스 전체를 한 시야에 넣으려면 배율을 높여야 할까, 낮춰야 할까? | 대상 플레이아데스 → 실시야 1.5° 이상이 되는 접안렌즈 고르기 → 100× 이상과 비교 |
| b4 | 목성의 위성 | 2시간 뒤 목성 위성들의 위치는 그대로일까? | 대상 목성 → 배율 40× 이상 → 시각을 2시간 이상 옮겨 위성 위치 변화 확인 → 기록 |
| b5 | 실제 이중성의 색 | 알비레오를 두 별로 나누는 데 몇 배 정도면 될까?(선택지) | 알비레오 또는 알마크 → 두 별이 나뉘는 가장 낮은 배율 찾기 → 기록 |
| b6 | 색수차와 망원경 종류 | 밝은 별 둘레의 보라색 테두리는 어떤 망원경에서 가장 클까? | 밝은 별이나 목성 → 단렌즈 → 색지움 렌즈 → 반사식 비교 |

- `tests/labs.html`에 B 새 조작 검사를 덧붙인다(기존 검사 유지). `src/modules/labs.css`에 스타일.
- README의 "B 망원경" 절과 수업별 바로가기 표 갱신(새 탭이 없으면 바로가기는 그대로).

## 6. 담당 파일

| 역할 | 파일 |
|---|---|
| OPTICS | `src/engine/optics.ts`, `src/engine/psf.ts`, `tests/psf.test.ts`, `tests/optics.test.ts`(망원경 부분 추가만) |
| PLANETS | `src/engine/planet-detail.ts`, `src/engine/moon-map.ts`, `tests/planet-detail.test.ts` |
| TARGETS | `src/engine/doubles.ts`, `src/engine/faint-stars.ts`, `src/engine/observation.ts`, `src/engine/camera.ts`(§4.5 예외만), `src/modules/lab-ui.ts`(대상 부분만), `tests/targets.test.ts` |
| DIAGRAM | `src/views/optical-diagrams.ts`, `tests/diagrams-b.test.ts` |
| VIEW | `src/views/eyepiece.ts`, `dev/eyepiece.html`, `dev/eyepiece.ts`(대상·장비 격자로 그려 보는 개발용 페이지), `tests/eyepiece.test.ts` |
| UI | `src/modules/module-b.ts`, `src/modules/b-missions.ts`, `src/modules/b-log.ts`, `src/modules/lab-ui.ts`(장비 부분), `src/modules/labs.css`, `tests/labs.html`, `tests/b-missions.test.ts`, `README.md`(B 절) |
| INTEGRATE·FIX | 위 전부 + `src/main.ts`(필요할 때만) |

## 7. 완료 기준

- `npx tsc --noEmit`, `npx vitest run`, `npm run build` 통과. 기존 82개 테스트 유지.
- 1600×900, 1366×768, 390×844에서 B 세 탭이 넘치지 않음. C 장비·노출 탭이 그대로 동작.
- 확대 창에서 구경 200 mm·시상 0″일 때 회절 고리가 보이고, 시상 2″에서 사라짐.
- 2027년 1월 토성 고리 기울기가 약 6~7°로 그려짐(현재 그림은 약 18°로 고정되어 있어 틀림).
- 목성 위성 위치가 astronomy-engine 결과와 맞음(테스트).
- 모의 배경별·단순화 지도에 "모의/단순화" 표시, 이중성 값에 출처·연도 주석.
