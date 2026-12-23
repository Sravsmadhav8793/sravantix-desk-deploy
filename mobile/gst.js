/* GST 2B match: reads a GSTR-2B JSON (the file the GST portal gives under Returns > GSTR-2B > Download)
   and matches its invoices against the purchase entries already loaded from Tally.
   Pure functions, no network. Nothing here files a return or talks to the GST portal. */
(function (root, factory) { if (typeof module === "object" && module.exports) module.exports = factory(require("../invoice.js")); else root.Gst = factory(root.Invoice); })(typeof self !== "undefined" ? self : this, function (Invoice) {
  "use strict";
  const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
  const isoDate = (s) => {
    const t = String(s || "").trim();
    let m = t.match(/^(\d{2})[-\/](\d{2})[-\/](\d{4})$/); if (m) return `${m[3]}-${m[2]}-${m[1]}`;
    m = t.match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[1]}-${m[2]}-${m[3]}` : "";
  };
  const days = (a, b) => Math.abs((Date.parse(a + "T00:00:00Z") - Date.parse(b + "T00:00:00Z")) / 86400000);
  /* invoice numbers are typed differently on each side: 2024/25/001, 2024-25-1, INV 001 ... compare letters and digits only, ignoring leading zeros inside digit runs */
  const normInv = (s) => String(s || "").toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean).map((p) => p.replace(/(^|[A-Z])0+(\d)/g, "$1$2")).join("");
  const STOP = new Set(["the", "and", "of", "for", "pvt", "ltd", "private", "limited", "co", "company", "m", "s", "ms", "llp", "llc", "india"]);
  const toks = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w.length > 1 && !STOP.has(w));
  const nameScore = (a, b) => { const x = new Set(toks(a)), y = toks(b); if (!x.size || !y.length) return 0; const hit = y.filter((w) => x.has(w)).length; return hit / Math.max(x.size, y.length); };

  /* ---- read the portal's JSON. Two shapes exist for an invoice: tax amounts on the invoice itself, or inside items[] ---- */
  function sumTax(d) {
    const list = Array.isArray(d.items) ? d.items : Array.isArray(d.itms) ? d.itms.map((i) => i.itm_det || i) : null;
    const ALT = { igst: "iamt", cgst: "camt", sgst: "samt", cess: "csamt" };   // GSTR-2A names the tax amounts differently
    const one = (o, k) => (Number(o[k]) || 0) || (ALT[k] ? Number(o[ALT[k]]) || 0 : 0);
    const g = (k) => (list ? list.reduce((s, i) => s + one(i, k), 0) : one(d, k));
    return { taxable: r2(g("txval")), igst: r2(g("igst")), cgst: r2(g("cgst")), sgst: r2(g("sgst")), cess: r2(g("cess")) };
  }
  function parse2b(input) {
    let j = input; if (typeof j === "string") j = JSON.parse(j);
    const d = j && (j.data || j);
    if (!d || !d.docdata) throw new Error("This does not look like a GSTR-2B JSON from the GST portal (no document data found).");
    const rows = [], own = d.gstin || "", period = String(d.rtnprd || "");
    const take = (kind, arr, listKey, noKey, dtKey, sign, amended) => (arr || []).forEach((s) => (s[listKey] || []).forEach((x) => {
      const t = sumTax(x), val = Number(x.val) || 0;
      rows.push({
        kind, gstin: String(s.ctin || "").toUpperCase(), name: s.trdnm || "", period, filed: s.supfildt || "",
        no: String(x[noKey] || ""), date: isoDate(x[dtKey]), value: r2(val * sign),
        taxable: r2(t.taxable * sign), igst: r2(t.igst * sign), cgst: r2(t.cgst * sign), sgst: r2(t.sgst * sign), cess: r2(t.cess * sign),
        itc: String(x.itcavl || "Y").toUpperCase() !== "N", reason: x.rsn || "", reverse: String(x.rev || "N").toUpperCase() === "Y", amended: !!amended,
      });
    }));
    const dd = d.docdata;
    take("Invoice", dd.b2b, "inv", "inum", "dt", 1);
    take("Credit note", dd.cdnr, "nt", "ntnum", "dt", -1);
    take("Invoice", dd.b2ba, "inv", "inum", "dt", 1, true);
    take("Credit note", dd.cdnra, "nt", "ntnum", "dt", -1, true);
    return { gstin: own, period, rows };
  }

  /* GSTR-2A JSON (Returns > GSTR-2A > Download): b2b and cdn lists at the top level, tax amounts as iamt/camt/samt. The trade name is not in this file. */
  function parse2a(input) {
    let j = input; if (typeof j === "string") j = JSON.parse(j);
    const d = j && (j.data || j);
    if (!d || !(Array.isArray(d.b2b) || Array.isArray(d.cdn) || Array.isArray(d.cdnr))) throw new Error("This does not look like a GSTR-2A JSON from the GST portal (no b2b or credit/debit note list found).");
    const rows = [], own = d.gstin || "", period = String(d.fp || d.rtnprd || "");
    (d.b2b || []).forEach((s) => (s.inv || []).forEach((x) => { const t = sumTax(x); rows.push({ kind: "Invoice", gstin: String(s.ctin || "").toUpperCase(), name: s.trdnm || "", period, filed: s.fldtr1 || "", no: String(x.inum || ""), date: isoDate(x.idt || x.dt), value: r2(Number(x.val) || 0),
      taxable: t.taxable, igst: t.igst, cgst: t.cgst, sgst: t.sgst, cess: t.cess, itc: true, reason: "", reverse: String(x.rchrg || "N").toUpperCase() === "Y" }); }));
    (d.cdn || d.cdnr || []).forEach((s) => (s.nt || []).forEach((x) => { const t = sumTax(x), debit = String(x.ntty || x.typ || "C").toUpperCase() === "D", sg = debit ? 1 : -1;
      rows.push({ kind: debit ? "Invoice" : "Credit note", gstin: String(s.ctin || "").toUpperCase(), name: s.trdnm || "", period, filed: s.fldtr1 || "", no: String(x.nt_num || x.ntnum || ""), date: isoDate(x.nt_dt || x.dt), value: r2((Number(x.val) || 0) * sg),
        taxable: r2(t.taxable * sg), igst: r2(t.igst * sg), cgst: r2(t.cgst * sg), sgst: r2(t.sgst * sg), cess: r2(t.cess * sg), itc: true, reason: "", reverse: false }); }));
    return { gstin: own, period, rows };
  }

  /* ---- what the books hold: Purchase and Debit Note vouchers, and purchases booked as Journals (Desk itself books them that way), one row each.
     A Journal that does not look like a purchase is marked soft: it can prove a bill is already booked, but is never listed as "missing from the GST file". ---- */
  const SIDE = /\btds\b|round(ed|ing)?\s*off/i, GSTLED = /purchase|\b[csi]gst\b/i;
  function journalNos(v) {
    const ref = String(v.reference || ""), m = /\bRef:\s*([^|;]+?)\s*(?:\||;|$)/i.exec(v.narration || ""), i = ref.indexOf("-");
    return [ref, i > 0 ? ref.slice(i + 1) : "", m ? m[1] : ""].filter(Boolean);   // Desk writes "Supplier-INVNO" as the reference and "Ref: INVNO" in the narration
  }
  function booksRows(vouchers) {
    const out = [];
    (vouchers || []).forEach((v, idx) => {
      if (v.cancelled || v.optional) return;
      const isP = /purchase/i.test(v.type), isD = /debit note/i.test(v.type), isJ = /journal/i.test(v.type);
      if (!isP && !isD && !isJ) return;
      const pos = v.entries.filter((e) => e.amount > 0), neg = v.entries.filter((e) => e.amount < 0);
      if (isJ && !isP) {
        const cr = pos.filter((e) => !SIDE.test(e.ledger)).sort((a, b) => b.amount - a.amount); if (!cr.length) return;   // only TDS on the credit side: not a bill
        const total = r2(pos.filter((e) => !/round/i.test(e.ledger)).reduce((s, e) => s + e.amount, 0));
        const nos = journalNos(v), looks = neg.some((e) => GSTLED.test(e.ledger)) || /purchase invoice/i.test(v.narration || "");
        out.push({ idx, kind: "Invoice", date: v.date, number: v.number, no: nos[nos.length - 1] || v.number || "", nos, party: cr[0].ledger, value: total, journal: true, soft: !looks });
        return;
      }
      const total = r2(Math.max(pos.reduce((s, e) => s + e.amount, 0), neg.reduce((s, e) => s - e.amount, 0)));
      const party = (isP ? pos : neg).slice().sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))[0], no = v.reference || v.number || "";
      out.push({ idx, kind: isD ? "Credit note" : "Invoice", date: v.date, number: v.number, no, nos: [no], party: party ? party.ledger : "", value: isD ? -total : total });
    });
    return out;
  }

  /* ---- the match ---- */
  function reconcile(rows2b, vouchers, opt) {   // opt.ledgers: { GSTIN: supplier ledger } remembered for this company
    const o = Object.assign({ tol: 1, ledgers: {} }, opt || {}), books = booksRows(vouchers), used = new Set();
    const res = { matched: [], differs: [], probable: [], only2b: [], onlyBooks: [] };
    const byNo = new Map();
    const score = (r, b) => (o.ledgers[r.gstin] && o.ledgers[r.gstin] === b.party ? 1 : nameScore(r.name, b.party));
    books.forEach((b) => new Set(b.nos.map(normInv).filter(Boolean)).forEach((k) => { if (!byNo.has(k)) byNo.set(k, []); byNo.get(k).push(b); }));
    const left = [];
    rows2b.forEach((r) => {
      const c = (byNo.get(normInv(r.no)) || []).filter((b) => !used.has(b.idx) && b.kind === r.kind && (!b.journal || Math.abs(b.value - r.value) < o.tol || score(r, b) > 0));   // a Journal with another party and another amount only shares a number
      if (!c.length) { left.push(r); return; }
      c.sort((a, b) => Math.abs(a.value - r.value) - Math.abs(b.value - r.value) || score(r, b) - score(r, a));
      const best = c[0]; used.add(best.idx);
      const diff = r2(best.value - r.value);
      (Math.abs(diff) < o.tol ? res.matched : res.differs).push({ gst: r, book: best, diff });
    });
    left.forEach((r) => {   // invoice numbers differ: look for the same amount, close date and similar name
      let best = null, bs = 0;
      books.forEach((b) => {
        if (used.has(b.idx) || b.kind !== r.kind || Math.abs(b.value - r.value) >= o.tol) return;
        const dd = r.date && b.date ? days(r.date, b.date) : 99, ns = score(r, b);
        if (b.soft && ns < 0.4) return;
        if (dd > 31 && ns < 0.5) return;
        const sc = ns + (dd <= 7 ? 0.5 : dd <= 31 ? 0.2 : 0); if (sc > bs && (ns >= 0.4 || dd <= 7)) { bs = sc; best = b; }
      });
      if (best) { used.add(best.idx); res.probable.push({ gst: r, book: best, diff: r2(best.value - r.value) }); } else res.only2b.push(r);
    });
    const ym = (p) => (/^\d{6}$/.test(p) ? `${p.slice(2)}-${p.slice(0, 2)}` : "");
    const periods = new Set(rows2b.map((r) => ym(r.period)).filter(Boolean));
    res.onlyBooks = books.filter((b) => !used.has(b.idx) && !b.soft && (!periods.size || periods.has(b.date.slice(0, 7))));
    return res;
  }
  /* ---- booking the bills that are in the GST file but not in the books ---- */
  const sameName = (a, b) => { const x = toks(a), y = toks(b); return x.length > 0 && x.length === y.length && nameScore(a, b) === 1; };
  /* which supplier ledger: remembered for this GSTIN, else the one ledger with the same name, else the closest name as a guess to be confirmed */
  function pickSupplier(r, sups, names) {
    const k = sups && sups[r.gstin]; if (k && k.ledger && names.includes(k.ledger)) return Object.assign({ how: "remembered" }, k);
    const same = names.filter((n) => sameName(r.name, n)); if (same.length === 1) return { ledger: same[0], how: "name" };
    let best = "", bs = 0; names.forEach((n) => { const s = nameScore(r.name, n); if (s > bs) { bs = s; best = n; } });
    return bs >= 0.5 ? { ledger: best, how: "guess" } : { ledger: "", how: "" };
  }
  function billVoucher(r, sup, cfg) {   // exact tax from the GST file, so a bill with several rates is right too
    const v = Invoice.purchaseVoucher({ supplier: r.name || sup.ledger, supplierLedger: sup.ledger, gstin: r.gstin, invoiceNo: r.no, date: r.date, taxable: r.taxable, igst: r.igst, cgst: r.cgst, sgst: r.sgst, total: billTotal(r),
      purchaseLedger: sup.purchaseLedger || "", tdsRate: sup.tdsRate || 0, tdsLedger: sup.tdsLedger || (cfg && cfg.tdsLedger) }, cfg);
    return Object.assign(v, { total: billTotal(r) });
  }
  const billBase = (r) => r2(r.taxable + r.igst + r.cgst + r.sgst), billTotal = (r) => (r.value > 0 ? r.value : billBase(r));
  /* o = { ledger, purchaseLedger, tdsRate, how, confirmed, cfg, names:Set, vouchers, fy:{from}, today, sent:Set }  ->  { state: ready|check|blocked, notes, voucher } */
  function planBill(r, o) {
    const stop = [], ask = [], total = billTotal(r), base = billBase(r);
    if (r.kind !== "Invoice") stop.push("Credit note: enter it by hand");
    if (!r.no || !r.date) stop.push("No invoice number or date in the file");
    if (r.reverse) stop.push("Reverse charge: enter it by hand");
    if (r.cess) stop.push("Has cess: enter it by hand");
    if (!(r.taxable > 0)) stop.push("No taxable amount in the file");
    if (Math.abs(total - base) > 1) stop.push(`Taxable plus GST is ${base.toFixed(2)} but the bill total is ${total.toFixed(2)}`);
    if (r.date && o.fy && r.date < o.fy.from) stop.push("Dated before this financial year");
    if (r.date && o.today && r.date > o.today) stop.push("Dated in the future");
    if (stop.length) return { state: "blocked", notes: stop, voucher: null };
    if (!o.ledger) return { state: "blocked", notes: ["Choose the supplier ledger"], voucher: null };
    const v = billVoucher(r, o, o.cfg), miss = [...new Set(v.lines.map((l) => l.ledger))].filter((n) => !o.names.has(n));
    if (miss.length) return { state: "blocked", notes: ["Not in Tally: " + miss.join(", ")], voucher: v };
    if (o.sent && o.sent.has(v.reference)) return { state: "blocked", notes: ["Already sent to Tally from Desk"], voucher: v };
    const k = normInv(r.no), live = (o.vouchers || []).filter((x) => !x.cancelled && !x.optional), on = (x) => x.entries.find((e) => e.ledger === o.ledger && e.amount > 0);
    const at = (x) => `${x.type} #${x.number} on ${x.date}`;
    const same = live.find((x) => x.reference && x.reference.toLowerCase() === v.reference.toLowerCase()) || live.find((x) => on(x) && journalNos(x).some((n) => normInv(n) === k));
    if (same) return { state: "blocked", notes: ["Already in Tally: " + at(same)], voucher: v };
    const net = v.lines.find((l) => l.ledger === o.ledger).amount;
    const near = live.find((x) => { const e = on(x); return e && !/receipt|payment|contra/i.test(x.type) && (Math.abs(e.amount - total) < 1 || Math.abs(e.amount - net) < 1); });
    if (near) ask.push(`Same supplier and amount: ${at(near)}`);
    if (o.how === "guess" && !o.confirmed) ask.push("Closest ledger name, check it");
    if (r.amended) ask.push("Amended bill: the first version may be booked");
    if (!r.itc) ask.push("The GST file says input credit is not allowed" + (r.reason ? " (" + r.reason + ")" : ""));
    return { state: ask.length ? "check" : "ready", notes: ask, voucher: v };
  }

  function summary(rows2b, res) {
    const itc = (rs) => r2(rs.filter((r) => r.itc).reduce((s, r) => s + r.igst + r.cgst + r.sgst, 0));
    return {
      docs: rows2b.length, matched: res.matched.length, differs: res.differs.length, probable: res.probable.length,
      only2b: res.only2b.length, onlyBooks: res.onlyBooks.length,
      itcTotal: itc(rows2b), itcOnlyIn2b: itc(res.only2b), taxOnlyInBooks: 0,
    };
  }
  return { pickSupplier, planBill, billVoucher, billTotal, parse2b, parse2a, booksRows, reconcile, summary, normInv, nameScore, isoDate, GSTIN_RE };
});
