/* Compliance calendar: the usual due dates for GST returns, TDS deposit and return, and advance tax, worked out from today's date.
   These are the standard dates. The government can extend them and some depend on your state or turnover, so the screen says to check the portal.
   Pure functions. Nothing is filed and nothing is read from any portal. */
(function (root, factory) { if (typeof module === "object" && module.exports) module.exports = factory(); else root.Cal = factory(); })(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const pad = (n) => String(n).padStart(2, "0");
  const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
  const dayNum = (s) => Math.floor(Date.parse(s + "T00:00:00Z") / 86400000);
  const MON = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const addM = (y, m, k) => { const t = y * 12 + (m - 1) + k; return [Math.floor(t / 12), (t % 12) + 1]; };

  /* all dated items from three months back to six months ahead; upcoming() trims the list */
  function build(todayIso, o) {
    const opt = Object.assign({ gst: true, gstFreq: "monthly", tds: true, advanceTax: true }, o || {});
    const [ty, tm] = todayIso.split("-").map(Number), out = [];
    for (let k = -3; k <= 6; k++) {
      const [y, m] = addM(ty, tm, k), prevM = addM(y, m, -1), pm = MON[prevM[1] - 1], py = prevM[0];
      if (opt.gst) {
        if (opt.gstFreq === "quarterly") {
          if ([1, 4, 7, 10].includes(m)) {   // quarterly filers (QRMP): GSTR-1 on the 13th after the quarter, GSTR-3B on the 22nd or 24th
            const q = { 1: "October to December", 4: "January to March", 7: "April to June", 10: "July to September" }[m];
            out.push({ date: iso(y, m, 13), kind: "gst", title: "GSTR-1 (quarterly)", detail: q });
            out.push({ date: iso(y, m, 22), kind: "gst", title: "GSTR-3B (quarterly)", detail: q + ". The 22nd or 24th depending on your state" });
          }
        } else {
          out.push({ date: iso(y, m, 11), kind: "gst", title: "GSTR-1", detail: `Sales for ${pm} ${py}` });
          out.push({ date: iso(y, m, 20), kind: "gst", title: "GSTR-3B", detail: `Summary return and tax payment for ${pm} ${py}` });
        }
        if (m === 12) out.push({ date: iso(y, 12, 31), kind: "gst", title: "GSTR-9 annual return", detail: `For the year that ended in March ${y}. Check whether it applies to your turnover` });
      }
      if (opt.tds) {
        // TDS deducted in March can be deposited up to 30 April; other months by the 7th of the next month
        out.push(m === 4 ? { date: iso(y, 4, 30), kind: "tds", title: "TDS deposit", detail: "TDS deducted in March" } : { date: iso(y, m, 7), kind: "tds", title: "TDS deposit", detail: `TDS deducted in ${pm}` });
        if (m === 7) out.push({ date: iso(y, 7, 31), kind: "tds", title: "TDS return, quarter April to June", detail: "Forms 24Q, 26Q" });
        if (m === 10) out.push({ date: iso(y, 10, 31), kind: "tds", title: "TDS return, quarter July to September", detail: "Forms 24Q, 26Q" });
        if (m === 1) out.push({ date: iso(y, 1, 31), kind: "tds", title: "TDS return, quarter October to December", detail: "Forms 24Q, 26Q" });
        if (m === 5) out.push({ date: iso(y, 5, 31), kind: "tds", title: "TDS return, quarter January to March", detail: "Forms 24Q, 26Q" });
      }
      if (opt.advanceTax) {
        const at = { 6: ["15% of the year's tax", "first"], 9: ["45% of the year's tax", "second"], 12: ["75% of the year's tax", "third"], 3: ["100% of the year's tax", "fourth"] }[m];
        if (at) out.push({ date: iso(y, m, 15), kind: "tax", title: `Advance tax, ${at[1]} instalment`, detail: "Cumulative " + at[0] });
      }
    }
    return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.title < b.title ? -1 : 1));
  }
  function upcoming(todayIso, o, horizon) {
    const h = horizon || 45, t = dayNum(todayIso);
    return build(todayIso, o).map((x) => Object.assign({ days: dayNum(x.date) - t }, x)).filter((x) => x.days >= 0 && x.days <= h);
  }
  /* just passed: shown so a missed date is not silently dropped (last 10 days) */
  function recent(todayIso, o) { const t = dayNum(todayIso); return build(todayIso, o).map((x) => Object.assign({ days: dayNum(x.date) - t }, x)).filter((x) => x.days < 0 && x.days >= -10); }
  return { build, upcoming, recent };
});
