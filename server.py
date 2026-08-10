#!/usr/bin/env python3
"""Rig Trainer server — Python standard library only (no pip, no npm, no build).

The app is static: twelve <script> tags, one stylesheet, and progress kept in
localStorage. So this server has exactly one job — hand those files to a
browser — and it is written to do only that job:

  * The site is read into memory once, at startup. A request is an exact dict
    lookup against that map, never a filesystem path. There is nothing to
    traverse, no symlink to follow, no file the process can be talked into
    opening, because after boot it never opens one again.
  * GET and HEAD only. Nothing here accepts a body, so nothing parses one.
  * Every response carries a CSP that matches what the app actually does:
    its own scripts, its own stylesheet, and no network access whatsoever.

Run:
    python3 server.py             # binds 0.0.0.0:8123
    PORT=8080 python3 server.py   # override the port
    ACCESS_LOG=1 python3 server.py

Threaded, so a phone pulling twelve scripts at once doesn't queue behind
itself. Python 3.8+.
"""

from __future__ import annotations

import gzip
import hashlib
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Dict, NamedTuple, Optional
from urllib.parse import unquote, urlparse

# --- Configuration ----------------------------------------------------------
ROOT = Path(__file__).resolve().parent

PORT = int(os.environ.get("PORT", "8123"))
HOST = os.environ.get("HOST", "0.0.0.0")

# Off by default: the useful signal from a single-page app is "it booted", and
# a per-request line for twelve scripts × every reload is just noise.
ACCESS_LOG = os.environ.get("ACCESS_LOG", "").lower() not in ("", "0", "false", "no")

# A ceiling on live connections. Browsers hold up to six per origin and keep
# them open, so this is roughly twenty devices — far more than a driveway's
# worth of phones, and far below the thread count that would matter. It is the
# same limit dockerRun.sh enforces from outside with --pids-limit; having it
# here too means the process refuses politely instead of being killed.
MAX_CONNECTIONS = int(os.environ.get("MAX_CONNECTIONS", "128"))

# Idle sockets are cheap but not free, and a connection that opens and then
# says nothing is the classic way to tie one up. Fifteen seconds is longer
# than any real request and shorter than any attack is willing to wait.
SOCKET_TIMEOUT = 15

# --- What gets published ----------------------------------------------------
# An allowlist, not a document root: only these directories are walked, and
# only files whose extension appears in MIME below. Everything else in the
# project — README.md, .claude/, the Dockerfile, an editor's stray backup —
# is invisible to the server whether or not it lands in the image.
ASSET_DIRS = ("css", "js")

MIME = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/vnd.microsoft.icon",
    ".webmanifest": "application/manifest+json",
}

# Text compresses ~4× and the whole site is well under a megabyte, so both
# copies are held in memory and the right one is picked per request.
COMPRESSIBLE = {".html", ".css", ".js", ".json", ".svg", ".webmanifest"}

# Headers on every response, including errors.
#
# The CSP is written from what the app is, not from a template: no inline
# script, no inline style, no eval, no fetch/XHR/WebSocket, no images, no
# fonts, no workers. `default-src 'none'` denies all of that by default and
# the three directives below open only what index.html actually loads. If a
# future feature needs the network, it will fail loudly here first — which is
# the point, for an app whose selling line is that it works with the wifi off.
#
# frame-ancestors replaces X-Frame-Options in every browser that ships this
# app's canvas features, so the legacy header is deliberately absent.
SECURITY_HEADERS = {
    "Content-Security-Policy": (
        "default-src 'none'; "
        "script-src 'self'; "
        "style-src 'self'; "
        "img-src 'self'; "
        "base-uri 'none'; "
        "form-action 'none'; "
        "frame-ancestors 'none'"
    ),
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    # The game reads touch, pointer and keyboard events and nothing else.
    "Permissions-Policy": (
        "geolocation=(), camera=(), microphone=(), usb=(), payment=(), "
        "accelerometer=(), gyroscope=(), magnetometer=()"
    ),
}


class Asset(NamedTuple):
    """One preloaded file: both encodings, its type, and its validators."""

    body: bytes
    gz: Optional[bytes]
    ctype: str
    etag: str
    etag_gz: str


