"""本機啟動：python serve.py，會自動開啟 http://localhost:8000"""
import functools
import http.server
import pathlib
import sys
import webbrowser


class Handler(http.server.SimpleHTTPRequestHandler):
    # 部分 Windows 會把 .js 判成 text/plain，瀏覽器就不肯執行，所以寫死
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".wasm": "application/wasm",
        ".webmanifest": "application/manifest+json",
    }

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
root = str(pathlib.Path(__file__).resolve().parent)
with http.server.ThreadingHTTPServer(("127.0.0.1", port), functools.partial(Handler, directory=root)) as server:
    url = f"http://localhost:{port}"
    print(f"開啟 {url}（按 Ctrl+C 結束）")
    webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
