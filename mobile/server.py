#!/usr/bin/env python3
"""Sravantix Desk Mobile: serves the phone entry page and relays XML to TallyPrime on this PC.
Standard library only. Run:  python server.py   (or double-click start-mobile.bat)
- Phone and PC must be on the same Wi-Fi (or use a private VPN such as Tailscale).
- Every request needs the PIN (printed at start, stored in pin.txt).
- Only reads and CREATES vouchers are relayed. Delete / Alter / Cancel requests are refused.
"""
import datetime, hmac, http.server, os, random, re, socket, socketserver, sys, threading, time, urllib.request, urllib.error, json, mimetypes, uuid

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)  # the extension folder: core.js, icons/
PORT = int(os.environ.get("AD_PORT", "8765"))
TALLY = os.environ.get("TALLY_URL", "http://localhost:9000")
PIN_FILE = os.path.join(HERE, "pin.txt")
MAX_BODY = 300_000
FAILS = {}  # ip -> (count, first_time)
DATA = os.environ.get("AD_DATA") or os.path.join(HERE, "data")
os.makedirs(DATA, exist_ok=True)
QFILE, TFILE, IFILE = os.path.join(DATA, "queue.json"), os.path.join(DATA, "todos.json"), os.path.join(DATA, "inbox.json")
INBOX = os.path.realpath(os.environ.get("AD_INBOX") or os.path.join(os.path.expanduser("~"), "Downloads", "AccountingDesk-Inbox"))
IMG_EXT = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}
FILE_EXT = dict(IMG_EXT, **{".pdf": "application/pdf", ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ".xls": "application/vnd.ms-excel", ".csv": "text/csv", ".txt": "text/plain", ".tsv": "text/tab-separated-values", ".sta": "text/plain", ".mt940": "text/plain", ".940": "text/plain"})
CATS = {"payment": "WhatsApp", "bank": "Bank statements", "invoice": "Invoices", "other": "Other"}
try:
    for _d in ("WhatsApp", "Bank statements", "Invoices"): os.makedirs(os.path.join(INBOX, _d), exist_ok=True)   # so the folders are there to drop files into
except OSError: pass
MAX_UPLOAD = 25_000_000
def cat_of(rel):
    top = rel.split("/")[0].lower()
    return "payment" if top.startswith("whatsapp") else "bank" if top.startswith("bank") else "invoice" if top.startswith("invoice") else "other"
def inbox_files():
    out = []
    if not os.path.isdir(INBOX): return out
    for root, dirs, files in os.walk(INBOX):
        depth = os.path.relpath(root, INBOX).count(os.sep) if root != INBOX else -1
        if depth >= 3: dirs[:] = []
        for f in files:
            if os.path.splitext(f)[1].lower() not in FILE_EXT: continue
            full = os.path.join(root, f); rel = os.path.relpath(full, INBOX).replace(os.sep, "/")
            m = re.match(r"(?:[^/]+/)(\d{4}-\d\d-\d\d)/", rel)
            day = m.group(1) if m else time.strftime("%Y-%m-%d", time.localtime(os.path.getmtime(full)))
            out.append({"f": rel, "name": f, "cat": cat_of(rel), "date": day, "time": time.strftime("%H:%M", time.localtime(os.path.getmtime(full))), "size": os.path.getsize(full), "ext": os.path.splitext(f)[1].lower().lstrip("."), "mtime": os.path.getmtime(full)})
    return out
DLOCK = threading.Lock(); WAKE = threading.Event()

def load(path, default):
    try: return json.load(open(path, encoding="utf-8"))
    except Exception: return default
def save(path, obj):
    tmp = path + ".tmp"; json.dump(obj, open(tmp, "w", encoding="utf-8"), ensure_ascii=False); os.replace(tmp, path)
QUEUE = load(QFILE, [])
for _q in QUEUE:   # a restart mid-send leaves the outcome unknown: never re-send blindly
    if _q["status"] == "sending": _q["status"] = "unsure"; _q["msg"] = "The server stopped while sending. Check Tally for this entry before trying again."
TODOS = load(TFILE, [])
sys.path.insert(0, HERE)
import integ as _integ, backup as _backup

FFILE = os.path.join(DATA, "field.json")
FIELD = load(FFILE, {})
for _k, _d in (("status", {}), ("visits", []), ("orders", []), ("cash", []), ("shops", {}), ("routes", []), ("barcodes", {}), ("settings", {"radius": 150, "needLoc": False, "incPct": 1, "targets": {}})): FIELD.setdefault(_k, _d)
def _km(a, b, c, d):
    import math
    p = math.pi / 180; x = math.sin((c - a) * p / 2) ** 2 + math.cos(a * p) * math.cos(c * p) * math.sin((d - b) * p / 2) ** 2
    return 12742000 * math.asin(math.sqrt(x))   # metres
CFILE = os.path.join(DATA, "crm.json")
CRM = load(CFILE, {})
for _k, _d in (("leads", []), ("quotes", []), ("qseq", {})): CRM.setdefault(_k, _d)
HFILE = os.path.join(DATA, "hr.json")
HR = load(HFILE, {})
for _k, _d in (("staff", []), ("att", {}), ("leaves", []), ("holidays", []), ("advances", []), ("locked", {}), ("settings", {"site": None, "radius": 200, "weekOff": 0, "needLoc": False, "otMult": 1.5, "hours": 8})): HR.setdefault(_k, _d)
def _fy_tag(day):
    y, m = int(day[:4]), int(day[5:7]); y0 = y if m >= 4 else y - 1
    return "%02d-%02d" % (y0 % 100, (y0 + 1) % 100)
def _num(v, lo=0.0, hi=1e10):
    try: x = float(v)
    except Exception: x = 0.0
    return max(lo, min(hi, x))
def _day(v):
    v = str(v or "")[:10]
    return v if re.fullmatch(r"\d{4}-\d\d-\d\d", v) else ""
INSTATE = load(IFILE, {})   # relative photo path -> {status, note}

