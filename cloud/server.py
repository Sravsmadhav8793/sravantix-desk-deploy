#!/usr/bin/env python3
"""Sravantix Desk Cloud: staff logins, roles, approvals and an audit log in front of your PC.

Run this on a server. It serves the same web app as the PC version. Your books stay on your PC:
a small agent on the PC (agent.py) connects OUT to this server and carries each request to the
PC's Sravantix Desk mobile server, which talks to TallyPrime. Nothing connects in to your PC.

Roles: owner (everything + team), accountant (post directly + approve), staff (entries wait for
approval), viewer (read only). Standard library only.

First start creates the owner. Set AD_OWNER_USER and AD_OWNER_PASS, or a one-time password is printed.
Put it behind HTTPS (see README.md). Environment: AD_PORT, AD_DATA, AD_AGENT_KEY, AD_TRUST_PROXY=1.
"""
import base64, hashlib, hmac, http.server, json, os, queue, re, secrets, socketserver, sqlite3, sys, threading, time, uuid
from urllib.parse import urlparse

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
MOB = os.path.join(ROOT, "mobile")
PORT = int(os.environ.get("AD_PORT") or os.environ.get("PORT") or "8780")
DATA = os.environ.get("AD_DATA") or os.path.join(HERE, "data")
os.makedirs(DATA, exist_ok=True)
TRUST_PROXY = os.environ.get("AD_TRUST_PROXY") == "1"
SESSION_HOURS = 12
MAX_JSON = 400_000
MAX_UPLOAD = 26_000_000
ROLES = ("owner", "accountant", "staff", "viewer")
DB = sqlite3.connect(os.path.join(DATA, "cloud.db"), check_same_thread=False, isolation_level=None)
DBL = threading.RLock()
with DBL:
    DB.executescript("""
    CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT UNIQUE COLLATE NOCASE, role TEXT, salt TEXT, hash TEXT, active INTEGER DEFAULT 1, created REAL);
    CREATE TABLE IF NOT EXISTS sessions(th TEXT PRIMARY KEY, uid INTEGER, exp REAL);
    CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, ts REAL, user TEXT, role TEXT, ip TEXT, action TEXT, detail TEXT);
    CREATE TABLE IF NOT EXISTS approvals(id TEXT PRIMARY KEY, ts REAL, by TEXT, meta TEXT, xml TEXT, status TEXT, decided_by TEXT, decided_at REAL, note TEXT, qid TEXT);
    """)

def q(sql, args=(), one=False):
    with DBL:
        cur = DB.execute(sql, args); rows = cur.fetchall()
    return (rows[0] if rows else None) if one else rows

def hash_pw(pw, salt): return hashlib.pbkdf2_hmac("sha256", pw.encode(), bytes.fromhex(salt), 200_000).hex()
def add_user(name, role, pw):
    if role not in ROLES: raise ValueError("bad role")
    if len(pw) < 10: raise ValueError("Password must be at least 10 characters.")
    if not re.fullmatch(r"[A-Za-z0-9_.@-]{2,40}", name): raise ValueError("Name: letters, digits and . _ - @ only.")
    salt = secrets.token_hex(16)
    q("INSERT INTO users(name,role,salt,hash,created) VALUES(?,?,?,?,?)", (name, role, salt, hash_pw(pw, salt), time.time()))
CONNECTOR_URL = os.environ.get("AD_CONNECTOR_URL") or "https://github.com/Sravsmadhav8793/sravantix-desk-deploy/releases/latest/download/SravantixConnector.exe"
CONNECTOR_FILE = os.path.join(DATA, "SravantixConnector.exe")
def connector_exe():
    """Return the connector .exe; the first time, fetch it once from the release and keep a copy in the data folder."""
    if os.path.exists(CONNECTOR_FILE): return open(CONNECTOR_FILE, "rb").read()
    import urllib.request
    if not CONNECTOR_URL.startswith("https://"): raise ValueError("connector address must be https")
    blob = urllib.request.urlopen(urllib.request.Request(CONNECTOR_URL, headers={"User-Agent": "sravantix-desk"}), timeout=60).read(60_000_000)
    if not (1_000_000 < len(blob) < 59_000_000 and blob[:2] == b"MZ"): raise ValueError("downloaded file is not a Windows program")
    tmp = CONNECTOR_FILE + ".tmp"; open(tmp, "wb").write(blob); os.replace(tmp, CONNECTOR_FILE)
    return blob
