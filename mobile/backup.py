"""Scheduled export of the books to a folder on this PC.

What it is: once a day (at a time the owner picks) the connector asks TallyPrime, through the same XML port the app already uses,
for the ledger list with balances, the groups, the stock items and the vouchers of the financial year month by month. It saves them
as one zip with a small manifest. Old zips beyond "keep" are removed, but only files this module made.

What it is not: TallyPrime's own backup. That file (made from Tally's Backup option) is the one that restores a company.
This export is a safety copy of the figures, so the books can be looked up and re-entered if the data folder is ever lost.

Gentle on Tally: one request at a time through the shared lock, a pause between months, nothing heavy (no trial balance), and a
run is skipped, not forced, when Tally does not answer.
"""
import datetime, io, json, os, re, threading, time, zipfile

RANK = {"viewer": 0, "staff": 1, "accountant": 2, "owner": 3}
PAUSE = float(os.environ.get("AD_BACKUP_PAUSE", "1.5"))


def _esc(s):
    return str(s).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")


def _col(cid, typ, fields, company, frm=None, to=None):
    return ('<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>%s</ID></HEADER><BODY><DESC><STATICVARIABLES>'
            '<SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT><SVCURRENTCOMPANY>%s</SVCURRENTCOMPANY>%s</STATICVARIABLES><TDL><TDLMESSAGE>'
            '<COLLECTION NAME="%s" ISMODIFY="No" ISINITIALIZE="No" ISOPTION="No" ISINTERNAL="No"><TYPE>%s</TYPE>%s</COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>'
            % (cid, _esc(company), ("<SVFROMDATE>%s</SVFROMDATE><SVTODATE>%s</SVTODATE>" % (frm, to)) if frm else "", cid, typ,
               "".join("<NATIVEMETHOD>%s</NATIVEMETHOD>" % f for f in fields)))


def _count(raw):
    t = raw.decode("utf-16le", "replace") if raw[:2] == b"\xff\xfe" or (len(raw) > 1 and raw[1] == 0 and raw[0] != 0) else raw.decode("utf-8", "replace")
    return len(re.findall(r"<(?:LEDGER|GROUP|STOCKITEM|VOUCHER)[ >]", t))


def fy_months(today):
    """[(first day, last day)] for each month of the financial year that contains today, up to this month."""
    y = today.year if today.month >= 4 else today.year - 1
    out, d = [], datetime.date(y, 4, 1)
    while d <= today:
        nxt = (d.replace(day=28) + datetime.timedelta(days=4)).replace(day=1)
        out.append((d, min(nxt - datetime.timedelta(days=1), today if nxt > today else nxt)))
        d = nxt
    return out


