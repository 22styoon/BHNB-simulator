"""앱에 넣는 한글 글꼴 BHNB Sans를 만든다 (bhnb-sans-regular.woff2, bhnb-sans-bold.woff2).

사용법
  python3 -m venv <가상 환경> && <가상 환경>/bin/pip install fonttools==4.69.1 brotli==1.2.1
  <가상 환경>/bin/python src/fonts/build.py <원본 TTF를 둘 폴더>

원본(IBM Plex Sans KR)은 저장소에 넣지 않는다. 폴더에 없으면 아래 주소에서 받는다.
화면에 새 글자를 써서 tests/fonts.test.ts가 실패하면 이 스크립트를 다시 돌린다.
"""
import hashlib
import sys
import urllib.request
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
SOURCE = 'https://raw.githubusercontent.com/google/fonts/29731dada3b0ad91a10336c8ef5f25dc690aecc4/ofl/ibmplexsanskr/'
FONTS = [
    ('IBMPlexSansKR-Regular.ttf', '53750379270312368cf7641901f43a98dd892e3d9d5798cf25cdc245c85c71c0', 'Regular'),
    ('IBMPlexSansKR-Bold.ttf', '9d82a8be5330f6d7b53121262867b402baca672eb69b852928f06d185d357f7d', 'Bold'),
]


def span(*ranges):
    return {chr(c) for first, last in ranges for c in range(first, last + 1)}


def wanted():
    """넣을 글자. 원본에 없는 글자는 아래 main에서 빠진다."""
    # KS X 1001의 한글 2,350자. EUC-KR에서 0xB0A1부터 0xC8FE까지다
    hangul = {bytes([a, b]).decode('euc-kr') for a in range(0xB0, 0xC9) for b in range(0xA1, 0xFF)}
    # ASCII, 한글 낱자
    basic = span((0x20, 0x7E), (0x3131, 0x318E))
    # 앞으로 쓸 만한 기호: 라틴-1, 문장 부호, 위아래 첨자, 화살표, 수학, 원 숫자, 도형, 낫표와 묶음표
    symbols = span((0xA0, 0xFF), (0x2010, 0x205E), (0x2070, 0x209C), (0x2190, 0x2199), (0x2200, 0x22FF),
                   (0x2460, 0x2473), (0x25A0, 0x25FF), (0x3000, 0x3011)) | set('★☆℃ℓ№Ω⅓⅔⅛⅜⅝⅞♀♂')
    # 앱의 코드와 자료에 나오는 글자 전부 (주석까지 넣어도 몇 자 늘지 않는다)
    files = [ROOT / 'index.html'] + [
        p for d in ('src', 'admin') for p in sorted((ROOT / d).rglob('*')) if p.suffix in ('.ts', '.css', '.json', '.html')]
    app = {c for p in files for c in p.read_text(encoding='utf-8')}
    return hangul, basic | symbols, {c for c in app if c.isprintable()}


def original(folder, name, sha256):
    path = folder / name
    if not path.exists():
        print('받는 중:', SOURCE + name)
        urllib.request.urlretrieve(SOURCE + name, path)
    if hashlib.sha256(path.read_bytes()).hexdigest() != sha256:
        sys.exit(f'{path}가 이 스크립트가 아는 원본과 다릅니다.')
    return path


def rename(font, style):
    """OFL 3조: 고친 판에는 예약된 이름 "Plex"를 쓸 수 없다. 이름만 바꾸고 저작권, 상표, 만든 사람, 라이선스 표시는 둔다."""
    name = font['name']
    version = name.getDebugName(5).removeprefix('Version ')
    ps = f'BHNBSans-{style}'
    for i, text in {
        1: 'BHNB Sans', 2: style, 3: f'{version};BHNB;{ps}', 4: f'BHNB Sans {style}', 6: ps,
        10: f'Modified version (subset, renamed) of IBM Plex Sans KR {version}.',
    }.items():
        name.setName(text, i, 3, 1, 0x409)
    # 16, 17, 25는 원본에 없지만, 원본이 바뀌어 생기더라도 옛 이름이 남지 않게 한다
    for i in (16, 17, 18, 21, 22, 25):
        name.removeNames(nameID=i)


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    folder = Path(sys.argv[1])
    folder.mkdir(parents=True, exist_ok=True)
    hangul, extra, app = wanted()
    for file, sha256, style in FONTS:
        # 원본의 시각을 그대로 두어, 같은 입력이면 같은 파일이 나온다
        font = TTFont(original(folder, file, sha256), recalcTimestamp=False)
        has = {chr(c) for c in font.getBestCmap()}
        if hangul - has:
            sys.exit('원본에 KS X 1001 한글이 모두 있지 않습니다.')
        options = subset.Options()
        # 힌팅은 남긴다: 화면 배율 100%인 윈도우 노트북에서 작은 글자의 가로획이 또렷하다 (약 100~145KB)
        options.hinting = True
        options.name_IDs = ['*']
        # tnum은 원본에 없다. 숫자 폭이 처음부터 같아서 필요 없다. 쓰지 않는 대체 글자 기능은 뺀다
        options.layout_features = ['ccmp', 'liga', 'kern', 'tnum']
        cut = subset.Subsetter(options)
        cut.populate(text=''.join(hangul | extra | app))
        cut.subset(font)
        rename(font, style)
        digits = {font['hmtx'][font.getBestCmap()[ord(c)]][0] for c in '0123456789'}
        if len(digits) != 1:
            sys.exit('숫자 폭이 서로 다릅니다.')
        font.flavor = 'woff2'
        out = HERE / f'bhnb-sans-{style.lower()}.woff2'
        font.save(out)
        print(f'{out.name}: 글자 {len(font.getBestCmap())}개, {out.stat().st_size / 1000:.0f} KB')
    missing = sorted(app - has)
    print(f'원본에 없는 글자 {len(missing)}개 (주석과 정규식 포함):', ' '.join(f'{c}(U+{ord(c):04X})' for c in missing))


main()
