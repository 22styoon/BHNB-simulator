# 모듈 A 참고 구현 (빌드 없는 버전)

이 폴더는 main의 모듈 A(TypeScript + Vite)와 별개로 만든 **참고용** 구현입니다.
기본 앱은 저장소 맨 위의 `index.html`(main)이며, 여기 있는 기능은 필요한 것만 main으로 옮겨 넣습니다.

main에 없는 주요 기능:

- 천구 모형: 밖에서 본 천구, 지평선·천구 적도·자오선·천구의 극
- 좌표 호: 선택한 별의 방위각·고도, 적경·적위를 호로 표시
- 수업 7종과 할 일 목록 (1주차 천구와 지평좌표계, 4주차 적도좌표계 포함)
- 브라우저 안 검증 테스트 33개

## 실행

Node.js 없이 파이썬만 있으면 됩니다.

```bash
cd reference/module-a-nobuild
python -m http.server 8000
# 브라우저에서 http://localhost:8000 을 엽니다
```

테스트는 크롬이나 엣지가 있으면 `python tools/run_tests.py`로 실행합니다.

## 출처

- three.js r0.187 (MIT), astronomy-engine 2.1.19 (MIT): `vendor/`
- 별·별자리 자료: d3-celestial (Copyright (c) 2015, Olaf Frohn, BSD-3), `tools/build_data.py`로 변환. 라이선스 원문: `data/LICENSE-d3-celestial.txt`
- 지구 텍스처: three.js 저장소 `examples/textures/planets/earth_atmos_2048.jpg`를 그대로 씀. three.js 저장소(MIT)에 2011년부터 들어 있는 파일이지만 원래 만든 곳과 라이선스는 적혀 있지 않음 (NASA Blue Marble 계열로 보임). 출처가 분명한 그림이 필요하면 NASA Visible Earth의 Blue Marble(공공 영역)로 바꾸거나, 본 앱처럼 world-atlas 지도로 그린다.