class Backup:
    def __init__(self, data_dir, tally_post, now=None):
        self.data = data_dir; self.tally_post = tally_post; self.now = now or datetime.datetime.now
        self.path = os.path.join(data_dir, "backup.json"); self.lock = threading.Lock(); self.running = False
        self.cfg = {"enabled": False, "time": "02:30", "keep": 7, "folder": "", "company": ""}
        self.state = {"last_ok": "", "last_try": "", "tries_today": 0, "last_msg": "", "last_file": ""}
        try:
            j = json.load(open(self.path, encoding="utf-8")); self.cfg.update(j.get("cfg", {})); self.state.update(j.get("state", {}))
        except Exception:
            pass

    def _save(self):
        os.makedirs(self.data, exist_ok=True)
        tmp = self.path + ".tmp"; json.dump({"cfg": self.cfg, "state": self.state}, open(tmp, "w", encoding="utf-8")); os.replace(tmp, self.path)

    def folder(self):
        return self.cfg["folder"] or os.path.join(self.data, "backups")

    @staticmethod
    def _slug(company):
        return re.sub(r"[^A-Za-z0-9]+", "-", company).strip("-")[:40] or "company"

    def files(self):
        pre = "sdbackup-%s-" % self._slug(self.cfg["company"]); out = []
        try:
            for n in os.listdir(self.folder()):
                if n.startswith(pre) and n.endswith(".zip"):
                    st = os.stat(os.path.join(self.folder(), n)); out.append({"name": n, "size": st.st_size, "ts": int(st.st_mtime)})
        except OSError:
            pass
        return sorted(out, key=lambda x: -x["ts"])

    def public(self):
        return {"cfg": dict(self.cfg), "folder": self.folder(), "state": dict(self.state), "running": self.running, "files": self.files()[:15]}

    def save_cfg(self, b):
        c = dict(self.cfg)
        if "enabled" in b: c["enabled"] = bool(b["enabled"])
        if "time" in b:
            if not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", str(b["time"])): raise ValueError("Time should look like 02:30.")
            c["time"] = str(b["time"])
        if "keep" in b:
            k = int(b["keep"])
            if not 1 <= k <= 60: raise ValueError("Keep between 1 and 60 backups.")
            c["keep"] = k
        if "company" in b: c["company"] = str(b["company"])[:200].strip()
        if "folder" in b:
            f = str(b["folder"]).strip()
            if f and (".." in f.replace("\\", "/").split("/") or len(f) > 260): raise ValueError("That folder name is not allowed.")
            if f:
                try: os.makedirs(f, exist_ok=True)
                except OSError as e: raise ValueError("Cannot use that folder: %s" % e)
            c["folder"] = f
        if c["enabled"] and not c["company"]: raise ValueError("Choose the company to back up first.")
        self.cfg = c; self._save(); return self.public()

    # ------------------------------------------------------------------ the export itself
    def run(self):
        """Returns (ok, message). Never raises."""
        if not self.lock.acquire(blocking=False): return False, "A backup is already running."
        self.running = True; t0 = time.time(); today = self.now().date(); company = self.cfg["company"]
        try:
            if not company: return self._fail("Choose the company to back up first.")
            parts, counts = [], {}
            req = [("ledgers.xml", _col("ADLedgerBal", "Ledger", ["Name", "Parent", "OpeningBalance", "ClosingBalance"], company)),
                   ("groups.xml", _col("ADGroups", "Group", ["Name", "Parent"], company)),
                   ("stock-items.xml", _col("ADStock", "StockItem", ["Name", "Parent", "BaseUnits", "ClosingBalance", "ClosingValue"], company))]
            for a, b in fy_months(today):
                req.append(("vouchers-%s.xml" % a.strftime("%Y-%m"), _col("ADVouchers", "Voucher", ["Date", "VoucherTypeName", "VoucherNumber", "Reference", "Narration", "IsCancelled", "IsOptional",
                            "AllLedgerEntries.LedgerName", "AllLedgerEntries.Amount"], company, a.strftime("%Y%m%d"), b.strftime("%Y%m%d"))))
            for i, (name, xml) in enumerate(req):
                if i: time.sleep(PAUSE)
                try: raw, st = self.tally_post(xml.encode("utf-8"), 120)
                except Exception as e: return self._fail("TallyPrime did not answer (%s). Nothing was saved. It will try again later." % str(e)[:120])
                if st != 200 or not raw: return self._fail("TallyPrime sent an empty answer for %s." % name)
                parts.append((name, raw)); counts[name] = _count(raw)
            stamp = self.now().strftime("%Y%m%d-%H%M"); fn = "sdbackup-%s-%s.zip" % (self._slug(company), stamp)
            os.makedirs(self.folder(), exist_ok=True); tmp = os.path.join(self.folder(), fn + ".part")
            manifest = {"company": company, "made": self.now().isoformat(timespec="seconds"), "financial_year_from": fy_months(today)[0][0].isoformat(), "to": today.isoformat(), "records": counts,
                        "note": "Export of ledger balances, groups, stock items and vouchers (ledger lines, amounts, narration) from TallyPrime's XML port. This is not TallyPrime's own backup file."}
            with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as z:
                for n, raw in parts: z.writestr(n, raw)
                z.writestr("manifest.json", json.dumps(manifest, indent=2))
            os.replace(tmp, os.path.join(self.folder(), fn))
            self._trim()
            self.state.update(last_ok=self.now().strftime("%Y-%m-%d"), last_file=fn, last_msg="Saved %s (%d requests, %.0f s)." % (fn, len(parts), time.time() - t0)); self._save()
            return True, self.state["last_msg"]
        except Exception as e:
            return self._fail("Backup stopped: %s" % str(e)[:160])
        finally:
            self.running = False; self.lock.release()

    def _fail(self, msg):
        self.state["last_msg"] = msg; self._save(); return False, msg

    def _trim(self):
        for f in self.files()[int(self.cfg["keep"]):]:
            try: os.remove(os.path.join(self.folder(), f["name"]))
            except OSError: pass

    # ------------------------------------------------------------------ the daily timer
    def due(self):
        c = self.cfg
        if not (c["enabled"] and c["company"]) or self.running: return False
        n = self.now(); today = n.strftime("%Y-%m-%d")
        if self.state["last_ok"] == today: return False
        if n.strftime("%H:%M") < c["time"]: return False
        lt = self.state.get("last_try") or ""
        if lt.startswith(today):
            if int(self.state.get("tries_today", 0)) >= 4: return False
            try:
                if (n - datetime.datetime.fromisoformat(lt)).total_seconds() < 3600: return False
            except ValueError:
                pass
        return True

    def tick(self):
        if not self.due(): return
        n = self.now(); today = n.strftime("%Y-%m-%d")
        self.state["tries_today"] = (int(self.state.get("tries_today", 0)) + 1) if (self.state.get("last_try") or "").startswith(today) else 1
        self.state["last_try"] = n.isoformat(timespec="seconds"); self._save()
        self.run()

    def start(self):
        def loop():
            while True:
                try: self.tick()
                except Exception: pass
                time.sleep(30)
        threading.Thread(target=loop, daemon=True).start()

    # ------------------------------------------------------------------ HTTP (owner only)
    def handle(self, h, path, method):
        from urllib.parse import urlparse, parse_qs
        qs = parse_qs(urlparse(h.path).query); role = (qs.get("_role") or ["owner"])[0]
        if RANK.get(role, 0) < 3: return h._send(403, b"Only the owner can use backups.")
        try:
            if path == "/api/backup" and method == "GET": return h._json_out(self.public())
            if path == "/api/backup/save" and method == "POST": return h._json_out(self.save_cfg(h._json_in() or {}))
            if path == "/api/backup/run" and method == "POST":
                if self.running: return h._send(409, b"A backup is already running.")
                b = h._json_in() or {}
                if b.get("company"): self.cfg["company"] = str(b["company"])[:200].strip(); self._save()
                threading.Thread(target=self.run, daemon=True).start(); time.sleep(0.2)
                return h._json_out({"started": True})
        except (ValueError, TypeError) as e:
            return h._send(400, str(e).encode("utf-8"))
        return h._send(404, b"Not found")
