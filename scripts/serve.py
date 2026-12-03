from __future__ import annotations

import argparse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"


class ProjectHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def do_GET(self):
        if self.path in ("/", "/index.html"):
            self.path = "/frontend/index.html"
        # 打包产物（data/*.json 分片）只存在于 dist/，本地预览时回落到 dist 里取，
        # 这样 127.0.0.1 看到的图和线上 gh-pages 是同一份数据。
        elif self.path.startswith("/data/") and DIST.exists():
            candidate = DIST / self.path.lstrip("/")
            if candidate.is_file():
                self.path = "/dist/" + self.path.lstrip("/")
        super().do_GET()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    server = ThreadingHTTPServer((args.host, args.port), ProjectHandler)
    print(f"Sanguo Spacetime available at http://{args.host}:{args.port}/", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
