#!/usr/bin/env python3
"""
Local mock of the Cloudflare telemetry API.

    python3 telemetry/devserver.py
    # then build/serve the site with:
    #   HUGO_PARAMS_TELEMETRY_ENDPOINT=http://127.0.0.1:8788/api/now hugo server

Endpoints:
    GET  /api/now      latest snapshot
    POST /api/report   accept a report (Authorization: Bearer <token>)
    GET  /             tiny status page

Defaults are deliberately insecure: token "dev-token", bound to localhost.
This file is a development tool and is never deployed.
"""

from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

STATE: dict = {"report": None}
TOKEN = "dev-token"


def iso_now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def seed(path: Path) -> None:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return
    data["reportedAt"] = iso_now()
    data["stale"] = False
    data["uptimeSeconds"] = data.get("uptimeSeconds") or 18_720
    STATE["report"] = data


class Handler(BaseHTTPRequestHandler):
    server_version = "oak-telemetry-mock/1.0"

    def log_message(self, fmt: str, *args) -> None:  # quieter, still useful
        print(f"{self.address_string()} {fmt % args}")

    def _cors(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")

    def _json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self._cors()
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self) -> None:
        if self.path.split("?")[0] == "/api/now":
            report = STATE["report"]
            if not report:
                self._json(200, {"stale": True})
                return
            self._json(200, report)
            return

        body = (
            "<!doctype html><meta charset=utf-8><title>oak telemetry mock</title>"
            "<body style='font:14px/1.6 monospace;background:#05080f;color:#cfe0ff;padding:2rem'>"
            "<h1 style='color:#8cc2ff'>oak telemetry mock</h1>"
            "<p>GET <code>/api/now</code> returns the latest snapshot</p>"
            "<p>POST <code>/api/report</code> requires bearer token <code>dev-token</code></p>"
            f"<p>Reports received: <b>{1 if STATE['report'] else 0}</b></p>"
            "<p>Run <code>telemetry/report.py --api http://127.0.0.1:8788/api/report "
            "--token dev-token --dry-run</code> to inspect a payload.</p></body>"
        ).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self) -> None:
        if self.path.split("?")[0] != "/api/report":
            self._json(404, {"error": "not found"})
            return

        auth = self.headers.get("Authorization", "")
        if auth != f"Bearer {TOKEN}":
            self._json(401, {"error": "unauthorised"})
            return

        length = int(self.headers.get("Content-Length") or 0)
        if length > 8192:
            self._json(413, {"error": "payload too large"})
            return

        try:
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            self._json(400, {"error": "invalid json"})
            return

        if not isinstance(payload, dict):
            self._json(422, {"error": "expected an object"})
            return

        payload["reportedAt"] = iso_now()
        payload["stale"] = False
        payload["version"] = 1
        STATE["report"] = payload
        print(f"  received: {payload.get('distro')} · {payload.get('editor')} · {payload.get('project')}")
        self._json(204, {})


def main() -> None:
    parser = argparse.ArgumentParser(description="Mock the oak telemetry API locally")
    parser.add_argument("--port", type=int, default=8788)
    parser.add_argument("--token", default="dev-token")
    parser.add_argument("--no-seed", action="store_true", help="start with no report")
    parser.add_argument("--seed", default=str(Path(__file__).resolve().parent.parent / "data" / "now.json"))
    args = parser.parse_args()

    global TOKEN
    TOKEN = args.token
    if not args.no_seed:
        seed(Path(args.seed))

    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"oak telemetry mock listening on http://127.0.0.1:{args.port}")
    print(f"  GET  /api/now")
    print(f"  POST /api/report  (Bearer {TOKEN})")
    print("Ctrl+C to stop")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nstopped")


if __name__ == "__main__":
    main()
