"""헤드리스 크롬(또는 엣지)으로 앱 화면을 찍는 개발용 도구.

사용법
  # 빌드 결과(dist/ 등 정적 폴더)를 찍기
  python scripts/screenshot.py --root dist "index.html?mode=coord" out.png
  # Vite 개발 서버를 잠깐 띄워 찍기 (dev/ 아래 시험 페이지도 가능)
  python scripts/screenshot.py --vite "dev/sphere.html" out.png

선택 인자: --size 1600,900  --wait 8000(ms)  --port 0(자동)
콘솔 오류(Uncaught, Error)는 표준 출력에 함께 보여 줍니다.
"""
import argparse
import functools
import http.server
import os
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BROWSERS = [
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "google-chrome", "chromium", "chromium-browser", "msedge",
]


def find_browser():
    for b in BROWSERS:
        if os.path.isfile(b) or shutil.which(b):
            return b
    sys.exit("크롬이나 엣지를 찾지 못했습니다.")


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def serve_static(root):
    handler = functools.partial(QuietHandler, directory=root)
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, srv.server_address[1]


def start_vite(port):
    node = shutil.which("node")
    vite = os.path.join(ROOT, "node_modules", "vite", "bin", "vite.js")
    if not node or not os.path.isfile(vite):
        sys.exit("Node.js 또는 vite가 없습니다. npm install을 먼저 실행하세요.")
    proc = subprocess.Popen([node, vite, "--port", str(port), "--strictPort", "--host", "127.0.0.1"],
                            cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                            env={**os.environ, "BROWSER": "none"})
    deadline = time.time() + 40
    while time.time() < deadline:
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=2)
            return proc
        except Exception:
            time.sleep(0.5)
    stop(proc)
    sys.exit("Vite 개발 서버가 시작되지 않았습니다.")


def stop(proc):
    if os.name == "nt":
        subprocess.run(["taskkill", "/F", "/T", "/PID", str(proc.pid)], capture_output=True)
    else:
        proc.kill()


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--root", help="정적으로 내보낼 폴더 (예: dist)")
    g.add_argument("--vite", action="store_true", help="Vite 개발 서버 사용")
    ap.add_argument("page")
    ap.add_argument("out")
    ap.add_argument("--size", default="1600,900")
    ap.add_argument("--wait", default="8000")
    ap.add_argument("--port", type=int, default=0)
    a = ap.parse_args()

    browser = find_browser()
    proc = srv = None
    try:
        if a.vite:
            port = a.port or free_port()
            proc = start_vite(port)
        else:
            srv, port = serve_static(os.path.abspath(a.root))
        url = f"http://127.0.0.1:{port}/{a.page.lstrip('/')}"
        out = os.path.abspath(a.out)
        cmd = [browser, "--headless=new", "--disable-gpu-sandbox", "--no-first-run",
               "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist",
               "--hide-scrollbars", f"--window-size={a.size}", f"--virtual-time-budget={a.wait}",
               "--enable-logging=stderr", "--v=0", f"--screenshot={out}", url]
        r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=180)
        for line in r.stderr.splitlines():
            if ("CONSOLE" in line or "Uncaught" in line or "Error" in line) and "GL Driver" not in line and "ReadPixels" not in line and "[vite]" not in line:
                print(line[:400])
        print("saved" if os.path.isfile(out) else "FAILED", out)
    finally:
        if proc:
            stop(proc)
        if srv:
            srv.shutdown()


if __name__ == "__main__":
    main()
