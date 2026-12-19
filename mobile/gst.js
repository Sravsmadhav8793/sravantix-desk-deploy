/* GST 2B match: reads a GSTR-2B JSON (the file the GST portal gives under Returns > GSTR-2B > Download)
   and matches its invoices against the purchase entries already loaded from Tally.
   Pure functions, no network. Nothing here files a return or talks to the GST portal. */
(function (root, factory) { if (typeof module === "object" && module.exports) module.exports = factory(); else root.Gst = factory(); })(typeof self !== "undefined" ? self : this, function () {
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
    const take = (kind, arr, listKey, noKey, dtKey, sign) => (arr || []).forEach((s) => (s[listKey] || []).forEach((x) => {
      const t = sumTax(x), val = Number(x.val) || 0;
      rows.push({
        kind, gstin: String(s.ctin || "").toUpperCase(), name: s.trdnm || "", period, filed: s.supfildt || "",
        no: String(x[noKey] || ""), date: isoDate(x[dtKey]), value: r2(val * sign),
        taxable: r2(t.taxable * sign), igst: r2(t.igst * sign), cgst: r2(t.cgst * sign), sgst: r2(t.sgst * sign), cess: r2(t.cess * sign),
        itc: String(x.itcavl || "Y").toUpperCase() !== "N", reason: x.rsn || "", reverse: String(x.rev || "N").toUpperCase() === "Y",
      });
    }));
    const dd = d.docdata;
    take("Invoice", dd.b2b, "inv", "inum", "dt", 1);
    take("Credit note", dd.cdnr, "nt", "ntnum", "dt", -1);
    take("Invoice", dd.b2ba, "inv", "inum", "dt", 1);
    take("Credit note", dd.cdnra, "nt", "ntnum", "dt", -1);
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

  /* ---- what the books hold: Purchase and Debit Note vouchers, one row each ---- */
  function booksRows(vouchers) {
    const out = [];
    (vouchers || []).forEach((v, idx) => {
      if (v.cancelled || v.optional) return;
      const isP = /purchase/i.test(v.type), isD = /debit note/i.test(v.type);
      if (!isP && !isD) return;
      const pos = v.entries.filter((e) => e.amount > 0), neg = v.entries.filter((e) => e.amount < 0);
      const total = r2(Math.max(pos.reduce((s, e) => s + e.amount, 0), neg.reduce((s, e) => s - e.amount, 0)));
      const party = (isP ? pos : neg).slice().sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))[0];
      out.push({ idx, kind: isD ? "Credit note" : "Invoice", date: v.date, number: v.number, no: v.reference || v.number || "", party: party ? party.ledger : "", value: isD ? -total : total });
    });
    return out;
  }

  /* ---- the match ---- */
  function reconcile(rows2b, vouchers, opt) {
    const o = Object.assign({ tol: 1 }, opt || {}), books = booksRows(vouchers), used = new Set();
    const res = { matched: [], differs: [], probable: [], only2b: [], onlyBooks: [] };
    const byNo = new Map();
    books.forEach((b) => { const k = normInv(b.no); if (!k) return; if (!byNo.has(k)) byNo.set(k, []); byNo.get(k).push(b); });
    const left = [];
    rows2b.forEach((r) => {
      const c = (byNo.get(normInv(r.no)) || []).filter((b) => !used.has(b.idx) && b.kind === r.kind);
      if (!c.length) { left.push(r); return; }
      c.sort((a, b) => Math.abs(a.value - r.value) - Math.abs(b.value - r.value) || nameScore(r.name, b.party) - nameScore(r.name, a.party));
      const best = c[0]; used.add(best.idx);
      const diff = r2(best.value - r.value);
      (Math.abs(diff) < o.tol ? res.matched : res.differs).push({ gst: r, book: best, diff });
    });
    left.forEach((r) => {   // invoice numbers differ: look for the same amount, close date and similar name
      let best = null, bs = 0;
      books.forEach((b) => {
        if (used.has(b.idx) || b.kind !== r.kind || Math.abs(b.value - r.value) >= o.tol) return;
        const dd = r.date && b.date ? days(r.date, b.date) : 99, ns = nameScore(r.name, b.party);
        if (dd > 31 && ns < 0.5) return;
        const sc = ns + (dd <= 7 ? 0.5 : dd <= 31 ? 0.2 : 0); if (sc > bs && (ns >= 0.4 || dd <= 7)) { bs = sc; best = b; }
      });
      if (best) { used.add(best.idx); res.probable.push({ gst: r, book: best, diff: r2(best.value - r.value) }); } else res.only2b.push(r);
    });
    const ym = (p) => (/^\d{6}$/.test(p) ? `${p.slice(2)}-${p.slice(0, 2)}` : "");
    const periods = new Set(rows2b.map((r) => ym(r.period)).filter(Boolean));
    res.onlyBooks = books.filter((b) => !used.has(b.idx) && (!periods.size || periods.has(b.date.slice(0, 7))));
    return res;
  }
  function summary(rows2b, res) {
    const itc = (rs) => r2(rs.filter((r) => r.itc).reduce((s, r) => s + r.igst + r.cgst + r.sgst, 0));
    return {
      docs: rows2b.length, matched: res.matched.length, differs: res.differs.length, probable: res.probable.length,
      only2b: res.only2b.length, onlyBooks: res.onlyBooks.length,
      itcTotal: itc(rows2b), itcOnlyIn2b: itc(res.only2b), taxOnlyInBooks: 0,
    };
  }
  return { parse2b, parse2a, booksRows, reconcile, summary, normInv, nameScore, isoDate, GSTIN_RE };
});
