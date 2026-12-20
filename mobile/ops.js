/* Staff attendance and pay, leads and quotations, field shifts: small pure helpers, tested in Node. */
(function (root, factory) { if (typeof module === "object" && module.exports) module.exports = factory(); else root.Ops = factory(); })(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const pad = (n) => String(n).padStart(2, "0");
  const dim = (ym) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate();
  const dow = (iso) => new Date(iso + "T00:00:00Z").getUTCDay();
  function days(from, to) { const out = []; let t = Date.parse(from + "T00:00:00Z"); const e = Date.parse(to + "T00:00:00Z"); for (let i = 0; t <= e && i < 400; i++, t += 86400000) out.push(new Date(t).toISOString().slice(0, 10)); return out; }

  /* what one person earned between two dates.
     att: { "YYYY-MM-DD": { staffId: { st: P|A|H|L|W, ot: hours } } }  settings: { weekOff: 0-6 or -1, otMult, hours }
     Days with no mark count as a week off or a holiday when they are one, and as "unmarked" (not paid) otherwise. */
  function pay(staff, att, from, to, o) {
    o = o || {}; const set = Object.assign({ weekOff: 0, otMult: 1.5, hours: 8 }, o.settings || {}), hol = new Set((o.holidays || []).map((h) => h.date)), monthly = staff.pay === "monthly", rate = Number(staff.rate) || 0;
    const c = { P: 0, A: 0, H: 0, L: 0, W: 0, HOL: 0, unmarked: 0 }; let gross = 0, otHours = 0, otPay = 0; const unmarkedDays = [];
    days(from, to).forEach((d) => {
      const rec = (att[d] || {})[staff.id], perDay = monthly ? rate / dim(d.slice(0, 7)) : rate, hourly = perDay / (Number(set.hours) || 8);
      let st = rec && rec.st;
      if (!st) { if (hol.has(d)) st = "HOL"; else if (set.weekOff >= 0 && dow(d) === set.weekOff) st = "W"; else { c.unmarked++; unmarkedDays.push(d); return; } }
      c[st] = (c[st] || 0) + 1;
      if (st === "P") gross += perDay; else if (st === "H") gross += perDay / 2;
      else if (monthly && (st === "L" || st === "W" || st === "HOL")) gross += perDay;   // paid days off for monthly staff; daily wage people are paid only for days worked
      if (rec && rec.ot > 0 && (st === "P" || st === "H")) { otHours += rec.ot; otPay += rec.ot * hourly * (Number(set.otMult) || 1.5); }
    });
    const adv = (o.advances || []).filter((a) => a.staff === staff.id && a.date >= from && a.date <= to).reduce((s, a) => s + a.amount, 0);
    const total = r2(gross + otPay);
    return { id: staff.id, name: staff.name, counts: c, paidDays: r2(c.P + c.H / 2 + (monthly ? c.L + c.W + c.HOL : 0)), gross: r2(gross), otHours: r2(otHours), otPay: r2(otPay), total, advances: r2(adv), net: r2(total - adv), unmarkedDays };
  }
  const payAll = (staff, att, from, to, o) => staff.filter((s) => s.active !== false).map((s) => pay(s, att, from, to, o));
  const monthRange = (ym) => ({ from: ym + "-01", to: ym + "-" + pad(dim(ym)) });
  function csvRows(rows) { return rows.map((r) => [r.name, r.counts.P, r.counts.H, r.counts.A, r.counts.L, r.counts.W + r.counts.HOL, r.counts.unmarked, r.paidDays, r.gross, r.otHours, r.otPay, r.total, r.advances, r.net]); }
  const CSV_HEAD = ["Name", "Present", "Half day", "Absent", "Leave", "Week off / holiday", "Not marked", "Paid days", "Wages", "OT hours", "OT pay", "Total", "Advance", "To pay"];

  /* ---------- leads and quotations ---------- */
  const TEMP = { hot: 0, warm: 1, cold: 2 };
  /* the lead list, most urgent first: overdue call-backs, then today, then the rest by how warm they are */
  function leadOrder(leads, today) {
    const open = leads.filter((l) => l.stage !== "Won" && l.stage !== "Lost");
    const rank = (l) => (l.next && l.next < today ? 0 : l.next === today ? 1 : 2);
    open.sort((a, b) => rank(a) - rank(b) || (TEMP[a.temp] ?? 1) - (TEMP[b.temp] ?? 1) || String(a.next || "9999").localeCompare(String(b.next || "9999")));
    return open.concat(leads.filter((l) => l.stage === "Won" || l.stage === "Lost").sort((a, b) => (b.updated || 0) - (a.updated || 0)));
  }
  function leadStats(leads, today) {
    const open = leads.filter((l) => l.stage !== "Won" && l.stage !== "Lost"), won = leads.filter((l) => l.stage === "Won").length, lost = leads.filter((l) => l.stage === "Lost").length;
    return { total: leads.length, open: open.length, won, lost, due: open.filter((l) => l.next && l.next <= today).length, hot: open.filter((l) => l.temp === "hot").length, rate: won + lost ? Math.round((won / (won + lost)) * 100) : 0, pipeline: r2(open.reduce((s, l) => s + (Number(l.budget) || 0), 0)) };
  }
  function quoteTotals(lines) {
    const rows = lines.map((l) => { const amt = r2((Number(l.qty) || 0) * (Number(l.rate) || 0)), gst = r2((amt * (Number(l.gst) || 0)) / 100); return Object.assign({}, l, { amount: amt, gstAmt: gst }); });
    const taxable = r2(rows.reduce((s, x) => s + x.amount, 0)), gst = r2(rows.reduce((s, x) => s + x.gstAmt, 0));
    return { rows, taxable, gst, total: r2(taxable + gst) };
  }
  const quoteExpired = (q, today) => !!q.valid && q.valid < today && q.status === "Sent";

  /* ---------- field force: shifts, delivery trips, e-way bill rule ---------- */
  const hmN = (s) => { const m = String(s || "").match(/^(\d{1,2}):(\d{2})$/); return m ? +m[1] * 60 + +m[2] : null; };
  /* shift: { from: "09:00", to: "18:00" } or empty (no shift set = always allowed) */
  function inShift(shift, hm) { if (!shift || !shift.from || !shift.to) return true; const a = hmN(shift.from), b = hmN(shift.to), t = hmN(hm); if (a == null || b == null || t == null) return true; return a <= b ? t >= a && t <= b : t >= a || t <= b; }
  const needsEway = (amount, rules) => { const r = Object.assign({ on: false, limit: 50000 }, rules || {}); return !!r.on && Number(amount) > Number(r.limit); };

  /* Machine effectiveness. entries: [{ planned (minutes), down: [{min, reason}], produced, rejected, idealPerHour }]
     Availability x Performance x Quality, worked out on the totals (not by averaging each day's percentages). */
  function oee(entries) {
    let planned = 0, down = 0, produced = 0, rejected = 0, ideal = 0; const why = {};
    (entries || []).forEach((e) => {
      const d = (e.down || []).reduce((a, x) => a + (Number(x.min) || 0), 0), pl = Number(e.planned) || 0, run = Math.max(0, pl - d);
      planned += pl; down += d; produced += Number(e.produced) || 0; rejected += Number(e.rejected) || 0; ideal += (Number(e.idealPerHour) || 0) * run / 60;
      (e.down || []).forEach((x) => { const k = String(x.reason || "Not stated"); why[k] = (why[k] || 0) + (Number(x.min) || 0); });
    });
    const run = Math.max(0, planned - down), A = planned > 0 ? run / planned : 0, Pf = ideal > 0 ? Math.min(1, produced / ideal) : 0, Q = produced > 0 ? Math.max(0, produced - rejected) / produced : 0;
    return { planned, down, run, produced, rejected, good: Math.max(0, produced - rejected), availability: r2(A * 100), performance: r2(Pf * 100), quality: r2(Q * 100), oee: r2(A * Pf * Q * 100), over: ideal > 0 && produced > ideal * 1.001, reasons: Object.keys(why).map((k) => ({ reason: k, min: why[k] })).sort((a, b) => b.min - a.min) };
  }
  return { oee, r2, days, dim, pay, payAll, monthRange, csvRows, CSV_HEAD, leadOrder, leadStats, quoteTotals, quoteExpired, inShift, needsEway };
});
