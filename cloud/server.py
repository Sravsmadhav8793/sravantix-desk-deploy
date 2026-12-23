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
from urllib.parse import urlparse, urlencode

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

with DBL:
    for _ddl in ("ALTER TABLE users ADD COLUMN phone TEXT", "ALTER TABLE users ADD COLUMN phone_ok INTEGER DEFAULT 0", "ALTER TABLE sessions ADD COLUMN ok INTEGER DEFAULT 1"):
        try: DB.execute(_ddl)
        except sqlite3.OperationalError: pass
    try: DB.execute("ALTER TABLE users ADD COLUMN email TEXT")
    except sqlite3.OperationalError: pass
    DB.execute("CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT)")
    DB.execute("CREATE TABLE IF NOT EXISTS shares(token TEXT PRIMARY KEY, company TEXT, party TEXT, created REAL, exp REAL, by TEXT, data TEXT, views INTEGER DEFAULT 0, revoked INTEGER DEFAULT 0)")
    DB.execute("CREATE TABLE IF NOT EXISTS otp(th TEXT PRIMARY KEY, phone TEXT, h TEXT, salt TEXT, exp REAL, tries INTEGER DEFAULT 0, last REAL DEFAULT 0, cnt INTEGER DEFAULT 0, win REAL DEFAULT 0)")

sys.path.insert(0, HERE)
import wa as _wa
WAC = _wa.WA(DATA, DB, DBL)
def _wa_bal(name):   # one small read from the PC: the closing balance of one ledger
    code, ct, data = forward("GET", "/api/wa/balance?" + urlencode({"name": name, "_who": "whatsapp", "_role": "accountant"}), "", b"", 40)
    if code != 200: return None
    return json.loads(data.decode("utf-8")).get("closing")
WAC.balance_lookup = _wa_bal

# ----- phone codes (OTP). Off unless an SMS sender is configured: AD_SMS_PROVIDER = twilio | webhook | test -----
SMS = (os.environ.get("AD_SMS_PROVIDER") or "").strip().lower()
_need = {"twilio": ("AD_TWILIO_SID", "AD_TWILIO_TOKEN", "AD_TWILIO_FROM"), "webhook": ("AD_SMS_URL",), "test": ()}
if SMS and (SMS not in _need or not all(os.environ.get(k) for k in _need[SMS])):
    print("Phone codes stay OFF: AD_SMS_PROVIDER=%s is incomplete (needs %s)." % (SMS, ", ".join(_need.get(SMS, ("twilio, webhook or test",))))); SMS = ""
OTP_ON = bool(SMS)
OTP_TTL, OTP_TRIES = 300, 5

def send_sms(to, text):
    import urllib.request, urllib.parse
    if SMS == "test":   # for tests only: the code goes to a file on the server, nowhere else
        open(os.path.join(DATA, "sms-test.log"), "a").write("%s\t%s\n" % (to, text)); return
    if SMS == "twilio":
        sid = os.environ["AD_TWILIO_SID"]
        req = urllib.request.Request("https://api.twilio.com/2010-04-01/Accounts/%s/Messages.json" % sid, data=urllib.parse.urlencode({"To": to, "From": os.environ["AD_TWILIO_FROM"], "Body": text}).encode(), method="POST")
        req.add_header("Authorization", "Basic " + base64.b64encode(("%s:%s" % (sid, os.environ["AD_TWILIO_TOKEN"])).encode()).decode())
    else:   # webhook: your own SMS gateway; we POST {"to","text"} as JSON
        url = os.environ["AD_SMS_URL"]
        if not url.startswith("https://"): raise ValueError("AD_SMS_URL must be https")
        req = urllib.request.Request(url, data=json.dumps({"to": to, "text": text}).encode(), method="POST", headers={"Content-Type": "application/json"})
        if os.environ.get("AD_SMS_TOKEN"): req.add_header("Authorization", "Bearer " + os.environ["AD_SMS_TOKEN"])
    urllib.request.urlopen(req, timeout=20).read()

def norm_phone(v):
    v = re.sub(r"[\s\-()]", "", str(v or ""))
    if re.fullmatch(r"[6-9]\d{9}", v): return "+91" + v
    if re.fullmatch(r"0?91[6-9]\d{9}", v): return "+91" + v[-10:]
    return v if re.fullmatch(r"\+\d{8,15}", v) else None
# ----- Sign in with Google: only for people the owner has linked by e-mail. Nobody is created automatically. -----
def google_id():
    r = q("SELECT v FROM settings WHERE k='google_client_id'", one=True)
    return (r[0] if r and r[0] else os.environ.get("AD_GOOGLE_CLIENT_ID", "")).strip()

def google_email(credential):
    """Ask Google whether this sign-in token is genuine and meant for OUR client id. Returns the verified e-mail, or None."""
    import urllib.request, urllib.parse
    cid = google_id()
    if not cid or not credential or len(credential) > 4000: return None
    try:
        info = json.loads(urllib.request.urlopen("https://oauth2.googleapis.com/tokeninfo?" + urllib.parse.urlencode({"id_token": credential}), timeout=15).read().decode())
    except Exception: return None
    if info.get("aud") != cid or info.get("iss") not in ("accounts.google.com", "https://accounts.google.com"): return None
    if str(info.get("email_verified")).lower() != "true" or float(info.get("exp", 0)) < time.time(): return None
    return str(info.get("email", "")).strip().lower() or None

def mask_phone(p): return (p[:3] + "*" * max(len(p) - 7, 2) + p[-4:]) if p else ""

