/* Sravantix Desk Connector - core logic (pure functions, no DOM, no chrome.*).
 * Works in the extension page (window.Core) and in node (module.exports) for tests. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Core = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const SUSPENSE = "Suspense";
  const DEFAULT_TDS_LEDGER = ""; // chosen per company on the Setup screen
  const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };

  const pad = (n) => String(n).padStart(2, "0");
  const iso = (y, m, d) => (y >= 1990 && m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${pad(m)}-${pad(d)}` : null);

  /* ---------- dates & numbers ---------- */
  function parseDate(v) {
    if (v === null || v === undefined || v === "") return null;
    if (typeof v === "number") {
      if (v > 30000 && v < 80000) { // Excel serial
        const ms = Math.round((v - 25569) * 86400 * 1000);
        const d = new Date(ms);
        return iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
      }
      return null;
    }
    const s = String(v).trim();
    let m;
    if ((m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/))) return iso(+m[1], +m[2], +m[3]);
    if ((m = s.match(/^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4})/))) return iso(+m[3], +m[2], +m[1]); // dd-mm-yyyy (Indian)
    if ((m = s.match(/^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{2})(?!\d)/))) return iso(2000 + +m[3], +m[2], +m[1]);
    if ((m = s.match(/^(\d{1,2})[-/. ]([A-Za-z]{3,4})[a-z]*[-/. ,]*(\d{2,4})/))) {
      const mon = MONTHS[m[2].toLowerCase()];
      if (!mon) return null;
      const y = +m[3] < 100 ? 2000 + +m[3] : +m[3];
      return iso(y, mon, +m[1]);
    }
    return null;
  }

  function num(x) {
    if (x === null || x === undefined) return 0;
    if (typeof x === "number") return Math.abs(x);
    const s = String(x).replace(/[,\s₹]/g, "").replace(/(cr|dr)$/i, "");
    if (s === "" || s === "-") return 0;
    const n = parseFloat(s);
    return isNaN(n) ? 0 : Math.abs(n);
  }

  const cell = (v) => (v === null || v === undefined ? "" : String(v).trim());

  /* ---------- statement parsing (rows = array of arrays from the sheet) ---------- */
  function parseStatement(rows2d) {
    const rows = rows2d || [];
    let h = -1;
    for (let i = 0; i < rows.length; i++) {
      const r = (rows[i] || []).map((c) => cell(c).toLowerCase());
      if (r.some((c) => c.includes("date")) && r.some((c) => c.includes("debit") || c.includes("withdraw"))) { h = i; break; }
    }
    if (h < 0) throw new Error("Could not find the header row (needs a Date column and a Debit/Withdrawal column).");
    const head = rows[h].map((c) => cell(c).toLowerCase());
    const find = (...keys) => head.findIndex((c) => keys.some((k) => c.includes(k)));
    const ci = {
      date: find("trans date", "txn date", "transaction date", "value date", "date"),
      narr: find("narration", "description", "particulars", "remarks"),
      ref: find("chq", "ref", "cheque"),
      dr: find("debit", "withdraw"),
      cr: find("credit", "deposit"),
      bal: find("balance"),
    };
    if (ci.date < 0 || ci.narr < 0 || ci.dr < 0 || ci.cr < 0) throw new Error("Statement is missing a Date, Narration, Debit or Credit column.");
    const out = [];
    const seenKeys = {};
    for (let i = h + 1; i < rows.length; i++) {
      const r = rows[i] || [];
      const date = parseDate(r[ci.date]);
      if (!date) continue;
      const dr = num(r[ci.dr]);
      const cr = num(r[ci.cr]);
      if (!dr && !cr) continue;
      const narr = cell(r[ci.narr]).replace(/\s+/g, " ");
      let ref = ci.ref >= 0 ? cell(r[ci.ref]) : "";
      if (ref === "-" || ref === "0") ref = "";
      const k = ensureRef({ date, narr, ref, dr, cr }, seenKeys);
      ref = k.ref; const synthetic = k.synthetic;
      out.push({ date, narr, ref, synthetic, dr, cr, bal: ci.bal >= 0 ? num(r[ci.bal]) : null, line: i + 1 });
    }
    return { rows: out, headerRow: h + 1 };
  }

  /* a row with no bank reference gets a stable key (date + narration + amount) so re-imports are recognised */
  function ensureRef(r, seen) {
    const found = r.ref || extractRef(r.narr);
    if (found) return { ref: found, synthetic: false };
    const base = `${r.date.replace(/-/g, "")}-${String(r.narr).replace(/\W+/g, "").slice(0, 20)}-${(r.dr || r.cr).toFixed(2)}`;
    seen[base] = (seen[base] || 0) + 1;
    return { ref: seen[base] > 1 ? `${base}-${seen[base]}` : base, synthetic: true };
  }

  /* bank reference (UTR / RRN) from the narration when the Chq./Ref column is blank */
  function extractRef(narr) {
    const s = String(narr || "");
    let m;
    if ((m = s.match(/\b(AUBL[NRI]\d{8,})\b/i))) return m[1].toUpperCase();
    if ((m = s.match(/\bIMPS[- ]*(\d{10,})\b/i))) return m[1];
    if ((m = s.match(/\b(?:UTR|RRN|REF)[ :.\-]*([A-Z0-9]{8,})\b/i))) return m[1];
    if ((m = s.match(/\b([A-Z]{4}[NRI]?\d{10,})\b/))) return m[1];
    if ((m = s.match(/\b(\d{12})\b/))) return m[1];
    return "";
  }

  /* payee name out of an AU-style narration: "NEFT DR-AUBLN... -MASUD RANA -HDFC -MONEY TRANSFER" */
  function guessPayee(narr) {
    const s = String(narr || "");
    const m = s.match(/-\s*([A-Za-z][A-Za-z .&']{2,}?)\s*-\s*[A-Za-z]{4}\b/);
    return m ? m[1].trim() : "";
  }

  /* ---------- rules ---------- */
  function matchRule(rules, narr) {
    const n = String(narr || "").toLowerCase();
    return (rules || []).find((r) => r.keyword && n.includes(String(r.keyword).toLowerCase())) || null;
  }

  function parseCsv(text) {
    const rows = [];
    let row = [], cur = "", q = false;
    const t = String(text).replace(/^\uFEFF/, "");
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (q) {
        if (c === '"' && t[i + 1] === '"') { cur += '"'; i++; }
        else if (c === '"') q = false;
        else cur += c;
      } else if (c === '"') q = true;
      else if (c === ",") { row.push(cur); cur = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && t[i + 1] === "\n") i++;
        row.push(cur); cur = "";
        if (row.some((x) => x !== "")) rows.push(row);
        row = [];
      } else cur += c;
    }
    row.push(cur);
    if (row.some((x) => x !== "")) rows.push(row);
    return rows;
  }
  const csvCell = (v) => { const s = String(v ?? ""); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const toCsv = (rows) => rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";

  function rulesFromCsv(text) {
    const rows = parseCsv(text);
    if (!rows.length) return [];
    const head = rows[0].map((h) => h.trim().toLowerCase());
    const ix = (k) => head.indexOf(k);
    return rows.slice(1).map((r) => ({
      keyword: (r[ix("keyword")] || "").trim(),
      ledger: (r[ix("ledger")] || "").trim(),
      voucher_type: (r[ix("voucher_type")] || "").trim(),
      tds_rate: (r[ix("tds_rate")] || "").trim(),
      tds_ledger: ix("tds_ledger") >= 0 ? r[ix("tds_ledger")] || "" : "", // keep spacing as typed
    })).filter((r) => r.keyword);
  }
  const rulesToCsv = (rules) =>
    toCsv([["keyword", "ledger", "voucher_type", "tds_rate", "tds_ledger"]].concat(
      rules.map((r) => [r.keyword, r.ledger, r.voucher_type || "", r.tds_rate || "", r.tds_ledger || ""])));

  /* ---------- turning a statement row into a proposed voucher ---------- */
  function proposeRow(r, rules, def) {
    const rule = matchRule(rules, r.narr);
    const isDebit = r.dr > 0; // money out of the bank
    const amount = isDebit ? r.dr : r.cr;
    const vtype = (rule && rule.voucher_type) || (isDebit ? "Payment" : "Receipt");
    return {
      date: r.date, narr: r.narr, ref: r.ref, amount, isDebit,
      ledger: (rule && rule.ledger) || SUSPENSE,
      matched: !!rule,
      vtype,
      tdsRate: rule && rule.tds_rate && vtype === "Payment" ? parseFloat(rule.tds_rate) || 0 : 0,
      tdsLedger: (rule && rule.tds_ledger) || (def && def.tdsLedger) || DEFAULT_TDS_LEDGER,
    };
  }

  /* bank amount is net of TDS (as in tally_bank.py): gross = net / (1 - rate) */
  function tdsFor(net, rate) {
    if (!rate) return { gross: net, tds: 0 };
    const gross = Math.round(net / (1 - rate / 100));
    return { gross, tds: Math.round((gross * rate) / 100) };
  }

  /* ledger lines for one bank row. Tally order: Payment/Journal/Contra debit first, Receipt credit first */
  function linesFor(p, bank) {
    const party = p.ledger;
    let dr, cr;
    if (p.vtype === "Payment") { dr = party; cr = bank; }
    else if (p.vtype === "Receipt") { dr = bank; cr = party; }
    else { dr = p.isDebit ? party : bank; cr = p.isDebit ? bank : party; } // Contra
    const a = [{ ledger: dr, drCr: "dr", amount: p.amount }, { ledger: cr, drCr: "cr", amount: p.amount }];
    return p.vtype === "Receipt" ? [a[1], a[0]] : a;
  }

  /* ---------- Tally XML ---------- */
  const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
  const tdate = (iso_) => iso_.replace(/-/g, "");
  const money = (n) => (Math.round(n * 100) / 100).toFixed(2);

  function voucherXml(v, company) {
    // debit: ISDEEMEDPOSITIVE Yes, negative amount; credit: No, positive amount
    const ledgers = v.lines.map((l) =>
      `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${esc(l.ledger)}</LEDGERNAME><ISDEEMEDPOSITIVE>${l.drCr === "dr" ? "Yes" : "No"}</ISDEEMEDPOSITIVE><AMOUNT>${l.drCr === "dr" ? "-" : ""}${money(l.amount)}</AMOUNT></ALLLEDGERENTRIES.LIST>`).join("");
    return `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC><REQUESTDATA><TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER VCHTYPE="${esc(v.type)}" ACTION="Create" OBJVIEW="Accounting Voucher View"><DATE>${tdate(v.date)}</DATE><EFFECTIVEDATE>${tdate(v.date)}</EFFECTIVEDATE><VOUCHERTYPENAME>${esc(v.type)}</VOUCHERTYPENAME><PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>${v.reference ? `<REFERENCE>${esc(v.reference)}</REFERENCE>` : ""}<NARRATION>${esc(v.narration)}</NARRATION>${ledgers}</VOUCHER></TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
  }

  /* ledger master: NAME and PARENT only (no GSTIN / PAN / address on purpose) */
  function ledgerXml(name, parent, company) {
    return `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>All Masters</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC><REQUESTDATA><TALLYMESSAGE xmlns:UDF="TallyUDF"><LEDGER NAME="${esc(name)}" ACTION="Create"><NAME>${esc(name)}</NAME><PARENT>${esc(parent)}</PARENT></LEDGER></TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
  }

  const collectionReq = (id, type, fields, company, from, to) =>
    `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>${id}</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>${company ? `<SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY>` : ""}${from ? `<SVFROMDATE>${tdate(from)}</SVFROMDATE><SVTODATE>${tdate(to)}</SVTODATE>` : ""}</STATICVARIABLES><TDL><TDLMESSAGE><COLLECTION NAME="${id}" ISMODIFY="No" ISINITIALIZE="No" ISOPTION="No" ISINTERNAL="No"><TYPE>${type}</TYPE>${fields.map((f) => `<NATIVEMETHOD>${f}</NATIVEMETHOD>`).join("")}</COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>`;

  const companiesReq = () => collectionReq("ADCompanies", "Company", ["Name", "GUID"], null);
  const ledgersReq = (company) => collectionReq("ADLedgers", "Ledger", ["Name", "Parent"], company);
  const balancesReq = (company) => collectionReq("ADLedgerBal", "Ledger", ["Name", "Parent", "OpeningBalance", "ClosingBalance"], company);
  const stockReq = (company) => collectionReq("ADStock", "StockItem", ["Name", "Parent", "BaseUnits", "ClosingBalance", "ClosingValue"], company);
  const groupsReq = (company) => collectionReq("ADGroups", "Group", ["Name", "Parent"], company);
  const vouchersReq = (company, from, to) =>
    collectionReq("ADVouchers", "Voucher", ["Date", "VoucherTypeName", "VoucherNumber", "Reference", "Narration", "IsCancelled", "IsOptional", "AllLedgerEntries.LedgerName", "AllLedgerEntries.Amount"], company, from, to);

  /* ---------- Tally XML responses (regex based: Tally output often holds characters a strict XML parser rejects) ---------- */
  function decode(s) {
    return String(s ?? "")
      .replace(/&#(\d+);/g, (_, n) => (+n < 32 && ![9, 10, 13].includes(+n) ? "" : String.fromCharCode(+n)))
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
  }
  const tag = (block, name) => {
    const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`));
    return m ? decode(m[1]) : "";
  };
  const blocks = (xml, name) => {
    const out = [];
    const re = new RegExp(`<${name}(\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "g");
    let m;
    while ((m = re.exec(xml))) out.push({ attrs: m[1] || "", body: m[2] });
    return out;
  };
  const attr = (attrs, name) => {
    const m = attrs.match(new RegExp(`${name}="([^"]*)"`));
    return m ? decode(m[1]) : "";
  };

  function parseNamed(xml, element) { // companies / ledgers / groups
    return blocks(xml, element).map((b) => ({
      name: attr(b.attrs, "NAME") || tag(b.body, "NAME") || tag(b.body, "LANGUAGENAME\\.LIST>\\s*<NAME.LIST[^>]*>\\s*<NAME"),
      parent: tag(b.body, "PARENT"),
      guid: tag(b.body, "GUID"),
    })).filter((x) => x.name);
  }

  /* ledger master rows with balances. Tally sign: negative = debit, positive = credit (same as voucher amounts) */
  function parseBalances(xml) {
    const n = (v) => { const x = parseFloat(String(v).replace(/[^\d.\-]/g, "")); return isFinite(x) ? x : 0; };
    return blocks(xml, "LEDGER").map((b) => ({
      name: attr(b.attrs, "NAME") || tag(b.body, "NAME"), parent: tag(b.body, "PARENT"),
      opening: n(tag(b.body, "OPENINGBALANCE")), closing: n(tag(b.body, "CLOSINGBALANCE")),
    })).filter((x) => x.name);
  }

  function parseStock(xml) {
    const n = (v) => { const x = parseFloat(String(v).replace(/[^\d.\-]/g, "")); return isFinite(x) ? x : 0; };
    return blocks(xml, "STOCKITEM").map((b) => ({
      name: attr(b.attrs, "NAME") || tag(b.body, "NAME"), parent: tag(b.body, "PARENT"), unit: tag(b.body, "BASEUNITS"),
      qty: n(tag(b.body, "CLOSINGBALANCE")), value: Math.abs(n(tag(b.body, "CLOSINGVALUE"))),
    })).filter((x) => x.name);
  }

  function parseVouchers(xml) {
    return blocks(xml, "VOUCHER").map((b) => {
      const entries = blocks(b.body, "ALLLEDGERENTRIES\\.LIST").concat(blocks(b.body, "LEDGERENTRIES\\.LIST")).map((e) => ({
        ledger: tag(e.body, "LEDGERNAME"), amount: parseFloat(tag(e.body, "AMOUNT")) || 0,
      }));
      const d = tag(b.body, "DATE").trim();
      return {
        date: /^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : d,
        type: tag(b.body, "VOUCHERTYPENAME") || attr(b.attrs, "VCHTYPE"),
        number: tag(b.body, "VOUCHERNUMBER"),
        reference: tag(b.body, "REFERENCE").trim(),
        narration: tag(b.body, "NARRATION"),
        cancelled: /^yes$/i.test(tag(b.body, "ISCANCELLED")),
        optional: /^yes$/i.test(tag(b.body, "ISOPTIONAL")),
        entries,
      };
    });
  }

  function parseImportResponse(text) {
    const t = String(text || "");
    const created = parseInt(tag(t, "CREATED") || "0", 10) || 0;
    const altered = parseInt(tag(t, "ALTERED") || "0", 10) || 0;
    const errors = parseInt(tag(t, "ERRORS") || "0", 10) || 0;
    const lineErr = blocks(t, "LINEERROR").map((b) => decode(b.body).trim()).filter(Boolean).join("; ");
    const exc = parseInt(tag(t, "EXCEPTIONS") || "0", 10) || 0;
    const ok = created >= 1 && errors === 0 && altered === 0;
    let message = ok ? "Created" : lineErr || (errors ? "Tally reported an error" : exc ? "Tally raised an exception" : altered ? "Tally altered an existing voucher instead of creating one" : "Tally did not create the voucher");
    return { ok, created, altered, errors, message, lastVchId: tag(t, "LASTVCHID") };
  }

  /* ---------- duplicate protection ----------
   * status: new | dup-tally (same reference already live in Tally) | dup-local (posted earlier from here)
   *         | maybe (same bank amount within one day, no matching reference) */
  function dedupe(rows, tallyVouchers, localRefs, bank) {
    const live = (tallyVouchers || []).filter((v) => !v.cancelled && !v.optional);
    const used = new Set();
    const dayDiff = (a, b) => Math.abs((Date.parse(a + "T00:00:00Z") - Date.parse(b + "T00:00:00Z")) / 86400000);
    const bankAmt = (v) => v.entries.filter((e) => e.ledger === bank).reduce((s, e) => s + e.amount, 0);

    rows.forEach((r) => { r.status = "new"; r.matchNote = ""; });
    // 1) exact reference (Reference field, or UTR inside the Tally narration)
    rows.forEach((r) => {
      if (!r.ref) return;
      const ref = r.ref.toLowerCase();
      const idx = live.findIndex((v, i) => !used.has(i) && (v.reference.toLowerCase() === ref || (ref.length >= 8 && v.narration.toLowerCase().includes(ref))));
      if (idx >= 0) { used.add(idx); r.status = "dup-tally"; r.matchNote = `Tally ${live[idx].type} #${live[idx].number} on ${live[idx].date}`; return; }
      if (localRefs && localRefs[r.ref]) { r.status = "dup-local"; r.matchNote = `Posted from here on ${String(localRefs[r.ref]).slice(0, 10)}`; }
    });
    // 2) same bank amount + direction within +/-1 day (each Tally voucher can explain only one row)
    rows.forEach((r) => {
      if (r.status !== "new") return;
      const idx = live.findIndex((v, i) => {
        if (used.has(i)) return false;
        const a = bankAmt(v); // credit to bank is positive
        if (Math.abs(Math.abs(a) - r.amount) > 0.005) return false;
        if (r.isDebit !== a > 0) return false;
        return dayDiff(v.date, r.date) <= 1;
      });
      if (idx >= 0) { used.add(idx); r.status = "maybe"; r.matchNote = `Same amount in Tally ${live[idx].type} #${live[idx].number} on ${live[idx].date}`; }
    });
    return rows;
  }

  return {
    SUSPENSE, DEFAULT_TDS_LEDGER,
    parseDate, num, parseStatement, extractRef, ensureRef, guessPayee, matchRule, parseCsv, toCsv, rulesFromCsv, rulesToCsv,
    proposeRow, tdsFor, linesFor, esc, voucherXml, ledgerXml, companiesReq, ledgersReq, balancesReq, stockReq, parseStock, groupsReq, vouchersReq, parseBalances,
    decode, parseNamed, parseVouchers, parseImportResponse, dedupe,
  };
});
