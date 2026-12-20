/* Extra screens: Statements, Ledger Match, GST Guard, CRM, Staff pay, and the party page tools.
 * They use the bridge (window.AD) that m.js exposes, and keep their own small state. */
(() => {
  "use strict";
  const A = window.AD; if (!A) return;
  const { h, ls, S, D, C, R, VIEWS, money, lakh, today, dmy, dLong, MN } = A, F = window.Fin, O = window.Ops, $ = A.$;
  const IC = (d) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
  const chips = (items, cur, attr) => `<div class="range">${items.map(([k, n]) => `<button ${attr}="${h(k)}" class="${cur === k ? "on" : ""}" type="button">${h(n)}</button>`).join("")}</div>`;
  const dc = (v) => (v < -0.004 ? "Dr" : v > 0.004 ? "Cr" : "");
  const num = (id) => Number(String(($("#" + id) || {}).value || "").replace(/[^\d.\-]/g, "")) || 0;
  const val = (id) => String((($("#" + id) || {}).value) || "").trim();
  const coLabel = () => (A.biz().name || A.coName());
  const note = (t) => `<div class="dim" style="margin:8px 0">${t}</div>`;
  const err = (t) => (t ? `<div class="warn bad">${h(t)}</div>` : "");
  const ok = (t) => (t ? `<div class="banner ok" style="margin:8px 0">${h(t)}</div>` : "");
  const dayAdd = (iso, n) => new Date(Date.parse(iso + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
  const dd = (iso) => (iso ? iso.slice(8, 10) + "/" + iso.slice(5, 7) + "/" + iso.slice(2, 4) : "");
  const waLink = (phone, text) => { const p = String(phone || "").replace(/\D/g, ""); return `https://wa.me/${p.length === 10 ? "91" + p : p}?text=${encodeURIComponent(text)}`; };
  const shareText = async (title, text) => { try { if (navigator.share) { await navigator.share({ title, text }); return true; } } catch { return true; } window.open("https://wa.me/?text=" + encodeURIComponent(text), "_blank", "noopener"); return true; };

  /* a print sheet: the page is hidden while printing and only this block shows */
  function printDoc(html) {
    let el = $("#printdoc"); if (!el) { el = document.createElement("div"); el.id = "printdoc"; document.body.appendChild(el); }
    el.innerHTML = html; document.body.classList.add("printing");
    const done = () => { document.body.classList.remove("printing"); el.innerHTML = ""; window.removeEventListener("afterprint", done); };
    window.addEventListener("afterprint", done); setTimeout(() => window.print(), 60);
    setTimeout(() => { if (document.body.classList.contains("printing")) done(); }, 60000);
  }
  A.printDoc = printDoc;

  /* ====================================================================== Statements */
  const FN = { tab: "bs", open: {}, q: "", ord: null, ordErr: "" };
  const TABS = [["bs", "Balance Sheet"], ["pl", "Profit & Loss"], ["tb", "Trial Balance"], ["sm", "Sales × Month"], ["pm", "Purchases × Month"], ["ord", "Orders"]];
  const finNote = () => note("Worked out from the closing balance of every ledger Desk has read from your books. Closing stock is not included, so the figures can differ from Tally's own report when you keep stock. Use Tally's report for filing.");
  const grp = (key, g, sign, cls) => `<div class="fgrp"><div class="rw tap" data-x="fopen" data-k="${h(key)}"><div><b>${h(g.name)}</b><small>${g.rows.length} ledger${g.rows.length === 1 ? "" : "s"}</small></div><div class="r"><b>${money(g.total)}</b></div></div>${FN.open[key] ? g.rows.map((r) => `<div class="rw fsub tap" data-led="${h(r.name)}"><div>${h(r.name)}</div><div class="r">${money(r.amt)}</div></div>`).join("") : ""}</div>`;
  function finBs() {
    const b = F.balanceSheet(D.ledgers), side = (title, groups, extra, tot) => `<div class="card"><div class="ageh"><b>${title}</b><b>${money(tot)}</b></div>${groups.map((g) => grp("b" + title + g.name, g)).join("")}${extra || ""}</div>`;
    const pr = b.profit ? `<div class="rw"><div><b>${h(b.profit.name)}</b><small>from Profit &amp; Loss</small></div><div class="r"><b>${money(b.profit.amt)}</b></div></div>` : "";
    return `${side("Liabilities", b.liabilities, b.profit && b.profit.side === "L" ? pr : "", b.liabilitiesTotal)}${side("Assets", b.assets, b.profit && b.profit.side === "A" ? pr : "", b.assetsTotal)}
      ${Math.abs(b.diff) > 1 ? `<div class="warn">Liabilities and assets differ by ${money(b.diff)}. That usually means closing stock, or ledgers that were not read. Compare with Tally's own Balance Sheet.</div>` : `<div class="banner ok">Both sides agree.</div>`}${finNote()}`;
  }
  function finPl() {
    const p = F.pnl(D.ledgers), sec = (title, g, pre) => (g.rows.length ? grp(pre + g.name, g) : ""), box = (t, body) => `<div class="card"><div class="ageh"><b>${t}</b></div>${body}</div>`;
    const line = (l, v, c) => `<div class="hrow"><span>${l}</span><b class="${c || ""}">${money(v)}</b></div>`;
    return `<div class="kpis"><div class="kpi"><small>Income</small><b class="cr-c">${lakh(p.income)}</b></div><div class="kpi"><small>Expenses</small><b class="dr-c">${lakh(p.expense)}</b></div><div class="kpi"><small>Gross profit</small><b>${lakh(p.gross)}</b></div><div class="kpi"><small>${p.net >= 0 ? "Net profit" : "Net loss"}</small><b class="${p.net >= 0 ? "cr-c" : "dr-c"}">${lakh(p.net)}</b></div></div>
      ${box("Trading account", sec("Sales", p.sales, "p") + sec("Direct incomes", p.dinc, "p") + sec("Purchases", p.purch, "p") + sec("Direct expenses", p.dexp, "p") + line("Gross profit", p.gross, p.gross >= 0 ? "cr-c" : "dr-c"))}
      ${box("Profit and loss account", sec("Indirect incomes", p.iinc, "p") + sec("Indirect expenses", p.iexp, "p") + line(p.net >= 0 ? "Net profit" : "Net loss", p.net, p.net >= 0 ? "cr-c" : "dr-c"))}${finNote()}`;
  }
  function finTb() {
    const t = F.trialBalance(D.ledgers);
    return `<div class="card"><div class="ageh"><b>Trial balance</b><span class="dim" style="margin:0">Debit · Credit</span></div>${t.groups.map((g) => `<div class="fgrp"><div class="rw tap" data-x="fopen" data-k="t${h(g.name)}"><div><b>${h(g.name)}</b><small>${g.rows.length} ledger${g.rows.length === 1 ? "" : "s"}</small></div><div class="r">${g.dr ? `<b class="dr-c">${money(g.dr)}</b>` : ""}${g.cr ? `<b class="cr-c">${money(g.cr)}</b>` : ""}</div></div>${FN.open["t" + g.name] ? g.rows.map((r) => `<div class="rw fsub tap" data-led="${h(r.name)}"><div>${h(r.name)}</div><div class="r">${r.dr ? money(r.dr) + " Dr" : money(r.cr) + " Cr"}</div></div>`).join("") : ""}</div>`).join("")}
      <div class="hrow"><span><b>Total</b></span><b>${money(t.dr)} Dr · ${money(t.cr)} Cr</b></div></div>${Math.abs(t.diff) > 1 ? `<div class="warn">Debit and credit differ by ${money(t.diff)}. Some ledgers may not have been read. Tap Reload all months, or compare with Tally's Trial Balance.</div>` : `<div class="banner ok">Debit and credit agree.</div>`}`;
  }
  function finMx(kind) {
    const m = F.matrix(D.ledgers, D.vouchers, D.fy, kind), q = FN.q.toLowerCase().trim(), rows = m.rows.filter((r) => !q || r.name.toLowerCase().includes(q));
    const head = m.months.map((k) => `<th class="n">${MN[+k.slice(5) - 1]} ${k.slice(2, 4)}</th>`).join("");
    const cell = (v) => `<td class="n">${v ? Math.round(v).toLocaleString("en-IN") : "·"}</td>`;
    return `<input id="fnq" placeholder="Search ${kind === "sales" ? "customer" : "supplier"}" value="${h(FN.q)}">
      <div class="kpis"><div class="kpi"><small>${kind === "sales" ? "Sales" : "Purchases"} in ${h(D.fy.label)}</small><b>${lakh(m.grand)}</b></div><div class="kpi"><small>${kind === "sales" ? "Customers" : "Suppliers"}</small><b>${m.rows.length}</b></div></div>
      <div class="card mxwrap"><table class="gt mx"><thead><tr><th>${kind === "sales" ? "Customer" : "Supplier"}</th>${head}<th class="n">Total</th></tr></thead><tbody>${rows.slice(0, 300).map((r) => `<tr><td class="tap" data-led="${h(r.name)}">${h(r.name)}</td>${m.months.map((k) => cell(r.m[k])).join("")}<td class="n"><b>${Math.round(r.total).toLocaleString("en-IN")}</b></td></tr>`).join("")}</tbody>
      <tfoot><tr><td><b>Total</b></td>${m.months.map((k) => cell(m.totals[k])).join("")}<td class="n"><b>${Math.round(m.grand).toLocaleString("en-IN")}</b></td></tr></tfoot></table></div>
      ${note(`Amounts in rupees, by the month the bill was dated. Credit notes and debit notes are taken off. ${rows.length > 300 ? "Showing the first 300. Use Excel for all." : ""}`)}`;
  }

  /* orders raised from Desk: ordered, delivered and still pending */
  async function loadOrders() { try { const j = await A.apiJ("/api/field"); FN.ord = j; FN.ordErr = ""; } catch (e) { FN.ordErr = e.message; } }
  function ordMatch(orders) {
    const flip = D.ledgers.flipped ? -1 : 1, used = new Set();
    const sales = D.vouchers.filter((v) => !v.cancelled && !v.optional && v.type === "Sales").map((v, i) => { const e = v.entries.map((x) => ({ l: x.ledger, a: x.amount * flip })).filter((x) => x.a < 0).sort((a, b) => a.a - b.a)[0]; return e ? { i, date: v.date, no: v.number, party: e.l, amt: -e.a } : null; }).filter(Boolean);
    return orders.slice().sort((a, b) => (a.day < b.day ? -1 : 1)).map((o) => {
      const hit = sales.find((s) => !used.has(s.i) && s.party === o.party && s.date >= o.day && o.amount > 0 && Math.abs(s.amt - o.amount) <= Math.max(1, o.amount * 0.01));
      if (hit) used.add(hit.i);
      const st = hit ? "Invoiced" : (o.delivery === "Delivered" ? "Delivered, no invoice" : o.delivery === "On trip" ? "On the way" : o.packed ? "Packed" : "Pending");
      return Object.assign({}, o, { state: st, bill: hit || null });
    }).reverse();
  }
  function finOrd() {
    if (FN.ordErr) return err(FN.ordErr);
    if (!FN.ord) return `<div class="dim">Loading orders…</div>`;
    const rows = ordMatch(FN.ord.orders || []), pend = rows.filter((r) => r.state !== "Invoiced"), pv = pend.reduce((s, r) => s + (r.amount || 0), 0);
    return `<div class="kpis"><div class="kpi"><small>Orders</small><b>${rows.length}</b></div><div class="kpi"><small>Not invoiced yet</small><b class="${pend.length ? "dr-c" : ""}">${pend.length}</b></div><div class="kpi"><small>Value waiting</small><b>${lakh(pv)}</b></div><div class="kpi"><small>Invoiced</small><b class="cr-c">${rows.length - pend.length}</b></div></div>
      <div class="card">${rows.slice(0, 120).map((r) => `<div class="rw"><div><b>${h(r.party)}</b><small>${h(dmy(r.day))} · ${h(r.ref || "no ref")} · ${(r.items || []).length} item${(r.items || []).length === 1 ? "" : "s"} · by ${h(r.who)}</small></div><div class="r"><b>${r.amount ? money(r.amount) : ""}</b><small><span class="tb ${r.state === "Invoiced" ? "ok" : r.state === "Pending" ? "bad" : "warn"}">${h(r.state)}</span>${r.bill ? " #" + h(r.bill.no) : ""}</small></div></div>`).join("") || '<div class="rw"><div class="hint">No orders yet. Orders taken in Catalog or Field force show here.</div></div>'}</div>
      ${note("Covers orders raised from Desk. An order counts as invoiced when a Sales voucher for the same party, on or after the order date, has the same amount (within 1%). Orders typed directly in Tally are not read here.")}`;
  }

  function vFin() {
    let body = ""; try { body = FN.tab === "bs" ? finBs() : FN.tab === "pl" ? finPl() : FN.tab === "tb" ? finTb() : FN.tab === "sm" ? finMx("sales") : FN.tab === "pm" ? finMx("purchase") : finOrd(); } catch (e) { body = err("Could not work this out: " + e.message); }
    return `${A.stamp()}<h3 style="font-size:20px;color:var(--tx);margin:6px 0 2px">Statements</h3>
      <div class="exb"><button class="btn" data-x="fcsv" type="button">Excel</button><button class="btn" data-print="1" type="button">PDF</button><button class="btn" data-x="fshare" type="button">Share</button></div>
      ${chips(TABS, FN.tab, "data-ftab")}<div class="dim">${h(D.fy.label)} · as read from your books${D.at ? " at " + new Date(D.at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }) : ""}</div>${body}`;
  }
  function finRowsForCsv() {
    const t = FN.tab;
    if (t === "tb") { const x = F.trialBalance(D.ledgers); return ["trial-balance", ["Group", "Ledger", "Debit", "Credit"], x.groups.flatMap((g) => g.rows.map((r) => [g.name, r.name, r.dr || "", r.cr || ""]))]; }
    if (t === "pl") { const p = F.pnl(D.ledgers); return ["profit-and-loss", ["Section", "Ledger", "Amount"], [["sales", p.sales], ["direct incomes", p.dinc], ["purchases", p.purch], ["direct expenses", p.dexp], ["indirect incomes", p.iinc], ["indirect expenses", p.iexp]].flatMap(([n, g]) => g.rows.map((r) => [n, r.name, r.amt]).concat([[n, "TOTAL", g.total]])).concat([["", "Gross profit", p.gross], ["", p.net >= 0 ? "Net profit" : "Net loss", p.net]])]; }
    if (t === "bs") { const b = F.balanceSheet(D.ledgers); const ln = (side, gs) => gs.flatMap((g) => g.rows.map((r) => [side, g.name, r.name, r.amt])); return ["balance-sheet", ["Side", "Group", "Ledger", "Amount"], ln("Liabilities", b.liabilities).concat(b.profit && b.profit.side === "L" ? [["Liabilities", "Profit & Loss", b.profit.name, b.profit.amt]] : [], ln("Assets", b.assets), b.profit && b.profit.side === "A" ? [["Assets", "Profit & Loss", b.profit.name, b.profit.amt]] : [], [["", "", "Liabilities total", b.liabilitiesTotal], ["", "", "Assets total", b.assetsTotal]])]; }
    if (t === "sm" || t === "pm") { const m = F.matrix(D.ledgers, D.vouchers, D.fy, t === "sm" ? "sales" : "purchase"); return [t === "sm" ? "sales-by-customer-month" : "purchases-by-supplier-month", [t === "sm" ? "Customer" : "Supplier"].concat(m.months, ["Total"]), m.rows.map((r) => [r.name].concat(m.months.map((k) => r.m[k] || 0), [r.total]))]; }
    const rows = FN.ord ? ordMatch(FN.ord.orders || []) : []; return ["orders", ["Date", "Party", "Ref", "Amount", "Status", "Invoice", "By"], rows.map((r) => [r.day, r.party, r.ref, r.amount, r.state, r.bill ? r.bill.no : "", r.who])];
  }
  function finSummary() {
    const t = FN.tab, co = coLabel(); if (t === "pl") { const p = F.pnl(D.ledgers); return `${co} · Profit & Loss ${D.fy.label}\nIncome ${money(p.income)}\nExpenses ${money(p.expense)}\n${p.net >= 0 ? "Net profit" : "Net loss"} ${money(p.net)}`; }
    if (t === "bs") { const b = F.balanceSheet(D.ledgers); return `${co} · Balance Sheet ${D.fy.label}\nLiabilities ${money(b.liabilitiesTotal)}\nAssets ${money(b.assetsTotal)}`; }
    if (t === "tb") { const x = F.trialBalance(D.ledgers); return `${co} · Trial Balance ${D.fy.label}\nDebit ${money(x.dr)}\nCredit ${money(x.cr)}`; }
    const m = F.matrix(D.ledgers, D.vouchers, D.fy, t === "pm" ? "purchase" : "sales"); return `${co} · ${t === "pm" ? "Purchases" : "Sales"} ${D.fy.label}: ${money(m.grand)}\n` + m.rows.slice(0, 8).map((r, i) => `${i + 1}. ${r.name} ${money(r.total)}`).join("\n");
  }
  VIEWS.fin = vFin; A.loaders.fin = async () => { if (FN.tab === "ord" && !FN.ord) await loadOrders(); };

  document.addEventListener("click", async (e) => {
    const t = e.target, x = t.closest("[data-x]"), d = x ? x.dataset.x : "";
    if (t.dataset && t.dataset.ftab) { FN.tab = t.dataset.ftab; FN.q = ""; if (FN.tab === "ord") { A.rerender(); await loadOrders(); } A.rerender(); return; }
    if (d === "fopen") { FN.open[x.dataset.k] = !FN.open[x.dataset.k]; A.rerender(); return; }
    if (d === "fcsv") { const [n, head, rows] = finRowsForCsv(); A.csv(n, head, rows); return; }
    if (d === "fshare") { await shareText("Report", finSummary()); return; }
  });
  document.addEventListener("input", (e) => { if (e.target.id === "fnq") { FN.q = e.target.value; A.rerender(true); } });

  window.__ext = { FN, printDoc, chips, val, num, err, ok, note, waLink, dayAdd, dd, dc, IC, coLabel, shareText };
})();

/* ====================================================================== Party page tools, voucher view */
(() => {
  "use strict";
  const A = window.AD, X = window.__ext, { h, S, D, C, R, money, today, dmy, VIEWS } = A, F = window.Fin, $ = A.$;
  const PX = { name: "", busy: "", err: "", msg: "", items: null, share: null, links: null, billsAt: {}, billsAll: {} };
  const bt = (k, label, on) => `<button type="button" data-x="${k}" ${on === false ? "disabled" : ""}>${h(label)}</button>`;
  const billsHtml = (name, kind) => {
    if (!PX.billsAll[kind === "creditor" ? "pay" : "recv"]) return "";
    const b = F.billsFor(PX.billsAll[kind === "creditor" ? "pay" : "recv"], name), tot = b.reduce((s, x) => s + x.amount, 0);
    return `<h3 style="margin:12px 0 4px">Bills still pending</h3>${b.length ? `<div class="card" style="padding:4px 12px">${b.map((x) => `<div class="rw"><div><b>${h(x.ref || "Bill")}</b><small>${h(dmy(x.date))}${x.due ? " · due " + h(dmy(x.due)) : ""}</small></div><div class="r"><b>${money(x.amount)}</b>${x.overdue > 0 ? `<small class="dr-c">${x.overdue} days overdue</small>` : ""}</div></div>`).join("")}<div class="hrow"><span><b>Total pending</b></span><b>${money(tot)}</b></div></div>` : X.note("Nothing found. Either every bill is settled, or this ledger is not kept bill by bill in your books.")}`;
  };
  const itemsHtml = () => !PX.items ? "" : `<h3 style="margin:12px 0 4px">What they buy</h3>${PX.items.length ? `<div class="card" style="padding:4px 12px">${PX.items.slice(0, 15).map((x) => `<div class="rw"><div><b>${h(x.item)}</b><small>${x.n} bill${x.n === 1 ? "" : "s"} · last ${h(dmy(x.last))}</small></div><div class="r"><b>${money(x.amount)}</b><small>${x.qty.toLocaleString("en-IN")} ${h(x.unit)}</small></div></div>`).join("")}</div>` : X.note("No stock items found on this party's bills in this financial year.")}`;
  const shareHtml = () => {
    const l = PX.links || [], mine = l.filter((x) => x.party === PX.name && !x.revoked && x.exp * 1000 > Date.now());
    return (PX.share ? `<div class="card" style="padding:12px;border:2px solid var(--acc)"><b>Link ready</b><div class="dim" style="word-break:break-all;margin:6px 0">${h(PX.share.url)}</div><div class="row2"><button class="btn" data-x="pcopy" type="button">Copy link</button><a class="btn primary" style="text-align:center;text-decoration:none" target="_blank" rel="noopener" href="${h(X.waLink("", "Dear " + PX.name + ", here is your account statement from " + X.coLabel() + ": " + PX.share.url))}">Send on WhatsApp</a></div><div class="hint">Anyone who has this link can see this statement until ${h(dmy(new Date(PX.share.exp * 1000).toISOString().slice(0, 10)))}. It shows the statement as it is now. It does not change when your books change.</div></div>` : "")
      + (mine.length ? `<div class="dim" style="margin:8px 0 2px">Links already made for this party</div>${mine.map((x) => `<div class="rw"><div>Valid till ${h(dmy(new Date(x.exp * 1000).toISOString().slice(0, 10)))}<small>${x.views} view${x.views === 1 ? "" : "s"} · by ${h(x.by)}</small></div><div class="r"><button class="btn" data-x="pwithdraw" data-t="${h(x.token)}" type="button">Withdraw</button></div></div>`).join("")}` : "");
  };
  A.stExtra = (name, x, kind) => {
    if (PX.name !== name) Object.assign(PX, { name, items: null, share: null, links: null, err: "", msg: "", busy: "" });
    const party = kind === "debtor" || kind === "creditor";
    return `<div class="card" style="padding:12px"><b>More on this party</b><div class="range" style="margin-top:6px">${party ? bt("pbills", "Pending bills") : ""}${party ? bt("pitems", "What they buy") : ""}${party ? bt("pshare", "Share link") : ""}${bt("pprint", "Print statement")}</div>
      ${PX.busy ? `<div class="dim">${h(PX.busy)}</div>` : ""}${X.err(PX.err)}${PX.msg ? `<div class="dim">${h(PX.msg)}</div>` : ""}${party ? billsHtml(name, kind) + itemsHtml() + shareHtml() : ""}</div>`;
  };
  async function guarded(busy, fn) { PX.busy = busy; PX.err = ""; PX.msg = ""; A.rerender(); try { await fn(); } catch (e) { PX.err = e.message; } PX.busy = ""; A.rerender(); }
  const kindOf = () => ((D.ledgers.rows.find((r) => r.name === D.led) || {}).kind);
  function stmtSnapshot() {
    const x = A.stLines(D.led), b = A.biz(), cl = x.st.closing, lines = x.asc;
    return { business: b.name || A.coName(), party: D.led, from: x.from < "1000" ? (lines[0] ? lines[0].date : D.fy.from) : x.from, to: x.to > "9000" ? today() : x.to, asOf: new Date().toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }), opening: x.st.opening, closing: cl, phone: b.phone || "", upi: b.upi || "",
      lines: lines.map((l) => ({ date: l.date, type: l.type, no: l.number, narr: (l.narration || "").slice(0, 160), dr: l.debit, cr: l.credit, bal: l.balance })) };
  }
  function stmtPrintHtml() {
    const s = stmtSnapshot(), side = (v) => (v < -0.004 ? "Dr" : v > 0.004 ? "Cr" : "");
    return `<div class="pdoc"><h2>${h(s.business)}</h2><div>Statement of account for <b>${h(s.party)}</b></div><div class="dim">${h(dmy(s.from))} to ${h(dmy(s.to))} · prepared ${h(s.asOf)}</div>
      <table class="pt"><thead><tr><th>Date</th><th>Particulars</th><th class="n">Debit</th><th class="n">Credit</th><th class="n">Balance</th></tr></thead><tbody><tr><td></td><td><i>Opening balance</i></td><td></td><td></td><td class="n">${money(s.opening)} ${side(s.opening)}</td></tr>
      ${s.lines.map((l) => `<tr><td>${h(dmy(l.date))}</td><td>${h(l.type)}${l.no ? " #" + h(l.no) : ""}${l.narr ? "<br><small>" + h(l.narr) + "</small>" : ""}</td><td class="n">${l.dr ? money(l.dr) : ""}</td><td class="n">${l.cr ? money(l.cr) : ""}</td><td class="n">${money(l.bal)} ${side(l.bal)}</td></tr>`).join("")}
      <tr><td></td><td><b>Closing balance</b></td><td></td><td></td><td class="n"><b>${money(s.closing)} ${side(s.closing)}</b></td></tr></tbody></table>${s.upi ? `<p>Pay by UPI: <b>${h(s.upi)}</b></p>` : ""}${s.phone ? `<p>Questions? Call ${h(s.phone)}</p>` : ""}</div>`;
  }
  document.addEventListener("click", async (e) => {
    const t = e.target.closest("[data-x]"); if (!t) return; const d = t.dataset.x;
    if (!/^p(bills|items|share|print|copy|withdraw)$/.test(d)) return;
    const kind = kindOf();
    if (d === "pprint") return X.printDoc(stmtPrintHtml());
    if (d === "pbills") return guarded("Reading pending bills from Tally. This can take a little while.", async () => {
      const side = kind === "creditor" ? "pay" : "recv", T0 = PX.billsAt[side];
      if (!T0 || Date.now() - T0 > 600000) { PX.billsAll[side] = F.parseBills(await A.api(F.billsReq(S.company, side), 90000)); PX.billsAt[side] = Date.now(); }
    });
    if (d === "pitems") return guarded("Reading this party's items from Tally…", async () => { PX.items = F.itemTotals(F.parseItems(await A.api(F.itemsReq(S.company, D.led, D.fy.from, D.fy.to), 90000))); });
    if (d === "pshare") return guarded("Making the link…", async () => {
      if (!S.cloud) throw new Error("Statement links need the online version of Desk (desk.sravantix.com), so the customer can open them.");
      const r = await A.apiJ("/api/share/create", { company: S.company, days: 30, snapshot: stmtSnapshot() });
      PX.share = { url: location.origin + r.path, exp: r.exp }; try { PX.links = await A.apiJ("/api/share"); } catch {}
    });
    if (d === "pcopy" && PX.share) { try { await navigator.clipboard.writeText(PX.share.url); PX.msg = "Link copied."; } catch { PX.msg = "Press and hold the link to copy it."; } A.rerender(); }
    if (d === "pwithdraw") return guarded("Withdrawing…", async () => { await A.apiJ("/api/share/revoke", { token: t.dataset.t }); PX.links = await A.apiJ("/api/share"); PX.share = null; PX.msg = "The link no longer works."; });
  });
  document.addEventListener("click", async (e) => { const t = e.target.closest("[data-x='pshare']"); if (t && S.cloud && !PX.links) { try { PX.links = await A.apiJ("/api/share"); } catch {} } }, true);

  /* voucher view: every ledger line of one voucher, with a print */
  function findVoucher(key) { const [date, type, no] = key.split("|"); return D.vouchers.find((v) => v.date === date && v.type === type && String(v.number) === no && !v.cancelled) || D.vouchers.find((v) => v.date === date && v.type === type && String(v.number) === no); }
  function voucherHtml(v, forPrint) {
    const flip = D.ledgers.flipped ? -1 : 1, E = v.entries.map((e) => ({ l: e.ledger, a: e.amount * flip })), dr = E.filter((e) => e.a < 0), cr = E.filter((e) => e.a > 0), tot = dr.reduce((s, e) => s - e.a, 0);
    const title = ({ Sales: "Sales invoice", Purchase: "Purchase bill", Receipt: "Receipt", Payment: "Payment voucher", Journal: "Journal voucher", Contra: "Contra voucher", "Credit Note": "Credit note", "Debit Note": "Debit note" })[v.type] || v.type;
    const rows = E.map((e) => `<tr><td>${h(e.l)}</td><td class="n">${e.a < 0 ? money(e.a) : ""}</td><td class="n">${e.a > 0 ? money(e.a) : ""}</td></tr>`).join("");
    const inner = `<div class="pdoc"><h2>${h(A.biz().name || A.coName())}</h2><div><b>${h(title)}</b> ${v.number ? "#" + h(v.number) : ""} · ${h(dmy(v.date))}</div>${v.reference ? `<div class="dim">Reference ${h(v.reference)}</div>` : ""}
      <table class="pt"><thead><tr><th>Particulars</th><th class="n">Debit</th><th class="n">Credit</th></tr></thead><tbody>${rows}<tr><td><b>Total</b></td><td class="n"><b>${money(tot)}</b></td><td class="n"><b>${money(tot)}</b></td></tr></tbody></table>
      <p><b>Amount in words:</b> ${h(F.inWords(tot))}</p>${v.narration ? `<p>Narration: ${h(v.narration)}</p>` : ""}${v.type === "Sales" ? '<p class="dim">Item details, HSN and tax rates are kept in the sales entry in Tally. This sheet shows the accounting lines.</p>' : ""}<div class="sig">Authorised signatory</div></div>`;
    return forPrint ? inner : inner;
  }
  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-vch]"); if (t) {
      e.preventDefault(); e.stopPropagation(); const v = findVoucher(t.dataset.vch); if (!v) return;
      let m = $("#xmodal"); if (!m) { m = document.createElement("div"); m.id = "xmodal"; document.body.appendChild(m); }
      m.className = "xmodal"; m.innerHTML = `<div class="xbox"><div class="xbar"><b>Voucher</b><span><button class="btn" data-xm="print" type="button">Print</button><button class="btn" data-xm="share" type="button">Share</button><button class="btn" data-xm="close" type="button">Close</button></span></div><div class="xbody">${voucherHtml(v)}</div></div>`; m.dataset.key = t.dataset.vch; m.hidden = false; return;
    }
    const b = e.target.closest("[data-xm]"); if (!b) return; const m = $("#xmodal"); if (!m) return;
    if (b.dataset.xm === "close") { m.hidden = true; m.innerHTML = ""; return; }
    const v = findVoucher(m.dataset.key); if (!v) return;
    if (b.dataset.xm === "print") X.printDoc(voucherHtml(v, true));
    if (b.dataset.xm === "share") { const flip = D.ledgers.flipped ? -1 : 1, tot = v.entries.filter((x) => x.amount * flip < 0).reduce((s, x) => s - x.amount * flip, 0); X.shareText("Voucher", `${A.biz().name || A.coName()} · ${v.type} ${v.number ? "#" + v.number : ""} · ${dmy(v.date)}\n${v.entries.map((x) => x.ledger).slice(0, 3).join(", ")}\nAmount ${money(tot)} (${F.inWords(tot)})${v.narration ? "\n" + v.narration : ""}`); }
  }, true);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") { const m = $("#xmodal"); if (m && !m.hidden) { m.hidden = true; m.innerHTML = ""; } } });
})();

