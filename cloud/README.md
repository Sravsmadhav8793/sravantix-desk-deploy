# Sravantix Desk Cloud (v0.16)

Use the web app from anywhere with staff logins, approvals and a record of who did what.

```
phone / laptop  --https-->  Cloud server  <--connects out--  PC agent  -->  PC mobile server  -->  TallyPrime
```
Your PC never accepts connections from the internet. The agent on the PC connects OUT to the cloud server and carries each request to the PC's `mobile/server.py`.

## Roles
| Role | Can do |
|---|---|
| owner | everything, plus the Team tab (people, passwords, who did what) |
| accountant | read everything, post entries directly, approve or reject staff entries |
| staff | read reports, type entries that wait for approval, use inbox and to-do |
| viewer | read reports only |

## Set up
1. On a server (any small VPS, or a Docker host): `docker build -f cloud/Dockerfile -t ad-cloud .` then run it with a volume for `/data`, port 8780, and put it behind HTTPS (Caddy, Nginx or the host's own HTTPS). Never expose it over plain HTTP.
2. First start prints the owner password once (or set `AD_OWNER_USER` and `AD_OWNER_PASS`) and the **agent key**.
3. On the PC: start `mobile\start-mobile.bat`, edit `cloud\start-agent.bat` with the server address and agent key, run it, and keep it open.
4. Open the server address in a browser, sign in as owner, change the password, add people on the Team tab.

## What is and is not stored on the server
- Stored: users (passwords as salted hashes), sessions, the audit log, and entries waiting for approval.
- Passed through, not stored: reports, ledgers and vouchers on their way from Tally to the screen.
- Anyone with the owner login can see your books. Use a long password, and lock people you no longer need.

## Safety built in
- Wrong passwords: 5 tries per person and address, then a 5-minute wait.
- Staff cannot send entries straight to Tally. They are held until an accountant approves.
- Only reads and create-voucher requests reach Tally. Delete and alter are refused, as on the PC.
- The agent refuses the team, login and approval paths even if the server asked.
- If the PC is off, the screen says so instead of waiting.

Not included yet: two-step sign-in, email reset, push alerts when something needs approval.