def audit(user, role, ip, action, detail=""):
    q("INSERT INTO audit(ts,user,role,ip,action,detail) VALUES(?,?,?,?,?,?)", (time.time(), user, role, ip, action, str(detail)[:300]))

AGENT_KEY_FILE = os.path.join(DATA, "agent_key.txt")
def agent_key():
    if os.environ.get("AD_AGENT_KEY"): return os.environ["AD_AGENT_KEY"]
    try: return open(AGENT_KEY_FILE).read().strip()
    except OSError:
        k = secrets.token_urlsafe(32); open(AGENT_KEY_FILE, "w").write(k); return k
AGENT_KEY = agent_key()

JOBS = queue.Queue(); WAIT = {}; AGENT = {"seen": 0.0}
def pc_online(): return time.time() - AGENT["seen"] < 45

def forward(method, path, ctype, body, timeout=165):
    """Send one request to the PC through the agent and wait for the answer."""
    if not pc_online(): return 503, "text/plain; charset=utf-8", b"Your PC is offline. Start the Sravantix Desk agent on the PC (and open TallyPrime)."
    jid = uuid.uuid4().hex; ev = threading.Event(); WAIT[jid] = {"ev": ev, "res": None}
    JOBS.put({"id": jid, "method": method, "path": path, "ctype": ctype, "body": base64.b64encode(body or b"").decode()})
    try:
        if not ev.wait(timeout): return 504, "text/plain; charset=utf-8", b"The PC did not answer in time."
        r = WAIT[jid]["res"]; return r["status"], r.get("ctype") or "application/octet-stream", base64.b64decode(r.get("body") or "")
    finally: WAIT.pop(jid, None)

# ---------- who may do what ----------
def verdict(role, method, path, body):
    """'ok', 'hold' (needs approval) or a refusal text."""
    rank = {"viewer": 0, "staff": 1, "accountant": 2, "owner": 3}[role]
    if path == "/api/tally":
        if re.search(r"<TALLYREQUEST>\s*Import", body.decode("utf-8", "replace"), re.I):
            return "ok" if rank >= 2 else "Staff entries go through the Entry screen and wait for approval."
        return "ok"
    if method == "GET":
        if path.startswith("/api/inbox") and rank < 1: return "Not allowed for viewers."
        return "ok"
    if path == "/api/queue": return "hold" if rank == 1 else ("ok" if rank >= 2 else "Viewers cannot post entries.")
    if path in ("/api/queue/cancel", "/api/queue/retry"): return "ok" if rank >= 2 else "Only an accountant can do this."
    if path.startswith("/api/todos/") or path in ("/api/inbox/mark", "/api/inbox/upload"): return "ok" if rank >= 1 else "Not allowed for viewers."
    return "Not allowed."

STATIC = {
    "/": ("mobile/index.html", "text/html; charset=utf-8"), "/index.html": ("mobile/index.html", "text/html; charset=utf-8"),
    "/m.js": ("mobile/m.js", "application/javascript; charset=utf-8"), "/m.css": ("mobile/m.css", "text/css; charset=utf-8"),
    "/manifest.webmanifest": ("mobile/manifest.webmanifest", "application/manifest+json"),
    "/entries.js": ("mobile/entries.js", "application/javascript; charset=utf-8"), "/rules.js": ("mobile/rules.js", "application/javascript; charset=utf-8"),
    "/reports.js": ("mobile/reports.js", "application/javascript; charset=utf-8"), "/invoice.js": ("invoice.js", "application/javascript; charset=utf-8"),
    "/core.js": ("core.js", "application/javascript; charset=utf-8"), "/xlsx.js": ("lib/xlsx.full.min.js", "application/javascript; charset=utf-8"),
    "/icon.png": ("icons/icon128.png", "image/png"), "/favicon.ico": ("icons/icon128.png", "image/png"),
}
FAILS = {}; FL = threading.Lock()

