# -*- coding: utf-8 -*-
"""NOVA Pen V1.0 - wireless phone drawing tablet for Windows. Run: py nova_pen.py"""
import base64, math, os, re, secrets, socket, subprocess, sys, threading, time
from flask import Flask, request, jsonify, abort, send_from_directory

PORT = 8765
FROZEN = getattr(sys, "frozen", False)  # True inside the built .exe
ROOT = os.path.dirname(os.path.abspath(sys.executable if FROZEN else __file__))
STATIC = os.path.join(getattr(sys, "_MEIPASS", ROOT), "static")
KEY = f"{secrets.randbelow(10**6):06d}"
TOOLS = {"pen", "pencil", "marker", "highlighter", "brush", "chalk", "eraser"}
MAX_OPS, MAX_POINTS = 1000, 4000
app = Flask(__name__, static_folder=STATIC)
app.config["MAX_CONTENT_LENGTH"] = 12 * 1024 * 1024
cond = threading.Condition()
ops, redo_ops = [], []
S = {"rev": 1, "epoch": 1, "mode": "transparent", "visible": True, "minimized": False,
     "w": 1920, "h": 1040, "active": None, "overlay_seen": 0.0,
     "pointer": {"on": False, "x": .5, "y": .5, "color": "#ff2d2d", "size": 18, "laser": False, "t": 0}}


def changed(epoch=False):
    S["rev"] += 1
    if epoch:
        S["epoch"] += 1
    cond.notify_all()


def num(v, lo, hi):
    v = float(v)
    if not math.isfinite(v):
        abort(400)
    return max(lo, min(hi, v))


def color(v):
    if not re.fullmatch(r"#[0-9a-fA-F]{6}", str(v)):
        abort(400)
    return v


def body():
    d = request.get_json(silent=True)
    if not isinstance(d, dict):
        abort(400)
    return d


@app.before_request
def guard():
    if request.path.startswith("/api/") and request.remote_addr != "127.0.0.1":
        if not secrets.compare_digest(request.headers.get("X-Key", "").encode(), KEY.encode()):
            time.sleep(.5)  # slows down code guessing
            abort(403)


@app.errorhandler(ValueError)
@app.errorhandler(TypeError)
@app.errorhandler(KeyError)
def bad_input(_):
    return jsonify(error="bad input"), 400


@app.get("/")
def home():
    return send_from_directory(app.static_folder, "index.html")


@app.get("/api/state")
def state():
    with cond:
        return jsonify(rev=S["rev"], ops=ops, mode=S["mode"], visible=S["visible"], w=S["w"], h=S["h"],
                       overlay=time.time() - S["overlay_seen"] < 4, redo=len(redo_ops))


@app.get("/api/sync")
def sync():
    """Long-poll used by the WPF overlay: returns as soon as something changes."""
    a = request.args
    rev, epoch, n = int(a.get("rev", 0)), int(a.get("epoch", 0)), int(a.get("n", 0))
    with cond:
        S["w"], S["h"] = int(num(a.get("w", 1920), 200, 10000)), int(num(a.get("h", 1040), 200, 10000))
        S["overlay_seen"] = time.time()
        cond.wait_for(lambda: S["rev"] != rev, timeout=1)
        reset = epoch != S["epoch"]
        keys = ("rev", "epoch", "mode", "visible", "minimized", "active", "pointer")
        return jsonify({**{k: S[k] for k in keys}, "reset": reset, "ops": ops[0 if reset else n:]})


