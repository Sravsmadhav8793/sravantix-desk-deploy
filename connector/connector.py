#!/usr/bin/env python3
"""Sravantix Connector: a small Windows program for the PC that has TallyPrime.

It shows whether TallyPrime is reachable, which companies are open, and whether this PC is linked to
your Sravantix Desk server. Behind the window it runs the local Tally helper (127.0.0.1 only, never on
the network) and connects OUT to the server, so no port on this PC is opened to the internet.
Works with TallyPrime. Not made or endorsed by Tally Solutions.
"""
import html, json, os, queue, random, re, sys, threading, time, urllib.error, urllib.request
import tkinter as tk
from tkinter import messagebox

VERSION = "0.3"
HOME = os.environ.get("AD_CONNECTOR_HOME") or os.path.join(os.environ.get("APPDATA") or os.path.expanduser("~"), "SravantixDesk")
CONF = os.path.join(HOME, "connector.json")
os.makedirs(HOME, exist_ok=True)

# ---------- colours and fonts ----------
BG, CARD, LINE, TXT, DIM = "#ffffff", "#ffffff", "#e5e7eb", "#111827", "#6b7280"
BLUE, BLUE_D, GREEN, GREEN_BG, RED, SEL = "#2549c9", "#1c3aa3", "#15803d", "#dcfce7", "#b91c1c", "#f3f4f6"
F = "Segoe UI"

# ---------- settings ----------
def load():
    try: return json.load(open(CONF, encoding="utf-8"))
    except (OSError, ValueError): return {}

def save(c):
    tmp = CONF + ".tmp"; json.dump(c, open(tmp, "w", encoding="utf-8"), indent=1); os.replace(tmp, CONF)

C = load()
C.setdefault("tally_host", "http://localhost"); C.setdefault("tally_port", 9000)
if not C.get("pin"): C["pin"] = "%016x" % random.SystemRandom().getrandbits(64)
save(C)

STATE = {"tally": None, "tally_msg": "", "companies": [], "link": None, "link_seen": 0, "err": "", "last_req": 0, "handled": 0, "stop": False}
UIQ = queue.Queue()
A = L = None
AGENT_STARTED = False

def tally_url(): return "%s:%s" % (C["tally_host"].rstrip("/"), C["tally_port"])

# ---------- talking to TallyPrime ----------
COMP_REQ = ('<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>ADCompanies</ID></HEADER><BODY><DESC>'
            '<STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES><TDL><TDLMESSAGE>'
            '<COLLECTION NAME="ADCompanies" ISMODIFY="No" ISINITIALIZE="No" ISOPTION="No" ISINTERNAL="No"><TYPE>Company</TYPE>'
            '<NATIVEMETHOD>Name</NATIVEMETHOD><NATIVEMETHOD>GUID</NATIVEMETHOD></COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>').encode()

def ask_tally(url=None):
    """Returns (reachable, [company names], message)."""
    url = url or tally_url()
    try:
        req = urllib.request.Request(url, data=COMP_REQ, headers={"Content-Type": "text/xml; charset=utf-8"}, method="POST")
        text = urllib.request.urlopen(req, timeout=6).read().decode("utf-8", "replace")
    except Exception as e:
        return False, [], "Cannot reach TallyPrime at %s (%s)" % (url, getattr(e, "reason", e))
    names = []
    for n in re.findall(r'<COMPANY NAME="([^"]*)"', text):
        n = html.unescape(n)
        if n and n not in names: names.append(n)
    return True, names, "Reachable at %s" % url

