/* "Ask your books": plain questions answered from the Tally data already loaded in the app.
   Keyword rules, not AI. Every answer says where it came from. Pure functions. */
(function (root, factory) { if (typeof module === "object" && module.exports) module.exports = factory(require("./reports.js")); else root.Ask = factory(root.Reports); })(typeof self !== "undefined" ? self : this, function (R) {
  "use strict";
  const r2 = (n) => Math.round(n * 100) / 100;
  const MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const STOP = new Set(["the", "and", "of", "for", "to", "from", "pvt", "ltd", "private", "limited", "co", "company", "m/s", "ms", "mr", "mrs", "shri", "sri"]);
  const toks = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w.length > 1 && !STOP.has(w));
  const addDays = (iso, n) => new Date(Date.parse(iso + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
  const monthEnd = (ym) => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };

  /* the ledger a question talks about: its name holds every meaningful word of the question, or most of its own words are in the question */
  function findLedger(q, rows, skip) {
    const qt = [...new Set(toks(q))], key = qt.filter((w) => !(skip && skip.has(w))); let best = null, bs = 0;
    rows.forEach((r) => {
      const nt = toks(r.name); if (!nt.length) return;
      const hit = nt.filter((w) => qt.includes(w)).length, sc = hit / nt.length, all = key.length > 0 && key.every((w) => nt.includes(w));
      const score = all ? 1 + hit / 10 : sc >= 0.6 ? sc : 0;
      if (score > bs || (score === bs && score > 0 && Math.abs(r.closing) > Math.abs(best.closing))) { best = r; bs = score; }
    });
    return best;
  }

  /* period words -> { from, to, label } (null when the question names none) */
  function period(t, today, fy) {
    const ym = today.slice(0, 7);
    if (/\byesterday\b/.test(t)) { const d = addDays(today, -1); return { from: d, to: d, label: "yesterday" }; }
    if (/\btoday\b/.test(t)) return { from: today, to: today, label: "today" };
    if (/\bthis week\b/.test(t)) return { from: addDays(today, -6), to: today, label: "the last 7 days" };
    if (/\blast month\b/.test(t)) { const d = new Date(Date.parse(ym + "-01T00:00:00Z")); d.setUTCMonth(d.getUTCMonth() - 1); const m = d.toISOString().slice(0, 7); return { from: m + "-01", to: monthEnd(m), label: "last month" }; }
    if (/\bthis month\b/.test(t)) return { from: ym + "-01", to: today, label: "this month" };
    if (/\b(this year|this fy|financial year|year so far|so far)\b/.test(t) && fy) return { from: fy.from, to: today < fy.to ? today : fy.to, label: "this financial year (" + fy.label + ")" };
    const m = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b(?:\s+(\d{4}))?/.exec(t);
    if (m && fy) {
      const mi = MON.indexOf(m[1]) + 1, y0 = +fy.from.slice(0, 4), y = m[2] ? +m[2] : (mi >= +fy.from.slice(5, 7) ? y0 : y0 + 1), key = y + "-" + String(mi).padStart(2, "0");
      return { from: key + "-01", to: monthEnd(key), label: m[1][0].toUpperCase() + m[1].slice(1) + " " + y };
    }
    return null;
  }

  /* sales, purchases, receipts, payments between two dates, the same way Reports counts them */
  function sums(ledgers, vouchers, from, to) {
    const flip = ledgers.flipped ? -1 : 1, nat = new Map(ledgers.rows.map((r) => [r.name, r.nature])), cash = new Set(ledgers.rows.filter((r) => r.kind === "cash").map((r) => r.name));
    const o = { sales: 0, purchases: 0, receipts: 0, payments: 0, n: 0 };
    vouchers.filter((v) => !v.cancelled && !v.optional && v.date >= from && v.date <= to).forEach((v) => {
      o.n++; v.entries.forEach((e) => { const a = e.amount * flip, n = nat.get(e.ledger);
        if (n === "sales") o.sales += a; if (n === "purchase") o.purchases += -a;
        if (cash.has(e.ledger)) { if (v.type === "Receipt" && a < 0) o.receipts += -a; if (v.type === "Payment" && a > 0) o.payments += a; } });
    });
    Object.keys(o).forEach((k) => { if (k !== "n") o[k] = r2(o[k]); });
    return o;
  }

  const EXAMPLES = ["How much does <party> owe me?", "Sales this month", "Cash and bank balance", "Who owes me the most?", "What do I owe?", "Profit this year", "TDS to deposit", "Last payment to <party>"];
  const ans = (title, rows, note, go) => ({ ok: true, title, rows: rows || [], note: note || "", go: go || "" });

  function answer(q, ctx) {
    const { ledgers, vouchers, fy, today } = ctx, t = " " + String(q || "").toLowerCase().replace(/[₹?!,]/g, " ").replace(/\s+/g, " ").trim() + " ";
    if (!ledgers || !vouchers) return { ok: false, title: "Data is still loading", rows: [], note: "Try again in a moment." };
    if (t.trim().length < 3) return { ok: false, title: "Type a question", rows: [], note: "For example: " + EXAMPLES.slice(0, 3).join(" · ") };
    const ov = R.overview(ledgers, vouchers, today), per = period(t, today, fy);
    const asOf = "From your Tally books, as loaded in this app";
    const money = (n) => "₹" + Number(n).toLocaleString("en-IN", { maximumFractionDigits: 0 });
    const intent = /(owe|owes|owed|outstanding|balance|due|pending|receivable|payable)/.test(t);
    const rowsBy = ledgers.rows, skip = new Set(toks("owe owes owed outstanding balance due pending receivable payable how much does what is the sales purchases purchase receipts receipt payments payment last latest recent entry entries paid received me my you your did who which are was in on at by with most least top from to pay"));
    const party = findLedger(t, rowsBy.filter((r) => r.kind !== "cash" && r.nature !== "sales" && r.nature !== "purchase"), skip);

    if (/\b(last|latest|recent)\b.*\b(payment|receipt|entry|entries|paid|received)\b/.test(t) && party) {
      const st = R.statement(party.name, ledgers, vouchers, "0000-01-01", "9999-12-31"), L = st ? st.lines.slice(-4).reverse() : [];
      if (!L.length) return ans(party.name, [], "No entries for this party in the loaded period.", "ledgers");
      return ans("Latest entries for " + party.name, L.map((l) => ({ l: l.date + " · " + l.type + (l.number ? " " + l.number : ""), r: money(l.debit || l.credit) + (l.debit ? " Dr" : " Cr") })), asOf, "ledgers");
    }
    if (party && (intent || !per)) {
      const bal = r2(party.closing), recv = party.kind === "debtor", pay = party.kind === "creditor";
      const owes = recv ? -bal : pay ? bal : 0;
      const text = recv ? (owes > 0.005 ? party.name + " owes you " + money(owes) : owes < -0.005 ? "You owe " + party.name + " " + money(-owes) + " (advance received)" : party.name + " owes nothing") : pay ? (owes > 0.005 ? "You owe " + party.name + " " + money(owes) : owes < -0.005 ? party.name + " owes you " + money(-owes) + " (advance paid)" : "You owe " + party.name + " nothing") : party.name + " closing balance " + money(Math.abs(bal)) + (bal < 0 ? " Dr" : " Cr");
      return ans(text, [{ l: "Group", r: party.parent }], asOf + " (closing balance)", "ledgers");
    }
    if (/\b(cash|bank|money)\b/.test(t) && !/\b(payment|paid|receipt|received)\b/.test(t)) {
      const rows = ov.cashLedgers.filter((c) => Math.abs(c.amt) > 0.005).sort((a, b) => b.amt - a.amt).map((c) => ({ l: c.name, r: money(c.amt) }));
      return ans("Cash and bank: " + money(ov.cash), rows.slice(0, 8), asOf + " (closing balances)", "reports");
    }
    if (/\bprofit|loss|margin\b/.test(t)) {
      const p = R.profit(ledgers); return ans((p.net >= 0 ? "Net profit " : "Net loss ") + money(Math.abs(p.net)) + " this financial year", [{ l: "Income", r: money(p.income) }, { l: "Expenses", r: money(p.expenses) }, { l: "Margin", r: p.margin + "%" }], "From income and expense ledger balances. Stock adjustments are not included.", "reports");
    }
    if (/\btds\b/.test(t)) {
      const tb = R.tdsBalances(ledgers), due = R.tdsDue(today), rows = tb.rows.slice(0, 6).map((x) => ({ l: x.name, r: money(x.bal) }));
      return ans(tb.payable > 0 ? money(tb.payable) + " TDS still to deposit" : "No TDS balance to deposit", rows.concat([{ l: "Next deposit date", r: due.deposit.due }, { l: "Next quarterly return (26Q)", r: due.ret.due }]), "Dates are a reminder only. Check with your CA.", "contractors");
    }
    if (/(over ?due|ageing|aging|90|old(est)?|late)/.test(t) && /(owe|due|bill|receivable|pay|outstanding|over ?due|old)/.test(t)) {
      const side = /(i owe|payable|to pay|my bills|suppliers)/.test(t) ? "pay" : "recv", ag = R.ageing(ledgers, vouchers, side, today), nm = ["0 to 30 days", "31 to 60 days", "61 to 90 days", "Over 90 days"];
      return ans((side === "recv" ? "Owed to you: " : "You owe: ") + money(ag.total), ag.buckets.map((b, i) => ({ l: nm[i], r: money(b) })), "Age is worked out from each party's latest entries, so check before acting.", "reports");
    }
    if (/(who|which|top|biggest|most).*(owe|owes|customer|debtor|receivable|pay me)|owe me|owed to me|to receive|receivable/.test(t)) {
      const top = ov.topRecv; return ans("Owed to you: " + money(ov.owed), top.map((x) => ({ l: x.name, r: money(x.amt) })), asOf + " (closing balances)", "reminders");
    }
    if (/(i owe|we owe|payable|to pay|pay to|suppliers|creditors|my dues|what do i owe)/.test(t)) {
      const top = ov.topPay; return ans("You owe: " + money(ov.owe), top.map((x) => ({ l: x.name, r: money(x.amt) })), asOf + " (closing balances)", "reports");
    }
    if (/(top|biggest|best|largest).*(customer|client|buyer)|customer.*(top|biggest)/.test(t)) {
      const tp = R.topParties(ledgers, vouchers, fy.from, fy.to).customers; return ans("Top customers by sales this financial year", tp.map((x) => ({ l: x.name, r: money(x.amt) })), asOf, "reports");
    }
    if (/(top|biggest|largest).*(vendor|supplier|payee|paid)/.test(t)) {
      const tp = R.topParties(ledgers, vouchers, fy.from, fy.to).payees; return ans("Biggest payments this financial year", tp.map((x) => ({ l: x.name, r: money(x.amt) })), asOf, "reports");
    }
    const kind = /\bsales?\b|\bsold\b|\brevenue\b|\bturnover\b/.test(t) ? "sales" : /\bpurchases?\b|\bbought\b/.test(t) ? "purchases" : /\b(receipts?|received|collections?|collected)\b/.test(t) ? "receipts" : /\b(payments?|paid|spent|spending)\b/.test(t) ? "payments" : "";
    if (kind) {
      const p = per || { from: today.slice(0, 7) + "-01", to: today, label: "this month" }, s = sums(ledgers, vouchers, p.from, p.to);
      const nm = { sales: "Sales", purchases: "Purchases", receipts: "Money received", payments: "Money paid out" };
      return ans(nm[kind] + " " + p.label + ": " + money(s[kind]), [{ l: "Sales", r: money(s.sales) }, { l: "Purchases", r: money(s.purchases) }, { l: "Received", r: money(s.receipts) }, { l: "Paid out", r: money(s.payments) }], (p.from === p.to ? p.from : p.from + " to " + p.to) + " · " + s.n + " entries. Sales and purchases exclude GST.", "reports");
    }
    return { ok: false, title: "I could not match that question", rows: [], note: "Try: " + EXAMPLES.join(" · ") };
  }
  return { answer, period, sums, findLedger, EXAMPLES };
});
