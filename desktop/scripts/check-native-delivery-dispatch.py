"""Run the actual scheduler with a mocked native backend in an isolated browser.

Bundle the fixture instead of starting a second Vite development server.
"""
import functools
import http.server
import pathlib
import subprocess
import sys
import tempfile
import threading

import webkit_fixture

root = pathlib.Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory(prefix="cerberus-delivery-fixture-") as directory:
    path = pathlib.Path(directory)
    subprocess.run([
        str(root / "node_modules/.bin/esbuild"),
        str(root / "scripts/native-delivery-dispatch-fixture.ts"),
        "--bundle", "--platform=browser", "--format=esm",
        "--outfile=" + str(path / "fixture.js"),
    ], cwd=root, check=True)
    (path / "index.html").write_text(
        '<!doctype html><html><body><script type="module" src="/fixture.js"></script></body></html>',
        encoding="utf-8",
    )
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=directory)
    with http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        webkit_fixture.APP_URL = f"http://127.0.0.1:{server.server_port}"
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            result = webkit_fixture.run_fixture("", timeout=90, ephemeral=True)
        finally:
            server.shutdown()
            thread.join()
sys.exit(result)
