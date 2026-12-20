"""WhatsApp Business (Meta Cloud API) sender for Sravantix Desk Cloud. Standard library only.

OFF until the owner puts a file called wa.json in the data folder (see WHATSAPP.md). Two modes:
  "test": nothing leaves the server, each message is written to wa-test.log (use this first)
  "live": messages go to Meta's Cloud API with the owner's own phone number id and token
The token lives only in that file on the server. It is never sent to the browser and never logged.
Only the approved template names below can be sent, so the app cannot send free text to anybody.
"""
import hashlib, hmac, json, os, re, sqlite3, threading, time, urllib.error, urllib.request

TEMPLATES = {   # name: (number of {{n}} values, text as submitted to Meta; the same text goes into the test log)
    "payment_reminder": (3, "Hello {{1}}, this is a payment reminder from {{2}}. An amount of Rs. {{3}} is pending. If you have already paid, please ignore this message. Reply STOP to stop these reminders."),
    "payment_received": (4, "Hello {{1}}, we have received your payment of Rs. {{2}} on {{3}}. Thank you. {{4}}"),
    "invoice_notice": (5, "Hello {{1}}, invoice {{2}} dated {{3}} for Rs. {{4}} has been raised by {{5}}. Please contact us if you have any questions. Reply STOP to stop these messages."),
}
STOP_WORDS = {"STOP", "UNSUBSCRIBE", "CANCEL", "OPT OUT", "OPTOUT", "NO MORE", "STOP ALL"}
DAILY_CAP = 300          # messages per day for the whole company
SAME_GAP = 20 * 3600     # the same template to the same number at most once in 20 hours