def issue_code(th, phone):
    """Create and send a fresh 6-digit code. Returns None, or a message saying why not."""
    now = time.time(); r = q("SELECT last,cnt,win FROM otp WHERE th=?", (th,), one=True)
    last, cnt, win = r if r else (0, 0, now)
    if now - win > 900: cnt, win = 0, now
    if now - last < 30: return "Wait 30 seconds before asking for another code."
    if cnt >= 5: return "Too many codes asked for. Wait 15 minutes."
    code = "%06d" % secrets.randbelow(1_000_000); salt = secrets.token_hex(8)
    try: send_sms(phone, "Your Sravantix Desk code is %s. It works for 5 minutes. Do not share it." % code)
    except Exception as e: audit("?", "", "", "sms failed", str(e)[:120]); return "Could not send the code. Try again in a minute."
    q("INSERT OR REPLACE INTO otp(th,phone,h,salt,exp,tries,last,cnt,win) VALUES(?,?,?,?,?,0,?,?,?)", (th, phone, hashlib.sha256((salt + code).encode()).hexdigest(), salt, now + OTP_TTL, now, cnt + 1, win))
    return None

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

MCALOCK = threading.Lock()
JOBS = queue.Queue(); WAIT = {}; AGENT = {"seen": 0.0}
def pc_online(): return time.time() - AGENT["seen"] < 45

def who_path(raw, me):
    """Field-force calls carry who is asking, set here from the signed-in account (never taken from the client)."""
    if not raw.startswith(("/api/field", "/api/crm", "/api/hr", "/api/int", "/api/backup", "/api/ai/", "/api/call/", "/api/store/", "/api/wa/balance", "/api/invest/nav")): return raw
    from urllib.parse import urlsplit, parse_qsl, urlencode
    u = urlsplit(raw); qs = [(k, v) for k, v in parse_qsl(u.query) if k not in ("_who", "_role")]
    qs += [("_who", me["name"]), ("_role", me["role"])]
    return u.path + "?" + urlencode(qs)

def forward(method, path, ctype, body, timeout=165):
    """Send one request to the PC through the agent and wait for the answer."""
    if not pc_online(): return 503, "text/plain; charset=utf-8", b"Your PC is offline. Start the Sravantix Desk agent on the PC (and open TallyPrime)."
    jid = uuid.uuid4().hex; ev = threading.Event(); WAIT[jid] = {"ev": ev, "res": None}
    JOBS.put({"id": jid, "method": method, "path": path, "ctype": ctype, "body": base64.b64encode(body or b"").decode()})
    try:
        if not ev.wait(timeout): return 504, "text/plain; charset=utf-8", b"The PC did not answer in time."
        r = WAIT[jid]["res"]; return r["status"], r.get("ctype") or "application/octet-stream", base64.b64decode(r.get("body") or "")
    finally: WAIT.pop(jid, None)

# ----- Claude connector (cloud/claude_mcp.py). Off unless AD_PUBLIC_URL is set. -----
import claude_mcp as _mcp
MCP = _mcp.Mcp(os.environ.get("AD_PUBLIC_URL"), q, DBL, lambda *a: forward(*a), pc_online, audit)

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
        if path.startswith(("/api/int", "/api/call/", "/api/wa/balance")) and rank < 2: return "Only the owner or an accountant can see this."
        if path.startswith(("/api/invest", "/api/backup")) and rank < 3: return "Owner only."
        m = re.match(r"/api/store/(\w+)", path)
        if m: return "ok" if rank >= {"mfg": 1, "ev": 1, "gstn": 2, "invest": 3, "zs": 2}.get(m.group(1), 3) else "Not allowed for your role."
        return "ok"
    if path == "/api/queue": return "hold" if rank == 1 else ("ok" if rank >= 2 else "Viewers cannot post entries.")
    if path in ("/api/queue/cancel", "/api/queue/retry"): return "ok" if rank >= 2 else "Only an accountant can do this."
    if path.startswith(("/api/field/", "/api/crm/", "/api/hr/")): return "ok" if rank >= 1 else "Not allowed for viewers."
    if path.startswith("/api/backup"): return "ok" if rank >= 3 else "Only the owner can use backups."
    if path == "/api/int/save": return "ok" if rank >= 3 else "Only the owner can change these keys."
    if path in ("/api/ai/chat", "/api/call/remind"): return "ok" if rank >= 2 else "Only the owner or an accountant can do this."
    if path == "/api/ai/extract": return "ok" if rank >= 1 else "Not allowed for viewers."
    m = re.fullmatch(r"/api/store/(\w+)/save", path)
    if m: return "ok" if rank >= {"mfg": 1, "ev": 1, "gstn": 2, "invest": 3, "zs": 2}.get(m.group(1), 3) else "Not allowed for your role."
    if path.startswith("/api/todos/") or path in ("/api/inbox/mark", "/api/inbox/upload"): return "ok" if rank >= 1 else "Not allowed for viewers."
    return "Not allowed."


def share_clean(sn):
    """A statement snapshot sent from the phone: keep only the fields we print, with sane sizes."""
    if not isinstance(sn, dict): return None
    def f(v, n=120): return str(v if v is not None else "")[:n]
    def m(v):
        try: return round(float(v), 2)
        except Exception: return 0.0
    lines = []
    for x in (sn.get("lines") or [])[:800]:
        if isinstance(x, dict): lines.append({"date": f(x.get("date"), 10), "type": f(x.get("type"), 30), "no": f(x.get("no"), 40), "narr": f(x.get("narr"), 160), "dr": m(x.get("dr")), "cr": m(x.get("cr")), "bal": m(x.get("bal"))})
    return {"business": f(sn.get("business"), 120), "party": f(sn.get("party"), 120), "from": f(sn.get("from"), 10), "to": f(sn.get("to"), 10), "asOf": f(sn.get("asOf"), 40), "opening": m(sn.get("opening")), "closing": m(sn.get("closing")), "phone": f(sn.get("phone"), 20), "upi": f(sn.get("upi"), 60), "lines": lines}
