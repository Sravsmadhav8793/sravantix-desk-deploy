/* Sales and Purchase entries (accounting mode). Pure functions. */
(function (root, factory) { if (typeof module === "object" && module.exports) module.exports = factory(require("../invoice.js")); else root.Entries = factory(root.Invoice); })(typeof self !== "undefined" ? self : this, function (Invoice) {
  "use strict";
  const r2 = (n) => Math.round(n * 100) / 100;
  const DEFAULTS = { salesLedger: "Sales", outCgst: "Output CGST", outSgst: "Output SGST", outIgst: "Output IGST", cgstLedger: "CGST", sgstLedger: "SGST", roundOffLedger: "Round Off", localLedger: "Local Purchase", interLedger: "Interstate Purchase", tdsLedger: "TDS on Ind/Huf  Contractors" };

  function gstSplit(taxable, rate, inter) {
    const tax = r2((taxable * rate) / 100);
    if (inter) return { cgst: 0, sgst: 0, igst: tax, tax };
    const half = r2(tax / 2); return { cgst: half, sgst: r2(tax - half), igst: 0, tax };
  }
  const isIntra = (gstin, state) => String(gstin || "").trim().startsWith(state || "29");

  function salesVoucher(o, cfgIn) {
    const cfg = Object.assign({}, DEFAULTS, cfgIn || {});
    const taxable = r2(o.taxable), g = gstSplit(taxable, o.rate || 0, !!o.inter), base = r2(taxable + g.tax);
    const total = o.total ? r2(o.total) : base, diff = r2(total - base);
    const lines = [{ ledger: o.party, drCr: "dr", amount: total }, { ledger: o.salesLedger || cfg.salesLedger, drCr: "cr", amount: taxable }];
    if (g.cgst) lines.push({ ledger: cfg.outCgst, drCr: "cr", amount: g.cgst });
    if (g.sgst) lines.push({ ledger: cfg.outSgst, drCr: "cr", amount: g.sgst });
    if (g.igst) lines.push({ ledger: cfg.outIgst, drCr: "cr", amount: g.igst });
    if (Math.abs(diff) >= 0.005) lines.push({ ledger: cfg.roundOffLedger, drCr: diff > 0 ? "cr" : "dr", amount: Math.abs(diff) });
    const v = { type: "Sales", date: o.date, reference: o.invoiceNo || "", narration: (o.narration || `Sales invoice ${o.invoiceNo || ""} to ${o.party}`).slice(0, 240), lines, total };
    return withItems(v, o, o.salesLedger || cfg.salesLedger);
  }

  function purchaseVoucher(o, cfgIn) {
    const cfg = Object.assign({}, DEFAULTS, cfgIn || {});
    const taxable = r2(o.taxable), inter = o.inter != null ? !!o.inter : !isIntra(o.gstin, cfg.stateCode), g = gstSplit(taxable, o.rate || 0, inter), base = r2(taxable + g.tax);
    const total = o.total ? r2(o.total) : base;
    const gstin = o.gstin ? String(o.gstin).toUpperCase() : inter ? "00" : (cfg.stateCode || "29");
    const inv = { supplier: o.party, supplierLedger: o.party, gstin: gstin.startsWith(cfg.stateCode || "29") && !inter ? gstin : inter && gstin.startsWith(cfg.stateCode || "29") ? "00" + gstin : gstin, invoiceNo: o.invoiceNo || "", date: o.date, taxable, cgst: g.cgst, sgst: g.sgst, igst: g.igst, total,
      purchaseLedger: o.purchaseLedger || "", tdsRate: o.tdsRate || 0, tdsLedger: o.tdsLedger || cfg.tdsLedger };
    const v = Invoice.purchaseVoucher(inv, cfg);
    if (o.narration) v.narration = o.narration.slice(0, 240);
    Object.assign(v, { total });
    const pl = v.lines.find((l) => l.drCr === "dr" && l.ledger !== o.party && !/cgst|sgst|igst|round|tds/i.test(l.ledger) && Math.abs(l.amount - taxable) < 0.02);
    return withItems(v, o, pl ? pl.ledger : "");
  }

  /* Credit Note (sales return, reverses a sale) and Debit Note (purchase return, reverses a purchase). Same ledgers as the original bill, opposite side.
     o = { kind: "credit"|"debit", date, party, taxable, rate, inter, noteNo, against, ledger, narration, items } */
  function noteVoucher(o, cfgIn) {
    const cfg = Object.assign({ igstLedger: "IGST" }, DEFAULTS, cfgIn || {}), credit = o.kind === "credit";
    const taxable = r2(o.taxable), g = gstSplit(taxable, o.rate || 0, !!o.inter), total = r2(taxable + g.tax);
    if (!(taxable > 0)) throw new Error("Enter the amount of the note.");
    const led = o.ledger || (credit ? cfg.salesLedger : cfg.localLedger);
    const lines = credit
      ? [{ ledger: o.party, drCr: "cr", amount: total }, { ledger: led, drCr: "dr", amount: taxable }]
      : [{ ledger: o.party, drCr: "dr", amount: total }, { ledger: led, drCr: "cr", amount: taxable }];
    const tl = credit ? { c: cfg.outCgst, s: cfg.outSgst, i: cfg.outIgst } : { c: cfg.cgstLedger, s: cfg.sgstLedger, i: cfg.igstLedger };
    const side = credit ? "dr" : "cr";
    if (g.cgst) lines.push({ ledger: tl.c, drCr: side, amount: g.cgst });
    if (g.sgst) lines.push({ ledger: tl.s, drCr: side, amount: g.sgst });
    if (g.igst) lines.push({ ledger: tl.i, drCr: side, amount: g.igst });
    const type = credit ? "Credit Note" : "Debit Note";
    const v = { type, date: o.date, reference: o.noteNo || "", narration: (o.narration || `${type} ${o.noteNo || ""}${o.against ? " against invoice " + o.against : ""} ${credit ? "from" : "to"} ${o.party}`).trim().slice(0, 240), lines, total };
    return withItems(v, { items: o.items, taxable }, led);
  }

  /* stock lines: [{item, qty, rate, unit}] whose amounts must add up to the taxable value */
  function withItems(v, o, itemLedger) {
    const items = (o.items || []).filter((i) => i && i.item && i.qty > 0).map((i) => ({ item: i.item, qty: Number(i.qty), rate: Number(i.rate) || 0, unit: i.unit || "", amount: r2(i.qty * i.rate) }));
    if (!items.length) return v;
    const sum = r2(items.reduce((a, i) => a + i.amount, 0)), tx = r2(o.taxable);
    if (Math.abs(sum - tx) > 0.05) throw new Error(`Stock lines add up to ${sum.toFixed(2)} but the taxable amount is ${tx.toFixed(2)}.`);
    if (!itemLedger) throw new Error("Type the " + (/Sales|Credit/.test(v.type) ? "sales" : "purchase") + " ledger name when you add stock items.");
    if (sum !== tx) items[items.length - 1].amount = r2(items[items.length - 1].amount + (tx - sum));
    return Object.assign(v, { items, itemLedger, party: o.party });
  }

  /* reference or party+amount near the same date already in Tally */
  function invoiceDup(v, party, total, tallyVouchers) {
    const live = (tallyVouchers || []).filter((x) => !x.cancelled && !x.optional);
    const day = (d) => Date.parse(d + "T00:00:00Z") / 86400000;
    const ref = String(v.reference || "").toLowerCase();
    const same = ref && live.find((x) => x.reference && x.reference.toLowerCase() === ref);
    if (same) return { level: "block", note: `Reference ${v.reference} is already in Tally (${same.type} #${same.number} on ${same.date})` };
    const near = live.find((x) => x.entries.some((e) => e.ledger === party && Math.abs(Math.abs(e.amount) - total) < 0.015) && Math.abs(day(x.date) - day(v.date)) <= 3);
    if (near) return { level: "warn", note: `${near.type} #${near.number} on ${near.date} has ${party} for the same amount` };
    return null;
  }
  return { DEFAULTS, gstSplit, isIntra, salesVoucher, purchaseVoucher, noteVoucher, invoiceDup };
});