# ---------- start the local helper and the cloud link ----------
def start_local():
    global L, A
    os.environ.update(AD_PIN=C["pin"], AD_BIND="127.0.0.1", AD_LOCAL="http://127.0.0.1:8765", AD_DATA=os.path.join(HOME, "data"), TALLY_URL=tally_url())
    if C.get("inbox"): os.environ["AD_INBOX"] = C["inbox"]
    elif "AD_INBOX" not in os.environ and os.path.isdir("D:\\Downloads"): os.environ["AD_INBOX"] = "D:\\Downloads\\AccountingDesk-Inbox"
    import ad_local_server as L_, ad_agent as A_
    L, A = L_, A_
    threading.Thread(target=L.worker, daemon=True).start()
    if any(q["status"] == "waiting" for q in L.QUEUE): L.WAKE.set()
    srv = L.S(("127.0.0.1", L.PORT), L.H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    orig_cloud, orig_run = A.cloud, A.run
    def cloud(path, data=None, timeout=40):
        if STATE["stop"]: raise OSError("signed out")
        if path.startswith("/agent/poll"): STATE["link"] = None; STATE["poll_start"] = time.time()
        try: r = orig_cloud(path, data, timeout)
        except urllib.error.HTTPError as e:
            STATE["link"] = False; STATE["err"] = "The server refused this PC's key. Sign in again." if e.code == 401 else "Server error %s" % e.code; raise
        except Exception:
            STATE["link"] = False; STATE["err"] = "Cannot reach the server. Check the internet."; raise
        STATE["link"] = True; STATE["link_seen"] = time.time(); STATE["err"] = ""; return r
    def run(job):
        orig_run(job); STATE["last_req"] = time.time(); STATE["handled"] += 1
    A.cloud, A.run = cloud, run

def start_link():
    """Connect to the server with the saved key (once; signing in again just swaps the key)."""
    global AGENT_STARTED
    A.CLOUD, A.KEY, A.PIN, A.LOCAL = C["url"].rstrip("/"), C["key"], C["pin"], "http://127.0.0.1:%s" % L.PORT
    STATE["stop"] = False
    if not AGENT_STARTED:
        AGENT_STARTED = True; threading.Thread(target=A.main, daemon=True).start()

def enroll(url, user, pw):
    req = urllib.request.Request(url + "/agent/enroll", data=json.dumps({"user": user, "password": pw}).encode(), headers={"Content-Type": "application/json"}, method="POST")
    return json.loads(urllib.request.urlopen(req, timeout=30).read().decode())["key"]

def watcher():
    while True:
        ok, names, msg = ask_tally()
        STATE.update(tally=ok, companies=names, tally_msg=msg)
        try:
            if not C.get("url"): raise OSError("not signed in")
            urllib.request.urlopen(C["url"].rstrip("/") + "/api/mode", timeout=5).read(); STATE["srv"] = True
        except Exception: STATE["srv"] = False
        time.sleep(5)

def ago(t):
    if not t: return "never"
    s = int(time.time() - t)
    return "just now" if s < 5 else "%d sec ago" % s if s < 90 else "%d min ago" % (s // 60) if s < 5400 else "%d hours ago" % (s // 3600)

# ---------- the window ----------
class PEntry(tk.Frame):
    """A bordered entry with grey placeholder text and, for passwords, a Show/Hide switch."""
    def __init__(self, parent, placeholder, secret=False, value=""):
        super().__init__(parent, bg=CARD, highlightbackground=LINE, highlightthickness=1)
        self.ph, self.secret, self.vis, self.ph_on = placeholder, secret, False, False
        self.e = tk.Entry(self, font=(F, 12), relief="flat", bg=CARD, fg=TXT, insertbackground=TXT, highlightthickness=0); self.e.pack(side="left", fill="x", expand=True, ipady=9, padx=(8, 0))
        if secret:
            self.t = tk.Label(self, text="Show", bg=CARD, fg=DIM, font=(F, 9), cursor="hand2", padx=12); self.t.pack(side="right"); self.t.bind("<Button-1>", self.toggle)
        self.e.bind("<FocusIn>", self.fin); self.e.bind("<FocusOut>", self.fout)
        if value: self.e.insert(0, value); self.e.configure(show=self.mask())
        else: self.fout()
    def mask(self): return "" if (not self.secret or self.vis) else "•"
    def fin(self, _=None):
        if self.ph_on: self.e.delete(0, "end"); self.ph_on = False; self.e.configure(fg=TXT, show=self.mask())
    def fout(self, _=None):
        if not self.e.get() and not self.ph_on: self.e.configure(show=""); self.e.insert(0, self.ph); self.e.configure(fg=DIM); self.ph_on = True
    def get(self): return "" if self.ph_on else self.e.get()
    def toggle(self, _=None):
        self.vis = not self.vis; self.t.configure(text="Hide" if self.vis else "Show")
        if not self.ph_on: self.e.configure(show=self.mask())


class App(tk.Tk):
    def __init__(self):
        super().__init__()
        self.title("Sravantix Connector"); self.geometry("1100x700"); self.minsize(900, 600); self.configure(bg=BG)
        self.page = None; self.sig = None
        side = self.side = tk.Frame(self, bg=BG, width=260, highlightbackground=LINE, highlightthickness=1); side.pack(side="left", fill="y"); side.pack_propagate(False)
        logo = tk.Frame(side, bg=BG); logo.pack(pady=(22, 0))
        cv = tk.Canvas(logo, width=40, height=40, bg=BG, highlightthickness=0); cv.pack(side="left")
        cv.create_rectangle(2, 2, 38, 38, fill=BLUE, outline=""); cv.create_text(20, 20, text="S", fill="white", font=(F, 20, "bold"))
        tk.Label(logo, text="Sravantix Desk", bg=BG, fg=TXT, font=(F, 15, "bold")).pack(side="left", padx=8)
        tk.Label(side, text="PC Connector v%s" % VERSION, bg=BG, fg=DIM, font=(F, 9)).pack(pady=(4, 18))
        self.nav = {}
        for key, label in (("status", "Connection Status"), ("tally", "Tally Configuration")):
            b = tk.Label(side, text="   " + label, bg=BG, fg=TXT, font=(F, 11), anchor="w", padx=10, pady=10, cursor="hand2")
            b.pack(fill="x", padx=8, pady=2); b.bind("<Button-1>", lambda e, k=key: self.show(k)); self.nav[key] = b
        bottom = tk.Frame(side, bg=BG); bottom.pack(side="bottom", fill="x", pady=12)
        self.who = tk.Label(bottom, text="", bg=BG, fg=TXT, font=(F, 10, "bold"), anchor="w"); self.who.pack(fill="x", padx=14, pady=(0, 8))
        self.out = tk.Label(bottom, text="   Log out", bg=BG, fg=TXT, font=(F, 11), anchor="w", padx=10, pady=8, cursor="hand2"); self.out.pack(fill="x", padx=8)
        self.out.bind("<Button-1>", lambda e: self.logout())
        self.main = tk.Frame(self, bg=BG); self.main.pack(side="left", fill="both", expand=True)
        self.show("status" if C.get("key") else "signin")
        self.after(1000, self.tick)

    # ----- helpers -----
    def clear(self):
        for w in self.main.winfo_children(): w.destroy()
    def card(self, parent, **kw):
        return tk.Frame(parent, bg=CARD, highlightbackground=LINE, highlightthickness=1, **kw)
    def button(self, parent, text, cmd, primary=False):
        b = tk.Label(parent, text=text, bg=BLUE if primary else CARD, fg="white" if primary else TXT, font=(F, 10), padx=16, pady=8, cursor="hand2", highlightbackground=BLUE if primary else LINE, highlightthickness=1)
        b.bind("<Button-1>", lambda e: cmd()); return b
    def entry(self, parent, value="", show=None):
        e = tk.Entry(parent, font=(F, 12), relief="flat", highlightbackground=LINE, highlightcolor=BLUE, highlightthickness=1, show=show); e.insert(0, value); return e

    def show(self, page):
        if page != "signin" and not C.get("key"): page = "signin"
        self.page = page; self.sig = None; self.clear(); self.pair_id = None
        if page == "signin": self.side.pack_forget()
        elif not self.side.winfo_manager(): self.side.pack(side="left", fill="y", before=self.main)
        for k, b in self.nav.items(): b.configure(bg=SEL if k == page else BG)
        self.who.configure(text=C.get("user", "") if C.get("key") else "Not signed in")
        self.out.pack(fill="x", padx=8) if C.get("key") else self.out.pack_forget()
        {"status": self.build_status, "tally": self.build_tally, "signin": self.build_signin}[page]()
        self.tick(now=True)

    # ----- sign-in -----
    def build_signin(self):
        wrap = tk.Frame(self.main, bg="#f6f7fb"); wrap.pack(fill="both", expand=True)
        self.sc = tk.Frame(wrap, bg=CARD, highlightbackground=LINE, highlightthickness=1); self.sc.place(relx=0.5, rely=0.5, anchor="center", width=520)
        self.server = C.get("url") or "https://desk.sravantix.com"; self.signin_form()

    def sc_clear(self):
        for w in self.sc.winfo_children(): w.destroy()

    def brand(self, parent):
        logo = tk.Frame(parent, bg=CARD); logo.pack(pady=(34, 8))
        cv = tk.Canvas(logo, width=36, height=36, bg=CARD, highlightthickness=0); cv.pack(side="left")
        cv.create_rectangle(2, 2, 34, 34, fill=BLUE, outline=""); cv.create_text(18, 18, text="S", fill="white", font=(F, 18, "bold"))
        tk.Label(logo, text="Sravantix Desk", bg=CARD, fg=TXT, font=(F, 14, "bold")).pack(side="left", padx=8)

    def signin_form(self):
        self.sc_clear(); self.pair_id = None; box = tk.Frame(self.sc, bg=CARD); box.pack(fill="x", padx=44, pady=(0, 30))
        self.brand(box)
        tk.Label(box, text="Log In", bg=CARD, fg=TXT, font=(F, 24)).pack(pady=(6, 2))
        tk.Label(box, text="Log in to connect TallyPrime to your Sravantix Desk", bg=CARD, fg=TXT, font=(F, 10)).pack(pady=(0, 18))
        self.f_user = PEntry(box, "User name or e-mail", value=C.get("user") or ""); self.f_user.pack(fill="x", pady=(0, 10))
        self.f_pw = PEntry(box, "Password", secret=True); self.f_pw.pack(fill="x", pady=(0, 12))
        self.f_pw.e.bind("<Return>", lambda e: self.do_signin()); self.f_user.e.bind("<Return>", lambda e: self.f_pw.e.focus_set())
        self.msg = tk.Label(box, text="", bg=CARD, fg=RED, font=(F, 10), wraplength=420, justify="left", anchor="w"); self.msg.pack(fill="x")
        login = tk.Label(box, text="Login", bg=BLUE, fg="white", font=(F, 12), pady=11, cursor="hand2"); login.pack(fill="x", pady=(2, 0)); login.bind("<Button-1>", lambda e: self.do_signin())
        orr = tk.Frame(box, bg=CARD); orr.pack(fill="x", pady=16)
        tk.Frame(orr, bg=LINE, height=1).pack(side="left", fill="x", expand=True, pady=8); tk.Label(orr, text="  OR  ", bg=CARD, fg=TXT, font=(F, 9)).pack(side="left"); tk.Frame(orr, bg=LINE, height=1).pack(side="left", fill="x", expand=True, pady=8)
        g = tk.Label(box, text="Continue with Google", bg=CARD, fg=TXT, font=(F, 12), pady=10, cursor="hand2", highlightbackground="#d1d5db", highlightthickness=1); g.pack(fill="x"); g.bind("<Button-1>", lambda e: self.start_pair())
        tk.Label(box, text="Opens your browser. Sign in there (Google works), then type the short code shown here.", bg=CARD, fg=DIM, font=(F, 9), wraplength=420, justify="center").pack(pady=(6, 0))
        self.srv_lbl = tk.Label(box, text="Server: %s   (change)" % self.server, bg=CARD, fg=DIM, font=(F, 9), cursor="hand2"); self.srv_lbl.pack(pady=(16, 0)); self.srv_lbl.bind("<Button-1>", lambda e: self.change_server())
        (self.f_pw.e.focus_set() if self.f_user.get() else self.sc.focus_set())

    def change_server(self):
        from tkinter import simpledialog
        v = simpledialog.askstring("Server address", "Your Sravantix Desk website address:", initialvalue=self.server, parent=self)
        if v:
            v = v.strip().rstrip("/"); self.server = v if v.startswith("http") else "https://" + v; self.srv_lbl.configure(text="Server: %s   (change)" % self.server)

    def do_signin(self):
        url = self.server.rstrip("/")
        user, pw = self.f_user.get().strip(), self.f_pw.get()
        if not user or not pw: self.msg.configure(text="Enter your user name (or e-mail) and password.", fg=RED); return
        self.msg.configure(text="Signing in…", fg=DIM)
        def work():
            try: key = enroll(url, user, pw); UIQ.put(lambda: self.signed_in(url, user, key))
            except urllib.error.HTTPError as e: t = "Not accepted: " + e.read().decode(errors="replace")[:160]; UIQ.put(lambda: self.msg.configure(text=t, fg=RED))
            except Exception as e: t = "Could not reach %s (%s). Check the address and the internet." % (url, e); UIQ.put(lambda: self.msg.configure(text=t, fg=RED))
        threading.Thread(target=work, daemon=True).start()

    # ----- "Continue with Google": the website signs the owner in, the owner types the code shown here -----
    def start_pair(self):
        url = self.server.rstrip("/"); me = self.pair_id = object(); self.msg.configure(text="Starting…", fg=DIM)
        def api(path, body):
            return json.loads(urllib.request.urlopen(urllib.request.Request(url + path, data=json.dumps(body).encode(), headers={"Content-Type": "application/json"}, method="POST"), timeout=20).read().decode())
        def work():
            try: j = api("/agent/pair/start", {})
            except urllib.error.HTTPError as e: t = e.read().decode(errors="replace")[:160]; UIQ.put(lambda: self.msg.configure(text=t, fg=RED)); return
            except Exception as e: t = "Could not reach %s (%s)." % (url, e); UIQ.put(lambda: self.msg.configure(text=t, fg=RED)); return
            UIQ.put(lambda: self.show_pair(url, j["code"]))
            end = time.time() + j["expires"]
            while time.time() < end and self.pair_id is me:
                time.sleep(2)
                try: r = api("/agent/pair/poll", {"secret": j["secret"]})
                except urllib.error.HTTPError as e:
                    if e.code == 410: break
                    continue
                except Exception: continue
                if r.get("key"): UIQ.put(lambda: self.signed_in(url, r.get("user") or "owner", r["key"])); return
            if self.pair_id is me: UIQ.put(lambda: self.pair_expired())
        threading.Thread(target=work, daemon=True).start()

    def show_pair(self, url, code):
        self.sc_clear(); box = tk.Frame(self.sc, bg=CARD); box.pack(fill="x", padx=44, pady=(0, 30)); self.brand(box)
        tk.Label(box, text="Approve this PC", bg=CARD, fg=TXT, font=(F, 22)).pack(pady=(6, 6))
        tk.Label(box, text="Your browser has opened. Sign in on the website, open the Connect tab, and type this code:", bg=CARD, fg=TXT, font=(F, 10), wraplength=420, justify="center").pack()
        tk.Label(box, text=code, bg="#f3f4f6", fg=TXT, font=("Consolas", 30, "bold"), pady=14).pack(fill="x", pady=16)
        tk.Label(box, text="Waiting for approval…  This code works for 10 minutes.", bg=CARD, fg=DIM, font=(F, 10)).pack()
        row = tk.Frame(box, bg=CARD); row.pack(pady=(16, 0))
        a = tk.Label(row, text="Open the website again", bg=CARD, fg=BLUE, font=(F, 10), cursor="hand2"); a.pack(side="left", padx=12); a.bind("<Button-1>", lambda e: self.open_site(url))
        c = tk.Label(row, text="Cancel", bg=CARD, fg=BLUE, font=(F, 10), cursor="hand2"); c.pack(side="left", padx=12); c.bind("<Button-1>", lambda e: self.signin_form())
        self.pair_code = code; self.open_site(url)

    def open_site(self, url):
        try:
            import webbrowser; webbrowser.open(url + "/?connect=1")
        except Exception: pass

    def pair_expired(self):
        self.signin_form(); self.msg.configure(text="That code expired. Try again.", fg=RED)

    def signed_in(self, url, user, key):
        C.update(url=url, user=user, key=key); save(C); start_link(); self.show("status")

    def logout(self):
        if not messagebox.askyesno("Log out", "Log out and stop serving requests from your Sravantix Desk website?"): return
        STATE["stop"] = True; STATE["link"] = None; C["key"] = ""; save(C); self.show("signin")

    # ----- Connection Status page -----
    def build_status(self):
        top = tk.Frame(self.main, bg=BG); top.pack(fill="x", padx=24, pady=(22, 10))
        tk.Label(top, text="Connection Status", bg=BG, fg=TXT, font=(F, 20)).pack(side="left")
        self.tl = tk.Label(top, text="", bg=BG, font=(F, 11)); self.tl.pack(side="right")
        bar = tk.Frame(self.main, bg=BG); bar.pack(fill="x", padx=24, pady=(0, 12))
        self.q = tk.StringVar(); self.q.trace_add("write", lambda *a: self.render_companies(True))
        tk.Entry(bar, textvariable=self.q, font=(F, 11), relief="flat", highlightbackground=LINE, highlightthickness=1, width=30).pack(side="left", ipady=6)
        tk.Label(bar, text="  Search companies", bg=BG, fg=DIM, font=(F, 9)).pack(side="left")
        self.button(bar, "Refresh", self.refresh).pack(side="right")
        cols = tk.Frame(self.main, bg=BG); cols.pack(fill="both", expand=True, padx=24, pady=(0, 24)); cols.columnconfigure((0, 1), weight=1, uniform="c"); cols.rowconfigure(0, weight=1)
        left, right = self.card(cols), self.card(cols); left.grid(row=0, column=0, sticky="nsew", padx=(0, 8)); right.grid(row=0, column=1, sticky="nsew", padx=(8, 0))
        tk.Label(left, text="Companies open in TallyPrime", bg=CARD, fg=TXT, font=(F, 12, "bold")).pack(anchor="w", padx=16, pady=(14, 8))
        self.clist = tk.Frame(left, bg=CARD); self.clist.pack(fill="both", expand=True, padx=14)
        tk.Label(right, text="Sravantix Desk server", bg=CARD, fg=TXT, font=(F, 12, "bold")).pack(anchor="w", padx=16, pady=(14, 8))
        self.rbox = tk.Frame(right, bg=CARD); self.rbox.pack(fill="both", expand=True, padx=16)

    def refresh(self):
        def work():
            ok, names, msg = ask_tally(); STATE.update(tally=ok, companies=names, tally_msg=msg)
        threading.Thread(target=work, daemon=True).start()

    def render_companies(self, force=False):
        if self.page != "status": return
        names = [n for n in STATE["companies"] if self.q.get().strip().lower() in n.lower()]
        sig = (STATE["tally"], tuple(names), STATE["tally_msg"], self.q.get())
        if sig == self.sig and not force: return
        self.sig = sig
        for w in self.clist.winfo_children(): w.destroy()
        if not STATE["tally"]:
            tk.Label(self.clist, text=STATE["tally_msg"] or "Checking…", bg=CARD, fg=RED, font=(F, 10), wraplength=380, justify="left").pack(anchor="w", pady=6)
            tk.Label(self.clist, text="Open TallyPrime with your company loaded, and check Tally Configuration.", bg=CARD, fg=DIM, font=(F, 10), wraplength=380, justify="left").pack(anchor="w")
        elif not names:
            tk.Label(self.clist, text="Tally is reachable, but no company is open." if not STATE["companies"] else "No company matches your search.", bg=CARD, fg=DIM, font=(F, 10)).pack(anchor="w", pady=6)
        for n in names:
            row = tk.Frame(self.clist, bg="#f9fafb", highlightbackground=LINE, highlightthickness=1); row.pack(fill="x", pady=4)
            tk.Label(row, text="  " + n, bg="#f9fafb", fg=TXT, font=(F, 11), anchor="w").pack(side="left", padx=6, pady=12)
            tk.Label(row, text=" ✓ Open in TallyPrime ", bg=GREEN_BG, fg=GREEN, font=(F, 9)).pack(side="right", padx=10)

    def render_link(self):
        for w in self.rbox.winfo_children(): w.destroy()
        now = time.time()
        live = bool((STATE["link"] and now - STATE["link_seen"] < 60) or (STATE["link"] is None and STATE.get("srv") and STATE.get("poll_start") and now - STATE["poll_start"] > 4))
        rows = [("Server", C.get("url", "")), ("Signed in as", C.get("user", "") or "owner"),
                ("Link", "Connected" if live else (STATE["err"] or "Connecting…")), ("Last request handled", ago(STATE["last_req"])), ("Requests handled", str(STATE["handled"]))]
        for k, v in rows:
            r = tk.Frame(self.rbox, bg=CARD); r.pack(fill="x", pady=5)
            tk.Label(r, text=k, bg=CARD, fg=DIM, font=(F, 10), width=20, anchor="w").pack(side="left")
            tk.Label(r, text=v, bg=CARD, fg=(GREEN if v == "Connected" else RED if k == "Link" and not live else TXT), font=(F, 10, "bold" if k == "Link" else "normal"), wraplength=300, justify="left", anchor="w").pack(side="left")

    # ----- Tally Configuration page -----
    def build_tally(self):
        wrap = tk.Frame(self.main, bg=BG); wrap.pack(fill="both", expand=True, padx=70)
        tk.Label(wrap, text="Tally Configuration", bg=BG, fg=TXT, font=(F, 22)).pack(pady=(22, 10))
        cur = self.card(wrap); cur.pack(fill="x")
        tk.Label(cur, text="Current Configuration", bg=CARD, fg=TXT, font=(F, 14)).pack(anchor="w", padx=18, pady=(12, 6))
        g = tk.Frame(cur, bg=CARD); g.pack(fill="x", padx=18, pady=(0, 14)); g.columnconfigure((0, 1), weight=1, uniform="g")
        lbls = []
        for i, lab in enumerate(("Current address", "Current port")):
            c = self.card(g); c.grid(row=0, column=i, sticky="ew", padx=(0, 8) if i == 0 else (8, 0))
            tk.Label(c, text=lab, bg=CARD, fg=DIM, font=(F, 9), anchor="w").pack(fill="x", padx=12, pady=(8, 0))
            w = tk.Label(c, bg=CARD, fg=TXT, font=(F, 12), anchor="w"); w.pack(fill="x", padx=12, pady=(0, 8)); lbls.append(w)
        self.cur_url, self.cur_port = lbls
        self.set_cur()
        tk.Label(wrap, text="Update Configuration", bg=BG, fg=TXT, font=(F, 18)).pack(pady=(14, 4))
        tk.Label(wrap, text="TallyPrime address", bg=BG, fg=TXT, font=(F, 10), anchor="w").pack(fill="x")
        self.e_host = self.entry(wrap, C["tally_host"]); self.e_host.pack(fill="x", ipady=6, pady=(2, 8))
        tk.Label(wrap, text="Port", bg=BG, fg=TXT, font=(F, 10), anchor="w").pack(fill="x")
        self.e_port = self.entry(wrap, str(C["tally_port"])); self.e_port.pack(fill="x", ipady=6, pady=(2, 8))
        btns = tk.Frame(wrap, bg=BG); btns.pack(pady=4)
        self.button(btns, "Save Configuration", self.save_cfg, True).pack(side="left", padx=4); self.button(btns, "Test Connection", self.test_cfg).pack(side="left", padx=4)
        self.res = tk.Label(wrap, text="", bg=BG, font=(F, 10), wraplength=700); self.res.pack(pady=2)
        help_ = self.card(wrap); help_.pack(fill="x", pady=(6, 14))
        tk.Label(help_, text="ⓘ  Configuration help", bg=CARD, fg=TXT, font=(F, 12, "bold")).pack(anchor="w", padx=16, pady=(10, 4))
        tk.Label(help_, justify="left", anchor="w", bg=CARD, fg=TXT, font=(F, 10), wraplength=780, text=(
            "The port must match the port TallyPrime listens on.\n"
            "  •  Open TallyPrime with your company loaded.\n"
            "  •  Press F1 (Help)  →  Settings  →  Connectivity  →  Client/Server configuration.\n"
            "  •  Set “TallyPrime acts as” to Both (or Server), and note the port number (9000 is the usual one).\n"
            "  •  Accept the setting, then type the same address and port here and press Test Connection.")).pack(anchor="w", padx=16, pady=(0, 12))

    def set_cur(self): self.cur_url.configure(text=C["tally_host"]); self.cur_port.configure(text=str(C["tally_port"]))

    def read_cfg(self):
        host = self.e_host.get().strip().rstrip("/") or "http://localhost"
        if not host.startswith("http"): host = "http://" + host
        host = re.sub(r":\d+$", "", host)
        try: port = int(self.e_port.get().strip()); assert 1 <= port <= 65535
        except Exception: self.res.configure(text="Port must be a number between 1 and 65535.", fg=RED); return None
        return host, port

    def test_cfg(self):
        v = self.read_cfg()
        if not v: return
        self.res.configure(text="Testing…", fg=DIM)
        def work():
            ok, names, msg = ask_tally("%s:%s" % v)
            UIQ.put(lambda: self.res.configure(text=("Connected. %s" % ("%d company open." % len(names) if len(names) == 1 else "%d companies open." % len(names))) if ok else msg, fg=GREEN if ok else RED))
        threading.Thread(target=work, daemon=True).start()

    def save_cfg(self):
        v = self.read_cfg()
        if not v: return
        C["tally_host"], C["tally_port"] = v; save(C)
        if L: L.TALLY = tally_url()
        self.set_cur(); self.res.configure(text="Saved. The new address is in use now.", fg=GREEN); self.refresh()

    # ----- timer -----
    def tick(self, now=False):
        while True:
            try: UIQ.get_nowait()()
            except queue.Empty: break
        if self.page == "status":
            ok = STATE["tally"]
            self.tl.configure(text="Tally   ● " + ("Connected" if ok else "Checking…" if ok is None else "Not reachable"), fg=GREEN if ok else DIM if ok is None else RED)
            self.render_companies(); self.render_link()
        if not now: self.after(1000, self.tick)

def main():
    try:
        import ctypes; ctypes.windll.shcore.SetProcessDpiAwareness(1)   # crisp text on high-resolution Windows screens
    except Exception: pass
    try:
        sys.stdout = sys.stderr = open(os.path.join(HOME, "connector.log"), "a", buffering=1)
    except OSError: pass
    try: start_local()
    except OSError as e:
        r = tk.Tk(); r.withdraw(); messagebox.showinfo("Sravantix Connector", "The connector seems to be running already (port 8765 is in use).\n\n%s" % e); return
    if C.get("key") and C.get("url"): start_link()
    threading.Thread(target=watcher, daemon=True).start()
    App().mainloop()

if __name__ == "__main__":
    main()
