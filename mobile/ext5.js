/* Manufacturing: machines, hourly production log with OEE, maintenance checklist and yearly service plan, breakdown and spare-part registers,
   factory reports, and what was made and used. Everything is kept in the shared store "mfg" (old Production-and-OEE logs still count). */
(() => {
  "use strict";
  const A = window.AD, X = window.__ext, O = window.Ops, M = window.Mf; if (!A || !M || !O) return;
  const { h, S, money, today, dmy, VIEWS } = A, $ = A.$;
  const RK = { viewer: 0, staff: 1, accountant: 2, owner: 3 }, rank = () => (RK[S.role] == null ? 3 : RK[S.role]);
  const SUBS = [["machines", "Machines"], ["hourly", "Hourly log"], ["maint", "Maintenance"], ["reg", "Registers"], ["rep", "Factory reports"], ["prod", "Production"], ["guide", "How it works"]];
  const MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const MX = { doc: null, rev: 0, ev: null, err: "", msg: "", sub: "machines", add: null, mach: "", date: "", shift: "Day", msub: "check", rsub: "bd", range: "30", pr: "month", psort: "most", year: Number(today().slice(0, 4)), hrs: null, ed: null };
  const num = (id) => Number(String((($("#" + id) || {}).value) || "").replace(/[^\d.\-]/g, "")) || 0;
  const val = (id) => String((($("#" + id) || {}).value) || "").trim();
  const q0 = (n) => Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 });
  const sel = (id, opts, cur) => `<select id="${id}">${opts.map(([v, l]) => `<option value="${h(v)}" ${String(v) === String(cur) ? "selected" : ""}>${h(l)}</option>`).join("")}</select>`;
  const rid = (p) => p + Math.random().toString(36).slice(2, 8);
  const blank = () => ({ machines: [], logs: [], tasks: [], marks: {}, pm: {}, breakdowns: [], spares: [] });
  const norm = (d) => Object.assign(blank(), d || {});
  const mach = (id) => (MX.doc.machines.find((m) => m.id === id) || {});
  /* after a refused save or a check step the screen is drawn again: put back what was typed */
  let KEEP = false;
  const draft = (fn, root) => () => { const snap = {}; if (KEEP) document.querySelectorAll(`${root} input[id], ${root} select[id]`).forEach((el) => { snap[el.id] = el.type === "checkbox" ? el.checked : el.value; }); KEEP = false; const html = fn(); if (Object.keys(snap).length) setTimeout(() => { Object.entries(snap).forEach(([id, v]) => { const el = document.getElementById(id); if (!el) return; if (el.type === "checkbox") el.checked = v; else el.value = v; }); }, 0); return html; };
  const col = (v) => (v >= 85 ? "#16a34a" : v >= 60 ? "#f59e0b" : "#dc2626");

  async function load() {
    try { const r = await A.apiJ("/api/store/mfg"); MX.rev = r.rev; MX.doc = norm(r.doc); MX.err = ""; } catch (e) { MX.err = /404|not found/i.test(e.message) ? "This needs the latest PC connector. Copy the new Desk files to the PC and restart the connector." : e.message; if (!MX.doc) MX.doc = blank(); }
    try { const r = await A.apiJ("/api/store/ev"); MX.ev = r.doc && r.doc.v ? r.doc : null; } catch { MX.ev = null; }
    if (!MX.date) MX.date = today();
  }
  A.loaders.mfg = load;
  async function commit(fn, msg) {
    MX.err = ""; MX.msg = ""; const copy = JSON.parse(JSON.stringify(MX.doc));
    try { fn(copy); } catch (e) { MX.err = e.message; KEEP = true; A.rerender(); return false; }
    try { const r = await A.apiJ("/api/store/mfg/save", { rev: MX.rev, doc: copy }); MX.rev = r.rev; MX.doc = copy; MX.msg = msg || "Saved."; return true; }
    catch (e) { MX.err = /409|Someone/.test(e.message) ? "Someone else saved first. Your change was not kept, please do it again." : e.message; KEEP = true; await load(); return false; }
    finally { A.rerender(); }
  }
  const sampleBar = (d) => (d.machines.some((m) => m.sample) ? `<div class="banner" style="margin:8px 0;padding:10px 12px;border-radius:12px;background:rgba(245,158,11,.12);border:1px solid rgba(245,158,11,.4)">Sample machines and records are marked <b>Sample</b>. They are made-up and never go to Tally. ${rank() >= 2 ? `<a href="#" data-mf="rmsample">Remove the sample</a>` : ""}</div>` : "");
  const pill = (t, c) => `<span class="lchip ${c || ""}" style="margin:0">${h(t)}</span>`;
  const tile = (n, v, c) => `<div class="kpi"><small>${n}</small><b ${c ? `style="color:${c}"` : ""}>${v}</b></div>`;
  const empty = (t) => `<div class="rw"><div class="hint">${t}</div></div>`;

  function vMfg() {
    if (!MX.doc) return MX.err ? `<div class="warn bad">${h(MX.err)}</div>` : `<div class="dim">Loading…</div>`;
    const d = MX.doc, subs = SUBS.filter(([k]) => k !== "rep" || rank() >= 2);
    const body = { machines: sMachines, hourly: sHourly, maint: sMaint, reg: sReg, rep: sRep, prod: sProd, guide: sGuide }[MX.sub] || sMachines;
    return `<h3 class="ltitle">Manufacturing</h3><div class="dim" style="margin:2px 0 6px">Machines, shift output, maintenance and what the workshop made.</div>${sampleBar(d)}${X.err(MX.err)}${X.ok(MX.msg)}${X.chips(subs, MX.sub, "data-mfsub")}${body(d)}`;
  }
  VIEWS.mfg = draft(vMfg, "#v-mfg");

  /* ---------------- machines ---------------- */
  function machineForm(m) {
    m = m || {};
    return `<div class="card" style="padding:12px"><b>${m.id ? "Change machine" : "Add machine"}</b>
      <div class="row2"><label>Machine name *<input id="mc_n" value="${h(m.name || "")}" placeholder="Controller assembly bench"></label><label>Machine code<input id="mc_c" value="${h(m.code || "")}" placeholder="CB-01"></label></div>
      <div class="row2"><label>Department or place<input id="mc_d" value="${h(m.dept || "")}" placeholder="Workshop"></label><label>Who services it${sel("mc_by", [["own", "Our own team"], ["amc", "Outside company (AMC)"], ["maker", "The machine maker"]], m.serviceBy || "own")}</label></div>
      <div class="dim" style="margin:8px 0 0"><b>Service plan</b> (planned maintenance, servicing before it breaks)</div>
      <div class="row2"><label>Service how often${sel("mc_pf", Object.entries(M.FREQ).map(([k, v]) => [k, v[0]]), m.pmFreq || "monthly")}</label><label>First service month${sel("mc_ps", MO.map((x, i) => [i + 1, x]), m.pmStart || 1)}</label></div>
      <div class="dim" style="margin:8px 0 0"><b>For the hourly log</b></div>
      <div class="row2"><label>Standard speed (per hour)<input id="mc_sp" inputmode="decimal" value="${h(m.idealPerHour || "")}" placeholder="60"></label><label>Speed unit<input id="mc_u" value="${h(m.unit || "")}" placeholder="pieces"></label></div>
      <div class="row2"><label>Shift length (minutes)<input id="mc_sh" inputmode="numeric" value="${h(m.shiftMin || 480)}"></label><label>Planned stop (minutes)<input id="mc_st" inputmode="numeric" value="${h(m.plannedStop == null ? 15 : m.plannedStop)}"></label></div>
      <details style="margin:8px 0"><summary>More details</summary><div class="row2"><label>Serial number<input id="mc_sn" value="${h(m.serial || "")}"></label><label>Started on<input type="date" id="mc_sd" value="${h(m.startDate || "")}"></label></div><div class="row2"><label>Maker<input id="mc_mk" value="${h(m.maker || "")}"></label><label>Notes<input id="mc_nt" value="${h(m.notes || "")}"></label></div></details>
      <div class="exb"><button class="btn" data-mf="mcancel" type="button">Cancel</button><button class="btn primary" data-mf="msave" data-id="${h(m.id || "")}" type="button">Save machine</button></div></div>`;
  }
  function sMachines(d) {
    const can = rank() >= 2;
    if (MX.add) return machineForm(MX.add === "new" ? null : mach(MX.add));
    if (!d.machines.length) return `<div class="card" style="padding:14px"><div class="dim"><b>Start Manufacturing in 1 step</b></div><b style="font-size:17px">Add your first machine</b><div class="dim" style="margin:6px 0 10px">Start with just one machine: its name, code and how often it needs service. Everything else can wait.</div>
      ${can ? `<button class="btn primary" data-mf="madd" type="button">Add your first machine</button> <button class="btn" data-mf="sample" type="button">Try with sample machines</button>` : `<div class="dim">Ask the owner or an accountant to add machines.</div>`}
      <div class="dim" style="margin-top:12px">After your first machine: Maintenance checklist <i>do later</i> · Hourly log and registers <i>do later</i> · Production <b>ready now</b></div></div>`;
    return `<div class="exb">${can ? `<button class="btn primary" data-mf="madd" type="button">+ Add machine</button>` : ""}</div><div class="card">${d.machines.map((m) => { const c = M.compliance(d.pm, m, MX.year, Number(today().slice(5, 7))); return `<div class="rw ${can ? "tap" : ""}" ${can ? `data-mf="medit" data-id="${h(m.id)}"` : ""}><div><b>${h(m.name)}</b> ${m.code ? pill(m.code) : ""} ${m.sample ? pill("Sample") : ""}<small>${h(m.dept || "")}${m.dept ? " · " : ""}${h(M.FREQ[m.pmFreq] ? M.FREQ[m.pmFreq][0] : "no service plan")} · standard ${h(m.idealPerHour || "?")} ${h(m.unit || "")} an hour</small></div><div class="r">${c.pct == null ? "" : `<b style="color:${col(c.pct)}">${c.pct}%</b><small>plan kept</small>`}</div></div>`; }).join("")}</div>`;
  }

  /* ---------------- hourly log ---------------- */
  function hoursFor(m) { const n = Math.max(1, Math.min(24, Math.ceil((Number(m.shiftMin) || 480) / 60))); return Array.from({ length: n }, () => ({ stop: "", code: "", made: "", rej: "", rejCode: "" })); }
  function sHourly(d) {
    if (!d.machines.length) return `<div class="card">${empty("Add a machine first.")}</div>`;
    if (!MX.mach || !d.machines.some((m) => m.id === MX.mach)) MX.mach = d.machines[0].id;
    const m = mach(MX.mach), key = M.hourlyToLog(m, { date: MX.date, shift: MX.shift, hours: [] }).id, saved = d.logs.find((l) => l.id === key);
    if (!MX.hrs || MX.hrs.k !== key) MX.hrs = { k: key, rows: saved && saved.hours ? JSON.parse(JSON.stringify(saved.hours)) : hoursFor(m) };
    const sc = saved ? O.oee([Object.assign({ idealPerHour: m.idealPerHour }, saved)]) : null;
    const rows = MX.hrs.rows.map((r, i) => `<div class="card" style="padding:8px 10px;margin:6px 0"><div class="hrow" style="padding:0"><b>Hour ${i + 1}</b><span class="dim" style="margin:0">${m.idealPerHour ? "target " + q0(m.idealPerHour) + " " + h(m.unit || "") : ""}</span></div>
      <div class="row2" style="grid-template-columns:1fr 1fr 1fr 1fr"><label>Stopped (min)<input id="hr_s${i}" inputmode="numeric" value="${h(r.stop)}"></label><label>Stop code${sel("hr_c" + i, [["", "—"]].concat(M.STOP.map((s) => [s[0], s[0] + " " + s[1]])), r.code)}</label><label>Made<input id="hr_m${i}" inputmode="decimal" value="${h(r.made)}"></label><label>Rejected<input id="hr_r${i}" inputmode="decimal" value="${h(r.rej)}"></label></div>
      <label>Reject reason${sel("hr_j" + i, [["", "—"]].concat(M.REJECT.map((s) => [s[0], s[0] + " " + s[1]])), r.rejCode)}</label></div>`).join("");
    return `<div class="row2"><label>Machine${sel("hl_m", d.machines.map((x) => [x.id, x.name]), MX.mach)}</label><label>Date<input type="date" id="hl_d" value="${h(MX.date)}"></label></div><label>Shift${sel("hl_sh", [["Day", "Day"], ["Night", "Night"], ["General", "General"]], MX.shift)}</label>
      ${sc ? `<div class="kpis">${tile("OEE", sc.oee + "%", col(sc.oee))}${tile("Availability", sc.availability + "%")}${tile("Performance", sc.performance + "%")}${tile("Quality", sc.quality + "%")}</div>` : `<div class="dim">Saved scores appear here.</div>`}
      ${rows}<div class="dim">Planned time ${q0(Math.max(0, (m.shiftMin || 480) - (m.plannedStop || 0)))} minutes (shift ${q0(m.shiftMin || 480)} less planned stop ${q0(m.plannedStop || 0)}).</div><button class="btn primary" data-mf="hsave" type="button">Save hourly log</button>${saved ? ` <button class="btn" data-mf="hdel" type="button">Delete this log</button>` : ""}`;
  }
  const syncHours = () => { if (!MX.hrs) return; MX.hrs.rows.forEach((r, i) => { const g = (id) => ($("#" + id) || {}).value; if ($("#hr_s" + i)) { r.stop = g("hr_s" + i); r.code = g("hr_c" + i); r.made = g("hr_m" + i); r.rej = g("hr_r" + i); r.rejCode = g("hr_j" + i); } }); };

  /* ---------------- maintenance ---------------- */
  function sMaint(d) {
    if (!d.machines.length) return `<div class="card">${empty("Add a machine first.")}</div>`;
    if (!MX.mach || !d.machines.some((m) => m.id === MX.mach)) MX.mach = d.machines[0].id;
    const nav = X.chips([["check", "Checklist"], ["plan", "Annual plan"], ["comp", "Compliance"]], MX.msub, "data-mfm");
    if (MX.msub === "plan") {
      const cm = Number(today().slice(5, 7)), cy = Number(today().slice(0, 4));
      return `${nav}<div class="row2"><label>Year<input id="pl_y" inputmode="numeric" value="${MX.year}"></label><div></div></div><div class="dim">Tap a due month to mark it: done, then missed, then moved to later, then clear.</div>${d.machines.map((m) => { const due = M.dueMonths(m); return `<div class="card" style="padding:10px;margin:8px 0"><b>${h(m.name)}</b><div style="display:grid;grid-template-columns:repeat(6,1fr);gap:6px;margin-top:8px">${MO.map((n, i) => { const k = i + 1, ym = MX.year + "-" + String(k).padStart(2, "0"), v = d.pm[M.planKey(m.id, ym)], isDue = due.includes(k), future = MX.year > cy || (MX.year === cy && k > cm); const bg = v === "done" ? "rgba(22,163,74,.15)" : v === "missed" ? "rgba(220,38,38,.12)" : v === "moved" ? "rgba(245,158,11,.18)" : "var(--soft)"; return `<button type="button" ${isDue ? `data-mf="pm" data-m="${h(m.id)}" data-ym="${ym}"` : "disabled"} style="padding:8px 2px;border-radius:10px;border:1px solid var(--line);background:${isDue ? bg : "transparent"};opacity:${isDue ? 1 : .35}">${n}<br><small>${isDue ? (v === "done" ? "✓ done" : v === "missed" ? "✗ missed" : v === "moved" ? "↻ later" : future ? "due" : "due") : "·"}</small></button>`; }).join("")}</div></div>`; }).join("")}`;
    }
    if (MX.msub === "comp") {
      const cm = MX.year === Number(today().slice(0, 4)) ? Number(today().slice(5, 7)) : 13;
      return `${nav}<div class="row2"><label>Year<input id="pl_y" inputmode="numeric" value="${MX.year}"></label><div></div></div><div class="card">${d.machines.map((m) => { const c = M.compliance(d.pm, m, MX.year, cm); return `<div class="rw"><div><b>${h(m.name)}</b><small>${c.done} done · ${c.missed} missed · ${c.moved} moved · ${c.open} not marked</small></div><div class="r">${c.pct == null ? `<small>nothing due yet</small>` : `<b style="color:${col(c.pct)}">${c.pct}%</b>`}</div></div>`; }).join("")}</div>${X.note("Months still to come never count against anyone. A past month that was not marked counts as not kept.")}`;
    }
    const tasks = d.tasks.filter((t) => t.machine === MX.mach), day = MX.date;
    return `${nav}<div class="row2"><label>Machine${sel("hl_m", d.machines.map((x) => [x.id, x.name]), MX.mach)}</label><label>Date<input type="date" id="hl_d" value="${h(day)}"></label></div>
      <div class="card">${tasks.map((t) => { const v = d.marks[day + "|" + t.id] || ""; return `<div class="rw"><div><b>${h(t.name)}</b><small>${h(M.FREQ[t.freq] ? M.FREQ[t.freq][0] : t.freq === "daily" ? "Daily" : t.freq === "weekly" ? "Weekly" : "")}${t.by ? " · " + h(t.by) : ""}</small></div><div class="r" style="white-space:normal">${[["OK", "OK"], ["NG", "NG"], ["Done", "Done"], ["NA", "N/A"]].map(([k, l]) => `<button type="button" class="btn ${v === k ? "primary" : ""}" data-mf="mark" data-t="${h(t.id)}" data-v="${k}" style="padding:4px 8px">${l}</button>`).join(" ")}</div></div>`; }).join("") || empty("No checks for this machine yet.")}</div>
      <h3>Add a check</h3><div class="card" style="padding:12px"><div class="row2"><label>Check<input id="tk_n" placeholder="Clean the cooling fins"></label><label>How often${sel("tk_f", [["daily", "Daily"], ["weekly", "Weekly"], ["monthly", "Monthly"], ["quarterly", "Every 3 months"], ["yearly", "Yearly"]], "daily")}</label></div><label>Usually done by<input id="tk_b" placeholder="Operator, technician"></label><button class="btn primary" data-mf="addtask" type="button">Add check</button></div>${X.note("OK means all fine, NG means a problem was found (it opens the breakdown register), Done means the work is finished, N/A means the machine did not run. Tap the same mark again to clear it.")}`;
  }

  /* ---------------- registers ---------------- */
  function sReg(d) {
    const nav = X.chips([["bd", "Breakdowns"], ["sp", "Spare parts"]], MX.rsub, "data-mfr"); if (!d.machines.length) return `${nav}<div class="card">${empty("Add a machine first.")}</div>`;
    const ms = d.machines.map((x) => [x.id, x.name]);
    if (MX.rsub === "sp") return `${nav}<div class="card">${d.spares.slice().reverse().map((s) => `<div class="rw"><div><b>${h(s.part)}</b> ${s.sample ? pill("Sample") : ""}<small>${h(mach(s.machine).name || "")} · changed ${h(dmy(s.date))}${s.why ? " · " + h(s.why) : ""}${s.next ? " · next " + h(dmy(s.next)) : ""}</small></div></div>`).join("") || empty("No spare parts changed yet.")}</div>
      <h3>Part changed</h3><div class="card" style="padding:12px"><div class="row2"><label>Machine${sel("sp_m", ms, MX.mach)}</label><label>Date<input type="date" id="sp_d" value="${h(today())}"></label></div><div class="row2"><label>Part<input id="sp_p"></label><label>Next change due<input type="date" id="sp_x"></label></div><label>Why it was changed<input id="sp_w"></label><button class="btn primary" data-mf="addspare" type="button">Save</button></div>`;
    return `${nav}<div class="card">${d.breakdowns.slice().reverse().map((b) => `<div class="rw"><div><b>${h(mach(b.machine).name || "")}</b> ${b.sample ? pill("Sample") : ""}<small>${h(dmy(b.date))} · ${q0(b.minutes)} min · ${h(b.what)}${b.why ? " · cause: " + h(b.why) : ""}${b.done ? " · fixed: " + h(b.done) : ""}</small></div><div class="r"><small>${h(b.by || "")}</small></div></div>`).join("") || empty("No breakdowns recorded.")}</div>
      <h3>Record a breakdown</h3><div class="card" style="padding:12px"><div class="row2"><label>Machine${sel("bd_m", ms, MX.mach)}</label><label>Date<input type="date" id="bd_d" value="${h(today())}"></label></div><div class="row2"><label>Stopped at<input type="time" id="bd_a"></label><label>Started again at<input type="time" id="bd_b"></label></div>
        <label>What went wrong<input id="bd_w"></label><label>Why it happened<input id="bd_y"></label><label>What was done<input id="bd_x"></label><button class="btn primary" data-mf="addbd" type="button">Save</button></div>`;
  }

  /* ---------------- factory reports ---------------- */
  const rng = () => { const t = today(); if (MX.range === "month") return [t.slice(0, 7) + "-01", t]; return [X.dayAdd(t, -(Number(MX.range) - 1)), t]; };
  function sRep(d) {
    if (rank() < 2) return `<div class="card">${empty("Factory reports are for the owner or an accountant.")}</div>`;
    const [f, t] = rng(), logs = d.logs.filter((l) => l.date >= f && l.date <= t), ide = (l) => Object.assign({ idealPerHour: mach(l.machine).idealPerHour }, l), all = O.oee(logs.map(ide));
    const rej = {}; logs.forEach((l) => (l.rejectBy || []).forEach((r) => { rej[r.reason] = (rej[r.reason] || 0) + r.qty; }));
    const bds = d.breakdowns.filter((b) => b.date >= f && b.date <= t), cm = Number(today().slice(5, 7));
    const bar = (p, c) => `<div style="height:8px;border-radius:5px;background:var(--soft);overflow:hidden"><div style="width:${Math.max(0, Math.min(100, p))}%;height:100%;background:${c}"></div></div>`;
    return `${X.chips([["7", "7 days"], ["30", "30 days"], ["month", "This month"]], MX.range, "data-mfrange")}<div class="dim">${h(dmy(f))} to ${h(dmy(t))}</div>
      <div class="kpis">${tile("OEE", all.oee + "%", col(all.oee))}${tile("Availability", all.availability + "%")}${tile("Performance", all.performance + "%")}${tile("Quality", all.quality + "%")}</div>
      ${all.over ? `<div class="warn">Output is above the standard speed on some runs, so Performance is capped at 100%. Check each machine's standard speed.</div>` : ""}
      <h3>Machine by machine</h3><div class="card" style="padding:12px">${d.machines.map((m) => { const o = O.oee(logs.filter((l) => l.machine === m.id).map(ide)); return `<div style="margin:8px 0"><div class="hrow" style="padding:0"><b>${h(m.name)}</b><b style="color:${col(o.oee)}">${o.planned ? o.oee + "%" : "no log"}</b></div>${bar(o.oee, col(o.oee))}<small class="dim">made ${q0(o.produced)} · rejected ${q0(o.rejected)} · stopped ${q0(o.down)} min</small></div>`; }).join("") || empty("No machines.")}</div>
      <h3>Why machines stopped</h3><div class="card" style="padding:12px">${all.reasons.map((r) => `<div style="margin:6px 0"><div class="hrow" style="padding:0"><span>${h(r.reason)}</span><b>${r.min} min</b></div>${bar(all.down ? r.min / all.down * 100 : 0, "#dc2626")}</div>`).join("") || `<div class="hint">No stops logged.</div>`}</div>
      <h3>Why pieces were rejected</h3><div class="card" style="padding:12px">${Object.entries(rej).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<div class="hrow" style="padding:2px 0"><span>${h(k)}</span><b>${q0(v)}</b></div>`).join("") || `<div class="hint">No rejections logged.</div>`}</div>
      <h3>Breakdowns and service plan</h3><div class="card"><div class="rw"><div>Breakdowns</div><div class="r"><b>${bds.length}</b><small>${q0(bds.reduce((s, b) => s + b.minutes, 0))} min lost</small></div></div>${d.machines.map((m) => { const c = M.compliance(d.pm, m, MX.year, cm); return `<div class="rw"><div>${h(m.name)}<small>service plan ${MX.year}</small></div><div class="r">${c.pct == null ? "—" : `<b style="color:${col(c.pct)}">${c.pct}%</b>`}</div></div>`; }).join("")}</div>
      <div class="exb"><button class="btn" data-mf="repcsv" type="button">Excel</button></div>`;
  }

  /* ---------------- production: what the workshop made and used ---------------- */
  function sProd() {
    const t = today(); let f, to = t; if (MX.pr === "today") f = t; else if (MX.pr === "last") { const x = new Date(Date.parse(t.slice(0, 7) + "-01T00:00:00Z") - 86400000).toISOString().slice(0, 10); f = x.slice(0, 7) + "-01"; to = x; } else f = t.slice(0, 7) + "-01";
    const P = M.production(MX.ev, f, to), q = (MX.q || "").toLowerCase(), flt = (a) => a.filter((x) => !q || x.name.toLowerCase().includes(q)).sort(MX.psort === "az" ? (a2, b2) => a2.name.localeCompare(b2.name) : (a2, b2) => b2.qty - a2.qty);
    const made = flt(P.made), used = flt(P.used);
    return `${X.chips([["today", "Today"], ["month", "This month"], ["last", "Last month"]], MX.pr, "data-mfpr")}
      <div class="kpis">${tile("Vehicles made", q0(P.made.reduce((s, x) => s + x.qty, 0)))}${tile("Assembly runs", P.runs)}${tile("Parts used (at cost)", money(P.usedValue))}</div>
      <input id="mf_q" placeholder="Search items made or used…" value="${h(MX.q || "")}">
      <h3>What was made</h3>${X.chips([["most", "Most first"], ["az", "A to Z"]], MX.psort, "data-mfps")}<div class="card">${made.map((x) => `<div class="rw"><div><b>${h(x.name)}</b></div><div class="r"><b>${q0(x.qty)}</b><small>${money(x.value)}</small></div></div>`).join("") || empty(MX.ev ? "Nothing was made in this period." : "No assemblies recorded yet.")}</div>
      <h3>What was used</h3><div class="card">${used.map((x) => `<div class="rw"><div><b>${h(x.name)}</b></div><div class="r"><b>${q0(x.qty)}</b><small>${money(x.value)}</small></div></div>`).join("") || empty("Nothing used in this period.")}</div>
      ${X.note("This page reads the assemblies recorded under Dealers and warranty, then Assembly. Reading stock journals straight from Tally is not built yet.")}`;
  }

  /* ---------------- guide ---------------- */
  function sGuide() {
    const card = (t, body) => `<div class="card" style="padding:12px;margin:8px 0"><b>${t}</b><div class="dim" style="margin:6px 0 0;line-height:1.5">${body}</div></div>`;
    return `${card("What it does", "Manufacturing keeps the shop-floor records that Tally does not: the hourly production sheet, the service plan with its checklists, and the breakdown and spare-part registers. Production shows what the workshop assembled and used. Inspectors and warranty claims often ask for these records, and they stay in your account without touching your Tally books.")}
      ${card("Set up once", "1. <b>Machines</b>: name, code, how often it needs service, and the standard speed.<br>2. <b>Maintenance, Checklist</b>: add each machine's checks, from daily cleaning to the yearly overhaul.")}
      ${card("Every day", "1. Each shift the operator fills the <b>Hourly log</b>: minutes stopped and why, pieces made, pieces rejected and why.<br>2. The technician marks the <b>Checklist</b>. An NG opens the breakdown register.<br>3. When a machine stops, write it in <b>Registers, Breakdowns</b>. When a part is changed, write it in <b>Spare parts</b>.<br>4. Each month, mark the <b>Annual plan</b>: done, missed or moved to later.")}
      ${card("Words used here", `<b>OEE</b>: one score for how well a machine was used: running time × speed × good pieces. 85% or more is very good, under 60% needs attention.<br><b>PM</b>: planned maintenance, servicing a machine before it breaks.<br><b>AMC</b>: a yearly service contract with an outside company.<br><b>Stop codes</b>: ${M.STOP.map((s) => s[0] + " " + s[1]).join(", ")}.<br><b>Reject codes</b>: ${M.REJECT.map((s) => s[0] + " " + s[1]).join(", ")}.<br><b>Checklist marks</b>: OK all fine, NG problem found, Done work finished, N/A machine did not run.`)}
      ${card("What the owner sees", "<b>Factory reports</b> (owner or accountant): OEE of each machine, pieces made and rejected, why machines stopped, why pieces were rejected, breakdowns, and how much of the service plan was kept.")}
      <div class="exb"><button class="btn primary" data-mfsub="machines" type="button">Start with your machines</button><button class="btn" data-mfsub="prod" type="button">Open Production</button><button class="btn" data-mfsub="hourly" type="button">Open the hourly log</button></div>`;
  }

  /* ---------------- sample machines for the EV vehicle workshop ---------------- */
  function addSample(x) {
    const mk = (id, name, code, dept, freq, st, sp, u) => ({ id, name, code, dept, serviceBy: "own", pmFreq: freq, pmStart: st, idealPerHour: sp, unit: u, shiftMin: 480, plannedStop: 20, sample: true });
    x.machines.push(mk("sm1", "E-bike assembly line", "BA-01", "Workshop", "monthly", 1, 6, "bikes"), mk("sm2", "Motor and inverter test rig", "TR-02", "Workshop", "quarterly", 2, 12, "units"), mk("sm3", "Car assembly bay", "CA-03", "Workshop", "half", 3, 1, "cars"));
    const t = today();
    x.tasks.push({ id: "st1", machine: "sm1", name: "Check torque tool calibration", freq: "weekly", by: "Technician", sample: true }, { id: "st2", machine: "sm1", name: "Clean the bench and fixtures", freq: "daily", by: "Operator", sample: true }, { id: "st3", machine: "sm2", name: "Check test lead wear", freq: "monthly", by: "Technician", sample: true });
    for (let i = 1; i <= 6; i++) { const date = X.dayAdd(t, -i), rows = Array.from({ length: 8 }, (_, k) => ({ stop: k === 3 ? 12 : k === 6 && i % 2 ? 8 : 0, code: k === 3 ? "A" : k === 6 && i % 2 ? "C" : "", made: 5 + (k % 2), rej: k === 5 ? 1 : 0, rejCode: k === 5 ? "R1" : "" })); const lg = M.hourlyToLog(x.machines[0], { date, shift: "Day", hours: rows }); lg.sample = true; x.logs.push(lg); }
    x.marks[X.dayAdd(t, -1) + "|st2"] = "OK"; x.marks[X.dayAdd(t, -1) + "|st1"] = "NG";
    x.pm["sm1|" + t.slice(0, 4) + "-01"] = "done"; x.pm["sm1|" + t.slice(0, 4) + "-02"] = "done"; x.pm["sm1|" + t.slice(0, 4) + "-03"] = "missed"; x.pm["sm2|" + t.slice(0, 4) + "-02"] = "done";
    x.breakdowns.push({ id: "sb1", machine: "sm1", date: X.dayAdd(t, -9), minutes: 45, what: "Torque tool stopped", why: "Tool battery worn out", done: "Replaced the battery", by: "Technician", sample: true });
    x.spares.push({ id: "ss1", machine: "sm2", part: "Test lead set", date: X.dayAdd(t, -20), why: "Worn clips", next: X.dayAdd(t, 70), sample: true });
  }

  /* ---------------- actions ---------------- */
  document.addEventListener("input", (e) => { if (e.target.id === "mf_q") { MX.q = e.target.value; A.rerender(true); } });
  document.addEventListener("change", (e) => {
    const t = e.target; if (!t.closest || !t.closest("#v-mfg")) return;
    if (t.id === "hl_m") { syncHours(); MX.mach = t.value; MX.hrs = null; A.rerender(); }
    if (t.id === "hl_d") { MX.date = t.value || today(); MX.hrs = null; A.rerender(); }
    if (t.id === "hl_sh") { MX.shift = t.value; MX.hrs = null; A.rerender(); }
    if (t.id === "pl_y") { MX.year = Math.min(2100, Math.max(2000, Number(t.value) || MX.year)); A.rerender(); }
  });
  document.addEventListener("click", async (e) => {
    const t = e.target.closest("[data-mfsub],[data-mfm],[data-mfr],[data-mfrange],[data-mfpr],[data-mfps],[data-mf]"); if (!t || !t.closest("#v-mfg")) return;
    const ds = t.dataset; if (t.tagName === "A") e.preventDefault();
    if (ds.mfsub) { MX.sub = ds.mfsub; MX.add = null; MX.err = ""; MX.msg = ""; A.rerender(); return; }
    if (ds.mfm) { MX.msub = ds.mfm; A.rerender(); return; } if (ds.mfr) { MX.rsub = ds.mfr; A.rerender(); return; } if (ds.mfrange) { MX.range = ds.mfrange; A.rerender(); return; }
    if (ds.mfpr) { MX.pr = ds.mfpr; A.rerender(); return; } if (ds.mfps) { MX.psort = ds.mfps; A.rerender(); return; }
    const a = ds.mf, d = MX.doc, by = S.user || "Owner";
    if (a === "madd") { MX.add = "new"; A.rerender(); return; } if (a === "medit") { MX.add = ds.id; A.rerender(); return; } if (a === "mcancel") { MX.add = null; A.rerender(); return; }
    if (a === "sample") { await commit(addSample, "Sample machines added. They are marked Sample."); return; }
    if (a === "rmsample") { if (!confirm("Remove the sample machines and their records?")) return; await commit((x) => { const ids = new Set(x.machines.filter((m) => m.sample).map((m) => m.id)); x.machines = x.machines.filter((m) => !m.sample); ["logs", "tasks", "breakdowns", "spares"].forEach((k) => { x[k] = x[k].filter((r) => !r.sample && !ids.has(r.machine)); }); Object.keys(x.marks).forEach((k) => { if (!x.tasks.some((tk) => k.endsWith("|" + tk.id))) delete x.marks[k]; }); Object.keys(x.pm).forEach((k) => { if (ids.has(k.split("|")[0])) delete x.pm[k]; }); }, "Sample removed."); return; }
    if (a === "msave") {
      const id = ds.id, o = { name: val("mc_n"), code: val("mc_c"), dept: val("mc_d"), serviceBy: val("mc_by"), pmFreq: val("mc_pf"), pmStart: num("mc_ps"), idealPerHour: num("mc_sp"), unit: val("mc_u"), shiftMin: num("mc_sh") || 480, plannedStop: num("mc_st"), serial: val("mc_sn"), startDate: val("mc_sd"), maker: val("mc_mk"), notes: val("mc_nt") };
      if (await commit((x) => { if (!o.name) throw new Error("Give the machine a name."); if (o.plannedStop >= o.shiftMin) throw new Error("The planned stop must be shorter than the shift."); if (x.machines.some((m) => m.id !== id && m.name.toLowerCase() === o.name.toLowerCase())) throw new Error("A machine with this name already exists."); const i = x.machines.findIndex((m) => m.id === id); if (i >= 0) x.machines[i] = Object.assign({}, x.machines[i], o); else x.machines.push(Object.assign({ id: rid("m") }, o)); }, "Machine saved.")) { MX.add = null; A.rerender(); } return;
    }
    if (a === "hsave") { syncHours(); const m = mach(MX.mach), rows = MX.hrs.rows; await commit((x) => { if (!m.id) throw new Error("Pick a machine."); const lg = M.hourlyToLog(m, { date: MX.date, shift: MX.shift, hours: rows }); if (rows.some((r) => Number(r.stop) < 0 || Number(r.made) < 0 || Number(r.rej) < 0)) throw new Error("Numbers cannot be negative."); if (rows.some((r) => Number(r.rej) > Number(r.made))) throw new Error("Rejected pieces cannot be more than the pieces made in that hour."); if (rows.some((r) => Number(r.stop) > 60)) throw new Error("An hour has only 60 minutes. Split a longer stop over the hours."); if (rows.some((r) => Number(r.stop) > 0 && !r.code)) throw new Error("Pick a stop code for each hour that has stopped minutes."); lg.by = by; const i = x.logs.findIndex((l) => l.id === lg.id); if (i >= 0) x.logs[i] = lg; else x.logs.push(lg); }, "Hourly log saved."); return; }
    if (a === "hdel") { if (!confirm("Delete this hourly log?")) return; const key = M.hourlyToLog(mach(MX.mach), { date: MX.date, shift: MX.shift, hours: [] }).id; MX.hrs = null; await commit((x) => { x.logs = x.logs.filter((l) => l.id !== key); }, "Log deleted."); return; }
    if (a === "mark") { const k = MX.date + "|" + ds.t; await commit((x) => { if (x.marks[k] === ds.v) delete x.marks[k]; else x.marks[k] = ds.v; if (ds.v === "NG" && x.marks[k] === "NG") { const tk = x.tasks.find((z) => z.id === ds.t); x.breakdowns.push({ id: rid("b"), machine: MX.mach, date: MX.date, minutes: 0, what: "Check failed: " + (tk ? tk.name : ""), why: "", done: "", by, fromCheck: true }); } }, ""); MX.msg = ds.v === "NG" ? "NG marked. A line was added to the breakdown register: open Registers and fill in the cause." : ""; A.rerender(); return; }
    if (a === "addtask") { await commit((x) => { const n = val("tk_n"); if (!n) throw new Error("Write the check."); x.tasks.push({ id: rid("t"), machine: MX.mach, name: n, freq: val("tk_f"), by: val("tk_b") }); }, "Check added."); return; }
    if (a === "pm") { const k = M.planKey(ds.m, ds.ym), cur = d.pm[k] || ""; const nx = { "": "done", done: "missed", missed: "moved", moved: "" }[cur]; await commit((x) => { if (nx) x.pm[k] = nx; else delete x.pm[k]; }, ""); return; }
    if (a === "addbd") { const mins = (() => { const s = val("bd_a"), f = val("bd_b"); if (!s || !f) return 0; const toM = (v) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5)); const m = toM(f) - toM(s); return m >= 0 ? m : m + 1440; })(); await commit((x) => { if (!val("bd_w")) throw new Error("Write what went wrong."); x.breakdowns.push({ id: rid("b"), machine: val("bd_m"), date: val("bd_d") || today(), minutes: mins, what: val("bd_w"), why: val("bd_y"), done: val("bd_x"), by }); }, "Breakdown recorded."); return; }
    if (a === "addspare") { await commit((x) => { if (!val("sp_p")) throw new Error("Write the part."); x.spares.push({ id: rid("s"), machine: val("sp_m"), part: val("sp_p"), date: val("sp_d") || today(), why: val("sp_w"), next: val("sp_x") }); }, "Saved."); return; }
    if (a === "repcsv") { const [f, to] = rng(); A.csv("factory-report", ["Machine", "Date", "Shift", "Planned min", "Stopped min", "Made", "Rejected", "OEE %"], d.logs.filter((l) => l.date >= f && l.date <= to).map((l) => { const o = O.oee([Object.assign({ idealPerHour: mach(l.machine).idealPerHour }, l)]); return [mach(l.machine).name, l.date, l.shift, l.planned, o.down, l.produced, l.rejected, o.oee]; })); }
  });
})();
