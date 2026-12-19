/* Contractor payment run: several payments in one go, each net of TDS, with the TDS journal beside it. Pure functions, no network. */
(function (root, factory) { if (typeof module === "object" && module.exports) module.exports = factory(root.Core || (typeof require === "function" ? require("../core.js") : null)); else root.PayRun = factory(root.Core); })(typeof self !== "undefined" ? self : this, function (C) {
  "use strict";
  const r2 = (x) => Math.round(x * 100) / 100;
  const slug = (s) => String(s).toUpperCase().replace(/[^A-Z0-9]+/g, "").slice(0, 12);
  const refFor = (date, name) => "PR" + date.replace(/-/g, "") + "-" + slug(name);
  const dayDiff = (a, b) => Math.abs(Date.parse(a + "T00:00:00Z") - Date.parse(b + "T00:00:00Z")) / 86400000;

  /* lines: [{name, net, rate}], opts: {date, bank, tdsLedger, ledgerNames:Set, vouchers:[…], sentRefs:Set}
     Each result row: {name, net, rate, tds, gross, ref, problems:[], duplicate:string|"", ok} */
  function prepare(lines, opts) {
    const seen = new Set();
    const rows = lines.filter((l) => l && (l.on !== false)).map((l) => {
      const net = r2(parseFloat(l.net) || 0), rate = parseFloat(l.rate) || 0, problems = [];
      const t = C.tdsFor(net, rate), ref = refFor(opts.date, l.name);
      if (!(net > 0)) problems.push("Enter the amount paid.");
      if (rate < 0 || rate >= 100) problems.push("TDS % must be between 0 and 100.");
      if (opts.ledgerNames && !opts.ledgerNames.has(l.name)) problems.push("Ledger is not in Tally.");
      if (rate > 0 && !opts.tdsLedger) problems.push("Choose your TDS ledger on the Setup screen.");
      if (opts.tdsLedger && rate > 0 && opts.ledgerNames && !opts.ledgerNames.has(opts.tdsLedger)) problems.push("TDS ledger is not in Tally.");
      if (seen.has(l.name)) problems.push("Listed twice."); seen.add(l.name);
      let duplicate = "";
      if (opts.sentRefs && opts.sentRefs.has(ref)) duplicate = "Already sent from this app today's run.";
      else (opts.vouchers || []).forEach((v) => {
        if (duplicate || v.cancelled || v.optional || v.type !== "Payment") return;
        if (v.reference === ref) duplicate = "A voucher with this reference is already in Tally.";
        else if (dayDiff(v.date, opts.date) <= 3 && v.entries.some((e) => e.ledger === l.name && Math.abs(Math.abs(e.amount) - net) < 0.01)) duplicate = `A payment of the same amount to this party is already in Tally on ${v.date}.`;
      });
      return { name: l.name, net, rate, tds: t.tds, gross: t.gross, ref, problems, duplicate, ok: problems.length === 0 };
    });
    return rows;
  }
  /* vouchers for one prepared row, in the same shape the bank flow sends */
  function vouchersFor(row, opts) {
    const narr = `Contractor payment run ${opts.date}`;
    const vs = [{ type: "Payment", date: opts.date, reference: row.ref, narration: narr, lines: C.linesFor({ vtype: "Payment", ledger: row.name, amount: row.net }, opts.bank) }];
    if (row.tds > 0) vs.push({ type: "Journal", date: opts.date, reference: "TDS-" + row.ref, narration: `TDS @${row.rate}% on ${narr}`, lines: [{ ledger: row.name, drCr: "dr", amount: row.tds }, { ledger: opts.tdsLedger, drCr: "cr", amount: row.tds }] });
    return vs;
  }
  function totals(rows) { const s = (k) => r2(rows.reduce((t, x) => t + x[k], 0)); return { n: rows.length, net: s("net"), tds: s("tds"), gross: s("gross") }; }
  return { prepare, vouchersFor, totals, refFor };
});
