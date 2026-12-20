/* Screens that use the owner's own keys or small shared stores: Integrations, Ask AI, Capture, e-Invoice and e-Way, Production and OEE,
   Delivery-app payouts, Family investments. Nothing here posts to the portals. Keys are typed once and kept only on the owner's PC. */
(() => {
  "use strict";
  const A = window.AD, X = window.__ext, { h, S, D, C, R, money, lakh, today, dmy, VIEWS } = A, F = window.Fin, O = window.Ops, G = window.GstDoc, $ = A.$;
  const IN = { d: null, err: "", msg: "", wa: null, waErr: "" };
  const kindOf = (n) => { const r = D.ledgers && D.ledgers.rows.find((x) => x.name === n); return r ? r.kind : ""; };
  /* a voucher as a plain row: its party, and the amount on the party's line */
  const vRow = (v) => { const e = (v.entries || []).find((x) => /debtor|creditor/.test(kindOf(x.ledger))) || (v.entries || [])[0] || {}; return { date: v.date, type: v.type, number: v.number, party: /debtor|creditor/.test(kindOf(e.ledger)) ? e.ledger : "", amount: Math.abs(Number(e.amount) || 0), v }; };
  const jsonFile = (name, obj) => A.saveFile(name, new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" }));
  const stores = {};   // name -> { rev, doc }
  async function getStore(n) { try { stores[n] = await A.apiJ("/api/store/" + n); } catch (e) { stores[n] = stores[n] || { rev: 0, doc: {} }; stores[n].err = e.message; } return stores[n]; }
  async function putStore(n, doc) {
    const s = stores[n] || { rev: 0 };
    try { const r = await A.apiJ("/api/store/" + n + "/save", { rev: s.rev, doc }); stores[n] = { rev: r.rev, doc }; return true; }
    catch (e) { stores[n] = Object.assign(stores[n] || {}, { err: e.message }); await getStore(n); stores[n].err = /409|Someone/.test(e.message) ? "Someone else saved first. Your last change was not kept, please do it again." : e.message; return false; }
  }

  /* ====================================================== Integrations (keys) */
  A.loaders.integ = async () => {
    try { IN.d = await A.apiJ("/api/int"); IN.err = ""; } catch (e) { IN.err = e.message; }
    try { IN.wa = await A.apiJ("/api/wa/contacts"); IN.waErr = ""; } catch (e) { IN.wa = null; IN.waErr = /404|not found/i.test(e.message) ? "Needs the online (cloud) version of Desk." : e.message; }
  };
  const owner = () => A.S.role === "owner" || !A.S.role || A.S.role === "local";
  function vInteg() {
    if (!IN.d) return IN.err ? `<div class="warn bad">${h(IN.err)}</div>` : `<div class="dim">Loading…</div>`;
    const d = IN.d, ai = d.ai || {}, cl = d.call || {};
    const dot = (b) => `<span class="tb ${b ? "ok" : ""}">${b ? "Connected" : "Not connected"}</span>`;
    return `<h3 style="font-size:20px;color:var(--tx);margin:6px 0 2px">Integrations</h3><div class="dim">Keys are typed here once and saved only on your PC. They are never shown again and never sent to me.</div>${X.err(IN.err)}${X.ok(IN.msg)}
      <div class="card" style="padding:12px"><div class="hrow"><b>AI helper</b>${dot(ai.set)}</div><div class="dim">Used by Ask AI and Capture. Your own account, you pay the provider. When you ask, a summary of your books or the bill picture is sent to the provider you choose.</div>
        <div class="row2"><label>Provider<select id="ia_p"><option value="anthropic" ${ai.provider !== "openai" ? "selected" : ""}>Anthropic (Claude)</option><option value="openai" ${ai.provider === "openai" ? "selected" : ""}>OpenAI or compatible</option></select></label><label>Model<input id="ia_m" value="${h(ai.model || "")}" placeholder="leave empty for default"></label></div>
        <label>Server address (only if not the default)<input id="ia_b" value="${h(ai.base || "")}" placeholder="https://…"></label>
        <label>API key<input id="ia_k" type="password" autocomplete="off" placeholder="${ai.set ? "saved, type only to replace" : "paste your key"}"></label>
        <div class="row2"><button class="btn primary" data-x="isave" data-k="ai" type="button">Save</button>${ai.set ? `<button class="btn" data-x="iclear" data-k="ai" type="button">Remove key</button>` : "<div></div>"}</div></div>
      <div class="card" style="padding:12px"><div class="hrow"><b>Payment reminder calls</b>${dot(cl.set)}</div><div class="dim">A recorded voice call that tells a customer the pending amount. Uses your own Twilio account. Place calls only to customers who agreed to receive them (TRAI rules apply). The voice speaks English or Hindi; Telugu is not offered by the calling service.</div>
        <div class="row2"><label>Account SID<input id="ic_s" value="" placeholder="${cl.set ? "saved" : "AC…"}" autocomplete="off"></label><label>Auth token<input id="ic_t" type="password" autocomplete="off" placeholder="${cl.set ? "saved" : ""}"></label></div>
        <div class="row2"><label>Call from (your number)<input id="ic_f" value="${h(cl.from || "")}" placeholder="+1…"></label><label>Voice<select id="ic_l"><option value="en-IN" ${cl.lang !== "hi-IN" ? "selected" : ""}>English (India)</option><option value="hi-IN" ${cl.lang === "hi-IN" ? "selected" : ""}>Hindi</option></select></label></div>
        <label>Business name spoken in the call<input id="ic_n" value="${h((d.company || {}).name || "")}" placeholder="${h(X.coLabel())}"></label>
        <div class="row2"><button class="btn primary" data-x="isave" data-k="call" type="button">Save</button>${cl.set ? `<button class="btn" data-x="iclear" data-k="call" type="button">Remove</button>` : "<div></div>"}</div>
        ${(d.calls || []).length ? `<div class="card" style="margin-top:8px">${d.calls.slice(0, 8).map((c) => `<div class="rw"><div>${h(c.name)} · ${money(c.amount)}<small>${h(new Date(c.ts * 1000).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }))} · ${h(c.by)}${c.error ? " · " + h(c.error) : ""}</small></div><div class="r"><span class="tb ${c.status === "completed" ? "ok" : c.status === "failed" ? "bad" : "info"}">${h(c.status || "?")}</span>${c.sid && c.status !== "completed" && c.status !== "failed" ? ` <button class="btn" data-x="icheck" data-sid="${h(c.sid)}" type="button">Check</button>` : ""}</div></div>`).join("")}</div>` : ""}</div>
      <div class="card" style="padding:12px"><div class="hrow"><b>WhatsApp: customer asks for balance</b></div><div class="dim">When a customer you list here sends BALANCE to your WhatsApp business number, the reply tells them their balance. Others get no reply. Works on the online version once <b>"auto_reply": true</b> and <b>"business"</b> are set in the server's wa.json (see WHATSAPP.md). Needs your Meta WhatsApp account; keys stay on the server.</div>
        ${IN.waErr ? X.note(h(IN.waErr)) : `<div class="card">${(IN.wa || []).map((c) => `<div class="rw"><div><b>${h(c.ledger)}</b><small>${h(c.phone.slice(0, 3) + "*****" + c.phone.slice(-3))}</small></div><div class="r"><button class="btn" data-x="iwadel" data-p="${h(c.phone)}" type="button">✕</button></div></div>`).join("") || '<div class="rw"><div class="hint">Nobody added yet.</div></div>'}</div>
        <div class="row2"><label>Customer ledger<input id="iw_l" list="iw_dl" placeholder="start typing"></label><label>Their WhatsApp number<input id="iw_p" inputmode="tel"></label></div><datalist id="iw_dl">${(D.ledgers ? D.ledgers.rows : []).filter((r) => r.kind === "debtor").slice(0, 400).map((r) => `<option value="${h(r.name)}">`).join("")}</datalist>
        <label class="chk"><input type="checkbox" id="iw_c"> This customer agreed to receive WhatsApp messages from us</label><button class="btn" data-x="iwaadd" type="button">Add</button>`}</div>`;
  }
  VIEWS.integ = vInteg;

  /* ====================================================== Ask AI */
  const AI = { msgs: [], busy: false, err: "", set: null };
  A.loaders.ai = async () => { try { const d = await A.apiJ("/api/int"); AI.set = !!(d.ai && d.ai.set); AI.err = ""; } catch (e) { AI.set = null; AI.err = e.message; } };
  function aiContext() {
    const rows = D.ledgers ? D.ledgers.rows : [], f = (n) => Math.round(n).toLocaleString("en-IN"), cr = (r) => (r.closing > 0 ? "Cr " : "Dr ") + f(Math.abs(r.closing));
    const top = (kind, n) => rows.filter((r) => r.kind === kind && Math.abs(r.closing) > 0.5).sort((a, b) => Math.abs(b.closing) - Math.abs(a.closing)).slice(0, n).map((r) => `${r.name}: ${cr(r)}`).join("\n");
    const bal = rows.filter((r) => /cash|bank/.test(r.kind) || r.kind === "cash").slice(0, 15).map((r) => `${r.name}: ${cr(r)}`).join("\n");
    const sums = ["sales", "purchase", "income", "expense"].map((k) => `${k}: ${f(rows.filter((r) => r.nature === k).reduce((s, r) => s + Math.abs(r.closing - (r.opening || 0)), 0))}`).join(", ");
    const vs = (D.vouchers || []).slice(-30).map(vRow).map((r) => `${r.date} ${r.type} ${r.number || ""} ${r.party} ${f(r.amount)}`).join("\n");
    return `Company: ${A.coName()}\nToday: ${today()}\nFinancial year: ${D.fy || ""}\nTotals this year (approx): ${sums}\n\nCash and bank (Dr = money in hand):\n${bal}\n\nCustomers who owe (Dr):\n${top("debtor", 40)}\n\nSuppliers we owe (Cr):\n${top("creditor", 40)}\n\nLatest vouchers:\n${vs}`;
  }
  function vAi() {
    if (AI.set === false) return `<h3 style="font-size:20px;color:var(--tx);margin:6px 0 2px">Ask AI</h3><div class="card" style="padding:12px"><b>Not connected</b><div class="dim" style="margin:6px 0">Add your own AI key in Integrations to turn this on. The Ask box on Overview keeps working without it.</div><button class="btn primary" data-x="igo" data-v="integ" type="button">Open Integrations</button></div>`;
    return `<h3 style="font-size:20px;color:var(--tx);margin:6px 0 2px">Ask AI</h3><div class="dim">Questions about your books in your own words. A summary of your ledgers and the latest vouchers is sent to your AI provider with each question. It can read, never post or change anything. Check important figures in Tally.</div>${X.err(AI.err)}
      <div class="card" style="padding:10px">${AI.msgs.map((m) => `<div class="rw"><div><small>${m.role === "user" ? "You" : "AI"}</small>${h(m.content).replace(/\n/g, "<br>")}</div></div>`).join("") || '<div class="rw"><div class="hint">Try: Who owes me the most? Which suppliers should I pay first? What changed this month?</div></div>'}${AI.busy ? '<div class="rw"><div class="dim">Thinking…</div></div>' : ""}</div>
      <form id="aif" class="askrow"><input id="aiq" placeholder="Ask anything about your books" autocomplete="off"><button class="btn primary" type="submit" ${AI.busy ? "disabled" : ""}>Ask</button></form>${AI.msgs.length ? `<button class="btn" data-x="iaiclear" type="button">New chat</button>` : ""}`;
  }
  VIEWS.ai = vAi;

  /* a call-reminder button on every party page */
  const prevExtra = A.stExtra;
  A.stExtra = (name, x, kind) => {
    const base = prevExtra ? prevExtra(name, x, kind) : "";
    if (kind !== "debtor" || !x || !(Math.abs(x.closing || 0) > 0)) return base;
    return base + `<div class="card" style="padding:12px"><b>Reminder call</b><div class="dim" style="margin:4px 0 8px">A recorded voice call with the pending amount. Needs the calling account in Integrations.</div><div class="row2"><label>Their number<input id="cl_to" inputmode="tel"></label><label class="chk" style="align-self:end"><input type="checkbox" id="cl_ok"> They may be called</label></div><button class="btn" data-x="icall" data-n="${h(name)}" data-a="${Math.abs(x.closing)}" type="button">Place reminder call</button><div id="cl_msg" class="dim"></div></div>`;
  };

  document.addEventListener("submit", async (e) => {
    if (e.target.id !== "aif") return; e.preventDefault();
    const q = X.val("aiq"); if (!q || AI.busy) return;
    AI.msgs.push({ role: "user", content: q }); AI.busy = true; AI.err = ""; A.rerender();
    try { const r = await A.apiJ("/api/ai/chat", { messages: AI.msgs.slice(-8), context: aiContext() }); AI.msgs.push({ role: "assistant", content: r.text || "No answer." }); }
    catch (er) { AI.err = er.message; AI.msgs.pop(); }
    AI.busy = false; A.rerender();
  });
  document.addEventListener("click", async (e) => {
    const x = e.target.closest("[data-x]"), d = x ? x.dataset.x : ""; if (!x || !/^i[a-z]+$/.test(d)) return;
    const inPost = async (p, b, m) => { try { await A.apiJ(p, b); IN.err = ""; IN.msg = m; await A.loaders.integ(); } catch (er) { IN.err = er.message; IN.msg = ""; } A.rerender(); };
    if (d === "igo") return A.showView(x.dataset.v);
    if (d === "iaiclear") { AI.msgs = []; return A.rerender(); }
    if (d === "isave") {
      const k = x.dataset.k;
      const body = k === "ai" ? { ai: { provider: X.val("ia_p"), model: X.val("ia_m"), base: X.val("ia_b"), key: X.val("ia_k") } } : { call: { sid: X.val("ic_s"), token: X.val("ic_t"), from: X.val("ic_f"), lang: X.val("ic_l") }, company: { name: X.val("ic_n") } };
      return inPost("/api/int/save", body, "Saved on your PC.");
    }
    if (d === "iclear") { if (confirm("Remove this key from your PC?")) inPost("/api/int/save", { [x.dataset.k]: null }, "Removed."); return; }
    if (d === "icheck") { try { const r = await A.apiJ("/api/call/status?sid=" + encodeURIComponent(x.dataset.sid)); IN.msg = "Call status: " + r.status; await A.loaders.integ(); } catch (er) { IN.err = er.message; } return A.rerender(); }
    if (d === "iwaadd") { const l = X.val("iw_l"), p = X.val("iw_p"), c = $("#iw_c").checked; if (!l || !p) { IN.err = "Pick the ledger and enter the number."; return A.rerender(); } return inPost("/api/wa/contact", { ledger: l, phone: p, consent: c }, "Added."); }
    if (d === "iwadel") return inPost("/api/wa/contact", { phone: x.dataset.p, delete: true }, "Removed.");
    if (d === "icall") {
      const msg = $("#cl_msg"), to = X.val("cl_to"); if (!$("#cl_ok").checked) { msg.textContent = "Tick that they may be called."; return; } if (!to) { msg.textContent = "Enter their number."; return; }
      if (!confirm(`Place a recorded reminder call to ${x.dataset.n} (${to}) for Rs. ${Math.round(x.dataset.a)}?`)) return;
      msg.textContent = "Placing the call…";
      try { const r = await A.apiJ("/api/call/remind", { to, name: x.dataset.n, amount: Number(x.dataset.a), consent: true, business: X.coLabel() }); msg.textContent = "Call placed (" + r.status + "). Check the result in Integrations."; } catch (er) { msg.textContent = er.message; }
    }
  });

  /* ====================================================== Capture: photo of a bill -> purchase entry */
  const CP = { img: null, b64: "", mime: "image/jpeg", f: null, busy: false, err: "", msg: "", aiSet: null, name: "" };
  A.loaders.cap = async () => { try { const d = await A.apiJ("/api/int"); CP.aiSet = !!(d.ai && d.ai.set); } catch { CP.aiSet = null; } };
  function shrink(file) {
    return new Promise((res, rej) => {
      const im = new Image(), u = URL.createObjectURL(file);
      im.onload = () => { URL.revokeObjectURL(u); let w = 1280, q = 0.72, out = "";
        for (let i = 0; i < 4; i++) { const k = Math.min(1, w / Math.max(im.width, im.height)), c = document.createElement("canvas"); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); c.getContext("2d").drawImage(im, 0, 0, c.width, c.height); out = c.toDataURL("image/jpeg", q).split(",")[1]; if (out.length < 300000) break; w = Math.round(w * 0.75); q -= 0.08; }
        out.length < 330000 ? res(out) : rej(new Error("The picture is too detailed to send. Move closer to just the bill.")); };
      im.onerror = () => rej(new Error("That file is not a picture.")); im.src = u;
    });
  }
  const guess = (re, nat) => { const rows = (D.ledgers ? D.ledgers.rows : []).filter((x) => re.test(x.name) && (!nat || x.nature === nat)), pick = rows.find((x) => /^(c|s|i)gst$/i.test(x.name.trim())) || rows.find((x) => !/output|payable|on sales/i.test(x.name)) || rows[0]; return pick ? pick.name : ""; };
  function vCap() {
    const f = CP.f, rows = D.ledgers ? D.ledgers.rows : [], opt = (list, cur) => `<option value="">Choose…</option>` + list.map((n) => `<option ${n === cur ? "selected" : ""}>${h(n)}</option>`).join("");
    const purch = rows.filter((r) => r.nature === "purchase" || r.nature === "expense").map((r) => r.name), taxL = rows.filter((r) => /gst|tax/i.test(r.name) && /duties|taxes|current|expense|indirect/i.test(r.parent + " " + r.prim)).map((r) => r.name);
    return `<h3 style="font-size:20px;color:var(--tx);margin:6px 0 2px">Capture a bill</h3><div class="dim">Take a photo of a supplier's bill. ${CP.aiSet ? "Your AI reads it and fills the form. You check it, then send it." : "AI is not connected, so fill the form by hand. Add your key in Integrations to have it read for you."} Nothing is posted until you press Send.</div>${X.err(CP.err)}${X.ok(CP.msg)}
      <label class="btn primary" style="display:block;text-align:center;margin:8px 0">Take or choose a photo<input id="cp_file" type="file" accept="image/*" capture="environment" hidden></label>${CP.busy ? '<div class="dim">Reading the bill…</div>' : ""}
      ${CP.b64 ? `<img alt="Bill" src="data:image/jpeg;base64,${CP.b64}" style="max-width:100%;max-height:220px;border-radius:10px">` : ""}
      ${f ? `<div class="card" style="padding:12px"><b>Check the bill</b>${f.items && f.items.length ? `<div class="dim">${f.items.length} item${f.items.length === 1 ? "" : "s"} read: ${h(f.items.slice(0, 3).map((i) => i.desc).join(", "))}</div>` : ""}${f.ai && !f.check ? `<div class="warn">The amounts the AI read do not add up (taxable + taxes is not the total). Check each number against the bill.</div>` : ""}
        <label>Supplier<input id="cf_party" list="cf_dl" value="${h(f.party)}"></label><datalist id="cf_dl">${rows.filter((r) => r.kind === "creditor").slice(0, 500).map((r) => `<option value="${h(r.name)}">`).join("")}</datalist>
        <div class="row2"><label>Bill no.<input id="cf_no" value="${h(f.number)}"></label><label>Date<input type="date" id="cf_date" value="${h(f.date || today())}"></label></div>
        <div class="row2"><label>Taxable ₹<input id="cf_tx" inputmode="decimal" value="${f.taxable || ""}"></label><label>Total ₹<input id="cf_tot" inputmode="decimal" value="${f.total || ""}"></label></div>
        <div class="row2"><label>CGST ₹<input id="cf_c" inputmode="decimal" value="${f.cgst || ""}"></label><label>SGST ₹<input id="cf_s" inputmode="decimal" value="${f.sgst || ""}"></label></div><label>IGST ₹<input id="cf_i" inputmode="decimal" value="${f.igst || ""}"></label>
        <label>Purchase or expense ledger<select id="cf_pl">${opt(purch, f.pl || guess(/purchase/i, "purchase"))}</select></label>
        <div class="row2"><label>CGST ledger<select id="cf_cl">${opt(taxL, f.cl || guess(/cgst/i))}</select></label><label>SGST ledger<select id="cf_sl">${opt(taxL, f.sl || guess(/sgst/i))}</select></label></div><label>IGST ledger<select id="cf_il">${opt(taxL, f.il || guess(/igst/i))}</select></label>
        <label>Narration<input id="cf_n" value="${h(f.narration)}"></label>
        <div class="row2"><button class="btn" data-x="cpclear" type="button">Clear</button><button class="btn primary" data-x="cpsend" type="button">Send to Tally</button></div></div>` : (CP.b64 || CP.aiSet === false ? `<button class="btn" data-x="cpmanual" type="button">Fill by hand</button>` : "")}
      ${X.note("This makes a purchase bill: the supplier is credited, the purchase and tax ledgers are debited. For payment slips and other entries use Entry.")}`;
  }
  VIEWS.cap = vCap;
  const syncCap = () => { const f = CP.f; if (!f) return; Object.assign(f, { party: X.val("cf_party"), number: X.val("cf_no"), date: X.val("cf_date"), taxable: X.num("cf_tx"), total: X.num("cf_tot"), cgst: X.num("cf_c"), sgst: X.num("cf_s"), igst: X.num("cf_i"), pl: X.val("cf_pl"), cl: X.val("cf_cl"), sl: X.val("cf_sl"), il: X.val("cf_il"), narration: X.val("cf_n") }); };
  document.addEventListener("change", async (e) => {
    if (e.target.id !== "cp_file" || !e.target.files[0]) return;
    CP.err = ""; CP.msg = ""; CP.busy = true; CP.f = null; A.rerender();
    try {
      CP.b64 = await shrink(e.target.files[0]); CP.name = (e.target.files[0].name || "bill").replace(/[^\w.-]/g, "_");
      if (CP.aiSet) { const r = await A.apiJ("/api/ai/extract", { b64: CP.b64, mime: "image/jpeg" }); CP.f = Object.assign(r, { ai: true }); } else CP.f = { party: "", number: "", date: "", taxable: 0, total: 0, cgst: 0, sgst: 0, igst: 0, narration: "", items: [] };
    } catch (er) { CP.err = er.message; CP.f = CP.f || { party: "", number: "", date: "", taxable: 0, total: 0, cgst: 0, sgst: 0, igst: 0, narration: "", items: [] }; }
    CP.busy = false; A.rerender();
  });
  document.addEventListener("click", async (e) => {
    const x = e.target.closest("[data-x]"), d = x ? x.dataset.x : ""; if (!x || !/^cp[a-z]+$/.test(d)) return;
    if (d === "cpmanual") { CP.f = { party: "", number: "", date: "", taxable: 0, total: 0, cgst: 0, sgst: 0, igst: 0, narration: "", items: [] }; return A.rerender(); }
    if (d === "cpclear") { CP.f = null; CP.b64 = ""; CP.err = ""; CP.msg = ""; return A.rerender(); }
    if (d === "cpsend") {
      syncCap(); const f = CP.f; CP.err = ""; CP.msg = "";
      const r2 = (n) => Math.round(n * 100) / 100, tax = r2(f.cgst + f.sgst + f.igst), tot = r2(f.taxable + tax);
      try {
        if (!f.party) throw new Error("Choose the supplier.");
        if (!S.set.has(f.party)) throw new Error(`"${f.party}" is not a ledger in Tally yet. Create the supplier ledger in Tally first.`);
        if (!f.number) throw new Error("Enter the bill number.");
        if (!(f.taxable > 0)) throw new Error("Enter the taxable amount.");
        if (Math.abs(tot - f.total) > 1.01) throw new Error(`Taxable ${money(f.taxable)} + taxes ${money(tax)} = ${money(tot)}, but the total says ${money(f.total)}. Fix the numbers.`);
        if (!f.pl) throw new Error("Choose the purchase ledger.");
        if (f.cgst > 0 && !f.cl) throw new Error("Choose the CGST ledger."); if (f.sgst > 0 && !f.sl) throw new Error("Choose the SGST ledger."); if (f.igst > 0 && !f.il) throw new Error("Choose the IGST ledger.");
        const dup = (D.vouchers || []).map(vRow).find((r) => r.party === f.party && String(r.number).trim().toLowerCase() === f.number.toLowerCase() && /purchase/i.test(r.type)); if (dup) throw new Error(`Already booked: ${dup.type} ${dup.number} on ${dmy(dup.date)}.`);
        const lines = [{ ledger: f.party, drCr: "cr", amount: f.total }, { ledger: f.pl, drCr: "dr", amount: f.taxable }];
        if (f.cgst > 0) lines.push({ ledger: f.cl, drCr: "dr", amount: f.cgst }); if (f.sgst > 0) lines.push({ ledger: f.sl, drCr: "dr", amount: f.sgst }); if (f.igst > 0) lines.push({ ledger: f.il, drCr: "dr", amount: f.igst });
        const v = { type: "Purchase", date: f.date || today(), reference: f.number, narration: (f.narration || "Bill " + f.number + " (photo)").slice(0, 240), party: f.party, lines };
        const res = await A.queue("Purchase", { party: f.party, amount: f.total, ref: f.number, date: v.date }, C.voucherXml(v, S.company));
        try { if (CP.b64 && !S.dry) await fetch("/api/inbox/upload?cat=invoice&name=" + encodeURIComponent((f.party + "-" + f.number + ".jpg").replace(/[^\w.-]/g, "_")), { method: "POST", headers: { "X-PIN": S.pin }, body: new Blob([Uint8Array.from(atob(CP.b64), (c) => c.charCodeAt(0))], { type: "image/jpeg" }) }); } catch {}
        CP.msg = res && res.pending ? "Sent for approval." : S.dry ? "Dry run: nothing was sent to Tally." : "Sent to Tally."; CP.f = null; CP.b64 = "";
      } catch (er) { CP.err = er.message; }
      A.rerender();
    }
  });

  /* ====================================================== e-Invoice and e-Way Bill files */
  const EI = { seller: A.ls.get("adm_einv_seller", null), buyers: A.ls.get("adm_einv_buyers", {}), pick: "", doc: { no: "", date: "", typ: "INV", supply: "B2B" }, buyer: {}, items: [{ desc: "", hsn: "", qty: "1", unit: "NOS", rate: "", gst: "18", service: false }], tr: { mode: "1", distance: "", vehicleNo: "", vehicleType: "R", transporterId: "", transporterName: "", docNo: "", docDate: "" }, vTotal: 0, probs: null, msg: "", q: "" };
  const sellerDef = () => EI.seller || Object.assign({ gstin: (S.prof && S.prof.gstin) || "", name: A.biz().name || "", addr: A.biz().address || "", loc: "", pin: "", state: "" }, {});
  function vEinv() {
    const s = sellerDef(), b = EI.buyer, it = EI.items, inv = buildInv(), c = (() => { try { return G.compute(inv); } catch { return null; } })(), tot = c ? c.vals.TotInvVal : 0;
    const sales = (D.vouchers || []).map(vRow).filter((r) => /^sales/i.test(r.type) && (!EI.q || (r.party + r.number).toLowerCase().includes(EI.q.toLowerCase()))).sort((a, z) => (a.date < z.date ? 1 : -1)).slice(0, 25);
    return `<h3 style="font-size:20px;color:var(--tx);margin:6px 0 2px">e-Invoice and e-Way Bill</h3><div class="dim">Prepares the JSON files for the bulk upload tools on the government portals. You upload them yourself on the portal. Desk never signs in there and cannot generate the IRN or the e-way bill number.</div>${EI.msg ? X.ok(EI.msg) : ""}
      <details ${s.gstin && s.pin && s.addr ? "" : "open"}><summary class="hint">Your details (saved on this device)</summary><div class="card" style="padding:12px"><div class="row2"><label>Your GSTIN<input id="es_g" value="${h(s.gstin)}"></label><label>Legal name<input id="es_n" value="${h(s.name)}"></label></div><label>Address<input id="es_a" value="${h(s.addr)}"></label><div class="row2"><label>Place<input id="es_l" value="${h(s.loc)}"></label><label>PIN<input id="es_p" inputmode="numeric" value="${h(s.pin)}"></label></div><button class="btn" data-x="esave" type="button">Save my details</button></div></details>
      <h3>1. Pick a sales invoice</h3><input id="eq" placeholder="Search party or number" value="${h(EI.q)}"><div class="card">${sales.map((r) => `<div class="rw tap ${EI.pick === r.number ? "sel" : ""}" data-x="epick" data-n="${h(r.number)}"><div><b>${h(r.party || "?")}</b><small>${h(r.number)} · ${h(dmy(r.date))}</small></div><div class="r">${money(r.amount)}</div></div>`).join("") || '<div class="rw"><div class="hint">No sales vouchers loaded.</div></div>'}</div>
      <h3>2. Invoice and buyer</h3><div class="card" style="padding:12px"><div class="row2"><label>Invoice no.<input id="ed_no" value="${h(EI.doc.no)}"></label><label>Date<input type="date" id="ed_dt" value="${h(EI.doc.date)}"></label></div>
        <div class="row2"><label>Type<select id="ed_ty"><option value="INV" ${EI.doc.typ === "INV" ? "selected" : ""}>Invoice</option><option value="CRN" ${EI.doc.typ === "CRN" ? "selected" : ""}>Credit note</option><option value="DBN" ${EI.doc.typ === "DBN" ? "selected" : ""}>Debit note</option></select></label><label>Supply<select id="ed_su"><option value="B2B" ${EI.doc.supply === "B2B" ? "selected" : ""}>B2B</option><option value="SEZWP" ${EI.doc.supply === "SEZWP" ? "selected" : ""}>SEZ with payment</option><option value="SEZWOP" ${EI.doc.supply === "SEZWOP" ? "selected" : ""}>SEZ without payment</option><option value="EXPWP" ${EI.doc.supply === "EXPWP" ? "selected" : ""}>Export with payment</option><option value="EXPWOP" ${EI.doc.supply === "EXPWOP" ? "selected" : ""}>Export without payment</option></select></label></div>
        <label>Buyer GSTIN<input id="eb_g" value="${h(b.gstin || "")}"></label><label>Buyer name<input id="eb_n" value="${h(b.name || "")}"></label><label>Address<input id="eb_a" value="${h(b.addr || "")}"></label><div class="row2"><label>Place<input id="eb_l" value="${h(b.loc || "")}"></label><label>PIN<input id="eb_p" inputmode="numeric" value="${h(b.pin || "")}"></label></div></div>
      <h3>3. Items</h3>${it.map((x, i) => `<div class="qline"><label>Description<input id="ei_d${i}" value="${h(x.desc)}"></label><div class="row2"><label>HSN or SAC<input id="ei_h${i}" inputmode="numeric" value="${h(x.hsn)}"></label><label>GST %<select id="ei_g${i}">${[0, 5, 12, 18, 28].map((g) => `<option ${String(g) === String(x.gst) ? "selected" : ""}>${g}</option>`).join("")}</select></label></div><div class="row2"><label>Qty<input id="ei_q${i}" inputmode="decimal" value="${h(x.qty)}"></label><label>Unit<input id="ei_u${i}" value="${h(x.unit)}"></label></div><div class="row2"><label>Rate ₹ (before GST)<input id="ei_r${i}" inputmode="decimal" value="${h(x.rate)}"></label><label class="chk" style="align-self:end"><input type="checkbox" id="ei_s${i}" ${x.service ? "checked" : ""}> Service</label></div>${it.length > 1 ? `<button class="btn" data-x="eidel" data-i="${i}" type="button">Remove</button>` : ""}</div>`).join("")}<button class="btn" data-x="eiadd" type="button">+ Add item</button>
      <div class="card" style="padding:12px;margin-top:8px"><div class="hrow"><span>Invoice value in this file</span><b>${money(tot)}</b></div>${EI.vTotal ? `<div class="hrow"><span>Voucher in Tally</span><b class="${Math.abs(EI.vTotal - tot) > 1.5 ? "dr-c" : "cr-c"}">${money(EI.vTotal)}</b></div>${Math.abs(EI.vTotal - tot) > 1.5 ? `<div class="warn">The totals differ. Check the rates, GST % and quantities before you upload.</div>` : ""}` : ""}${c ? `<div class="dim">${c.intra ? "Same state: CGST and SGST" : "Other state: IGST"}.</div>` : ""}</div>
      ${EI.probs ? (EI.probs.length ? `<div class="warn bad"><b>Fix these first</b><br>${EI.probs.map(h).join("<br>")}</div>` : `<div class="banner ok">Looks complete.</div>`) : ""}
      <div class="exb"><button class="btn" data-x="echeck" type="button">Check</button><button class="btn primary" data-x="edl" data-k="inv" type="button">e-Invoice JSON</button></div>
      <h3>4. e-Way Bill (goods moving)</h3><div class="card" style="padding:12px">${tot > 50000 ? `<div class="warn">The value is above Rs. 50,000, so an e-way bill is normally needed for goods.</div>` : `<div class="dim">Below Rs. 50,000. Usually not needed unless your state says so.</div>`}<div class="row2"><label>Mode<select id="ew_m"><option value="1" ${EI.tr.mode === "1" ? "selected" : ""}>Road</option><option value="2" ${EI.tr.mode === "2" ? "selected" : ""}>Rail</option><option value="3" ${EI.tr.mode === "3" ? "selected" : ""}>Air</option><option value="4" ${EI.tr.mode === "4" ? "selected" : ""}>Ship</option></select></label><label>Distance (km)<input id="ew_d" inputmode="numeric" value="${h(EI.tr.distance)}"></label></div><div class="row2"><label>Vehicle no.<input id="ew_v" value="${h(EI.tr.vehicleNo)}" placeholder="KA01AB1234"></label><label>Transporter GSTIN<input id="ew_t" value="${h(EI.tr.transporterId)}"></label></div><button class="btn primary" data-x="edl" data-k="ew" type="button">e-Way Bill JSON</button></div>
      ${X.note("Upload e-invoice JSON at the e-invoice portal under Bulk Generation (JSON), and the e-way JSON at the e-way bill portal under Bulk Generation. The portal checks every field and tells you what to fix. These files follow the published formats but are not yet tried on the live portals.")}`;
  }
  VIEWS.einv = vEinv;
  function syncEi() {
    const g = (id) => X.val(id);
    if ($("#es_g")) EI.seller = { gstin: g("es_g").toUpperCase(), name: g("es_n"), addr: g("es_a"), loc: g("es_l"), pin: g("es_p"), state: g("es_g").slice(0, 2) };
    if ($("#ed_no")) { EI.doc = { no: g("ed_no"), date: g("ed_dt"), typ: g("ed_ty"), supply: g("ed_su") }; EI.buyer = { gstin: g("eb_g").toUpperCase(), name: g("eb_n"), addr: g("eb_a"), loc: g("eb_l"), pin: g("eb_p") }; EI.buyer.state = EI.buyer.gstin.slice(0, 2); }
    EI.items = EI.items.map((x, i) => $("#ei_d" + i) ? { desc: g("ei_d" + i), hsn: g("ei_h" + i), gst: g("ei_g" + i), qty: g("ei_q" + i), unit: g("ei_u" + i), rate: g("ei_r" + i), service: $("#ei_s" + i).checked } : x);
    if ($("#ew_m")) EI.tr = Object.assign(EI.tr, { mode: g("ew_m"), distance: g("ew_d"), vehicleNo: g("ew_v"), transporterId: g("ew_t").toUpperCase() });
  }
  function buildInv() { const s = sellerDef(); return { docNo: EI.doc.no, date: EI.doc.date, typ: EI.doc.typ, supply: EI.doc.supply, seller: Object.assign({}, s, { state: s.state || (s.gstin || "").slice(0, 2) }), buyer: Object.assign({}, EI.buyer, { state: EI.buyer.state || (EI.buyer.gstin || "").slice(0, 2) }), items: EI.items.map((x) => ({ desc: x.desc, hsn: x.hsn, qty: Number(x.qty) || 0, unit: x.unit, rate: Number(x.rate) || 0, gst: Number(x.gst) || 0, service: x.service })) }; }
  document.addEventListener("input", (e) => { if (e.target.id === "eq") { EI.q = e.target.value; A.rerender(true); } });
  document.addEventListener("click", (e) => {
    const x = e.target.closest("[data-x]"), d = x ? x.dataset.x : ""; if (!x || !/^e[a-z]+$/.test(d)) return;
    if (d === "epick") { syncEi(); const r = (D.vouchers || []).map(vRow).find((v) => v.number === x.dataset.n && /^sales/i.test(v.type)); if (r) { EI.pick = r.number; EI.vTotal = r.amount; EI.doc.no = r.number; EI.doc.date = r.date; EI.buyer = Object.assign({ name: r.party }, EI.buyers[r.party] || {}); EI.buyer.name = EI.buyer.name || r.party; EI.probs = null; } return A.rerender(); }
    if (d === "esave") { syncEi(); A.ls.set("adm_einv_seller", EI.seller); EI.msg = "Saved on this device."; return A.rerender(); }
    if (d === "eiadd") { syncEi(); EI.items.push({ desc: "", hsn: "", qty: "1", unit: "NOS", rate: "", gst: "18", service: false }); return A.rerender(); }
    if (d === "eidel") { syncEi(); EI.items.splice(+x.dataset.i, 1); return A.rerender(); }
    if (d === "echeck") { syncEi(); EI.probs = G.problems(buildInv()); return A.rerender(); }
    if (d === "edl") {
      syncEi(); const inv = buildInv(); let p = G.problems(inv); if (x.dataset.k === "ew") p = p.concat(G.ewayProblems(inv, EI.tr));
      EI.probs = p; if (p.length) return A.rerender();
      if (EI.buyer.name) { EI.buyers[EI.buyer.name] = EI.buyer; A.ls.set("adm_einv_buyers", EI.buyers); }
      const nm = String(inv.docNo).replace(/[^\w-]/g, "_");
      if (x.dataset.k === "inv") jsonFile("einvoice-" + nm + ".json", G.bulkEinv([inv])); else jsonFile("eway-" + nm + ".json", G.bulkEway([inv], [EI.tr]));
      EI.msg = "File saved. Upload it on the portal's bulk generation page."; A.rerender();
    }
  });

  /* ====================================================== Production and OEE */
  const MF = { sub: "log", doc: null, err: "", msg: "", date: "", down: [], range: "7", edit: null };
  const REASONS = ["Breakdown", "Changeover or setup", "No material", "No power", "Maintenance", "Operator absent", "Quality check", "Other"];
  A.loaders.mfg = async () => { const s = await getStore("mfg"); MF.doc = Object.assign({ machines: [], logs: [] }, s.doc); MF.err = s.err || ""; if (!MF.date) MF.date = today(); };
  async function mfSave(msg) { MF.err = ""; const ok = await putStore("mfg", MF.doc); if (!ok) { MF.err = stores.mfg.err; MF.doc = Object.assign({ machines: [], logs: [] }, stores.mfg.doc); } else MF.msg = msg || ""; A.rerender(); return ok; }
  const mfRange = () => { const t = today(); if (MF.range === "month") return [t.slice(0, 7) + "-01", t]; return [X.dayAdd(t, -(Number(MF.range) - 1)), t]; };
  const bar = (p, c) => `<div style="height:8px;border-radius:5px;background:var(--soft);overflow:hidden"><div style="width:${Math.max(0, Math.min(100, p))}%;height:100%;background:${c || "var(--acc)"}"></div></div>`;
  function vMfg() {
    if (!MF.doc) return MF.err ? `<div class="warn bad">${h(MF.err)}</div>` : `<div class="dim">Loading…</div>`;
    const d = MF.doc, head = `<h3 style="font-size:20px;color:var(--tx);margin:6px 0 2px">Production and OEE</h3><div class="dim">Log each machine's shift. OEE is availability × performance × quality.</div>${X.err(MF.err)}${X.ok(MF.msg)}` + X.chips([["log", "Log"], ["report", "OEE report"], ["machines", "Machines"]], MF.sub, "data-msub");
    if (MF.sub === "machines") return head + `<div class="card">${d.machines.map((m) => `<div class="rw"><div><b>${h(m.name)}</b><small>Ideal ${h(m.idealPerHour)} ${h(m.unit || "units")} an hour</small></div><div class="r"><button class="btn" data-x="mdel" data-id="${h(m.id)}" type="button">✕</button></div></div>`).join("") || '<div class="rw"><div class="hint">No machines yet.</div></div>'}</div>
      <div class="card" style="padding:12px"><b>Add a machine</b><label>Name<input id="mm_n"></label><div class="row2"><label>Ideal output per hour<input id="mm_r" inputmode="decimal"></label><label>Unit<input id="mm_u" placeholder="pieces, kg, bricks"></label></div><button class="btn primary" data-x="madd" type="button">Add</button></div>${X.note("Ideal output is the speed the machine is meant to run at, with no stops. Performance compares real output with it.")}`;
    if (!d.machines.length) return head + `<div class="card" style="padding:12px">Add your machines first.<br><button class="btn primary" data-x="mtab" data-t="machines" type="button">Add machines</button></div>`;
    if (MF.sub === "report") {
      const [f, t] = mfRange(), logs = d.logs.filter((l) => l.date >= f && l.date <= t), all = O.oee(logs.map((l) => Object.assign({ idealPerHour: (d.machines.find((m) => m.id === l.machine) || {}).idealPerHour }, l)));
      const col = (v) => (v >= 85 ? "#16a34a" : v >= 60 ? "#f59e0b" : "#dc2626");
      return head + X.chips([["7", "7 days"], ["30", "30 days"], ["month", "This month"]], MF.range, "data-mrange") + `<div class="kpis"><div class="kpi"><small>OEE</small><b style="color:${col(all.oee)}">${all.oee}%</b></div><div class="kpi"><small>Availability</small><b>${all.availability}%</b></div><div class="kpi"><small>Performance</small><b>${all.performance}%</b></div><div class="kpi"><small>Quality</small><b>${all.quality}%</b></div></div>
        ${all.over ? `<div class="warn">Output is above the ideal rate for some runs, so Performance is capped at 100%. Check the ideal rate of each machine.</div>` : ""}
        <div class="card" style="padding:12px">${d.machines.map((m) => { const o = O.oee(logs.filter((l) => l.machine === m.id).map((l) => Object.assign({ idealPerHour: m.idealPerHour }, l))); return `<div style="margin:8px 0"><div class="hrow" style="padding:0"><b>${h(m.name)}</b><b style="color:${col(o.oee)}">${o.planned ? o.oee + "%" : "no log"}</b></div>${bar(o.oee, col(o.oee))}<small class="dim">A ${o.availability}% · P ${o.performance}% · Q ${o.quality}% · made ${o.produced} · rejected ${o.rejected} · stopped ${o.down} min</small></div>`; }).join("")}</div>
        <h3>Why machines stopped</h3><div class="card" style="padding:12px">${all.reasons.map((r) => `<div style="margin:6px 0"><div class="hrow" style="padding:0"><span>${h(r.reason)}</span><b>${r.min} min</b></div>${bar(all.down ? r.min / all.down * 100 : 0, "#dc2626")}</div>`).join("") || '<div class="hint">No stops logged.</div>'}</div>
        <div class="exb"><button class="btn" data-x="mcsv" type="button">Excel</button></div>`;
    }
    const day = MF.date, todays = d.logs.filter((l) => l.date === day), e = MF.edit || { machine: d.machines[0].id, planned: 480, produced: "", rejected: "0", shift: "" };
    return head + `<label>Date<input type="date" id="ml_d" value="${h(day)}"></label>
      <div class="card" style="padding:12px"><b>${MF.edit && MF.edit.id ? "Change a log" : "Add a log"}</b><label>Machine<select id="ml_m">${d.machines.map((m) => `<option value="${h(m.id)}" ${m.id === e.machine ? "selected" : ""}>${h(m.name)}</option>`).join("")}</select></label>
        <div class="row2"><label>Shift or note<input id="ml_s" value="${h(e.shift || "")}" placeholder="Day, Night…"></label><label>Planned minutes<input id="ml_p" inputmode="numeric" value="${h(e.planned)}"></label></div><div class="row2"><label>Produced<input id="ml_q" inputmode="decimal" value="${h(e.produced)}"></label><label>Rejected<input id="ml_r" inputmode="decimal" value="${h(e.rejected)}"></label></div>
        <div class="dim">Stops</div>${MF.down.map((x, i) => `<div class="rw"><div>${h(x.reason)}</div><div class="r">${x.min} min <button class="btn" data-x="mdd" data-i="${i}" type="button">✕</button></div></div>`).join("")}<div class="row2"><label>Minutes<input id="md_m" inputmode="numeric"></label><label>Reason<select id="md_r">${REASONS.map((r) => `<option>${r}</option>`).join("")}</select></label></div><button class="btn" data-x="mda" type="button">+ Add this stop</button>
        <div class="row2" style="margin-top:8px">${MF.edit ? `<button class="btn" data-x="mcancel" type="button">Cancel</button>` : "<div></div>"}<button class="btn primary" data-x="mlsave" type="button">Save log</button></div></div>
      <h3>Logged on ${h(dmy(day))}</h3><div class="card">${todays.map((l) => { const m = d.machines.find((x) => x.id === l.machine) || {}, o = O.oee([Object.assign({ idealPerHour: m.idealPerHour }, l)]); return `<div class="rw tap" data-x="mlopen" data-id="${h(l.id)}"><div><b>${h(m.name || "?")}</b><small>${h(l.shift || "")} made ${l.produced}, rejected ${l.rejected}, stopped ${o.down} min · ${h(l.by || "")}</small></div><div class="r"><b>${o.oee}%</b></div></div>`; }).join("") || '<div class="rw"><div class="hint">Nothing logged for this day.</div></div>'}</div>`;
  }
  VIEWS.mfg = vMfg;
  document.addEventListener("click", async (e) => {
    const t = e.target; if (t.dataset && t.dataset.msub) { MF.sub = t.dataset.msub; MF.msg = ""; MF.edit = null; MF.down = []; return A.rerender(); } if (t.dataset && t.dataset.mrange) { MF.range = t.dataset.mrange; return A.rerender(); }
    const x = t.closest("[data-x]"), d = x ? x.dataset.x : ""; if (!x || !/^m[a-z]+$/.test(d) || !MF.doc) return;
    const doc = MF.doc, id = () => Math.random().toString(36).slice(2, 10);
    if (d === "mtab") { MF.sub = x.dataset.t; return A.rerender(); }
    if (d === "madd") { const n = X.val("mm_n"), r = X.num("mm_r"); if (!n || !(r > 0)) { MF.err = "Enter the name and the ideal output per hour."; return A.rerender(); } doc.machines.push({ id: id(), name: n, idealPerHour: r, unit: X.val("mm_u") }); return mfSave("Machine added."); }
    if (d === "mdel") { if (!confirm("Remove this machine? Its old logs stay in the data.")) return; doc.machines = doc.machines.filter((m) => m.id !== x.dataset.id); return mfSave("Removed."); }
    const draft = () => { if ($("#ml_m")) MF.edit = Object.assign({}, MF.edit || {}, { machine: X.val("ml_m"), shift: X.val("ml_s"), planned: X.val("ml_p"), produced: X.val("ml_q"), rejected: X.val("ml_r") }); };
    if (d === "mda") { draft(); const m = X.num("md_m"); if (m > 0) MF.down.push({ min: m, reason: X.val("md_r") }); return A.rerender(); }
    if (d === "mdd") { draft(); MF.down.splice(+x.dataset.i, 1); return A.rerender(); }
    if (d === "mcancel") { MF.edit = null; MF.down = []; return A.rerender(); }
    if (d === "mlopen") { const l = doc.logs.find((z) => z.id === x.dataset.id); if (l) { MF.edit = Object.assign({}, l); MF.down = (l.down || []).map((z) => Object.assign({}, z)); } return A.rerender(); }
    if (d === "mlsave") {
      const m = X.num("md_m"); if (m > 0 && !MF.down.some(() => false)) { /* a typed but not added stop is ignored on purpose */ }
      const rec = { id: (MF.edit && MF.edit.id) || id(), date: MF.date, machine: X.val("ml_m"), shift: X.val("ml_s"), planned: X.num("ml_p"), produced: X.num("ml_q"), rejected: X.num("ml_r"), down: MF.down.slice(), by: A.S.who || "" };
      const stop = rec.down.reduce((a, z) => a + z.min, 0);
      if (!(rec.planned > 0)) { MF.err = "Enter the planned minutes."; return A.rerender(); } if (stop > rec.planned) { MF.err = "Stops add up to more than the planned time."; return A.rerender(); } if (rec.rejected > rec.produced) { MF.err = "Rejected cannot be more than produced."; return A.rerender(); }
      const i = doc.logs.findIndex((z) => z.id === rec.id); if (i >= 0) doc.logs[i] = rec; else doc.logs.push(rec);
      doc.logs = doc.logs.slice(-3000); MF.edit = null; MF.down = []; return mfSave("Saved.");
    }
    if (d === "mcsv") { const [f, tt] = mfRange(); A.csv("production", ["Date", "Machine", "Shift", "Planned min", "Stopped min", "Produced", "Rejected", "OEE %"], doc.logs.filter((l) => l.date >= f && l.date <= tt).sort((a, z) => (a.date < z.date ? -1 : 1)).map((l) => { const m = doc.machines.find((z) => z.id === l.machine) || {}, o = O.oee([Object.assign({ idealPerHour: m.idealPerHour }, l)]); return [l.date, m.name || "", l.shift, l.planned, o.down, l.produced, l.rejected, o.oee]; })); }
  });
  document.addEventListener("change", (e) => { if (e.target.id === "ml_d" && MF.doc) { MF.date = e.target.value || today(); MF.edit = null; MF.down = []; A.rerender(); } });

  /* ====================================================== Delivery-app payout reports */
  const DA = { rows: null, head: [], cols: null, platform: "Zomato", err: "", msg: "", sum: null, bank: "", name: "", hist: null };
  A.loaders.dapp = async () => { const s = await getStore("zs"); DA.hist = Object.assign({ imports: [] }, s.doc); };
  const COLN = [["date", "Date"], ["id", "Order id"], ["gross", "Order value"], ["commission", "Commission"], ["tax", "Tax on commission"], ["other", "Other deductions"], ["net", "Net payout"]];
  function vDapp() {
    const s = DA.sum, hist = (DA.hist && DA.hist.imports) || [];
    return `<h3 style="font-size:20px;color:var(--tx);margin:6px 0 2px">Delivery app payouts</h3><div class="dim">Zomato and Swiggy do not give restaurants a public connection for this, so Desk reads the payout report you download from their partner site (Excel or CSV) and totals it. Nothing is posted to Tally.</div>${X.err(DA.err)}${X.ok(DA.msg)}
      <div class="row2"><label>App<select id="da_p">${["Zomato", "Swiggy", "Other"].map((p) => `<option ${p === DA.platform ? "selected" : ""}>${p}</option>`).join("")}</select></label><label class="btn primary" style="display:block;text-align:center;align-self:end">Choose report<input id="da_f" type="file" accept=".xlsx,.xls,.csv" hidden></label></div>
      ${DA.rows ? `<div class="card" style="padding:12px"><b>Columns found in ${h(DA.name)}</b><div class="dim">Fix any that are wrong. Leave a column as none if the report does not have it.</div><div class="row2">${COLN.map(([k, n]) => `<label>${n}<select id="dc_${k}"><option value="-1">none</option>${DA.head.map((c, i) => `<option value="${i}" ${DA.cols[k] === i ? "selected" : ""}>${h(String(c).slice(0, 40))}</option>`).join("")}</select></label>`).join("")}</div><button class="btn primary" data-x="dtotal" type="button">Total it</button></div>` : ""}
      ${s ? `<div class="kpis"><div class="kpi"><small>Orders</small><b>${s.total.orders}</b></div><div class="kpi"><small>Order value</small><b>${lakh(s.total.gross)}</b></div><div class="kpi"><small>Charges cut</small><b class="dr-c">${lakh(s.total.commission + s.total.tax + s.total.other)}</b></div><div class="kpi"><small>Net payout</small><b class="cr-c">${lakh(s.total.net)}</b></div></div>
        ${s.duplicates ? `<div class="warn">${s.duplicates} repeated order id${s.duplicates === 1 ? " was" : "s were"} counted once.</div>` : ""}${s.netFromReport ? "" : `<div class="warn">The report has no net payout column, so net is order value minus the charges found.</div>`}
        <div class="card" style="padding:12px"><label>Amount that actually came into the bank ₹<input id="da_b" inputmode="decimal" value="${h(DA.bank)}"></label>${DA.bank ? `<div class="hrow"><span>Difference from report</span><b class="${Math.abs(Number(DA.bank) - s.total.net) > 1 ? "dr-c" : "cr-c"}">${money(Number(DA.bank) - s.total.net)}</b></div>` : ""}<button class="btn" data-x="dbank" type="button">Compare</button></div>
        <div class="card mxwrap"><table class="gt mx"><thead><tr><th>Date</th><th class="n">Orders</th><th class="n">Value</th><th class="n">Commission</th><th class="n">Tax</th><th class="n">Other</th><th class="n">Net</th></tr></thead><tbody>${s.days.map((r) => `<tr><td>${h(r.date)}</td><td class="n">${r.orders}</td><td class="n">${money(r.gross)}</td><td class="n">${money(r.commission)}</td><td class="n">${money(r.tax)}</td><td class="n">${money(r.other)}</td><td class="n">${money(r.net)}</td></tr>`).join("")}</tbody></table></div>
        <div class="exb"><button class="btn" data-x="dsave" type="button">Keep this summary</button><button class="btn" data-x="dcsv" type="button">Excel</button></div>` : ""}
      ${hist.length ? `<h3>Kept summaries</h3><div class="card">${hist.slice().reverse().slice(0, 12).map((x) => `<div class="rw"><div><b>${h(x.platform)}</b><small>${h(x.from)} to ${h(x.to)} · ${x.orders} orders</small></div><div class="r">${money(x.net)}</div></div>`).join("")}</div>` : ""}
      ${X.note("To book the payout in Tally, use Entry: a receipt from the app's party ledger for the bank amount, and a journal for the commission. Desk does not guess these for you.")}`;
  }
  VIEWS.dapp = vDapp;
  document.addEventListener("change", async (e) => {
    if (e.target.id === "da_p") { DA.platform = e.target.value; return; }
    if (e.target.id !== "da_f" || !e.target.files[0]) return;
    const file = e.target.files[0]; DA.err = ""; DA.msg = ""; DA.sum = null;
    try {
      await A.loadXlsx(); const wb = XLSX.read(await file.arrayBuffer(), { type: "array", raw: true }); let best = null;
      for (const n of wb.SheetNames) { const rows = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: "" }); for (let i = 0; i < Math.min(rows.length, 30); i++) { const c = F.deliveryColumns(rows[i].map(String)), hit = Object.values(c).filter((v) => v >= 0).length; if (hit >= 3 && (!best || hit > best.hit)) best = { hit, i, rows, c }; } }
      if (!best) throw new Error("Could not find the table of orders in this file. Open it and check it is the order-wise payout report.");
      DA.head = best.rows[best.i].map(String); DA.rows = best.rows.slice(best.i + 1).filter((r) => r.some((v) => String(v).trim() !== "")); DA.cols = best.c; DA.name = file.name;
    } catch (er) { DA.err = er.message; DA.rows = null; }
    A.rerender();
  });
  document.addEventListener("click", async (e) => {
    const x = e.target.closest("[data-x]"), d = x ? x.dataset.x : ""; if (!x || !/^d[a-z]+$/.test(d) || d === "dtotal" && !DA.rows) return;
    if (d === "dtotal") { COLN.forEach(([k]) => { DA.cols[k] = Number(X.val("dc_" + k)); }); if (DA.cols.gross < 0 && DA.cols.net < 0) { DA.err = "Pick at least the order value or the net payout column."; return A.rerender(); } DA.err = ""; DA.sum = F.deliverySummary(DA.rows, DA.cols); if (!DA.sum.days.length) DA.err = "No order rows were found with those columns."; return A.rerender(); }
    if (d === "dbank") { DA.bank = String(X.num("da_b") || ""); return A.rerender(); }
    if (d === "dcsv" && DA.sum) return A.csv("delivery-" + DA.platform.toLowerCase(), ["Date", "Orders", "Order value", "Commission", "Tax", "Other", "Net"], DA.sum.days.map((r) => [r.date, r.orders, r.gross, r.commission, r.tax, r.other, r.net]).concat([["Total", DA.sum.total.orders, DA.sum.total.gross, DA.sum.total.commission, DA.sum.total.tax, DA.sum.total.other, DA.sum.total.net]]));
    if (d === "dsave" && DA.sum) { const ds = DA.sum.days.map((r) => r.date).filter((z) => z !== "Undated"); DA.hist.imports.push({ platform: DA.platform, from: ds[0] || "", to: ds[ds.length - 1] || "", orders: DA.sum.total.orders, net: DA.sum.total.net, at: today() }); DA.hist.imports = DA.hist.imports.slice(-200); const ok = await putStore("zs", DA.hist); DA.msg = ok ? "Kept." : ""; DA.err = ok ? "" : stores.zs.err; A.rerender(); }
  });

  /* ====================================================== Family investments (owner only) */
  const IV = { doc: null, err: "", msg: "", open: "", edit: null, filter: "all" };
  const KINDS = ["Mutual fund", "Stocks", "Fixed deposit", "Recurring deposit", "PPF or EPF", "Gold", "Property", "Insurance", "Other"];
  A.loaders.invest = async () => { const s = await getStore("invest"); IV.doc = Object.assign({ members: [], holdings: [] }, s.doc); IV.err = s.err || ""; };
  async function ivSave(msg) { IV.err = ""; const ok = await putStore("invest", IV.doc); if (!ok) { IV.err = stores.invest.err; IV.doc = Object.assign({ members: [], holdings: [] }, stores.invest.doc); } else IV.msg = msg || ""; A.rerender(); return ok; }
  function vInvest() {
    if (!IV.doc) return IV.err ? `<div class="warn bad">${h(IV.err)}</div>` : `<div class="dim">Loading…</div>`;
    const d = IV.doc, t = today(), P = F.portfolio(d.holdings, t), soon = d.holdings.filter((x) => x.maturity && x.maturity >= t && x.maturity <= X.dayAdd(t, 60)), list = d.holdings.filter((x) => IV.filter === "all" || x.owner === IV.filter);
    const e = IV.edit;
    const head = `<h3 style="font-size:20px;color:var(--tx);margin:6px 0 2px">Family investments</h3><div class="dim">A private record of what the family has invested. Values are what you type or the latest mutual fund price, not live market quotes. Only the owner can see this. It is kept on your PC.</div>${X.err(IV.err)}${X.ok(IV.msg)}`;
    if (e) return head + `<div class="card" style="padding:12px;border:2px solid var(--acc)"><b>${e.id ? "Edit" : "New"} investment</b><label>Name<input id="iv_n" value="${h(e.name || "")}" placeholder="e.g. Index fund, SBI FD, Gold coins"></label>
      <div class="row2"><label>Kind<select id="iv_k">${KINDS.map((k) => `<option ${k === (e.kind || "Mutual fund") ? "selected" : ""}>${k}</option>`).join("")}</select></label><label>Whose<input id="iv_o" list="iv_dl" value="${h(e.owner || "")}"><datalist id="iv_dl">${d.members.map((m) => `<option value="${h(m)}">`).join("")}</datalist></label></div>
      <div class="row2"><label>Value now ₹<input id="iv_v" inputmode="decimal" value="${e.value || ""}"></label><label>Value as on<input type="date" id="iv_vd" value="${h(e.valueDate || t)}"></label></div>
      <div class="row2"><label>Matures on<input type="date" id="iv_m" value="${h(e.maturity || "")}"></label><label>Mutual fund code (optional)<input id="iv_c" inputmode="numeric" value="${h(e.code || "")}" placeholder="AMFI scheme code"></label></div><label>Units held (with the code, to update the value)<input id="iv_u" inputmode="decimal" value="${e.units || ""}"></label>
      ${e.id ? "" : `<div class="row2"><label>Amount put in ₹<input id="iv_a" inputmode="decimal"></label><label>On<input type="date" id="iv_ad" value="${t}"></label></div>`}
      <div class="row2"><button class="btn" data-x="vcancel" type="button">Cancel</button><button class="btn primary" data-x="vsave" type="button">Save</button></div></div>`;
    return head + `<div class="kpis"><div class="kpi"><small>Put in</small><b>${lakh(P.put)}</b></div><div class="kpi"><small>Worth now</small><b>${lakh(P.value)}</b></div><div class="kpi"><small>Gain</small><b class="${P.gain < 0 ? "dr-c" : "cr-c"}">${lakh(P.gain)}</b></div><div class="kpi"><small>Yearly return (XIRR)</small><b>${P.xirr == null ? "n/a" : P.xirr + "%"}</b></div></div>
      ${soon.length ? `<div class="warn">Maturing in 60 days: ${soon.map((x) => h(x.name) + " " + h(dmy(x.maturity))).join(", ")}</div>` : ""}
      <div class="exb"><button class="btn primary" data-x="vadd" type="button">+ Add</button><button class="btn" data-x="vnav" type="button">Update fund prices</button><button class="btn" data-x="vcsv" type="button">Excel</button></div>
      ${P.byKind.length ? `<h3>By kind</h3><div class="card">${P.byKind.map((k) => `<div class="rw"><div><b>${h(k.name)}</b><small>${P.value ? Math.round(k.value / P.value * 100) : 0}% of total</small></div><div class="r">${lakh(k.value)}</div></div>`).join("")}</div>` : ""}
      ${d.holdings.length ? X.chips([["all", "Everyone"]].concat([...new Set(d.holdings.map((x) => x.owner || "").filter(Boolean))].map((o) => [o, o])), IV.filter, "data-vf") : ""}
      <div class="card">${list.map((x) => { const s = F.holding(x, t); return `<div class="rw tap" data-x="vopen" data-id="${h(x.id)}"><div><b>${h(x.name)}</b><small>${h(x.kind)}${x.owner ? " · " + h(x.owner) : ""}${x.maturity ? " · matures " + h(dmy(x.maturity)) : ""}</small></div><div class="r"><b>${lakh(s.value)}</b><small class="${s.gain < 0 ? "dr-c" : "cr-c"}">${s.pct == null ? "" : (s.gain >= 0 ? "+" : "") + s.pct + "%"}${s.xirr == null ? "" : " · " + s.xirr + "% a yr"}</small></div></div>${IV.open === x.id ? ivDetail(x) : ""}`; }).join("") || '<div class="rw"><div class="hint">Nothing added yet. Tap Add.</div></div>'}</div>
      ${X.note("Yearly return (XIRR) uses the dates and amounts you enter. It is only as right as those entries. This is a record for you, not investment advice.")}`;
  }
  function ivDetail(x) {
    return `<div class="rw fsub"><div>${(x.flows || []).slice().sort((a, z) => (a.date < z.date ? 1 : -1)).slice(0, 8).map((f) => `${h(dmy(f.date))}: ${Number(f.amount) > 0 ? "put in" : "taken out"} ${money(Math.abs(f.amount))}`).join("<br>") || "No amounts entered."}
      <div class="row2" style="margin-top:6px"><label>Amount ₹ (minus for money taken out)<input id="vf_a" inputmode="decimal"></label><label>On<input type="date" id="vf_d" value="${today()}"></label></div><div class="range"><button class="btn" data-x="vflow" data-id="${h(x.id)}" type="button">Add amount</button><label>New value ₹<input id="vf_v" inputmode="decimal" style="width:110px"></label><button class="btn" data-x="vval" data-id="${h(x.id)}" type="button">Update value</button></div><div class="range"><button class="btn" data-x="vedit" data-id="${h(x.id)}" type="button">Edit</button><button class="btn" data-x="vdel" data-id="${h(x.id)}" type="button">Delete</button></div></div></div>`;
  }
  VIEWS.invest = vInvest;
  document.addEventListener("click", async (e) => {
    const t = e.target; if (t.dataset && t.dataset.vf) { IV.filter = t.dataset.vf; return A.rerender(); }
    const x = t.closest("[data-x]"), d = x ? x.dataset.x : ""; if (!x || !/^v[a-z]+$/.test(d) || !IV.doc) return;
    const doc = IV.doc, find = (id) => doc.holdings.find((z) => z.id === id), nid = () => Math.random().toString(36).slice(2, 10);
    if (d === "vadd") { IV.edit = {}; return A.rerender(); } if (d === "vcancel") { IV.edit = null; return A.rerender(); }
    if (d === "vopen") { IV.open = IV.open === x.dataset.id ? "" : x.dataset.id; return A.rerender(); }
    if (d === "vedit") { IV.edit = Object.assign({}, find(x.dataset.id)); return A.rerender(); }
    if (d === "vdel") { if (confirm("Delete this investment record?")) { doc.holdings = doc.holdings.filter((z) => z.id !== x.dataset.id); IV.open = ""; ivSave("Deleted."); } return; }
    if (d === "vsave") {
      const n = X.val("iv_n"); if (!n) { IV.err = "Enter a name."; return A.rerender(); }
      const o = IV.edit || {}, rec = Object.assign({ id: nid(), flows: [] }, o, { name: n, kind: X.val("iv_k"), owner: X.val("iv_o"), value: X.num("iv_v"), valueDate: X.val("iv_vd") || today(), maturity: X.val("iv_m"), code: X.val("iv_c"), units: X.num("iv_u") });
      if (!o.id && X.num("iv_a")) rec.flows = [{ date: X.val("iv_ad") || today(), amount: X.num("iv_a") }];
      if (rec.owner && !doc.members.includes(rec.owner)) doc.members.push(rec.owner);
      const i = doc.holdings.findIndex((z) => z.id === rec.id); if (i >= 0) doc.holdings[i] = rec; else doc.holdings.push(rec);
      IV.edit = null; return ivSave("Saved.");
    }
    if (d === "vflow") { const h0 = find(x.dataset.id), a = X.num("vf_a"); if (!h0 || !a) { IV.err = "Enter the amount."; return A.rerender(); } h0.flows.push({ date: X.val("vf_d") || today(), amount: a }); return ivSave("Added."); }
    if (d === "vval") { const h0 = find(x.dataset.id), v = X.num("vf_v"); if (!h0 || !(v >= 0) || !$("#vf_v").value) { IV.err = "Enter the new value."; return A.rerender(); } h0.value = v; h0.valueDate = today(); return ivSave("Value updated."); }
    if (d === "vnav") {
      const mf = doc.holdings.filter((z) => z.code && z.units > 0); if (!mf.length) { IV.err = "No fund has a code and units. Add them by editing the investment."; return A.rerender(); }
      let ok = 0, fail = 0; for (const z of mf) { try { const r = await A.apiJ("/api/invest/nav?code=" + encodeURIComponent(z.code)); z.value = Math.round(z.units * r.nav * 100) / 100; z.valueDate = today(); ok++; } catch { fail++; } }
      return ivSave(`Updated ${ok} fund${ok === 1 ? "" : "s"}${fail ? `, ${fail} could not be fetched` : ""}.`);
    }
    if (d === "vcsv") A.csv("investments", ["Name", "Kind", "Whose", "Put in", "Taken out", "Value", "As on", "Gain", "Gain %", "XIRR %", "Matures"], doc.holdings.map((z) => { const s = F.holding(z, today()); return [z.name, z.kind, z.owner, s.put, s.out, s.value, z.valueDate, s.gain, s.pct, s.xirr, z.maturity || ""]; }));
  });
})();
