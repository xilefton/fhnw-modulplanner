#!/usr/bin/env python3
"""FHNW-Modulplanner - minimal server without external dependencies.

Serves the web app from /static and stores one JSON file per name
in the data directory (default: /data).

API
  GET /api/version → {"version": "<git-commit>"}
  GET /api/users → [{"name": ..., "updated": ...}, ...]
  GET /api/users/<name> → stored data (null if unknown)
  PUT /api/users/<name> → save data (JSON body)
"""

import json
import os
import re
import threading
import time
import unicodedata
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlparse

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(BASE_DIR, "static")
DATA_DIR = os.environ.get("DATA_DIR", "/data")
PORT = int(os.environ.get("PORT", "8000"))
MAX_BODY = 512 * 1024
APP_VERSION = os.environ.get("APP_VERSION", "dev")

_lock = threading.Lock()


def slugify(name: str) -> str:
    """Name -> file name."""
    for a, b in (("ä", "ae"), ("ö", "oe"), ("ü", "ue"), ("Ä", "ae"), ("Ö", "oe"), ("Ü", "ue")):
        name = name.replace(a, b)
    name = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:64]


def user_path(slug: str) -> str:
    return os.path.join(DATA_DIR, f"{slug}.json")


class Handler(SimpleHTTPRequestHandler):
    server_version = "fhnw-modulplanner"
    sys_version = ""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=STATIC_DIR, **kwargs)

    # ---------- Helpers ----------
    def _json(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _api_name(self):
        m = re.fullmatch(r"/api/users/([^/]+)", urlparse(self.path).path)
        return unquote(m.group(1)).strip() if m else None

    def end_headers(self):
        self.send_header("Cache-Control", "no-store" if self.path.startswith("/api/") else "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
        )
        super().end_headers()

    def list_directory(self, path):  # no directory listings
        self.send_error(HTTPStatus.NOT_FOUND)

    def log_message(self, fmt, *args):
        print(f"{self.address_string()} - {fmt % args}", flush=True)

    # ---------- Routes ----------
    def do_GET(self):
        path = urlparse(self.path).path

        if path == "/api/version":
            self._json(HTTPStatus.OK, {"version": APP_VERSION})
            return

        if path == "/api/users":
            users = []
            for fn in sorted(os.listdir(DATA_DIR)):
                if not fn.endswith(".json"):
                    continue
                try:
                    with open(os.path.join(DATA_DIR, fn), encoding="utf-8") as f:
                        d = json.load(f)
                    users.append({"name": d.get("name", fn[:-5]), "updated": d.get("updated")})
                except (OSError, json.JSONDecodeError):
                    continue
            users.sort(key=lambda u: u["name"].lower())
            self._json(HTTPStatus.OK, users)
            return

        if path.startswith("/api/"):
            slug = slugify(self._api_name() or "")
            if not slug:
                self._json(HTTPStatus.BAD_REQUEST, {"error": "Invalid name"})
                return
            try:
                with open(user_path(slug), encoding="utf-8") as f:
                    self._json(HTTPStatus.OK, json.load(f))
                    return
            except FileNotFoundError:
                self._json(HTTPStatus.OK, None)  # new name, no data yet
                return

        super().do_GET()

    def do_PUT(self):
        name = self._api_name()
        slug = slugify(name or "")
        if not slug:
            self._json(HTTPStatus.BAD_REQUEST, {"error": "Invalid name"})
            return
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BODY:
            self._json(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, {"error": "Invalid size"})
            return
        try:
            data = json.loads(self.rfile.read(length).decode("utf-8"))
            if not isinstance(data, dict):
                raise TypeError
        except (ValueError, TypeError):
            self._json(HTTPStatus.BAD_REQUEST, {"error": "Invalid data"})
            return

        data["name"] = name[:80]
        data["updated"] = time.strftime("%Y-%m-%dT%H:%M:%S%z")
        tmp = user_path(slug) + ".tmp"
        with _lock:
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(data, f, ensure_ascii=False, indent=1)
            os.replace(tmp, user_path(slug))
        self._json(HTTPStatus.OK, {"ok": True, "updated": data["updated"]})


if __name__ == "__main__":
    os.makedirs(DATA_DIR, exist_ok=True)
    print(f"FHNW-Modulplanner {APP_VERSION} running on port {PORT}, data in {DATA_DIR}", flush=True)
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
