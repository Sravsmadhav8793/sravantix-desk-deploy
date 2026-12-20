/* GST Guard rules: usual due dates, how a month looks against the three returns (Rule 88C and 88D style checks), and GST notice dates.
   These are checks to look at before the portal does. They are not advice and nothing here files a return or talks to the portal. */
(function (root, factory) { if (typeof module === "object" && module.exports) module.exports = factory(); else root.Gg = factory(); })(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const DEFAULTS = { tol: 1, c88Limit: 100000, c88Pct: 10, d88Limit: 25000, d88Pct: 20, booksLimit: 100000, booksPct: 10 };
  const sets = (s) => Object.assign({}, DEFAULTS, s || {});
  const dayDiff = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);
  const nextMonthDay = (period, day) => { const y = Number(period.slice(0, 4)), m = Number(period.slice(5, 7)); const d = new Date(Date.UTC(y, m, day)); return d.toISOString().slice(0, 10); };
  /* usual dates for a monthly filer. Quarterly filers and extensions differ, so these are shown as "about" */
  const due = (kind, period) => (kind === "1" ? nextMonthDay(period, 11) : kind === "3B" ? nextMonthDay(period, 20) : nextMonthDay(period, 14));
  function filingStatus(kind, period, today, filed) {
    const d = due(kind, period); if (filed) return { state: "filed", due: d };
    const n = dayDiff(today, d); if (n < 0) return { state: "late", due: d, days: -n }; if (n <= 7) return { state: "soon", due: d, days: n }; return { state: "later", due: d, days: n };
  }
  /* one comparison: state is none (a figure is missing), match, small or big */
  function cmp(a, b, bigAt, tol) {
    if (a == null || b == null) return { state: "none", a, b, diff: 0 };
    const diff = r2(a - b); if (Math.abs(diff) <= tol) return { state: "match", a, b, diff };
    return { state: bigAt(diff) ? "big" : "small", a, b, diff };
  }
  function checkMonth(row, cfg) {
    cfg = sets(cfg); if (!row) return { c88: { state: "none" }, d88: { state: "none" }, books: { state: "none" }, overall: "none" };
    const g1 = row.g1 && row.g1.tax, g3 = row.g3b && row.g3b.tax, itc3 = row.g3b && row.g3b.itc, itc2 = row.g2b && row.g2b.itc, bk = row.books && row.books.tax;
    /* 88C: GSTR-1 shows more tax than GSTR-3B paid, by more than the rupee limit and the percentage */
    const c88 = cmp(g1 == null ? null : g1, g3 == null ? null : g3, (d) => d > cfg.c88Limit && d > (cfg.c88Pct / 100) * Math.abs(g1 || 0), cfg.tol);
    /* 88D: credit claimed in GSTR-3B is more than GSTR-2B shows */
    const d88 = cmp(itc3 == null ? null : itc3, itc2 == null ? null : itc2, (d) => d > cfg.d88Limit && d > (cfg.d88Pct / 100) * Math.abs(itc2 || 0), cfg.tol);
    const books = cmp(bk == null ? null : bk, g3 == null ? null : g3, (d) => Math.abs(d) > cfg.booksLimit && Math.abs(d) > (cfg.booksPct / 100) * Math.abs(g3 || 0), cfg.tol);
    const all = [c88, d88, books].filter((x) => x.state !== "none"), rank = { match: 0, small: 1, big: 2 };
    const worst = all.reduce((w, x) => (rank[x.state] > rank[w] ? x.state : w), "match");
    return { c88, d88, books, overall: all.length ? worst : "none", limits: cfg };
  }
  /* ---- notices ---- */
  const NOTICE_DAYS = { "DRC-01": 30, "DRC-01A": 7, "DRC-01B": 7, "DRC-01C": 7, "ASMT-10": 30, "REG-03": 7, "CMP-05": 15, "GST-DRC-07": 30, "Other": 30 };
  const NOTICE_TYPES = Object.keys(NOTICE_DAYS);
  const defaultDue = (type, received) => { const d = new Date(Date.parse(received + "T00:00:00Z") + (NOTICE_DAYS[type] || 30) * 86400000); return d.toISOString().slice(0, 10); };
  const OPEN = new Set(["open", "ready"]);
  function noticeState(n, today) {
    if (!OPEN.has(n.status)) return { open: false, days: null, tone: "", text: "" };
    if (!n.due) return { open: true, days: null, tone: "", text: "No due date" };
    const d = dayDiff(today, n.due); return { open: true, days: d, tone: d < 0 ? "pay" : d <= 3 ? "pay" : d <= 7 ? "warn" : "", text: d < 0 ? `Overdue by ${-d} ${-d === 1 ? "day" : "days"}` : d === 0 ? "Due today" : `Due in ${d} ${d === 1 ? "day" : "days"}` };
  }
  const bell = (notices, today) => (notices || []).filter((n) => { const s = noticeState(n, today); return s.open && s.days != null && s.days <= 7; }).length;
  return { DEFAULTS, sets, due, filingStatus, cmp, checkMonth, NOTICE_DAYS, NOTICE_TYPES, defaultDue, noticeState, bell, dayDiff, r2 };
});