TLOCK = threading.Lock()   # Tally answers one request at a time: never send two together
def tally_post(body, timeout=150):
    req = urllib.request.Request(TALLY, data=body, headers={"Content-Type": "text/xml; charset=utf-8"}, method="POST")
    t0 = time.time()
    with TLOCK, urllib.request.urlopen(req, timeout=timeout) as r:
        data, st = r.read(), r.status
    print("Tally answered in %.1f s (%d KB)" % (time.time() - t0, len(data) // 1024), flush=True)
    return data, st

INTEG = _integ.Integ(DATA, tally_post)
BACKUP = _backup.Backup(DATA, tally_post)

def read_result(raw):
    t = raw.decode("utf-16le", "replace") if raw[:2] in (b"\xff\xfe",) or (len(raw) > 1 and raw[1] == 0 and raw[0] != 0) else raw.decode("utf-8", "replace")
    g = lambda tag: (re.search(r"<%s>(\d+)</%s>" % (tag, tag), t) or [0, "0"])[1]
    created, altered, errors = int(g("CREATED")), int(g("ALTERED")), int(g("ERRORS"))
    errs = " ; ".join(re.findall(r"<LINEERROR>(.*?)</LINEERROR>", t, re.S)).strip()
    if created >= 1 and errors == 0 and altered == 0: return "done", "In Tally"
    return "failed", errs or ("Tally changed an existing voucher instead of creating one" if altered else "Tally did not create the voucher")

def _decode(raw):
    return raw.decode("utf-16le", "replace") if raw[:2] in (b"\xff\xfe",) or (len(raw) > 1 and raw[1] == 0 and raw[0] != 0) else raw.decode("utf-8", "replace")

def already_in_tally(item):
    """Last line of defence against double posting: ask Tally whether a live voucher with this reference, type and
    amount already exists around this date. Returns a note such as 'Payment #3 on 2026-03-21', or None.
    A failed or unreadable answer returns None (the post then goes ahead as before); an unreachable Tally raises."""
    m = item.get("meta") or {}; ref = (m.get("ref") or "").strip(); date = (m.get("date") or "").strip()
    if not ref or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date): return None
    co = m.get("company") or (re.search(r"<SVCURRENTCOMPANY>(.*?)</SVCURRENTCOMPANY>", item.get("xml", ""), re.S) or [0, ""])[1]
    d0 = datetime.date.fromisoformat(date); f, t = (d0 - datetime.timedelta(days=1)).strftime("%Y%m%d"), (d0 + datetime.timedelta(days=1)).strftime("%Y%m%d")
    fields = "".join("<NATIVEMETHOD>%s</NATIVEMETHOD>" % x for x in ("Date", "VoucherTypeName", "VoucherNumber", "Reference", "IsCancelled", "IsOptional", "AllLedgerEntries.LedgerName", "AllLedgerEntries.Amount"))
    req = ("<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>ADVouchers</ID></HEADER><BODY><DESC><STATICVARIABLES>"
           "<SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>%s<SVFROMDATE>%s</SVFROMDATE><SVTODATE>%s</SVTODATE></STATICVARIABLES><TDL><TDLMESSAGE>"
           '<COLLECTION NAME="ADVouchers" ISMODIFY="No" ISINITIALIZE="No" ISOPTION="No" ISINTERNAL="No"><TYPE>Voucher</TYPE>%s</COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>'
           % (("<SVCURRENTCOMPANY>%s</SVCURRENTCOMPANY>" % co) if co else "", f, t, fields))
    raw, _ = tally_post(req.encode("utf-8"), timeout=60); txt = _decode(raw)
    try: amt = abs(float(m.get("amount") or 0))
    except ValueError: amt = 0
    for b in re.finditer(r"<VOUCHER\b[^>]*>(.*?)</VOUCHER>", txt, re.S):
        body = b.group(1); tg = lambda k: (re.search(r"<%s>(.*?)</%s>" % (k, k), body, re.S) or [0, ""])[1].strip()
        if tg("REFERENCE") != ref or re.match(r"(?i)yes", tg("ISCANCELLED")) or re.match(r"(?i)yes", tg("ISOPTIONAL")): continue
        if m.get("type") and tg("VOUCHERTYPENAME") and tg("VOUCHERTYPENAME") != m["type"]: continue
        amts = []
        for a in re.findall(r"<AMOUNT>(.*?)</AMOUNT>", body):
            try: amts.append(abs(float(a)))
            except ValueError: pass
        if amt and amts and not any(abs(x - amt) < 0.01 for x in amts): continue
        dd = tg("DATE"); dd = "%s-%s-%s" % (dd[:4], dd[4:6], dd[6:8]) if re.fullmatch(r"\d{8}", dd) else dd
        return "%s #%s on %s" % (tg("VOUCHERTYPENAME") or m.get("type") or "Voucher", tg("VOUCHERNUMBER") or "?", dd)
    return None

def worker():
    while True:
        WAKE.wait(15); WAKE.clear()
        while True:
            with DLOCK:
                item = next((q for q in QUEUE if q["status"] == "waiting"), None)
                if not item: break
                item["status"] = "sending"; item["tries"] = item.get("tries", 0) + 1; save(QFILE, QUEUE); xml = item["xml"]
            try:
                dup = already_in_tally(item)
                if dup:   # booked earlier (or by someone else): never post it twice
                    with DLOCK: item["status"], item["msg"], item["done_at"] = "done", "Already in Tally (%s). Not posted again." % dup, time.time(); save(QFILE, QUEUE)
                    continue
                raw, _ = tally_post(xml.encode("utf-8"))
                st, msg = read_result(raw)
            except Exception as e:
                with DLOCK:
                    item["status"] = "waiting"; item["msg"] = "Tally is not reachable. It will go in by itself when Tally is open."; save(QFILE, QUEUE)
                break   # do not hammer: wait for the next tick
            with DLOCK:
                item["status"], item["msg"], item["done_at"] = st, msg, time.time(); save(QFILE, QUEUE)
LOCK = threading.Lock()

def get_pin():
    if os.environ.get("AD_PIN"): return os.environ["AD_PIN"]
    if os.path.exists(PIN_FILE):
        p = open(PIN_FILE).read().strip()
        if p: return p
    p = "%06d" % random.SystemRandom().randrange(1_000_000)
    open(PIN_FILE, "w").write(p)
    return p
PIN = get_pin()

def lan_ips():
    ips = set()
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.connect(("10.255.255.255", 1)); ips.add(s.getsockname()[0]); s.close()
    except Exception: pass
    try:
        for i in socket.gethostbyname_ex(socket.gethostname())[2]: ips.add(i)
    except Exception: pass
    return sorted(i for i in ips if not i.startswith("127."))

FORBIDDEN = re.compile(r'<REPORTNAME>\s*All Masters|ACTION\s*=\s*"(?:Delete|Alter|Cancel|Remove)"|<TALLYREQUEST>\s*(?:Delete|Alter)', re.I)
ALLOWED_REQ = re.compile(r"<TALLYREQUEST>\s*(Export Data|Import Data|Export)\s*</TALLYREQUEST>", re.I)

STATIC = {  # url path -> (file, type)
    "/": (os.path.join(HERE, "index.html"), "text/html; charset=utf-8"),
    "/index.html": (os.path.join(HERE, "index.html"), "text/html; charset=utf-8"),
    "/m.js": (os.path.join(HERE, "m.js"), "application/javascript; charset=utf-8"),
    "/m.css": (os.path.join(HERE, "m.css"), "text/css; charset=utf-8"),
    "/manifest.webmanifest": (os.path.join(HERE, "manifest.webmanifest"), "application/manifest+json"),
    "/entries.js": (os.path.join(HERE, "entries.js"), "application/javascript; charset=utf-8"),
    "/invoice.js": (os.path.join(ROOT, "invoice.js"), "application/javascript; charset=utf-8"),
    "/xlsx.js": (os.path.join(ROOT, "lib", "xlsx.full.min.js"), "application/javascript; charset=utf-8"),
    "/pdf.js": (os.path.join(ROOT, "lib", "pdf.min.js"), "application/javascript; charset=utf-8"),
    "/pdf.worker.js": (os.path.join(ROOT, "lib", "pdf.worker.min.js"), "application/javascript; charset=utf-8"),
    "/rules.js": (os.path.join(HERE, "rules.js"), "application/javascript; charset=utf-8"),
    "/reports.js": (os.path.join(HERE, "reports.js"), "application/javascript; charset=utf-8"),
    "/ask.js": (os.path.join(HERE, "ask.js"), "application/javascript; charset=utf-8"),
    "/gst.js": (os.path.join(HERE, "gst.js"), "application/javascript; charset=utf-8"),
    "/gstbooks.js": (os.path.join(HERE, "gstbooks.js"), "application/javascript; charset=utf-8"),
    "/calendar.js": (os.path.join(HERE, "calendar.js"), "application/javascript; charset=utf-8"),
    "/learn.js": (os.path.join(HERE, "learn.js"), "application/javascript; charset=utf-8"),
    "/payrun.js": (os.path.join(HERE, "payrun.js"), "application/javascript; charset=utf-8"),
    "/voice.js": (os.path.join(HERE, "voice.js"), "application/javascript; charset=utf-8"),
    "/fin.js": (os.path.join(HERE, "fin.js"), "application/javascript; charset=utf-8"),
    "/ops.js": (os.path.join(HERE, "ops.js"), "application/javascript; charset=utf-8"),
    "/ext.js": (os.path.join(HERE, "ext.js"), "application/javascript; charset=utf-8"),
    "/ext2.js": (os.path.join(HERE, "ext2.js"), "application/javascript; charset=utf-8"),
    "/ext3.js": (os.path.join(HERE, "ext3.js"), "application/javascript; charset=utf-8"),
    "/gg.js": (os.path.join(HERE, "gg.js"), "application/javascript; charset=utf-8"),
    "/ext4.js": (os.path.join(HERE, "ext4.js"), "application/javascript; charset=utf-8"),
    "/ext5.js": (os.path.join(HERE, "ext5.js"), "application/javascript; charset=utf-8"),
    "/mca.js": (os.path.join(HERE, "mca.js"), "application/javascript; charset=utf-8"),
    "/ext7.js": (os.path.join(HERE, "ext7.js"), "application/javascript; charset=utf-8"),
    "/ext6.js": (os.path.join(HERE, "ext6.js"), "application/javascript; charset=utf-8"),
    "/ev.js": (os.path.join(HERE, "ev.js"), "application/javascript; charset=utf-8"),
    "/mf.js": (os.path.join(HERE, "mf.js"), "application/javascript; charset=utf-8"),
    "/gstdoc.js": (os.path.join(HERE, "gstdoc.js"), "application/javascript; charset=utf-8"),
    "/docs.js": (os.path.join(HERE, "docs.js"), "application/javascript; charset=utf-8"),
    "/sw.js": (os.path.join(HERE, "sw.js"), "application/javascript; charset=utf-8"),
    "/icon192.png": (os.path.join(ROOT, "icons", "icon192.png"), "image/png"),
    "/icon512.png": (os.path.join(ROOT, "icons", "icon512.png"), "image/png"),
    "/core.js": (os.path.join(ROOT, "core.js"), "application/javascript; charset=utf-8"),
    "/icon192-maskable.png": (os.path.join(ROOT, "icons", "icon192-maskable.png"), "image/png"),
    "/icon512-maskable.png": (os.path.join(ROOT, "icons", "icon512-maskable.png"), "image/png"),
    "/apple-touch-icon.png": (os.path.join(ROOT, "icons", "apple-touch-icon.png"), "image/png"),
    "/icon.png": (os.path.join(ROOT, "icons", "icon128.png"), "image/png"),
    "/favicon.ico": (os.path.join(ROOT, "icons", "icon128.png"), "image/png"),
}

LIB_TYPES = {".js": "application/javascript; charset=utf-8", ".wasm": "application/wasm", ".gz": "application/octet-stream", ".css": "text/css; charset=utf-8"}
def lib_file(path, root):
    """Serve vendored libraries from lib/ (and lib/tesseract/): letters, digits, dot, dash only, no folders but those two."""
    m = re.fullmatch(r"/lib/((?:tesseract/)?[A-Za-z0-9][A-Za-z0-9._-]*)", path)
    if not m: return None
    f = os.path.join(root, "lib", *m.group(1).split("/"))
    ext = os.path.splitext(f)[1]
    return (f, LIB_TYPES[ext]) if ext in LIB_TYPES and os.path.isfile(f) else None

class H(http.server.BaseHTTPRequestHandler):
    server_version = "ADMobile"
    def log_message(self, fmt, *a): sys.stderr.write("%s %s\n" % (time.strftime("%H:%M:%S"), fmt % a))

    def _send(self, code, body=b"", ctype="text/plain; charset=utf-8", extra=None):
        self.send_response(code)
        self.send_header("Content-Type", ctype); self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", (extra or {}).get("Cache-Control", "no-store")); self.send_header("X-Content-Type-Options", "nosniff")
        for k, v in (extra or {}).items():
            if k != "Cache-Control": self.send_header(k, v)
        self.end_headers(); self.wfile.write(body)

    def _pin_ok(self):
        ip = self.client_address[0]
        with LOCK:
            n, t0 = FAILS.get(ip, (0, 0))
            if n >= 5 and time.time() - t0 < 60: return None  # locked out
            if time.time() - t0 >= 60: n = 0
        given = self.headers.get("X-PIN", "")
        ok = hmac.compare_digest(given.encode(), PIN.encode())
        with LOCK:
            if ok: FAILS.pop(ip, None)
            else: FAILS[ip] = (n + 1, time.time() if n == 0 else FAILS.get(ip, (0, time.time()))[1])
        return ok

    def do_GET(self):
        path = self.path.split("?")[0]
        if path in STATIC:
            f, ct = STATIC[path]
            try: return self._send(200, open(f, "rb").read(), ct)
            except OSError: return self._send(404, b"missing file")
        lib = lib_file(path, ROOT)
        if lib: return self._send(200, open(lib[0], "rb").read(), lib[1], {"Cache-Control": "public, max-age=604800"})
        if path == "/api/ping":
            ok = self._pin_ok()
            if ok is None: return self._send(429, b"Too many wrong PINs. Wait a minute.")
            return self._send(200 if ok else 401, b"ok" if ok else b"wrong pin")
        if path.startswith("/api/"):
            ok = self._pin_ok()
            if ok is None: return self._send(429, b"Too many wrong PINs. Wait a minute.")
            if not ok: return self._send(401, b"wrong pin")
            if self._api(path, "GET") is False: return self._send(404, b"not found")
            return
        self._send(404, b"not found")

    def _json_in(self, limit=MAX_BODY):
        n = int(self.headers.get("Content-Length") or 0)
        if n <= 0 or n > limit: return None
        try: return json.loads(self.rfile.read(n).decode("utf-8"))
        except Exception: return None
    def _hr_apply(self, lv):   # an approved leave marks each unlocked day as leave
        import datetime
        d = datetime.date.fromisoformat(lv["from"]); end = datetime.date.fromisoformat(lv["to"]); n = 0
        while d <= end and n < 62:
            ds = d.isoformat()
            if not HR["locked"].get(ds[:7], False): HR["att"].setdefault(ds, {})[lv["staff"]] = {"st": "L", "ot": 0}
            d += datetime.timedelta(days=1); n += 1
    def _json_out(self, obj, code=200): self._send(code, json.dumps(obj, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")

    def _api(self, path, method):
        if path.startswith(("/api/int", "/api/ai/", "/api/call/", "/api/store/", "/api/wa/balance", "/api/invest/nav")):
            return INTEG.handle(self, path, method)
        if path.startswith("/api/backup"):
            return BACKUP.handle(self, path, method)
        if path == "/api/queue" and method == "GET":
            with DLOCK: return self._json_out([{k: v for k, v in q.items() if k != "xml"} for q in QUEUE[-60:]][::-1])
        if path == "/api/queue" and method == "POST":
            b = self._json_in()
            if not b or not isinstance(b.get("xml"), str) or not isinstance(b.get("meta"), dict): return self._send(400, b"bad request")
            x = b["xml"]
            if FORBIDDEN.search(x) or not re.search(r"<TALLYREQUEST>\s*Import Data\s*</TALLYREQUEST>", x, re.I): return self._send(403, b"Only create-voucher requests can be queued.")
            mt = {k: str(v)[:200] for k, v in b["meta"].items()}
            with DLOCK:
                same = next((x for x in QUEUE if x["status"] in ("waiting", "sending") and mt.get("ref") and all(x["meta"].get(k) == mt.get(k) for k in ("company", "type", "date", "amount", "ref"))), None)
            if same: return self._send(409, ("The same entry (reference %s) is already waiting to be sent." % mt["ref"]).encode())
            q = {"id": uuid.uuid4().hex[:12], "meta": {k: str(v)[:200] for k, v in b["meta"].items()}, "xml": x, "status": "waiting", "msg": "", "at": time.time(), "tries": 0}
            with DLOCK: QUEUE.append(q); del QUEUE[:-300]; save(QFILE, QUEUE)
            WAKE.set(); return self._json_out({"id": q["id"]})
        if path in ("/api/queue/cancel", "/api/queue/retry") and method == "POST":
            b = self._json_in() or {}
            with DLOCK:
                q = next((x for x in QUEUE if x["id"] == b.get("id")), None)
                if not q: return self._send(404, b"not found")
                if path.endswith("cancel") and q["status"] == "waiting": q["status"] = "cancelled"; q["msg"] = "Cancelled before it reached Tally"
                elif path.endswith("retry") and q["status"] == "failed": q["status"] = "waiting"; q["msg"] = ""
                else: return self._send(409, b"Not allowed in this state")
                save(QFILE, QUEUE)
            WAKE.set(); return self._json_out({"ok": True})
        if path == "/api/inbox" and method == "GET":
            fl = inbox_files()
            for x in fl:
                st = INSTATE.get(x["f"], {}); x["status"] = st.get("status", "new"); x["note"] = st.get("note", "")
            fl.sort(key=lambda x: (x["date"], x["mtime"]), reverse=True)
            return self._json_out({"dir": INBOX, "exists": os.path.isdir(INBOX), "files": fl[:400]})
        if path == "/api/inbox/file" and method == "GET":
            from urllib.parse import urlparse, parse_qs
            rel = (parse_qs(urlparse(self.path).query).get("f") or [""])[0]
            full = os.path.realpath(os.path.join(INBOX, rel)); ext = os.path.splitext(full)[1].lower()
            if not full.startswith(INBOX + os.sep) or ext not in FILE_EXT or not os.path.isfile(full): return self._send(404, b"not found")
            return self._send(200, open(full, "rb").read(), FILE_EXT[ext])
        if path == "/api/inbox/mark" and method == "POST":
            b = self._json_in() or {}; rel = str(b.get("f", "")); st = str(b.get("status", ""))
            full = os.path.realpath(os.path.join(INBOX, rel))
            if st not in ("new", "posted", "skipped", "review") or not full.startswith(INBOX + os.sep) or not os.path.isfile(full): return self._send(400, b"bad request")
            with DLOCK: INSTATE[rel] = {"status": st, "note": str(b.get("note", ""))[:200]}; save(IFILE, INSTATE)
            return self._json_out({"ok": True})
        if path.startswith("/api/field"):
            from urllib.parse import urlparse, parse_qs
            qs = parse_qs(urlparse(self.path).query)
            who = (qs.get("_who") or ["Owner"])[0][:60] or "Owner"; role = (qs.get("_role") or ["owner"])[0]
            boss = role in ("owner", "accountant")
            day = time.strftime("%Y-%m-%d"); now = time.time(); hm = time.strftime("%H:%M")
            if path == "/api/field" and method == "GET":
                with DLOCK:
                    mine = lambda r: boss or r.get("who") == who
                    return self._json_out({"me": who, "boss": boss, "day": day, "status": FIELD["status"] if boss else {who: FIELD["status"].get(who)},
                        "visits": [v for v in FIELD["visits"][-400:] if mine(v)], "orders": [o for o in FIELD["orders"][-400:] if mine(o)], "cash": [c for c in FIELD["cash"][-400:] if mine(c)], "shops": FIELD["shops"], "routes": FIELD["routes"], "barcodes": FIELD["barcodes"], "settings": FIELD["settings"]})
            if method == "POST":
                b = self._json_in() or {}
                with DLOCK:
                    if path == "/api/field/status":
                        s = str(b.get("s", ""))[:20]
                        if s not in ("On the road", "Lunch", "Hotel", "At a shop"): return self._send(400, b"bad status")
                        FIELD["status"][who] = {"s": s, "at": now}
                    elif path == "/api/field/checkin":
                        party = str(b.get("party", "")).strip()[:120]
                        if not party: return self._send(400, b"party needed")
                        for v in FIELD["visits"]:
                            if v["who"] == who and not v.get("out"): v["out"] = hm; v["result"] = v.get("result") or "left"
                        lat, lng = b.get("lat"), b.get("lng"); flag = False; dist = 0
                        try: lat = float(lat); lng = float(lng)
                        except Exception: lat = lng = None
                        if FIELD["settings"].get("needLoc") and lat is None: return self._send(400, b"Location is needed to check in. Allow location for this site and try again.")
                        if lat is not None:
                            sh = FIELD["shops"].get(party)
                            if not sh: FIELD["shops"][party] = {"lat": lat, "lng": lng, "by": who}
                            else:
                                dist = round(_km(sh["lat"], sh["lng"], lat, lng))
                                flag = dist > float(FIELD["settings"].get("radius", 150))
                        FIELD["visits"].append({"id": uuid.uuid4().hex[:10], "who": who, "party": party, "day": day, "in": hm, "out": "", "result": "", "note": "", "lat": lat, "lng": lng, "flag": flag, "dist": dist, "at": now})
                        FIELD["status"][who] = {"s": "At a shop", "at": now}
                    elif path == "/api/field/checkout":
                        v = next((x for x in FIELD["visits"] if x["id"] == b.get("id") and x["who"] == who), None)
                        if not v: return self._send(404, b"not found")
                        r = str(b.get("result", ""))[:20]
                        if r not in ("order", "no order", "payment", "left"): return self._send(400, b"bad result")
                        v["out"] = hm; v["result"] = r; v["note"] = str(b.get("note", ""))[:200]; FIELD["status"][who] = {"s": "On the road", "at": now}
                    elif path == "/api/field/order":
                        FIELD["orders"].append({"id": uuid.uuid4().hex[:10], "who": who, "day": day, "party": str(b.get("party", ""))[:120], "ref": str(b.get("ref", ""))[:40], "amount": float(b.get("amount") or 0), "lines": int(b.get("lines") or 0), "items": [{"item": str(i.get("item", ""))[:120], "qty": float(i.get("qty") or 0), "unit": str(i.get("unit", ""))[:12]} for i in (b.get("items") or [])[:60] if isinstance(i, dict)], "packed": False, "delivery": "", "at": now})
                    elif path == "/api/field/delivery":
                        if not boss: return self._send(403, b"Only the owner or accountant can change delivery.")
                        o = next((x for x in FIELD["orders"] if x["id"] == b.get("id")), None); st = str(b.get("state", ""))
                        if not o or st not in ("", "out", "delivered", "failed"): return self._send(400, b"bad request")
                        o["delivery"] = st; o["note"] = str(b.get("note", ""))[:200]
                    elif path == "/api/field/collect":
                        amt = float(b.get("amount") or 0)
                        if amt <= 0: return self._send(400, b"amount needed")
                        FIELD["cash"].append({"id": uuid.uuid4().hex[:10], "who": who, "day": day, "party": str(b.get("party", ""))[:120], "amount": amt, "mode": str(b.get("mode", "Cash"))[:12], "note": str(b.get("note", ""))[:200], "handed": False, "receipt": str(b.get("receipt", ""))[:40], "ref": str(b.get("ref", ""))[:40], "at": now})
                    elif path == "/api/field/handover":
                        for c in FIELD["cash"]:
                            if c["who"] == who and c["mode"] == "Cash" and not c["handed"]: c["handed"] = True
                    elif path == "/api/field/pack":
                        if not boss: return self._send(403, b"Only the owner or accountant can change packing.")
                        o = next((x for x in FIELD["orders"] if x["id"] == b.get("id")), None)
                        if not o: return self._send(404, b"not found")
                        o["packed"] = bool(b.get("packed", True))
                    elif path == "/api/field/barcode":
                        code = str(b.get("code", "")).strip()[:60]; item = str(b.get("item", "")).strip()[:120]
                        if not code: return self._send(400, b"code needed")
                        if item: FIELD["barcodes"][code] = item
                        else: FIELD["barcodes"].pop(code, None)
                    elif path == "/api/field/route":
                        if not boss: return self._send(403, b"Only the owner or accountant can change routes.")
                        if b.get("delete"): FIELD["routes"] = [r for r in FIELD["routes"] if r["id"] != b.get("id")]
                        else:
                            nm = str(b.get("name", "")).strip()[:60]
                            if not nm: return self._send(400, b"name needed")
                            r = {"id": b.get("id") or uuid.uuid4().hex[:8], "name": nm, "day": str(b.get("day", ""))[:1], "who": str(b.get("who", ""))[:60], "shops": [str(s)[:120] for s in (b.get("shops") or [])[:60]]}
                            FIELD["routes"] = [x for x in FIELD["routes"] if x["id"] != r["id"]] + [r]
                    elif path == "/api/field/settings":
                        if not boss: return self._send(403, b"Only the owner or accountant can change settings.")
                        s = FIELD["settings"]
                        if "radius" in b: s["radius"] = max(20, min(5000, float(b["radius"] or 150)))
                        if "needLoc" in b: s["needLoc"] = bool(b["needLoc"])
                        if "incPct" in b: s["incPct"] = max(0, min(50, float(b["incPct"] or 0)))
                        if isinstance(b.get("targets"), dict): s["targets"] = {str(k)[:60]: {"sales": float((v or {}).get("sales") or 0), "collect": float((v or {}).get("collect") or 0)} for k, v in list(b["targets"].items())[:60]}
                    else: return self._send(404, b"not found")
                    save(FFILE, FIELD)
                return self._json_out({"ok": True})
        if path.startswith("/api/crm"):
            from urllib.parse import urlparse, parse_qs
            qs = parse_qs(urlparse(self.path).query)
            who = (qs.get("_who") or ["Owner"])[0][:60] or "Owner"; role = (qs.get("_role") or ["owner"])[0]
            boss = role in ("owner", "accountant"); now = time.time(); day = time.strftime("%Y-%m-%d")
            mine = lambda l: boss or l.get("owner") == who or l.get("by") == who
            if path == "/api/crm" and method == "GET":
                with DLOCK:
                    L = [l for l in CRM["leads"] if mine(l)]; ids = {l["id"] for l in L}
                    return self._json_out({"me": who, "boss": boss, "day": day, "leads": L, "quotes": [x for x in CRM["quotes"] if boss or x.get("leadId") in ids or x.get("by") == who]})
            if method == "POST":
                b = self._json_in() or {}
                with DLOCK:
                    if path == "/api/crm/lead":
                        nm = str(b.get("name", "")).strip()[:120]
                        if not nm: return self._send(400, b"Enter the name.")
                        l = next((x for x in CRM["leads"] if x["id"] == b.get("id")), None)
                        if l and not mine(l): return self._send(403, b"This lead belongs to someone else.")
                        stages = ("New", "Contacted", "Site visit", "Negotiation", "Won", "Lost")
                        if not l:
                            l = {"id": uuid.uuid4().hex[:10], "created": now, "by": who, "owner": who, "stage": "New", "log": [{"at": now, "by": who, "text": "Lead added"}]}; CRM["leads"].append(l)
                        old = l.get("stage")
                        l.update({"name": nm, "phone": str(b.get("phone", ""))[:20], "source": str(b.get("source", ""))[:40], "interest": str(b.get("interest", ""))[:160], "budget": _num(b.get("budget")),
                            "temp": b.get("temp") if b.get("temp") in ("hot", "warm", "cold") else l.get("temp", "warm"), "next": _day(b.get("next")), "updated": now})
                        if boss and b.get("owner"): l["owner"] = str(b["owner"])[:60]
                        st = str(b.get("stage", l.get("stage")))
                        if st in stages and st != old:
                            l["stage"] = st; l["log"].append({"at": now, "by": who, "text": "Stage: %s to %s%s" % (old, st, (" (" + str(b.get("reason"))[:100] + ")") if b.get("reason") else "")})
                        if b.get("note"): l["log"].append({"at": now, "by": who, "text": str(b["note"])[:300]})
                        l["log"] = l["log"][-80:]
                        out = {"ok": True, "id": l["id"]}
                    elif path == "/api/crm/note":
                        l = next((x for x in CRM["leads"] if x["id"] == b.get("id")), None)
                        if not l or not mine(l): return self._send(404, b"not found")
                        t = str(b.get("text", "")).strip()[:300]
                        if t: l["log"].append({"at": now, "by": who, "text": t}); l["updated"] = now
                        if "next" in b: l["next"] = _day(b.get("next"))
                        l["log"] = l["log"][-80:]; out = {"ok": True}
                    elif path == "/api/crm/party":   # remembers which Tally party this lead became
                        l = next((x for x in CRM["leads"] if x["id"] == b.get("id")), None)
                        if not l or not mine(l): return self._send(404, b"not found")
                        l["party"] = str(b.get("party", ""))[:120]; l["log"].append({"at": now, "by": who, "text": "Party in books: " + l["party"]}); out = {"ok": True}
                    elif path == "/api/crm/delete":
                        if not boss: return self._send(403, b"Only the owner or accountant can delete a lead.")
                        CRM["leads"] = [x for x in CRM["leads"] if x["id"] != b.get("id")]; out = {"ok": True}
                    elif path == "/api/crm/quote":   # a quotation is frozen once made: change it by making a new one
                        party = str(b.get("party", "")).strip()[:120]
                        lines = [{"desc": str(x.get("desc", ""))[:160], "qty": _num(x.get("qty")), "unit": str(x.get("unit", ""))[:12], "rate": _num(x.get("rate")), "gst": _num(x.get("gst"), 0, 40)} for x in (b.get("lines") or [])[:60] if isinstance(x, dict) and str(x.get("desc", "")).strip()]
                        if not party or not lines: return self._send(400, b"A quotation needs a name and at least one line.")
                        l = next((x for x in CRM["leads"] if x["id"] == b.get("leadId")), None)
                        if l and not mine(l): return self._send(403, b"This lead belongs to someone else.")
                        tag = _fy_tag(day); n = CRM["qseq"].get(tag, 0) + 1; CRM["qseq"][tag] = n
                        taxable = sum(round(x["qty"] * x["rate"], 2) for x in lines); gst = sum(round(x["qty"] * x["rate"] * x["gst"] / 100, 2) for x in lines)
                        q = {"id": uuid.uuid4().hex[:10], "no": "Q/%s/%04d" % (tag, n), "date": day, "valid": _day(b.get("valid")), "party": party, "leadId": l["id"] if l else "", "lines": lines, "note": str(b.get("note", ""))[:400],
                             "taxable": round(taxable, 2), "gstAmt": round(gst, 2), "total": round(taxable + gst, 2), "status": "Sent", "by": who, "at": now}
                        CRM["quotes"].append(q)
                        if l: l["log"].append({"at": now, "by": who, "text": "Quotation %s made for Rs %.2f" % (q["no"], q["total"])}); l["updated"] = now
                        out = {"ok": True, "quote": q}
                    elif path == "/api/crm/quote/status":
                        x = next((y for y in CRM["quotes"] if y["id"] == b.get("id")), None)
                        if not x: return self._send(404, b"not found")
                        st = str(b.get("status", ""))
                        if st not in ("Sent", "Accepted", "Rejected", "Converted"): return self._send(400, b"bad status")
                        x["status"] = st; out = {"ok": True}
                    else: return self._send(404, b"not found")
                    save(CFILE, CRM)
                return self._json_out(out)
        if path.startswith("/api/hr"):
            from urllib.parse import urlparse, parse_qs
            qs = parse_qs(urlparse(self.path).query)
            who = (qs.get("_who") or ["Owner"])[0][:60] or "Owner"; role = (qs.get("_role") or ["owner"])[0]
            boss = role in ("owner", "accountant"); now = time.time(); day = time.strftime("%Y-%m-%d"); hm = time.strftime("%H:%M")
            me = next((x for x in HR["staff"] if x.get("login") and x["login"].lower() == who.lower() and x.get("active", True)), None)
            locked = lambda d: HR["locked"].get(d[:7], False)
            if path == "/api/hr" and method == "GET":
                with DLOCK:
                    if boss: return self._json_out({"me": who, "boss": True, "day": day, "self": me, **{k: HR[k] for k in ("staff", "att", "leaves", "holidays", "advances", "locked", "settings")}})
                    mid = me["id"] if me else ""
                    att = {d: {mid: v[mid]} for d, v in HR["att"].items() if mid in v and d >= time.strftime("%Y-%m-%d", time.localtime(now - 70 * 86400))}
                    st = HR["settings"]
                    return self._json_out({"me": who, "boss": False, "day": day, "self": ({"id": me["id"], "name": me["name"]} if me else None), "staff": [], "att": att, "leaves": [x for x in HR["leaves"] if x.get("staff") == mid], "holidays": HR["holidays"], "advances": [], "locked": HR["locked"],
                        "settings": {"site": st.get("site"), "radius": st.get("radius"), "needLoc": st.get("needLoc"), "weekOff": st.get("weekOff")}})
            if method == "POST":
                b = self._json_in() or {}
                with DLOCK:
                    out = {"ok": True}
                    if path == "/api/hr/checkin":
                        if not me: return self._send(400, b"You are not in the staff list. Ask the owner to add your login name against your staff entry.")
                        st = HR["settings"]; lat = b.get("lat"); lng = b.get("lng"); dist = None; flag = False
                        lat = float(lat) if isinstance(lat, (int, float)) else None; lng = float(lng) if isinstance(lng, (int, float)) else None
                        if st.get("needLoc") and lat is None: return self._send(400, b"Location is needed to check in. Allow location for this site and try again.")
                        if lat is not None and st.get("site"):
                            dist = round(_km(lat, lng, st["site"]["lat"], st["site"]["lng"])); flag = dist > float(st.get("radius", 200))
                            if flag and st.get("needLoc"): return self._send(400, ("You are about %d m from the site. Check in from the site." % dist).encode())
                        if locked(day): return self._send(400, b"This month is closed.")
                        rec = HR["att"].setdefault(day, {}).get(me["id"])
                        if rec and rec.get("in") and not rec.get("out"): rec["out"] = hm; out["did"] = "out"
                        elif rec and rec.get("out"): return self._send(400, b"You have already checked out today.")
                        else:
                            HR["att"][day][me["id"]] = {"st": "P", "in": hm, "out": "", "lat": lat, "lng": lng, "dist": dist, "flag": flag, "self": True}; out["did"] = "in"
                    elif path == "/api/hr/leave":
                        sid = str(b.get("staff", "")) if boss else (me["id"] if me else "")
                        if not sid or not any(x["id"] == sid for x in HR["staff"]): return self._send(400, b"You are not in the staff list.")
                        f, t = _day(b.get("from")), _day(b.get("to")) or _day(b.get("from"))
                        if not f or t < f: return self._send(400, b"Pick the dates.")
                        HR["leaves"].append({"id": uuid.uuid4().hex[:8], "staff": sid, "from": f, "to": t, "reason": str(b.get("reason", ""))[:160], "status": "approved" if boss else "pending", "at": now, "by": who})
                        if boss: self._hr_apply(HR["leaves"][-1])
                    elif not boss: return self._send(403, b"Only the owner or accountant can do this.")
                    elif path == "/api/hr/leave/decide":
                        lv = next((x for x in HR["leaves"] if x["id"] == b.get("id")), None)
                        if not lv: return self._send(404, b"not found")
                        lv["status"] = "approved" if b.get("ok") else "rejected"; lv["by"] = who
                        if lv["status"] == "approved": self._hr_apply(lv)
                    elif path == "/api/hr/staff":
                        nm = str(b.get("name", "")).strip()[:80]
                        if not nm: return self._send(400, b"Enter the name.")
                        x = next((y for y in HR["staff"] if y["id"] == b.get("id")), None)
                        if not x: x = {"id": uuid.uuid4().hex[:8], "created": now}; HR["staff"].append(x)
                        x.update({"name": nm, "phone": str(b.get("phone", ""))[:20], "pay": "monthly" if b.get("pay") == "monthly" else "daily", "rate": _num(b.get("rate")), "login": str(b.get("login", ""))[:40], "ledger": str(b.get("ledger", ""))[:120], "active": bool(b.get("active", True))})
                    elif path == "/api/hr/mark":
                        d = _day(b.get("day"))
                        if not d: return self._send(400, b"Pick the date.")
                        if locked(d): return self._send(400, b"This month is closed. Open it again to change attendance.")
                        for r in (b.get("rows") or [])[:300]:
                            sid = str(r.get("id", "")); st = str(r.get("st", ""))
                            if st not in ("P", "A", "H", "L", "W", ""): continue
                            if not any(x["id"] == sid for x in HR["staff"]): continue
                            rec = HR["att"].setdefault(d, {})
                            if st == "": rec.pop(sid, None)
                            else: old = rec.get(sid, {}); rec[sid] = {**old, "st": st, "ot": _num(r.get("ot"), 0, 24)}
                    elif path == "/api/hr/holiday":
                        d = _day(b.get("date"))
                        if b.get("delete"): HR["holidays"] = [x for x in HR["holidays"] if x["date"] != d]
                        elif d: HR["holidays"] = [x for x in HR["holidays"] if x["date"] != d] + [{"date": d, "name": str(b.get("name", "Holiday"))[:60]}]
                    elif path == "/api/hr/advance":
                        if b.get("delete"): HR["advances"] = [x for x in HR["advances"] if x["id"] != b.get("id")]
                        else:
                            d = _day(b.get("date")) or day; amt = _num(b.get("amount"))
                            if not amt or not any(x["id"] == b.get("staff") for x in HR["staff"]): return self._send(400, b"Pick the person and the amount.")
                            HR["advances"].append({"id": uuid.uuid4().hex[:8], "staff": b["staff"], "date": d, "amount": amt, "note": str(b.get("note", ""))[:120]})
                    elif path == "/api/hr/lock":
                        m = str(b.get("month", ""))[:7]
                        if not re.fullmatch(r"\d{4}-\d\d", m): return self._send(400, b"bad month")
                        if b.get("on"): HR["locked"][m] = True
                        else: HR["locked"].pop(m, None)
                    elif path == "/api/hr/settings":
                        s2 = HR["settings"]
                        if "site" in b: s2["site"] = ({"lat": float(b["site"]["lat"]), "lng": float(b["site"]["lng"])} if isinstance(b["site"], dict) else None)
                        if "radius" in b: s2["radius"] = _num(b["radius"], 20, 5000)
                        if "weekOff" in b: s2["weekOff"] = int(_num(b["weekOff"], -1, 6))
                        if "needLoc" in b: s2["needLoc"] = bool(b["needLoc"])
                        if "otMult" in b: s2["otMult"] = _num(b["otMult"], 1, 4)
                        if "hours" in b: s2["hours"] = _num(b["hours"], 1, 24)
                    else: return self._send(404, b"not found")
                    save(HFILE, HR)
                return self._json_out(out)
        if path == "/api/todos" and method == "GET":
            with DLOCK: return self._json_out(TODOS)
        if path.startswith("/api/todos/") and method == "POST":
            b = self._json_in() or {}
            with DLOCK:
                if path == "/api/todos/add":
                    t = str(b.get("title", "")).strip()[:200]
                    if not t: return self._send(400, b"title needed")
                    TODOS.append({"id": uuid.uuid4().hex[:10], "title": t, "due": str(b.get("due", ""))[:10], "who": str(b.get("who", ""))[:60], "done": False, "at": time.time()})
                else:
                    i = next((x for x in TODOS if x["id"] == b.get("id")), None)
                    if not i: return self._send(404, b"not found")
                    if path == "/api/todos/done": i["done"] = bool(b.get("done", True))
                    elif path == "/api/todos/delete": TODOS.remove(i)
                    else: return self._send(404, b"not found")
                save(TFILE, TODOS)
            return self._json_out({"ok": True})
        return False

    def do_POST(self):
        path = self.path.split("?")[0]
        if path == "/api/inbox/upload":
            ok = self._pin_ok()
            if ok is None: return self._send(429, b"Too many wrong PINs. Wait a minute.")
            if not ok: return self._send(401, b"wrong pin")
            from urllib.parse import urlparse, parse_qs, unquote
            q = parse_qs(urlparse(self.path).query); cat = (q.get("cat") or ["other"])[0]; name = os.path.basename(unquote((q.get("name") or [""])[0])).strip()
            name = re.sub(r"[^\w .()\-]", "_", name)[:120]; ext = os.path.splitext(name)[1].lower()
            n = int(self.headers.get("Content-Length") or 0)
            if cat not in CATS or not name or ext not in FILE_EXT: return self._send(400, b"Choose a PDF, Excel, CSV, text or picture file.")
            if n <= 0 or n > MAX_UPLOAD: return self._send(413, b"File is too big (25 MB limit).")
            data = self.rfile.read(n); folder = os.path.join(INBOX, CATS[cat], time.strftime("%Y-%m-%d") if cat == "payment" else "")
            os.makedirs(folder, exist_ok=True); stem, i, dest = os.path.splitext(name)[0], 0, os.path.join(folder, name)
            while os.path.exists(dest): i += 1; dest = os.path.join(folder, "%s (%d)%s" % (stem, i, ext))
            open(dest, "wb").write(data)
            return self._json_out({"ok": True, "f": os.path.relpath(dest, INBOX).replace(os.sep, "/")})
        if path.startswith("/api/") and path != "/api/tally":
            ok = self._pin_ok()
            if ok is None: return self._send(429, b"Too many wrong PINs. Wait a minute.")
            if not ok: return self._send(401, b"wrong pin")
            return self._api(path, "POST") is False and self._send(404, b"not found")
        if path != "/api/tally": return self._send(404, b"not found")
        ok = self._pin_ok()
        if ok is None: return self._send(429, b"Too many wrong PINs. Wait a minute.")
        if not ok: return self._send(401, b"wrong pin")
        n = int(self.headers.get("Content-Length") or 0)
        if n <= 0 or n > MAX_BODY: return self._send(413, b"bad size")
        body = self.rfile.read(n)
        txt = body.decode("utf-8", "replace")
        if FORBIDDEN.search(txt) or not ALLOWED_REQ.search(txt):
            return self._send(403, b"This phone page may only read data and create vouchers.")
        req = urllib.request.Request(TALLY, data=body, headers={"Content-Type": "text/xml; charset=utf-8"}, method="POST")
        try:
            data, code = tally_post(body)
        except urllib.error.URLError as e:
            return self._send(502, ("Cannot reach TallyPrime at %s: %s" % (TALLY, e.reason)).encode())
        except Exception as e:
            return self._send(502, ("Tally relay error: %s" % e).encode())
        self._send(code, data, "application/octet-stream")

class S(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True; allow_reuse_address = True

if __name__ == "__main__":
    threading.Thread(target=worker, daemon=True).start()
    BACKUP.start()
    if any(q["status"] == "waiting" for q in QUEUE): WAKE.set()
    srv = S((os.environ.get("AD_BIND", "0.0.0.0"), PORT), H)
    print("\nSravantix Desk Mobile is running.")
    for ip in lan_ips(): print("  Open on your phone (same Wi-Fi):  http://%s:%d" % (ip, PORT))
    print("  PIN: %s     (stored in pin.txt)" % PIN)
    print("  TallyPrime relay -> %s   (Tally must be open with its XML server on)\n  Press Ctrl+C to stop.\n" % TALLY)
    try: srv.serve_forever()
    except KeyboardInterrupt: pass