def _etag(data: bytes) -> str:
    return '"' + hashlib.sha256(data).hexdigest()[:16] + '"'


def load_site() -> Dict[str, Asset]:
    """Read the whole site into memory. Called once, before the socket opens.

    Anything wrong with the layout is a startup failure with a clear message,
    not a 404 discovered by a player halfway through level 7.
    """
    site: Dict[str, Asset] = {}

    def add(url: str, path: Path) -> Asset:
        body = path.read_bytes()
        suffix = path.suffix.lower()
        gz = None
        if suffix in COMPRESSIBLE and len(body) > 1024:
            # mtime=0 so the same input always produces the same bytes, which
            # keeps the gzip ETag stable across rebuilds of an unchanged file.
            packed = gzip.compress(body, 9, mtime=0)
            if len(packed) < len(body) * 0.9:
                gz = packed
        asset = Asset(
            body=body,
            gz=gz,
            ctype=MIME[suffix],
            etag=_etag(body),
            etag_gz=_etag(body)[:-1] + '-gz"',
        )
        site[url] = asset
        return asset

    index = ROOT / "index.html"
    if not index.is_file():
        raise SystemExit(f"✗ {index} is missing — nothing to serve.")
    # Both spellings resolve to the same object; the app has no other routes.
    site["/index.html"] = add("/", index)

    for name in ASSET_DIRS:
        directory = ROOT / name
        if not directory.is_dir():
            raise SystemExit(f"✗ {directory} is missing — nothing to serve.")
        for path in sorted(directory.rglob("*")):
            # Skip dotfiles and anything whose type we are not prepared to
            # declare: served with the wrong Content-Type, a stray file is a
            # liability, and `nosniff` means the browser will not rescue us.
            if not path.is_file() or path.name.startswith("."):
                continue
            if path.suffix.lower() not in MIME:
                continue
            add("/" + path.relative_to(ROOT).as_posix(), path)

    return site


SITE = load_site()


def _safe(text: str, limit: int = 200) -> str:
    """Sanitize untrusted text bound for the log.

    A request path is attacker-controlled and container logs are read by
    humans in terminals, so control characters — newlines that forge a second
    log line, ANSI escapes that rewrite the screen — are stripped here.
    """
    return "".join(c if c.isprintable() else "?" for c in text[:limit])