def share_html(d):
    import html as H
    e = lambda v: H.escape(str(v), quote=True)
    inr = lambda v: "{:,.2f}".format(abs(v))
    side = lambda v: ("Dr" if v < 0 else "Cr") if abs(v) > 0.004 else ""
    rows = "".join("<tr><td>%s</td><td>%s%s</td><td class=n>%s</td><td class=n>%s</td><td class=n>%s %s</td></tr>" % (e(l["date"][8:10] + "/" + l["date"][5:7] + "/" + l["date"][2:4] if len(l["date"]) == 10 else l["date"]), e(l["type"]), (" " + e(l["no"])) if l["no"] else "", inr(l["dr"]) if l["dr"] else "", inr(l["cr"]) if l["cr"] else "", inr(l["bal"]), side(l["bal"])) for l in d["lines"])
    pay = ("<p>Pay by UPI: <b>%s</b></p>" % e(d["upi"])) if d.get("upi") else ""
    ph = ("<p>Questions? Call <b>%s</b></p>" % e(d["phone"])) if d.get("phone") else ""
    return ("<!doctype html><html lang=en><head><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><meta name=robots content='noindex,nofollow'><title>Statement of account</title>"
        "<style>body{font:15px system-ui,Segoe UI,Roboto,sans-serif;margin:0;background:#f4f6f8;color:#14202b}main{max-width:760px;margin:0 auto;padding:18px}h1{font-size:20px;margin:0}h2{font-size:15px;margin:2px 0 14px;color:#4a5a68;font-weight:500}"
        ".box{background:#fff;border-radius:12px;padding:14px 16px;margin-bottom:12px;box-shadow:0 1px 3px #0001}table{width:100%%;border-collapse:collapse;font-size:13.5px}th{text-align:left;color:#4a5a68;font-weight:600;border-bottom:1px solid #dde3e8;padding:6px 4px}td{padding:6px 4px;border-bottom:1px solid #eef1f4;vertical-align:top}.n{text-align:right;white-space:nowrap}"
        ".big{font-size:22px;font-weight:700}.dim{color:#6b7a88;font-size:12.5px}button{padding:9px 14px;border:0;border-radius:8px;background:#1b5fa8;color:#fff;font-size:14px}@media print{button{display:none}body{background:#fff}}</style></head><body><main>"
        "<div class=box><h1>%s</h1><h2>Statement of account for %s</h2><div class=dim>%s to %s &middot; prepared %s</div></div>"
        "<div class=box><div class=dim>Closing balance</div><div class=big>&#8377;%s %s</div>%s%s</div>"
        "<div class=box><table><thead><tr><th>Date</th><th>Particulars</th><th class=n>Debit</th><th class=n>Credit</th><th class=n>Balance</th></tr></thead><tbody>"
        "<tr><td></td><td><i>Opening balance</i></td><td></td><td></td><td class=n>%s %s</td></tr>%s</tbody></table></div>"
        "<p class=dim>This statement was made from the business's books on the date shown. If anything looks different from your records, tell the business and they will check. This page can stop working after some time.</p>"
        "<button onclick='window.print()'>Print or save as PDF</button></main></body></html>") % (e(d["business"] or "Statement"), e(d["party"]), e(d["from"]), e(d["to"]), e(d["asOf"]), inr(d["closing"]), side(d["closing"]), pay, ph, inr(d["opening"]), side(d["opening"]), rows)

STATIC = {
    "/welcome": ("mobile/welcome.html", "text/html; charset=utf-8"),
    "/": ("mobile/index.html", "text/html; charset=utf-8"), "/index.html": ("mobile/index.html", "text/html; charset=utf-8"),
    "/m.js": ("mobile/m.js", "application/javascript; charset=utf-8"), "/m.css": ("mobile/m.css", "text/css; charset=utf-8"),
    "/manifest.webmanifest": ("mobile/manifest.webmanifest", "application/manifest+json"),
    "/entries.js": ("mobile/entries.js", "application/javascript; charset=utf-8"), "/rules.js": ("mobile/rules.js", "application/javascript; charset=utf-8"),
    "/reports.js": ("mobile/reports.js", "application/javascript; charset=utf-8"), "/invoice.js": ("invoice.js", "application/javascript; charset=utf-8"),
    "/core.js": ("core.js", "application/javascript; charset=utf-8"), "/xlsx.js": ("lib/xlsx.full.min.js", "application/javascript; charset=utf-8"), "/pdf.js": ("lib/pdf.min.js", "application/javascript; charset=utf-8"), "/pdf.worker.js": ("lib/pdf.worker.min.js", "application/javascript; charset=utf-8"),
    "/ask.js": ("mobile/ask.js", "application/javascript; charset=utf-8"),
    "/gst.js": ("mobile/gst.js", "application/javascript; charset=utf-8"),
    "/gstbooks.js": ("mobile/gstbooks.js", "application/javascript; charset=utf-8"),
    "/mca.js": ("mobile/mca.js", "application/javascript; charset=utf-8"), "/ext7.js": ("mobile/ext7.js", "application/javascript; charset=utf-8"),
    "/calendar.js": ("mobile/calendar.js", "application/javascript; charset=utf-8"),
    "/learn.js": ("mobile/learn.js", "application/javascript; charset=utf-8"),
    "/payrun.js": ("mobile/payrun.js", "application/javascript; charset=utf-8"),
    "/voice.js": ("mobile/voice.js", "application/javascript; charset=utf-8"),
    "/fin.js": ("mobile/fin.js", "application/javascript; charset=utf-8"), "/ops.js": ("mobile/ops.js", "application/javascript; charset=utf-8"), "/ext.js": ("mobile/ext.js", "application/javascript; charset=utf-8"), "/ext2.js": ("mobile/ext2.js", "application/javascript; charset=utf-8"), "/ext3.js": ("mobile/ext3.js", "application/javascript; charset=utf-8"), "/ext4.js": ("mobile/ext4.js", "application/javascript; charset=utf-8"), "/gg.js": ("mobile/gg.js", "application/javascript; charset=utf-8"), "/ext5.js": ("mobile/ext5.js", "application/javascript; charset=utf-8"), "/ext6.js": ("mobile/ext6.js", "application/javascript; charset=utf-8"), "/ev.js": ("mobile/ev.js", "application/javascript; charset=utf-8"), "/mf.js": ("mobile/mf.js", "application/javascript; charset=utf-8"), "/gstdoc.js": ("mobile/gstdoc.js", "application/javascript; charset=utf-8"),
    "/docs.js": ("mobile/docs.js", "application/javascript; charset=utf-8"), "/sw.js": ("mobile/sw.js", "application/javascript; charset=utf-8"),
    "/icon192.png": ("icons/icon192.png", "image/png"), "/icon512.png": ("icons/icon512.png", "image/png"),
    "/icon192-maskable.png": ("icons/icon192-maskable.png", "image/png"), "/icon512-maskable.png": ("icons/icon512-maskable.png", "image/png"), "/apple-touch-icon.png": ("icons/apple-touch-icon.png", "image/png"),
    "/icon.png": ("icons/icon128.png", "image/png"), "/favicon.ico": ("icons/icon128.png", "image/png"),
}
FAILS = {}; FL = threading.Lock(); PAIR = {}