/* ====================================================================== Ledger Match, GST Guard */
(() => {
  "use strict";
  const A = window.AD, X = window.__ext, { h, S, D, C, R, money, lakh, today, dmy, MN, VIEWS } = A, F = window.Fin, $ = A.$;

  /* ---------- Ledger Match: their copy of our account against ours ---------- */
  const LM = { party: "", file: "", theirs: null, res: null, cross: true, days: 10, tab: "theirs", busy: false, err: "", ours: [], range: "" };
  function lmOurs() {
    const st = R.statement(LM.party, D.ledgers, D.vouchers, "0000-01-01", "9999-12-31"); if (!st) return null;
    const ds = LM.theirs.rows.map((r) => r.date).sort(), lo = X.dayAdd(ds[0], -20), hi = X.dayAdd(ds[ds.length - 1], 20);
    LM.range = `${ds[0]} to ${ds[ds.length - 1]}`;
    return st.lines.filter((l) => l.date >= lo && l.date <= hi).map((l) => ({ date: l.date, debit: l.debit, credit: l.credit, number: l.number, narration: l.narration, type: l.type }));
  }
  function lmRun() {
    LM.res = null; LM.err = "";
    if (!LM.theirs || !LM.party) return;
    const ours = lmOurs(); if (!ours) { LM.err = "That party was not found in your ledgers."; return; }
    LM.ours = ours; LM.res = F.ledgerMatch(ours, LM.theirs.rows, { days: LM.days, cross: LM.cross });
  }
  async function lmFile(file) {
    LM.err = ""; LM.busy = true; LM.res = null; A.rerender();
    try {
      await A.loadXlsx(); const buf = await file.arrayBuffer(), wb = XLSX.read(buf, { type: "array", raw: true }); let parsed = null, last = null;
      for (const n of wb.SheetNames) { try { const rows = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: "" }), p = C.parseStatement(rows); if (p.rows.length) { parsed = F.theirColumns(rows, p.headerRow, p); break; } } catch (e) { last = e; } }
      if (!parsed) throw last || new Error("No entries found in this file.");
      LM.theirs = parsed; LM.file = file.name; lmRun();
    } catch (e) { LM.err = e.message; LM.theirs = null; }
    LM.busy = false; A.rerender();
  }
  const lmRow = (date, type, no, narr, amt, side, extra) => `<div class="rw"><div><b>${h(narr || type || "")}</b><small>${h(dmy(date))}${no ? " · " + h(no) : ""}${extra ? " · " + extra : ""}</small></div><div class="r"><b>${money(amt)}</b><small>${side}</small></div></div>`;
  function vLm() {
    const names = D.ledgers.rows.filter((r) => r.kind === "debtor" || r.kind === "creditor").map((r) => r.name), r = LM.res;
    const head = `${A.stamp()}<h3 style="font-size:20px;color:var(--tx);margin:6px 0 2px">Ledger Match</h3><div class="dim">Upload the party's copy of your account (Excel or CSV) and see what is in their books but not yours, and the other way round.</div>
      <label>Party<input id="lmparty" list="lmnames" placeholder="Start typing the ledger name" value="${h(LM.party)}"><datalist id="lmnames">${names.map((n) => `<option value="${h(n)}"></option>`).join("")}</datalist></label>
      <label>Their statement<input type="file" id="lmfile" accept=".xlsx,.xls,.csv,.txt"></label>
      <label class="chk"><input type="checkbox" id="lmcross" ${LM.cross ? "checked" : ""}> This is their copy of my account (their debit is my credit)</label>
      <label>Dates may differ by up to (days)<input id="lmdays" inputmode="numeric" value="${LM.days}" style="max-width:120px"></label>${LM.busy ? '<div class="dim">Reading the file…</div>' : ""}${X.err(LM.err)}`;
    if (!LM.theirs) return head + X.note("Their statement needs a Date column, a Particulars or Narration column and Debit and Credit columns. A column with their voucher or invoice number helps matching.");
    if (!r) return head;
    const t = r.totals, tabs = [["theirs", `In their books only ${t.onlyTheirs}`], ["ours", `In yours only ${t.onlyOurs}`], ["near", `Close, amount differs ${r.near.length}`], ["ok", `Matched ${t.matched}`]];
    const body = LM.tab === "theirs" ? r.onlyTheirs.map((x) => lmRow(x.date, "", x.no || x.ref, x.narr, x.dr || x.cr, LM.cross ? (x.dr ? "they billed you" : "they received") : (x.dr ? "Dr" : "Cr"))).join("")
      : LM.tab === "ours" ? r.onlyOurs.map((x) => lmRow(x.date, x.type, x.number, x.narration, x.debit || x.credit, x.debit ? "Dr in yours" : "Cr in yours")).join("")
      : LM.tab === "near" ? r.near.map((x) => `<div class="rw"><div><b>${h(x.ours.narration || x.ours.type)}</b><small>${h(dmy(x.ours.date))} · yours ${money(x.ours.debit || x.ours.credit)} · theirs ${money(x.theirs.dr || x.theirs.cr)}</small></div><div class="r"><b class="${x.diff > 0 ? "dr-c" : "cr-c"}">${x.diff > 0 ? "+" : "-"}${money(x.diff)}</b><small>difference</small></div></div>`).join("")
      : r.matched.map((x) => lmRow(x.ours.date, x.ours.type, x.ours.number, x.ours.narration, x.ours.debit || x.ours.credit, "by " + x.how, x.dateDiff ? x.dateDiff + " day" + (x.dateDiff === 1 ? "" : "s") + " apart" : "")).join("");
    const gap = LM.cross ? Math.round((t.onlyTheirsDr - t.onlyTheirsCr - (t.onlyOursCr - t.onlyOursDr)) * 100) / 100 : 0;
    return `${head}<div class="dim">${h(LM.file)} · ${t.theirs} lines in their file, ${t.ours} in your books for ${h(LM.range.replace(" to ", " to "))}</div>
      <div class="kpis"><div class="kpi"><small>Matched</small><b class="cr-c">${t.matched}</b></div><div class="kpi"><small>Only in their books</small><b class="${t.onlyTheirs ? "dr-c" : ""}">${t.onlyTheirs}</b><small>${money(t.onlyTheirsDr + t.onlyTheirsCr)}</small></div><div class="kpi"><small>Only in yours</small><b class="${t.onlyOurs ? "dr-c" : ""}">${t.onlyOurs}</b><small>${money(t.onlyOursDr + t.onlyOursCr)}</small></div><div class="kpi"><small>Close but different</small><b>${r.near.length}</b></div></div>
      ${LM.cross && (t.onlyTheirs || t.onlyOurs) ? `<div class="card" style="padding:12px"><div class="dim" style="margin:0">If every line left over is real, they show <b>${money(Math.abs(gap))}</b> ${gap >= 0 ? "more owed by you" : "less owed by you"} than your books.</div></div>` : ""}
      <div class="exb"><button class="btn" data-x="lmcsv" type="button">Excel</button><button class="btn" data-print="1" type="button">PDF</button></div>${X.chips(tabs, LM.tab, "data-lmtab")}
      <div class="card">${body || '<div class="rw"><div class="hint">Nothing here.</div></div>'}</div>
      ${X.note("Lines are matched by voucher or invoice number first, then by amount and date, then by amount alone. Check each left-over line before you make an entry. Desk does not post anything from this screen.")}`;
  }
  VIEWS.lmatch = vLm;
  document.addEventListener("change", (e) => {
    const t = e.target;
    if (t.id === "lmfile" && t.files[0]) { LM.party = LM.party || ($("#lmparty") || {}).value || ""; lmFile(t.files[0]); }
    if (t.id === "lmparty") { LM.party = t.value; lmRun(); A.rerender(); }
    if (t.id === "lmcross") { LM.cross = t.checked; lmRun(); A.rerender(); }
    if (t.id === "lmdays") { LM.days = Math.max(0, Math.min(90, Number(t.value) || 10)); lmRun(); A.rerender(); }
  });
  document.addEventListener("click", (e) => {
    const t = e.target; if (t.dataset && t.dataset.lmtab) { LM.tab = t.dataset.lmtab; A.rerender(); return; }
    if (t.closest("[data-x='lmcsv']") && LM.res) {
      const r = LM.res, rows = [];
      r.matched.forEach((x) => rows.push(["Matched (" + x.how + ")", x.ours.date, x.ours.number, x.ours.narration, x.ours.debit || x.ours.credit, x.ours.debit ? "Dr" : "Cr", x.theirs.date, x.theirs.no || "", x.theirs.dr || x.theirs.cr]));
      r.onlyTheirs.forEach((x) => rows.push(["Only in their books", "", "", "", "", "", x.date, x.no || x.ref || "", x.dr || x.cr, x.narr]));
      r.onlyOurs.forEach((x) => rows.push(["Only in your books", x.date, x.number, x.narration, x.debit || x.credit, x.debit ? "Dr" : "Cr", "", "", ""]));
      A.csv("ledger-match-" + LM.party.replace(/[^A-Za-z0-9]+/g, "-").slice(0, 30), ["Result", "Your date", "Your no.", "Your narration", "Your amount", "Dr/Cr", "Their date", "Their no.", "Their amount", "Their narration"], rows);
    }
  });

  /* ---------- GST Guard ---------- */
  const GGK = () => "adm_gg_" + (S.company || "");
  const GG = { filed: null, msg: "", err: "" };
  const ggLoad = () => { if (GG.filed === null || GG.co !== S.company) { GG.filed = A.ls.get(GGK(), []); GG.co = S.company; } return GG.filed; };
  const ggSave = () => A.ls.set(GGK(), GG.filed);
  const KN = { "1": "GSTR-1", "3B": "GSTR-3B", "2B": "GSTR-2B" };
  const lbl = (p) => MN[+p.slice(5) - 1] + " " + p.slice(2, 4);
  function vGuard() {
    const filed = ggLoad(), books = window.GstBooks.monthly(D.ledgers, D.vouchers || [], D.fy, S.cfg || {}).rows.filter((r) => r.month <= today().slice(0, 7)), g = F.guard(books, filed), rows = g.rows.filter((r) => r.books && (r.books.tax || r.books.taxable || r.books.itc) || r.g1 || r.g3b || r.g2b);
    const c = (v) => (v == null ? '<span class="dim">·</span>' : Math.round(v).toLocaleString("en-IN"));
    return `${A.stamp()}<h3 style="font-size:20px;color:var(--tx);margin:6px 0 2px">GST Guard</h3><div class="dim">Put your books beside what was filed. Download the JSON files from the GST portal yourself and add them here. Desk never signs in to the portal.</div>
      <label>Add GSTR-1, GSTR-3B or GSTR-2B (JSON, one or many)<input type="file" id="ggfile" accept=".json,application/json" multiple></label>${X.err(GG.err)}${GG.msg ? `<div class="dim">${h(GG.msg)}</div>` : ""}
      ${filed.length ? `<div class="range">${filed.slice().sort((a, b) => (a.period < b.period ? -1 : 1)).map((f) => `<button type="button" data-x="ggdel" data-k="${h(f.kind + "|" + f.period)}" title="Remove">${KN[f.kind]} ${h(f.period ? lbl(f.period) : "?")} ✕</button>`).join("")}</div>` : ""}
      <div class="kpis"><div class="kpi"><small>Months checked</small><b>${rows.length}</b></div><div class="kpi"><small>Months with a difference</small><b class="${g.flagged ? "dr-c" : "cr-c"}">${g.flagged}</b></div></div>
      <div class="card" style="overflow-x:auto"><table class="gt"><thead><tr><th>Month</th><th class="n">Books tax</th><th class="n">GSTR-1 tax</th><th class="n">GSTR-3B tax</th><th class="n">Books ITC</th><th class="n">3B ITC</th><th class="n">2B ITC</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${h(lbl(r.period))}</td><td class="n">${c(r.books && r.books.tax)}</td><td class="n">${c(r.g1 && r.g1.tax)}</td><td class="n">${c(r.g3b && r.g3b.tax)}</td><td class="n">${c(r.books && r.books.itc)}</td><td class="n">${c(r.g3b && r.g3b.itc)}</td><td class="n">${c(r.g2b && r.g2b.itc)}</td></tr>${r.flags.map((f) => `<tr class="gflag ${f.sev}"><td colspan="7"><b>${h(f.code)}</b> ${h(f.text)}</td></tr>`).join("")}`).join("") || '<tr><td colspan="7" class="dim">No months yet.</td></tr>'}</tbody></table></div>
      <div class="exb"><button class="btn" data-x="ggcsv" type="button">Excel</button><button class="btn" data-print="1" type="button">PDF</button></div>
      ${X.note("Books come from your GST ledgers (the same ones the GST tab reads). 88C compares the tax in GSTR-1 with GSTR-3B. 88D compares the credit claimed in GSTR-3B with GSTR-2B. These are checks to look at before the portal does. They are not advice, so talk to your CA before you act. The file layout follows the portal's JSON; if a file is not recognised, tell us and send a sample with the figures hidden.")}`;
  }
  VIEWS.guard = vGuard;
  document.addEventListener("change", async (e) => {
    if (e.target.id !== "ggfile") return; const files = [...e.target.files]; GG.err = ""; GG.msg = ""; const filed = ggLoad(); let added = 0;
    for (const f of files) { try { const r = F.parseReturn(await f.text()); if (!r.period) throw new Error("no return period in the file"); const i = filed.findIndex((x) => x.kind === r.kind && x.period === r.period); if (i >= 0) filed[i] = r; else filed.push(r); added++; } catch (er) { GG.err = (GG.err ? GG.err + " " : "") + f.name + ": " + er.message; } }
    if (added) { ggSave(); GG.msg = `${added} file${added === 1 ? "" : "s"} added.`; } A.rerender();
  });
  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-x]"); if (!t) return;
    if (t.dataset.x === "ggdel") { const [k, p] = t.dataset.k.split("|"); GG.filed = ggLoad().filter((f) => !(f.kind === k && f.period === p)); ggSave(); A.rerender(); }
    if (t.dataset.x === "ggcsv") { const books = window.GstBooks.monthly(D.ledgers, D.vouchers || [], D.fy, S.cfg || {}).rows, g = F.guard(books, ggLoad()); A.csv("gst-guard", ["Month", "Books tax", "GSTR-1 tax", "GSTR-3B tax", "Books ITC", "GSTR-3B ITC", "GSTR-2B ITC", "Notes"], g.rows.map((r) => [r.period, r.books ? r.books.tax : "", r.g1 ? r.g1.tax : "", r.g3b ? r.g3b.tax : "", r.books ? r.books.itc : "", r.g3b ? r.g3b.itc : "", r.g2b ? r.g2b.itc : "", r.flags.map((f) => f.text).join(" | ")])); }
  });
})();

/* ====================================================================== CRM: leads and quotations */
(() => {
  "use strict";
  const A = window.AD, X = window.__ext, { h, S, D, C, money, lakh, today, dmy, VIEWS } = A, F = window.Fin, O = window.Ops, $ = A.$;
  const CR = { d: null, sub: "leads", f: "all", id: "", fm: "", ed: null, qd: null, qv: "", msg: "", err: "", q: "" };
  const STAGES = ["New", "Contacted", "Site visit", "Negotiation", "Won", "Lost"], SOURCES = ["Walk-in", "Website", "IndiaMART", "Referral", "Hoarding or ad", "Social media", "Phone call", "Other"], TEMPS = [["hot", "Hot"], ["warm", "Warm"], ["cold", "Cold"]];
  const load = async () => { CR.d = await A.apiJ("/api/crm"); CR.err = ""; };
  A.loaders.crm = async () => { try { await load(); } catch (e) { CR.err = e.message; } };
  async function post(path, body, msg) { try { const r = await A.apiJ(path, body); await load(); CR.err = ""; CR.msg = msg || ""; return r; } catch (e) { CR.err = e.message; CR.msg = ""; return null; } finally { A.rerender(); } }
  const leadOf = (id) => ((CR.d && CR.d.leads) || []).find((l) => l.id === id);
  const quoteOf = (id) => ((CR.d && CR.d.quotes) || []).find((q) => q.id === id);
  const tcls = (t) => (t === "hot" ? "bad" : t === "warm" ? "warn" : "info");
  const nextTag = (l) => (l.next ? `<span class="${l.next < today() ? "dr-c" : l.next === today() ? "warn-c" : ""}">${l.next < today() ? "overdue " : l.next === today() ? "today " : ""}${h(dmy(l.next))}</span>` : "no call-back set");
  const idx = (n) => `<input type="hidden" id="${n}">`;

  function leadCard(l) { return `<div class="rw tap" data-x="copen" data-id="${h(l.id)}"><div><b>${h(l.name)}</b><small>${h([l.interest, l.phone].filter(Boolean).join(" · ") || "no details")}</small><small>Call-back: ${nextTag(l)} · ${h(l.owner || "")}</small></div><div class="r"><span class="tb ${l.stage === "Won" ? "ok" : l.stage === "Lost" ? "" : "info"}">${h(l.stage)}</span><small><span class="tb ${tcls(l.temp)}">${h(l.temp || "warm")}</span></small>${l.budget ? `<small>${lakh(l.budget)}</small>` : ""}</div></div>`; }
  function vList() {
    const L = O.leadOrder(CR.d.leads, today()), st = O.leadStats(CR.d.leads, today()), q = CR.q.toLowerCase().trim(), t = today();
    const fl = L.filter((l) => (CR.f === "all" || (CR.f === "due" && l.stage !== "Won" && l.stage !== "Lost" && l.next && l.next <= t) || (CR.f === "hot" && l.temp === "hot" && l.stage !== "Won" && l.stage !== "Lost") || l.stage === CR.f) && (!q || (l.name + " " + (l.phone || "") + " " + (l.interest || "")).toLowerCase().includes(q)));
    return `<div class="kpis"><div class="kpi"><small>Open leads</small><b>${st.open}</b></div><div class="kpi"><small>Call-backs due</small><b class="${st.due ? "dr-c" : ""}">${st.due}</b></div><div class="kpi"><small>Hot</small><b>${st.hot}</b></div><div class="kpi"><small>Pipeline</small><b>${lakh(st.pipeline)}</b><small>${st.rate}% won</small></div></div>
      <input id="crq" placeholder="Search name, phone or plot" value="${h(CR.q)}">${X.chips([["all", "All"], ["due", "Due " + st.due], ["hot", "Hot"]].concat(STAGES.map((s) => [s, s])), CR.f, "data-cf")}
      <div class="card">${fl.map(leadCard).join("") || '<div class="rw"><div class="hint">No leads here. Tap Add lead to start.</div></div>'}</div>`;
  }
  function vForm() {
    const l = CR.ed || {};
    return `<div class="card" style="padding:12px;border:2px solid var(--acc)"><b>${l.id ? "Edit lead" : "New lead"}</b>
      <label>Name<input id="cl_name" value="${h(l.name || "")}" placeholder="Buyer or enquirer"></label>
      <div class="row2"><label>Phone<input id="cl_phone" inputmode="tel" value="${h(l.phone || "")}"></label><label>Source<select id="cl_src">${SOURCES.map((s) => `<option ${s === (l.source || "Walk-in") ? "selected" : ""}>${s}</option>`).join("")}</select></label></div>
      <label>Looking for<input id="cl_int" value="${h(l.interest || "")}" placeholder="e.g. 30x40 east-facing plot"></label>
      <div class="row2"><label>Budget ₹<input id="cl_bud" inputmode="decimal" value="${l.budget || ""}"></label><label>How warm<select id="cl_temp">${TEMPS.map(([k, n]) => `<option value="${k}" ${k === (l.temp || "warm") ? "selected" : ""}>${n}</option>`).join("")}</select></label></div>
      <div class="row2"><label>Call back on<input type="date" id="cl_next" value="${h(l.next || "")}"></label>${CR.d.boss ? `<label>Handled by<input id="cl_owner" value="${h(l.owner || CR.d.me)}"></label>` : "<div></div>"}</div>
      ${l.id ? "" : `<label>First note<input id="cl_note" placeholder="What they said"></label>`}
      <div class="row2" style="margin-top:8px"><button class="btn" data-x="cback" type="button">Cancel</button><button class="btn primary" data-x="csave" type="button">Save</button></div></div>`;
  }
  function vLead(l) {
    const qs = CR.d.quotes.filter((x) => x.leadId === l.id).sort((a, b) => b.at - a.at), digits = String(l.phone || "").replace(/\D/g, "");
    return `<button class="btn" data-x="cback" type="button">← Leads</button>
      <div class="sthead"><div><h3 style="color:var(--tx);font-size:20px;margin:6px 0 0">${h(l.name)}</h3><div class="dim">${h([l.interest, l.source].filter(Boolean).join(" · "))}</div></div><div class="stbal"><b>${l.budget ? lakh(l.budget) : ""}</b><small>${h(l.owner || "")}</small></div></div>
      <div class="range">${digits ? `<a class="btn" style="text-decoration:none" href="tel:${h(l.phone)}">Call</a><a class="btn" style="text-decoration:none" target="_blank" rel="noopener" href="${h(X.waLink(l.phone, "Hello " + l.name + ", this is " + X.coLabel() + "."))}">WhatsApp</a>` : ""}<button class="btn" data-x="cedit" data-id="${h(l.id)}" type="button">Edit</button><button class="btn primary" data-x="cquote" data-id="${h(l.id)}" type="button">Make quotation</button></div>
      <div class="card" style="padding:12px"><div class="dim" style="margin:0 0 6px">Stage</div>${X.chips(STAGES.map((s) => [s, s]), l.stage, "data-cstage")}<div class="dim" style="margin:8px 0 6px">How warm</div>${X.chips(TEMPS, l.temp || "warm", "data-ctemp")}
        <div class="row2" style="margin-top:8px"><label>Call back on<input type="date" id="cnext" value="${h(l.next || "")}"></label><div style="align-self:end"><button class="btn" data-x="cnextsave" data-id="${h(l.id)}" type="button">Save date</button></div></div></div>
      ${l.stage === "Won" ? `<div class="card" style="padding:12px"><b>${l.party ? "In your books as " + h(l.party) : "Add to your books"}</b>${l.party ? "" : `<div class="dim" style="margin:4px 0 8px">Creates a plain party ledger under Sundry Debtors, with just the name. Add the GSTIN and address in Tally yourself.</div><button class="btn primary" data-x="cparty" data-id="${h(l.id)}" type="button">Create party ledger</button>`}</div>` : ""}
      <h3>Notes</h3><div class="row2"><label style="grid-column:1/-1">Add a note<input id="cnote" placeholder="What happened or what is next"></label></div><button class="btn" data-x="cnotesave" data-id="${h(l.id)}" type="button">Add note</button>
      <div class="card" style="margin-top:8px">${(l.log || []).slice().reverse().map((x) => `<div class="rw"><div>${h(x.text)}<small>${h(x.by)} · ${h(new Date(x.at * 1000).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }))}</small></div></div>`).join("")}</div>
      <h3>Quotations</h3><div class="card">${qs.map(quoteRow).join("") || '<div class="rw"><div class="hint">None yet.</div></div>'}</div>${CR.d.boss ? `<div style="margin-top:14px"><button class="btn" data-x="cdel" data-id="${h(l.id)}" type="button">Delete this lead</button></div>` : ""}`;
  }
  const quoteRow = (q) => `<div class="rw tap" data-x="cqview" data-id="${h(q.id)}"><div><b>${h(q.no)}</b><small>${h(q.party)} · ${h(dmy(q.date))}${q.valid ? " · valid till " + h(dmy(q.valid)) : ""}</small></div><div class="r"><b>${money(q.total)}</b><small><span class="tb ${q.status === "Accepted" || q.status === "Converted" ? "ok" : q.status === "Rejected" ? "bad" : O.quoteExpired(q, today()) ? "warn" : "info"}">${O.quoteExpired(q, today()) ? "Expired" : h(q.status)}</span></small></div></div>`;
  function vQuotes() { const qs = CR.d.quotes.slice().sort((a, b) => b.at - a.at); return `<div class="card">${qs.map(quoteRow).join("") || '<div class="rw"><div class="hint">No quotations yet. Open a lead and tap Make quotation.</div></div>'}</div>${X.note("A quotation is frozen once made, so the number and the figures always match what the customer got. To change it, make a new one.")}`; }

  function syncQd() { const d = CR.qd; if (!d) return; d.party = X.val("qd_party") || d.party; d.valid = X.val("qd_valid"); d.note = X.val("qd_note"); d.lines = d.lines.map((l, i) => ({ desc: ($("#ql_d" + i) || { value: l.desc }).value, qty: ($("#ql_q" + i) || { value: l.qty }).value, unit: ($("#ql_u" + i) || { value: l.unit }).value, rate: ($("#ql_r" + i) || { value: l.rate }).value, gst: ($("#ql_g" + i) || { value: l.gst }).value })); }
  function vQuoteForm() {
    const d = CR.qd, T = O.quoteTotals(d.lines.map((l) => ({ desc: l.desc, qty: Number(l.qty) || 0, rate: Number(l.rate) || 0, gst: Number(l.gst) || 0 })));
    return `<div class="card" style="padding:12px;border:2px solid var(--acc)"><b>New quotation</b>
      <div class="row2"><label>For<input id="qd_party" value="${h(d.party)}"></label><label>Valid till<input type="date" id="qd_valid" value="${h(d.valid)}"></label></div>
      ${d.lines.map((l, i) => `<div class="qline"><label>Item or plot<input id="ql_d${i}" value="${h(l.desc)}" placeholder="e.g. Plot 12, 30x40"></label><div class="row2"><label>Qty<input id="ql_q${i}" inputmode="decimal" value="${h(l.qty)}"></label><label>Unit<input id="ql_u${i}" value="${h(l.unit)}" placeholder="sq ft"></label></div><div class="row2"><label>Rate ₹<input id="ql_r${i}" inputmode="decimal" value="${h(l.rate)}"></label><label>GST %<input id="ql_g${i}" inputmode="decimal" value="${h(l.gst)}"></label></div>${d.lines.length > 1 ? `<button class="btn" data-x="cqdel" data-i="${i}" type="button">Remove line</button>` : ""}</div>`).join("")}
      <button class="btn" data-x="cqline" type="button">+ Add a line</button>
      <label>Terms or note<textarea id="qd_note" rows="2" placeholder="e.g. 10% booking amount, balance in 30 days">${h(d.note)}</textarea></label>
      <div class="hrow"><span>Taxable</span><b id="qt_tax">${money(T.taxable)}</b></div><div class="hrow"><span>GST</span><b id="qt_gst">${money(T.gst)}</b></div><div class="hrow"><span><b>Total</b></span><b id="qt_tot">${money(T.total)}</b></div>
      <div class="row2" style="margin-top:8px"><button class="btn" data-x="cqcancel" type="button">Cancel</button><button class="btn primary" data-x="cqsave" type="button">Save quotation</button></div></div>`;
  }
  function quoteDoc(q) {
    const T = O.quoteTotals(q.lines), b = A.biz();
    return `<div class="pdoc"><h2>${h(b.name || A.coName())}</h2>${b.address ? `<div class="dim">${h(b.address)}${b.phone ? " · " + h(b.phone) : ""}</div>` : ""}<h2 style="margin-top:14px">Quotation ${h(q.no)}</h2><div>Date ${h(dmy(q.date))}${q.valid ? " · Valid till " + h(dmy(q.valid)) : ""}</div><div style="margin:8px 0">To: <b>${h(q.party)}</b></div>
      <table class="pt"><thead><tr><th>#</th><th>Description</th><th class="n">Qty</th><th class="n">Rate</th><th class="n">GST</th><th class="n">Amount</th></tr></thead><tbody>${T.rows.map((r, i) => `<tr><td>${i + 1}</td><td>${h(r.desc)}</td><td class="n">${h(r.qty)} ${h(r.unit || "")}</td><td class="n">${money(r.rate)}</td><td class="n">${r.gst ? r.gst + "%" : "-"}</td><td class="n">${money(r.amount + r.gstAmt)}</td></tr>`).join("")}
      <tr><td></td><td colspan="4">Taxable value</td><td class="n">${money(T.taxable)}</td></tr><tr><td></td><td colspan="4">GST</td><td class="n">${money(T.gst)}</td></tr><tr><td></td><td colspan="4"><b>Total</b></td><td class="n"><b>${money(T.total)}</b></td></tr></tbody></table>
      <p><b>In words:</b> ${h(F.inWords(T.total))}</p>${q.note ? `<p>${h(q.note)}</p>` : ""}${b.terms ? `<p class="dim">${h(b.terms)}</p>` : ""}<div class="sig">Authorised signatory</div></div>`;
  }
  function vQuoteView(q) {
    const lead = leadOf(q.leadId), exp = O.quoteExpired(q, today());
    return `<button class="btn" data-x="cqback" type="button">← Back</button><div class="sthead"><div><h3 style="color:var(--tx);font-size:20px;margin:6px 0 0">${h(q.no)}</h3><div class="dim">${h(q.party)} · ${h(dmy(q.date))}</div></div><div class="stbal"><b>${money(q.total)}</b><small>${exp ? "expired" : h(q.status)}</small></div></div>
      <div class="exb"><button class="btn" data-x="cqprint" data-id="${h(q.id)}" type="button">Print or PDF</button><button class="btn" data-x="cqshare" data-id="${h(q.id)}" type="button">Share</button></div>
      <div class="card" style="padding:12px"><div class="dim" style="margin:0 0 6px">Outcome</div>${X.chips([["Sent", "Sent"], ["Accepted", "Accepted"], ["Rejected", "Rejected"]], q.status, "data-cqs")}</div>
      <div class="card">${q.lines.map((l) => `<div class="rw"><div><b>${h(l.desc)}</b><small>${h(l.qty)} ${h(l.unit || "")} × ${money(l.rate)}${l.gst ? " + " + l.gst + "% GST" : ""}</small></div><div class="r">${money(l.qty * l.rate * (1 + (l.gst || 0) / 100))}</div></div>`).join("")}<div class="hrow"><span><b>Total</b></span><b>${money(q.total)}</b></div></div>
      ${q.status === "Accepted" ? `<div class="card" style="padding:12px"><b>Turn this into a sales order</b><div class="dim" style="margin:4px 0 8px">Needs the party in your books and every line to be a stock item in Tally with the same name. Plots and fees that are not stock items are booked as invoices in Entry instead.</div><button class="btn primary" data-x="cqorder" data-id="${h(q.id)}" type="button">Make sales order</button></div>` : ""}
      ${lead ? `<button class="btn" data-x="copen" data-id="${h(lead.id)}" type="button">Open lead: ${h(lead.name)}</button>` : ""}`;
  }
  function vCrm() {
    if (CR.err && !CR.d) return `<div class="warn bad">${h(CR.err)}</div>`; if (!CR.d) return `<div class="dim">Loading…</div>`;
    const head = `<h3 style="font-size:20px;color:var(--tx);margin:6px 0 2px">CRM</h3><div class="dim">Enquiries, call-backs and quotations.${CR.d.boss ? "" : " You see your own leads."}</div>${X.err(CR.err)}${X.ok(CR.msg)}`;
    if (CR.qd) return head + vQuoteForm();
    if (CR.qv && quoteOf(CR.qv)) return head + vQuoteView(quoteOf(CR.qv));
    if (CR.fm === "lead") return head + vForm();
    if (CR.id && leadOf(CR.id)) return head + vLead(leadOf(CR.id));
    return `${head}<div class="exb"><button class="btn primary" data-x="cadd" type="button">+ Add lead</button><button class="btn" data-x="ccsv" type="button">Excel</button></div>${X.chips([["leads", "Leads"], ["quotes", "Quotations"]], CR.sub, "data-csub")}${CR.sub === "leads" ? vList() : vQuotes()}`;
  }
  VIEWS.crm = vCrm;

  document.addEventListener("click", async (e) => {
    const t = e.target, x = t.closest("[data-x]"), d = x ? x.dataset.x : "";
    if (t.dataset && t.dataset.csub) { CR.sub = t.dataset.csub; A.rerender(); return; }
    if (t.dataset && t.dataset.cf) { CR.f = t.dataset.cf; A.rerender(); return; }
    if (t.dataset && t.dataset.cstage) { const l = leadOf(CR.id); if (!l || l.stage === t.dataset.cstage) return; let reason = ""; if (t.dataset.cstage === "Lost") { reason = prompt("Why was it lost? (optional)") || ""; } await post("/api/crm/lead", { id: l.id, name: l.name, stage: t.dataset.cstage, reason, phone: l.phone, source: l.source, interest: l.interest, budget: l.budget, temp: l.temp, next: l.next }); return; }
    if (t.dataset && t.dataset.ctemp) { const l = leadOf(CR.id); if (!l) return; await post("/api/crm/lead", { id: l.id, name: l.name, stage: l.stage, phone: l.phone, source: l.source, interest: l.interest, budget: l.budget, temp: t.dataset.ctemp, next: l.next }); return; }
    if (t.dataset && t.dataset.cqs) { const q = quoteOf(CR.qv); if (q) await post("/api/crm/quote/status", { id: q.id, status: t.dataset.cqs }); return; }
    if (!x || !/^c[a-z]+$/.test(d)) return;
    if (d === "cadd") { CR.fm = "lead"; CR.ed = null; return A.rerender(); }
    if (d === "cedit") { CR.fm = "lead"; CR.ed = leadOf(x.dataset.id); return A.rerender(); }
    if (d === "cback") { CR.fm = ""; CR.ed = null; CR.id = ""; CR.msg = ""; return A.rerender(); }
    if (d === "copen") { CR.id = x.dataset.id; CR.qv = ""; CR.msg = ""; window.scrollTo(0, 0); return A.rerender(); }
    if (d === "csave") {
      const nm = X.val("cl_name"); if (!nm) { CR.err = "Enter the name."; return A.rerender(); }
      const l = CR.ed || {}, body = { id: l.id, name: nm, phone: X.val("cl_phone"), source: X.val("cl_src"), interest: X.val("cl_int"), budget: X.num("cl_bud"), temp: X.val("cl_temp"), next: X.val("cl_next"), stage: l.stage || "New", note: X.val("cl_note") };
      if (CR.d.boss && X.val("cl_owner")) body.owner = X.val("cl_owner");
      const r = await post("/api/crm/lead", body, "Saved."); if (r) { CR.fm = ""; CR.ed = null; if (r.id) CR.id = r.id; A.rerender(); } return;
    }
    if (d === "cnextsave") { await post("/api/crm/note", { id: x.dataset.id, text: "", next: X.val("cnext") }, "Call-back date saved."); return; }
    if (d === "cnotesave") { const tx = X.val("cnote"); if (!tx) return; await post("/api/crm/note", { id: x.dataset.id, text: tx }, "Note added."); return; }
    if (d === "cdel") { if (confirm("Delete this lead and its notes? Quotations stay.")) { const r = await post("/api/crm/delete", { id: x.dataset.id }); if (r) { CR.id = ""; A.rerender(); } } return; }
    if (d === "cparty") {
      const l = leadOf(x.dataset.id); if (!l) return; if (A.S.role === "viewer") return;
      try { const r = await A.queue("Ledger", { party: l.name }, C.ledgerXml(l.name, "Sundry Debtors", S.company)); await post("/api/crm/party", { id: l.id, party: l.name }, r && r.pending ? "Sent for approval. The ledger is created once approved." : A.S.dry ? "Dry run: nothing was sent." : "Ledger sent to Tally."); } catch (er) { CR.err = er.message; A.rerender(); } return;
    }
    if (d === "cquote") { const l = leadOf(x.dataset.id); CR.qd = { leadId: l ? l.id : "", party: l ? (l.party || l.name) : "", valid: X.dayAdd(today(), 15), note: "", lines: [{ desc: l && l.interest || "", qty: "1", unit: "", rate: "", gst: "0" }] }; return A.rerender(); }
    if (d === "cqline") { syncQd(); CR.qd.lines.push({ desc: "", qty: "1", unit: "", rate: "", gst: "0" }); return A.rerender(); }
    if (d === "cqdel") { syncQd(); CR.qd.lines.splice(+x.dataset.i, 1); return A.rerender(); }
    if (d === "cqcancel") { CR.qd = null; return A.rerender(); }
    if (d === "cqsave") {
      syncQd(); const q = CR.qd, body = { leadId: q.leadId, party: q.party, valid: q.valid, note: q.note, lines: q.lines.map((l) => ({ desc: l.desc, qty: Number(l.qty) || 0, unit: l.unit, rate: Number(l.rate) || 0, gst: Number(l.gst) || 0 })).filter((l) => l.desc && l.qty && l.rate) };
      if (!body.party || !body.lines.length) { CR.err = "Add a name and at least one line with quantity and rate."; return A.rerender(); }
      const r = await post("/api/crm/quote", body, "Quotation made."); if (r && r.quote) { CR.qd = null; CR.qv = r.quote.id; A.rerender(); } return;
    }
    if (d === "cqview") { CR.qv = x.dataset.id; CR.msg = ""; window.scrollTo(0, 0); return A.rerender(); }
    if (d === "cqback") { CR.qv = ""; CR.msg = ""; return A.rerender(); }
    if (d === "cqprint") { const q = quoteOf(x.dataset.id); if (q) X.printDoc(quoteDoc(q)); return; }
    if (d === "cqshare") { const q = quoteOf(x.dataset.id); if (q) X.shareText("Quotation " + q.no, `${X.coLabel()}\nQuotation ${q.no} for ${q.party}\nDate ${dmy(q.date)}${q.valid ? ", valid till " + dmy(q.valid) : ""}\n` + q.lines.map((l) => `${l.desc}: ${l.qty} ${l.unit || ""} x ${money(l.rate)}`).join("\n") + `\nTotal ${money(q.total)}`); return; }
    if (d === "cqorder") {
      const q = quoteOf(x.dataset.id); if (!q) return; try { await A.loadStock(); } catch {}
      const stock = new Map((D.stock || []).map((s) => [s.name.toLowerCase(), s])), party = (leadOf(q.leadId) || {}).party || q.party, known = D.ledgers.rows.some((r) => r.name === party);
      const miss = q.lines.filter((l) => !stock.has(String(l.desc).toLowerCase()));
      if (!known) { CR.err = `"${party}" is not a ledger in your books yet. Create the party ledger first (on the lead).`; return A.rerender(); }
      if (miss.length) { CR.err = "Not stock items in Tally: " + miss.map((l) => l.desc).join(", ") + ". Make a sales order only for stock items, or book this as an invoice in Entry."; return A.rerender(); }
      const o = { date: today(), due: q.valid || today(), party, reference: q.no, narration: "From quotation " + q.no, items: q.lines.map((l) => ({ item: stock.get(String(l.desc).toLowerCase()).name, qty: l.qty, rate: l.rate, unit: l.unit || stock.get(String(l.desc).toLowerCase()).unit })) };
      try { const r = await A.queue("Sales Order", { party, amount: q.taxable, ref: q.no, date: o.date }, C.orderXml(o, S.company)); await post("/api/crm/quote/status", { id: q.id, status: "Converted" }, r && r.pending ? "Sent for approval." : A.S.dry ? "Dry run: nothing was sent." : "Sales order sent to Tally."); } catch (er) { CR.err = er.message; A.rerender(); } return;
    }
    if (d === "ccsv") A.csv("leads", ["Name", "Phone", "Source", "Looking for", "Budget", "Stage", "Warmth", "Call back", "Handled by", "Created"], CR.d.leads.map((l) => [l.name, l.phone, l.source, l.interest, l.budget || "", l.stage, l.temp, l.next || "", l.owner, new Date(l.created * 1000).toISOString().slice(0, 10)]));
  });
  document.addEventListener("input", (e) => { if (e.target.id === "crq") { CR.q = e.target.value; A.rerender(true); } if (CR.qd && /^ql_/.test(e.target.id || "")) { syncQd(); const T = O.quoteTotals(CR.qd.lines.map((l) => ({ qty: Number(l.qty) || 0, rate: Number(l.rate) || 0, gst: Number(l.gst) || 0 }))); [["qt_tax", T.taxable], ["qt_gst", T.gst], ["qt_tot", T.total]].forEach(([id, v]) => { const el = $("#" + id); if (el) el.textContent = money(v); }); } });
})();

/* ====================================================================== Staff attendance and pay */
(() => {
  "use strict";
  const A = window.AD, X = window.__ext, { h, S, D, money, lakh, today, dmy, MN, VIEWS } = A, O = window.Ops, $ = A.$;
  const HS = { d: null, sub: "today", day: "", month: "", range: "month", from: "", to: "", edit: null, msg: "", err: "", detail: "", busy: false };
  const ST = [["P", "Present"], ["H", "Half"], ["A", "Absent"], ["L", "Leave"], ["W", "Off"]], SCLS = { P: "ok", H: "warn", A: "bad", L: "info", W: "" };
  const load = async () => { HS.d = await A.apiJ("/api/hr"); HS.err = ""; if (!HS.day) HS.day = today(); if (!HS.month) HS.month = today().slice(0, 7); };
  A.loaders.hr = async () => { try { await load(); } catch (e) { HS.err = e.message; } };
  async function post(path, body, msg) { try { const r = await A.apiJ(path, body); await load(); HS.err = ""; HS.msg = msg || ""; return r; } catch (e) { HS.err = e.message; HS.msg = ""; return null; } finally { A.rerender(); } }
  const att = (day, id) => ((HS.d.att[day] || {})[id]) || null;
  const staffById = (id) => (HS.d.staff || []).find((s) => s.id === id);
  const monday = (iso) => { const d = new Date(iso + "T00:00:00Z"), k = (d.getUTCDay() + 6) % 7; return X.dayAdd(iso, -k); };
  function rangeDates() {
    const t = today(), m = t.slice(0, 7), prev = (() => { const y = +m.slice(0, 4), mo = +m.slice(5); return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`; })();
    if (HS.range === "month") return O.monthRange(m); if (HS.range === "lmonth") return O.monthRange(prev);
    if (HS.range === "week") { const f = monday(t); return { from: f, to: X.dayAdd(f, 6) }; }
    if (HS.range === "lweek") { const f = X.dayAdd(monday(t), -7); return { from: f, to: X.dayAdd(f, 6) }; }
    return { from: HS.from || t, to: HS.to || t };
  }
  const opts = () => ({ settings: HS.d.settings, holidays: HS.d.holidays, advances: HS.d.advances });
  const mlabel = (ym) => MN[+ym.slice(5) - 1] + " " + ym.slice(0, 4);

  /* ---- the owner's and accountant's screens ---- */
  function subToday() {
    const day = HS.day, locked = HS.d.locked[day.slice(0, 7)], st = (HS.d.staff || []).filter((s) => s.active !== false), hol = (HS.d.holidays || []).find((x) => x.date === day), counts = { P: 0, H: 0, A: 0, L: 0, W: 0, none: 0 };
    st.forEach((s) => { const r = att(day, s.id); if (r) counts[r.st]++; else counts.none++; });
    return `<div class="row2"><button class="btn" data-x="hday" data-n="-1" type="button">← Earlier</button><button class="btn" data-x="hday" data-n="1" type="button">Next →</button></div><label>Date<input type="date" id="hday" value="${h(day)}"></label>
      ${hol ? `<div class="banner ok">Holiday: ${h(hol.name)}</div>` : ""}${locked ? `<div class="warn">This month is closed. Open it again in Pay to change attendance.</div>` : ""}
      <div class="kpis"><div class="kpi"><small>Present</small><b class="cr-c">${counts.P + counts.H / 2}</b></div><div class="kpi"><small>Absent</small><b class="${counts.A ? "dr-c" : ""}">${counts.A}</b></div><div class="kpi"><small>Leave or off</small><b>${counts.L + counts.W}</b></div><div class="kpi"><small>Not marked</small><b>${counts.none}</b></div></div>
      ${counts.none && !locked ? `<div class="exb"><button class="btn" data-x="hall" type="button">Mark the ${counts.none} unmarked as present</button></div>` : ""}
      <div class="card">${st.map((s) => { const r = att(day, s.id) || {}; return `<div class="hrr"><div class="hrn"><b>${h(s.name)}</b><small>${s.pay === "monthly" ? "monthly " + money(s.rate) : "daily " + money(s.rate)}${r.in ? ` · in ${h(r.in)}${r.out ? " out " + h(r.out) : ""}` : ""}${r.flag ? ` · <span class="dr-c">${r.dist} m from site</span>` : ""}${r.lat != null ? ` · <a href="${h(A.mapsUrl({ lat: r.lat, lng: r.lng }))}" target="_blank" rel="noopener">map</a>` : ""}</small></div><div class="hrb">${ST.map(([k, n]) => `<button type="button" class="stb ${r.st === k ? "on " + SCLS[k] : ""}" data-x="hmark" data-id="${h(s.id)}" data-st="${k}" title="${n}" ${locked ? "disabled" : ""}>${k}</button>`).join("")}<input class="oti" inputmode="decimal" placeholder="OT h" data-hot="${h(s.id)}" value="${r.ot || ""}" ${locked || !r.st ? "disabled" : ""}></div></div>`; }).join("") || '<div class="rw"><div class="hint">No staff yet. Add them in the Staff tab.</div></div>'}</div>
      ${X.note("P present · H half day · A absent · L leave · Off week off. OT h is overtime hours for that day.")}`;
  }
  function subRegister() {
    const m = HS.month, days = O.days(m + "-01", m + "-" + String(O.dim(m)).padStart(2, "0")), st = (HS.d.staff || []).filter((s) => s.active !== false), wo = HS.d.settings.weekOff, hol = new Set((HS.d.holidays || []).map((x) => x.date));
    return `<label>Month<input type="month" id="hmonth" value="${h(m)}"></label>
      <div class="card mxwrap"><table class="gt mx reg"><thead><tr><th>Name</th>${days.map((d) => `<th class="n tap ${hol.has(d) ? "hol" : new Date(d + "T00:00:00Z").getUTCDay() === wo ? "wk" : ""}" data-x="hgo" data-d="${d}">${+d.slice(8)}</th>`).join("")}</tr></thead><tbody>${st.map((s) => `<tr><td>${h(s.name)}</td>${days.map((d) => { const r = att(d, s.id); return `<td class="n ${r ? SCLS[r.st] : ""}">${r ? r.st : ""}</td>`; }).join("")}</tr>`).join("")}</tbody></table></div>${X.note("Tap a date number to mark that day. Shaded dates are week offs or holidays.")}`;
  }
  function subPay() {
    const r = rangeDates(), rows = O.payAll(HS.d.staff, HS.d.att, r.from, r.to, opts()), tot = rows.reduce((a, x) => ({ total: a.total + x.total, adv: a.adv + x.advances, net: a.net + x.net, un: a.un + x.counts.unmarked }), { total: 0, adv: 0, net: 0, un: 0 }), isMonth = HS.range === "month" || HS.range === "lmonth", ym = r.from.slice(0, 7), locked = HS.d.locked[ym];
    const advs = (HS.d.advances || []).filter((a) => a.date >= r.from && a.date <= r.to);
    return `${X.chips([["month", "This month"], ["lmonth", "Last month"], ["week", "This week"], ["lweek", "Last week"], ["custom", "Pick dates"]], HS.range, "data-hrange")}
      ${HS.range === "custom" ? `<div class="row2"><label>From<input type="date" id="hfrom" value="${h(r.from)}"></label><label>To<input type="date" id="hto" value="${h(r.to)}"></label></div>` : ""}
      <div class="dim">${h(dmy(r.from))} to ${h(dmy(r.to))}</div>
      <div class="kpis"><div class="kpi"><small>Wages</small><b>${lakh(tot.total)}</b></div><div class="kpi"><small>Advances</small><b>${lakh(tot.adv)}</b></div><div class="kpi"><small>To pay</small><b class="cr-c">${lakh(tot.net)}</b></div><div class="kpi"><small>Days not marked</small><b class="${tot.un ? "dr-c" : ""}">${tot.un}</b></div></div>
      ${tot.un ? `<div class="warn">${tot.un} day${tot.un === 1 ? " is" : "s are"} not marked, and not paid. Mark them in Today or Register first.</div>` : ""}
      <div class="exb"><button class="btn" data-x="hcsv" type="button">Excel</button><button class="btn" data-print="1" type="button">PDF</button>${isMonth ? `<button class="btn" data-x="hlock" data-m="${h(ym)}" data-on="${locked ? "" : "1"}" type="button">${locked ? "Open " + mlabel(ym) + " again" : "Close " + mlabel(ym)}</button>` : ""}</div>
      <div class="card">${rows.map((p) => `<div class="rw tap" data-x="hdetail" data-id="${h(p.id)}"><div><b>${h(p.name)}</b><small>${p.counts.P} present${p.counts.H ? " · " + p.counts.H + " half" : ""} · ${p.counts.A} absent${p.otHours ? " · OT " + p.otHours + " h" : ""}${p.counts.unmarked ? ` · <span class="dr-c">${p.counts.unmarked} not marked</span>` : ""}</small></div><div class="r"><b>${money(p.net)}</b><small>${p.advances ? "after " + money(p.advances) + " advance" : "wages " + money(p.total)}</small></div></div>${HS.detail === p.id ? `<div class="rw fsub"><div>${p.counts.P} days × ${money((staffById(p.id) || {}).rate || 0)}${(staffById(p.id) || {}).pay === "monthly" ? " per month" : " per day"}. Paid days ${p.paidDays}. Overtime ${money(p.otPay)}. ${p.unmarkedDays.length ? "Not marked: " + p.unmarkedDays.map((d) => +d.slice(8)).join(", ") + "." : ""}</div></div>` : ""}`).join("") || '<div class="rw"><div class="hint">No staff yet.</div></div>'}</div>
      <h3>Advances</h3>${locked ? "" : `<div class="card" style="padding:12px"><div class="row2"><label>Who<select id="hadv_s">${(HS.d.staff || []).filter((s) => s.active !== false).map((s) => `<option value="${h(s.id)}">${h(s.name)}</option>`).join("")}</select></label><label>Amount ₹<input id="hadv_a" inputmode="decimal"></label></div><div class="row2"><label>Date<input type="date" id="hadv_d" value="${h(today())}"></label><label>Note<input id="hadv_n"></label></div><button class="btn" data-x="hadv" type="button">Add advance</button></div>`}
      <div class="card">${advs.map((a) => `<div class="rw"><div><b>${h((staffById(a.staff) || {}).name || "?")}</b><small>${h(dmy(a.date))}${a.note ? " · " + h(a.note) : ""}</small></div><div class="r">${money(a.amount)} <button class="btn" data-x="hadvdel" data-id="${h(a.id)}" type="button">✕</button></div></div>`).join("") || '<div class="rw"><div class="hint">No advances in these dates.</div></div>'}</div>
      ${X.note("Daily wage people are paid only for the days they worked. Monthly staff are paid every day of the month, including week offs, holidays and leave, with absent days cut. Overtime is paid at the hourly rate times the multiplier in Settings. Desk works this out. It does not post anything to Tally.")}`;
  }
  function subStaff() {
    const e = HS.edit;
    const form = e ? `<div class="card" style="padding:12px;border:2px solid var(--acc)"><b>${e.id ? "Edit" : "Add"} person</b><label>Name<input id="hs_name" value="${h(e.name || "")}"></label>
      <div class="row2"><label>Pay<select id="hs_pay"><option value="daily" ${e.pay !== "monthly" ? "selected" : ""}>Daily wage</option><option value="monthly" ${e.pay === "monthly" ? "selected" : ""}>Monthly salary</option></select></label><label>Rate ₹<input id="hs_rate" inputmode="decimal" value="${e.rate || ""}"></label></div>
      <div class="row2"><label>Phone<input id="hs_phone" inputmode="tel" value="${h(e.phone || "")}"></label><label>Login name (to check in from a phone)<input id="hs_login" value="${h(e.login || "")}" placeholder="their Desk sign-in name"></label></div>
      <label>Ledger in Tally (optional)<input id="hs_ledger" value="${h(e.ledger || "")}"></label><label class="chk"><input type="checkbox" id="hs_active" ${e.active !== false ? "checked" : ""}> Working here</label>
      <div class="row2" style="margin-top:8px"><button class="btn" data-x="hsx" type="button">Cancel</button><button class="btn primary" data-x="hssave" type="button">Save</button></div></div>` : "";
    return `${form}<div class="exb"><button class="btn primary" data-x="hsadd" type="button">+ Add person</button></div><div class="card">${(HS.d.staff || []).map((s) => `<div class="rw tap" data-x="hsedit" data-id="${h(s.id)}"><div><b>${h(s.name)}${s.active === false ? " (left)" : ""}</b><small>${s.pay === "monthly" ? "monthly" : "daily"} ${money(s.rate)}${s.login ? " · login " + h(s.login) : ""}${s.phone ? " · " + h(s.phone) : ""}</small></div><div class="r">›</div></div>`).join("") || '<div class="rw"><div class="hint">Nobody added yet.</div></div>'}</div>`;
  }
  function subLeave() {
    const pend = (HS.d.leaves || []).filter((l) => l.status === "pending"), rest = (HS.d.leaves || []).filter((l) => l.status !== "pending").slice(-15).reverse();
    const row = (l, act) => `<div class="rw"><div><b>${h((staffById(l.staff) || {}).name || "?")}</b><small>${h(dmy(l.from))}${l.to !== l.from ? " to " + h(dmy(l.to)) : ""}${l.reason ? " · " + h(l.reason) : ""}</small></div><div class="r">${act ? `<button class="btn primary" data-x="hlv" data-id="${h(l.id)}" data-ok="1" type="button">Approve</button><button class="btn" data-x="hlv" data-id="${h(l.id)}" data-ok="" type="button">Reject</button>` : `<span class="tb ${l.status === "approved" ? "ok" : "bad"}">${h(l.status)}</span>`}</div></div>`;
    return `<h3 style="margin-top:0">Waiting for you</h3><div class="card">${pend.map((l) => row(l, true)).join("") || '<div class="rw"><div class="hint">No requests.</div></div>'}</div>
      <h3>Give leave</h3><div class="card" style="padding:12px"><label>Who<select id="hl_s">${(HS.d.staff || []).filter((s) => s.active !== false).map((s) => `<option value="${h(s.id)}">${h(s.name)}</option>`).join("")}</select></label><div class="row2"><label>From<input type="date" id="hl_f" value="${h(today())}"></label><label>To<input type="date" id="hl_t" value="${h(today())}"></label></div><label>Reason<input id="hl_r"></label><button class="btn" data-x="hlgive" type="button">Give leave</button></div>
      <h3>Holidays</h3><div class="card" style="padding:12px"><div class="row2"><label>Date<input type="date" id="hh_d"></label><label>Name<input id="hh_n" placeholder="e.g. Diwali"></label></div><button class="btn" data-x="hhadd" type="button">Add holiday</button></div>
      <div class="card">${(HS.d.holidays || []).slice().sort((a, b) => (a.date < b.date ? -1 : 1)).map((x) => `<div class="rw"><div><b>${h(x.name)}</b><small>${h(dmy(x.date))}</small></div><div class="r"><button class="btn" data-x="hhdel" data-d="${h(x.date)}" type="button">✕</button></div></div>`).join("") || '<div class="rw"><div class="hint">None added.</div></div>'}</div>
      <h3>Earlier requests</h3><div class="card">${rest.map((l) => row(l, false)).join("") || '<div class="rw"><div class="hint">Nothing yet.</div></div>'}</div>`;
  }
  function subSettings() {
    const s = HS.d.settings, WD = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    return `<div class="card" style="padding:12px"><b>Site for phone check-in</b><div class="dim" style="margin:4px 0 8px">${s.site ? `Set at ${s.site.lat.toFixed(5)}, ${s.site.lng.toFixed(5)}. <a href="${h(A.mapsUrl(s.site))}" target="_blank" rel="noopener">Open map</a>` : "No site location yet. Stand at the site and tap the button."}</div><button class="btn" data-x="hsite" type="button">Use my location as the site</button>${s.site ? `<button class="btn" data-x="hsiteclear" type="button">Remove</button>` : ""}
      <div class="row2" style="margin-top:8px"><label>Check-in allowed within (m)<input id="hs_rad" inputmode="numeric" value="${s.radius}"></label><label>Working hours a day<input id="hs_hrs" inputmode="decimal" value="${s.hours}"></label></div>
      <label class="chk"><input type="checkbox" id="hs_need" ${s.needLoc ? "checked" : ""}> Staff must be at the site to check in</label>
      <div class="row2"><label>Weekly off<select id="hs_wo"><option value="-1" ${s.weekOff === -1 ? "selected" : ""}>None</option>${WD.map((n, i) => `<option value="${i}" ${s.weekOff === i ? "selected" : ""}>${n}</option>`).join("")}</select></label><label>Overtime pays<input id="hs_ot" inputmode="decimal" value="${s.otMult}"><small class="dim">× the hourly rate</small></label></div>
      <button class="btn primary" data-x="hssettings" type="button">Save settings</button></div>`;
  }

  /* ---- a staff member's own screen ---- */
  function vSelf() {
    const me = HS.d.self; if (!me) return `<div class="warn">You are not in the staff list yet. Ask the owner to add your sign-in name (${h(HS.d.me)}) against your entry.</div>`;
    const t = today(), r = att(t, me.id), m = t.slice(0, 7), days = O.days(m + "-01", t), c = { P: 0, H: 0, A: 0, L: 0, W: 0 }; days.forEach((d) => { const x = att(d, me.id); if (x) c[x.st]++; });
    const leaves = (HS.d.leaves || []).slice().reverse();
    return `<div class="card" style="padding:14px;text-align:center"><div class="dim" style="margin:0">${h(dmy(t))}</div><div style="font-size:22px;margin:6px 0">${r && r.in ? (r.out ? "Done for today" : "Checked in at " + h(r.in)) : r && r.st ? "Marked " + h(r.st) : "Not checked in"}</div>${r && r.out ? `<div class="dim">In ${h(r.in)} · Out ${h(r.out)}</div>` : `<button class="btn primary" style="width:100%;font-size:18px;padding:14px" data-x="hcheck" type="button" ${HS.busy ? "disabled" : ""}>${r && r.in ? "Check out" : "Check in"}</button>`}${HS.d.settings.site ? `<div class="hint">Your phone's location is used. You can check in within ${HS.d.settings.radius} m of the site.</div>` : ""}</div>
      <div class="kpis"><div class="kpi"><small>Present this month</small><b class="cr-c">${c.P + c.H / 2}</b></div><div class="kpi"><small>Absent</small><b>${c.A}</b></div><div class="kpi"><small>Leave</small><b>${c.L}</b></div></div>
      <h3>Ask for leave</h3><div class="card" style="padding:12px"><div class="row2"><label>From<input type="date" id="hl_f" value="${h(t)}"></label><label>To<input type="date" id="hl_t" value="${h(t)}"></label></div><label>Reason<input id="hl_r"></label><button class="btn primary" data-x="hlreq" type="button">Send request</button></div>
      <div class="card">${leaves.map((l) => `<div class="rw"><div>${h(dmy(l.from))}${l.to !== l.from ? " to " + h(dmy(l.to)) : ""}<small>${h(l.reason || "")}</small></div><div class="r"><span class="tb ${l.status === "approved" ? "ok" : l.status === "rejected" ? "bad" : "warn"}">${h(l.status)}</span></div></div>`).join("") || '<div class="rw"><div class="hint">No leave requests.</div></div>'}</div>`;
  }
  function vHr() {
    if (HS.err && !HS.d) return `<div class="warn bad">${h(HS.err)}</div>`; if (!HS.d) return `<div class="dim">Loading…</div>`;
    const head = `<h3 style="font-size:20px;color:var(--tx);margin:6px 0 2px">${HS.d.boss ? "Staff attendance and pay" : "My attendance"}</h3>${X.err(HS.err)}${X.ok(HS.msg)}`;
    if (!HS.d.boss) return head + vSelf();
    const body = { today: subToday, register: subRegister, pay: subPay, staff: subStaff, leave: subLeave, settings: subSettings }[HS.sub]();
    return head + X.chips([["today", "Today"], ["register", "Register"], ["pay", "Pay"], ["staff", "Staff"], ["leave", "Leave"], ["settings", "Settings"]], HS.sub, "data-hsub") + body;
  }
  VIEWS.hr = vHr;

  document.addEventListener("click", async (e) => {
    const t = e.target, x = t.closest("[data-x]"), d = x ? x.dataset.x : "";
    if (t.dataset && t.dataset.hsub) { HS.sub = t.dataset.hsub; HS.msg = ""; HS.err = ""; HS.edit = null; return A.rerender(); }
    if (t.dataset && t.dataset.hrange) { HS.range = t.dataset.hrange; HS.detail = ""; return A.rerender(); }
    if (!x || !/^h[a-z]+$/.test(d) || d === "hsub") return;
    const day = () => HS.day;
    if (d === "hday") { HS.day = X.dayAdd(HS.day, +x.dataset.n); return A.rerender(); }
    if (d === "hgo") { HS.day = x.dataset.d; HS.sub = "today"; window.scrollTo(0, 0); return A.rerender(); }
    if (d === "hmark") { const cur = att(day(), x.dataset.id), st = cur && cur.st === x.dataset.st ? "" : x.dataset.st; await post("/api/hr/mark", { day: day(), rows: [{ id: x.dataset.id, st, ot: cur ? cur.ot : 0 }] }); return; }
    if (d === "hall") { const rows = (HS.d.staff || []).filter((s) => s.active !== false && !att(day(), s.id)).map((s) => ({ id: s.id, st: "P" })); await post("/api/hr/mark", { day: day(), rows }, "Marked."); return; }
    if (d === "hdetail") { HS.detail = HS.detail === x.dataset.id ? "" : x.dataset.id; return A.rerender(); }
    if (d === "hcsv") { const r = rangeDates(), rows = O.payAll(HS.d.staff, HS.d.att, r.from, r.to, opts()); A.csv(`pay-${r.from}-to-${r.to}`, O.CSV_HEAD, O.csvRows(rows)); return; }
    if (d === "hlock") { await post("/api/hr/lock", { month: x.dataset.m, on: !!x.dataset.on }, x.dataset.on ? "Month closed." : "Month opened."); return; }
    if (d === "hadv") { const amt = X.num("hadv_a"); if (!amt) { HS.err = "Enter the amount."; return A.rerender(); } await post("/api/hr/advance", { staff: X.val("hadv_s"), amount: amt, date: X.val("hadv_d"), note: X.val("hadv_n") }, "Advance added."); return; }
    if (d === "hadvdel") { if (confirm("Remove this advance?")) await post("/api/hr/advance", { id: x.dataset.id, delete: true }); return; }
    if (d === "hsadd") { HS.edit = { pay: "daily", active: true }; return A.rerender(); }
    if (d === "hsedit") { HS.edit = staffById(x.dataset.id); return A.rerender(); }
    if (d === "hsx") { HS.edit = null; return A.rerender(); }
    if (d === "hssave") { const nm = X.val("hs_name"); if (!nm) { HS.err = "Enter the name."; return A.rerender(); } const r = await post("/api/hr/staff", { id: (HS.edit || {}).id, name: nm, pay: X.val("hs_pay"), rate: X.num("hs_rate"), phone: X.val("hs_phone"), login: X.val("hs_login"), ledger: X.val("hs_ledger"), active: $("#hs_active").checked }, "Saved."); if (r) { HS.edit = null; A.rerender(); } return; }
    if (d === "hlv") { await post("/api/hr/leave/decide", { id: x.dataset.id, ok: !!x.dataset.ok }, x.dataset.ok ? "Approved. The days are marked as leave." : "Rejected."); return; }
    if (d === "hlgive") { await post("/api/hr/leave", { staff: X.val("hl_s"), from: X.val("hl_f"), to: X.val("hl_t"), reason: X.val("hl_r") }, "Leave given."); return; }
    if (d === "hlreq") { await post("/api/hr/leave", { from: X.val("hl_f"), to: X.val("hl_t"), reason: X.val("hl_r") }, "Request sent."); return; }
    if (d === "hhadd") { if (!X.val("hh_d")) { HS.err = "Pick the date."; return A.rerender(); } await post("/api/hr/holiday", { date: X.val("hh_d"), name: X.val("hh_n") || "Holiday" }, "Holiday added."); return; }
    if (d === "hhdel") { await post("/api/hr/holiday", { date: x.dataset.d, delete: true }); return; }
    if (d === "hsite") { const p = await A.getPos(); if (!p) { HS.err = "Could not get your location. Allow location for this site and try again."; return A.rerender(); } await post("/api/hr/settings", { site: p }, "Site location saved."); return; }
    if (d === "hsiteclear") { await post("/api/hr/settings", { site: null }, "Site location removed."); return; }
    if (d === "hssettings") { await post("/api/hr/settings", { radius: X.num("hs_rad") || 200, hours: X.num("hs_hrs") || 8, needLoc: $("#hs_need").checked, weekOff: Number(X.val("hs_wo")), otMult: X.num("hs_ot") || 1.5 }, "Settings saved."); return; }
    if (d === "hcheck") { HS.busy = true; A.rerender(); const p = await A.getPos(); const r = await post("/api/hr/checkin", p || {}, ""); HS.busy = false; if (r) HS.msg = r.did === "out" ? "Checked out." : "Checked in."; A.rerender(); return; }
  });
  document.addEventListener("change", (e) => {
    const t = e.target;
    if (t.id === "hday") { HS.day = t.value || today(); A.rerender(); }
    if (t.id === "hmonth") { HS.month = t.value || today().slice(0, 7); A.rerender(); }
    if (t.id === "hfrom" || t.id === "hto") { HS.from = ($("#hfrom") || {}).value; HS.to = ($("#hto") || {}).value; A.rerender(); }
    if (t.dataset && t.dataset.hot) { const cur = att(HS.day, t.dataset.hot); if (cur) post("/api/hr/mark", { day: HS.day, rows: [{ id: t.dataset.hot, st: cur.st, ot: Number(String(t.value).replace(/[^\d.]/g, "")) || 0 }] }); }
  });
})();