class Handler(BaseHTTPRequestHandler):
    server_version = "rig-trainer"
    protocol_version = "HTTP/1.1"
    timeout = SOCKET_TIMEOUT

    def version_string(self):
        # The default is "BaseHTTP/0.6 Python/3.12.13", which tells anyone
        # scanning exactly which interpreter's CVEs to go and read.
        return self.server_version

    # The stdlib's own error pages are HTML that echoes the request back. This
    # server answers in plain text and says only the status.
    error_message_format = "%(code)d %(message)s\n"
    error_content_type = "text/plain; charset=utf-8"

    # --- helpers ---------------------------------------------------------
    def _send(self, status, body=b"", ctype="text/plain; charset=utf-8", extra=None):
        if isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        for key, value in SECURITY_HEADERS.items():
            self.send_header(key, value)
        for key, value in (extra or {}).items():
            self.send_header(key, value)
        self.end_headers()
        if self.command != "HEAD" and body:
            self.wfile.write(body)

    def _send_asset(self, asset: Asset):
        # There is no content hash in the URLs — index.html always names
        # js/game.js — so a long max-age would serve yesterday's build after a
        # rebuild. Revalidation plus an ETag gives the same saved bytes with a
        # 304 and can never go stale.
        accepts_gzip = "gzip" in self.headers.get("Accept-Encoding", "").lower()
        use_gzip = asset.gz is not None and accepts_gzip
        etag = asset.etag_gz if use_gzip else asset.etag

        headers = {
            "ETag": etag,
            "Cache-Control": "no-cache",
            "Vary": "Accept-Encoding",
        }

        # An unchanged file is the common case on reload: answer with the
        # validator alone and send no body at all.
        if etag in [t.strip() for t in self.headers.get("If-None-Match", "").split(",")]:
            self.send_response(304)
            for key, value in SECURITY_HEADERS.items():
                self.send_header(key, value)
            for key, value in headers.items():
                self.send_header(key, value)
            self.end_headers()
            return

        if use_gzip:
            headers["Content-Encoding"] = "gzip"
            return self._send(200, asset.gz, asset.ctype, headers)
        return self._send(200, asset.body, asset.ctype, headers)

    def _drain_body(self) -> bool:
        """No route here takes a body. Discard a small one to keep the
        connection usable; hang up on anything larger rather than read it."""
        try:
            length = int(self.headers.get("Content-Length", "0") or "0")
        except ValueError:
            self.close_connection = True
            return False
        if length <= 0:
            return True
        if length > 64 * 1024:
            self.close_connection = True
            return False
        self.rfile.read(length)
        return True

    # --- routing ---------------------------------------------------------
    def do_GET(self):
        self._route()

    def do_HEAD(self):
        self._route()

    def _route(self):
        if not self._drain_body():
            return self._send(413, "413 Payload Too Large\n")

        # The query string is split off before unquoting, and the result is
        # only ever compared against the keys built at startup. A path that
        # escapes, doubles up its slashes or hides a `..` behind %2e simply
        # fails to match — the traversal never gets as far as a filesystem.
        path = unquote(urlparse(self.path).path)

        # Cheap liveness probe with no side effects, so the container's
        # healthcheck never competes with a player for anything.
        if path == "/healthz":
            return self._send(200, "ok\n")

        asset = SITE.get(path)
        if asset is None:
            return self._send(404, "404 Not Found\n")
        return self._send_asset(asset)

    def do_OPTIONS(self):
        self._drain_body()
        self._send(204, b"", "text/plain; charset=utf-8", {"Allow": "GET, HEAD, OPTIONS"})

    def _method_not_allowed(self):
        self._drain_body()
        self._send(405, "405 Method Not Allowed\n", extra={"Allow": "GET, HEAD, OPTIONS"})

    # Everything that could carry a payload is answered without reading one.
    # Methods absent from this list (TRACE and friends) fall through to the
    # stdlib's 501, which is also the right answer.
    do_POST = do_PUT = do_PATCH = do_DELETE = _method_not_allowed

    # --- logging ---------------------------------------------------------
    def log_request(self, code="-", size="-"):
        if ACCESS_LOG:
            print(
                f"  {self.address_string()} {_safe(self.command or '-')} "
                f"{_safe(self.path or '-')} → {code}",
                flush=True,
            )

    def log_message(self, fmt, *args):
        return  # the default per-request line; log_request replaces it

    def log_error(self, fmt, *args):
        print("  ! " + _safe(fmt % args), flush=True)


class Server(ThreadingHTTPServer):
    """ThreadingHTTPServer with a cap on how many threads it will start."""

    daemon_threads = True
    allow_reuse_address = True
    request_queue_size = 64

    def __init__(self, *args, **kwargs):
        self._live = 0
        self._live_lock = threading.Lock()
        super().__init__(*args, **kwargs)

    def process_request(self, request, client_address):
        with self._live_lock:
            accepted = self._live < MAX_CONNECTIONS
            if accepted:
                self._live += 1
        if not accepted:
            # Close it now rather than queue a thread we don't want. Refusing
            # is a decision; being OOM-killed under a flood is not.
            self.close_request(request)
            return
        super().process_request(request, client_address)

    def shutdown_request(self, request):
        # Called exactly once per dispatched request, on every exit path.
        super().shutdown_request(request)
        with self._live_lock:
            self._live -= 1


def run():
    total = sum(len(a.body) for a in set(SITE.values()))
    httpd = Server((HOST, PORT), Handler)
    print(f"\n  🚛 Rig Trainer running → http://localhost:{PORT}\n", flush=True)
    print(f"  {len(set(SITE.values()))} files ({total // 1024} KiB) held in memory; "
          "the filesystem is not touched again.", flush=True)
    print("  Progress is kept in the browser, so there is nothing to back up.\n",
          flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n  Shutting down.")
        httpd.shutdown()


if __name__ == "__main__":
    run()
