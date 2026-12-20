/* Credit and debit notes, delivery challan, stock journal. One screen with four tabs. Nothing here posts without a review step.
   Notes reverse a bill on the same ledgers, a challan prints (and can go to Tally as a Delivery Note), a stock journal moves stock between items. */
(() => {
  "use strict";
  const A = window.AD, X = window.__ext, { h, S, D, C, money, today, dmy, VIEWS } = A, E = window.Entries, $ = A.$;
  const TABS = [["credit", "Credit note"], ["debit", "Debit note"], ["challan", "Challan"], ["sj", "Stock journal"]];
  const RANK = { viewer: 0, staff: 1, accountant: 2, owner: 3 };
  const rank = () => (S.cloud ? (RANK[S.role] == null ? 0 : RANK[S.role]) : 3);
  const blank = () => ({ item: "", qty: "", rate: "" });
  const NV = { tab: "", err: "", msg: "", prev: null, f: {}, g: { it: [blank()], use: [blank()], made: [blank()] } };
  const allowed = () => TABS.filter(([k]) => (k === "challan" ? rank() >= 1 : rank() >= 2));
  const val = (id) => (($("#" + id) || {}).value || "").trim();
  const nextDc = () => "DC-" + String((Number(A.ls.get("adm_dc", 0)) || 0) + 1).padStart(4, "0");
  const bumpDc = (no) => { const m = /^DC-(\d+)$/.exec(no || ""); if (m) A.ls.set("adm_dc", Math.max(Number(A.ls.get("adm_dc", 0)) || 0, Number(m[1]))); };
  const unitOf = (n) => { const it = (D.stock || []).find((x) => x.name === n); return it ? it.unit : ""; };
  const qtyOf = (n) => { const it = (D.stock || []).find((x) => x.name === n); return it ? it.qty : null; };
  const rowsOf = (g) => NV.g[g].filter((r) => r.item && Number(r.qty) > 0).map((r) => ({ item: r.item, qty: Number(r.qty), rate: Number(r.rate) || 0, unit: unitOf(r.item) }));

  A.loaders.mvch = async () => { try { await A.loadStock(); } catch { /* stock list is optional */ } };

  function sync() {
    if (!$("#nv_form")) return;
    const f = NV.f[NV.tab] = NV.f[NV.tab] || {};
    document.querySelectorAll("#nv_form [data-f]").forEach((el) => { f[el.dataset.f] = el.type === "checkbox" ? el.checked : el.value; });
    for (const g of Object.keys(NV.g)) NV.g[g].forEach((r, i) => { const a = $("#nv_" + g + "_item" + i); if (a) { r.item = a.value.trim(); r.qty = val("nv_" + g + "_qty" + i); r.rate = val("nv_" + g + "_rate" + i); } });
  }
  const fv = (k, d) => { const f = NV.f[NV.tab] || {}; return f[k] == null ? d : f[k]; };
  const partyList = (kind) => { const rows = (D.ledgers && D.ledgers.rows) || []; const ok = rows.filter((r) => new RegExp(kind).test(r.kind)); return (ok.length ? ok : rows).map((r) => r.name); };
  const dl = (id, arr) => `<datalist id="${id}">${arr.map((x) => `<option value="${h(x)}">`).join("")}</datalist>`;

  const itemRows = (g, withRate) => `<div class="stk">${NV.g[g].map((r, i) => `<div class="row2 stkrow" style="align-items:end"><label>Item<input id="nv_${g}_item${i}" list="nv_stk" value="${h(r.item)}" placeholder="Item name" autocapitalize="off"></label>
      <div class="row2"><label>Qty<input id="nv_${g}_qty${i}" inputmode="decimal" value="${h(r.qty)}"></label>${withRate ? `<label>Rate<input id="nv_${g}_rate${i}" inputmode="decimal" value="${h(r.rate)}"></label>` : ""}</div>
      ${NV.g[g].length > 1 ? `<button class="btn" type="button" data-x="nvdel" data-g="${g}" data-i="${i}">Remove</button>` : ""}</div>`).join("")}
    <button class="btn" type="button" data-x="nvadd" data-g="${g}" style="margin-top:6px">+ Add item</button></div>`;

  function formHtml() {
    const t = NV.tab, d = fv("date", today());
    const stk = dl("nv_stk", (D.stock || []).map((x) => x.name));
    if (t === "credit" || t === "debit") {
      const cr = t === "credit", inter = !!fv("inter", false);
      return `${stk}${dl("nv_party", partyList(cr ? "debtor" : "creditor"))}${dl("nv_led", (S.ledgers || []).map((l) => l.name))}
      <div class="dim">${cr ? "A credit note reverses a sale: the customer owes less. Use it for returns and price corrections." : "A debit note reverses a purchase: you owe the supplier less. Use it when you send goods back."}</div>
      <div class="row2"><label>Date<input type="date" data-f="date" value="${h(d)}"></label><label>${cr ? "Credit" : "Debit"} note no.<input data-f="no" value="${h(fv("no", ""))}"></label></div>
      <label>${cr ? "Customer" : "Supplier"} (ledger)<input data-f="party" list="nv_party" value="${h(fv("party", ""))}" autocapitalize="off"></label>
      <label>Against invoice no. (optional)<input data-f="against" value="${h(fv("against", ""))}"></label>
      <label>${cr ? "Sales" : "Purchase"} ledger<input data-f="led" list="nv_led" value="${h(fv("led", cr ? S.cfg.salesLedger : S.cfg.localLedger))}" autocapitalize="off"></label>
      <details class="stk" ${NV.g.it.some((r) => r.item) ? "open" : ""}><summary>Goods came back / went back (optional, moves stock)</summary>${itemRows("it", true)}</details>
      <div class="row2"><label>Amount before GST ₹<input data-f="amt" inputmode="decimal" value="${h(fv("amt", ""))}" placeholder="0.00"></label><label>GST %<select data-f="rate">${[0, 5, 12, 18, 28].map((g) => `<option ${String(fv("rate", "18")) === String(g) ? "selected" : ""}>${g}</option>`).join("")}</select></label></div>
      <label class="chk"><input type="checkbox" data-f="inter" ${inter ? "checked" : ""}> Interstate (IGST)</label>
      <label>Reason / narration<input data-f="narr" value="${h(fv("narr", ""))}" placeholder="e.g. 10 bags returned, damaged"></label>`;
    }
    if (t === "challan") {
      return `${stk}${dl("nv_party", partyList("debtor"))}
      <div class="dim">A challan goes with the goods before the invoice. Print it for the driver. You can also record it in Tally as a Delivery Note.</div>
      <div class="row2"><label>Date<input type="date" data-f="date" value="${h(d)}"></label><label>Challan no.<input data-f="no" value="${h(fv("no", nextDc()))}"></label></div>
      <label>Customer (ledger)<input data-f="party" list="nv_party" value="${h(fv("party", ""))}" autocapitalize="off"></label>
      <label>Deliver to (name and address)<textarea data-f="ship" rows="2">${h(fv("ship", ""))}</textarea></label>
      <div class="row2"><label>Vehicle no.<input data-f="veh" value="${h(fv("veh", ""))}" autocapitalize="characters"></label><label>Driver / phone<input data-f="drv" value="${h(fv("drv", ""))}"></label></div>
      <h3 style="margin:10px 0 4px">Goods</h3>${itemRows("it", true)}
      <label class="chk"><input type="checkbox" data-f="rates" ${fv("rates", false) ? "checked" : ""}> Show rates and values on the printed challan</label>
      <label>Remarks<input data-f="narr" value="${h(fv("narr", ""))}"></label>`;
    }
    return `${stk}
      <div class="dim">A stock journal moves stock without a sale or purchase: for example cement bags used and plastered area made, or loose stock packed into boxes. Items must already exist in Tally.</div>
      <div class="row2"><label>Date<input type="date" data-f="date" value="${h(d)}"></label><label>Reference (optional)<input data-f="no" value="${h(fv("no", ""))}"></label></div>
      <h3 style="margin:10px 0 4px">Stock used (goes out)</h3>${itemRows("use", false)}
      <h3 style="margin:10px 0 4px">Stock made (comes in)</h3>${itemRows("made", true)}
      <label>Narration<input data-f="narr" value="${h(fv("narr", ""))}"></label>`;
  }

  VIEWS.mvch = () => {
    const tabs = allowed(); if (!tabs.length) return `<div class="dim">Your role cannot make these entries.</div>`;
    if (!tabs.some(([k]) => k === NV.tab)) NV.tab = tabs[0][0];
    const t = NV.tab, cr = t === "credit" || t === "debit";
    return `<h3 style="font-size:20px;color:var(--tx);margin:6px 0 2px">Notes, challan and stock journal</h3>
      ${X.chips(tabs, t, "data-nvtab")}${X.err(NV.err)}${X.ok(NV.msg)}
      <div id="nv_form" class="card" style="padding:12px">${formHtml()}</div>
      ${NV.prev ? previewHtml() : ""}
      <div class="exb">${t === "challan" ? `<button class="btn" type="button" data-x="nvprint">Print challan</button>` : ""}<button class="btn primary" type="button" data-x="nvrev">${t === "challan" ? "Review for Tally" : "Review"}</button></div>
      ${X.note(cr ? "Ledgers must already exist in Tally. The note is sent only after you review it. It reverses the bill on the same ledgers, so GST goes the opposite way." : t === "challan" ? "The printed challan works without Tally. Posting it as a Delivery Note needs delivery notes switched on in TallyPrime (F11, Inventory features)." : "Stock Journal needs the items to exist in Tally with the same names.")}`;
  };

  const lineRow = (l) => `<div class="hrow"><span>${l.drCr === "dr" ? "Dr" : "Cr"} · ${h(l.ledger)}</span><b>${money(l.amount)}</b></div>`;
  function previewHtml() {
    const p = NV.prev;
    return `<div class="card" style="padding:12px;border:2px solid var(--acc)"><b>${h(p.title)}</b>${p.lines ? p.lines.map(lineRow).join("") : ""}${(p.rows || []).map((r) => `<div class="hrow"><span>${h(r.k)}</span><b>${h(r.v)}</b></div>`).join("")}
      ${(p.warn || []).map((w) => `<div class="warn">${h(w)}</div>`).join("")}
      <div class="row2"><button class="btn" type="button" data-x="nvcancel">Change</button><button class="btn primary" type="button" data-x="nvsend">${S.dry ? "Dry run (not sent)" : "Send to Tally"}</button></div></div>`;
  }

  /* ---- build + validate ---- */
  async function freshDup(type, no, date) {
    const d = (n) => new Date(Date.parse(date + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
    try { return C.parseVouchers(await A.api(C.vouchersReq(S.company, d(-45), d(45)))).some((x) => x.type === type && (String(x.number) === no || x.reference === no)); } catch { return null; }
  }
  function build() {
    sync(); const t = NV.tab, f = NV.f[t] || {}, date = f.date || today(), warn = [];
    if (t === "credit" || t === "debit") {
      const party = (f.party || "").trim(), no = (f.no || "").trim(), items = rowsOf("it");
      if (!party) throw new Error("Choose the " + (t === "credit" ? "customer" : "supplier") + ".");
      if (!no) throw new Error("Enter the note number.");
      let taxable = Math.round((parseFloat(f.amt) || 0) * 100) / 100;
      if (items.length) { const sum = Math.round(items.reduce((a, i) => a + i.qty * i.rate, 0) * 100) / 100; if (!taxable) taxable = sum; }
      if (!(taxable > 0)) throw new Error("Enter the amount before GST.");
      const o = { kind: t, date, party, taxable, rate: Number(f.rate) || 0, inter: !!f.inter, noteNo: no, against: (f.against || "").trim(), ledger: (f.led || "").trim(), narration: (f.narr || "").trim(), items };
      const v = E.noteVoucher(o, S.cfg), type = v.type;
      const need = [...new Set(v.lines.map((l) => l.ledger))].filter((n) => !S.set.has(n));
      if (need.length) throw new Error("Not in Tally: " + need.join(", ") + ". Create the ledger in Tally first.");
      const dup = (D.vouchers || []).find((x) => x.type === type && (String(x.number) === no || x.reference === no));
      if (dup) throw new Error(`${type} ${no} is already in Tally.`);
      if (o.against) { const bill = (D.vouchers || []).find((x) => /^(sales|purchase)/i.test(x.type) && (String(x.number) === o.against || x.reference === o.against)); if (!bill) warn.push("Invoice " + o.against + " was not found in the loaded books. Check the number."); }
      if (items.length) for (const i of items) if (!(D.stock || []).some((s) => s.name === i.item)) throw new Error('"' + i.item + '" is not a stock item in Tally.');
      return { v, meta: { party, amount: v.total, ref: no, date }, xml: () => C.voucherXml(v, S.company), title: `${type} ${no}: ${money(v.total)}`, lines: v.lines, warn, type };
    }
    if (t === "challan") {
      const party = (f.party || "").trim(), no = (f.no || "").trim(), items = rowsOf("it");
      if (!party) throw new Error("Choose the customer.");
      if (!no) throw new Error("Enter the challan number.");
      if (!items.length) throw new Error("Add at least one item with a quantity.");
      if (!S.set.has(party)) throw new Error('"' + party + '" is not a ledger in Tally.');
      for (const i of items) if (!(D.stock || []).some((s) => s.name === i.item)) throw new Error('"' + i.item + '" is not a stock item in Tally.');
      for (const i of items) { const have = qtyOf(i.item); if (have != null && have < i.qty) warn.push(`${i.item}: Tally shows ${have} in stock, you are sending ${i.qty}.`); }
      const o = { date, party, reference: no, vehicle: (f.veh || "").trim(), narration: [(f.narr || "").trim(), f.ship ? "Deliver to: " + f.ship.replace(/\s+/g, " ").trim() : ""].filter(Boolean).join(" · ").slice(0, 240), items };
      const val_ = items.reduce((a, i) => a + i.qty * i.rate, 0);
      return { meta: { party, amount: val_, ref: no, date }, xml: () => C.deliveryNoteXml(o, S.company), title: `Delivery Note ${no} to ${party}`, rows: items.map((i) => ({ k: i.item, v: i.qty + (i.unit ? " " + i.unit : "") })), warn, type: "Delivery Note", o };
    }
    const out = rowsOf("use"), inn = rowsOf("made");
    if (!out.length) throw new Error("Add the stock that was used.");
    if (!inn.length) throw new Error("Add the stock that was made.");
    for (const i of out.concat(inn)) if (!(D.stock || []).some((s) => s.name === i.item)) throw new Error('"' + i.item + '" is not a stock item in Tally.');
    for (const i of out) { const have = qtyOf(i.item); if (have != null && have < i.qty) warn.push(`${i.item}: Tally shows ${have} in stock, you are using ${i.qty}.`); }
    const o = { date, reference: (f.no || "").trim(), narration: (f.narr || "Stock journal").trim().slice(0, 240), out, in: inn };
    return { meta: { party: "", amount: inn.reduce((a, i) => a + i.qty * i.rate, 0), ref: o.reference, date }, xml: () => C.stockJournalXml(o, S.company), title: "Stock journal on " + dmy(date), rows: out.map((i) => ({ k: "Used · " + i.item, v: String(i.qty) })).concat(inn.map((i) => ({ k: "Made · " + i.item, v: String(i.qty) }))), warn, type: "Stock Journal" };
  }

  function challanHtml() {
    sync(); const f = NV.f.challan || {}, items = rowsOf("it"), b = A.biz(), co = b.name || A.coName(), rates = !!f.rates;
    if (!items.length) throw new Error("Add at least one item.");
    const tot = items.reduce((a, i) => a + i.qty * i.rate, 0);
    return `<div class="printdoc"><h2 style="margin:0">${h(co)}</h2><div>${h(b.address || "")}${b.phone ? " · " + h(b.phone) : ""}${b.gstin ? " · GSTIN " + h(b.gstin) : ""}</div>
      <h3 style="text-align:center;letter-spacing:2px;margin:14px 0">DELIVERY CHALLAN</h3>
      <table style="width:100%;margin-bottom:8px"><tr><td>Challan no: <b>${h(f.no || "")}</b></td><td style="text-align:right">Date: <b>${h(dmy(f.date || today()))}</b></td></tr>
      <tr><td colspan="2">To: <b>${h(f.party || "")}</b></td></tr>${f.ship ? `<tr><td colspan="2">Deliver to: ${h(f.ship).replace(/\n/g, "<br>")}</td></tr>` : ""}
      <tr><td>Vehicle: ${h(f.veh || "")}</td><td style="text-align:right">Driver: ${h(f.drv || "")}</td></tr></table>
      <table class="mx" style="width:100%;border-collapse:collapse" border="1" cellpadding="6"><tr><th>#</th><th style="text-align:left">Item</th><th>Qty</th>${rates ? "<th>Rate</th><th>Value</th>" : ""}</tr>
      ${items.map((i, n) => `<tr><td>${n + 1}</td><td>${h(i.item)}</td><td style="text-align:right">${i.qty}${i.unit ? " " + h(i.unit) : ""}</td>${rates ? `<td style="text-align:right">${money(i.rate)}</td><td style="text-align:right">${money(i.qty * i.rate)}</td>` : ""}</tr>`).join("")}
      ${rates ? `<tr><td colspan="4" style="text-align:right"><b>Total</b></td><td style="text-align:right"><b>${money(tot)}</b></td></tr>` : ""}</table>
      ${f.narr ? `<p>Remarks: ${h(f.narr)}</p>` : ""}<p style="font-size:12px">Goods sent for delivery, not a tax invoice. Please check the goods and sign.</p>
      <table style="width:100%;margin-top:40px"><tr><td>Prepared by</td><td style="text-align:center">Driver</td><td style="text-align:right">Received by (name, sign, date)</td></tr></table></div>`;
  }

  document.addEventListener("click", async (e) => {
    const tb = e.target.closest("[data-nvtab]");
    if (tb) { sync(); NV.tab = tb.dataset.nvtab; NV.prev = null; NV.err = ""; NV.msg = ""; A.rerender(); return; }
    const b = e.target.closest("[data-x^='nv']"); if (!b) return; const d = b.dataset.x;
    if (d === "nvadd") { sync(); NV.g[b.dataset.g].push(blank()); A.rerender(); return; }
    if (d === "nvdel") { sync(); NV.g[b.dataset.g].splice(Number(b.dataset.i), 1); A.rerender(); return; }
    if (d === "nvcancel") { NV.prev = null; A.rerender(); return; }
    if (d === "nvprint") { try { const html = challanHtml(); NV.err = ""; X.printDoc(html); bumpDc((NV.f.challan || {}).no); } catch (er) { NV.err = er.message; A.rerender(); } return; }
    if (d === "nvrev") {
      NV.err = ""; NV.msg = ""; b.disabled = true;
      try {
        NV.prev = build();
        if (/Note$/.test(NV.prev.type)) { const dup = await freshDup(NV.prev.type, NV.prev.meta.ref, NV.prev.meta.date); if (dup) { NV.prev = null; throw new Error(`${NV.tab === "credit" ? "Credit" : "Debit"} note ${(NV.f[NV.tab] || {}).no} is already in Tally.`); } if (dup === null) NV.prev.warn.push("Could not check Tally for a duplicate. Make sure this note is not already booked."); }
      } catch (er) { NV.prev = null; NV.err = er.message; }
      A.rerender(); return;
    }
    if (d === "nvsend") {
      let p; try { p = build(); } catch (er) { NV.err = er.message; NV.prev = null; A.rerender(); return; }
      b.disabled = true;
      try {
        const res = await A.queue(p.type, p.meta, p.xml());
        NV.msg = res && res.pending ? "Sent for approval." : S.dry ? "Dry run: nothing was sent to Tally." : "Sent to Tally.";
        if (NV.tab === "challan") bumpDc(p.meta.ref);
        NV.f[NV.tab] = {}; NV.g = { it: [blank()], use: [blank()], made: [blank()] }; NV.prev = null; NV.err = "";
      } catch (er) { NV.err = er.message; }
      A.rerender();
    }
  });

  /* ====================================================== Backup schedule card, shown inside Integrations (owner only) */
  const BK = { d: null, err: "", msg: "", busy: false };
  const prevLoad = A.loaders.integ;
  A.loaders.integ = async () => {
    if (prevLoad) await prevLoad();
    if (rank() >= 3) { try { BK.d = await A.apiJ("/api/backup"); BK.err = ""; } catch (e) { BK.d = null; BK.err = e.message; } }
  };
  const prevInteg = VIEWS.integ;
  VIEWS.integ = () => (prevInteg ? prevInteg() : "") + (rank() >= 3 ? backupCard() : "");
  function backupCard() {
    const d = BK.d, c = d ? d.cfg : {}, st = d ? d.state : {}, fl = d ? d.files : [];
    const when = (ts) => new Date(ts * 1000).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    return `<div class="card" style="padding:12px"><div class="hrow"><b>Daily books backup</b><span class="tb ${c.enabled ? "ok" : ""}">${c.enabled ? "On" : "Off"}</span></div>
      <div class="dim">Every day at the time you choose, Desk saves the ledgers, balances, stock items and this year's vouchers into a zip on this PC. This is a safety copy of your figures. It is not TallyPrime's own backup, so keep taking that too (Gateway of Tally, Alt+Y, Backup).</div>${X.err(BK.err)}${X.ok(BK.msg)}
      ${d ? `<label class="chk"><input type="checkbox" id="bk_en" ${c.enabled ? "checked" : ""}> Back up every day</label>
        <div class="row2"><label>Time<input type="time" id="bk_t" value="${h(c.time || "02:30")}"></label><label>Keep the last<input type="number" id="bk_k" min="1" max="60" value="${h(c.keep || 7)}"></label></div>
        <label>Folder on the PC (blank = Desk's own data folder)<input id="bk_f" value="${h(c.folder || "")}" placeholder="${h(d.folder)}" autocapitalize="off"></label>
        <div class="dim">Company: <b>${h(c.company || S.company || "none chosen")}</b>${c.company && S.company && c.company !== S.company ? ` (the company loaded now is ${h(S.company)})` : ""}. Tally must be open at that time.</div>
        <div class="row2"><button class="btn primary" type="button" data-x="bksave">Save</button><button class="btn" type="button" data-x="bkrun" ${d.running || BK.busy ? "disabled" : ""}>${d.running ? "Running…" : "Back up now"}</button></div>
        ${st.last_msg ? `<div class="dim" style="margin-top:6px">${h(st.last_msg)}</div>` : ""}
        ${fl.length ? `<div class="card" style="margin-top:8px">${fl.slice(0, 8).map((f) => `<div class="rw"><div>${h(f.name)}<small>${h(when(f.ts))} · ${(f.size / 1024).toFixed(0)} KB</small></div></div>`).join("")}</div><div class="dim">Files are in ${h(d.folder)} on your PC. Copy that folder to a pen drive or a cloud-synced folder as well.</div>` : ""}` : ""}</div>`;
  }
  async function bkReload() { try { BK.d = await A.apiJ("/api/backup"); } catch { /* keep the old view */ } A.rerender(); return BK.d; }
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-x='bksave'],[data-x='bkrun']"); if (!b) return; const d = b.dataset.x; BK.err = ""; BK.msg = "";
    const body = () => ({ enabled: !!($("#bk_en") || {}).checked, time: val("bk_t"), keep: Number(val("bk_k")) || 7, folder: val("bk_f"), company: (BK.d && BK.d.cfg.company) || S.company || "" });
    try {
      if (d === "bksave") { const bd = body(); if (bd.enabled || !bd.company) bd.company = S.company || bd.company; BK.d = await A.apiJ("/api/backup/save", bd); BK.msg = "Saved."; A.rerender(); return; }
      BK.busy = true; A.rerender();
      await A.apiJ("/api/backup/save", Object.assign(body(), { enabled: ($("#bk_en") || {}).checked && !!S.company, company: S.company || "" }));
      await A.apiJ("/api/backup/run", { company: S.company });
      BK.msg = "Backup started. It takes a minute.";
      for (let i = 0; i < 80; i++) { await new Promise((r) => setTimeout(r, 3000)); const x = await bkReload(); if (x && !x.running) break; }
    } catch (er) { BK.err = er.message; }
    BK.busy = false; A.rerender();
  });
})();
