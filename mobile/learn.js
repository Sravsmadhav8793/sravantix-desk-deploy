/* "Remember this": suggests the keyword to save as a bank rule when the user changes the proposed ledger. Pure function. */
(function (root, factory) { if (typeof module === "object" && module.exports) module.exports = factory(); else root.Learn = factory(); })(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const GENERIC = new Set(["NEFT", "IMPS", "RTGS", "UPI", "DR", "CR", "MONEY", "TRANSFER", "PAYMENT", "PAID", "TO", "FROM", "BY", "THE", "BANK", "OF", "INDIA", "LTD", "LIMITED", "PVT", "PRIVATE", "HDFC", "ICICI", "SBI", "AXIS", "KOTAK", "AU", "YES", "IDFC", "PNB", "CANARA", "BOB", "UNION", "INDUSIND", "FEDERAL", "ATM", "CASH", "CHQ", "CHEQUE", "CLG", "CLEARING", "INB", "MB", "IB", "NET", "BANKING", "INTERNET", "MOBILE", "REF", "NO", "FUND", "FUNDS", "TXN", "TRANSACTION", "SMALL", "FINANCE", "A", "C", "AC", "ACCOUNT", "SAVINGS", "CURRENT", "UTR", "RRN", "P2A", "P2M", "P2P", "COLLECT", "REQUEST", "DEBIT", "CREDIT", "CARD", "POS", "ECOM"]);
  /* the narration of a bank line holds ids and the name of the other party, split by - / | : , ; the name is usually the longest piece made of letters */
  function suggestKeyword(narr) {
    const parts = String(narr || "").toUpperCase().split(/[-\/|:,;@]+/).map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
    let best = "";
    parts.forEach((p) => {
      if ((p.match(/\d/g) || []).length > 2) return;            // transaction ids and account numbers
      const words = p.replace(/[^A-Z ]/g, " ").split(" ").filter((w) => w.length > 1 && !GENERIC.has(w));
      if (!words.length) return;
      const cand = words.join(" ");
      if (cand.length > best.length && cand.length >= 4) best = cand;
    });
    return best.slice(0, 30).trim();
  }
  return { suggestKeyword };
});
