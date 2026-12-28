# BHNB Sans

앱에 함께 넣는 한글 글꼴입니다. 인터넷이 없는 컴퓨터에서도 같은 글자가 보입니다. `src/fonts.css`가 불러오고, CSS와 캔버스에서는 `'BHNB Sans'`로 부릅니다. 굵기는 400과 700 두 가지입니다.

| 파일 | 크기 |
| --- | --- |
| `bhnb-sans-regular.woff2` | 230 KB |
| `bhnb-sans-bold.woff2` | 261 KB |

## 원본과 라이선스

- 원본: IBM Plex Sans KR 1.001 Regular, Bold ([google/fonts](https://github.com/google/fonts/tree/29731dada3b0ad91a10336c8ef5f25dc690aecc4/ofl/ibmplexsanskr), 커밋 `29731da`)
- 라이선스: SIL Open Font License 1.1 (`OFL.txt`). 빌드하면 앱의 라이선스 원문에도 들어갑니다.
- "Plex"는 예약된 글꼴 이름이라 고친 판에 쓸 수 없습니다. 그래서 글꼴 파일 속 이름을 BHNB Sans로 바꿨습니다. 저작권, 상표, 만든 사람, 라이선스 표시는 그대로 두었습니다.

## 원본에서 바꾼 것

- 글자를 2,732자로 줄였습니다: KS X 1001 한글 2,350자, 한글 낱자, ASCII, 자주 쓰는 기호, 앱의 코드와 자료에 나오는 글자.
- 글꼴 기능은 `ccmp`, `liga`, `kern`만 남겼습니다. `tnum`은 원본에 없습니다. 숫자 폭은 두 굵기 모두 같습니다.
- 힌팅은 남겼습니다. 빼면 파일마다 100~145KB가 줄지만, 화면 배율 100%에서 작은 글자의 가로획이 흐려집니다.

## 다시 만들기

`tests/fonts.test.ts`는 화면 글에 이 글꼴에 없는 글자가 있으면 실패합니다. 한글이 빠졌다면 저장소 폴더에서 아래를 실행합니다. 원본 TTF는 스크립트가 받아 확인하며, 저장소에는 넣지 않습니다.

```sh
python3 -m venv /tmp/bhnb-font
/tmp/bhnb-font/bin/pip install fonttools==4.69.1 brotli==1.2.1
/tmp/bhnb-font/bin/python src/fonts/build.py /tmp/bhnb-font/ttf
```

## 원본에 없는 글자

그리스 문자와 `µ ≈ ⁻ ✓ ↻ › ▸ ▾ ☉ á š`는 원본에 없어서 컴퓨터에 있는 글꼴로 나옵니다. 모양이 컴퓨터마다 조금 다를 수 있습니다. 목록은 `tests/fonts.test.ts`의 `FALLBACK`에 있습니다.
