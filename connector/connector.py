#!/usr/bin/env python3
"""Sravantix Connector: ONE program for the PC that has TallyPrime.
It starts the local Tally helper (only on this PC, never on the network) and connects OUT to your
Sravantix Desk cloud server. First run asks for the server address and agent key, then remembers them.
Run with the word  reset  to enter them again.
"""
import json, os, random, sys, threading, time, urllib.request

HOME = os.environ.get("AD_CONNECTOR_HOME") or os.path.join(os.environ.get("APPDATA") or os.path.expanduser("~"), "SravantixDesk")
CONF = os.path.join(HOME, "connector.json")
os.makedirs(HOME, exist_ok=True)

def load():
    try: return json.load(open(CONF, encoding="utf-8"))
    except (OSError, ValueError): return {}

def save(c):
    json.dump(c, open(CONF, "w", encoding="utf-8"), indent=1)

def ask_setup(c):
    import getpass, urllib.error
    print("\n=== Sravantix Connector setup (first time only) ===")
    url = (input("Server address [https://desk.sravantix.com]: ").strip() or "https://desk.sravantix.com")
    if not url.startswith("http"): url = "https://" + url
    url = url.rstrip("/")
    while True:
        user = input("Your owner user name [owner]: ").strip() or "owner"
        try: pw = getpass.getpass("Your owner password (typing is hidden): ")
        except Exception: pw = input("Your owner password: ")
        req = urllib.request.Request(url + "/agent/enroll", data=json.dumps({"user": user, "password": pw}).encode(), headers={"Content-Type": "application/json"}, method="POST")
        try:
            key = json.loads(urllib.request.urlopen(req, timeout=30).read().decode())["key"]; break
        except urllib.error.HTTPError as e: print("  Not accepted: %s\n" % e.read().decode(errors="replace")[:120])
        except Exception as e: print("  Could not reach %s (%s). Check the address and your internet.\n" % (url, e))
    c.update(url=url, key=key); save(c)
    print("Connected and saved. Your password is NOT stored. You will not be asked again.\n")

def main():
    c = load()
    if "reset" in [a.lower() for a in sys.argv[1:]] or not c.get("url") or not c.get("key"): ask_setup(c)
    if not c.get("pin"): c["pin"] = "%016x" % random.SystemRandom().getrandbits(64); save(c)
    os.environ.update(AD_CLOUD_URL=c["url"], AD_AGENT_KEY=c["key"], AD_PIN=c["pin"], AD_BIND="127.0.0.1",
                      AD_LOCAL="http://127.0.0.1:8765", AD_DATA=os.path.join(HOME, "data"))
    if c.get("inbox"): os.environ["AD_INBOX"] = c["inbox"]
    elif "AD_INBOX" not in os.environ and os.path.isdir("D:\\Downloads"): os.environ["AD_INBOX"] = "D:\\Downloads\\AccountingDesk-Inbox"
    import ad_local_server as L, ad_agent as A
    threading.Thread(target=L.worker, daemon=True).start()
    if any(q["status"] == "waiting" for q in L.QUEUE): L.WAKE.set()
    srv = L.S(("127.0.0.1", L.PORT), L.H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    print("Sravantix Connector is running. Keep this window open (you can minimise it).")
    print("  Server : %s" % c["url"])
    try:
        urllib.request.urlopen(L.TALLY, timeout=4).read(); print("  TallyPrime : reachable")
    except Exception: print("  TallyPrime : NOT reachable. Open TallyPrime with your company loaded and its XML server on (port 9000).")
    print("  To change the server or key later, run this program with the word: reset\n")
    A.main()

if __name__ == "__main__":
    try: main()
    except KeyboardInterrupt: pass
