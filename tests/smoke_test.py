"""Starts the server and checks the core functionality. Standard library only."""

import json
import os
import re
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from urllib.error import HTTPError
from urllib.parse import quote

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def req(base, path, method="GET", body=None):
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(base + path, data=data, method=method, headers={"Content-Type": "application/json"} if data else {})
    try:
        with urllib.request.urlopen(r, timeout=5) as resp:
            return resp.status, resp.read()
    except HTTPError as e:
        return e.code, e.read()


def main():
    port = free_port()
    base = f"http://127.0.0.1:{port}"
    with tempfile.TemporaryDirectory() as data_dir:
        env = {**os.environ, "DATA_DIR": data_dir, "PORT": str(port), "APP_VERSION": "test"}
        proc = subprocess.Popen([sys.executable, os.path.join(ROOT, "server.py")], env=env)
        try:
            for _ in range(50):
                try:
                    req(base, "/api/version")
                    break
                except OSError:
                    time.sleep(0.1)

            checks = []

            def check(name, cond):
                checks.append((name, bool(cond)))
                print(("OK   " if cond else "FAIL ") + name)

            st, body = req(base, "/")
            check("Home page loads", st == 200 and b"Modulplanner" in body)

            st, body = req(base, "/catalog.json")
            cat = json.loads(body)
            mods = [m for g in cat["groups"] for m in g["modules"]]
            check("Catalog valid", st == 200 and len(mods) > 100)
            check("Module IDs unique", len({m["id"] for m in mods}) == len(mods))

            slots = [m for m in mods if "offers" in m]
            offers = [o for m in slots for o in m["offers"]]
            check("Offers complete", offers and all(re.fullmatch(r"(FS|HS)\d\d", o["term"]) and o["topics"] and all(t["name"] and t["space"] for t in o["topics"]) for o in offers))
            check("One offer per code and term", all(len({o["term"] for o in m["offers"]}) == len(m["offers"]) for m in slots))
            check("Variants share the code", all(any(x["id"] == m["variantOf"] and x["code"] == m["code"] for x in slots) for m in slots if "variantOf" in m))

            st, body = req(base, "/api/version")
            check("Version", st == 200 and json.loads(body)["version"] == "test")

            st, body = req(base, "/api/users/" + quote("Test Person"))
            check("Unknown name -> null", st == 200 and json.loads(body) is None)

            payload = {"modules": {mods[0]["id"]: {"s": "passed", "g": "5.5"}}, "credited": 4}
            st, _ = req(base, "/api/users/" + quote("Test Person"), "PUT", payload)
            check("Save", st == 200)

            st, body = req(base, "/api/users/" + quote("test person"))
            d = json.loads(body)
            check("Load (case-insensitive)", d and d["modules"][mods[0]["id"]]["g"] == "5.5" and d["credited"] == 4)

            st, body = req(base, "/api/users")
            check("Name list", [u["name"] for u in json.loads(body)] == ["Test Person"])

            req(base, "/api/users/" + quote("../../etc/passwd"), "PUT", {"modules": {}})
            check("No path traversal", os.listdir(data_dir) and all(f.endswith(".json") for f in os.listdir(data_dir)) and not os.path.exists("/etc/passwd.json"))

            st, _ = req(base, "/api/users/x", "PUT", None)
            check("Empty request rejected", st >= 400)
        finally:
            proc.terminate()
            proc.wait(timeout=5)

    failed = [n for n, ok in checks if not ok]
    if failed:
        sys.exit(f"{len(failed)} test(s) failed: {', '.join(failed)}")
    print(f"All {len(checks)} tests passed.")


if __name__ == "__main__":
    main()
