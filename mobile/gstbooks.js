/* GST from your own books: monthly outward supplies, tax collected, ITC booked, GST paid, and GSTIN checks.
   Pure functions. These numbers come from Tally vouchers, not from the GST portal, so they are for comparing and planning, never for filing. */
(function (root, factory) { if (typeof module === "object" && module.exports) module.exports = factory(); else root.GstBooks = factory(); })(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const STATES = { "01": "Jammu & Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand", "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh", "10": "Bihar", "11": "Sikkim", "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur", "15": "Mizoram", "16": "Tripura", "17": "Meghalaya", "18": "Assam", "19": "West Bengal", "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh", "24": "Gujarat", "26": "Dadra & Nagar Haveli and Daman & Diu", "27": "Maharashtra", "29": "Karnataka", "30": "Goa", "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry", "35": "Andaman & Nicobar", "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh", "97": "Other Territory", "99": "Centre Jurisdiction" };
  const CH = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  function gstinCheck(g) { let sum = 0; for (let i = 0; i < 14; i++) { const v = CH.indexOf(g[i]); const p = v * (i % 2 === 0 ? 1 : 2); sum += Math.floor(p / 36) + (p % 36); } return CH[(36 - (sum % 36)) % 36]; }
  /* -> {ok, reason, state, pan}. Offline only: the format and the check character. It cannot say whether the registration is active. */
  function validateGstin(raw) {
    const g = String(raw || "").trim().toUpperCase().replace(/\s+/g, "");
    if (!g) return { ok: false, gstin: g, reason: "Empty" };
    if (g.length !== 15) return { ok: false, gstin: g, reason: "Must be 15 characters" };
    if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g)) return { ok: false, gstin: g, reason: "Wrong format" };
    if (!STATES[g.slice(0, 2)]) return { ok: false, gstin: g, reason: "State code " + g.slice(0, 2) + " does not exist" };
    if (gstinCheck(g) !== g[14]) return { ok: false, gstin: g, reason: "Check character is wrong, so a letter or digit was mistyped" };
    return { ok: true, gstin: g, state: STATES[g.slice(0, 2)], pan: g.slice(2, 12), reason: "" };
  }
  function parseGstins(text) {
    const seen = new Set(), out = [];
    String(text || "").toUpperCase().split(/[\s,;|]+/).filter(Boolean).forEach((t) => { if (seen.has(t)) return; seen.add(t); out.push(validateGstin(t)); });
    return out;
  }

  /* which ledgers hold GST: head (cgst, sgst, igst) and direction (out = collected on sales, in = input credit) */
  function taxLedger(name, cfg) {
    const c = cfg || {}, n = String(name || "");
    const head = /igst/i.test(n) ? "igst" : /cgst/i.test(n) ? "cgst" : /sgst|utgst/i.test(n) ? "sgst" : "";
    if (!head) return null;
    const cap = head[0].toUpperCase() + head.slice(1);
    let dir = "";
    if (n === c["out" + cap]) dir = "out"; else if (n === c[head + "Ledger"]) dir = "in";
    else if (/output|outward|payable|collected/i.test(n)) dir = "out"; else if (/input|itc|receivable/i.test(n)) dir = "in";
    return { head, dir };
  }
  function monthKeys(fy) { // fy: {from, to}
    const out = []; let y = +fy.from.slice(0, 4), m = +fy.from.slice(5, 7); const end = fy.to.slice(0, 7);
    for (let i = 0; i < 12; i++) { const k = y + "-" + String(m).padStart(2, "0"); out.push(k); if (k >= end) break; m++; if (m > 12) { m = 1; y++; } }
    return out;
  }
  /* one row per month. Credit is positive in voucher entries (debit negative); ledgers.flipped says the file used the other sign. */
  function monthly(ledgers, vouchers, fy, cfg) {
    const flip = ledgers.flipped ? -1 : 1, nat = new Map(ledgers.rows.map((r) => [r.name, r.nature])), tl = new Map(), unknown = new Set();
    ledgers.rows.forEach((r) => { const t = taxLedger(r.name, cfg); if (t) { tl.set(r.name, t); if (!t.dir) unknown.add(r.name); } });
    const M = new Map(monthKeys(fy).map((k) => [k, { month: k, taxable: 0, cgst: 0, sgst: 0, igst: 0, itcCgst: 0, itcSgst: 0, itcIgst: 0, invoices: 0, notes: 0 }]));
    (vouchers || []).forEach((v) => {
      if (v.cancelled || v.optional) return; const m = M.get(v.date.slice(0, 7)); if (!m) return;
      const pay = /^(payment|contra|receipt)$/i.test(v.type); /* paying GST to the government is not tax collected */
      let sales = 0;
      v.entries.forEach((e) => {
        const a = e.amount * flip, t = tl.get(e.ledger);
        if (nat.get(e.ledger) === "sales") sales += a;
        if (pay) return;
        if (t && t.dir === "out") m[t.head] += a;
        else if (t && t.dir === "in") m["itc" + t.head[0].toUpperCase() + t.head.slice(1)] += -a;
      });
      m.taxable += sales; if (sales > 0.005) m.invoices++; else if (sales < -0.005) m.notes++;
    });
    const rows = [...M.values()].map((m) => { const o = {}; Object.keys(m).forEach((k) => { o[k] = typeof m[k] === "number" && k !== "invoices" && k !== "notes" ? r2(m[k]) : m[k]; });
      o.tax = r2(o.cgst + o.sgst + o.igst); o.itc = r2(o.itcCgst + o.itcSgst + o.itcIgst); o.net = r2(o.tax - o.itc); return o; });
    return { rows, unknown: [...unknown] };
  }
  function total(rows) {
    const t = { taxable: 0, cgst: 0, sgst: 0, igst: 0, itcCgst: 0, itcSgst: 0, itcIgst: 0, invoices: 0, notes: 0 };
    rows.forEach((r) => Object.keys(t).forEach((k) => { t[k] += r[k]; }));
    Object.keys(t).forEach((k) => { if (k !== "invoices" && k !== "notes") t[k] = r2(t[k]); });
    t.tax = r2(t.cgst + t.sgst + t.igst); t.itc = r2(t.itcCgst + t.itcSgst + t.itcIgst); t.net = r2(t.tax - t.itc); return t;
  }
  /* payments to the government as booked: a Payment, Contra or Journal that debits a GST ledger and is not a sale or purchase */
  function gstPayments(ledgers, vouchers, cfg, from, to) {
    const tl = new Map(); ledgers.rows.forEach((r) => { const t = taxLedger(r.name, cfg); if (t) tl.set(r.name, t); });
    const flip = ledgers.flipped ? -1 : 1, out = [];
    (vouchers || []).forEach((v) => {
      if (v.cancelled || v.optional || !/^(payment|journal|contra)$/i.test(v.type) || v.date < from || v.date > to) return;
      const dr = v.entries.filter((e) => tl.has(e.ledger) && e.amount * flip < 0);
      if (!dr.length) return;
      const amount = r2(dr.reduce((s, e) => s - e.amount * flip, 0));
      out.push({ date: v.date, type: v.type, number: v.number, ledger: dr.map((e) => e.ledger).join(", "), amount, narration: v.narration || "", reference: v.reference || "" });
    });
    return out.sort((a, b) => (a.date < b.date ? 1 : -1));
  }
  function gstBalances(ledgers, cfg) {
    return ledgers.rows.map((r) => ({ r, t: taxLedger(r.name, cfg) })).filter((x) => x.t).map((x) => ({ name: x.r.name, head: x.t.head, dir: x.t.dir, closing: r2((ledgers.flipped ? -1 : 1) * x.r.closing) }));
  }
  return { validateGstin, parseGstins, taxLedger, monthKeys, monthly, total, gstPayments, gstBalances, STATES };
});
