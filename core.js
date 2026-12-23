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
    if ((m = s.match(/^(\d{1,2})[-/. ]([A-Za-z]{3,4})[a-z]*[-/. ,'’]*(\d{2,4})/))) {
      const mon = MONTHS[m[2].toLowerCase().slice(0, 3)];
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

  /* ---------- statement parsing (rows = array of arrays from the sheet) ----------
   * Understands the usual Indian bank layouts: separate Debit and Credit columns (Withdrawal/Deposit, DR/CR, Dr Amount...),
   * one Amount column with a CR/DR flag column, one signed or "1,000.00 Dr" column, and a banner above the header. */
  const hnorm = (c) => cell(c).toLowerCase().replace(/[\s_]+/g, " ").trim();
  const IND_RE = /^(dr|cr|d|c)\s*[\/&]\s*(dr|cr|d|c)\b|\bdr\s*\/\s*cr\b|\bcr\s*\/\s*dr\b|^(dr|cr)\.? ?(flag|ind|indicator)$|^(txn |transaction )?(type|indicator)$/;
  function mapColumns(head) {
    const used = new Set();
    const findBy = (res, notRe) => { for (const re of res) { const i = head.findIndex((c, k) => c && !used.has(k) && re.test(c) && !(notRe && notRe.test(c))); if (i >= 0) return i; } return -1; };
    const ci = { date: -1, narr: -1, ref: -1, dr: -1, cr: -1, amt: -1, ind: -1, bal: -1, combined: false };
    ci.date = findBy([/^(txn|tran|trans|transaction|post|posting|booking)[ .]*(date|dt)\b/, /^(date|time ?stamp)( ?(&|and)? ?time)?$/, /^(date|dt)\b/, /\bdate\b/, /value (date|dt)/]);
    if (ci.date >= 0) used.add(ci.date);
    ci.narr = findBy([/narration/, /particulars/, /description/, /remarks/, /narrative/, /transaction details|details/], /chq|cheque|instr/);
    if (ci.narr >= 0) used.add(ci.narr);
    // one column holding both directions, e.g. "Withdrawal (Dr)/ Deposit (Cr)"
    const comb = head.findIndex((c, k) => c && !used.has(k) && /(withdraw|debit|dr\b).*(deposit|credit|cr\b)|(deposit|credit|cr\b).*(withdraw|debit|dr\b)/.test(c) && !IND_RE.test(c));
    if (comb >= 0) { ci.amt = comb; ci.combined = true; used.add(comb); }
    else {
      ci.dr = findBy([/debit|withdraw/, /^dr\b|\bdr\.? ?(amt|amount)|^dr$|^dr\./], IND_RE);
      if (ci.dr >= 0) used.add(ci.dr);
      ci.cr = findBy([/credit|deposit/, /^cr\b|\bcr\.? ?(amt|amount)|^cr$|^cr\./], IND_RE);
      if (ci.cr >= 0) used.add(ci.cr);
      if (ci.dr < 0 || ci.cr < 0) { ci.dr = ci.cr = -1; ci.amt = findBy([/^(transaction |txn )?amount|^amt\b|amount \(|\bamount\b/], /balance|bal\b/); if (ci.amt >= 0) used.add(ci.amt); }
    }
    ci.bal = findBy([/balance/, /^bal\b/]); if (ci.bal >= 0) used.add(ci.bal);
    ci.ind = head.findIndex((c, k) => c && !used.has(k) && IND_RE.test(c)); if (ci.ind >= 0) used.add(ci.ind);
    ci.ref = findBy([/chq|cheque|ref|utr/], /narration|description|particulars/);
    return ci;
  }
  const validMap = (ci) => ci.date >= 0 && ci.narr >= 0 && ((ci.dr >= 0 && ci.cr >= 0) || ci.amt >= 0);
  /* amount text -> { amt, dir } ; dir is "dr", "cr" or "" when the cell itself does not say */
  function readAmount(v) {
    if (v === null || v === undefined || v === "") return { amt: 0, dir: "" };
    if (typeof v === "number") return { amt: Math.abs(v), dir: v < 0 ? "dr" : "" };
    const s = String(v).replace(/[₹\s]/g, "").replace(/rs\.?|inr/gi, "");
    const m = s.match(/^(\(?)([+-]?)([\d,]*\.?\d+)\)?\(?(dr|cr|d|c)?\)?\.?$/i);
    if (!m) return { amt: num(v), dir: "" };
    const amt = parseFloat(m[3].replace(/,/g, "")) || 0;
    let dir = "";
    if (m[4]) dir = /^d/i.test(m[4]) ? "dr" : "cr"; else if (m[1] === "(" || m[2] === "-") dir = "dr"; else if (m[2] === "+") dir = "cr";
    return { amt, dir };
  }
  function parseStatement(rows2d) {
    const rows = rows2d || [];
    let h = -1, ci = null, sawHeaderish = false;
    for (let i = 0; i < rows.length; i++) {
      const head = (rows[i] || []).map(hnorm);
      if (!head.some((c) => /date|\bdt\b|time ?stamp/.test(c))) continue;
      sawHeaderish = true;
      const m = mapColumns(head);
      if (validMap(m)) { h = i; ci = m; break; }
    }
    if (h < 0) throw new Error(sawHeaderish ? "Statement is missing a Date, Narration, Debit or Credit column (or a single Amount column)." : "Could not find the header row (needs a Date column and Debit/Credit or Amount columns).");
    const out = [], seenKeys = {};
    let prevBal = null, guessed = 0;
    for (let i = h + 1; i < rows.length; i++) {
      const r = rows[i] || [];
      const date = parseDate(r[ci.date]);
      const text = cell(r[ci.narr]).replace(/\s+/g, " ");
      const balRaw = ci.bal >= 0 ? readAmount(r[ci.bal]) : null; // an overdraft balance can be negative, or printed with Dr
      const balCell = balRaw && (balRaw.amt || cell(r[ci.bal]) !== "") ? (balRaw.dir === "dr" ? -balRaw.amt : balRaw.amt) : null;
      if (!date) { // wrapped narration line, or an opening-balance line
        if (/opening|b\/f|brought forward/i.test(text) && balCell !== null) prevBal = balCell;
        else if (out.length && text && !r.some((c, k) => k !== ci.narr && cell(c) !== "") && !/^(total|closing|grand total|statement|page|end of|this is a computer)/i.test(text)) out[out.length - 1].narr += " " + text;
        continue;
      }
      let dr = 0, cr = 0, note = "";
      if (ci.amt >= 0) {
        const a = readAmount(r[ci.amt]); if (!a.amt) { if (balCell !== null) prevBal = balCell; continue; }
        let dir = a.dir;
        if (!dir && ci.ind >= 0) { const f = hnorm(r[ci.ind]); if (/^(cr|c|credit|deposit)\b/.test(f)) dir = "cr"; else if (/^(dr|d|debit|withdraw)/.test(f)) dir = "dr"; }
        if (!dir && balCell !== null && prevBal !== null) { const d = Math.round((balCell - prevBal) * 100) / 100; if (Math.abs(d - a.amt) < 0.015) dir = "cr"; else if (Math.abs(d + a.amt) < 0.015) dir = "dr"; }
        if (!dir) { dir = "dr"; note = "Debit or credit was not clear in the file. Check this line."; guessed++; }
        if (dir === "dr") dr = a.amt; else cr = a.amt;
      } else { dr = readAmount(r[ci.dr]).amt; cr = readAmount(r[ci.cr]).amt; }
      if (balCell !== null) prevBal = balCell;
      if (!dr && !cr) continue;
      let ref = ci.ref >= 0 ? cell(r[ci.ref]) : "";
      if (ref === "-" || ref === "0") ref = "";
      const k = ensureRef({ date, narr: text, ref, dr, cr }, seenKeys);
      const row = { date, narr: text, ref: k.ref, synthetic: k.synthetic, dr, cr, bal: balCell === null ? null : Math.abs(balCell), line: i + 1 };
      if (note) row.note = note;
      out.push(row);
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

  function parseCsv(text, delim) {
    const D = delim || ",", rows = [];
    let row = [], cur = "", q = false;
    const t = String(text).replace(/^\uFEFF/, "");
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (q) {
        if (c === '"' && t[i + 1] === '"') { cur += '"'; i++; }
        else if (c === '"') q = false;
        else cur += c;
      } else if (c === '"') q = true;
      else if (c === D) { row.push(cur); cur = ""; }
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

  /* a statement saved as text (CSV, TSV, TXT, pipe or semicolon separated): read it as text so dates such as 01/12/2026 are never
   * re-interpreted as US month/day, and pick whichever separator gives the best result */

  /* MT940 (SWIFT) statements: :61: lines are transactions, the :86: line after each is the narration */
  function statementFromMt940(text) {
    const lines = String(text || "").replace(/^\uFEFF/, "").split(/\r?\n/);
    const rows = []; let cur = null, prevBal = null, inOpen = false;
    const amt = (s) => parseFloat(String(s).replace(",", ".")) || 0;
    const signed = (cd, a) => (/^D/i.test(cd) ? -1 : 1) * amt(a);
    const flush = () => { if (cur) { cur.narr = (cur.narr || cur.ref || "Bank entry").replace(/\s+/g, " ").trim(); rows.push(cur); cur = null; } };
    for (const raw of lines) {
      const ln = raw.replace(/\s+$/, "");
      let m;
      if ((m = ln.match(/^:6[0M]F?:([CD])(\d{6})[A-Z]{3}([\d,]+)/)) || (m = ln.match(/^:60[FM]:([CD])(\d{6})[A-Z]{3}([\d,]+)/))) { if (prevBal === null) prevBal = signed(m[1], m[3]); continue; }
      if ((m = ln.match(/^:61:(\d{2})(\d{2})(\d{2})(?:\d{4})?(R?[CD])[A-Z]?([\d,]+)N[A-Z0-9]{3}([^/\r\n]*)(?:\/\/(.*))?/))) {
        flush();
        const yy = +m[1], year = yy >= 70 ? 1900 + yy : 2000 + yy;
        const credit = /C$/.test(m[4]) !== /^R/.test(m[4]);   // RC / RD are reversals: the sign flips
        const a = amt(m[5]);
        cur = { date: `${year}-${m[2]}-${m[3]}`, narr: "", ref: (m[6] || "").trim() === "NONREF" ? "" : (m[6] || "").trim(), dr: credit ? 0 : a, cr: credit ? a : 0 };
        continue;
      }
      if (/^:86:/.test(ln)) { if (cur) cur.narr = ln.slice(4); continue; }
      if (/^:(62[FM]|64|65):/.test(ln)) { flush(); continue; }
      if (/^:\d{2}[A-Z]?:/.test(ln)) { flush(); continue; }
      if (cur && ln && !ln.startsWith("-")) cur.narr += " " + ln;  // wrapped :86: lines
    }
    flush();
    if (!rows.length) throw new Error("No transactions found in this MT940 file.");
    return { rows, opening: prevBal };
  }
  const looksMt940 = (t) => /(^|\n):20:/.test(t) && /(^|\n):61:/.test(t);
  function statementFromText(text) {
    const t = String(text || "").replace(/^\uFEFF/, "");
    if (looksMt940(t)) return statementFromMt940(t);
    let best = null, lastErr = null, emptyErr = null;
    for (const d of [",", "\t", "|", ";"]) {
      try { const p = parseStatement(parseCsv(t, d)); if (!p.rows.length) emptyErr = new Error("Found the columns but no transaction lines. Check the date format in the file."); else if (!best || p.rows.length > best.rows.length) best = p; } catch (e) { lastErr = e; }
    }
    if (!best) throw emptyErr || lastErr || new Error("No transactions found in this file.");
    return best;
  }
  function decodeText(buf) { // UTF-8 first; older bank exports are Windows-1252 / Latin-1
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    try { return new TextDecoder("utf-8", { fatal: true }).decode(u8); } catch (e) { return new TextDecoder("windows-1252").decode(u8); }
  }
  const isTextStatement = (name) => /\.(csv|txt|tsv|prn|dsv|dat|sta|mt940|940|swi|mt)$/i.test(String(name || ""));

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

  /* Bill To (buyer) and Ship To (consignee) names and addresses on an invoice. Only written when typed, and only on stock invoices (Tally ignores them on plain accounting vouchers). */
  function partyBlocks(v) {
    const addr = (tagName, a) => { const ls_ = String(a || "").split(/\r?\n/).map((x) => x.trim()).filter(Boolean).slice(0, 4); return ls_.length ? `<${tagName}.LIST TYPE="String">${ls_.map((x) => `<${tagName}>${esc(x)}</${tagName}>`).join("")}</${tagName}.LIST>` : ""; };
    const b = v.billTo || {}, c = v.shipTo || {}; let o = "";
    if (b.name) o += `<BASICBUYERNAME>${esc(b.name)}</BASICBUYERNAME>`;
    o += addr("BUYERADDRESS", b.addr);
    if (c.name) o += `<CONSIGNEENAME>${esc(c.name)}</CONSIGNEENAME>`;
    o += addr("CONSIGNEEADDRESS", c.addr);
    if (c.gstin) o += `<CONSIGNEEGSTIN>${esc(c.gstin)}</CONSIGNEEGSTIN>`;
    return o;
  }

  function voucherXml(v, company) {
    // debit: ISDEEMEDPOSITIVE Yes, negative amount; credit: No, positive amount
    const items = (v.items || []).filter((i) => i && i.item && i.qty > 0);
    /* goods go out of the godown on a Sales invoice and on a Debit Note (purchase return); they come in on a Purchase and on a Credit Note (sales return) */
    const isSales = v.type === "Sales" || v.type === "Debit Note";
    let lines = v.lines;
    if (items.length) {   // the sales/purchase ledger is carried by the stock lines, so its own ledger line is dropped (Tally would count it twice)
      const at = lines.findIndex((l) => l.ledger === v.itemLedger && l.drCr === (isSales ? "cr" : "dr"));
      if (at >= 0) lines = lines.filter((_, i) => i !== at);
    }
    // with stock lines Tally wants the party/tax lines as LEDGERENTRIES.LIST after the inventory lines (verified on TallyPrime: ALLLEDGERENTRIES left the party side empty)
    const LT = items.length ? "LEDGERENTRIES.LIST" : "ALLLEDGERENTRIES.LIST";
    const ledgers = lines.map((l) =>
      `<${LT}><LEDGERNAME>${esc(l.ledger)}</LEDGERNAME><ISDEEMEDPOSITIVE>${l.drCr === "dr" ? "Yes" : "No"}</ISDEEMEDPOSITIVE>${items.length && v.party && l.ledger === v.party ? "<ISPARTYLEDGER>Yes</ISPARTYLEDGER>" : ""}<AMOUNT>${l.drCr === "dr" ? "-" : ""}${money(l.amount)}</AMOUNT></${LT}>`).join("");
    const inv = items.map((i) => {
      const amt = money(i.amount != null ? i.amount : i.qty * i.rate), u = i.unit ? " " + esc(i.unit) : "";
      return `<ALLINVENTORYENTRIES.LIST><STOCKITEMNAME>${esc(i.item)}</STOCKITEMNAME><ISDEEMEDPOSITIVE>${isSales ? "No" : "Yes"}</ISDEEMEDPOSITIVE><RATE>${money(i.rate)}${i.unit ? "/" + esc(i.unit) : ""}</RATE><AMOUNT>${isSales ? "" : "-"}${amt}</AMOUNT><ACTUALQTY> ${i.qty}${u}</ACTUALQTY><BILLEDQTY> ${i.qty}${u}</BILLEDQTY><ACCOUNTINGALLOCATIONS.LIST><LEDGERNAME>${esc(v.itemLedger)}</LEDGERNAME><ISDEEMEDPOSITIVE>${isSales ? "No" : "Yes"}</ISDEEMEDPOSITIVE><AMOUNT>${isSales ? "" : "-"}${amt}</AMOUNT></ACCOUNTINGALLOCATIONS.LIST></ALLINVENTORYENTRIES.LIST>`;
    }).join("");
    const view = items.length ? "Invoice Voucher View" : "Accounting Voucher View";
    return `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC><REQUESTDATA><TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER VCHTYPE="${esc(v.type)}" ACTION="Create" OBJVIEW="${view}"><DATE>${tdate(v.date)}</DATE><EFFECTIVEDATE>${tdate(v.date)}</EFFECTIVEDATE><VOUCHERTYPENAME>${esc(v.type)}</VOUCHERTYPENAME><PERSISTEDVIEW>${view}</PERSISTEDVIEW>${items.length ? `<ISINVOICE>Yes</ISINVOICE>${v.party ? `<PARTYLEDGERNAME>${esc(v.party)}</PARTYLEDGERNAME>` : ""}${partyBlocks(v)}` : ""}${v.reference ? `<REFERENCE>${esc(v.reference)}</REFERENCE>` : ""}<NARRATION>${esc(v.narration)}</NARRATION>${items.length ? inv + ledgers : ledgers}</VOUCHER></TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
  }


  /* a Sales Order: no accounts move, it only records what the customer asked for. Needs "Maintain order processing" switched on in TallyPrime. */
  function orderXml(o, company) {
    const items = (o.items || []).filter((i) => i && i.item && i.qty > 0), due = o.due || o.date;
    const total = items.reduce((s, i) => s + i.qty * i.rate, 0), ref = o.reference || "";
    const inv = items.map((i) => {
      const amt = money(i.qty * i.rate), u = i.unit ? " " + esc(i.unit) : "";
      return `<ALLINVENTORYENTRIES.LIST><STOCKITEMNAME>${esc(i.item)}</STOCKITEMNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><RATE>${money(i.rate)}${i.unit ? "/" + esc(i.unit) : ""}</RATE><AMOUNT>${amt}</AMOUNT><ACTUALQTY> ${i.qty}${u}</ACTUALQTY><BILLEDQTY> ${i.qty}${u}</BILLEDQTY><BATCHALLOCATIONS.LIST><GODOWNNAME>Main Location</GODOWNNAME><BATCHNAME>Primary Batch</BATCHNAME><ORDERNO>${esc(ref)}</ORDERNO><ORDERDUEDATE>${tdate(due)}</ORDERDUEDATE><AMOUNT>${amt}</AMOUNT><ACTUALQTY> ${i.qty}${u}</ACTUALQTY><BILLEDQTY> ${i.qty}${u}</BILLEDQTY></BATCHALLOCATIONS.LIST></ALLINVENTORYENTRIES.LIST>`;
    }).join("");
    const party = `<LEDGERENTRIES.LIST><LEDGERNAME>${esc(o.party)}</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><ISPARTYLEDGER>Yes</ISPARTYLEDGER><AMOUNT>-${money(total)}</AMOUNT></LEDGERENTRIES.LIST>`;
    return `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC><REQUESTDATA><TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER VCHTYPE="Sales Order" ACTION="Create" OBJVIEW="Invoice Voucher View"><DATE>${tdate(o.date)}</DATE><VOUCHERTYPENAME>Sales Order</VOUCHERTYPENAME><PERSISTEDVIEW>Invoice Voucher View</PERSISTEDVIEW><PARTYLEDGERNAME>${esc(o.party)}</PARTYLEDGERNAME>${ref ? `<REFERENCE>${esc(ref)}</REFERENCE>` : ""}<NARRATION>${esc(o.narration || "")}</NARRATION>${inv}${party}</VOUCHER></TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
  }

  /* Stock Journal: stock used (out) and stock made (in), no ledgers. Quantities only, TallyPrime values them itself on its costing method. */
  function stockJournalXml(o, company) {
    const lines = (arr, inward) => (arr || []).filter((i) => i && i.item && i.qty > 0).map((i) => {
      const amt = money((i.rate || 0) * i.qty), u = i.unit ? " " + esc(i.unit) : "", sgn = inward ? "" : "-", dp = inward ? "No" : "Yes", T = inward ? "INVENTORYENTRIESIN.LIST" : "INVENTORYENTRIESOUT.LIST";
      return `<${T}><STOCKITEMNAME>${esc(i.item)}</STOCKITEMNAME><ISDEEMEDPOSITIVE>${dp}</ISDEEMEDPOSITIVE>${i.rate ? `<RATE>${money(i.rate)}${i.unit ? "/" + esc(i.unit) : ""}</RATE>` : ""}<AMOUNT>${sgn}${amt}</AMOUNT><ACTUALQTY> ${i.qty}${u}</ACTUALQTY><BILLEDQTY> ${i.qty}${u}</BILLEDQTY><BATCHALLOCATIONS.LIST><GODOWNNAME>${esc(i.godown || "Main Location")}</GODOWNNAME><BATCHNAME>Primary Batch</BATCHNAME><AMOUNT>${sgn}${amt}</AMOUNT><ACTUALQTY> ${i.qty}${u}</ACTUALQTY><BILLEDQTY> ${i.qty}${u}</BILLEDQTY></BATCHALLOCATIONS.LIST></${T}>`;
    }).join("");
    return `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC><REQUESTDATA><TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER VCHTYPE="Stock Journal" ACTION="Create" OBJVIEW="Consumption Voucher View"><DATE>${tdate(o.date)}</DATE><VOUCHERTYPENAME>Stock Journal</VOUCHERTYPENAME><PERSISTEDVIEW>Consumption Voucher View</PERSISTEDVIEW>${o.reference ? `<REFERENCE>${esc(o.reference)}</REFERENCE>` : ""}<NARRATION>${esc(o.narration || "")}</NARRATION>${lines(o.out, false)}${lines(o.in, true)}</VOUCHER></TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
  }

  /* Delivery Note (challan): goods going out with no invoice yet. Needs delivery notes switched on in TallyPrime. */
  function deliveryNoteXml(o, company) {
    const items = (o.items || []).filter((i) => i && i.item && i.qty > 0), ref = o.reference || "";
    const total = items.reduce((s, i) => s + i.qty * (i.rate || 0), 0);
    const inv = items.map((i) => {
      const amt = money(i.qty * (i.rate || 0)), u = i.unit ? " " + esc(i.unit) : "";
      return `<ALLINVENTORYENTRIES.LIST><STOCKITEMNAME>${esc(i.item)}</STOCKITEMNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>${i.rate ? `<RATE>${money(i.rate)}${i.unit ? "/" + esc(i.unit) : ""}</RATE>` : ""}<AMOUNT>${amt}</AMOUNT><ACTUALQTY> ${i.qty}${u}</ACTUALQTY><BILLEDQTY> ${i.qty}${u}</BILLEDQTY><BATCHALLOCATIONS.LIST><GODOWNNAME>Main Location</GODOWNNAME><BATCHNAME>Primary Batch</BATCHNAME><AMOUNT>${amt}</AMOUNT><ACTUALQTY> ${i.qty}${u}</ACTUALQTY><BILLEDQTY> ${i.qty}${u}</BILLEDQTY></BATCHALLOCATIONS.LIST></ALLINVENTORYENTRIES.LIST>`;
    }).join("");
    const party = `<LEDGERENTRIES.LIST><LEDGERNAME>${esc(o.party)}</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><ISPARTYLEDGER>Yes</ISPARTYLEDGER><AMOUNT>-${money(total)}</AMOUNT></LEDGERENTRIES.LIST>`;
    return `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC><REQUESTDATA><TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER VCHTYPE="Delivery Note" ACTION="Create" OBJVIEW="Invoice Voucher View"><DATE>${tdate(o.date)}</DATE><VOUCHERTYPENAME>Delivery Note</VOUCHERTYPENAME><PERSISTEDVIEW>Invoice Voucher View</PERSISTEDVIEW><PARTYLEDGERNAME>${esc(o.party)}</PARTYLEDGERNAME>${ref ? `<REFERENCE>${esc(ref)}</REFERENCE>` : ""}${o.vehicle ? `<BASICSHIPPEDBY>${esc(o.vehicle)}</BASICSHIPPEDBY>` : ""}<NARRATION>${esc(o.narration || "")}</NARRATION>${inv}${party}</VOUCHER></TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
  }

  /* ledger master: NAME and PARENT only (no GSTIN / PAN / address on purpose) */
  function ledgerXml(name, parent, company) {
    return `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>All Masters</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC><REQUESTDATA><TALLYMESSAGE xmlns:UDF="TallyUDF"><LEDGER NAME="${esc(name)}" ACTION="Create"><NAME>${esc(name)}</NAME><PARENT>${esc(parent)}</PARENT></LEDGER></TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
  }

  const collectionReq = (id, type, fields, company, from, to) =>
    `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>${id}</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>${company ? `<SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY>` : ""}${from ? `<SVFROMDATE>${tdate(from)}</SVFROMDATE><SVTODATE>${tdate(to)}</SVTODATE>` : ""}</STATICVARIABLES><TDL><TDLMESSAGE><COLLECTION NAME="${id}" ISMODIFY="No" ISINITIALIZE="No" ISOPTION="No" ISINTERNAL="No"><TYPE>${type}</TYPE>${fields.map((f) => `<NATIVEMETHOD>${f}</NATIVEMETHOD>`).join("")}</COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>`;

  const companiesReq = () => collectionReq("ADCompanies", "Company", ["Name", "GUID"], null);
  const ledgersReq = (company) => collectionReq("ADLedgers", "Ledger", ["Name", "Parent"], company);
  const balancesReq = (company, from, to) => collectionReq("ADLedgerBal", "Ledger", ["Name", "Parent", "OpeningBalance", "ClosingBalance", "LedgerMobile", "LedgerPhone"], company, from, to);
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
      phone: (tag(b.body, "LEDGERMOBILE") || tag(b.body, "LEDGERPHONE") || "").trim(),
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
    parseDate, num, parseStatement, statementFromText, statementFromMt940, decodeText, isTextStatement, extractRef, ensureRef, guessPayee, matchRule, parseCsv, toCsv, rulesFromCsv, rulesToCsv,
    proposeRow, tdsFor, linesFor, esc, voucherXml, orderXml, stockJournalXml, deliveryNoteXml, ledgerXml, companiesReq, ledgersReq, balancesReq, stockReq, parseStock, groupsReq, vouchersReq, parseBalances,
    decode, parseNamed, parseVouchers, parseImportResponse, dedupe,
  };
});
