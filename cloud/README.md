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

## Claude connector
Lets Claude read your books and post entries through this server, from any device. Nothing to install on each computer. The PC with TallyPrime must still be on.

It is **off** until you set `AD_PUBLIC_URL` (for example `AD_PUBLIC_URL=https://desk.sravantix.com`) and restart the server. HTTPS is required, and `/.well-known/*`, `/oauth/*` and `/mcp` must reach this server.

1. Open `/claude` on your Desk address, signed in as owner. Switch on each company Claude may post to. The page lists the companies open in TallyPrime. All start off, so Claude can only read.
2. In Claude, add a custom connector with the address `https://YOUR-DESK-ADDRESS/mcp`.
3. Desk opens and asks you to allow it. Only an owner or accountant can. Password, Google and phone-code sign-in all work.
4. To stop it, press Disconnect on `/claude`. Changing the person's password, locking them or lowering their role also stops it.

| Tool | What it does |
|---|---|
| `desk_status` | PC online, companies open, where posting is allowed |
| `search_ledgers`, `find_voucher`, `day_book` | read only |
| `preview_entry` | builds a Payment (with TDS), Contra or Journal and checks it; posts nothing |
| `post_entry` | posts one preview, once |
| `entry_status` | waiting, sending, In Tally or failed |

Rules: no tool can change, cancel or delete a voucher or create a ledger. The same reference within 7 days either side is refused, and so is a payment whose reference is already in another payment's narration. If Tally's answer to that check cannot be read, nothing is posted. At most 60 entries an hour. Every action is in the audit log on the Team tab.

Limits: the entry queue is on the PC, so nothing can be posted while the PC is off, and a preview needs TallyPrime open. After the hand-over, the PC's own queue does a second duplicate check, and that one still posts if it cannot read Tally's answer.

Test: `python3 tests/claude_mcp_test.py`

## What is and is not stored on the server
- Stored for the Claude connector: hashes of its keys, who connected it and when, and the list of companies it may post to. Previews are kept in memory for 15 minutes.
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
