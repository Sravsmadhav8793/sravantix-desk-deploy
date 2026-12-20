/* Shop-floor helpers: stop codes, the hourly log turned into one OEE entry, the yearly service plan and how much of it was kept. Pure, tested in Node. */
(function (root, factory) { if (typeof module === "object" && module.exports) module.exports = factory(); else root.Mf = factory(); })(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const STOP = [["A", "Raw material shortage"], ["B", "Labour or manpower"], ["C", "Power failure"], ["D", "Mechanical failure"], ["E", "Electrical failure"], ["F", "Quality hold or rework"], ["G", "Planned maintenance"], ["H", "Other"]];
  const REJECT = [["R1", "Visual defect"], ["R2", "Wrong size"], ["R3", "Material fault"], ["R4", "Setup scrap"], ["R5", "Other"]];
  const FREQ = { monthly: ["Monthly", 1], quarterly: ["Every 3 months", 3], half: ["Every 6 months", 6], yearly: ["Yearly", 12] };
  const stopLabel = (c) => { const s = STOP.find((x) => x[0] === c); return s ? c + " " + s[1] : c || "Not stated"; };
  const rejLabel = (c) => { const s = REJECT.find((x) => x[0] === c); return s ? c + " " + s[1] : c || "Not stated"; };
  /* the shop's hours become one log: stops by code, pieces made and rejected, planned minutes after the planned stop */
  function hourlyToLog(machine, e) {
    const stops = {}; let made = 0, rej = 0; const rejBy = {};
    (e.hours || []).forEach((x) => { const m = Number(x.stop) || 0; if (m > 0) { const k = stopLabel(x.code || "H"); stops[k] = (stops[k] || 0) + m; } made += Number(x.made) || 0; const rj = Number(x.rej) || 0; rej += rj; if (rj > 0) { const k = rejLabel(x.rejCode || "R5"); rejBy[k] = (rejBy[k] || 0) + rj; } });
    const planned = Math.max(0, (Number(machine.shiftMin) || 480) - (Number(machine.plannedStop) || 0));
    return { id: "h-" + machine.id + "-" + e.date + "-" + (e.shift || "day"), date: e.date, machine: machine.id, shift: e.shift || "Day", planned, produced: made, rejected: rej, down: Object.entries(stops).map(([reason, min]) => ({ min, reason })), rejectBy: Object.entries(rejBy).map(([reason, qty]) => ({ reason, qty })), hourly: true, hours: e.hours };
  }
  /* months (1-12) in which a machine is due for service, from its plan and first service month */
  function dueMonths(m) { const step = (FREQ[m.pmFreq] || FREQ.monthly)[1], st = Math.min(12, Math.max(1, Number(m.pmStart) || 1)), out = []; for (let k = 1; k <= 12; k++) if (((k - st) % step + step) % step === 0) out.push(k); return out; }
  const planKey = (id, ym) => id + "|" + ym;
  /* how much of the plan was kept up to the month given (months still to come never count against anyone) */
  function compliance(pm, m, year, curMonth) {
    const due = dueMonths(m); let done = 0, missed = 0, moved = 0, open = 0;
    due.forEach((k) => { const ym = year + "-" + String(k).padStart(2, "0"), v = (pm || {})[planKey(m.id, ym)]; if (v === "done") done++; else if (v === "missed") missed++; else if (v === "moved") moved++; else if (k < curMonth) open++; });
    const counted = done + missed + moved + open;
    return { due: due.length, done, missed, moved, open, counted, pct: counted ? r2(done / counted * 100) : null };
  }
  /* ---- Production from assemblies kept in the dealers and warranty store ---- */
  function production(ev, from, to) {
    const made = {}, used = {}; let runs = 0, usedValue = 0;
    if (!ev) return { made: [], used: [], runs, usedValue };
    const name = (id) => ((ev.items || []).find((i) => i.id === id) || {}).name || id;
    (ev.moves || []).forEach((m) => { if (m.date < from || m.date > to) return;
      if (m.type === "assy_make") { made[m.item] = made[m.item] || { name: name(m.item), qty: 0, value: 0 }; made[m.item].qty += m.qty; made[m.item].value = r2(made[m.item].value + (m.value || 0)); }
      if (m.type === "assy_use") { used[m.item] = used[m.item] || { name: name(m.item), qty: 0, value: 0 }; used[m.item].qty += m.qty; used[m.item].value = r2(used[m.item].value + (m.value || 0)); usedValue += m.value || 0; } });
    runs = (ev.builds || []).filter((b) => b.date >= from && b.date <= to).length;
    const arr = (o) => Object.values(o).sort((a, b) => b.qty - a.qty);
    return { made: arr(made), used: arr(used), runs, usedValue: r2(usedValue) };
  }
  return { STOP, REJECT, FREQ, stopLabel, rejLabel, hourlyToLog, dueMonths, compliance, planKey, production, r2 };
});
