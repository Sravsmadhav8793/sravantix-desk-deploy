/* MCA returns screen: annual return data for MGT-7 / MGT-7A, one record per company and year, kept in the shared store "mca".
   It opens without Tally; only "Fill from Tally" needs the PC. */
(() => {
  "use strict";
  const A = window.AD, X = window.__ext, M = window.Mca; if (!A || !X || !M) return;
  const { h, S, C, R, VIEWS } = A, $ = A.$;
  const MC = { doc: null, rev: 0, id: "", ed: null, dirty: false, err: "", msg: "", busy: "", tip: "" };
  const rid = () => "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const fresh = () => ({ id: rid(), company: A.coName() || "", cin: "", fy: "2025-26", agm: "", type: "PRIVATE", listed: false, group: false, sec8: false, office: "", capital: "", turnover: "", networth: "", tables: {} });
  async function load() {
    if (MC.dirty) return;   // never drop what is being typed
    try { const r = await A.apiJ("/api/store/mca"); MC.rev = r.rev; MC.doc = Object.assign({ list: [] }, r.doc); MC.err = ""; if (MC.id) { const x = MC.doc.list.find((q) => q.id === MC.id); MC.ed = x ? JSON.parse(JSON.stringify(x)) : null; if (!x) MC.id = ""; } }
    catch (e) { MC.err = e.message; if (!MC.doc) MC.doc = { list: [] }; }
  }
  A.loaders.mca = load;
  async function commit(list, msg) {
    try { const r = await A.apiJ("/api/store/mca/save", { rev: MC.rev, doc: { list } }); MC.rev = r.rev; MC.doc = { list }; MC.err = ""; MC.msg = msg; return true; }
    catch (e) { MC.msg = ""; MC.err = /Someone else/.test(e.message) ? "Someone else saved first, so this was not saved. Copy your changes, leave this screen and open it again." : "Not saved: " + e.message; return false; }
  }
  const field = (k, label, ph, extra) => `<label>${label}<input data-mcf="${k}" value="${h(MC.ed[k])}" placeholder="${h(ph || "")}" ${extra || ""}></label>`;
  const tick = (k, label) => `<label class="chk"><input type="checkbox" data-mcf="${k}" ${MC.ed[k] ? "checked" : ""}> ${label}</label>`;
  const sel = (k, label, opts) => `<label>${label}<select data-mcf="${k}">${opts.map(([v, n]) => `<option value="${v}" ${MC.ed[k] === v ? "selected" : ""}>${n}</option>`).join("")}</select></label>`;
  const HINT = { holders: "Categories: " + M.CATS.map(M.nice).join(", ") + ".", officers: "Designations: " + M.ROLES.map(M.nice).join(", ") + "." };
  function result() {
    const r = M.evaluate(MC.ed), n = r.errors.length, kp = (l, v, c) => `<div class="kpi"><small>${l}</small><b ${c ? `class="${c}"` : ""}>${h(v)}</b></div>`;
    return `<div class="kpis">${kp("Form", n && !r.form ? "-" : r.form)}${kp("Due date", M.dmy(r.due) || "-")}${kp("To fix", n, n ? "dr-c" : "ok-c")}${kp("To check", r.checks.length)}</div>
      ${r.relief ? X.note(`MCA has reportedly allowed this year's annual return without late fee until <b>${M.dmy(r.relief)}</b> (Circular 05/2026). Confirm on the MCA site.`) : ""}
      ${n ? `<h3>Fix these</h3><div class="card">${r.errors.slice(0, 40).map((e) => `<div class="rw"><div class="dr-c">${h(e)}</div></div>`).join("")}${n > 40 ? `<div class="rw"><div class="hint">and ${n - 40} more</div></div>` : ""}</div>` : X.ok("The figures agree with each other. A CA should still check them against the registers.")}
      ${r.checks.length ? `<h3>Points to check</h3><div class="card">${r.checks.map((e) => `<div class="rw"><div>${h(e)}</div></div>`).join("")}</div>` : ""}
      ${r.pattern.length ? `<h3>Shareholding pattern</h3><div class="card">${r.pattern.map((p) => `<div class="rw"><div>${h(p.group)}<small>${h(p.cls)}</small></div><div class="r"><b>${p.pct.toFixed(2)}%</b><small>${p.shares.toLocaleString("en-IN")} shares</small></div></div>`).join("")}</div>` : ""}
      <button class="btn primary" type="button" data-mc="xls" ${n ? "disabled" : ""}>Download Excel</button>`;
  }
  function edit() {
    const e = MC.ed, table = (k) => { const [title, need, cols] = M.TABLES[k]; return `<h3>${title}${need ? "" : " (if any)"}</h3><div class="card"><div class="hint" style="overflow-wrap:anywhere">${cols.map((c) => h(c[1])).join(" | ")}</div><textarea data-mct="${k}" rows="${k === "holders" || k === "officers" ? 6 : 3}" wrap="off" spellcheck="false" aria-label="${title}" style="font-family:ui-monospace,Consolas,monospace;font-size:13px;overflow-x:auto">${h(e.tables[k] || "")}</textarea>${HINT[k] ? `<div class="hint">${h(HINT[k])}</div>` : ""}</div>`; };
    return `<div class="exb"><button class="btn" type="button" data-mc="back">All returns</button><button class="btn" type="button" data-mc="del">Delete</button></div>
      <h3>Company</h3><div class="card">${field("company", "Company name", "", 'maxlength="200"')}<div class="row2">${field("cin", "CIN", "21 characters", 'maxlength="21" autocapitalize="characters"')}${sel("fy", "Financial year", Object.keys(M.YEARS).map((y) => [y, "FY " + y]))}</div>
        <div class="row2">${sel("type", "Company type", [["PRIVATE", "Private"], ["PUBLIC", "Public"], ["OPC", "One person company (OPC)"]])}${field("agm", "AGM date", "30-09-2026")}</div>${field("office", "Registered office address", "", 'maxlength="500"')}
        ${tick("listed", "Listed company")}${tick("group", "Holding or subsidiary company")}${tick("sec8", "Section 8 company")}</div>
      <h3>Figures for the year</h3><div class="card"><div class="row2">${field("capital", "Paid-up capital", "100000.00", 'inputmode="decimal"')}${field("turnover", "Turnover", "0.00", 'inputmode="decimal"')}</div>${field("networth", "Net worth at year end", "0.00")}
        <button class="btn" type="button" data-mc="tally" style="margin-top:8px" ${MC.busy ? "disabled" : ""}>${MC.busy || "Fill from Tally"}</button>${MC.tip ? `<div class="hint" id="mcTip">${h(MC.tip)}</div>` : ""}</div>
      ${X.note("Copy the rows from Excel and paste them below, one line for each row, with the columns in the order shown.")}
      ${["classes", "holders", "officers", "meetings", "transfers", "activities"].map(table).join("")}
      <div id="mcRes">${result()}</div>
      <div class="stickybar">${X.err(MC.err)}${X.ok(MC.msg)}<button class="btn primary big" type="button" data-mc="save" style="margin:0">${MC.dirty ? "Save" : "Saved"}</button></div>`;
  }
  VIEWS.mca = () => {
    if (!MC.doc) return `<div class="dim">Loading…</div>`;
    const top = `<h3 class="ltitle">MCA returns</h3><div class="dim" style="margin:2px 0 8px">Prepare the annual return (MGT-7 or MGT-7A) for a company. Your CA checks it, fills the MCA form and signs. Desk does not file anything. Partnership firms do not file this return.</div>`;
    if (MC.ed) return top + edit();
    const list = MC.doc.list.slice().sort((a, b) => (b.at || 0) - (a.at || 0));
    return `${top}${X.err(MC.err)}${X.ok(MC.msg)}<button class="btn primary" type="button" data-mc="new">New annual return</button>
      <div class="card" style="margin-top:12px">${list.map((x) => { const r = M.evaluate(x); return `<div class="rw tap" data-mcopen="${h(x.id)}" role="button" tabindex="0"><div><b>${h(x.company || "(no name)")}</b><small>FY ${h(x.fy)} · ${h(r.form || "")}${r.due ? " · due " + M.dmy(r.due) : ""}${x.by ? " · saved by " + h(x.by) : ""}</small></div><div class="r"><span class="tb ${r.errors.length ? "bad" : "ok"}">${r.errors.length ? r.errors.length + " to fix" : "Ready for CA"}</span></div></div>`; }).join("") || '<div class="rw"><div class="hint">No annual returns yet.</div></div>'}</div>`;
  };
  async function fromTally() {
    const e = MC.ed, y = M.YEARS[e.fy], co = S.company; if (!co) { MC.tip = "Open the company in TallyPrime first."; return A.rerender(); }
    MC.busy = "Reading Tally…"; MC.tip = ""; A.rerender();
    try {
      const led = R.buildLedgers(C.parseBalances(await A.api(C.balancesReq(co, y[0], y[1]), 100000)), C.parseNamed(await A.api(C.groupsReq(co), 60000), "GROUP")), f = M.figures(led);
      if (MC.ed !== e) return;
      if (f.empty) throw new Error("Tally gave no balances for this year. Check that the open company has it.");
      const next = { turnover: Math.max(0, f.turnover).toFixed(2), networth: f.networth.toFixed(2) }; if (f.capital > 0) next.capital = f.capital.toFixed(2);
      const over = Object.keys(next).some((k) => String(e[k]).trim() && M.amount(e[k], true) !== Number(next[k]));
      if (!over || confirm("Replace the figures already typed with the ones from Tally?")) { Object.assign(e, next); MC.dirty = true; MC.msg = ""; }
      MC.tip = `Read from ${co} for FY ${e.fy}. ${f.capital > 0 ? "Paid-up capital is from " + f.capitalFrom.join(", ") + "." : "No share capital ledger was found, so type the paid-up capital."} Compare these with the audited accounts${Math.abs(f.diff) >= 1 || f.stock ? ", because stock or opening differences can change the net worth" : ""}.`;
    } catch (err) { MC.tip = "Could not fill from Tally: " + err.message; }
    finally { MC.busy = ""; A.rerender(); }
  }
  async function excel() {
    await A.loadXlsx(); const r = M.evaluate(MC.ed); if (r.errors.length) return;
    const wb = XLSX.utils.book_new(); M.sheets(MC.ed, r).forEach(([name, rows]) => { const ws = XLSX.utils.aoa_to_sheet(rows); ws["!cols"] = rows.reduce((w, row) => { row.forEach((v, i) => { w[i] = { wch: Math.min(60, Math.max((w[i] || { wch: 10 }).wch, String(v == null ? "" : v).length + 2)) }; }); return w; }, []); XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31)); });
    A.saveFile(`annual-return-${String(MC.ed.company).replace(/[^\w]+/g, "-").slice(0, 40)}-${MC.ed.fy}.xlsx`, new Blob([XLSX.write(wb, { type: "array", bookType: "xlsx" })], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  }
  const inside = (t) => t && t.closest && t.closest("#v-mca");
  const typed = (t) => { const d = t.dataset; if (d.mct) MC.ed.tables[d.mct] = t.value; else MC.ed[d.mcf] = t.type === "checkbox" ? t.checked : t.value; MC.dirty = true; MC.msg = ""; const b = $('#v-mca [data-mc="save"]'); if (b) b.textContent = "Save"; const o = $("#mcRes"); if (o) o.innerHTML = result(); };
  document.addEventListener("input", (e) => { if (inside(e.target) && MC.ed && (e.target.dataset.mcf || e.target.dataset.mct)) typed(e.target); });
  document.addEventListener("change", (e) => { if (inside(e.target) && MC.ed && e.target.dataset.mcf) typed(e.target); });
  const openIt = (el) => { MC.id = el.dataset.mcopen; MC.ed = JSON.parse(JSON.stringify(MC.doc.list.find((x) => x.id === MC.id))); MC.ed.tables = MC.ed.tables || {}; MC.dirty = false; MC.msg = MC.err = MC.tip = ""; A.rerender(); window.scrollTo(0, 0); };
  document.addEventListener("keydown", (e) => { if (e.key === "Enter" && inside(e.target) && e.target.dataset.mcopen) openIt(e.target); });
  document.addEventListener("click", async (e) => {
    if (!inside(e.target)) return; const o = e.target.closest("[data-mcopen]"); if (o) return openIt(o);
    const b = e.target.closest("[data-mc]"); if (!b) return; const a = b.dataset.mc;
    if (a === "new") { MC.ed = fresh(); MC.id = MC.ed.id; MC.dirty = true; MC.msg = MC.err = MC.tip = ""; A.rerender(); window.scrollTo(0, 0); }
    else if (a === "back") { if (MC.dirty && !confirm("Leave without saving your changes?")) return; MC.ed = null; MC.id = ""; MC.dirty = false; MC.msg = MC.err = MC.tip = ""; await load(); A.rerender(); }
    else if (a === "tally") fromTally();
    else if (a === "xls") { try { await excel(); } catch (err) { MC.err = "The Excel could not be made: " + err.message; A.rerender(); } }
    else if (a === "save") {
      const x = MC.ed, name = (v) => String(v || "").trim().toLowerCase();
      if (!name(x.company)) MC.err = "Type the company name first.";
      else if (MC.doc.list.some((q) => q.id !== x.id && q.fy === x.fy && name(q.company) === name(x.company))) MC.err = `${x.company} already has a return for FY ${x.fy}. Open that one.`;
      else { b.disabled = true; x.by = S.user || ""; x.at = Date.now(); if (await commit(MC.doc.list.filter((q) => q.id !== x.id).concat(JSON.parse(JSON.stringify(x))), "Saved.")) MC.dirty = false; }
      A.rerender();
    } else if (a === "del") {
      if (!confirm(`Delete the annual return of ${MC.ed.company || "this company"} for FY ${MC.ed.fy}? This cannot be undone.`)) return;
      const had = MC.doc.list.some((q) => q.id === MC.ed.id); if (!had || await commit(MC.doc.list.filter((q) => q.id !== MC.ed.id), "Deleted.")) { MC.ed = null; MC.id = ""; MC.dirty = false; } A.rerender();
    }
  });
  window.addEventListener("beforeunload", (e) => { if (MC.dirty) e.preventDefault(); });
})();
