"""헤드리스 크롬/엣지로 tests/index.html 을 실행하고 결과를 출력한다.

사용법:  python tools/run_tests.py
         python tools/run_tests.py --shot index.html out.png   (화면 캡처)
"""

import functools
import http.server
import os
import re
import shutil
import subprocess
import sys
import threading

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
BROWSERS = [
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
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


def serve():
    handler = functools.partial(QuietHandler, directory=ROOT)
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, srv.server_address[1]


def run(browser, args, timeout=90):
    base = [browser, "--headless=new", "--disable-gpu-sandbox", "--no-first-run",
            "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"]
    return subprocess.run(base + args, capture_output=True, text=True, encoding="utf-8",
                          errors="replace", timeout=timeout)


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    browser = find_browser()
    srv, port = serve()
    try:
        if len(sys.argv) >= 4 and sys.argv[1] == "--shot":
            page, out = sys.argv[2], os.path.abspath(sys.argv[3])
            size = sys.argv[4] if len(sys.argv) > 4 else "1600,900"
            wait = sys.argv[5] if len(sys.argv) > 5 else "6000"
            r = run(browser, [f"--window-size={size}", f"--virtual-time-budget={wait}",
                              "--enable-logging=stderr", "--v=0",
                              f"--screenshot={out}", f"http://127.0.0.1:{port}/{page}"])
            for line in r.stderr.splitlines():
                if "CONSOLE" in line or "Uncaught" in line or "Error" in line:
                    print(line[:400])
            print("saved", out)
            return
        r = run(browser, ["--virtual-time-budget=30000", "--dump-dom",
                          f"http://127.0.0.1:{port}/tests/index.html"])
        html = r.stdout
        items = re.findall(r'<li class="(pass|fail)">(.*?)</li>', html, re.S)
        summary = re.search(r'<div id="summary"[^>]*>(.*?)</div>', html, re.S)
        for cls, text in items:
            print(text.replace("&gt;", ">").replace("&lt;", "<").replace("&amp;", "&"))
        print("==", summary.group(1) if summary else "결과 없음 (페이지 오류?)")
        if not items:
            print(r.stderr[-3000:])
        sys.exit(1 if (not items or any(c == "fail" for c, _ in items)) else 0)
    finally:
        srv.shutdown()


if __name__ == "__main__":
    main()
