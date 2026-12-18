#!/usr/bin/env python3
"""Sravantix Desk PC agent. Runs on the PC that has TallyPrime.
It connects OUT to your Sravantix Desk Cloud server, picks up requests, hands each to the local
Sravantix Desk mobile server (mobile/server.py, which talks to Tally), and sends the answer back.
No port on this PC is opened to the internet.

Set AD_CLOUD_URL (https://...), AD_AGENT_KEY (shown when the cloud server starts).
Optional: AD_LOCAL (default http://127.0.0.1:8765), AD_PIN (default: read from mobile/pin.txt).
"""
import base64, json, os, sys, threading, time, urllib.request, urllib.error

HERE = os.path.dirname(os.path.abspath(__file__))
CLOUD = os.environ.get("AD_CLOUD_URL", "").rstrip("/")
KEY = os.environ.get("AD_AGENT_KEY", "")
LOCAL = os.environ.get("AD_LOCAL", "http://127.0.0.1:8765").rstrip("/")
def local_pin():
    if os.environ.get("AD_PIN"): return os.environ["AD_PIN"]
    try: return open(os.path.join(os.path.dirname(HERE), "mobile", "pin.txt")).read().strip()
    except OSError: return ""
PIN = local_pin()
BLOCKED = ("/api/team", "/api/login", "/api/logout", "/api/approvals", "/api/password")

def cloud(path, data=None, timeout=40):
    req = urllib.request.Request(CLOUD + path, data=data, headers={"Authorization": "Bearer " + KEY, "Content-Type": "application/json"}, method="POST" if data is not None else "GET")
    return urllib.request.urlopen(req, timeout=timeout)

def run(job):
    path = job.get("path", ""); method = job.get("method", "GET")
    if method not in ("GET", "POST") or not path.startswith("/api/") or any(path.startswith(b) for b in BLOCKED):
        res = {"status": 403, "ctype": "text/plain", "body": base64.b64encode(b"Not allowed on this PC.").decode()}
    else:
        body = base64.b64decode(job.get("body") or "")
        req = urllib.request.Request(LOCAL + path, data=body if method == "POST" else None, method=method, headers={"X-PIN": PIN, "Content-Type": job.get("ctype") or "application/octet-stream"})
        try:
            with urllib.request.urlopen(req, timeout=160) as r: st, ct, data = r.status, r.headers.get("Content-Type", ""), r.read()
        except urllib.error.HTTPError as e: st, ct, data = e.code, e.headers.get("Content-Type", ""), e.read()
        except Exception as e: st, ct, data = 502, "text/plain", ("The PC's Sravantix Desk server is not running: %s" % e).encode()
        res = {"status": st, "ctype": ct, "body": base64.b64encode(data).decode()}
    for _ in range(3):
        try: cloud("/agent/result/" + job["id"], json.dumps(res).encode(), 60); return
        except Exception: time.sleep(2)

def main():
    if not CLOUD or not KEY: print("Set AD_CLOUD_URL and AD_AGENT_KEY first (see cloud\\start-agent.bat)."); sys.exit(1)
    print("Sravantix Desk agent: %s  ->  %s" % (CLOUD, LOCAL))
    wait = 2
    while True:
        try:
            with cloud("/agent/poll?wait=25", timeout=50) as r:
                if r.status == 200:
                    threading.Thread(target=run, args=(json.loads(r.read().decode()),), daemon=True).start()
            wait = 2
        except urllib.error.HTTPError as e:
            if e.code == 401: print("The agent key was refused. Check AD_AGENT_KEY."); 
            time.sleep(min(wait, 30)); wait *= 2
        except Exception as e:
            print("Cannot reach the cloud server (%s). Retrying..." % e); time.sleep(min(wait, 30)); wait *= 2

if __name__ == "__main__":
    try: main()
    except KeyboardInterrupt: pass
