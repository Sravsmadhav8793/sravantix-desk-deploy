"""Integrations that need the owner's own keys: AI helper, payment-reminder calls, bill capture, WhatsApp balance lookup,
plus small shared stores (production log, family investments, delivery-app reports).
Standard library only. Keys are written once and never sent back to any screen: GET /api/int only says whether a key is set.
Nothing here posts to Tally. The only Tally call is one read of one ledger's closing balance (WhatsApp lookup)."""
import base64, json, os, re, threading, time, urllib.error, urllib.parse, urllib.request

RANK = {"viewer": 0, "staff": 1, "accountant": 2, "owner": 3}
STORES = {"mfg": 1, "ev": 1, "gstn": 2, "invest": 3, "zs": 2, "mca": 2}      # store name -> lowest role rank that may read or write it
STORE_MAX = 350_000
CALL_DAILY, CALL_GAP = 30, 12 * 3600
KEYS = {"ai": ("provider", "model", "base", "key"), "call": ("sid", "token", "from", "lang"), "company": ("name",)}
SECRET = {"ai": "key", "call": "token"}


def _now(): return time.time()


class Integ:
    def __init__(self, data_dir, tally_post, http=None):
        self.dir, self.tally_post, self.lock = data_dir, tally_post, threading.Lock()
        self.http = http or self._http
        self.cfg = self._load("integ.json", {})
        self.stores = {k: self._load("store_%s.json" % k, {"rev": 0, "doc": {}}) for k in STORES}
        self.calls = self._load("calls.json", [])
        self.last_reply = {}

    # ---------------- files ----------------
    def _load(self, name, default):
        try: return json.load(open(os.path.join(self.dir, name), encoding="utf-8"))
        except Exception: return default

    def _save(self, name, obj):
        p = os.path.join(self.dir, name); tmp = p + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f: json.dump(obj, f, ensure_ascii=False)
        try: os.chmod(tmp, 0o600)
        except OSError: pass
        os.replace(tmp, p)

    @staticmethod
    def _http(url, data=None, headers=None, method=None, timeout=60):
        req = urllib.request.Request(url, data=data, headers=headers or {}, method=method)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r: return r.status, r.read()
        except urllib.error.HTTPError as e: return e.code, e.read()

    # ---------------- settings ----------------
    def public(self):
        c, out = self.cfg, {}
        for k in ("ai", "call"):
            d = c.get(k) or {}
            out[k] = {f: d.get(f, "") for f in KEYS[k] if f != SECRET[k]}
            out[k]["set"] = bool(d.get(SECRET[k]))
            if k == "call": out[k]["set"] = bool(d.get("sid") and d.get("token") and d.get("from"))
        out["company"] = {"name": (c.get("company") or {}).get("name", "")}
        return out

    def save_cfg(self, b):
        with self.lock:
            for k, fields in KEYS.items():
                if k not in b: continue
                if b[k] is None: self.cfg.pop(k, None); continue
                if not isinstance(b[k], dict): continue
                d = self.cfg.setdefault(k, {})
                for f in fields:
                    v = b[k].get(f)
                    if v is None: continue
                    v = str(v).strip()[:300]
                    if f == SECRET.get(k) and v == "": continue      # an empty box keeps the old key
                    if f == "base" and v and not re.match(r"(https://|http://(127\.0\.0\.1|localhost)[:/])", v): continue
                    d[f] = v
            self._save("integ.json", self.cfg)
        return self.public()

    # ---------------- AI ----------------
    def _ai(self):
        a = self.cfg.get("ai") or {}
        if not a.get("key"): return None
        return a

    def ai_call(self, system, messages, image=None, max_tokens=900):
        a = self._ai()
        if not a: raise ValueError("AI is not connected. Add your key in Settings first.")
        prov = (a.get("provider") or "anthropic").lower()
        if prov == "anthropic":
            url = (a.get("base") or "https://api.anthropic.com").rstrip("/") + "/v1/messages"
            msgs = [dict(m) for m in messages]
            if image and msgs:
                msgs[-1] = {"role": "user", "content": [{"type": "image", "source": {"type": "base64", "media_type": image["mime"], "data": image["b64"]}}, {"type": "text", "text": msgs[-1]["content"]}]}
            body = {"model": a.get("model") or "claude-sonnet-5-5", "max_tokens": max_tokens, "system": system, "messages": msgs}
            hd = {"x-api-key": a["key"], "anthropic-version": "2023-06-01", "content-type": "application/json"}
        else:
            url = (a.get("base") or "https://api.openai.com/v1").rstrip("/") + "/chat/completions"
            msgs = [{"role": "system", "content": system}] + [dict(m) for m in messages]
            if image and len(msgs) > 1:
                msgs[-1] = {"role": "user", "content": [{"type": "text", "text": msgs[-1]["content"]}, {"type": "image_url", "image_url": {"url": "data:%s;base64,%s" % (image["mime"], image["b64"])}}]}
            body = {"model": a.get("model") or "gpt-4o-mini", "max_tokens": max_tokens, "messages": msgs}
            hd = {"Authorization": "Bearer " + a["key"], "content-type": "application/json"}
        st, raw = self.http(url, json.dumps(body).encode(), hd, "POST", 90)
        try: j = json.loads(raw.decode("utf-8", "replace"))
        except Exception: j = {}
        if st >= 400:
            msg = ((j.get("error") or {}).get("message") if isinstance(j.get("error"), dict) else j.get("error")) or "HTTP %d" % st
            raise ValueError("The AI service refused: %s" % str(msg)[:200])
        if prov == "anthropic": txt = "".join(c.get("text", "") for c in j.get("content", []) if c.get("type") == "text")
        else: txt = (((j.get("choices") or [{}])[0]).get("message") or {}).get("content", "")
        return (txt or "").strip()

    def chat(self, messages, context):
        ms = []
        for m in (messages or [])[-8:]:
            if isinstance(m, dict) and m.get("role") in ("user", "assistant") and str(m.get("content", "")).strip(): ms.append({"role": m["role"], "content": str(m["content"])[:2000]})
        if not ms or ms[-1]["role"] != "user": raise ValueError("Ask a question first.")
        sysm = ("You are an accounting helper for a small Indian business that keeps its books in TallyPrime. Answer only from the CONTEXT below, "
                "which is a summary of the books. If the context does not contain the answer, say what is missing. Never invent a figure, name or date. "
                "Amounts are in rupees. Debit balances of a customer mean they owe the business. You cannot post, change or delete entries; if asked, "
                "say the person must do it in the app. Be short and clear.\n\nCONTEXT\n" + str(context or "")[:14000])
        return self.ai_call(sysm, ms)

    EXTRACT = ("Read this photo of a bill, invoice, receipt or payment slip from India. Reply with ONE JSON object only, no other text, with keys: "
               "kind (purchase, expense, payment, sale or unknown), party (the seller or payee name), gstin (party GSTIN or empty), number (bill number), "
               "date (YYYY-MM-DD or empty), taxable (number), cgst (number), sgst (number), igst (number), total (number), narration (short text), "
               "items (list of {desc, hsn, qty, rate, amount}). Use 0 or empty when a value is not printed. Do not guess.")

    def extract(self, b64, mime):
        if mime not in ("image/jpeg", "image/png", "image/webp"): raise ValueError("Send a JPEG, PNG or WebP picture.")
        try: raw = base64.b64decode(b64, validate=True)
        except Exception: raise ValueError("The picture could not be read.")
        if len(raw) > 4_000_000: raise ValueError("The picture is too large.")
        txt = self.ai_call("You extract fields from bills. You never invent values.", [{"role": "user", "content": self.EXTRACT}], {"mime": mime, "b64": b64}, 1200)
        m = re.search(r"\{.*\}", txt, re.S)
        if not m: raise ValueError("The AI did not return readable fields. Fill the form by hand.")
        try: j = json.loads(m.group(0))
        except Exception: raise ValueError("The AI did not return readable fields. Fill the form by hand.")
        def num(v):
            try: return round(float(str(v).replace(",", "")), 2)
            except Exception: return 0.0
        out = {"kind": j.get("kind") if j.get("kind") in ("purchase", "expense", "payment", "sale") else "unknown", "party": str(j.get("party", ""))[:120], "gstin": re.sub(r"\s", "", str(j.get("gstin", "")).upper())[:15],
               "number": str(j.get("number", ""))[:40], "date": str(j.get("date", ""))[:10] if re.fullmatch(r"\d{4}-\d\d-\d\d", str(j.get("date", ""))) else "",
               "taxable": num(j.get("taxable")), "cgst": num(j.get("cgst")), "sgst": num(j.get("sgst")), "igst": num(j.get("igst")), "total": num(j.get("total")), "narration": str(j.get("narration", ""))[:160], "items": []}
        for it in (j.get("items") or [])[:30]:
            if isinstance(it, dict): out["items"].append({"desc": str(it.get("desc", ""))[:120], "hsn": str(it.get("hsn", ""))[:10], "qty": num(it.get("qty")), "rate": num(it.get("rate")), "amount": num(it.get("amount"))})
        out["check"] = abs(out["taxable"] + out["cgst"] + out["sgst"] + out["igst"] - out["total"]) < 1.5 if out["total"] else False
        return out

    # ---------------- payment reminder calls ----------------
    @staticmethod
    def digits(v):
        d = re.sub(r"\D", "", str(v or ""))
        return ("91" + d) if len(d) == 10 else d.lstrip("0") if len(d) > 10 else ""

    def call_ready(self):
        c = self.cfg.get("call") or {}
        return bool(c.get("sid") and c.get("token") and c.get("from"))

    def call_remind(self, who, b):
        if not self.call_ready(): raise ValueError("Calls are not connected. Add your calling account in Settings first.")
        if b.get("consent") is not True: raise ValueError("Tick that this customer may be called.")
        to = self.digits(b.get("to"))
        if len(to) < 11: raise ValueError("The phone number is not valid.")
        amt = round(float(b.get("amount") or 0), 2)
        if amt <= 0: raise ValueError("Nothing is pending for this customer.")
        c = self.cfg["call"]; biz = (self.cfg.get("company") or {}).get("name") or str(b.get("business", ""))[:60] or "your supplier"
        name = re.sub(r"[^\w .&-]", "", str(b.get("name", "")))[:50] or "customer"
        with self.lock:
            day = [x for x in self.calls if x["ts"] > _now() - 86400]
            if len(day) >= CALL_DAILY: raise ValueError("Daily call limit reached (%d)." % CALL_DAILY)
            if any(x["to"] == to and x["ts"] > _now() - CALL_GAP for x in self.calls): raise ValueError("This number was called in the last 12 hours.")
        say = ("Hello %s. This is a payment reminder from %s. An amount of %s rupees is pending. Please arrange the payment at the earliest. If you have already paid, please ignore this call. Thank you." % (name, biz, ("%d" % amt) if amt == int(amt) else "%.2f" % amt))
        lang = c.get("lang") or "en-IN"
        twiml = '<Response><Say language="%s">%s</Say></Response>' % (lang, say.replace("&", "and").replace("<", " ").replace(">", " "))
        url = "https://api.twilio.com/2010-04-01/Accounts/%s/Calls.json" % urllib.parse.quote(c["sid"])
        data = urllib.parse.urlencode({"To": "+" + to, "From": c["from"], "Twiml": twiml}).encode()
        auth = base64.b64encode(("%s:%s" % (c["sid"], c["token"])).encode()).decode()
        st, raw = self.http(url, data, {"Authorization": "Basic " + auth, "Content-Type": "application/x-www-form-urlencoded"}, "POST", 30)
        try: j = json.loads(raw.decode("utf-8", "replace"))
        except Exception: j = {}
        ok = st < 300 and j.get("sid")
        rec = {"ts": _now(), "to": to, "name": name, "amount": amt, "by": who, "sid": j.get("sid", ""), "status": j.get("status", "") if ok else "failed", "error": "" if ok else str(j.get("message", "HTTP %d" % st))[:200]}
        with self.lock:
            self.calls.append(rec); self.calls = self.calls[-400:]; self._save("calls.json", self.calls)
        if not ok: raise ValueError("The call was not placed: " + rec["error"])
        return {"ok": True, "sid": rec["sid"], "status": rec["status"]}

    def call_list(self):
        return [{k: v for k, v in x.items() if k != "to"} | {"to": x["to"][:3] + "*****" + x["to"][-3:]} for x in self.calls[-30:]][::-1]

    def call_status(self, sid):
        c = self.cfg.get("call") or {}
        if not self.call_ready() or not re.fullmatch(r"CA[0-9a-f]{32}", sid or ""): raise ValueError("Unknown call.")
        auth = base64.b64encode(("%s:%s" % (c["sid"], c["token"])).encode()).decode()
        st, raw = self.http("https://api.twilio.com/2010-04-01/Accounts/%s/Calls/%s.json" % (urllib.parse.quote(c["sid"]), sid), None, {"Authorization": "Basic " + auth}, "GET", 20)
        j = json.loads(raw.decode("utf-8", "replace") or "{}")
        s = j.get("status", "unknown")
        with self.lock:
            for x in self.calls:
                if x["sid"] == sid: x["status"] = s; x["duration"] = j.get("duration")
            self._save("calls.json", self.calls)
        return {"status": s, "duration": j.get("duration")}

    # ---------------- WhatsApp balance lookup (called by the cloud when a mapped customer asks) ----------------
    def ledger_closing(self, name):
        esc = lambda s: str(s).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")
        xml = ('<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>SDWABal</ID></HEADER><BODY><DESC>'
               '<STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES><TDL><TDLMESSAGE>'
               '<COLLECTION NAME="SDWABal" ISMODIFY="No"><TYPE>Ledger</TYPE><FILTER>SDWAF</FILTER><FETCH>Name,ClosingBalance</FETCH></COLLECTION>'
               '<SYSTEM TYPE="Formulae" NAME="SDWAF">$Name = "%s"</SYSTEM></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>' % esc(name))
        raw, _ = self.tally_post(xml.encode("utf-8"), 40)
        t = raw.decode("utf-16le", "replace") if raw[:2] == b"\xff\xfe" or (len(raw) > 1 and raw[1] == 0 and raw[0] != 0) else raw.decode("utf-8", "replace")
        m = re.search(r"<CLOSINGBALANCE[^>]*>\s*([-\d.,]+)", t)
        if not m: return None
        return float(m.group(1).replace(",", ""))

    # ---------------- shared stores ----------------
    def store_get(self, name): return self.stores[name]

    def store_put(self, name, b):
        d = b.get("doc")
        if not isinstance(d, dict): raise ValueError("Bad data.")
        if len(json.dumps(d)) > STORE_MAX: raise ValueError("Too much data in one store.")
        with self.lock:
            cur = self.stores[name]
            if int(b.get("rev", -1)) != cur["rev"]: return None
            self.stores[name] = {"rev": cur["rev"] + 1, "doc": d}; self._save("store_%s.json" % name, self.stores[name])
            return self.stores[name]["rev"]

    # ---------------- NAV for mutual funds (public AMFI mirror, no key) ----------------
    def nav(self, code):
        if not re.fullmatch(r"\d{4,8}", code or ""): raise ValueError("The scheme code is the 5 or 6 digit AMFI code.")
        st, raw = self.http("https://api.mfapi.in/mf/%s/latest" % code, None, {"User-Agent": "SravantixDesk"}, "GET", 20)
        j = json.loads(raw.decode("utf-8", "replace") or "{}")
        d = (j.get("data") or [{}])[0]
        try: nav = float(d.get("nav"))
        except Exception: raise ValueError("No NAV found for that code.")
        return {"nav": nav, "date": d.get("date", ""), "name": (j.get("meta") or {}).get("scheme_name", "")}

    # ---------------- HTTP routing ----------------
    def handle(self, h, path, method):
        from urllib.parse import urlparse, parse_qs
        qs = parse_qs(urlparse(h.path).query)
        who = (qs.get("_who") or ["Owner"])[0][:60] or "Owner"; role = (qs.get("_role") or ["owner"])[0]
        rank = RANK.get(role, 0)
        def need(r):
            if rank < r: h._send(403, b"Not allowed for your role."); return True
            return False
        out = h._json_out
        try:
            if path == "/api/int" and method == "GET":
                if need(2): return
                return out(dict(self.public(), calls=self.call_list() if rank >= 2 else []))
            if path == "/api/int/save" and method == "POST":
                if need(3): return
                b = h._json_in() or {}
                return out(self.save_cfg(b))
            if path == "/api/ai/chat" and method == "POST":
                if need(2): return
                b = h._json_in(100_000) or {}
                return out({"text": self.chat(b.get("messages"), b.get("context"))})
            if path == "/api/ai/extract" and method == "POST":
                if need(1): return
                b = h._json_in(1_500_000) or {}
                return out(self.extract(str(b.get("b64", "")), str(b.get("mime", ""))))
            if path == "/api/call/remind" and method == "POST":
                if need(2): return
                return out(self.call_remind(who, h._json_in() or {}))
            if path == "/api/call/status" and method == "GET":
                if need(2): return
                return out(self.call_status((qs.get("sid") or [""])[0]))
            if path == "/api/wa/balance" and method == "GET":
                if need(2): return
                nm = (qs.get("name") or [""])[0]
                if not nm: return h._send(400, b"name needed")
                return out({"closing": self.ledger_closing(nm)})
            if path == "/api/invest/nav" and method == "GET":
                if need(3): return
                return out(self.nav((qs.get("code") or [""])[0]))
            m = re.fullmatch(r"/api/store/(\w+)(/save)?", path)
            if m and m.group(1) in STORES:
                if need(STORES[m.group(1)]): return
                if method == "GET" and not m.group(2): return out(self.store_get(m.group(1)))
                if method == "POST" and m.group(2):
                    r = self.store_put(m.group(1), h._json_in(STORE_MAX + 5000) or {})
                    if r is None: return h._send(409, b"Someone else saved this a moment ago. Reload and try again.")
                    return out({"ok": True, "rev": r})
        except ValueError as e:
            return h._send(400, str(e).encode("utf-8"))
        except urllib.error.URLError as e:
            return h._send(502, ("Could not reach the service: %s" % getattr(e, "reason", e)).encode("utf-8"))
        except Exception as e:
            return h._send(500, ("Something went wrong: %s" % e).encode("utf-8"))
        return False
