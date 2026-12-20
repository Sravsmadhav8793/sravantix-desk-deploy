/* Dealers and warranty: parts imported from abroad, workshop assembly, sale-or-return to dealers, branch transfers, warranty claims with approvals.
   Desk keeps its own registers in the shared store "ev". Nothing here changes Tally unless you press "Send to Tally" on an assembly. */
(() => {
  "use strict";
  const A = window.AD, X = window.__ext, E = window.Ev; if (!A || !E) return;
  const { h, S, C, money, today, dmy, VIEWS } = A, $ = A.$;
  const RK = { viewer: 0, staff: 1, accountant: 2, owner: 3 };
  const rank = () => (RK[S.role] == null ? 3 : RK[S.role]);
  const who = () => ({ name: S.user || (S.cloud ? "" : "Owner"), role: S.role || "owner" });
  const TABS = [["home", "Overview"], ["parts", "Parts"], ["imp", "Imports"], ["asm", "Assembly"], ["dl", "Dealers"], ["wc", "Warranty"], ["set", "Settings"]];
  const EV = { doc: null, rev: 0, err: "", msg: "", sub: "home", wf: "all", open: "", prev: null, dlt: "send", lines: [{}, {}, {}], bom: [{}, {}], note: "" };
  const num = (id) => Number(String((($("#" + id) || {}).value) || "").replace(/[^\d.\-]/g, "")) || 0;
  const val = (id) => String((($("#" + id) || {}).value) || "").trim();
  const q0 = (n) => Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 });
  const sel = (id, opts, cur) => `<select id="${id}">${opts.map(([v, l]) => `<option value="${h(v)}" ${v === cur ? "selected" : ""}>${h(l)}</option>`).join("")}</select>`;
  const D0 = () => EV.doc;
  /* after a refused save or a check step the screen is drawn again: put back what was typed */
  let KEEP = false;
  const draft = (fn, root) => () => { const snap = {}; if (KEEP) document.querySelectorAll(`${root} input[id], ${root} select[id]`).forEach((el) => { snap[el.id] = el.type === "checkbox" ? el.checked : el.value; }); KEEP = false; const html = fn(); if (Object.keys(snap).length) setTimeout(() => { Object.entries(snap).forEach(([id, v]) => { const el = document.getElementById(id); if (!el) return; if (el.type === "checkbox") el.checked = v; else el.value = v; }); }, 0); return html; };

  async function load() {
    try { const r = await A.apiJ("/api/store/ev"); EV.rev = r.rev; EV.doc = Object.assign(E.blank(), r.doc && r.doc.v ? r.doc : {}); EV.err = ""; }
    catch (e) { EV.err = /404|not found/i.test(e.message) ? "This needs the latest PC connector. Update the connector files and restart it." : e.message; if (!EV.doc) EV.doc = E.blank(); }
  }
  A.loaders.ev = load;
  /* change a copy of the document; keep it only when the rules accept it and the save goes through */
  async function commit(fn, msg) {
    EV.err = ""; EV.msg = ""; const copy = JSON.parse(JSON.stringify(EV.doc));
    try { fn(copy); } catch (e) { EV.err = e.message; KEEP = true; A.rerender(); return false; }
    try { const r = await A.apiJ("/api/store/ev/save", { rev: EV.rev, doc: copy }); EV.rev = r.rev; EV.doc = copy; EV.msg = msg || "Saved."; return true; }
    catch (e) { EV.err = /409|Someone/.test(e.message) ? "Someone else saved first. Your change was not kept, please do it again." : e.message; KEEP = true; await load(); return false; }
    finally { A.rerender(); }
  }
  const itemName = (id) => (E.itemOf(D0(), id) || {}).name || id;
  const locName = (id) => (E.locOf(D0(), id) || {}).name || "Outside";
  const itemOpts = (kind) => D0().items.filter((i) => !kind || i.kind === kind || (kind === "kit" && i.kind === "vehicle")).map((i) => [i.id, i.name]);
  const locOpts = (kinds) => D0().locations.filter((l) => !kinds || kinds.includes(l.kind)).map((l) => [l.id, l.name]);
  const dateF = (id, v) => `<label>Date<input type="date" id="${id}" value="${h(v || today())}"></label>`;
  const head = (t, s) => `<h3 style="font-size:20px;color:var(--tx);margin:6px 0 2px">${t}</h3>${s ? `<div class="dim" style="margin:2px 0 8px">${s}</div>` : ""}`;
  const tile = (n, v, c) => `<div class="kpi"><small>${n}</small><b class="${c || ""}">${v}</b></div>`;
  const empty = (t) => `<div class="rw"><div class="hint">${t}</div></div>`;
  const pill = (t, c) => `<span class="lchip ${c || ""}" style="margin:0">${h(t)}</span>`;
  const sampleBanner = () => (D0().sample ? `<div class="banner" style="margin:8px 0;padding:10px 12px;border-radius:12px;background:rgba(245,158,11,.12);border:1px solid rgba(245,158,11,.4)"><b>SAMPLE business.</b> Every row here is made-up test data. Nothing is posted to Tally.${rank() >= 2 ? ` <a href="#" data-ev="unsample">Remove the sample</a>` : ""}</div>` : "");

  function vEv() {
    if (!EV.doc) return EV.err ? `<div class="warn bad">${h(EV.err)}</div>` : `<div class="dim">Loading…</div>`;
    const d = D0();
    const nav = X.chips(TABS.filter(([k]) => rank() >= 2 || !["set"].includes(k)), EV.sub, "data-evtab");
    const body = { home: sHome, parts: sParts, imp: sImp, asm: sAsm, dl: sDl, wc: sWc, set: sSet }[EV.sub] || sHome;
    return `${head(h(d.business.name || "Dealers and warranty"), "Imported parts, workshop assembly, dealer stock and warranty claims in one place.")}${sampleBanner()}${X.err(EV.err)}${X.ok(EV.msg)}${nav}${body(d)}`;
  }
  VIEWS.ev = draft(vEv, "#v-ev");

  /* ---------------- overview ---------------- */
  function sHome(d) {
    if (!d.items.length) return `<div class="card" style="padding:14px"><b>Start with a sample</b><div class="dim" style="margin:6px 0 10px">A sample business, "Voltra EV Motors": electric bikes and cars assembled in a workshop from parts imported from China, sent to dealers on sale-or-return, spares moved between dealer branches and given under warranty, with warranty claims in every stage. It is marked SAMPLE all over and never goes to Tally.</div>
      ${rank() >= 2 ? `<button class="btn primary" data-ev="loadsample" type="button">Load the sample business</button> <button class="btn" data-ev="tab" data-t="parts" type="button">Start my own, add parts</button>` : `<div class="dim">Ask the owner or an accountant to set this up.</div>`}</div>`;
    const map = E.stockMap(d), pos = E.dealerPosition(d, today()), W = E.warrantySummary(d);
    let inHouse = 0, dealerStock = 0; d.items.forEach((i) => { Object.entries(map[i.id] || {}).forEach(([l, q]) => { const loc = E.locOf(d, l); if (!loc || q <= 0) return; if (loc.kind === "dealer") dealerStock += q * (i.dealerPrice || 0); else if (loc.kind !== "quarantine") inHouse += q * (i.cost || 0); }); });
    const old = pos.filter((p) => p.age > 45), alerts = [];
    if (W.waiting) alerts.push(`${W.waiting} warranty ${W.waiting === 1 ? "claim is" : "claims are"} waiting for a decision.`);
    if (W.approvedNotIssued) alerts.push(`${W.approvedNotIssued} approved ${W.approvedNotIssued === 1 ? "claim needs" : "claims need"} the replacement given.`);
    old.forEach((p) => alerts.push(`${p.name}: stock on sale-or-return for ${p.age} days, ${p.held} pcs still with them.`));
    d.bom.forEach((b) => { const n = E.bomNeed(d, b.kit, 10, "main").filter((x) => x.short > 0); if (n.length) alerts.push(`Not enough parts to assemble 10 ${itemName(b.kit)}: short of ${n.map((x) => itemName(x.item)).join(", ")}.`); });
    return `<div class="kpis">${tile("Stock in your places (at cost)", money(inHouse))}${tile("With dealers (at dealer price)", money(dealerStock))}${tile("Claims waiting", W.waiting, W.waiting ? "dr-c" : "")}${tile("Warranty cost so far", money(W.cost))}</div>
      <h3>Needs a look</h3><div class="card">${alerts.map((a) => `<div class="rw"><div>${h(a)}</div></div>`).join("") || empty("All clear.")}</div>
      <h3>Recent movements</h3><div class="card">${d.moves.slice(-8).reverse().map(moveRow).join("") || empty("No movements yet.")}</div>`;
  }
  const MT = { import: "Imported", assy_use: "Used in assembly", assy_make: "Assembled", sor_issue: "Sent on sale-or-return", sor_sold: "Dealer sold", sor_return: "Dealer returned", transfer: "Transferred", warranty_issue: "Warranty replacement", warranty_return: "Defective received" };
  const moveRow = (m) => `<div class="rw"><div><b>${h(itemName(m.item))}</b> <span class="dim" style="margin:0">× ${q0(m.qty)}</span><small>${h(MT[m.type] || m.type)} · ${h(m.from ? locName(m.from) : "outside")} → ${h(m.to ? locName(m.to) : "outside")}${m.ref ? " · " + h(m.ref) : ""}</small></div><div class="r"><small>${h(dmy(m.date))}</small></div></div>`;

  /* ---------------- parts, spares and vehicles ---------------- */
  function sParts(d) {
    const map = E.stockMap(d), can = rank() >= 2;
    const rows = d.items.map((i) => { const m = map[i.id] || {}; let dealers = 0, house = 0; Object.entries(m).forEach(([l, q]) => { const loc = E.locOf(d, l); if (!loc) return; if (loc.kind === "dealer") dealers += q; else if (loc.kind !== "quarantine") house += q; }); return `<div class="rw"><div><b>${h(i.name)}</b> ${i.kind === "kit" ? pill("Kit") : ""}<small>${h(i.sku || i.id)} · cost ${money(i.cost || 0)} · dealer ${money(i.dealerPrice || 0)} · warranty ${i.warrantyMonths || 0} mo</small></div><div class="r"><b>${q0(house)}</b><small>with dealers ${q0(dealers)}</small></div></div>`; }).join("");
    return `<div class="card">${rows || empty("No parts yet.")}</div>
      ${can ? `<h3>Add a part, spare or vehicle</h3><div class="card" style="padding:12px"><div class="row2"><label>Name<input id="pt_n"></label><label>Type${sel("pt_k", [["part", "Part or spare"], ["vehicle", "Vehicle (assembled in the workshop)"], ["kit", "Kit (assembled in the workshop)"]], "part")}</label></div>
        <div class="row2"><label>Dealer price ₹<input id="pt_d" inputmode="decimal"></label><label>MRP ₹<input id="pt_m" inputmode="decimal"></label></div><div class="row2"><label>Warranty (months)<input id="pt_w" inputmode="numeric" value="12"></label><label>HSN<input id="pt_h"></label></div>
        <button class="btn primary" data-ev="addpart" type="button">Add</button></div>
      <h3>Parts list of a vehicle or kit</h3><div class="card" style="padding:12px">${d.bom.map((b) => `<div class="rw"><div><b>${h(itemName(b.kit))}</b><small>${b.lines.map((l) => h(itemName(l.item)) + " × " + l.qty).join(", ")}${b.labour ? " · labour " + money(b.labour) + " a kit" : ""}</small></div></div>`).join("")}
        <label>Kit${sel("bm_k", itemOpts("kit"), "")}</label>${EV.bom.map((_, i) => `<div class="row2"><label>Part<select id="bm_i${i}"><option value=""></option>${itemOpts().map(([v, l]) => `<option value="${h(v)}">${h(l)}</option>`).join("")}</select></label><label>Qty per kit<input id="bm_q${i}" inputmode="decimal"></label></div>`).join("")}
        <label>Labour per kit ₹<input id="bm_l" inputmode="decimal"></label><div class="exb"><button class="btn" data-ev="bomrow" type="button">+ Line</button><button class="btn primary" data-ev="savebom" type="button">Save parts list</button></div></div>` : ""}`;
  }

  /* ---------------- imports ---------------- */
  const impLines = () => EV.lines.map((_, i) => ({ item: val("il_i" + i), qty: num("il_q" + i), fcy: num("il_p" + i) })).filter((l) => l.item || l.qty || l.fcy);
  const impObj = () => ({ date: val("im_d") || today(), supplier: val("im_s"), country: val("im_c"), invoice: val("im_n"), cur: val("im_cur") || "USD", rate: num("im_r"), duty: num("im_du"), freight: num("im_fr"), other: num("im_ot"), lines: impLines() });
  function sImp(d) {
    const can = rank() >= 2, P = EV.prev && EV.prev.calc ? EV.prev : null;
    return `<div class="card">${d.imports.slice().reverse().map((m) => `<div class="rw"><div><b>${h(m.supplier)}</b> ${m.sample ? pill("Sample") : ""}<small>${h(dmy(m.date))} · ${h(m.invoice || "no invoice no.")} · ${m.lines.map((l) => h(itemName(l.item)) + " × " + l.qty).join(", ")}</small></div><div class="r"><b>${money(m.landed)}</b><small>landed</small></div></div>`).join("") || empty("No imports yet.")}</div>
      ${can ? `<h3>New import</h3><div class="card" style="padding:12px"><div class="row2">${dateF("im_d")}<label>Supplier<input id="im_s"></label></div><div class="row2"><label>Country<input id="im_c" placeholder="China"></label><label>Invoice no.<input id="im_n"></label></div>
        <div class="row2"><label>Currency<input id="im_cur" value="USD"></label><label>Rate to ₹<input id="im_r" inputmode="decimal" placeholder="84.20"></label></div>
        ${EV.lines.map((_, i) => `<div class="row2" style="grid-template-columns:2fr 1fr 1fr"><label>Part<select id="il_i${i}"><option value=""></option>${itemOpts("part").concat(itemOpts("kit")).map(([v, l]) => `<option value="${h(v)}">${h(l)}</option>`).join("")}</select></label><label>Qty<input id="il_q${i}" inputmode="decimal"></label><label>Price (foreign)<input id="il_p${i}" inputmode="decimal"></label></div>`).join("")}
        <div class="row2" style="grid-template-columns:1fr 1fr 1fr"><label>Customs duty ₹<input id="im_du" inputmode="decimal"></label><label>Freight ₹<input id="im_fr" inputmode="decimal"></label><label>Other ₹<input id="im_ot" inputmode="decimal"></label></div>
        <div class="exb"><button class="btn" data-ev="implrow" type="button">+ Line</button><button class="btn" data-ev="impcheck" type="button">Check landed cost</button></div>
        ${P ? `<div class="card" style="padding:10px;margin:8px 0"><b>Landed cost</b>${P.calc.lines.map((l) => `<div class="rw"><div>${h(itemName(l.item))} × ${l.qty}<small>goods ${money(l.inr)} + share of charges ${money(l.share)}</small></div><div class="r"><b>${money(l.unitCost)}</b><small>each</small></div></div>`).join("")}<div class="rw"><div><b>Total landed</b></div><div class="r"><b>${money(P.calc.total)}</b></div></div><button class="btn primary" data-ev="impsave" type="button">Save import</button></div>` : ""}</div>${X.note("Customs duty and freight are shared over the lines by their value in rupees. The import adds to your stock and updates the average cost of each part. Booking the purchase in Tally is still done in Entry.")}` : ""}`;
  }

  /* ---------------- assembly ---------------- */
  function sAsm(d) {
    const can = rank() >= 2, P = EV.prev && EV.prev.asm;
    return `${can && d.bom.length ? `<div class="card" style="padding:12px"><b>Assemble vehicles</b><div class="row2">${dateF("as_d")}<label>Kit${sel("as_k", d.bom.map((b) => [b.kit, itemName(b.kit)]), P ? P.kit : "")}</label></div><label>How many<input id="as_q" inputmode="decimal" value="${P ? P.qty : ""}"></label>
        <div class="exb"><button class="btn" data-ev="ascheck" type="button">Check parts</button>${P && !P.short ? `<button class="btn primary" data-ev="asbuild" type="button">Assemble</button>` : ""}</div>
        ${P ? `<div class="card" style="padding:8px;margin-top:8px">${P.need.map((n) => `<div class="rw"><div>${h(itemName(n.item))}<small>need ${q0(n.need)} · have ${q0(n.have)}</small></div><div class="r">${n.short ? `<b class="dr-c">short ${q0(n.short)}</b>` : `<b class="cr-c">ok</b>`}</div></div>`).join("")}</div>` : ""}</div>` : can ? empty("Add a kit and its parts list under Parts first.") : ""}
      <h3>Assembled so far</h3><div class="card">${d.builds.slice().reverse().map((b) => `<div class="rw"><div><b>${h(itemName(b.kit))}</b> × ${q0(b.qty)} ${b.sample ? pill("Sample") : ""}<small>${h(dmy(b.date))} · parts ${money(b.partsCost)} + labour ${money(b.labour)} · ${money(b.unitCost)} each</small></div><div class="r">${b.sample ? `<small>sample</small>` : b.sentAt ? `<small>In Tally</small>` : can ? `<button class="btn" data-ev="asend" data-id="${h(b.id)}" type="button">Send to Tally</button>` : ""}</div></div>`).join("") || empty("Nothing assembled yet.")}</div>
      ${X.note("Assembly takes the parts out of the main warehouse and puts the finished vehicles in. \"Send to Tally\" posts a stock journal and needs the parts and the kit to exist as stock items in Tally with the same names. Check it in a test company first.")}`;
  }

  /* ---------------- dealers: sale-or-return, sold, returned, transfers ---------------- */
  function sDl(d) {
    const pos = E.dealerPosition(d, today()), t = EV.dlt, branches = locOpts(["dealer"]), anyLoc = locOpts(["main", "workshop", "dealer"]);
    const form = t === "transfer"
      ? `<div class="row2"><label>From${sel("dl_f", anyLoc, "main")}</label><label>To${sel("dl_t", anyLoc, branches[0] ? branches[0][0] : "")}</label></div>`
      : t === "send" ? `<label>Dealer branch${sel("dl_t", branches, "")}</label>` : `<label>Dealer branch${sel("dl_f", branches, "")}</label>`;
    return `${pos.map((p) => `<div class="card" style="padding:12px;margin:8px 0"><div class="hrow" style="padding:0"><b>${h(p.name)}</b>${p.age > 90 ? pill("Oldest " + p.age + " days", "pay") : p.age > 45 ? pill("Oldest " + p.age + " days", "") : p.held ? pill("Oldest " + p.age + " days", "rcv") : ""}</div>
        <div class="dim" style="margin:4px 0">Sent ${q0(p.issued)} · sold ${q0(p.sold)} (${money(p.soldValue)}) · returned ${q0(p.returned)} · holding ${q0(p.held)} worth ${money(p.heldValue)}</div>
        ${p.branches.map((b) => `<div class="rw"><div><b>${h(b.name)}</b><small>${b.held.map((x) => h(itemName(x.item)) + " × " + q0(x.qty)).join(", ") || "nothing held"}</small></div><div class="r">${money(b.value)}</div></div>`).join("")}</div>`).join("") || empty("No dealers yet. Add one below.")}
      ${rank() >= 1 && branches.length ? `<h3>Record a movement</h3><div class="card" style="padding:12px">${X.chips([["send", "Send on sale-or-return"], ["sold", "Dealer sold"], ["return", "Dealer returned"], ["transfer", "Transfer"]], t, "data-evdl")}
        <div class="row2">${dateF("dl_d")}<label>Part${sel("dl_i", itemOpts(), "")}</label></div>${form}<div class="row2"><label>Qty<input id="dl_q" inputmode="decimal"></label><label>${t === "sold" ? "Dealer price ₹ (blank = list)" : "Reference"}<input id="dl_r" ${t === "sold" ? 'inputmode="decimal"' : ""}></label></div><button class="btn primary" data-ev="dlsave" type="button">Save</button></div>` : ""}
      ${rank() >= 2 ? `<h3>Add a dealer</h3><div class="card" style="padding:12px"><div class="row2"><label>Dealer<input id="de_n"></label><label>City<input id="de_c"></label></div><label>First branch name<input id="de_b" placeholder="Main showroom"></label><button class="btn primary" data-ev="adddealer" type="button">Add dealer</button>
        ${d.dealers.length ? `<hr style="border:0;border-top:1px solid var(--line2);margin:12px 0"><label>Add a branch to${sel("br_d", d.dealers.map((x) => [x.id, x.name]), "")}</label><label>Branch name<input id="br_n"></label><button class="btn" data-ev="addbranch" type="button">Add branch</button>` : ""}</div>` : ""}
      <h3>History</h3><div class="card">${d.moves.filter((m) => /sor_|transfer/.test(m.type)).slice(-25).reverse().map(moveRow).join("") || empty("No dealer movements yet.")}</div>
      <div class="exb"><button class="btn" data-ev="dlcsv" type="button">Excel</button></div>
      ${X.note("Stock sent on sale-or-return stays yours, at your cost, until the dealer reports it sold. Branches of one dealer can pass stock between themselves. Moving between two dealers goes back through the warehouse. These are Desk's own registers: invoice the dealer's sales in Entry.")}`;
  }

  /* ---------------- warranty ---------------- */
  const SC = { raised: "", review: "", approved: "rcv", rejected: "pay", issued: "rcv", closed: "" };
  const wf = [["all", "All"], ["raised", "Raised"], ["review", "In review"], ["approved", "Approved"], ["issued", "Replacement given"], ["rejected", "Rejected"], ["closed", "Closed"]];
  function claimCard(d, c) {
    const iw = E.inWarranty(d, c), end = E.warrantyEnd(d, c), open = EV.open === c.id;
    const btn = (a, label, cls) => { const bad = E.canAct(d, c, a, who()); return bad ? `<button class="btn" disabled title="${h(bad)}" type="button">${label}</button><small class="dim" style="display:block;margin:2px 0">${h(bad)}</small>` : `<button class="btn ${cls || ""}" data-ev="cact" data-a="${a}" data-id="${h(c.id)}" type="button">${label}</button>`; };
    const acts = { raised: ["review", "approve", "reject"], review: ["approve", "reject"], approved: ["issue"], issued: ["receive", "close"], rejected: ["close"], closed: [] }[c.status];
    let from = "";
    if (c.status === "approved") { const map = E.stockMap(d), opts = d.locations.filter((l) => l.kind !== "quarantine" && ((map[c.item] || {})[l.id] || 0) >= c.qty).map((l) => [l.id, l.name + " (" + q0(map[c.item][l.id]) + ")"]); from = opts.length ? `<label>Give the replacement from${sel("cl_f", opts, opts[0][0])}</label>` : `<div class="warn">No place has ${q0(c.qty)} of this part. Assemble or import more first.</div>`; }
    return `<div class="card" style="padding:12px;margin:8px 0"><div class="hrow tap" data-ev="copen" data-id="${h(c.id)}" style="padding:0;cursor:pointer"><div><b>${h(c.no)}</b> ${pill(E.STATUS[c.status], SC[c.status])} ${c.sample ? pill("Sample") : ""}<div class="dim" style="margin:2px 0">${h(itemName(c.item))} × ${q0(c.qty)} · ${h((E.dealerOf(d, c.dealer) || {}).name || "")}${c.customer ? " · " + h(c.customer) : ""}</div></div><div class="r"><b>${money(c.amount)}</b><small>${h(dmy(c.date))}</small></div></div>
      ${open ? `<div style="margin-top:8px"><div class="dim">${h(c.fault)}</div><div class="dim">Vehicle ${h(c.vin || "—")} · sold ${h(dmy(c.soldOn))}${c.km ? " · " + q0(c.km) + " km" : ""} · ${iw === null ? "warranty not set for this part" : iw ? `<b class="cr-c">in warranty until ${h(dmy(end))}</b>` : `<b class="dr-c">out of warranty since ${h(dmy(end))}</b>`}</div>
        <div style="margin:8px 0">${c.history.map((x) => `<div class="rw"><div><b>${h(x.action)}</b>${x.note ? `<small>${h(x.note)}</small>` : ""}</div><div class="r"><small>${h(x.by)} · ${h(dmy(x.at))}</small></div></div>`).join("")}</div>
        ${acts.length ? `${from}<label>Note ${c.status === "raised" || c.status === "review" ? "(needed to reject)" : "(optional)"}<input id="cl_n"></label><div class="exb">${acts.map((a) => btn(a, { review: "Start review", approve: "Approve", reject: "Reject", issue: "Give replacement", receive: "Defective part received", close: "Close" }[a], a === "approve" || a === "issue" ? "primary" : "")).join("")}</div>` : ""}</div>` : ""}</div>`;
  }
  function sWc(d) {
    const W = E.warrantySummary(d), list = d.claims.filter((c) => EV.wf === "all" || c.status === EV.wf).slice().reverse(), dl = d.dealers.map((x) => [x.id, x.name]);
    const bi = Object.entries(W.byItem).sort((a, b) => b[1].cost - a[1].cost);
    return `<div class="kpis">${tile("Waiting for a decision", W.waiting, W.waiting ? "dr-c" : "")}${tile("Approved, replacement pending", W.approvedNotIssued)}${tile("Defective parts to receive", W.awaitingPart)}${tile("Replacement cost", money(W.cost))}</div>
      ${X.chips(wf, EV.wf, "data-evwf")}${list.map((c) => claimCard(d, c)).join("") || `<div class="card">${empty("No claims here.")}</div>`}
      ${rank() >= 1 && dl.length && d.items.length ? `<h3>New claim</h3><div class="card" style="padding:12px"><div class="row2">${dateF("nc_d")}<label>Dealer${sel("nc_dl", dl, "")}</label></div>
        <div class="row2"><label>Branch${sel("nc_b", [["", "—"]].concat(locOpts(["dealer"])), "")}</label><label>Customer<input id="nc_c"></label></div><div class="row2"><label>Vehicle no. / VIN<input id="nc_v"></label><label>Km run<input id="nc_k" inputmode="numeric"></label></div>
        <div class="row2"><label>Part${sel("nc_i", itemOpts(), "")}</label><label>Qty<input id="nc_q" inputmode="decimal" value="1"></label></div><label>Sold to the customer on<input type="date" id="nc_s"></label><label>What is wrong<input id="nc_f"></label>
        <button class="btn primary" data-ev="newclaim" type="button">Raise claim</button></div>` : ""}
      ${bi.length ? `<h3>Warranty cost by part</h3><div class="card">${bi.map(([id, v]) => `<div class="rw"><div><b>${h(itemName(id))}</b><small>${v.claims} ${v.claims === 1 ? "claim" : "claims"} · ${q0(v.qty)} pcs</small></div><div class="r"><b>${money(v.cost)}</b></div></div>`).join("")}</div>` : ""}
      <div class="exb"><button class="btn" data-ev="wccsv" type="button">Excel</button></div>
      ${X.note(`A claim is raised by a dealer or staff, decided by an accountant or the owner, and never by the person who raised it. Claims above ${money(d.settings.approvalLimit)} and parts out of warranty need the owner. The replacement leaves your stock at cost. Approvals are checked on this screen, so give people the right login role.`)}`;
  }

  /* ---------------- settings ---------------- */
  function sSet(d) {
    return `<div class="card" style="padding:12px"><label>Business name<input id="st_n" value="${h(d.business.name)}"></label><label>Warranty claims above this need the owner ₹<input id="st_l" inputmode="decimal" value="${h(d.settings.approvalLimit)}"></label><button class="btn primary" data-ev="saveset" type="button">Save</button></div>
      ${d.sample ? "" : `<div class="dim" style="margin-top:10px">To try the screens, <a href="#" data-ev="resetsample">replace this with the sample business</a>. This erases what is here.</div>`}`;
  }

  /* ---------------- actions ---------------- */
  const slug = (n) => String(n).toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 8) + Math.random().toString(36).slice(2, 5);
  document.addEventListener("click", async (e) => {
    const t = e.target.closest("[data-evtab],[data-evdl],[data-evwf],[data-ev]"); if (!t || !t.closest("#v-ev")) return;
    const ds = t.dataset; if (t.tagName === "A") e.preventDefault();
    if (ds.evtab) { EV.sub = ds.evtab; EV.prev = null; EV.err = ""; EV.msg = ""; A.rerender(); return; }
    if (ds.evdl) { EV.dlt = ds.evdl; A.rerender(); return; }
    if (ds.evwf) { EV.wf = ds.evwf; A.rerender(); return; }
    const a = ds.ev, d = D0(), today_ = today();
    if (a === "tab") { EV.sub = ds.t; A.rerender(); return; }
    if (a === "copen") { EV.open = EV.open === ds.id ? "" : ds.id; A.rerender(); return; }
    if (a === "loadsample" || a === "resetsample") { if (a === "resetsample" && !confirm("This erases what is in Dealers and warranty and loads the sample. Continue?")) return; await commit((x) => { Object.keys(x).forEach((k) => delete x[k]); Object.assign(x, E.sample(today_)); }, "Sample business loaded. It is marked SAMPLE and is not in Tally."); EV.sub = "home"; A.rerender(); return; }
    if (a === "unsample") { if (!confirm("Remove the sample business and all its sample records?")) return; await commit((x) => { Object.keys(x).forEach((k) => delete x[k]); Object.assign(x, E.blank()); }, "Sample removed."); return; }
    if (a === "addpart") { const n = val("pt_n"); await commit((x) => { if (!n) throw new Error("Give the part a name."); if (x.items.some((i) => i.name.toLowerCase() === n.toLowerCase())) throw new Error("A part with this name already exists."); x.items.push({ id: slug(n), sku: "", name: n, unit: "pcs", kind: val("pt_k") || "part", cost: 0, dealerPrice: num("pt_d"), mrp: num("pt_m"), warrantyMonths: num("pt_w"), hsn: val("pt_h") }); }, "Part added."); return; }
    if (a === "bomrow") { EV.bom.push({}); A.rerender(); return; }
    if (a === "savebom") { const kit = val("bm_k"), lines = EV.bom.map((_, i) => ({ item: val("bm_i" + i), qty: num("bm_q" + i) })).filter((l) => l.item && l.qty > 0), lab = num("bm_l"); await commit((x) => { if (!kit) throw new Error("Add a kit first, then its parts."); if (!lines.length) throw new Error("Add at least one part."); if (lines.some((l) => l.item === kit)) throw new Error("A kit cannot contain itself."); const i = x.bom.findIndex((b) => b.kit === kit); const b = { id: i >= 0 ? x.bom[i].id : "B" + (x.bom.length + 1), kit, labour: lab, lines }; if (i >= 0) x.bom[i] = b; else x.bom.push(b); }, "Parts list saved."); return; }
    if (a === "implrow") { EV.lines.push({}); A.rerender(); return; }
    if (a === "impcheck") { try { const o = impObj(); const calc = E.landed(o); if (!o.supplier) throw new Error("Add the supplier."); if (!(o.rate > 0)) throw new Error("Add the exchange rate to rupees."); if (!calc.lines.length || calc.lines.some((l) => !l.item || !(l.qty > 0))) throw new Error("Each line needs a part and a quantity."); EV.prev = { calc, o }; EV.err = ""; } catch (er) { EV.err = er.message; EV.prev = null; } KEEP = true; A.rerender(); return; }
    if (a === "impsave") { const o = EV.prev && EV.prev.o; if (!o) return; if (await commit((x) => E.addImport(x, o), "Import saved. Stock and average cost are updated.")) { EV.prev = null; EV.lines = [{}, {}, {}]; A.rerender(); } return; }
    if (a === "ascheck") { try { const kit = val("as_k"), qty = num("as_q"); if (!kit) throw new Error("Pick a vehicle."); if (!(qty > 0)) throw new Error("How many vehicles?"); const need = E.bomNeed(d, kit, qty, "main"); EV.prev = { asm: { kit, qty, need, short: need.some((n) => n.short > 0), date: val("as_d") || today_ } }; EV.err = ""; } catch (er) { EV.err = er.message; EV.prev = null; } KEEP = true; A.rerender(); return; }
    if (a === "asbuild") { const p = EV.prev && EV.prev.asm; if (!p) return; if (await commit((x) => E.build(x, { date: val("as_d") || p.date, kit: p.kit, qty: p.qty }), "Assembled. Parts are used and the finished vehicles are in the main warehouse.")) { EV.prev = null; A.rerender(); } return; }
    if (a === "asend") {
      const b = d.builds.find((x) => x.id === ds.id); if (!b || b.sample) return; const bm = d.bom.find((x) => x.kit === b.kit); if (!bm) return;
      const out = bm.lines.map((l) => ({ item: itemName(l.item), qty: l.qty * b.qty, rate: (E.itemOf(d, l.item) || {}).cost || 0, unit: "pcs" })), inn = [{ item: itemName(b.kit), qty: b.qty, rate: b.unitCost, unit: "pcs" }];
      const o = { date: b.date, reference: b.id, narration: "Assembly " + b.id + " in workshop", out, in: inn };
      if (!confirm(`Send a stock journal to Tally for ${b.qty} × ${itemName(b.kit)}? The parts and the kit must exist as stock items in Tally with these exact names.`)) return;
      ds.id && (t.disabled = true);
      try { const res = await A.queue("Stock Journal", { party: "", amount: b.qty * b.unitCost, ref: b.id, date: b.date }, C.stockJournalXml(o, S.company)); await commit((x) => { const y = x.builds.find((z) => z.id === b.id); y.sentAt = today_; }, res && res.pending ? "Sent for approval." : S.dry ? "Dry run: nothing was sent to Tally." : "Sent to Tally."); }
      catch (er) { EV.err = er.message; A.rerender(); }
      return;
    }
    if (a === "dlsave") {
      const ty = EV.dlt, o = { date: val("dl_d") || today_, item: val("dl_i"), qty: num("dl_q"), from: val("dl_f"), to: val("dl_t"), ref: val("dl_r") };
      await commit((x) => { if (ty === "send") E.issueToDealer(x, { date: o.date, item: o.item, qty: o.qty, to: o.to, ref: o.ref }); else if (ty === "sold") E.dealerSold(x, { date: o.date, item: o.item, qty: o.qty, from: o.from, rate: o.ref ? Number(o.ref) : null }); else if (ty === "return") E.dealerReturn(x, { date: o.date, item: o.item, qty: o.qty, from: o.from, ref: o.ref }); else E.transfer(x, { date: o.date, item: o.item, qty: o.qty, from: o.from, to: o.to, ref: o.ref }); }, "Saved."); return;
    }
    if (a === "adddealer") { const n = val("de_n"); await commit((x) => { if (!n) throw new Error("Give the dealer a name."); const id = slug(n), lid = "l" + id, bn = val("de_b") || "Main showroom"; x.locations.push({ id: lid, name: n + ", " + bn, kind: "dealer", dealer: id }); x.dealers.push({ id, name: n, city: val("de_c"), branches: [lid] }); }, "Dealer added."); return; }
    if (a === "addbranch") { const did = val("br_d"), bn = val("br_n"); await commit((x) => { const dl = x.dealers.find((z) => z.id === did); if (!dl) throw new Error("Pick the dealer."); if (!bn) throw new Error("Give the branch a name."); const lid = "l" + slug(bn); x.locations.push({ id: lid, name: dl.name + ", " + bn, kind: "dealer", dealer: dl.id }); dl.branches.push(lid); }, "Branch added."); return; }
    if (a === "newclaim") { await commit((x) => E.newClaim(x, { date: val("nc_d") || today_, dealer: val("nc_dl"), branch: val("nc_b"), customer: val("nc_c"), vin: val("nc_v"), km: num("nc_k"), item: val("nc_i"), qty: num("nc_q"), soldOn: val("nc_s"), fault: val("nc_f") }, who()), "Claim raised."); return; }
    if (a === "cact") { const note = val("cl_n"), from = val("cl_f"); await commit((x) => E.claimAct(x, ds.id, ds.a, who(), { date: today_, note, from }), { review: "Review started.", approve: "Approved.", reject: "Rejected.", issue: "Replacement given and taken out of stock.", receive: "Defective part recorded.", close: "Claim closed." }[ds.a]); return; }
    if (a === "saveset") { await commit((x) => { x.business.name = val("st_n"); x.settings.approvalLimit = num("st_l"); }, "Saved."); return; }
    if (a === "dlcsv") { const P = E.dealerPosition(d, today_); A.csv("dealer-stock", ["Dealer", "Branch", "Part", "Qty held", "Value at dealer price"], P.flatMap((p) => p.branches.flatMap((b) => b.held.map((x) => [p.name, b.name, itemName(x.item), x.qty, x.value])))); return; }
    if (a === "wccsv") { A.csv("warranty-claims", ["Claim", "Date", "Status", "Dealer", "Customer", "Vehicle", "Part", "Qty", "Fault", "Sold on", "In warranty", "Cost", "Decided by"], d.claims.map((c) => [c.no, c.date, E.STATUS[c.status], (E.dealerOf(d, c.dealer) || {}).name, c.customer, c.vin, itemName(c.item), c.qty, c.fault, c.soldOn, E.inWarranty(d, c) === null ? "" : E.inWarranty(d, c) ? "Yes" : "No", c.cost || "", c.approver || ""])); }
  });
})();