class H(http.server.BaseHTTPRequestHandler):
    server_version = "ADCloud"
    def log_message(self, fmt, *a): sys.stderr.write("%s %s\n" % (time.strftime("%H:%M:%S"), fmt % a))
    def ip(self):
        if TRUST_PROXY:
            f = self.headers.get("X-Forwarded-For", "").split(",")[0].strip()
            if f: return f
        return self.client_address[0]
    def _send(self, code, body=b"", ctype="text/plain; charset=utf-8"):
        self.send_response(code); self.send_header("Content-Type", ctype); self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store"); self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY"); self.send_header("Referrer-Policy", "no-referrer")
        self.end_headers(); self.wfile.write(body)
    def _json(self, obj, code=200): self._send(code, json.dumps(obj, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")
    def _body(self, limit):
        n = int(self.headers.get("Content-Length") or 0)
        if n < 0 or n > limit: return None
        return self.rfile.read(n) if n else b""
    def _jin(self):
        b = self._body(MAX_JSON)
        try: return json.loads(b.decode("utf-8")) if b else {}
        except Exception: return None
    def user(self):
        tok = self.headers.get("X-PIN", "")
        if not tok: return None
        r = q("SELECT u.id,u.name,u.role FROM sessions s JOIN users u ON u.id=s.uid WHERE s.th=? AND s.exp>? AND u.active=1", (hashlib.sha256(tok.encode()).hexdigest(), time.time()), one=True)
        return {"id": r[0], "name": r[1], "role": r[2]} if r else None
    def agent_ok(self):
        return hmac.compare_digest(self.headers.get("Authorization", "").encode(), ("Bearer " + AGENT_KEY).encode())

    # ----- GET -----
    def do_GET(self):
        u = urlparse(self.path); path = u.path
        if path in STATIC:
            f, ct = STATIC[path]
            try: return self._send(200, open(os.path.join(ROOT, f), "rb").read(), ct)
            except OSError: return self._send(404, b"missing file")
        if path == "/api/mode": return self._json({"mode": "cloud"})
        if path == "/agent/poll":
            if not self.agent_ok(): return self._send(401, b"bad key")
            AGENT["seen"] = time.time()
            try: wait = min(int((dict(p.split("=") for p in u.query.split("&") if "=" in p)).get("wait", "25")), 30)
            except Exception: wait = 25
            try: job = JOBS.get(timeout=wait)
            except queue.Empty: return self._send(204)
            try: return self._json(job)
            except OSError: JOBS.put(job); return   # the agent hung up: give the job to the next poll
        if not path.startswith("/api/"): return self._send(404, b"not found")
        me = self.user()
        if not me: return self._send(401, b"Please sign in.")
        if path == "/api/ping": return self._json({"user": me["name"], "role": me["role"], "pc": pc_online()})
        if path == "/api/me": return self._json(me)
        if path == "/api/approvals":
            if me["role"] not in ("owner", "accountant"): return self._send(403, b"Only an accountant can see approvals.")
            rows = q("SELECT id,ts,by,meta,status,decided_by,decided_at,note FROM approvals ORDER BY ts DESC LIMIT 80")
            return self._json([{"id": r[0], "at": r[1], "by": r[2], "meta": json.loads(r[3]), "status": r[4], "decided_by": r[5], "decided_at": r[6], "note": r[7]} for r in rows])
        if path == "/api/team":
            if me["role"] != "owner": return self._send(403, b"Owner only.")
            us = [{"id": r[0], "name": r[1], "role": r[2], "active": bool(r[3])} for r in q("SELECT id,name,role,active FROM users ORDER BY name")]
            au = [{"ts": r[0], "user": r[1], "role": r[2], "ip": r[3], "action": r[4], "detail": r[5]} for r in q("SELECT ts,user,role,ip,action,detail FROM audit ORDER BY id DESC LIMIT 120")]
            return self._json({"users": us, "audit": au, "pc": pc_online(), "seen": AGENT["seen"]})
        if path == "/api/connector":   # the Windows connector, served from this server (owner only)
            if me["role"] != "owner": return self._send(403, b"Owner only.")
            try: blob = connector_exe()
            except Exception as e: return self._send(502, ("The connector is not ready on the server yet: %s" % e).encode())
            audit(me["name"], me["role"], self.ip(), "connector downloaded", "%d bytes" % len(blob))
            self.send_response(200); self.send_header("Content-Type", "application/octet-stream"); self.send_header("Content-Length", str(len(blob)))
            self.send_header("Content-Disposition", 'attachment; filename="SravantixConnector.exe"'); self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff"); self.end_headers(); self.wfile.write(blob); return
        v = verdict(me["role"], "GET", path, b"")
        if v != "ok": return self._send(403, v.encode())
        code, ct, data = forward("GET", self.path, "", b"")
        if path == "/api/queue":   # add entries still waiting for approval
            try: items = json.loads(data.decode()) if code == 200 else []
            except Exception: items = []
            pend = [{"id": "a-" + r[0], "meta": json.loads(r[1]), "status": "approval", "msg": "Waiting for approval (sent by %s)" % r[2], "at": r[3]} for r in q("SELECT id,meta,by,ts FROM approvals WHERE status='pending' ORDER BY ts DESC LIMIT 30")]
            rej = [{"id": "a-" + r[0], "meta": json.loads(r[1]), "status": "cancelled", "msg": "Rejected by %s%s" % (r[2], (": " + r[3]) if r[3] else ""), "at": r[4]} for r in q("SELECT id,meta,decided_by,note,decided_at FROM approvals WHERE status='rejected' ORDER BY decided_at DESC LIMIT 10")]
            return self._json(pend + rej + items)
        return self._send(code, data, ct or "application/octet-stream")

    # ----- POST -----
    def do_POST(self):
        path = urlparse(self.path).path; ip = self.ip()
        if path == "/agent/result" or path.startswith("/agent/result/"):
            if not self.agent_ok(): return self._send(401, b"bad key")
            b = self._body(MAX_UPLOAD * 2); AGENT["seen"] = time.time()
            try: j = json.loads(b.decode()); w = WAIT.get(path.rsplit("/", 1)[-1])
            except Exception: return self._send(400, b"bad")
            if w: w["res"] = j; w["ev"].set()
            return self._json({"ok": True})
        if path == "/agent/enroll":   # PC connector asks for its key by signing in as the OWNER (the key itself is never typed or pasted)
            b = self._jin() or {}; name = str(b.get("user", "")).strip(); pw = str(b.get("password", ""))
            key = (name.lower(), ip)
            with FL:
                n, t0 = FAILS.get(key, (0, 0)); n2, t2 = FAILS.get(("*", ip), (0, 0))
                if time.time() - t0 > 300: n = 0
                if time.time() - t2 > 300: n2 = 0
                if n >= 5 or n2 >= 25: return self._send(429, b"Too many tries. Wait 5 minutes.")
            r = q("SELECT id,name,role,salt,hash,active FROM users WHERE name=?", (name,), one=True)
            ok = bool(r and r[5] and r[2] == "owner" and hmac.compare_digest(hash_pw(pw, r[3]), r[4])) if r else (hash_pw(pw, "00" * 16) and False)
            if not ok:
                with FL: FAILS[key] = (n + 1, time.time()); FAILS[("*", ip)] = (n2 + 1, time.time())
                audit(name or "?", "", ip, "connector enroll failed"); return self._send(401, b"Wrong owner user or password.")
            with FL: FAILS.pop(key, None)
            audit(r[1], r[2], ip, "connector enrolled"); return self._json({"key": AGENT_KEY})
        if path == "/api/login":
            b = self._jin() or {}; name = str(b.get("user", "")).strip(); pw = str(b.get("password", ""))
            key = (name.lower(), ip)
            with FL:
                n, t0 = FAILS.get(key, (0, 0)); n2, t2 = FAILS.get(("*", ip), (0, 0))
                if time.time() - t0 > 300: n = 0
                if time.time() - t2 > 300: n2 = 0
                if n >= 5 or n2 >= 25: return self._send(429, b"Too many tries. Wait 5 minutes.")
            r = q("SELECT id,name,role,salt,hash,active FROM users WHERE name=?", (name,), one=True)
            ok = bool(r and r[5] and hmac.compare_digest(hash_pw(pw, r[3]), r[4])) if r else (hash_pw(pw, "00" * 16) and False)
            if not ok:
                with FL: FAILS[key] = (n + 1, time.time()); FAILS[("*", ip)] = (n2 + 1, time.time())
                audit(name or "?", "", ip, "login failed"); return self._send(401, b"Wrong user or password.")
            with FL: FAILS.pop(key, None)
            tok = secrets.token_urlsafe(32); q("DELETE FROM sessions WHERE exp<?", (time.time(),))
            q("INSERT INTO sessions(th,uid,exp) VALUES(?,?,?)", (hashlib.sha256(tok.encode()).hexdigest(), r[0], time.time() + SESSION_HOURS * 3600))
            audit(r[1], r[2], ip, "login"); return self._json({"token": tok, "user": r[1], "role": r[2]})
        if not path.startswith("/api/"): return self._send(404, b"not found")
        me = self.user()
        if not me: return self._send(401, b"Please sign in.")
        if path == "/api/logout":
            q("DELETE FROM sessions WHERE th=?", (hashlib.sha256(self.headers.get("X-PIN", "").encode()).hexdigest(),)); return self._json({"ok": True})
        if path == "/api/password":
            b = self._jin() or {}; r = q("SELECT salt,hash FROM users WHERE id=?", (me["id"],), one=True)
            if not hmac.compare_digest(hash_pw(str(b.get("old", "")), r[0]), r[1]): return self._send(403, b"Old password is wrong.")
            pw = str(b.get("new", ""))
            if len(pw) < 10: return self._send(400, b"Password must be at least 10 characters.")
            s = secrets.token_hex(16); q("UPDATE users SET salt=?,hash=? WHERE id=?", (s, hash_pw(pw, s), me["id"])); audit(me["name"], me["role"], ip, "password changed"); return self._json({"ok": True})
        if path.startswith("/api/team/"):
            if me["role"] != "owner": return self._send(403, b"Owner only.")
            b = self._jin() or {}
            try:
                if path == "/api/team/add": add_user(str(b.get("name", "")).strip(), str(b.get("role", "")), str(b.get("password", ""))); audit(me["name"], me["role"], ip, "user added", "%s (%s)" % (b.get("name"), b.get("role")))
                elif path == "/api/team/update":
                    r = q("SELECT id,name FROM users WHERE id=?", (int(b.get("id", 0)),), one=True)
                    if not r: return self._send(404, b"no such user")
                    if r[0] == me["id"] and (b.get("active") is False or (b.get("role") and b["role"] != "owner")): return self._send(409, b"You cannot lock yourself out.")
                    if "role" in b and b["role"] in ROLES: q("UPDATE users SET role=? WHERE id=?", (b["role"], r[0]))
                    if "active" in b:
                        q("UPDATE users SET active=? WHERE id=?", (1 if b["active"] else 0, r[0]))
                        if not b["active"]: q("DELETE FROM sessions WHERE uid=?", (r[0],))
                    if b.get("password"):
                        if len(str(b["password"])) < 10: return self._send(400, b"Password must be at least 10 characters.")
                        s = secrets.token_hex(16); q("UPDATE users SET salt=?,hash=? WHERE id=?", (s, hash_pw(str(b["password"]), s), r[0])); q("DELETE FROM sessions WHERE uid=?", (r[0],))
                    audit(me["name"], me["role"], ip, "user changed", r[1])
                else: return self._send(404, b"not found")
            except (ValueError, sqlite3.IntegrityError) as e: return self._send(400, (str(e) if isinstance(e, ValueError) else "That name is taken.").encode())
            return self._json({"ok": True})
        if path in ("/api/approvals/approve", "/api/approvals/reject"):
            if me["role"] not in ("owner", "accountant"): return self._send(403, b"Only an accountant can approve.")
            b = self._jin() or {}; r = q("SELECT id,meta,xml,status,by FROM approvals WHERE id=?", (str(b.get("id", "")).replace("a-", "", 1),), one=True)
            if not r or r[3] != "pending": return self._send(409, b"This entry is no longer waiting.")
            if path.endswith("reject"):
                q("UPDATE approvals SET status='rejected',decided_by=?,decided_at=?,note=? WHERE id=?", (me["name"], time.time(), str(b.get("reason", ""))[:200], r[0]))
                audit(me["name"], me["role"], ip, "rejected", "%s by %s" % (r[0], r[4])); return self._json({"ok": True})
            meta = json.loads(r[1]); meta["approved_by"] = me["name"]; meta["entered_by"] = r[4]
            code, ct, data = forward("POST", "/api/queue", "application/json", json.dumps({"meta": meta, "xml": r[2]}).encode())
            if code != 200: return self._send(code if code in (503, 504) else 502, data or b"The PC did not accept it.")
            qid = json.loads(data.decode()).get("id", "")
            q("UPDATE approvals SET status='approved',decided_by=?,decided_at=?,qid=? WHERE id=?", (me["name"], time.time(), qid, r[0]))
            audit(me["name"], me["role"], ip, "approved", "%s %s %s by %s" % (meta.get("type"), meta.get("party"), meta.get("amount"), r[4])); return self._json({"ok": True, "id": qid})
        # everything else goes to the PC
        is_up = path == "/api/inbox/upload"
        body = self._body(MAX_UPLOAD if is_up else MAX_JSON)
        if body is None: return self._send(413, b"Too big.")
        v = verdict(me["role"], "POST", path, body)
        if v == "hold":
            try: j = json.loads(body.decode("utf-8")); meta = {k: str(x)[:200] for k, x in j["meta"].items()}; xml = j["xml"]
            except Exception: return self._send(400, b"bad request")
            if not isinstance(xml, str) or not re.search(r"<TALLYREQUEST>\s*Import Data\s*</TALLYREQUEST>", xml, re.I): return self._send(403, b"Only create-voucher requests can be sent.")
            aid = uuid.uuid4().hex[:12]; q("INSERT INTO approvals(id,ts,by,meta,xml,status) VALUES(?,?,?,?,?,'pending')", (aid, time.time(), me["name"], json.dumps(meta), xml))
            audit(me["name"], me["role"], ip, "sent for approval", "%s %s %s" % (meta.get("type"), meta.get("party"), meta.get("amount"))); return self._json({"id": "a-" + aid, "pending": True})
        if v != "ok": return self._send(403, v.encode())
        code, ct, data = forward("POST", self.path, self.headers.get("Content-Type", ""), body)
        if path != "/api/tally" or re.search(r"<TALLYREQUEST>\s*Import", body.decode("utf-8", "replace"), re.I):
            audit(me["name"], me["role"], ip, "post " + path, "status %d" % code)
        return self._send(code, data, ct or "application/octet-stream")

class S(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True; allow_reuse_address = True; request_queue_size = 64

def bootstrap():
    if q("SELECT COUNT(*) FROM users", one=True)[0]: return
    name = os.environ.get("AD_OWNER_USER", "owner"); pw = os.environ.get("AD_OWNER_PASS") or secrets.token_urlsafe(12)
    add_user(name, "owner", pw)
    print("\n  First start. Owner account created:  user '%s'  password '%s'\n  Sign in and change it (or add people on the Team tab).\n" % (name, pw))

if __name__ == "__main__":
    bootstrap()
    if len(sys.argv) >= 4 and sys.argv[1] == "adduser":
        add_user(sys.argv[2], sys.argv[3], sys.argv[4] if len(sys.argv) > 4 else input("Password: ")); print("added"); sys.exit(0)
    print("Sravantix Desk Cloud on port %d" % PORT)
    print("  Agent key (put this on the PC):  %s" % AGENT_KEY)
    try: S(("0.0.0.0", PORT), H).serve_forever()
    except KeyboardInterrupt: pass
