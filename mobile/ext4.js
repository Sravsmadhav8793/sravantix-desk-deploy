/* GST Guard, full screen: pick a month, add the three returns from the GST portal, see three checks side by side, and keep a register of GST notices.
   Desk never signs in to the portal and never files anything. The returns are JSON files you download yourself. */
(() => {
  "use strict";
  const A = window.AD, X = window.__ext, G = window.Gg, F = window.Fin; if (!A || !G || !F) return;
  const { h, S, D, money, today, dmy, VIEWS, MN } = A, $ = A.$;
  const RK = { viewer: 0, staff: 1, accountant: 2, owner: 3 }, rank = () => (RK[S.role] == null ? 3 : RK[S.role]);
  const GX = { doc: null, rev: 0, err: "", msg: "", tab: "checks", period: "", checked: 0, set: false, nf: "all", nq: "", ned: null, how: "" };
  const KN = { "1": "GSTR-1", "3B": "GSTR-3B", "2B": "GSTR-2B" };
  const lbl = (p) => MN[+p.slice(5) - 1] + " " + p.slice(0, 4), sh = (p) => MN[+p.slice(5) - 1] + " " + p.slice(2, 4);
  const val = (id) => String((($("#" + id) || {}).value) || "").trim(), num = (id) => Number(String(val(id)).replace(/[^\d.\-]/g, "")) || 0;
  const sel = (id, opts, cur) => `<select id="${id}">${opts.map(([v, l]) => `<option value="${h(v)}" ${String(v) === String(cur) ? "selected" : ""}>${h(l)}</option>`).join("")}</select>`;
  const prevMonth = () => { const t = today(), d = new Date(Date.UTC(+t.slice(0, 4), +t.slice(5, 7) - 2, 1)); return d.toISOString().slice(0, 7); };
  const shift = (p, n) => new Date(Date.UTC(+p.slice(0, 4), +p.slice(5, 7) - 1 + n, 1)).toISOString().slice(0, 7);
  const blank = () => ({ returns: {}, flags: {}, notices: [], settings: {} });
  const co = () => S.company || "company";
  let KEEP = false;
  const draft = (fn, root) => () => { const snap = {}; if (KEEP) document.querySelectorAll(`${root} input[id], ${root} select[id]`).forEach((el) => { snap[el.id] = el.value; }); KEEP = false; const html = fn(); if (Object.keys(snap).length) setTimeout(() => { Object.entries(snap).forEach(([id, v]) => { const el = document.getElementById(id); if (el) el.value = v; }); }, 0); return html; };

  A.loaders.guard = async () => {
    try { const r = await A.apiJ("/api/store/gstn"); GX.rev = r.rev; GX.doc = Object.assign(blank(), r.doc || {}); GX.err = ""; }
    catch (e) { GX.err = /404|not found/i.test(e.message) ? "Notices and saved returns need the latest PC connector. Update it and restart." : e.message; if (!GX.doc) GX.doc = blank(); }
    if (!GX.period) GX.period = prevMonth();
  };
  async function commit(fn, msg) {
    GX.err = ""; GX.msg = ""; const copy = JSON.parse(JSON.stringify(GX.doc));
    try { fn(copy); } catch (e) { GX.err = e.message; KEEP = true; A.rerender(); return false; }
    try { const r = await A.apiJ("/api/store/gstn/save", { rev: GX.rev, doc: copy }); GX.rev = r.rev; GX.doc = copy; GX.msg = msg || "Saved."; return true; }
    catch (e) { GX.err = /409|Someone/.test(e.message) ? "Someone else saved first. Your change was not kept, please do it again." : e.message; KEEP = true; await A.loaders.guard(); return false; }
    finally { A.rerender(); }
  }
  /* returns kept in the shared store (all devices), plus any added earlier on this device */
  const filedList = () => { const m = new Map(); (A.ls.get("adm_gg_" + (S.company || ""), []) || []).forEach((f) => m.set(f.kind + "|" + f.period, f)); ((GX.doc.returns || {})[co()] || []).forEach((f) => m.set(f.kind + "|" + f.period, f)); return [...m.values()]; };
  const booksRows = () => window.GstBooks.monthly(D.ledgers, D.vouchers || [], D.fy, S.cfg || {}).rows;
  const pill = (t, c) => `<span class="lchip ${c || ""}" style="margin:0">${h(t)}</span>`;
  const stPill = (s) => (s === "match" ? pill("Matches", "rcv") : s === "small" ? pill("Small gap", "") : s === "big" ? pill("Big gap", "pay") : pill("Not checked", ""));
  const L = (n) => (Math.abs(n) >= 100000 ? "₹" + (n / 100000).toFixed(2) + " L" : money(n));
  const dueTxt = (iso) => { const d = new Date(iso + "T00:00:00Z"); return d.getUTCDate() + " " + MN[d.getUTCMonth()]; };

  function vGuard() {
    if (!GX.doc) return GX.err ? `<div class="warn bad">${h(GX.err)}</div>` : `<div class="dim">Loading…</div>`;
    if (!GX.period) GX.period = prevMonth();
    const d = GX.doc, filed = filedList(), set = G.sets(d.settings), books = booksRows().filter((r) => r.month <= today().slice(0, 7)), g = F.guard(books, filed, set.tol);
    const row = g.rows.find((r) => r.period === GX.period), chk = G.checkMonth(row, set), bell = G.bell(d.notices, today()) + g.rows.filter((r) => G.checkMonth(r, set).overall === "big").length;
    const tabs = X.chips([["checks", "Checks"], ["months", "Month by month"], ["itc", "ITC match"]], GX.tab, "data-ggtab");
    const tools = `<div class="exb" style="justify-content:flex-end;align-items:center"><a href="#" data-gg="bell" class="btn" style="text-decoration:none;position:relative" title="Things to look at">🔔${bell ? ` <span class="lbadge" style="background:#dc2626">${bell}</span>` : ""}</a><button class="btn" data-gg="capdf" type="button">Download year for CA (PDF)</button><button class="btn" data-gg="settings" type="button">Settings</button></div>`;
    const body = GX.tab === "months" ? tMonths(g, set) : GX.tab === "itc" ? tItc(g, set) : tChecks(d, row, chk, filed, set);
    return `${A.stamp()}<h3 class="ltitle">GST Guard</h3><div class="dim" style="margin:2px 0 6px">Find mistakes in your GST returns before you file, and keep track of GST notices.</div>${X.err(GX.err)}${X.ok(GX.msg)}${tabs}${tools}${GX.set ? settingsCard(set) : ""}${body}${notices(d)}`;
  }
  VIEWS.guard = draft(vGuard, "#v-guard");

  function settingsCard(s) {
    return `<div class="card" style="padding:12px;margin:8px 0"><b>Limits for "big gap"</b><div class="dim">The portal can send a notice only above these. Change them if the rules change.</div>
      <div class="row2"><label>Ignore differences up to ₹<input id="gs_t" inputmode="decimal" value="${h(s.tol)}"></label><div></div></div>
      <div class="row2"><label>Sales vs tax paid: rupees<input id="gs_c1" inputmode="decimal" value="${h(s.c88Limit)}"></label><label>and percent of GSTR-1 tax<input id="gs_c2" inputmode="decimal" value="${h(s.c88Pct)}"></label></div>
      <div class="row2"><label>Credit claimed: rupees<input id="gs_d1" inputmode="decimal" value="${h(s.d88Limit)}"></label><label>and percent of GSTR-2B credit<input id="gs_d2" inputmode="decimal" value="${h(s.d88Pct)}"></label></div>
      <div class="row2"><label>Books vs GSTR-3B: rupees<input id="gs_b1" inputmode="decimal" value="${h(s.booksLimit)}"></label><label>and percent of GSTR-3B tax<input id="gs_b2" inputmode="decimal" value="${h(s.booksPct)}"></label></div>
      <div class="exb"><button class="btn" data-gg="resetset" type="button">Back to usual limits</button><button class="btn primary" data-gg="saveset" type="button">Save limits</button></div></div>`;
  }

  /* ---------------- Checks ---------------- */
  function tChecks(d, row, chk, filed, set) {
    const p = GX.period, has = (k) => filed.some((f) => f.kind === k && f.period === p), flagged = (k) => !!d.flags[k + "|" + p];
    const fs = (k) => G.filingStatus(k, p, today(), has(k) || flagged(k));
    const banner = chk.overall === "none" ? ["Not enough to check yet", "Add the returns below, or load this month's books.", "#64748b"] : chk.overall === "match" ? ["All clear for " + lbl(p), "Everything that could be compared matches.", "#16a34a"] : chk.overall === "small" ? ["Worth a look: " + (chk.d88.state === "small" ? "ITC claimed vs available" : chk.c88.state === "small" ? "sales vs tax paid" : "books vs GSTR-3B") + " shows a gap for " + lbl(p), "Too small for a GST notice, but above the tolerance.", "#f59e0b"] : ["Act on this: a gap the portal can send a notice for in " + lbl(p), "Look at the red card below. Talk to your CA before you file or reply.", "#dc2626"];
    const chip = (t, s) => `<span class="lchip ${s === "match" ? "rcv" : s === "big" ? "pay" : ""}" style="margin:0 6px 0 0">${t}</span>`;
    const stBadge = (k) => { const s = fs(k); return s.state === "filed" ? pill("Filed", "rcv") : s.state === "late" ? pill("Late", "pay") : s.state === "soon" ? pill("Due soon", "") : pill("Not yet due", ""); };
    const ret = (k, what) => { const f = filed.find((x) => x.kind === k && x.period === p); return `<div class="card" style="padding:12px;margin:0"><div class="hrow" style="padding:0"><b>${KN[k]}</b>${f ? pill("Filed", "rcv") : flagged(k) ? pill("Marked filed", "rcv") : pill("Not added", "")}</div><div class="dim" style="margin:2px 0 8px">${what}</div>
        <div class="exb" style="margin:0"><label class="btn" style="margin:0;cursor:pointer">⬆ Upload file<input type="file" data-ggfile="${k}" accept=".json,application/json" multiple hidden></label><button class="btn" data-gg="how" data-k="${k}" type="button">How to get it</button>${k !== "2B" && !f ? `<button class="btn" data-gg="flag" data-k="${k}" type="button">${flagged(k) ? "Unmark filed" : "I filed it"}</button>` : ""}${f ? `<button class="btn" data-gg="rm" data-k="${k}" type="button">Remove</button>` : ""}</div>
        ${GX.how === k ? `<div class="dim" style="margin-top:8px">${k === "2B" ? "GST portal, Returns, then GSTR-2B. Pick the month and choose Download JSON." : `GST portal, Returns, Returns Dashboard. Pick the month, open ${KN[k]}, then Download ${k === "3B" ? "the filed JSON" : "JSON"}.`} Desk never signs in for you.</div>` : ""}</div>`; };
    const cardOf = (title, sub, c, a, b, la, lb, big, note) => `<div class="card" style="padding:12px;margin:0"><div class="hrow" style="padding:0"><b>${title}</b>${stPill(c.state)}</div><div class="dim" style="margin:2px 0 10px">${sub}</div>
      ${c.state === "none" ? `<div class="dim">No figures to compare for this period yet.</div>` : `<div class="hrow" style="padding:2px 0"><span>${la}</span><b>${money(c.a)}</b></div><div class="hrow" style="padding:2px 0"><span>${lb}</span><b>${money(c.b)}</b></div><div class="hrow" style="padding:2px 0"><span>Difference</span><b style="color:${c.state === "big" ? "#dc2626" : c.state === "small" ? "#f59e0b" : "#16a34a"}">${c.diff > 0 ? "+" : c.diff < 0 ? "-" : ""}${money(c.diff)}</b></div>`}
      <div class="dim" style="margin-top:8px;font-size:11px">Big gap: ${big}</div>${GX.checked ? `<div class="dim" style="font-size:11px;margin-top:2px">Checked ${h(new Date(GX.checked).toLocaleString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }))}</div>` : ""}</div>`;
    return `<div class="row2" style="grid-template-columns:auto 1fr auto;align-items:center"><button class="btn" data-gg="mon" data-n="-1" type="button">‹</button><div style="text-align:center;font-weight:700">${h(lbl(p))}</div><button class="btn" data-gg="mon" data-n="1" type="button">›</button></div>
      <div class="exb"><button class="btn primary" data-gg="run" type="button">⟳ Run checks</button></div>
      <div class="card" style="padding:12px;border-left:4px solid ${banner[2]}"><b>${h(banner[0])}</b><div class="dim" style="margin:4px 0 8px">${h(banner[1])}</div>${chip("Sales vs tax paid: " + (chk.c88.state === "none" ? "—" : chk.c88.state === "match" ? "matches" : chk.c88.state + " gap"), chk.c88.state)}${chip("ITC: " + (chk.d88.state === "none" ? "—" : chk.d88.state === "match" ? "matches" : chk.d88.state + " gap"), chk.d88.state)}${chip("Books: " + (chk.books.state === "none" ? "—" : chk.books.state === "match" ? "matches" : chk.books.state + " gap"), chk.books.state)}</div>
      <div class="dim" style="margin:10px 0"><b>Filing for ${h(sh(p))}:</b> GSTR-1 ${stBadge("1")} <span>due about ${dueTxt(fs("1").due)}</span> · GSTR-3B ${stBadge("3B")} <span>due about ${dueTxt(fs("3B").due)}</span> · usual dates for monthly filers, check the GST portal.</div>
      <h3>Your returns for ${h(lbl(p))}</h3><div class="dim">Download each return from the GST portal and add the file here. Then tap Run checks.</div>
      <div class="lcards" style="grid-template-columns:repeat(auto-fit,minmax(240px,1fr))">${ret("1", "Sales you reported")}${ret("3B", "Tax you paid")}${ret("2B", "Purchases your suppliers filed")}</div>
      <div class="lcards" style="grid-template-columns:repeat(auto-fit,minmax(240px,1fr));margin-top:10px">
        ${cardOf("Sales vs tax paid", "Tax on sales you reported (GSTR-1) against tax you paid (GSTR-3B). Rule 88C.", chk.c88, 0, 0, "GSTR-1 tax", "GSTR-3B tax", `more than ${L(set.c88Limit)} and also more than ${set.c88Pct}% of the GSTR-1 tax.`)}
        ${cardOf("Purchase tax credit (ITC)", "Credit you claimed (GSTR-3B) against what your suppliers filed (GSTR-2B). Rule 88D.", chk.d88, 0, 0, "Claimed in GSTR-3B", "Available in GSTR-2B", `extra credit claimed is more than ${L(set.d88Limit)} and also more than ${set.d88Pct}% of the credit available.`)}
        ${cardOf("Your books vs GSTR-3B", "Tax in your Tally books against the GSTR-3B tax you filed.", chk.books, 0, 0, "Books", "GSTR-3B tax", `more than ${L(set.booksLimit)} or ${set.booksPct}% of the GSTR-3B tax, whichever is larger.`)}</div>
      ${X.note("These are checks to look at before the portal does. They are not advice, so talk to your CA before you act. The figures come from your GST ledgers in the books and from the files you add.")}`;
  }

  /* ---------------- Month by month ---------------- */
  function tMonths(g, set) {
    const c = (v) => (v == null ? '<span class="dim">·</span>' : Math.round(v).toLocaleString("en-IN"));
    const rows = g.rows.filter((r) => r.books && (r.books.tax || r.books.taxable || r.books.itc) || r.g1 || r.g3b || r.g2b);
    return `<div class="kpis"><div class="kpi"><small>Months checked</small><b>${rows.length}</b></div><div class="kpi"><small>Months with a difference</small><b class="${g.flagged ? "dr-c" : "cr-c"}">${g.flagged}</b></div></div>
      <div class="card" style="overflow-x:auto"><table class="gt"><thead><tr><th>Month</th><th class="n">Books tax</th><th class="n">GSTR-1 tax</th><th class="n">GSTR-3B tax</th><th class="n">Books ITC</th><th class="n">3B ITC</th><th class="n">2B ITC</th><th></th></tr></thead><tbody>${rows.map((r) => { const k = G.checkMonth(r, set).overall; return `<tr class="tap" data-gg="gomon" data-p="${h(r.period)}"><td>${h(lbl(r.period))}</td><td class="n">${c(r.books && r.books.tax)}</td><td class="n">${c(r.g1 && r.g1.tax)}</td><td class="n">${c(r.g3b && r.g3b.tax)}</td><td class="n">${c(r.books && r.books.itc)}</td><td class="n">${c(r.g3b && r.g3b.itc)}</td><td class="n">${c(r.g2b && r.g2b.itc)}</td><td>${stPill(k)}</td></tr>${r.flags.length ? `<tr><td colspan="8" class="dim">${r.flags.map((f) => h(f.text)).join(" · ")}</td></tr>` : ""}`; }).join("") || `<tr><td colspan="8" class="dim">No months to show yet.</td></tr>`}</tbody></table></div>
      <div class="exb"><button class="btn" data-gg="csv" type="button">Excel</button></div>`;
  }
  /* ---------------- ITC match ---------------- */
  function tItc(g, set) {
    const rows = g.rows.filter((r) => (r.books && r.books.itc) || r.g3b || r.g2b);
    return `<div class="dim">Credit in your books, the credit you claimed in GSTR-3B, and the credit your suppliers' returns allow in GSTR-2B.</div><div class="card" style="overflow-x:auto"><table class="gt"><thead><tr><th>Month</th><th class="n">Books</th><th class="n">Claimed (3B)</th><th class="n">Available (2B)</th><th class="n">3B minus 2B</th><th></th></tr></thead><tbody>${rows.map((r) => { const c = G.checkMonth(r, set).d88, f = (v) => (v == null ? '<span class="dim">·</span>' : Math.round(v).toLocaleString("en-IN")); return `<tr><td>${h(lbl(r.period))}</td><td class="n">${f(r.books && r.books.itc)}</td><td class="n">${f(r.g3b && r.g3b.itc)}</td><td class="n">${f(r.g2b && r.g2b.itc)}</td><td class="n">${c.state === "none" ? "·" : Math.round(c.diff).toLocaleString("en-IN")}</td><td>${stPill(c.state)}</td></tr>`; }).join("") || `<tr><td colspan="6" class="dim">Add GSTR-3B and GSTR-2B files to compare.</td></tr>`}</tbody></table></div>
      ${X.note("Matching each supplier invoice against GSTR-2B is in the GST tab, under 2B match.")}`;
  }

  /* ---------------- notices register ---------------- */
  const NST = [["open", "Open"], ["ready", "Reply ready"], ["replied", "Replied"], ["closed", "Closed"]];
  function notices(d) {
    const T = today(), list = d.notices.slice().sort((a, b) => ((a.due || "9") < (b.due || "9") ? -1 : 1)), q = GX.nq.toLowerCase();
    const shown = list.filter((n) => (GX.nf === "all" || n.status === GX.nf) && (!q || [n.type, n.ref, n.period, n.status].join(" ").toLowerCase().includes(q)));
    const cnt = (s) => list.filter((n) => n.status === s).length, e = GX.ned;
    return `<h3 id="gg_notices" style="margin-top:18px">GST notices</h3><div class="exb" style="justify-content:flex-end"><button class="btn" data-gg="nadd" type="button">＋ Add notice</button></div>
      ${e ? noticeForm(e) : ""}<input id="gg_q" placeholder="Search notices by type, reference, month or status…" value="${h(GX.nq)}">
      ${X.chips([["all", "All (" + list.length + ")"]].concat(NST.map(([k, n]) => [k, n + (cnt(k) ? " (" + cnt(k) + ")" : "")])), GX.nf, "data-ggnf")}
      <div class="card">${shown.map((n) => { const s = G.noticeState(n, T); return `<div class="rw tap" data-gg="nedit" data-id="${h(n.id)}"><div><b>${h(n.type)}</b> ${pill((NST.find((x) => x[0] === n.status) || [])[1] || n.status, n.status === "ready" ? "" : n.status === "open" ? "pay" : "rcv")}<small>${h(n.ref || "no reference")}${n.period ? " · " + h(lbl(n.period)) : ""}${n.received ? " · got it " + h(dmy(n.received)) : ""}${n.amount ? " · " + h(money(n.amount)) : ""}</small></div><div class="r">${s.open ? pill(s.text, s.tone === "pay" ? "pay" : "") : ""}</div></div>`; }).join("") || `<div class="rw"><div class="hint">${list.length ? "No notice matches." : "No notices recorded."}</div></div>`}</div>`;
  }
  function noticeForm(n) {
    return `<div class="card" style="padding:12px;margin:8px 0"><b>${n.id ? "Change notice" : "Add notice"}</b><div class="row2"><label>Type${sel("nt_t", G.NOTICE_TYPES.map((x) => [x, x]), n.type || "DRC-01C")}</label><label>Reference number<input id="nt_r" value="${h(n.ref || "")}"></label></div>
      <div class="row2"><label>For month<input type="month" id="nt_p" value="${h(n.period || "")}"></label><label>Amount in the notice ₹<input id="nt_a" inputmode="decimal" value="${h(n.amount || "")}"></label></div>
      <div class="row2"><label>Received on<input type="date" id="nt_d" value="${h(n.received || today())}"></label><label>Reply due (blank = usual for the type)<input type="date" id="nt_u" value="${h(n.due || "")}"></label></div>
      <div class="row2"><label>Status${sel("nt_s", NST, n.status || "open")}</label><label>Note<input id="nt_n" value="${h(n.note || "")}"></label></div>
      <div class="exb"><button class="btn" data-gg="ncancel" type="button">Cancel</button>${n.id ? `<button class="btn" data-gg="ndel" data-id="${h(n.id)}" type="button">Delete</button>` : ""}<button class="btn primary" data-gg="nsave" data-id="${h(n.id || "")}" type="button">Save notice</button></div></div>`;
  }

  /* ---------------- actions ---------------- */
  document.addEventListener("input", (e) => { if (e.target.id === "gg_q") { GX.nq = e.target.value; A.rerender(true); } });
  document.addEventListener("change", async (e) => {
    const t = e.target; if (!t.dataset || !t.dataset.ggfile || !t.closest("#v-guard")) return;
    const files = [...t.files]; let added = [], bad = ""; const copy = [];
    for (const f of files) { try { const r = F.parseReturn(await f.text()); if (!r.period) throw new Error("no return period in the file"); copy.push(r); added.push(`${KN[r.kind]} ${lbl(r.period)}`); } catch (er) { bad = (f.name || "file") + ": " + er.message; } }
    if (!copy.length) { GX.err = bad || "No file was added."; GX.msg = ""; KEEP = true; A.rerender(); return; }
    await commit((x) => { x.returns = x.returns || {}; const arr = x.returns[co()] = x.returns[co()] || []; copy.forEach((r) => { const i = arr.findIndex((y) => y.kind === r.kind && y.period === r.period); if (i >= 0) arr[i] = r; else arr.push(r); }); }, "Added " + added.join(", ") + (bad ? ". Not added: " + bad : "") + ". Tap Run checks.");
  });
  document.addEventListener("click", async (e) => {
    const t = e.target.closest("[data-ggtab],[data-ggnf],[data-gg]"); if (!t || !t.closest("#v-guard")) return; const ds = t.dataset; if (t.tagName === "A") e.preventDefault();
    if (ds.ggtab) { GX.tab = ds.ggtab; A.rerender(); return; } if (ds.ggnf) { GX.nf = ds.ggnf; A.rerender(); return; }
    const a = ds.gg, d = GX.doc;
    if (a === "mon") { GX.period = shift(GX.period, Number(ds.n)); GX.how = ""; A.rerender(); return; }
    if (a === "gomon") { GX.period = ds.p; GX.tab = "checks"; A.rerender(); return; }
    if (a === "run") { GX.checked = Date.now(); GX.msg = "Checked again with the books as loaded. Tap Refresh at the top to reload the books from Tally first."; A.rerender(); return; }
    if (a === "how") { GX.how = GX.how === ds.k ? "" : ds.k; A.rerender(); return; }
    if (a === "bell") { const el = document.getElementById("gg_notices"); if (el) el.scrollIntoView({ behavior: "smooth" }); return; }
    if (a === "settings") { GX.set = !GX.set; A.rerender(); return; }
    if (a === "resetset") { await commit((x) => { x.settings = {}; }, "Usual limits restored."); return; }
    if (a === "saveset") { const s = { tol: num("gs_t"), c88Limit: num("gs_c1"), c88Pct: num("gs_c2"), d88Limit: num("gs_d1"), d88Pct: num("gs_d2"), booksLimit: num("gs_b1"), booksPct: num("gs_b2") }; await commit((x) => { if (Object.values(s).some((v) => v < 0)) throw new Error("Limits cannot be negative."); if (s.c88Pct > 100 || s.d88Pct > 100 || s.booksPct > 100) throw new Error("A percent cannot be more than 100."); x.settings = s; }, "Limits saved."); return; }
    if (a === "flag") { const k = ds.k + "|" + GX.period; await commit((x) => { if (x.flags[k]) delete x.flags[k]; else x.flags[k] = today(); }, ""); return; }
    if (a === "rm") { if (!confirm("Remove this return from Desk? The file on your computer is not touched.")) return; await commit((x) => { const arr = (x.returns || {})[co()] || []; x.returns[co()] = arr.filter((y) => !(y.kind === ds.k && y.period === GX.period)); }, "Removed."); GX.doc.returns[co()] = (GX.doc.returns[co()] || []); A.ls.set("adm_gg_" + (S.company || ""), (A.ls.get("adm_gg_" + (S.company || ""), []) || []).filter((y) => !(y.kind === ds.k && y.period === GX.period))); A.rerender(); return; }
    if (a === "nadd") { GX.ned = {}; A.rerender(); return; } if (a === "ncancel") { GX.ned = null; A.rerender(); return; }
    if (a === "nedit") { GX.ned = Object.assign({}, d.notices.find((n) => n.id === ds.id)); A.rerender(); return; }
    if (a === "ndel") { if (!confirm("Delete this notice?")) return; if (await commit((x) => { x.notices = x.notices.filter((n) => n.id !== ds.id); }, "Notice deleted.")) { GX.ned = null; A.rerender(); } return; }
    if (a === "nsave") {
      const o = { type: val("nt_t"), ref: val("nt_r"), period: val("nt_p"), amount: num("nt_a"), received: val("nt_d"), due: val("nt_u"), status: val("nt_s"), note: val("nt_n") }, id = ds.id;
      if (await commit((x) => { if (!o.received) throw new Error("Add the date you received it."); if (o.due && o.due < o.received) throw new Error("The reply date is before the date you received it."); if (!o.due) o.due = G.defaultDue(o.type, o.received); if (x.notices.some((n) => n.id !== id && o.ref && n.ref === o.ref && n.type === o.type)) throw new Error("This notice is already in the register."); const i = x.notices.findIndex((n) => n.id === id); if (i >= 0) x.notices[i] = Object.assign({}, x.notices[i], o); else x.notices.push(Object.assign({ id: "n" + Math.random().toString(36).slice(2, 8), by: S.user || "" }, o)); }, "Notice saved.")) { GX.ned = null; A.rerender(); } return;
    }
    if (a === "csv") { const g = F.guard(booksRows(), filedList(), G.sets(d.settings).tol); A.csv("gst-guard", ["Month", "Books tax", "GSTR-1 tax", "GSTR-3B tax", "Books ITC", "GSTR-3B ITC", "GSTR-2B ITC", "Differences"], g.rows.map((r) => [r.period, r.books ? r.books.tax : "", r.g1 ? r.g1.tax : "", r.g3b ? r.g3b.tax : "", r.books ? r.books.itc : "", r.g3b ? r.g3b.itc : "", r.g2b ? r.g2b.itc : "", r.flags.map((f) => f.text).join(" | ")])); return; }
    if (a === "capdf") {
      const set = G.sets(d.settings), g = F.guard(booksRows().filter((r) => r.month <= today().slice(0, 7)), filedList(), set.tol), nm = (S.company || "").replace(/</g, ""), f = (v) => (v == null ? "·" : Math.round(v).toLocaleString("en-IN"));
      X.printDoc(`<div class="pdoc"><h2>GST Guard: ${h(nm)}</h2><div class="dim">${h(D.fy ? D.fy.label : "")} · printed ${h(dmy(today()))}. Checks to look at before the portal does. Not advice.</div><table class="gt"><thead><tr><th>Month</th><th class="n">Books tax</th><th class="n">GSTR-1</th><th class="n">GSTR-3B</th><th class="n">Books ITC</th><th class="n">3B ITC</th><th class="n">2B ITC</th><th>Result</th></tr></thead><tbody>${g.rows.map((r) => { const k = G.checkMonth(r, set).overall; return `<tr><td>${h(lbl(r.period))}</td><td class="n">${f(r.books && r.books.tax)}</td><td class="n">${f(r.g1 && r.g1.tax)}</td><td class="n">${f(r.g3b && r.g3b.tax)}</td><td class="n">${f(r.books && r.books.itc)}</td><td class="n">${f(r.g3b && r.g3b.itc)}</td><td class="n">${f(r.g2b && r.g2b.itc)}</td><td>${{ match: "Matches", small: "Small gap", big: "Big gap", none: "Not checked" }[k]}</td></tr>`; }).join("")}</tbody></table><h3>GST notices</h3><table class="gt"><thead><tr><th>Type</th><th>Reference</th><th>Month</th><th>Received</th><th>Reply due</th><th>Status</th><th class="n">Amount</th></tr></thead><tbody>${d.notices.map((n) => `<tr><td>${h(n.type)}</td><td>${h(n.ref || "")}</td><td>${h(n.period || "")}</td><td>${h(n.received ? dmy(n.received) : "")}</td><td>${h(n.due ? dmy(n.due) : "")}</td><td>${h((NST.find((x) => x[0] === n.status) || [])[1] || "")}</td><td class="n">${n.amount ? Math.round(n.amount).toLocaleString("en-IN") : ""}</td></tr>`).join("") || `<tr><td colspan="7">None recorded.</td></tr>`}</tbody></table></div>`);
    }
  });
})();
