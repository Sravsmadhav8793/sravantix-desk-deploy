/* Sravantix Desk Connector - invoice reading, supplier matching, purchase journals, PDF statement rows.
 * Pure functions (no DOM / chrome.*). Needs core.js. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./core.js"));
  else root.Invoice = factory(root.Core);
})(typeof self !== "undefined" ? self : this, function (Core) {
  "use strict";

  const OWN_GSTIN_DEFAULT = ""; // set per company (setup screen); nothing is built in
  const BUYER_NAMES = /mighty\s*homes/i;
  const GSTIN_RE = /\b(\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z])\b/g;
  const isOwnGstin = (g, own) => !!g && (g === own || g.slice(0, 12) === own.slice(0, 12)); // same state + PAN + entity: tolerant of OCR slips at the end
  const LEDGER_STATEMENT = /ledger\s+statement|statement\s+of\s+account|account\s+statement|party\s+ledger/i;
  const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
  const MON_FULL = { january: 1, february: 2, march: 3, april: 4, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };

  const round2 = (n) => Math.round(n * 100) / 100;

  /* ---------- low level text helpers ---------- */
  const TO_LET = { 0: "O", 1: "I", 2: "Z", 5: "S", 6: "G", 8: "B", 4: "A", 7: "T" }, TO_DIG = { O: "0", Q: "0", D: "0", I: "1", L: "1", Z: "2", S: "5", B: "8", G: "6", T: "7" };
  /* OCR often swaps look-alike characters in a GSTIN; fix each position by what the format allows there */
  function repairGstin(tok) {
    const t = String(tok || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (t.length !== 15) return "";
    const kind = "ddLLLLLddddLAZA"; // d digit, L letter, A either
    let out = "";
    for (let i = 0; i < 15; i++) {
      const c = t[i], k = kind[i];
      if (k === "d") out += /\d/.test(c) ? c : TO_DIG[c] || "";
      else if (k === "L") out += /[A-Z]/.test(c) ? c : TO_LET[c] || "";
      else if (i === 13) out += "Z"; // the 14th character is always Z
      else out += c;
      if (out.length !== i + 1) return "";
    }
    const st = +out.slice(0, 2);
    return st >= 1 && st <= 38 && new RegExp("^" + GSTIN_RE.source.replace(/\\b/g, "") + "$").test(out) ? out : "";
  }
  const CK = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  function gstinCheck(g14) { // the 15th character of a GSTIN is a checksum of the first 14
    let tot = 0;
    for (let i = 0; i < 14; i++) { const v = CK.indexOf(g14[i]) * (i % 2 === 0 ? 1 : 2); tot += Math.floor(v / 36) + (v % 36); }
    return CK[(36 - (tot % 36)) % 36];
  }
  const fixCheck = (g) => (g.length === 15 ? g.slice(0, 14) + gstinCheck(g.slice(0, 14)) : g);
  function findGstins(text) {
    const out = [];
    let m;
    const up = String(text || "").toUpperCase();
    const re = new RegExp(GSTIN_RE.source, "g");
    while ((m = re.exec(up))) { const g = fixCheck(m[1]); if (!out.includes(g)) out.push(g); }
    // second chance: tokens next to a GST label that are 15 characters but misread
    up.split("\n").forEach((line) => {
      if (!/GST|UIN/.test(line)) return;
      (line.match(/[A-Z0-9]{15}/g) || []).forEach((tok) => { const g0 = repairGstin(tok), g = g0 && fixCheck(g0); if (g && !out.includes(g)) out.push(g); });
    });
    return out;
  }

  /* numbers on a piece of text, ignoring percentages and rate-like "9%" */
  function amountsIn(s) {
    const out = [];
    const re = /(?<![A-Za-z0-9.])(\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)(\s*%)?/g;
    let m;
    while ((m = re.exec(s))) {
      if (m[2]) continue;
      const v = parseFloat(m[1].replace(/,/g, ""));
      if (!isNaN(v)) out.push(v);
    }
    return out;
  }

  function looseDate(s) {
    const t = String(s || "");
    let m;
    const iso = (y, mo, d) => (y >= 2000 && y < 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31 ? `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}` : null);
    if ((m = t.match(/\b(\d{1,2})(?:st|nd|rd|th)?[\s\-\/.,]+([A-Za-z]{3,9})\.?[\s\-\/.,]+(\d{2,4})\b/))) {
      const key = m[2].toLowerCase();
      const mon = MON_FULL[key] || MONTHS[key.slice(0, 3)];
      if (mon) return iso(+m[3] < 100 ? 2000 + +m[3] : +m[3], mon, +m[1]);
    }
    if ((m = t.match(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/))) {
      const key = m[1].toLowerCase();
      const mon = MON_FULL[key] || MONTHS[key.slice(0, 3)];
      if (mon) return iso(+m[3], mon, +m[2]);
    }
    if ((m = t.match(/\b(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})\b/))) return iso(+m[1], +m[2], +m[3]);
    if ((m = t.match(/\b(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})\b/))) return iso(+m[3], +m[2], +m[1]);
    if ((m = t.match(/\b(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2})\b/))) return iso(2000 + +m[3], +m[2], +m[1]);
    return null;
  }

  /* amount that follows `labelRe` on a line (first number after the label, before the next word-label with another amount) */
  function amountAfterLabel(lines, labelRe, opts) {
    const found = [];
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(labelRe);
      if (!m) continue;
      let rest = lines[i].slice(m.index + m[0].length);
      let nums = amountsIn(rest);
      const loneLabel = !/[A-Za-z]{3,}/.test(rest);
      if (!nums.length && loneLabel && lines[i + 1] && !(opts && opts.sameLineOnly)) nums = amountsIn(lines[i + 1]).slice(0, 1);
      if (nums.length) found.push({ i, v: nums[0], last: nums[nums.length - 1] });
    }
    return found;
  }

  /* find taxable + tax + total that add up, from every number on the page (works when labels are unreadable) */
  function solveTax(amounts, labelTotal) {
    const uniq = [...new Set(amounts.map(round2))].filter((v) => v > 0 && v < 1e9);
    const has = (v, tol) => uniq.some((u) => Math.abs(u - v) <= (tol || 0.02));
    const sols = [];
    for (const t of uniq) {
      if (t < 50) continue;
      for (const r of [2.5, 6, 9, 14]) { // CGST + SGST
        const c = round2((t * r) / 100);
        if (!has(c, 0.03)) continue;
        const exp = round2(t + 2 * c);
        const tot = uniq.find((u) => Math.abs(u - exp) <= 1.001);
        if (tot) sols.push({ taxable: t, cgst: c, sgst: c, igst: 0, total: tot, rate: r * 2 });
      }
      for (const r of [0.25, 1.5, 3, 5, 12, 18, 28]) { // IGST
        const g = round2((t * r) / 100);
        if (!has(g, 0.03)) continue;
        const exp = round2(t + g);
        const tot = uniq.find((u) => Math.abs(u - exp) <= 1.001);
        if (tot) sols.push({ taxable: t, cgst: 0, sgst: 0, igst: g, total: tot, rate: r });
      }
    }
    if (!sols.length) return null;
    const lt = labelTotal ? sols.filter((x) => Math.abs(x.total - labelTotal) <= 1.001) : [];
    const pool = lt.length ? lt : sols;
    return pool.sort((a, b) => b.total - a.total)[0];
  }

  /* ---------- invoice extraction ---------- */
  function extractInvoice(text, opts) {
    opts = opts || {};
    const own = String(opts.ownGstin || OWN_GSTIN_DEFAULT || "").toUpperCase();
    const raw = String(text || "").replace(/\r/g, "");
    const lines = raw.split("\n").map((l) => l.replace(/[ \t]+/g, " ").trim()).filter(Boolean);
    const flags = [];

    /* GSTIN: first one that is not ours */
    const all = findGstins(raw);
    const gstin = all.find((g) => !isOwnGstin(g, own)) || "";
    if (!gstin) flags.push("no-gstin");

    /* invoice number */
    let invoiceNo = "";
    const noRes = [
      /(?:tax\s*)?(?:invoice|inv|bill)\s*(?:no|number|num|#)\b\.?\s*[:\-#.|]*\s*([A-Z0-9][A-Z0-9\/\-_.]{1,29})/i,
      /\b(?:invoice|inv|bill)\s*[:#]\s*([A-Z0-9][A-Z0-9\/\-_.]{2,29})/i,
    ];
    outer: for (const re of noRes) {
      for (const l of lines) {
        const m = l.match(re);
        if (m && /\d/.test(m[1]) && !/^(date|dated)$/i.test(m[1])) { invoiceNo = m[1].replace(/[.,]+$/, ""); break outer; }
      }
    }
    let headerDate = null;
    if (!invoiceNo) {
      for (let i = 0; i < lines.length - 1; i++) {
        if (/invoice\s*(?:no|number|#)|bill\s*no|inv\.?\s*no/i.test(lines[i]) && !/[0-9]{3,}/.test(lines[i].replace(/\d{1,2}[.\/-]\d{1,2}[.\/-]\d{2,4}/g, ""))) {
          const toks = lines[i + 1].split(/[\s|]+/).filter(Boolean);
          const ok = (t) => /^[A-Z0-9][A-Z0-9\/\-_.]{0,29}$/i.test(t) && /\d/.test(t) && !looseDate(t);
          const di = toks.findIndex((t) => looseDate(t));
          const cand = di > 0 ? [...toks.slice(0, di)].reverse().find(ok) : toks.find(ok);
          if (cand) { invoiceNo = cand.replace(/[.,]+$/, ""); headerDate = looseDate(lines[i + 1]); break; }
        }
      }
    }
    if (!invoiceNo) flags.push("no-invoice-no");

    /* invoice date */
    let date = null;
    for (const l of lines) {
      const m = l.match(/(?:invoice|inv|bill)\s*date\s*[:\-]?\s*(.+)$/i) || l.match(/\bdated?\b\s*[:\-]?\s*(.+)$/i);
      if (m) { date = looseDate(m[1]); if (date) break; }
    }
    if (!date && headerDate) date = headerDate;
    if (!date) for (const l of lines.slice(0, 40)) { date = looseDate(l); if (date) break; }
    if (!date) flags.push("no-date");

    /* amounts */
    const pick = (re, mode) => {
      const f = amountAfterLabel(lines, re);
      if (!f.length) return 0;
      const vals = f.map((x) => (mode === "last" ? x.last : x.v));
      return mode === "min" ? Math.min(...vals) : Math.max(...vals);
    };
    let cgst = round2(pick(/\bc\.?\s?g\.?\s?s\.?t\.?\b(?:\s*(?:amount|amt|tax|@|payable|output))*/i));
    let sgst = round2(pick(/\b(?:s\.?\s?g\.?\s?s\.?t\.?|utgst)\b(?:\s*(?:amount|amt|tax|@|payable|output))*/i));
    let igst = round2(pick(/\b(?:i\.?\s?g\.?\s?s\.?t\.?)\b(?:\s*(?:amount|amt|tax|@|payable|output))*/i));
    let total = round2(pick(/(?:grand\s*total|total\s*balance|total\s*invoice\s*value|invoice\s*(?:value|total|amount)|total\s*amount\s*(?:after\s*tax|payable)?|net\s*(?:amount\s*)?payable|amount\s*payable|total\s*payable|bill\s*amount|net\s*total|balance\s*due)/i));
    let taxable = round2(pick(/(?:total\s*taxable\s*(?:value|amount)?|taxable\s*(?:value|amount)|sub\s*-?\s*total|total\s*before\s*tax|basic\s*(?:amount|value)|amount\s*before\s*tax)/i));
    const roundOffM = amountAfterLabel(lines, /round(?:ing)?\s*(?:off|-off)?/i);
    let roundOff = roundOffM.length ? roundOffM[0].v : 0;
    if (roundOff && lines.some((l) => /round(?:ing)?\s*(?:off)?\s*[:\-]?\s*\(?-\s*\d/i.test(l) || /round(?:ing)?\s*(?:off)?[^\d]*\(\s*[\d.,]+\s*\)/i.test(l))) roundOff = -roundOff;

    if (!total) { // fall back to the biggest amount on the page
      const moneyOnly = (l) => (l.replace(GSTIN_RE, "").match(/(?<![A-Za-z0-9.])\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?(?!\d)|(?<![A-Za-z0-9.,])\d+\.\d{2}(?!\d)/g) || []).map((x) => parseFloat(x.replace(/,/g, "")));
      const every = lines.flatMap(moneyOnly);
      const cand = every.filter((v) => v < 1e8 && v >= taxable);
      total = cand.length ? round2(Math.max(...cand)) : 0;
      if (total) flags.push("total-guessed");
    }
    {
      const sol = solveTax(lines.flatMap((l) => amountsIn(l.replace(GSTIN_RE, ""))), total);
      const have = taxable && total && Math.abs(total - (taxable + cgst + sgst + igst)) <= 1.5;
      if (sol && !have) { taxable = sol.taxable; total = sol.total; cgst = sol.cgst; sgst = sol.sgst; igst = sol.igst; }
    }
    const taxSum = round2(cgst + sgst + igst);
    if (!taxable && total && taxSum && !roundOff) { taxable = round2(total - taxSum); flags.push("taxable-inferred"); }
    if (taxable > total && total) { flags.push("taxable-above-total"); }
    if (taxable && total) {
      const diff = round2(total - (taxable + taxSum));
      if (Math.abs(diff) > 1.5) {
        // common slip: a per-item line was read as the taxable total; trust total and tax if tax is consistent
        if (taxSum && Math.abs(round2(total - taxSum - (taxable + 0))) > 1.5 && round2(total - taxSum) > 0) { taxable = round2(total - taxSum - (roundOff || 0)); flags.push("taxable-inferred"); }
        else flags.push("totals-mismatch");
      }
    }
    if (!total) flags.push("no-total");

    /* supplier name */
    const supplier = guessSupplier(lines, gstin, own);
    if (!supplier) flags.push("no-supplier");

    return { supplier, gstin, invoiceNo, date, taxable, cgst, sgst, igst, roundOff, total, flags, text: raw };
  }

  const COMPANY_WORDS = /\b(pvt|private|ltd|limited|llp|enterprises?|traders?|trading|corporation|corp|industries|agencies|agency|stores?|electricals?|hardware|steels?|sales|infra|infrastructures?|constructions?|marketing|roadlines|suppliers?|distributors?|products|company|co\.?|& co|and co|solutions|services|builders|ceramics|tiles|paints|plywood|ply|cement|granite|stones|aggregates|blocks|bricks|motors|logistics|transport|retail)\b/i;
  const ADDRESS = /(\d{3,}|\b(?:road|rd\.?|street|st\.|nagar|layout|floor|bangalore|bengaluru|karnataka|chennai|hyderabad|pin|plot|no\.|cross|main|industrial\s*area|opp|near)\b)/i;
const SKIP_LINE = /(tax\s*invoice|^invoice$|^original|duplicate|triplicate|for recipient|gstin|gst\s*no|uin|pan\b|state\s*(?:name|code)|address|phone|mobile|email|e-?mail|website|www\.|irn|ack|e-?way|bill\s*to|ship\s*to|buyer|consignee|^date|^invoice\s*(?:no|date)|^page|^sl\b|^s\.?no|description|hsn|qty|quantity|rate|amount|total)/i;

  function guessSupplier(lines, gstin, own) {
    const clean = (s) => s.split(/\s\|/)[0].replace(/\s+(?:tax\s+)?(?:invoice|bill|date|gstin|gst|ph|phone|mob|mobile|cell|e-?mail)\b.*$/i, "").replace(/^(?:m\/s\.?|messrs\.?)\s*/i, "").replace(/\s{2,}/g, " ").replace(/[|:;,]+$/g, "").trim();
    const ok = (s) => s && s.length >= 3 && s.length <= 70 && !BUYER_NAMES.test(s) && /[A-Za-z]{3}/.test(s);
    // 1) "Sold by / From / Supplier / Seller:" label
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^(?:sold\s*by|supplier|seller|vendor|from|billed\s*from)\s*[:\-]\s*(.*)$/i);
      if (m) { const c = clean(m[1] || lines[i + 1] || ""); if (ok(c)) return c; }
    }
    // 2) line just above the supplier's GSTIN line, if it looks like a name
    if (gstin) {
      const gi = lines.findIndex((l) => l.toUpperCase().includes(gstin));
      for (let k = Math.max(0, gi - 3); k < gi && gi > 0; k++) {
        const c = clean(lines[k]);
        if (ok(c) && !SKIP_LINE.test(c) && !ADDRESS.test(c) && (COMPANY_WORDS.test(c) || c === c.toUpperCase())) return c;
      }
    }
    // 3) first company-looking line near the top
    for (const l of lines.slice(0, 14)) {
      const c = clean(l);
      if (ok(c) && !SKIP_LINE.test(c) && !ADDRESS.test(c) && COMPANY_WORDS.test(c)) return c;
    }
    // 4) first plain line near the top
    for (const l of lines.slice(0, 8)) {
      const c = clean(l);
      if (ok(c) && !SKIP_LINE.test(c) && !ADDRESS.test(c)) return c;
    }
    return "";
  }

  /* ---------- supplier rules & matching ---------- */
  const normName = (s) => String(s || "").toUpperCase().replace(/&/g, " AND ").replace(/\bPRIVATE\b/g, "PVT").replace(/\bLIMITED\b/g, "LTD")
    .replace(/[^A-Z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  const tokens = (s) => new Set(normName(s).split(" ").filter((t) => t && !["PVT", "LTD", "AND", "THE", "M", "S", "MS"].includes(t)).map((t) => (t.length > 3 && t.endsWith("S") ? t.slice(0, -1) : t)));
  function jaccard(a, b) {
    if (!a.size || !b.size) return 0;
    let i = 0; a.forEach((t) => b.has(t) && i++);
    return i / (a.size + b.size - i);
  }

  function supplierRulesFromCsv(text) {
    return Core.parseCsv(text).slice(1).map((r) => ({
      supplier: (r[0] || "").trim(), purchase_ledger: (r[1] || "").trim(), supplier_ledger: (r[2] || "").trim(), tds_rate: (r[3] || "").trim(), tds_ledger: r[4] || "",
    })).filter((r) => r.supplier);
  }
  const supplierRulesToCsv = (rules) => Core.toCsv([["supplier", "purchase_ledger", "supplier_ledger", "tds_rate", "tds_ledger"]].concat(
    rules.map((r) => [r.supplier, r.purchase_ledger || "", r.supplier_ledger || "", r.tds_rate || "", r.tds_ledger || ""])));

  function matchSupplier(rules, name, gstin, tallyLedgers) {
    const res = { rule: null, ledger: "", how: "" };
    const key = normName(name);
    if (!key) return res;
    const byG = gstin && rules.find((r) => r.supplier.includes("|") && normName(r.supplier.split("|")[0]) === key && r.supplier.split("|")[1].trim().toUpperCase() === gstin);
    const exact = byG || rules.find((r) => !r.supplier.includes("|") && normName(r.supplier) === key);
    let rule = exact;
    if (!rule) {
      const t = tokens(name);
      let best = null, bs = 0;
      rules.forEach((r) => { if (r.supplier.includes("|")) return; const s = jaccard(t, tokens(r.supplier)); if (s > bs) { bs = s; best = r; } });
      if (best && bs >= 0.75) rule = best;
    }
    if (rule) { res.rule = rule; res.ledger = rule.supplier_ledger || name; res.how = "rule"; return res; }
    const names = tallyLedgers || [];
    const ex = names.find((n) => normName(n) === key);
    if (ex) { res.ledger = ex; res.how = "ledger"; return res; }
    const t = tokens(name);
    let best = null, bs = 0, second = 0;
    names.forEach((n) => { const s = jaccard(t, tokens(n)); if (s > bs) { second = bs; bs = s; best = n; } else if (s > second) second = s; });
    if (best && bs >= 0.7 && bs - second >= 0.1) { res.ledger = best; res.how = "similar"; }
    return res;
  }

  /* ---------- purchase journal ---------- */
  function purchaseRef(inv) {
    return (String(inv.supplier || "").replace(/\s+/g, "").slice(0, 10) + "-" + inv.invoiceNo).replace(/-$/, "");
  }

  function purchaseVoucher(inv, o) {
    const cfg = Object.assign({ cgstLedger: "CGST", sgstLedger: "SGST", roundOffLedger: "Round Off", localLedger: "Local Purchase", interLedger: "Interstate Purchase" }, o || {});
    const gstin = (inv.gstin || "").toUpperCase();
    const purchaseLedger = inv.purchaseLedger || (gstin.startsWith(cfg.stateCode || "29") ? cfg.localLedger : cfg.interLedger);
    const value = round2(inv.total);
    const tdsRate = parseFloat(inv.tdsRate) || 0;
    const tds = tdsRate ? Math.round((inv.taxable * tdsRate) / 100) : 0;
    const base = round2(inv.taxable + inv.igst + inv.cgst + inv.sgst);
    const diff = round2(value - base);
    const lines = [{ ledger: purchaseLedger, drCr: "dr", amount: round2(inv.taxable + inv.igst) }];
    if (inv.cgst) lines.push({ ledger: cfg.cgstLedger, drCr: "dr", amount: round2(inv.cgst) });
    if (inv.sgst) lines.push({ ledger: cfg.sgstLedger, drCr: "dr", amount: round2(inv.sgst) });
    if (Math.abs(diff) >= 0.005) lines.push({ ledger: cfg.roundOffLedger, drCr: diff > 0 ? "dr" : "cr", amount: Math.abs(diff) });
    lines.push({ ledger: inv.supplierLedger, drCr: "cr", amount: round2(value - tds) });
    if (tds) lines.push({ ledger: inv.tdsLedger || "TDS on Contractors - Others", drCr: "cr", amount: tds });
    const ref = purchaseRef(inv);
    return {
      type: "Journal", date: inv.date, reference: ref,
      narration: `Purchase invoice: ${inv.supplier} - ${inv.invoiceNo}${tds ? `; TDS @${tdsRate}% ${tds}` : ""} | Ref: ${inv.invoiceNo}`.slice(0, 240),
      lines,
    };
  }
  function voucherBalanced(v) {
    const dr = v.lines.filter((l) => l.drCr === "dr").reduce((s, l) => s + l.amount, 0);
    const cr = v.lines.filter((l) => l.drCr === "cr").reduce((s, l) => s + l.amount, 0);
    return Math.abs(dr - cr) < 0.005;
  }

  /* duplicates among Tally vouchers: same reference, or invoice number in narration with the same value */
  function dedupePurchases(invs, tallyVouchers) {
    const live = (tallyVouchers || []).filter((v) => !v.cancelled && !v.optional);
    invs.forEach((inv) => {
      inv.status = "new"; inv.matchNote = "";
      const ref = purchaseRef(inv).toLowerCase();
      const no = String(inv.invoiceNo || "").toLowerCase();
      const hasAmt = (v, amt) => v.entries.some((e) => Math.abs(Math.abs(e.amount) - amt) < 0.015);
      let hit = live.find((v) => v.reference && v.reference.toLowerCase() === ref);
      if (!hit && no.length >= 3) hit = live.find((v) => (v.reference.toLowerCase().endsWith("-" + no) || v.narration.toLowerCase().includes(no)) && hasAmt(v, inv.total));
      if (hit) { inv.status = "dup-tally"; inv.matchNote = `Tally ${hit.type} #${hit.number} on ${hit.date}`; return; }
      if (inv.supplierLedger) {
        const maybe = live.find((v) => v.entries.some((e) => e.ledger === inv.supplierLedger && Math.abs(Math.abs(e.amount) - inv.total) < 0.015));
        if (maybe) { inv.status = "maybe"; inv.matchNote = `Same supplier and amount in Tally ${maybe.type} #${maybe.number} on ${maybe.date}`; }
      }
    });
    return invs;
  }

  /* ---------- PDF statement: text lines -> transactions ---------- */
  const MONEY = /^-?\(?(?:\d{1,3}(?:,\d{2,3})+|\d+)(?:\.\d{1,2})\)?(?:\s?(?:cr|dr)\.?)?$/i; // 1,23,456.78 or plain 123456.78
  const isMoney = (s) => MONEY.test(String(s).trim());
  const money = (s) => {
    const t = String(s).trim();
    const v = parseFloat(t.replace(/[(),]|\s?(cr|dr)\.?$/gi, "")) || 0;
    return /dr\.?$/i.test(t) ? -Math.abs(v) : v;
  };


  /* Bank PDFs whose rows are several lines tall (ICICI "Transactions List": serial, transaction ID, dates, a narration that
     wraps over 2-3 lines, Cr/Dr, amount, balance). The transaction ID anchors a row; every other text piece belongs to the
     nearest anchor on its page, and the column it sits in says what it is. Returns null when the page is not that layout. */
  function statementFromRecords(lines) {
    const all = lines.filter((l) => l.items && l.items.length);
    const head = all.slice(0, 14).map((l) => l.items.map((i) => i.str).join(" ")).join(" ");
    if (!(/cr\s*\/\s*dr/i.test(head) && /value\s*date/i.test(head) && /balance/i.test(head) && /transactio/i.test(head))) return null;
    const find = (re) => { for (const l of all.slice(0, 14)) for (const i of l.items) if (re.test(i.str)) return i; return null; };
    const hVal = find(/^value\s*date/i), hChq = find(/^cheque/i), hAmt = find(/^amount\(/i), hBal = find(/^balance\(/i);
    const idLimit = hVal ? hVal.x - 5 : 100;
    const chqLo = hChq ? hChq.x - 15 : 320, chqHi = hChq ? hChq.x + 78 : 415;
    const cut = hAmt && hBal ? ((hAmt.x + hAmt.w / 2) + (hBal.x + hBal.w / 2)) / 2 : null; // centre x: left of it = amount, right = balance
    const ID = /^[A-Z]{1,3}\d{5,}$/, DATE = /^\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}/;
    const pages = [...new Set(all.map((l) => l.page || 1))];
    const rows = []; let prev = null;
    for (const pg of pages) {
      const pl = all.filter((l) => (l.page || 1) === pg);
      const items = []; pl.forEach((l) => l.items.forEach((i) => items.push({ x: i.x, w: i.w, y: l.y, s: String(i.str).trim() })));
      const anchors = items.filter((i) => i.x < idLimit && ID.test(i.s)).sort((a, b) => b.y - a.y);
      if (!anchors.length) continue;
      const recs = anchors.map((a) => ({ a, its: [] }));
      for (const it of items) {
        if (!it.s || it.y > anchors[0].y + 60) continue;   // headers above the first row
        let best = 0, bd = Infinity;
        recs.forEach((r, k) => { const d = Math.abs(r.a.y - it.y); if (d < bd) { bd = d; best = k; } });
        if (bd < 40) recs[best].its.push(it);
      }
      for (const r of recs) {
        const its = r.its.slice().sort((p, q) => q.y - p.y || p.x - q.x);
        const dates = its.filter((i) => DATE.test(i.s)).sort((p, q) => p.x - q.x);
        const cd = its.find((i) => /^(cr|dr)$/i.test(i.s));
        const mon = its.filter((i) => isMoney(i.s) && i.x > chqHi);
        let amtI = null, balI = null;
        if (cut !== null) { amtI = mon.find((i) => i.x + i.w / 2 < cut) || null; balI = mon.find((i) => i.x + i.w / 2 >= cut) || null; }
        else if (mon.length >= 2) { balI = mon[mon.length - 1]; amtI = mon[mon.length - 2]; } else amtI = mon[0] || null;
        if (!dates.length || !cd || !amtI) continue;
        const date = Core.parseDate(dates[0].s.split(/\s+/)[0]); if (!date) continue;
        const used = new Set([r.a, dates[0], dates[1], cd, amtI, balI]);
        const ref = its.filter((i) => !used.has(i) && i.x >= chqLo && i.x < chqHi && /\d/.test(i.s) && !DATE.test(i.s)).map((i) => i.s);
        const nar = its.filter((i) => !used.has(i) && !(i.x < idLimit && /^\d{1,5}$/.test(i.s)) && !(i.x >= chqLo && i.x < chqHi && (/^-+$/.test(i.s) || ref.includes(i.s))) && !DATE.test(i.s) && !(i.x > chqHi + 200 && isMoney(i.s)));
        let narr = "", last = ""; // lines are cut at a fixed width: a full-width line ending in a long unbroken token continues mid-word, otherwise at a space
        const byY = [...new Set(nar.map((i) => i.y))].sort((p, q) => q - p);
        for (const y of byY) {
          const t = nar.filter((i) => i.y === y).sort((p, q) => p.x - q.x).map((i) => i.s).join(" ");
          const tok = last.split(" ").pop();
          narr += (narr ? (last.length >= 38 && tok.length >= 14 ? "" : " ") : "") + t; last = t;
        }
        narr = narr.replace(/\s+/g, " ").trim();
        const amt = Math.abs(money(amtI.s)), bal = balI ? money(balI.s) : null, dir = /^cr$/i.test(cd.s) ? "cr" : "dr";
        const balOk = bal === null || prev === null ? null : Math.abs(round2(prev + (dir === "cr" ? amt : -amt)) - bal) < 0.015;
        rows.push({ date, narr: narr || "Bank entry", ref: ref[0] && !/^-$/.test(ref[0]) ? ref[0] : "", dr: dir === "dr" ? amt : 0, cr: dir === "cr" ? amt : 0, bal, balOk, ambiguous: false });
        if (bal !== null) prev = bal;
      }
    }
    return rows.length ? rows : null;
  }

  /* lines: [{ items: [{x, w, str}] }, ...] in reading order across pages */
  function statementFromLines(lines) {
    const tall = statementFromRecords(lines);
    const rows = tall || [];
    if (tall) lines = [];
    let header = null, opening = null, prev = null;
    const DM = /^\d{1,2}[ -][A-Za-z]{3,9}$/, YR = /^(19|20)\d{2}$/; // some banks print "28 Sep" and put the year on the next line
    for (let li = 0; li < lines.length; li++) {
      const ln = lines[li];
      let items = ln.items.filter((i) => String(i.str).trim() !== "");
      if (!items.length) continue;
      if (items.length > 2 && /^\d{1,5}$/.test(items[0].str.trim()) && Core.parseDate(items[1].str.trim()) && /\d[-/.]\d|[A-Za-z]{3}/.test(items[1].str)) items = items.slice(1); // leading serial number column (Sl.No. / SRL NO / S No.)
      const text = items.map((i) => i.str.trim()).join(" ");
      if (/\bdate\b/i.test(text) && /(debit|withdraw|\bdr\b)/i.test(text) && /(credit|deposit|\bcr\b)/i.test(text)) { // header row (also repeats on each page)
        header = {};
        items.forEach((i) => { const s = i.str.toLowerCase(); const c = i.x + i.w / 2; if (/debit|withdraw/.test(s)) header.dr = c; else if (/credit|deposit/.test(s)) header.cr = c; else if (/balance/.test(s)) header.bal = c; });
        continue;
      }
      if (/opening\s*balance|balance\s*b\/?f|brought\s*forward/i.test(text) && items.some((i) => isMoney(i.str))) { opening = money(items.filter((i) => isMoney(i.str)).pop().str); prev = opening; continue; }
      if (/^(page\s*\d+|statement of|closing\s*balance|total\b|grand total|this is a computer|end of statement|\*+)/i.test(text)) continue;

      let d0 = items[0].str.trim();
      if (!Core.parseDate(d0) && DM.test(d0) && items.some((i) => isMoney(i.str))) { // year printed on a following line
        for (let k = li + 1; k <= li + 2 && k < lines.length; k++) { const y = lines[k].items.filter((i) => String(i.str).trim() !== "").slice(0, 2).find((i) => YR.test(i.str.trim())); if (y) { d0 += " " + y.str.trim(); break; } }
      }
      const date = Core.parseDate(d0) || (items.length > 1 && /^\d{1,2}$/.test(items[0].str.trim()) && /^[A-Za-z]{3}/.test(items[1].str.trim()) ? Core.parseDate(items[0].str.trim() + " " + items[1].str.trim()) : null); // day and month split into two text items; never glue two dates together
      if (!date) { // continuation of the previous narration
        items = items.filter((i, k) => !(k < 2 && YR.test(i.str.trim()))); if (!items.length) continue; // year printed on its own under a day-month date
        const ctext = items.map((i) => i.str.trim()).join(" ");
        if (rows.length && !items.some((i) => isMoney(i.str)) && !/^(sl|s\.?no|particulars|narration)\b/i.test(text)) rows[rows.length - 1].narr = (rows[rows.length - 1].narr + " " + ctext).replace(/\s+/g, " ").trim();
        continue;
      }
      let idx = 1;
      if (items[idx] && (Core.parseDate(items[idx].str.trim()) || DM.test(items[idx].str.trim())) && !isMoney(items[idx].str)) idx++; // value date
      const mi = items.map((it, k) => (isMoney(it.str) && k >= idx ? k : -1)).filter((k) => k >= 0);
      if (!mi.length) { rows.push({ date, narr: items.slice(idx).map((i) => i.str.trim()).join(" "), ref: "", dr: 0, cr: 0, bal: null, partial: true }); continue; }
      const firstMoney = mi[0];
      let mid = items.slice(idx, firstMoney).map((i) => i.str.trim());
      if (mid.length >= 2) { // a Chq./Ref column that only repeats the UTR already in the narration
        const last = mid[mid.length - 1], rest = mid.slice(0, -1).join(" ").toLowerCase();
        if (/^[A-Z0-9\/\-]{6,}$/i.test(last) && /\d/.test(last) && rest.includes(last.toLowerCase())) mid = mid.slice(0, -1);
      }
      const narr = mid.join(" ").replace(/\s+/g, " ").trim();
      const mons = mi.map((k) => items[k]);
      let amt = 0, bal = null, dir = "";
      if (mons.length >= 2) {
        bal = money(mons[mons.length - 1].str);
        amt = Math.abs(money(mons[mons.length - 2].str));
        if (mons.length >= 3) { // both debit and credit columns printed (one is zero)
          const ra = money(mons[mons.length - 3].str), rb = money(mons[mons.length - 2].str), a = Math.abs(ra), b = amt;
          if (ra < 0 && !rb) { amt = a; dir = "cr"; }          // a negative withdrawal is a refund / ATM reversal
          else if (rb < 0 && !ra) { amt = b; dir = "dr"; }     // a negative deposit is a returned credit
          else if (a && !b) { amt = a; dir = "dr"; } else if (b && !a) dir = "cr";
        }
        if (!dir && prev !== null) {
          const delta = round2(bal - prev);
          if (Math.abs(delta + amt) < 0.015) dir = "dr"; else if (Math.abs(delta - amt) < 0.015) dir = "cr";
        }
      } else { amt = Math.abs(money(mons[0].str)); }
      if (!dir && header) { // nearest printed column
        const c = mons[mons.length >= 2 ? mons.length - 2 : 0]; const cx = c.x + c.w / 2;
        if (header.dr !== undefined && header.cr !== undefined) dir = Math.abs(cx - header.dr) <= Math.abs(cx - header.cr) ? "dr" : "cr";
      }
      let ambiguous = false;
      if (!dir) { dir = /\bCR\b|CREDIT|DEPOSIT|RECEIVED|\bBY\b/i.test(narr) && !/\bDR\b|DEBIT/i.test(narr) ? "cr" : "dr"; ambiguous = true; }
      const balOk = bal === null || prev === null ? null : Math.abs(round2(prev + (dir === "cr" ? amt : -amt)) - bal) < 0.015;
      let colDir = ""; if (header && header.dr !== undefined && header.cr !== undefined) { const c = mons[mons.length >= 2 ? mons.length - 2 : 0]; const cx = c.x + c.w / 2; colDir = Math.abs(cx - header.dr) <= Math.abs(cx - header.cr) ? "dr" : "cr"; }
      rows.push({ date, narr, ref: "", dr: dir === "dr" ? amt : 0, cr: dir === "cr" ? amt : 0, bal, balOk, ambiguous, _amt: amt, _col: colDir });
      if (bal !== null) prev = bal;
    }
    /* Some banks list the newest line first (SBI online, Canara). The running balance then reads the other way round:
       a line's effect is its own balance minus the balance of the line printed after it. */
    if (!tall && rows.length > 3) {
      let down = 0, up = 0; for (let i = 1; i < rows.length; i++) { if (rows[i].date < rows[i - 1].date) down++; else if (rows[i].date > rows[i - 1].date) up++; }
      if (down > up * 1.5 && rows.filter((r) => r.bal !== null).length > rows.length * 0.8) {
        for (let i = 0; i < rows.length; i++) {
          const r = rows[i], nx = rows[i + 1], a = r._amt;
          if (nx && r.bal !== null && nx.bal !== null) {
            const d = round2(r.bal - nx.bal);
            if (Math.abs(d - a) < 0.015) { r.cr = a; r.dr = 0; r.balOk = true; r.ambiguous = false; }
            else if (Math.abs(d + a) < 0.015) { r.dr = a; r.cr = 0; r.balOk = true; r.ambiguous = false; }
            else { r.balOk = false; if (r._col) { r.dr = r._col === "dr" ? a : 0; r.cr = r._col === "cr" ? a : 0; } }
          } else { r.balOk = null; if (r._col) { r.dr = r._col === "dr" ? a : 0; r.cr = r._col === "cr" ? a : 0; r.ambiguous = false; } }
        }
      }
    }
    rows.forEach((r) => { delete r._amt; delete r._col; });
    const seen = {};
    return rows.filter((r) => !r.partial && (r.dr || r.cr)).map((r, i) => {
      const note = r.balOk === false ? "balance check failed" : r.ambiguous ? "check Dr/Cr direction" : "";
      const k = Core.ensureRef(r, seen);
      return Object.assign(r, { ref: k.ref, synthetic: k.synthetic, note, line: i + 1 });
    });
  }

  return { OWN_GSTIN_DEFAULT, findGstins, amountsIn, looseDate, extractInvoice, guessSupplier, normName, supplierRulesFromCsv, supplierRulesToCsv, matchSupplier,
    purchaseRef, purchaseVoucher, voucherBalanced, dedupePurchases, statementFromLines, isMoney, solveTax, isOwnGstin, gstinCheck, repairGstin, LEDGER_STATEMENT };
});
