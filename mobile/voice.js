/* Voice entry: turn one spoken sentence into a draft (type, amount, party, date). Pure function; the caller only pre-fills the form. */
(function (root, factory) { if (typeof module === "object" && module.exports) module.exports = factory(); else root.Voice = factory(); })(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const UNITS = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
  const MULT = { hundred: 100, thousand: 1000, lakh: 100000, lakhs: 100000, lac: 100000, lacs: 100000, crore: 10000000, crores: 10000000, k: 1000 };
  /* "5,000" "5000" "50 thousand" "2.5 lakh" "five thousand" "twenty five thousand" -> number, with the words it used */
  function findAmount(text) {
    const toks = text.toLowerCase().replace(/(\d),(?=\d)/g, "$1").replace(/(\d)(k)\b/g, "$1 $2").replace(/[₹,]/g, " ").replace(/\brs\.?\b|\brupees?\b|\binr\b/g, " ").split(/\s+/).filter(Boolean);
    let best = null;
    for (let i = 0; i < toks.length; i++) {
      let total = 0, cur = 0, j = i, used = 0, seen = false;
      for (; j < toks.length; j++) {
        const w = toks[j];
        if (/^\d+(\.\d+)?$/.test(w)) { if (seen && cur) break; cur = parseFloat(w); seen = true; used++; }
        else if (w in UNITS) { cur += UNITS[w]; seen = true; used++; }
        else if (w === "and" && seen && j + 1 < toks.length && (toks[j + 1] in UNITS || toks[j + 1] in MULT)) { used++; }
        else if (w in MULT && seen) { const m = MULT[w]; if (m === 100) cur = (cur || 1) * 100; else { total += (cur || 1) * m; cur = 0; } used++; }
        else break;
      }
      if (seen) { const val = total + cur; if (val > 0 && (!best || used > best.used || (used === best.used && val > best.val))) best = { val, start: i, end: j, used }; i = j - 1; }
    }
    return best ? { amount: Math.round(best.val * 100) / 100, start: best.start, end: best.end, toks } : null;
  }
  const dshift = (iso, n) => new Date(Date.parse(iso + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
  const OUT = /\b(paid|pay|payment|gave|give|sent|send|transferred|transfer|spent|bought|purchased|debit|debited)\b/, IN = /\b(received|receive|got|collected|credited|credit|receipt|came from|deposit|deposited)\b/;
  const FILLER = new Set(["paid", "pay", "payment", "gave", "give", "sent", "send", "transferred", "transfer", "received", "receive", "got", "collected", "to", "from", "by", "the", "a", "an", "of", "for", "today", "yesterday", "rupees", "rupee", "rs", "inr", "please", "and", "on", "in", "account", "towards", "against", "via", "through", "cash", "bank", "upi", "neft", "imps", "cheque", "check", "spent", "bought", "purchased"]);
  function parse(text, todayIso) {
    const raw = String(text || "").trim(); if (!raw) return null;
    const low = raw.toLowerCase(), a = findAmount(raw); if (!a) return { error: "I could not hear an amount. Try: paid 5000 to Ramesh." };
    let type = IN.test(low) ? "Receipt" : OUT.test(low) ? "Payment" : "";
    if (!type) return { error: "Say whether you paid or received, for example: paid 5000 to Ramesh.", amount: a.amount };
    let date = todayIso; if (/\byesterday\b/.test(low)) date = dshift(todayIso, -1); else if (/\bday before yesterday\b/.test(low)) date = dshift(todayIso, -2);
    const mode = /\bcash\b/.test(low) ? "cash" : /\b(upi|neft|imps|rtgs|cheque|check|bank|transfer)\b/.test(low) ? "bank" : "";
    // the party: words after "to"/"from" when present, otherwise every word that is not the amount or filler
    const toks = a.toks.filter((_, i) => i < a.start || i >= a.end).join(" ").replace(/[^a-z0-9&\s.-]/g, " ").split(/\s+/).filter(Boolean);
    let party = "", m = low.replace(/(\d),(?=\d)/g, "$1").match(/\b(?:to|from|by)\s+(.+?)(?:\s+(?:for|towards|on|via|through|by cash|in cash|using|yesterday|today)\b|$)/);
    if (m) party = m[1].split(/\s+/).filter((w) => !FILLER.has(w) && !(w in UNITS) && !(w in MULT) && !/^\d/.test(w)).join(" ");
    if (!party) party = toks.filter((w) => !FILLER.has(w) && !(w in UNITS) && !(w in MULT)).join(" ");
    party = party.replace(/\s+/g, " ").trim();
    const narr = /\b(?:for|towards)\s+(.+)$/.exec(low); 
    return { type, amount: a.amount, party, date, mode, narration: narr ? narr[1].replace(/\s+/g, " ").trim().slice(0, 120) : "", heard: raw };
  }
  return { parse, findAmount };
});
