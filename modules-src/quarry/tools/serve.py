#!/usr/bin/env python3
"""Dev server with cross-origin isolation headers (needed for threads/SharedArrayBuffer) and wasm MIME."""
import http.server, sys, functools, pathlib
class H(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()
    def log_message(self, *a): pass
H.extensions_map[".wasm"] = "application/wasm"
port = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
root = pathlib.Path(__file__).resolve().parent.parent / "web"
http.server.ThreadingHTTPServer(("", port), functools.partial(H, directory=str(root))).serve_forever()
