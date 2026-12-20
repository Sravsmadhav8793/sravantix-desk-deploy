/* Read-only reports for the phone screens. Pure functions: easy to test in Node.
 * Sign convention (same as Tally XML): negative = debit, positive = credit. */
(function (root, factory) { if (typeof module === "object" && module.exports) module.exports = factory(); else root.Reports = factory(); })(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const r2 = (n) => Math.round(n * 100) / 100;

  function fyRange(today) { // Indian FY: 1 Apr - 31 Mar
    const d = new Date(today + "T00:00:00Z"), y = d.getUTCMonth() >= 3 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
    return { from: `${y}-04-01`, to: `${y + 1}-03-31`, label: `FY ${y}-${String(y + 1).slice(2)}` };
  }
  function monthStart(today) { return today.slice(0, 8) + "01"; }

  /* groups: [{name,parent}] -> function giving the primary (top-level) chain of a group */
  function groupChain(groups) {
    const p = new Map(groups.map((g) => [g.name, g.parent]));
    return (name) => { const out = []; let n = name, guard = 0; while (n && guard++ < 12) { out.push(n); n = p.get(n); } return out; };
  }
  function kindOf(chain) {
    const t = chain.join("|").toLowerCase();
    if (/sundry debtors/.test(t)) return "debtor";
    if (/sundry creditors/.test(t)) return "creditor";
    if (/bank accounts|bank od|bank occ|cash-in-hand|cash in hand/.test(t)) return "cash";
    return "other";
  }
  function natureOf(chain) {
    const t = chain.join("|").toLowerCase();
    if (/sales accounts/.test(t)) return "sales";
    if (/purchase accounts/.test(t)) return "purchase";
    if (/direct incomes|indirect incomes/.test(t)) return "income";
    if (/direct expenses|indirect expenses/.test(t)) return "expense";
    return "";
  }
  /* decide the sign convention from the data. Income and sales ledgers are normally Cr and purchase and expense ledgers Dr
     whatever the business does, so they decide first. Debtors and creditors are only a fallback: a builder who pays suppliers
     in advance can have most creditors in Dr, which used to flip every balance the wrong way. */
  function detectFlip(rows) {
    let nat = 0, party = 0;
    rows.forEach((r) => {
      if (r.nature === "sales" || r.nature === "income") nat += r.closing;
      else if (r.nature === "purchase" || r.nature === "expense") nat -= r.closing;
      if (r.kind === "debtor") party += -r.closing; else if (r.kind === "creditor") party += r.closing;
    });
    const score = Math.abs(nat) > 0.5 ? nat : party;
    return score < 0; // true => the file uses the opposite sign
  }
  function buildLedgers(bal, groups) {
    const chain = groupChain(groups || []);
    let rows = bal.map((l) => ({ name: l.name, parent: l.parent, prim: (chain(l.parent).filter((n) => n && !/primary/i.test(n)).slice(-1)[0] || ""), opening: l.opening, closing: l.closing, phone: l.phone || "", kind: kindOf(chain(l.parent).length ? chain(l.parent) : [l.parent]), nature: natureOf(chain(l.parent).length ? chain(l.parent) : [l.parent]) }));
    const flip = detectFlip(rows);
    if (flip) rows = rows.map((r) => ({ ...r, opening: -r.opening, closing: -r.closing }));
    return { rows, flipped: flip };
  }
  const owedToYou = (r) => (r.kind === "debtor" ? -r.closing : 0);   // debit balance of a debtor
  const youOwe = (r) => (r.kind === "creditor" ? r.closing : 0);     // credit balance of a creditor

  function overview(ledgers, vouchers, today) {
    const L = ledgers.rows, live = vouchers.filter((v) => !v.cancelled && !v.optional);
    const recv = L.filter((r) => r.kind === "debtor" && -r.closing > 0.005).map((r) => ({ name: r.name, amt: -r.closing })).sort((a, b) => b.amt - a.amt);
    const pay = L.filter((r) => r.kind === "creditor" && r.closing > 0.005).map((r) => ({ name: r.name, amt: r.closing })).sort((a, b) => b.amt - a.amt);
    const cash = L.filter((r) => r.kind === "cash").map((r) => ({ name: r.name, amt: -r.closing })); // + = money in hand, - = overdraft
    const sum = (a) => r2(a.reduce((s, x) => s + x.amt, 0));
    const cashSet = new Set(L.filter((r) => r.kind === "cash").map((r) => r.name));
    const mStart = monthStart(today);
    let payMonth = 0, payToday = 0, recMonth = 0, recToday = 0, cnt = 0;
    live.forEach((v) => {
      if (v.date < mStart || v.date > today) return;
      const bankE = v.entries.filter((e) => cashSet.has(e.ledger));
      if (v.type === "Payment") { const a = r2(bankE.reduce((s, e) => s + (e.amount > 0 ? e.amount : 0), 0)); payMonth += a; if (v.date === today) payToday += a; cnt++; }
      if (v.type === "Receipt") { const a = r2(bankE.reduce((s, e) => s + (e.amount < 0 ? -e.amount : 0), 0)); recMonth += a; if (v.date === today) recToday += a; }
    });
    return { owed: sum(recv), owe: sum(pay), cash: sum(cash), cashLedgers: cash, topRecv: recv.slice(0, 5), topPay: pay.slice(0, 5), nRecv: recv.length, nPay: pay.length,
      payToday: r2(payToday), payMonth: r2(payMonth), recToday: r2(recToday), recMonth: r2(recMonth), flipped: ledgers.flipped };
  }

  function dayBook(vouchers, from, to) {
    const rows = vouchers.filter((v) => !v.cancelled && !v.optional && v.date >= from && v.date <= to).map((v) => {
      const debits = v.entries.filter((e) => e.amount < 0), amt = r2(debits.reduce((s, e) => s - e.amount, 0));
      const party = (debits[0] || v.entries[0] || {}).ledger || "";
      return { date: v.date, type: v.type, number: v.number, party, amount: amt, narration: v.narration, reference: v.reference };
    }).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    const tot = {}; rows.forEach((r) => { tot[r.type] = r2((tot[r.type] || 0) + r.amount); });
    return { rows, totals: tot };
  }

  function statement(ledger, ledgers, vouchers, from, to) {
    const row = ledgers.rows.find((r) => r.name === ledger); if (!row) return null;
    const flip = ledgers.flipped ? -1 : 1;
    const mv = [];
    vouchers.filter((v) => !v.cancelled && !v.optional).forEach((v) => v.entries.forEach((e) => { if (e.ledger === ledger) mv.push({ v, amt: e.amount * flip }); }));
    mv.sort((a, b) => (a.v.date < b.v.date ? -1 : a.v.date > b.v.date ? 1 : 0));
    const total = mv.reduce((s, m) => s + m.amt, 0);
    // opening of the fetched window = closing - everything that moved in it
    let bal = r2(row.closing - total);
    const lines = mv.map((m) => { bal = r2(bal + m.amt); return { date: m.v.date, type: m.v.type, number: m.v.number, narration: m.v.narration, debit: m.amt < 0 ? -m.amt : 0, credit: m.amt > 0 ? m.amt : 0, balance: bal }; });
    return { ledger, parent: row.parent, opening: r2(row.closing - total), closing: row.closing, lines: lines.filter((l) => l.date >= from && l.date <= to) };
  }

  /* contractors: who got paid, TDS cut, gross. A TDS line = credit to a ledger named TDS... in a voucher that debits the party */
  function contractors(ledgers, vouchers, from, to, tdsPattern) {
    const re = tdsPattern || /^tds\b/i, cred = new Set(ledgers.rows.filter((r) => r.kind === "creditor").map((r) => r.name));
    const flip = ledgers.flipped ? -1 : 1, by = new Map();
    const get = (n) => { if (!by.has(n)) by.set(n, { name: n, paid: 0, tds: 0, payments: 0, last: "", tdsLedgers: new Set() }); return by.get(n); };
    vouchers.filter((v) => !v.cancelled && !v.optional && v.date >= from && v.date <= to).forEach((v) => {
      const E = v.entries.map((e) => ({ ledger: e.ledger, amount: e.amount * flip }));
      const tdsCr = E.filter((e) => re.test(e.ledger) && e.amount > 0);
      if (v.type === "Payment") E.filter((e) => cred.has(e.ledger) && e.amount < 0).forEach((e) => { const g = get(e.ledger); g.paid += -e.amount; g.payments++; if (v.date > g.last) g.last = v.date; });
      if (tdsCr.length) {
        const dr = E.filter((e) => cred.has(e.ledger) && e.amount < 0);
        if (dr.length === 1) { const g = get(dr[0].ledger); tdsCr.forEach((t) => { g.tds += t.amount; g.tdsLedgers.add(t.ledger); }); }
      }
    });
    const out = [...by.values()].filter((g) => g.tds > 0).map((g) => ({ name: g.name, paid: r2(g.paid), tds: r2(g.tds), gross: r2(g.paid + g.tds), payments: g.payments, last: g.last, rate: g.paid + g.tds ? r2((g.tds / (g.paid + g.tds)) * 100) : 0, tdsLedgers: [...g.tdsLedgers] }));
    out.sort((a, b) => b.gross - a.gross);
    return { rows: out, total: { paid: r2(out.reduce((s, x) => s + x.paid, 0)), tds: r2(out.reduce((s, x) => s + x.tds, 0)), gross: r2(out.reduce((s, x) => s + x.gross, 0)) } };
  }


  /* sanity checks: things an accountant would want to look at */
  function checks(ledgers, vouchers, from, to) {
    const live = vouchers.filter((v) => !v.cancelled && !v.optional && v.date >= from && v.date <= to);
    const tdsRe = /^tds\b/i, credSet = new Set(ledgers.rows.filter((r) => r.kind === "creditor").map((r) => r.name));
    const flip = ledgers.flipped ? -1 : 1, out = [];
    const E = (v) => v.entries.map((e) => ({ ledger: e.ledger, amount: e.amount * flip }));
    // contractors known to have TDS
    const hasTds = new Set(contractors(ledgers, vouchers, from, to).rows.map((x) => x.name));
    const tdsFor = (p, date, ref) => live.some((v) => { const e = E(v); return v.date === date && e.some((x) => x.ledger === p && x.amount < 0) && e.some((x) => tdsRe.test(x.ledger) && x.amount > 0); }) || (ref && live.some((v) => v.reference === "TDS-" + ref));
    const missing = [];
    live.filter((v) => v.type === "Payment").forEach((v) => E(v).filter((e) => credSet.has(e.ledger) && e.amount < 0 && hasTds.has(e.ledger)).forEach((e) => { if (!tdsFor(e.ledger, v.date, v.reference)) missing.push({ label: e.ledger, detail: `${v.date} · ${v.reference || "no ref"} · usually has TDS`, amount: r2(-e.amount) }); }));
    out.push({ id: "tds-missing", title: "Payments to TDS parties with no TDS entry", level: "warn", items: missing });
    // suspense
    out.push({ id: "suspense", title: "Entries sitting in Suspense", level: "bad", items: live.filter((v) => v.entries.some((e) => /^suspense/i.test(e.ledger))).map((v) => ({ label: v.type + (v.number ? " #" + v.number : ""), detail: `${v.date} · ${v.narration || ""}`.slice(0, 90), amount: r2(Math.abs(v.entries.find((e) => /^suspense/i.test(e.ledger)).amount)) })) });
    // possible duplicates: same type, party (first debit ledger), amount, date
    const seen = new Map(), dups = [];
    live.filter((v) => v.type === "Payment" || v.type === "Receipt").forEach((v) => { const d = v.entries.filter((e) => e.amount < 0), amt = r2(d.reduce((s, e) => s - e.amount, 0)), key = [v.type, (d[0] || {}).ledger, amt, v.date].join("|"); if (seen.has(key)) dups.push({ label: (d[0] || {}).ledger || "", detail: `${v.date} · ${v.type} · #${seen.get(key).number} and #${v.number}`, amount: amt }); else seen.set(key, v); });
    out.push({ id: "dups", title: "Possible duplicate payments or receipts", level: "warn", items: dups });
    // same reference twice
    const refs = new Map(), rd = [];
    live.filter((v) => v.reference).forEach((v) => { if (refs.has(v.reference)) rd.push({ label: v.reference, detail: `${v.date} · #${refs.get(v.reference).number} and #${v.number}`, amount: 0 }); else refs.set(v.reference, v); });
    out.push({ id: "refs", title: "Same reference used twice", level: "warn", items: rd });
    // balances on the wrong side
    out.push({ id: "over", title: "Creditors with a debit balance (overpaid or advance)", level: "info", items: ledgers.rows.filter((r) => r.kind === "creditor" && r.closing < -0.005).map((r) => ({ label: r.name, detail: r.parent, amount: r2(-r.closing) })) });
    out.push({ id: "cr-debtors", title: "Debtors with a credit balance (advance received)", level: "info", items: ledgers.rows.filter((r) => r.kind === "debtor" && r.closing > 0.005).map((r) => ({ label: r.name, detail: r.parent, amount: r2(r.closing) })) });
    // no narration
    out.push({ id: "nonarr", title: "Payments with no narration", level: "info", items: live.filter((v) => v.type === "Payment" && !String(v.narration || "").trim()).map((v) => ({ label: (v.entries.filter((e) => e.amount < 0)[0] || {}).ledger || "", detail: `${v.date} · #${v.number}`, amount: r2(v.entries.filter((e) => e.amount < 0).reduce((s, e) => s - e.amount, 0)) })) });
    // more checks (read-only pointers; the cash limits are the Income-tax Act ones, confirm with your CA)
    const cashNames = new Set(ledgers.rows.filter((r) => /cash/i.test(r.parent || "")).map((r) => r.name));
    const dayKey = (v, who) => v.date + "|" + who;
    const cashOut = new Map(), cashIn = new Map();
    live.forEach((v) => { const e = E(v); const cash = e.filter((x) => cashNames.has(x.ledger));
      if (!cash.length) return;
      if (v.type === "Payment") { const paid = cash.reduce((t, x) => t + Math.max(x.amount, 0), 0); if (paid > 0) e.filter((x) => !cashNames.has(x.ledger) && x.amount < 0).forEach((x) => { const k = dayKey(v, x.ledger); cashOut.set(k, (cashOut.get(k) || 0) - x.amount); }); }
      if (v.type === "Receipt") { const got = cash.reduce((t, x) => t - Math.min(x.amount, 0), 0); if (got > 0) e.filter((x) => !cashNames.has(x.ledger) && x.amount > 0).forEach((x) => { const k = dayKey(v, x.ledger); cashIn.set(k, (cashIn.get(k) || 0) + x.amount); }); }
    });
    const lim = (m, min) => [...m].filter(([, a]) => a > min).map(([k, a]) => ({ label: k.split("|")[1], detail: k.split("|")[0], amount: r2(a) }));
    out.push({ id: "cash-out", title: "Cash paid to one party above ₹10,000 in a day", level: "warn", items: lim(cashOut, 10000) });
    out.push({ id: "cash-in", title: "Cash received from one party of ₹2,00,000 or more in a day", level: "warn", items: lim(cashIn, 199999.99) });
    // same party, same amount, a few days apart on purchases and sales (Payment and Receipt are covered above)
    const day = (d) => Math.floor(Date.parse(d + "T00:00:00Z") / 86400000), byKey = new Map(), pd = [];
    live.filter((v) => v.type === "Purchase" || v.type === "Sales").forEach((v) => { const e = E(v), main = e.slice().sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))[0]; if (!main) return;
      const k = [v.type, main.ledger, r2(Math.abs(main.amount))].join("|"), prev = byKey.get(k) || [];
      const near = prev.find((x) => Math.abs(day(x.date) - day(v.date)) <= 3 && (!x.reference || !v.reference || x.reference !== v.reference));
      if (near) pd.push({ label: main.ledger, detail: `${v.type} · ${near.date} #${near.number} and ${v.date} #${v.number}`, amount: r2(Math.abs(main.amount)) });
      prev.push(v); byKey.set(k, prev); });
    out.push({ id: "dup-inv", title: "Purchases or sales to the same party for the same amount within 3 days", level: "warn", items: pd });
    out.push({ id: "noref", title: "Purchases with no supplier invoice number", level: "info", items: live.filter((v) => v.type === "Purchase" && !String(v.reference || "").trim()).map((v) => ({ label: (E(v).filter((e) => e.amount > 0)[0] || {}).ledger || "Purchase #" + v.number, detail: `${v.date} · #${v.number}`, amount: r2(E(v).reduce((t, e) => t + Math.max(e.amount, 0), 0)) })) });
    out.push({ id: "sunday", title: "Entries dated on a Sunday", level: "info", items: live.filter((v) => new Date(v.date + "T00:00:00Z").getUTCDay() === 0 && ["Payment", "Receipt", "Purchase", "Sales"].includes(v.type)).map((v) => ({ label: v.type + (v.number ? " #" + v.number : ""), detail: v.date + " · " + ((E(v).filter((e) => e.amount < 0)[0] || {}).ledger || ""), amount: r2(E(v).reduce((t, e) => t + Math.max(e.amount, 0), 0)) })) });
    out.push({ id: "cash-neg", title: "Cash balance below zero", level: "bad", items: ledgers.rows.filter((r) => /cash/i.test(r.parent || "") && r.closing > 0.005).map((r) => ({ label: r.name, detail: r.parent + " · cash cannot be negative", amount: r2(r.closing) })) });
    return out;
  }


  /* ---------- reports tab ---------- */
  function monthList(fy) { const y = +fy.from.slice(0, 4), out = []; for (let i = 0; i < 12; i++) { const m = ((3 + i) % 12) + 1, yy = m >= 4 ? y : y + 1; out.push(`${yy}-${String(m).padStart(2, "0")}`); } return out; }
  function monthly(ledgers, vouchers, fy) {
    const flip = ledgers.flipped ? -1 : 1, nat = new Map(ledgers.rows.map((r) => [r.name, r.nature])), cash = new Set(ledgers.rows.filter((r) => r.kind === "cash").map((r) => r.name));
    const M = new Map(monthList(fy).map((m) => [m, { month: m, sales: 0, purchases: 0, receipts: 0, payments: 0 }]));
    vouchers.filter((v) => !v.cancelled && !v.optional).forEach((v) => {
      const m = M.get(v.date.slice(0, 7)); if (!m) return;
      v.entries.forEach((e) => { const a = e.amount * flip, n = nat.get(e.ledger);
        if (n === "sales") m.sales += a;            // credit = sale
        if (n === "purchase") m.purchases += -a;    // debit = purchase
        if (cash.has(e.ledger)) { if (v.type === "Receipt" && a < 0) m.receipts += -a; if (v.type === "Payment" && a > 0) m.payments += a; } });
    });
    return [...M.values()].map((m) => ({ month: m.month, sales: r2(m.sales), purchases: r2(m.purchases), receipts: r2(m.receipts), payments: r2(m.payments) }));
  }
  function profit(ledgers) {
    let inc = 0, exp = 0, sales = 0, purch = 0;
    ledgers.rows.forEach((r) => { if (r.nature === "sales") { sales += r.closing; inc += r.closing; } else if (r.nature === "income") inc += r.closing; else if (r.nature === "purchase") { purch += -r.closing; exp += -r.closing; } else if (r.nature === "expense") exp += -r.closing; });
    return { income: r2(inc), expenses: r2(exp), net: r2(inc - exp), sales: r2(sales), purchases: r2(purch), margin: inc ? r2(((inc - exp) / inc) * 100) : 0 };
  }
  /* bills by age without bill-wise data: the balance is matched to the newest entries on that side (FIFO) */
  function ageing(ledgers, vouchers, side, today) {
    const flip = ledgers.flipped ? -1 : 1, live = vouchers.filter((v) => !v.cancelled && !v.optional), day = (d) => Math.floor(Date.parse(d + "T00:00:00Z") / 86400000), t0 = day(today);
    const rows = ledgers.rows.filter((r) => (side === "recv" ? r.kind === "debtor" && -r.closing > 0.005 : r.kind === "creditor" && r.closing > 0.005));
    const out = [], B = [0, 0, 0, 0], bi = (age) => (age <= 30 ? 0 : age <= 60 ? 1 : age <= 90 ? 2 : 3);
    rows.forEach((r) => {
      let left = side === "recv" ? -r.closing : r.closing; const b = [0, 0, 0, 0];
      const ents = []; live.forEach((v) => v.entries.forEach((e) => { if (e.ledger !== r.name) return; const a = e.amount * flip; if (side === "recv" ? a < 0 : a > 0) ents.push({ d: v.date, a: Math.abs(a) }); }));
      ents.sort((x, y) => (x.d < y.d ? 1 : x.d > y.d ? -1 : 0));
      for (const e of ents) { if (left <= 0.005) break; const take = Math.min(left, e.a); b[bi(t0 - day(e.d))] += take; left -= take; }
      if (left > 0.005) b[3] += left; // opening balance / older than this year
      b.forEach((x, i) => (B[i] += x));
      out.push({ name: r.name, total: r2(b.reduce((s, x) => s + x, 0)), buckets: b.map(r2) });
    });
    out.sort((a, c) => c.total - a.total);
    return { buckets: B.map(r2), total: r2(B.reduce((s, x) => s + x, 0)), parties: out };
  }
  function topParties(ledgers, vouchers, from, to) {
    const flip = ledgers.flipped ? -1 : 1, cust = new Map(), pay = new Map();
    vouchers.filter((v) => !v.cancelled && !v.optional && v.date >= from && v.date <= to).forEach((v) => {
      const D = v.entries.filter((e) => e.amount * flip < 0);
      if (v.type === "Sales" && D.length) { const e = D.sort((a, b) => a.amount * flip - b.amount * flip)[0]; cust.set(e.ledger, (cust.get(e.ledger) || 0) - e.amount * flip); }
      if (v.type === "Payment") D.forEach((e) => pay.set(e.ledger, (pay.get(e.ledger) || 0) - e.amount * flip));
    });
    const top = (m) => [...m.entries()].map(([name, amt]) => ({ name, amt: r2(amt) })).sort((a, b) => b.amt - a.amt).slice(0, 6);
    return { customers: top(cust), payees: top(pay) };
  }


  /* ---- Day Book helpers ---- */
  function groupDays(rows) { // rows are already newest first
    const out = [], by = new Map();
    rows.forEach((r) => { let g = by.get(r.date); if (!g) { g = { date: r.date, rows: [], total: 0 }; by.set(r.date, g); out.push(g); } g.rows.push(r); g.total = r2(g.total + r.amount); });
    return out;
  }
  function typeCounts(rows) { const o = {}; rows.forEach((r) => { o[r.type] = (o[r.type] || 0) + 1; }); return o; }

  /* ---- Ledger list helpers ---- */
  const KIND_OF_ROW = (r) => r.kind === "debtor" ? "debtor" : r.kind === "creditor" ? "creditor" : r.kind === "cash" ? "cash"
    : (r.nature === "sales" || r.nature === "income") ? "income" : (r.nature === "purchase" || r.nature === "expense") ? "expense" : "other";
  function ledgerTabs(rows) { const c = { all: rows.length, debtor: 0, creditor: 0, cash: 0, income: 0, expense: 0, other: 0 }; rows.forEach((r) => { c[KIND_OF_ROW(r)]++; }); return c; }
  function filterLedgers(rows, o) {
    o = o || {}; const q = (o.q || "").toLowerCase().trim();
    let out = rows.filter((r) => (!o.kind || o.kind === "all" || KIND_OF_ROW(r) === o.kind) && (!q || (r.name + " " + r.parent + " " + (r.phone || "")).toLowerCase().includes(q)));
    out = out.slice().sort(o.sort === "az" ? (a, b) => a.name.localeCompare(b.name) : (a, b) => Math.abs(b.closing) - Math.abs(a.closing));
    const dr = r2(out.reduce((s, r) => s + (r.closing < 0 ? -r.closing : 0), 0)), cr = r2(out.reduce((s, r) => s + (r.closing > 0 ? r.closing : 0), 0));
    return { rows: out, dr, cr };
  }
  /* month-wise debit/credit and closing balance of one statement (lines oldest first) */
  function statementMonths(lines) {
    const out = [], by = new Map();
    lines.forEach((l) => { const m = l.date.slice(0, 7); let g = by.get(m); if (!g) { g = { month: m, debit: 0, credit: 0, closing: 0, n: 0 }; by.set(m, g); out.push(g); } g.debit = r2(g.debit + l.debit); g.credit = r2(g.credit + l.credit); g.closing = l.balance; g.n++; });
    return out;
  }
  function statementTotals(lines) { return { debit: r2(lines.reduce((s, l) => s + l.debit, 0)), credit: r2(lines.reduce((s, l) => s + l.credit, 0)), n: lines.length }; }

  /* ---- biggest expense and income heads, with share of the total ---- */
  function topHeads(ledgers, n) {
    n = n || 8; const exp = [], inc = [];
    ledgers.rows.forEach((r) => {
      if (r.nature === "expense" || r.nature === "purchase") { if (-r.closing > 0.005) exp.push({ name: r.name, group: r.parent, amt: r2(-r.closing) }); }
      else if (r.nature === "sales" || r.nature === "income") { if (r.closing > 0.005) inc.push({ name: r.name, group: r.parent, amt: r2(r.closing) }); }
    });
    const fin = (a) => { const tot = a.reduce((s, x) => s + x.amt, 0); a.sort((x, y) => y.amt - x.amt); return { total: r2(tot), rows: a.slice(0, n).map((x) => ({ ...x, pct: tot ? Math.round((x.amt / tot) * 1000) / 10 : 0 })), more: Math.max(0, a.length - n) }; };
    return { expense: fin(exp), income: fin(inc) };
  }

  /* ---- CSV for download (Excel-friendly, quotes doubled) ---- */
  function csv(headers, rows) {
    const q = (v) => { v = v == null ? "" : String(v); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    return [headers].concat(rows).map((r) => r.map(q).join(",")).join("\r\n") + "\r\n";
  }

  /* ---- TDS helpers: quarters, due dates (a reminder only, nothing is filed), TDS ledger balances ---- */
  const pad = (n) => String(n).padStart(2, "0"), ymd = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
  function tdsQuarter(fy, q) { // q = 1..4 within the FY that starts on fy.from (1 Apr)
    const y = +fy.from.slice(0, 4), R = [[ymd(y, 4, 1), ymd(y, 6, 30)], [ymd(y, 7, 1), ymd(y, 9, 30)], [ymd(y, 10, 1), ymd(y, 12, 31)], [ymd(y + 1, 1, 1), ymd(y + 1, 3, 31)]];
    return R[q - 1];
  }
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  /* next dates on or after `today`: the monthly deposit (7th of the next month, 30 April for March) and the quarterly return (26Q) */
  function tdsDue(today) {
    const y = +today.slice(0, 4), m = +today.slice(5, 7), dep = [];
    for (let k = -2; k <= 0; k++) { let mm = m + k, yy = y; while (mm < 1) { mm += 12; yy--; } const due = mm === 3 ? ymd(yy, 4, 30) : mm === 12 ? ymd(yy + 1, 1, 7) : ymd(yy, mm + 1, 7); dep.push({ month: MONTHS[mm - 1] + " " + yy, due }); }
    const deposit = dep.filter((x) => x.due >= today).sort((a, b) => (a.due < b.due ? -1 : 1))[0];
    const rets = []; for (let yy = y - 1; yy <= y; yy++) rets.push({ q: "Q1 (Apr to Jun " + yy + ")", due: ymd(yy, 7, 31) }, { q: "Q2 (Jul to Sep " + yy + ")", due: ymd(yy, 10, 31) }, { q: "Q3 (Oct to Dec " + yy + ")", due: ymd(yy + 1, 1, 31) }, { q: "Q4 (Jan to Mar " + (yy + 1) + ")", due: ymd(yy + 1, 5, 31) });
    const ret = rets.filter((x) => x.due >= today).sort((a, b) => (a.due < b.due ? -1 : 1))[0];
    return { deposit, ret };
  }
  function tdsBalances(ledgers) { // credit balance in a TDS ledger = still to be deposited
    const rows = ledgers.rows.filter((r) => /^tds\b/i.test(r.name) || (/duties/i.test(r.parent) && /\btds\b/i.test(r.name))).map((r) => ({ name: r.name, bal: r2(r.closing) }));
    return { rows, payable: r2(rows.reduce((s, x) => s + (x.bal > 0 ? x.bal : 0), 0)) };
  }

  /* this month against last month, for the Overview. pct is null when last month had nothing to compare with */
  function compare(mo, today) {
    const cur = today.slice(0, 7), d = new Date(cur + "-01T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() - 1);
    const prev = d.toISOString().slice(0, 7), c = mo.find((x) => x.month === cur) || {}, p = mo.find((x) => x.month === prev) || {}, out = {};
    ["sales", "purchases", "receipts", "payments"].forEach((k) => { const a = c[k] || 0, b = p[k] || 0; out[k] = { cur: a, prev: b, pct: b ? Math.round(((a - b) / b) * 1000) / 10 : null }; });
    return out;
  }
  /* "Prove it": the lines behind a headline number. Every list adds up to the number shown; if it cannot, matches is false and the caller says so. */
  function prove(kind, ledgers, vouchers, today, fy) {
    const L = ledgers.rows, live = vouchers.filter((v) => !v.cancelled && !v.optional), flip = ledgers.flipped ? -1 : 1;
    const mStart = monthStart(today), out = { kind, title: "", source: "", rows: [], total: 0, shown: 0, matches: true };
    const fin = (shownTotal, headline) => { out.shown = r2(shownTotal); out.total = r2(headline); out.matches = Math.abs(out.shown - out.total) < 0.01; return out; };
    if (kind === "owed" || kind === "owe" || kind === "cash") {
      const o = overview(ledgers, vouchers, today);
      const pick = kind === "owed" ? L.filter((r) => r.kind === "debtor" && -r.closing > 0.005).map((r) => ({ label: r.name, sub: r.parent, amount: -r.closing }))
        : kind === "owe" ? L.filter((r) => r.kind === "creditor" && r.closing > 0.005).map((r) => ({ label: r.name, sub: r.parent, amount: r.closing }))
        : L.filter((r) => r.kind === "cash").map((r) => ({ label: r.name, sub: r.parent, amount: -r.closing }));
      out.title = kind === "owed" ? "Owed to you" : kind === "owe" ? "You owe" : "Cash and bank";
      out.source = "Closing balance of each ledger as Tally reports it.";
      out.rows = pick.sort((a, b) => b.amount - a.amount);
      return fin(out.rows.reduce((t, x) => t + x.amount, 0), kind === "owed" ? o.owed : kind === "owe" ? o.owe : o.cash);
    }
    const cashSet = new Set(L.filter((r) => r.kind === "cash").map((r) => r.name)), inMonth = live.filter((v) => v.date >= mStart && v.date <= today);
    if (kind === "recMonth" || kind === "payMonth") {
      const rec = kind === "recMonth", o = overview(ledgers, vouchers, today);
      inMonth.filter((v) => v.type === (rec ? "Receipt" : "Payment")).forEach((v) => {
        const bankE = v.entries.filter((e) => cashSet.has(e.ledger)), a = r2(bankE.reduce((t, e) => t + (rec ? (e.amount < 0 ? -e.amount : 0) : (e.amount > 0 ? e.amount : 0)), 0));
        if (a <= 0) return; const other = v.entries.filter((e) => !cashSet.has(e.ledger)).sort((x, y) => Math.abs(y.amount) - Math.abs(x.amount))[0];
        out.rows.push({ label: (other && other.ledger) || v.narration || v.type, sub: `${v.date} · ${v.type} ${v.number || ""}`.trim(), amount: a, date: v.date, number: v.number });
      });
      out.rows.sort((a, b) => (a.date < b.date ? 1 : -1));
      out.title = rec ? "Receipts this month" : "Paid this month"; out.source = "Receipt and Payment vouchers dated this month that touch a cash or bank ledger.";
      return fin(out.rows.reduce((t, x) => t + x.amount, 0), rec ? o.recMonth : o.payMonth);
    }
    if (kind === "salesMonth") {
      const nat = new Map(L.map((r) => [r.name, r.nature])), cur = monthly(ledgers, vouchers, fy).find((x) => x.month === today.slice(0, 7));
      inMonth.forEach((v) => { const a = r2(v.entries.reduce((t, e) => t + (nat.get(e.ledger) === "sales" ? e.amount * flip : 0), 0)); if (!a) return;
        const party = v.entries.filter((e) => nat.get(e.ledger) !== "sales").sort((x, y) => Math.abs(y.amount) - Math.abs(x.amount))[0];
        out.rows.push({ label: (party && party.ledger) || v.type, sub: `${v.date} · ${v.type} ${v.number || ""}`.trim(), amount: a, date: v.date, number: v.number }); });
      out.rows.sort((a, b) => (a.date < b.date ? 1 : -1));
      out.title = "Sales this month"; out.source = "Vouchers dated this month with a credit to a sales ledger (credit notes show as minus).";
      return fin(out.rows.reduce((t, x) => t + x.amount, 0), cur ? cur.sales : 0);
    }
    return null;
  }

  return { prove, compare, tdsQuarter, tdsDue, tdsBalances, groupDays, typeCounts, ledgerTabs, filterLedgers, statementMonths, statementTotals, topHeads, csv, monthList, monthly, profit, ageing, topParties, natureOf, checks, fyRange, monthStart, groupChain, kindOf, buildLedgers, overview, dayBook, statement, contractors, r2 };
});
