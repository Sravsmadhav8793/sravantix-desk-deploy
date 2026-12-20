/* Statements and books checks that are worked out on the phone from what Desk has already read from the books.
 * Pure functions, tested in Node. Sign convention (same as Tally XML and reports.js): negative = debit, positive = credit. */
(function (root, factory) { if (typeof module === "object" && module.exports) module.exports = factory(); else root.Fin = factory(); })(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  /* ---------- statements: Trial Balance, Profit & Loss, Balance Sheet ---------- */
  const LIAB = ["Capital Account", "Loans (Liability)", "Current Liabilities", "Branch / Divisions", "Suspense A/c"];
  const ASSET = ["Fixed Assets", "Investments", "Current Assets", "Misc. Expenses (ASSET)"];
  const PLG = ["Sales Accounts", "Direct Incomes", "Purchase Accounts", "Direct Expenses", "Indirect Incomes", "Indirect Expenses"];
  const CANON = {}; LIAB.concat(ASSET, PLG).forEach((n) => { CANON[n.toLowerCase()] = n; });
  CANON["loans(liability)"] = "Loans (Liability)"; CANON["branch/divisions"] = "Branch / Divisions"; CANON["misc. expenses(asset)"] = "Misc. Expenses (ASSET)";

  /* the top-level group of a ledger row; falls back to what we can tell from its nature when the group list was not read */
  function primOf(r) {
    const p = String(r.prim || "").trim();
    if (p) { const c = CANON[p.toLowerCase()] || CANON[p.toLowerCase().replace(/\s+/g, "")]; if (c) return c; }
    const par = String(r.parent || "");
    if (r.nature === "sales") return "Sales Accounts";
    if (r.nature === "purchase") return "Purchase Accounts";
    if (r.nature === "income") return /indirect/i.test(par) ? "Indirect Incomes" : /direct/i.test(par) ? "Direct Incomes" : "Indirect Incomes";
    if (r.nature === "expense") return /indirect/i.test(par) ? "Indirect Expenses" : /direct/i.test(par) ? "Direct Expenses" : "Indirect Expenses";
    if (r.kind === "debtor" || r.kind === "cash") return "Current Assets";
    if (r.kind === "creditor") return "Current Liabilities";
    const c = CANON[par.toLowerCase()]; if (c) return c;
    if (/profit\s*&\s*loss/i.test(r.name)) return "Profit & Loss A/c";
    return p || "";
  }
  const isPL = (g) => PLG.includes(g);
  const near0 = (n) => Math.abs(n) < 0.005;
  const byAmt = (a, b) => Math.abs(b.amt) - Math.abs(a.amt);
  const order = (list, extra) => list.concat(extra.filter((x) => !list.includes(x)).sort());

  function trialBalance(ledgers) {
    const by = new Map();
    ledgers.rows.forEach((r) => {
      if (near0(r.closing)) return;
      const g = primOf(r) || "Other"; if (!by.has(g)) by.set(g, []);
      by.get(g).push({ name: r.name, parent: r.parent, dr: r.closing < 0 ? r2(-r.closing) : 0, cr: r.closing > 0 ? r2(r.closing) : 0 });
    });
    const names = order(LIAB.concat(ASSET, PLG), [...by.keys()]).filter((g) => by.has(g));
    const groups = names.map((g) => { const rows = by.get(g).sort((a, b) => Math.max(b.dr, b.cr) - Math.max(a.dr, a.cr)); return { name: g, rows, dr: r2(rows.reduce((s, x) => s + x.dr, 0)), cr: r2(rows.reduce((s, x) => s + x.cr, 0)) }; });
    const dr = r2(groups.reduce((s, g) => s + g.dr, 0)), cr = r2(groups.reduce((s, g) => s + g.cr, 0));
    return { groups, dr, cr, diff: r2(dr - cr) };
  }

  function section(ledgers, group, sign) { // sign +1: credit side shows positive (income); -1: debit side shows positive (expense)
    const rows = ledgers.rows.filter((r) => primOf(r) === group && !near0(r.closing)).map((r) => ({ name: r.name, amt: r2(r.closing * sign) })).sort(byAmt);
    return { name: group, rows, total: r2(rows.reduce((s, x) => s + x.amt, 0)) };
  }
  function pnl(ledgers) {
    const sales = section(ledgers, "Sales Accounts", 1), dinc = section(ledgers, "Direct Incomes", 1), purch = section(ledgers, "Purchase Accounts", -1), dexp = section(ledgers, "Direct Expenses", -1);
    const iinc = section(ledgers, "Indirect Incomes", 1), iexp = section(ledgers, "Indirect Expenses", -1);
    const gross = r2(sales.total + dinc.total - purch.total - dexp.total), net = r2(gross + iinc.total - iexp.total);
    const income = r2(sales.total + dinc.total + iinc.total), expense = r2(purch.total + dexp.total + iexp.total);
    return { sales, dinc, purch, dexp, iinc, iexp, gross, net, income, expense };
  }

  function balanceSheet(ledgers) {
    const p = pnl(ledgers), lia = new Map(), ass = new Map();
    const put = (m, g, name, amt) => { if (near0(amt)) return; if (!m.has(g)) m.set(g, []); m.get(g).push({ name, amt: r2(amt) }); };
    ledgers.rows.forEach((r) => {
      if (near0(r.closing)) return; const g = primOf(r);
      if (isPL(g)) return;
      if (LIAB.includes(g) || g === "Profit & Loss A/c") put(lia, g, r.name, r.closing);
      else if (ASSET.includes(g)) put(ass, g, r.name, -r.closing);
      else if (r.closing > 0) put(lia, "Other", r.name, r.closing); else put(ass, "Other", r.name, -r.closing);
    });
    const build = (m, list) => order(list, [...m.keys()]).filter((g) => m.has(g)).map((g) => { const rows = m.get(g).sort(byAmt); return { name: g, rows, total: r2(rows.reduce((s, x) => s + x.amt, 0)) }; });
    const liabilities = build(lia, LIAB.concat(["Profit & Loss A/c"])), assets = build(ass, ASSET);
    const profit = near0(p.net) ? null : { name: p.net >= 0 ? "Profit for the period" : "Loss for the period", amt: Math.abs(p.net), side: p.net >= 0 ? "L" : "A" };
    let lt = r2(liabilities.reduce((s, g) => s + g.total, 0)), at = r2(assets.reduce((s, g) => s + g.total, 0));
    if (profit) { if (profit.side === "L") lt = r2(lt + profit.amt); else at = r2(at + profit.amt); }
    return { liabilities, assets, profit, liabilitiesTotal: lt, assetsTotal: at, diff: r2(lt - at), net: p.net };
  }

  /* ---------- sales / purchases by customer and month ---------- */
  function fyMonths(fy) { const out = []; let y = +fy.from.slice(0, 4), m = +fy.from.slice(5, 7); const end = fy.to.slice(0, 7); for (let i = 0; i < 12; i++) { const k = y + "-" + String(m).padStart(2, "0"); out.push(k); if (k >= end) break; m++; if (m > 12) { m = 1; y++; } } return out; }
  function matrix(ledgers, vouchers, fy, kind) {
    const flip = ledgers.flipped ? -1 : 1, sales = kind !== "purchase", months = fyMonths(fy), mset = new Set(months), M = new Map();
    const main = sales ? "Sales" : "Purchase", note = sales ? "Credit Note" : "Debit Note";
    (vouchers || []).forEach((v) => {
      if (v.cancelled || v.optional || (v.type !== main && v.type !== note)) return;
      const ym = v.date.slice(0, 7); if (!mset.has(ym)) return;
      const ents = v.entries.map((e) => ({ ledger: e.ledger, a: e.amount * flip }));
      // a sale or a debit note shows the customer on the debit side; a purchase or a credit note shows the supplier on the credit side
      const party = (v.type === main) === sales ? ents.filter((e) => e.a < 0).sort((a, b) => a.a - b.a)[0] : ents.filter((e) => e.a > 0).sort((a, b) => b.a - a.a)[0];
      if (!party) return;
      const amt = Math.abs(party.a) * (v.type === main ? 1 : -1);
      let row = M.get(party.ledger); if (!row) { row = { name: party.ledger, m: {}, total: 0, n: 0 }; M.set(party.ledger, row); }
      row.m[ym] = r2((row.m[ym] || 0) + amt); row.total = r2(row.total + amt); row.n++;
    });
    const rows = [...M.values()].sort((a, b) => b.total - a.total), totals = {}; months.forEach((k) => { totals[k] = r2(rows.reduce((s, x) => s + (x.m[k] || 0), 0)); });
    return { months, rows, totals, grand: r2(rows.reduce((s, x) => s + x.total, 0)) };
  }

  /* ---------- bill-wise outstanding, read from Tally only when the user asks ---------- */
  const tdate = (iso) => iso.replace(/-/g, "");
  function billsReq(company, side) {
    return `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Data</TYPE><ID>${side === "pay" ? "Bills Payable" : "Bills Receivable"}</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>${company ? `<SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY>` : ""}</STATICVARIABLES></DESC></BODY></ENVELOPE>`;
  }
  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  function tallyDate(s) {
    s = String(s || "").trim(); let m;
    if ((m = s.match(/^(\d{4})(\d{2})(\d{2})$/))) return `${m[1]}-${m[2]}-${m[3]}`;
    if ((m = s.match(/^(\d{1,2})[- ]([A-Za-z]{3})[a-z]*[- ,]*(\d{2,4})$/))) { const mo = MON[m[2].toLowerCase()]; if (!mo) return ""; const y = m[3].length === 2 ? 2000 + +m[3] : +m[3]; return `${y}-${String(mo).padStart(2, "0")}-${String(+m[1]).padStart(2, "0")}`; }
    return "";
  }
  const dec = (s) => String(s == null ? "" : s).replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
  const tg = (b, n) => { const m = b.match(new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`)); return m ? dec(m[1]).trim() : ""; };
  function parseBills(xml) {
    const out = [], parts = String(xml || "").split(/<BILLFIXED>/).slice(1);
    parts.forEach((p) => {
      const fixed = p.split("</BILLFIXED>")[0], rest = p.slice(fixed.length);
      const amt = parseFloat(String(tg(rest, "BILLCL")).replace(/[^\d.\-]/g, ""));
      if (!isFinite(amt)) return;
      const od = parseInt(tg(rest, "BILLOVERDUE"), 10);
      out.push({ party: tg(fixed, "BILLPARTY"), ref: tg(fixed, "BILLREF"), date: tallyDate(tg(fixed, "BILLDATE")), due: tallyDate(tg(rest, "BILLDUE")), amount: r2(Math.abs(amt)), overdue: isFinite(od) ? od : 0 });
    });
    return out;
  }
  const billsFor = (bills, party) => (bills || []).filter((b) => b.party === party).sort((a, b) => (a.date < b.date ? -1 : 1));

  /* ---------- items one party bought, read for one party and one period ---------- */
  function itemsReq(company, party, from, to) {
    const id = "ADPartyItems", f = ["Date", "VoucherTypeName", "VoucherNumber", "AllInventoryEntries.StockItemName", "AllInventoryEntries.BilledQty", "AllInventoryEntries.Rate", "AllInventoryEntries.Amount"];
    return `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>${id}</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>${company ? `<SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY>` : ""}<SVFROMDATE>${tdate(from)}</SVFROMDATE><SVTODATE>${tdate(to)}</SVTODATE></STATICVARIABLES><TDL><TDLMESSAGE><COLLECTION NAME="${id}" ISMODIFY="No" ISINITIALIZE="No" ISOPTION="No" ISINTERNAL="No"><TYPE>Voucher</TYPE><FILTERS>ADPartyFilter</FILTERS>${f.map((x) => `<NATIVEMETHOD>${x}</NATIVEMETHOD>`).join("")}</COLLECTION><SYSTEM TYPE="Formulae" NAME="ADPartyFilter">$PartyLedgerName = "${esc(String(party).replace(/"/g, '""'))}"</SYSTEM></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>`;
  }
  function parseItems(xml) {
    const out = [], re = /<VOUCHER(\s[^>]*)?>([\s\S]*?)<\/VOUCHER>/g; let m;
    while ((m = re.exec(String(xml || "")))) {
      const body = m[2], type = tg(body, "VOUCHERTYPENAME") || ((m[1] || "").match(/VCHTYPE="([^"]*)"/) || [])[1] || "", d = tg(body, "DATE");
      const date = /^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : d;
      const lre = /<(?:ALL)?INVENTORYENTRIES\.LIST>([\s\S]*?)<\/(?:ALL)?INVENTORYENTRIES\.LIST>/g; let l;
      while ((l = lre.exec(body))) {
        const q = tg(l[1], "BILLEDQTY") || tg(l[1], "ACTUALQTY"), qm = q.match(/(-?[\d,.]+)\s*(.*)$/);
        out.push({ date, type, number: tg(body, "VOUCHERNUMBER"), item: tg(l[1], "STOCKITEMNAME"), qty: qm ? Math.abs(parseFloat(qm[1].replace(/,/g, "")) || 0) : 0, unit: qm ? qm[2].trim() : "", amount: Math.abs(parseFloat(tg(l[1], "AMOUNT")) || 0) });
      }
    }
    return out.filter((x) => x.item);
  }
  function itemTotals(lines) {
    const M = new Map();
    lines.filter((x) => /sales|credit note|purchase|debit note/i.test(x.type || "Sales")).forEach((x) => {
      const neg = /credit note|debit note/i.test(x.type) ? -1 : 1; let r = M.get(x.item); if (!r) { r = { item: x.item, qty: 0, amount: 0, unit: x.unit, last: "", n: 0 }; M.set(x.item, r); }
      r.qty = r2(r.qty + neg * x.qty); r.amount = r2(r.amount + neg * x.amount); r.n++; if (x.date > r.last) r.last = x.date; if (x.unit) r.unit = x.unit;
    });
    return [...M.values()].sort((a, b) => b.amount - a.amount);
  }

  /* ---------- Ledger Match: their copy of our account against ours ---------- */
  const norm = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const dayN = (iso) => Math.floor(Date.parse(iso + "T00:00:00Z") / 86400000);
  /* ours: [{date, debit, credit, number, narration}] their: [{date, dr, cr, ref, narr, no}] seen from THEIR books.
     A supplier's debit is our credit (they billed us), so by default the two sides are crossed. */
  function ledgerMatch(ours, theirs, opt) {
    const o = Object.assign({ days: 10, tol: 1, cross: true }, opt || {});
    const A = ours.map((x, i) => ({ i, date: x.date, amt: r2(x.debit || x.credit), side: x.debit ? "dr" : "cr", no: norm(x.number), narr: x.narration || "", src: x, used: false }));
    const B = theirs.map((x, i) => { const side = x.dr ? "dr" : "cr"; return { i, date: x.date, amt: r2(x.dr || x.cr), side: o.cross ? (side === "dr" ? "cr" : "dr") : side, no: norm(x.no || x.ref), narr: x.narr || "", src: x, used: false }; });
    const matched = [], same = (a, b) => a.side === b.side && Math.abs(a.amt - b.amt) <= o.tol;
    const take = (a, b, how) => { a.used = b.used = true; const dd = Math.abs(dayN(a.date) - dayN(b.date)); matched.push({ ours: a.src, theirs: b.src, how, dateDiff: dd }); };
    // pass 1: same amount and the voucher / invoice number shows up on both sides
    A.forEach((a) => { if (a.used || a.no.length < 3) return; const b = B.find((x) => !x.used && same(a, x) && x.no.length >= 3 && (x.no.includes(a.no) || a.no.includes(x.no) || norm(x.narr).includes(a.no) || norm(a.narr).includes(x.no))); if (b) take(a, b, "number"); });
    // pass 2: same amount, nearest date within the window
    A.forEach((a) => { if (a.used) return; let best = null, bd = 1e9; B.forEach((b) => { if (b.used || !same(a, b)) return; const dd = Math.abs(dayN(a.date) - dayN(b.date)); if (dd <= o.days && dd < bd) { best = b; bd = dd; } }); if (best) take(a, best, "amount and date"); });
    // pass 3: same amount, any date (booked in a different month)
    A.forEach((a) => { if (a.used) return; let best = null, bd = 1e9; B.forEach((b) => { if (b.used || !same(a, b)) return; const dd = Math.abs(dayN(a.date) - dayN(b.date)); if (dd < bd) { best = b; bd = dd; } }); if (best) take(a, best, "amount only"); });
    const onlyOurs = A.filter((x) => !x.used).map((x) => x.src), onlyTheirs = B.filter((x) => !x.used).map((x) => x.src);
    // a difference of a few rupees on otherwise similar entries is usually rounding, TDS or a typing slip: point it out
    const near = []; onlyOurs.forEach((a) => { const an = a.debit || a.credit, side = a.debit ? "dr" : "cr"; const b = onlyTheirs.find((t) => { const tside = o.cross ? (t.dr ? "cr" : "dr") : (t.dr ? "dr" : "cr"), ta = t.dr || t.cr; return tside === side && ta > 0 && Math.abs(ta - an) <= Math.max(50, an * 0.02) && Math.abs(dayN(t.date) - dayN(a.date)) <= o.days; }); if (b) near.push({ ours: a, theirs: b, diff: r2((b.dr || b.cr) - an) }); });
    const sum = (rows, k) => r2(rows.reduce((s, x) => s + (x[k] || 0), 0));
    return { matched, onlyOurs, onlyTheirs, near, totals: { matched: matched.length, ours: ours.length, theirs: theirs.length, onlyOurs: onlyOurs.length, onlyTheirs: onlyTheirs.length,
      onlyOursDr: sum(onlyOurs, "debit"), onlyOursCr: sum(onlyOurs, "credit"), onlyTheirsDr: sum(onlyTheirs, "dr"), onlyTheirsCr: sum(onlyTheirs, "cr") } };
  }
  /* read their statement from rows of a sheet. Core.parseStatement finds Date / Particulars / Debit / Credit; we add the voucher or invoice number column when there is one */
  function theirColumns(rows2d, headerRow, parsed) {
    const head = (rows2d[headerRow - 1] || []).map((c) => String(c == null ? "" : c).toLowerCase());
    const ix = head.findIndex((c) => /vch|voucher|invoice|inv\.?\s*no|bill\s*no|doc(ument)?\s*no|ref/.test(c) && !/type|date/.test(c));
    if (ix < 0) return parsed;
    parsed.rows.forEach((r) => { const raw = (rows2d[r.line - 1] || [])[ix]; const v = raw == null ? "" : String(raw).trim(); if (v && v !== "-") r.no = v; });
    return parsed;
  }

  /* ---------- GST Guard: books against what was filed ---------- */
  const per = (s) => { const m = String(s || "").match(/^(\d{2})(\d{4})$/); return m ? `${m[2]}-${m[1]}` : ""; };
  const nn = (v) => { const x = parseFloat(v); return isFinite(x) ? x : 0; };
  const mk = (p) => ({ period: p, taxable: 0, igst: 0, cgst: 0, sgst: 0, cess: 0 });
  function parse3B(j) {
    const d = j.data || j, sup = d.sup_details || {}, o = sup.osup_det || {}, rcm = sup.isup_rev || {}, net = (d.itc_elg || {}).itc_net || {};
    const out = mk(per(d.ret_period || d.fp)); out.taxable = r2(nn(o.txval)); out.igst = r2(nn(o.iamt)); out.cgst = r2(nn(o.camt)); out.sgst = r2(nn(o.samt)); out.cess = r2(nn(o.csamt));
    out.rcm = { igst: r2(nn(rcm.iamt)), cgst: r2(nn(rcm.camt)), sgst: r2(nn(rcm.samt)) };
    out.itc = { igst: r2(nn(net.iamt)), cgst: r2(nn(net.camt)), sgst: r2(nn(net.samt)) };
    return out;
  }
  function parse1(j) {
    const d = j.data || j, out = mk(per(d.fp || d.ret_period)); const add = (x, s) => { const t = x.itm_det || x; out.taxable += s * nn(t.txval != null ? t.txval : t.ad_amt); out.igst += s * nn(t.iamt); out.cgst += s * nn(t.camt); out.sgst += s * nn(t.samt); out.cess += s * nn(t.csamt); };
    (d.b2b || []).forEach((p) => (p.inv || []).forEach((i) => (i.itms || []).forEach((x) => add(x, 1))));
    (d.b2cl || []).forEach((p) => (p.inv || []).forEach((i) => (i.itms || []).forEach((x) => add(x, 1))));
    (d.exp || []).forEach((p) => (p.inv || []).forEach((i) => (i.itms || []).forEach((x) => add(x, 1))));
    (d.b2cs || []).forEach((x) => add(x, 1));
    (d.at || []).forEach((p) => (p.itms || []).forEach((x) => add(x, 1)));
    (d.cdnr || []).forEach((p) => (p.nt || []).forEach((n) => (n.itms || []).forEach((x) => add(x, n.ntty === "C" ? -1 : 1))));
    (d.cdnur || []).forEach((n) => (n.itms || []).forEach((x) => add(x, n.ntty === "C" ? -1 : 1)));
    ["taxable", "igst", "cgst", "sgst", "cess"].forEach((k) => { out[k] = r2(out[k]); });
    return out;
  }
  function parse2B(j) {
    const d = j.data || j, s = d.itcsumm || {}, av = (s.itcavl || {}).nonrevsup || {}, out = { period: per(d.rtnprd || d.ret_period), igst: r2(nn(av.igst)), cgst: r2(nn(av.cgst)), sgst: r2(nn(av.sgst)), cess: r2(nn(av.cess)) };
    return out;
  }
  function parseReturn(text) {
    let j; try { j = JSON.parse(text); } catch { throw new Error("This is not a JSON file."); }
    const d = j.data || j;
    if (d.sup_details || d.itc_elg) return Object.assign({ kind: "3B" }, parse3B(j));
    if (d.itcsumm || d.docdata) return Object.assign({ kind: "2B" }, parse2B(j));
    if (d.b2b || d.b2cs || d.b2cl || d.cdnr || d.exp || d.hsn || d.doc_issue) return Object.assign({ kind: "1" }, parse1(j));
    throw new Error("This does not look like a GSTR-1, GSTR-3B or GSTR-2B JSON from the GST portal.");
  }
  /* books: rows of GstBooks.monthly ({month, taxable, cgst, sgst, igst, itcCgst...}); filed: list of parseReturn results */
  function guard(booksRows, filed, tol) {
    tol = tol == null ? 1 : tol;
    const periods = new Set(); (booksRows || []).forEach((b) => periods.add(b.month)); (filed || []).forEach((f) => f.period && periods.add(f.period));
    const bm = new Map((booksRows || []).map((b) => [b.month, b])), pick = (k, p) => (filed || []).find((f) => f.kind === k && f.period === p);
    const tax = (x) => r2((x.igst || 0) + (x.cgst || 0) + (x.sgst || 0));
    const rows = [...periods].sort().map((p) => {
      const b = bm.get(p), g1 = pick("1", p), g3 = pick("3B", p), g2 = pick("2B", p), flags = [];
      const books = b ? { taxable: b.taxable, tax: b.tax, itc: b.itc } : null;
      const f1 = g1 ? { taxable: g1.taxable, tax: tax(g1) } : null, f3 = g3 ? { taxable: g3.taxable, tax: tax(g3), itc: tax(g3.itc || {}) } : null, f2 = g2 ? { itc: tax(g2) } : null;
      if (f1 && f3) { const d = r2(f1.tax - f3.tax); if (d > tol) flags.push({ code: "88C", sev: "high", text: `GSTR-1 shows ${d.toFixed(2)} more tax than GSTR-3B. This is the gap the portal can send a notice for.` }); else if (d < -tol) flags.push({ code: "88C", sev: "low", text: `GSTR-3B shows ${(-d).toFixed(2)} more tax than GSTR-1.` }); }
      if (books && f3) { const d = r2(books.tax - f3.tax); if (Math.abs(d) > tol) flags.push({ code: "BOOKS", sev: d > 0 ? "high" : "mid", text: d > 0 ? `Books have ${d.toFixed(2)} more output tax than GSTR-3B.` : `GSTR-3B has ${(-d).toFixed(2)} more output tax than the books.` }); const t = r2(books.taxable - f3.taxable); if (Math.abs(t) > tol) flags.push({ code: "TAXABLE", sev: "mid", text: `Taxable value differs by ${Math.abs(t).toFixed(2)} (books ${t > 0 ? "higher" : "lower"}).` }); }
      if (books && f1) { const d = r2(books.tax - f1.tax); if (Math.abs(d) > tol) flags.push({ code: "BOOKS1", sev: d > 0 ? "high" : "mid", text: d > 0 ? `Books have ${d.toFixed(2)} more output tax than GSTR-1.` : `GSTR-1 has ${(-d).toFixed(2)} more output tax than the books.` }); }
      if (f2 && f3) { const d = r2(f3.itc - f2.itc); if (d > tol) flags.push({ code: "88D", sev: "high", text: `ITC claimed in GSTR-3B is ${d.toFixed(2)} more than GSTR-2B shows.` }); }
      if (books && f3 && f3.itc !== undefined) { const d = r2(books.itc - f3.itc); if (Math.abs(d) > tol) flags.push({ code: "ITC", sev: "mid", text: `Input credit in the books and in GSTR-3B differ by ${Math.abs(d).toFixed(2)}.` }); }
      return { period: p, books, g1: f1, g3b: f3, g2b: f2, flags };
    });
    return { rows, flagged: rows.filter((r) => r.flags.length).length };
  }

  /* ---------- amount in words (Indian system) for invoice and receipt prints ---------- */
  const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"], TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  const two = (n) => (n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? " " + ONES[n % 10] : ""));
  const three = (n) => (n >= 100 ? ONES[Math.floor(n / 100)] + " Hundred" + (n % 100 ? " " + two(n % 100) : "") : two(n));
  function inWords(amount) {
    const a = Math.abs(r2(amount)); let rup = Math.floor(a), pa = Math.round((a - rup) * 100); if (pa === 100) { rup++; pa = 0; }
    if (!rup && !pa) return "Zero Rupees Only";
    const parts = []; const cr = Math.floor(rup / 1e7); rup %= 1e7; const lk = Math.floor(rup / 1e5); rup %= 1e5; const th = Math.floor(rup / 1e3); rup %= 1e3;
    if (cr) parts.push(three(cr) + " Crore"); if (lk) parts.push(two(lk) + " Lakh"); if (th) parts.push(two(th) + " Thousand"); if (rup) parts.push(three(rup));
    let s = parts.join(" ") + (parts.length ? " Rupees" : ""); if (pa) s += (s ? " and " : "") + two(pa) + " Paise"; return s + " Only";
  }

  /* XIRR of dated cash flows (money out is negative, money in positive). null when it cannot be worked out. */
  function xirr(flows) {
    const f = (flows || []).filter((x) => x && x.date && Number(x.amount)).map((x) => ({ t: Date.parse(x.date + "T00:00:00Z") / 86400000, a: Number(x.amount) }));
    if (f.length < 2 || !f.some((x) => x.a < 0) || !f.some((x) => x.a > 0)) return null;
    const t0 = Math.min(...f.map((x) => x.t)), npv = (r) => f.reduce((s, x) => s + x.a / Math.pow(1 + r, (x.t - t0) / 365), 0);
    let lo = -0.99, hi = 10, flo = npv(lo), fhi = npv(hi); if (flo * fhi > 0) return null;
    for (let i = 0; i < 200; i++) { const mid = (lo + hi) / 2, fm = npv(mid); if (Math.abs(fm) < 1e-7) return mid; if (flo * fm < 0) { hi = mid; fhi = fm; } else { lo = mid; flo = fm; } }
    return (lo + hi) / 2;
  }
  /* one holding: flows [{date, amount}] (amount > 0 = money put in, < 0 = money taken out), value now on valueDate */
  function holding(h, today) {
    const fl = (h.flows || []).map((x) => ({ date: x.date, amount: -Number(x.amount) || 0 })), put = (h.flows || []).reduce((s, x) => s + (Number(x.amount) > 0 ? Number(x.amount) : 0), 0), out = (h.flows || []).reduce((s, x) => s + (Number(x.amount) < 0 ? -Number(x.amount) : 0), 0);
    const val = Number(h.value) || 0, all = fl.concat(val ? [{ date: h.valueDate || today, amount: val }] : []), x = xirr(all);
    return { put: r2(put), out: r2(out), value: r2(val), gain: r2(val + out - put), pct: put > 0 ? r2((val + out - put) / put * 100) : null, xirr: x == null ? null : r2(x * 100) };
  }
  function portfolio(list, today) {
    const by = (k) => { const m = {}; (list || []).forEach((h) => { const x = holding(h, today), key = h[k] || "Other"; m[key] = m[key] || { put: 0, value: 0, out: 0 }; m[key].put += x.put; m[key].value += x.value; m[key].out += x.out; }); return Object.keys(m).map((n) => ({ name: n, put: r2(m[n].put), value: r2(m[n].value), gain: r2(m[n].value + m[n].out - m[n].put) })).sort((a, b) => b.value - a.value); };
    const all = []; let put = 0, val = 0, out = 0;
    (list || []).forEach((h) => { const x = holding(h, today); put += x.put; val += x.value; out += x.out; (h.flows || []).forEach((f) => all.push({ date: f.date, amount: -Number(f.amount) || 0 })); if (h.value) all.push({ date: h.valueDate || today, amount: Number(h.value) }); });
    const xr = xirr(all);
    return { put: r2(put), value: r2(val), gain: r2(val + out - put), xirr: xr == null ? null : r2(xr * 100), byKind: by("kind"), byOwner: by("owner") };
  }
  /* a delivery-app payout report (Zomato, Swiggy or any like it): match the columns by name, then total them */
  function deliveryColumns(head) {
    const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(), pick = (re, not) => head.findIndex((h) => re.test(norm(h)) && !(not && not.test(norm(h))));
    return { date: pick(/(order|settlement|delivery)? ?date|^date$/), id: pick(/order (id|no|number)|^order$/), gross: pick(/(item|order|bill|gross|total).*(total|value|amount)|^gross|^sale/, /commission|tax|net|payout/), commission: pick(/commission|platform fee|service fee|marketplace fee/, /tax|gst/), tax: pick(/(gst|tax|tcs).*(commission|fee|charge)|^(gst|tcs|tax)/), other: pick(/discount|promo|offer|packaging|delivery charge|other deduction|penalt/), net: pick(/net (payout|settlement|amount|receivable)|^payout|^net/) };
  }
  function deliverySummary(rows, cols) {
    const num = (v) => { const n = parseFloat(String(v == null ? "" : v).replace(/[^0-9.\-]/g, "")); return isFinite(n) ? n : 0; }, dayOf = (v) => { const s = String(v || ""); let m = s.match(/(\d{4})-(\d\d)-(\d\d)/); if (m) return m[0]; m = s.match(/(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})/); if (m) return (m[3].length === 2 ? "20" + m[3] : m[3]) + "-" + String(m[2]).padStart(2, "0") + "-" + String(m[1]).padStart(2, "0"); return ""; };
    const T = { orders: 0, gross: 0, commission: 0, tax: 0, other: 0, net: 0 }, days = {}, seen = new Set(); let dup = 0;
    rows.forEach((r) => {
      const id = cols.id >= 0 ? String(r[cols.id] || "").trim() : ""; if (id) { if (seen.has(id)) { dup++; return; } seen.add(id); }
      const g = cols.gross >= 0 ? num(r[cols.gross]) : 0, c = cols.commission >= 0 ? num(r[cols.commission]) : 0, t = cols.tax >= 0 ? num(r[cols.tax]) : 0, o = cols.other >= 0 ? num(r[cols.other]) : 0, n = cols.net >= 0 ? num(r[cols.net]) : g - Math.abs(c) - Math.abs(t) - Math.abs(o);
      if (!g && !n) return; const d = (cols.date >= 0 ? dayOf(r[cols.date]) : "") || "Undated"; const x = days[d] = days[d] || { orders: 0, gross: 0, commission: 0, tax: 0, other: 0, net: 0 };
      [[x], [T]].forEach(([k]) => { k.orders++; k.gross += g; k.commission += Math.abs(c); k.tax += Math.abs(t); k.other += Math.abs(o); k.net += n; });
    });
    const f = (o) => Object.keys(o).reduce((a, k) => (a[k] = k === "orders" ? o[k] : r2(o[k]), a), {});
    return { total: f(T), days: Object.keys(days).sort().map((d) => Object.assign({ date: d }, f(days[d]))), duplicates: dup, netFromReport: cols.net >= 0 };
  }
  return { xirr, holding, portfolio, deliveryColumns, deliverySummary, r2, primOf, trialBalance, pnl, balanceSheet, fyMonths, matrix, billsReq, parseBills, billsFor, tallyDate, itemsReq, parseItems, itemTotals, ledgerMatch, theirColumns, parse3B, parse1, parse2B, parseReturn, guard, inWords };
});