@app.post("/api/stroke")
def stroke():
    d = body()
    sid = str(d["id"])[:40]
    if d["tool"] == "clear":
        op = {"id": sid, "tool": "clear", "color": "#000000", "width": 1, "alpha": 1, "points": []}
    else:
        if d["tool"] not in TOOLS or not d["points"]:
            abort(400)
        op = {"id": sid, "tool": d["tool"], "color": color(d["color"]), "width": num(d["width"], 1, 120),
              "alpha": num(d["alpha"], .05, 1),
              "points": [[num(p[0], 0, 1), num(p[1], 0, 1)] for p in d["points"][:MAX_POINTS]]}
    with cond:
        if any(o["id"] == sid for o in ops[-20:]):  # retry after a lost reply
            return jsonify(ok=True)
        if d.get("done"):
            ops.append(op)
            redo_ops.clear()
            S["active"] = None
            trim = len(ops) > MAX_OPS
            if trim:
                del ops[0]
            changed(trim)
        else:
            S["active"] = op
            changed()
    return jsonify(ok=True)


@app.post("/api/cmd")
def cmd():
    d = body()
    c = d.get("cmd")
    with cond:
        if c == "undo" and ops:
            redo_ops.append(ops.pop())
            changed(True)
        elif c == "redo" and redo_ops:
            ops.append(redo_ops.pop())
            changed(True)
        elif c == "mode" and d.get("value") in ("transparent", "black", "white"):
            S["mode"] = d["value"]
            changed()
        elif c == "overlay":
            S["visible"] = not S["visible"]
            changed()
        elif c in ("minimize", "restore"):
            S["minimized"] = c == "minimize"
            if c == "restore":
                S["visible"] = True
            changed()
    return jsonify(ok=True)


@app.post("/api/pointer")
def pointer():
    d = body()
    p = {"on": bool(d["on"]), "laser": bool(d["laser"]), "x": num(d["x"], 0, 1), "y": num(d["y"], 0, 1),
         "color": color(d["color"]), "size": num(d["size"], 6, 60)}
    with cond:
        p["t"] = S["pointer"]["t"] + 1
        S["pointer"] = p
        changed()
    return jsonify(ok=True)


@app.post("/api/export")
def export():
    data = str(body()["png"])
    head = "data:image/png;base64,"
    if not data.startswith(head):
        abort(400)
    raw = base64.b64decode(data[len(head):], validate=True)
    if not raw.startswith(b"\x89PNG"):
        abort(400)
    folder = os.path.join(ROOT, "exports")
    os.makedirs(folder, exist_ok=True)
    name = f"nova_{time.strftime('%Y%m%d_%H%M%S')}_{secrets.token_hex(2)}.png"
    with open(os.path.join(folder, name), "wb") as f:
        f.write(raw)
    return jsonify(name=name)


def get_lan_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("192.0.2.1", 9))  # UDP connect sends no packet
        return s.getsockname()[0]
    except OSError:
        try:
            ips = socket.gethostbyname_ex(socket.gethostname())[2]
            return next((i for i in ips if not i.startswith("127.")), "127.0.0.1")
        except OSError:
            return "127.0.0.1"
    finally:
        s.close()


def main():
    url = f"http://{get_lan_ip()}:{PORT}/?k={KEY}"
    print("=" * 52, "\n  NOVA PEN V1.0\n  1) Turn on phone hotspot\n  2) Connect laptop to it")
    if input("  Start NOVA Pen? [Y/N]: ").strip().lower() not in ("y", "yes"):
        return
    print(f"\n  Open on your phone:  {url}\n  Ctrl+C to stop.\n" + "=" * 52)
    project = os.path.join(ROOT, "DesktopOverlay", "NOVA.Pen.Overlay.csproj")
    exe = os.path.join(ROOT, "overlay", "NOVA.Pen.Overlay.exe")
    if os.name != "nt":
        print("WPF overlay works only on Windows.")
    elif os.path.isfile(exe):
        subprocess.Popen([exe])
    else:
        try:
            subprocess.Popen(["dotnet", "run", "--project", project, "--no-launch-profile"],
                             creationflags=subprocess.CREATE_NEW_CONSOLE)
        except FileNotFoundError:
            print("ERROR: .NET 8 SDK not found.")
    import logging
    logging.getLogger("werkzeug").setLevel(logging.ERROR)
    app.run(host="0.0.0.0", port=PORT, threaded=True)


if __name__ == "__main__":
    main()
