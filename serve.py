"""Local web server for netlab.

Serves the project folder like `python -m http.server`, but tells the browser to check on every load
whether its copies are still valid. Otherwise it may mix old and new modules after a change.
"""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HOST = "127.0.0.1"
PORT = 8000


class RevalidatingHandler(SimpleHTTPRequestHandler):
    """Static file handler whose answers must be revalidated before the browser reuses them."""

    def end_headers(self):
        """Add the cache header to every answer."""
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


def main():
    """Serve the project folder until Ctrl+C."""
    handler = partial(RevalidatingHandler, directory=Path(__file__).resolve().parent)
    with ThreadingHTTPServer((HOST, PORT), handler) as server:
        print(f"netlab: http://localhost:{PORT} (Ctrl+C to stop)", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