class WA:
    def __init__(self, data_dir, db, lock):
        self.dir, self.db, self.lock = data_dir, db, lock
        with lock:
            db.execute("CREATE TABLE IF NOT EXISTS wa_log(id INTEGER PRIMARY KEY, ts REAL, user TEXT, phone TEXT, template TEXT, mode TEXT, status TEXT, wamid TEXT, error TEXT)")
            db.execute("CREATE TABLE IF NOT EXISTS wa_optout(phone TEXT PRIMARY KEY, ts REAL, via TEXT)")
            db.execute("CREATE TABLE IF NOT EXISTS wa_contacts(phone TEXT PRIMARY KEY, ledger TEXT)")
        self.balance_lookup = None      # set by the server: ledger name -> closing balance (negative = debit) or None

    # ----- configuration -----
    def config(self):
        """-> (mode, cfg, problem). mode is off | test | live."""
        p = os.path.join(self.dir, "wa.json")
        if not os.path.exists(p): return "off", {}, "WhatsApp is not set up on this server."
        try: c = json.load(open(p, encoding="utf-8"))
        except Exception: return "off", {}, "wa.json is not valid JSON."
        if not isinstance(c, dict): return "off", {}, "wa.json must be a JSON object."
        mode = str(c.get("mode", "test")).lower()
        if mode == "test": return "test", c, ""
        if mode == "live":
            miss = [k for k in ("phone_number_id", "token") if not str(c.get(k, "")).strip()]
            if miss: return "off", c, "wa.json is missing: " + ", ".join(miss)
            base = str(c.get("api_base", "https://graph.facebook.com/v21.0")).rstrip("/")
            if not base.startswith("https://") and not (base.startswith("http://127.0.0.1") and c.get("allow_local_test")): return "off", c, "api_base must be https."
            return "live", c, ""
        return "off", c, 'mode in wa.json must be "test" or "live".'

    def status(self):
        mode, c, why = self.config()
        out = {"mode": mode, "problem": why, "templates": {k: v[0] for k, v in TEMPLATES.items()}}
        if mode != "off":
            out["sentToday"] = self._count_since(time.time() - 86400); out["dailyCap"] = DAILY_CAP
            out["webhook"] = bool(c.get("verify_token") and c.get("app_secret"))
        return out

    # ----- helpers -----
    @staticmethod
    def digits(v):
        d = re.sub(r"\D", "", str(v or ""))
        if len(d) == 10 and d[0] in "6789": d = "91" + d
        return d if 8 <= len(d) <= 15 else ""
    @staticmethod
    def mask(d): return (d[:3] + "*" * max(len(d) - 6, 2) + d[-3:]) if d else ""
    @staticmethod
    def clean(v): return re.sub(r"\s+", " ", str(v if v is not None else "")).strip()[:1000]
    def _count_since(self, t):
        with self.lock: return self.db.execute("SELECT COUNT(*) FROM wa_log WHERE ts>? AND status IN ('sent','test','delivered','read')", (t,)).fetchone()[0]
    def opted_out(self, d):
        with self.lock: return self.db.execute("SELECT 1 FROM wa_optout WHERE phone=?", (d,)).fetchone() is not None
    def optout(self, d, via):
        with self.lock: self.db.execute("INSERT OR REPLACE INTO wa_optout(phone,ts,via) VALUES(?,?,?)", (d, time.time(), via))
    def optin_again(self, d):
        with self.lock: self.db.execute("DELETE FROM wa_optout WHERE phone=?", (d,))
    def recent(self, n=50):
        with self.lock: rows = self.db.execute("SELECT ts,user,phone,template,mode,status,error FROM wa_log ORDER BY id DESC LIMIT ?", (n,)).fetchall()
        return [{"ts": r[0], "user": r[1], "phone": r[2], "template": r[3], "mode": r[4], "status": r[5], "error": r[6] or ""} for r in rows]
    def _log(self, user, d, tpl, mode, status, wamid="", err=""):
        with self.lock: self.db.execute("INSERT INTO wa_log(ts,user,phone,template,mode,status,wamid,error) VALUES(?,?,?,?,?,?,?,?)", (time.time(), user, self.mask(d), tpl, mode, status, wamid, err[:300]))

    # ----- sending -----
    def send(self, user, to, template, params, lang="en"):
        """-> (ok, message). Never raises for ordinary refusals."""
        mode, c, why = self.config()
        if mode == "off": return False, why
        if template not in TEMPLATES: return False, "Unknown template."
        n, text = TEMPLATES[template]
        if not isinstance(params, list) or len(params) != n: return False, "This template needs %d values." % n
        vals = [self.clean(p) for p in params]
        if any(not v for v in vals): return False, "Every value must be filled in."
        d = self.digits(to)
        if not d: return False, "That is not a valid phone number."
        if self.opted_out(d): return False, "This number asked to stop messages. It will not be sent."
        if self._count_since(time.time() - 86400) >= DAILY_CAP: return False, "Daily limit of %d messages reached." % DAILY_CAP
        with self.lock:
            dup = self.db.execute("SELECT 1 FROM wa_log WHERE ts>? AND phone=? AND template=? AND status IN ('sent','test','delivered','read')", (time.time() - SAME_GAP, self.mask(d), template)).fetchone()
        if dup: return False, "The same message was already sent to this number in the last 20 hours."
        if mode == "test":
            body = text
            for i, v in enumerate(vals, 1): body = body.replace("{{%d}}" % i, v)
            open(os.path.join(self.dir, "wa-test.log"), "a", encoding="utf-8").write("%s\t%s\t%s\t%s\n" % (time.strftime("%Y-%m-%d %H:%M:%S"), d, template, body))
            self._log(user, d, template, "test", "test"); return True, "Test mode: written to the server's test log, not sent."
        url = "%s/%s/messages" % (str(c.get("api_base", "https://graph.facebook.com/v21.0")).rstrip("/"), str(c["phone_number_id"]).strip())
        payload = {"messaging_product": "whatsapp", "to": d, "type": "template", "template": {"name": template, "language": {"code": lang if re.fullmatch(r"[a-z]{2}(_[A-Z]{2})?", str(lang)) else "en"},
                   "components": [{"type": "body", "parameters": [{"type": "text", "text": v} for v in vals]}]}}
        req = urllib.request.Request(url, data=json.dumps(payload).encode(), method="POST", headers={"Content-Type": "application/json", "Authorization": "Bearer " + str(c["token"]).strip()})
        try:
            r = json.loads(urllib.request.urlopen(req, timeout=20).read().decode() or "{}")
            wamid = ((r.get("messages") or [{}])[0]).get("id", "")
            self._log(user, d, template, "live", "sent", wamid); return True, "Sent to WhatsApp."
        except urllib.error.HTTPError as e:
            try: msg = (json.loads(e.read().decode()).get("error") or {}).get("message", "")
            except Exception: msg = ""
            self._log(user, d, template, "live", "failed", "", "HTTP %s %s" % (e.code, msg)); return False, "WhatsApp refused it: %s" % (msg or "HTTP %s" % e.code)
        except Exception as e:
            self._log(user, d, template, "live", "failed", "", type(e).__name__); return False, "Could not reach WhatsApp. Try again."

    # ----- customers who may ask for their own balance by WhatsApp (the owner maps phone -> ledger) -----
    def contacts(self):
        with self.lock: return [{"phone": r[0], "ledger": r[1]} for r in self.db.execute("SELECT phone,ledger FROM wa_contacts ORDER BY ledger").fetchall()]
    def set_contact(self, phone, ledger):
        d, l = self.digits(phone), self.clean(ledger)[:120]
        if not d or not l: return False
        with self.lock: self.db.execute("INSERT OR REPLACE INTO wa_contacts(phone,ledger) VALUES(?,?)", (d, l))
        return True
    def del_contact(self, phone):
        with self.lock: self.db.execute("DELETE FROM wa_contacts WHERE phone=?", (self.digits(phone),))

    AUTO_CAP, AUTO_GAP = 100, 60
    BAL_WORDS = {"BALANCE", "BAL", "OUTSTANDING", "DUE", "DUES", "MY BALANCE", "STATEMENT"}
    HELP_WORDS = {"HI", "HELLO", "HELP", "MENU", "START"}

    def _send_text(self, d, text, mode, c):
        """A free-form reply inside the 24 hour window that opens when a customer writes to us."""
        if mode == "test":
            open(os.path.join(self.dir, "wa-test.log"), "a", encoding="utf-8").write("%s\t%s\tauto_reply\t%s\n" % (time.strftime("%Y-%m-%d %H:%M:%S"), d, text))
            self._log("auto", d, "auto_reply", "test", "test"); return True
        url = "%s/%s/messages" % (str(c.get("api_base", "https://graph.facebook.com/v21.0")).rstrip("/"), str(c["phone_number_id"]).strip())
        payload = {"messaging_product": "whatsapp", "to": d, "type": "text", "text": {"body": text[:900]}}
        req = urllib.request.Request(url, data=json.dumps(payload).encode(), method="POST", headers={"Content-Type": "application/json", "Authorization": "Bearer " + str(c["token"]).strip()})
        try:
            r = json.loads(urllib.request.urlopen(req, timeout=20).read().decode() or "{}")
            self._log("auto", d, "auto_reply", "live", "sent", ((r.get("messages") or [{}])[0]).get("id", "")); return True
        except Exception as e:
            self._log("auto", d, "auto_reply", "live", "failed", "", type(e).__name__); return False

    def auto_reply(self, d, body):
        """Answer a mapped customer's BALANCE or HELP. Anything else, or anyone not mapped, gets no reply."""
        mode, c, _ = self.config()
        if mode == "off" or c.get("auto_reply") is not True or self.opted_out(d): return
        word = re.sub(r"[^A-Z ]", "", body.upper()).strip()
        if word not in self.BAL_WORDS and word not in self.HELP_WORDS: return
        with self.lock:
            row = self.db.execute("SELECT ledger FROM wa_contacts WHERE phone=?", (d,)).fetchone()
            recent = self.db.execute("SELECT 1 FROM wa_log WHERE ts>? AND phone=? AND template='auto_reply'", (time.time() - self.AUTO_GAP, self.mask(d))).fetchone()
            today = self.db.execute("SELECT COUNT(*) FROM wa_log WHERE ts>? AND template='auto_reply'", (time.time() - 86400,)).fetchone()[0]
        if not row or recent or today >= self.AUTO_CAP: return
        biz = self.clean(c.get("business", "")) or "us"
        if word in self.HELP_WORDS: text = "Hello. Reply BALANCE to get your balance with %s. Reply STOP to stop messages." % biz
        else:
            try: bal = self.balance_lookup(row[0]) if self.balance_lookup else None
            except Exception: bal = None
            if bal is None: text = "We could not read your balance just now. Please contact %s." % biz
            else:
                amt = "{:,.2f}".format(abs(bal))
                text = ("As per our books, you owe %s Rs. %s." % (biz, amt)) if bal < -0.005 else ("As per our books, %s owes you Rs. %s." % (biz, amt)) if bal > 0.005 else "As per our books, your balance with %s is nil." % biz
                text += " Reply STOP to stop messages."
        self._send_text(d, text, mode, c)

    # ----- webhook from Meta: delivery status and STOP replies -----
    def verify_hook(self, query):
        mode, c, _ = self.config()
        if mode == "off" or not c.get("verify_token"): return None
        if query.get("hub.mode") == "subscribe" and hmac.compare_digest(str(query.get("hub.verify_token", "")), str(c["verify_token"])): return str(query.get("hub.challenge", ""))
        return None
    def handle_hook(self, raw, signature):
        """-> True if accepted. Needs app_secret; an unsigned or wrongly signed call is refused."""
        mode, c, _ = self.config()
        if mode != "live" or not c.get("app_secret"): return False
        want = "sha256=" + hmac.new(str(c["app_secret"]).encode(), raw, hashlib.sha256).hexdigest()
        if not hmac.compare_digest(want, signature or ""): return False
        try: j = json.loads(raw.decode("utf-8"))
        except Exception: return False
        for e in j.get("entry", []):
            for ch in e.get("changes", []):
                v = ch.get("value", {})
                for m in v.get("messages", []) or []:
                    body = self.clean(((m.get("text") or {}).get("body") or m.get("button", {}).get("text", ""))).upper()
                    if body in STOP_WORDS and m.get("from"): self.optout(re.sub(r"\D", "", m["from"]), "reply")
                    elif m.get("from") and body: threading.Thread(target=self.auto_reply, args=(re.sub(r"\D", "", m["from"]), body), daemon=True).start()
                for s in v.get("statuses", []) or []:
                    st = s.get("status")
                    if st in ("delivered", "read", "failed") and s.get("id"):
                        err = ((s.get("errors") or [{}])[0]).get("title", "") if st == "failed" else ""
                        with self.lock: self.db.execute("UPDATE wa_log SET status=?, error=? WHERE wamid=?", (st, err[:300], s["id"]))
        return True
