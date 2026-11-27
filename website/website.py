import os, http.server, importlib, pathlib, re, sys, io, threading, contextlib, urllib.parse

ROOT = pathlib.Path(__file__).parent.parent
# every game lives in seasons/<game>/{events,elos}.json; data/ is only main.py's working copy
GAMES = {g: ROOT / "seasons" / g for g in ("Override", "PushBack", "HighStakes")}
eval_lock = threading.Lock()


def run_eval(team: str, game: str) -> str:
    sys.path.insert(0, str(ROOT / "src"))
    import consts, eval as team_eval
    os.environ["GAME"] = game  # consts.py picks its numbers from this
    importlib.reload(consts)
    importlib.reload(team_eval)

    out = io.StringIO()
    with eval_lock, contextlib.redirect_stdout(out):
        try:
            team_eval.evaluateTeam(team)
        except Exception as e:
            print(f"\nEval failed: {type(e).__name__}: {e}")
    return out.getvalue()


class H(http.server.SimpleHTTPRequestHandler):
    def send_body(self, body: bytes, ctype: str, code: int = 200):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        url = urllib.parse.urlparse(self.path)
        data = re.fullmatch(r"/seasons/(\w+)/(events|elos)\.json", url.path)
        if data:
            f = GAMES[data[1]] / f"{data[2]}.json" if data[1] in GAMES else None
            if f and f.is_file():
                self.send_body(f.read_bytes(), "application/json")
            else:
                self.send_body(b"Unknown game.", "text/plain", 404)
        elif url.path == "/eval":
            q = urllib.parse.parse_qs(url.query)
            team, game = q.get("team", [""])[0], q.get("game", [""])[0]
            if game not in GAMES:
                return self.send_body(b"Unknown game.", "text/plain", 400)
            if not re.fullmatch(r"[0-9A-Za-z]{1,10}", team):
                return self.send_body(b"Invalid team number.", "text/plain", 400)
            try:
                self.send_body(run_eval(team, game).encode(), "text/plain; charset=utf-8")
            except Exception as e:
                self.send_body(f"Could not run eval: {e}".encode(), "text/plain; charset=utf-8", 500)
        else:
            super().do_GET()


if __name__ == "__main__":
    try:
        import dotenv, requests  # eval.py needs these; fall back to the project venv if this Python lacks them
    except ImportError:
        import subprocess
        venv = ROOT / ".venv" / "Scripts" / "python.exe"
        sys.exit(subprocess.call([str(venv), __file__]) if venv.exists() else "Install requests and python-dotenv (or use the project .venv).")
    import os
    os.chdir(pathlib.Path(__file__).parent)
    print("http://localhost:8000")
    http.server.ThreadingHTTPServer(("127.0.0.1", 8000), H).serve_forever()
