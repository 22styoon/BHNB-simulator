"""d3-celestial 원본 데이터로 data/sky.json 을 만든다.

사용법:
    python tools/build_data.py            # 원본을 내려받아 생성
    python tools/build_data.py <폴더>     # 이미 받아 둔 원본 폴더 사용

원본: https://github.com/ofrohn/d3-celestial (BSD-3-Clause, data/ 폴더)
    stars.6.json              6등급까지의 별 (Hipparcos 기반)
    starnames.json            별 이름 (한국어 포함)
    constellations.json       별자리 이름·라벨 위치
    constellations.lines.json 별자리 선

출력 형식 (data/sky.json):
    stars:  [[적경°, 적위°, 등급, B-V, HIP], ...]  밝은 순
    names:  {HIP: [한국어 이름, 영어 이름, 별자리 약자, 바이어/플램스티드 기호]}
    lines:  {별자리 약자: [[[적경°, 적위°], ...], ...]}
    constellations: [[약자, 한국어 이름, 라틴어 이름, 라벨 적경°, 라벨 적위°, 등급(1~3)], ...]
좌표는 모두 J2000 적도좌표.
"""

import json
import os
import sys
import tempfile
import urllib.request

BASE = "https://raw.githubusercontent.com/ofrohn/d3-celestial/master/data/"
FILES = ["stars.6.json", "starnames.json", "constellations.json", "constellations.lines.json"]
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "sky.json")

# 한국천문학회 별자리 이름에 맞춘 보정 (원본은 다른 표기를 씀)
CONST_KO_FIX = {
    "Cyg": "백조자리",
    "Her": "헤르쿨레스자리",
    "Vul": "여우자리",
    "Cep": "케페우스자리",
    "Phe": "봉황새자리",
}
# 수업에서 흔히 쓰는 이름으로 보정
STAR_KO_FIX = {
    11767: "북극성",
    65378: "미자르",
    65477: "알코르",
}


def ra360(lon):
    return lon + 360.0 if lon < 0 else lon


def load(folder, name):
    with open(os.path.join(folder, name), encoding="utf-8") as f:
        return json.load(f)


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")  # 한글 경로 출력 (Windows 콘솔)
    if len(sys.argv) > 1:
        folder = sys.argv[1]
    else:
        folder = tempfile.mkdtemp(prefix="d3c_")
        for name in FILES:
            print("download", name)
            urllib.request.urlretrieve(BASE + name, os.path.join(folder, name))

    stars_raw = load(folder, "stars.6.json")["features"]
    stars = []
    for f in stars_raw:
        lon, lat = f["geometry"]["coordinates"]
        p = f["properties"]
        bv = p.get("bv")
        bv = float(bv) if bv not in ("", None) else 0.6
        stars.append([round(ra360(lon), 4), round(lat, 4), round(float(p["mag"]), 2), round(bv, 3), int(f["id"])])
    stars.sort(key=lambda s: s[2])
    hips = {s[4] for s in stars}

    names_raw = load(folder, "starnames.json")
    names = {}
    for key, v in names_raw.items():
        try:
            hip = int(key)
        except ValueError:
            continue
        if hip not in hips:
            continue
        ko = STAR_KO_FIX.get(hip) or v.get("ko") or ""
        en = v.get("name") or ""
        desig = v.get("desig") or ""
        if not (ko or en or desig):
            continue
        names[hip] = [ko, en, v.get("c") or "", desig]

    lines = {}
    for f in load(folder, "constellations.lines.json")["features"]:
        segs = []
        for line in f["geometry"]["coordinates"]:
            segs.append([[round(ra360(lon), 4), round(lat, 4)] for lon, lat in line])
        lines.setdefault(f["id"], []).extend(segs)

    consts = []
    for f in load(folder, "constellations.json")["features"]:
        p = f["properties"]
        lon, lat = f["geometry"]["coordinates"]
        cid = f["id"]
        ko = CONST_KO_FIX.get(cid, p.get("ko") or p.get("name"))
        consts.append([cid, ko, p.get("name", cid), round(ra360(lon), 3), round(lat, 3), int(p.get("rank", 3))])

    out = {
        "source": "d3-celestial (BSD-3-Clause) data: stars.6, starnames, constellations, constellations.lines",
        "stars": stars,
        "names": names,
        "lines": lines,
        "constellations": consts,
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print(f"wrote {OUT}: {len(stars)} stars, {len(names)} names, {len(lines)} constellations with lines")


if __name__ == "__main__":
    main()