LIB_TYPES = {".js": "application/javascript; charset=utf-8", ".wasm": "application/wasm", ".gz": "application/octet-stream", ".css": "text/css; charset=utf-8"}
def lib_file(path, root):
    """Serve vendored libraries from lib/ (and lib/tesseract/): letters, digits, dot, dash only, no folders but those two."""
    m = re.fullmatch(r"/lib/((?:tesseract/)?[A-Za-z0-9][A-Za-z0-9._-]*)", path)
    if not m: return None
    f = os.path.join(root, "lib", *m.group(1).split("/"))
    ext = os.path.splitext(f)[1]
    return (f, LIB_TYPES[ext]) if ext in LIB_TYPES and os.path.isfile(f) else None

class H(http.server.BaseHTTPRequestHandler):
    server_version = "ADCloud"
    def log_message(self, fmt, *a): sys.stderr.write("%s %s\n" % (time.strftime("%H:%M:%S"), fmt % a))
    def ip(self):
        if TRUST_PROXY:
            f = self.headers.get("X-Forwarded-For", "").split(",")[0].strip()
            if f: return f
        return self.client_address[0]
    def _send(self, code, body=b"", ctype="text/plain; charset=utf-8", cache="no-store"):
        self.send_response(code); self.send_header("Content-Type", ctype); self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache); self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY"); self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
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
    def user(self, need_ok=True):
        tok = self.headers.get("X-PIN", "")
        if not tok: return None
        r = q("SELECT u.id,u.name,u.role FROM sessions s JOIN users u ON u.id=s.uid WHERE s.th=? AND s.exp>? AND u.active=1 AND (s.ok=1 OR ?=0)", (hashlib.sha256(tok.encode()).hexdigest(), time.time(), 1 if need_ok else 0), one=True)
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
        if MCP.on and path in ("/claude", "/oauth/authorize"): return self._send(200, open(os.path.join(HERE, "claude.html"), "rb").read(), "text/html; charset=utf-8")
        if _mcp.get(self, MCP, path): return
        lib = lib_file(path, ROOT)
        if lib: return self._send(200, open(lib[0], "rb").read(), lib[1], "public, max-age=604800")
        mm = re.fullmatch(r"/s/([A-Za-z0-9_-]{16,48})", path)
        if mm:   # customer statement link: no sign-in, the link itself is the key
            r = q("SELECT data,exp,revoked FROM shares WHERE token=?", (mm.group(1),), one=True)
            if not r or r[2] or r[1] < time.time(): return self._send(404, "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><body style='font:16px system-ui;padding:30px'>This link has expired or was withdrawn. Please ask the business for a new one.</body>".encode(), "text/html; charset=utf-8")
            q("UPDATE shares SET views=views+1 WHERE token=?", (mm.group(1),))
            return self._send(200, share_html(json.loads(r[0])).encode("utf-8"), "text/html; charset=utf-8")
        if path == "/api/mode": return self._json({"mode": "cloud", "google": google_id()})
        if path == "/hooks/whatsapp":   # Meta checks this address once when the webhook is set up
            from urllib.parse import parse_qsl
            ch = WAC.verify_hook(dict(parse_qsl(u.query)))
            return self._send(200, ch.encode()) if ch is not None else self._send(403, b"no")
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
        if path == "/api/wa/contacts":
            if me["role"] not in ("owner", "accountant"): return self._send(403, b"Only the owner or an accountant can see this.")
            return self._json(WAC.contacts())
        if path == "/api/wa/status":
            if me["role"] == "viewer": return self._send(403, b"Not allowed for viewers.")
            out = WAC.status()
            if me["role"] in ("owner", "accountant"): out["recent"] = WAC.recent(30)
            return self._json(out)
        if path == "/api/share":
            if me["role"] not in ("owner", "accountant"): return self._send(403, b"Only an accountant can see statement links.")
            return self._json([{"token": r[0], "party": r[1], "company": r[2], "created": r[3], "exp": r[4], "by": r[5], "views": r[6], "revoked": bool(r[7])} for r in q("SELECT token,party,company,created,exp,by,views,revoked FROM shares ORDER BY created DESC LIMIT 60")])
        if path == "/api/profile":   # business type, add-ons, own GSTIN, TDS defaults, bank rules: shared by everyone who signs in
            r = q("SELECT v FROM settings WHERE k='profile'", one=True)
            try: return self._json(json.loads(r[0]) if r else {})
            except Exception: return self._json({})
        if path == "/api/store/mca":   # company return data lives on this server, so it opens when the PC is off
            if me["role"] not in ("owner", "accountant"): return self._send(403, b"Only the owner or an accountant can see company returns.")
            r = q("SELECT v FROM settings WHERE k='store_mca'", one=True); return self._json(json.loads(r[0]) if r else {"rev": 0, "doc": {}})
        if path == "/api/approvals":
            if me["role"] not in ("owner", "accountant"): return self._send(403, b"Only an accountant can see approvals.")
            rows = q("SELECT id,ts,by,meta,status,decided_by,decided_at,note FROM approvals ORDER BY ts DESC LIMIT 80")
            return self._json([{"id": r[0], "at": r[1], "by": r[2], "meta": json.loads(r[3]), "status": r[4], "decided_by": r[5], "decided_at": r[6], "note": r[7]} for r in rows])
        if path == "/api/team":
            if me["role"] != "owner": return self._send(403, b"Owner only.")
            us = [{"id": r[0], "name": r[1], "role": r[2], "active": bool(r[3]), "phone": mask_phone(r[4]) if r[5] else "", "email": r[6] or ""} for r in q("SELECT id,name,role,active,phone,phone_ok,email FROM users ORDER BY name")]
            au = [{"ts": r[0], "user": r[1], "role": r[2], "ip": r[3], "action": r[4], "detail": r[5]} for r in q("SELECT ts,user,role,ip,action,detail FROM audit ORDER BY id DESC LIMIT 120")]
            return self._json({"users": us, "audit": au, "pc": pc_online(), "seen": AGENT["seen"], "google": google_id(), "otp": OTP_ON})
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
        code, ct, data = forward("GET", who_path(self.path, me), "", b"")
        if path == "/api/queue":   # add entries still waiting for approval
            try: items = json.loads(data.decode()) if code == 200 else []
            except Exception: items = []
            pend = [{"id": "a-" + r[0], "meta": json.loads(r[1]), "status": "approval", "msg": "Waiting for approval (sent by %s)" % r[2], "at": r[3]} for r in q("SELECT id,meta,by,ts FROM approvals WHERE status='pending' ORDER BY ts DESC LIMIT 30")]
            rej = [{"id": "a-" + r[0], "meta": json.loads(r[1]), "status": "cancelled", "msg": "Rejected by %s%s" % (r[2], (": " + r[3]) if r[3] else ""), "at": r[4]} for r in q("SELECT id,meta,decided_by,note,decided_at FROM approvals WHERE status='rejected' ORDER BY decided_at DESC LIMIT 10")]
            return self._json(pend + rej + items)
        return self._send(code, data, ct or "application/octet-stream")

    def _otp(self, path, me, ip):
        th = hashlib.sha256(self.headers.get("X-PIN", "").encode()).hexdigest(); b = self._jin() or {}
        ph = q("SELECT phone,phone_ok FROM users WHERE id=?", (me["id"],), one=True)
        if path == "/api/otp/phone":
            if ph and ph[1]: return self._send(403, b"Your number is already set. Ask the owner to change it.")
            p = norm_phone(b.get("phone"))
            if not p: return self._send(400, b"Enter a mobile number, for example 98765 43210 or +91 98765 43210.")
            why = issue_code(th, p)
            if why: return self._send(429, why.encode())
            return self._json({"phone": mask_phone(p)})
        if path == "/api/otp/resend":
            r = q("SELECT phone FROM otp WHERE th=?", (th,), one=True); p = (ph[0] if ph and ph[1] else None) or (r[0] if r else None)
            if not p: return self._send(400, b"Enter your phone number first.")
            why = issue_code(th, p)
            if why: return self._send(429, why.encode())
            return self._json({"phone": mask_phone(p)})
        if path == "/api/otp/verify":
            r = q("SELECT phone,h,salt,exp,tries FROM otp WHERE th=?", (th,), one=True)
            if not r: return self._send(400, b"Ask for a code first.")
            if time.time() > r[3]: q("DELETE FROM otp WHERE th=?", (th,)); return self._send(410, b"That code has expired. Ask for a new one.")
            code = re.sub(r"\D", "", str(b.get("code", "")))
            if not hmac.compare_digest(hashlib.sha256((r[2] + code).encode()).hexdigest(), r[1]):
                if r[4] + 1 >= OTP_TRIES:
                    q("DELETE FROM otp WHERE th=?", (th,)); q("DELETE FROM sessions WHERE th=?", (th,)); audit(me["name"], me["role"], ip, "phone code failed, signed out"); return self._send(429, b"Too many wrong codes. Please sign in again.")
                q("UPDATE otp SET tries=tries+1 WHERE th=?", (th,)); audit(me["name"], me["role"], ip, "phone code wrong"); return self._send(401, ("Wrong code. %d tries left." % (OTP_TRIES - r[4] - 1)).encode())
            q("UPDATE sessions SET ok=1 WHERE th=?", (th,)); q("UPDATE users SET phone=?,phone_ok=1 WHERE id=?", (r[0], me["id"])); q("DELETE FROM otp WHERE th=?", (th,))
            audit(me["name"], me["role"], ip, "login (phone code ok)"); return self._json({"user": me["name"], "role": me["role"]})
        return self._send(404, b"not found")

    # ----- POST -----
    def do_POST(self):
        path = urlparse(self.path).path; ip = self.ip()
        if _mcp.post(self, MCP, path, ip): return
        if path == "/agent/result" or path.startswith("/agent/result/"):
            if not self.agent_ok(): return self._send(401, b"bad key")
            b = self._body(MAX_UPLOAD * 2); AGENT["seen"] = time.time()
            try: j = json.loads(b.decode()); w = WAIT.get(path.rsplit("/", 1)[-1])
            except Exception: return self._send(400, b"bad")
            if w: w["res"] = j; w["ev"].set()
            return self._json({"ok": True})
        if path == "/hooks/whatsapp":   # delivery status and STOP replies from Meta, accepted only with a valid signature
            raw = self._body(1_000_000)
            ok = raw is not None and WAC.handle_hook(raw, self.headers.get("X-Hub-Signature-256", ""))
            return self._send(200 if ok else 403, b"ok" if ok else b"no")
        if path == "/agent/pair/start":   # the connector shows a short code; the owner types it on the website to approve this PC
            with FL:
                n, t0 = FAILS.get(("pair", ip), (0, 0))
                if time.time() - t0 > 600: n = 0
                if n >= 10: return self._send(429, b"Too many tries. Wait 10 minutes.")
                FAILS[("pair", ip)] = (n + 1, time.time() if n == 0 else t0)
                now = time.time()
                for k in [k for k, v in PAIR.items() if v["exp"] < now]: PAIR.pop(k, None)
                if len(PAIR) > 200: return self._send(429, b"Busy. Try again in a few minutes.")
                al = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; code = "".join(secrets.choice(al) for _ in range(8)); code = code[:4] + "-" + code[4:]
                sec = secrets.token_urlsafe(24); PAIR[code] = {"sh": hashlib.sha256(sec.encode()).hexdigest(), "exp": now + 600, "user": None}
            return self._json({"code": code, "secret": sec, "expires": 600})
        if path == "/agent/pair/poll":
            b = self._jin() or {}; sh = hashlib.sha256(str(b.get("secret", "")).encode()).hexdigest(); now = time.time()
            with FL:
                hit = next(((k, v) for k, v in PAIR.items() if hmac.compare_digest(v["sh"], sh)), None)
                if not hit or hit[1]["exp"] < now:
                    if hit: PAIR.pop(hit[0], None)
                    return self._send(410, b"This code expired. Start again.")
                if not hit[1]["user"]: return self._json({"pending": True})
                PAIR.pop(hit[0], None)
            return self._json({"key": AGENT_KEY, "user": hit[1]["user"]})
        if path == "/agent/enroll":   # PC connector asks for its key by signing in as the OWNER (the key itself is never typed or pasted)
            b = self._jin() or {}; name = str(b.get("user", "")).strip(); pw = str(b.get("password", ""))
            key = (name.lower(), ip)
            with FL:
                n, t0 = FAILS.get(key, (0, 0)); n2, t2 = FAILS.get(("*", ip), (0, 0))
                if time.time() - t0 > 300: n = 0
                if time.time() - t2 > 300: n2 = 0
                if n >= 5 or n2 >= 25: return self._send(429, b"Too many tries. Wait 5 minutes.")
            r = q("SELECT id,name,role,salt,hash,active FROM users WHERE name=? OR (email IS NOT NULL AND lower(email)=?)", (name, name.lower()), one=True)
            ok = bool(r and r[5] and r[2] == "owner" and hmac.compare_digest(hash_pw(pw, r[3]), r[4])) if r else (hash_pw(pw, "00" * 16) and False)
            if not ok:
                with FL: FAILS[key] = (n + 1, time.time()); FAILS[("*", ip)] = (n2 + 1, time.time())
                audit(name or "?", "", ip, "connector enroll failed"); return self._send(401, b"Wrong owner user or password.")
            if OTP_ON:
                return self._send(403, b"Phone codes are on, so a password alone is not enough here. Use Continue in browser.")
            with FL: FAILS.pop(key, None)
            audit(r[1], r[2], ip, "connector enrolled"); return self._json({"key": AGENT_KEY})
        if path == "/api/login/google":
            b = self._jin() or {}
            with FL:
                n, t0 = FAILS.get(("g", ip), (0, 0))
                if time.time() - t0 > 300: n = 0
                if n >= 20: return self._send(429, b"Too many tries. Wait 5 minutes.")
            em = google_email(str(b.get("credential", "")))
            r = q("SELECT id,name,role,active FROM users WHERE lower(email)=?", (em,), one=True) if em else None
            if not r or not r[3]:
                with FL: FAILS[("g", ip)] = (n + 1, time.time())
                audit(em or "?", "", ip, "google sign-in refused", "not linked to a user" if em else "token not accepted")
                return self._send(401, b"This Google account is not linked to a Sravantix Desk user. Ask the owner to add your e-mail on the Team tab.")
            tok = secrets.token_urlsafe(32); q("DELETE FROM sessions WHERE exp<?", (time.time(),))
            q("INSERT INTO sessions(th,uid,exp,ok) VALUES(?,?,?,1)", (hashlib.sha256(tok.encode()).hexdigest(), r[0], time.time() + SESSION_HOURS * 3600))
            audit(r[1], r[2], ip, "login (Google)"); return self._json({"token": tok, "user": r[1], "role": r[2]})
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
            th = hashlib.sha256(tok.encode()).hexdigest()
            q("INSERT INTO sessions(th,uid,exp,ok) VALUES(?,?,?,?)", (th, r[0], time.time() + SESSION_HOURS * 3600, 0 if OTP_ON else 1))
            if OTP_ON:   # password was right; the session is not usable until the phone code is entered
                ph = q("SELECT phone,phone_ok FROM users WHERE id=?", (r[0],), one=True)
                out = {"token": tok, "user": r[1], "role": r[2], "otp": "phone"}
                if ph and ph[1] and ph[0]:
                    why = issue_code(th, ph[0])
                    if why: q("DELETE FROM sessions WHERE th=?", (th,)); return self._send(502, why.encode())
                    out.update(otp="code", phone=mask_phone(ph[0]))
                audit(r[1], r[2], ip, "login (password ok, waiting for phone code)"); return self._json(out)
            audit(r[1], r[2], ip, "login"); return self._json({"token": tok, "user": r[1], "role": r[2]})
        if not path.startswith("/api/"): return self._send(404, b"not found")
        if path.startswith("/api/otp/"):
            me = self.user(need_ok=False)
            if not me or not OTP_ON: return self._send(401 if not me else 404, b"Please sign in.")
            return self._otp(path, me, ip)
        me = self.user()
        if not me: return self._send(401, b"Please sign in.")
        if path == "/api/pair/approve":
            if me["role"] != "owner": return self._send(403, b"Owner only.")
            code = re.sub(r"[^A-Z0-9]", "", str((self._jin() or {}).get("code", "")).upper()); code = code[:4] + "-" + code[4:]
            with FL:
                n, t0 = FAILS.get(("approve", ip), (0, 0))
                if time.time() - t0 > 300: n = 0
                if n >= 10: return self._send(429, b"Too many tries. Wait 5 minutes.")
                v = PAIR.get(code)
                if not v or v["exp"] < time.time() or v["user"]:
                    FAILS[("approve", ip)] = (n + 1, time.time()); return self._send(404, b"That code is not valid, or it has expired. Check the code shown in the connector window.")
                v["user"] = me["name"]
            audit(me["name"], me["role"], ip, "connector approved", code[:4] + "-****"); return self._json({"ok": True})
        if path == "/api/logout":
            q("DELETE FROM sessions WHERE th=?", (hashlib.sha256(self.headers.get("X-PIN", "").encode()).hexdigest(),)); return self._json({"ok": True})
        if path == "/api/profile":
            if me["role"] not in ("owner", "accountant"): return self._send(403, b"Only the owner or an accountant can change company setup.")
            b = self._jin()
            if not isinstance(b, dict): return self._send(400, b"Bad profile.")
            out = {k: b[k] for k in ("v", "setup", "type", "gstin", "addons", "tdsRate", "tdsLedger", "cfg", "rules", "gstFreq", "biz", "suppliers") if k in b}
            if len(json.dumps(out)) > 200000: return self._send(400, b"Profile is too large.")
            q("INSERT OR REPLACE INTO settings(k,v) VALUES('profile',?)", (json.dumps(out),)); audit(me["name"], me["role"], ip, "company setup saved"); return self._json({"ok": True})
        if path == "/api/store/mca/save":
            if me["role"] not in ("owner", "accountant"): return self._send(403, b"Only the owner or an accountant can change company returns.")
            try: b = json.loads((self._body(3_200_000) or b"").decode("utf-8"))   # many shareholders: more room than the usual limit
            except Exception: b = None
            if not isinstance(b, dict) or not isinstance(b.get("doc"), dict) or not isinstance(b["doc"].get("list"), list): return self._send(400, b"Bad data.")
            if len(json.dumps(b["doc"])) > 3000000: return self._send(400, b"Too much data. Delete old returns first.")
            with MCALOCK:   # the revision is read and written together, so two people cannot overwrite each other
                r = q("SELECT v FROM settings WHERE k='store_mca'", one=True); rev = json.loads(r[0])["rev"] if r else 0
                if b.get("rev") != rev: return self._send(409, b"Someone else saved this a moment ago. Reload and try again.")
                q("INSERT OR REPLACE INTO settings(k,v) VALUES('store_mca',?)", (json.dumps({"rev": rev + 1, "doc": b["doc"]}),))
            audit(me["name"], me["role"], ip, "company returns saved", "%d records" % len(b["doc"]["list"])); return self._json({"ok": True, "rev": rev + 1})
        if path == "/api/wa/send":
            if me["role"] not in ("owner", "accountant"): return self._send(403, b"Only the owner or an accountant can send WhatsApp messages.")
            b = self._jin()
            if not isinstance(b, dict): return self._send(400, b"Bad request.")
            if b.get("consent") is not True: return self._send(400, b"Tick that this customer agreed to receive WhatsApp messages.")
            ok, msg = WAC.send(me["name"], b.get("to"), str(b.get("template", "")), b.get("params"), str(b.get("lang", "en")))
            audit(me["name"], me["role"], ip, "whatsapp " + ("sent" if ok else "refused"), "%s %s" % (b.get("template", ""), WAC.mask(WAC.digits(b.get("to")))))
            return self._json({"ok": ok, "message": msg}, 200 if ok else 400)
        if path == "/api/wa/contact":   # which customer phone may ask for which ledger's balance
            if me["role"] not in ("owner", "accountant"): return self._send(403, b"Only the owner or an accountant can do this.")
            b = self._jin() or {}
            if b.get("delete"): WAC.del_contact(b.get("phone")); ok = True
            else:
                if b.get("consent") is not True: return self._send(400, b"Tick that this customer agreed to receive WhatsApp messages.")
                ok = WAC.set_contact(b.get("phone"), b.get("ledger"))
            audit(me["name"], me["role"], ip, "whatsapp contact " + ("removed" if b.get("delete") else "saved"), WAC.mask(WAC.digits(b.get("phone"))))
            return self._json({"ok": ok}, 200 if ok else 400)
        if path == "/api/wa/again":   # the owner records that a customer asked to receive messages again
            if me["role"] != "owner": return self._send(403, b"Owner only.")
            b = self._jin() or {}; d = WAC.digits(b.get("to"))
            if not d: return self._send(400, b"Bad number.")
            WAC.optin_again(d); audit(me["name"], me["role"], ip, "whatsapp opt-in restored", WAC.mask(d)); return self._json({"ok": True})
        if path == "/api/password":
            b = self._jin() or {}; r = q("SELECT salt,hash FROM users WHERE id=?", (me["id"],), one=True)
            if not hmac.compare_digest(hash_pw(str(b.get("old", "")), r[0]), r[1]): return self._send(403, b"Old password is wrong.")
            pw = str(b.get("new", ""))
            if len(pw) < 10: return self._send(400, b"Password must be at least 10 characters.")
            s = secrets.token_hex(16); q("UPDATE users SET salt=?,hash=? WHERE id=?", (s, hash_pw(pw, s), me["id"])); MCP.revoke_user(me["id"]); audit(me["name"], me["role"], ip, "password changed"); return self._json({"ok": True})
        if path.startswith("/api/team/"):
            if me["role"] != "owner": return self._send(403, b"Owner only.")
            b = self._jin() or {}
            try:
                if path == "/api/team/add": add_user(str(b.get("name", "")).strip(), str(b.get("role", "")), str(b.get("password", ""))); audit(me["name"], me["role"], ip, "user added", "%s (%s)" % (b.get("name"), b.get("role")))
                elif path == "/api/team/google":
                    cid = str(b.get("client_id", "")).strip()
                    if cid and not re.fullmatch(r"[0-9A-Za-z._-]{10,120}\.apps\.googleusercontent\.com", cid): return self._send(400, b"That is not a Google client ID (it ends in .apps.googleusercontent.com).")
                    q("INSERT OR REPLACE INTO settings(k,v) VALUES('google_client_id',?)", (cid,)); audit(me["name"], me["role"], ip, "google sign-in " + ("set" if cid else "turned off"))
                elif path == "/api/team/update":
                    r = q("SELECT id,name FROM users WHERE id=?", (int(b.get("id", 0)),), one=True)
                    if not r: return self._send(404, b"no such user")
                    if r[0] == me["id"] and (b.get("active") is False or (b.get("role") and b["role"] != "owner")): return self._send(409, b"You cannot lock yourself out.")
                    if "role" in b and b["role"] in ROLES: q("UPDATE users SET role=? WHERE id=?", (b["role"], r[0]))
                    if "active" in b:
                        q("UPDATE users SET active=? WHERE id=?", (1 if b["active"] else 0, r[0]))
                        if not b["active"]: q("DELETE FROM sessions WHERE uid=?", (r[0],)); MCP.revoke_user(r[0])
                    if "email" in b:
                        em = str(b["email"] or "").strip().lower()
                        if em and not re.fullmatch(r"[^@\s]{1,64}@[^@\s]{1,200}\.[^@\s]{2,20}", em): return self._send(400, b"That does not look like an e-mail address.")
                        if em and q("SELECT 1 FROM users WHERE lower(email)=? AND id<>?", (em, r[0]), one=True): return self._send(409, b"That e-mail is linked to someone else.")
                        q("UPDATE users SET email=? WHERE id=?", (em or None, r[0]))
                    if "phone" in b:
                        if b["phone"] in ("", None): q("UPDATE users SET phone=NULL,phone_ok=0 WHERE id=?", (r[0],)); q("DELETE FROM sessions WHERE uid=?", (r[0],))
                        else:
                            pn = norm_phone(b["phone"])
                            if not pn: return self._send(400, b"That does not look like a mobile number.")
                            q("UPDATE users SET phone=?,phone_ok=1 WHERE id=?", (pn, r[0]))
                    if b.get("password"):
                        if len(str(b["password"])) < 10: return self._send(400, b"Password must be at least 10 characters.")
                        s = secrets.token_hex(16); q("UPDATE users SET salt=?,hash=? WHERE id=?", (s, hash_pw(str(b["password"]), s), r[0])); q("DELETE FROM sessions WHERE uid=?", (r[0],)); MCP.revoke_user(r[0])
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
        if path == "/api/share/create":
            if me["role"] not in ("owner", "accountant"): return self._send(403, b"Only an accountant can make a statement link.")
            b = self._jin() or {}; d = share_clean(b.get("snapshot"))
            if not d or not d["party"] or not d["lines"] and not d["closing"]: return self._send(400, b"Nothing to share.")
            days = max(1, min(90, int(b.get("days") or 30))); tok = secrets.token_urlsafe(18); now = time.time()
            q("INSERT INTO shares(token,company,party,created,exp,by,data) VALUES(?,?,?,?,?,?,?)", (tok, str(b.get("company", ""))[:120], d["party"], now, now + days * 86400, me["name"], json.dumps(d, ensure_ascii=False)))
            audit(me["name"], me["role"], ip, "statement link made", "%s, %d days" % (d["party"], days)); return self._json({"ok": True, "path": "/s/" + tok, "exp": now + days * 86400})
        if path == "/api/share/revoke":
            if me["role"] not in ("owner", "accountant"): return self._send(403, b"Only an accountant can do this.")
            b = self._jin() or {}; q("UPDATE shares SET revoked=1 WHERE token=?", (str(b.get("token", "")),)); audit(me["name"], me["role"], ip, "statement link withdrawn", ""); return self._json({"ok": True})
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
        code, ct, data = forward("POST", who_path(self.path, me), self.headers.get("Content-Type", ""), body)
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
